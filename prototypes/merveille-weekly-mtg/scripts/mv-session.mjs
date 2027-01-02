/*
 * MV日報のログインを、毎回の集計で更新して保つ。
 *
 * MV日報は Supabase のログイン（Google かメールのリンク）で、パスワードは無い。Cookie の中には、1時間ほどで切れる
 * アクセストークンと、使うたびに新しくなる更新用トークンが入っている。固定の Cookie を使い続けると更新用トークンが
 * 古くなって切れるため、ここで更新し、新しいログインを Firestore の syncPrivate/mvNippoSession に暗号化して置く。
 *  - 置き場所は firestore.rules に書いていないので、画面からはだれも読み書きできない。集計用のサービスアカウントだけが使う
 *  - 暗号の鍵は、登録してある MV_NIPPO_COOKIE から作る。Cookie を入れ替えると前の保存は読めなくなり、新しい Cookie から始まる
 *  - トークンと Cookie は、ログにもエラー文にも出さない
 */
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import { API, SyncError } from './sync-mv-nippo.mjs';

const CHUNK = 3180; // @supabase/ssr が Cookie を分ける長さ
const FRESH_MS = 20 * 60000; // 残りがこれより短ければ、集計の途中で切れないように先に更新する
const TRIAL_MS = 5 * 60000; // 試し実行で、保存済みのログインを借りるのに必要な残り時間
const LOCK_MS = 60000; // 2つの自動実行が同時に更新しないための印の長さ
const isObj = (o) => !!o && typeof o === 'object' && !Array.isArray(o);
const json = (t) => { try { return JSON.parse(t); } catch { return null; } };
const valid = (s) => isObj(s) && typeof s.access_token === 'string' && !!s.access_token && typeof s.refresh_token === 'string' && !!s.refresh_token;

/** Cookie から Supabase のログインを取り出す。形が違えば null（そのときは今までどおり固定の Cookie として使う） */
export function parseCookie(cookie) {
  const all = String(cookie ?? '').trim().replace(/^cookie:\s*/i, '').split(';').map((x) => x.trim()).filter(Boolean).map((x) => { const i = x.indexOf('='); return [x.slice(0, i), x.slice(i + 1)]; });
  const hit = all.map(([k]) => /^(sb-([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)-auth-token)(\.\d+)?$/.exec(k)).find(Boolean);
  if (!hit) return null;
  const [, name, ref] = hit, mine = (k) => k === name || (k.startsWith(`${name}.`) && /^\d+$/.test(k.slice(name.length + 1)));
  const parts = all.filter(([k]) => mine(k)).sort(([a], [b]) => (Number(a.slice(name.length + 1)) || 0) - (Number(b.slice(name.length + 1)) || 0)).map(([, v]) => v);
  let raw; try { raw = decodeURIComponent(parts.join('')); } catch { return null; }
  const session = json(raw.startsWith('base64-') ? Buffer.from(raw.slice(7), 'base64url').toString('utf8') : raw);
  return valid(session) ? { name, ref, session, rest: all.filter(([k]) => !mine(k) && !k.startsWith(`${name}-`)) } : null;
}
/** ログインを、MV日報のサイトが読む Cookie の形に戻す */
export function buildCookie({ name, rest }, session) {
  const v = `base64-${Buffer.from(JSON.stringify(session)).toString('base64url')}`, own = [];
  if (v.length <= CHUNK) own.push([name, v]); else for (let i = 0; i * CHUNK < v.length; i++) own.push([`${name}.${i}`, v.slice(i * CHUNK, (i + 1) * CHUNK)]);
  return rest.concat(own).map(([k, x]) => `${k}=${x}`).join('; ');
}

const keyOf = (cookie) => Buffer.from(hkdfSync('sha256', String(cookie).trim(), 'mv-nippo-session', 'v1', 32));
export function seal(cookie, value) {
  const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', keyOf(cookie), iv), body = Buffer.concat([c.update(JSON.stringify(value), 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]).toString('base64');
}
/** 別の Cookie で暗号化したものや壊れたものは null */
export function unseal(cookie, text) {
  try {
    const b = Buffer.from(String(text || ''), 'base64'), d = createDecipheriv('aes-256-gcm', keyOf(cookie), b.subarray(0, 12));
    d.setAuthTag(b.subarray(12, 28));
    return json(Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8'));
  } catch { return null; }
}

/** 試し実行で使えるログインが無いとき。本番のログインは切れていないので、Cookie の入れ替えは求めない */
export const trialStop = () => new SyncError('config', '試し実行で使えるログインがありません。試し実行では本番のログインを更新しません。main の集計が動いてから50分以内に、もう一度動かしてください');
const lost = (why) => new SyncError('auth', `MV日報のログインを更新できません（${why}）。シークレットウィンドウでログインし直し、MV_NIPPO_COOKIE を入れ替えてください`);
const expOf = (s) => {
  const p = json(Buffer.from(s.access_token.split('.')[1] || '', 'base64url').toString('utf8'));
  return Number(p?.exp || s.expires_at || 0) * 1000;
};

async function call(fetchImpl, wait, url, init, what) {
  for (let i = 0; ; i++) {
    let r = null;
    try { r = await fetchImpl(url, { redirect: 'manual', ...init, signal: AbortSignal.timeout(30000) }); } catch { /* つながらないときは、やり直す */ }
    if (r && r.status !== 429 && r.status < 500) return r;
    if (i >= 2) throw new SyncError('network', `${what}に接続できません${r ? `（${r.status}）` : ''}`);
    await wait(1000 * (i + 1));
  }
}
/** 公開用のキー（ブラウザに配られている、秘密ではない値）を、MV日報のログイン画面から読む */
export async function publicKey(ref, fetchImpl, wait) {
  const what = 'MV日報のログイン画面', page = await (await call(fetchImpl, wait, `${API}/login`, { method: 'GET' }, what)).text();
  const files = [...new Set(page.match(/\/_next\/static\/[A-Za-z0-9_\-./~]+\.js/g) || [])].slice(0, 60);
  for (const f of files) {
    const t = await (await call(fetchImpl, wait, API + f, { method: 'GET' }, what)).text();
    if (!t.includes(`${ref}.supabase.co`)) continue;
    const k = /sb_publishable_[A-Za-z0-9_-]{10,}/.exec(t)?.[0] || (t.match(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g) || []).find((x) => json(Buffer.from(x.split('.')[1], 'base64url').toString('utf8'))?.role === 'anon');
    if (k) return k;
  }
  throw new SyncError('config', 'MV日報のログイン画面から公開用のキーを読めません。環境変数 MV_NIPPO_SUPABASE_KEY に入れてください');
}
async function refresh(ref, key, session, fetchImpl, wait) {
  const r = await call(fetchImpl, wait, `https://${ref}.supabase.co/auth/v1/token?grant_type=refresh_token`, { method: 'POST', headers: { apikey: key, 'content-type': 'application/json' }, body: JSON.stringify({ refresh_token: session.refresh_token }) }, 'MV日報のログインの更新先');
  const b = await r.json().catch(() => null);
  if (!r.ok) {
    // 公開用のキーだけが古いときは、ログイン切れと区別して読み直す
    if (r.status === 401 && /api key/i.test(`${b?.message ?? ''} ${b?.msg ?? ''}`)) return null;
    throw lost(String(r.status));
  }
  if (!valid(b)) throw new SyncError('schema', 'MV日報のログインの更新先から、想定と違う応答が返りました');
  return b;
}

/**
 * 集計に使う Cookie を返す。残り時間が短いか、まだ保存が無いときは、先に更新して保存する。
 * 更新すると前のトークンは古くなるので、main の DRY_RUN でもログインの保存だけは行う。
 * store = { read(), write({ enc, lock }, version) }。write は、読んだあとに変わっていれば false、書けたら新しい版を返す
 * bad：MV日報に断られた Cookie。渡したときは、残り時間に関係なく更新する（ほかの実行がもう新しくしていれば、それを使う）
 * readonly：試し実行。本番のログインを壊さないよう、保存済みの短い期限のトークンを借りるだけで、更新も保存もしない
 */
export async function liveCookie({ cookie, store, fetchImpl, wait, now, log = () => {}, key = '', bad = '', readonly = false }) {
  const seed = parseCookie(cookie);
  if (readonly && seed) {
    const cur = store ? unseal(cookie, (await store.read()).enc)?.session : seed.session;
    if (!valid(cur) || expOf(cur) - now.getTime() <= TRIAL_MS) throw trialStop();
    return buildCookie(seed, cur);
  }
  if (!seed || !store) return null;
  const t = now.getTime();
  for (let i = 0; i < 13; i++) {
    const doc = await store.read(), saved = unseal(cookie, doc.enc), cur = valid(saved?.session) ? saved.session : null;
    if (cur && expOf(cur) - t > FRESH_MS && buildCookie(seed, cur) !== bad) return buildCookie(seed, cur);
    if (doc.lock > t) { await wait(5000); continue; } // ほかの自動実行が更新中
    let ver = await store.write({ enc: doc.enc, lock: t + LOCK_MS }, doc.version);
    if (!ver) { await wait(1000); continue; }
    try {
      let k = key || saved?.key || await publicKey(seed.ref, fetchImpl, wait), next = await refresh(seed.ref, k, cur || seed.session, fetchImpl, wait);
      if (!next && !key) { k = await publicKey(seed.ref, fetchImpl, wait); next = await refresh(seed.ref, k, cur || seed.session, fetchImpl, wait); }
      if (!next) throw new SyncError('config', 'MV日報の公開用のキーが使えません');
      for (let n = 0; ; n++) {
        // 保存できないまま進むと次の回で切れるので、保存できてから集計に使う
        try { if (!await store.write({ enc: seal(cookie, { session: next, key: k }), lock: 0 }, ver)) throw new SyncError('network', '更新したログインを保存できません'); break; } catch (e) { if (n >= 2) throw e; await wait(1000 * (n + 1)); }
      }
      log('MV日報のログインを更新しました');
      return buildCookie(seed, next);
    } catch (e) {
      await store.write({ enc: doc.enc, lock: 0 }, ver).catch(() => {});
      throw e;
    }
  }
  throw new SyncError('network', 'ほかの自動実行がMV日報のログインを更新中のため、止めました');
}
