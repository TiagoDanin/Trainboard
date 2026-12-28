// The tools of the coach. They are all it can touch.
import { execFile } from 'node:child_process';
import { join } from 'node:path';
import type { Tool } from './bedrock.ts';
import { buildScreen, CATALOG, deletePage, ICONS, listPages, saveLayout, savePage, SIZES, THEMES } from './blocks.ts';
import { DATA_DIR } from './db.ts';
import { requestEvolution } from './evolve.ts';
import { KINDS, propose } from './records.ts';
import { proposedTitles, proposeRoutines } from './routines.ts';
import { UserError } from './util.ts';

const QUERY_TIMEOUT = 10_000;
// A getter, because the pages change while the server runs.
const page = { type: 'string', get description() { return `Page id. Now: ${listPages().map((p) => p.id).join(', ')}`; } };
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
export const TOOLS: Tool[] = [
  {
    name: 'query', description: "Runs one SELECT on the SQLite database with the athlete's data (up to 200 rows).",
    inputSchema: { type: 'object', properties: { sql: { type: 'string' } }, required: ['sql'] },
    call({ sql }: Args) {
      // SELECT-only on a read-only handle: ATTACH and writes are both out of reach.
      if (!/^\s*(select|with)\b/i.test(String(sql))) throw new UserError('Only SELECT is allowed.');
      return new Promise<string>((done, fail) => {
        const env = { TRAINBOARD_DATA: DATA_DIR, SystemRoot: process.env.SystemRoot } as unknown as NodeJS.ProcessEnv;
        execFile(process.execPath, ['--disable-warning=ExperimentalWarning', join(import.meta.dirname, 'query.ts'), String(sql)], { env, timeout: QUERY_TIMEOUT, maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) => {
          if (error) fail(new UserError(error.killed ? 'The query took too long. Make it simpler.' : stderr.trim() || 'The query failed.'));
          else done(stdout.trim());
        });
      });
    },
  },
  {
    name: 'view_board', description: 'Shows a page: `blocks` is the layout in the format build_board accepts, `computed` is what each block says now.',
    inputSchema: { type: 'object', properties: { page }, required: ['page'] },
    call(a: Args) {
      const { hero, requests } = buildScreen(String(a.page));
      return JSON.stringify({ title: hero.title, blocks: requests, computed: summary(String(a.page)) });
    },
  },
  {
    name: 'build_board',
    description: `Replaces the blocks of any page. To change, add or remove a single block, read the page with view_board and send its blocks back with that change; when the grid is full, make another block smaller or put the new one in place of the least important, and say which. Below the photo there is a grid of 4 columns × 2 rows (8 cells): small=1 cell, wide=2 across, tall=2 down, large=2×2. Up to 4 extra blocks can use size "side", tall panels in a row over the photo: use all 4, most important first, because a smaller screen keeps the first ones there and moves the others below the grid. Blocks: ${
      Object.entries(CATALOG).map(([k, d]) => `${k} (${d.help})`).join('; ')}.`,
    inputSchema: { type: 'object', required: ['page', 'blocks'], properties: { page, title, blocks } },
    call(a: Args) {
      const id = String(a.page);
      const types = () => buildScreen(id).requests.map((r) => r.type);
      const before = types();
      saveLayout(id, a.title, a.blocks);
      const now = types();
      const gone = before.filter((t) => !now.includes(t));
      return `Page ${id} built.${gone.length ? ` Removed from the page: ${gone.join(', ')}. Tell the athlete.` : ''} Computed: ${summary(id)}`;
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
    description: 'Changes the code of the app itself: a new kind of block or chart, another calculation, a new behaviour, a visual fix, a connector for another app or watch (Oura, Whoop, Intervals.icu...). Use it when the existing blocks cannot do it. An engineer that only sees your text does the work in a few minutes, and it goes live by itself if every check passes.',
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
    description: 'Drafts routines for the Hevy app: a card shows them and the athlete taps "Send to Hevy". Put every routine of the request in one call; a new call replaces the card that is waiting. Every exercise is its own entry in exercises, with its own id and only its own sets. Exercise ids come from <recent_lifts> or hevy_exercises, routine ids from hevy_routines. One routine looks like {"title":"Push","weekday":"Monday","exercises":[{"id":"<Hevy id>","rest_seconds":120,"sets":[{"count":1,"type":"warmup","weight_kg":30,"reps":12},{"count":3,"type":"normal","weight_kg":60,"reps":6,"reps_to":8}]},{"id":"<another Hevy id>","rest_seconds":90,"sets":[{"count":3,"type":"normal","weight_kg":20,"reps":10,"reps_to":12}]}]}.',
    inputSchema: {
      type: 'object', required: ['routines'],
      properties: {
        routines: {
          type: 'array', items: {
            type: 'object', required: ['title', 'exercises'],
            properties: {
              title: { type: 'string', description: 'Only the name of the workout. The app adds the day and the date' },
              weekday: { type: 'string', enum: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'], description: 'The day the athlete asked for. Omit when no day was given' }, replaces: { type: 'string', description: 'Id of the routine to overwrite. Omit to create a new one.' },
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
    call: (a: Args) => `Card created with ${proposedTitles(proposeRoutines(a.routines))}. Nothing is in Hevy yet: tell the athlete to check the card and tap "Send to Hevy".`,
  },
];
