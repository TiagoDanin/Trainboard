import { all, db, one, recordSync, run, transaction, type Vault } from './db.ts';
import { exerciseKey, realLoad, sportOf } from './exercises.ts';
import { hevy, markUsed, syncCatalog, syncRoutines } from './routines.ts';
import { SINCE, toLocal } from './util.ts';

/* ---------- shared ---------- */

const minutes = (row: { date: string; time: string }) => Date.parse(`${row.date}T${row.time}Z`) / 60_000;

/** These collect what other apps recorded, so they only fill what nobody else has. */
const HUBS = new Set(['samsung', 'apple']);

/** Hevy owns the gym, a source that records endurance wins over the cardio in Hevy, and the health apps fill what is left. */
export function dedupe() {
  type Activity = { id: number; date: string; time: string; sport: string; source: string };
  const rows = all('SELECT id, date, time, sport, source FROM activities') as unknown as Activity[];
  const gym = (all('SELECT DISTINCT date, time FROM sets') as { date: string; time: string }[]).map(minutes);
  const others = rows.filter((r) => !HUBS.has(r.source) && r.source !== 'hevy');
  const primary = [...rows.filter((r) => !HUBS.has(r.source)).map(minutes), ...gym];
  const near = (times: number[], r: Activity) => times.some((t) => Math.abs(t - minutes(r)) < 30);
  const drop = rows.filter((r) => {
    if (HUBS.has(r.source)) return near(primary, r);
    // Other apps mirror the gym session that Hevy already has set by set, and each other: the first one imported stays.
    if (r.source !== 'hevy') return (r.sport === 'strength' && near(gym, r)) || near(others.filter((s) => s.source !== r.source && s.sport === r.sport && s.id < r.id).map(minutes), r);
    return others.some((s) => s.sport === r.sport && minutes(s) - minutes(r) >= -5 && minutes(s) - minutes(r) < 120);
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

/* ---------- status ---------- */

export function sourceStatus(vault: Vault) {
  const latest = (sql: string) => (one(sql)?.d as string | null) ?? null;
  return {
    hevy: { connected: !!vault.get('hevy'), until: latest("SELECT max(date) d FROM sets WHERE source = 'hevy'") },
    samsung: { until: latest("SELECT max(date) d FROM days WHERE source = 'samsung'") },
    apple: { until: latest("SELECT max(date) d FROM (SELECT date FROM days WHERE source = 'apple' UNION ALL SELECT date FROM activities WHERE source = 'apple')") },
    scale: { until: latest('SELECT max(date) d FROM measurements') },
  };
}
