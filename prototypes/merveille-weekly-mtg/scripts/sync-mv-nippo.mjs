/*
 * MV日報の全体実績を、週次面談の「今週の数値」に毎朝反映する。
 * Node 20 以上の標準機能だけで動く。MV日報は読み取りだけで、AIのAPIは使わない。
 * 認証情報は環境変数からだけ読み、画面にもファイルにも出さない。使い方は README-sync.md。
 */
import { createHash, createSign } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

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
export const mondayOf = (s) => addDays(s, -((new Date(`${s}T00:00:00Z`).getUTCDay() + 6) % 7));
const monthEnd = (m) => { const [y, n] = m.split('-').map(Number); return new Date(Date.UTC(y, n, 0)).toISOString().slice(0, 10); };
const realDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && addDays(s, 0) === s;
/**
 * 前日までを集計する。月曜の朝は、前の週（日曜まで）を締める。
 * month は画面の「今月」と同じ決め方（その週の月曜の2日前＝前週の土曜がある月）。
 */
export function periodOf(today) {
  const asOf = addDays(today, -1), week = mondayOf(asOf), month = addDays(week, -2).slice(0, 7);
  return { today, asOf, week, month, months: [...new Set([month, week.slice(0, 7), asOf.slice(0, 7)])] };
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
const REQUIRED = [['day', 'date'], ['day', 'worked'], ['day', 'wins'], ['totals', 'wins']];
// 日別明細と行動量の項目（すべて任意）。並びは画面の js/mv-nippo.js の COL と同じ
const DETAIL = ['visits', 'inter', 'face', 'main', 'inTalk', 'outTalk', 'inDeal', 'outDeal'];
const KNOWN = { day: ['date', 'worked', 'wins', 'plan', ...DETAIL], totals: ['wins', 'worked', 'planned', 'face', 'inHome', 'visits', 'main', 'outTalk', 'inDeal', 'outDeal', 'rest', 'fc', 'fcWd'] };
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
  const rawCookie = String(env.MV_NIPPO_COOKIE ?? '').trim(), rawToken = String(env.MV_NIPPO_AUTH_TOKEN ?? '').trim(); const cookieNl = (rawCookie.match(/[\r\n]+/g) || []).length; const cookie = rawCookie.replace(/[\r\n]+/g, '').trim(), token = rawToken.replace(/[\r\n]+/g, '').trim();
  if (!cookie && !token) throw new SyncError('config', '環境変数 MV_NIPPO_COOKIE か MV_NIPPO_AUTH_TOKEN を設定してください');
    if (cookieNl) { const names = cookie.split(';').map((p) => p.trim().split('=')[0]).filter(Boolean); console.log(`[調整] MV日報Cookieの改行を除去しました（改行箇所=${cookieNl}, 項目数=${names.length}, 長さ=${cookie.length}, has0=${names.includes('sb-merveille-auth-token.0')}, has1=${names.includes('sb-merveille-auth-token.1')}）`); }
  return { accept: 'application/json', ...(cookie ? { cookie } : {}), ...(token ? { authorization: `Bearer ${token.replace(/^Bearer\s+/i, '')}` } : {}) };
}
const expired = (why) => new SyncError('auth', `MV日報のログインが切れています（${why}）。ログインし直して、環境変数の認証情報を入れ替えてください`);

export function createApi({ headers, fetchImpl = fetch, wait = sleep }) {
  async function get(route, query) {
    const url = `${API}${route}?${new URLSearchParams(query)}`;
    for (let i = 0; ; i++) {
      let res;
      try {
        // 認証情報を別のサイトへ送らないよう、転送先には進まない
        res = await fetchImpl(url, { method: 'GET', headers, redirect: 'manual', signal: AbortSignal.timeout(30000) });
      } catch (e) {
        if (i < 2) { await wait(1000 * (i + 1)); continue; }
        throw new SyncError('network', `MV日報に接続できません（${route}）`);
      }
      if (res.status === 401 || res.status === 403) throw expired(String(res.status));
      if (res.status >= 300 && res.status < 400) throw expired('ログイン画面への転送');
      if ((res.status === 429 || res.status >= 500) && i < 2) { await wait(1000 * (i + 1)); continue; }
      if (!res.ok) throw new SyncError('network', `MV日報がエラーを返しました（${route}、${res.status}）`);
      const type = res.headers.get('content-type') || '';
      if (type.includes('text/html')) throw expired('ログイン画面が返った');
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
/** 週次面談に登録されていて、管理終了ではない新人 */
export function traineesOf(state) {
  const M = isObj(state?.master) ? state.master : {};
  return Object.entries(M.added || {})
    .filter(([id, t]) => /^[A-Za-z0-9_-]{1,64}$/.test(id) && isObj(t) && !(M.ended || {})[id])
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
  const matched = [], skipped = [];
  for (const p of people) {
    const skip = (why) => skipped.push({ name: p.appName, why });
    let tid = p.tid || '';
    if (trainees && !tid) {
      const t = trainees.filter((x) => normName(x.name) === normName(p.appName));
      if (t.length !== 1) { skip(t.length ? '週次面談に同じ氏名が2人以上います' : '週次面談に登録されていないか、管理終了です'); continue; }
      tid = t[0].tid;
    }
    const m = p.personId ? members.filter((x) => x.id === p.personId) : members.filter((x) => normName(x.name) === normName(p.displayName));
    if (m.length !== 1) { skip(m.length ? 'MV日報に同じ氏名が2人以上います。personId を入れてください' : 'MV日報の一覧に見つかりません'); continue; }
    if (p.personId && p.displayName && normName(m[0].name) !== normName(p.displayName)) { skip('personId と displayName が別の人を指しています'); continue; }
    if (matched.some((x) => x.personId === m[0].id)) { skip('MV日報の同じ人が、別の行にも割り当てられています'); continue; }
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
    if (['研修', '休', '休み', '欠勤', '有給', 'いいえ'].includes(t)) return false;
  }
  const n = toNum(v);
  if (n == null) throw new SyncError('schema', 'days の出勤の項目が、はい・いいえ・数・出勤状態（稼働など）のどれでもありません。対応表の fields.day.worked を確かめてください');
  return n > 0;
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

  // 今週：月曜から前日まで。月をまたぐ週は両方の月の日別を合わせる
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
  return { values: v, target: r ? read('月間目標', r.sales_target) : null, warns };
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
      days.push([Number(date.slice(8)), !hasStatus && (w == null || w === '') ? null : dayWorkedOf(d, need) ? 1 : 0, ...['plan', 'wins', ...DETAIL].map((k) => toInt(need(d, 'day', k)))]);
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

/* ---------- 週次面談への反映 ---------- */
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
/** 前回この処理が入れた値から変わっていれば、人が直したとみなして残す */
const mayWrite = (cur, last) => (last === undefined ? cur == null : same(cur, last));

/** state を直接書き換え、変わった項目を返す。変わる項目が無ければ何も書き換えない */
export function applyValues(state, tid, period, { values, target }, now) {
  const M = state.master, key = `${tid}|${period.week}`, tkey = `${tid}|${period.month}`;
  const cur = (M.metrics || {})[key] || {}, SY = isObj(M.mvSync) ? M.mvSync : {};
  const last = { ...((SY.metrics || {})[key] || {}) }, next = { ...cur }, man = cur.manual || {};
  const changed = [], kept = [];
  const put = (k, v) => {
    if (v == null) return false;
    if (same(cur[k], v)) { last[k] = v; return true; }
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
    .filter(([k, m]) => k.startsWith(`${tid}|`) && k !== key && addDays(k.slice(-10), -2).slice(0, 7) === period.month && num(m?.planned))
    .sort(([a], [b]) => { const x = a < key, y = b < key; return x !== y ? (x ? -1 : 1) : x ? (a < b ? 1 : -1) : (a < b ? -1 : 1); })[0]?.[1].planned;
  if (num(next.prod) && num(planned)) put('fc', Math.round(next.prod * Math.round(planned)));

  const lastT = (SY.targets || {})[tkey], curT = (M.targets || {})[tkey];
  let setT = false;
  if (target != null && !same(curT, target)) { if (mayWrite(curT, lastT)) { setT = true; changed.push('target'); } else kept.push('target'); }
  if (!changed.length) return { changed, kept };

  next.month = next.month || period.month;
  M.metrics = { ...M.metrics, [key]: next };
  if (setT) M.targets = { ...M.targets, [tkey]: target };
  const targets = { ...SY.targets, ...(target != null && (setT || same(curT, target)) ? { [tkey]: target } : {}) };
  M.mvSync = { ...SY, metrics: { ...SY.metrics, [key]: last }, targets };
  // 記録は週ごとに1件だけ持ち、毎朝増やさない（共有データの大きさを抑える）
  state.wk = isObj(state.wk) ? state.wk : {};
  const r = (state.wk[key] = isObj(state.wk[key]) ? state.wk[key] : {}), ts = jstStamp(now);
  r.imp = { name: BY_LABEL, ts };
  r.log = (Array.isArray(r.log) ? r.log : []).filter((e) => e?.f !== 'mvSync');
  r.log.push({ g: 'num', f: 'mvSync', name: BY_LABEL, email: '', ts, text: `MV日報から${period.asOf}までの全体実績を反映` });
  return { changed, kept };
}

/** 日別明細と集計した日時を入れる。同じ日の2回目で中身も同じなら何も変えない */
export function applyDetail(state, tid, detail, now) {
  const M = state.master, at = jstStamp(now), MV = isObj(M.mv) ? { ...M.mv } : {};
  let changed = false;
  for (const [month, e] of Object.entries(detail || {})) {
    const key = `${tid}|${month}`, { at: was, ...cur } = isObj(MV[key]) ? MV[key] : {};
    if (same({ asOf: cur.asOf, days: cur.days, sum: cur.sum }, e) && String(was || '').slice(0, 10) >= at.slice(0, 10)) continue;
    MV[key] = { at, ...e }; changed = true;
  }
  if (!changed) return false;
  Object.keys(MV).filter((k) => k.startsWith(`${tid}|`)).sort().slice(0, -KEEP_MONTHS).forEach((k) => delete MV[k]);
  M.mv = MV;
  M.mvSync = { ...(isObj(M.mvSync) ? M.mvSync : {}), at };
  return true;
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
  };
}


/* ---------- 本体 ---------- */
const LABEL = { wkWorked: '今週の出勤日数', wins: '今週の獲得件数', winDays: '契約できた日数', cum: '今月の獲得件数', worked: '実稼働日数', planned: '予定稼働日数', face: '対面件数', inHome: '宅内商談件数', prod: '生産性', fc: '着地予測', target: '月間目標', asOf: '集計日' };
const labels = (ks) => ks.filter((k) => LABEL[k]).map((k) => LABEL[k]).join('、');
/** 値は出さず、項目名と種類だけを出す */
export function shapeOf(o) {
  return Object.fromEntries(Object.entries(isObj(o) ? o : {}).filter(([k]) => !/^(one_day_|morning_)/.test(k)).map(([k, v]) => [k, v === null ? '空' : Array.isArray(v) ? '一覧' : isObj(v) ? shapeOf(v) : typeof v]));
}

export async function run({ env, config, now = new Date(), fetchImpl = fetch, wait = sleep, log = console.log, store }) {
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
  period.midMonth = today < real && period.asOf < monthEnd(period.month); // 月間の合計は取得した時点の値しか分からない
  const api = createApi({ headers: authHeaders(env), fetchImpl, wait });
  if (!inspect && !dry && !canRead) throw new SyncError('config', '環境変数 FIREBASE_SERVICE_ACCOUNT_JSON、または FIREBASE_ACCESS_TOKEN と FIREBASE_PROJECT_ID を設定してください');
  log(`対象：${period.week}の週、${period.asOf}まで（月間は${period.month}）${dry ? '　DRY_RUNのため書き込みません' : ''}`);

  const lists = {};
  for (const m of period.months) lists[m] = await api.members(m);
  const members = [...new Map(Object.values(lists).flat().map((x) => [x.id, x])).values()];

  if (inspect) {
    const p = matchPeople(people, null, members).matched[0];
    if (!p) throw new SyncError('config', '対応表の人が MV日報の一覧に見つかりません');
    const r = await api.monthly(p.personId, Object.keys(lists).find((m) => lists[m].some((x) => x.id === p.personId)));
    log(JSON.stringify({ days: shapeOf(r.days[0]), totals: shapeOf(r.totals), sales_target: typeof r.sales_target, sync: shapeOf(r.sync) }, null, 2));
    return { code: EXIT.ok };
  }

  const db = store || (sa ? await createStore(sa, { fetchImpl, now }) : accessToken && projectId ? createStoreWithToken(accessToken, projectId, { fetchImpl }) : null);
  let doc = db ? await db.read() : null;
  if (doc && !doc.state.master.blank) log('注意：週次面談は試作データのままです。画面から登録した新人だけを対象にします');
  if (!doc) log('注意：共有データを読んでいないため、週次面談への登録は確かめていません');
  const targets = doc ? mergePeople(people, doc.state) : people;
  if (!targets.length) throw new SyncError('config', '集計する新人がいません。週次面談の「氏名紐付け」で登録するか、対応表の people に書いてください');
  const { matched, skipped } = matchPeople(targets, doc ? traineesOf(doc.state) : null, members);
  if (quiet) { if (skipped.length) log(`対象外：${skipped.length}名`); }
  else skipped.forEach((s) => log(`対象外：${s.name}（${s.why}）`));

  // 対応表と週次面談の両方にいる人だけ、1人ずつ取得する
  const results = [];
  let failed = 0;
  for (const p of matched) {
    try {
      const byMonth = {};
      for (const m of period.months) if (lists[m].some((x) => x.id === p.personId)) byMonth[m] = await api.monthly(p.personId, m);
      const b = buildValues(byMonth, fields, period);
      results.push({ ...p, ...b, detail: buildDetail(byMonth, fields, period) });
      const v = b.values, t = (k, u) => (v[k] == null ? '未入力' : `${v[k]}${u}`), f = (x) => (x == null ? '未算出' : x.toFixed(2));
      if (!quiet) log(`${p.appName}：今週 出勤${t('wkWorked', '日')}、獲得${t('wins', '件')}、獲得日率${f(rate2(v.winDays, v.wkWorked))}／今月 獲得${t('cum', '件')}、稼働${t('worked', '日')}、生産性${f(rate2(v.cum, v.worked))}、目標${b.target == null ? '未入力' : `${b.target}件`}`);
      if (!quiet) b.warns.forEach((w) => log(`　注意：${w}`));
    } catch (e) {
      // ログイン切れと項目名の食い違いは全員に関わるので、何も書かずに止める
      if (!(e instanceof SyncError) || e.kind !== 'network') throw e;
      failed++; if (!quiet) log(`取得できず：${p.appName}（${e.message}）`);
    }
  }
  if (quiet) log(`取得成功：${results.length}名／取得失敗：${failed}名`);
  const done = (wrote) => ({ code: failed ? EXIT.partial : EXIT.ok, wrote, results, skipped, failed });
  if (!doc) return done(false);

  for (let i = 0; i < 4; i++) {
    if (i) { await wait(1000 * i); doc = await db.read(); }
    const state = structuredClone(doc.state), live = new Set(traineesOf(state).map((t) => t.tid)), lines = [];
    let n = 0, keptCount = 0;
    for (const r of results) {
      if (!live.has(r.tid)) continue;
      const { changed, kept } = applyValues(state, r.tid, period, r, now), detail = applyDetail(state, r.tid, r.detail, now);
      if (changed.length || detail) { n++; lines.push(`更新${dry ? '予定' : ''}：${r.appName}（${labels(changed) || '日別明細'}）`); }
      if (labels(kept)) { keptCount++; lines.push(`手入力を優先：${r.appName}（${labels(kept)}）`); }
    }
    if (quiet) lines.splice(0, lines.length, ...(n ? [`更新${dry ? '予定' : ''}：${n}名`] : []), ...(keptCount ? [`手入力を優先：${keptCount}名`] : []));
    if (!n || dry) { lines.forEach((l) => log(l)); log(n ? `${n}名に更新があります（書き込みなし）` : '変わった数値がないため、書き込みません'); return done(false); }
    if (await db.write(state, doc.version)) { lines.forEach((l) => log(l)); log(`${n}名の数値を保存しました`); return done(true); }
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

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = await main();
