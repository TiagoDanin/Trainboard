// Lets the app change its own code. A second agent edits a copy of the source; the copy only replaces the running
// app after it type-checks, builds, passes the tests and boots on a copy of the data. Every version can be undone.
import { spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, symlinkSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { bedrock, converse, ENGINEER_MODEL, type Tool } from './bedrock.ts';
import { all, DATA_DIR, db, one, run } from './db.ts';
import { engineerTools } from './engineer.ts';
import { UserError } from './util.ts';

const APP = resolve(import.meta.dirname, '..');
const HOME = join(DATA_DIR, 'evolve');
const WORK = join(HOME, 'work');
const VERSIONS = join(HOME, 'versions');
const ATTEMPTS = 3;
const KEEP = 10;
const MINUTE = 60_000;
const CHECK_PORT = 8099;

/** Only these folders are ever copied into the running app. */
export const PARTS = ['server', 'web', 'dist'];
const CONFIG = ['package.json', 'tsconfig.json', 'vite.config.ts', 'README.md'];
/** The login, the engineer and the checks stay as they are, so a change can never remove its own safety net. */
export const LOCKED = ['server/auth.ts', 'server/bedrock.ts', 'server/connectors.ts', 'server/engineer.ts', 'server/evolve.ts','server/check.ts', 'server/routines.ts', 'server/trainboard.test.ts'];

const TASK = `You maintain Trainboard, a fitness dashboard (React 19 + Vite in web/, plain Node + SQLite in server/, TypeScript run natively by Node). You are in a working copy of its source. Make the change requested below and nothing else.

RULES
- Read README.md and the files you will touch first. Follow the existing patterns, and prefer the smallest change that fully does the job.
- Interface text in English. Colours, fonts and spacing only through the tokens in web/src/styles.css.
- A new widget needs: a builder in server/blocks.ts (CATALOG) that computes every number from the database, and, only if no existing viz fits, a new viz kind in web/src/Blocks.tsx. It must render with an empty database and never invent data.
- A new data source is one new file, server/connectors/<service>.ts, with \`import type { Connector } from '../connectors.ts'\` and a default export of that type. Read server/connectors.ts and the example server/connectors/garmin.ts first: the form, the login, the keys, saving and the card in Sources already exist, so nothing else changes. server/connectors/apis.md has verified addresses, scopes and fields of some services: use them as written, and use what the request says about the API. Pick the kind the service really offers to one person: 'oauth' when it has OAuth apps with a Client ID and Secret, whatever the request says about pasting a token, because those tokens expire in hours; 'key' only for a personal key that does not expire; 'file' when there is no public API but the service exports CSV, JSON or XML. Follow its official API: the real addresses, every page of results, units converted to km, seconds, kg and minutes. Always send the start and end dates when the API takes them, from \`since\` to tomorrow: without them many answer with one day only. When the API splits a summary from its details, read the endpoint that has the value, for example the sleep periods for the minutes slept and not the daily score. Dates and times are what the athlete's clock showed: take the field the API calls local, or cut the text of a timestamp that carries its offset, and never pass them through Date or toISOString. Map the exact sport names of the API, all that fit, to a key of SPORTS in server/exercises.ts: walks and hikes to 'walk', kayak and outdoor rowing to 'canoe', gym sessions to 'strength', and what has no match, like swimming, to 'other'. A value the service did not send is null, never 0, and num() of server/util.ts gives that. Leave out a field when you are not sure the API has it. A refused request throws an Error with the status. help says, in one or two sentences, what it brings and where the athlete finds the key, creates the app or exports the file.
- It must work at phone width and on every page. Keep it accessible (labels, contrast, reduced motion).
- No new dependencies. No network calls, except in a file of server/connectors/, and there only to the official API of the service in the request. Do not read or write anything outside this folder, and never touch credentials.
- These files are locked and any edit to them is thrown away: ${LOCKED.join(', ')}, and the config files in the root.
- Only additive schema changes: new tables with CREATE TABLE IF NOT EXISTS. Never delete or rewrite the athlete's data.
- You only have these tools: list_files, search, read_file, edit_file, create_file, type_check. Make the change with them, do not describe it. Run type_check after the last edit and fix what it finds. The build, tests and a boot test run after you finish.

When done, answer with one or two plain sentences, up to 40 words, telling the athlete what changed and where to see it.`;

type Result = { ok: boolean; out: string };
function command(cmd: string, args: string[], options: { cwd: string; env?: Record<string, string>; timeout: number }) {
  return new Promise<Result>((done) => {
    const env = { PATH: process.env.PATH, HOME: process.env.HOME, ...options.env } as unknown as NodeJS.ProcessEnv;
    const child = spawn(cmd, args, { cwd: options.cwd, env, timeout: options.timeout });
    let out = '';
    const add = (chunk: Buffer) => { out = (out + chunk).slice(-20_000); };
    child.stdout.on('data', add);
    child.stderr.on('data', add);
    child.stdin.end();
    child.on('error', (error) => done({ ok: false, out: error.message }));
    child.on('close', (code) => done({ ok: code === 0, out }));
  });
}

export function copyParts(from: string, to: string, parts: string[]) {
  mkdirSync(to, { recursive: true });
  for (const part of parts) {
    rmSync(join(to, part), { recursive: true, force: true });
    if (existsSync(join(from, part))) cpSync(join(from, part), join(to, part), { recursive: true });
  }
}

function prepare() {
  rmSync(WORK, { recursive: true, force: true });
  copyParts(APP, WORK, ['server', 'web', ...CONFIG]);
  symlinkSync(join(APP, 'node_modules'), join(WORK, 'node_modules'), 'junction');
}

const node = (args: string[], timeout = 2 * MINUTE) => command(process.execPath, args, { cwd: WORK, timeout });
const typeCheck = () => node(['node_modules/typescript/bin/tsc', '--noEmit']);
/** Without it, each type error would only show up in the final check and cost a whole attempt. */
const TYPE_CHECK: Tool = {
  name: 'type_check', description: 'Runs the TypeScript compiler on the whole source and returns its errors.', inputSchema: { type: 'object', properties: {} },
  call: async () => { const { ok, out } = await typeCheck(); return ok ? 'No type errors.' : out.slice(0, 6000); },
};

/** Returns the summary for the athlete and whether any file was changed. */
async function write(request: string, problem: string) {
  const endpoint = await bedrock();
  if (!endpoint) throw new Error('no access to Bedrock');
  let edited = false;
  const summary = await converse({
    endpoint, model: ENGINEER_MODEL, system: TASK, maxTurns: 80, maxTokens: 8000, tools: [...engineerTools(WORK, LOCKED), TYPE_CHECK], signal: AbortSignal.timeout(15 * MINUTE),
    content: [{ text: `REQUEST\n${request}${problem ? `\n\nYour previous attempt is already in this folder but failed a check. Fix it:\n${problem.slice(-6000)}` : ''}` }],
    onResult(name) { edited ||= name === 'edit_file' || name === 'create_file'; },
  });
  return { edited, summary };
}

async function boots(): Promise<Result> {
  const data = join(HOME, 'data');
  rmSync(data, { recursive: true, force: true });
  mkdirSync(data, { recursive: true });
  db.prepare('VACUUM INTO ?').run(join(data, 'trainboard.db'));
  const env = { TRAINBOARD_DATA: data, PORT: String(CHECK_PORT) };
  const server = command(process.execPath, ['server/main.ts'], { cwd: WORK, env, timeout: 12_000 });
  let answered = false;
  for (let i = 0; i < 20 && !answered; i++) {
    await new Promise((r) => setTimeout(r, 400));
    answered = await Promise.all([fetch(`http://127.0.0.1:${CHECK_PORT}/`), fetch(`http://127.0.0.1:${CHECK_PORT}/api/state`)])
      .then(([page, api]) => page.status === 200 && api.status === 401, () => false);
  }
  const pages = await command(process.execPath, ['server/check.ts'], { cwd: WORK, env, timeout: MINUTE });
  if (!answered) return { ok: false, out: `The server did not start.\n${(await server).out}` };
  await server;
  return pages;
}

async function check(): Promise<Result> {
  copyParts(APP, WORK, CONFIG);
  for (const file of LOCKED) cpSync(join(APP, file), join(WORK, file));
  const tests = readdirSync(join(WORK, 'server')).filter((f) => f.endsWith('.test.ts')).map((f) => `server/${f}`);
  const results = await Promise.all([
    typeCheck(), node(['node_modules/vite/bin/vite.js', 'build']), node(['--test', ...tests]),
  ]);
  return results.find((r) => !r.ok) ?? boots();
}

const status = (id: number, value: string, summary?: string) => run('UPDATE evolutions SET status = ?, summary = COALESCE(?, summary) WHERE id = ?', value, summary ?? null, id);
const tell = (text: string) => run("INSERT INTO messages (role, body) VALUES ('coach', ?)", text);

function restart() {
  spawn('sprite-env', ['services', 'restart', 'http'], { detached: true, stdio: 'ignore' }).on('error', () => console.error('evolve: restart the server to load the new version')).unref();
}

async function evolve(id: number, request: string) {
  await command('sprite-env', ['keep-awake', '--for', '45m'], { cwd: DATA_DIR, timeout: 10_000 });
  let problem = '';
  try {
    prepare();
    for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
      status(id, 'working');
      const written = await write(request, problem);
      if (!written.edited || !written.summary) { console.error('evolve', id, 'no edit:', written.summary); problem = problem || 'You finished without changing any file. Make the change with edit_file or create_file.'; continue; }
      status(id, 'checking');
      const checked = await check();
      if (!checked.ok) { problem = checked.out; continue; }
      copyParts(APP, join(VERSIONS, String(id)), PARTS);
      copyParts(WORK, APP, PARTS);
      for (const old of readdirSync(VERSIONS).map(Number).sort((a, b) => b - a).slice(KEEP)) rmSync(join(VERSIONS, String(old)), { recursive: true, force: true });
      status(id, 'live', written.summary);
      tell(`${written.summary}\n\nIt is live. To go back, open Sources and undo the last app change.`);
      return restart();
    }
    throw new Error(problem);
  } catch (error) {
    console.error('evolve', id, (error as Error).message);
    status(id, 'failed', (error as Error).message.slice(-1000));
    tell('That change to the app did not pass the checks, so nothing was replaced. Try describing it in a smaller step.');
  } finally {
    await command('sprite-env', ['keep-awake', '--release'], { cwd: DATA_DIR, timeout: 10_000 });
  }
}

export const canEvolve = () => !!process.env.TRAINBOARD_EVOLVE;

export function requestEvolution(request: string) {
  if (!canEvolve()) throw new UserError('Changing the app is only enabled on the Sprite.');
  if (one("SELECT 1 FROM evolutions WHERE status IN ('queued', 'working', 'checking')")) throw new UserError('Another app change is still running. Wait for it to finish.');
  run('INSERT INTO evolutions (request) VALUES (?)', request);
}

let busy = false;
/** Called by the server after each conversation: the coach only queues the request, because its own process ends with the answer. */
export function runQueued() {
  const next = one("SELECT id, request FROM evolutions WHERE status = 'queued' ORDER BY id LIMIT 1");
  if (busy || !next) return;
  busy = true;
  void evolve(next.id as number, next.request as string).finally(() => { busy = false; });
}

/** A change cut short by a restart never replaced anything. */
export function recoverEvolutions() {
  for (const r of all("SELECT id FROM evolutions WHERE status IN ('working', 'checking')")) {
    status(r.id as number, 'failed', 'interrupted');
    tell('The app restarted in the middle of a change, so nothing was replaced. Ask me again.');
  }
}

const lastLive = () => one("SELECT id, summary FROM evolutions WHERE status = 'live' ORDER BY id DESC LIMIT 1");

export function evolutionState() {
  const live = lastLive();
  return {
    running: one("SELECT id, request, status FROM evolutions WHERE status IN ('queued', 'working', 'checking') LIMIT 1") ?? null,
    last: live && existsSync(join(VERSIONS, String(live.id))) ? live : null,
  };
}

export function undoEvolution() {
  const { last, running } = evolutionState();
  if (running) throw new UserError('Wait for the current app change to finish.');
  if (!last) throw new UserError('There is no app change to undo.');
  copyParts(join(VERSIONS, String(last.id)), APP, PARTS);
  rmSync(join(VERSIONS, String(last.id)), { recursive: true, force: true });
  status(last.id as number, 'undone');
  restart();
}
