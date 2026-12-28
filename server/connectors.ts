// Data sources the coach can add. Each file in server/connectors/ describes one service; this file does the rest:
// the form in Sources, the OAuth login, the keys and saving the rows. It is locked, so a new source only fetches and converts.
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { checkToken, createToken } from './auth.ts';
import { db, one, recordSync, transaction, type Vault } from './db.ts';
import { SPORTS } from './exercises.ts';
import { dedupe } from './sources.ts';
import { num, SINCE, UserError } from './util.ts';

type Maybe = number | null | undefined;
/** `id` is the id of the activity in the service. Dates and times are local: 'YYYY-MM-DD' and 'HH:MM'. */
export type FoundActivity = { id: string; date: string; time: string; sport: string; title?: string | null; km?: Maybe; seconds?: Maybe; kcal?: Maybe; temp_c?: Maybe; avg_hr?: Maybe };
export type FoundDay = { date: string; steps?: Maybe; km?: Maybe; kcal?: Maybe; resting_hr?: Maybe; sleep_min?: Maybe; sleep_score?: Maybe; water_l?: Maybe };
export type FoundMeasurement = { date: string; weight_kg?: Maybe; fat_pct?: Maybe; lean_mass_kg?: Maybe; muscle_mass_kg?: Maybe; waist_cm?: Maybe };
/** Leave out what the service does not know. Never send a zero for a missing value. */
export type Found = { activities?: FoundActivity[]; days?: FoundDay[]; measurements?: FoundMeasurement[] };

type Info = { name: string; help: string };
/** Three ways in: a key the athlete pastes, an OAuth login, or a text file exported by the service (CSV, JSON, XML). */
export type Connector = Info & (
  | { kind: 'key'; fields: { name: string; label: string; hidden?: boolean }[]; load: (keys: Record<string, string>, since: string) => Promise<Found> }
  | { kind: 'oauth'; authorizeUrl: string; tokenUrl: string; scope: string; extra?: Record<string, string>; load: (accessToken: string, since: string) => Promise<Found> }
  | { kind: 'file'; accept: string; parse: (text: string) => Found }
);

const DIR = join(import.meta.dirname, 'connectors');
const TIMEOUT = 30_000;
const CONNECT_TTL = 600_000;
const TABLES = {
  activities: ['km', 'seconds', 'kcal', 'temp_c', 'avg_hr'],
  days: ['steps', 'km', 'kcal', 'resting_hr', 'sleep_min', 'sleep_score', 'water_l'],
  measurements: ['weight_kg', 'fat_pct', 'lean_mass_kg', 'muscle_mass_kg', 'waist_cm'],
};

/** The file name is the id: it names the rows in the database and the keys in the vault. */
export const CONNECTORS: Record<string, Connector> = {};
for (const file of existsSync(DIR) ? readdirSync(DIR).filter((f) => /^[a-z0-9-]+\.ts$/.test(f)) : []) {
  const found = (await import(pathToFileURL(join(DIR, file)).href)).default as Connector | undefined;
  if (!found?.name || !found.help || !['key', 'oauth', 'file'].includes(found.kind)) throw new Error(`server/connectors/${file} must export a Connector as default.`);
  CONNECTORS[file.slice(0, -3)] = found;
}

const connector = (id: unknown) => {
  const name = String(id);
  if (!Object.hasOwn(CONNECTORS, name)) throw new UserError('This source does not exist.');
  return CONNECTORS[name];
};
const OAUTH_FIELDS = [{ name: 'id', label: 'Client ID' }, { name: 'secret', label: 'Client Secret', hidden: true }];
const fieldsOf = (c: Connector) => (c.kind === 'key' ? c.fields : c.kind === 'oauth' ? OAUTH_FIELDS : []);

export function connectorStatus(vault: Vault) {
  return Object.entries(CONNECTORS).map(([id, c]) => ({
    id, name: c.name, help: c.help, kind: c.kind, accept: c.kind === 'file' ? c.accept : undefined, fields: fieldsOf(c),
    connected: c.kind === 'key' ? c.fields.every((f) => vault.get(`${id}_${f.name}`)) : c.kind === 'oauth' && !!vault.get(`${id}_refresh`),
    filled: c.kind === 'oauth' && !!vault.get(`${id}_id`) && !!vault.get(`${id}_secret`),
    synced: (one('SELECT at FROM syncs WHERE source = ?', id)?.at as string | undefined)?.slice(0, 10) ?? null,
  }));
}

export function saveFound(source: string, found: Found) {
  const real = (date: string) => /^\d{4}-\d\d-\d\d$/.test(date) && date >= SINCE;
  const save = (table: keyof typeof TABLES, keys: string[], conflict: string, rows: (string | number | null)[][]) => {
    const values = TABLES[table];
    const columns = [...keys, ...values, 'source'];
    // A value the service no longer sends never erases one that is known.
    const statement = db.prepare(`INSERT INTO ${table} (${columns}) VALUES (${columns.map(() => '?')}) ON CONFLICT (${conflict}) DO UPDATE SET ${
      [...keys.filter((k) => !conflict.includes(k)).map((k) => `${k} = excluded.${k}`), ...values.map((v) => `${v} = COALESCE(excluded.${v}, ${v})`)]}`);
    for (const row of rows) statement.run(...row, source);
    return rows.length;
  };
  const numbers = (table: keyof typeof TABLES, row: object) => TABLES[table].map((c) => num((row as Record<string, unknown>)[c]));
  const activities = (found.activities ?? []).filter((a) => real(a.date) && /^\d\d:\d\d$/.test(a.time) && a.id);
  let saved = '';
  transaction(() => {
    const counts = {
      activities: save('activities', ['ext_id', 'date', 'time', 'sport', 'title'], 'source, ext_id',
        activities.map((a) => [String(a.id), a.date, a.time, Object.hasOwn(SPORTS, a.sport) ? a.sport : 'other', a.title ?? null, ...numbers('activities', a)])),
      days: save('days', ['date'], 'date', (found.days ?? []).filter((d) => real(d.date)).map((d) => [d.date, ...numbers('days', d)])),
      measurements: save('measurements', ['date'], 'date, source', (found.measurements ?? []).filter((m) => real(m.date)).map((m) => [m.date, ...numbers('measurements', m)])),
    };
    dedupe();
    saved = Object.entries(counts).filter(([, n]) => n).map(([what, n]) => `${n} ${what}`).join(', ') || 'Nothing new';
    recordSync(source, saved);
  });
  return saved;
}

async function token(vault: Vault, id: string, grant: Record<string, string>) {
  const c = connector(id);
  if (c.kind !== 'oauth') throw new UserError(`${c.name} has no login.`);
  const res = await fetch(c.tokenUrl, {
    method: 'POST', signal: AbortSignal.timeout(TIMEOUT),
    body: new URLSearchParams({ client_id: vault.get(`${id}_id`)!, client_secret: vault.get(`${id}_secret`)!, ...grant }),
  });
  if (!res.ok) throw new UserError(`${c.name} refused the connection. Check the Client ID and Client Secret and authorize again.`);
  const body = (await res.json()) as { access_token: string; refresh_token?: string };
  if (body.refresh_token) vault.set(`${id}_refresh`, body.refresh_token);
  return body.access_token;
}

const callbackOf = (origin: string) => `${origin}/api/connectors/callback`;

/** Saves what was typed and imports. An OAuth service without a login yet answers with the address to authorize on. */
export async function sync(vault: Vault, id: string, values: Record<string, unknown>, origin: string): Promise<{ summary?: string; authorize?: string }> {
  const c = connector(id);
  if (c.kind === 'file') {
    if (typeof values.text !== 'string' || !values.text) throw new UserError('Choose the file.');
    return { summary: saveFound(id, c.parse(values.text)) };
  }
  for (const { name, label } of fieldsOf(c)) {
    const value = typeof values[name] === 'string' ? values[name].trim() : '';
    if (!value && !vault.get(`${id}_${name}`)) throw new UserError(`Fill in the ${label}.`);
    if (!value) continue;
    if (!/^[\x21-\x7e]{1,2000}$/.test(value)) throw new UserError(`The ${label} looks incomplete. Copy and paste it again.`);
    vault.set(`${id}_${name}`, value);
    if (c.kind === 'oauth') vault.del(`${id}_refresh`);
  }
  try {
    if (c.kind === 'key') return { summary: saveFound(id, await c.load(Object.fromEntries(c.fields.map((f) => [f.name, vault.get(`${id}_${f.name}`)!])), SINCE)) };
    const refresh = vault.get(`${id}_refresh`);
    if (refresh) return { summary: saveFound(id, await c.load(await token(vault, id, { grant_type: 'refresh_token', refresh_token: refresh }), SINCE)) };
  } catch (error) {
    if (error instanceof UserError) throw error;
    console.error(id, (error as Error).message);
    throw new UserError(`${c.name} did not answer as expected. Check the key and try again.`);
  }
  const url = new URL(c.authorizeUrl);
  for (const [key, value] of Object.entries({
    ...c.extra, client_id: vault.get(`${id}_id`)!, response_type: 'code', redirect_uri: callbackOf(origin), scope: c.scope, state: createToken(vault, `connect-${id}`, CONNECT_TTL),
  })) url.searchParams.set(key, value);
  return { authorize: url.href };
}

/** The service sends the athlete back here. The signed state says which connector asked. */
export async function finishLogin(vault: Vault, params: URLSearchParams, origin: string) {
  const id = Object.keys(CONNECTORS).find((k) => checkToken(vault, `connect-${k}`, params.get('state') ?? undefined));
  const code = params.get('code');
  if (!id || !code) throw new UserError('The login was not completed.');
  const access = await token(vault, id, { grant_type: 'authorization_code', code, redirect_uri: callbackOf(origin) });
  const c = connector(id);
  if (c.kind === 'oauth') saveFound(id, await c.load(access, SINCE));
}
