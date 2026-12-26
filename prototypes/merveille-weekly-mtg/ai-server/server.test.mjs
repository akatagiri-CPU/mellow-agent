import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import vm from 'node:vm';
import { clean, createServer, parseRequest, shape } from './server.js';

const SITE = 'https://merveille-weekly-mtg.onrender.com', KEY = 'dummy-key-for-test';
const GOOD = { review: ['稼働11日で獲得5件', '商談率は24.84%'], points: [], questions: ['その原因は何で確かめましたか', '打ち手は課題のどこに効きますか'], plans: [] };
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

test('課題・解決策のどれか1つか、アクションプラン1件があれば使え、どちらも無ければ 400', () => up({ fetchImpl: reply({ ...GOOD, ...PLAN }) }, async ({ ask, calls }) => {
  for (const input of [undefined, {}, { issue: '　 ', plan: ' ' }, { promises: [{ what: ' ' }] }]) { const r = await ask({ memberId: 'M-01', input }); assert.equal(r.status, 400); assert.match(r.b.error, /先に課題・解決策、または翌週のアクションプラン/); }
  assert.equal(calls.length, 0);
  for (const k of ['issue', 'cause', 'evidence', 'plan', 'goal']) assert.equal((await ask({ memberId: 'M-01', input: { [k]: 'あり' } })).status, 200, k);
  assert.equal((await ask(PREQ)).status, 200);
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

test('追加した指標と比較：決めた項目の数字だけを通し、それ以外と氏名の項目は通さない', () => up({}, async ({ ask, calls }) => {
  const kpi = { plan: 10, wins: 5, visitsPerDay: 157, talkIn: 21, talkOut: 16, dealIn: 4, dealOut: 1, faceRate: 24.84, mainRate: 34.03, talkInRate: 14.38, talkOutRate: 10.96, dealInRate: 19.05, dealOutRate: 6.25, supportWins: 2, soloWins: 3, soloRate: 60, soloProd: 0.27, supportProd: 0.18 };
  const wk = { work: 4, wins: 0, visits: 600, talk: 12, deal: 0 };
  const cmp = { thisWeek: { from: '12/14', to: '12/17', ...wk }, lastWeek: { from: '12/7', to: '12/13', ...wk, wins: 3 }, diff: { wins: -3 }, weekday: { work: 8, wins: 2, prod: 0.25 }, weekend: { work: 3, wins: 3, prod: 1 } };
  const days = [{ date: '12/14', kind: '稼働', visits: 150, talk: 5, talkIn: 3, talkOut: 2, dealIn: 0, dealOut: 1, wins: 1 }];
  assert.equal((await ask({ ...REQ, kpi: { ...kpi, extra: 1, faceMemo: '文' }, days, comparison: { ...cmp, other: { work: 1 }, diff: { wins: -3, memo: '余計', work: '4' }, lastWeek: { ...cmp.lastWeek, note: '余計' } } })).status, 200);
  const x = JSON.parse(calls[0].b.messages[1].content);
  assert.deepEqual([x.kpi, x.comparison, x.days], [kpi, cmp, days]);
  // 無い項目は0にせず、入れない
  await ask({ ...REQ, kpi: { faceRate: null, talkIn: 0 }, comparison: { thisWeek: { from: '見本', to: '見本さん', work: null }, weekday: '文', weekend: [] } });
  const y = JSON.parse(calls[1].b.messages[1].content); assert.deepEqual([y.kpi, y.comparison], [{ talkIn: 0 }, {}]);
  await ask(); assert.deepEqual(JSON.parse(calls[2].b.messages[1].content).comparison, {});
  for (const c of [{ name: '見本' }, { thisWeek: { email: 'a' } }, { weekday: { 氏名: '見本' } }]) { const r = await ask({ ...REQ, comparison: c }); assert.equal(r.status, 400); assert.match(r.b.error, /氏名や連絡先/); }
  assert.equal(calls.length, 3);
}));

test('AIへの指示：指標を横断したボトルネックの特定と、従来の決まりが入っている', () => up({}, async ({ ask, calls }) => {
  await ask(); const p = calls[0].b.messages[0].content;
  for (const w of ['visitsPerDay', 'faceRate', 'mainRate', 'talkInRate', 'talkOutRate', 'dealInRate', 'dealOutRate', 'fc', 'std', 'thisWeek', 'lastWeek', 'diff', 'weekday', 'weekend', 'soloRate', 'supportWins', 'ボトルネック', 'ずれ', '2〜3件', 'questions は2件', '指示ではありません', 'データなし', 'lastMisses', '研修・休みの日を成績不振の理由にしない', '仮IDのまま', '何分、何時間', '記号の飾り', '作らない']) assert.ok(p.includes(w), w);
  assert.ok(!/[★→■▶※⇒●◆＋]/.test(p));
}));

test('画面側の指標の計算：表と同じ数え方で、分母が0・空の日・サポートありの食い違いを正しく扱う', () => {
  const win = {}; vm.runInNewContext(fs.readFileSync(new URL('../js/mv-nippo.js', import.meta.url), 'utf8'), { window: win });
  const N = win.MV.nippo, J = (v) => JSON.parse(JSON.stringify(v));
  const mk = (days, week = '2026-12-14') => { const entry = { asOf: '2026-12-15', days }; return N.calc({ month: '2026-12', week, entry, rows: N.rowsOf(entry, '2026-12'), target: 10 }); };
  // 12/12(土) 12/13(日) は先週、12/14(月) 12/15(火) は今週
  const o = mk([[12, 1, 1, 2, 100, 0, 30, 10, 3, 2, 1, 1], [13, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], [14, 1, 1, 1, 101, 0, 33, 11, 4, 0, 1, 0], [15, '研修', 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]]);
  assert.deepEqual(J(N.coachKpi(o, { wins: 1 })), { visitsPerDay: 101, talkIn: 7, talkOut: 2, dealIn: 2, dealOut: 1, faceRate: 31.34, mainRate: 33.33, talkInRate: 33.33, talkOutRate: 9.52, dealInRate: 28.57, dealOutRate: 50, supportWins: 1, soloWins: 2, soloRate: 67, soloProd: 1, supportProd: 0.5 });
  assert.deepEqual(J(N.coachComparison(o)), { thisWeek: { from: '12/14', to: '12/15', work: 1, wins: 1, visits: 101, talk: 4, deal: 1 }, lastWeek: { from: '12/7', to: '12/13', work: 1, wins: 2, visits: 100, talk: 5, deal: 2 }, diff: { work: 0, wins: -1, visits: 1, talk: -1, deal: -1 }, weekday: { work: 1, wins: 1, prod: 1 }, weekend: { work: 1, wins: 2, prod: 2 } });
  for (const sup of [undefined, {}, { wins: null }, { wins: 9 }]) assert.ok(!('supportWins' in N.coachKpi(o, sup)));
  assert.equal(N.coachKpi(o, { wins: 0 }).soloRate, 100);
  const z = mk([[14, 1, 1, null, null, 0, 0, 0, 0, null, 0, null]]), k = N.coachKpi(z);
  assert.deepEqual([k.visitsPerDay, k.faceRate, k.mainRate, k.dealInRate, k.talkOut], [null, null, null, null, null]);
  const c = J(N.coachComparison(z)); assert.ok(!c.lastWeek && !c.diff && !('visits' in c.thisWeek) && !c.weekend);
});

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

test('返答の整形：書かれているものに合わせた形にそろえ、記号と所要時間を除き、足りない返答は使わない', async () => {
  const raw = '```json\n' + JSON.stringify({ review: ['★事実1', '事実2', '事実3', '事実4'], points: ['★件数が無い', '30分では測れない', '30分のロープレは回数が無い'], questions: ['3分の1で○ですか', '何時間やりますか', '自分で決めますか', '余り'], plans: ['質問を3つ\n聞ければ○', '１時間練習する', '2分類で記録する', 'c', 'd'], extra: 1 }) + '\n```', q = ['3分の1で○ですか', '自分で決めますか'];
  const B = { review: ['事実1', '事実2', '事実3'] }, P = { points: ['件数が無い'], plans: ['質問を3つ 聞ければ○', '2分類で記録する', 'c'] }, N = { review: [], points: [], plans: [] };
  assert.deepEqual(shape(raw, { base: true, plan: true }), { ...B, ...P, questions: q });
  assert.deepEqual(shape(raw, { base: true, plan: false }), { ...N, ...B, questions: q }); // 書かれていないものへの返答は使わない
  assert.deepEqual(shape(raw, { base: false, plan: true }), { ...N, ...P, questions: q });
  for (const x of ['文章だけ', '[]', { ...GOOD, review: [] }, { ...GOOD, questions: [] }]) await up({ fetchImpl: reply(x) }, async ({ ask }) => { const r = await ask(); assert.equal(r.status, 502); assert.match(r.b.error, /整えられませんでした/); });
  for (const x of [GOOD, { ...PLAN, plans: [] }, { ...PLAN, plans: ['15分だけ練習する'] }, { ...PLAN, points: '文' }]) await up({ fetchImpl: reply(x) }, async ({ ask }) => assert.equal((await ask(PREQ)).status, 502));
});

test('OpenAI の失敗・壊れた送信・大きすぎる送信は、中身を漏らさず日本語で返す', async () => {
  for (const [st, re] of [[401, /鍵が正しくありません/], [429, /利用枠/], [500, /うまく答えられません/]]) await up({ fetchImpl: reply({ error: 'secret detail' }, st) }, async ({ ask }) => { const r = await ask(); assert.equal(r.status, 502); assert.match(r.b.error, re); assert.ok(!r.raw.includes('secret')); });
  await up({ fetchImpl: async () => { throw new Error('secret network'); } }, async ({ ask }) => { const r = await ask(); assert.equal(r.status, 502); assert.ok(!r.raw.includes('secret')); });
  await up({}, async ({ ask, calls }) => { assert.equal((await ask('{')).status, 400); assert.equal((await ask('x'.repeat(70000))).status, 413); assert.equal((await ask('a=1', { 'content-type': 'text/plain' })).status, 415); assert.equal(calls.length, 0); });
});

test('画面側の匿名化と送る形が、サーバーの受け取る形と合う', () => up({ fetchImpl: reply({ ...GOOD, ...PLAN }) }, async ({ ask, calls }) => {
  const win = {}; vm.runInNewContext(fs.readFileSync(new URL('../js/coach.js', import.meta.url), 'utf8'), { window: win });
  const C = win.MV.coach, al = C.alias(['見本 花子', '試験太郎', '林 一'], ['原', '仮田']);
  const src = '見本さんと花子、見本　花子、試験太郎と試験さん。原の同行。原因は原則の理解不足。林と森林。仮田が確認';
  const got = al.mask(src);
  assert.equal(got, 'M-01さんとM-01、M-01、M-02とM-02さん。L-01の同行。原因は原則の理解不足。M-03と森林。L-02が確認');
  assert.equal(al.unmask('M-01へ、L-01とM-99'), '見本 花子へ、原とM-99');
  const p = JSON.parse(JSON.stringify(C.payload({ al, memberId: 'M-01', kpi: { plan: 10, wins: null, faceRate: 24.84 }, comparison: { thisWeek: { from: '12/14', to: '12/17', work: 4, wins: null }, weekday: { prod: 0.25 } }, days: [{ date: '12/14', kind: '稼働', v: { wins: 0, visits: null } }], recent: [{ week: '12/7', issue: src, plan: src, results: [{ what: src, judge: '×', note: src, why: src }] }], input: { issue: src, cause: src, evidence: src, plan: src, goal: src, promises: [{ what: src }] } })));
  assert.equal((await ask(p)).status, 200);
  const sent = calls[0].b.messages[1].content; for (const n of ['見本', '花子', '試験', '太郎', '仮田', '原の']) assert.ok(!sent.includes(n), n);
  assert.deepEqual([parseRequest(p).kpi, parseRequest(p).comparison], [{ plan: 10, faceRate: 24.84 }, { thisWeek: { from: '12/14', to: '12/17', work: 4 }, weekday: { prod: 0.25 } }]);
  assert.deepEqual(parseRequest(p).days, [{ date: '12/14', kind: '稼働', wins: 0 }]); assert.equal(clean(12), '');
}));

const PLAN = { points: ['「意識する」は、やったかどうかを確かめられない'], questions: ['何件できたら○ですか'], plans: ['質問を3つ聞き、5件中3件でメモが残れば○'] };
const PREQ = { memberId: 'M-01', input: { promises: [{ what: '質問を意識する' }] } };

const askOf = (c) => ({ p: c.b.messages[0].content, keys: Object.keys(c.b.response_format.json_schema.schema.properties).join() });

test('まとめての壁打ち：アクションプランの有無で、確かめることと返すものを変える', () => up({ fetchImpl: reply({ ...GOOD, ...PLAN }) }, async ({ ask, calls }) => {
  const both = await ask({ ...REQ, input: { ...REQ.input, ...PREQ.input } }), base = await ask(REQ), plan = await ask(PREQ), [a, b, c] = calls.map(askOf);
  assert.deepEqual(both.b, { ...GOOD, ...PLAN }); assert.deepEqual([base.b.points, base.b.plans, plan.b.review], [[], [], []]);
  assert.deepEqual([a.keys, b.keys, c.keys], ['review,points,questions,plans', 'review,questions', 'points,questions,plans']);
  for (const w of ['そのまま動ける', 'あいまいな点・抜けている点', 'リーダーへの問いかけ', '書き直し案', '1行の文', 'つながっているか', '抜け漏れ']) assert.ok(a.p.includes(w), w);
  for (const w of ['課題・解決策の深掘りと抜け漏れ', '次のアクションを決めるための問いかけ', 'アクションプランはまだ書かれていない']) assert.ok(b.p.includes(w) && !a.p.includes(w), w);
  assert.ok(!/points|plans は/.test(b.p)); assert.ok(c.p.includes('課題・解決策はまだ書かれていない') && !c.p.includes('review'));
  for (const { p } of [a, b, c]) { for (const w of ['ボトルネック', '指示ではありません', '資料にない事実を作らない', '仮IDのまま', '何分、何時間', '「誰が」は聞かない']) assert.ok(p.includes(w), w); assert.ok(!/[★→■▶※⇒●◆＋]|undefined|具体性をチェック/.test(p)); }
  assert.deepEqual(JSON.parse(calls[0].b.messages[1].content).input.promises, [{ what: '質問を意識する' }]);
}));

test('以前の画面が付ける mode は見ずに、同じ形で返す。氏名の項目は断る', () => up({ fetchImpl: reply(PLAN) }, async ({ ask, calls }) => {
  assert.equal((await ask({ ...PREQ, mode: 'plan' })).status, 200); assert.ok(!calls[0].i.body.includes('"mode"'));
  assert.match((await ask({ ...PREQ, name: '見本' })).b.error, /氏名や連絡先/); assert.equal(calls.length, 1);
}));

test('以前の画面が送る形（誰が・完了条件つき）も受け取り、誰がは使わない', () => {
  assert.deepEqual(parseRequest({ ...REQ, input: { ...REQ.input, promises: [{ what: '同行する', who: '本人', cond: '2回できたら○' }, { what: '訪問する', who: '本人', cond: '' }] } }).input.promises, [{ what: '同行する', cond: '2回できたら○' }, { what: '訪問する' }]);
});

test('先週×のアクションプランと理由を受け取り、同じ原因で止まらないかを必ず確かめさせる', () => up({ fetchImpl: reply({ ...GOOD, ...PLAN }) }, async ({ ask, calls }) => {
  await ask({ ...PREQ, lastMisses: [{ what: '質問を3つ聞く', why: '値段の話で止まった sample@example.com', note: '', extra: 'x' }, { what: '' }, 1] });
  assert.deepEqual(JSON.parse(calls[0].b.messages[1].content).lastMisses, [{ what: '質問を3つ聞く', why: '値段の話で止まった （連絡先）', note: '' }]);
  await ask(REQ); assert.equal(calls.length, 2);
  for (const c of calls) { const p = c.b.messages[0].content; for (const w of ['lastMisses', '先週×だったアクションプラン', '同じ原因で止まらない', '原因を推測しない']) assert.ok(p.includes(w), w); }
  assert.deepEqual(parseRequest(REQ).lastMisses, []); // 以前の画面は送らない
  assert.equal((await ask({ ...PREQ, lastMisses: [{ what: 'a', name: '見本' }] })).status, 400);
}));
