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
