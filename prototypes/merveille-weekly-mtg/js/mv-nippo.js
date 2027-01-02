/*
 * MV日報の実績の計算と表示（週報ページの一番上の欄、日別明細の拡大表示）。
 * 保存先は共有データの master.mv["新人の番号|YYYY-MM"] = { asOf, days, sum }。scripts/sync-mv-nippo.mjs が毎朝入れる。
 *   days：1日1行の並び [日, 稼働, 計画, 獲得, 訪問, インターホン, 総対面, 主権対面, 宅内商談, 宅外商談, 宅内契約, 宅外契約]。空は null（0とは区別する）
 *         稼働は 1（稼働）・0（休み）・'研修'・null。研修は稼働日数に数えない
 *   sum ：月の合計（work, wins, visits など）と、残営業日 rest・合算予実 fc・曜日別予実 fcWd。無い項目は日別から計算するか、「-」（つながっていない人は「未連携」）と出す
 */
(function () {
  const MV = (window.MV = window.MV || {});
  const COL = ['d', 'work', 'plan', 'wins', 'visits', 'inter', 'face', 'main', 'inTalk', 'outTalk', 'inDeal', 'outDeal'];
  const num = (v) => typeof v === 'number' && isFinite(v);
  const val = (v) => (num(v) && v >= 0 ? v : null);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const WD = '日月火水木金土';
  const wdOf = (s) => new Date(s + 'T00:00').getDay();
  /** 値の状態。未連携（MV日報とつながっていない）・-（つながっているが値が空）・0（記録があって0）を分けて見せる */
  const NOLINK = '<em class="na nolink" title="MV日報とまだつながっていません">未連携</em>', BLANK = '<em class="na" title="値がまだ入っていません">-</em>';
  const n0 = (v, u = '', na = BLANK) => (num(v) ? (Math.round(v) === 0 ? `<em class="z0">0${u}</em>` : Math.round(v).toLocaleString('ja-JP') + u) : na);
  const pct = (a, b) => (num(a) && b > 0 ? ((a / b) * 100).toFixed(2) + '%' : '-');
  const rate = (a, b) => (num(a) && b > 0 ? Math.round((a / b + Number.EPSILON) * 100) / 100 : null);
  const r2 = (v) => (num(v) ? v.toFixed(2) : '<span class="na">未算出</span>');
  const add2 = (a, b) => (num(a) || num(b) ? (a || 0) + (b || 0) : null);
  /** 項目が1日も入っていなければ null。1日でも入っていれば合計 */
  const total = (rows, k) => { const v = rows.map((r) => r[k]).filter(num); return v.length ? v.reduce((a, b) => a + b, 0) : null; };

  /** 保存されている1か月分を、日付つきの行にする。形が違う行は使わない */
  function rowsOf(e, month) {
    return (e && Array.isArray(e.days) ? e.days : []).filter((a) => Array.isArray(a) && Number.isInteger(a[0]) && a[0] >= 1 && a[0] <= 31).map((a) => {
      const o = { date: month + '-' + String(a[0]).padStart(2, '0') };
      COL.slice(1).forEach((k, i) => { o[k] = val(a[i + 1]); });
      if (a[1] === '研修') { o.work = 0; o.training = true; }
      return o;
    }).sort((a, b) => (a.date < b.date ? -1 : 1));
  }
  const nextDay = (s, n) => { const d = new Date(s + 'T00:00'); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  /** 週の記録で選んだ日ごとの契約件数。件数の無い日は1件 */
  const hitCnt = (m) => { const o = {}, hc = (m && m.hitCounts) || {}; (m && Array.isArray(m.hitDays) ? m.hitDays : []).forEach((d) => { const n = Math.round(hc[d]); o[d] = n >= 1 ? n : 1; }); return o; };
  /**
   * 契約件数の数え方。カレンダー、見出しの合計、週のグラフ、本番データの照合が、どれもこれを使う。
   * c = { entry(月)：MV日報の1か月分, met(週)：週の記録, weeks：週の一覧, monthOf(週)：週を数える月 }
   * MV日報の日別の記録がある週はその値だけを使い、無い週だけ、週の記録で選んだ日を使う（同じ週で両方を混ぜない）
   */
  function counter(c) {
    const cache = {}, rows = (mo) => (cache[mo] = cache[mo] || rowsOf(c.entry(mo), mo));
    const inWeek = (x) => { const end = nextDay(x, 6); return [...new Set([x.slice(0, 7), end.slice(0, 7)])].flatMap(rows).filter((r) => r.date >= x && r.date <= end); };
    const linked = (x) => inWeek(x).some((r) => num(r.work) || num(r.wins)), cnt = (v) => num(v) && Math.round(v) > 0;
    /** work：出勤した日、hit：日ごとの件数、days：日別の合計、lost：月間累計のうち日別に出ていない件数、all：見出しの契約合計、nodate：日付未選択の週の数 */
    function month(mo) {
      const work = new Set(), hit = {}, e = c.entry(mo);
      let nodate = 0;
      rows(mo).forEach((r) => { if (r.work > 0) work.add(r.date); if (r.wins > 0) hit[r.date] = Math.round(r.wins); });
      c.weeks.forEach((wk) => {
        const m = c.met(wk); if (!m || linked(wk)) return;
        const wd = Array.isArray(m.workDays) ? m.workDays : null, hd = Array.isArray(m.hitDays) ? m.hitDays : null, hc = hitCnt(m), here = (d) => String(d).slice(0, 7) === mo && d >= wk && d <= nextDay(wk, 6);
        (wd || []).forEach((d) => { if (here(d)) work.add(d); });
        (hd || []).forEach((d) => { if (here(d)) hit[d] = hc[d]; });
        if (c.monthOf(wk) === mo && ((!wd && cnt(m.wkWorked)) || (!hd && (cnt(m.winDays) || cnt(m.wins))))) nodate++;
      });
      const days = Object.values(hit).reduce((a, n) => a + n, 0), cum = val(((e && e.sum) || {}).wins), lost = cum == null ? 0 : Math.max(0, Math.round(cum) - days);
      return { work, hit, days, cum, lost, all: days + lost, nodate };
    }
    /** その週の獲得件数。日ごとの記録が無い週だけ、週の数値を使う */
    function week(x) {
      const m = c.met(x) || {}, end = nextDay(x, 6);
      if (!linked(x) && !(Array.isArray(m.hitDays) && m.hitDays.length)) return num(m.wins) ? Math.round(m.wins) : null;
      const ds = [...new Set([x.slice(0, 7), end.slice(0, 7)])].flatMap((mo) => Object.entries(month(mo).hit)).filter(([d]) => d >= x && d <= end);
      if (!ds.length && !inWeek(x).some((r) => num(r.wins))) return null; // 件数がどの日も空の週は、0件とは出さない
      return ds.reduce((a, [, n]) => a + n, 0);
    }
    return { month, week };
  }
  const workDays = (rows) => rows.filter((r) => r.work > 0).length;
  const SUMK = ['wins', 'visits', 'face', 'main', 'inTalk', 'outTalk', 'inDeal', 'outDeal'];

  /**
   * c = { month, week, entry, rows（前後の月を含む日別の行）, sup, fb（週の数値の記録。MV日報がまだ無いときに使う）, target }
   * 前の週を見ているときは、その週の土曜までの日別から計算する（あとの日の実績を混ぜない）
   */
  function calc(c) {
    const add = (s, n) => { const d = new Date(s + 'T00:00'); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
    const end = add(c.week, 6), e = c.entry, fb = c.fb || {}, past = !!(e && e.asOf && e.asOf > end);
    const days = c.rows.filter((r) => r.date.slice(0, 7) === c.month && r.date <= end), sum = (e && !past && e.sum) || {};
    const o = { has: !!e, days, asOf: e ? (past ? end : e.asOf) : fb.asOf };
    SUMK.forEach((k) => { o[k] = val(sum[k]) ?? total(days, k); });
    o.work = val(sum.work) ?? (days.length ? workDays(days) : null);
    if (!e) { o.work = val(fb.worked); o.wins = val(fb.cum); o.face = val(fb.face); o.inTalk = val(fb.inHome); }
    o.plan = val(c.target); o.prod = rate(o.wins, o.work);
    o.rest = val(sum.rest) ?? (num(fb.planned) && num(o.work) ? Math.max(0, Math.round(fb.planned) - o.work) : null);
    o.left = num(o.plan) && num(o.wins) ? Math.max(0, o.plan - o.wins) : null;
    o.fc = val(sum.fc) ?? (num(o.prod) && num(o.rest) ? Math.round(o.wins + (o.wins / o.work) * o.rest) : null);
    o.byMv = { rest: num(val(sum.rest)), fc: num(val(sum.fc)) }; // MV日報の値か、ここで計算した値か（枠の説明に使う）
    o.fcWd = val(sum.fcWd);
    o.talk = add2(o.inTalk, o.outTalk); o.deal = add2(o.inDeal, o.outDeal);
    // 平日・土日
    const grp = (f) => { const x = days.filter((r) => f(wdOf(r.date) % 6 === 0)), w = x.length ? workDays(x) : null, g = total(x, 'wins'); return { work: w, wins: g, prod: rate(g, w) }; };
    o.wd = grp((h) => !h); o.we = grp((h) => h); o.all = grp(() => true);
    // 今週と先週
    const wk = (from) => { const x = c.rows.filter((r) => r.date >= from && r.date <= add(from, 6)), z = { n: x.length, from, to: x.length ? x[x.length - 1].date : null, work: x.length ? workDays(x) : null }; ['visits', 'face', 'main', 'wins'].forEach((k) => { z[k] = total(x, k); }); z.talk = add2(total(x, 'inTalk'), total(x, 'outTalk')); z.deal = add2(total(x, 'inDeal'), total(x, 'outDeal')); z.prod = rate(z.wins, z.work); return z; };
    o.w0 = wk(c.week); o.w1 = wk(add(c.week, -7));
    return o;
  }

  /** サポートありの獲得（手入力）からの自動計算。生産性はどちらも全体の稼働日数で割る。食い違う数のときは計算せずに理由を出す */
  function support(o, sup) {
    const wins = val((sup || {}).wins);
    if (num(wins) && num(o.wins) && wins > o.wins) return { err: `獲得${wins}件が、獲得合計${o.wins}件を超えています` };
    const solo = num(wins) && num(o.wins) ? o.wins - wins : null;
    return { solo, ratio: num(solo) && o.wins > 0 ? Math.round((solo / o.wins) * 100) : null, sp: num(solo) && num(o.work) ? rate(solo, o.work) : null, ap: num(wins) && num(o.work) ? rate(wins, o.work) : null };
  }
  /** AIと壁打ちするときに送る指標。画面の表と同じ計算にそろえる。率は%（小数2桁）、出せないものは null */
  function coachKpi(o, sup) {
    const p = (a, b) => (num(a) && b > 0 ? +((a / b) * 100).toFixed(2) : null), x = support(o, sup);
    return { visitsPerDay: num(o.visits) && o.work > 0 ? Math.round(o.visits / o.work) : null, talkIn: o.inTalk, talkOut: o.outTalk, dealIn: o.inDeal, dealOut: o.outDeal,
      faceRate: p(o.face, o.visits), mainRate: p(o.main, o.face), talkInRate: p(o.inTalk, o.face), talkOutRate: p(o.outTalk, o.face), dealInRate: p(o.inDeal, o.inTalk), dealOutRate: p(o.outDeal, o.outTalk),
      ...(x.err || !num(val((sup || {}).wins)) ? {} : { supportWins: sup.wins, soloWins: x.solo, soloRate: x.ratio, soloProd: x.sp, supportProd: x.ap }) };
  }
  /** 今週と先週、平日と土日の比較。日別の記録がない側は入れない。diff は両方そろった項目だけ（今週から先週を引いた数） */
  function coachComparison(o) {
    const K = ['work', 'wins', 'visits', 'talk', 'deal'], keep = (x, ks) => Object.fromEntries(ks.filter((k) => num(x[k])).map((k) => [k, x[k]])), out = {};
    const md = (s) => `${+s.slice(5, 7)}/${+s.slice(8)}`, wk = (x) => ({ from: md(x.from), to: md(x.to), ...keep(x, K) });
    if (o.w0.n) out.thisWeek = wk(o.w0);
    if (o.w1.n) out.lastWeek = wk(o.w1);
    if (o.w0.n && o.w1.n) out.diff = Object.fromEntries(K.filter((k) => num(o.w0[k]) && num(o.w1[k])).map((k) => [k, o.w0[k] - o.w1[k]]));
    [['weekday', o.wd], ['weekend', o.we]].forEach(([k, x]) => { const v = keep(x, ['work', 'wins', 'prod']); if (Object.keys(v).length) out[k] = v; });
    return out;
  }
  function supportHtml(o, sup) {
    const x = support(o, sup), na = '<span class="na" title="サポートありの獲得を入れると計算します">-</span>';
    if (x.err) return `<span class="sperr">${esc(x.err)}</span>`;
    return `<span class="spl">自動計算</span><span>単独獲得 <b>${num(x.solo) ? x.solo + '件' : na}</b></span><span>単独率 <b>${num(x.ratio) ? x.ratio + '%' : na}</b></span><span>単独生産性 <b>${num(x.sp) ? x.sp.toFixed(2) : na}</b></span><span>サポート生産性 <b>${num(x.ap) ? x.ap.toFixed(2) : na}</b></span>`;
  }

  const DH = ['日', '曜', '出勤', '計画', '獲得', '訪問', 'インターホン', '総対面', '主権', '宅内商談', '宅外商談', '宅内契約', '宅外契約'];
  function dayTable(o) {
    // 記録があって0の稼働日は「0」。空欄と、休み・研修で値が無い日は「-」（0件とは出さない）
    const c = (v, r) => (num(v) && (v > 0 || r.work > 0) ? n0(v) : '-');
    return `<table class="mvt day"><thead><tr>${DH.map((h) => `<th scope="col">${h}</th>`).join('')}</tr></thead><tbody>${o.days.map((r) => { const w = wdOf(r.date); return `<tr${r.work > 0 ? '' : ` class="${r.training ? 'trn' : r.work === 0 ? 'off' : 'unk'}"`}><th scope="row">${+r.date.slice(5, 7)}/${+r.date.slice(8)}</th><td class="${w === 0 ? 'sun' : w === 6 ? 'sat' : ''}">${WD[w]}</td><td>${r.training ? '<i class="att t">研修</i>' : r.work > 0 ? '<i class="att w">稼働</i>' : r.work === 0 ? '<i class="att h">休み</i>' : '-'}</td>${['plan', 'wins', 'visits', 'inter', 'face', 'main', 'inTalk', 'outTalk', 'inDeal', 'outDeal'].map((k) => `<td>${c(r[k], r)}</td>`).join('')}</tr>`; }).join('')}</tbody></table>`;
  }
  const LEGEND = '<p class="mvleg" aria-label="表の見方"><i class="att w">稼働</i><i class="att t">研修</i><i class="att h">休み</i><span><b class="z0">0</b> 記録があって0件</span><span>- 入力なし・休み・研修</span></p>';
  const none = (t) => `<p class="mvnone">${t}</p>`;
  /** 1件あたりの目安のもとになる実績 per = { b：合計, note：根拠 }。渡されなければ、見ている月の実績から出す */
  function actTable(o, per0) {
    const B = per0 ? per0.b || {} : o, note = per0 ? per0.note : '';
    const K = [['visits', '訪問'], ['face', '対面'], ['main', '主権対面'], ['inTalk', '宅内商談'], ['outTalk', '宅外商談'], ['inDeal', '宅内契約'], ['outDeal', '宅外契約']];
    const FROM = { face: 'visits', main: 'face', inTalk: 'face', outTalk: 'face', inDeal: 'inTalk', outDeal: 'outTalk' };
    const tr = (l, f) => `<tr><th scope="row">${l}</th>${K.map(([k]) => `<td>${f(k)}</td>`).join('')}</tr>`;
    const per = (k) => (!(B.wins > 0) || !num(B[k]) ? '-' : /Deal$/.test(k) ? (B[k] > 0 ? '1' : '-') : n0(B[k] / B.wins));
    // 1日目標目安：1件あたりの行動量に、残獲得を残営業日で割った数を掛ける（足りなくならないよう切り上げ）
    const f = B.wins > 0 && o.rest > 0 && num(o.left) ? o.left / o.rest / B.wins : null, up = (v) => (f != null && num(v) ? Math.ceil(v * f - 1e-9).toLocaleString('ja-JP') : null);
    const goal = [['訪問', B.visits, '回'], ['総対面', B.face, '回'], ['主権対面', B.main, '回'], ['商談', B.talk, '件'], ['契約', B.wins, '件']].filter((x) => up(x[1]) != null).map((x) => `${x[0]} ${up(x[1])}${x[2]}`).join(' / ');
    return `<table class="mvt"><thead><tr><th scope="col">項目</th>${K.map(([, l]) => `<th scope="col">${l}</th>`).join('')}</tr></thead><tbody>${tr('合計（全体）', (k) => n0(o[k]))}${tr('1日平均', (k) => (num(o[k]) && o.work > 0 ? n0(o[k] / o.work) : '-'))}${tr('転換率', (k) => (FROM[k] ? `<b>${pct(o[k], o[FROM[k]])}</b>` : '-'))}${tr('1件あたり目安', per)}</tbody></table>
<div class="mvgoal"><p>${[['月販計画', o.plan, '件'], ['現状実績', o.wins, '件'], ['残獲得', o.left, '件'], ['合算予実', o.fc, '件'], ['曜日別予実', o.fcWd, '件'], ['残営業日', o.rest, '日']].map(([l, v, u]) => `<span>${l} <b>${n0(v, u)}</b></span>`).join('')}</p><p class="mvg2">達成に向けた1日目標目安：${o.left === 0 ? '月販計画に届いています' : (per0 && per0.goal) || goal || '未算出（計画・残営業日・獲得がそろうと出ます）'}${note ? `<small class="pnote">1件あたり目安は${note}</small>` : ''}</p></div>`;
  }
  function weekTable(o) {
    if (!o.days.length && !o.w0.n && !o.w1.n) return none('日別の記録がまだありません。毎朝の自動集計で入ります。');
    const md = (s) => `${+s.slice(5, 7)}/${+s.slice(8)}`, sg = (v, f) => (v == null ? '-' : (v > 0 ? '+' : v < 0 ? '-' : '±') + f(Math.abs(v)));
    const a = (l, x) => `<tr><th scope="row">${l}</th><td>${n0(x.work, '日')}</td><td>${n0(x.wins, '件')}</td><td>${r2(x.prod)}</td></tr>`;
    const W = ['visits', 'face', 'main', 'talk', 'wins'], u = (k) => (k === 'wins' ? '件' : '');
    const b = (l, x) => `<tr><th scope="row">${l}${x.to ? `<small>${md(x.from)}から${md(x.to)}</small>` : ''}</th>${W.map((k) => `<td>${n0(x[k], u(k))}</td>`).join('')}<td>${r2(x.prod)}</td></tr>`;
    const d = (k) => (num(o.w0[k]) && num(o.w1[k]) ? o.w0[k] - o.w1[k] : null);
    return `<div class="mv2"><div><h4>平日・土日別結果（当月合計）</h4><table class="mvt"><thead><tr><th scope="col">区分</th><th scope="col">稼働日数</th><th scope="col">獲得数</th><th scope="col">生産性</th></tr></thead><tbody>${a('平日', o.wd)}${a('土日', o.we)}${a('合計', o.all)}</tbody></table></div>
<div><h4>週間結果・先週比</h4><table class="mvt"><thead><tr><th scope="col">週</th><th scope="col">訪問</th><th scope="col">対面</th><th scope="col">主権</th><th scope="col">商談</th><th scope="col">獲得</th><th scope="col">生産性</th></tr></thead><tbody>${b('今週', o.w0)}${b('先週', o.w1)}<tr><th scope="row">先週比</th>${W.map((k) => `<td>${sg(d(k), (v) => Math.round(v).toLocaleString('ja-JP') + u(k))}</td>`).join('')}<td>${sg(d('prod'), (v) => v.toFixed(2))}</td></tr></tbody></table></div></div>`;
  }

  /** 8つの枠の説明。上の calc と section の計算式と同じ内容にする（式を変えたらここも直す） */
  const TIPS = (o) => {
    const by = o.byMv || {};
    return [
      by.rest ? '残＝MV日報の残営業日（無いときは、予定稼働日数－稼働日数）' : '残＝予定稼働日数－稼働日数',
      '目標＝月間目標の件数',
      '生産性＝現状÷稼働日数\n' + (by.fc ? '合算予実＝MV日報の合算予実' : '合算予実＝現状÷稼働日数×稼働日数と残日数の合計'),
      '1日＝訪問÷稼働日数',
      '率＝総対面÷訪問',
      '率＝主権対面÷総対面',
      '内の率＝宅内商談÷総対面\n外の率＝宅外商談÷総対面',
      '内の率＝宅内契約÷宅内商談\n外の率＝宅外契約÷宅外商談',
    ];
  };
  /** 実績の枠の説明と、獲得の内訳の棒の「氏名 件数 割合」を出す吹き出し。PCはマウスを乗せたときとTabで選んだとき、スマホはタップで出す */
  (function kpTip() {
    if (typeof document === 'undefined') return; // 計算だけを使う試験では画面が無い
    let cur = null, touch = false;
    const of = (e) => (e.target && e.target.closest ? e.target.closest('.kp[data-tip], .obs [data-tip]') : null);
    const hide = () => { if (!cur) return; cur.removeAttribute('aria-describedby'); cur = null; const p = document.getElementById('kptip'); if (p) p.remove(); };
    const show = (k) => {
      if (k === cur) return; hide(); cur = k;
      const p = document.createElement('div'); p.id = 'kptip'; p.setAttribute('role', 'tooltip'); p.textContent = k.dataset.tip; document.body.appendChild(p); k.setAttribute('aria-describedby', 'kptip');
      const r = k.getBoundingClientRect(), w = p.offsetWidth, h = p.offsetHeight, y = r.bottom + 6;
      p.style.left = Math.max(8, Math.min(document.documentElement.clientWidth - w - 8, r.left + r.width / 2 - w / 2)) + 'px';
      p.style.top = (y + h > window.innerHeight - 8 ? r.top - h - 6 : y) + 'px';
    };
    document.addEventListener('pointerdown', (e) => { touch = e.pointerType !== 'mouse'; }, true);
    document.addEventListener('pointerover', (e) => { if (e.pointerType !== 'mouse') return; const k = of(e); if (k) show(k); else hide(); });
    // 箱の中の棒をタップしたときは、画面を移らずに吹き出しだけを出す
    document.addEventListener('click', (e) => { const k = touch && of(e); if (!k || !k.closest('.obs') || !k.closest('a, button')) return; e.preventDefault(); e.stopPropagation(); if (k !== cur) show(k); else hide(); }, true);
    document.addEventListener('click', (e) => { if (!touch) { setTimeout(() => { if (cur && !cur.isConnected) hide(); }, 0); return; } const k = of(e); if (k && k !== cur) show(k); else hide(); });
    document.addEventListener('focusin', (e) => { const k = of(e); if (k && k.matches(':focus-visible') && !touch) show(k); });
    document.addEventListener('focusout', (e) => { if (of(e) && !touch) hide(); });
    document.addEventListener('keydown', (e) => { touch = false; if (e.key === 'Escape') hide(); });
    window.addEventListener('scroll', hide, true);
  })();

  const AUTOT = '未入力のため、MV日報の稼働日数と残りの日数の合計を自動で使っています。1から31の整数を入れると、その値を使います';
  /** 手で入れる欄と詳しい表。PCとスマホで同じものを使う */
  function parts(x) {
    const { o } = x;
    // 予定稼働日数は、見出しの行で直接入れる（保存は app.js の saveNum）。管理終了の人は表示だけ
    // 未入力でも今月の分を自動で計算できたときは、入力欄に「自動20」と薄く出す。入力済みの値とは見た目を分け、保存もしない
    const np = !num(x.planned), au = np && num(x.auto), ng = np && !au, ttl = '予定稼働日数（月間）。' + (au ? AUTOT : '1から31の整数');
    const plan = x.ro ? `<p class="kpx${ng ? ' ng' : ''}">予定 ${ng ? '-' : `<strong>${np ? x.auto : x.planned}</strong>日${au ? '（自動計算）' : ''}`}</p>`
      : `<label class="kpx${ng ? ' ng' : ''}">予定<input class="ie kpl${ng ? ' need' : au ? ' auto' : ''}" type="text" inputmode="numeric" autocomplete="off" maxlength="3" data-num="planned" data-tid="${esc(x.tid)}"${x.pw ? ` data-w="${esc(x.pw)}"` : ''} value="${np ? '' : x.planned}" placeholder="${au ? '自動' + x.auto : '-'}" title="${ttl}" aria-label="予定稼働日数（月間）${au ? `。未入力のため自動計算の${x.auto}日を使用中` : ''}">${ng ? '' : '日'}</label>`;
    const std = `<p class="kpx${num(x.std) ? '' : ' ng'}">${x.of || ""}目標達成基準 ${num(x.std) ? `<strong>${x.std.toFixed(2)}</strong>` : '未算出'}</p>`;
    const s = x.sup || {}, inp = (key, l, u) => `<label><span>${l}</span><input type="text" inputmode="numeric" maxlength="4" data-sup="${key}" data-tid="${esc(x.tid)}" value="${num(s[key]) ? Math.round(s[key]) : ''}" aria-label="サポートありの${l}"${x.ro ? ' disabled' : ''}><i>${u}</i></label>`;
    const nd = o.days.length, TAB = [['act', '行動量・転換率'], ['week', '平日・土日／先週比'], ['day', `日別明細（${nd}日分）`]], tab = TAB.some((t) => t[0] === x.tab) ? x.tab : 'act';
    const pane = (id, html) => `<div class="mvp" role="tabpanel" id="mvp_${id}" data-mvp="${id}" aria-labelledby="mvt_${id}" tabindex="0"${tab === id ? '' : ' hidden'}>${html}</div>`;
    return { bar: `<div class="mvbar">${plan}${std}</div>`, sup: `${x.rookie ? `<div class="spr"><b>サポートあり<span>（新人のみ手入力）</span></b><div class="spi">${inp('wins', '獲得', '件')}</div><p class="spa" id="supauto" role="status">${supportHtml(o, s)}</p></div>` : ''}`, tabs: `<div class="mvtabs"><div role="tablist" aria-label="実績の詳しい表">${TAB.map(([id, l]) => `<button type="button" role="tab" id="mvt_${id}" data-a="mvTab" data-v="${id}" aria-controls="mvp_${id}" aria-selected="${tab === id}">${l}</button>`).join('')}</div><button type="button" class="btn sec sm mvbig" data-a="mvBig"${tab === 'day' && nd ? '' : ' hidden'}>一覧で大きく見る</button></div>
${pane('act', o.has || x.wait || num(o.wins) ? actTable(o, x.per) : none('MV日報の実績がまだありません。「氏名紐付け」で登録すると、翌朝の自動集計から入ります。'))}${pane('week', weekTable(o))}${pane('day', nd ? LEGEND + dayTable(o) : x.wait && (x.blank || []).length ? LEGEND + dayTable({ days: x.blank }) : none('日別の記録がまだありません。毎朝の自動集計で入ります。'))}` };
  }
  /** 契約1件に必要な数（訪問・対面・主権対面） */
  const perCards = (o, per) => { const B = per ? per.b || {} : o; return `<div class="mper1">${[['訪問', 'visits'], ['対面', 'face'], ['主権対面', 'main']].map(([l, k]) => `<div><span>${l}</span><p>${B.wins > 0 && num(B[k]) ? `<b>${Math.round(B[k] / B.wins).toLocaleString('ja-JP')}</b>件` : '<b>-</b>'}</p></div>`).join('')}</div>${per && per.note ? `<p class="pnote">${per.note}</p>` : ''}`; };
  /** スマホの実績：表の代わりに枠で見せる。手で入れる欄と詳しい表は下に置く */
  function mobSection(x) {
    const { o } = x, P = parts(x), T = TIPS(o), na = o.has || x.wait ? BLANK : NOLINK, v = (n, u = '件') => (num(n) ? `${Math.round(n).toLocaleString('ja-JP')}<i>${u}</i>` : na), t = (n, u) => (num(n) ? Math.round(n).toLocaleString('ja-JP') + u : '-');
    const k = (l, b, s, tip, c = '') => `<div class="kp${c}" tabindex="0" data-tip="${esc(tip)}"><span>${l}</span><b>${b}</b><small>${s}</small></div>`, pair = (a, b) => (num(a) || num(b) ? `<i>内</i>${num(a) ? a : '-'}<i class="sl">/</i><i>外</i>${num(b) ? b : '-'}` : na);
    const left = num(o.plan) && num(o.wins) ? o.plan - o.wins : null;
    const a = [k('現状', v(o.wins), `目標 ${t(o.plan, '件')}`, T[1], ' hi'), k('月間生産性', num(o.prod) ? o.prod.toFixed(2) : na, `${x.of || ""}目標達成基準 ${num(x.std) ? x.std.toFixed(2) : '未算出'}`, T[2], ' hi'),
      k('稼働日数', v(o.work, '日'), `残り ${t(o.rest, '日')}`, T[0]), k(left < 0 ? '上振れ' : '目標まで', left == null ? '-' : v(Math.abs(left)), `<em class="${x.needc}">${x.need}</em>`, '目標までの件数を、残り日数で割って切り上げた数', left > 0 ? ' lk' : left == null ? '' : ' ov')];
    const b = [k('訪問', v(o.visits), `1日平均 <em>${num(o.visits) && o.work > 0 ? t(o.visits / o.work, '件') : '-'}</em>`, T[3]), k('総対面', v(o.face), `対面率 <em>${pct(o.face, o.visits)}</em>`, T[4]), k('主権対面', v(o.main), `主権率 <em>${pct(o.main, o.face)}</em>`, T[5]),
      k('商談', pair(o.inTalk, o.outTalk), `合計 <em>${t(o.talk, '件')}</em>`, '内は宅内商談、外は宅外商談'), k('契約', pair(o.inDeal, o.outDeal), `合計 <em>${t(o.deal, '件')}</em>`, '内は宅内契約、外は宅外契約'), k('合算予実', v(o.fc), x.fcn, T[2].split('\n')[1], ' sb')];
    return `<section class="sec mv" id="mvsec"><div class="kpis">${a.join('')}</div>
<h3 class="mh3">行動量・転換率<span>${x.mon}の合計</span></h3><div class="kpis">${b.join('')}</div>
<h3 class="mh3">1件あたりの目安<span>契約1件に必要な数</span></h3>${perCards(o, x.per)}
<div class="mcard min">${P.bar}${P.sup}</div>
<details class="mdet" data-k="mvmore"${x.open ? ' open' : ''}><summary>くわしい表を見る</summary>${P.tabs}</details></section>`;
  }
  /** 週報ページの一番上の欄。x = { o, sup, tid, tab, rookie（新人だけサポートありを出す）, ro, planned（予定稼働日数）, std（目標達成基準） } */
  function section(x) {
    if (x.mob) return mobSection(x);
    const { o } = x, tips = TIPS(o); let ki = 0;
    const k = (l, v, s, hi) => `<div class="kp${hi ? ' hi' : ''}" tabindex="0" data-tip="${esc(tips[ki++])}"><span>${l}</span><b>${v}</b><small>${s}</small></div>`;
    const pair = (a, b) => (num(a) || num(b) ? `${n0(a)} / ${n0(b)}` : na), sub = (l, v, u) => (num(v) ? `${l} ${Math.round(v).toLocaleString('ja-JP')}${u}` : `${l} -`), na = o.has || x.wait ? BLANK : NOLINK;
    const kpi = [k('稼働日数', n0(o.work, '日', na), sub('残', o.rest, '日')), k('現状', n0(o.wins, '件', na), sub('目標', o.plan, '件'), 1), k('月間生産性', r2(o.prod), sub('合算予実', o.fc, '件'), 1), k('訪問', n0(o.visits, '', na), sub('1日', num(o.visits) && o.work > 0 ? o.visits / o.work : null, '')),
      k('総対面', n0(o.face, '', na), '率 ' + pct(o.face, o.visits)), k('主権対面', n0(o.main, '', na), '率 ' + pct(o.main, o.face)), k('商談（内/外）', pair(o.inTalk, o.outTalk), `率 ${pct(o.inTalk, o.face)} <i>/ ${pct(o.outTalk, o.face)}</i>`), k('契約（内/外）', pair(o.inDeal, o.outDeal), `率 ${pct(o.inDeal, o.inTalk)} <i>/ ${pct(o.outDeal, o.outTalk)}</i>`)].join('');
    const P = parts(x);
    return `<section class="sec mv" id="mvsec"><div class="sh"><h3>月間・週次の実績（MV日報 自動反映）${x.mon ? `<span class="mvmon">${x.mon}</span>` : ''}</h3>${P.bar}</div><div class="kpis">${kpi}</div>
${P.sup}
${P.tabs}</section>`;
  }
  /** 日別明細の拡大表示。閉じるとボタンに戻る */
  function openBig(name, o, month, back) {
    if (document.querySelector('.modal')) return;
    const m = document.createElement('div');
    m.className = 'modal mvbigm';
    m.innerHTML = `<div class="mdl mvm" role="dialog" aria-modal="true" aria-labelledby="mdlt" style="--rows:${o.days.length + 1}"><div class="mvmh"><h2 id="mdlt">${esc(name)}の日別明細<span>${+month.slice(5, 7)}月　${o.days.length}日分</span></h2><button type="button" class="btn sec sm" data-m="no">元のサイズに戻す</button><button type="button" class="btn sm" data-m="no">閉じる</button></div><div class="mvmb" tabindex="0">${dayTable(o)}</div></div>`;
    document.body.appendChild(m);
    document.documentElement.classList.add('noscroll');
    const close = () => { m.remove(); document.documentElement.classList.remove('noscroll'); document.removeEventListener('keydown', key, true); back(); };
    const key = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return; }
      if (e.key !== 'Tab') return;
      const f = [...m.querySelectorAll('button,[tabindex="0"]')], i = f.indexOf(document.activeElement);
      e.preventDefault(); f[(i + (e.shiftKey ? -1 : 1) + f.length) % f.length].focus();
    };
    document.addEventListener('keydown', key, true);
    m.addEventListener('click', (e) => { if (e.target === m || e.target.closest('[data-m="no"]')) close(); });
    m.querySelector('[data-m="no"]').focus();
  }
  MV.nippo = { AUTOT, perCards, NOLINK, BLANK, COL, rowsOf, hitCnt, counter, calc, support, coachKpi, coachComparison, supportHtml, section, openBig };
})();
