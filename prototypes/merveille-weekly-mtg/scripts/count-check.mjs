/**
 * 契約件数の照合。DRY_RUN のときに、画面と同じ計算で出した件数が合っているかを確かめる。
 * 読み取りだけ。公開リポジトリの実行ログに残るので、氏名は出さず、番号と件数だけを出す。
 */
const num = (v) => typeof v === 'number' && isFinite(v), isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const add = (s, n) => new Date(Date.parse(`${s}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
export function diagnose(state, results, months, log) {
  const M = state.master;
  results.forEach((r, i) => {
    for (const mo of months) {
      const e = (M.mv || {})[`${r.tid}|${mo}`], f = r.detail[mo];
      if (!e && !f) continue;
      const S = (x) => (x ? x.days.reduce((a, d) => a + (d[3] || 0), 0) : '-'), dup = e ? e.days.length - new Set(e.days.map((d) => d[0])).size : 0;
      log(`${i + 1} ${mo} 保存の日別${S(e)}／保存の累計${e?.sum?.wins ?? '-'}／最新の日別${S(f)}／最新の累計${f?.sum?.wins ?? '-'}／同じ日の重複${dup}／保存は${(e?.asOf || '-').slice(5)}まで／最新は${(f?.asOf || '-').slice(5)}まで`);
      if ((M.targets || {})[`${r.tid}|${mo}`] === 30 && mo === '2026-12') {
        const L = (x) => (x ? x.days.filter((d) => d[3]).map((d) => `${d[0]}日${d[3]}${d[2] === null ? '' : ''}${d[1] === 1 ? '' : '(出勤以外)'}`).join('・') : '-');
        log(`　保存の日別：${L(e)}`); log(`　最新の日別：${L(f)}`);
      }
    }
    for (const [k, m] of Object.entries(M.metrics || {})) {
      const [tid, w] = [k.slice(0, -11), k.slice(-10)];
      if (tid !== r.tid || w < add(`${months[0]}-01`, -6) || !isObj(m)) continue;
      const rows = months.flatMap((mo) => ((M.mv || {})[`${tid}|${mo}`]?.days || []).map((d) => [`${mo}-${String(d[0]).padStart(2, '0')}`, d[3]])).filter(([d]) => d >= w && d <= add(w, 6));
      const s = rows.reduce((a, [, n]) => a + (n || 0), 0), hc = Object.values(m.hitCounts || {}).reduce((a, n) => a + n, 0);
      if ((num(m.wins) && m.wins !== s) || (m.hitDays && hc !== s)) log(`　${i + 1} ${w.slice(5)}の週 日別${s}／週の記録${m.wins ?? '-'}／週の記録の日ごと${m.hitDays ? hc : '-'}${m.manual ? `／手入力あり` : ''}`);
    }
  });
}
