/*
 * sync-mv-nippo.mjs の単体テスト。実行：node --test sync-mv-nippo.test.mjs
 * 外には接続しない。氏名・数値・項目名（m_ で始まるもの）はすべて架空。
 */
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { API, EXIT, applyDetail, applyValues, buildDetail, buildValues, checkConfig, createStore, main, matchPeople, mergePeople, periodOf, rate2, run, shapeOf, toInt, traineesOf } from './sync-mv-nippo.mjs';

const NOW = new Date('2026-12-16T22:00:00Z'); // 日本時間 12/17(木) 07:00
const fields = { day: { date: 'm_date', worked: 'm_work', wins: 'm_wins' }, totals: { wins: 'm_wins', worked: 'm_days', planned: 'm_plan', face: 'm_face', inHome: 'm_home' } };
const config = () => ({ people: [{ appName: '見本 太郎', displayName: '見本太郎', personId: 'p1' }, { appName: '見本 花子', displayName: '見本　花子', personId: '' }], fields: structuredClone(fields) });
const members = () => [{ id: 'p1', display_name: '見本太郎' }, { id: 'p2', display_name: '見本 花子' }, { id: 'p9', display_name: '対象外 次郎' }];
const day = (d, work, wins) => ({ m_date: d, m_work: work, m_wins: wins, one_day_wins: 99, morning_wins: 99 });
const monthly = (o = {}) => ({
  days: [day('2026-12-11', 1, 5), day('2026-12-14', 1, 2), day('2026-12-15', 1, 0), day('2026-12-16', 1, 1), day('2026-12-17', 1, 7)],
  totals: { m_wins: 7, m_days: 11, m_plan: 20, m_face: 142.4, m_home: 9 }, sales_target: 14.6,
  sync: { pending: false, last_synced_at: '2026-12-16T21:30:00Z', spreadsheet_id: 'dummy' }, ...o,
});
const state = () => ({ v: 2, seq: 1000, prom: {}, pres: {}, com: { c1: { text: '残すメモ' } }, wk: {}, master: { blank: true, targets: {}, edits: {}, ended: {}, added: { a1: { id: 'a1', name: '見本 太郎' }, a2: { id: 'a2', name: '見本 花子' } } } });
const env = { MV_NIPPO_COOKIE: 'dummy-cookie' };
const reply = (body, status = 200, headers = { 'content-type': 'application/json' }) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers });
function mockApi(over) {
  const calls = [];
  const f = async (url, init) => {
    const u = new URL(url); calls.push({ url: u, init });
    const o = over && over(u, calls.length); if (o) return o;
    return u.pathname.endsWith('eligible-members') ? reply({ members: members() }) : reply(monthly());
  };
  return { f, calls };
}
function mockStore(s = state(), conflicts = 0) {
  const db = { doc: s, ver: 1, writes: 0, async read() { return { state: structuredClone(db.doc), version: String(db.ver) }; },
    async write(n, v) { if (conflicts-- > 0) { db.doc.com[`x${db.ver}`] = { text: 'ほかの人の保存' }; db.ver++; return false; } assert.equal(v, String(db.ver)); db.doc = JSON.parse(JSON.stringify(n)); db.ver++; db.writes++; return true; } };
  return db;
}
const go = (o = {}) => { const lines = []; return run({ env, config: config(), now: NOW, wait: async () => {}, log: (l) => lines.push(l), fetchImpl: mockApi().f, ...o }).then((r) => ({ ...r, lines })); };
const week = 'a1|2026-12-14';
const kind = (k) => (e) => e.kind === k;

test('対象の期間：前日まで。月曜は前の週を締め、月は画面と同じ決め方', () => {
  assert.deepEqual(periodOf('2026-12-17'), { today: '2026-12-17', asOf: '2026-12-16', week: '2026-12-14', month: '2026-12', months: ['2026-12'] });
  assert.equal(periodOf('2026-12-21').week, '2026-12-14');
  const p = periodOf('2026-12-03');
  assert.deepEqual([p.week, p.month, p.months], ['2026-11-30', '2026-11', ['2026-11', '2026-12']]);
  assert.deepEqual(periodOf('2027-01-01').months, ['2026-12']);
});
test('整数丸めと率2桁：空・文字・負の数は0にせず未入力', () => {
  assert.deepEqual([toInt(2.5), toInt('3'), toInt(0), toInt(''), toInt(null), toInt('abc'), toInt(-1), toInt(NaN), toInt(10000)], [3, 3, 0, null, null, null, null, null, null]);
  assert.deepEqual([rate2(7, 11), rate2(2, 3), rate2(0, 5), rate2(1, 0), rate2(null, 5)], [0.64, 0.67, 0, null, null]);
});
test('氏名紐付け：空白と全角の違いを吸収し、personId を優先する', () => {
  const m = members().map((x) => ({ id: x.id, name: x.display_name }));
  const r = matchPeople(checkConfig(config()).people, traineesOf(state()), m);
  assert.deepEqual(r.matched.map((x) => [x.tid, x.personId]), [['a1', 'p1'], ['a2', 'p2']]);
});
test('氏名紐付け：同姓同名・personIdの食い違い・未登録・管理終了は対象外にする', () => {
  const m = [{ id: 'p1', name: '別人' }, { id: 'p2', name: '見本花子' }, { id: 'p3', name: '見本花子' }];
  const r = matchPeople(checkConfig(config()).people, traineesOf(state()), m);
  assert.equal(r.matched.length, 0); assert.match(r.skipped[0].why, /別の人/); assert.match(r.skipped[1].why, /2人以上/);
  const s = state(); s.master.ended.a1 = { reason: 'quit' }; delete s.master.added.a2;
  assert.equal(matchPeople(checkConfig(config()).people, traineesOf(s), members().map((x) => ({ id: x.id, name: x.display_name }))).skipped.length, 2);
});
test('未登録者スキップ：対象者以外の月次は取得しない', async () => {
  const s = state(); delete s.master.added.a2; const a = mockApi(), db = mockStore(s);
  const r = await go({ fetchImpl: a.f, store: db });
  assert.equal(r.code, EXIT.ok); assert.equal(r.skipped[0].name, '見本 花子');
  assert.deepEqual(a.calls.filter((c) => c.url.pathname.endsWith('monthly')).map((c) => c.url.searchParams.get('personId')), ['p1']);
  assert.ok(!r.lines.join().includes('次郎'));
});
test('設定：項目名が空・one_day_・morning_・同じ人の重複は止める', () => {
  for (const f of [(c) => { c.fields.day.wins = ''; }, (c) => { c.fields.day.wins = 'one_day_wins'; }, (c) => { c.fields.totals.face = 'x.morning_face'; }, (c) => { c.people[1].personId = 'p1'; }, (c) => { c.people = []; }]) {
    const c = config(); f(c); assert.throws(() => checkConfig(c), kind('config'));
  }
});
test('ひな型：実在の情報がなく、そのままでは書き込みに進まない', async () => {
  const c = JSON.parse(await readFile(new URL('./name-map.example.json', import.meta.url), 'utf8'));
  assert.throws(() => checkConfig(c), kind('config')); assert.equal(checkConfig(c, { needFields: false }).people.length, 2);
});
test('集計：月曜から前日までの全体実績だけを使う', () => {
  const { values: v, target, warns } = buildValues({ '2026-12': monthly() }, fields, periodOf('2026-12-17'));
  assert.deepEqual(v, { wkWorked: 3, workDays: ['2026-12-14', '2026-12-15', '2026-12-16'], wins: 3, winDays: 2, hitDays: ['2026-12-14', '2026-12-16'], hitCounts: { '2026-12-14': 2, '2026-12-16': 1 }, cum: 7, worked: 11, planned: 20, face: 142, inHome: 9, asOf: '2026-12-16' });
  assert.equal(target, 15); assert.deepEqual(warns, []);
});
test('集計：月をまたぐ週は両方の月の日別を合わせる', () => {
  const { values: v } = buildValues({ '2026-11': monthly({ days: [day('2026-11-30', 1, 1)] }), '2026-12': monthly({ days: [day('2026-12-01', 1, 2), day('2026-12-02', 0, 0)] }) }, fields, periodOf('2026-12-03'));
  assert.deepEqual([v.wkWorked, v.wins, v.asOf], [2, 3, '2026-11-30']);
});
test('欠損：空の値は0にしない。記録が無い週も入れない', () => {
  const a = buildValues({ '2026-12': monthly({ days: [day('2026-12-14', 1, null)], totals: { m_wins: null, m_days: 11, m_plan: '', m_face: 'x', m_home: 9 }, sales_target: null }) }, fields, periodOf('2026-12-17'));
  for (const k of ['wins', 'winDays', 'cum', 'planned', 'face']) assert.ok(!(k in a.values), k);
  assert.equal(a.target, null); assert.equal(a.values.wkWorked, 1);
  const b = buildValues({ '2026-12': monthly({ days: [] }) }, fields, periodOf('2026-12-17'));
  assert.ok(!('wkWorked' in b.values) && !('wins' in b.values));
});
test('欠損：項目名の食い違い・同じ日の重複・読めない日付は書き込まずに止める', async () => {
  for (const m of [monthly({ days: [{ m_date: '2026-12-14', m_work: 1 }] }), monthly({ totals: {} }), monthly({ days: [day('2026-12-14', 1, 1), day('2026-12-14', 1, 1)] }), monthly({ days: [day('不明', 1, 1)] }), { totals: {} }]) {
    const db = mockStore(); await assert.rejects(go({ store: db, fetchImpl: mockApi((u) => (u.pathname.endsWith('monthly') ? reply(m) : null)).f }), kind('schema')); assert.equal(db.writes, 0);
  }
});
test('同期中・同期の遅れを知らせ、集計日を最終同期の日までにする', () => {
  const r = buildValues({ '2026-12': monthly({ sync: { pending: true, last_synced_at: '2026-12-14T03:00:00Z' } }) }, fields, periodOf('2026-12-17'));
  assert.equal(r.values.asOf, '2026-12-14'); assert.equal(r.warns.length, 2);
});
test('反映：数値・生産性・着地予測・目標を入れ、ほかの記録は変えない', async () => {
  const db = mockStore(), r = await go({ store: db }), m = db.doc.master.metrics[week];
  assert.equal(r.code, EXIT.ok); assert.equal(db.writes, 1);
  assert.deepEqual([m.wins, m.cum, m.prod, m.fc, m.month, db.doc.master.targets['a1|2026-12']], [3, 7, 0.64, 13, '2026-12', 15]);
  assert.ok(!('solo' in m) && !('assist' in m));
  assert.deepEqual(db.doc.com, state().com); assert.deepEqual(db.doc.master.added, state().master.added);
  assert.equal(db.doc.wk[week].log.length, 1);
});
test('重複書き込み防止：同じ内容の2回目は書かず、履歴も増やさない', async () => {
  const db = mockStore(); await go({ store: db }); const before = JSON.stringify(db.doc);
  await go({ store: db, now: new Date('2026-12-16T23:00:00Z') });
  assert.equal(db.writes, 1); assert.equal(JSON.stringify(db.doc), before);
  await go({ store: db, now: new Date('2026-12-17T22:00:00Z') });
  assert.equal(db.writes, 2); assert.equal(db.doc.master.metrics[week].wins, 10); assert.equal(db.doc.wk[week].log.length, 1);
});
test('手入力の保護：人が入れた値・手動の印・消した値は上書きしない', async () => {
  const s = state(); s.master.metrics = { [week]: { wins: 9, prod: 0.5, manual: { prod: true } } }; s.master.targets['a1|2026-12'] = 20;
  const db = mockStore(s), r = await go({ store: db }), m = db.doc.master.metrics[week];
  assert.deepEqual([m.wins, m.prod, m.fc, db.doc.master.targets['a1|2026-12'], m.cum], [9, 0.5, 10, 20, 7]);
  assert.ok(!('hitDays' in m)); assert.ok(r.lines.some((l) => l.startsWith('手入力を優先：見本 太郎')));
  db.doc.master.metrics[week].cum = 8; db.doc.master.metrics[week].face = null;
  await go({ store: db, now: new Date('2026-12-17T22:00:00Z') });
  assert.deepEqual([db.doc.master.metrics[week].cum, db.doc.master.metrics[week].face], [8, null]);
});
test('予定稼働日数が無いときは、同じ月の別の週の値で着地予測を出す', () => {
  const s = state(); s.master.metrics = { 'a1|2026-12-07': { planned: 21 }, 'a1|2026-11-23': { planned: 5 } };
  applyValues(s, 'a1', periodOf('2026-12-17'), { values: { cum: 7, worked: 11 }, target: null }, NOW);
  assert.equal(s.master.metrics[week].fc, 13);
});
test('保存の重なり：読み直して、ほかの人の記録を残したまま反映する', async () => {
  const db = mockStore(state(), 2); await go({ store: db });
  assert.equal(db.writes, 1); assert.equal(Object.keys(db.doc.com).length, 3);
  const ng = mockStore(state(), 99); await assert.rejects(go({ store: ng }), kind('network')); assert.equal(ng.writes, 0);
});
test('DRY_RUN：結果は出すが書き込まない。鍵が無くても試せる', async () => {
  const db = mockStore(), r = await go({ env: { ...env, DRY_RUN: '1' }, store: db });
  assert.equal(db.writes, 0); assert.ok(r.lines.some((l) => l.includes('生産性0.64') && l.includes('獲得日率0.67')));
  assert.equal((await go({ env: { ...env, DRY_RUN: '1' } })).results.length, 2);
  await assert.rejects(go(), kind('config'));
});
test('INSPECT：項目名と種類だけを出し、値と対象外の項目は出さない', async () => {
  const c = config(); c.fields = {}; const r = await go({ env: { ...env, INSPECT: '1' }, config: c }), t = r.lines.join('\n');
  assert.ok(t.includes('m_wins') && !t.includes('one_day_') && !t.includes('morning_') && !t.includes('dummy') && !t.includes('142'));
  assert.deepEqual(shapeOf({ a: 1, b: null }), { a: 'number', b: '空' });
});
test('過去の日付を指定したときは、月の途中の合計を入れない', async () => {
  const db = mockStore(); await go({ store: db, env: { ...env, TARGET_DATE: '2026-12-16' } });
  assert.deepEqual([db.doc.master.metrics[week].wins, 'cum' in db.doc.master.metrics[week]], [2, false]);
  await assert.rejects(go({ store: db, env: { ...env, TARGET_DATE: '2026-12-32' } }), kind('config'));
});
test('ログイン切れ：401・403・転送・ログイン画面のHTMLを見分け、1回で止めて書き込まない', async () => {
  for (const mk of [() => reply({}, 401), () => reply({}, 403), () => reply('', 307, { location: '/login' }), () => reply('<html>', 200, { 'content-type': 'text/html' })]) {
    const a = mockApi(mk), db = mockStore(); await assert.rejects(go({ fetchImpl: a.f, store: db }), kind('auth')); assert.equal(a.calls.length, 1); assert.equal(db.writes, 0);
  }
  const db = mockStore(), a = mockApi((u) => (u.searchParams.get('personId') === 'p2' ? reply({}, 401) : null));
  await assert.rejects(go({ fetchImpl: a.f, store: db }), kind('auth')); assert.equal(db.writes, 0);
});
test('ログイン切れの通知：同じ認証情報では1回だけ。入れ替え後と復旧後の切れは改めて知らせる', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'mv-')), file = path.join(dir, 'n.json'), msgs = [];
  const m = (e, ok) => main({ ...env, MV_NIPPO_STATE_FILE: file, ...e }, { config: config(), now: NOW, wait: async () => {}, log: () => {}, error: (x) => msgs.push(x), store: mockStore(), fetchImpl: ok ? mockApi().f : async () => reply({}, 401) });
  try {
    assert.deepEqual([await m({ DRY_RUN: '1' }), await m(), await m(), await m({ MV_NIPPO_COOKIE: 'new' }), await m({ MV_NIPPO_COOKIE: 'new' }), await m({}, true), await m()], [2, 2, 0, 2, 0, 0, 2]);
    assert.ok(!(await readFile(file, 'utf8')).includes('dummy-cookie')); assert.ok(!msgs.join().includes('dummy-cookie'));
  } finally { await rm(dir, { recursive: true, force: true }); }
});
test('通信：GETだけ・送り先は固定・転送に従わない。一時的な失敗はやり直す', async () => {
  const a = mockApi((u, n) => (n === 1 ? reply({}, 503) : null)); await go({ fetchImpl: a.f, store: mockStore() });
  for (const c of a.calls) { assert.equal(c.url.origin, API); assert.equal(c.init.method, 'GET'); assert.equal(c.init.redirect, 'manual'); }
  const db = mockStore(), r = await go({ store: db, fetchImpl: mockApi((u) => (u.searchParams.get('personId') === 'p2' ? reply({}, 500) : null)).f });
  assert.equal(r.code, EXIT.partial); assert.equal(db.writes, 1); assert.ok(!db.doc.master.metrics['a2|2026-12-14']);
});
test('Firestore：読んだ版と違えば保存しない条件を付け、想定外の形なら止める', async () => {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
  const sa = JSON.stringify({ client_email: 'sync@example.com', private_key: privateKey, project_id: 'demo' }); let body, data = JSON.stringify(state()), fail = false;
  const f = async (url, init) => { if (url.includes('oauth2')) return reply({ access_token: 't' }); if (url.endsWith(':commit')) { body = JSON.parse(init.body); return fail ? reply({ error: { status: 'FAILED_PRECONDITION' } }, 400) : reply({}); } return reply({ fields: { data: { stringValue: data } }, updateTime: 'T1' }); };
  const db = await createStore(sa, { fetchImpl: f, now: NOW }), d = await db.read();
  assert.equal(await db.write(d.state, d.version), true);
  const w = body.writes[0]; assert.equal(w.currentDocument.updateTime, 'T1'); assert.deepEqual(Object.keys(w.update.fields).sort(), ['data', 'updatedBy', 'v']); assert.equal(w.updateTransforms[0].fieldPath, 'updatedAt');
  fail = true; assert.equal(await db.write(d.state, d.version), false);
  await assert.rejects(db.write({ x: 'あ'.repeat(400000) }, 'T1'), kind('schema'));
  data = '{}'; await assert.rejects(db.read(), kind('schema'));
  await assert.rejects(createStore('{"a":', { fetchImpl: f }), kind('config'));
});
test('日別明細：設定した項目だけを1日1行で入れ、未設定と空は null のまま0にしない', () => {
  const f = structuredClone(fields); f.day.visits = 'm_visit'; f.totals.visits = 'm_visit';
  const m = monthly({ days: [{ ...day('2026-12-14', 1, 2), m_visit: 150 }, { ...day('2026-12-15', 0, null), m_visit: null }, { ...day('2026-12-17', 1, 9), m_visit: 9 }] }); m.totals.m_visit = 1700;
  const d = buildDetail({ '2026-12': m }, f, periodOf('2026-12-17'))['2026-12'];
  assert.deepEqual(d.days, [[14, 1, null, 2, 150, null, null, null, null, null, null, null], [15, 0, null, null, null, null, null, null, null, null, null, null]]);
  assert.deepEqual(d.sum, { work: 11, wins: 7, visits: 1700, face: 142, inTalk: 9, rest: 9 }); assert.equal(d.asOf, '2026-12-16');
  f.day.main = 'm_none'; assert.throws(() => buildDetail({ '2026-12': m }, f, periodOf('2026-12-17')), kind('schema'));
});
test('日別明細：集計日時を残し、同じ日の2回目は変えず、翌日は日時だけでも更新する。6か月分だけ残す', () => {
  const s = state(), e = { asOf: '2026-12-16', days: [[1, 1]], sum: { wins: 1 } };
  s.master.mv = Object.fromEntries(['04', '05', '06', '07', '08', '09'].map((x) => [`a1|2026-${x}`, {}])); s.master.mv['a2|2026-01'] = {};
  assert.equal(applyDetail(s, 'a1', { '2026-12': e }, NOW), true); assert.equal(s.master.mvSync.at, '2026-12-17T07:00');
  assert.ok(!s.master.mv['a1|2026-04'] && s.master.mv['a2|2026-01'] && s.master.mv['a1|2026-05']);
  assert.equal(applyDetail(s, 'a1', { '2026-12': e }, NOW), false);
  assert.equal(applyDetail(s, 'a1', { '2026-12': e }, new Date(NOW.getTime() + 864e5)), true); assert.equal(s.master.mv['a1|2026-12'].at, '2026-12-18T07:00');
});
test('画面の氏名紐付け：対応表に無い人も集計し、両方にあるときは画面を優先する。終了した人は外す', async () => {
  const s = state(); s.master.mvMap = { a1: { name: '見本太郎', id: 'p1' }, a2: { name: '対象外 次郎', id: '' }, zz: { name: '不明', id: '' } };
  assert.deepEqual(mergePeople(config().people, s).map((p) => [p.tid, p.displayName]), [['a1', '見本太郎'], ['a2', '対象外 次郎']]);
  const db = mockStore(s), c = config(); c.people = [];
  const r = await go({ store: db, config: c }); assert.deepEqual(r.results.map((x) => x.personId), ['p1', 'p9']);
  assert.ok(db.doc.master.mv['a1|2026-12'].days.length === 4 && db.doc.master.mvMap.a1);
  const e = mockStore(); await assert.rejects(go({ store: e, config: c }), kind('config'));
});
