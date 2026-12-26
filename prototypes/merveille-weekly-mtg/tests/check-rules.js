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
const w = (col, id, o, time = true) => ({ update: { name: `${DB}/documents/${col}/${id}`, fields: Object.fromEntries(Object.entries(o).map(([k, v]) => [k, val(v)])) }, ...(time ? { updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }] } : {}) });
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
  t('管理者も作れる（具体性チェックの種類も可）', await commit(OWNER, [w(L, 'alog00000002', log(OWNER, { kind: 'plan' })), w(F, 'alog00000002', bef(OWNER, { kind: 'plan' }))]));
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
  console.log(`結果：OK ${ok} / NG ${ng}`); process.exit(ng ? 1 : 0);
})();
