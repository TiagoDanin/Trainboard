import { createReadStream, createWriteStream, existsSync, rmSync, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { extname, join, resolve, sep } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { checkPassword, checkToken, cookie, createToken, isLoggedIn } from './auth.ts';
import { buildScreen, deletePage, listPages } from './blocks.ts';
import { claudeAccess, talk, type CoachEvent, type Photo } from './coach.ts';
import { all, DATA_DIR, one, openVault, run } from './db.ts';
import { canEvolve, evolutionState, recoverEvolutions, runQueued, undoEvolution } from './evolve.ts';
import { answerProposal, KINDS } from './records.ts';
import { sendRoutines, syncRoutines } from './routines.ts';
import { importSamsung } from './samsung.ts';
import { connectStrava, sourceStatus, syncHevy, syncStrava } from './sources.ts';
import { UserError } from './util.ts';

const PORT = Number(process.env.PORT ?? 8080);
const DIST = resolve(import.meta.dirname, '../dist');
const MAX_JSON = 8 * 1024 * 1024;
const MAX_ZIP = 1024 * 1024 * 1024;
const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.woff2': 'font/woff2',
};
const vault = openVault();

const host = (req: IncomingMessage) => String(req.headers['x-forwarded-host'] ?? req.headers.host);
const isLocal = (req: IncomingMessage) => /^(localhost|127\.0\.0\.1)(:|$)/.test(host(req));
const origin = (req: IncomingMessage) => `${isLocal(req) ? 'http' : 'https'}://${host(req)}`;

function json(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }).end(JSON.stringify(body));
}

async function readJson(req: IncomingMessage) {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_JSON) throw new UserError('The file is too large.');
    chunks.push(chunk);
  }
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString() || '{}');
    if (body && typeof body === 'object') return body as Record<string, unknown>;
  } catch { /* handled below */ }
  throw new UserError('Invalid request.');
}

const secret = (value: unknown, name: string) => {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!/^[\x21-\x7e]{4,400}$/.test(text)) throw new UserError(`The ${name} looks incomplete. Copy and paste it again.`);
  return text;
};

async function state() {
  const access = await claudeAccess(vault);
  return {
    sources: { ...sourceStatus(vault), claude: { connected: !!access, via: access?.via } },
    messages: all('SELECT id, role, body, photo FROM (SELECT * FROM messages ORDER BY id DESC LIMIT 60) ORDER BY id'),
    proposals: all("SELECT id, kind, data FROM proposals WHERE status = 'pending' ORDER BY id").map((p) => ({ ...p, data: JSON.parse(p.data as string) })),
    kinds: KINDS, pages: listPages(), evolution: { enabled: canEvolve(), ...evolutionState() },
  };
}

function board(id: unknown) {
  const { requests: _, ...rest } = buildScreen(String(id));
  return rest;
}

recoverEvolutions();
runQueued(vault);
// An account connected before the coach could write routines has no exercise list yet.
if (vault.get('hevy') && !one('SELECT 1 FROM hevy_exercises LIMIT 1')) syncHevy(vault.get('hevy')!).catch((e) => console.error('hevy', e.message));

let talking = false;
async function chat(req: IncomingMessage, res: ServerResponse) {
  const body = await readJson(req);
  const text = typeof body.text === 'string' ? body.text.trim().slice(0, 4000) : '';
  const photo = body.photo as Photo | undefined;
  if (photo && (!/^image\/(jpeg|png|webp)$/.test(photo.type) || !/^[A-Za-z0-9+/]+=*$/.test(photo.base64))) throw new UserError('Send the photo as JPG, PNG or WebP.');
  if (!text && !photo) throw new UserError('Write a message.');
  if (talking) throw new UserError('The coach is still answering the previous message.');
  talking = true;
  const abort = new AbortController();
  res.on('close', () => { if (!res.writableEnded) abort.abort(); });
  res.writeHead(200, { 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store', 'x-accel-buffering': 'no' });
  const emit = (e: CoachEvent) => { if (!res.destroyed) res.write(`${JSON.stringify(e)}\n`); };
  const asked = text || 'Log the data in this photo.';
  try {
    // A routine may have been edited on the phone. A slow Hevy must not hold the answer.
    const key = vault.get('hevy');
    if (key) await Promise.race([syncRoutines(key).catch(() => {}), new Promise((r) => setTimeout(r, 3000))]);
    const answer = await talk(vault, asked, String(body.screen ?? 'today'), photo, emit, abort.signal);
    // Saved only after an answer, so a failed message can be sent again without polluting the history. The photo itself is not kept.
    run('INSERT INTO messages (role, body, photo) VALUES (?, ?, ?)', 'athlete', asked, photo ? 1 : 0);
    run('INSERT INTO messages (role, body) VALUES (?, ?)', 'coach', answer);
    emit({ t: 'done' });
  } catch (error) {
    if (!(error instanceof UserError) && !abort.signal.aborted) console.error(error);
    emit({ t: 'error', v: error instanceof UserError ? error.message : 'The coach could not answer. Try again.' });
  } finally {
    talking = false;
    runQueued(vault);
    res.end();
  }
}

let importing = false;
async function samsung(req: IncomingMessage) {
  if (Number(req.headers['content-length']) > MAX_ZIP) throw new UserError('The zip is over 1 GB.');
  if (importing) throw new UserError('An import is already running.');
  importing = true;
  const file = join(DATA_DIR, 'samsung.zip');
  let size = 0;
  const limit = new Transform({
    transform(chunk, _, done) {
      size += chunk.length;
      done(size > MAX_ZIP ? new UserError('The zip is over 1 GB.') : null, chunk);
    },
  });
  try {
    await pipeline(req, limit, createWriteStream(file, { mode: 0o600 }));
    return await importSamsung(file);
  } finally {
    importing = false;
    rmSync(file, { force: true });
  }
}

type Route = (req: IncomingMessage, url: URL) => Promise<unknown> | unknown;
const ROUTES: Record<string, Route> = {
  'GET /api/state': state,
  'GET /api/board': (_, url) => board(url.searchParams.get('screen')),
  'POST /api/board/undo': async (req) => {
    const { screen } = await readJson(req);
    // The first layout of an added page has nothing before it, so a repeated undo must not empty the page.
    if (board(screen).byCoach) run('DELETE FROM layouts WHERE id = (SELECT max(id) FROM layouts WHERE screen = ?)', String(screen));
    return board(screen);
  },
  'POST /api/pages/delete': async (req) => { deletePage((await readJson(req)).id); return {}; },
  'POST /api/app/undo': () => { undoEvolution(); return {}; },
  'POST /api/proposal': async (req) => {
    const b = await readJson(req);
    if (b.action === 'send') { await sendRoutines(Number(b.id), vault.get('hevy')); return {}; }
    answerProposal(Number(b.id), String(b.action), b.values as Record<string, unknown>);
    return {};
  },
  'POST /api/sources/claude': async (req) => {
    const token = secret((await readJson(req)).token, 'token');
    if (!token.startsWith('sk-ant-')) throw new UserError('A Claude token starts with sk-ant-. Create one with "claude setup-token".');
    vault.set('claude', token);
    return {};
  },
  'POST /api/sources/hevy': async (req) => {
    const given = (await readJson(req)).key;
    const key = given ? secret(given, 'key') : vault.get('hevy');
    if (!key) throw new UserError('Paste the Hevy key.');
    const saved = await syncHevy(key);
    vault.set('hevy', key);
    return { summary: `${saved.workouts} workouts imported` };
  },
  'POST /api/sources/strava': async (req) => {
    const b = await readJson(req);
    if (b.id || b.secret) {
      vault.set('strava_id', secret(b.id, 'Client ID'));
      vault.set('strava_secret', secret(b.secret, 'Client Secret'));
      vault.del('strava_refresh');
    }
    if (vault.get('strava_refresh')) return { summary: `${(await syncStrava(vault)).activities} activities imported` };
    if (!vault.get('strava_id')) throw new UserError('Fill in the Client ID and the Client Secret.');
    const url = new URL('https://www.strava.com/oauth/authorize');
    url.search = new URLSearchParams({
      client_id: vault.get('strava_id')!, response_type: 'code', redirect_uri: `${origin(req)}/api/strava/callback`,
      scope: 'activity:read_all', state: createToken(vault, 'strava', 600_000),
    }).toString();
    return { authorize: url.href };
  },
  'POST /api/sources/samsung': async (req) => ({ summary: `${(await samsung(req)).days} days imported` }),
};

async function stravaCallback(url: URL, res: ServerResponse) {
  let result = 'ok';
  try {
    if (!checkToken(vault, 'strava', url.searchParams.get('state') ?? undefined)) throw new UserError('invalid state');
    await connectStrava(vault, String(url.searchParams.get('code')));
    await syncStrava(vault);
  } catch (error) {
    console.error('strava', (error as Error).message);
    result = 'error';
  }
  res.writeHead(302, { location: `/?strava=${result}` }).end();
}

let loginQueue = Promise.resolve();
async function login(req: IncomingMessage, res: ServerResponse) {
  const { password } = await readJson(req);
  const stored = vault.get('password');
  // One attempt at a time, and a second of wait per miss, makes guessing pointless without locking the owner out.
  const attempt = loginQueue.then(async () => {
    const ok = !!stored && typeof password === 'string' && password.length < 200 && checkPassword(password, stored);
    if (!ok) await new Promise((r) => setTimeout(r, 1000));
    return ok;
  });
  loginQueue = attempt.then(() => {});
  if (!(await attempt)) return json(res, 401, { error: 'Wrong password.' });
  res.setHeader('set-cookie', cookie(createToken(vault, 'session'), !isLocal(req)));
  json(res, 200, {});
}

function serveStatic(url: URL, res: ServerResponse) {
  let file = resolve(DIST, `.${decodeURIComponent(url.pathname)}`);
  if (!file.startsWith(DIST + sep) || !existsSync(file) || !statSync(file).isFile()) {
    if (extname(url.pathname)) return void res.writeHead(404).end();
    file = join(DIST, 'index.html');
  }
  res.writeHead(200, {
    'content-type': MIME[extname(file)] ?? 'application/octet-stream',
    'cache-control': url.pathname.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
  });
  createReadStream(file).pipe(res);
}

createServer(async (req, res) => {
  res.setHeader('x-content-type-options', 'nosniff');
  res.setHeader('referrer-policy', 'same-origin');
  res.setHeader('x-robots-tag', 'noindex');
  res.setHeader('content-security-policy', "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
  try {
    const url = new URL(req.url ?? '/', 'http://x');
    if (!url.pathname.startsWith('/api/')) return serveStatic(url, res);
    if (req.method === 'POST' && req.headers.origin !== origin(req)) return json(res, 403, { error: 'Origin not allowed.' });
    const route = `${req.method} ${url.pathname}`;
    if (route === 'POST /api/login') return await login(req, res);
    if (!isLoggedIn(vault, req)) return json(res, 401, { error: 'Sign in with the password.' });
    if (route === 'POST /api/logout') return void res.writeHead(204, { 'set-cookie': cookie('', !isLocal(req)) }).end();
    if (route === 'POST /api/chat') return await chat(req, res);
    if (route === 'GET /api/strava/callback') return await stravaCallback(url, res);
    const handler = Object.hasOwn(ROUTES, route) ? ROUTES[route] : undefined;
    if (!handler) return json(res, 404, { error: 'Not found.' });
    json(res, 200, await handler(req, url));
  } catch (error) {
    if (!(error instanceof UserError)) console.error(error);
    if (res.headersSent) return void res.end();
    json(res, error instanceof UserError ? 400 : 500, { error: error instanceof UserError ? error.message : 'Something failed on the server. Try again.' });
  }
}).listen(PORT, '0.0.0.0', () => console.log(`trainboard on ${PORT}, data ${one('SELECT count(*) n FROM sets')!.n} sets`));
