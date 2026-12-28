// Talks to Amazon Bedrock through the Converse API: sends the conversation, streams the text and runs the tools the model asks for.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

export const MODEL = 'zai.glm-4.7-flash';
/** GLM reads text only, so a message with a photo goes to a model that can see. */
export const PHOTO_MODEL = 'qwen.qwen3-vl-235b-a22b';
/** Changes to the app are rare and harder: Flash wrote blocks that passed the checks with a wrong number. */
export const ENGINEER_MODEL = 'zai.glm-4.7';
/** Without reasoning, GLM answers with numbers it never looked up. */
const REASONING = { additionalModelRequestFields: { reasoning_effort: 'high' } };
const OPTIONS: Record<string, object> = { [MODEL]: REASONING, [ENGINEER_MODEL]: REASONING };
const RETRIES = 3;

type Json = Record<string, any>;
export type Tool = { name: string; description: string; inputSchema: object; call: (args: Json) => string | Promise<string> };
export type Endpoint = { url: string; headers: Record<string, string> };
export class BedrockError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

let connector: { at: number; url: string | null } | undefined;
/** On a Sprite, the Fly gateway holds the AWS key and adds it to each request. On a computer, the key comes from the environment. */
export async function bedrock(): Promise<Endpoint | null> {
  const key = process.env.AWS_BEARER_TOKEN_BEDROCK;
  if (key) return { url: `https://bedrock-runtime.${process.env.AWS_REGION ?? 'us-east-1'}.amazonaws.com`, headers: { authorization: `Bearer ${key}` } };
  if (!connector || Date.now() - connector.at > 60_000) {
    let url: string | null = null;
    try {
      const { stdout } = await promisify(execFile)('sprite-env', ['connectors', 'find', 'bedrock'], { timeout: 8000 });
      const found = JSON.parse(stdout);
      if (found.match === 'connected') url = found.connector.gateway_base_url;
    } catch { /* not on a Sprite, or no connector */ }
    connector = { at: Date.now(), url };
  }
  return connector.url ? { url: connector.url, headers: {} } : null;
}

/** Splits the AWS binary event stream into its JSON events. */
export async function* events(stream: AsyncIterable<Uint8Array>): AsyncGenerator<{ type: string; data: Json }> {
  let buffer = Buffer.alloc(0);
  for await (const chunk of stream) {
    buffer = Buffer.concat([buffer, chunk]);
    while (buffer.length >= 12 && buffer.length >= buffer.readUInt32BE(0)) {
      const size = buffer.readUInt32BE(0);
      const headersEnd = 12 + buffer.readUInt32BE(4);
      let type = '';
      for (let at = 12; at < headersEnd;) {
        const nameEnd = at + 1 + buffer[at];
        const valueEnd = nameEnd + 3 + buffer.readUInt16BE(nameEnd + 1); // every header Bedrock sends is a string
        if (/^:(event|exception)-type$/.test(buffer.toString('utf8', at + 1, nameEnd))) type = buffer.toString('utf8', nameEnd + 3, valueEnd);
        at = valueEnd;
      }
      yield { type, data: JSON.parse(buffer.toString('utf8', headersEnd, size - 4) || '{}') };
      buffer = buffer.subarray(size);
    }
  }
}

async function send(endpoint: Endpoint, model: string, body: object, signal: AbortSignal) {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(`${endpoint.url}/model/${encodeURIComponent(model)}/converse-stream`, {
      method: 'POST', headers: { 'content-type': 'application/json', ...endpoint.headers }, body: JSON.stringify(body), signal,
    });
    if (res.ok && res.body) return res.body;
    const text = (await res.text()).slice(0, 500);
    if (attempt >= RETRIES || (res.status !== 429 && res.status < 500)) throw new BedrockError(res.status, text);
    await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
    signal.throwIfAborted();
  }
}

type Call = { id: string; name: string; json: string };
export type Run = {
  endpoint: Endpoint; model: string; system: string; content: object[]; tools: Tool[]; maxTurns: number; maxTokens: number; signal: AbortSignal;
  onText?: (text: string) => void; onTool?: (name: string) => void; onResult?: (name: string, result: string) => void;
};

/** Runs the conversation until the model answers without asking for a tool. Returns the text of the last turn. */
export async function converse(run: Run) {
  const messages: { role: string; content: object[] }[] = [{ role: 'user', content: run.content }];
  const toolConfig = { tools: run.tools.map(({ name, description, inputSchema }) => ({ toolSpec: { name, description, inputSchema: { json: inputSchema } } })) };
  let options = OPTIONS[run.model];
  let again = false;
  for (let turn = 0; turn < run.maxTurns; turn++) {
    const stream = await send(run.endpoint, run.model, { system: [{ text: run.system }], messages, toolConfig, inferenceConfig: { maxTokens: run.maxTokens, temperature: 0 }, ...options }, run.signal);
    options = OPTIONS[run.model];
    let text = '';
    const calls: Call[] = [];
    for await (const { type, data } of events(stream)) {
      if (type.endsWith('Exception')) throw new BedrockError(type.startsWith('throttling') ? 429 : 500, data.message ?? type);
      if (type === 'contentBlockStart' && data.start?.toolUse) {
        calls.push({ id: data.start.toolUse.toolUseId, name: data.start.toolUse.name, json: '' });
        run.onTool?.(data.start.toolUse.name);
      } else if (data.delta?.text) { text += data.delta.text; run.onText?.(data.delta.text); }
      else if (data.delta?.toolUse) calls.at(-1)!.json += data.delta.toolUse.input;    }
    // The reasoning can go in circles until the limit, or end with nothing after it. The same turn is asked once more without it.
    const empty = !calls.length && !text.trim();
    if (empty && !again) { again = true; options = {}; continue; }
    again = false;
    if (!calls.length) return text.trim();

    const asked: object[] = text.trim() ? [{ text }] : [];
    const results: object[] = [];
    for (const { id, name, json } of calls) {
      let input: Json = {};
      let result: string;
      let status = 'success';
      try {
        try { input = JSON.parse(json || '{}'); } catch { throw new Error('The arguments were not valid JSON, or were cut for being too long. Try again.'); }
        const tool = run.tools.find((t) => t.name === name);
        if (!tool) throw new Error('Unknown tool.');
        result = await tool.call(input);
        run.onResult?.(name, result);
      } catch (error) { result = (error as Error).message; status = 'error'; }
      asked.push({ toolUse: { toolUseId: id, name, input } });
      results.push({ toolResult: { toolUseId: id, content: [{ text: result || '(empty)' }], status } });
    }
    messages.push({ role: 'assistant', content: asked }, { role: 'user', content: results });
    run.signal.throwIfAborted();
  }
  throw new Error(`No answer after ${run.maxTurns} turns`);
}
