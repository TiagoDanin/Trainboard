// MCP server (stdio, newline-delimited JSON-RPC) that `claude -p` starts. These tools are all the coach can touch.
import { createInterface } from 'node:readline';
import { buildScreen, CATALOG, deletePage, ICONS, listPages, saveLayout, savePage, SIZES, THEMES } from './blocks.ts';
import { openReadOnly } from './db.ts';
import { requestEvolution } from './evolve.ts';
import { KINDS, propose } from './records.ts';
import { proposeRoutines } from './routines.ts';
import { UserError } from './util.ts';

const MAX_ROWS = 200;
const pages = () => listPages().map((p) => p.id).join(', ');
const page = { type: 'string', description: `Page id. Now: ${pages()}` };
const title = { type: 'string', description: 'Headline with the conclusion, up to 45 characters. Omit to let the app write it.' };
const blocks = {
  type: 'array', items: {
    type: 'object', required: ['type', 'size'],
    properties: {
      type: { type: 'string', enum: Object.keys(CATALOG) }, size: { type: 'string', enum: Object.keys(SIZES) },
      exercise: { type: 'string' }, sport: { type: 'string' }, days: { type: 'integer' }, title: { type: 'string' }, text: { type: 'string' },
      items: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, value: { type: 'string' } }, required: ['name', 'value'] } },
    },
  },
};
const summary = (id: string) => buildScreen(id).blocks.map((b) => [b.label, b.value, b.unit, b.meta].filter(Boolean).join(' ')).join(' | ');

type Args = Record<string, unknown>;
const TOOLS = [
  {
    name: 'query', description: `Runs one SELECT on the SQLite database with the athlete's data (up to ${MAX_ROWS} rows).`,
    inputSchema: { type: 'object', properties: { sql: { type: 'string' } }, required: ['sql'] },
    call({ sql }: Args) {
      // SELECT-only on a read-only handle: ATTACH and writes are both out of reach.
      if (!/^\s*(select|with)\b/i.test(String(sql))) throw new UserError('Only SELECT is allowed.');
      const db = openReadOnly();
      try {
        const rows = [];
        for (const row of db.prepare(String(sql)).iterate()) if (rows.push(row) >= MAX_ROWS) break;
        return JSON.stringify(rows);
      } finally { db.close(); }
    },
  },
  {
    name: 'view_board', description: 'Shows a page: `requests` is the layout that build_board accepts, `blocks` has the numbers already computed.',
    inputSchema: { type: 'object', properties: { page }, required: ['page'] },
    call: (a: Args) => JSON.stringify(buildScreen(String(a.page))),
  },
  {
    name: 'build_board',
    description: `Replaces the blocks of any page. To change, add or remove a single block, read the page with view_board and send its requests back with that change. Below the photo there is a grid of 4 columns × 2 rows (8 cells): small=1 cell, wide=2 across, tall=2 down, large=2×2. Up to 4 extra blocks can use size "side", tall panels in a row over the photo: use all 4, most important first, because a smaller screen keeps the first ones there and moves the others below the grid. Blocks: ${
      Object.entries(CATALOG).map(([k, d]) => `${k} (${d.help})`).join('; ')}.`,
    inputSchema: { type: 'object', required: ['page', 'blocks'], properties: { page, title, blocks } },
    call(a: Args) {
      const id = String(a.page);
      saveLayout(id, a.title, a.blocks);
      return `Page ${id} built. Computed: ${summary(id)}`;
    },
  },
  {
    name: 'save_page',
    description: 'Adds a page to the navigation, with its blocks (same rules as build_board). With an id, it only renames that page or changes its icon or theme. The theme picks the photo and the numbers over it.',
    inputSchema: {
      type: 'object', required: ['name'],
      properties: {
        id: { type: 'string', description: 'Only to edit an existing page' }, name: { type: 'string', description: 'Up to 16 characters' },
        icon: { type: 'string', enum: ICONS }, theme: { type: 'string', enum: THEMES }, title, blocks,
      },
    },
    call(a: Args) {
      const id = savePage(a);
      return `Page ${id} saved. Computed: ${summary(id)}`;
    },
  },
  {
    name: 'delete_page', description: 'Removes a page that was added. The built-in pages stay. Only when asked for.',
    inputSchema: { type: 'object', properties: { page }, required: ['page'] },
    call(a: Args) {
      deletePage(a.page);
      return `Page today is open now; ${a.page} was deleted.`;
    },
  },
  {
    name: 'evolve_app',
    description: 'Changes the code of the app itself: a new kind of block or chart, another calculation, a new behaviour, a visual fix. Use it when the existing blocks cannot do it. An engineer that only sees your text does the work in a few minutes, and it goes live by itself if every check passes.',
    inputSchema: {
      type: 'object', required: ['request'],
      properties: { request: { type: 'string', description: 'Complete brief in English: what to build, which data (tables and columns), how it should look and where it appears. No personal details.' } },
    },
    call(a: Args) {
      const request = typeof a.request === 'string' ? a.request.trim().slice(0, 4000) : '';
      if (request.length < 20) throw new UserError('Describe the change in full.');
      requestEvolution(request);
      return 'Started. Tell the athlete it takes a few minutes and that you will write here when it is live. Do not say it is done.';
    },
  },
  {
    name: 'propose_record',
    description: `Creates a card for the athlete to check and save. Nothing is stored without that confirmation. Kinds and values: ${
      Object.entries(KINDS).map(([k, t]) => `${k} (${Object.keys(t.fields).join(', ')})`).join('; ')}. Include only what is readable or was said.`,
    inputSchema: {
      type: 'object', required: ['kind', 'values'],
      properties: {
        kind: { type: 'string', enum: Object.keys(KINDS) }, date: { type: 'string', description: 'YYYY-MM-DD; defaults to today' },
        source: { type: 'string', description: 'For a measurement: the scale or app (fitdays, samsung...)' },
        sport: { type: 'string', description: 'Only for an activity' }, values: { type: 'object', additionalProperties: { type: 'number' } },
      },
    },
    call: (a: Args) => `Card ${propose(String(a.kind), a)} created. Tell the athlete to check it and save.`,
  },
  {
    name: 'propose_routines',
    description: 'Drafts routines for the Hevy app: a card shows them and the athlete taps "Send to Hevy". Put every routine of the request in one call; a new call replaces the card that is waiting. Exercise ids come from hevy_exercises, routine ids from hevy_routines.',
    inputSchema: {
      type: 'object', required: ['routines'],
      properties: {
        routines: {
          type: 'array', items: {
            type: 'object', required: ['title', 'exercises'],
            properties: {
              title: { type: 'string' }, replaces: { type: 'string', description: 'Id of the routine to overwrite. Omit to create a new one.' },
              exercises: {
                type: 'array', items: {
                  type: 'object', required: ['id', 'sets'],
                  properties: {
                    id: { type: 'string', description: 'hevy_exercises.id' }, rest_seconds: { type: 'integer' }, note: { type: 'string' },
                    sets: {
                      type: 'array', description: 'One entry per group of equal sets', items: {
                        type: 'object', properties: {
                          count: { type: 'integer' }, type: { type: 'string', enum: ['warmup', 'normal', 'failure', 'dropset'] },
                          weight_kg: { type: 'number' }, reps: { type: 'integer', description: 'Reps, or the bottom of the range' },
                          reps_to: { type: 'integer', description: 'Top of the range' }, meters: { type: 'integer' }, seconds: { type: 'integer' },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
    call: (a: Args) => `Card ${proposeRoutines(a.routines)} created. Nothing is in Hevy yet: tell the athlete to check the card and tap "Send to Hevy".`,
  },
];

function handle(method: string, params: { name?: string; arguments?: Args; protocolVersion?: string }) {
  if (method === 'initialize') {
    return { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'trainboard', version: '0.2.0' } };
  }
  if (method === 'tools/list') return { tools: TOOLS.map(({ call: _, ...tool }) => tool) };
  if (method === 'tools/call') {
    const tool = TOOLS.find((t) => t.name === params.name);
    if (!tool) return { content: [{ type: 'text', text: 'Unknown tool.' }], isError: true };
    try {
      return { content: [{ type: 'text', text: tool.call(params.arguments ?? {}) }] };
    } catch (error) {
      return { content: [{ type: 'text', text: (error as Error).message }], isError: true };
    }
  }
  if (method === 'ping') return {};
  return undefined;
}

createInterface({ input: process.stdin }).on('line', (line) => {
  if (!line.trim()) return;
  const { id, method, params } = JSON.parse(line);
  if (id === undefined) return;
  const result = handle(method, params ?? {});
  const reply = result ? { result } : { error: { code: -32601, message: 'Method not found' } };
  process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id, ...reply })}\n`);
});
