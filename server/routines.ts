// Hevy routines the coach drafts. The coach only writes a proposal; the server sends it to Hevy after the user confirms.
import { ATHLETE } from './athlete.ts';
import { all, one, run, transaction } from './db.ts';
import { exerciseKey } from './exercises.ts';
import { addDays, today, UserError, weekday } from './util.ts';

const API = 'https://api.hevyapp.com/v1';
const TIMEOUT = 30_000;
const SET_TYPES = ['warmup', 'normal', 'failure', 'dropset'];

export async function hevy<T>(key: string, path: string, method = 'GET', body?: unknown): Promise<T> {
  const res = await fetch(`${API}/${path}`, {
    method, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(TIMEOUT),
    headers: { 'api-key': key, accept: 'application/json', ...(body ? { 'content-type': 'application/json' } : {}) },
  });
  if (res.ok) return (await res.json()) as T;
  const { error } = (await res.json().catch(() => ({}))) as { error?: unknown };
  if (res.status === 403 && error === 'routine-limit-exceeded') throw new UserError('Hevy reached its limit of routines. Ask the coach to replace an old one.');
  if (res.status === 401 || res.status === 403) throw new UserError('Hevy refused the key. Check that it is complete and still active.');
  if (res.status === 400 && method !== 'GET') throw new UserError(`Hevy rejected the routine: ${String(typeof error === 'string' ? error : 'invalid request').slice(0, 200)}`);
  throw new UserError(`Hevy answered with error ${res.status}. Try again in a few minutes.`);
}

/* ---------- local copies the coach can query ---------- */

type Routine = { id: string; title: string; folder_id: number | null; updated_at: string; exercises: unknown[] };
type Template = { id: string; title: string; type: string };

async function pages<T>(key: string, path: string, field: string, size: number) {
  const get = (page: number) => hevy<Record<string, T[]> & { page_count: number }>(key, `${path}?page=${page}&pageSize=${size}`);
  const first = await get(1);
  const rest = await Promise.all(Array.from({ length: Math.max(0, first.page_count - 1) }, (_, i) => get(i + 2)));
  return [first, ...rest].flatMap((p) => p[field]);
}

export async function syncRoutines(key: string) {
  const routines = await pages<Routine>(key, 'routines', 'routines', 10);
  transaction(() => {
    run('DELETE FROM hevy_routines');
    for (const r of routines) run('INSERT INTO hevy_routines VALUES (?,?,?,?,?)', r.id, r.title, r.folder_id, r.updated_at, JSON.stringify(r));
  });
}

export async function syncCatalog(key: string) {
  const templates = await pages<Template>(key, 'exercise_templates', 'exercise_templates', 100);
  transaction(() => {
    for (const t of templates) {
      run('INSERT INTO hevy_exercises (id, name, type) VALUES (?,?,?) ON CONFLICT (id) DO UPDATE SET name = excluded.name, type = excluded.type', t.id, t.title, t.type);
    }
  });
}

/** Links the Hevy ids to the exercise names used in `sets`, so the coach picks the exact exercise already trained. */
export function markUsed(workouts: { date: string; exercises: { title: string; exercise_template_id?: string }[] }[]) {
  for (const w of workouts) {
    for (const e of w.exercises) {
      if (e.exercise_template_id) run("UPDATE hevy_exercises SET exercise = ?1, last_used = ?2 WHERE id = ?3 AND COALESCE(last_used, '') <= ?2", exerciseKey(e.title), w.date, e.exercise_template_id);
    }
  }
}

/* ---------- drafts ---------- */

/** Equal sets travel as one entry with a count. */
export type SetGroup = { count: number; type: string; weight_kg?: number; reps?: number; reps_to?: number; meters?: number; seconds?: number };
export type RoutineDraft = {
  title: string; replaces?: { id: string; title: string }; sent?: boolean;
  exercises: { id: string; name: string; rest: number; note?: string; sets: SetGroup[] }[];
};
export type RoutinesData = { routines: RoutineDraft[]; previous?: unknown[] };

const text = (value: unknown, max: number) => (typeof value === 'string' ? value.trim().slice(0, max) : '');
const list = (value: unknown, name: string, max: number) => {
  if (!Array.isArray(value) || !value.length || value.length > max) throw new UserError(`${name}: give 1 to ${max}.`);
  return value.map((v) => (v ?? {}) as Record<string, unknown>);
};
function amount(value: unknown, name: string, min: number, max: number, whole = true) {
  if (value === undefined || value === null) return undefined;
  const n = Number(value);
  if (!Number.isFinite(n) || n < min || n > max || (whole && !Number.isInteger(n))) throw new UserError(`${name} must be ${whole ? 'a whole number ' : ''}from ${min} to ${max}.`);
  return n;
}

function setGroup(s: Record<string, unknown>, where: string): SetGroup {
  const type = String(s.type ?? 'normal');
  if (!SET_TYPES.includes(type)) throw new UserError(`${where}: set type must be ${SET_TYPES.join(', ')}.`);
  const group: SetGroup = {
    count: amount(s.count, `${where}: count`, 1, 10) ?? 1, type, weight_kg: amount(s.weight_kg, `${where}: weight_kg`, 0, 500, false) || undefined, // 0 is how a model writes "unknown"
    reps: amount(s.reps, `${where}: reps`, 1, 100), reps_to: amount(s.reps_to, `${where}: reps_to`, 1, 100),
    meters: amount(s.meters, `${where}: meters`, 1, 100_000), seconds: amount(s.seconds, `${where}: seconds`, 1, 36_000),
  };
  if (!group.reps && !group.meters && !group.seconds) throw new UserError(`${where}: each set needs reps, meters or seconds.`);
  if (group.reps_to && (!group.reps || group.reps_to < group.reps)) throw new UserError(`${where}: reps_to must not be below reps.`);
  return group;
}

/** A small model gets dates wrong by a day, so it only names the weekday and the app writes the date: "Thu 31/12 · Legs". */
function datedTitle(title: string, asked: unknown) {
  const week = Array.from({ length: 7 }, (_, i) => addDays(today(), i));
  const spoken = week.flatMap((d) => ['en', ATHLETE.language].flatMap((l) => [weekday(d, 'short', l), weekday(d, 'long', l)])).map((w) => w.replace('.', '').toLowerCase());
  const [head, ...rest] = title.split(/\s*·\s*/);
  const name = rest.length && (/\d{1,2}\/\d{1,2}/.test(head) || spoken.includes(head.toLowerCase())) ? rest.join(' · ') : title;
  if (/\d{2}\/\d{2}/.test(name)) throw new UserError(`${title}: leave the date out of the title and give the weekday.`);
  if (!asked) {
    if (name !== title) throw new UserError(`${title}: give the weekday the athlete asked for. The app writes the date.`);
    return name;
  }
  const date = week.find((d) => weekday(d) === asked);
  if (!date) throw new UserError('weekday must be Monday, Tuesday, Wednesday, Thursday, Friday, Saturday or Sunday.');
  const short = weekday(date, 'short', ATHLETE.language).replace('.', '');
  return `${short[0].toUpperCase()}${short.slice(1)} ${date.slice(8)}/${date.slice(5, 7)} · ${name}`;
}

export function validateRoutines(input: unknown): RoutineDraft[] {
  const drafts = list(input, 'routines', 7).map((r): RoutineDraft => {
    if (!text(r.title, 80)) throw new UserError('Every routine needs a title.');
    const title = datedTitle(text(r.title, 80), r.weekday);
    const old = r.replaces ? one('SELECT id, title FROM hevy_routines WHERE id = ?', String(r.replaces)) : undefined;
    if (r.replaces && !old) throw new UserError(`Routine "${r.replaces}" is not in Hevy. Read the ids in hevy_routines.`);
    return {
      title, replaces: old && { id: String(old.id), title: String(old.title) },
      exercises: list(r.exercises, `${title}: exercises`, 25).map((e) => {
        const found = one('SELECT id, name FROM hevy_exercises WHERE id = ?', String(e.id));
        if (!found) throw new UserError(`Exercise id "${e.id}" does not exist. Read the ids in hevy_exercises.`);
        const name = String(found.name);
        const sets = list(e.sets, `${name}: sets`, 10).map((s) => setGroup(s, name));
        if (new Set(sets.map((s) => JSON.stringify(s))).size < sets.length && sets.some((s) => s.count > 1)) throw new UserError(`${name}: equal sets go in one entry, with the total in count. Three sets are one entry with count 3.`);
        // A small model may pile the sets of several exercises into one.
        const loads = sets.flatMap((s) => (s.type === 'normal' && s.weight_kg ? [s.weight_kg] : []));
        if (Math.min(...loads) < Math.max(...loads) / 2) throw new UserError(`${name}: the working sets go from ${Math.min(...loads)} to ${Math.max(...loads)} kg. Give each exercise its own entry with its own id, and mark light sets as type warmup.`);
        return { id: String(found.id), name, rest: amount(e.rest_seconds, `${name}: rest_seconds`, 0, 900) ?? 0, note: text(e.note, 300) || undefined, sets };
      }),
    };
  });
  const replaced = drafts.flatMap((d) => d.replaces?.id ?? []);
  if (new Set(replaced).size < replaced.length) throw new UserError('Two routines replace the same one.');
  return drafts;
}

export function proposeRoutines(input: unknown) {
  const data: RoutinesData = { routines: validateRoutines(input) };
  return transaction(() => {
    // A new draft takes the place of the one still waiting, so an outdated plan is never sent.
    run("UPDATE proposals SET status = 'discarded' WHERE kind = 'routines' AND status = 'pending'");
    return Number(run("INSERT INTO proposals (kind, data) VALUES ('routines', ?)", JSON.stringify(data)).lastInsertRowid);
  });
}

export const proposedTitles = (id: number) => (JSON.parse(String(one('SELECT data FROM proposals WHERE id = ?', id)!.data)) as RoutinesData).routines
  .map((r) => `"${r.title}" (${r.replaces ? `replaces "${r.replaces.title}"` : 'new'})`).join(', ');

/* ---------- sending ---------- */

export const toHevy = (d: RoutineDraft, folder: number | null) => ({
  routine: {
    title: d.title, folder_id: folder, notes: '',
    exercises: d.exercises.map((e) => ({
      exercise_template_id: e.id, superset_id: null, rest_seconds: e.rest, pinned_notes: e.note ? [{ content: e.note }] : [],
      sets: e.sets.flatMap((s) => Array.from({ length: s.count }, () => ({
        type: s.type, weight_kg: s.weight_kg ?? null, reps: s.reps_to ? null : s.reps ?? null, distance_meters: s.meters ?? null, duration_seconds: s.seconds ?? null,
        custom_metric: null, ...(s.reps_to ? { rep_range: { start: s.reps, end: s.reps_to } } : {}),
      }))),
    })),
  },
});

let sending = false;
export async function sendRoutines(id: number, key: string | undefined) {
  if (!key) throw new UserError('Connect Hevy in Sources first.');
  if (sending) throw new UserError('These routines are already being sent.');
  sending = true;
  try {
    const row = one("SELECT data FROM proposals WHERE id = ? AND kind = 'routines' AND status = 'pending'", id);
    if (!row) throw new UserError('These routines were already answered.');
    const data = JSON.parse(row.data as string) as RoutinesData;
    await syncRoutines(key);
    const current = new Map(all('SELECT id, folder_id, body FROM hevy_routines ORDER BY updated DESC').map((r) => [String(r.id), r]));
    const gone = data.routines.find((r) => !r.sent && r.replaces && !current.has(r.replaces.id));
    if (gone) throw new UserError(`"${gone.replaces!.title}" is no longer in Hevy. Ask the coach to build the routines again.`);
    const folder = ([...current.values()][0]?.folder_id ?? null) as number | null;
    for (const routine of data.routines) {
      if (routine.sent) continue;
      const old = routine.replaces && current.get(routine.replaces.id);
      if (old) await hevy(key, `routines/${encodeURIComponent(String(old.id))}`, 'PUT', toHevy(routine, old.folder_id as number | null));
      else await hevy(key, 'routines', 'POST', toHevy(routine, folder));
      // Written after each one: if the next fails, trying again does not send this one twice. The replaced version is kept.
      routine.sent = true;
      if (old) data.previous = [...(data.previous ?? []), JSON.parse(old.body as string)];
      run('UPDATE proposals SET data = ? WHERE id = ?', JSON.stringify(data), id);
    }
    transaction(() => {
      run("UPDATE proposals SET status = 'saved' WHERE id = ?", id);
      run("INSERT INTO messages (role, body) VALUES ('coach', ?)", `**Sent to Hevy:**\n${data.routines.map((r) => `- ${r.title}`).join('\n')}`);
    });
    await syncRoutines(key).catch(() => {});
  } finally { sending = false; }
}
