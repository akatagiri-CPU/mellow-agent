/**
 * 契約件数の照合。DRY_RUN のときに、カレンダーの日別・見出しの契約合計・週グラフ・MV日報の月間累計が合っているかを確かめる。
 * 計算は画面と同じ js/mv-nippo.js の counter を使う。読み取りだけで、公開リポジトリの実行ログに残るため、氏名は出さず番号と件数だけを出す。
 */
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const ctx = vm.createContext({ window: {} });
vm.runInContext(readFileSync(new URL('../js/mv-nippo.js', import.meta.url), 'utf8'), ctx);
const { counter } = ctx.window.MV.nippo;
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const add = (s, n) => new Date(Date.parse(`${s}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);

/** results は取得できた人（detail は MV日報の最新の1か月分）。返り値はログに出す行 */
export function checkCounts(state, results, months, monthOf) {
  const M = state.master, metrics = isObj(M.metrics) ? M.metrics : {}, out = ['契約件数の照合（番号は並び順。氏名は出さない）'];
  let n = 0, ng = 0, lost = 0, wn = 0, wng = 0, old = 0;
  results.forEach((r, i) => {
    const entry = (mo) => (M.mv || {})[`${r.tid}|${mo}`] || null, met = (w) => metrics[`${r.tid}|${w}`] || null;
    const weeks = Object.keys(metrics).filter((k) => k.slice(0, -11) === r.tid && isObj(metrics[k])).map((k) => k.slice(-10)).sort(), c = counter({ entry, met, weeks, monthOf });
    for (const mo of months) {
      const e = entry(mo), now = r.detail?.[mo];
      if (!e) continue;
      const x = c.month(mo), live = now?.sum?.wins, good = x.cum === x.days && x.all === x.days && (live == null || live === x.cum);
      n++; lost += x.lost; if (!good) ng++;
      out.push(`${i + 1}番 ${Number(mo.slice(5))}月：日別${x.days}／見出し${x.all}／月間累計${x.cum ?? 'なし'}／MV日報の最新${live ?? 'なし'}${x.lost ? `／日付不明${x.lost}` : ''}${good ? '' : '　不一致'}`);
    }
    for (const w of weeks) {
      const end = add(w, 6), days = [...new Set([w.slice(0, 7), end.slice(0, 7)])];
      if (!days.every((mo) => months.includes(mo) && entry(mo))) continue;
      // カレンダーのマスに出る日ごとの件数を足して、グラフの棒と比べる
      const s = days.flatMap((mo) => Object.entries(c.month(mo).hit)).filter(([d]) => d >= w && d <= end).reduce((a, [, v]) => a + v, 0), g = c.week(w), m = met(w).wins;
      wn++; if ((g ?? 0) !== s) { wng++; out.push(`${i + 1}番 ${w.slice(5)}の週：日別${s}／グラフ${g}　不一致`); }
      if (typeof m === 'number' && m !== s) old++;
    }
  });
  return out.concat(`月ごと：${n}件中 一致${n - ng}・不一致${ng}（日付不明 合計${lost}件）`, `週グラフとカレンダー：${wn}週中 一致${wn - wng}・不一致${wng}`, `週の記録（週報の数値）が日別と違う週：${old}週`);
}

/** 以前の区分ラベルが付いたままの人数。画面の付け替え（app.js の moveLabels）の対象を、氏名を出さずに数える */
export function oldLabels(state) {
  const M = state.master, E = isObj(M.edits) ? M.edits : {}, A = isObj(M.added) ? M.added : {}, n = { 'インハウス': [0, 0], '協力店': [0, 0], '協力会社': [0, 0] }, now = { 'インハウス（自社）': 0, 'インハウス（代理店）': 0, 'アウト（代理店）': 0, '未設定': 0, 'ほか': 0 };
  for (const id of new Set([...Object.keys(A), ...Object.keys(E)])) {
    const l = String({ ...A[id], ...E[id] }.label ?? '').trim();
    if ((M.deleted || {})[id]) continue;
    if (!Object.hasOwn(n, l)) { now[!l ? '未設定' : Object.hasOwn(now, l) ? l : 'ほか']++; continue; }
    n[l][0]++; if ((M.ended || {})[id]) n[l][1]++;
  }
  const O = isObj(M.opts) ? M.opts : {}, has = (v) => Object.keys(n).some((k) => String(v ?? '').includes(k)), ids = [...new Set([...Object.keys(A), ...Object.keys(E)])].filter((id) => !(M.deleted || {})[id]).map((id) => ({ ...A[id], ...E[id] }));
  const tail = `。以前の3つのうち選択肢に残る数${(Array.isArray(O.label) ? O.label : []).filter((v) => Object.hasOwn(n, v)).length}、箱の名前からの写し${Array.isArray(O.label) ? '済み' : 'まだ'}、箱の名前に以前の言葉がある未設定の人${ids.filter((t) => !String(t.label ?? '').trim() && has(t.dept)).length}名`;
  return `以前の区分ラベルの人数：${Object.entries(n).map(([k, [a, e]]) => `${k}${a}名${e ? `（うち管理終了${e}名）` : ''}`).join('／')}（ほかの人：${Object.entries(now).map(([k, v]) => `${k}${v}名`).join('／')}）${tail}`;
}

/**
 * 課とグループの今月の目標（画面の orgSum と同じ数え方：メンバーとリーダー本人の個人目標の合計。教育担当、稼働前、管理終了は足さない）。
 * 公開の実行ログに残るため、名前は番号だけの箱（1-1、三課 など）に限って出し、ほかは「課」「グループ」とだけ書く
 */
export function boxGoals(state, mo, today) {
  const M = state.master, O = isObj(M.org) ? M.org : {}, N = isObj(O.nodes) ? O.nodes : {}, mem = isObj(O.mem) ? O.mem : {}, E = isObj(M.edits) ? M.edits : {}, A = isObj(M.added) ? M.added : {}, D = M.tgdef || {};
  const cm = Object.keys(D).filter((k) => k <= mo && Number.isFinite(D[k])).sort().pop();
  const goal = (id) => { const t = { ...A[id], ...E[id] }, v = (M.targets || {})[`${id}|${mo}`] ?? (cm ? D[cm] : null); return (M.ended || {})[id] || (M.deleted || {})[id] || !(id in A) || ((O.edu || {})[id] === true && N[mem[id]].lead === id) || String(t.start || '') > today || !Number.isFinite(v) ? null : Math.round(v); };
  const id0 = (id) => id in A && !(M.ended || {})[id] && !(M.deleted || {})[id] && !(String({ ...A[id], ...E[id] }.start || '') > today) && !((O.edu || {})[id] === true);
  const sum = (l) => { const v = l.filter((x) => x != null); return v.length ? v.reduce((a, b) => a + b, 0) : null; }, kids = (id) => Object.values(N).filter((n) => (n.parent || '') === id).sort((a, b) => (a.ord || 0) - (b.ord || 0) || (a.id < b.id ? -1 : 1));
  const of = (n) => sum(Object.keys(mem).filter((t) => mem[t] === n.id).map(goal).concat(kids(n.id).map(of))), KIND = { hq: '本社', dept: '課', group: 'グループ' }, out = [`課とグループの${Number(mo.slice(5))}月の目標（個人目標の合計。名前は番号だけの箱に限る）`];
  const on = Object.keys(mem).filter((t) => id0(t)); out.push(`　組織にいる稼働中の人${on.length}名のうち、この月の目標がある人${on.filter((t) => goal(t) != null).length}名`);
  const go = (n, d) => { const nm = String(n.name || ''), v = of(n), p = ((n.m || {})[mo] || {}).plan; out.push(`${'　'.repeat(d)}${/^[\d一二三四五六七八九十]+(-\d+)?(課|グループ)?$/.test(nm) ? nm : KIND[n.kind] || '箱'}：目標${v ?? 'なし'}${v == null ? '' : '件'}（以前の計画${p == null ? 'なし' : `${p}件`}）`); kids(n.id).forEach((k) => go(k, d + 1)); };
  kids('').forEach((n) => go(n, 0)); return out;
}
