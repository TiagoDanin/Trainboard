import { chmodSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export const DATA_DIR = resolve(process.env.TRAINBOARD_DATA ?? '.data');
mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });

const DB_FILE = join(DATA_DIR, 'trainboard.db');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS activities (
  id INTEGER PRIMARY KEY, date TEXT NOT NULL, time TEXT NOT NULL, sport TEXT NOT NULL, title TEXT,
  km REAL, seconds INTEGER, kcal REAL, temp_c REAL, avg_hr REAL, source TEXT NOT NULL, ext_id TEXT NOT NULL,
  UNIQUE (source, ext_id)
);
CREATE TABLE IF NOT EXISTS sets (
  id INTEGER PRIMARY KEY, date TEXT NOT NULL, time TEXT NOT NULL, workout TEXT, exercise TEXT NOT NULL,
  set_no INTEGER NOT NULL, kind TEXT NOT NULL, load_kg REAL, reps INTEGER, source TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS sets_exercise ON sets (exercise, date);
CREATE TABLE IF NOT EXISTS days (
  date TEXT PRIMARY KEY, steps INTEGER, km REAL, kcal REAL, resting_hr INTEGER, sleep_min INTEGER,
  sleep_score INTEGER, water_l REAL, source TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS measurements (
  id INTEGER PRIMARY KEY, date TEXT NOT NULL, weight_kg REAL, fat_pct REAL, lean_mass_kg REAL,
  muscle_mass_kg REAL, waist_cm REAL, source TEXT NOT NULL, note TEXT, UNIQUE (date, source)
);
CREATE TABLE IF NOT EXISTS context (name TEXT PRIMARY KEY, body TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS layouts (
  id INTEGER PRIMARY KEY, screen TEXT NOT NULL, title TEXT, blocks TEXT NOT NULL,
  created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY, role TEXT NOT NULL, body TEXT NOT NULL, photo INTEGER NOT NULL DEFAULT 0,
  created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS proposals (
  id INTEGER PRIMARY KEY, kind TEXT NOT NULL, data TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending',
  created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS hevy_exercises (id TEXT PRIMARY KEY, name TEXT NOT NULL, type TEXT NOT NULL, exercise TEXT, last_used TEXT);
CREATE TABLE IF NOT EXISTS hevy_routines (id TEXT PRIMARY KEY, title TEXT NOT NULL, folder_id INTEGER, updated TEXT, body TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS syncs(source TEXT PRIMARY KEY, at TEXT NOT NULL, summary TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS pages (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, icon TEXT NOT NULL, theme TEXT NOT NULL, position INTEGER NOT NULL, builtin INTEGER NOT NULL DEFAULT 0
);
INSERT OR IGNORE INTO pages VALUES
  ('today', 'Today', 'house', 'today', 1, 1), ('strength', 'Strength', 'dumbbell', 'strength', 2, 1),
  ('cardio', 'Cardio', 'activity', 'cardio', 3, 1), ('body', 'Body', 'person', 'body', 4, 1);
CREATE TABLE IF NOT EXISTS evolutions (
  id INTEGER PRIMARY KEY, request TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'queued', summary TEXT,
  created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
`;

function open(file: string, schema: string) {
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');
  db.exec(schema);
  chmodSync(file, 0o600);
  return db;
}

export const db = open(DB_FILE, SCHEMA);

// Credentials live in their own file so the coach's SQL tool can never reach them.
export const openVault = () => {
  const vault = open(join(DATA_DIR, 'vault.db'), 'CREATE TABLE IF NOT EXISTS secrets (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
  return {
    get: (key: string) => vault.prepare('SELECT value FROM secrets WHERE key = ?').get(key)?.value as string | undefined,
    set: (key: string, value: string) => void vault.prepare('INSERT OR REPLACE INTO secrets VALUES (?, ?)').run(key, value),
    del: (key: string) => void vault.prepare('DELETE FROM secrets WHERE key = ?').run(key),
  };
};
export type Vault = ReturnType<typeof openVault>;

export function openReadOnly() {
  return new DatabaseSync(DB_FILE, { readOnly: true, timeout: 5000 });
}

export function transaction<T>(work: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = work();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export type Row = Record<string, string | number | null>;
export const all = (sql: string, ...args: (string | number | null)[]) => db.prepare(sql).all(...args) as Row[];
export const one = (sql: string, ...args: (string | number | null)[]) => db.prepare(sql).get(...args) as Row | undefined;
export const run = (sql: string, ...args: (string | number | null)[]) => db.prepare(sql).run(...args);

export function recordSync(source: string, summary: string) {
  run('INSERT OR REPLACE INTO syncs VALUES (?, ?, ?)', source, new Date().toISOString(), summary);
}
