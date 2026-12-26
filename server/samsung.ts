import { createReadStream } from 'node:fs';
import { Unzip, UnzipInflate } from 'fflate';
import { db, recordSync, transaction } from './db.ts';
import { dedupe } from './sources.ts';
import { csvObjects, num, SINCE, toLocal, UserError } from './util.ts';

const FILES = {
  steps: 'shealth.step_daily_trend', sleep: 'shealth.sleep', heart: 'shealth.tracker.heart_rate',
  water: 'health.water_intake', weight: 'health.weight', exercise: 'shealth.exercise',
} as const;
type Kind = keyof typeof FILES;

// The watch uses the other codes ambiguously, so they stay as "other" instead of getting an invented label.
const SPORT_CODES: Record<string, string> = { '1001': 'walk', '1002': 'run', '5001': 'volleyball' };
const MIN_EXERCISE_S = 20 * 60;
const MIN_SLEEP = 90;
const MAX_CSV = 400 * 1024 * 1024;

function kindOf(path: string): Kind | undefined {
  const name = path.split('/').pop()!;
  return (Object.keys(FILES) as Kind[]).find((k) => new RegExp(`^com\\.samsung\\.${FILES[k].replaceAll('.', '\\.')}\\.\\d+\\.csv$`).test(name));
}

/** Streams the export, so a zip of hundreds of MB never sits in memory; only the six CSVs we use are inflated. */
export function readZip(file: string): Promise<Partial<Record<Kind, string>>> {
  return new Promise((resolve, reject) => {
    const texts: Partial<Record<Kind, string>> = {};
    let total = 0;
    const input = createReadStream(file);
    const fail = (error: unknown) => { input.destroy(); reject(error); };
    const unzip = new Unzip((entry) => {
      const kind = kindOf(entry.name);
      if (!kind) return;
      const decoder = new TextDecoder();
      const parts: string[] = [];
      entry.ondata = (error, chunk, final) => {
        if (error) return fail(error);
        total += chunk.length;
        if (total > MAX_CSV) return fail(new UserError('The files inside the zip are too large.'));
        parts.push(decoder.decode(chunk, { stream: !final }));
        if (final) texts[kind] = parts.join('');
      };
      entry.start();
    });
    unzip.register(UnzipInflate);
    input.on('data', (chunk) => {
      try { unzip.push(chunk as Buffer); } catch (error) { fail(error); }
    });
    input.on('end', () => {
      try { unzip.push(new Uint8Array(0), true); } catch (error) { return reject(error); }
      resolve(texts);
    });
    input.on('error', reject);
  });
}

/** First line is version metadata, headers carry a `com.samsung.health.<type>.` prefix and times are UTC. */
export function samsungRows(text: string | undefined) {
  if (!text) return [];
  return csvObjects(text.slice(text.indexOf('\n') + 1)).map((row) =>
    Object.fromEntries(Object.entries(row).map(([k, v]) => [k.startsWith('com.samsung') ? k.split('.').pop()! : k, v])));
}

const local = (text: string | undefined) => (text && /^\d{4}-\d\d-\d\d /.test(text) ? toLocal(`${text.slice(0, 19).replace(' ', 'T')}Z`) : null);

type Day = { steps?: number; km?: number | null; kcal?: number | null; hr?: number; sleep?: number; score?: number | null; water?: number };

export function saveSamsung(texts: Partial<Record<Kind, string>>) {
  const days = new Map<string, Day>();
  const day = (date: string) => days.get(date) ?? days.set(date, {}).get(date)!;
  const recent = (when: { date: string } | null): when is { date: string; time: string } => !!when && when.date >= SINCE;

  // Phone and watch both report steps; the higher count is the device that stayed on the body.
  for (const r of samsungRows(texts.steps)) {
    const steps = num(r.count);
    // day_time comes as text or as epoch milliseconds depending on the export version; both mark UTC midnight.
    const date = /^\d{4}-/.test(r.day_time) ? r.day_time.slice(0, 10) : num(r.day_time) ? new Date(Number(r.day_time)).toISOString().slice(0, 10) : '';
    if (steps === null || date < SINCE) continue;
    const d = day(date);
    if (steps >= (d.steps ?? 0)) Object.assign(d, { steps, km: (num(r.distance) ?? 0) / 1000 || null, kcal: num(r.calorie) });
  }
  // A night belongs to the day the person woke up.
  for (const r of samsungRows(texts.sleep)) {
    const end = local(r.end_time);
    const length = num(r.sleep_duration);
    if (!recent(end) || length === null || length < MIN_SLEEP) continue;
    const d = day(end.date);
    if (length >= (d.sleep ?? 0)) Object.assign(d, { sleep: length, score: num(r.sleep_score) });
  }
  // Resting heart rate: 5th percentile of the day, which ignores stray readings.
  const beats = new Map<string, number[]>();
  for (const r of samsungRows(texts.heart)) {
    const start = local(r.start_time);
    const bpm = num(r.min) || num(r.heart_rate);
    if (!recent(start) || !bpm || bpm <= 30 || bpm >= 220) continue;
    (beats.get(start.date) ?? beats.set(start.date, []).get(start.date)!).push(bpm);
  }
  for (const [date, list] of beats) day(date).hr = list.sort((a, b) => a - b)[Math.floor(list.length * 0.05)];
  for (const r of samsungRows(texts.water)) {
    const start = local(r.start_time);
    if (recent(start)) day(start.date).water = (day(start.date).water ?? 0) + (num(r.amount) ?? 0) / 1000;
  }

  const addDay = db.prepare(`
    INSERT INTO days (date, steps, km, kcal, resting_hr, sleep_min, sleep_score, water_l, source) VALUES (?,?,?,?,?,?,?,?,'samsung')
    ON CONFLICT (date) DO UPDATE SET steps = COALESCE(excluded.steps, steps), km = COALESCE(excluded.km, km),
      kcal = COALESCE(excluded.kcal, kcal), resting_hr = COALESCE(excluded.resting_hr, resting_hr),
      sleep_min = COALESCE(excluded.sleep_min, sleep_min), sleep_score = COALESCE(excluded.sleep_score, sleep_score),
      water_l = COALESCE(excluded.water_l, water_l), source = 'samsung'`);
  const addWeight = db.prepare(`INSERT OR REPLACE INTO measurements (date, weight_kg, fat_pct, muscle_mass_kg, source) VALUES (?,?,?,?,'samsung')`);
  const addActivity = db.prepare(`
    INSERT OR REPLACE INTO activities (date, time, sport, km, seconds, kcal, avg_hr, source, ext_id) VALUES (?,?,?,?,?,?,?,'samsung',?)`);

  let weighIns = 0;
  transaction(() => {
    for (const [date, d] of days) {
      addDay.run(date, d.steps ?? null, d.km ?? null, d.kcal ?? null, d.hr ?? null, d.sleep ?? null, d.score ?? null, d.water ?? null);
    }
    for (const r of samsungRows(texts.weight)) {
      const start = local(r.start_time);
      if (!recent(start) || num(r.weight) === null) continue;
      addWeight.run(start.date, num(r.weight), num(r.body_fat), num(r.muscle_mass));
      weighIns++;
    }
    for (const r of samsungRows(texts.exercise)) {
      const start = local(r.start_time);
      const seconds = Math.round((num(r.duration) ?? 0) / 1000);
      if (!recent(start) || seconds < MIN_EXERCISE_S) continue;
      const sport = SPORT_CODES[r.exercise_type] ?? 'other';
      addActivity.run(start.date, start.time, sport, (num(r.distance) ?? 0) / 1000 || null, seconds, num(r.calorie),
        num(r.mean_heart_rate), `${start.date}|${start.time}|${sport}`);
    }
    dedupe();
  });
  return { days: days.size, weighIns };
}

export async function importSamsung(file: string) {
  let texts;
  try {
    texts = await readZip(file);
  } catch (error) {
    if (error instanceof UserError) throw error;
    throw new UserError('Could not open this file. Send the .zip that Samsung Health exports, without unpacking it.');
  }
  if (!Object.keys(texts).length) throw new UserError('This zip has no Samsung Health data. Use "Download personal data" in the app and send that zip.');
  const saved = saveSamsung(texts);
  recordSync('samsung', `${saved.days} days and ${saved.weighIns} weigh-ins`);
  return saved;
}
