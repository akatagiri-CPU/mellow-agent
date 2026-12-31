/*
 * firestore.rules を、Firebase が配っている Firestore エミュレーターで確かめる（本番の Firebase にはつながない）。
 * 使い方：エミュレーターを起動してから
 *   FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 node tests/check-rules.js
 */
const fs = require('fs'), path = require('path');
const HOST = process.env.FIRESTORE_EMULATOR_HOST;
if (!HOST) { console.log('FIRESTORE_EMULATOR_HOST が無いため、ルールの確認は行いません'); process.exit(0); }
const P = 'demo-weekly', DB = `projects/${P}/databases/(default)`, B = `http://${HOST}`;
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const OWNER = 'akatagiri@mellow-jp.biz', HARA = 'hara@example.com', OUT = 'other@example.com';
const tok = (em, v = true) => (em === 'admin' ? 'owner' : `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ sub: em, user_id: em, email: em, email_verified: v, aud: P, iss: `https://securetoken.google.com/${P}`, iat: 1, exp: 9999999999 })}.`);
const val = (v) => (typeof v === 'string' ? { stringValue: v } : Number.isInteger(v) ? { integerValue: String(v) } : { booleanValue: v });
const call = (as, url, body, method = 'POST', v) => fetch(`${B}/v1/${url}`, { method, headers: { 'content-type': 'application/json', ...(as ? { authorization: `Bearer ${tok(as, v)}` } : {}) }, body: body && JSON.stringify(body) });
const w = (col, id, o, time = true) => ({ update: { name: `${DB}/documents/${col}/${id}`, fields: Object.fromEntries(Object.entries(o).map(([k, v]) => [k, val(v)])) }, ...(time ? { updateTransforms: [{ fieldPath: time === true ? 'createdAt' : time, setToServerValue: 'REQUEST_TIME' }] } : {}) });
const commit = async (as, writes, v) => (await call(as, `${DB}/documents:commit`, { writes }, 'POST', v)).status === 200;
const get = async (as, col, id) => (await call(as, `${DB}/documents/${col}/${id}`, null, 'GET')).status === 200;
const list = async (as, col) => (await call(as, `${DB}/documents:runQuery`, { structuredQuery: { from: [{ collectionId: col }], where: { compositeFilter: { op: 'AND', filters: [['traineeId', 't22'], ['week', '2026-12-14']].map(([f, x]) => ({ fieldFilter: { field: { fieldPath: f }, op: 'EQUAL', value: val(x) } })) } } } })).status === 200;
const del = async (as, col, id) => (await call(as, `${DB}/documents/${col}/${id}`, null, 'DELETE')).status === 200;
let ok = 0, ng = 0; const t = (n, v) => { if (v) ok++; else ng++; console.log(`${v ? 'OK' : 'NG'} ${n}`); };

(async () => {
  const r = await fetch(`${B}/emulator/v1/projects/${P}:securityRules`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ rules: { files: [{ name: 'firestore.rules', content: fs.readFileSync(path.join(__dirname, '..', 'firestore.rules'), 'utf8') }] } }) });
  if (!r.ok) { console.log('NG ルールを読み込めない', await r.text()); process.exit(1); }
  await fetch(`${B}/emulator/v1/${DB}/documents`, { method: 'DELETE' });
  await commit('admin', [w('invites', HARA, { email: HARA }, false)]);
  const L = 'aiCoachLogs', F = 'aiBeforeLogs';
  const base = (em, o = {}) => ({ kind: 'coach', traineeId: 't22', week: '2026-12-14', gen: '', at: '2026-12-26T10:00', by: '原', byEmail: em, ...o });
  const log = (em, o) => base(em, { res: '{"facts":[]}', ...o }), bef = (em, o) => base(em, { before: '{"issue":"x"}', ...o });
  let n = 0; const id = () => `atest${String(++n).padStart(6, '0')}`;
  t('招待メンバーは、返答と直前の入力を同時に作れる', await commit(HARA, [w(L, 'alog00000001', log(HARA)), w(F, 'alog00000001', bef(HARA))]));
  t('管理者も作れる（プランの壁打ちの種類も可）', await commit(OWNER, [w(L, 'alog00000002', log(OWNER, { kind: 'plan' })), w(F, 'alog00000002', bef(OWNER, { kind: 'plan' }))]));
  t('招待メンバーは返答を読める（1件・一覧）', await get(HARA, L, 'alog00000001') && await list(HARA, L));
  t('招待メンバーは、自分が作った分でも直前の入力を読めない（1件・一覧）', !(await get(HARA, F, 'alog00000001')) && !(await list(HARA, F)));
  t('管理者は直前の入力を読める（1件・一覧）', await get(OWNER, F, 'alog00000001') && await list(OWNER, F));
  for (const as of [OUT, '']) t(`${as ? '招待していない人' : 'ログインしていない人'}は、読むことも作ることもできない`, !(await get(as, L, 'alog00000001')) && !(await list(as, L)) && !(await get(as, F, 'alog00000001')) && !(await commit(as, [w(L, id(), log(as || HARA))])) && !(await commit(as, [w(F, id(), bef(as || HARA))])));
  t('メールアドレスが未確認の管理者名義では使えない', !(await commit(OWNER, [w(L, id(), log(OWNER))], false)));
  t('作ったあとの書き換えは、管理者でもできない', !(await commit(OWNER, [w(L, 'alog00000001', log(OWNER))])) && !(await commit(OWNER, [w(F, 'alog00000001', bef(OWNER))])) && !(await commit(HARA, [w(L, 'alog00000001', log(HARA))])));
  const no = async (name, o, time) => t(`${name}は断る`, !(await commit(HARA, [w(L, id(), log(HARA, o), time)])) && !(await commit(HARA, [w(F, id(), bef(HARA, o), time)])));
  await no('他人の名義', { byEmail: OWNER }); await no('決めていない項目', { extra: 'x' }); await no('決めていない種類', { kind: 'other' });
  await no('空の人', { traineeId: '' }); await no('週の形の違い', { week: '12/14' }); await no('日時の形の違い', { at: 'x' }); await no('長すぎる名前', { by: 'あ'.repeat(61) }); await no('文字でない値', { gen: 1 }); await no('保存日時の欠け', {}, false);
  t('返答の側に直前の入力を混ぜられない', !(await commit(HARA, [w(L, id(), log(HARA, { before: '{}' }))])));
  t('大きさの上限（返答6万文字・直前の入力20万文字）を守る', await commit(HARA, [w(L, id(), log(HARA, { res: 'あ'.repeat(60000) }))]) && !(await commit(HARA, [w(L, id(), log(HARA, { res: 'a'.repeat(60001) }))])) && await commit(HARA, [w(F, id(), bef(HARA, { before: 'あ'.repeat(200000) }))]) && !(await commit(HARA, [w(F, id(), bef(HARA, { before: 'a'.repeat(200001) }))])));
  t('招待メンバーは消せない', !(await del(HARA, L, 'alog00000001')) && !(await del(HARA, F, 'alog00000001')));
  t('管理者は消せる', await del(OWNER, L, 'alog00000001') && await del(OWNER, F, 'alog00000001'));
  t('ほかの場所は今までどおり使えない・使える', !(await get(HARA, 'other', 'x')) && !(await list(HARA, 'invites')) && (await call(HARA, `${DB}/documents/appState/main`, null, 'GET')).status === 404);
  // 権限：管理者（role: admin）とリーダー。role の無い招待（HARA）はリーダー
  const I = 'invites', ADM = 'sub@example.com', LEAD = 'lead@example.com', STATE = `${DB}/documents/appState/main`;
  const inv = (em, by, o = {}) => w(I, em, { email: em, name: '見本', role: 'leader', invitedBy: by, ...o }, 'invitedAt');
  const upd = (as, em, o) => commit(as, [{ ...w(I, em, o, false), updateMask: { fieldPaths: Object.keys(o) } }]), raw = async (as, m, u) => (await call(as, u, null, m)).status === 200;
  const lst = async (as) => raw(as, 'GET', `${DB}/documents/${I}`);
  t('最初の管理者は、管理者とリーダーを招待できる', await commit(OWNER, [inv(ADM, OWNER, { role: 'admin' })]) && await commit(OWNER, [inv(LEAD, OWNER)]));
  t('追加した管理者も、一覧を読み、招待し、外せる', await lst(ADM) && await get(ADM, I, HARA) && await commit(ADM, [inv(OUT, ADM)]) && await del(ADM, I, OUT));
  for (const [as, n] of [[LEAD, 'リーダー'], [HARA, 'role の無い以前の招待'], [OUT, '招待していない人']]) t(`${n}は、一覧の閲覧・招待・権限の変更・削除ができない（自分を管理者にもできない）`, !(await lst(as)) && !(await get(as, I, ADM)) && !(await commit(as, [inv('x@example.com', as)])) && !(await commit(as, [inv(as, as, { role: 'admin' })])) && !(await upd(as, as, { role: 'admin' })) && !(await upd(as, ADM, { role: 'leader' })) && !(await del(as, I, ADM)) && !(await del(as, I, as)));
  t('リーダーは、自分の招待だけ読める', await get(LEAD, I, LEAD) && await get(HARA, I, HARA));
  t('招待の形の違い（権限なし・決めていない権限・余計な項目・他人の名義・大文字）は断る', !(await commit(OWNER, [w(I, OUT, { email: OUT, name: '', invitedBy: OWNER }, 'invitedAt')])) && !(await commit(OWNER, [inv(OUT, OWNER, { role: 'owner' })])) && !(await commit(OWNER, [inv(OUT, OWNER, { x: 'y' })])) && !(await commit(OWNER, [inv(OUT, ADM)])) && !(await commit(OWNER, [inv('Big@example.com', OWNER)])));
  t('権限を切り替えられる（role の無い以前の招待も）', await upd(OWNER, LEAD, { role: 'admin' }) && await upd(ADM, LEAD, { role: 'leader' }) && await upd(ADM, HARA, { role: 'admin' }) && await lst(HARA) && await upd(ADM, HARA, { role: 'leader' }) && !(await lst(HARA)));
  t('権限と名前のほかは変えられず、決めていない権限にもできない', !(await upd(OWNER, LEAD, { role: 'leader', invitedBy: ADM })) && !(await upd(OWNER, LEAD, { email: OUT })) && !(await upd(OWNER, LEAD, { role: 'other' })) && await upd(OWNER, LEAD, { name: '変えた名前' }));
  t('自分をリーダーに変えることも、自分を外すこともできない', !(await upd(ADM, ADM, { role: 'leader' })) && !(await del(ADM, I, ADM)));
  t('最初の管理者は、招待の一覧に入れることも、外すこともできない', !(await commit(ADM, [inv(OWNER, ADM)])) && !(await commit(OWNER, [inv(OWNER, OWNER, { role: 'admin' })])) && !(await del(ADM, I, OWNER)) && !(await del(OWNER, I, OWNER)));
  await commit(LEAD, [w(L, 'alog00000009', log(LEAD)), w(F, 'alog00000009', bef(LEAD))]);
  t('追加した管理者は壁打ち前の入力を読め、リーダーは読めず、消せない', await get(ADM, F, 'alog00000009') && await list(ADM, F) && await get(LEAD, L, 'alog00000009') && !(await get(LEAD, F, 'alog00000009')) && !(await list(LEAD, F)) && !(await del(LEAD, L, 'alog00000009')) && !(await del(LEAD, F, 'alog00000009')));
  t('追加した管理者は、壁打ちの履歴を消せる', await del(ADM, L, 'alog00000009') && await del(ADM, F, 'alog00000009'));
  // リーダー教育分析：管理者だけが読み書きできる
  const Z = 'leaderAnalysis', ZID = 'ai_t21_2026-12', an = (em, o = {}) => ({ kind: 'ai', leaderId: 't21', month: '2026-12', gen: '', label: '部下が伸びている', body: '{}', at: '2026-12-31T10:00', by: '見本', byEmail: em, ...o }), aw = (as, o, i = ZID, time = 'updatedAt') => commit(as, [w(Z, i, an(as, o), time)]);
  t('教育分析：最初の管理者と追加した管理者は、作る、書き直す、読むができる', await aw(OWNER) && await aw(ADM, { body: '{"x":1}' }) && await aw(ADM, { kind: 'memo', body: '見本のメモ', label: '' }, 'memo_t21_2026-12') && await get(OWNER, Z, ZID) && await list(ADM, Z));
  for (const [as, n] of [[LEAD, 'リーダー'], [HARA, 'role の無い以前の招待'], ['x@example.com', '招待していない人'], ['', 'ログインしていない人']]) t(`教育分析：${n}は、読めず、書けず、消せない`, !(await get(as, Z, ZID)) && !(await list(as, Z)) && !(await commit(as, [w(Z, ZID, an(as || OWNER), 'updatedAt')])) && !(await commit(as, [w(Z, 'ai_t22_2026-12', an(as || OWNER, { leaderId: 't22' }), 'updatedAt')])) && !(await del(as, Z, ZID)));
  t('教育分析：形の違うものは断る（余計な項目、種類、番号の食い違い、月、他人の名義、保存日時の欠け）', !(await aw(OWNER, { extra: 'x' })) && !(await aw(OWNER, { kind: 'other' }, 'other_t21_2026-12')) && !(await aw(OWNER, {}, 'ai_t22_2026-12')) && !(await aw(OWNER, { month: '12月' }, 'ai_t21_12月')) && !(await aw(OWNER, { byEmail: ADM })) && !(await aw(OWNER, {}, ZID, false)));
  t('教育分析：大きさの上限（所見2万文字、メモ2千文字、ラベル40文字）を守る', await aw(OWNER, { body: 'あ'.repeat(20000) }) && !(await aw(OWNER, { body: 'a'.repeat(20001) })) && !(await aw(OWNER, { kind: 'memo', body: 'a'.repeat(2001) }, 'memo_t21_2026-12')) && !(await aw(OWNER, { label: 'a'.repeat(41) })));
  t('教育分析：管理者は消せる', await del(ADM, Z, ZID) && await del(OWNER, Z, 'memo_t21_2026-12'));
  const state = (as, data) => commit(as, [w('appState', 'main', { data, v: 2, updatedBy: as }, 'updatedAt')]), big = JSON.stringify({ x: 'a'.repeat(30000) });
  t('リーダーと追加した管理者は面談の記録を保存できるが、全消去と初期化はできない', await state(LEAD, big) && await state(HARA, big + ' ') && !(await state(LEAD, '{}')) && !(await state(LEAD, '{"blank":true}' + big)) && await state(ADM, big) && !(await state(ADM, '{}')) && !(await state(ADM, '{"blank":true}')) && !(await state(ADM, '{"blank":true}' + big)) && await raw(LEAD, 'GET', STATE));
  t('最初の管理者だけが、全消去と初期化をできる', await state(OWNER, '{"blank":true}') && !(await state(ADM, '{}')) && await state(OWNER, '{}'));
  t('外された管理者は、すぐに使えなくなる', await del(OWNER, I, ADM) && !(await lst(ADM)) && !(await raw(ADM, 'GET', STATE)));
  console.log(`結果：OK ${ok} / NG ${ng}`); process.exit(ng ? 1 : 0);
})();
