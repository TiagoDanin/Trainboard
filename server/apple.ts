// Imports the .zip that Apple Health exports. Its XML can pass 1 GB, so it is read tag by tag and never held in memory.
import { createReadStream } from 'node:fs';
import { Unzip, UnzipInflate } from 'fflate';
import { saveFound, type Found, type FoundActivity, type FoundDay, type FoundMeasurement } from './connectors.ts';
import { num, SINCE, UserError } from './util.ts';

const EVENING = 18;
const MIN_EXERCISE_S = 20 * 60;
/** What each unit is worth in the unit of the database: km, kcal, liters, kg. Apple uses the units of the phone. */
const UNITS: Record<string, number> = { km: 1, mi: 1.609344, m: 0.001, kcal: 1, Cal: 1, kJ: 0.239006, L: 1, mL: 0.001, fl_oz_us: 0.0295735, kg: 1, lb: 0.45359237, g: 0.001 };
const SPORT: Record<string, string> = {
  Running: 'run', Walking: 'walk', Hiking: 'walk', Cycling: 'cycling', PaddleSports: 'canoe', Volleyball: 'volleyball', Rowing: 'rowing-machine', Elliptical: 'elliptical',
  TraditionalStrengthTraining: 'strength', FunctionalStrengthTraining: 'strength',
};
/** Added up over the day. Phone and watch both count, so the day takes the device with the highest total. */
const TOTALS: Record<string, 'steps' | 'km' | 'kcal' | 'water_l'> = {
  HKQuantityTypeIdentifierStepCount: 'steps', HKQuantityTypeIdentifierDistanceWalkingRunning: 'km', HKQuantityTypeIdentifierActiveEnergyBurned: 'kcal', HKQuantityTypeIdentifierDietaryWater: 'water_l',
};
const BODY: Record<string, 'weight_kg' | 'lean_mass_kg'> = { HKQuantityTypeIdentifierBodyMass: 'weight_kg', HKQuantityTypeIdentifierLeanBodyMass: 'lean_mass_kg' };
const RESTING = 'HKQuantityTypeIdentifierRestingHeartRate';
const FAT = 'HKQuantityTypeIdentifierBodyFatPercentage';
const SLEEP = 'HKCategoryTypeIdentifierSleepAnalysis';
const TAG = /<(Record|WorkoutStatistics|Workout|\/Workout)\b([^>]*)>/g;

const convert = (value: string | undefined, unit = '') => { const n = num(value); return n === null ? null : n * (UNITS[unit] ?? 1); };
const nextDay = (date: string) => new Date(Date.parse(date) + 86_400_000).toISOString().slice(0, 10);

/** Feed it the XML in pieces of any size; `done` returns the rows. Dates carry the local time of the phone. */
export function appleReader() {
  const totals = new Map<string, number>(); // date|column|device
  const days = new Map<string, FoundDay>();
  const bodies = new Map<string, FoundMeasurement>();
  const activities: FoundActivity[] = [];
  let workout: FoundActivity | null = null;
  let rest = '';
  const add = (date: string, column: string, device: string, value: number) => {
    const key = `${date}|${column}|${device}`;
    totals.set(key, (totals.get(key) ?? 0) + value);
  };
  const row = <T extends { date: string }>(map: Map<string, T>, date: string) => map.get(date) ?? map.set(date, { date } as T).get(date)!;

  function tag(name: string, text: string) {
    if (name === '/Workout') { workout = null; return; }
    const a: Record<string, string> = {};
    for (const [, key, value] of text.matchAll(/(\w+)="([^"]*)"/g)) a[key] = value;
    if (name === 'WorkoutStatistics') {
      if (!workout) return;
      if (a.type.includes('Distance')) workout.km = convert(a.sum, a.unit);
      if (a.type.endsWith('ActiveEnergyBurned')) workout.kcal = convert(a.sum, a.unit);
      if (a.type.endsWith('IdentifierHeartRate')) workout.avg_hr = num(a.average);
      return;
    }
    const date = (a.startDate ?? '').slice(0, 10);
    if (name === 'Workout') {
      const seconds = Math.round((num(a.duration) ?? 0) * (a.durationUnit === 's' ? 1 : a.durationUnit === 'hr' ? 3600 : 60));
      if (date < SINCE || seconds < MIN_EXERCISE_S) return;
      const sport = SPORT[(a.workoutActivityType ?? '').replace('HKWorkoutActivityType', '')] ?? 'other';
      const found: FoundActivity = {
        id: a.startDate, date, time: a.startDate.slice(11, 16), sport, seconds,
        km: convert(a.totalDistance, a.totalDistanceUnit) || null, kcal: convert(a.totalEnergyBurned, a.totalEnergyBurnedUnit) || null,
      };
      activities.push(found);
      workout = text.endsWith('/') ? null : found;
      return;
    }
    const value = convert(a.value, a.unit);
    if (a.type === SLEEP) {
      if (!a.value?.includes('Asleep')) return;
      const end = a.endDate;
      // A night belongs to the day the person woke up, and its first stages can end before midnight.
      const woke = Number(end.slice(11, 13)) >= EVENING ? nextDay(end.slice(0, 10)) : end.slice(0, 10);
      if (woke >= SINCE) add(woke, 'sleep_min', a.sourceName, (Date.parse(end.slice(0, 19).replace(' ', 'T')) - Date.parse(a.startDate.slice(0, 19).replace(' ', 'T'))) / 60_000);
    } else if (value === null || date < SINCE) return;
    else if (TOTALS[a.type]) add(date, TOTALS[a.type], a.sourceName, value);
    else if (a.type === RESTING) row(days, date).resting_hr = Math.round(value);
    else if (BODY[a.type]) row(bodies, date)[BODY[a.type]] = Math.round(value * 100) / 100;
    else if (a.type === FAT) row(bodies, date).fat_pct = Math.round(value * 1000) / 10;
  }

  return {
    push(text: string) {
      rest += text;
      const end = rest.lastIndexOf('>') + 1;
      for (const [, name, attributes] of rest.slice(0, end).matchAll(TAG)) tag(name, attributes);
      rest = rest.slice(end);
    },
    done(): Found {
      const best = new Map<string, number>();
      for (const [key, value] of totals) {
        const cell = key.split('|', 2).join('|');
        best.set(cell, Math.max(best.get(cell) ?? 0, value));
      }
      for (const [cell, value] of best) {
        const [date, column] = cell.split('|') as [string, 'steps' | 'km' | 'kcal' | 'water_l' | 'sleep_min'];
        row(days, date)[column] = column === 'km' || column === 'water_l' ? Math.round(value * 100) / 100 : Math.round(value);
      }
      return { activities, days: [...days.values()], measurements: [...bodies.values()] };
    },
  };
}

function readZip(file: string): Promise<Found | null> {
  return new Promise((resolve, reject) => {
    const reader = appleReader();
    let found = false;
    const input = createReadStream(file);
    const fail = (error: unknown) => { input.destroy(); reject(error); };
    const unzip = new Unzip((entry) => {
      // The name of the XML follows the language of the phone; the other one is a clinical copy of the same data.
      if (!/^apple_health_export\/[^/]+\.xml$/.test(entry.name) || /cda/i.test(entry.name)) return;
      found = true;
      const decoder = new TextDecoder();
      entry.ondata = (error, chunk, final) => {
        if (error) return fail(error);
        try { reader.push(decoder.decode(chunk, { stream: !final })); } catch (problem) { fail(problem); }
      };
      entry.start();
    });
    unzip.register(UnzipInflate);
    input.on('data', (chunk) => { try { unzip.push(chunk as Buffer); } catch (error) { fail(error); } });
    input.on('end', () => {
      try { unzip.push(new Uint8Array(0), true); } catch (error) { return reject(error); }
      resolve(found ? reader.done() : null);
    });
    input.on('error', reject);
  });
}

export async function importApple(file: string) {
  let found;
  try {
    found = await readZip(file);
  } catch (error) {
    console.error('apple', (error as Error).message);
    throw new UserError('Could not open this file. Send the .zip that Apple Health exports, without unpacking it.');
  }
  if (!found) throw new UserError('This zip has no Apple Health data. In the Health app, tap your photo, then Export All Health Data.');
  return saveFound('apple', found);
}
