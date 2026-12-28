import { ATHLETE } from './athlete.ts';

/** Older history exists in the exports but is out of the analysis. */
export const SINCE = ATHLETE.since;

const HOUR = 3_600_000;
export const DAY = 24 * HOUR;

export function toLocal(utc: string | number | Date) {
  const iso = new Date(new Date(utc).getTime() + ATHLETE.utcOffset * HOUR).toISOString();
  return { date: iso.slice(0, 10), time: iso.slice(11, 16) };
}

export const today = () => toLocal(Date.now()).date;
export const addDays = (date: string, n: number) => new Date(Date.parse(date) + n * DAY).toISOString().slice(0, 10);
/** Weeks run from Monday to Sunday. */
export const mondayOf = (date: string) => addDays(date, -((new Date(date).getUTCDay() + 6) % 7));
export const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / DAY);

export const weekday = (date: string, style: 'long' | 'short' = 'long', language = 'en') => new Intl.DateTimeFormat(language, { weekday: style, timeZone: 'UTC' }).format(new Date(`${date}T00:00:00Z`));

/** Empty stays null: a missing value is never a zero. */
export function num(value: unknown): number | null {
  if (value === null || value === undefined || value === '' || value === 'null') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n') {
      row.push(field.replace(/\r$/, ''));
      rows.push(row);
      row = [];
      field = '';
    } else field += c;
  }
  if (field || row.length) rows.push([...row, field]);
  return rows;
}

export function csvObjects(text: string): Record<string, string>[] {
  const [header, ...rows] = parseCsv(text.replace(/^\uFEFF/, ''));
  if (!header) return [];
  return rows.filter((r) => r.length > 1).map((r) => Object.fromEntries(header.map((h, i) => [h, r[i] ?? ''])));
}

/** '1:02:03' or '16:00' to seconds. */
export function clockToSeconds(text: string): number | null {
  if (!text) return null;
  return text.split(':').reduce((total, part) => total * 60 + Number(part), 0);
}

export const slug = (name: string) =>
  name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

export class UserError extends Error {}
