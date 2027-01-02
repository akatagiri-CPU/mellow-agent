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
import { guardEnv, API, EXIT, applyDetail, backMonths, monthsFrom, recentMonths, buildPast, applyValues, buildDetail, closeMonth, closingMonth, closingWork, buildValues, checkConfig, createStore, createStoreWithToken, main, workedOf, matchPeople, mergePeople, periodOf, rate2, run, shapeOf, toInt, toSundayWeeks, traineesOf, weekStart } from './sync-mv-nippo.mjs';
import '../js/week-keys.js'; // 画面と同じ週の決め方（globalThis.MV に入る）
import { buildCookie, liveCookie, parseCookie, publicKey, seal, unseal } from './mv-session.mjs';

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
const week = 'a1|2026-12-13';
const kind = (k) => (e) => e.kind === k;

test('対象の期間：前日まで。日曜は前の週（土曜まで）を締め、月は画面と同じ決め方', () => {
  assert.deepEqual(periodOf('2026-12-17'), { today: '2026-12-17', asOf: '2026-12-16', week: '2026-12-13', month: '2026-12', months: ['2026-12'] });
  assert.deepEqual(['2026-12-19', '2026-12-20', '2026-12-21', '2026-12-26', '2026-12-27'].map((d) => periodOf(d).week), ['2026-12-13', '2026-12-13', '2026-12-20', '2026-12-20', '2026-12-20']);
  const p = periodOf('2026-12-03');
  assert.deepEqual([p.week, p.month, p.months], ['2026-11-29', '2026-11', ['2026-11', '2026-12']]);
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
test('集計：日曜から前日までの全体実績だけを使う', () => {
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
test('重複書き込み防止：同じ内容の2回目は取得時刻だけをまとめて1回で書き、数値も履歴も変えない', async () => {
  const db = mockStore(); await go({ store: db }); const before = JSON.stringify(db.doc);
  await go({ store: db, now: new Date('2026-12-16T23:00:00Z') });
  const flat = (t) => t.replace(/"(at|allAt)":"[^"]*"/g, '');
  assert.equal(db.writes, 2); assert.equal(flat(JSON.stringify(db.doc)), flat(before));
  await go({ store: db, now: new Date('2026-12-16T23:00:30Z') }); assert.equal(db.writes, 2); // 同じ分の中の重複は書かない
  await go({ store: db, now: new Date('2026-12-17T22:00:00Z') });
  assert.equal(db.writes, 3); assert.equal(db.doc.master.metrics[week].wins, 10); assert.equal(db.doc.wk[week].log.length, 1);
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
  const s = state(); s.master.metrics = { 'a1|2026-12-06': { planned: 21 }, 'a1|2026-11-22': { planned: 5 } };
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
  assert.equal(r.code, EXIT.partial); assert.equal(db.writes, 1); assert.ok(!db.doc.master.metrics['a2|2026-12-13']);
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
test('日別明細：集計日時を残し、中身が同じでも日時は最新にする。6か月分だけ残す', () => {
  const s = state(), e = { asOf: '2026-12-16', days: [[1, 1]], sum: { wins: 1 } };
  s.master.mv = Object.fromEntries(['04', '05', '06', '07', '08', '09'].map((x) => [`a1|2026-${x}`, {}])); s.master.mv['a2|2026-01'] = {};
  assert.deepEqual(applyDetail(s, 'a1', { '2026-12': e }, NOW), { saved: true, data: true }); assert.equal(s.master.mvSync.at, '2026-12-17T07:00');
  assert.ok(!s.master.mv['a1|2026-04'] && s.master.mv['a2|2026-01'] && s.master.mv['a1|2026-05']);
  assert.deepEqual(applyDetail(s, 'a1', { '2026-12': e }, NOW), { saved: false, data: false });
  assert.deepEqual(applyDetail(s, 'a1', { '2026-12': e }, new Date(NOW.getTime() - 60000)), { saved: false, data: false }); // 古い時刻には戻さない
  assert.deepEqual(applyDetail(s, 'a1', { '2026-12': e }, new Date(NOW.getTime() + 9e6)), { saved: true, data: false }); assert.equal(s.master.mv['a1|2026-12'].at, '2026-12-17T09:30');
});
test('画面の氏名紐付け：対応表に無い人も集計し、両方にあるときは画面を優先する。終了した人は外す', async () => {
  const s = state(); s.master.mvMap = { a1: { name: '見本太郎', id: 'p1' }, a2: { name: '対象外 次郎', id: '' }, zz: { name: '不明', id: '' } };
  assert.deepEqual(mergePeople(config().people, s).map((p) => [p.tid, p.displayName]), [['a1', '見本太郎'], ['a2', '対象外 次郎']]);
  const db = mockStore(s), c = config(); c.people = [];
  const r = await go({ store: db, config: c }); assert.deepEqual(r.results.map((x) => x.personId), ['p1', 'p9']);
  assert.ok(db.doc.master.mv['a1|2026-12'].days.length === 4 && db.doc.master.mvMap.a1);
  // 対応表も氏名紐付けも空でも、登録されている新人は氏名で自動照合する
  const e = mockStore(), er = await go({ store: e, config: c });
  assert.deepEqual(er.results.map((x) => [x.tid, x.personId]), [['a1', 'p1'], ['a2', 'p2']]);
});


test('実稼働日数が合計に無いとき：対応表を空にでき、日別の出勤から前日まで数える', () => {
  const c = config(); c.fields.totals.worked = '';
  assert.equal(checkConfig(c).fields.totals.worked, '');
  const f = structuredClone(fields); f.totals.worked = '';
  const { values: v } = buildValues({ '2026-12': monthly() }, f, periodOf('2026-12-17'));
  assert.equal(v.worked, 4); // 12/11・12/14・12/15・12/16。翌日の12/17は数えない
  assert.equal(v.planned, 20); // 合計に予定稼働日数の項目があれば、その値を使う
  const m = monthly({ days: [day('2026-12-14', 1, 2), day('2026-12-15', 0, 0), day('2026-12-16', true, 1), day('2026-12-20', 1, 0)] });
  assert.equal(buildValues({ '2026-12': m }, f, periodOf('2026-12-17')).values.worked, 2);
  // 合計に項目があるときは、これまでどおり合計の値を使う
  assert.equal(buildValues({ '2026-12': monthly() }, fields, periodOf('2026-12-17')).values.worked, 11);
});
test('予定稼働日数が合計に無いとき：日別の planned があれば、月全体の予定日から数える', () => {
  const f = structuredClone(fields); f.totals.worked = ''; f.totals.planned = '';
  const days = monthly().days.map((d, i) => ({ ...d, planned: i !== 0 }));
  const { values: v } = buildValues({ '2026-12': monthly({ days }) }, f, periodOf('2026-12-17'));
  assert.deepEqual([v.worked, v.planned], [4, 4]);
  const none = monthly().days.map((d) => ({ ...d, planned: false }));
  assert.equal(buildValues({ '2026-12': monthly({ days: none }) }, f, periodOf('2026-12-17')).values.planned, 0);
});
test('日別明細：合計に実稼働日数が無いときは日別から数え、残営業日も出す', () => {
  const f = structuredClone(fields); f.totals.worked = '';
  const d = buildDetail({ '2026-12': monthly() }, f, periodOf('2026-12-17'))['2026-12'];
  assert.deepEqual([d.sum.work, d.sum.rest], [4, 16]); // 予定20日 - 実稼働4日
  const g = structuredClone(f); g.totals.planned = '';
  const days = monthly().days.map((x) => ({ ...x, planned: true }));
  const e = buildDetail({ '2026-12': monthly({ days }) }, g, periodOf('2026-12-17'))['2026-12'];
  assert.deepEqual([e.sum.work, e.sum.rest], [4, 1]); // 日別の予定5日 - 実稼働4日
  const h = buildDetail({ '2026-12': monthly() }, g, periodOf('2026-12-17'))['2026-12'];
  assert.equal(h.sum.work, 4); assert.ok(!('rest' in h.sum)); // planned が無ければ残営業日は出さない
});
test('公開ログ向け：MV_NIPPO_QUIET_LOGS=1 では氏名を出さず、人数だけを出す', async () => {
  const s = state(); s.master.metrics = { [week]: { wins: 9 } };
  const db = mockStore(s), r = await go({ env: { ...env, MV_NIPPO_QUIET_LOGS: '1' }, store: db });
  const t = r.lines.join('\n');
  for (const name of ['見本', '太郎', '花子', '次郎']) assert.ok(!t.includes(name), name);
  assert.ok(t.includes('取得成功：2名／取得失敗：0名')); assert.ok(t.includes('更新：2名')); assert.ok(t.includes('手入力を優先：1名'));
  const u = state(); delete u.master.added.a2;
  const q = await go({ env: { ...env, MV_NIPPO_QUIET_LOGS: '1', DRY_RUN: '1' }, store: mockStore(u) });
  assert.ok(q.lines.includes('対象外：1名（紐付け候補なし：0名／その月のeligible-membersに不在：0名／週次面談に未登録か管理終了：1名）')); assert.ok(q.lines.some((l) => l.startsWith('更新予定：')));
  for (const name of ['見本', '太郎', '花子']) assert.ok(!q.lines.join().includes(name), name);
  const part = await go({ env: { ...env, MV_NIPPO_QUIET_LOGS: '1' }, store: mockStore(), fetchImpl: mockApi((x) => (x.searchParams.get('personId') === 'p2' ? reply({}, 500) : null)).f });
  assert.ok(part.lines.includes('取得成功：1名／取得失敗：1名')); assert.ok(!part.lines.join().includes('花子'));
  // 通常の実行では、これまでどおり氏名を出す
  const n = await go({ store: mockStore() });
  assert.ok(n.lines.some((l) => l.startsWith('見本 太郎：'))); assert.ok(n.lines.some((l) => l.startsWith('更新：見本 太郎')));
});


test('出勤状態：稼働だけを出勤にし、研修・空欄・休みは worked が true でも出勤にしない', () => {
  for (const v of ['稼働', ' 稼働 ', 'はい', true, 1, '1', 2]) assert.equal(workedOf(v), true, String(v));
  for (const v of ['研修', '', ' ', '休', '欠勤', '有給', false, 0, '0', null, undefined]) assert.equal(workedOf(v), false, String(v));
  const f = structuredClone(fields); f.totals.worked = '';
  const days = [
    { ...day('2026-12-11', true, 0), status: '研修' },
    { ...day('2026-12-14', true, 2), status: '稼働' },
    { ...day('2026-12-15', true, 0), status: '研修', acquire: 0 },
    { ...day('2026-12-16', true, 1), status: '' },
    { ...day('2026-12-17', true, 9), status: '稼働' },
  ];
  const { values: v } = buildValues({ '2026-12': monthly({ days }) }, f, periodOf('2026-12-17'));
  assert.deepEqual([v.wkWorked, v.workDays, v.worked], [2, ['2026-12-14', '2026-12-16'], 2]); // 12/16 は status が空なので worked を使う
  const d = buildDetail({ '2026-12': monthly({ days }) }, f, periodOf('2026-12-17'))['2026-12'];
  assert.deepEqual(d.days.map((x) => [x[0], x[1]]), [[11, '研修'], [14, 1], [15, '研修'], [16, 1]]);
  assert.equal(d.sum.work, 2);
  // 研修・休み・未入力を区別して残し、文字の中に「研修」があれば研修とする。研修は稼働日数に入れない
  const mix = [['研修（座学）', true], [' 研修 ', false], ['休み', true], ['稼働', true], ['', null]].map(([status, w], i) => ({ ...day(`2026-12-1${i}`, w, 0), status }));
  const e = buildDetail({ '2026-12': monthly({ days: mix }) }, f, periodOf('2026-12-17'))['2026-12'];
  assert.deepEqual([e.days.map((x) => x[1]), e.sum.work], [['研修', '研修', 0, 1, null], 1]);
  assert.equal(workedOf('研修（座学）'), false);
  // 対応表の fields.day.worked を status にした場合も、稼働だけを出勤にする
  const g = structuredClone(f); g.day.worked = 'status';
  const w = buildValues({ '2026-12': monthly({ days: days.map(({ status, ...x }) => ({ ...x, status })) }) }, g, periodOf('2026-12-17')).values;
  assert.equal(w.worked, 1);
});
test('鍵なしの接続：アクセストークンだけで appState/main を読み書きする', async () => {
  const calls = []; let data = JSON.stringify(state());
  const f = async (url, init) => {
    calls.push({ url, init });
    if (url.includes('oauth2')) throw new Error('鍵の認証は呼ばない');
    if (url.endsWith(':commit')) return reply({});
    return reply({ fields: { data: { stringValue: data } }, updateTime: 'T1' });
  };
  const db = createStoreWithToken('wif-token', 'merveille-weekly-mtg', { fetchImpl: f });
  const d = await db.read(); assert.equal(d.version, 'T1'); assert.equal(d.state.v, 2);
  assert.equal(await db.write(d.state, 'T1'), true);
  assert.equal(calls.length, 2);
  for (const c of calls) assert.equal(c.init.headers.authorization, 'Bearer wif-token');
  assert.ok(calls.every((c) => c.url.includes('/projects/merveille-weekly-mtg/')));
  assert.equal(JSON.parse(calls[1].init.body).writes[0].currentDocument.updateTime, 'T1');
  assert.throws(() => createStoreWithToken('', 'merveille-weekly-mtg'), kind('config'));
  assert.throws(() => createStoreWithToken('t', ''), kind('config'));
  // run：サービスアカウントのJSONが無くても、トークンとプロジェクトIDで共有データを読み書きする
  const saved = [];
  const ff = async (url, init) => {
    const u = new URL(url);
    if (u.hostname === 'firestore.googleapis.com') {
      assert.equal(init.headers.authorization, 'Bearer wif-token');
      if (u.pathname.endsWith(':commit')) { saved.push(JSON.parse(init.body)); return reply({}); }
      return reply({ fields: { data: { stringValue: JSON.stringify(state()) } }, updateTime: 'T1' });
    }
    return u.pathname.endsWith('eligible-members') ? reply({ members: members() }) : reply(monthly());
  };
  const c = config(); c.people = [];
  const r = await run({ env: { ...env, FIREBASE_ACCESS_TOKEN: 'wif-token', FIREBASE_PROJECT_ID: 'merveille-weekly-mtg' }, config: c, now: NOW, wait: async () => {}, log: () => {}, fetchImpl: ff });
  assert.equal(r.code, EXIT.ok); assert.equal(saved.length, 1);
});
test('氏名だけで自動照合：氏名紐付けにも対応表にも無い新人を、空白の違いを無視して照合し、氏名紐付けがあれば優先する', async () => {
  const s = state(); s.master.added = { b1: { id: 'b1', name: '見本魁' }, b2: { id: 'b2', name: '架空 未登録' } };
  const mem = [{ id: 'q1', display_name: '見本 魁' }, { id: 'q2', display_name: '別人' }];
  const api = mockApi((u) => (u.pathname.endsWith('eligible-members') ? reply({ members: mem }) : null));
  const c = config(); c.people = [];
  const db = mockStore(s), r = await go({ store: db, config: c, fetchImpl: api.f });
  assert.deepEqual(r.results.map((x) => [x.tid, x.personId]), [['b1', 'q1']]);
  assert.deepEqual(r.skipped.map((x) => [x.name, x.why]), [['架空 未登録', 'MV日報の一覧に見つかりません']]);
  assert.ok(db.doc.master.metrics['b1|2026-12-13']);
  // 同姓同名が MV日報に2人いれば、自動では決めずに外す
  const dup = mockApi((u) => (u.pathname.endsWith('eligible-members') ? reply({ members: [...mem, { id: 'q3', display_name: '見本魁' }] }) : null));
  const r2 = await go({ store: mockStore(s), config: c, fetchImpl: dup.f });
  assert.equal(r2.results.length, 0); assert.match(r2.skipped.find((x) => x.name === '見本魁').why, /2人以上/);
  // 氏名紐付けがあれば、そちらを優先する
  const s3 = structuredClone(s); s3.master.mvMap = { b1: { name: '別人', id: 'q2' } };
  const r3 = await go({ store: mockStore(s3), config: c, fetchImpl: api.f });
  assert.deepEqual(r3.results.map((x) => [x.tid, x.personId]), [['b1', 'q2']]);
  assert.deepEqual(mergePeople([], s).map((p) => [p.tid, p.auto]), [['b1', true], ['b2', true]]);
});

test('氏名の異体字：そのままで見つからないときだけ、同じ字の異体字と中点の違いを同じ人とみなす', () => {
  const ts = [{ tid: 'a', name: '架﨑 舩太' }, { tid: 'b', name: 'ミホン・タロウ' }, { tid: 'c', name: '架空 髙子' }], ps = ts.map((t) => ({ appName: t.name, tid: t.tid, displayName: t.name, auto: true }));
  const r = matchPeople(ps, ts, [{ id: 'q1', name: '架崎船太' }, { id: 'q2', name: 'ミホンタロウ' }, { id: 'q3', name: '架空髙子' }, { id: 'q4', name: '架空高子' }]);
  assert.deepEqual(r.matched.map((x) => [x.tid, x.personId]), [['a', 'q1'], ['b', 'q2'], ['c', 'q3']]);
  // 異体字をそろえて2人になるときと、ほかの登録者の氏名そのものの人は、割り当てない
  assert.equal(matchPeople([ps[0]], ts, [{ id: 'q1', name: '架崎船太' }, { id: 'q5', name: '架嵜船太' }]).matched.length, 0);
  const two = matchPeople([ps[2], { ...ps[2], tid: 'd', displayName: '架空 高子' }], null, [{ id: 'q4', name: '架空高子' }]);
  assert.deepEqual([two.matched.map((x) => x.tid), two.skipped.length], [['d'], 1]);
});
test('氏名が一致しない人：master.mvMiss に残し、見つかったら外す。同じ内容なら書き込まない', async () => {
  const s = state(); s.master.added.b2 = { id: 'b2', name: '架空 未登録' }; s.master.mvQueue = [{ tid: 'b2', at: '2026-12-17T06:58' }];
  const c = config(); c.people = [];
  const db = mockStore(s); await go({ env: { ...env, QUEUE_ONLY: '1' }, store: db, config: c });
  assert.deepEqual([db.doc.master.mvMiss, db.doc.master.mvQueue], [{ b2: { why: 'none' } }, []]);
  await go({ store: db, config: c }); assert.deepEqual(db.doc.master.mvMiss, { b2: { why: 'none' } });
  db.doc.master.added.b2.name = db.doc.master.added.a2.name; db.doc.master.ended = { a2: { reason: 'quit' } };
  await go({ store: db, config: c }); assert.deepEqual(db.doc.master.mvMiss, {});
});

/* ---------- 月間目標の自動反映・即時取得・最終更新 ---------- */
const TK = 'a1|2026-12';
const QENV = { ...env, QUEUE_ONLY: '1' };
const queued = (...tids) => { const s = state(); s.master.mvQueue = tids.map((tid) => ({ tid, at: '2026-12-17T06:58' })); return s; };
const months = (a) => a.calls.filter((c) => c.url.pathname.endsWith('monthly')).map((c) => c.url.searchParams.get('personId'));
test('月間目標：sales_target が空なら日別の計画の合計を使う。どちらも無ければ入れない', () => {
  const p = periodOf('2026-12-17'), t = (m, f = fields) => buildValues({ '2026-12': m }, f, p).target;
  const days = [{ ...day('2026-12-14', 1, 2), plan: 1.5 }, { ...day('2026-12-15', 1, 0), plan: null }, { ...day('2026-12-16', 1, 1), plan: 2 }, { ...day('2026-12-28', 0, 0), plan: 9 }];
  assert.equal(t(monthly({ days, sales_target: null })), 13); // 月末までの計画を足して四捨五入
  assert.equal(t(monthly({ days, sales_target: 20 })), 20);
  assert.equal(t(monthly({ sales_target: '' })), null);
  const f = structuredClone(fields); f.day.plan = 'm_p';
  assert.equal(t(monthly({ days: days.map((d) => ({ ...d, m_p: 3 })), sales_target: null }), f), 12);
});
test('月間目標：初期値15件は上書きし、手で直した印・15以外の値・前回の値を守り分ける', async () => {
  const at = async (cur, { man, last } = {}) => {
    const s = state(); if (cur !== undefined) s.master.targets[TK] = cur;
    if (man) s.master.targetManual = { [TK]: true }; if (last != null) s.master.mvSync = { targets: { [TK]: last } };
    const db = mockStore(s), m = monthly({ sales_target: 24 }); await go({ store: db, fetchImpl: mockApi((u) => (u.pathname.endsWith('monthly') ? reply(m) : null)).f });
    return db.doc.master.targets[TK];
  };
  assert.deepEqual([await at(undefined), await at(null), await at(15), await at(12, { last: 12 })], [24, 24, 24, 24]);
  assert.deepEqual([await at(15, { man: true }), await at(18), await at(18, { last: 12 }), await at(12, { last: 12, man: true })], [15, 18, 18, 12]);
});
test('最終更新：数値だけが変わり日別明細が同じでも、集計した日時を今にする', () => {
  const s = state(), p = periodOf('2026-12-17'), later = new Date(NOW.getTime() + 36e5);
  s.master.mvSync = { at: '2026-12-17T07:00' };
  assert.ok(applyValues(s, 'a1', p, { values: { cum: 7 }, target: 20 }, later).changed.length); assert.equal(s.master.mvSync.at, '2026-12-17T08:00');
  applyValues(s, 'a1', p, { values: { cum: 7 }, target: 20 }, new Date(NOW.getTime() + 72e5)); assert.equal(s.master.mvSync.at, '2026-12-17T08:00');
});
test('即時取得：依頼が無ければ MV日報に接続せず、書き込まずに正常終了する。認証情報が無くてもよい', async () => {
  for (const s of [state(), queued()]) {
    const a = mockApi(), db = mockStore(s), r = await go({ env: { QUEUE_ONLY: '1' }, fetchImpl: a.f, store: db });
    assert.deepEqual([r.code, a.calls.length, db.writes], [EXIT.ok, 0, 0]);
  }
  await assert.rejects(go({ env: QENV }), kind('config'));
});
test('即時取得：依頼の人だけを取得して反映し、その依頼だけを消す', async () => {
  const s = queued('a2'); s.master.mvSync = { allAt: '2026-12-16T07:00' };
  const a = mockApi(), db = mockStore(s), r = await go({ env: { ...QENV, MV_NIPPO_QUIET_LOGS: '1' }, fetchImpl: a.f, store: db }), M = db.doc.master;
  assert.deepEqual([r.code, months(a), M.mvQueue], [EXIT.ok, ['p2'], []]);
  assert.ok(M.metrics['a2|2026-12-13'] && M.mv['a2|2026-12'] && !M.metrics[week]); assert.equal(M.targets['a2|2026-12'], 15);
  assert.deepEqual([M.mvSync.at, M.mvSync.allAt], ['2026-12-17T07:00', '2026-12-16T07:00']); // 全員分の集計の日時は変えない
  assert.ok(!r.lines.join().includes('花子'));
  // 途中で入った依頼は残す
  const db2 = mockStore(queued('a1')), w = db2.write; let once = true;
  db2.write = async (n, v) => { if (once) { once = false; db2.doc.master.mvQueue.push({ tid: 'a2', at: '2026-12-17T07:01' }); db2.ver++; return false; } return w(n, v); };
  await go({ env: QENV, store: db2 }); assert.deepEqual(db2.doc.master.mvQueue, [{ tid: 'a2', at: '2026-12-17T07:01' }]);
  // 書き込まない確認では依頼を消さない
  const d = mockStore(queued('a1')); await go({ env: { ...QENV, DRY_RUN: '1' }, store: d }); assert.deepEqual([d.writes, d.doc.master.mvQueue.length], [0, 1]);
});
test('即時取得：MV日報に見つからない人と、登録から外れた人の依頼は片付ける', async () => {
  const s = queued('a2'); s.master.added.a2.name = '架空 未登録'; s.master.mvMap = { a2: { name: '架空 未登録', id: '' } };
  const a = mockApi(), db = mockStore(s); const r = await go({ env: QENV, fetchImpl: a.f, store: db });
  assert.deepEqual([r.code, r.skipped.length, months(a), db.doc.master.mvQueue], [EXIT.ok, 1, [], []]);
  const e = queued('a1', 'zz'); e.master.ended.a1 = { reason: 'quit' }; const b = mockApi(), db2 = mockStore(e);
  await go({ env: QENV, fetchImpl: b.f, store: db2 }); assert.deepEqual([b.calls.length, db2.doc.master.mvQueue], [0, []]);
});
test('即時取得：失敗の知らせは最初の1回だけ。3回で依頼を消し、毎朝の集計に任せる', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'mvq-'));
  try {
    for (const [st, code] of [[401, EXIT.auth], [500, EXIT.network]]) {
      const db = mockStore(queued('a1')), msgs = [];
      const m = () => main({ ...QENV, MV_NIPPO_STATE_FILE: path.join(dir, `${st}-${Math.random()}.json`) }, { config: config(), now: NOW, wait: async () => {}, log: () => {}, error: (x) => msgs.push(x), store: db, fetchImpl: async () => reply({}, st) });
      assert.equal(await m(), code); assert.equal(db.doc.master.mvQueue[0].tries, 1);
      assert.equal(await m(), EXIT.ok); assert.equal(await m(), EXIT.ok);
      assert.deepEqual(db.doc.master.mvQueue, []); assert.ok(!msgs.join().includes('見本'));
    }
  } finally { await rm(dir, { recursive: true, force: true }); }
  const db = mockStore(queued('a1', 'a2')), f = mockApi((u) => (u.searchParams.get('personId') === 'p2' ? reply({}, 500) : null)).f;
  assert.equal((await go({ env: QENV, store: db, fetchImpl: f })).code, EXIT.partial);
  assert.deepEqual(db.doc.master.mvQueue.map((x) => [x.tid, x.tries]), [['a2', 1]]); assert.ok(db.doc.master.metrics[week]);
});
test('毎朝の集計：全員分の集計の日時も残す', async () => {
  const db = mockStore(); await go({ store: db }); assert.deepEqual([db.doc.master.mvSync.at, db.doc.master.mvSync.allAt], ['2026-12-17T07:00', '2026-12-17T07:00']);
});

/* ---------- 過去分（BACKFILL_MONTHS） ---------- */
// 平日は稼働、月曜に1件、12/1 に2件。土日は休み。日別は今日より後も予定として並ぶ
const pastMonth = (m, o = {}) => {
  const days = [];
  for (let d = new Date(`${m}-01T00:00:00Z`); d.toISOString().slice(0, 7) === m; d.setUTCDate(d.getUTCDate() + 1)) {
    const x = d.toISOString().slice(0, 10), w = d.getUTCDay(), on = w > 0 && w < 6, future = x > '2026-12-16';
    days.push({ date: x, status: future ? '' : on ? '稼働' : '休み', worked: null, wins: x === '2026-12-01' ? 2 : w === 1 && !future ? 1 : 0, f: on ? 10 : 0, h: on ? 2 : 0 });
  }
  return { days, totals: { wins: 99, face: 999, inHome: 99 }, sales_target: { '2026-10': 8, '2026-11': 9, '2026-12': 10 }[m] ?? 5, sync: {}, ...o };
};
const pf = { day: { date: 'date', worked: 'worked', wins: 'wins', face: 'f', inTalk: 'h' }, totals: { wins: 'wins', face: 'face', inHome: 'inHome' } };
const pconf = () => ({ people: config().people, fields: structuredClone(pf) });
const papi = (gone = {}) => mockApi((u) => {
  const m = u.searchParams.get('month');
  return u.pathname.endsWith('eligible-members') ? reply({ members: members().filter((x) => !(gone[m] || []).includes(x.id)) }) : reply(pastMonth(m));
});
const back = (n, o = {}) => { const a = o.api || papi(); return go({ config: pconf(), fetchImpl: a.f, ...o, env: { ...env, BACKFILL_MONTHS: n, ...(o.env || {}) } }).then((r) => ({ ...r, months: [...new Set(a.calls.map((c) => c.url.searchParams.get('month')))].sort(), calls: a.calls })); };

test('過去分：月数は0から3。4以上は3に丸め、数でなければ止める。今日を含む直近の月だけを読む', async () => {
  assert.deepEqual(['', undefined, '0', '1', '3', '4', '12', '999'].map(backMonths), [0, 0, 0, 1, 3, 3, 3, 3]);
  for (const x of ['-1', '1.5', 'abc']) assert.throws(() => backMonths(x), kind('config'));
  assert.deepEqual(recentMonths('2026-12-24', 3), ['2026-10', '2026-11', '2026-12']);
  assert.deepEqual(recentMonths('2027-01-31', 3), ['2026-11', '2026-12', '2027-01']);
  assert.deepEqual((await back('0', { store: mockStore() })).months, ['2026-12']);
  assert.deepEqual((await back('2', { store: mockStore() })).months, ['2026-11', '2026-12']);
  for (const n of ['3', '4', '12']) assert.deepEqual((await back(n, { store: mockStore() })).months, ['2026-10', '2026-11', '2026-12']);
  await assert.rejects(back('3', { store: mockStore(), env: { TARGET_DATE: '2026-09-30' } }), kind('config'));
});
test('過去分：3か月の全週を入れ、月をまたぐ週は両月を合算し、累計はその週の終わりまでで計算する', async () => {
  const db = mockStore(), s0 = db.doc; s0.master.metrics = { 'a1|2026-11-08': { planned: 20 } };
  const r = await back('3', { store: db }), M = db.doc.master, k = (w) => M.metrics[`a1|${w}`];
  assert.equal(r.code, EXIT.ok); assert.equal(db.writes, 1);
  // 10/1 を含む週は 9月の日が欠けるので作らず、今週より先も作らない
  assert.deepEqual(Object.keys(M.metrics).filter((x) => x.startsWith('a1|')).map((x) => x.slice(3)).sort(), ['2026-10-04', '2026-10-11', '2026-10-18', '2026-10-25', '2026-11-01', '2026-11-08', '2026-11-15', '2026-11-22', '2026-11-29', '2026-12-06', '2026-12-13']);
  const x = k('2026-11-29'); // 11/29(日)と11/30 は11月、12/1 から12/5 は12月
  assert.deepEqual([x.wkWorked, x.wins, x.winDays, x.hitDays, x.hitCounts], [5, 3, 2, ['2026-11-30', '2026-12-01'], { '2026-11-30': 1, '2026-12-01': 2 }]);
  assert.deepEqual([x.month, x.cum, x.worked, x.prod, x.asOf, x.face, x.inHome], ['2026-11', 5, 21, 0.24, '2026-11-30', 210, 42]); // 5件 ÷ 21日
  const y = k('2026-11-15'); // 11/1 から 11/21 まで：3件 ÷ 15日
  assert.deepEqual([y.wkWorked, y.wins, y.cum, y.worked, y.prod, y.asOf], [5, 1, 3, 15, 0.2, '2026-11-21']);
  assert.equal(y.fc, 4); // 0.20 × 20日。同じ月に入れた予定稼働日数を使う
  assert.ok(!('fc' in k('2026-10-11')) && !('fc' in k('2026-12-06'))); // 予定稼働日数が無い月は未算出
  assert.deepEqual([M.targets['a1|2026-10'], M.targets['a1|2026-11'], M.targets['a1|2026-12']], [8, 9, 10]);
  assert.deepEqual(Object.keys(M.mv).filter((x2) => x2.startsWith('a1|')).sort(), ['a1|2026-10', 'a1|2026-11', 'a1|2026-12']);
  assert.deepEqual([M.mv['a1|2026-10'].days.length, M.mv['a1|2026-10'].asOf, M.mv['a1|2026-12'].asOf], [31, '2026-10-31', '2026-12-16']);
  assert.deepEqual(db.doc.com, state().com);
  // 2回目は何も変わらず書き込まない
  const before = JSON.stringify(db.doc), r2 = await back('3', { store: db });
  assert.equal(db.writes, 1); assert.equal(JSON.stringify(db.doc), before); assert.ok(r2.lines.some((l) => l.startsWith('過去分 2026-11：対象者2名／更新0名')));
});
test('過去分：手で直した値・手動の印・手で直した月間目標は上書きしない', async () => {
  const s = state();
  s.master.metrics = { 'a1|2026-11-15': { wins: 7, prod: 0.9, manual: { prod: true } } };
  s.master.targets = { 'a1|2026-11': 15, 'a1|2026-10': 12 }; s.master.targetManual = { 'a1|2026-11': true };
  const db = mockStore(s); await back('3', { store: db });
  const M = db.doc.master, m = M.metrics['a1|2026-11-15'];
  assert.deepEqual([m.wins, m.prod, m.manual, m.cum, m.worked], [7, 0.9, { prod: true }, 3, 15]); assert.ok(!('hitDays' in m));
  assert.deepEqual([M.targets['a1|2026-11'], M.targets['a1|2026-10'], M.targets['a2|2026-11']], [15, 12, 9]);
});
test('過去分：一覧にいない月は読まない。稼働が始まる前の週は0件にせず空のまま', async () => {
  const api = papi({ '2026-10': ['p1'] }), db = mockStore(), r = await back('3', { store: db, api });
  assert.ok(!r.calls.some((c) => c.url.searchParams.get('personId') === 'p1' && c.url.searchParams.get('month') === '2026-10'));
  assert.ok(!db.doc.master.metrics['a1|2026-10-11'] && db.doc.master.metrics['a2|2026-10-11'] && !db.doc.master.mv['a1|2026-10']);
  assert.ok(r.lines.some((l) => l === '過去分 2026-10：対象者1名／更新1名／対象外1名（紐付け候補なし：0名／その月のeligible-membersに不在：1名）'), r.lines.join('\n'));
  // 11/18 から稼働した人：それより前の日が0件で並んでいても、11/8 の週までは作らない
  const late = pastMonth('2026-11'); late.days.forEach((d) => { if (d.date < '2026-11-18') { d.status = '研修'; d.wins = 0; } });
  assert.deepEqual(buildPast({ '2026-11': late }, checkConfig(pconf()).fields, ['2026-11'], periodOf('2026-12-17')).map((x) => x.week).slice(0, 2), ['2026-11-15', '2026-11-22']);
  // 獲得が空の稼働日があれば、その週の件数と累計は入れない
  const hole = pastMonth('2026-11'); hole.days.find((d) => d.date === '2026-11-17').wins = null;
  const h = buildPast({ '2026-11': hole }, checkConfig(pconf()).fields, ['2026-11'], periodOf('2026-12-17')).find((x) => x.week === '2026-11-15').values;
  assert.ok(!('wins' in h) && !('cum' in h)); assert.equal(h.wkWorked, 5);
});
test('過去分：今の一覧にいない人も、過去の月にいればその分だけ入れる', async () => {
  const db = mockStore(), r = await back('3', { store: db, api: papi({ '2026-12': ['p2'] }) });
  assert.equal(r.skipped.length, 0); assert.ok(db.doc.master.metrics['a2|2026-11-15'].prod === 0.2 && !db.doc.master.metrics['a2|2026-12-13']);
});
test('過去分：ログは件数だけで、氏名・番号・数値の内訳を出さない。DRY_RUN では書き込まない。即時取得では読まない', async () => {
  const s = state(); s.master.added.a3 = { id: 'a3', name: '架空 三郎' }; s.master.mvMap = { a2: { id: 'p7', name: '' } };
  const db = mockStore(s), r = await back('3', { store: db, env: { MV_NIPPO_QUIET_LOGS: '1', DRY_RUN: '1' } }), t = r.lines.join('\n');
  assert.equal(db.writes, 0);
  for (const x of ['見本', '太郎', '花子', '次郎', '架空', '三郎', 'a1', 'p1', 'p7']) assert.ok(!t.includes(x), x);
  assert.ok(t.includes('対象外：2名（紐付け候補なし：1名／その月のeligible-membersに不在：1名）'), t);
  for (const m of ['2026-10', '2026-11', '2026-12']) assert.ok(t.includes(`過去分 ${m}：対象者1名／更新予定1名／対象外2名`), t);
  const q = state(); q.master.mvQueue = [{ tid: 'a1', at: 'x' }]; const api = papi();
  await go({ config: pconf(), store: mockStore(q), fetchImpl: api.f, env: { ...env, QUEUE_ONLY: '1', BACKFILL_MONTHS: '3' } });
  assert.deepEqual([...new Set(api.calls.map((c) => c.url.searchParams.get('month')))], ['2026-12']);
});
const fromOct = (o = {}) => back('0', { ...o, env: { BACKFILL_FROM: '2026-10-01', ...(o.env || {}) } });
test('過去データ取得（10/1から）：開始日は月の1日だけ。10/1より前・先の日付・日付でない値は止める。年をまたいでも10月から読む', () => {
  assert.deepEqual([monthsFrom('', '2026-12-30'), monthsFrom(undefined, '2026-12-30')], [[], []]);
  assert.deepEqual(monthsFrom('2026-10-01', '2026-12-30'), ['2026-10', '2026-11', '2026-12']);
  assert.deepEqual(monthsFrom('2026-10-01', '2027-01-05'), ['2026-10', '2026-11', '2026-12', '2027-01']);
  for (const x of ['2026-09-01', '2026-10-15', '2027-02-01', '10/1', 'しない']) assert.throws(() => monthsFrom(x, '2026-12-30'), kind('config'));
  assert.throws(() => monthsFrom('2026-10-01', '2027-04-01'), kind('config'));
});
test('過去データ取得（10/1から）：登録中の全員に10月からの週が入り、管理終了の人は読まない。同じ週は二重にならず、2回目は書き込まない', async () => {
  const s = state(); s.master.added.a3 = { id: 'a3', name: '架空 三郎' }; s.master.added.a9 = { id: 'a9', name: '見本 次郎' }; s.master.ended = { ...s.master.ended, a9: { end: '2026-12-10' } };
  const db = mockStore(s), r = await fromOct({ store: db, env: { MV_NIPPO_QUIET_LOGS: '1' } }), M = db.doc.master, t = r.lines.join('\n');
  assert.deepEqual(r.months, ['2026-10', '2026-11', '2026-12']);
  for (const id of ['a1', 'a2']) {
    const w = Object.keys(M.metrics).filter((k) => k.startsWith(`${id}|`)).map((k) => k.slice(3)).sort();
    assert.deepEqual([w[0], w.length, new Set(w).size, w.every((x) => weekStart(x) === x)], ['2026-10-04', 11, 11, true]);
    assert.deepEqual(Object.keys(M.mv).filter((k) => k.startsWith(`${id}|`)).sort(), ['2026-10', '2026-11', '2026-12'].map((m) => `${id}|${m}`));
  }
  assert.ok(!Object.keys({ ...M.metrics, ...M.mv }).some((k) => k.startsWith('a9|') || k.startsWith('a3|')));
  assert.match(t, /過去分の対象：登録中の全員3名（管理終了の\d+名は除く）／紐付け済み2名／紐付けできない人1名/);
  for (const x of ['見本', '太郎', '花子', '次郎', '架空', '三郎', 'a1', 'a3', 'p1']) assert.ok(!t.includes(x), x);
  const before = JSON.stringify(db.doc); await fromOct({ store: db }); assert.equal(db.writes, 1); assert.equal(JSON.stringify(db.doc), before);
});
test('過去データ取得（10/1から）：入っている週の値・目標・月の明細は変えず、空の週と空の項目だけを埋める', async () => {
  const s = state(), e = { at: '2026-12-01T07:00', asOf: '2026-11-30', days: [[1, 1]], sum: { wins: 1 } };
  s.master.metrics = { 'a1|2026-11-15': { wins: 6, cum: 8 }, 'a1|2026-11-08': { wins: 4, prod: 0.44, worked: 9 } };
  s.master.mvSync = { metrics: { 'a1|2026-11-15': { wins: 6, cum: 8 }, 'a1|2026-11-08': { wins: 4, prod: 0.44, worked: 9 } }, targets: { 'a1|2026-11': 12 } };
  s.master.targets = { 'a1|2026-11': 12 }; s.master.mv = { 'a1|2026-11': e, 'a1|2026-10': { ...e, asOf: '2026-10-20' } };
  const db = mockStore(s); await fromOct({ store: db }); const M = db.doc.master, x = M.metrics['a1|2026-11-15'], y = M.metrics['a1|2026-11-08'];
  assert.deepEqual([x.wins, x.cum, x.worked, x.wkWorked], [6, 8, 15, 5]); assert.deepEqual([y.wins, y.prod, y.worked], [4, 0.44, 9]);
  assert.deepEqual([M.targets['a1|2026-11'], M.targets['a1|2026-10']], [12, 8]);
  assert.deepEqual(M.mv['a1|2026-11'], e); assert.equal(M.mv['a1|2026-10'].asOf, '2026-10-31'); // 途中までの月は月末まで入れ直す
  assert.equal(M.metrics['a1|2026-10-11'].wins, 1); assert.deepEqual(db.doc.com, state().com);
});
test('過去データ取得（10/1から）：DRY_RUN では書き込まず、即時取得では読まない。手動実行の入力から渡る', async () => {
  const db = mockStore(), r = await fromOct({ store: db, env: { DRY_RUN: '1' } }); assert.equal(db.writes, 0); assert.ok(r.lines.some((l) => l.startsWith('過去分 2026-10：対象者2名／更新予定2名')));
  const q = state(); q.master.mvQueue = [{ tid: 'a1', at: 'x' }]; assert.deepEqual((await fromOct({ store: mockStore(q), env: { QUEUE_ONLY: '1' } })).months, ['2026-12']);
  const y = await readFile(new URL('../../../.github/workflows/mv-nippo-sync.yml', import.meta.url), 'utf8');
  assert.match(y, /workflow_dispatch:[\s\S]*backfill_from:[\s\S]*options: \['しない', '2026-10-01'\]\n\s+default: 'しない'/);
  assert.ok(y.includes("BACKFILL_FROM: ${{ inputs.backfill_from != 'しない' && inputs.backfill_from || '' }}"));
});
test('取得時刻：同じ日の2回目で数値が変わった人も変わらない人も、同じ最新の時刻にそろう。取得できなかった人は前のまま', async () => {
  const db = mockStore(); await go({ store: db, now: new Date('2026-12-17T08:14:00Z') });
  const at = (id) => db.doc.master.mv[`${id}|2026-12`].at; assert.deepEqual([at('a1'), at('a2')], ['2026-12-17T17:14', '2026-12-17T17:14']);
  const second = (bad) => mockApi((u) => { const id = u.searchParams.get('personId'); if (id === 'p1') return reply(monthly({ totals: { ...monthly().totals, m_wins: 8 } })); return id === 'p2' && bad ? reply({}, 500) : null; }).f;
  const r = await go({ store: db, now: new Date('2026-12-17T10:44:00Z'), fetchImpl: second(false), env: { ...env, MV_NIPPO_QUIET_LOGS: '1' } });
  assert.deepEqual([at('a1'), at('a2')], ['2026-12-17T19:44', '2026-12-17T19:44']); assert.equal(db.writes, 2);
  assert.match(r.lines.join('\n'), /更新：1名/); assert.match(r.lines.join('\n'), /取得時刻だけ更新）：1名/);
  await go({ store: db, now: new Date('2026-12-17T11:00:00Z'), fetchImpl: second(true) });
  assert.deepEqual([at('a1'), at('a2')], ['2026-12-17T20:00', '2026-12-17T19:44']);
});
test('生産性：稼働があって獲得0件なら0.00。月末まで済んだ週は、獲得が空の稼働日があっても月の合計で出す', () => {
  const p = periodOf('2026-12-24'), at = (r, w) => r.find((x) => x.week === w)?.values;
  const zero = buildPast({ '2026-12': monthly({ days: [day('2026-12-07', 1, 0), day('2026-12-08', 1, 0)] }) }, fields, ['2026-12'], p);
  const s = state(), z = zero.find((x) => x.week === '2026-12-06'); applyValues(s, 'a1', z, z, NOW);
  assert.deepEqual([z.values.cum, z.values.worked, s.master.metrics['a1|2026-12-06'].prod], [0, 2, 0]);
  const nov = monthly({ days: [day('2026-11-16', 1, 1), day('2026-11-17', 1, 1), day('2026-11-30', 1, null)], totals: { ...monthly().totals, m_wins: 3 } }), dec = monthly({ days: [day('2026-12-01', 1, 1)] });
  const r = buildPast({ '2026-11': nov, '2026-12': dec }, fields, ['2026-11', '2026-12'], p);
  assert.deepEqual([at(r, '2026-11-29').cum, at(r, '2026-11-29').worked], [3, 3]);
  // 月の途中の週は、合計が確定しないので入れない
  const mid = buildPast({ '2026-11': monthly({ days: [day('2026-11-09', 1, null), day('2026-11-10', 1, 2)] }) }, fields, ['2026-11'], p);
  assert.ok(!('cum' in at(mid, '2026-11-08')));
});

test('削除した人：画面で削除の印を付けた人は取得も更新もせず、印と登録は変えない', async () => {
  const s = state(); s.master.deleted = { a2: { at: '2026-12-17T06:00', by: '見本' } }; s.master.mvQueue = [{ tid: 'a2', at: 'x' }];
  const db = mockStore(s), a = mockApi(), r = await go({ store: db, fetchImpl: a.f });
  assert.deepEqual(r.results.map((x) => x.tid), ['a1']); assert.ok(!a.calls.some((c) => c.url.searchParams.get('personId') === 'p2'));
  assert.deepEqual(db.doc.master.deleted, s.master.deleted); assert.ok(db.doc.master.added.a2 && !db.doc.master.mv['a2|2026-12']);
  const n = a.calls.length; await go({ store: db, fetchImpl: a.f, env: { ...env, QUEUE_ONLY: '1' } }); assert.equal(a.calls.length, n); assert.deepEqual(db.doc.master.mvQueue, []);
});

/* ---------- ログインの自動更新（値はすべて架空） ---------- */
const REF = 'sample-ref', NAME = `sb-${REF}-auth-token`;
const jwt = (sec, id) => `h.${Buffer.from(JSON.stringify({ exp: Math.floor(NOW.getTime() / 1000) + sec, id })).toString('base64url')}.s`;
const sess = (n, sec = 3600) => ({ access_token: jwt(sec, n), refresh_token: `refresh-${n}`, token_type: 'bearer', user: { id: 'u', memo: 'あ'.repeat(1500) } });
const cookieOf = (s) => buildCookie({ name: NAME, rest: [['theme', 'light']] }, s);
function mockSession() {
  const d = { enc: '', lock: 0, ver: 0, log: [], fail: 0 };
  d.read = async () => ({ enc: d.enc, lock: d.lock, version: d.ver ? String(d.ver) : null });
  d.write = async (x, v) => { if (v !== (d.ver ? String(d.ver) : null)) return false; if (x.enc !== d.enc && d.fail-- > 0) throw new Error('down'); Object.assign(d, x); d.ver++; d.log.push(x.lock ? 'lock' : 'save'); return String(d.ver); };
  return d;
}
/** 更新用トークンは1回だけ使える。MV日報は、最後に渡したアクセストークンだけを通す */
function mockAuth(first) {
  const a = { cur: first, n: 0, posts: 0, down: 0, status: 0 }, api = mockApi().f;
  a.f = async (url, init) => {
    const u = new URL(url);
    if (u.hostname === `${REF}.supabase.co`) {
      a.posts++; assert.equal(init.headers.apikey, 'sb_publishable_dummykey0000'); assert.equal(u.search, '?grant_type=refresh_token');
      if (a.down-- > 0) throw new Error('down');
      if (a.status || JSON.parse(init.body).refresh_token !== a.cur.refresh_token) return reply({ error_code: 'refresh_token_not_found' }, a.status || 400);
      a.cur = sess(`new${++a.n}`); return reply(a.cur);
    }
    assert.equal(u.origin, API);
    if (u.pathname === '/login') return reply('<script src="/_next/static/chunks/a.js"></script><script src="/_next/static/chunks/b.js"></script>', 200, { 'content-type': 'text/html' });
    if (u.pathname.endsWith('/a.js')) return reply('x()', 200, {});
    if (u.pathname.endsWith('/b.js')) return reply(`c("https://${REF}.supabase.co","sb_publishable_dummykey0000")`, 200, {});
    return parseCookie(init.headers.cookie)?.session.access_token === a.cur.access_token ? api(url, init) : reply({}, 401);
  };
  return a;
}
test('ログインの更新：Cookie の形を読み書きし、長いときは分ける。違う形は固定の Cookie のまま使う', () => {
  const c = cookieOf(sess('a')), p = parseCookie(`Cookie: ${c}; ${NAME}-code-verifier=x`);
  assert.ok(c.includes(`${NAME}.0=base64-`) && c.includes(`${NAME}.1=`) && c.split('; ').every((x) => x.length < 3300));
  assert.deepEqual([p.ref, p.session, p.rest], [REF, sess('a'), [['theme', 'light']]]); assert.equal(buildCookie(p, p.session), c);
  assert.equal(parseCookie(`${NAME}=${encodeURIComponent(JSON.stringify(sess('b')))}`).session.refresh_token, 'refresh-b');
  for (const x of ['', 'dummy-cookie', 'a=b; c=d', `${NAME}=base64-xxxx`, `${NAME}=%`, `sb-evil.example.com/-auth-token=1`]) assert.equal(parseCookie(x), null);
  const e = seal('k1', { a: 1 }); assert.deepEqual(unseal('k1', e), { a: 1 }); assert.equal(unseal('k2', e), null); assert.equal(unseal('k1', ''), null); assert.ok(!e.includes('"a"'));
});
test('ログインの更新：切れた Cookie からでも毎回つながる。残りがあれば更新せず、日が変わっても続く', async () => {
  const seed = sess('seed', -7200), cookie = cookieOf(seed), a = mockAuth(seed), db = mockStore(); db.session = mockSession();
  const e = { MV_NIPPO_COOKIE: cookie, MV_NIPPO_QUIET_LOGS: '1' }, all = [];
  const day1 = await go({ env: e, store: db, fetchImpl: a.f }); all.push(...day1.lines);
  assert.equal(day1.code, EXIT.ok); assert.equal(a.posts, 1); assert.deepEqual(db.session.log, ['lock', 'save']); assert.equal(db.session.lock, 0);
  await go({ env: e, store: db, fetchImpl: a.f, now: new Date(NOW.getTime() + 600000) }); assert.equal(a.posts, 1);
  for (let i = 1; i <= 3; i++) { const r = await go({ env: e, store: db, fetchImpl: a.f, now: new Date(NOW.getTime() + i * 864e5) }); assert.equal(r.code, EXIT.ok); all.push(...r.lines); }
  assert.equal(a.posts, 4);
  for (const x of ['refresh-', a.cur.access_token, 'base64-', 'sb_publishable']) { assert.ok(!all.join('\n').includes(x), x); assert.ok(!db.session.enc.includes(x)); assert.ok(!JSON.stringify(db.doc).includes(x)); }
  // Cookie を入れ替えると、前の保存ではなく新しいログインから始まる
  const s2 = sess('again'); a.cur = s2; assert.equal((await go({ env: { ...e, MV_NIPPO_COOKIE: cookieOf(s2) }, store: db, fetchImpl: a.f })).code, EXIT.ok);
});
test('ログインの更新：DRY_RUN でもログインは保存し、共有データには書かない。即時取得は依頼が無ければ更新しない', async () => {
  const seed = sess('seed'), a = mockAuth(seed), db = mockStore(); db.session = mockSession(); const e = { MV_NIPPO_COOKIE: cookieOf(seed) };
  await go({ env: { ...e, QUEUE_ONLY: '1' }, store: db, fetchImpl: a.f }); assert.equal(a.posts, 0);
  await go({ env: { ...e, DRY_RUN: '1' }, store: db, fetchImpl: a.f }); assert.equal(a.posts, 1); assert.equal(db.writes, 0); assert.deepEqual(db.session.log, ['lock', 'save']);
});
test('ログインの更新：同時に2つ動いても更新は1回だけ', async () => {
  const seed = sess('seed', -10), a = mockAuth(seed), store = mockSession(), cookie = cookieOf(seed), wait = () => new Promise((ok) => setTimeout(ok, 5));
  const r = await Promise.all([1, 2].map(() => liveCookie({ cookie, store, fetchImpl: a.f, wait, now: NOW })));
  assert.equal(a.posts, 1); assert.equal(r[0], r[1]);
});
test('ログインの更新：断られたらログイン切れで止め、印を外す。通信と保存の一時的な失敗はやり直す', async () => {
  const seed = sess('seed', -10), a = mockAuth(seed), db = mockStore(), cookie = cookieOf(seed); db.session = mockSession(); a.status = 400;
  await assert.rejects(go({ env: { MV_NIPPO_COOKIE: cookie }, store: db, fetchImpl: a.f }), (e) => e.kind === 'auth' && !e.message.includes('refresh-seed'));
  assert.equal(db.writes, 0); assert.equal(db.session.lock, 0); assert.equal(db.session.enc, '');
  a.status = 0; a.down = 1; db.session.fail = 1;
  assert.equal((await go({ env: { MV_NIPPO_COOKIE: cookie }, store: db, fetchImpl: a.f })).code, EXIT.ok); assert.ok(db.session.enc);
  await assert.rejects(publicKey('other-ref', a.f, async () => {}), kind('config'));
});
/** 残り時間があるのに断られる状態：サーバーの側で、今のアクセストークンだけを無効にする */
async function cutOff(at = 1) {
  const seed = sess('seed', -10), a = mockAuth(seed), db = mockStore(), cookie = cookieOf(seed), e = { MV_NIPPO_COOKIE: cookie, MV_NIPPO_QUIET_LOGS: '1' }; db.session = mockSession();
  await go({ env: e, store: db, fetchImpl: a.f }); assert.equal(a.posts, 1);
  const was = a.cur.access_token, calls = [], st = { off: true };
  const f = async (url, init) => {
    const u = new URL(url); if (u.origin === API && u.pathname.startsWith('/api/')) { calls.push(u.pathname + u.search); if (st.off && calls.length >= at && parseCookie(init.headers.cookie).session.access_token === was) return reply({}, 401); }
    return a.f(url, init);
  };
  db.session.log.length = 0; db.writes = 0; return { a, db, e, f, calls, st, cookie };
}
test('401：残り時間があっても1度だけ更新し、保存してから同じ取得をやり直す。途中で断られた場合も全員分がそろう', async () => {
  for (const at of [1, 3]) {
    const x = await cutOff(at), r = await go({ env: x.e, store: x.db, fetchImpl: x.f });
    assert.equal(r.code, EXIT.ok); assert.equal(x.a.posts, 2); assert.deepEqual(x.db.session.log, ['lock', 'save']); assert.equal(r.results.length, 2); assert.equal(r.failed, 0);
    assert.equal(x.calls[at - 1], x.calls[at]); assert.equal(unseal(x.cookie, x.db.session.enc).session.access_token, x.a.cur.access_token);
    assert.ok(r.lines.some((l) => l.includes(`401、${at}回目の取得`))); assert.ok(!r.lines.join().includes('refresh-') && !r.lines.join().includes(x.a.cur.access_token));
    await go({ env: x.e, store: x.db, fetchImpl: x.f }); assert.equal(x.a.posts, 2); // 次の回は、保存した新しいログインをそのまま使う
  }
});
test('401：更新も断られたときだけ、MV_NIPPO_COOKIE の入れ替えを求めて止める。何も書き込まない', async () => {
  for (const at of [1, 3]) {
    const x = await cutOff(at), enc = x.db.session.enc; x.a.status = 400;
    await assert.rejects(go({ env: x.e, store: x.db, fetchImpl: x.f }), (e) => e.kind === 'auth' && e.message.includes('MV_NIPPO_COOKIE を入れ替えてください'));
    assert.equal(x.db.writes, 0); assert.equal(x.db.session.lock, 0); assert.equal(x.db.session.enc, enc);
  }
  // 更新先に一時的につながらないだけなら、入れ替えは求めず、人ごとの失敗にもしない
  const y = await cutOff(3); y.a.down = 9; await assert.rejects(go({ env: y.e, store: y.db, fetchImpl: y.f }), (e) => e.kind === 'network' && !e.message.includes('MV_NIPPO_COOKIE')); assert.equal(y.db.writes, 0);
});
test('401：更新しても断られ続けるときは、やり直しは1度だけで、入れ替えではなく権限の確認を求める', async () => {
  const x = await cutOff(), f = async (url, init) => (new URL(url).pathname.startsWith('/api/') ? (x.calls.push(1), reply({}, 401)) : x.f(url, init));
  await assert.rejects(go({ env: x.e, store: x.db, fetchImpl: f }), (e) => e.kind === 'auth' && e.message.includes('ログインは更新できました') && !e.message.includes('MV_NIPPO_COOKIE'));
  assert.equal(x.calls.length, 2); assert.equal(x.a.posts, 2); assert.equal(x.db.writes, 0);
});
test('401：ほかの実行がもう新しくしていれば、更新せずにそれを使う', async () => {
  const x = await cutOff(), bad = buildCookie(parseCookie(x.cookie), x.a.cur), o = { cookie: x.cookie, store: x.db.session, fetchImpl: x.a.f, wait: async () => {}, now: NOW };
  const one = await liveCookie({ ...o, bad }), two = await liveCookie({ ...o, bad }); assert.equal(x.a.posts, 2); assert.equal(one, two); assert.notEqual(one, bad);
});
test('試し実行：main 以外と手元は必ず DRY_RUN になり、本番のログインを更新も保存もしない', async () => {
  const on = (o) => { const e = guardEnv(o); return [e.TRIAL, e.DRY_RUN || '0']; }, gh = { GITHUB_ACTIONS: 'true' };
  assert.deepEqual([on({ ...gh, GITHUB_REF: 'refs/heads/main', DRY_RUN: '0' }), on({ ...gh, GITHUB_REF: 'refs/heads/main', DRY_RUN: '1' }), on({ MV_NIPPO_PRODUCTION: '1' })], [['', '0'], ['', '1'], ['', '0']]);
  for (const o of [{ ...gh, GITHUB_REF: 'refs/heads/topic', DRY_RUN: '0' }, { ...gh, GITHUB_REF: 'refs/heads/topic', MV_NIPPO_PRODUCTION: '1' }, { ...gh, GITHUB_REF: 'refs/tags/main' }, {}, { DRY_RUN: '0' }]) assert.deepEqual(on(o), ['1', '1']);
  const x = await cutOff(), e = guardEnv({ ...x.e }), enc = x.db.session.enc, same = () => { assert.equal(x.a.posts, 1); assert.equal(x.db.session.enc, enc); assert.deepEqual(x.db.session.log, []); assert.equal(x.db.writes, 0); };
  x.st.off = false; assert.equal((await go({ env: e, store: x.db, fetchImpl: x.f })).results.length, 2); same(); // 残りがあれば、借りて読める
  x.st.off = true; await assert.rejects(go({ env: e, store: x.db, fetchImpl: x.f }), (q) => q.kind === 'config' && !q.message.includes('MV_NIPPO_COOKIE')); same(); // 断られても更新しない
  const n = x.calls.length; await assert.rejects(go({ env: e, store: x.db, fetchImpl: x.f, now: new Date(NOW.getTime() + 56 * 60000) }), kind('config')); same(); assert.equal(x.calls.length, n); // 期限が近ければ、接続もしない
  await assert.rejects(go({ env: e, fetchImpl: x.f }), kind('config')); assert.equal(x.calls.length, n); // 共有データを読めない手元でも、古い Cookie を送らない
});
test('ログインの保存先：画面から読めない専用の文書に、読んだ版のままのときだけ書く', async () => {
  let doc = null, body, status = 'FAILED_PRECONDITION', bad = false;
  const f = async (url, init) => {
    if (init.method === 'POST') { body = JSON.parse(init.body); return bad ? reply({ error: { status } }, 409) : reply({ writeResults: [{ updateTime: 'T2' }] }); }
    assert.ok(url.endsWith('/documents/syncPrivate/mvNippoSession')); return doc ? reply(doc) : reply({}, 404);
  };
  const s = createStoreWithToken('t', 'demo-project', { fetchImpl: f }).session;
  assert.deepEqual(await s.read(), { enc: '', lock: 0, version: null });
  assert.equal(await s.write({ enc: 'x', lock: 5 }, null), 'T2'); assert.deepEqual(body.writes[0].currentDocument, { exists: false });
  doc = { fields: { enc: { stringValue: 'x' }, lock: { integerValue: '5' } }, updateTime: 'T2' }; assert.deepEqual(await s.read(), { enc: 'x', lock: 5, version: 'T2' });
  await s.write({ enc: 'y', lock: 0 }, 'T2'); assert.deepEqual(body.writes[0].currentDocument, { updateTime: 'T2' });
  bad = true; for (status of ['FAILED_PRECONDITION', 'ALREADY_EXISTS']) assert.equal(await s.write({ enc: 'y', lock: 0 }, 'T1'), false);
  status = 'PERMISSION_DENIED'; await assert.rejects(s.write({ enc: 'y', lock: 0 }, 'T1'), kind('network'));
  const rules = await readFile(new URL('../firestore.rules', import.meta.url), 'utf8');
  assert.ok(!rules.includes('syncPrivate') && /match \/\{document=\*\*\} \{\s*allow read, write: if false;/.test(rules));
});

/* ---------- 週の始まり（日曜）と、以前の月曜のキーの引き継ぎ ---------- */
const oldState = () => {
  const s = state();
  s.wk = { 'a1|2026-12-14': { pre: { gap: '月曜に書いた課題', plan: '同じ解決策' }, log: [{ ts: '2026-12-15T10:00', f: 'gap' }], done: '2026-12-17' }, 'a1|2026-12-13': { pre: { gap: '日曜に書いた課題', plan: '同じ解決策' }, log: [{ ts: '2026-12-16T10:00', f: 'gap' }] }, 'a2|2026-12-07': { issue: 'そのまま移る' } };
  s.prom = { p1: { id: 'p1', tid: 'a1', wk: '2026-12-14', at: '2026-12-14', what: '見本の施策' } }; s.com = { c1: { tid: 'a1', wk: '2026-12-07', text: '残すメモ', ts: '2026-12-08T10:00' } };
  s.master.nx = { a1: { wk: '2026-12-14', name: '見本' } };
  s.master.metrics = { 'a1|2026-12-14': { wins: 9, planned: 21, manual: { wins: true } }, 'a1|2026-12-13': { wins: 2, worked: 5 }, 'a1|2026-12-07': { planned: 20 } };
  s.master.mvSync = { metrics: { 'a1|2026-12-14': { wins: 2 } } };
  return s;
};
test('週の始まり：集計の週の決め方と引き継ぎは、画面（js/week-keys.js）と同じ結果になる', () => {
  for (let d = new Date('2026-11-25T00:00:00Z'); d < new Date('2027-01-20T00:00:00Z'); d.setUTCDate(d.getUTCDate() + 1)) { const x = d.toISOString().slice(0, 10); assert.equal(weekStart(x), globalThis.MV.weekStart(x)); assert.equal(new Date(`${weekStart(x)}T00:00:00Z`).getUTCDay(), 0); }
  const a = oldState(), b = oldState(); assert.equal(toSundayWeeks(a), globalThis.MV.toSundayWeeks(b)); assert.deepEqual(a, b);
  const once = JSON.stringify(a); assert.equal(toSundayWeeks(a), 0); assert.equal(JSON.stringify(a), once); // 2回目は何も変えない
});
test('週の始まり：以前の月曜のキーは消さずに前日の日曜へ移し、両方にある週は文をどちらも残す', () => {
  const s = oldState(); toSundayWeeks(s);
  assert.deepEqual(Object.keys(s.wk).sort(), ['a1|2026-12-13', 'a2|2026-12-06']); const r = s.wk['a1|2026-12-13'];
  assert.ok(r.pre.gap.includes('月曜に書いた課題') && r.pre.gap.includes('日曜に書いた課題')); assert.equal(r.pre.plan, '同じ解決策'); assert.deepEqual(r.log.map((x) => x.ts), ['2026-12-15T10:00', '2026-12-16T10:00']); assert.equal(r.done, '2026-12-17');
  assert.deepEqual([s.prom.p1.wk, s.prom.p1.at, s.com.c1.wk, s.com.c1.ts, s.master.nx.a1.wk], ['2026-12-13', '2026-12-14', '2026-12-06', '2026-12-08T10:00', '2026-12-13']);
  assert.deepEqual(s.master.metrics, { 'a1|2026-12-13': { wins: 9, worked: 5, planned: 21, manual: { wins: true } }, 'a1|2026-12-06': { planned: 20 } }); assert.deepEqual(s.master.mvSync.metrics, { 'a1|2026-12-13': { wins: 2 } });
});
test('週の始まり：毎朝の集計は、以前の月曜のキーが残る記録にも二重に書かず、日曜の週に入れる', async () => {
  const s = state(); s.wk = { 'a1|2026-12-14': { pre: { gap: '残す課題' } } }; s.master.metrics = { 'a1|2026-12-14': { planned: 22 } };
  const db = mockStore(s), r = await go({ store: db }), M = db.doc.master.metrics; assert.equal(r.code, EXIT.ok);
  assert.ok(!Object.keys({ ...M, ...db.doc.wk }).some((k) => k.endsWith('2026-12-14'))); assert.equal(M[week].wins, 3); assert.equal(db.doc.wk[week].pre.gap, '残す課題');
});

/* ---------- 月締め（前月の予定稼働日数を実働にそろえる） ---------- */
const jan = (d, h = 7) => new Date(Date.parse(`2027-01-0${d}T00:00:00Z`) + (h - 9) * 3600000); // 2027年1月 d日 h時（日本時間）
// 12月：実働18日、予定20日。1月1日の朝6時に同期済み
const dec = (o = {}) => monthly({ days: [day('2026-12-28', 1, 2), day('2026-12-29', 1, 1), day('2026-12-31', 1, 0)], totals: { m_wins: 9, m_days: 18, m_plan: 20, m_face: 142, m_home: 9 }, sync: { pending: false, last_synced_at: '2026-12-31T21:00:00Z' }, ...o });
const DECW = ['2026-12-06', '2026-12-13', '2026-12-20', '2026-12-27'];
const closeState = (planned = 20, more = {}) => {
  const s = state(); delete s.master.added.a2;
  s.master.metrics = Object.fromEntries([['2026-11-29', '2026-11'], ['2026-12-06', '2026-12'], ['2026-12-13', '2026-12'], ['2026-12-20', '2026-12']].map(([w, m]) => [`a1|${w}`, { month: m, prod: 0.5, planned, fc: Math.round(0.5 * planned), ...more }]));
  return s;
};
const closeGo = (db, now, m = dec(), o = {}) => { const a = mockApi((u) => (u.pathname.endsWith('monthly') ? reply(typeof m === 'function' ? m(u.searchParams.get('month')) : m) : null)); return go({ store: db, now, fetchImpl: a.f, ...o }).then((r) => ({ ...r, calls: a.calls })); };
const plans = (db) => DECW.map((w) => db.doc.master.metrics[`a1|${w}`]?.planned);

test('月締め：月初の1日から3日だけ、前月を締める対象にする', () => {
  assert.deepEqual(['2027-01-01', '2027-01-03', '2027-01-04', '2026-12-31', '2027-03-02'].map(closingMonth), ['2026-12', '2026-12', '', '', '2027-02']);
});
test('月締め：予定と実働に差があれば、前月の全週の予定を実働にそろえ、着地予測も計算し直す', async () => {
  const db = mockStore(closeState()), r = await closeGo(db, jan(1)), M = db.doc.master;
  assert.equal(r.code, EXIT.ok); assert.deepEqual(plans(db), [18, 18, 18, 18]);
  assert.deepEqual(DECW.map((w) => M.metrics[`a1|${w}`].fc), [9, 9, 9, 9]);
  assert.equal(M.metrics['a1|2026-11-29'].planned, 20, '前々月の週は変えない');
  assert.deepEqual(M.mvSync.closedMonths, { 'a1|2026-12': '2027-01-01T07:00' });
  const log = db.doc.wk['a1|2026-12-27'].log.filter((e) => e.f === 'mvClose');
  assert.equal(log.length, 1); assert.match(log[0].text, /12月の月締めで、予定稼働日数（月間）を20日から実働の18日に/);
  assert.ok(r.lines.some((l) => l === '月締め 2026-12：確定1名（うち予定稼働日数を実働にそろえた人1名）'));
});
test('月締め：手入力の予定も、最初に締めるときは実働にそろえる。手で直した着地予測は変えない', async () => {
  const s = closeState(22); s.master.metrics['a1|2026-12-20'] = { month: '2026-12', prod: 0.5, planned: 22, fc: 30, manual: { fc: true } };
  const db = mockStore(s); await closeGo(db, jan(1));
  assert.deepEqual(plans(db), [18, 18, 18, 18]); assert.equal(db.doc.master.metrics['a1|2026-12-20'].fc, 30);
});
test('月締め：差がなければ数値と履歴は変えず、締めた印だけを残す', async () => {
  const s = closeState(18), db = mockStore(s), before = structuredClone(s.master.metrics);
  const r = await closeGo(db, jan(1), dec({ totals: { m_wins: 9, m_days: 18, m_plan: 18, m_face: 142, m_home: 9 } }));
  for (const k of Object.keys(before)) assert.deepEqual(db.doc.master.metrics[k], before[k]);
  assert.ok(db.doc.master.mvSync.closedMonths['a1|2026-12']); assert.ok(!db.doc.wk['a1|2026-12-27'].log.some((e) => e.f === 'mvClose'));
  assert.ok(r.lines.some((l) => l.includes('確定1名（うち予定稼働日数を実働にそろえた人0名）')));
});
test('月締め：同じ月は1度だけ。締めたあとに人が直した予定も、空にした予定も残す', async () => {
  for (const v of [21, null]) {
    const db = mockStore(closeState()); await closeGo(db, jan(1)); const mark = db.doc.master.mvSync.closedMonths['a1|2026-12'];
    DECW.forEach((w) => { db.doc.master.metrics[`a1|${w}`].planned = v; });
    for (const now of [jan(1, 8), jan(2), jan(3)]) {
      const r = await closeGo(db, now); assert.deepEqual(plans(db), [v, v, v, v]); assert.ok(!r.lines.some((l) => l.startsWith('月締め')));
    }
    assert.equal(db.doc.master.mvSync.closedMonths['a1|2026-12'], mark); assert.equal(db.doc.wk['a1|2026-12-27'].log.filter((e) => e.f === 'mvClose').length, 1);
  }
});
test('月締め：1日に取得できなかった人は、2日か3日の朝に補う。4日以降は締めない', async () => {
  for (const [d, want] of [[2, 18], [3, 18], [4, 20]]) { const db = mockStore(closeState()); await closeGo(db, jan(d)); assert.equal(plans(db)[0], want, `${d}日`); }
});
test('月締め：最終日までの実績がそろうまで待つ。3日の朝だけは月末の日の同期でも締める', async () => {
  const at = (t, pending = false) => dec({ sync: { pending, last_synced_at: t } }), db = mockStore(closeState());
  await closeGo(db, jan(1), at('2026-12-31T03:00:00Z')); assert.equal(plans(db)[0], 20); assert.ok(!db.doc.master.mvSync.closedMonths);
  await closeGo(db, jan(2), at('2027-01-01T03:00:00Z', true)); assert.equal(plans(db)[0], 20);
  await closeGo(db, jan(3), at('2026-12-31T03:00:00Z')); assert.deepEqual(plans(db), [18, 18, 18, 18]);
  assert.equal(closingWork(at('2026-12-30T03:00:00Z'), checkConfig(config()).fields, '2026-12', '2027-01-03'), null);
});
test('月締め：実働が0日や31日を超えるときは、そろえず印も付けない', async () => {
  for (const n of [0, 32, null]) {
    const db = mockStore(closeState()); await closeGo(db, jan(1), dec({ totals: { m_wins: 9, m_days: n, m_plan: 20, m_face: 1, m_home: 1 } }));
    assert.equal(plans(db)[0], 20); assert.ok(!(db.doc.master.mvSync.closedMonths || {})['a1|2026-12']);
  }
});
test('月締め：3日の朝に前月を読まない月でも、締めていない人の分だけ前月を足して読む', async () => {
  // 2027年5月は2日が日曜。3日の朝の集計は5月だけを読む
  const now = new Date('2027-05-02T22:00:00Z'); assert.deepEqual(periodOf('2027-05-03').months, ['2027-05']);
  const rec = (m) => (m === '2027-04' ? monthly({ days: [day('2027-04-30', 1, 1)], totals: { m_wins: 9, m_days: 17, m_plan: 20, m_face: 1, m_home: 1 }, sync: {} }) : monthly({ days: [day('2027-05-02', 1, 1)], totals: { m_wins: 1, m_days: 1, m_plan: 21, m_face: 1, m_home: 1 }, sync: {} }));
  const s = state(); delete s.master.added.a2; s.master.metrics = { 'a1|2027-04-18': { month: '2027-04', prod: 0.5, planned: 20, fc: 10 }, 'a1|2027-04-25': { month: '2027-04', prod: 0.5, planned: 20, fc: 10 } };
  const db = mockStore(s); await closeGo(db, now, rec); const M = db.doc.master.metrics;
  assert.deepEqual([M['a1|2027-04-18'].planned, M['a1|2027-04-25'].planned, M['a1|2027-05-02'].planned], [17, 17, 21]);
  const again = await closeGo(db, new Date('2027-05-02T23:00:00Z'), rec);
  assert.ok(!again.calls.some((c) => c.url.searchParams.get('month') === '2027-04'), '締めたあとは前月を読まない');
});
test('月締め：即時取得では締めない。DRY_RUN では書き込まず、公開ログにも氏名を出さない', async () => {
  const s = closeState(); s.master.mvQueue = [{ tid: 'a1', at: '2026-12-31T20:00:00Z' }];
  const q = mockStore(s); await closeGo(q, jan(1), dec(), { env: { ...env, QUEUE_ONLY: '1' } }); assert.equal(plans(q)[0], 20);
  const db = mockStore(closeState()), r = await closeGo(db, jan(1), dec(), { env: { ...env, DRY_RUN: '1', MV_NIPPO_QUIET_LOGS: '1' } });
  assert.equal(db.writes, 0); assert.ok(r.lines.some((l) => l.includes('月締め 2026-12：確定予定1名'))); assert.ok(!r.lines.join().includes('見本'));
});
test('月締め：締めた月の残営業日は0。翌朝の集計でも戻らない', async () => {
  const c = config(); c.fields.totals.planned = ''; c.fields.totals.worked = '';
  const m = dec({ days: [['2026-12-28', 1], ['2026-12-29', 1], ['2026-12-30', 0]].map(([d, w]) => ({ ...day(d, w, 1), planned: true })) });
  const db = mockStore(closeState(3));
  for (const n of [1, 2]) { await closeGo(db, jan(n), m, { config: c }); const e = db.doc.master.mv['a1|2026-12']; assert.deepEqual([e.sum.work, e.sum.rest, plans(db)[0]], [2, 0, 2]); }
});
test('月締め：その月の週の記録が1つも無い人には、記録を作らず印も付けない', () => {
  const s = state(); assert.deepEqual(closeMonth(s, 'a1', '2026-12', 18, jan(1)), { closed: false, changed: false }); assert.ok(!s.master.metrics && !s.master.mvSync);
});

test('契約件数の照合：日別・見出し・週グラフ・月間累計を比べ、氏名は出さない', async () => {
  const { checkCounts } = await import('./count-check.mjs');
  const days = [[18, 1, null, 1], [20, 1, null, 1], [21, 1, null, 1], [25, 1, null, 1], [26, 1, null, 1]], st = (wins) => ({ master: { added: { a: { name: '見本 太郎' } }, mv: { 'a|2026-12': { asOf: '2026-12-29', days, sum: { wins } } }, metrics: { 'a|2026-12-20': { wins: 3 } } } });
  const go2 = (wins, live) => checkCounts(st(wins), [{ tid: 'a', appName: '見本 太郎', detail: { '2026-12': { days, sum: { wins: live } } } }], ['2026-12'], (w) => w.slice(0, 7));
  const a = go2(5, 5), b = go2(6, 6), c = go2(5, 7);
  assert.ok(a.includes('1番 12月：日別5／見出し5／月間累計5／MV日報の最新5') && a.includes('月ごと：1件中 一致1・不一致0（日付不明 合計0件）') && a.includes('週グラフとカレンダー：1週中 一致1・不一致0'));
  assert.ok(a.includes('週の記録（週報の数値）が日別と違う週：1週')); // グラフは日別の4件、週の記録は3件
  assert.ok(b.includes('1番 12月：日別5／見出し6／月間累計6／MV日報の最新6／日付不明1　不一致') && c.some((l) => l.endsWith('不一致')));
  assert.ok(![...a, ...b, ...c].some((l) => l.includes('見本')));
});

/* ---------- 毎朝の自動集計：何度動いても、その日に1回だけ ---------- */
const ONCE = { ...env, ONCE_A_DAY: '1', MV_NIPPO_QUIET_LOGS: '1' }, jst = (s) => new Date(`${s}:00+09:00`);
const once = async (db, when, o = {}) => { const a = o.api || mockApi(), r = await go({ store: db, env: { ...ONCE, ...o.env }, fetchImpl: a.f, now: jst(when) }); return { ...r, calls: a.calls.length }; };
test('毎朝の集計：同じ日に2回動いても二重に更新せず、2回目は MV日報に接続しない', async () => {
  const db = mockStore(), a = await once(db, '2026-12-17T05:00'); assert.ok(a.wrote && a.calls > 0); assert.equal(db.doc.master.mvSync.doneOn, '2026-12-17');
  const was = JSON.stringify(db.doc);
  for (const t of ['05:01', '06:31', '10:43', '23:05']) { const b = await once(db, `2026-12-17T${t}`); assert.deepEqual([b.code, b.wrote, b.calls, db.writes], [EXIT.ok, false, 0, 1]); assert.ok(b.lines.some((l) => l.includes('保存済み'))); }
  assert.equal(JSON.stringify(db.doc), was);
  const c = await once(db, '2026-12-18T05:00'); assert.ok(c.wrote && c.calls > 0); assert.equal(db.doc.master.mvSync.doneOn, '2026-12-18');
});
test('毎朝の集計：1人でも取得できなかった日と、接続できなかった日は済みにせず、次の回がやり直す', async () => {
  const db = mockStore(), bad = mockApi((u) => (u.searchParams.get('personId') === 'p2' ? reply({}, 500) : null));
  const a = await once(db, '2026-12-17T05:00', { api: bad }); assert.equal(a.code, EXIT.partial); assert.ok(!db.doc.master.mvSync.doneOn);
  await assert.rejects(once(db, '2026-12-17T05:30', { api: mockApi(() => reply({}, 500)) }), kind('network')); assert.ok(!db.doc.master.mvSync.doneOn);
  const c = await once(db, '2026-12-17T06:00'); assert.equal(c.code, EXIT.ok); assert.equal(db.doc.master.mvSync.doneOn, '2026-12-17');
});
test('毎朝の集計：朝04:00より前、日付を指定したやり直し、即時取得、DRY_RUN では済みにしない。手動の実行は済んだあとでも動く', async () => {
  const db = mockStore(); await go({ store: db, now: jst('2026-12-17T03:59') }); assert.ok(db.writes === 1 && !db.doc.master.mvSync.doneOn);
  await go({ store: db, now: jst('2026-12-17T07:00'), env: { ...env, TARGET_DATE: '2026-12-16' } }); assert.ok(!db.doc.master.mvSync.doneOn);
  const q = mockStore(); q.doc.master.mvQueue = [{ tid: 'a1', at: 'x' }]; await go({ store: q, now: jst('2026-12-17T07:00'), env: { ...env, QUEUE_ONLY: '1' } }); assert.ok(!q.doc.master.mvSync.doneOn);
  const d = mockStore(); await once(d, '2026-12-17T07:00', { env: { DRY_RUN: '1' } }); assert.equal(d.writes, 0);
  await go({ store: db, now: jst('2026-12-17T06:25') }); assert.equal(db.doc.master.mvSync.doneOn, '2026-12-17'); // 手動の実行で済んだ日は、あとから届いた定時の回が何もしない
  assert.equal((await once(db, '2026-12-17T10:43')).calls, 0);
  const a = mockApi(); await go({ store: db, now: jst('2026-12-17T11:00'), fetchImpl: a.f }); assert.ok(a.calls.length > 0);
  await assert.rejects(go({ env: ONCE }), kind('config'));
});
test('毎朝の集計：早く着いた回は05:00まで待ち、05:00から23:10までに着いた回は待たない', async () => {
  const { waitSeconds: w, MAX_WAIT } = await import('./morning.mjs'), at = (t) => w(jst(`2026-12-17T${t}`)) / 60;
  assert.deepEqual(['23:09', '23:10', '00:28', '03:25', '04:59', '05:00', '06:29', '10:43', '18:13'].map(at), [0, 350, 272, 95, 1, 0, 0, 0, 0]); assert.ok(MAX_WAIT < 358);
  // 12/24夜から1/1朝までに、実際に定時実行が届いた時刻（UTC）。どの朝も07:00までに集計が始まる
  const real = ['12-24T16:39', '12-24T21:29', '12-25T01:36', '12-25T15:37', '12-25T20:50', '12-26T18:25', '12-26T22:13', '12-27T14:47', '12-27T19:12', '12-28T10:06', '12-28T20:46', '12-29T18:46', '12-29T23:56', '12-30T19:41', '12-31T15:28', '12-31T21:29'];
  const start = real.map((s) => { const d = new Date(`2026-${s}:00Z`); return new Date(d.getTime() + w(d) * 1000 + 9 * 36e5).toISOString().slice(0, 16); });
  for (const d of ['2026-12-25', '2026-12-26', '2026-12-27', '2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01']) assert.ok(start.some((s) => s >= `${d}T05:00` && s < `${d}T07:00`), d);
});
test('毎朝の集計：ワークフローは毎時0分と30分を避けて30分おきに起動し、同時に2つ動かさず、待つ間も手動の実行を止めない', async () => {
  const y = await readFile(new URL('../../../.github/workflows/mv-nippo-sync.yml', import.meta.url), 'utf8'), q = await readFile(new URL('../../../.github/workflows/mv-nippo-queue.yml', import.meta.url), 'utf8');
  const slots = [...y.matchAll(/- cron: '([\d,]+) ([\d-]+) \* \* \*'/g)].flatMap(([, m, h]) => { const [a, b = a] = h.split('-').map(Number); return Array.from({ length: b - a + 1 }, (_, i) => a + i).flatMap((x) => m.split(',').map((z) => x * 60 + Number(z))); }).sort((a, b) => a - b);
  assert.equal(slots.length, 31); assert.ok(slots.every((s) => s % 30)); assert.deepEqual([slots[0], slots.at(-1)], [13, 23 * 60 + 43]);
  assert.ok(y.includes(`workflows: ['${q.match(/^name: (.+)$/m)[1]}']`));
  assert.match(y, /\n  sync:\n[\s\S]*concurrency:\n\s+group: mv-nippo-sync\n\s+cancel-in-progress: false/); assert.match(y, /\n  wait:\n\s+if: github\.event_name != 'workflow_dispatch'[\s\S]*group: mv-nippo-wait/); assert.ok(!/^concurrency:/m.test(y));
  assert.ok(y.includes("ONCE_A_DAY: ${{ github.event_name != 'workflow_dispatch' && '1' || '0' }}"));
});
test('以前の区分ラベルの人数：ラベルごとに数え、削除した人は除き、氏名は出さない', async () => {
  const { oldLabels } = await import('./count-check.mjs'), s = state(); Object.assign(s.master.added, { a1: { name: '見本 太郎', label: 'インハウス' }, a2: { name: '見本 花子', label: '協力店' }, a3: { name: '見本 三郎', label: '協力会社' }, a4: { name: '見本 四郎', label: 'アウト（代理店）' }, a5: { name: '見本 五郎', label: '協力店' } });
  s.master.edits = { a4: { label: '協力店' } }; s.master.deleted = { a5: {} }; s.master.ended = { a2: { end: '2026-12-01' } };
  assert.equal(oldLabels(s), '以前の区分ラベルの人数：インハウス1名／協力店2名（うち管理終了1名）／協力会社1名（ほかの人：インハウス（自社）0名／インハウス（代理店）0名／アウト（代理店）0名／未設定0名／ほか0名）。以前の3つのうち選択肢に残る数0、箱の名前からの写しまだ、箱の名前に以前の言葉がある未設定の人0名');
});
test('課とグループの目標：個人目標の合計を、番号だけの名前に限って出す。教育担当、稼働前、管理終了は足さない', async () => {
  const { boxGoals } = await import('./count-check.mjs'), s = state(), N = (id, kind, parent, name, ord, lead) => ({ id, kind, parent, name, ord, lead, m: { '2027-01': { plan: 99 } } });
  s.master.added = Object.fromEntries(['a', 'b', 'c', 'd', 'e', 'f'].map((k) => [k, { id: k, name: `見本 ${k}`, start: k === 'd' ? '2027-01-05' : '2026-12-01' }])); s.master.edits = {}; s.master.deleted = {}; s.master.ended = { e: { end: '2026-12-31' } }; s.master.tgdef = {};
  s.master.targets = { 'a|2027-01': 20, 'b|2027-01': 15, 'c|2027-01': 9, 'd|2027-01': 7, 'e|2027-01': 5, 'f|2027-01': 10 };
  s.master.org = { nodes: { h: N('h', 'hq', '', '見本本社', 1), x: N('x', 'dept', 'h', '1課', 1), g: N('g', 'group', 'x', '1-1', 1, 'a'), y: N('y', 'dept', 'h', '見本太郎の課', 2, 'c') }, mem: { a: 'g', b: 'g', d: 'g', e: 'g', f: 'x', c: 'y' }, edu: { c: true } };
  assert.deepEqual(boxGoals(s, '2027-01', '2027-01-01').slice(1), ['　組織にいる稼働中の人3名のうち、この月の目標がある人3名', '本社：目標45件（以前の計画99件）', '　1課：目標45件（以前の計画99件）', '　　1-1：目標35件（以前の計画99件）', '　課：目標なし（以前の計画99件）']);
});

/* ---------- 月の境目：前日の月が面談の月と違う日は、新しい月の目標と月間の数字も入れる ---------- */
const turnApi = (target = 9, o = {}) => mockApi((u) => {
  if (!u.pathname.endsWith('monthly')) return null;
  const jan = [...u.searchParams.values()].includes('2027-01');
  return reply(jan ? monthly({ days: [{ ...day('2027-01-01', 1, 2), plan: 1 }, { ...day('2027-01-05', 0, 0), plan: 2 }], totals: { m_wins: 2, m_days: 1, m_plan: 18, m_face: 5, m_home: 1 }, sales_target: target, ...o }) : monthly({ days: [day('2026-12-29', 1, 1), day('2026-12-31', 1, 1)], sync: { pending: false, last_synced_at: '2027-01-01T21:30:00Z' } }));
});
test('月の境目：1/2の集計で、12月分に加えて2027-01の目標と月間の数字が入る。2回目は変わらない', async () => {
  assert.deepEqual(periodOf('2027-01-02').months, ['2026-12', '2027-01']); assert.equal(periodOf('2027-01-02').month, '2026-12');
  const db = mockStore(), a = await once(db, '2027-01-02T05:00', { api: turnApi() }), M = db.doc.master;
  assert.ok(a.wrote); assert.deepEqual([M.targets['a1|2026-12'], M.targets['a1|2027-01'], M.targets['a2|2027-01']], [15, 9, 9]);
  assert.equal(M.mv['a1|2027-01'].sum.wins, 2); assert.equal(M.mv['a1|2027-01'].asOf, '2027-01-01'); assert.equal(M.metrics['a1|2026-12-27'].month, '2026-12'); assert.equal(M.metrics['a1|2026-12-27'].cum, 7);
  assert.equal(M.mvSync.doneOn, '2027-01-02'); assert.ok(a.lines.some((l) => l.includes('新しい月（2027-01）の月間目標：MV日報に入っている人2名／まだの人0名')));
  const was = JSON.stringify(M.targets), c = turnApi(); const b = await once(db, '2027-01-02T07:00', { api: c }); assert.deepEqual([b.wrote, c.calls.length, JSON.stringify(db.doc.master.targets)], [false, 0, was]);
});
test('月の境目：sales_target が空なら日別の計画の合計。どちらも無ければ入れない', async () => {
  const at = async (api) => { const db = mockStore(); await once(db, '2027-01-02T05:00', { api }); return db.doc.master.targets; };
  assert.equal((await at(turnApi(null)))['a1|2027-01'], 3);
  assert.ok(!('a1|2027-01' in await at(turnApi(null, { days: [day('2027-01-01', 1, 2)] }))));
});
test('月の境目：手で入れた1月の目標は上書きせず、前回の自動の値なら新しい値に変える', async () => {
  const s = state(); Object.assign(s.master, { targets: { 'a1|2027-01': 30, 'a2|2027-01': 8 }, mvSync: { targets: { 'a2|2027-01': 8 } } }); const db = mockStore(s);
  await once(db, '2027-01-02T05:00', { api: turnApi() }); assert.deepEqual([db.doc.master.targets['a1|2027-01'], db.doc.master.targets['a2|2027-01']], [30, 9]);
});
