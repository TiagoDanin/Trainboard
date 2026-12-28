// Who the app is for. Lives in the data folder, never in the code: see example/athlete.json and example/athlete.md.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DATA_DIR } from './db.ts';

export type Athlete = {
  name: string; place: string;
  /** Hours from UTC. A fixed offset: places with daylight saving are off by an hour for part of the year. */
  utcOffset: number;
  /** Of the weekday the app writes in the titles of routines, like "pt-BR". */
  language: string;
  /** Older history is ignored by every import. */
  since: string;
  goal: { weight: number; fat: number; start: string; end: string; safeWeeklyKg: number };
  /** Dumbbell exercises logged per hand until a date; from then on the load is the sum of both. */
  perDumbbellUntil: Record<string, string>;
};

const DAY = 86_400_000;
const day = (offset: number) => new Date(Date.now() + offset * DAY).toISOString().slice(0, 10);
const DEFAULTS: Athlete = {
  name: 'the athlete', place: 'local time', utcOffset: 0, language: 'en', since: day(-180),
  goal: { weight: 75, fat: 18, start: day(-90), end: day(60), safeWeeklyKg: 0.5 }, perDumbbellUntil: {},
};

const file = join(DATA_DIR, 'athlete.json');
export const ATHLETE: Athlete = { ...DEFAULTS, ...(existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {}) };
