import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import vm from 'node:vm';
import { clean, createServer, parseRequest, shape } from './server.js';

const SITE = 'https://merveille-weekly-mtg.onrender.com', KEY = 'dummy-key-for-test';
const GOOD = { facts: ['稼働11日で獲得5件', '商談率は24.84%'], questions: ['その原因は何で確かめましたか', '打ち手は課題のどこに効きますか'], options: [{ action: '最初の質問を3つ決める', aim: '困りごとを先に聞く', verify: '同行5件中3件で聞き切れたら○' }, { action: '録音を2件聞く', aim: '詰まる場面を特定する', verify: '場面を1つ書き出せたら○' }] };
const REQ = { memberId: 'M-01', kpi: { plan: 10, wins: 5 }, input: { issue: '商談で止まる', plan: '質問を3つ決める' } };
const reply = (o = GOOD, status = 200) => async () => ({ ok: status < 400, status, json: async () => ({ choices: [{ message: { content: typeof o === 'string' ? o : JSON.stringify(o) } }] }) });

async function up(opt, fn) {
  const calls = [], f = opt.fetchImpl || reply();
  const sv = createServer({ env: { OPENAI_API_KEY: KEY, ...opt.env }, now: opt.now, fetchImpl: async (u, i) => { calls.push({ u, i, b: JSON.parse(i.body) }); return f(u, i); } });
  await new Promise((r) => sv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${sv.address().port}`;
  // fetch では Origin を自由に付けられないので、http で送る
  const call = (method, path, body, headers = {}) => new Promise((ok, ng) => {
    const q = http.request(base + path, { method, headers: { origin: SITE, ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers } }, (r) => { let s = ''; r.on('data', (d) => (s += d)); r.on('end', () => ok({ status: r.statusCode, h: r.headers, b: s ? JSON.parse(s) : null, raw: s })); });
    q.on('error', ng); if (body !== undefined) q.write(typeof body === 'string' ? body : JSON.stringify(body)); q.end();
  });
  try { await fn({ calls, call, ask: (b = REQ, h) => call('POST', '/api/ai-coach', b, h) }); } finally { sv.closeAllConnections(); await new Promise((r) => sv.close(r)); }
}

test('healthz は 200 で { ok: true } を返す', () => up({ env: { OPENAI_API_KEY: '' } }, async ({ call }) => {
  const r = await call('GET', '/healthz', undefined, { origin: '' });
  assert.equal(r.status, 200); assert.match(r.h['content-type'], /application\/json/); assert.deepEqual(r.b, { ok: true });
  assert.equal((await call('GET', '/other')).status, 404); assert.equal((await call('GET', '/api/ai-coach')).status, 405);
}));

test('CORS：初期設定ではアプリと手元の開発だけ、ALLOWED_ORIGIN を入れるとそこだけ許す', async () => {
  await up({}, async ({ call, ask, calls }) => {
    const p = await call('OPTIONS', '/api/ai-coach'); assert.equal(p.status, 204); assert.equal(p.h['access-control-allow-origin'], SITE); assert.match(p.h['access-control-allow-methods'], /POST/); assert.equal(p.h['access-control-allow-headers'], 'content-type');
    assert.equal((await ask(REQ, { origin: 'http://localhost:8080' })).h['access-control-allow-origin'], 'http://localhost:8080');
    const n = calls.length;
    for (const o of ['https://evil.example', 'http://localhost.evil.example', SITE + '.evil.example', '']) { const r = await ask(REQ, { origin: o }); assert.equal(r.status, 403, o); assert.equal(r.h['access-control-allow-origin'], undefined); }
    assert.equal(calls.length, n);
  });
  await up({ env: { ALLOWED_ORIGIN: 'https://a.example, https://b.example/' } }, async ({ ask }) => {
    assert.deepEqual([(await ask(REQ, { origin: 'https://a.example' })).status, (await ask(REQ, { origin: 'https://b.example' })).status, (await ask()).status], [200, 200, 403]);
  });
});

test('OpenAI には store:false と決めたモデルで送り、鍵は返答に出さない', async () => {
  await up({}, async ({ ask, calls }) => {
    const r = await ask(); assert.equal(r.status, 200); assert.deepEqual(r.b, GOOD);
    assert.equal(calls[0].u, 'https://api.openai.com/v1/chat/completions'); assert.equal(calls[0].i.headers.authorization, `Bearer ${KEY}`);
    assert.equal(calls[0].b.store, false); assert.equal(calls[0].b.model, 'gpt-4o-mini'); assert.equal(calls[0].b.response_format.type, 'json_schema'); assert.ok(!r.raw.includes(KEY));
  });
  await up({ env: { OPENAI_MODEL: 'other-model' } }, async ({ ask, calls }) => { await ask(); assert.equal(calls[0].b.model, 'other-model'); });
});

test('鍵が無いときは日本語のエラーで、OpenAI には送らない', () => up({ env: { OPENAI_API_KEY: ' ' } }, async ({ ask, calls }) => {
  const r = await ask(); assert.equal(r.status, 503); assert.match(r.b.error, /AIの設定がまだ済んでいません/); assert.equal(calls.length, 0);
}));

test('課題と、打ち手か約束が無ければ 400', () => up({}, async ({ ask, calls }) => {
  for (const input of [undefined, {}, { issue: '課題だけ' }, { plan: '打ち手だけ' }, { issue: '　 ', plan: 'あり' }, { issue: 'あり', plan: ' ', promises: [{ what: ' ' }] }]) { const r = await ask({ memberId: 'M-01', input }); assert.equal(r.status, 400); assert.match(r.b.error, /先に課題と打ち手/); }
  assert.equal(calls.length, 0);
  assert.equal((await ask({ memberId: 'M-01', input: { issue: 'あり', promises: [{ what: '約束' }] } })).status, 200);
}));

test('匿名化：氏名や連絡先の項目、仮IDでない番号は断り、決めていない項目は送らない', () => up({}, async ({ ask, calls }) => {
  for (const x of [{ name: '見本' }, { 氏名: '見本' }, { kpi: { email: 'a' } }, { recent: [{ results: [{ fullName: '見本' }] }] }]) { const r = await ask({ ...REQ, ...x }); assert.equal(r.status, 400); assert.match(r.b.error, /氏名や連絡先/); }
  for (const memberId of [undefined, '見本 太郎', 'M-1', 'M-01 見本', 12]) assert.equal((await ask({ ...REQ, memberId })).status, 400);
  assert.equal(calls.length, 0);
  await ask({ ...REQ, memo: '秘密のメモ', kpi: { plan: 10, secret: 1, wins: '見本' }, days: [{ date: '12/14', kind: '研修', note: '余計な文', wins: 0 }], input: { ...REQ.input, plan: 'sample@example.com と 090-0000-0000 に連絡' } });
  const sent = calls[0].i.body, x = JSON.parse(calls[0].b.messages[1].content);
  for (const w of ['秘密のメモ', 'secret', '余計な文', 'sample@example.com', '090-0000-0000']) assert.ok(!sent.includes(w), w);
  assert.deepEqual([x.memberId, x.kpi, x.days, x.input.plan], ['M-01', { plan: 10 }, [{ date: '12/14', kind: '研修', wins: 0 }], '（連絡先） と （連絡先） に連絡']);
}));

test('月間上限：上限で止まり、日本の月が変わると数え直す。初期値は300回', async () => {
  let t = new Date('2026-12-31T14:59:00Z');
  await up({ env: { MONTHLY_LIMIT: '2' }, now: () => t }, async ({ ask, calls }) => {
    const st = []; for (let i = 0; i < 3; i++) st.push(await ask()); assert.deepEqual(st.map((r) => r.status), [200, 200, 429]); assert.match(st[2].b.error, /上限の2回/); assert.equal(calls.length, 2);
    await ask({ memberId: 'M-01' }); t = new Date('2026-12-31T15:00:00Z'); assert.equal((await ask()).status, 200);
  });
  await up({ env: { MONTHLY_LIMIT: '1' } }, async ({ ask }) => { assert.deepEqual((await Promise.all([ask(), ask(), ask()])).map((r) => r.status).sort(), [200, 429, 429]); }); // 同時に押しても超えない
  await up({ env: { MONTHLY_LIMIT: '0' } }, async ({ ask }) => assert.equal((await ask()).status, 429));
  await up({}, async ({ ask }) => { for (let i = 0; i < 300; i++) assert.equal((await ask()).status, 200); assert.equal((await ask()).status, 429); });
});

test('返答の整形：3段の形にそろえ、記号を取り、足りない返答は使わない', async () => {
  const s = shape('```json\n' + JSON.stringify({ facts: ['★事実1', '事実2', '事実3', '事実4'], questions: ['問1', '問2', '問3'], options: [...GOOD.options, { action: '不足' }], extra: 1 }) + '\n```');
  assert.deepEqual(s, { facts: ['事実1', '事実2', '事実3'], questions: ['問1', '問2'], options: GOOD.options });
  for (const x of ['文章だけ', '[]', { ...GOOD, facts: ['1件'] }, { ...GOOD, questions: ['1件'] }, { ...GOOD, options: [GOOD.options[0]] }]) await up({ fetchImpl: reply(x) }, async ({ ask }) => { const r = await ask(); assert.equal(r.status, 502); assert.match(r.b.error, /整えられませんでした/); });
});

test('OpenAI の失敗・壊れた送信・大きすぎる送信は、中身を漏らさず日本語で返す', async () => {
  for (const [st, re] of [[401, /鍵が正しくありません/], [429, /利用枠/], [500, /うまく答えられません/]]) await up({ fetchImpl: reply({ error: 'secret detail' }, st) }, async ({ ask }) => { const r = await ask(); assert.equal(r.status, 502); assert.match(r.b.error, re); assert.ok(!r.raw.includes('secret')); });
  await up({ fetchImpl: async () => { throw new Error('secret network'); } }, async ({ ask }) => { const r = await ask(); assert.equal(r.status, 502); assert.ok(!r.raw.includes('secret')); });
  await up({}, async ({ ask, calls }) => { assert.equal((await ask('{')).status, 400); assert.equal((await ask('x'.repeat(70000))).status, 413); assert.equal((await ask('a=1', { 'content-type': 'text/plain' })).status, 415); assert.equal(calls.length, 0); });
});

test('画面側の匿名化と送る形が、サーバーの受け取る形と合う', () => up({}, async ({ ask, calls }) => {
  const win = {}; vm.runInNewContext(fs.readFileSync(new URL('../js/coach.js', import.meta.url), 'utf8'), { window: win });
  const C = win.MV.coach, al = C.alias(['見本 花子', '試験太郎', '林 一'], ['原', '仮田']);
  const src = '見本さんと花子、見本　花子、試験太郎と試験さん。原の同行。原因は原則の理解不足。林と森林。仮田が確認';
  const got = al.mask(src);
  assert.equal(got, 'M-01さんとM-01、M-01、M-02とM-02さん。L-01の同行。原因は原則の理解不足。M-03と森林。L-02が確認');
  assert.equal(al.unmask('M-01へ、L-01とM-99'), '見本 花子へ、原とM-99');
  const p = JSON.parse(JSON.stringify(C.payload({ al, memberId: 'M-01', kpi: { plan: 10, wins: null }, days: [{ date: '12/14', kind: '稼働', v: { wins: 0, visits: null } }], recent: [{ week: '12/7', issue: src, plan: src, results: [{ what: src, judge: '×', note: src, why: src }] }], input: { issue: src, cause: src, evidence: src, plan: src, goal: src, promises: [{ what: src, who: '本人', due: '12/18', cond: src }] } })));
  assert.equal((await ask(p)).status, 200);
  const sent = calls[0].b.messages[1].content; for (const n of ['見本', '花子', '試験', '太郎', '仮田', '原の']) assert.ok(!sent.includes(n), n);
  assert.deepEqual(parseRequest(p).days, [{ date: '12/14', kind: '稼働', wins: 0 }]); assert.equal(clean(12), '');
}));
