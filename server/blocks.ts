// The coach picks which blocks go on screen; every number and conclusion below is computed here, never by the model.
import { ATHLETE } from './athlete.ts';
import { all, one, run, transaction, type Row } from './db.ts';
import { exerciseName, MUSCLES, musclesOf, SPORTS, type Muscle } from './exercises.ts';
import { addDays, daysBetween, mondayOf, slug, today, UserError } from './util.ts';

const GOAL = ATHLETE.goal;

export type Size = 'small' | 'wide' | 'tall' | 'large' | 'side';
export type Point = { label: string; v: number; tip: string };
type Ref = { v: number; label: string };
export type SourceName = 'hevy' | 'strava' | 'samsung' | 'photo';
export type Viz =
  | { k: 'days'; days: { label: string; sports: string[]; tip: string; when: 'past' | 'today' | 'ahead' }[] }
  | { k: 'heat'; days: { sports: number; tip: string }[] }
  | { k: 'body'; muscles: Partial<Record<Muscle, number>>; list: { name: string; v: number }[] }
  | { k: 'bars' | 'steps' | 'dots'; points: Point[]; ref?: Ref; lowerIsBetter?: boolean }
  | { k: 'matrix'; points: Point[]; per: number; unit: string }
  | { k: 'ticks'; items: { name: string; v: number; sport?: string }[] }
  | { k: 'list'; items: { name: string; value: string }[] }
  /** Ticks are lime up to "share" and orange from there to "over" (what exceeds the goal). */
  | { k: 'gauge'; share: number; over?: number; tip: string; from?: string; to?: string }
  | { k: 'text'; text: string }
  | { k: 'empty'; source: SourceName };
export type Block = {
  type: string; size: Size; label: string; value?: string; unit?: string; meta?: string; detail?: string;
  stale?: { text: string; source: SourceName }; viz: Viz;
};
export type BlockRequest = {
  type: string; size: Size; exercise?: string; sport?: string; days?: number; title?: string; text?: string; items?: { name: string; value: string }[];
};
export type Hero = { title: string; value?: string; unit?: string; caption?: string; chips: { icon: string; text: string }[] };

const fmt = (n: number, digits = 1) => n.toLocaleString('en-US', { maximumFractionDigits: digits });
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const short = (date: string) => `${MONTHS[Number(date.slice(5, 7)) - 1]} ${Number(date.slice(8))}`;
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const weekday = (date: string) => WEEKDAYS[new Date(date).getUTCDay()];
const count = (n: number, noun: string) => `${fmt(n)} ${noun}${n === 1 ? '' : 's'}`;
const mean = (list: number[]) => list.reduce((a, b) => a + b, 0) / list.length;
const pace = (secondsPerKm: number) => {
  const s = Math.round(secondsPerKm);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
const ago = (date: string) => {
  const n = daysBetween(date, today());
  return n === 0 ? 'today' : n === 1 ? 'yesterday' : n < 7 ? `${n} days ago` : `on ${short(date)}`;
};
const sportName = (s: string) => SPORTS[s] ?? s;

type Content = Omit<Block, 'type' | 'size'>;
const empty = (label: string, source: SourceName, detail: string): Content => ({ label, detail, viz: { k: 'empty', source } });

/** Walks to and from the weights are part of a gym session, so a walk alone does not make a training day. */
function trainedDays(from: string, to: string) {
  const days = new Map<string, Set<string>>();
  const add = (r: Row) => (days.get(r.date as string) ?? days.set(r.date as string, new Set()).get(r.date as string)!).add(r.s as string);
  all("SELECT DISTINCT date, 'strength' s FROM sets WHERE date BETWEEN ? AND ?", from, to).forEach(add);
  all("SELECT DISTINCT date, sport s FROM activities WHERE sport <> 'walk' AND date BETWEEN ? AND ?", from, to).forEach(add);
  return days;
}
const lastDays = (n: number) => Array.from({ length: n }, (_, i) => addDays(today(), i - n + 1));
const sportsTip = (date: string, sports: string[]) => `${short(date)}: ${sports.length ? sports.map(sportName).join(', ') : 'rest'}`;

function week(): Content {
  const now = today();
  const list = Array.from({ length: 7 }, (_, i) => addDays(mondayOf(now), i));
  const days = trainedDays(list[0], list[6]);
  return {
    label: 'This week', value: String(days.size), unit: days.size === 1 ? 'day trained' : 'days trained', detail: `${short(list[0])} to ${short(list[6])}`,
    viz: {
      k: 'days', days: list.map((d) => {
        const sports = [...(days.get(d) ?? [])];
        const when = d === now ? 'today' : d < now ? 'past' : 'ahead';
        return { label: weekday(d), sports, when, tip: when === 'ahead' ? `${short(d)}: to come` : sportsTip(d, sports) };
      }),
    },
  };
}

function consistency(): Content {
  // Starts on a Monday so each column is one calendar week.
  const total = 84 + daysBetween(mondayOf(today()), today()) + 1;
  const list = lastDays(total);
  const days = trainedDays(list[0], list.at(-1)!);
  return {
    label: 'Consistency', value: fmt(days.size / Math.ceil(total / 7)), unit: 'days / week', detail: `${days.size} training days since ${short(list[0])}`,
    viz: { k: 'heat', days: list.map((d) => { const s = [...(days.get(d) ?? [])]; return { sports: s.length, tip: sportsTip(d, s) }; }) },
  };
}

const muscleTotals = (where: string, ...args: string[]) => {
  const total: Partial<Record<Muscle, number>> = {};
  for (const r of all(`SELECT exercise, count(*) n FROM sets WHERE kind <> 'warmup' AND ${where} GROUP BY exercise`, ...args)) {
    for (const [m, weight] of musclesOf(r.exercise as string)) total[m] = (total[m] ?? 0) + weight * (r.n as number);
  }
  return (Object.entries(total) as [Muscle, number][]).sort((a, b) => b[1] - a[1]);
};

function muscles({ days = 14 }: BlockRequest): Content {
  const order = muscleTotals('date > ?', addDays(today(), -days));
  if (!order.length) return empty('Muscle focus', 'hevy', `No sets in the last ${days} days`);
  return {
    label: 'Muscle focus', meta: `${days} days`, detail: 'Sets per muscle. Assisting muscles count half.',
    viz: { k: 'body', muscles: Object.fromEntries(order), list: order.map(([m, v]) => ({ name: MUSCLES[m], v })) },
  };
}

const NOT_WORK = "('warmup', 'dropset')";
function sessionsOf(key: string) {
  return all(`SELECT date, max(load_kg) load FROM sets WHERE exercise = ? AND kind NOT IN ${NOT_WORK} AND load_kg IS NOT NULL
    GROUP BY date ORDER BY date DESC LIMIT 12`, key).reverse().map((r) => {
    const top = one(`SELECT max(reps) n FROM sets WHERE exercise = ? AND date = ? AND load_kg = ? AND kind NOT IN ${NOT_WORK}`, key, r.date, r.load)!;
    return { date: r.date as string, load: r.load as number, reps: (top.n as number) ?? 0 };
  });
}

function exercise({ exercise: key = 'bench-press-barbell' }: BlockRequest): Content {
  const list = sessionsOf(key);
  const name = exerciseName(key);
  if (!list.length) return empty(name, 'hevy', 'No sets logged yet');
  const last = list.at(-1)!;
  // Progress is judged only from the third session of the same exercise onwards.
  let meta = `${count(list.length, 'session')} logged`;
  if (list.length >= 3) {
    let same = 0;
    while (same < list.length && list.at(-1 - same)!.load === last.load) same++;
    const peak = Math.max(...list.map((s) => s.load));
    const gain = last.load - list[0].load;
    if (same >= 3) meta = last.reps > list.at(-same)!.reps ? `${same} sessions, reps rising` : `${same} sessions at this load`;
    else if (last.load < peak) meta = `Peak ${fmt(peak, 2)} kg`;
    else if (gain > 0) meta = `+${fmt(gain, 2)} kg since ${short(list[0].date)}`;
  }
  return {
    label: name, value: fmt(last.load, 2), unit: `kg × ${last.reps}`, meta, detail: `Last ${ago(last.date)}`,
    viz: { k: 'steps', points: list.map((s) => ({ label: short(s.date), v: s.load, tip: `${short(s.date)}: ${fmt(s.load, 2)} kg × ${s.reps}` })) },
  };
}

const tonnage = (where: string, ...args: (string | number)[]) =>
  (one(`SELECT COALESCE(sum(load_kg * reps), 0) kg FROM sets WHERE kind <> 'warmup' AND ${where}`, ...args)!.kg as number) / 1000;

function volume(): Content {
  const points = Array.from({ length: 8 }, (_, i) => addDays(mondayOf(today()), (i - 7) * 7)).map((start) => {
    const v = tonnage('date BETWEEN ? AND ?', start, addDays(start, 6));
    return { label: short(start), v, tip: `Week of ${short(start)}: ${fmt(v)} t` };
  });
  const before = mean(points.slice(3, 7).map((p) => p.v));
  const max = Math.max(...points.map((p) => p.v));
  if (!max) return empty('Weekly volume', 'hevy', 'No sets in the last 8 weeks');
  const per = [0.25, 0.5, 1, 2, 5].find((s) => max / s <= 27) ?? 10;
  return {
    label: 'Weekly volume', value: fmt(points[7].v), unit: 't', meta: before ? `4-week avg ${fmt(before)} t` : undefined,
    detail: `Load × reps, no warm-ups. 1 square is ${per} t.`, viz: { k: 'matrix', points, per, unit: 't' },
  };
}

const lastSession = () => one('SELECT date, time FROM sets ORDER BY date DESC, time DESC LIMIT 1') as { date: string; time: string } | undefined;

function session(): Content {
  const last = lastSession();
  if (!last) return empty('Last session', 'hevy', 'No workout logged yet');
  const rows = all("SELECT exercise, count(*) n, max(load_kg) load, min(id) pos FROM sets WHERE date = ? AND time = ? AND kind <> 'warmup' GROUP BY exercise ORDER BY pos", last.date, last.time);
  const focus = muscleTotals('date = ? AND time = ?', last.date, last.time).slice(0, 3).map(([m]) => MUSCLES[m]);
  return {
    label: 'Last session', meta: ago(last.date).replace(/^on /, ''), detail: focus.join(', '),
    viz: { k: 'list', items: rows.map((r) => ({ name: exerciseName(r.exercise as string), value: r.load === null ? count(r.n as number, 'set') : `${r.n} × ${fmt(r.load as number, 2)} kg` })) },
  };
}

const newRecords = (days: number) => all(`
    WITH fresh AS (SELECT exercise, max(load_kg) load FROM sets WHERE kind NOT IN ${NOT_WORK} AND date >= ?1 GROUP BY exercise),
         old AS (SELECT exercise, max(load_kg) load FROM sets WHERE kind NOT IN ${NOT_WORK} AND date < ?1 GROUP BY exercise)
    SELECT exercise, fresh.load fresh, old.load old FROM fresh JOIN old USING (exercise)
    WHERE fresh.load > old.load ORDER BY (fresh.load - old.load) / old.load DESC`, addDays(today(), -days));

function records({ days = 30, size }: BlockRequest): Content {
  const rows = newRecords(days);
  if (!rows.length) return { label: 'Load records', value: '0', unit: `in ${days} days`, viz: { k: 'text', text: 'The next one comes when every set hits the top of the rep range and the load goes up.' } };
  return {
    label: 'Load records', value: String(rows.length), unit: `in ${days} days`,
    viz: { k: 'list', items: rows.slice(0, size === 'wide' ? 4 : size === 'side' ? 5 : 12).map((r) => ({ name: exerciseName(r.exercise as string), value: `${fmt(r.old as number, 2)} → ${fmt(r.fresh as number, 2)} kg` })) },
  };
}

function distance({ sport = 'run', size }: BlockRequest): Content {
  const name = sportName(sport);
  const rows = all('SELECT date, sum(km) km FROM activities WHERE sport = ? AND km > 0 GROUP BY date ORDER BY date DESC LIMIT ?', sport, size === 'small' ? 7 : 12).reverse();
  if (!rows.length) return empty(name, 'strava', 'No distance recorded');
  const last = rows.at(-1)!;
  const best = Math.max(...rows.map((r) => r.km as number));
  return {
    label: `${name} distance`, value: fmt(last.km as number), unit: 'km', detail: `Last ${ago(last.date as string)}`,
    meta: rows.length < 2 ? undefined : last.km === best ? `Longest of ${rows.length}` : `Best ${fmt(best)} km`,
    viz: { k: 'bars', points: rows.map((r) => ({ label: short(r.date as string), v: r.km as number, tip: `${short(r.date as string)}: ${fmt(r.km as number, 2)} km` })) },
  };
}

// GPS glitches and motorised stretches show up as impossible paces; they stay stored but are not a reference.
const runs = () => all(`SELECT date, km, seconds / km pace, temp_c FROM activities WHERE sport = 'run' AND km >= 1 AND seconds > 0
    AND seconds / km BETWEEN 180 AND 900 ORDER BY date DESC, time DESC LIMIT 12`).reverse();

function runningPace(): Content {
  const rows = runs();
  if (!rows.length) return empty('Running pace', 'strava', 'No run recorded');
  const last = rows.at(-1)!;
  const temp = (r: Row) => (r.temp_c === null ? '' : `, ${fmt(r.temp_c as number, 0)} °C`);
  return {
    label: 'Running pace', value: pace(last.pace as number), unit: '/km', meta: `Best ${pace(Math.min(...rows.map((r) => r.pace as number)))}`,
    detail: `${fmt(last.km as number)} km ${ago(last.date as string)}${temp(last)}. Higher is faster.`,
    viz: {
      k: 'dots', lowerIsBetter: true,
      points: rows.map((r) => ({ label: short(r.date as string), v: Math.round(r.pace as number), tip: `${short(r.date as string)}: ${pace(r.pace as number)}/km over ${fmt(r.km as number)} km${temp(r)}` })),
    },
  };
}

function activities({ days = 28 }: BlockRequest): Content {
  const total: Record<string, number> = {};
  for (const sports of trainedDays(addDays(today(), 1 - days), today()).values()) for (const s of sports) total[s] = (total[s] ?? 0) + 1;
  const order = Object.entries(total).sort((a, b) => b[1] - a[1]);
  if (!order.length) return empty('Activity mix', 'strava', `No training in the last ${days} days`);
  return { label: 'Activity mix', meta: `${days} days`, detail: 'Days with each activity', viz: { k: 'ticks', items: order.slice(0, 6).map(([s, v]) => ({ name: sportName(s), v, sport: s })) } };
}

type DailySpec = { column: 'sleep_min' | 'steps' | 'resting_hr' | 'water_l'; label: string; unit: string; scale?: number; digits?: number; kind: 'bars' | 'dots'; ref?: Ref };
const daily = ({ column, label, unit, scale = 1, digits = 0, kind, ref }: DailySpec) => ({ size }: BlockRequest): Content => {
  const rows = all(`SELECT date, ${column} v FROM days WHERE ${column} IS NOT NULL ORDER BY date DESC LIMIT ?`, size === 'small' ? 7 : 14).reverse();
  if (!rows.length) return empty(label, 'samsung', 'No watch data yet');
  const points = rows.map((r) => ({
    label: short(r.date as string), v: (r.v as number) * scale, tip: `${weekday(r.date as string)}, ${short(r.date as string)}: ${fmt((r.v as number) * scale, digits)} ${unit}`,
  }));
  const last = rows.at(-1)!.date as string;
  return {
    label, value: fmt(mean(points.map((p) => p.v)), digits), unit, detail: `Average of ${count(rows.length, 'day')}`,
    stale: daysBetween(last, today()) > 7 ? { text: `Until ${short(last)}`, source: 'samsung' } : undefined, viz: { k: kind, points, ref },
  };
};

const lastWeight = () => one('SELECT * FROM measurements WHERE weight_kg IS NOT NULL ORDER BY date DESC, id DESC LIMIT 1');

function weight(): Content {
  const last = lastWeight();
  if (!last) return empty('Weight', 'photo', 'No weigh-in yet');
  // Scales disagree by kilos for the same body, so the trend never mixes sources.
  const rows = all('SELECT date, weight_kg, fat_pct FROM measurements WHERE source = ? AND weight_kg IS NOT NULL ORDER BY date DESC LIMIT 14', last.source).reverse();
  const now = last.weight_kg as number;
  const left = now - GOAL.weight;
  const base: Omit<Content, 'viz'> = {
    label: 'Weight', value: fmt(now, 2), unit: 'kg', detail: left > 0 ? `${fmt(left)} kg above the ${fmt(GOAL.weight)} kg goal` : `Goal of ${fmt(GOAL.weight)} kg reached`,
    meta: last.fat_pct ? `${fmt(last.fat_pct as number)}% fat` : undefined,
    stale: daysBetween(last.date as string, today()) > 14 ? { text: `Since ${short(last.date as string)}`, source: 'photo' } : undefined,
  };
  if (rows.length >= 3) {
    return { ...base, viz: { k: 'dots', ref: { v: GOAL.weight, label: `Goal ${fmt(GOAL.weight)}` }, points: rows.map((r) => ({ label: short(r.date as string), v: r.weight_kg as number, tip: `${short(r.date as string)}: ${fmt(r.weight_kg as number, 2)} kg` })) } };
  }
  // With one or two weigh-ins there is no trend yet, so the gauge places the weight on a scale around the goal.
  const low = Math.floor(Math.min(now, GOAL.weight) - 3);
  const high = Math.ceil(Math.max(now, GOAL.weight) + 1);
  const at = (kg: number) => (kg - low) / (high - low);
  return {
    ...base, viz: {
      k: 'gauge', share: at(Math.min(now, GOAL.weight)), over: left > 0 ? at(now) : undefined, from: `${low}`, to: `${high} kg`,
      tip: left > 0 ? `Green: up to the goal, ${fmt(GOAL.weight)} kg. Orange: ${fmt(left)} kg to lose.` : `${fmt(now)} kg, within the goal of ${fmt(GOAL.weight)} kg`,
    },
  };
}

const daysLeft = () => Math.max(0, daysBetween(today(), GOAL.end));
function weeklyNeeded() {
  const now = lastWeight()?.weight_kg as number | undefined;
  return now && daysLeft() ? ((now - GOAL.weight) / daysLeft()) * 7 : 0;
}

function goal(): Content {
  const share = Math.min(1, Math.max(0, daysBetween(GOAL.start, today()) / daysBetween(GOAL.start, GOAL.end)));
  const weekly = weeklyNeeded();
  return {
    label: 'Goal deadline', value: String(daysLeft()), unit: 'days left',
    detail: weekly > GOAL.safeWeeklyKg ? `Needs ${fmt(weekly)} kg a week. Up to ${fmt(GOAL.safeWeeklyKg)} is safe.` : `${fmt(GOAL.weight)} kg at ${GOAL.fat}% body fat`,
    viz: { k: 'gauge', share, tip: `${Math.round(share * 100)}% of the time has passed`, from: short(GOAL.start), to: short(GOAL.end) },
  };
}

type Definition = { help: string; build: (r: BlockRequest) => Content };
export const CATALOG: Record<string, Definition> = {
  week: { help: 'this week, Monday to Sunday, with the sports of each day', build: week },
  consistency: { help: '12-week calendar of training days', build: consistency },
  muscles: { help: 'body front and back with sets per muscle; takes days (7 to 90); best as side or large', build: muscles },
  exercise: { help: 'load progression of one exercise; needs exercise (a key from the sets table)', build: exercise },
  volume: { help: 'tonnes lifted per week, 8 weeks', build: volume },
  session: { help: 'exercise list of the last gym session', build: session },
  records: { help: 'recent load records; takes days', build: records },
  distance: { help: 'km per session of one sport; needs sport (run, canoe, cycling, walk, treadmill)', build: distance },
  pace: { help: 'pace per km of the runs', build: runningPace },
  activities: { help: 'days per sport; takes days', build: activities },
  sleep: { help: 'hours of sleep per night', build: daily({ column: 'sleep_min', label: 'Sleep', unit: 'h', scale: 1 / 60, digits: 1, kind: 'bars', ref: { v: 7, label: '7 h' } }) },
  steps: { help: 'steps per day', build: daily({ column: 'steps', label: 'Steps', unit: 'a day', kind: 'bars' }) },
  heart: { help: 'resting heart rate', build: daily({ column: 'resting_hr', label: 'Resting heart rate', unit: 'bpm', kind: 'dots' }) },
  water: { help: 'litres of water per day', build: daily({ column: 'water_l', label: 'Water', unit: 'L', digits: 1, kind: 'bars' }) },
  weight: { help: 'weight against the goal, always from the same scale', build: weight },
  goal: { help: 'days until the goal deadline and the pace it demands', build: goal },
  plan: { help: 'list written by you (workout of the day, menu); needs title and items [{name, value}]', build: (r) => ({ label: r.title!, viz: { k: 'list', items: r.items! } }) },
  note: { help: 'short message written by you; needs title and text', build: (r) => ({ label: r.title!, viz: { k: 'text', text: r.text! } }) },
};

/** Each theme brings its photo and the numbers over it. */
export const THEMES = ['today', 'strength', 'cardio', 'body'] as const;
export type Theme = (typeof THEMES)[number];
export const ICONS = [
  'house', 'dumbbell', 'activity', 'person', 'heart', 'moon', 'sailboat', 'bike', 'footprints', 'timer', 'trophy', 'flag', 'scale', 'salad', 'calendar', 'target', 'volleyball', 'mountain',
] as const;
export type Page = { id: string; name: string; icon: (typeof ICONS)[number]; theme: Theme; builtin: number };
export const listPages = () => all('SELECT id, name, icon, theme, builtin FROM pages ORDER BY position, id') as unknown as Page[];
export function findPage(id: unknown): Page {
  const page = listPages().find((p) => p.id === id);
  if (!page) throw new UserError(`Page "${id}" does not exist. Pages: ${listPages().map((p) => p.id).join(', ')}.`);
  return page;
}
const MAX_PAGES = 9;

/** Cells used in the 4 × 2 grid. The side slots float over the photo and use none. */
export const SIZES: Record<Size, number> = { small: 1, wide: 2, tall: 2, large: 4, side: 0 };
const CELLS = 8;
const SIDE_SLOTS = 4;

const DEFAULTS: Record<Theme, BlockRequest[]> = {
  today: [
    { type: 'session', size: 'side' }, { type: 'week', size: 'wide' }, { type: 'weight', size: 'small' }, { type: 'goal', size: 'small' },
    { type: 'volume', size: 'wide' }, { type: 'exercise', size: 'wide', exercise: 'leg-press' }, { type: 'records', size: 'side' }, { type: 'muscles', size: 'side', days: 7 }, { type: 'consistency', size: 'side' },
  ],
  strength: [
    { type: 'muscles', size: 'side', days: 28 }, { type: 'exercise', size: 'wide', exercise: 'bench-press-barbell' },
    { type: 'exercise', size: 'wide', exercise: 'lat-pulldown-cable' }, { type: 'volume', size: 'wide' }, { type: 'records', size: 'wide' },
    { type: 'session', size: 'side' }, { type: 'exercise', size: 'side', exercise: 'leg-press' }, { type: 'consistency', size: 'side' },
  ],
  cardio: [
    { type: 'activities', size: 'side' }, { type: 'pace', size: 'wide' }, { type: 'distance', size: 'wide', sport: 'canoe' },
    { type: 'consistency', size: 'wide' }, { type: 'distance', size: 'small', sport: 'run' }, { type: 'distance', size: 'small', sport: 'cycling' },
    { type: 'week', size: 'side' }, { type: 'distance', size: 'side', sport: 'treadmill' }, { type: 'distance', size: 'side', sport: 'walk' },
  ],
  body: [
    { type: 'weight', size: 'side' }, { type: 'sleep', size: 'wide' }, { type: 'steps', size: 'wide' }, { type: 'heart', size: 'wide' }, { type: 'consistency', size: 'wide' },
    { type: 'goal', size: 'side' }, { type: 'muscles', size: 'side', days: 28 }, { type: 'activities', size: 'side' },
  ],
};

const clean = (value: unknown, max: number) => (typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : undefined);

/** Validates a layout proposed by the coach. Throws a message the model can act on. */
export function validateBlocks(input: unknown): BlockRequest[] {
  if (!Array.isArray(input) || !input.length) throw new UserError('blocks must be a list with at least one block.');
  let cells = 0;
  const valid = input.map((raw): BlockRequest => {
    const b = raw as Record<string, unknown>;
    const type = String(b.type);
    if (!Object.hasOwn(CATALOG, type)) throw new UserError(`Block "${type}" does not exist. Use: ${Object.keys(CATALOG).join(', ')}.`);
    const size = String(b.size ?? 'wide') as Size;
    if (!Object.hasOwn(SIZES, size)) throw new UserError(`Size "${size}" does not exist. Use: ${Object.keys(SIZES).join(', ')}.`);
    cells += SIZES[size];
    const out: BlockRequest = { type, size };
    if (type === 'exercise') {
      out.exercise = String(b.exercise);
      if (!one('SELECT 1 FROM sets WHERE exercise = ?', out.exercise)) {
        throw new UserError(`Exercise "${out.exercise}" has no sets. Keys: ${all('SELECT DISTINCT exercise e FROM sets').map((r) => r.e).join(', ')}.`);
      }
    }
    if (type === 'distance') {
      out.sport = String(b.sport);
      if (!Object.hasOwn(SPORTS, out.sport)) throw new UserError(`Sport "${out.sport}" does not exist. Use: ${Object.keys(SPORTS).join(', ')}.`);
    }
    if (b.days !== undefined) out.days = Math.min(90, Math.max(7, Math.round(Number(b.days)) || 28));
    if (type === 'note' || type === 'plan') {
      out.title = clean(b.title, 60);
      if (!out.title) throw new UserError(`The ${type} block needs a title.`);
    }
    if (type === 'note' && !(out.text = clean(b.text, 400))) throw new UserError('The note block needs text.');
    if (type === 'plan') {
      const items = Array.isArray(b.items) ? b.items : [];
      out.items = items.slice(0, 12).map((i) => ({ name: clean(i?.name, 60) ?? '', value: clean(i?.value, 40) ?? '' })).filter((i) => i.name);
      if (!out.items.length) throw new UserError('The plan block needs items [{name, value}].');
    }
    return out;
  });
  if (valid.filter((b) => b.size === 'side').length > SIDE_SLOTS) throw new UserError(`Up to ${SIDE_SLOTS} blocks can use size "side".`);
  if (cells > CELLS) throw new UserError(`The grid has ${CELLS} cells and this layout uses ${cells}. small=1, wide=2, tall=2, large=4, side=0.`);
  return valid;
}

/* ---------- hero over the photo ---------- */

function hero(screen: Theme): Hero {
  const now = today();
  const month = addDays(now, -27);
  if (screen === 'strength') {
    const n = one('SELECT count(DISTINCT date) d, count(*) s FROM sets WHERE kind <> ? AND date >= ?', 'warmup', month)!;
    if (!n.d) return { title: 'No strength session in 28 days', chips: [] };
    const records = newRecords(28).length;
    return {
      title: 'Stronger, one session at a time', value: fmt(tonnage('date >= ?', month)), unit: 't', caption: 'lifted in 28 days',
      chips: [{ icon: 'dumbbell', text: count(n.d as number, 'session') }, { icon: 'layers', text: count(n.s as number, 'set') }, ...(records ? [{ icon: 'trophy', text: count(records, 'record') }] : [])],
    };
  }
  if (screen === 'cardio') {
    const n = one("SELECT COALESCE(sum(km), 0) km, count(*) n, max(date) d FROM activities WHERE sport NOT IN ('walk') AND date >= ?", month)!;
    if (!n.n) return { title: 'No cardio in 28 days', chips: [] };
    const run = runs().at(-1);
    return {
      title: `Last cardio was ${ago(n.d as string)}`, value: fmt(n.km as number), unit: 'km', caption: 'in 28 days, walks aside',
      chips: [{ icon: 'activity', text: count(n.n as number, 'outing') }, ...(run ? [{ icon: 'timer', text: `${pace(run.pace as number)} /km last run` }] : [])],
    };
  }
  if (screen === 'body') {
    const last = lastWeight();
    if (!last) return { title: 'Send a photo of your scale to start', chips: [] };
    const left = (last.weight_kg as number) - GOAL.weight;
    const sleep = one('SELECT avg(sleep_min) m FROM (SELECT sleep_min FROM days WHERE sleep_min IS NOT NULL ORDER BY date DESC LIMIT 14)')!.m as number | null;
    return {
      title: left > 0 ? `${count(daysLeft(), 'day')} left to reach ${fmt(GOAL.weight)} kg` : 'Weight goal reached', value: fmt(Math.max(0, left)), unit: 'kg', caption: 'to go',
      chips: [...(last.fat_pct ? [{ icon: 'percent', text: `${fmt(last.fat_pct as number)}% body fat` }] : []), ...(sleep ? [{ icon: 'moon', text: `${fmt(sleep / 60)} h of sleep` }] : [])],
    };
  }
  const latest = [...trainedDays(addDays(now, -60), now).keys()].sort().at(-1);
  const last = lastSession();
  if (!latest) return { title: 'Ready for the first session?', chips: [] };
  const gap = daysBetween(latest, now);
  const title = gap === 0 ? 'Today’s work is done' : gap === 1 ? 'Ready to go again?' : `${gap} days since you trained`;
  if (!last) return { title, chips: [] };
  const n = one("SELECT count(*) s, count(DISTINCT exercise) e FROM sets WHERE kind <> 'warmup' AND date = ? AND time = ?", last.date, last.time)!;
  return {
    title, value: fmt(tonnage('date = ? AND time = ?', last.date, last.time)), unit: 't', caption: `lifted ${ago(last.date)}`,
    chips: [{ icon: 'dumbbell', text: count(n.e as number, 'exercise') }, { icon: 'layers', text: count(n.s as number, 'set') }],
  };
}

export function buildScreen(id: string) {
  const { name, theme, builtin } = findPage(id);
  const saved = all('SELECT title, blocks FROM layouts WHERE screen = ? ORDER BY id DESC LIMIT 2', id);
  const wanted = saved[0] ? (JSON.parse(saved[0].blocks as string) as BlockRequest[]) : builtin ? DEFAULTS[theme] : [];
  // Undoing an app change can remove a block type that a saved layout still names.
  const requests = wanted.filter((r) => Object.hasOwn(CATALOG, r.type));
  const top = hero(theme);
  return {
    screen: id, name, theme, hero: { ...top, title: (saved[0]?.title as string) || (builtin ? top.title : name) },
    byCoach: saved.length > (builtin ? 0 : 1), requests,
    blocks: requests.map((r): Block => ({ type: r.type, size: r.size, ...CATALOG[r.type].build(r) })),
  };
}

export function saveLayout(id: string, title: unknown, input: unknown) {
  findPage(id);
  const blocks = validateBlocks(input);
  run('INSERT INTO layouts (screen, title, blocks) VALUES (?, ?, ?)', id, clean(title, 60) ?? null, JSON.stringify(blocks));
}

/** Creates a page, or renames an existing one when it gets an id. Returns the page id. */
export function savePage(input: Record<string, unknown>): string {
  const old = input.id === undefined ? undefined : findPage(input.id);
  const name = clean(input.name, 16) ?? old?.name;
  if (!name) throw new UserError('The page needs a name, up to 16 characters.');
  const icon = (input.icon ?? old?.icon ?? 'target') as Page['icon'];
  if (!ICONS.includes(icon)) throw new UserError(`Icon "${icon}" does not exist. Use: ${ICONS.join(', ')}.`);
  const theme = (input.theme ?? old?.theme ?? 'today') as Theme;
  if (!THEMES.includes(theme)) throw new UserError(`Theme "${theme}" does not exist. Use: ${THEMES.join(', ')}.`);
  if (old) {
    // The theme of a built-in page also picks its default blocks, so only its name and icon change.
    run('UPDATE pages SET name = ?, icon = ?, theme = ? WHERE id = ?', name, icon, old.builtin ? old.theme : theme, old.id);
    return old.id;
  }
  const id = slug(name);
  const pages = listPages();
  if (!id) throw new UserError('The page name needs letters or numbers.');
  if (id === 'sources') throw new UserError('Sources is already a page of the app. Use another name.');
  if (pages.some((p) => p.id === id)) throw new UserError(`Page "${id}" already exists. Edit it with build_board.`);
  if (pages.length >= MAX_PAGES) throw new UserError(`There are already ${MAX_PAGES} pages. Delete one first.`);
  transaction(() => {
    run('INSERT INTO pages (id, name, icon, theme, position) VALUES (?, ?, ?, ?, (SELECT max(position) + 1 FROM pages))', id, name, icon, theme);
    saveLayout(id, input.title, input.blocks);
  });
  return id;
}

export function deletePage(id: unknown) {
  const page = findPage(id);
  if (page.builtin) throw new UserError(`${page.name} is a built-in page. Its blocks can change, but it stays.`);
  transaction(() => {
    run('DELETE FROM layouts WHERE screen = ?', page.id);
    run('DELETE FROM pages WHERE id = ?', page.id);
  });
}
