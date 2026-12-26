// Fills an empty data folder with a fictional athlete, so the app can be tried and filmed without real health data.
// Usage: yarn demo (writes to .demo, password "demo"), then yarn start:demo
import { copyFileSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

process.env.TRAINBOARD_DATA ??= '.demo';
const { DATA_DIR, db, one, openVault, transaction } = await import('./db.ts');
const EXAMPLE = resolve(import.meta.dirname, '../example');
copyFileSync(join(EXAMPLE, 'athlete.json'), join(DATA_DIR, 'athlete.json'));
const { addDays, mondayOf, today } = await import('./util.ts');
const { hashPassword } = await import('./auth.ts');

const vault = openVault();
// The demo never carries a key, so finding one means this is somebody's real folder.
if (vault.get('hevy') || vault.get('strava_refresh') || vault.get('claude')) throw new Error(`${DATA_DIR} has real accounts connected. Use another folder.`);
if (one("SELECT 1 FROM sets WHERE source <> 'demo' LIMIT 1") || one("SELECT 1 FROM activities WHERE source <> 'demo' LIMIT 1")) throw new Error(`${DATA_DIR} has real data. Use another folder.`);

// Same numbers on every run, so screenshots only change when the app does.
let state = 7;
const random = () => { state = (state * 16807) % 2147483647; return state / 2147483647; };
const between = (min: number, max: number) => min + random() * (max - min);

const WEEKS = 12;
type Lift = [exercise: string, sets: number, reps: number, start: number, step: number];
/** Day of the week (0 is Monday), time, name and lifts: load = start + step for every two weeks. */
const PLAN: [number, string, string, Lift[]][] = [
  [0, '18:30', 'Mon · Push', [['bench-press-barbell', 4, 8, 50, 2.5], ['incline-bench-press-dumbbell', 3, 10, 32, 2], ['shoulder-press-machine', 3, 10, 25, 2.5], ['lateral-raise-dumbbell', 3, 12, 12, 1], ['triceps-pushdown', 3, 12, 20, 2.5]]],
  [2, '18:30', 'Wed · Legs', [['squat-barbell', 4, 8, 60, 5], ['leg-press', 4, 12, 100, 10], ['leg-curl-machine', 3, 12, 35, 2.5], ['calf-extension-machine', 3, 15, 50, 5], ['crunch-machine', 3, 15, 35, 2.5]]],
  [4, '18:30', 'Fri · Pull', [['lat-pulldown-cable', 4, 10, 45, 2.5], ['seated-cable-row', 4, 10, 45, 2.5], ['rear-delt-reverse-fly-machine', 3, 12, 25, 2.5], ['ez-bar-curl', 3, 10, 20, 2.5], ['bicep-curl-dumbbell', 3, 12, 16, 2]]],
];

transaction(() => {
  for (const table of ['sets', 'activities', 'days', 'measurements', 'context', 'layouts', 'messages', 'proposals']) db.exec(`DELETE FROM ${table}`);
  const set = db.prepare("INSERT INTO sets (date, time, workout, exercise, set_no, kind, load_kg, reps, source) VALUES (?,?,?,?,?,'normal',?,?,'demo')");
  const activity = db.prepare("INSERT INTO activities (date, time, sport, title, km, seconds, temp_c, avg_hr, source, ext_id) VALUES (?,?,?,?,?,?,?,?,'demo',?)");
  const day = db.prepare("INSERT INTO days (date, steps, resting_hr, sleep_min, water_l, source) VALUES (?,?,?,?,?,'demo')");
  const weight = db.prepare("INSERT INTO measurements (date, weight_kg, fat_pct, muscle_mass_kg, source) VALUES (?,?,?,?,'demo')");
  const first = addDays(mondayOf(today()), -7 * (WEEKS - 1));
  const round = (n: number, step: number) => Math.round(n / step) * step;
  for (let week = 0; week < WEEKS; week++) {
    const at = (weekday: number) => addDays(first, week * 7 + weekday);
    const done = (date: string) => date <= today();
    for (const [weekday, time, name, lifts] of PLAN) {
      if (!done(at(weekday)) || (week === 5 && weekday === 4)) continue;
      for (const [exercise, sets, reps, start, step] of lifts) {
        for (let n = 1; n <= sets; n++) set.run(at(weekday), time, name, exercise, n, start + step * Math.floor(week / 2), reps - (n === sets && week % 2 === 0 ? 2 : 0));
      }
    }
    const run = (date: string, km: number, pace: number) => done(date) && activity.run(date, '07:30', 'run', 'Morning run', round(km, 0.1), Math.round(km * pace), Math.round(between(9, 19)), Math.round(between(146, 158)), `run:${date}`);
    run(at(5), 5 + week * 0.4, 372 - week * 3);
    if (week % 2) run(at(1), 4, 365 - week * 2);
    if (week % 3 === 1 && done(at(6))) activity.run(at(6), '10:00', 'cycling', 'Sunday ride', round(between(18, 30), 0.1), Math.round(between(3600, 5400)), 15, 131, `ride:${at(6)}`);
    if (done(at(0))) weight.run(at(0), round(79.4 - week * 0.28 + between(-0.3, 0.3), 0.1), round(21.5 - week * 0.22, 0.1), 58.4);
  }
  for (let date = first; date <= today(); date = addDays(date, 1)) {
    day.run(date, Math.round(between(5200, 12800)), Math.round(between(55, 62)), Math.round(between(370, 500)), round(between(1.4, 2.8), 0.1));
  }
  db.prepare("INSERT INTO context VALUES ('rules', ?)").run(readFileSync(join(EXAMPLE, 'athlete.md'), 'utf8'));
});

vault.set('password', hashPassword('demo'));
console.log(`${DATA_DIR}: ${one('SELECT count(*) n FROM sets')!.n} sets, ${one('SELECT count(*) n FROM activities')!.n} activities, password "demo"`);
