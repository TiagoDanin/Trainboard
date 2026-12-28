// The tools of the engineer that changes the app. They only see the source in the working copy: no shell, no network, no data.
import { existsSync, globSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import type { Tool } from './bedrock.ts';

const EDITABLE = ['server', 'web'];
const READABLE = [...EDITABLE, 'package.json', 'tsconfig.json', 'vite.config.ts', 'README.md'];
const TEXT = /\.(tsx?|css|html|json|md|svg)$/;
const MAX_CHARS = 60_000;
const MAX_MATCHES = 80;

const path = { type: 'string', description: 'Path from the root of the source, such as server/blocks.ts' };
const object = (properties: object, required: string[]) => ({ type: 'object', properties, required });

export function engineerTools(root: string, locked: string[]): Tool[] {
  const inside = (value: unknown, allowed: string[]) => {
    const name = relative(root, resolve(root, String(value))).split(sep).join('/');
    if (!allowed.includes(name.split('/')[0])) throw new Error(`${value} is out of reach. Allowed: ${allowed.join(', ')}.`);
    return name;
  };
  const read = (name: string) => {
    if (!TEXT.test(name) || !existsSync(join(root, name))) throw new Error(`${name} is not a text file of this project. Use list_files.`);
    return readFileSync(join(root, name), 'utf8').replaceAll('\r\n', '\n');
  };
  const write = (value: unknown, change: (name: string) => string) => {
    const name = inside(value, EDITABLE);
    if (locked.includes(name)) throw new Error(`${name} is locked.`);
    if (!TEXT.test(name)) throw new Error('Only text files can be written.');
    const body = change(name);
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), body);
    return `${name} saved.`;
  };
  const files = () => [...READABLE.filter((f) => TEXT.test(f)), ...globSync(EDITABLE.map((d) => `${d}/**/*`), { cwd: root }).map((f) => f.split(sep).join('/')).filter((f) => TEXT.test(f))].sort();

  return [
    { name: 'list_files', description: 'Lists every source file.', inputSchema: object({}, []), call: () => files().join('\n') },
    {
      name: 'search', description: `Finds the lines that contain a text, in every source file (up to ${MAX_MATCHES}).`,
      inputSchema: object({ text: { type: 'string', description: 'Exact text, not a pattern' } }, ['text']),
      call({ text }) {
        if (!text) throw new Error('Give a text to search for.');
        const found = files().filter((f) => existsSync(join(root, f))).flatMap((f) => read(f).split('\n').flatMap((line, i) => (line.includes(text) ? [`${f}:${i + 1}: ${line.trim().slice(0, 240)}`] : [])));
        return found.slice(0, MAX_MATCHES).join('\n') || 'Nothing found.';
      },
    },
    {
      name: 'read_file', description: 'Reads a file.', inputSchema: object({ path, from_line: { type: 'integer', description: 'Only for the rest of a file that was cut' } }, ['path']),
      call({ path: value, from_line }) {
        const body = read(inside(value, READABLE)).split('\n').slice(Math.max(0, (from_line ?? 1) - 1)).join('\n');
        if (body.length <= MAX_CHARS) return body;
        const cut = body.slice(0, MAX_CHARS);
        return `${cut}\n[cut here: read on with from_line ${(from_line ?? 1) + cut.split('\n').length - 1}]`;
      },
    },
    {
      name: 'edit_file', description: 'Replaces a text that appears exactly once in the file. Copy old_text from read_file, with its indentation.',
      inputSchema: object({ path, old_text: { type: 'string' }, new_text: { type: 'string' } }, ['path', 'old_text', 'new_text']),
      call: ({ path: value, old_text, new_text }) => write(value, (name) => {
        const parts = read(name).split(String(old_text));
        if (!old_text || parts.length !== 2) throw new Error(`old_text appears ${old_text ? parts.length - 1 : 0} times in ${name}. It must appear exactly once: read the file again and include more lines around it.`);
        return parts.join(String(new_text));
      }),
    },
    {
      name: 'create_file', description: 'Creates a new file. To change one that exists, use edit_file.', inputSchema: object({ path, content: { type: 'string' } }, ['path', 'content']),
      call: ({ path: value, content }) => write(value, (name) => {
        if (existsSync(join(root, name))) throw new Error(`${name} already exists. Use edit_file.`);
        return String(content);
      }),
    },
  ];
}
