// Loads the fitness workspace into SQLite. Usage: node server/seed.ts <folder with csv, md and json files>
// The workspace files are in Portuguese, so this is the only place that knows their column names.
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { hashPassword } from './auth.ts';
import { DATA_DIR, db, one, openVault, transaction } from './db.ts';
import { exerciseKey, realLoad, sportOf } from './exercises.ts';
import { dedupe, saveHevy, saveStrava } from './sources.ts';
import { clockToSeconds, csvObjects, num } from './util.ts';

const dir = resolve(process.argv[2] ?? join(DATA_DIR, 'seed'));
const read = (name: string) => (existsSync(join(dir, name)) ? readFileSync(join(dir, name), 'utf8') : '');

transaction(() => {
  db.exec('DELETE FROM activities; DELETE FROM sets; DELETE FROM days; DELETE FROM measurements;');
  const activity = db.prepare(
    'INSERT OR IGNORE INTO activities (date, time, sport, title, km, seconds, kcal, temp_c, avg_hr, source, ext_id) VALUES (?,?,?,?,?,?,?,?,?,?,?)');
  csvObjects(read('atividades.csv')).forEach((r, i) => {
    const source = r.fonte === 'strava-mcp' ? 'strava' : r.fonte;
    const sport = sportOf(r.modalidade) ?? 'other';
    activity.run(r.data, r.hora || '00:00', sport, r.titulo || null, num(r.distancia_km), clockToSeconds(r.tempo_mov), num(r.kcal),
      num(r.temp_c), num(r.fc_med), source, r.id_externo || (source === 'samsung' ? `${r.data}|${r.hora}|${sport}` : `csv:${i}`));
  });
  const set = db.prepare('INSERT INTO sets (date, time, workout, exercise, set_no, kind, load_kg, reps, source) VALUES (?,?,?,?,?,?,?,?,?)');
  for (const r of csvObjects(read('cargas.csv'))) {
    const key = exerciseKey(r.exercicio);
    set.run(r.data, r.hora || '00:00', r.treino, key, num(r.serie), r.tipo || 'normal', realLoad(key, r.data, num(r.carga_kg)), num(r.reps), r.fonte);
  }
  const day = db.prepare('INSERT INTO days (date, steps, km, kcal, resting_hr, sleep_min, sleep_score, water_l, source) VALUES (?,?,?,?,?,?,?,?,?)');
  for (const r of csvObjects(read('wearable-diario.csv'))) {
    day.run(r.data, num(r.passos), num(r.distancia_km), num(r.kcal_ativa), num(r.fc_repouso), num(r.sono_min), num(r.sono_score), num(r.agua_l), r.fonte);
  }
  const body = db.prepare(
    'INSERT INTO measurements (date, weight_kg, fat_pct, lean_mass_kg, muscle_mass_kg, waist_cm, source, note) VALUES (?,?,?,?,?,?,?,?)');
  for (const r of csvObjects(read('medidas.csv'))) {
    body.run(r.data, num(r.peso_kg), num(r.gordura_pct), num(r.massa_magra_kg), num(r.massa_muscular_kg), num(r.cintura_cm), r.fonte, r.obs || null);
  }
  const context = db.prepare('INSERT OR REPLACE INTO context VALUES (?, ?)');
  for (const [file, name] of [['athlete.md', 'rules'], ['perfil.md', 'profile'], ['plano-atual.md', 'training-plan']]) if (read(file)) context.run(name, read(file));
});

if (read('hevy.json')) console.log('hevy', saveHevy(JSON.parse(read('hevy.json'))));
if (read('strava.json')) {
  type McpActivity = { id: string; name: string; sport_type: string; start_local: string;
    summary: { distance: number; moving_time: number; total_calories?: number }; weather?: { temperature?: number } };
  console.log('strava', saveStrava((JSON.parse(read('strava.json')) as McpActivity[]).map((a) => ({
    ...a, distance: a.summary.distance, moving_time: a.summary.moving_time, kcal: a.summary.total_calories, temp_c: a.weather?.temperature,
  }))));
}
transaction(dedupe);

const vault = openVault();
if (!vault.get('password')) {
  const password = read('senha.txt').trim() || randomBytes(12).toString('base64url');
  vault.set('password', hashPassword(password));
  if (!read('senha.txt')) writeFileSync(join(dir, 'senha.txt'), password, { mode: 0o600 });
}
for (const table of ['activities', 'sets', 'days', 'measurements', 'context']) {
  console.log(table, one(`SELECT count(*) n FROM ${table}`)!.n);
}
