// Records the coach reads from a photo or a message. They only reach the data tables after the user confirms.
import { one, run, transaction } from './db.ts';
import { today, toLocal, UserError } from './util.ts';

type Field = { label: string; min: number; max: number; unit: string };
export const KINDS: Record<string, { name: string; fields: Record<string, Field> }> = {
  measurement: {
    name: 'Weigh-in',
    fields: {
      weight_kg: { label: 'Weight', min: 30, max: 300, unit: 'kg' },
      fat_pct: { label: 'Body fat', min: 3, max: 70, unit: '%' },
      lean_mass_kg: { label: 'Lean mass', min: 20, max: 150, unit: 'kg' },
      muscle_mass_kg: { label: 'Muscle mass', min: 15, max: 150, unit: 'kg' },
      waist_cm: { label: 'Waist', min: 40, max: 200, unit: 'cm' },
    },
  },
  day: {
    name: 'Day',
    fields: {
      steps: { label: 'Steps', min: 0, max: 100_000, unit: '' },
      sleep_min: { label: 'Sleep', min: 1, max: 1200, unit: 'min' },
      resting_hr: { label: 'Resting heart rate', min: 30, max: 150, unit: 'bpm' },
      water_l: { label: 'Water', min: 0, max: 15, unit: 'L' },
    },
  },
  activity: {
    name: 'Activity',
    fields: {
      km: { label: 'Distance', min: 0.1, max: 300, unit: 'km' },
      minutes: { label: 'Time', min: 1, max: 1440, unit: 'min' },
    },
  },
};
const LOGGABLE = ['run', 'canoe', 'volleyball', 'walk', 'cycling', 'treadmill', 'spinning', 'other'];

export type RecordData = { date: string; source: string; sport?: string; values: Record<string, number> };

export function validateRecord(kind: string, input: Record<string, unknown>): RecordData {
  const def = Object.hasOwn(KINDS, kind) ? KINDS[kind] : undefined;
  if (!def) throw new UserError(`Kind "${kind}" does not exist. Use: ${Object.keys(KINDS).join(', ')}.`);
  const date = String(input.date ?? today());
  if (!/^\d{4}-\d\d-\d\d$/.test(date) || Number.isNaN(Date.parse(date)) || date > today()) throw new UserError('Invalid date. Use YYYY-MM-DD, up to today.');
  const given = (input.values ?? {}) as Record<string, unknown>;
  const values: Record<string, number> = {};
  for (const [key, field] of Object.entries(def.fields)) {
    if (given[key] === undefined || given[key] === null || given[key] === '') continue;
    // A phone keyboard set to Portuguese types a comma as the decimal mark.
    const n = Number(String(given[key]).replace(',', '.'));
    if (!Number.isFinite(n) || n < field.min || n > field.max) throw new UserError(`${field.label} must be between ${field.min} and ${field.max} ${field.unit}`.trim() + '.');
    values[key] = n;
  }
  if (!Object.keys(values).length) throw new UserError('No value was given.');
  if (kind === 'measurement' && values.weight_kg === undefined && values.waist_cm === undefined) throw new UserError('Give at least the weight or the waist.');
  const out: RecordData = { date, source: String(input.source ?? 'manual').toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 24) || 'manual', values };
  if (kind === 'activity') {
    out.sport = String(input.sport);
    if (!LOGGABLE.includes(out.sport)) throw new UserError(`Invalid sport. Use: ${LOGGABLE.join(', ')}.`);
    if (values.minutes === undefined) throw new UserError('Give the time in minutes.');
  }
  return out;
}

export function propose(kind: string, input: Record<string, unknown>) {
  const record = validateRecord(kind, input);
  return Number(run('INSERT INTO proposals (kind, data) VALUES (?, ?)', kind, JSON.stringify(record)).lastInsertRowid);
}

export function answerProposal(id: number, action: string, values?: Record<string, unknown>) {
  transaction(() => {
    const row = one("SELECT kind, data FROM proposals WHERE id = ? AND status = 'pending'", id);
    if (!row) throw new UserError('This record was already answered.');
    if (action !== 'save') return void run("UPDATE proposals SET status = 'discarded' WHERE id = ?", id);
    const kind = row.kind as string;
    const stored = JSON.parse(row.data as string) as RecordData;
    const r = validateRecord(kind, { ...stored, values: values ?? stored.values });
    const v = r.values;
    if (kind === 'measurement') {
      run(`INSERT OR REPLACE INTO measurements (date, weight_kg, fat_pct, lean_mass_kg, muscle_mass_kg, waist_cm, source, note)
        VALUES (?,?,?,?,?,?,?,'confirmed in chat')`, r.date, v.weight_kg ?? null, v.fat_pct ?? null, v.lean_mass_kg ?? null, v.muscle_mass_kg ?? null, v.waist_cm ?? null, r.source);
    } else if (kind === 'day') {
      run(`INSERT INTO days (date, steps, sleep_min, resting_hr, water_l, source) VALUES (?,?,?,?,?,'manual')
        ON CONFLICT (date) DO UPDATE SET steps = COALESCE(excluded.steps, steps), sleep_min = COALESCE(excluded.sleep_min, sleep_min),
        resting_hr = COALESCE(excluded.resting_hr, resting_hr), water_l = COALESCE(excluded.water_l, water_l)`,
      r.date, v.steps ?? null, v.sleep_min ?? null, v.resting_hr ?? null, v.water_l ?? null);
    } else {
      run("INSERT INTO activities (date, time, sport, km, seconds, source, ext_id) VALUES (?,?,?,?,?,'manual',?)",
        r.date, toLocal(Date.now()).time, r.sport!, v.km ?? null, Math.round(v.minutes * 60), `proposal:${id}`);
    }
    run("UPDATE proposals SET status = 'saved', data = ? WHERE id = ?", JSON.stringify(r), id);
  });
}
