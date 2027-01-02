/*
 * MV日報の全体実績を、週次面談に毎朝反映する。手動の実行では、過去分（直近3か月まで、または2026-10-01から）も入れられる。
 * Node 20 以上の標準機能だけで動く。MV日報は読み取りだけで、AIのAPIは使わない。
 * 認証情報は環境変数からだけ読み、画面にもファイルにも出さない。使い方は README-sync.md。
 */
import { createHash, createSign } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { liveCookie, trialStop } from './mv-session.mjs';

export const API = 'https://mv-nippo-app.vercel.app';
const BY = 'mv-nippo-sync', BY_LABEL = 'MV日報の自動集計';
const MAX_NUM = 9999, MAX_CHARS = 1000000, MAX_BYTES = 1040000;
export const EXIT = { ok: 0, partial: 1, auth: 2, config: 3, network: 4 };

export class SyncError extends Error {
  constructor(kind, message) { super(message); this.kind = kind; }
}
const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
const num = (v) => typeof v === 'number' && Number.isFinite(v);
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

/* ---------- 日付（日本時間） ---------- */
export const jstDate = (d) => new Date(d.getTime() + 9 * 3600000).toISOString().slice(0, 10);
const jstStamp = (d) => new Date(d.getTime() + 9 * 3600000).toISOString().slice(0, 16);
export const addDays = (s, n) => { const d = new Date(`${s}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const monthEnd = (m) => { const [y, n] = m.split('-').map(Number); return new Date(Date.UTC(y, n, 0)).toISOString().slice(0, 10); };
const realDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && addDays(s, 0) === s;
/**
 * 前日までを集計する。日曜の朝は、前の週（土曜まで）を締める。
 * month は画面の「今月」と同じ決め方（その週の日曜の前日＝前週の土曜がある月）。
 */
export function periodOf(today) {
  const asOf = addDays(today, -1), week = weekStart(asOf), month = addDays(week, -1).slice(0, 7);
  return { today, asOf, week, month, months: [...new Set([month, week.slice(0, 7), asOf.slice(0, 7)])] };
}

/** 過去分をさかのぼるのは、今日を含む直近3か月まで。それより古い月は読まない */
export const MAX_BACK_MONTHS = 3;
/** 環境変数 BACKFILL_MONTHS。空は0（過去分なし）、4以上は3に丸める。数でなければ止める */
export function backMonths(v) {
  const t = String(v ?? '').trim();
  if (t === '') return 0;
  if (!/^\d+$/.test(t)) throw new SyncError('config', 'BACKFILL_MONTHS は0から3までの整数で入れてください');
  return Math.min(MAX_BACK_MONTHS, Number(t));
}
/** 今日の月を含む直近 n か月（古い順） */
export function recentMonths(today, n) {
  const [y, m] = today.split('-').map(Number);
  return Array.from({ length: n }, (_, i) => new Date(Date.UTC(y, m - n + i, 1)).toISOString().slice(0, 7));
}
/** 過去分を日付で指定するとき（BACKFILL_FROM）の一番古い日。これより前は読まない */
export const OLDEST_FROM = '2026-10-01';
/**
 * 環境変数 BACKFILL_FROM（その月から今月までを読む）。空は過去分なし。累計を月の1日から数えるため、1日だけを受け付ける。
 * 返り値は読む月（古い順）
 */
export function monthsFrom(v, today) {
  const t = String(v ?? '').trim();
  if (t === '') return [];
  if (!realDate(t) || !t.endsWith('-01') || t < OLDEST_FROM || t > today) throw new SyncError('config', `BACKFILL_FROM は ${OLDEST_FROM} から今日までの、月の1日を YYYY-MM-DD で入れてください`);
  const n = (Number(today.slice(0, 4)) - Number(t.slice(0, 4))) * 12 + Number(today.slice(5, 7)) - Number(t.slice(5, 7)) + 1;
  if (n > KEEP_MONTHS) throw new SyncError('config', `BACKFILL_FROM で読めるのは、今月を含む${KEEP_MONTHS}か月分までです`);
  return recentMonths(today, n);
}
const monthOfWeek = (week) => addDays(week, -1).slice(0, 7);

/* ---------- 週の区切り（日曜から土曜まで） ----------
 * 画面の js/week-keys.js と同じ処理。即時取得の実行環境は scripts だけを取り出すので、ここにも持つ。直すときは両方を直す（試験で一致を確かめている） */
const DAY = /^\d{4}-\d{2}-\d{2}/;
/** その日を含む週の日曜 */
export function weekStart(s) {
  const d = new Date(String(s).slice(0, 10) + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() - d.getUTCDay());
  return d.toISOString().slice(0, 10);
}
const fix = (w) => (typeof w === 'string' && DAY.test(w) && !isNaN(Date.parse(w.slice(0, 10) + 'T00:00:00Z')) ? weekStart(w) : w);
const none = (v) => v == null || v === '';
/** 週の記録の統合。a（日曜の記録）に b（月曜の記録）を足す。日付は新しい方、記入者の情報は後から書いた方、文は両方を残す */
function mergeRec(a, b) {
  Object.keys(b).forEach((k) => {
    const x = a[k], y = b[k];
    if (none(x)) a[k] = y;
    else if (none(y) || JSON.stringify(x) === JSON.stringify(y)) return;
    else if (Array.isArray(x) && Array.isArray(y)) {
      const seen = new Set(x.map((v) => JSON.stringify(v)));
      a[k] = x.concat(y.filter((v) => !seen.has(JSON.stringify(v)))).sort((p, q) => String((p || {}).ts || '').localeCompare(String((q || {}).ts || '')));
    } else if (isObj(x) && isObj(y)) { if (x.ts && y.ts) a[k] = x.ts >= y.ts ? x : y; else mergeRec(x, y); }
    else if (typeof x === 'string' && typeof y === 'string') {
      if (DAY.test(x) && DAY.test(y)) a[k] = x > y ? x : y;
      else if (k !== 'cls') a[k] = x.includes(y) ? x : y.includes(x) ? y : x + '\n' + y;
    }
  });
  return a;
}
/** 数値の統合。日曜の記録を優先し、無い項目と、月曜の記録で手で直した項目を足す */
function mergeNum(a, b) {
  const am = isObj(a.manual) ? a.manual : {}, bm = isObj(b.manual) ? b.manual : {};
  Object.keys(b).forEach((k) => { if (k !== 'manual' && (none(a[k]) || (bm[k] && !am[k]))) a[k] = b[k]; });
  if (Object.keys(bm).length) a.manual = Object.assign({}, bm, am);
  return a;
}
function moveKeys(map, merge) {
  let n = 0;
  if (!isObj(map)) return n;
  Object.keys(map).forEach((k) => {
    const i = k.lastIndexOf('|'), w = k.slice(i + 1), to = i > 0 ? k.slice(0, i + 1) + fix(w) : k;
    if (to === k) return;
    const v = map[k]; delete map[k]; n++;
    map[to] = isObj(map[to]) && isObj(v) ? merge(map[to], v) : map[to] || v;
  });
  return n;
}
/** 共有データの週のキーを日曜にそろえる。移した件数を返す */
export function toSundayWeeks(st) {
  if (!isObj(st)) return 0;
  const M = isObj(st.master) ? st.master : {};
  let n = moveKeys(st.wk, mergeRec) + moveKeys(M.metrics, mergeNum) + moveKeys((M.mvSync || {}).metrics, mergeNum);
  [st.prom, st.com, M.nx].forEach((m) => { if (isObj(m)) Object.values(m).forEach((x) => { if (isObj(x) && !none(x.wk) && fix(x.wk) !== x.wk) { x.wk = fix(x.wk); n++; } }); });
  return n;
}

/* ---------- 数値 ---------- */
/** 数として読めない・空・負・大きすぎる値は null。0 とは区別する */
export function toNum(v) {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v.trim()) : v;
  return num(n) && n >= 0 && n <= MAX_NUM ? n : null;
}
export const toInt = (v) => { const n = toNum(v); return n == null ? null : Math.round(n); };
export const rate2 = (a, b) => (a == null || !b ? null : Math.round((a / b + Number.EPSILON) * 100) / 100);

/* ---------- 設定 ---------- */
export const normName = (s) => String(s ?? '').normalize('NFKC').replace(/\s+/g, '');
/** 同じ字の異体字・旧字と、中点の有無をそろえた氏名。normName で見つからないときだけ使う */
const VAR = { 﨑: '崎', 嵜: '崎', 髙: '高', 舩: '船', 假: '仮', 濵: '浜', 濱: '浜', 邊: '辺', 邉: '辺', 齋: '斎', 齊: '斉', 澤: '沢', 廣: '広', 𠮷: '吉', 德: '徳', 瀨: '瀬', 嶋: '島', 嶌: '島', 櫻: '桜', 眞: '真', 國: '国', 惠: '恵' };
export const looseName = (s) => [...normName(s)].map((c) => VAR[c] || c).join('').replace(/[・.,\-]/g, '');
const REQUIRED = [['day', 'date'], ['day', 'worked'], ['day', 'wins'], ['totals', 'wins']];
// 日別明細と行動量の項目（すべて任意）。並びは画面の js/mv-nippo.js の COL と同じ
const DETAIL = ['visits', 'inter', 'face', 'main', 'inTalk', 'outTalk', 'inDeal', 'outDeal'];
const KNOWN = { day: ['date', 'worked', 'wins', 'plan', ...DETAIL], totals: ['wins', 'worked', 'planned', 'face', 'inHome', 'visits', 'main', 'outTalk', 'inDeal', 'outDeal', 'rest', 'fc', 'fcWd'] };
const FIRST_TG = 15; // 以前、人を追加したときに自動で入れていた月間目標。手で直した印が無ければ MV日報の計画で上書きする
const QUEUE_TRIES = 3; // 即時取得がうまくいかないとき、この回数で依頼を消して毎朝の集計に任せる
const KEEP_MONTHS = 6; // 日別明細を共有データに残す月数（1人1か月で約1.5KB）
export function checkConfig(c, { needFields = true, allowEmpty = false } = {}) {
  const bad = (m) => { throw new SyncError('config', m); };
  if (!isObj(c) || !Array.isArray(c.people) || (!c.people.length && !allowEmpty)) bad('対応表の people に、集計する新人を1人以上書いてください');
  const seen = new Set(), ids = new Set(), names = new Set();
  const people = c.people.map((p) => {
    const appName = String(p?.appName ?? '').trim(), displayName = String(p?.displayName ?? '').trim(), personId = String(p?.personId ?? '').trim();
    if (!appName || (!displayName && !personId)) bad('対応表に、appName か、displayName と personId の両方が空の行があります');
    if (seen.has(normName(appName))) bad(`対応表に同じ氏名が2回あります：${appName}`);
    if (personId && ids.has(personId)) bad(`対応表に同じ personId が2回あります：${appName}`);
    if (!personId && names.has(normName(displayName))) bad(`対応表に同じ displayName が2回あります。personId で区別してください：${appName}`);
    seen.add(normName(appName)); if (personId) ids.add(personId); else names.add(normName(displayName));
    return { appName, displayName, personId };
  });
  const fields = { day: {}, totals: {} };
  for (const [group, keys] of Object.entries(KNOWN)) for (const k of keys) {
    const v = String(c.fields?.[group]?.[k] ?? '').trim();
    if (v.split('.').some((x) => /^(one_day_|morning_)/.test(x))) bad(`one_day_ と morning_ の項目は使えません：fields.${group}.${k}`);
    fields[group][k] = v;
  }
  if (needFields) {
    const miss = REQUIRED.filter(([g, k]) => !fields[g][k]).map(([g, k]) => `fields.${g}.${k}`);
    if (miss.length) bad(`対応表の項目名が空です：${miss.join('、')}。INSPECT=1 で実際の項目名を確かめて入れてください`);
  }
  return { people, fields };
}

/* ---------- MV日報（読み取りだけ） ---------- */
export function authHeaders(env) {
  const cookie = String(env.MV_NIPPO_COOKIE ?? '').trim(), token = String(env.MV_NIPPO_AUTH_TOKEN ?? '').trim();
  if (!cookie && !token) throw new SyncError('config', '環境変数 MV_NIPPO_COOKIE か MV_NIPPO_AUTH_TOKEN を設定してください');
  if (/[\r\n]/.test(cookie + token)) throw new SyncError('config', 'MV日報の認証情報に改行が入っています');
  return { accept: 'application/json', ...(cookie ? { cookie } : {}), ...(token ? { authorization: `Bearer ${token.replace(/^Bearer\s+/i, '')}` } : {}) };
}
const expired = (why) => new SyncError('auth', `MV日報のログインが切れています（${why}）。ログインし直して、環境変数の認証情報を入れ替えてください`);

/** renew：断られたときに、ログインを更新して新しい Cookie を返す関数。1回の実行で1度だけ使い、同じ取得をやり直す */
export function createApi({ headers, fetchImpl = fetch, wait = sleep, renew = null, log = () => {} }) {
  let used = false, count = 0;
  async function again(why) {
    if (!renew) throw expired(why);
    if (used) throw new SyncError('auth', `MV日報のログインは更新できましたが、データの取得が断られました（${why}）。MV日報をブラウザで開けるか、見られる権限が変わっていないかを確かめてください`);
    used = true;
    log(`MV日報に断られました（${why}、${count}回目の取得）。ログインを更新してやり直します`);
    try { headers = { ...headers, cookie: await renew(headers.cookie) }; } catch (e) { e.stop = true; throw e; } // 更新できないときは、全員の取得を止める
  }
  async function get(route, query) {
    const url = `${API}${route}?${new URLSearchParams(query)}`;
    count++;
    for (let i = 0; ; i++) {
      let res;
      try {
        // 認証情報を別のサイトへ送らないよう、転送先には進まない
        res = await fetchImpl(url, { method: 'GET', headers, redirect: 'manual', signal: AbortSignal.timeout(30000) });
      } catch (e) {
        if (i < 2) { await wait(1000 * (i + 1)); continue; }
        throw new SyncError('network', `MV日報に接続できません（${route}）`);
      }
      const html = res.ok && (res.headers.get('content-type') || '').includes('text/html');
      const why = res.status === 401 || res.status === 403 ? String(res.status) : res.status >= 300 && res.status < 400 ? 'ログイン画面への転送' : html ? 'ログイン画面が返った' : '';
      if (why) { await again(why); i = -1; continue; }
      if ((res.status === 429 || res.status >= 500) && i < 2) { await wait(1000 * (i + 1)); continue; }
      if (!res.ok) throw new SyncError('network', `MV日報がエラーを返しました（${route}、${res.status}）`);
      try { return await res.json(); } catch { throw new SyncError('schema', `MV日報の応答を読めません（${route}）`); }
    }
  }
  return {
    async members(month) {
      const r = await get('/api/history/eligible-members', { month });
      if (!Array.isArray(r?.members)) throw new SyncError('schema', 'eligible-members の応答に members がありません');
      return r.members.filter((x) => x && x.id != null).map((x) => ({ id: String(x.id), name: String(x.display_name ?? '') }));
    },
    async monthly(personId, month) {
      const r = await get('/api/history/monthly', { personId, month });
      if (!isObj(r) || !Array.isArray(r.days) || !isObj(r.totals)) throw new SyncError('schema', 'monthly の応答に days か totals がありません');
      return r;
    },
  };
}

/* ---------- 氏名の紐付け ---------- */
/** 週次面談に登録されていて、管理終了でも削除済みでもない新人 */
export function traineesOf(state) {
  const M = isObj(state?.master) ? state.master : {};
  return Object.entries(M.added || {})
    .filter(([id, t]) => /^[A-Za-z0-9_-]{1,64}$/.test(id) && isObj(t) && !(M.ended || {})[id] && !(M.deleted || {})[id])
    .map(([id, t]) => ({ tid: id, name: String((M.edits || {})[id]?.name ?? t.name ?? '') }));
}
/** 画面の「氏名紐付け」（master.mvMap）を対応表に足す。同じ新人が両方にいるときは画面の内容を使う。どちらにも無い新人は氏名で自動照合する */
export function mergePeople(people, state) {
  const map = isObj(state?.master?.mvMap) ? state.master.mvMap : {}, ts = traineesOf(state);
  const own = ts.filter((t) => isObj(map[t.tid])).map((t) => ({ appName: t.name, tid: t.tid, displayName: String(map[t.tid].name ?? '').trim(), personId: String(map[t.tid].id ?? '').trim() })).filter((p) => p.displayName || p.personId);
  const listed = own.concat(people.filter((p) => { const t = ts.filter((x) => normName(x.name) === normName(p.appName)); return !(t.length === 1 && own.some((o) => o.tid === t[0].tid)); }));
  // 氏名紐付けにも対応表にも無い新人は、週次面談の氏名で MV日報を探す（空白の有無は無視し、1人に決まるときだけ使う）
  const auto = ts
    .filter((t) => t.name.trim() && !isObj(map[t.tid]) && !own.some((o) => o.tid === t.tid) && !people.some((p) => normName(p.appName) === normName(t.name)))
    .map((t) => ({ appName: t.name, tid: t.tid, displayName: t.name, personId: '', auto: true }));
  return listed.concat(auto);
}
/** trainees が null のとき（DRY_RUN で共有データを読まないとき）は、登録の確認を省く */
export function matchPeople(people, trainees, members) {
  const matched = [], skipped = [], exact = new Set(people.map((p) => normName(p.displayName)));
  for (const p of people) {
    const skip = (why, kind) => skipped.push({ name: p.appName, why, kind, person: p });
    let tid = p.tid || '';
    if (trainees && !tid) {
      const t = trainees.filter((x) => normName(x.name) === normName(p.appName));
      if (t.length !== 1) { skip(t.length ? '週次面談に同じ氏名が2人以上います' : '週次面談に登録されていないか、管理終了です', t.length ? 'same' : 'gone'); continue; }
      tid = t[0].tid;
    }
    let m = p.personId ? members.filter((x) => x.id === p.personId) : members.filter((x) => normName(x.name) === normName(p.displayName));
    // 異体字などの違いだけなら同じ人とみなす。ほかの人の氏名とそのまま一致する人は使わない
    if (!m.length && !p.personId) m = members.filter((x) => looseName(x.name) === looseName(p.displayName) && !exact.has(normName(x.name)));
    if (m.length !== 1) { skip(m.length ? 'MV日報に同じ氏名が2人以上います。personId を入れてください' : 'MV日報の一覧に見つかりません', m.length ? 'same' : p.auto ? 'none' : 'absent'); continue; }
    if (p.personId && p.displayName && normName(m[0].name) !== normName(p.displayName)) { skip('personId と displayName が別の人を指しています', 'mix'); continue; }
    if (matched.some((x) => x.personId === m[0].id)) { skip('MV日報の同じ人が、別の行にも割り当てられています', 'mix'); continue; }
    matched.push({ appName: p.appName, tid, personId: m[0].id });
  }
  return { matched, skipped };
}

/* ---------- 集計（全体実績だけ） ---------- */
/** 項目が無ければ undefined、項目はあるが空なら null */
const pick = (o, key) => key.split('.').reduce((x, k) => (isObj(x) && Object.hasOwn(x, k) ? x[k] ?? null : undefined), o);
function dayOf(v, month) {
  if (Number.isInteger(v) && v >= 1 && v <= 31) { const d = `${month}-${String(v).padStart(2, '0')}`; return realDate(d) ? d : null; }
  if (typeof v !== 'string') return null;
  if (/T.*(Z|[+-]\d{2}:?\d{2})$/.test(v)) { const d = new Date(v); return Number.isNaN(d.getTime()) ? null : jstDate(d); }
  const d = v.slice(0, 10).replaceAll('/', '-');
  return realDate(d) ? d : null;
}
export function workedOf(v) {
  if (v == null) return false;
  if (typeof v === 'boolean') return v;
  if (typeof v === 'string') {
    const t = v.normalize('NFKC').trim();
    if (t === '') return false;
    if (t === '稼働' || t === 'はい') return true;
    if (t.includes('研修')) return false;
    if (['休', '休み', '欠勤', '有給', 'いいえ'].includes(t)) return false;
  }
  const n = toNum(v);
  if (n == null) throw new SyncError('schema', 'days の出勤の項目が、はい・いいえ・数・出勤状態（稼働など）のどれでもありません。対応表の fields.day.worked を確かめてください');
  return n > 0;
}
/** 研修の日か。出勤状態（status）か、出勤の項目の文字に「研修」が入っている日。稼働日数には数えず、日別明細に「研修」と残す */
function trainingOf(d, F) {
  const st = isObj(d) && typeof d.status === 'string' && d.status.trim() !== '' ? d.status : pick(d, F.day.worked);
  return typeof st === 'string' && st.normalize('NFKC').includes('研修');
}
/** 1日の出勤。出勤状態（status）が入っていれば「稼働」の日だけを出勤とし、研修・休みなどは worked が true でも出勤にしない */
function dayWorkedOf(d, need) {
  const st = isObj(d) ? d.status : undefined;
  if (typeof st === 'string' && st.trim() !== '') return st.normalize('NFKC').trim() === '稼働';
  return workedOf(need(d, 'day', 'worked'));
}
export function buildValues(byMonth, fields, period) {
  const warns = [], F = fields;
  const need = (o, group, k) => {
    const v = pick(o, F[group][k]);
    if (v === undefined) throw new SyncError('schema', `MV日報の応答に項目「${F[group][k]}」がありません（fields.${group}.${k}）`);
    return v;
  };
  const read = (label, raw) => { const v = toInt(raw); if (v == null && raw != null && raw !== '') warns.push(`${label}が数として読めないため、未入力として扱いました`); return v; };

  // 今週：日曜から前日まで。月をまたぐ週は両方の月の日別を合わせる
  const days = new Map();
  for (const [month, r] of Object.entries(byMonth)) for (const d of r.days) {
    const date = dayOf(need(d, 'day', 'date'), month);
    if (!date) throw new SyncError('schema', 'days の日付を読めません。対応表の fields.day.date を確かめてください');
    if (date.slice(0, 7) !== month || date < period.week || date > period.asOf) continue;
    if (days.has(date)) throw new SyncError('schema', `days に同じ日が2回あります（${date}）。集計が二重になるため止めました`);
    days.set(date, { worked: dayWorkedOf(d, need), wins: read(`${date}の獲得件数`, need(d, 'day', 'wins')) });
  }
  const v = {};
  if (days.size) {
    const list = [...days].sort(([a], [b]) => (a < b ? -1 : 1));
    const work = list.filter(([, x]) => x.worked).map(([d]) => d);
    v.wkWorked = work.length; v.workDays = work;
    // 出勤した日の件数が1日でも空なら、週の合計を確定できないので入れない
    if (list.some(([, x]) => x.worked && x.wins == null)) warns.push('獲得件数が空の出勤日があるため、今週の獲得件数は入れません');
    else {
      const hit = list.filter(([, x]) => x.wins > 0);
      v.wins = hit.reduce((a, [, x]) => a + x.wins, 0);
      v.winDays = hit.length; v.hitDays = hit.map(([d]) => d); v.hitCounts = Object.fromEntries(hit.map(([d, x]) => [d, x.wins]));
      if (hit.some(([, x]) => !x.worked)) warns.push('出勤になっていない日に獲得件数があります');
    }
  } else warns.push('今週の日別の記録がまだありません');

  // 今月
  const r = byMonth[period.month];
  const end = [period.asOf, monthEnd(period.month)].sort()[0];
  if (r && period.midMonth) warns.push('過去の日付を指定したため、その時点の月間の数字は分かりません。今週の数字だけを入れます');
  else if (r) {
    v.cum = read('今月の獲得件数', need(r.totals, 'totals', 'wins'));
    // 合計に実稼働日数・予定稼働日数が無いときは、日別の出勤・予定から数える
    if (F.totals.worked) v.worked = read('実稼働日数', need(r.totals, 'totals', 'worked'));
    else if (Array.isArray(r.days)) v.worked = countDayFlags(r, period.month, F, (d) => dayWorkedOf(d, need), end);
    for (const [k, label] of [['planned', '予定稼働日数'], ['face', '対面件数'], ['inHome', '宅内商談件数']]) if (F.totals[k]) v[k] = read(label, need(r.totals, 'totals', k));
    if (!F.totals.planned && hasPlanned(r)) v.planned = countDayFlags(r, period.month, F, plannedOf, null);
    const last = r.sync?.last_synced_at ? new Date(r.sync.last_synced_at) : null;
    v.asOf = [period.asOf, monthEnd(period.month), last && !Number.isNaN(last.getTime()) ? jstDate(last) : '9999-12-31'].sort()[0];
    if (v.asOf < period.asOf && v.asOf < monthEnd(period.month)) warns.push(`MV日報の最終同期が古いままです（${v.asOf}）`);
  } else warns.push(`${period.month} の対象者ではないため、月間の数字は入れません`);
  if (Object.values(byMonth).some((x) => x.sync?.pending)) warns.push('MV日報がまだ同期中です。次の朝に最新の値へ直ります');
  for (const k of Object.keys(v)) if (v[k] == null) delete v[k];
  // 月が変わった直後は、前日の月（画面の今月）の月間目標も入れる。月間の数字は buildDetail が前日の月のキーにも入れる
  const nm = period.asOf.slice(0, 7), goalOf = (m) => (byMonth[m] ? read('月間目標', byMonth[m].sales_target) ?? planSum(byMonth[m], m, F) : null);
  return { values: v, target: goalOf(period.month), ahead: nm === period.month ? null : { month: nm, target: goalOf(nm) }, warns };
}
/** 月間目標が空のときに使う、日別の計画の合計（月末まで）。1日も入っていなければ null */
function planSum(r, month, F) {
  const byDay = new Map();
  for (const d of r.days) {
    const date = dayOf(pick(d, F.day.date), month), n = toNum(pick(d, F.day.plan || 'plan'));
    if (date && date.slice(0, 7) === month && n != null) byDay.set(date, n);
  }
  return byDay.size ? toInt([...byDay.values()].reduce((a, b) => a + b, 0)) : null;
}

/** 日別の予定（出勤する予定か）。項目が無ければ undefined */
const plannedOf = (d) => (isObj(d) && Object.hasOwn(d, 'planned') ? d.planned : undefined);
const hasPlanned = (r) => Array.isArray(r?.days) && r.days.some((d) => plannedOf(d) !== undefined);
/** 日別の印が立っている日を、日付の重複を除いて数える。until があればその日まで */
function countDayFlags(r, month, F, flag, until) {
  const set = new Set();
  for (const d of r.days) {
    const date = dayOf(pick(d, F.day.date), month);
    if (!date || date.slice(0, 7) !== month || (until && date > until)) continue;
    if (workedOf(flag(d))) set.add(date);
  }
  return set.size;
}

/** 日別明細と月の合計（画面の一番上の欄で使う）。設定していない項目は null のまま残し、0とは区別する */
export function buildDetail(byMonth, fields, period) {
  const out = {};
  if (period.midMonth) return out; // 過去の日付を指定したときは、その時点の合計が分からない
  for (const [month, r] of Object.entries(byMonth)) {
    const need = (o, group, k) => {
      if (!fields[group][k]) return null;
      const v = pick(o, fields[group][k]);
      if (v === undefined) throw new SyncError('schema', `MV日報の応答に項目「${fields[group][k]}」がありません（fields.${group}.${k}）`);
      return v;
    };
    const end = [period.asOf, monthEnd(month)].sort()[0], days = [];
    for (const d of r.days) {
      const date = dayOf(need(d, 'day', 'date'), month);
      if (!date || date.slice(0, 7) !== month || date > end) continue;
      const w = need(d, 'day', 'worked'), st = isObj(d) ? d.status : undefined, hasStatus = typeof st === 'string' && st.trim() !== '';
      days.push([Number(date.slice(8)), trainingOf(d, fields) ? '研修' : !hasStatus && (w == null || w === '') ? null : dayWorkedOf(d, need) ? 1 : 0, ...['plan', 'wins', ...DETAIL].map((k) => toInt(need(d, 'day', k)))]);
    }
    days.sort((a, b) => a[0] - b[0]);
    if (days.some((d, i) => i && d[0] === days[i - 1][0])) throw new SyncError('schema', `days に同じ日が2回あります（${month}）。集計が二重になるため止めました`);
    const sum = {}, put = (k, v) => { const n = toInt(v); if (n != null) sum[k] = n; }, T = (k) => need(r.totals, 'totals', k);
    for (const [k, f] of [['work', 'worked'], ['wins', 'wins'], ['visits', 'visits'], ['face', 'face'], ['main', 'main'], ['inTalk', 'inHome'], ['outTalk', 'outTalk'], ['inDeal', 'inDeal'], ['outDeal', 'outDeal'], ['rest', 'rest'], ['fc', 'fc'], ['fcWd', 'fcWd']]) put(k, T(f));
    if (!fields.totals.worked) sum.work = days.filter((d) => d[1] === 1).length;
    let planned = toInt(T('planned'));
    if (planned == null && !fields.totals.planned && hasPlanned(r)) planned = countDayFlags(r, month, fields, plannedOf, null);
    if (sum.rest == null && planned != null && sum.work != null) sum.rest = Math.max(0, planned - sum.work);
    out[month] = { asOf: end, days, sum };
  }
  return out;
}

/* ---------- 過去分（直近3か月まで） ---------- */
/** 記録がある日か。出勤状態か出勤の項目が入っている、または獲得が1件以上の日 */
const hasRecord = (d, F) => {
  const st = isObj(d) ? d.status : undefined, w = pick(d, F.day.worked);
  return (typeof st === 'string' && st.trim() !== '') || (w != null && w !== '') || toNum(pick(d, F.day.wins)) > 0;
};
/**
 * 今週より前の週の数値を、日別の記録から作る。
 * 累計は、画面で見る月（その週の前の土曜がある月）の1日から、その週の土曜（月末を過ぎるときは月末）までの合計。
 * 生産性は applyValues が「累計の獲得件数 ÷ 累計の稼働日数」で出す。毎朝の集計が週の終わりに入れる値と同じ意味になる。
 */
export function buildPast(byMonth, fields, months, period) {
  const out = [], F = fields, all = [];
  for (const m of months) for (const d of byMonth[m]?.days || []) {
    const date = dayOf(pick(d, F.day.date), m);
    if (!date || date.slice(0, 7) !== m || date > period.asOf || !hasRecord(d, F)) continue;
    const st = typeof d.status === 'string' && d.status.trim() !== '';
    all.push({ date, d, worked: st ? d.status.normalize('NFKC').trim() === '稼働' : workedOf(pick(d, F.day.worked)), wins: toInt(pick(d, F.day.wins)) });
  }
  // 稼働が始まる前の週は、0件としては入れずに空のままにする
  const from = all.filter((x) => x.worked || x.wins > 0).map((x) => x.date).sort()[0];
  if (!from) return out;
  // 読んだ範囲の外の日を含む週は、週の合計が欠けるので作らない
  const first = `${months[0]}-01`;
  let w = weekStart(first); if (w < first) w = addDays(w, 7);
  for (; w < period.week; w = addDays(w, 7)) {
    const end = addDays(w, 6), month = monthOfWeek(w);
    if (end < from || !all.some((x) => x.date >= w && x.date <= end)) continue;
    const near = Object.fromEntries(months.filter((m) => byMonth[m] && (m === w.slice(0, 7) || m === end.slice(0, 7))).map((m) => [m, byMonth[m]]));
    const v = buildValues(near, F, { week: w, asOf: end, month, midMonth: true }).values;
    let target = null;
    if (byMonth[month]) {
      const until = [end, monthEnd(month)].sort()[0], ds = all.filter((x) => x.date.slice(0, 7) === month && x.date <= until);
      const sum = (f) => { const xs = ds.map(f).filter((n) => n != null); return xs.length ? xs.reduce((a, b) => a + b, 0) : null; };
      if (!ds.some((x) => x.worked && x.wins == null)) v.cum = sum((x) => x.wins) ?? 0;
      // 獲得件数が空の稼働日があっても、月末まで済んだ週は、MV日報の月の合計で確定できる
      else if (until === monthEnd(month)) v.cum = toInt(pick(byMonth[month].totals, F.totals.wins));
      v.worked = ds.filter((x) => x.worked).length;
      for (const [k, f] of [['face', 'face'], ['inHome', 'inTalk']]) if (F.day[f]) v[k] = sum((x) => toInt(pick(x.d, F.day[f])));
      if (F.totals.planned) v.planned = toInt(pick(byMonth[month].totals, F.totals.planned));
      else if (hasPlanned(byMonth[month])) v.planned = countDayFlags(byMonth[month], month, F, plannedOf, null);
      v.asOf = until;
      target = toInt(byMonth[month].sales_target) ?? planSum(byMonth[month], month, F);
      for (const k of Object.keys(v)) if (v[k] == null) delete v[k];
    }
    out.push({ week: w, month, asOf: end, values: v, target });
  }
  return out;
}
/** 予定稼働日数は月に1つの値。画面でその月のどれかの週に入れてある（空にした場合も含む）ときは、MV日報の値を足さない */
const plannedSet = (state, tid, month) => Object.entries(state.master.metrics || {}).some(([k, m]) => k.startsWith(`${tid}|`) && monthOfWeek(k.slice(-10)) === month && isObj(m) && Object.hasOwn(m, 'planned'));

/* ---------- 週次面談への反映 ---------- */
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
/** 前回この処理が入れた値から変わっていれば、人が直したとみなして残す */
const mayWrite = (cur, last) => (last === undefined ? cur == null : same(cur, last));

/** 画面で直した印がある目標と、初期値15件でも前回入れた値でもない目標は、手入力として残す */
const freeTarget = (M, k) => { const cur = (M.targets || {})[k]; return (M.targetManual || {})[k] !== true && (cur == null || cur === FIRST_TG || same(cur, (M.mvSync?.targets || {})[k])); };
/** 月間目標だけを入れる（月が変わった直後の、新しい月の分）。守り方は applyValues と同じ */
export function applyTarget(state, tid, month, target, now) {
  const M = state.master, k = `${tid}|${month}`, cur = (M.targets || {})[k];
  if (target == null || same(cur, target)) return { changed: [], kept: [] };
  if (!freeTarget(M, k)) return { changed: [], kept: ['target'] };
  M.targets = { ...M.targets, [k]: target };
  M.mvSync = { ...M.mvSync, targets: { ...M.mvSync?.targets, [k]: target }, at: jstStamp(now) };
  return { changed: ['target'], kept: [] };
}

/** state を直接書き換え、変わった項目を返す。変わる項目が無ければ何も書き換えない。fill のときは、空の項目だけを埋めて、入っている値には触れない */
export function applyValues(state, tid, period, { values, target }, now, fill = false) {
  const M = state.master, key = `${tid}|${period.week}`, tkey = `${tid}|${period.month}`;
  const cur = (M.metrics || {})[key] || {}, SY = isObj(M.mvSync) ? M.mvSync : {};
  const last = { ...((SY.metrics || {})[key] || {}) }, next = { ...cur }, man = cur.manual || {};
  const changed = [], kept = [];
  const put = (k, v) => {
    if (v == null) return false;
    if (same(cur[k], v)) { last[k] = v; return true; }
    if (fill && cur[k] != null) return false;
    if (man[k] || !mayWrite(cur[k], last[k])) { kept.push(k); return false; }
    next[k] = v; last[k] = v; changed.push(k); return true;
  };
  for (const k of ['cum', 'worked', 'planned', 'face', 'inHome', 'asOf']) put(k, values[k]);
  // カレンダーの日付は、日数や件数と食い違わないよう、数を入れられたときだけ一緒に入れる
  if (put('wkWorked', values.wkWorked)) put('workDays', values.workDays);
  const w = put('wins', values.wins), d = put('winDays', values.winDays);
  if (w && d) { put('hitDays', values.hitDays); put('hitCounts', values.hitCounts); }
  // 生産性と着地予測は、画面の自動計算と同じ式
  const prod = num(next.cum) && num(next.worked) ? rate2(Math.round(next.cum), Math.round(next.worked)) : null;
  put('prod', prod);
  const planned = num(next.planned) ? next.planned : Object.entries(M.metrics || {})
    .filter(([k, m]) => k.startsWith(`${tid}|`) && k !== key && monthOfWeek(k.slice(-10)) === period.month && num(m?.planned))
    .sort(([a], [b]) => { const x = a < key, y = b < key; return x !== y ? (x ? -1 : 1) : x ? (a < b ? 1 : -1) : (a < b ? -1 : 1); })[0]?.[1].planned;
  if (num(next.prod) && num(planned)) put('fc', Math.round(next.prod * Math.round(planned)));

  const curT = (M.targets || {})[tkey];
  let setT = false;
  const freeT = freeTarget(M, tkey);
  if (target != null && !same(curT, target) && !(fill && curT != null)) { if (freeT) { setT = true; changed.push('target'); } else kept.push('target'); }
  if (!changed.length) return { changed, kept };

  next.month = next.month || period.month;
  M.metrics = { ...M.metrics, [key]: next };
  if (setT) M.targets = { ...M.targets, [tkey]: target };
  const targets = { ...SY.targets, ...(target != null && (setT || same(curT, target)) ? { [tkey]: target } : {}) };
  M.mvSync = { ...SY, metrics: { ...SY.metrics, [key]: last }, targets, at: jstStamp(now) };
  // 記録は週ごとに1件だけ持ち、毎朝増やさない（共有データの大きさを抑える）
  state.wk = isObj(state.wk) ? state.wk : {};
  const r = (state.wk[key] = isObj(state.wk[key]) ? state.wk[key] : {}), ts = jstStamp(now);
  r.imp = { name: BY_LABEL, ts };
  r.log = (Array.isArray(r.log) ? r.log : []).filter((e) => e?.f !== 'mvSync');
  r.log.push({ g: 'num', f: 'mvSync', name: BY_LABEL, email: '', ts, text: `MV日報から${period.asOf}までの全体実績を反映` });
  return { changed, kept };
}

/**
 * 日別明細と、取得できた日時を入れる。中身が同じでも、取得できた人の日時は最新にそろえる。
 * 書き込みは1回の集計で全員分まとめて1回だけなので、日時だけの更新で書き込みの回数は増えすぎない。
 * 返り値は { saved: 何か変えたか, data: 中身（日別か合計）も変わったか }
 */
export function applyDetail(state, tid, detail, now) {
  const M = state.master, at = jstStamp(now), MV = isObj(M.mv) ? { ...M.mv } : {};
  let saved = false, data = false;
  for (const [month, e] of Object.entries(detail || {})) {
    const key = `${tid}|${month}`, { at: was, ...cur } = isObj(MV[key]) ? MV[key] : {};
    const eq = same({ asOf: cur.asOf, days: cur.days, sum: cur.sum }, e);
    if (eq && String(was || '') >= at) continue;
    MV[key] = { at, ...e }; saved = true; if (!eq) data = true;
  }
  if (!saved) return { saved, data };
  Object.keys(MV).filter((k) => k.startsWith(`${tid}|`)).sort().slice(0, -KEEP_MONTHS).forEach((k) => delete MV[k]);
  M.mv = MV;
  M.mvSync = { ...(isObj(M.mvSync) ? M.mvSync : {}), at };
  return { saved, data };
}

/* ---------- 毎朝の集計が、その日に済んでいるか ---------- */
/** その日の分とみなす最初の時刻（日本時間）。これより前の集計は、前の日の入力が残っていることがあるので数えない */
export const DAY_FROM = 4;
/** 全員分を取得できた日（日本時間の日付）が今日か。1人でも取得できなかった日は印を付けないので、次の回がやり直す */
export const doneToday = (state, now) => state?.master?.mvSync?.doneOn === jstDate(now);

/* ---------- 月締め（予定稼働日数を、前月の実働にそろえる） ---------- */
const CLOSE_DAYS = 3; // 締めるのは翌月の1日から3日まで。取得できなかった人は次の朝に補う
/** 今日が月初なら、締める月（前月）を返す。それ以外の日は空 */
export const closingMonth = (today) => (Number(today.slice(8)) <= CLOSE_DAYS ? addDays(`${today.slice(0, 7)}-01`, -1).slice(0, 7) : '');
export const isClosed = (state, tid, month) => Object.hasOwn(isObj(state.master.mvSync?.closedMonths) ? state.master.mvSync.closedMonths : {}, `${tid}|${month}`);
/**
 * その月の実働（稼働日数）。最終日までの実績がそろったと言えないときは null にして、次の朝に回す。
 * MV日報が月末より後に同期していれば、そろったとみなす。最後の朝（3日）だけは、月末の日に同期していれば使う
 */
export function closingWork(r, fields, month, today) {
  const last = r.sync?.last_synced_at ? new Date(r.sync.last_synced_at) : null, end = monthEnd(month), final = Number(today.slice(8)) >= CLOSE_DAYS;
  const synced = last && !Number.isNaN(last.getTime()) ? jstDate(last) : null;
  if (synced && (final ? synced < end : synced <= end)) return null;
  if (r.sync?.pending && !final) return null;
  const work = buildDetail({ [month]: r }, fields, { asOf: addDays(today, -1) })[month].sum.work;
  return num(work) && work >= 1 && work <= 31 ? work : null;
}
/**
 * 前月の全週の予定稼働日数を実働にそろえ、締めた印（master.mvSync.closedMonths）を残す。手入力の予定も、締めるときの1度だけはそろえる。
 * 印がある月には触れないので、そのあとに画面で直した予定は残る。返り値は { closed: 締めたか, changed: 予定を変えたか }
 */
export function closeMonth(state, tid, month, work, now) {
  const M = state.master, none2 = { closed: false, changed: false };
  if (work == null || isClosed(state, tid, month)) return none2;
  const keys = Object.keys(M.metrics || {}).filter((k) => k.startsWith(`${tid}|`) && monthOfWeek(k.slice(-10)) === month && isObj(M.metrics[k])).sort();
  if (!keys.length) return none2;
  const SY = isObj(M.mvSync) ? M.mvSync : {}, ts = jstStamp(now), metrics = { ...M.metrics }, last = { ...SY.metrics };
  const was = keys.map((k) => metrics[k].planned).filter(num).pop(), diff = keys.filter((k) => metrics[k].planned !== work);
  for (const k of diff) {
    const m = { ...metrics[k], planned: work };
    // 着地予測は、画面で予定を直したときと同じ式で出し直す。手で直した着地予測は変えない
    if (!m.manual?.fc && num(m.prod)) {
      const fc = Math.round(m.prod * work);
      if (last[k] && same(last[k].fc, m.fc)) last[k] = { ...last[k], fc };
      m.fc = fc;
    }
    metrics[k] = m;
  }
  const marks = { ...(isObj(SY.closedMonths) ? SY.closedMonths : {}), [`${tid}|${month}`]: ts };
  Object.keys(marks).filter((k) => k.startsWith(`${tid}|`)).sort().slice(0, -KEEP_MONTHS).forEach((k) => delete marks[k]);
  M.mvSync = { ...SY, metrics: last, closedMonths: marks, at: ts };
  if (!diff.length) return { closed: true, changed: false };
  M.metrics = metrics;
  const key = keys[keys.length - 1];
  state.wk = isObj(state.wk) ? state.wk : {};
  const r = (state.wk[key] = isObj(state.wk[key]) ? state.wk[key] : {});
  r.log = Array.isArray(r.log) ? r.log : [];
  r.log.push({ g: 'num', f: 'mvClose', name: BY_LABEL, email: '', ts, text: `${Number(month.slice(5))}月の月締めで、予定稼働日数（月間）を${was == null ? '未入力' : `${Math.round(was)}日`}から実働の${work}日にそろえました` });
  return { closed: true, changed: true };
}

/* ---------- 即時取得の依頼（画面で人を追加したときに master.mvQueue に入る） ---------- */
const queueOf = (state) => (Array.isArray(state?.master?.mvQueue) ? state.master.mvQueue : []).filter((x) => isObj(x) && typeof x.tid === 'string');
/** 読んだときの依頼 taken だけを片付ける。failed の人は回数を増やして残し、上限に達したら消す。あとから入った依頼には触れない */
function settleQueue(state, taken, failed) {
  const mine = (x) => taken.some((q) => q.tid === x.tid && same(q.at, x.at));
  state.master.mvQueue = queueOf(state).flatMap((x) => {
    if (!mine(x)) return [x];
    const tries = (num(x.tries) ? x.tries : 0) + 1;
    return failed.has(x.tid) && tries < QUEUE_TRIES ? [{ ...x, tries }] : [];
  });
}
/** 取得を始める前に止まったとき（ログイン切れなど）に、失敗した回数だけを残す */
async function failQueue(db, taken, wait) {
  for (let i = 0; i < 4; i++) {
    if (i) await wait(1000 * i);
    const doc = await db.read(), state = structuredClone(doc.state);
    settleQueue(state, taken, new Set(taken.map((x) => x.tid)));
    if (await db.write(state, doc.version)) return;
  }
}

/* ---------- Firestore（標準のREST。サービスアカウントで接続） ---------- */
export async function createStore(json, { fetchImpl = fetch, now = new Date() } = {}) {
  let sa;
  try { sa = JSON.parse(json); } catch { throw new SyncError('config', 'FIREBASE_SERVICE_ACCOUNT_JSON をJSONとして読めません'); }
  if (!sa?.client_email || !sa?.private_key || !sa?.project_id) throw new SyncError('config', 'FIREBASE_SERVICE_ACCOUNT_JSON に必要な項目がありません');
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url'), iat = Math.floor(now.getTime() / 1000);
  const aud = 'https://oauth2.googleapis.com/token';
  const body = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({ iss: sa.client_email, scope: 'https://www.googleapis.com/auth/datastore', aud, iat, exp: iat + 3600 })}`;
  let sig;
  try { sig = createSign('RSA-SHA256').update(body).sign(sa.private_key).toString('base64url'); } catch { throw new SyncError('config', 'サービスアカウントの鍵を読めません'); }
  let token = null;
  const getToken = async () => {
    if (token) return token;
    const tr = await callWith(fetchImpl)(aud, { method: 'POST', body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${body}.${sig}` }) }, 'Googleの認証');
    if (!tr.ok) throw new SyncError('config', `サービスアカウントで認証できません（${tr.status}）`);
    token = (await tr.json()).access_token;
    return token;
  };
  await getToken();
  return makeFirestoreClient(getToken, sa.project_id, fetchImpl);
}

/** 鍵を使わない接続（Workload Identity Federation などで得たアクセストークン）。サービスアカウントのJSONは要らない */
export function createStoreWithToken(accessToken, projectId, { fetchImpl = fetch } = {}) {
  const t = String(accessToken ?? '').trim(), pid = String(projectId ?? '').trim();
  if (!t) throw new SyncError('config', '環境変数 FIREBASE_ACCESS_TOKEN が空です');
  if (!/^[a-z][a-z0-9-]{4,61}[a-z0-9]$/.test(pid)) throw new SyncError('config', '環境変数 FIREBASE_PROJECT_ID を正しく設定してください');
  if (/[\r\n]/.test(t)) throw new SyncError('config', 'FIREBASE_ACCESS_TOKEN に改行が入っています');
  return makeFirestoreClient(async () => t, pid, fetchImpl);
}

const SESSION_DOC = 'syncPrivate/mvNippoSession';
const callWith = (fetchImpl) => async (url, init, what) => {
  let res;
  try { res = await fetchImpl(url, { ...init, signal: AbortSignal.timeout(30000) }); } catch { throw new SyncError('network', `${what}に接続できません`); }
  return res;
};

/** Firestore の appState/main を読み書きする共通部分。getToken はアクセストークンを返す */
function makeFirestoreClient(getToken, projectId, fetchImpl) {
  const call = callWith(fetchImpl);
  const root = `projects/${projectId}/databases/(default)/documents`, name = `${root}/appState/main`, base = 'https://firestore.googleapis.com/v1/';
  const headers = async () => ({ authorization: `Bearer ${await getToken()}`, 'content-type': 'application/json' });
  return {
    async read() {
      const r = await call(base + name, { headers: await headers() }, 'Firestore');
      if (!r.ok) throw new SyncError('network', `共有データを読めません（${r.status}）`);
      const d = await r.json();
      let state;
      try { state = JSON.parse(d.fields.data.stringValue); } catch { state = null; }
      if (!isObj(state?.master) || state.v !== 2) throw new SyncError('schema', '共有データの形が想定と違うため、書き込みません');
      return { state, version: d.updateTime };
    },
    /** 読んだあとに誰かが保存していたら false（上書きしない） */
    async write(state, version) {
      const data = JSON.stringify(state);
      if (data.length > MAX_CHARS || Buffer.byteLength(data) > MAX_BYTES) throw new SyncError('schema', '共有データが大きすぎるため、書き込みません');
      const r = await call(`${base}${root}:commit`, { method: 'POST', headers: await headers(), body: JSON.stringify({ writes: [{
        update: { name, fields: { data: { stringValue: data }, v: { integerValue: '2' }, updatedBy: { stringValue: BY } } },
        updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
        currentDocument: { updateTime: version },
      }] }) }, 'Firestore');
      if (r.ok) return true;
      const st = (await r.json().catch(() => null))?.error?.status;
      if (st === 'FAILED_PRECONDITION' || st === 'ABORTED') return false;
      throw new SyncError('network', `共有データを保存できません（${r.status}）`);
    },
    /** MV日報のログインの置き場所（暗号化した文字と、更新中の印）。firestore.rules に無い場所なので、画面からは読み書きできない */
    session: {
      async read() {
        const r = await call(`${base}${root}/${SESSION_DOC}`, { headers: await headers() }, 'Firestore');
        if (r.status === 404) return { enc: '', lock: 0, version: null };
        if (!r.ok) throw new SyncError('network', `ログインの保存先を読めません（${r.status}）`);
        const d = await r.json();
        return { enc: d.fields?.enc?.stringValue || '', lock: Number(d.fields?.lock?.integerValue || 0), version: d.updateTime };
      },
      async write({ enc, lock }, version) {
        const r = await call(`${base}${root}:commit`, { method: 'POST', headers: await headers(), body: JSON.stringify({ writes: [{
          update: { name: `${root}/${SESSION_DOC}`, fields: { enc: { stringValue: enc }, lock: { integerValue: String(lock) } } },
          currentDocument: version ? { updateTime: version } : { exists: false },
        }] }) }, 'Firestore');
        const b = await r.json().catch(() => null);
        if (r.ok) return b?.writeResults?.[0]?.updateTime || b?.commitTime || false;
        if (['FAILED_PRECONDITION', 'ABORTED', 'ALREADY_EXISTS'].includes(b?.error?.status)) return false;
        throw new SyncError('network', `ログインを保存できません（${r.status}）`);
      },
    },
  };
}


/* ---------- 本体 ---------- */
const LABEL = { wkWorked: '今週の出勤日数', wins: '今週の獲得件数', winDays: '契約できた日数', cum: '今月の獲得件数', worked: '実稼働日数', planned: '予定稼働日数', face: '対面件数', inHome: '宅内商談件数', prod: '生産性', fc: '着地予測', target: '月間目標', asOf: '集計日' };
const labels = (ks) => ks.filter((k) => LABEL[k]).map((k) => LABEL[k]).join('、');
/** 氏名が一致しなかった人を master.mvMiss に残す（画面の氏名紐付けと組織と計画に出る）。見つかった人からは印を外す。変わったかどうかを返す */
export function markMiss(state, matched, skipped) {
  const M = state.master, was = isObj(M.mvMiss) ? M.mvMiss : {}, out = { ...was }, ts = traineesOf(state), live = new Set(ts.map((t) => t.tid));
  matched.forEach((p) => { delete out[p.tid]; });
  for (const s of skipped) {
    if (!['none', 'absent', 'same', 'mix'].includes(s.kind)) continue;
    const hit = s.person.tid ? [s.person.tid] : ts.filter((t) => normName(t.name) === normName(s.name)).map((t) => t.tid);
    if (hit.length === 1 && !matched.some((p) => p.tid === hit[0])) out[hit[0]] = { why: s.kind };
  }
  Object.keys(out).forEach((id) => { if (!live.has(id)) delete out[id]; });
  if (same(was, out)) return false;
  M.mvMiss = out; return true;
}

/** 値は出さず、項目名と種類だけを出す */
export function shapeOf(o) {
  return Object.fromEntries(Object.entries(isObj(o) ? o : {}).filter(([k]) => !/^(one_day_|morning_)/.test(k)).map(([k, v]) => [k, v === null ? '空' : Array.isArray(v) ? '一覧' : isObj(v) ? shapeOf(v) : typeof v]));
}

export async function run(o) {
  const { env, now = new Date(), fetchImpl = fetch, wait = sleep, log = console.log } = o;
  if (env.ONCE_A_DAY === '1' && env.QUEUE_ONLY !== '1' && env.INSPECT !== '1') {
    // 毎朝の集計：その日の分がそろっていれば、MV日報には接続せずに終わる
    const db = await openStore(o.store, env, fetchImpl, now);
    if (!db) throw new SyncError('config', 'ONCE_A_DAY には、共有データを読み書きする環境変数が必要です');
    if (doneToday((await db.read()).state, now)) { log('今日の分は保存済みです（MV日報には接続していません）'); return { code: EXIT.ok, wrote: false, results: [], skipped: [], failed: 0 }; }
    return sync({ ...o, store: db });
  }
  if (env.QUEUE_ONLY !== '1' || env.INSPECT === '1') return sync(o);
  // 即時取得：依頼が無ければ、MV日報には接続せずに終わる
  const db = await openStore(o.store, env, fetchImpl, now);
  if (!db) throw new SyncError('config', 'QUEUE_ONLY には、共有データを読み書きする環境変数が必要です');
  const first = await db.read(), taken = queueOf(first.state), live = new Set(traineesOf(first.state).map((t) => t.tid));
  if (!taken.length) { log('即時取得の依頼はありません（MV日報には接続していません）'); return { code: EXIT.ok, wrote: false, results: [], skipped: [], failed: 0 }; }
  log(`即時取得の依頼：${taken.length}名`);
  if (!taken.some((x) => live.has(x.tid))) {
    // 追加したあとに管理終了や削除をした人だけなら、取得せずに依頼を消す（保存が重なったら次の回に消す）
    settleQueue(first.state, taken, new Set());
    const wrote = env.DRY_RUN !== '1' && await db.write(first.state, first.version);
    log('依頼の人は登録から外れています（MV日報には接続していません）');
    return { code: EXIT.ok, wrote, results: [], skipped: [], failed: 0 };
  }
  // 失敗を知らせるのは、新しい依頼を含む最初の1回だけにする（5分おきに同じ知らせを出さない）
  const again = taken.every((x) => num(x.tries) && x.tries > 0);
  try {
    const r = await sync({ ...o, store: db, queue: taken });
    return r.code === EXIT.partial && again ? { ...r, code: EXIT.ok } : r;
  } catch (e) {
    if (env.DRY_RUN !== '1') await failQueue(db, taken, wait).catch(() => {});
    if (e instanceof SyncError) e.again = again;
    throw e;
  }
}
async function openStore(store, env, fetchImpl, now) {
  const sa = env.FIREBASE_SERVICE_ACCOUNT_JSON, token = String(env.FIREBASE_ACCESS_TOKEN ?? '').trim(), pid = String(env.FIREBASE_PROJECT_ID ?? '').trim();
  return store || (sa ? await createStore(sa, { fetchImpl, now }) : token && pid ? createStoreWithToken(token, pid, { fetchImpl }) : null);
}

/** 対象外の内訳。氏名は出さず、件数だけにする */
function whyCounts(list) {
  const n = (k) => list.filter((s) => s.kind === k).length, more = [['same', '同じ氏名が複数'], ['mix', '紐付けの食い違い'], ['gone', '週次面談に未登録か管理終了']].filter(([k]) => n(k)).map(([k, l]) => `／${l}：${n(k)}名`).join('');
  return `紐付け候補なし：${n('none')}名／その月のeligible-membersに不在：${n('absent')}名${more}`;
}

/** queue があるときは、その人の分だけを取得する */
async function sync({ env, config, now = new Date(), fetchImpl = fetch, wait = sleep, log = console.log, store, queue = null }) {
  const inspect = env.INSPECT === '1', dry = env.DRY_RUN === '1';
  // 公開リポジトリの実行ログに氏名を残さないため、人数だけを出す
  const quiet = env.MV_NIPPO_QUIET_LOGS === '1';
  // 画面の「氏名紐付け」があるので、共有データを読めるときは対応表の people が空でもよい
  const sa = env.FIREBASE_SERVICE_ACCOUNT_JSON, accessToken = String(env.FIREBASE_ACCESS_TOKEN ?? '').trim(), projectId = String(env.FIREBASE_PROJECT_ID ?? '').trim();
  const canRead = !!(store || sa || (accessToken && projectId));
  const { people, fields } = checkConfig(config, { needFields: !inspect, allowEmpty: !inspect && canRead });
  const real = jstDate(now), today = env.TARGET_DATE || real;
  if (!realDate(today) || today > real) throw new SyncError('config', 'TARGET_DATE は今日までの日付を YYYY-MM-DD で入れてください');
  const period = periodOf(today);
  // 即時取得では過去分を読まない
  const from = inspect || queue ? [] : monthsFrom(env.BACKFILL_FROM, real), fill = from.length > 0; // 日付で指定したときは、空の週と項目だけを埋める
  const past = fill ? from : inspect || queue ? [] : recentMonths(real, backMonths(env.BACKFILL_MONTHS)), oldest = recentMonths(real, MAX_BACK_MONTHS)[0];
  if (period.months.some((m) => m < oldest)) throw new SyncError('config', `TARGET_DATE で読めるのは、直近${MAX_BACK_MONTHS}か月分までです`);
  period.midMonth = today < real && period.asOf < monthEnd(period.month); // 月間の合計は取得した時点の値しか分からない
  let headers = authHeaders(env);
  if (!inspect && !dry && !canRead) throw new SyncError('config', '環境変数 FIREBASE_SERVICE_ACCOUNT_JSON、または FIREBASE_ACCESS_TOKEN と FIREBASE_PROJECT_ID を設定してください');
  log(`対象：${period.week}の週、${period.asOf}まで（月間は${period.month}）${dry ? '　DRY_RUNのため書き込みません' : ''}`);

  const db = await openStore(store, env, fetchImpl, now), trial = env.TRIAL === '1';
  let renew = null;
  // Cookie の中のログインは短い時間で切れるので、使う前に更新する（共有データを読めない環境では、今までどおり固定の Cookie を使う）
  if (env.MV_NIPPO_COOKIE && !String(env.MV_NIPPO_AUTH_TOKEN ?? '').trim() && (db?.session || trial)) {
    const login = { cookie: env.MV_NIPPO_COOKIE, store: db?.session, fetchImpl, wait, now, log, key: String(env.MV_NIPPO_SUPABASE_KEY ?? '').trim() };
    const live = await liveCookie({ ...login, readonly: trial });
    if (live) { headers = { ...headers, cookie: live }; renew = trial ? async () => { throw trialStop(); } : (bad) => liveCookie({ ...login, bad }); }
  }
  const api = createApi({ headers, fetchImpl, wait, renew, log });
  const lists = {};
  for (const m of period.months) lists[m] = await api.members(m);
  // 月締め：毎朝の集計だけで行う。3日の朝などで前月を読まない日は、まだ締めていない人の分だけ足して読む
  const closing = inspect || queue ? '' : closingMonth(today);
  const uniq = (ms) => [...new Map(ms.flatMap((m) => lists[m]).map((x) => [x.id, x])).values()];
  const members = uniq(period.months);
  for (const m of past) if (!lists[m]) lists[m] = await api.members(m);
  if (past.length) log(`過去分：${past[0]}から${past[past.length - 1]}まで（${past.length}か月）`);

  if (inspect) {
    const p = matchPeople(people, null, members).matched[0];
    if (!p) throw new SyncError('config', '対応表の人が MV日報の一覧に見つかりません');
    const r = await api.monthly(p.personId, Object.keys(lists).find((m) => lists[m].some((x) => x.id === p.personId)));
    log(JSON.stringify({ days: shapeOf(r.days[0]), totals: shapeOf(r.totals), sales_target: typeof r.sales_target, sync: shapeOf(r.sync) }, null, 2));
    return { code: EXIT.ok };
  }

  let doc = db ? await db.read() : null;
  if (doc && !doc.state.master.blank) log('注意：週次面談は試作データのままです。画面から登録した新人だけを対象にします');
  if (!doc) log('注意：共有データを読んでいないため、週次面談への登録は確かめていません');
  const targets = doc ? mergePeople(people, doc.state) : people;
  if (!targets.length) throw new SyncError('config', '集計する新人がいません。週次面談の「氏名紐付け」で登録するか、対応表の people に書いてください');
  const found = matchPeople(targets, doc ? traineesOf(doc.state) : null, members);
  if (past.length) {
    // 今の一覧にいない人は、過去の月の一覧でも探す（今の一覧で決まった人には影響させない）
    const lost = found.skipped.filter((s) => s.kind === 'none' || s.kind === 'absent');
    const again = matchPeople(lost.map((s) => s.person), doc ? traineesOf(doc.state) : null, uniq(Object.keys(lists)).filter((x) => !found.matched.some((p) => p.personId === x.id)));
    found.matched.push(...again.matched);
    found.skipped = found.skipped.filter((s) => !lost.includes(s)).concat(again.skipped);
  }
  const asked = (tid) => !queue || queue.some((x) => x.tid === tid);
  const askedNames = queue && new Set(traineesOf(doc.state).filter((t) => asked(t.tid)).map((t) => normName(t.name)));
  const matched = found.matched.filter((p) => asked(p.tid)), skipped = found.skipped.filter((s) => !askedNames || askedNames.has(normName(s.name)));
  if (quiet) { if (skipped.length) log(`対象外：${skipped.length}名（${whyCounts(skipped)}）`); }
  else skipped.forEach((s) => log(`対象外：${s.name}（${s.why}）`));

  if (fill && doc) {
    const M = doc.state.master, gone = Object.keys(M.added || {}).filter((id) => (M.ended || {})[id] && !(M.deleted || {})[id]).length;
    log(`過去分の対象：登録中の全員${traineesOf(doc.state).length}名（管理終了の${gone}名は除く）／紐付け済み${matched.length}名／紐付けできない人${skipped.filter((s) => s.kind !== 'gone').length}名`);
  }
  const toClose = (p) => !!closing && !(doc && isClosed(doc.state, p.tid, closing));
  if (closing && !lists[closing] && matched.some(toClose)) lists[closing] = await api.members(closing);
  // 対応表と週次面談の両方にいる人だけ、1人ずつ取得する
  const results = [], missed = new Set();
  let failed = 0;
  for (const p of matched) {
    try {
      const byMonth = {};
      for (const m of period.months) if (lists[m].some((x) => x.id === p.personId)) byMonth[m] = await api.monthly(p.personId, m);
      const b = buildValues(byMonth, fields, period);
      const old = {};
      for (const m of past) if (lists[m].some((x) => x.id === p.personId)) old[m] = byMonth[m] || await api.monthly(p.personId, m);
      const late = {}; // 締めるためだけに読んだ前月の分
      let work = null;
      if (toClose(p) && lists[closing].some((x) => x.id === p.personId)) {
        const r = byMonth[closing] || old[closing] || (late[closing] = await api.monthly(p.personId, closing));
        work = closingWork(r, fields, closing, today);
      }
      results.push({ ...p, ...b, work, detail: { ...buildDetail({ ...late, ...old }, fields, period), ...buildDetail(byMonth, fields, period) }, months: Object.keys(old), weeks: past.length ? buildPast(old, fields, past, period) : [] });
      const v = b.values, t = (k, u) => (v[k] == null ? '未入力' : `${v[k]}${u}`), f = (x) => (x == null ? '未算出' : x.toFixed(2));
      if (!quiet) log(`${p.appName}：今週 出勤${t('wkWorked', '日')}、獲得${t('wins', '件')}、獲得日率${f(rate2(v.winDays, v.wkWorked))}／今月 獲得${t('cum', '件')}、稼働${t('worked', '日')}、生産性${f(rate2(v.cum, v.worked))}、目標${b.target == null ? '未入力' : `${b.target}件`}`);
      if (!quiet) b.warns.forEach((w) => log(`　注意：${w}`));
    } catch (e) {
      // ログイン切れと項目名の食い違いは全員に関わるので、何も書かずに止める
      if (!(e instanceof SyncError) || e.kind !== 'network' || e.stop) throw e;
      failed++; missed.add(p.tid); if (!quiet) log(`取得できず：${p.appName}（${e.message}）`);
    }
  }
  if (quiet) log(`取得成功：${results.length}名／取得失敗：${failed}名`);
  const ahead = results.filter((r) => r.ahead);
  if (ahead.length) log(`新しい月（${ahead[0].ahead.month}）の月間目標：MV日報に入っている人${ahead.filter((r) => r.ahead.target != null).length}名／まだの人${ahead.filter((r) => r.ahead.target == null).length}名`);
  const done = (wrote) => ({ code: failed ? EXIT.partial : EXIT.ok, wrote, results, skipped, failed });
  if (!doc) return done(false);
  if (dry && !queue) {
    const C = await import('./count-check.mjs');
    const day = jstDate(now), mo = day.slice(0, 7), last = new Date(Date.parse(`${mo}-01T00:00:00Z`) - 864e5).toISOString().slice(0, 7);
    C.checkCounts(doc.state, results, past.length ? past : period.months, monthOfWeek).concat(C.oldLabels(doc.state), C.boxGoals(doc.state, mo, day), C.boxGoals(doc.state, last, day)).forEach((l) => log(l));
  }

  for (let i = 0; i < 4; i++) {
    if (i) { await wait(1000 * i); doc = await db.read(); }
    const state = structuredClone(doc.state), live = new Set(traineesOf(state).map((t) => t.tid)), lines = [];
    toSundayWeeks(state); // 以前の月曜始まりの記録が残っていれば、日曜始まりの週へそろえてから入れる
    let closed = 0, aligned = 0;
    let n = 0, nd = 0, keptCount = 0; // n：保存する人数（日時だけの人も含む）、nd：数値か明細が変わった人数
    const touched = Object.fromEntries(past.map((m) => [m, new Set()]));
    for (const r of results) {
      if (!live.has(r.tid)) continue;
      const changed = [], kept = [], add = (x) => { changed.push(...x.changed.filter((k) => !changed.includes(k))); kept.push(...x.kept.filter((k) => !kept.includes(k))); };
      const mvWas = state.master.mv || {};
      for (const x of r.weeks) {
        const values = { ...x.values };
        if (plannedSet(state, r.tid, x.month) || isClosed(state, r.tid, x.month)) delete values.planned;
        const a = applyValues(state, r.tid, x, { values, target: x.target }, now, fill); add(a);
        if (a.changed.length) touched[x.week.slice(0, 7)].add(r.tid);
      }
      // 締めた月の予定稼働日数には触れない（そろえた実働と、そのあとに人が直した値を残す）
      const { planned, ...rest } = r.values;
      add(applyValues(state, r.tid, period, { ...r, values: isClosed(state, r.tid, period.month) ? rest : r.values }, now));
      if (r.ahead) add(applyTarget(state, r.tid, r.ahead.month, r.ahead.target, now));
      const cl = closing ? closeMonth(state, r.tid, closing, r.work, now) : { closed: false, changed: false };
      if (cl.closed) closed++;
      if (cl.changed) { aligned++; if (!changed.includes('planned')) changed.push('planned'); }
      // 締めた月は残営業日が無いので0にする（予定を実働にそろえたのに、残りの日数が出たままにならないように）
      const days = Object.fromEntries(Object.entries(r.detail).map(([m, e]) => [m, isClosed(state, r.tid, m) && num(e.sum.rest) ? { ...e, sum: { ...e.sum, rest: 0 } } : e]));
      // 空を埋めるだけのときは、月末まで入っている過去の月の明細に触れない
      if (fill) for (const m of Object.keys(days)) if (!period.months.includes(m) && String(mvWas[`${r.tid}|${m}`]?.asOf || '') >= monthEnd(m)) delete days[m];
      const detail = applyDetail(state, r.tid, days, now);
      for (const m of r.months) { const k = `${r.tid}|${m}`, a = mvWas[k], b = (state.master.mv || {})[k]; if (!same({ d: a?.days, s: a?.sum }, { d: b?.days, s: b?.sum })) touched[m].add(r.tid); }
      if (changed.length || detail.saved || cl.closed) n++;
      if (changed.length || detail.data) { nd++; lines.push(`更新${dry ? '予定' : ''}：${r.appName}（${labels(changed) || '日別明細'}）`); }
      if (labels(kept)) { keptCount++; lines.push(`手入力を優先：${r.appName}（${labels(kept)}）`); }
    }
    if (quiet) lines.splice(0, lines.length, ...(nd ? [`更新${dry ? '予定' : ''}：${nd}名`] : []), ...(n > nd ? [`数値の変化なし（取得時刻だけ更新${dry ? '予定' : ''}）：${n - nd}名`] : []), ...(keptCount ? [`手入力を優先：${keptCount}名`] : []));
    if (closed) lines.push(`月締め ${closing}：確定${dry ? '予定' : ''}${closed}名（うち予定稼働日数を実働にそろえた人${aligned}名）`);
    // 過去分は、月ごとの人数だけを出す
    for (const m of past) {
      const inMonth = results.filter((r) => r.months.includes(m)).length, away = results.filter((r) => !r.months.includes(m)).map(() => ({ kind: 'absent' })).concat(skipped);
      lines.push(`過去分 ${m}：対象者${inMonth}名／更新${dry ? '予定' : ''}${touched[m].size}名／対象外${away.length}名${away.length ? `（${whyCounts(away)}）` : ''}${failed ? `／取得失敗${failed}名` : ''}`);
    }
    // 取り込めた人・MV日報に見つからない人・登録から外れた人の依頼を消す（見つからない人は毎朝の集計で探す）
    const miss = markMiss(state, matched, skipped);
    if (queue) settleQueue(state, queue, missed);
    else if (n) state.master.mvSync = { ...state.master.mvSync, allAt: jstStamp(now), ...(!failed && today === real && Number(jstStamp(now).slice(11, 13)) >= DAY_FROM ? { doneOn: real } : {}) };
    if ((!n && !queue && !miss) || dry) { lines.forEach((l) => log(l)); log(n ? `${n}名に更新があります（書き込みなし）` : '変わった数値がないため、書き込みません'); return done(false); }
    if (await db.write(state, doc.version)) { lines.forEach((l) => log(l)); log(!queue && !n ? '氏名の照合結果を保存しました' : queue && !n ? '変わった数値はありません。依頼を片付けました' : nd ? `${nd}名の数値を保存しました` : '取得時刻を保存しました'); return done(true); }
    log('ほかの人の保存と重なったため、読み直します');
  }
  throw new SyncError('network', 'ほかの人の保存と重なり続けたため、書き込みませんでした');
}

/* ---------- ログイン切れの通知（同じ認証情報につき1回だけ） ---------- */
export async function noticeOnce(file, env) {
  const id = createHash('sha256').update(`${env.MV_NIPPO_COOKIE ?? ''}\n${env.MV_NIPPO_AUTH_TOKEN ?? ''}`).digest('hex');
  let prev = null;
  try { prev = JSON.parse(await readFile(file, 'utf8')); } catch { /* まだ通知していない */ }
  if (prev?.id === id) return false;
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, JSON.stringify({ id, at: new Date().toISOString() }), { mode: 0o600 });
  return true;
}

/**
 * 試し実行の守り。本番として動くのは、GitHub Actions の main だけにする（手元で毎朝動かす場合は MV_NIPPO_PRODUCTION=1 を付ける）。
 * それ以外（ブランチからの手動実行や手元での実行）は、必ず DRY_RUN にし、本番のログインの更新と保存もしない
 */
export function guardEnv(env) {
  const real = env.GITHUB_ACTIONS === 'true' ? env.GITHUB_REF === 'refs/heads/main' : env.MV_NIPPO_PRODUCTION === '1';
  return real ? { ...env, TRIAL: '' } : { ...env, TRIAL: '1', DRY_RUN: '1' };
}

export async function main(env = process.env, opts = {}) {
  const quiet = env.MV_NIPPO_QUIET_LOGS === '1';
  const rawError = opts.error || console.error;
  const error = quiet ? (m) => rawError(String(m).replace(/(同じ氏名が2回あります|同じ personId が2回あります|personId で区別してください)：.*$/, '$1')) : rawError;
  const file = env.MV_NIPPO_STATE_FILE || path.join(homedir(), '.mv-nippo-sync', 'auth-notice.json');
  const trial = env.DRY_RUN === '1' || env.INSPECT === '1';
  try {
    let config = opts.config;
    if (!config) {
      const f = env.MV_NIPPO_NAME_MAP || fileURLToPath(new URL('./name-map.json', import.meta.url));
      try { config = JSON.parse(await readFile(f, 'utf8')); } catch { throw new SyncError('config', `対応表を読めません：${f}`); }
    }
    const r = await run({ env, ...opts, config });
    if (!trial) await rm(file, { force: true });
    return r.code;
  } catch (e) {
    if (!(e instanceof SyncError)) { error(`想定外のエラーで止まりました（${e?.name || 'Error'}）`); return EXIT.partial; }
    if (e.again) { error(`即時取得をまだ完了できません（通知済みのため、正常終了にします）：${e.message}`); return EXIT.ok; }
    if (e.kind === 'auth') {
      let first = true;
      if (!trial) try { first = await noticeOnce(file, env); } catch { error('通知済みの印を保存できません。直るまで毎回エラーで知らせます'); }
      error(first ? `[要対応] ${e.message}` : 'MV日報のログイン切れが続いています（通知済みのため、正常終了にします）');
      return first ? EXIT.auth : EXIT.ok;
    }
    error(`[停止] ${e.message}`);
    return e.kind === 'network' ? EXIT.network : EXIT.config;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const env = guardEnv(process.env);
  if (env.TRIAL) console.log('試し実行です（GitHub Actions の main 以外）。書き込まず、本番のログインも更新しません');
  process.exitCode = await main(env);
}
