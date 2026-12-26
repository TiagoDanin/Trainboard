import { all, db, one, recordSync, run, transaction, type Vault } from './db.ts';
import { exerciseKey, realLoad, sportOf } from './exercises.ts';
import { hevy, markUsed, syncCatalog, syncRoutines } from './routines.ts';
import { SINCE, toLocal, UserError } from './util.ts';

const TIMEOUT = 30_000;

/* ---------- shared ---------- */

const minutes = (row: { date: string; time: string }) => Date.parse(`${row.date}T${row.time}Z`) / 60_000;

/** Strava owns endurance, Hevy owns the gym and the watch only fills what neither recorded. */
export function dedupe() {
  type Activity = { id: number; date: string; time: string; sport: string; source: string };
  const rows = all('SELECT id, date, time, sport, source FROM activities') as unknown as Activity[];
  const gym = all('SELECT DISTINCT date, time FROM sets') as { date: string; time: string }[];
  const strava = rows.filter((r) => r.source === 'strava');
  const primary = [...rows.filter((r) => r.source !== 'samsung'), ...gym].map(minutes);
  const drop = rows.filter((r) => {
    if (r.source === 'samsung') return primary.some((t) => Math.abs(t - minutes(r)) < 30);
    if (r.source !== 'hevy') return false;
    return strava.some((s) => s.sport === r.sport && minutes(s) - minutes(r) >= -5 && minutes(s) - minutes(r) < 120);
  });
  for (const r of drop) run('DELETE FROM activities WHERE id = ?', r.id);
  return drop.length;
}

/* ---------- Hevy ---------- */

type HevySet = { type: string; weight_kg: number | null; reps: number | null; distance_meters: number | null; duration_seconds: number | null };
export type HevyWorkout = { id: string; title: string; start_time: string; exercises: { title: string; exercise_template_id?: string; sets: HevySet[] }[] };

/** Replaces every Hevy row from the oldest workout received onwards, so edits and deletions in the app are followed. */
export function saveHevy(workouts: HevyWorkout[]) {
  const kept = workouts.map((w) => ({ ...w, ...toLocal(w.start_time) })).filter((w) => w.date >= SINCE);
  if (!kept.length) return { workouts: 0, sets: 0 };
  const from = kept.reduce((min, w) => (w.date < min ? w.date : min), kept[0].date);
  const addSet = db.prepare('INSERT INTO sets (date, time, workout, exercise, set_no, kind, load_kg, reps, source) VALUES (?,?,?,?,?,?,?,?,?)');
  const addActivity = db.prepare('INSERT OR REPLACE INTO activities (date, time, sport, title, km, seconds, source, ext_id) VALUES (?,?,?,?,?,?,?,?)');
  let sets = 0;
  transaction(() => {
    run("DELETE FROM sets WHERE source = 'hevy' AND date >= ?", from);
    run("DELETE FROM activities WHERE source = 'hevy' AND date >= ?", from);
    for (const w of kept) {
      const next: Record<string, number> = {};
      w.exercises.forEach((exercise, e) => {
        const cardio = sportOf(exercise.title);
        exercise.sets.forEach((set, s) => {
          if (cardio) {
            if (!set.distance_meters && !set.duration_seconds) return;
            addActivity.run(w.date, w.time, cardio, w.title, set.distance_meters ? set.distance_meters / 1000 : null,
              set.duration_seconds, 'hevy', `${w.id}:${e}:${s}`);
          } else if (set.weight_kg !== null || set.reps !== null) {
            const key = exerciseKey(exercise.title);
            next[key] = (next[key] ?? 0) + 1;
            addSet.run(w.date, w.time, w.title, key, next[key], set.type || 'normal', realLoad(key, w.date, set.weight_kg), set.reps, 'hevy');
            sets++;
          }
        });
      });
    }
    dedupe();
  });
  return { workouts: kept.length, sets };
}

export async function syncHevy(key: string) {
  const workouts: HevyWorkout[] = [];
  for (let page = 1, pages = 1; page <= pages; page++) {
    const body = await hevy<{ page_count: number; workouts: HevyWorkout[] }>(key, `workouts?page=${page}&pageSize=10`);
    workouts.push(...body.workouts);
    pages = body.page_count;
    if (body.workouts.at(-1) && toLocal(body.workouts.at(-1)!.start_time).date < SINCE) break;
  }
  await Promise.all([syncCatalog(key), syncRoutines(key)]);
  const saved = saveHevy(workouts);
  markUsed(workouts.map((w) => ({ date: toLocal(w.start_time).date, exercises: w.exercises })));
  recordSync('hevy', `${saved.workouts} workouts and ${saved.sets} sets`);
  return saved;
}

/* ---------- Strava ---------- */

const STRAVA_SPORTS: Record<string, string> = {
  Run: 'run', TrailRun: 'run', VirtualRun: 'run', Walk: 'walk', Hike: 'walk', Canoeing: 'canoe', Kayaking: 'canoe', Rowing: 'canoe',
  Ride: 'cycling', VirtualRide: 'cycling', Volleyball: 'volleyball',
};
// Hevy mirrors its workouts to Strava with these types; importing them would double every gym session.
const MIRRORED = new Set(['WeightTraining', 'Workout']);

export type StravaActivity = {
  id: number | string; name: string; sport_type: string; start_local: string; distance: number; moving_time: number;
  average_heartrate?: number; temp_c?: number; kcal?: number;
};

export function saveStrava(activities: StravaActivity[]) {
  const upsert = db.prepare(`
    INSERT INTO activities (date, time, sport, title, km, seconds, kcal, temp_c, avg_hr, source, ext_id)
    VALUES (?,?,?,?,?,?,?,?,?,'strava',?)
    ON CONFLICT (source, ext_id) DO UPDATE SET date = excluded.date, time = excluded.time, sport = excluded.sport,
      title = excluded.title, km = excluded.km, seconds = excluded.seconds, kcal = COALESCE(excluded.kcal, kcal),
      temp_c = COALESCE(excluded.temp_c, temp_c), avg_hr = COALESCE(excluded.avg_hr, avg_hr)`);
  const kept = activities.filter((a) => !MIRRORED.has(a.sport_type) && a.start_local.slice(0, 10) >= SINCE);
  transaction(() => {
    for (const a of kept) {
      upsert.run(a.start_local.slice(0, 10), a.start_local.slice(11, 16), STRAVA_SPORTS[a.sport_type] ?? 'other', a.name,
        a.distance ? a.distance / 1000 : null, a.moving_time, a.kcal ?? null, a.temp_c ?? null, a.average_heartrate ?? null, String(a.id));
    }
    dedupe();
  });
  return kept.length;
}

async function stravaToken(vault: Vault, grant: Record<string, string>) {
  const res = await fetch('https://www.strava.com/oauth/token', {
    method: 'POST', signal: AbortSignal.timeout(TIMEOUT),
    body: new URLSearchParams({ client_id: vault.get('strava_id')!, client_secret: vault.get('strava_secret')!, ...grant }),
  });
  if (!res.ok) throw new UserError('Strava refused the connection. Check the Client ID and Client Secret and authorize again.');
  const body = (await res.json()) as { access_token: string; refresh_token: string };
  vault.set('strava_refresh', body.refresh_token);
  return body.access_token;
}

export const connectStrava = (vault: Vault, code: string) => stravaToken(vault, { grant_type: 'authorization_code', code });

export async function syncStrava(vault: Vault) {
  const refresh = vault.get('strava_refresh');
  if (!refresh) throw new UserError('Authorize Strava before syncing.');
  const token = await stravaToken(vault, { grant_type: 'refresh_token', refresh_token: refresh });
  const found: StravaActivity[] = [];
  for (let page = 1; ; page++) {
    const res = await fetch(`https://www.strava.com/api/v3/athlete/activities?after=${Date.parse(SINCE) / 1000}&per_page=200&page=${page}`, {
      headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(TIMEOUT),
    });
    if (!res.ok) throw new UserError(`Strava answered with error ${res.status}. Try again in a few minutes.`);
    const batch = (await res.json()) as (StravaActivity & { start_date_local: string })[];
    found.push(...batch.map((a) => ({ ...a, start_local: a.start_date_local })));
    if (batch.length < 200) break;
  }
  const saved = saveStrava(found);
  recordSync('strava', `${saved} activities`);
  return { activities: saved };
}

/* ---------- status ---------- */

export function sourceStatus(vault: Vault) {
  const latest = (sql: string) => (one(sql)?.d as string | null) ?? null;
  return {
    hevy: { connected: !!vault.get('hevy'), until: latest("SELECT max(date) d FROM sets WHERE source = 'hevy'") },
    strava: { connected: !!vault.get('strava_refresh'), app: !!vault.get('strava_id'), until: latest("SELECT max(date) d FROM activities WHERE source = 'strava'") },
    samsung: { until: latest("SELECT max(date) d FROM days WHERE source = 'samsung'") },
    scale: { until: latest('SELECT max(date) d FROM measurements') },
  };
}
