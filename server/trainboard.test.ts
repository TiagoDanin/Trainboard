import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { strToU8, zipSync } from 'fflate';

const dir = mkdtempSync(join(tmpdir(), 'trainboard-'));
process.env.TRAINBOARD_DATA = dir;
writeFileSync(join(dir, 'athlete.json'), JSON.stringify({ utcOffset: -3, since: '2026-05-23', perDumbbellUntil: { 'incline-bench-press-dumbbell': '2026-10-03' } }));
const { all, one, openVault, run } = await import('./db.ts');
const { saveHevy } = await import('./sources.ts');
const { connectorStatus, CONNECTORS, finishLogin, saveFound, sync } = await import('./connectors.ts');
const { importSamsung } = await import('./samsung.ts');
const { appleReader, importApple } = await import('./apple.ts');
const { buildScreen, deletePage, listPages, saveLayout, savePage, validateBlocks } = await import('./blocks.ts');
const { converse, MODEL } = await import('./bedrock.ts');
const { recentLifts, situation } = await import('./coach.ts');
const { engineerTools } = await import('./engineer.ts');
const { TOOLS } = await import('./tools.ts');
const { copyParts, requestEvolution } = await import('./evolve.ts');
const { answerProposal, propose } = await import('./records.ts');
const { proposeRoutines, sendRoutines } = await import('./routines.ts');
const { checkPassword, checkToken, createToken, hashPassword } = await import('./auth.ts');
const { exerciseKey } = await import('./exercises.ts');
const { addDays, mondayOf, parseCsv, today, weekday } = await import('./util.ts');

const set = (type: string, weight_kg: number | null, reps: number | null, distance_meters: number | null = null, duration_seconds: number | null = null) =>
  ({ type, weight_kg, reps, distance_meters, duration_seconds });

test('csv keeps quoted commas, quotes and line breaks', () => {
  assert.deepEqual(parseCsv('a,"b, ""c""\nd"\r\n1,'), [['a', 'b, "c"\nd'], ['1', '']]);
});

test('every screen renders with no data at all', () => {
  for (const page of listPages()) assert.ok(buildScreen(page.id).blocks.length);
});

test('the week runs from Monday to Sunday', () => {
  assert.equal(mondayOf('2026-12-21'), '2026-12-21');
  assert.equal(mondayOf('2026-12-24'), '2026-12-21');
  assert.equal(mondayOf('2026-12-27'), '2026-12-21');
  saveLayout('today', undefined, [{ type: 'week', size: 'wide' }]);
  const { viz } = buildScreen('today').blocks[0];
  assert.ok(viz.k === 'days');
  assert.deepEqual(viz.days.map((d) => d.label), ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']);
  assert.equal(viz.days.filter((d) => d.when === 'today').length, 1);
  run('DELETE FROM layouts');
});

test('pages: added with blocks, edited, renamed and deleted, while the built-in ones stay', () => {
  const blocks = [{ type: 'week', size: 'wide' }];
  const id = savePage({ name: 'Canoe Prep', icon: 'sailboat', theme: 'cardio', blocks });
  assert.equal(id, 'canoe-prep');
  assert.equal(buildScreen(id).hero.title, 'Canoe Prep');
  assert.equal(buildScreen(id).byCoach, false);
  saveLayout(id, 'Two weeks out', [...blocks, { type: 'sleep', size: 'small' }]);
  assert.equal(buildScreen(id).blocks.length, 2);
  assert.equal(buildScreen(id).byCoach, true);
  assert.throws(() => savePage({ name: 'Canoe prep', blocks }), /already exists/);
  assert.throws(() => savePage({ name: 'Bad', blocks: [{ type: 'nope', size: 'wide' }] }), /does not exist/);
  assert.equal(listPages().some((p) => p.id === 'bad'), false);
  savePage({ id, name: 'Paddling' });
  assert.deepEqual(listPages().map((p) => p.name), ['Today', 'Strength', 'Cardio', 'Body', 'Paddling']);
  assert.throws(() => deletePage('today'), /built-in/);
  deletePage(id);
  assert.throws(() => buildScreen(id), /does not exist/);
  assert.equal(one('SELECT count(*) n FROM layouts')!.n, 0);
});

test('a saved layout survives the removal of a block type', () => {
  run("INSERT INTO layouts (screen, blocks) VALUES ('today', ?)", JSON.stringify([{ type: 'gone', size: 'wide' }, { type: 'week', size: 'wide' }]));
  assert.deepEqual(buildScreen('today').blocks.map((b) => b.type), ['week']);
  run('DELETE FROM layouts');
});

test('replacing a version drops files that the new one does not have, and changes stay off outside the Sprite', () => {
  const [from, to] = [join(dir, 'new'), join(dir, 'app')];
  for (const [path, body] of [[from, 'new'], [to, 'old']]) {
    mkdirSync(join(path, 'server'), { recursive: true });
    writeFileSync(join(path, 'server', 'a.ts'), body);
  }
  writeFileSync(join(to, 'server', 'stale.ts'), '');
  writeFileSync(join(to, 'keep.json'), '');
  copyParts(from, to, ['server']);
  assert.equal(readFileSync(join(to, 'server', 'a.ts'), 'utf8'), 'new');
  assert.ok(!existsSync(join(to, 'server', 'stale.ts')));
  assert.ok(existsSync(join(to, 'keep.json')));
  delete process.env.TRAINBOARD_EVOLVE;
  assert.throws(() => requestEvolution('Add a block with the longest streak'), /Sprite/);
});

test('the same lift gets one key whatever Hevy calls it', () => {
  for (const title of ['Remada Sentada (Cabo)', 'Remada Sentada (Cabo) - Pega Reta', 'Remada Sentada com Pegada em V (Cabo)', 'remada-sentada-cabo', 'Seated Cable Row']) {
    assert.equal(exerciseKey(title), 'seated-cable-row');
  }
});

test('hevy import is local time, idempotent and keeps cardio out of the sets', () => {
  const workout = {
    id: 'w1', title: 'Treino', start_time: '2026-09-05T01:30:00+00:00', exercises: [
      { title: 'Caminhada', sets: [set('normal', null, null, 1000, 400)] },
      { title: 'Supino Inclinado (Halter)', sets: [set('warmup', 5, 12), set('normal', 14, 10)] },
      { title: 'Corrida', sets: [set('normal', null, null, 2600, 1400)] },
    ],
  };
  saveHevy([workout]);
  saveHevy([workout]);
  const sets = all('SELECT date, time, load_kg FROM sets ORDER BY set_no');
  assert.equal(sets.length, 2);
  assert.deepEqual({ ...sets[1] }, { date: '2026-09-04', time: '22:30', load_kg: 28 });
  assert.equal(all('SELECT * FROM activities').length, 2);
});

test('a connector wins over the same run in hevy, drops the mirrored gym session and keeps what it knew', () => {
  const activities = [
    { id: '1', date: '2026-09-04', time: '22:40', sport: 'run', km: 2.66, seconds: 1397, avg_hr: 150 },
    { id: '2', date: '2026-09-04', time: '22:30', sport: 'strength', seconds: 3000 },
    { id: '3', date: '2020-01-01', time: '10:00', sport: 'run', km: 5 },
  ];
  saveFound('watch', { activities, days: [{ date: '2026-09-04', steps: 9000 }] });
  saveFound('watch', { activities: [{ id: '1', date: '2026-09-04', time: '22:40', sport: 'run', km: 2.7 }], days: [{ date: '2026-09-04', sleep_min: 400 }] });
  assert.deepEqual(all("SELECT source, km, avg_hr FROM activities WHERE sport = 'run'").map((r) => ({ ...r })), [{ source: 'watch', km: 2.7, avg_hr: 150 }]);
  assert.equal(one("SELECT count(*) n FROM activities WHERE source = 'watch'")!.n, 1);
  assert.deepEqual({ ...one("SELECT steps, sleep_min FROM days WHERE date = '2026-09-04'") }, { steps: 9000, sleep_min: 400 });
  run("DELETE FROM days WHERE source = 'watch'");
});

test('connectors: key, login with a signed state, and file', async () => {
  const vault = openVault();
  const calls: string[] = [];
  const service = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    calls.push(new URLSearchParams(body).get('grant_type')!);
    res.end(JSON.stringify({ access_token: 'access', refresh_token: 'next' }));
  }).listen(0);
  await new Promise((r) => service.once('listening', r));
  const found = (steps: number) => ({ days: [{ date: '2026-09-10', steps }] });
  const base = { name: 'Test', help: 'x' };
  CONNECTORS.a = { ...base, kind: 'key', fields: [{ name: 'token', label: 'Token' }], load: async ({ token }) => found(token.length) };
  CONNECTORS.b = {
    ...base, kind: 'oauth', authorizeUrl: 'https://example.com/login', tokenUrl: `http://127.0.0.1:${(service.address() as { port: number }).port}`, scope: 'read',
    load: async (token) => { assert.equal(token, 'access'); return found(2); },
  };
  CONNECTORS.c = { ...base, kind: 'file', accept: '.csv', parse: (text) => found(Number(text)) };
  await assert.rejects(sync(vault, 'a', {}, 'https://x'), /Fill in the Token/);
  await assert.rejects(sync(vault, 'constructor', {}, 'https://x'), /does not exist/);
  assert.equal((await sync(vault, 'a', { token: 'abcd' }, 'https://x')).summary, '1 days');
  const { authorize } = await sync(vault, 'b', { id: '1', secret: 's' }, 'https://x');
  const url = new URL(authorize!);
  assert.equal(url.searchParams.get('redirect_uri'), 'https://x/api/connectors/callback');
  await assert.rejects(finishLogin(vault, new URLSearchParams({ code: 'c', state: createToken(vault, 'session') }), 'https://x'), /not completed/);
  await finishLogin(vault, new URLSearchParams({ code: 'c', state: url.searchParams.get('state')! }), 'https://x');
  assert.equal((await sync(vault, 'b', {}, 'https://x')).summary, '1 days');
  assert.deepEqual(calls, ['authorization_code', 'refresh_token']);
  assert.equal(vault.get('b_refresh'), 'next');
  assert.equal((await sync(vault, 'c', { text: '7' }, 'https://x')).summary, '1 days');
  assert.equal(one("SELECT steps FROM days WHERE date = '2026-09-10'")!.steps, 7);
  assert.ok(!JSON.stringify(connectorStatus(vault)).includes('abcd'));
  service.close();
  for (const id of ['a', 'b', 'c']) delete CONNECTORS[id];
  run("DELETE FROM days WHERE date = '2026-09-10'");
});

test('samsung zip: metadata line, UTC, naps, double step counters and overlap with the gym', async () => {
  const file = (name: string, header: string, rows: string[]) => ({ [`export/com.samsung.${name}.20260901.csv`]: strToU8(`com.samsung.${name},1,2\n${header}\n${rows.join('\n')}\n`) });
  writeFileSync(join(dir, 's.zip'), zipSync({
    ...file('shealth.step_daily_trend', 'day_time,count,distance,calorie', ['2026-09-10 00:00:00.000,3000,2000,90,', '2026-09-10 00:00:00.000,7000,5000,200,']),
    ...file('shealth.sleep', 'sleep_duration,sleep_score,com.samsung.health.sleep.end_time', ['400,80,2026-09-10 12:00:00.000,', '40,,2026-09-10 20:00:00.000,']),
    ...file('health.weight', 'weight,body_fat,muscle_mass,com.samsung.health.weight.start_time', ['86.4,25.1,,2026-09-11 01:00:00.000,']),
    ...file('shealth.exercise', 'com.samsung.health.exercise.exercise_type,com.samsung.health.exercise.duration,com.samsung.health.exercise.start_time',
      ['5001,7200000,2026-09-09 22:00:00.000,', '15002,3600000,2026-09-05 01:40:00.000,']),
    'export/photo.jpg': new Uint8Array(10),
  }));
  assert.deepEqual(await importSamsung(join(dir, 's.zip')), { days: 1, weighIns: 1 });
  const day = one("SELECT steps, sleep_min, sleep_score FROM days WHERE date = '2026-09-10'");
  assert.deepEqual({ ...day }, { steps: 7000, sleep_min: 400, sleep_score: 80 });
  assert.equal(one('SELECT date FROM measurements')!.date, '2026-09-10');
  assert.deepEqual(all("SELECT date, time, sport FROM activities WHERE source = 'samsung'").map((r) => ({ ...r })), [{ date: '2026-09-09', time: '19:00', sport: 'volleyball' }]);
  writeFileSync(join(dir, 'bad.zip'), 'not a zip');
  await assert.rejects(importSamsung(join(dir, 'bad.zip')), /zip/);
});

test('apple health zip: two devices, a night across midnight, units, and tags cut in half', async () => {
  const record = (type: string, unit: string, value: string, start: string, end = start, source = 'Watch') =>
    `<Record type="HK${type}" sourceName="${source}" unit="${unit}" startDate="2026-11-${start} -0300" endDate="2026-11-${end} -0300" value="${value}"/>`;
  const sleep = (value: string, start: string, end: string) => record('CategoryTypeIdentifierSleepAnalysis', '', `HKCategoryValueSleepAnalysis${value}`, start, end);
  const xml = `<HealthData>${[
    record('QuantityTypeIdentifierStepCount', 'count', '3000', '10 08:00:00'), record('QuantityTypeIdentifierStepCount', 'count', '4000', '10 18:00:00'),
    record('QuantityTypeIdentifierStepCount', 'count', '5000', '10 12:00:00', undefined, 'iPhone'),
    sleep('AsleepCore', '09 22:30:00', '09 23:30:00'), sleep('Awake', '09 23:30:00', '10 00:00:00'), sleep('AsleepDeep', '10 00:00:00', '10 05:00:00'),
    record('QuantityTypeIdentifierRestingHeartRate', 'count/min', '55', '10 07:00:00'),
    record('QuantityTypeIdentifierBodyMass', 'lb', '176.37', '10 07:00:00'), record('QuantityTypeIdentifierBodyFatPercentage', '%', '0.215', '10 07:00:00'),
  ].join('\n')}
    <Workout workoutActivityType="HKWorkoutActivityTypeRunning" duration="30" durationUnit="min" startDate="2026-11-11 07:00:00 -0300" endDate="2026-11-11 07:30:00 -0300">
      <WorkoutStatistics type="HKQuantityTypeIdentifierDistanceWalkingRunning" sum="3.1069" unit="mi"/><WorkoutStatistics type="HKQuantityTypeIdentifierHeartRate" average="151" unit="count/min"/></Workout>
    <Workout workoutActivityType="HKWorkoutActivityTypeWalking" duration="5" durationUnit="min" startDate="2026-11-11 09:00:00 -0300" endDate="2026-11-11 09:05:00 -0300"/></HealthData>`;
  writeFileSync(join(dir, 'a.zip'), zipSync({ 'apple_health_export/exportação.xml': strToU8(xml), 'apple_health_export/export_cda.xml': strToU8('<x/>') }));
  assert.equal(await importApple(join(dir, 'a.zip')), '1 activities, 1 days, 1 measurements');
  assert.deepEqual({ ...one("SELECT steps, sleep_min, resting_hr FROM days WHERE date = '2026-11-10'") }, { steps: 7000, sleep_min: 360, resting_hr: 55 });
  assert.deepEqual({ ...one("SELECT weight_kg, fat_pct FROM measurements WHERE source = 'apple'") }, { weight_kg: 80, fat_pct: 21.5 });
  const { km, seconds, avg_hr } = one("SELECT km, seconds, avg_hr FROM activities WHERE source = 'apple'")!;
  assert.deepEqual([Math.round((km as number) * 100) / 100, seconds, avg_hr], [5, 1800, 151]);
  const reader = appleReader();
  for (const c of xml) reader.push(c);
  assert.equal(reader.done().days!.find((d) => d.date === '2026-11-10')!.steps, 7000);
  await assert.rejects(importApple(join(dir, 'bad.zip')), /zip/);
});

test('garmin csv: names, units and empty cells; the same run in apple health counts once', async () => {
  const csv = 'Activity Type,Date,Favorite,Title,Distance,Calories,Time,Avg HR\n'
    + 'Running,2026-11-11 07:01:00,false,"Morning, easy",5.02,"1,310",00:30:05,150\nPool Swim,2026-11-12 07:00:00,false,Swim,"1,500",--,00:40:00.6,--\n';
  assert.equal((await sync(openVault(), 'garmin', { text: csv }, 'https://x')).summary, '2 activities');
  assert.deepEqual(all("SELECT sport, title, km, seconds, kcal, avg_hr FROM activities WHERE source = 'garmin' ORDER BY date").map((r) => ({ ...r })), [
    { sport: 'run', title: 'Morning, easy', km: 5.02, seconds: 1805, kcal: 1310, avg_hr: 150 }, { sport: 'other', title: 'Swim', km: 1.5, seconds: 2401, kcal: null, avg_hr: null },
  ]);
  assert.equal(one("SELECT count(*) n FROM activities WHERE source = 'apple'")!.n, 0);
  await assert.rejects(sync(openVault(), 'garmin', { text: 'a,b\n1,2' }, 'https://x'), /not the CSV/);
  run("DELETE FROM activities WHERE source = 'garmin'");
  run("DELETE FROM measurements WHERE source = 'apple'");
});

test('layout validation rejects unknown blocks, unknown exercises, too many side blocks and overflow', () => {
  assert.throws(() => validateBlocks([{ type: 'constructor', size: 'wide' }]), /does not exist/);
  assert.throws(() => validateBlocks([{ type: 'exercise', size: 'wide', exercise: 'nothing' }]), /has no sets/);
  assert.throws(() => validateBlocks(Array(3).fill({ type: 'volume', size: 'large' })), /8 cells/);
  assert.throws(() => validateBlocks(Array(5).fill({ type: 'week', size: 'side' })), /Up to 4/);
  assert.equal(validateBlocks([{ type: 'exercise', size: 'wide', exercise: 'incline-bench-press-dumbbell' }]).length, 1);
});

test('a proposal is only stored when confirmed, once, with the edited values', () => {
  const id = propose('measurement', { source: 'Fitdays', values: { weight_kg: 86.9 } });
  assert.equal(one("SELECT count(*) n FROM measurements WHERE source = 'fitdays'")!.n, 0);
  answerProposal(id, 'save', { weight_kg: '86,7' });
  assert.deepEqual({ ...one("SELECT date, weight_kg, fat_pct FROM measurements WHERE source = 'fitdays'") }, { date: today(), weight_kg: 86.7, fat_pct: null });
  assert.throws(() => answerProposal(id, 'save'), /already answered/);
  assert.throws(() => propose('measurement', { values: { weight_kg: 869 } }), /must be between/);
});

test('routines: checked against Hevy ids, and a failure halfway never sends the same one twice', async (t) => {
  run("INSERT INTO hevy_exercises (id, name, type) VALUES ('LEG', 'Leg Press', 'weight_reps')");
  const old = { id: 'r1', title: 'Old', folder_id: 7, updated_at: '2026-12-20', exercises: [] };
  run("INSERT INTO hevy_routines VALUES ('r1', 'Old', 7, '2026-12-20', ?)", JSON.stringify(old));
  const routine = (title: string, more: object = {}) => ({ title, exercises: [{ id: 'LEG', rest_seconds: 90, note: 'Slow', sets: [{ count: 2, weight_kg: 55, reps: 12, reps_to: 15 }] }], ...more });
  assert.throws(() => proposeRoutines([{ title: 'A', exercises: [{ id: 'NOPE', sets: [{ reps: 10 }] }] }]), /does not exist/);
  assert.throws(() => proposeRoutines([routine('A', { replaces: 'other' })]), /not in Hevy/);
  assert.throws(() => proposeRoutines([{ title: 'A', exercises: [{ id: 'LEG', sets: [{ weight_kg: 50 }] }] }]), /needs reps/);
  const mixed = (type: string) => proposeRoutines([{ title: 'A', exercises: [{ id: 'LEG', sets: [{ type, weight_kg: 17, reps: 12 }, { weight_kg: 62.5, reps: 8 }] }] }]);
  assert.throws(() => mixed('normal'), /its own entry/);
  mixed('warmup');
  const triple = { count: 3, weight_kg: 55, reps: 12 };
  assert.throws(() => proposeRoutines([{ title: 'A', exercises: [{ id: 'LEG', sets: [triple, triple, triple] }] }]), /one entry/);
  const day = addDays(today(), 3);
  const title = (written: string, asked?: string) => JSON.parse(String(one('SELECT data FROM proposals WHERE id = ?', proposeRoutines([routine(written, { weekday: asked })]))!.data)).routines[0].title;
  const right = `${weekday(day, 'short')} ${day.slice(8)}/${day.slice(5, 7)} · Legs`;
  assert.equal(title('Legs', weekday(day)), right);
  assert.equal(title('Wed 01/01/2027 · Legs', weekday(day)), right);
  assert.equal(title('Thu · Legs', weekday(day)), right);
  assert.equal(title('Legs'), 'Legs');
  assert.throws(() => title('Wed 01/01 · Legs'), /give the weekday/);
  assert.throws(() => title('Legs', 'quinta'), /weekday must be/);

  const first = proposeRoutines([routine('Draft')]);
  const id = proposeRoutines([routine('A', { replaces: 'r1' }), routine('B')]);
  assert.equal(one('SELECT status FROM proposals WHERE id = ?', first)!.status, 'discarded');

  const writes: string[] = [];
  let broken = true;
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    if (init.method === 'GET') return Response.json({ page_count: 1, routines: [old] });
    const { routine: sent } = JSON.parse(String(init.body));
    writes.push(`${init.method} ${sent.title} ${sent.folder_id}`);
    assert.deepEqual(sent.exercises[0].sets.map((s: { rep_range: object }) => s.rep_range), [{ start: 12, end: 15 }, { start: 12, end: 15 }]);
    return init.method === 'POST' && broken ? new Response('{}', { status: 500 }) : Response.json({});
  });
  await assert.rejects(sendRoutines(id, 'key'), /error 500/);
  broken = false;
  await sendRoutines(id, 'key');
  assert.deepEqual(writes, ['PUT A 7', 'POST B 7', 'POST B 7']);
  const saved = one('SELECT status, data FROM proposals WHERE id = ?', id)!;
  assert.equal(saved.status, 'saved');
  assert.equal(JSON.parse(saved.data as string).previous[0].title, 'Old');
  await assert.rejects(sendRoutines(id, 'key'), /already answered/);
});

test('sessions: password, purpose, expiry and tampering', () => {
  const vault = openVault();
  vault.set('password', hashPassword('right'));
  assert.ok(checkPassword('right', vault.get('password')!));
  assert.ok(!checkPassword('wrong', vault.get('password')!));
  const token = createToken(vault, 'session');
  assert.ok(checkToken(vault, 'session', token));
  assert.ok(!checkToken(vault, 'connect-a', token));
  assert.ok(!checkToken(vault, 'session', token.replace(/\.\d+\./, '.9999999999999.')));
  assert.ok(!checkToken(vault, 'session', createToken(vault, 'session', -1)));
  vault.set('password', hashPassword('new'));
  assert.ok(!checkToken(vault, 'session', token));
});

test('exercise progress: a plateau, a gain and a drop read differently', () => {
  const add = (exercise: string, loads: number[]) => loads.forEach((load, i) =>
    run("INSERT INTO sets (date, time, exercise, set_no, kind, load_kg, reps, source) VALUES (?, '10:00', ?, 1, 'normal', ?, 10, 'manual')", `2026-10-0${i + 1}`, exercise, load));
  add('flat', [20, 30, 30, 30]);
  add('up', [20, 25, 30]);
  add('down', [20, 30, 25]);
  const meta = (exercise: string) => {
    run("INSERT INTO layouts (screen, blocks) VALUES ('today', ?)", JSON.stringify(validateBlocks([{ type: 'exercise', size: 'wide', exercise }])));
    return buildScreen('today').blocks[0].meta;
  };
  assert.equal(meta('flat'), '3 sessions at this load');
  assert.equal(meta('up'), '+10 kg since Oct 1');
  assert.equal(meta('down'), 'Peak 30 kg');
  run('DELETE FROM layouts');
});

/** One frame of the AWS event stream, without the checksums, which are not verified. */
function frame(type: string, data: object) {
  const header = (name: string, value: string) => Buffer.concat([Buffer.from([name.length]), Buffer.from(name), Buffer.from([7, 0, value.length]), Buffer.from(value)]);
  const headers = Buffer.concat([header(':event-type', type), header(':content-type', 'application/json')]);
  const body = Buffer.from(JSON.stringify(data));
  const start = Buffer.alloc(12);
  start.writeUInt32BE(16 + headers.length + body.length, 0);
  start.writeUInt32BE(headers.length, 4);
  return Buffer.concat([start, headers, body, Buffer.alloc(4)]);
}

test('bedrock: runs the tools, reports their errors and returns the last text', async () => {
  const use = (id: string, name: string, ...json: string[]) => [
    frame('contentBlockStart', { start: { toolUse: { toolUseId: id, name } } }), ...json.map((input) => frame('contentBlockDelta', { delta: { toolUse: { input } } })),
  ];
  const turns = [
    [frame('messageStop', { stopReason: 'end_turn' })], // only reasoning: the turn is asked again
    [frame('contentBlockDelta', { delta: { text: 'Let me check.' } }), ...use('a', 'add', '{"x":', '2}'), ...use('b', 'add', '{"x":'), ...use('c', 'nope', '{}')],
    [frame('contentBlockDelta', { delta: { text: 'It is ' } }), frame('contentBlockDelta', { delta: { text: '3 é.' } })],
  ];
  const sent: any[] = [];
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    sent.push(JSON.parse(body));
    // Cut in odd places, because the network does not respect the frames.
    const bytes = Buffer.concat(turns[sent.length - 1]);
    for (let at = 0; at < bytes.length; at += 7) res.write(bytes.subarray(at, at + 7));
    res.end();
  }).listen(0);
  await new Promise((r) => server.once('listening', r));
  const answer = await converse({
    endpoint: { url: `http://127.0.0.1:${(server.address() as { port: number }).port}`, headers: {} }, model: MODEL, system: 's', content: [{ text: 'hi' }], maxTurns: 3, maxTokens: 10,
    signal: AbortSignal.timeout(5000), tools: [{ name: 'add', description: 'd', inputSchema: {}, call: ({ x }) => String(x + 1) }],
  });
  server.close();
  assert.equal(answer, 'It is 3 é.');
  assert.deepEqual(sent.map((s) => 'additionalModelRequestFields' in s), [true, false, true]);
  const [ok, cut, unknown] = sent[2].messages[2].content.map((c: any) => c.toolResult);
  assert.deepEqual([ok.toolUseId, ok.status, ok.content[0].text], ['a', 'success', '3']);
  assert.match(cut.content[0].text, /not valid JSON/);
  assert.deepEqual([unknown.status, unknown.content[0].text], ['error', 'Unknown tool.']);
});

test('recent lifts: first load, last session and Hevy id, without the warmup', () => {
  const add = (date: string, kind: string, load: number) => run("INSERT INTO sets (date, time, workout, exercise, set_no, kind, load_kg, reps, source) VALUES (?, '10:00', 'Pull', 'row-test', 1, ?, ?, 10, 'manual')", date, kind, load);
  add('2026-06-01', 'normal', 40);
  add(today(), 'warmup', 20);
  add(today(), 'normal', 60);
  add(today(), 'normal', 60);
  run("INSERT INTO hevy_exercises (id, name, type, exercise, last_used) VALUES ('ROW', 'Row', 'weight_reps', 'row-test', ?)", today());
  assert.ok(recentLifts().split('\n').includes(`row-test | ROW | 40 kg on 2026-06-01 | Pull ${today()} | 60x10 60x10`));
});

test('the coach is told how long ago the last workout was', () => {
  assert.match(situation(), new RegExp(`Last workout on record: ${today()} \\(today\\)`));
  const kept = all('SELECT id, date FROM sets WHERE date > ?', addDays(today(), -2));
  run('UPDATE sets SET date = ? WHERE date > ?', addDays(today(), -2), addDays(today(), -2));
  assert.match(situation(), /\(2 days ago, so none is recorded today\)/);
  for (const r of kept) run('UPDATE sets SET date = ? WHERE id = ?', r.date, r.id);
});

test('the query tool only reads', async () => {
  const query = TOOLS.find((t) => t.name === 'query')!;
  assert.equal(await query.call({ sql: 'SELECT 1 AS a' }), '[{"a":1}]');
  assert.throws(() => query.call({ sql: 'DELETE FROM sets' }), /Only SELECT/);
  await assert.rejects(async () => query.call({ sql: 'WITH x AS (SELECT 1) DELETE FROM sets' }), /readonly/);
});

test('the engineer only touches the source, and never the locked files', () => {
  const root = mkdtempSync(join(tmpdir(), 'engineer-'));
  mkdirSync(join(root, 'server'));
  writeFileSync(join(root, 'server/a.ts'), 'one\ntwo\ntwo\n');
  writeFileSync(join(root, 'server/auth.ts'), 'lock');
  writeFileSync(join(root, 'secret.ts'), 'x');
  const call = (name: string, args: object) => engineerTools(root, ['server/auth.ts']).find((t) => t.name === name)!.call(args);
  call('edit_file', { path: 'server/a.ts', old_text: 'one', new_text: '$& 1' });
  assert.equal(readFileSync(join(root, 'server/a.ts'), 'utf8'), '$& 1\ntwo\ntwo\n');
  assert.throws(() => call('edit_file', { path: 'server/a.ts', old_text: 'two', new_text: 'x' }), /2 times/);
  assert.throws(() => call('edit_file', { path: 'web/../server/auth.ts', old_text: 'lock', new_text: 'x' }), /locked/);
  for (const path of ['secret.ts', '../x.ts', 'server/../../x.ts', join(tmpdir(), 'x.ts'), 'node_modules/x.ts']) {
    assert.throws(() => call('read_file', { path }), /out of reach/, path);
    assert.throws(() => call('create_file', { path, content: '' }), /out of reach/, path);
  }
  assert.equal(call('search', { text: 'two' }), 'server/a.ts:2: two\nserver/a.ts:3: two');
});

test('blocks still render when a sync leaves odd rows behind', () => {
  run("INSERT INTO sets (date, time, workout, exercise, set_no, kind, load_kg, reps, source) VALUES (?, '10:00', NULL, 'new-exercise', 1, 'normal', NULL, 12, 'hevy')", today());
  for (const page of listPages()) {
    const { hero, blocks } = buildScreen(page.id);
    assert.ok(!/NaN|undefined|null|Infinity/.test(JSON.stringify(hero)), hero.title);
    for (const { viz: _, ...text } of blocks) assert.ok(!/NaN|undefined|null|Infinity/.test(JSON.stringify(text)), text.label);
  }
});
