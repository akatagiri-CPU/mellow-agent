/*
 * 週の区切り：日曜始まり（日曜から土曜まで）。週のキーは、その週の日曜の日付（YYYY-MM-DD）。
 * 以前は月曜始まりで保存していたため、読み込んだときに月曜のキーを前日の日曜へ移す。
 * 同じ週の記録が両方にあるときは統合し、記入した文はどちらも残す。何度実行しても結果は同じ。
 * scripts/sync-mv-nippo.mjs にも同じ処理がある（scripts だけを取り出して動かすため）。直すときは両方を直す（試験で一致を確かめている）。
 */
(function (g) {
  const MV = (g.MV = g.MV || {});
  const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
  const DAY = /^\d{4}-\d{2}-\d{2}/;
  /** その日を含む週の日曜 */
  function weekStart(s) {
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
  function toSundayWeeks(st) {
    if (!isObj(st)) return 0;
    const M = isObj(st.master) ? st.master : {};
    let n = moveKeys(st.wk, mergeRec) + moveKeys(M.metrics, mergeNum) + moveKeys((M.mvSync || {}).metrics, mergeNum);
    [st.prom, st.com, M.nx].forEach((m) => { if (isObj(m)) Object.values(m).forEach((x) => { if (isObj(x) && !none(x.wk) && fix(x.wk) !== x.wk) { x.wk = fix(x.wk); n++; } }); });
    return n;
  }
  MV.weekStart = weekStart;
  MV.toSundayWeeks = toSundayWeeks;
})(typeof window === 'undefined' ? globalThis : window);
