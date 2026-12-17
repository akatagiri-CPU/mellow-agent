/* 新人育成・週次MTG 試作版 画面ロジック */
(function () {
  'use strict';
  const MV = window.MV, DS = MV.DataSource, Store = MV.Store;

  /* ---------- 定数 ---------- */
  const EXEC = { notStarted: '未着手', partial: '一部実行', done: '実行済' };
  const EFF = { pending: '検証待ち', improved: '改善あり', partial: '一部改善', none: '改善なし', hold: '判断保留' };
  const EFF_C = { pending: 'warn', improved: 'good', partial: 'good', none: 'bad', hold: 'warn' };
  const CLS = { normal: '通常管理', watch: '要注意', focus: '重点管理' };
  const REASONS = [
    ['under', '月末着地が目標未満'], ['assist', '先輩の補助への依存'], ['volume', '行動量の不足'],
    ['skill', '商談の進め方'], ['habit', '定着・意欲面'], ['other', 'その他'],
  ];
  const FIELDS = [
    ['gap', '現状と理想の差', '何がどれだけ足りないか（既存の数値は上に表示済み）'],
    ['hyp', '原因の仮説', 'どこでつまずいていると考えたか'],
    ['evid', '定量・定性の根拠', 'どの数字に差があり、現場で何を見聞きしたか。未観察なら確認方法を記入'],
    ['plan', '改善施策', '誰が、どの場面で、何をどう教えるか'],
    ['expect', '期待する変化と期限', 'いつまでに、どんな行動や数値になればよいか'],
    ['verify', '効果検証・再改善', '前回施策の結果と次の判断'],
  ];
  const DRAFT_REQ = ['gap', 'hyp', 'evid', 'plan', 'expect'];
  /* 定番の書き出し（押すと欄に追記。自由記述も可） */
  const QC = {
    gap: ['宅内商談率が基準に届いていない', '獲得件数が目標のペースに届いていない', '行動量が計画に届いていない', '単独で商談を進められていない'],
    hyp: ['質問の後に顧客の返答を待たず説明を続けている', '要望を聞く前に商品説明を始めている', '断られた後に会話を続けられない', '宅内に入る打診をしていない', '訪問・架電の量が足りない', '先輩の補助に頼っている', '商品知識が足りない'],
    evid: ['同行で確認した', '日報の数値で確認した', 'ロープレで確認した', '本人の話から', '未観察：次の同行で確認する'],
    plan: ['ロープレで型を固定して毎朝反復する', '同行して現場で確認し、その場で振り返る', '先輩の同席を減らし、単独の商談を設定する', '使うトークを1つに絞って練習する', '行動量の目標を日ごとに設定する'],
    expect: ['同行時にその行動ができている', '宅内商談率が基準に近づく', '獲得件数が目標のペースに乗る', '単独で商談を進められる'],
    verify: ['効果あり：施策を続ける', '効果なし：仮説を見直す', '行動は変わったが数値は変わっていない', '未実施：再予定する'],
    cond: ['ロープレを予定どおり実施', '同行1回を実施', '先輩と練習を2回実施'],
    criteria: ['同行時にその行動ができたか', '宅内商談率', '獲得件数', '単独で商談できた回数'],
  };
  function numText(x, t) {
    if (!x) return '';
    const a = [];
    if (x.use != null && x.tg != null) a.push(`着地${f1(x.use)}件／目標${x.tg}件（差${sgn(x.gap)}件）`);
    const m = x.m;
    if (m && m.face != null && m.inHome != null && t.kpi) a.push(`${t.kpi.label}${pct(m.inHome, m.face).toFixed(1)}%／${t.kpi.provisional ? '仮の' : ''}基準${t.kpi.std * 100}%（対面${m.face}件・宅内${m.inHome}件）`);
    return a.join('。');
  }
  function qchips(path, k, x, t) {
    const items = (QC[k] || []).map((v) => [v, v]);
    if (k === 'gap') { const n = numText(x, t); if (n) items.unshift(['数値を入れる', n]); }
    return `<div class="qc" role="group" aria-label="定番から選ぶ">${items.map(([l, v]) => `<button type="button" class="qchip" data-a="qadd" data-p="${esc(path)}" data-v="${esc(v)}">${esc(l)}</button>`).join('')}</div>`;
  }
  const dq = (path, opts) => `<div class="qc" role="group" aria-label="日付の候補">${opts.map(([l, d]) => `<button type="button" class="qchip" data-a="qdate" data-p="${esc(path)}" data-v="${d}">${l} ${md(d)}</button>`).join('')}</div>`;
  const STEPS = [
    ['s1', '前週の決定事項'], ['s2', '全員の着地予測'], ['s3', '重点対象の分析'],
    ['s4', '教育事例'], ['s5', '振り返り'], ['s6', '合意事項'],
  ];

  /* ---------- 小道具 ---------- */
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const pd = (s) => { const [y, m, d] = s.slice(0, 10).split('-').map(Number); return new Date(y, m - 1, d); };
  const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const add = (s, n) => { const d = pd(s); d.setDate(d.getDate() + n); return iso(d); };
  const WD = '日月火水木金土';
  const md = (s) => { if (!s) return '—'; const d = pd(s); return `${d.getMonth() + 1}/${d.getDate()}（${WD[d.getDay()]}）`; };
  const mdy = (s, w) => (!s ? '' : (s.slice(0, 4) !== (w || S.ui.week).slice(0, 4) ? s.slice(0, 4) + '年' : '') + md(s));
  const hm = (s) => (s ? s.slice(11, 16) : '');
  const month = (wk) => wk.slice(0, 7);
  const r1 = (v) => Math.round(v * 10) / 10;
  const f1 = (v) => (v == null ? null : r1(v).toFixed(1));
  const sgn = (v) => (v > 0 ? '+' : v < 0 ? '−' : '±') + Math.abs(r1(v)).toFixed(1);
  const nowIso = () => { const d = new Date(); return iso(d) + 'T' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); };
  const TODAY = iso(new Date());
  const blank = (v) => v == null || String(v).trim() === '';
  const uname = (id) => (DS.user(id) || {}).name || '未設定';
  const pct = (a, b) => (a == null || !b ? null : (a / b) * 100);

  /* ---------- 状態 ---------- */
  let S = Store.load();
  if (!S || S.v !== 1) S = MV.initialState();
  const WEEKS = DS.weeks();
  const CUR = WEEKS.filter((w) => w <= TODAY).pop() || WEEKS[0];
  S.ui = Object.assign({ week: CUR, sel: null, chip: '', cls: '', concern: false, q: '', mdet: false, scroll: 0, step: null, ftid: null, cq: '', cout: '' }, S.ui || {});
  if (!WEEKS.includes(S.ui.week)) S.ui.week = CUR;
  S.master = Object.assign({ added: {}, edits: {}, targets: {}, archived: {}, ended: {}, memos: {} }, S.master || {});
  // 以前のアーカイブは「管理終了（理由：その他）」に移す
  Object.entries(S.master.archived).forEach(([id, a]) => { if (!S.master.ended[id]) S.master.ended[id] = { start: '', end: a.at, reason: 'other', summary: '', strengths: '', remaining: '', support: '', final: '', at: a.at + 'T00:00' }; });
  S.master.archived = {};
  DS.useLocal(S.master);
  // 週報（約束と結果）。以前の保存データには無いため、試作の初期値を入れる
  if (!S.prom) { const i0 = MV.initialState(); S.prom = i0.prom; S.pres = i0.pres; S.rep = i0.rep; }
  S.pres = S.pres || {}; S.rep = S.rep || {};
  if (!S.master.pstd) S.master.pstd = MV.initialState().master.pstd;
  let view = 'status', vtid = null;

  const wk = () => S.ui.week;
  const idx = (w) => WEEKS.indexOf(w);
  const prevW = (w) => WEEKS[idx(w) - 1] || null;
  const nextW = (w) => WEEKS[idx(w) + 1] || null;
  const refDate = (w) => add(w, 3); // MTG実施日（木）を基準日とする
  const relLabel = (w) => (w === CUR ? '今週' : w === prevW(CUR) ? '前週' : w === nextW(CUR) ? '翌週' : '');

  function rec(w) {
    if (!S.weeks[w]) {
      const as = DS.assignments()[0];
      S.weeks[w] = { status: 'prep', managerId: as.managerId, coachId: as.coachId, participants: [as.coachId, as.managerId], forecasts: {}, cls: {}, done: {}, reflection: {} };
    }
    return S.weeks[w];
  }
  const ro = (w) => rec(w).status === 'done';
  const mgrName = (w) => uname(rec(w).managerId);
  const coachName = (w) => uname(rec(w).coachId);

  function getP(path) { return path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), S); }
  function setP(path, val) {
    const ks = path.split('.'); let o = S;
    ks.slice(0, -1).forEach((k) => { if (o[k] == null || typeof o[k] !== 'object') o[k] = {}; o = o[k]; });
    o[ks[ks.length - 1]] = val;
  }

  /* ---------- 計算 ---------- */
  function refF(m) {
    if (!m || m.cum == null || m.worked == null || m.planned == null || m.worked <= 0) return null;
    return (m.cum / m.worked) * m.planned;
  }
  function fcVal(tid, w) {
    const f = (S.weeks[w] || {}).forecasts?.[tid];
    if (f && !blank(f.value) && typeof f.value !== 'boolean' && isFinite(+f.value) && +f.value >= 0) return +f.value;
    return null;
  }
  const mondayOf = (d) => { const x = pd(d); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return iso(x); };
  const endInfo = (tid) => S.master.ended[tid] || null;
  /* 管理終了：終了日の週以降と、今週以降の一覧・集計から外す（過去の週の記録には残す） */
  const isEnded = (tid, w) => { const e = endInfo(tid); if (!e) return false; return !w || w >= CUR || w >= mondayOf(e.end || TODAY); };
  const END_REASONS = [['indep', '独り立ち'], ['transfer', '異動'], ['quit', '退職'], ['other', 'その他']];
  const reasonName = (k) => (END_REASONS.find((x) => x[0] === k) || [, '未設定'])[1];
  const inScope = (t, w) => (t.mainId ? t.mainId === rec(w).managerId : true) && t.join <= add(w, 4);
  function trainees(w) { return DS.trainees().filter((t) => inScope(t, w) && !isEnded(t.id, w)); }
  const managers = () => { const ids = new Set(DS.trainees().map((t) => t.mainId).filter(Boolean)); return DS.users().filter((u) => u.role === 'manager' || ids.has(u.id)); };
  const days = (t, w) => Math.floor((pd(refDate(w)) - pd(t.join)) / 86400000);
  const handover = (t, w) => days(t, w) >= 80;
  /* 管理区分：手動の指定（重点・要注意・通常）があればそれを優先。なければ生産性と目標件数で自動判定
     生産性が基準値以上、かつ着地予測が月間目標以上なら通常。どちらかを下回れば要注意 */
  const numOk = (v) => typeof v === 'number' && isFinite(v) && v >= 0;
  function prodStd(tid) { const ps = S.master.pstd || {}, v = (ps.per || {})[tid]; return numOk(v) ? v : numOk(ps.def) ? ps.def : null; }
  function judge(tid, w) {
    const m = DS.metric(tid, w), tg = DS.target(tid, month(w)), fv = fcVal(tid, w), ref = refF(m);
    const use = fv != null ? fv : ref != null ? r1(ref) : null, std = prodStd(tid), pr = m ? m.prod : null;
    const why = [];
    if (pr != null && std != null && pr < std) why.push('生産性が基準未満');
    if (use != null && tg != null && use < tg) why.push('目標件数に未達見込み');
    return why;
  }
  function cls(tid, w) {
    const c = (S.weeks[w] || {}).cls?.[tid] || {};
    if (c.c) return Object.assign({}, c, { manual: true, why: [] });
    const why = judge(tid, w);
    return Object.assign({}, c, { c: why.length ? 'watch' : 'normal', auto: true, why });
  }

  function row(t, w) {
    const m = DS.metric(t.id, w), tg = DS.target(t.id, month(w));
    const ref = refF(m), fv = fcVal(t.id, w);
    const use = fv != null ? fv : ref != null ? r1(ref) : null;
    const gap = use != null && tg != null ? use - tg : null;
    const pw = prevW(w);
    let wow = null, wowNote = '';
    if (!pw || !DS.metric(t.id, pw)) wowNote = '前週なし';
    else if (month(pw) !== month(w)) wowNote = '月替わり';
    else {
      const pf = fcVal(t.id, pw) ?? (refF(DS.metric(t.id, pw)) != null ? r1(refF(DS.metric(t.id, pw))) : null);
      if (pf != null && use != null) wow = use - pf; else wowNote = '算出不可';
    }
    const c = cls(t.id, w);
    const auto = gap != null && gap < 0;
    return { t, m, tg, ref, fv, use, gap, wow, wowNote, c, auto, cand: auto || !!c.concern, prod: m ? m.prod : null, months: (days(t, w) / 30.44).toFixed(1) };
  }

  /* 決定事項の、週 w 時点の状態（同じ決定に経過を追記していく） */
  function st(d, w) {
    const s = { exec: 'notStarted', effect: 'pending', due: d.due, plan: d.title, closed: false, cur: null, closedWk: null };
    Object.keys(d.reviews || {}).sort().forEach((k) => {
      if (k > w) return;
      const v = d.reviews[k];
      if (k === w) { s.cur = v; if (v.exec) s.exec = v.exec; if (v.effect) s.effect = v.effect; return; }
      s.exec = v.exec || s.exec; s.effect = v.effect || s.effect;
      if (!v.ok) return; // 再予定・次の施策・完了は「記録」した場合だけ反映
      if (v.resched) s.due = v.resched;
      if (v.newPlan) { s.plan = v.newPlan; s.exec = 'notStarted'; s.effect = 'pending'; if (v.newDue) s.due = v.newDue; }
      if (v.close) { s.closed = true; s.closedWk = k; }
    });
    return s;
  }
  const decs = () => Object.values(S.decisions);
  const live = (d, w) => !(d.tid && isEnded(d.tid, w));
  const carried = (w) => decs().filter((d) => d.wk < w && !st(d, w).closed && live(d, w));
  const openAt = (w) => decs().filter((d) => d.wk <= w && !st(d, w).closed && live(d, w));
  // 期限超過の基準日＝選択中の週の開始日（月曜）。今日の日付は使わない
  const pastDue = (d, w) => { const s = st(d, w); return s.exec !== 'done' && !!s.due && s.due < w; };
  // 前週中が期限で、この週の実行結果がまだ記録されていないもの（期限超過とは扱わない）
  const isUnrec = (d, w) => pastDue(d, w) && st(d, w).due >= add(w, -7) && !d.reviews?.[w]?.exec;
  const isOver = (d, w) => pastDue(d, w) && !isUnrec(d, w);
  const isWait = (d, w) => { const s = st(d, w); return s.exec === 'done' && s.effect === 'pending'; };

  /* MTG日：開始した日（その週の中なら）。未開始なら週の木曜を仮の日とする */
  function mtgDate(w) {
    const d = (rec(w).startedAt || '').slice(0, 10);
    return d && d >= w && d <= add(w, 6) ? d : add(w, 3);
  }
  function decDefaults(w, a) {
    if (!a || a.decisionId || rec(w).status !== 'mtg') return;
    a.dec = a.dec || {};
    if (blank(a.dec.due)) a.dec.due = add(mtgDate(w), 7);
    if (blank(a.dec.verifyDate)) a.dec.verifyDate = add(mtgDate(w), 7);
  }
  function analysis(w, tid) {
    const id = `${w}:${tid}`;
    if (!S.analyses[id]) S.analyses[id] = { wk: w, tid, draft: {}, coach: {}, final: {}, dec: { owner: rec(w).managerId }, decisionId: null };
    const a = S.analyses[id];
    decDefaults(w, a);
    if (rec(w).status !== 'prep' && !a.snap) lockDraft(a);
    return a;
  }
  function lockDraft(a) {
    a.snap = JSON.parse(JSON.stringify(a.draft || {}));
    a.snapAt = nowIso();
    FIELDS.forEach(([k]) => { if (blank(a.final[k])) a.final[k] = a.snap[k] || ''; });
  }
  const draftDone = (a) => DRAFT_REQ.every((k) => !blank((a.snap || a.draft)[k]));
  const prevAnalysis = (tid, w) => Object.values(S.analyses).filter((a) => a.tid === tid && a.wk < w && (a.decisionId || a.snap)).sort((a, b) => (a.wk < b.wk ? 1 : -1))[0] || null;
  const lastDecision = (tid, w) => decs().filter((d) => d.tid === tid && d.wk < w).sort((a, b) => (a.wk < b.wk ? 1 : -1))[0] || null;

  function focusIds(w) { return trainees(w).filter((t) => cls(t.id, w).c === 'focus').map((t) => t.id); }

  function prep(w) {
    const ts = trainees(w);
    const fc = ts.filter((t) => fcVal(t.id, w) != null).length;
    const fids = focusIds(w);
    const dr = fids.filter((id) => draftDone(S.analyses[`${w}:${id}`] || { draft: {} })).length;
    return { fc, total: ts.length, focus: fids.length, dr };
  }

  function stepDone(k, w) {
    const r = rec(w);
    if (k === 's1') return carried(w).every((d) => d.reviews?.[w]?.ok);
    if (k === 's3') return focusIds(w).every((id) => (S.analyses[`${w}:${id}`] || {}).decisionId);
    if (k === 's6') return r.status === 'done';
    return !!r.done[k];
  }
  const firstOpen = (w) => (STEPS.find(([k]) => !stepDone(k, w)) || STEPS[5])[0];

  /* ---------- 週報：約束と結果 ---------- */
  const RES = [['done', 'できた'], ['partial', '一部'], ['no', 'できなかった']];
  const RES_C = { done: 'good', partial: 'warn', no: 'bad' };
  const resName = (v) => (RES.find((x) => x[0] === v) || [, ''])[1];
  /* その週に約束したこと（手で追加した約束＋週次MTGの決定事項） */
  function promsOf(tid, w) {
    const man = Object.values(S.prom).filter((p) => p.tid === tid && p.wk === w).sort((a, b) => (a.at < b.at ? -1 : 1));
    const dec = decs().filter((d) => d.tid === tid && d.wk === w).map((d) => ({ id: 'd_' + d.id, did: d.id, tid, wk: w, what: d.title, who: d.owner, due: d.due }));
    return dec.concat(man);
  }
  /* 結果：週報で選んだもの。未選択で週次MTGの決定事項なら、実行管理の記録から反映 */
  function resOf(p) {
    const r = S.pres[p.id];
    if (r && r.v) return r;
    if (p.did && S.decisions[p.did]) {
      const d = S.decisions[p.did];
      const k = Object.keys(d.reviews || {}).filter((k) => k >= p.wk && d.reviews[k].exec).sort()[0];
      if (k) { const e = d.reviews[k].exec; return { v: e === 'done' ? 'done' : e === 'partial' ? 'partial' : 'no', note: d.reviews[k].behavior || '', auto: true }; }
    }
    return null;
  }
  const coachId = () => DS.assignments()[0].coachId;
  const whoLabel = (p, t) => (p.who === 'self' ? '本人' : t && p.who === t.mainId ? `主担当（${uname(p.who)}）` : uname(p.who));
  const whoOpts = (t) => [['self', '本人'], ...(t.mainId ? [[t.mainId, `主担当（${uname(t.mainId)}）`]] : []), ...(coachId() !== t.mainId ? [[coachId(), uname(coachId())]] : [])];
  // 期限超過：結果が未入力のまま、期限が表示中の週の開始日（月曜）より前のもの
  const overP = (p, w0) => !resOf(p) && !!p.due && p.due < w0;
  const noRes = (tid, w) => promsOf(tid, add(w, -7)).some((p) => !resOf(p));
  // 通常管理の人は週報を軽くする（約束は任意・結果が未入力でも確定できる・結果未入力の対象にしない）
  const light = (tid, w) => cls(tid, w).c === 'normal';
  const needRes = (tid, w) => !light(tid, w) && noRes(tid, w);
  const repDone = (tid, w) => S.rep[`${tid}|${w}`] || null;
  function repWeeks(tid, w0) {
    const ws = Object.values(S.prom).filter((p) => p.tid === tid).map((p) => p.wk).concat(decs().filter((d) => d.tid === tid).map((d) => d.wk)).filter((w) => w <= w0).sort();
    const out = []; for (let w = ws[0] || w0; w <= w0; w = add(w, 7)) out.push(w);
    return out;
  }
  function count4(tid, w0) {
    const c = { n: 0, done: 0, partial: 0, no: 0, blank: 0 };
    [21, 14, 7, 0].forEach((k) => promsOf(tid, add(w0, -k - 7)).forEach((p) => { const r = resOf(p); c.n++; c[r ? r.v : 'blank']++; }));
    return c;
  }
  const count4Text = (c) => (c.n ? `4週で 約束${c.n}件中 できた${c.done}・一部${c.partial}・できなかった${c.no}${c.blank ? `（未入力${c.blank}）` : ''}` : '4週の約束はまだありません');
  const npKey = (tid, w) => `${tid}_${w.replace(/-/g, '')}`;
  function npOf(tid, w) { S.ui.np = S.ui.np || {}; const k = npKey(tid, w); if (!S.ui.np[k]) S.ui.np[k] = { what: '', who: 'self', due: add(w, 4) }; return `ui.np.${k}`; }
  function promCell(p, t, w0, i, lt) {
    return `<div class="rl" style="--r:${i + 2}"><p class="pw">${esc(p.what)}</p><p class="mut sm">${esc(whoLabel(p, t))}・${md(p.due)}まで ${p.did ? badge('MTGの決定', 'plain') : ''}${!lt && overP(p, w0) ? badge('期限超過', 'bad') : ''}</p></div>`;
  }
  function resCell(p, i, ed) {
    const r = resOf(p), rid = pid(`pres.${p.id}.v`);
    return `<div class="rm" style="--r:${i + 2}"><p class="pt mut sm">${esc(p.what)}</p>
${ed ? `<div class="seg res" id="${rid}" tabindex="-1" role="group" aria-label="結果">${RES.map(([k, l]) => `<button type="button" class="${r && r.v === k ? 'on' : ''}" data-a="pres" data-id="${p.id}" data-v="${k}" aria-pressed="${!!r && r.v === k}">${l}</button>`).join('')}</div>
${inp(`pres.${p.id}.note`, { ph: 'ひとこと（例：3回中2回）' })}` : `<p>${r ? badge(resName(r.v), RES_C[r.v]) : missing('未入力')}${r && r.note ? ` <span class="sm">${esc(r.note)}</span>` : ''}</p>`}
${r && r.auto ? '<p class="mut sm">週次MTGの実行の記録から反映しています</p>' : ''}</div>`;
  }
  function weekNums(t, R) {
    const m = DS.metric(t.id, R), tg = DS.target(t.id, month(R)), fv = fcVal(t.id, R), ref = refF(m);
    const fc = fv != null ? f1(fv) + '件' : ref != null ? f1(ref) + '件<small class="mut">（参考値）</small>' : missing('未入力');
    return `<p class="rnum"><span>目標 <b>${tg == null ? '—' : tg + '件'}</b></span><span>着地予測 <b>${fc}</b></span><span>実績 <b>${m && m.cum != null ? m.cum + '件' : '—'}</b><small class="mut">（${+month(R).slice(5)}月の累計）</small></span></p>`;
  }
  function repRow(t, R, w0, o) {
    const last = promsOf(t.id, add(R, -7)), cur = promsOf(t.id, R), dn = repDone(t.id, R);
    const ed = !dn && !o.ro, miss = last.filter((p) => !resOf(p)).length, N = last.length, lt = !!o.light;
    const base = ed ? npOf(t.id, R) : '';
    return `<article class="rep${R === w0 ? ' now' : ''}${lt ? ' lt' : ''}" id="rep-${t.id}-${R}">
  <header><b>${md(R)}の週</b>${relLabel(R) ? ` <span class="mut sm">${relLabel(R)}</span>` : ''} ${dn ? badge('確定済み', 'good') : lt ? badge('通常管理：入力は任意', 'plain') : miss ? badge(`結果未入力 ${miss}件`, 'warn') : badge('未確定', 'plain')}</header>
  <div class="r3">
    <h4 class="rh h1">先週の約束</h4><h4 class="rh h2">結果${lt ? '<small>（任意）</small>' : ''}</h4><h4 class="rh h3">今週の約束${lt ? '<small>（任意）</small>' : ''}</h4>
    ${N ? last.map((p, i) => promCell(p, t, w0, i, lt) + resCell(p, i, ed)).join('') : '<p class="rl mut sm" style="--r:2">先週の約束はありません</p>'}
    <div class="rm rn" style="--r:${(N || 1) + 2}">${weekNums(t, R)}</div>
    <div class="rr" style="--rs:${(N || 1) + 1}">
      ${cur.map((p) => `<div class="pi"><p class="pw">${esc(p.what)}</p><p class="mut sm">${esc(whoLabel(p, t))}・${md(p.due)}まで ${p.did ? badge('MTGの決定', 'plain') : ''}${ed && !p.did ? `<button class="btn ghost sm" data-a="delProm" data-id="${p.id}">外す</button>` : ''}</p></div>`).join('') || '<p class="mut sm">まだありません</p>'}
      ${ed ? `<div class="padd">${field('何を', inp(`${base}.what`, { ph: '例：打診を1日3回以上する' }), '', 1)}
      <div class="grid2">${field('誰が', sel(`${base}.who`, whoOpts(t), { r: false }), '', 1)}${field('いつまでに', inp(`${base}.due`, { type: 'date' }), '', 1)}</div>
      <button class="btn ghost" data-a="addProm" data-id="${t.id}" data-w="${R}">約束を追加</button></div>` : ''}
    </div>
  </div>
  ${o.ro ? '' : ed ? `<div class="acts"><button class="btn${o.primary ? '' : ' ghost'}" data-a="repOk" data-id="${t.id}" data-w="${R}">この週を確定</button><span class="mut sm">${lt ? '通常管理のため、結果が未入力でも確定できます' : '結果がすべて入ると確定できます'}</span></div>`
    : R === w0 ? `<div class="acts"><span class="mut sm">${md(dn.at)} ${hm(dn.at)} に確定</span><button class="btn ghost sm" data-a="repUndo" data-id="${t.id}" data-w="${R}">確定を取り消す</button></div>` : ''}
</article>`;
  }
  function weekReport(t, e) {
    const w0 = wk(), x = row(t, w0), c4 = count4(t.id, w0);
    const ws = repWeeks(t.id, w0).reverse();
    const ro = !!e, editNow = !ro && !repDone(t.id, w0);
    const nx = nextW(w0), c = cls(t.id, w0), lt = !ro && c.c === 'normal';
    const m = DS.metric(t.id, w0), std = prodStd(t.id);
    return `<section class="wrep">
<div class="phead"><h3>週報 <small>${md(w0)}〜${md(add(w0, 4))}${relLabel(w0) ? '・' + relLabel(w0) : ''}</small></h3>
<div class="acts">${prevW(w0) ? '<button class="btn ghost sm" data-a="repWeek" data-d="-1">前の週へ</button>' : ''}${nx && !ro ? `<button class="btn${editNow ? ' ghost' : ''}" data-a="repWeek" data-d="1">翌週へ進める</button>` : ''}</div></div>
<div class="rsum">
  <div><span>今月の目標（${+month(w0).slice(5)}月）</span><b>${x.tg == null ? '未設定' : x.tg + '件'}</b></div>
  <div><span>現在の着地予測</span><b>${x.use == null ? '未入力' : f1(x.use) + '件'}</b>${x.fv == null && x.use != null ? '<small class="mut">参考値</small>' : ''}</div>
  <div><span>目標との差</span><b class="${x.gap == null ? '' : x.gap < 0 ? 'orn' : 'pos'}">${x.gap == null ? '—' : sgn(x.gap) + '件'}</b></div>
  <div class="w2"><span>ここ4週の約束</span><b>${esc(count4Text(c4))}</b></div>
  <div class="w4 rcls"><span>管理区分</span><p>${clsBadge(c.c)}${autoTags(c)}${c.manual ? '<small class="mut">手動で指定</small>' : '<small class="mut">生産性と目標件数で自動判定</small>'} <small class="mut">${esc(DS.productivity.label)} ${m && m.prod != null ? m.prod.toFixed(2) : '未連携'}／基準 ${std == null ? '未設定' : std.toFixed(2)}</small></p></div>
</div>
${lt ? `<p class="hint">通常管理のため、数字の確認が中心です。約束の入力は任意で、結果が未入力でも週を確定できます。着地予測が目標を下回るか、${esc(DS.productivity.label)}が基準を下回ると、自動で要注意になり約束と結果が必須になります。</p>
<div class="rtrend">${ws.slice(0, 4).map((R) => `<div><b>${md(R)}の週</b>${weekNums(t, R)}</div>`).join('')}</div>
${repRow(t, w0, w0, { ro, primary: true, light: true })}
${ws.length > 1 ? `<details class="more" data-k="rep-${t.id}"${(S.ui.open || {})['rep-' + t.id] ? ' open' : ''}><summary>詳しく（過去の約束と結果 ${ws.length - 1}週）</summary>${ws.slice(1).map((R) => repRow(t, R, w0, { ro })).join('')}</details>` : ''}`
  : ws.map((R) => repRow(t, R, w0, { ro, primary: R === w0 })).join('')}
</section>`;
  }

  /* ---------- 保存 ---------- */
  let saveTimer = null, saveState = Store.memoryOnly ? 'mem' : 'saved', savedAt = '';
  function save() {
    saveState = 'saving'; paintSave();
    clearTimeout(saveTimer);
    saveTimer = setTimeout(doSave, 350);
  }
  function doSave() {
    try { Store.save(S); saveState = 'saved'; savedAt = nowIso(); }
    catch (e) { saveState = Store.memoryOnly ? 'mem' : 'fail'; }
    paintSave();
  }
  function paintSave() {
    const el = document.getElementById('save');
    if (!el) return;
    el.className = 'save ' + saveState;
    el.innerHTML = saveState === 'saving' ? '保存中…'
      : saveState === 'saved' ? `保存済み${savedAt ? ' ' + hm(savedAt) : ''}`
      : saveState === 'mem' ? 'このブラウザでは保存できません（再読込で消えます）'
      : '保存に失敗しました <button class="btn sm" data-a="retry">再試行</button>';
  }

  /* ---------- 共通部品 ---------- */
  const pid = (p) => 'f_' + p.replace(/[^\w]/g, '_');
  function inp(path, o = {}) {
    const v = getP(path) ?? '';
    const at = `id="${pid(path)}" data-b="${esc(path)}"${o.num ? ' data-t="num"' : ''}${o.r ? ' data-r="1"' : ''}${o.dis ? ' disabled' : ''}${o.x ? ' ' + o.x : ''}`;
    if (o.type === 'date') return `<button type="button" class="dt${v ? '' : ' ph'}" id="${pid(path)}" data-a="pickDate" data-p="${esc(path)}"${o.dis ? ' disabled' : ''}>${v ? esc(mdy(v)) : '日付を選択'}</button>`;
    if (o.area) return `<textarea ${at} rows="${o.rows || 2}" placeholder="${esc(o.ph || '')}">${esc(v)}</textarea>`;
    return `<input ${at} type="${o.num ? 'text' : o.type || 'text'}" ${o.num ? 'inputmode="decimal" autocomplete="off"' : ''} value="${esc(v)}" placeholder="${esc(o.ph || '')}">`;
  }
  function sel(path, opts, o = {}) {
    const v = getP(path) ?? '';
    return `<select id="${pid(path)}" data-b="${esc(path)}"${o.r !== false ? ' data-r="1"' : ''}${o.dis ? ' disabled' : ''}>${o.empty ? `<option value="">${esc(o.empty)}</option>` : ''}${opts.map(([k, l]) => `<option value="${esc(k)}"${k === v ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
  }
  const REQ = '<em class="rq">必須</em>', OPT = '<em class="op">任意</em>';
  const field = (label, ctl, hint, rq) => `<label class="fld"><span>${label}${rq === 1 ? REQ : rq === 0 ? OPT : ''}</span>${ctl}${hint ? `<small>${hint}</small>` : ''}</label>`;
  const badge = (txt, c) => `<span class="bd ${c || ''}">${esc(txt)}</span>`;
  const autoTags = (c) => (c.auto && c.c === 'watch' ? badge('自動で要注意', 'warn') + c.why.map((x) => badge(x, 'plain')).join('') : '');
  const clsBadge = (c) => badge(CLS[c] || CLS.normal, c === 'focus' ? 'focus' : c === 'watch' ? 'warn' : 'plain');
  const users = () => DS.users().map((u) => [u.id, u.name]);
  const missing = (txt) => `<span class="na">${esc(txt)}</span>`;
  function rateLine(t, m) {
    if (!m || m.face == null || m.inHome == null) return '';
    const p = pct(m.inHome, m.face);
    const std = t.kpi?.std != null ? t.kpi.std * 100 : null;
    const d = std != null && p != null ? p - std : null;
    return `${esc(t.kpi.label)} ${p.toFixed(1)}%（対面${m.face}件・宅内${m.inHome}件）${std != null ? `／${t.kpi.provisional ? '仮の' : ''}基準${std}%${d != null ? `・差${d >= 0 ? '+' : '−'}${Math.abs(d).toFixed(1)}pt` : ''}` : ''}`;
  }

  /* ---------- 画面：外枠 ---------- */
  function shell(inner) {
    const tabs = [['status', '今週'], ['mtg', '週次MTG'], ['boxes', '新人の箱'], ['ended', '管理終了'], ['cases', '教育事例集']];
    const endedV = (view === 'trainee' && endInfo(vtid)) || view === 'ended';
    const tabOf = endedV ? 'ended' : ['trainee', 'form', 'endform'].includes(view) ? 'boxes' : ['targets', 'forecasts'].includes(view) ? 'status' : view;
    return `
<header class="hd"><div class="wrap hdin">
  <div class="brand">研修管理 <small>新人育成・週次MTG 試作版</small></div>
</div></header>
<div class="notice"><div class="wrap ntin">
  <span>試作版：架空データのみ。入力内容はこのブラウザ内に自動保存され、他の端末・他の人とは共有されません。</span>
  <span class="nr"><span id="save" class="save"></span><button class="btn sm ghost" data-a="reset">デモを初期化</button></span>
</div></div>
<nav class="snav"><div class="wrap">${tabs.map(([k, l]) => `<a href="#${k}" class="${tabOf === k ? 'on' : ''}">${l}</a>`).join('')}</div></nav>
<main class="wrap">${inner}</main>
<div id="modal"></div>`;
  }

  function weekBar(extra) {
    const w = wk(), r = rec(w), p = prep(w);
    const status = r.status === 'done' ? badge(`確定済み ${md(r.confirmedAt)} ${hm(r.confirmedAt)}`, 'good')
      : r.status === 'mtg' ? badge('MTG中', 'focus')
      : badge(`準備中：着地予測 ${p.fc}/${p.total}名・原案 ${p.dr}/${p.focus}名`, p.fc === p.total && p.dr === p.focus ? 'good' : 'warn');
    return `<div class="wbar">
  <div class="wsel">
    <button class="btn ghost ic" data-a="week" data-d="-1" ${prevW(w) ? '' : 'disabled'} aria-label="前の週">‹</button>
    <select id="weekSel" data-a2="weeksel" aria-label="対象週">${WEEKS.map((x) => `<option value="${x}"${x === w ? ' selected' : ''}>${md(x)}〜${md(add(x, 4))}${relLabel(x) ? '・' + relLabel(x) : ''}</option>`).join('')}</select>
    <button class="btn ghost ic" data-a="week" data-d="1" ${nextW(w) ? '' : 'disabled'} aria-label="次の週">›</button>
  </div>
  <div class="wmeta">
    <label class="inl">担当者 ${sel(`weeks.${w}.managerId`, managers().map((u) => [u.id, u.name]), { dis: ro(w) })}</label>
    <span>${status}</span>
  </div>
  <div class="wact">${extra || ''}</div>
</div>`;
  }

  function mtgButtons(w) {
    const r = rec(w);
    if (r.status === 'done') return `<a class="btn" href="#mtg">確定した記録を見る</a>`;
    if (r.status === 'mtg') return `<a class="btn" href="#mtg">MTGを再開</a>`;
    return `<button class="btn ghost" data-a="continuePrep">準備を続ける</button><button class="btn" data-a="startMtg">MTGを開始</button>`;
  }

  /* ---------- 画面1：今週の育成状況 ---------- */
  function viewStatus() {
    const w = wk(), r = rec(w);
    const rows = trainees(w).map((t) => row(t, w));
    const ds = openAt(w);
    const cnt = {
      under: rows.filter((x) => x.auto).length,
      focus: rows.filter((x) => x.c.c === 'focus').length,
      wait: ds.filter((d) => isWait(d, w)).length,
      over: ds.filter((d) => isOver(d, w)).length,
      unentered: rows.filter((x) => x.fv == null).length,
      nores: rows.filter((x) => needRes(x.t.id, w)).length,
    };
    const has = (fn) => new Set(ds.filter(fn).map((d) => d.tid));
    const waitT = has((d) => isWait(d, w)), overT = has((d) => isOver(d, w));
    const selfN = (fn) => ds.filter((d) => !d.tid && fn(d)).length;
    const u = S.ui;
    let list = rows.filter((x) => {
      if (u.chip === 'under' && !x.auto) return false;
      if (u.chip === 'focus' && x.c.c !== 'focus') return false;
      if (u.chip === 'wait' && !waitT.has(x.t.id)) return false;
      if (u.chip === 'over' && !overT.has(x.t.id)) return false;
      if (u.chip === 'unentered' && x.fv != null) return false;
      if (u.chip === 'nores' && !needRes(x.t.id, w)) return false;
      if (u.cls && x.c.c !== u.cls) return false;
      if (u.concern && !x.c.concern) return false;
      if (u.q) { const q = u.q.trim(); const names = [x.t.name, x.t.code, uname(x.t.mainId), uname(x.t.subId)].join(' '); if (q && !names.includes(q)) return false; }
      return true;
    });
    list.sort((a, b) => (a.prod == null) - (b.prod == null) || (a.prod ?? 0) - (b.prod ?? 0) || a.t.code.localeCompare(b.t.code));
    const all = rows;
    if (!u.sel || !all.find((x) => x.t.id === u.sel)) u.sel = (list[0] || rows[0] || {}).t?.id || null;
    const cur = all.find((x) => x.t.id === u.sel);
    const bulk = rows.filter((x) => x.fv == null && x.ref != null).length;
    const chip = (k, label, n, unit, note) => `<button class="chip ${k}${u.chip === k ? ' on' : ''}" data-a="chip" data-k="${k}" aria-pressed="${u.chip === k}"><b>${n}</b>${unit}<span>${label}${note || ''}</span></button>`;
    const focusNote = cnt.focus > 3 ? '（目安2〜3名を超えています）' : '（目安2〜3名）';

    return `${weekBar(mtgButtons(w))}
<div class="chips">
  ${chip('under', '未達見込み', cnt.under, '名')}
  ${chip('focus', '重点選定済み', cnt.focus, '名', `<em>${focusNote}</em>`)}
  ${chip('wait', '検証待ち', cnt.wait, '件', selfN((d) => isWait(d, w)) ? `<em>（うち${esc(mgrName(w))}自身 ${selfN((d) => isWait(d, w))}件）</em>` : '')}
  ${chip('over', '期限超過', cnt.over, '件', selfN((d) => isOver(d, w)) ? `<em>（うち${esc(mgrName(w))}自身 ${selfN((d) => isOver(d, w))}件）</em>` : '')}
  ${chip('unentered', '着地予測 未入力', cnt.unentered, '名')}
  ${chip('nores', '結果未入力', cnt.nores, '名')}
</div>
<div class="split${u.mdet ? ' mdet' : ''}">
  <section class="lst" aria-label="新人一覧">
    <div class="acts tbar">
      <a class="btn ghost" href="#forecasts">着地予測をまとめて入力</a>
      <a class="btn ghost" href="#targets">月間目標の設定</a>
    </div>
    <div class="tools">
      <input id="q" type="search" data-b="ui.q" data-r="1" value="${esc(u.q)}" placeholder="氏名・担当者で検索" aria-label="検索">
      ${sel('ui.cls', Object.entries(CLS), { empty: '管理区分：すべて' })}
      <label class="ck"><input type="checkbox" id="concernF" data-b="ui.concern" data-r="1"${u.concern ? ' checked' : ''}> 課題ありのみ</label>
      ${u.chip || u.cls || u.concern || u.q ? '<button class="btn sm ghost" data-a="clearF">絞り込み解除</button>' : ''}
    </div>
    ${bulk && !ro(w) ? `<div class="bulk"><span>参考値がある未入力者 ${bulk}名</span><button class="btn sm ghost" data-a="bulk">参考値をそのまま着地予測にする</button></div>` : ''}
    <div class="tbl" role="table">
      <div class="th" role="row"><span>氏名</span><span>入社後</span><span>${esc(DS.productivity.label)}</span><span>月間目標</span><span>月末着地予測（目標差）</span><span>前週比</span><span>管理区分</span><span>先週の約束と結果</span></div>
      ${list.filter((x) => x.c.c !== 'normal').map((x) => listRow(x, w)).join('') || (list.length ? '<p class="empty">要注意・重点管理の新人はいません。通常管理の人は下にまとめています。</p>' : rows.length ? '<p class="empty">条件に合う新人はいません。「絞り込み解除」を押してください。</p>' : '<p class="empty">この週の新人はいません。まず「新人の箱」で「新しい箱を作る」を押してください。</p>')}
    </div>
    ${(() => { const lite = list.filter((x) => x.c.c === 'normal'); return lite.length ? `<div class="lites"><h3>通常管理 <small>${lite.length}名・約束と結果の入力は任意</small></h3>${lite.map((x) => liteRow(x, w)).join('')}</div>` : ''; })()}
    <p class="foot">並び順：${esc(DS.productivity.label)}の低い順（未連携は末尾）。${esc(DS.productivity.label)}の定義・単位は未確認のため、表示値は${esc(DS.sourceLabel)}です。</p>
  </section>
  <aside class="det" aria-label="詳細">${cur ? detail(cur, w) : '<p class="empty">新人を選んでください。</p>'}</aside>
</div>`;
  }

  function liteRow(x, w) {
    const t = x.t, on = S.ui.sel === t.id, std = prodStd(t.id);
    return `<button class="tr lite${on ? ' on' : ''}" data-a="pick" data-id="${t.id}">
  <span class="nm"><b>${esc(t.name)}</b> <small class="mut">新人${esc(t.code)}</small>${x.c.manual ? ' <small class="mut">手動で通常</small>' : x.prod == null || x.use == null || x.tg == null ? ' ' + badge('判定できない項目あり', 'plain') : ''}</span>
  <span>着地 ${x.use == null ? missing('未入力') : `<b>${f1(x.use)}</b>件`}${x.gap != null ? ` <span class="${x.gap < 0 ? 'neg' : 'pos'}">${sgn(x.gap)}</span>` : ''}／目標 ${x.tg == null ? '—' : x.tg + '件'}</span>
  <span class="mut">${esc(DS.productivity.label)} ${x.prod == null ? '未連携' : x.prod.toFixed(2)}${std != null ? `／基準 ${std.toFixed(2)}` : ''}</span>
</button>`;
  }
  function listRow(x, w) {
    const t = x.t, on = S.ui.sel === t.id;
    const fc = x.use == null ? missing(x.ref == null && x.fv == null ? '未算出' : '未入力')
      : `<b>${f1(x.use)}</b>件${x.fv == null ? '<small class="mut">（参考値・未確認）</small>' : ''}${x.gap != null ? ` <span class="${x.gap < 0 ? 'neg' : 'pos'}">${sgn(x.gap)}</span>` : ''}`;
    const tags = [
      x.auto && x.c.c !== 'focus' && !x.c.auto ? badge('未達見込み', 'warn') : '',
      autoTags(x.c),
      x.c.concern ? badge('課題あり', 'warn') : '',
      !t.mainId ? badge('主担当未設定', 'warn') : '',
      handover(t, w) ? badge('引き継ぎ候補', 'plain') : '',
      x.cand && x.c.c === 'normal' && x.c.next ? badge(`次回確認 ${md(x.c.next)}`, 'plain') : '',
    ].join('');
    return `<button class="tr${on ? ' on' : ''}" role="row" data-a="pick" data-id="${t.id}">
  <span class="nm" data-l="氏名"><b>${esc(t.name)}</b> <small class="mut">新人${esc(t.code)}</small>${tags ? `<span class="tags">${tags}</span>` : ''}</span>
  <span data-l="入社後">${x.months}ヶ月</span>
  <span data-l="${esc(DS.productivity.label)}">${x.prod == null ? missing('未連携') : esc(x.prod.toFixed(2))}</span>
  <span data-l="月間目標">${x.tg == null ? missing('未設定') : x.tg + '件'}</span>
  <span data-l="着地（目標差）">${fc}</span>
  <span data-l="前週比">${x.wow == null ? `<small class="mut">${x.wowNote}</small>` : `<span class="${x.wow < 0 ? 'neg' : x.wow > 0 ? 'pos' : ''}">${sgn(x.wow)}</span>`}</span>
  <span data-l="管理区分">${clsBadge(x.c.c)}</span>
  ${(() => {
    const lp = promsOf(t.id, add(w, -7));
    if (!lp.length) return '<span class="pr" data-l="先週の約束と結果"><small class="mut">先週の約束なし</small></span>';
    const c = { done: 0, partial: 0, no: 0 }; let b = 0;
    lp.forEach((p) => { const r = resOf(p); if (r) c[r.v]++; else b++; });
    const head = lp[0].what.length > 14 ? lp[0].what.slice(0, 14) + '…' : lp[0].what;
    const res = RES.filter(([k]) => c[k]).map(([k, l]) => `${l}${c[k]}`).join('・');
    return `<span class="pr" data-l="先週の約束と結果" data-a="openRep" data-id="${t.id}" title="${esc(t.name)}さんの週報を開く"><span class="p1">約束 ${esc(head)}${lp.length > 1 ? `<small class="mut"> ほか${lp.length - 1}件</small>` : ''}</span><span class="p2">結果 ${res ? esc(res) : ''}${b ? badge('結果未入力', 'warn') : ''}</span></span>`;
  })()}
</button>`;
  }

  function detail(x, w) {
    const t = x.t, m = x.m, p = `weeks.${w}`, R = ro(w), c = x.c, mg = mgrName(w);
    const fpath = `${p}.forecasts.${t.id}`;
    const ref = x.ref != null ? f1(x.ref) : null;
    const differs = x.fv != null && ref != null && Math.abs(x.fv - +ref) >= 0.05;
    const reasons = c.reasons || [];
    return `<button class="btn ghost sm back" data-a="back">一覧に戻る</button>
<div class="dhead">
  <h2>${esc(t.name)} <small>新人${esc(t.code)}・入社後${x.months}ヶ月</small></h2>
  <a class="lnk" href="#trainee-${t.id}">新人の箱を開く</a>
  ${!x.m && !x.tg ? '<p class="hint">日報の値と月間目標がまだありません。まず「月間目標の設定」を押して目標を入れてください。</p>' : ''}
  ${handover(t, w) ? `<p class="hint">入社から約3ヶ月です。新人の箱に引き継ぎの下書きがあります。</p>` : ''}
</div>
<dl class="kv">
  <div><dt>月間目標（${+month(w).slice(5)}月）</dt><dd>${x.tg == null ? missing('未設定') : x.tg + '件'}</dd></div>
  <div><dt>月末着地の参考値</dt><dd>${ref == null ? missing('未算出') : `<b>${ref}件</b>`}</dd></div>
  ${rateLine(t, m) ? `<div class="w2"><dt>前週の行動指標</dt><dd>${esc(rateLine(t, m))}</dd></div>` : ''}
</dl>
<details class="more" data-k="kv-${t.id}"${(S.ui.open || {})['kv-' + t.id] ? ' open' : ''}><summary>詳しく</summary>
<dl class="kv">
  <div><dt>${esc(DS.productivity.label)}</dt><dd>${x.prod == null ? missing('未連携') : x.prod.toFixed(2)}</dd></div>
  <div><dt>当月累計獲得</dt><dd>${m?.cum == null ? missing('未連携') : m.cum + '件'}</dd></div>
  <div><dt>実稼働／予定</dt><dd>${m?.worked == null ? missing('未連携') : m.worked + '日'}／${m?.planned == null ? missing('未連携') : m.planned + '日'}</dd></div>
  <div class="w2"><dt>参考値の出し方</dt><dd>${ref == null ? '日報の値がそろっていないため算出できません' : `当月累計${m.cum} ÷ 実稼働${m.worked}日 × 予定${m.planned}日`}</dd></div>
  <div class="w2"><dt>担当・所属</dt><dd>主担当 ${esc(uname(t.mainId))}・サブ担当 ${esc(uname(t.subId))}${t.orgId ? '・' + esc((DS.org(t.orgId) || {}).name || '') : ''}</dd></div>
</dl>
<p class="src">日報の値：${DS.linked ? '連携済み' : '未連携（' + esc(DS.sourceLabel) + '）'}${m?.updatedAt ? `・取得 ${md(m.updatedAt)} ${hm(m.updatedAt)}` : ''}</p>
</details>

<h3>月末着地予測 <small>${esc(mg)}の見込み</small></h3>
<div class="row">
  ${(() => {
    const pv = w > CUR && prevW(w) ? fcVal(t.id, prevW(w)) : null;
    const ph = pv != null ? `前週 ${f1(pv)}件（未確定の参考）` : ref ?? '';
    const hint = fcErr[`${fpath}.value`] ? `<span class="err">${esc(fcErr[`${fpath}.value`])}</span>`
      : x.fv != null && x.tg && x.fv > x.tg * 3 ? '<span class="warnmsg">目標に比べて大きい値です。入力を確認してください</span>'
      : pv != null && x.fv == null ? '薄い数字は前週の予測です。今週の値を入力してください' : '';
    return field('着地予測（件）', inp(`${fpath}.value`, { num: 1, type: 'number', r: 1, dis: R, ph }), hint);
  })()}
  ${!R && ref != null && x.fv == null ? `<button class="btn ghost sm" data-a="useRef" data-id="${t.id}">参考値 ${ref}件を採用</button>` : ''}
</div>
${differs ? field('参考値と変えた根拠（一言）', inp(`${fpath}.reason`, { dis: R, ph: '例：月末に研修日が入る' }), '', 1) : ''}

<h3>管理区分</h3>
<div class="seg" role="radiogroup">${Object.entries(CLS).map(([k, l]) => `<button class="${c.c === k ? 'on' : ''}" data-a="setCls" data-id="${t.id}" data-c="${k}" role="radio" aria-checked="${c.c === k}" ${R ? 'disabled' : ''}>${l}</button>`).join('')}</div>
<p class="mut sm">${c.manual ? `手動で指定しています。${R ? '' : `<button class="btn ghost sm" data-a="autoCls" data-id="${t.id}">自動判定に戻す</button>`}` : `自動判定：${esc(DS.productivity.label)} ${x.prod == null ? '未連携' : x.prod.toFixed(2)}／基準 ${prodStd(t.id) == null ? '未設定' : prodStd(t.id).toFixed(2)}、着地 ${x.use == null ? '未入力' : f1(x.use) + '件'}／目標 ${x.tg == null ? '未設定' : x.tg + '件'}`}</p>
<label class="ck"><input type="checkbox" id="${pid(`${p}.cls.${t.id}.concern`)}" data-b="${p}.cls.${t.id}.concern" data-r="1" ${c.concern ? 'checked' : ''} ${R ? 'disabled' : ''}> ${esc(mg)}が課題ありと判断（達成見込みでも重点候補にする）</label>
<p class="cand">${x.auto ? badge('自動候補', 'warn') + ' 月末着地が目標未満' : x.c.concern ? badge(`${mg}の判断で候補`, 'warn') : '重点候補ではありません'}</p>
${c.c === 'focus' ? `
  <h4>選定理由</h4>
  <div class="rs">${REASONS.map(([k, l]) => `<button class="tog${reasons.includes(k) ? ' on' : ''}" data-a="reason" data-id="${t.id}" data-k="${k}" aria-pressed="${reasons.includes(k)}" ${R ? 'disabled' : ''}>${l}</button>`).join('')}</div>
  <details class="more" data-k="note-${t.id}"${(S.ui.open || {})['note-' + t.id] || !blank(c.note) ? ' open' : ''}><summary>詳しく（補足）</summary>${field('補足', inp(`${p}.cls.${t.id}.note`, { dis: R, ph: '例：先輩が同席しないと商談を進められない' }), '', 0)}</details>
  <button class="btn ghost" data-a="goDraft" data-id="${t.id}">${rec(w).status === 'prep' ? '原案を記入する' : '分析を開く'}</button>`
  : c.c === 'watch' && c.auto ? `
  <p class="cand">${autoTags(c)}</p>
  <p class="mut sm">要注意のため、週報で約束と結果の入力が必要です。手動で区分を選ぶと、自動判定より優先されます。</p>
  <div class="row">${field('次に確認する日（任意）', inp(`${p}.cls.${t.id}.next`, { type: 'date', dis: R }))}</div>`
  : c.c === 'watch' ? `
  <div class="row">${field('次回確認日', inp(`${p}.cls.${t.id}.next`, { type: 'date', dis: R }), '', 1)}</div>
  ${field('短いメモ', inp(`${p}.cls.${t.id}.memo`, { dis: R }), '', 0)}`
  : x.cand ? `<div class="row">${field('次に確認する日（任意）', inp(`${p}.cls.${t.id}.next`, { type: 'date', dis: R }), '今週は重点にしない場合も、確認日を残せます')}</div>`
  : `<p class="mut">通常管理のため、詳細の入力は不要です。</p>`}`;
  }

  /* ---------- 画面2：週次MTG ---------- */
  function viewMtg() {
    const w = wk(), r = rec(w);
    if (!S.ui.step || !STEPS.find(([k]) => k === S.ui.step)) S.ui.step = firstOpen(w);
    const step = S.ui.step;
    const mode = r.status === 'done' ? '確定後' : r.status === 'mtg' ? 'MTG中' : '事前準備';
    const next = nextAction(w, step);
    const pp = prep(w), ready = pp.fc === pp.total && pp.dr === pp.focus;
    const extra = r.status === 'prep' ? `<button class="btn${ready ? '' : ' ghost'}" data-a="startMtg">MTGを開始</button>`
      : r.status === 'mtg' ? ''
      : `<button class="btn ghost" data-a="reopen">修正する</button>`;
    return `${weekBar(extra)}
<div class="mode ${r.status}">${esc(mode)}<span>参加者：${(r.participants || []).map(uname).map(esc).join('・')}</span></div>
<ol class="steps">${STEPS.map(([k, l], i) => `<li><button class="${k === step ? 'on' : ''}${stepDone(k, w) ? ' ok' : ''}" data-a="step" data-k="${k}"><i>${i + 1}</i><span>${k === 's5' ? esc(mgrName(w)) + 'の' : ''}${l}${stepDone(k, w) ? '<small>済み</small>' : ''}</span></button></li>`).join('')}</ol>
${next ? `<p class="next"><b>次の操作</b>${esc(next)}</p>` : ''}
<section class="stepc">${({ s1, s2, s3, s4, s5, s6 })[step](w)}</section>`;
  }

  function nextAction(w, step) {
    const r = rec(w);
    if (r.status === 'done') return '';
    if (step === 's1') { const d = carried(w).find((d) => !d.reviews?.[w]?.ok); return d ? `「${d.title.slice(0, 24)}…」の実行結果と効果を記録する` : '前週の決定事項は確認済みです。次の段階へ進んでください'; }
    if (step === 's2') return r.done.s2 ? '確認済みです' : '前週からの変化と重点対象の選定理由を確認し、「確認した」を押す';
    if (step === 's3') {
      const ids = focusIds(w);
      if (!ids.length) return '今週の重点対象はいません。次の段階へ進んでください';
      if (r.status === 'prep') { const id = ids.find((id) => !draftDone(analysis(w, id))); return id ? `${DS.trainee(id).name}さんの原案を記入する` : '原案はそろっています。MTGを開始してください'; }
      const id = ids.find((id) => !analysis(w, id).decisionId);
      return id ? `${DS.trainee(id).name}さんの最終決定を入力し、「この施策で決定」を押す` : '全員の施策を決定済みです';
    }
    if (step === 's4') return r.done.s4 ? '記録済みです' : '新しい発見があれば「事例に残す」、なければ「今週は該当なし」を押す';
    if (step === 's5') return r.done.s5 ? '保存済みです' : '3項目を記入して「振り返りを保存」を押す';
    if (step === 's6') return '担当・期限・完了条件・検証日を確認して「合意事項を確定」を押す';
    return '';
  }

  function stepNav(w, k) {
    const i = STEPS.findIndex(([x]) => x === k);
    const nx = STEPS[i + 1];
    return `<div class="snext">${i > 0 ? `<button class="btn ghost" data-a="step" data-k="${STEPS[i - 1][0]}">前の段階へ</button>` : '<span></span>'}${nx ? `<button class="btn ghost" data-a="step" data-k="${nx[0]}">次へ：${nx[0] === 's5' ? esc(mgrName(w)) + 'の' : ''}${nx[1]}</button>` : ''}</div>`;
  }

  /* s1 前週の決定事項 */
  function s1(w) {
    const list = carried(w);
    return `<h2>前週までの決定事項 <small>${list.length}件</small></h2>
<p class="mut">実行（未着手・一部実行・実行済）と効果（検証待ち・改善あり・一部改善・改善なし・判断保留）を分けて記録します。検証が済むまで翌週以降も表示されます。</p>
<p class="mut sm">期限超過は、選択中の週の開始日（${md(w)}）より前に実施期限が過ぎ、実行済になっていないものです。前週中が期限のものは、この週に実行結果を記録するまで「実行結果 未記録」と表示します。</p>
${list.map((d) => decisionReview(d, w)).join('') || '<p class="empty">確認する決定事項はありません。</p>'}
${stepNav(w, 's1')}`;
  }

  function decisionReview(d, w) {
    const s0 = st(d, w), R = ro(w);
    if (!R && !d.reviews?.[w] && s0.exec === 'done') { d.reviews = d.reviews || {}; const lastDate = Object.keys(d.reviews || {}).filter((k) => k < w).sort().map((k) => d.reviews[k].date).filter(Boolean).pop(); d.reviews[w] = { exec: 'done', effect: 'pending', ...(lastDate ? { date: lastDate } : {}) }; }
    const s = st(d, w), p = `decisions.${d.id}.reviews.${w}`, v = d.reviews?.[w] || {};
    const t = d.tid ? DS.trainee(d.tid) : null;
    const m = t ? DS.metric(t.id, w) : null;
    const exec = v.exec || s.exec, eff = v.effect || 'pending';
    const over = isOver(d, w);
    const err = v._err ? `<p class="err">${esc(v._err)}</p>` : '';
    const history = Object.keys(d.reviews || {}).filter((k) => k < w && d.reviews[k].ok).sort();
    return `<article class="card dec${v.ok ? ' ok' : ''}">
  <header>
    <div><b>${t ? esc(t.name) + ' <small class="mut">新人' + esc(t.code) + '</small>' : esc(uname(d.owner)) + '自身の改善'}</b>
    <span class="mut">決定 ${md(d.wk)}の週</span></div>
    <div class="tags">${badge(EXEC[s.exec], s.exec === 'done' ? 'good' : 'plain')}${badge(EFF[s.effect], EFF_C[s.effect])}${over ? badge(`実施期限超過（${md(s.due)}）`, 'bad') : isUnrec(d, w) ? badge(`実行結果 未記録（期限 ${md(s.due)}）`, 'warn') : ''}${S.weeks[d.wk] && S.weeks[d.wk].status !== 'done' ? badge(`${md(d.wk)}の週のMTGは未確定`, 'warn') : ''}</div>
  </header>
  <p class="plan">${esc(s.plan)}</p>
  <p class="mut sm">担当 ${esc(uname(d.owner))}・期限 ${md(s.due)}・完了条件 ${esc(d.cond || '—')}・効果の確認日 ${md(d.verifyDate)}・判断基準 ${esc(d.criteria || '—')}</p>
  ${history.length ? `<details><summary>これまでの経過（${history.length}回）</summary>${history.map((k) => reviewSummary(d.reviews[k], k)).join('')}</details>` : ''}
  ${t && rateLine(t, m) ? `<p class="hint">今週の日報値（${esc(DS.sourceLabel)}）：${esc(rateLine(t, m))}</p>` : ''}
  <div class="grid2">
    ${field('実行', sel(`${p}.exec`, Object.entries(EXEC), { empty: '選択', dis: R }), '', 1)}
    ${exec === 'done' || exec === 'partial' ? field('実施日（指導日）', inp(`${p}.date`, { type: 'date', dis: R })) : ''}
  </div>
  ${exec && exec !== 'done' ? `<div class="grid2">${field('未実行の理由', inp(`${p}.reason`, { dis: R }), '', 1)}${field('再予定日', inp(`${p}.resched`, { type: 'date', dis: R }), '', 1)}</div>` : ''}
  ${exec === 'done' || exec === 'partial' ? `
  <div class="grid2">
    ${field('効果', sel(`${p}.effect`, Object.entries(EFF), { dis: R }))}
    ${field('行動の変化', inp(`${p}.behavior`, { area: 1, dis: R, ph: '例：同行時、質問の後に返答を待てていた' }))}
    ${field('数値の結果', inp(`${p}.result`, { area: 1, dis: R, ph: '例：宅内商談率 2.0%（変化なし）' }))}
  </div>
  ${eff === 'pending' && exec === 'done' ? '<p class="hint">実行済みでも、効果を検証するまで「検証待ち」として翌週も表示されます。</p>' : ''}
  ${eff === 'none' ? `<p class="hint warn">行動が変わっても数字が変わらない場合は、原因の仮説そのものを見直します。</p>
    <div class="grid2">${field('仮説の見直し', inp(`${p}.rethink`, { area: 1, dis: R }), '', 1)}${field('次の施策（この決定に追記）', inp(`${p}.newPlan`, { area: 1, dis: R }), '', 1)}${field('次の施策の期限', inp(`${p}.newDue`, { type: 'date', dis: R }), '', 0)}</div>` : ''}
  ${eff === 'hold' ? `<div class="grid2">${field('次回確認日', inp(`${p}.nextCheck`, { type: 'date', dis: R }))}</div>` : ''}` : ''}
  ${err}
  ${R ? '' : `<div class="acts">
    <button class="btn${v.ok || carried(w).find((x) => !x.reviews?.[w]?.ok)?.id !== d.id ? ' ghost' : ''}" data-a="reviewOk" data-id="${d.id}">${v.ok ? '記録済み（更新）' : 'この内容で記録'}</button>
    ${v.ok && exec === 'done' && (eff === 'improved' || eff === 'partial') ? `<button class="btn ghost" data-a="closeDec" data-id="${d.id}">${v.close ? '完了を取り消す' : 'この決定を完了にする'}</button>` : ''}
    ${v.ok && eff !== 'pending' && d.tid ? caseBtn(d, w) : ''}
  </div>`}
</article>`;
  }
  function reviewSummary(v, k) {
    return `<div class="rv"><b>${md(k)}の週</b> ${badge(EXEC[v.exec] || '—', 'plain')}${badge(EFF[v.effect] || '—', EFF_C[v.effect] || 'plain')}
${v.date ? `<span class="mut">実施 ${md(v.date)}</span>` : ''}${v.reason ? `<p>未実行理由：${esc(v.reason)}（再予定 ${md(v.resched)}）</p>` : ''}
${v.behavior ? `<p>行動の変化：${esc(v.behavior)}</p>` : ''}${v.result ? `<p>結果：${esc(v.result)}</p>` : ''}
${v.rethink ? `<p>仮説の見直し：${esc(v.rethink)}</p>` : ''}${v.newPlan ? `<p>次の施策：${esc(v.newPlan)}（期限 ${md(v.newDue)}）</p>` : ''}
${v.nextCheck ? `<p>次回確認日：${md(v.nextCheck)}</p>` : ''}${v.close ? '<p>この週で完了</p>' : ''}</div>`;
  }
  function caseBtn(d, w) {
    const has = Object.values(S.cases).find((c) => c.src === d.id && c.srcWk === w);
    return has ? `<a class="btn ghost" href="#cases">事例に登録済み</a>` : `<button class="btn ghost" data-a="toCase" data-id="${d.id}">事例に残す</button>`;
  }

  /* s2 全員の着地予測 */
  function s2(w) {
    const r = rec(w), rows = trainees(w).map((t) => row(t, w)).sort((a, b) => (a.gap ?? 99) - (b.gap ?? 99));
    return `<h2>全員の着地予測 <small>${rows.length}名</small></h2>
<div class="tbl t2">
  <div class="th"><span>氏名</span><span>着地（目標差）</span><span>前週比</span><span>管理区分</span><span>選定理由・メモ</span></div>
  ${rows.map((x) => `<div class="tr static">
    <span data-l="氏名"><b>${esc(x.t.name)}</b> <small class="mut">新人${esc(x.t.code)}</small></span>
    <span data-l="着地（目標差）">${x.use == null ? missing(x.ref == null ? '未算出' : '未入力') : `${f1(x.use)}件 ${x.gap != null ? `<span class="${x.gap < 0 ? 'neg' : 'pos'}">${sgn(x.gap)}</span>` : ''}`}${x.fv == null && x.use != null ? '<small class="mut">（参考値）</small>' : ''}</span>
    <span data-l="前週比">${x.wow == null ? `<small class="mut">${x.wowNote}</small>` : sgn(x.wow)}</span>
    <span data-l="管理区分">${clsBadge(x.c.c)}${autoTags(x.c)}${x.auto && x.c.c !== 'focus' ? badge('未選定', 'warn') : ''}</span>
    <span data-l="理由・メモ">${x.c.c === 'focus' ? esc((x.c.reasons || []).map((k) => (REASONS.find((y) => y[0] === k) || [])[1]).filter(Boolean).join('・') + (x.c.note ? '／' + x.c.note : '')) : x.c.c === 'watch' ? `次回 ${md(x.c.next)}・${esc(x.c.memo || '')}` : x.c.next ? `次回確認 ${md(x.c.next)}` : ''}</span>
  </div>`).join('')}
</div>
${ro(w) ? '' : `<div class="acts"><button class="btn${r.done.s2 ? ' ghost' : ''}" data-a="doneStep" data-k="s2">${r.done.s2 ? '確認済み' : '確認した'}</button><a class="btn ghost" href="#status">区分・選定を変更する</a></div>`}
${stepNav(w, 's2')}`;
  }

  /* s3 重点対象の分析 */
  function s3(w) {
    const r = rec(w), ids = focusIds(w);
    if (!ids.length) return `<h2>重点対象の分析</h2><p class="empty">今週の重点対象はいません。重点にする場合は、まず「今週」で新人を選び「重点管理」を押してください。</p>${stepNav(w, 's3')}`;
    if (!ids.includes(S.ui.ftid)) S.ui.ftid = ids.find((id) => !(r.status === 'prep' ? draftDone(analysis(w, id)) : analysis(w, id).decisionId)) || ids[0];
    const tid = S.ui.ftid, t = DS.trainee(tid), a = analysis(w, tid), x = row(t, w);
    const prepMode = r.status === 'prep', R = ro(w), ap = `analyses.${w}:${tid}`;
    const pd0 = lastDecision(tid, w), pa = prevAnalysis(tid, w);
    const ps = pd0 ? st(pd0, w) : null;
    const src = a.snap || a.draft || {};
    const fieldsUse = FIELDS.filter(([k]) => k !== 'verify' || pa);
    return `<h2>重点対象の分析</h2>
<div class="ftabs">${ids.map((id) => { const aa = analysis(w, id); const ok = prepMode ? draftDone(aa) : !!aa.decisionId; return `<button class="${id === tid ? 'on' : ''}" data-a="ftid" data-id="${id}">${esc(DS.trainee(id).name)}${ok ? '<small>済み</small>' : ''}</button>`; }).join('')}</div>
<div class="fixed">
  <div><b>${esc(t.name)}</b> <small class="mut">新人${esc(t.code)}・${x.months}ヶ月</small></div>
  <div>着地 ${x.use == null ? missing('未入力') : `<b>${f1(x.use)}件</b>`}／目標 ${x.tg ?? '—'}件 ${x.gap != null ? `<span class="${x.gap < 0 ? 'neg' : 'pos'}">${sgn(x.gap)}</span>` : ''}</div>
  ${rateLine(t, x.m) ? `<div class="mut sm">${esc(rateLine(t, x.m))}</div>` : ''}
  <div class="sm">前週の施策：${pd0 ? `${esc(ps.plan)} ${badge(EXEC[ps.exec], 'plain')}${badge(EFF[ps.effect], EFF_C[ps.effect])}${ps.cur?.result ? `<br>結果：${esc(ps.cur.result)}` : ''}` : '<span class="mut">なし（初回）</span>'}</div>
</div>
${(() => {
  const last = promsOf(tid, add(w, -7)), ed = !ro(w) && !repDone(tid, w);
  return `<section class="lastp"><h3>先週の約束と結果 <small>${md(add(w, -7))}の週に約束したこと</small></h3>
${last.length ? `<div class="lp">${last.map((p, i) => `<div class="lpr">${promCell(p, t, w, i)}${resCell(p, i, ed)}</div>`).join('')}</div>` : '<p class="mut">先週の約束はありません。</p>'}
<a class="lnk" href="#trainee-${tid}">${esc(t.name)}さんの週報を開く</a></section>
<h3 class="nowp">今週の約束を決める <small>決定した施策は、週報の「今週の約束」に入ります</small></h3>`;
})()}
${pa ? `<details class="prev"><summary>前回（${md(pa.wk)}の週）の分析全文を開く</summary>${FIELDS.filter(([k]) => !blank((pa.final || {})[k]) || !blank((pa.snap || pa.draft || {})[k])).map(([k, l]) => `<p><b>${l}</b><br>${esc(pa.final?.[k] || (pa.snap || pa.draft)[k])}</p>`).join('')}${!blank(pa.coach?.zure) || !blank(pa.coach?.shiten) ? `<p><b>${esc(coachName(pa.wk))}の指摘</b><br>${esc(pa.coach.zure || '')} ${esc(pa.coach.shiten || '')}</p>` : ''}</details>` : ''}

${prepMode && pa && !R ? `<div class="acts carry"><button class="btn ghost" data-a="carry" data-id="${tid}">前週を引き継ぐ</button><span class="mut sm">前回の最終決定と結果を、原案の空欄に複写します。複写後は直すだけです。</span></div>` : ''}
<div class="cmp${prepMode ? ' prep' : ''}">
  <div class="ch"><span>${esc(mgrName(w))}の原案${a.snapAt ? `<small>（${md(a.snapAt)} ${hm(a.snapAt)} 時点で保存）</small>` : ''}</span>${prepMode ? '' : '<span>最終決定（原案から引き継ぎ、変更箇所のみ編集）</span>'}</div>
  ${fieldsUse.map(([k, l, q]) => {
    const changed = !prepMode && (a.final[k] || '').trim() !== (src[k] || '').trim();
    return `<div class="cr">
      <div class="cl"><b>${l}${prepMode ? (DRAFT_REQ.includes(k) ? REQ : OPT) : ''}</b><small>${esc(k === 'verify' && !pa ? '初回は入力不要' : q)}</small>
        ${prepMode ? inp(`${ap}.draft.${k}`, { area: 1, rows: 2, r: 1, dis: R }) + (R ? '' : qchips(`${ap}.draft.${k}`, k, x, t)) : `<p class="ro">${blank(src[k]) ? '<span class="mut">（未記入）</span>' : esc(src[k])}</p>`}
      </div>
      ${prepMode ? '' : `<div class="cl fin${changed ? ' chg' : ''}"><b>${l}${k === 'plan' ? REQ : ''} ${changed ? badge('変更', 'focus') : ''}</b>${inp(`${ap}.final.${k}`, { area: 1, rows: 2, dis: R, r: 1 })}${R ? '' : qchips(`${ap}.final.${k}`, k, x, t)}</div>`}
    </div>`;
  }).join('')}
</div>
${prepMode && !R ? `<div class="acts"><button class="btn${ids.every((id) => draftDone(analysis(w, id))) ? ' ghost' : ''}" data-a="finishDraft" data-id="${tid}">原案の記入を終える</button><span class="mut sm">入力中の内容は自動で保存されています。</span></div>` : ''}
${prepMode ? `<p class="hint">${esc(coachName(w))}の指摘と最終決定はMTG中に記入します。原案はMTG開始時点の内容で保存され、その後の指摘で書き換わりません。</p>` : `
<div class="coach">
  <h3>${esc(coachName(w))}の指摘</h3>
  <div class="grid2">
    ${field('判断のズレ', inp(`${ap}.coach.zure`, { area: 1, dis: R, ph: '例：対面数は計画（週100件）を満たしている。母数ではなく商談の進め方に課題がある' }), '', 0)}
    ${field('不足している視点', inp(`${ap}.coach.shiten`, { area: 1, dis: R, ph: '例：同行で、顧客が答える前に説明を続けている。質問後に返答を待つ練習が必要' }), '', 0)}
  </div>
</div>
<div class="decide">
  <h3>決定事項</h3>
  <div class="grid3">
    ${field('担当', sel(`${ap}.dec.owner`, users(), { dis: R, r: false, empty: '選択' }), '', 1)}
    <div>${field('実施期限', inp(`${ap}.dec.due`, { type: 'date', dis: R }), '', 1)}${R ? '' : dq(`${ap}.dec.due`, [['今週金曜', add(w, 4)], ['翌週金曜', add(w, 11)]])}</div>
    <div>${field('効果の確認日', inp(`${ap}.dec.verifyDate`, { type: 'date', dis: R }), '', 1)}${R ? '' : dq(`${ap}.dec.verifyDate`, [['翌週月曜', add(w, 7)], ['翌週木曜', add(w, 10)]])}</div>
  </div>
  <div class="grid2">
    <div>${field('実施の完了条件', inp(`${ap}.dec.cond`, { dis: R, ph: '例：返答を待つロープレを3回、同行1回' }), '', 1)}${R ? '' : qchips(`${ap}.dec.cond`, 'cond')}</div>
    <div>${field('効果の判断基準', inp(`${ap}.dec.criteria`, { dis: R, ph: '例：同行時に質問後に返答を待てる／宅内商談率' }), '', 1)}${R ? '' : qchips(`${ap}.dec.criteria`, 'criteria')}</div>
  </div>
  ${a._err ? `<p class="err">${esc(a._err)}</p>` : ''}
  ${R ? '' : `<div class="acts"><button class="btn" data-a="decide" data-id="${tid}">${a.decisionId ? '決定内容を更新' : 'この施策で決定'}</button>${a.decisionId ? badge('決定済み・実行管理に登録', 'good') : ''}</div>${a.decisionId ? `<p class="hint">この決定は、翌週（${md(add(w, 7))}の週）の「前週の決定事項」に表示される予定です。</p>` : ''}`}
</div>`}
${stepNav(w, 's3')}`;
  }

  /* s4 教育事例 */
  function s4(w) {
    const r = rec(w);
    const cand = decs().filter((d) => d.tid && d.reviews?.[w]?.ok && d.reviews[w].effect && d.reviews[w].effect !== 'pending');
    return `<h2>教育事例 <small>新しい発見があった場合だけ保存</small></h2>
${cand.length ? cand.map((d) => { const v = d.reviews[w]; return `<article class="card"><p class="plan">${esc(st(d, w).plan)}</p><p>${badge(EFF[v.effect], EFF_C[v.effect])} ${esc(v.behavior || '')} ${esc(v.result || '')}</p>${ro(w) ? '' : `<div class="acts">${caseBtn(d, w)}</div>`}</article>`; }).join('') : '<p class="empty">今週、効果を検証した決定事項はありません。</p>'}
${ro(w) ? '' : `<div class="acts"><button class="btn${r.done.s4 ? ' ghost' : ''}" data-a="doneStep" data-k="s4">${r.done.s4 ? '記録済み' : '今週は該当なし'}</button><a class="btn ghost" href="#cases">教育事例集を開く</a></div>`}
${stepNav(w, 's4')}`;
  }

  /* s5 振り返り */
  function s5(w) {
    const r = rec(w), R = ro(w), p = `weeks.${w}.reflection`, mg = mgrName(w);
    const dd = r.reflDec ? S.decisions[r.reflDec] : null;
    return `<h2>${esc(mg)}の振り返り ${badge('非公開', 'lock')}</h2>
<p class="mut">新人本人や担当替え先には共有されません。評価点やランキングには使いません。</p>
${field('今週変えた指導', inp(`${p}.changed`, { area: 1, dis: R }), '', 1)}
${field('自分に足りなかったこと', inp(`${p}.lacking`, { area: 1, dis: R }), '', 1)}
${field('翌週変える行動', inp(`${p}.next`, { area: 1, dis: R, ph: '例：同行では、新人が質問した後に口を挟まない' }), '', 1)}
${r._err ? `<p class="err">${esc(r._err)}</p>` : ''}
${R ? '' : `<div class="acts">
  <button class="btn${r.done.s5 ? ' ghost' : ''}" data-a="saveRefl">${r.done.s5 ? '保存済み（更新）' : '振り返りを保存'}</button>
  <button class="btn ghost" data-a="reflAct">${dd ? '実行項目を更新' : '翌週の行動を実行項目にする'}</button>
  ${dd ? badge('実行項目に登録済み', 'good') : ''}
</div>`}
${stepNav(w, 's5')}`;
  }

  /* s6 合意事項 */
  function s6(w) {
    const r = rec(w), R = ro(w);
    const list = decs().filter((d) => d.wk === w);
    const carriedChanged = carried(w).filter((d) => { const v = d.reviews?.[w]; return v?.ok && (v.newPlan || v.resched || v.nextCheck); });
    const lacks = list.filter((d) => ['owner', 'due', 'cond', 'verifyDate', 'criteria'].some((k) => blank(d[k])));
    const notes = [];
    if (!stepDone('s1', w)) notes.push('前週の決定事項に未記録があります');
    if (!stepDone('s3', w)) notes.push('施策が未決定の重点対象がいます');
    return `<h2>合意事項 <small>今週決めたこと ${list.length}件</small></h2>
${list.length ? `<p class="mut sm">ここで決めた事項は、翌週（${md(add(w, 7))}の週）の「前週の決定事項」に表示される予定です。</p>` : ''}
${list.map((d) => { const t = d.tid ? DS.trainee(d.tid) : null, p = `decisions.${d.id}`; return `<article class="card${lacks.includes(d) ? ' lack' : ''}">
  <header><b>${t ? esc(t.name) : esc(uname(d.owner)) + '自身の改善'}</b>${lacks.includes(d) ? badge('未入力あり', 'bad') : badge('そろっています', 'good')}</header>
  <p class="plan">${esc(d.title)}</p>
  <div class="grid3">${field('担当', sel(`${p}.owner`, users(), { dis: R }))}${field('実施期限', inp(`${p}.due`, { type: 'date', dis: R, r: 1 }))}${field('効果の確認日', inp(`${p}.verifyDate`, { type: 'date', dis: R, r: 1 }))}</div>
  <div class="grid2">${field('完了条件', inp(`${p}.cond`, { dis: R, r: 1 }))}${field('判断基準', inp(`${p}.criteria`, { dis: R, r: 1 }))}</div>
</article>`; }).join('') || '<p class="empty">今週新たに決めた事項はありません。</p>'}
${carriedChanged.length ? `<h3>前週からの継続（経過を追記済み）</h3>${carriedChanged.map((d) => { const v = d.reviews[w]; return `<p class="card sm"><b>${d.tid ? esc(DS.trainee(d.tid).name) : esc(uname(d.owner)) + '自身'}</b>：${esc(v.newPlan || st(d, w).plan)} ${v.resched ? `（再予定 ${md(v.resched)}）` : ''}${v.newDue ? `（期限 ${md(v.newDue)}）` : ''}${v.nextCheck ? `（次回確認 ${md(v.nextCheck)}）` : ''}</p>`; }).join('')}` : ''}
${notes.length && !R ? `<p class="hint warn">${notes.map(esc).join('／')}（確定はできます）</p>` : ''}
${R ? `<p class="hint">${md(r.confirmedAt)} ${hm(r.confirmedAt)} に確定しました。修正する場合は上の「修正する」を押してください。</p>` : `<div class="acts"><button class="btn" data-a="confirm" ${lacks.length || r.status === 'prep' ? 'disabled' : ''}>合意事項を確定</button>${r.status === 'prep' ? '<span class="mut">MTGを開始すると確定できます</span>' : lacks.length ? '<span class="mut">未入力の項目を埋めると確定できます</span>' : ''}</div>`}
${stepNav(w, 's6')}`;
  }

  /* ---------- 画面3：新人の箱（一覧） ---------- */
  function viewBoxes() {
    const w = wk(), u = S.ui, q = (u.bq || '').trim();
    const all = DS.trainees().filter((t) => !endInfo(t.id));
    const list = all.filter((t) => (!q || [t.name, t.code, uname(t.mainId), uname(t.subId)].join(' ').includes(q)) && (!u.bcls || cls(t.id, w).c === u.bcls))
      .sort((a, b) => a.code.localeCompare(b.code));
    return `<div class="phead"><h2>新人の箱 <small>${all.length}名</small></h2><a class="btn" href="#add-trainee">新しい箱を作る</a></div>
<p class="mut">新人1人につき1つの箱です。開くと、目標・着地予測・指導の記録・メモを1ページで確認できます。</p>
<div class="tools">
  <input id="bq" type="search" data-b="ui.bq" data-r="1" value="${esc(u.bq || '')}" placeholder="氏名・担当者で検索" aria-label="箱を検索">
  ${sel('ui.bcls', Object.entries(CLS), { empty: '管理区分：すべて' })}
</div>
<div class="boxes">${list.map((t) => boxCard(t, w)).join('') || (all.length ? '<p class="empty">条件に合う箱はありません。検索語か管理区分を変えてください。</p>' : '<p class="empty">箱がまだありません。まず「新しい箱を作る」を押してください。</p>')}</div>`;
  }
  function boxCard(t, w) {
    const x = row(t, w), pre = t.join > add(w, 4);
    return `<a class="box" href="#trainee-${t.id}">
  <span class="bn"><b>${esc(t.name)}</b> <small class="mut">新人${esc(t.code)}</small></span>
  <span class="mut sm">${pre ? `入社前（${md(t.join)}入社）` : `入社後${x.months}ヶ月`}</span>
  <span>${clsBadge(x.c.c)}${autoTags(x.c)}${needRes(t.id, w) ? badge('結果未入力', 'warn') : ''}</span>
  <span class="sm">今月の着地 ${x.use == null ? missing('未入力') : `<b>${f1(x.use)}件</b>`}${x.gap != null ? ` <span class="${x.gap < 0 ? 'neg' : 'pos'}">目標差 ${sgn(x.gap)}</span>` : x.tg == null ? ` ${missing('目標未設定')}` : ''}</span>
</a>`;
  }

  /* ---------- 画面4：新人の箱（1人分を1ページで） ---------- */
  const boxWeeks = (t) => WEEKS.filter((w) => DS.metric(t.id, w) || t.join <= add(w, 4));
  function viewTrainee(tid) {
    const t = DS.trainee(tid);
    if (!t) return '<p class="empty">該当する新人が見つかりません。まず「新人の箱」に戻ってください。</p>';
    const e = endInfo(tid), w0 = wk();
    const ws = boxWeeks(t);
    const rows = ws.map((w) => ({ w, ...row(t, w) }));
    const maxV = Math.max(1, ...rows.map((x) => Math.max(x.use || 0, x.tg || 0)));
    const lastW = ws.filter((w) => w <= w0).pop() || ws[ws.length - 1];
    const ho = !e && lastW && handover(t, lastW);
    const months = [...new Set(WEEKS.map(month))];
    const open = decs().filter((d) => d.tid === tid && d.wk <= w0 && !st(d, w0).closed);
    const related = Object.values(S.cases).filter((c) => (c.tids || []).includes(tid) || (c.trials || []).some((x) => x.tid === tid));
    const memos = (S.master.memos[tid] || []).slice().reverse();
    const org = t.orgId ? (DS.org(t.orgId) || {}).name : '';
    return `<div class="thead"><a class="btn ghost sm" href="#${e ? 'ended' : 'boxes'}">${e ? '管理終了の一覧に戻る' : '新人の箱の一覧に戻る'}</a></div>
<div class="dhead phead">
  <h2>${esc(t.name)} <small>新人${esc(t.code)}</small> ${badge('管理者限定', 'lock')}${e ? badge('管理終了', 'plain') : ''}</h2>
  <div class="acts">${e ? `<button class="btn" data-a="unend" data-id="${tid}">管理に戻す</button>`
    : `<button class="btn ghost" data-a="openWeek" data-id="${tid}">今週の画面で開く</button><a class="btn ghost" href="#edit-${tid}">編集</a><a class="btn ghost" href="#end-${tid}">管理を終了する</a>`}</div>
</div>
<p class="mut sm">新人本人には、この箱の分析・指摘・振り返りは公開しません（本運用ではサーバー側で閲覧を制限）。</p>
${e ? endRecord(t, e) : ''}
${weekReport(t, e)}
<details class="more bmore" data-k="box-${tid}"${(S.ui.open || {})['box-' + tid] ? ' open' : ''}><summary>詳しく（基本情報・月間目標・着地予測の推移・決定事項・指導の記録・関連事例・メモ）</summary>
<section class="bsec"><h3>基本情報</h3>
<dl class="kv">
  <div><dt>入社日</dt><dd>${md(t.join)}</dd></div>
  <div><dt>稼働開始日</dt><dd>${t.start ? md(t.start) : missing('未登録')}</dd></div>
  <div><dt>入社後</dt><dd>${t.join > add(w0, 4) ? '入社前' : row(t, w0).months + 'ヶ月'}</dd></div>
  <div><dt>今週の管理区分</dt><dd>${clsBadge(cls(tid, w0).c)}</dd></div>
  <div><dt>主担当</dt><dd>${esc(uname(t.mainId))}</dd></div>
  <div><dt>サブ担当</dt><dd>${esc(uname(t.subId))}</dd></div>
  <div><dt>所属</dt><dd>${org ? esc(org) : missing('未設定')}</dd></div>
  ${t.next ? `<div><dt>次にやること</dt><dd>${esc(t.next)}${t.nextDue ? `（${md(t.nextDue)}まで）` : ''}</dd></div>` : ''}
</dl></section>
<section class="bsec"><h3>月間目標</h3>
<p>${months.map((m) => { const v = DS.target(tid, m); return `<span class="mtg">${ym(m)} ${v == null ? missing('未設定') : `<b>${v}件</b>`}</span>`; }).join('')}</p>
${e ? '' : '<a class="btn ghost sm" href="#targets">月間目標の設定</a>'}</section>
<section class="bsec"><h3>週別の着地予測と${esc(DS.productivity.label)}</h3>
${rows.length ? `<div class="trend">${rows.map((x) => `<div class="trow">
  <span class="tw">${md(x.w)}の週</span>
  <span class="tb"><i class="bar" style="width:${x.use ? (x.use / maxV) * 100 : 0}%"></i>${x.tg ? `<i class="tgt" style="left:${(x.tg / maxV) * 100}%" title="目標"></i>` : ''}</span>
  <span class="tv">${x.use == null ? missing('未入力') : f1(x.use) + '件'}／目標${x.tg ?? '—'}件 ${x.gap != null ? `<span class="${x.gap < 0 ? 'neg' : 'pos'}">${sgn(x.gap)}</span>` : ''}</span>
  <span class="tp">${esc(DS.productivity.label)} ${x.prod == null ? missing('未連携') : x.prod.toFixed(2)}</span>
</div>`).join('')}</div>
<p class="foot">縦線は月間目標です。月が替わった週は目標が変わります。</p>` : '<p class="empty">まだ週の記録がありません。まず「今週の画面で開く」を押して着地予測を入れてください。</p>'}</section>
<section class="bsec"><h3>未完了の決定事項 <small>${open.length}件</small></h3>
${open.length ? open.map((d) => { const s0 = st(d, w0); return `<div class="odec"><p class="plan">${esc(s0.plan)}</p><p class="sm">${badge(EXEC[s0.exec], 'plain')}${badge(EFF[s0.effect], EFF_C[s0.effect])} 担当 ${esc(uname(d.owner))}・期限 ${md(s0.due)}・効果の確認日 ${md(d.verifyDate)}</p></div>`; }).join('') : '<p class="mut">未完了の決定事項はありません。</p>'}</section>
${ho ? handoverDraft(t, lastW) : ''}
<section class="bsec"><h3>指導の記録</h3>
${ws.slice().reverse().map((w) => weekHistory(t, w)).join('') || '<p class="mut">まだ指導の記録はありません。重点管理にしてMTGで決定すると、ここに残ります。</p>'}</section>
<section class="bsec"><h3>関連する教育事例 <small>${related.length}件</small></h3>
${related.length ? related.map((c) => `<p><a href="#cases">${esc(c.issue)}</a> ${badge(EFF[c.outcome] || c.outcome, EFF_C[c.outcome])}</p>`).join('') : '<p class="mut">関連する教育事例はありません。</p>'}</section>
<section class="bsec"><h3>メモ</h3>
${e ? '' : `${field('メモを追記', inp(`ui.memo.${tid}`, { area: 1, rows: 2, ph: '例：同行で、質問の後に待てるようになってきた' }), '追記した日付と一緒に残ります')}
<div class="acts"><button class="btn ghost" data-a="addMemo" data-id="${tid}">メモを追記</button></div>`}
${memos.length ? memos.map((x) => `<p class="memo"><span class="mut sm">${md(x.at)} ${hm(x.at)}</span><br>${esc(x.text)}</p>`).join('') : '<p class="mut">メモはまだありません。</p>'}</section>
</details>`;
  }
  function endRecord(t, e) {
    return `<section class="bsec endrec"><h3>管理終了の記録</h3>
<dl class="kv">
  <div><dt>管理終了日</dt><dd>${md(e.end)}</dd></div>
  <div><dt>終了の理由</dt><dd>${esc(reasonName(e.reason))}</dd></div>
  <div><dt>稼働開始日</dt><dd>${e.start ? md(e.start) : missing('未登録')}</dd></div>
  <div><dt>最終月の着地</dt><dd>${esc(e.final || '記録なし')}</dd></div>
  <div class="w2"><dt>総評</dt><dd>${esc(e.summary || '—')}</dd></div>
  <div class="w2"><dt>強み</dt><dd>${esc(e.strengths || '—')}</dd></div>
  <div class="w2"><dt>残課題</dt><dd>${esc(e.remaining || '—')}</dd></div>
  <div class="w2"><dt>効果のあった支援</dt><dd>${esc(e.support || '—')}</dd></div>
</dl></section>`;
  }

  /* ---------- 画面5：管理を終了する（入力） ---------- */
  function finalLine(t) {
    const ws = boxWeeks(t).filter((w) => w <= CUR);
    const x = ws.map((w) => ({ w, ...row(t, w) })).filter((r) => r.use != null).pop();
    if (!x) return '';
    return `${ym(month(x.w))}の着地 ${f1(x.use)}件／目標 ${x.tg ?? '—'}件${x.gap != null ? (x.gap >= 0 ? '（達成見込み）' : `（未達 ${sgn(x.gap)}件）`) : ''}`;
  }
  function viewEndForm(tid) {
    const t = DS.trainee(tid);
    if (!t) return '<p class="empty">該当する新人が見つかりません。まず「新人の箱」に戻ってください。</p>';
    if (endInfo(tid)) return `<p class="empty">${esc(t.name)}さんは管理を終了しています。「管理終了」から開いてください。</p>`;
    if (!S.ui.endf || S.ui.endf.key !== tid) {
      const lastW = boxWeeks(t).filter((w) => w <= wk()).pop();
      const hp = lastW && handover(t, lastW) ? hoParts(t, lastW) : null;
      S.ui.endf = { key: tid, start: t.start || '', end: TODAY, reason: '', summary: '',
        strengths: hp && hp.ds.length ? hp.strengths.join(' ') : '', remaining: hp && hp.ds.length ? hp.rest.join(' ') : '', support: hp && hp.ds.length ? hp.okTitles.join(' ') : '' };
    }
    const p = 'ui.endf', fl = finalLine(t), f = S.ui.endf;
    const fromHo = !blank(f.strengths) || !blank(f.remaining) || !blank(f.support);
    return `<div class="thead"><a class="btn ghost sm" href="#trainee-${tid}">${esc(t.name)}さんの箱に戻る</a></div>
<h2>管理を終了する <small>${esc(t.name)}（新人${esc(t.code)}）</small></h2>
<p class="mut">終了すると「今週」「週次MTG」「新人の箱」の一覧と件数から外れ、「管理終了」に保管されます。あとから「管理に戻す」で戻せます。</p>
<div class="frm">
  <div class="grid3">
    ${field('稼働開始日', inp(`${p}.start`, { type: 'date' }), '', 0)}
    ${field('管理終了日', inp(`${p}.end`, { type: 'date' }), '', 1)}
    ${field('終了の理由', sel(`${p}.reason`, END_REASONS, { empty: '選択', r: false }), '', 1)}
  </div>
  <p><span class="mut sm">最終月の着地と目標</span><br><b>${fl ? esc(fl) : '着地予測の記録がありません'}</b></p>
  ${field('総評', inp(`${p}.summary`, { area: 1, rows: 3, ph: '例：独り立ちの基準（月間目標の達成）を2か月続けて満たした' }), '', 1)}
  ${fromHo ? '<p class="hint">強み・残課題・効果のあった支援は、引き継ぎの下書きから転記しました。必要な所だけ直してください。</p>' : ''}
  ${field('強み', inp(`${p}.strengths`, { area: 1, rows: 2 }), '', 0)}
  ${field('残課題', inp(`${p}.remaining`, { area: 1, rows: 2 }), '', 0)}
  ${field('効果のあった支援', inp(`${p}.support`, { area: 1, rows: 2 }), '', 0)}
  <div class="acts"><button type="button" class="btn" data-a="endSave" data-id="${tid}">管理を終了する</button><a class="btn ghost" href="#trainee-${tid}">やめる</a></div>
</div>`;
  }

  /* ---------- 画面6：管理終了（保管） ---------- */
  function viewEnded() {
    const u = S.ui, q = (u.eq || '').trim();
    const all = DS.trainees().filter((t) => endInfo(t.id)).map((t) => ({ t, e: endInfo(t.id) }));
    const mons = [...new Set(all.map((x) => (x.e.end || '').slice(0, 7)).filter(Boolean))].sort().reverse();
    const list = all.filter(({ t, e }) => (!u.er || e.reason === u.er) && (!u.em || (e.end || '').startsWith(u.em))
      && (!q || [t.name, t.code, e.summary, e.strengths, e.remaining].join(' ').includes(q)))
      .sort((a, b) => ((a.e.end || '') < (b.e.end || '') ? 1 : -1));
    return `<h2>管理終了 <small>${all.length}名</small></h2>
<p class="mut">管理を終了した新人の箱と、終了時の記録を保管しています。件数カードや未達見込みの集計には含めません。</p>
<div class="tools">
  <input id="eq" type="search" data-b="ui.eq" data-r="1" value="${esc(u.eq || '')}" placeholder="氏名・総評で検索" aria-label="管理終了を検索">
  ${sel('ui.er', END_REASONS, { empty: '理由：すべて' })}
  ${sel('ui.em', mons.map((m) => [m, ym(m)]), { empty: '終了月：すべて' })}
</div>
<div class="boxes">${list.map(({ t, e }) => `<a class="box" href="#trainee-${t.id}">
  <span class="bn"><b>${esc(t.name)}</b> <small class="mut">新人${esc(t.code)}</small></span>
  <span class="sm">${md(e.end)}に終了 ${badge(reasonName(e.reason), 'plain')}</span>
  <span class="sm mut">${esc((e.summary || '総評なし').slice(0, 40))}${(e.summary || '').length > 40 ? '…' : ''}</span>
</a>`).join('') || (all.length ? '<p class="empty">条件に合う記録はありません。理由や終了月を「すべて」に戻してください。</p>' : '<p class="empty">管理を終了した新人はいません。新人の箱で「管理を終了する」を押すと、ここに保管されます。</p>')}</div>`;
  }

  function weekHistory(t, w) {
    const r = S.weeks[w];
    const a = S.analyses[`${w}:${t.id}`];
    const c = cls(t.id, w);
    const ds = decs().filter((d) => d.tid === t.id && (d.wk === w || d.reviews?.[w]?.ok));
    if (!r && !a && !ds.length) return '';
    const src = a ? a.snap || a.draft : null;
    return `<article class="card hist">
  <header><b>${md(w)}の週</b>${r?.startedAt ? `<span class="mut sm">指導日 ${md(r.startedAt)}</span>` : ''} ${clsBadge(c.c)} ${r ? badge(r.status === 'done' ? '確定済み' : r.status === 'mtg' ? 'MTG中' : '準備中', 'plain') : ''}</header>
  ${c.c === 'focus' ? `<p class="sm">選定理由：${esc((c.reasons || []).map((k) => (REASONS.find((y) => y[0] === k) || [])[1]).filter(Boolean).join('・'))}${c.note ? '／' + esc(c.note) : ''}</p>` : ''}
  ${a ? `<p><b>決定</b> ${a.decisionId ? esc(S.decisions[a.decisionId].title) : '<span class="mut">未決定</span>'}</p>
  <details class="more" data-k="h-${w}-${t.id}"${(S.ui.open || {})[`h-${w}-${t.id}`] ? ' open' : ''}><summary>詳しく（原案・指摘・決定の全文）</summary><div class="h3col">
    <div><h4>${esc(mgrName(w))}の原案</h4>${FIELDS.filter(([k]) => !blank(src?.[k])).map(([k, l]) => `<p><b>${l}</b> ${esc(src[k])}</p>`).join('') || '<p class="mut">未記入</p>'}</div>
    <div><h4>${esc(coachName(w))}の指摘</h4>${!blank(a.coach?.zure) || !blank(a.coach?.shiten) ? `<p><b>判断のズレ</b> ${esc(a.coach.zure || '—')}</p><p><b>不足している視点</b> ${esc(a.coach.shiten || '—')}</p>` : '<p class="mut">なし</p>'}</div>
    <div><h4>決定</h4>${a.decisionId ? `<p>${esc(S.decisions[a.decisionId].title)}</p><p class="mut sm">担当 ${esc(uname(S.decisions[a.decisionId].owner))}・期限 ${md(S.decisions[a.decisionId].due)}・確認日 ${md(S.decisions[a.decisionId].verifyDate)}</p>` : '<p class="mut">未決定</p>'}</div>
  </div></details>` : ''}
  ${ds.filter((d) => d.reviews?.[w]?.ok).map((d) => `<div class="rvw"><h4>行動の変化と結果（${esc(d.title.slice(0, 30))}…）</h4>${reviewSummary(d.reviews[w], w)}</div>`).join('')}
</article>`;
  }

  function hoParts(t, w) {
    const ds = decs().filter((d) => d.tid === t.id);
    const ok = ds.filter((d) => Object.values(d.reviews || {}).some((v) => v.ok && (v.effect === 'improved' || v.effect === 'partial')));
    const open = ds.filter((d) => !st(d, w).closed);
    const nexts = [...open.map((d) => d.verifyDate), cls(t.id, w).next].filter(Boolean).sort();
    const strengths = ok.map((d) => Object.values(d.reviews).filter((v) => v.ok && v.behavior).map((v) => v.behavior).pop()).filter(Boolean);
    const last = ds.filter((d) => Object.values(d.reviews || {}).some((v) => v.ok)).sort((a, b) => (a.wk < b.wk ? 1 : -1))[0];
    const lastRv = last ? Object.values(last.reviews).filter((v) => v.ok).pop() : null;
    const rest = open.map((d) => st(d, w).plan).concat(!open.length && lastRv?.effect && lastRv.effect !== 'improved' ? [lastRv.rethink || last.title] : []);
    return { ds, ok, okTitles: ok.map((d) => d.title), strengths, rest, nexts };
  }
  function handoverDraft(t, w) {
    const { ds, ok, strengths, rest, nexts } = hoParts(t, w);
    const text = !ds.length ? [
      `【引き継ぎ下書き】${t.name}（入社 ${md(t.join)}）`,
      '過去の指導記録がないため、下書きできません。手で記入してください',
    ].join('\n') : [
      `【引き継ぎ下書き】${t.name}（入社 ${md(t.join)}）`,
      `強み：${strengths.join(' ') || 'なし（改善を確認できた記録はまだありません）'}`,
      `残課題：${rest.join(' ') || 'なし'}`,
      `効果のあった支援：${ok.map((d) => d.title).join(' ') || 'なし'}`,
      `次の確認日：${nexts.length ? md(nexts[0]) : '未設定'}`,
    ].join('\n');
    return `<div class="card ho"><h3>引き継ぎ候補 <small>入社から約3ヶ月</small></h3>
<p class="mut sm">履歴から自動で下書きしました。${esc(mgrName(w))}と${esc(coachName(w))}の指摘・非公開の振り返りは含めていません（担当替え時も自動共有しません）。</p>
<textarea id="hoText" rows="6">${esc(text)}</textarea>
<div class="acts"><button class="btn ghost" data-a="copy" data-t="hoText">下書きをコピー</button><span id="copyMsg" class="mut"></span></div></div>`;
  }

  /* ---------- 画面4：教育事例集 ---------- */
  function viewCases() {
    const q = (S.ui.cq || '').trim(), o = S.ui.cout;
    const list = Object.values(S.cases).filter((c) => (!q || [c.issue, c.guidance, c.conditions, c.factors].join(' ').includes(q)) && (!o || (o === 'multi' ? scope(c) === 'multi' : c.outcome === o)))
      .sort((a, b) => (a.at < b.at ? 1 : -1));
    return `<h2>教育事例集 <small>${Object.keys(S.cases).length}件</small></h2>
<p class="mut">成功・失敗の両方を残します。共有用の記録のため、事例の本文には個人名を入れません（「試した新人」の選択欄にだけ名前を表示します）。</p>
<div class="tools">
  <input id="cq" type="search" data-b="ui.cq" data-r="1" value="${esc(S.ui.cq)}" placeholder="課題・指導内容で検索" aria-label="事例を検索">
  ${sel('ui.cout', [['improved', '改善あり'], ['partial', '一部改善'], ['none', '改善なし（失敗）'], ['multi', '複数人で効果確認']], { empty: '結果：すべて' })}
</div>
${list.map(caseCard).join('') || (Object.keys(S.cases).length ? '<p class="empty">条件に合う事例はありません。検索語や絞り込みを変えてください。</p>' : '<p class="empty">事例はまだありません。週次MTGで「事例に残す」を押すと、ここに追加されます。</p>')}`;
  }
  /* 複数人で効果を確認：もとになった新人とは別の新人を選んだ試行で、改善あり・一部改善が1件以上 */
  function scope(c) {
    const src = new Set(c.tids || []);
    return (c.trials || []).some((x) => x.tid && !src.has(x.tid) && (x.result === 'improved' || x.result === 'partial')) ? 'multi' : 'single';
  }
  function caseCard(c) {
    const p = `cases.${c.id}`, sc = scope(c);
    return `<article class="card case">
  <header><b>${esc(c.issue)}</b><span class="tags">${badge(EFF[c.outcome] || c.outcome, EFF_C[c.outcome])}${badge(sc === 'multi' ? '複数人で効果を確認' : '1人で改善した方法', sc === 'multi' ? 'good' : 'plain')}${badge('マニュアル：' + (c.manual || '未反映'), 'plain')}</span></header>
  <dl class="kv">
    <div class="w2"><dt>指導</dt><dd>${esc(c.guidance)}</dd></div>
    <div><dt>期間</dt><dd>${esc(c.period)}</dd></div>
    <div><dt>前</dt><dd>${esc(c.before)}</dd></div>
    <div class="w2"><dt>後</dt><dd>${esc(c.after)}</dd></div>
  </dl>
  <details data-k="case-${c.id}"${(S.ui.open || {})['case-' + c.id] ? ' open' : ''}><summary>要因・適用条件・他の新人での結果を追記</summary>
    ${field('要因', inp(`${p}.factors`, { area: 1 }))}
    ${field('適用条件', inp(`${p}.conditions`, { area: 1 }))}
    ${field('マニュアル反映状況', sel(`${p}.manual`, [['未反映', '未反映'], ['検討中', '検討中'], ['反映済み', '反映済み']]))}
    <h4>他の新人に試した結果</h4>
    ${(c.trials || []).map((x, i) => `<div class="trial"><div class="grid4">${field('試した新人', sel(`${p}.trials.${i}.tid`, DS.trainees().filter((t) => !(c.tids || []).includes(t.id)).sort((a, b) => a.code.localeCompare(b.code)).map((t) => [t.id, `${t.name}（新人${t.code}）`]), { empty: '選択' }))}${field('試した時期', inp(`${p}.trials.${i}.when`, { ph: '例：1月第2週' }))}${field('結果', sel(`${p}.trials.${i}.result`, Object.entries(EFF).filter(([k]) => k !== 'pending'), { empty: '選択' }))}${field('メモ', inp(`${p}.trials.${i}.memo`))}</div>${x.tid ? '' : '<small class="mut">試した新人を選ぶと、複数人での確認として数えます</small>'}</div>`).join('')}
    <button class="btn ghost sm" data-a="addTrial" data-id="${c.id}">試した結果を追加</button>
  </details>
</article>`;
  }


  /* ---------- 画面5：新人の追加・編集 ---------- */
  function viewForm(id) {
    const t = id ? DS.trainee(id) : null;
    if (id && !t) return '<p class="empty">該当する新人が見つかりません。</p>';
    const key = id || 'new';
    if (!S.ui.form || S.ui.form.key !== key) {
      S.ui.form = t ? { key, name: t.name, join: t.join, start: t.start || '', mainId: t.mainId || '', subId: t.subId || '', orgId: t.orgId || '' }
        : { key, name: '', join: '', start: '', mainId: rec(wk()).managerId, subId: '', orgId: '' };
    }
    const p = 'ui.form', uo = DS.users().map((u) => [u.id, u.name]);
    return `<div class="thead"><a class="btn ghost sm" href="#${t ? 'trainee-' + t.id : 'boxes'}">${t ? esc(t.name) + 'さんの箱に戻る' : '新人の箱の一覧に戻る'}</a></div>
<h2>${t ? esc(t.name) + 'さんの登録内容を編集' : '新しい箱を作る'}</h2>
<p class="mut">${REQ}の項目だけで保存できます。${OPT}の項目はあとから編集できます。</p>
<div class="card frm">
  ${field('氏名', inp(`${p}.name`, { ph: '例：山田 太郎', x: 'autocomplete="off"' }), '', 1)}
  <div class="grid2">
    ${field('入社日', inp(`${p}.join`, { type: 'date' }), '', 1)}
    ${field('稼働開始日', inp(`${p}.start`, { type: 'date' }), '', 0)}
  </div>
  <div class="grid3">
    ${field('主担当', sel(`${p}.mainId`, uo, { empty: '未設定', r: false }), '', 0)}
    ${field('サブ担当', sel(`${p}.subId`, uo, { empty: '未設定', r: false }), '', 0)}
    ${field('所属', sel(`${p}.orgId`, DS.orgs().map((o) => [o.id, o.name]), { empty: '未設定', r: false }), '', 0)}
  </div>
  <p class="foot">担当者と所属は、名前ではなくIDで関連づけて保存します。</p>
  <div class="acts"><button type="button" class="btn" data-a="saveT">${t ? '変更を保存' : '箱を作る'}</button><a class="btn ghost" href="#${t ? 'trainee-' + t.id : 'boxes'}">やめる</a></div>
</div>`;
  }

  /* ---------- 画面6：月間目標の設定 ---------- */
  const ym = (m) => `${m.slice(0, 4)}年${+m.slice(5)}月`;
  const shiftM = (m, n) => { const d = new Date(+m.slice(0, 4), +m.slice(5) - 1 + n, 1); return iso(d).slice(0, 7); };
  function viewTargets() {
    const months = [...new Set(WEEKS.map(month))]; months.push(shiftM(months[months.length - 1], 1));
    if (!months.includes(S.ui.tgm)) S.ui.tgm = month(wk());
    const mo = S.ui.tgm, pm = shiftM(mo, -1), mEnd = iso(new Date(+mo.slice(0, 4), +mo.slice(5), 0));
    const mgr = rec(wk()).managerId;
    const list = DS.trainees().filter((t) => (t.mainId ? t.mainId === mgr : true) && t.join <= mEnd && !isEnded(t.id))
      .sort((a, b) => a.code.localeCompare(b.code));
    if (!S.ui.tg || S.ui.tg.m !== mo) S.ui.tg = { m: mo, v: {} };
    list.forEach((t) => { if (S.ui.tg.v[t.id] === undefined) S.ui.tg.v[t.id] = DS.target(t.id, mo) ?? DS.target(t.id, pm) ?? ''; });
    let dirty = 0;
    const rows = list.map((t, i) => {
      const cur = DS.target(t.id, mo), prev = DS.target(t.id, pm), v = S.ui.tg.v[t.id];
      const same = cur != null && String(cur) === String(v);
      if (!same && v !== '') dirty++;
      const state = same ? badge('保存済み', 'good') : v === '' ? badge('未設定', 'warn') : cur == null && prev != null && String(prev) === String(v) ? badge('前月の値・未保存', 'warn') : badge('変更あり・未保存', 'focus');
      return `<div class="tr static">
  <span data-l="氏名"><b>${esc(t.name)}</b> <small class="mut">新人${esc(t.code)}</small></span>
  <span data-l="入社日">${md(t.join)}</span>
  <span data-l="前月の目標">${prev == null ? '<small class="mut">なし</small>' : prev + '件'}</span>
  <span data-l="${+mo.slice(5)}月の目標" class="inc">${inp(`ui.tg.v.${t.id}`, { num: 1, r: 1, ph: '件数', x: `data-grp="tg" data-i="${i}" enterkeyhint="next" aria-label="${esc(t.name)}の目標"` })}<small>件</small></span>
  <span data-l="状態">${state}</span>
  <span data-l="${esc(DS.productivity.label)}の基準（個別）" class="inc">${inp(`master.pstd.per.${t.id}`, { num: 1, r: 1, ph: numOk(S.master.pstd.def) ? `全員 ${S.master.pstd.def}` : '未設定', x: `aria-label="${esc(t.name)}の${esc(DS.productivity.label)}の基準"` })}</span>
</div>`;
    }).join('');
    return `<div class="thead"><a class="btn ghost sm" href="#status">今週の画面に戻る</a></div>
<h2>月間目標の設定 <small>対象者×対象月</small></h2>
<div class="tools"><label class="inl">対象月 ${sel('ui.tgm', months.map((m) => [m, ym(m)]))}</label>
<span class="mut sm">前月の値を初期値として入れています。変える人だけ直して、まとめて保存してください。Enterで次の人へ移動します。</span></div>
<div class="pstd">${field(`${esc(DS.productivity.label)}の基準値（全員）`, inp('master.pstd.def', { num: 1, r: 1, ph: '例：0.45' }), `この値以上、かつ着地予測が月間目標以上なら「通常」、どちらかを下回ると自動で「要注意」になります。新人ごとに変える場合は、下の表の「${esc(DS.productivity.label)}の基準（個別）」に入れます（空欄なら全員の値）。入力するとすぐ反映されます。`)}</div>
<div class="tbl t4" role="table">
  <div class="th"><span>氏名</span><span>入社日</span><span>前月の目標</span><span>${+mo.slice(5)}月の目標</span><span>状態</span><span>${esc(DS.productivity.label)}の基準（個別）</span></div>
  ${rows || '<p class="empty">対象の新人がいません。</p>'}
</div>
<div class="acts stick"><button class="btn" data-a="saveTg">まとめて保存${dirty ? `（${dirty}名）` : ''}</button>${dirty ? `<span class="mut sm">未保存の変更が${dirty}名分あります</span>` : '<span class="mut sm">未保存の変更はありません</span>'}</div>`;
  }

  /* ---------- 画面7：着地予測をまとめて入力 ---------- */
  function viewForecasts() {
    const w = wk(), R = ro(w), pw = prevW(w);
    const rows = trainees(w).map((t) => row(t, w)).sort((a, b) => a.t.code.localeCompare(b.t.code));
    let i = 0, done = 0, noReason = 0;
    const body = rows.map((x) => {
      const t = x.t, fp = `weeks.${w}.forecasts.${t.id}`;
      const ref = x.ref != null ? f1(x.ref) : null;
      const pv = pw && t.join <= add(pw, 4) ? fcVal(t.id, pw) : null;
      const sameM = pw && month(pw) === month(w);
      const differs = x.fv != null && ref != null && Math.abs(x.fv - +ref) >= 0.05;
      if (x.fv != null) done++;
      if (differs && blank(getP(`${fp}.reason`))) noReason++;
      const vi = i++, ri = differs ? i++ : null;
      return `<div class="tr static${differs ? ' wide' : ''}">
  <span data-l="氏名"><b>${esc(t.name)}</b> <small class="mut">新人${esc(t.code)}</small></span>
  <span data-l="目標">${x.tg == null ? missing('未設定') : x.tg + '件'}</span>
  <span data-l="参考値">${ref == null ? missing('未算出') : ref + '件'}</span>
  <span data-l="前週の予測">${!pw ? '<small class="mut">なし</small>' : pv == null ? '<small class="mut">未入力</small>' : sameM ? pv.toFixed(1) + '件' : `<small class="mut">${pv.toFixed(1)}件（前月分）</small>`}</span>
  <span data-l="今週の予測" class="inc">${fcErr[`${fp}.value`] ? `<small class="err">${esc(fcErr[`${fp}.value`])}</small>` : ''}${inp(`${fp}.value`, { num: 1, r: 1, dis: R, x: `data-grp="fc" data-i="${vi}" data-ref="${ref ?? ''}" data-rid="${pid(fp + '.reason')}" enterkeyhint="next" aria-label="${esc(t.name)}の今週の予測"` })}<small>件</small></span>
  ${differs ? `<span class="rsn" data-l="根拠">${field('参考値と変えた根拠（一言）', inp(`${fp}.reason`, { dis: R, ph: '例：月末に研修日が入る', x: `data-grp="fc" data-i="${ri}" enterkeyhint="next"` }), '', 1)}</span>` : ''}
</div>`;
    }).join('');
    return `${weekBar('<a class="btn ghost" href="#status">一覧に戻る</a>')}
<h2>着地予測をまとめて入力 <small>${md(w)}の週</small></h2>
${R ? '<p class="hint">この週は確定済みのため編集できません。</p>' : `<div class="acts"><button class="btn ghost" data-a="bulk">参考値を入れる（空欄のみ）</button><button class="btn ghost" data-a="fillPrev" ${pw && month(pw) === month(w) ? '' : 'disabled'}>前週の値を入れる（空欄のみ）</button></div>`}
<p class="mut sm">入力済み ${done}/${rows.length}名${noReason ? `・<span class="neg">根拠が未入力 ${noReason}名</span>` : ''}。Enterで次の人へ移動します。参考値は日報の値がそろう場合だけ「当月累計獲得件数 ÷ 実稼働日数 × 当月予定稼働日数」で出し、出せない場合は「未算出」です。${pw && month(pw) !== month(w) ? '前週は前月分のため、前週の値は入れられません。' : ''}</p>
<div class="tbl t3" role="table">
  <div class="th"><span>氏名</span><span>目標</span><span>参考値</span><span>前週の予測</span><span>今週の予測</span></div>
  ${body || '<p class="empty">対象の新人がいません。</p>'}
</div>`;
  }

  /* ---------- 必須項目のチェック（未入力の欄へ移動して知らせる） ---------- */
  let missIds = [];
  function unmiss(id) { missIds = missIds.filter((x) => x !== id); const el = document.getElementById(id); if (el) { el.classList.remove('miss'); const f = el.closest('.hasmiss'); if (f) f.classList.remove('hasmiss'); } }
  function demand(items, msg) {
    const miss = items.filter(([p]) => blank(getP(p)));
    if (!miss.length) { missIds = []; return true; }
    missIds = miss.map(([p]) => pid(p));
    render();
    const el = document.getElementById(missIds[0]);
    if (el) { el.scrollIntoView({ block: 'center' }); el.focus({ preventScroll: true }); }
    toast(`${msg || '必須の項目が未入力です'}：${miss.map((m) => m[1]).join('・')}`);
    return false;
  }
  function restore(snap) { S = JSON.parse(snap); DS.useLocal(S.master); missIds = []; save(); render(); toast('元に戻しました'); }
  function nextCode() {
    const used = new Set(DS.trainees().map((t) => t.code));
    for (const c of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') if (!used.has(c)) return c;
    let n = 1; while (used.has('Z' + n)) n++; return 'Z' + n;
  }

  /* ---------- 操作 ---------- */
  function anonymize(text, tids) {
    let s = String(text || '');
    tids.forEach((id) => {
      const t = DS.trainee(id); if (!t) return;
      const [sn, gn] = t.name.split(' ');
      [t.name, t.name.replace(' ', ''), sn, gn, '新人' + t.code].filter(Boolean).forEach((n) => { s = s.split(n).join('新人'); });
    });
    return s;
  }

  const A = {
    retry() { doSave(); },
    addT() { S.ui.form = null; go('add-trainee'); },
    saveT() {
      const f = S.ui.form;
      if (!f || !demand([['ui.form.name', '氏名'], ['ui.form.join', '入社日']])) return;
      const data = { name: f.name.trim(), join: f.join, start: f.start || '', mainId: f.mainId || '', subId: f.subId || '', orgId: f.orgId || '' };
      let id;
      if (f.key === 'new') {
        id = 'n' + ++S.seq;
        S.master.added[id] = Object.assign({ id, code: nextCode(), kpi: { label: '宅内商談率', std: 0.05, provisional: true }, next: '', nextDue: '', createdAt: nowIso() }, data);
      } else {
        id = f.key;
        if (S.master.added[id]) Object.assign(S.master.added[id], data);
        else S.master.edits[id] = Object.assign(S.master.edits[id] || {}, data);
      }
      const w = wk(), isNew = f.key === 'new';
      S.ui.form = null; S.ui.sel = id; S.ui.mdet = false; Object.assign(S.ui, { chip: '', cls: '', concern: false, q: '' });
      save(); go('trainee-' + id);
      const t = DS.trainee(id);
      const notes = [];
      if (t.join > add(w, 4)) notes.push(`入社日が選択中の週より後のため、${md(t.join)}以降の週に表示されます`);
      if (t.mainId && t.mainId !== rec(w).managerId) notes.push(`主担当が${uname(t.mainId)}のため、担当者を切り替えると表示されます`);
      toast(`${t.name}さんの${isNew ? '箱を作りました' : '登録内容を更新しました'}${notes.length ? '（' + notes.join('。') + '）' : ''}`, null, true);
    },
    pres(el) { const id = el.dataset.id; setP(`pres.${id}.v`, el.dataset.v); unmiss(pid(`pres.${id}.v`)); save(); render(); },
    openRep(el) { go('trainee-' + el.dataset.id); },
    addProm(el) {
      const tid = el.dataset.id, R = el.dataset.w, base = npOf(tid, R);
      if (!demand([[`${base}.what`, '何を'], [`${base}.due`, 'いつまでに']])) return;
      const f = getP(base); let id; do { id = 'q' + ++S.seq; } while (S.prom[id]);
      delete S.pres[id];
      S.prom[id] = { id, tid, wk: R, what: String(f.what).trim(), who: f.who || 'self', due: f.due, at: nowIso() };
      setP(base, null); save(); render(); toast('今週の約束に追加しました');
    },
    delProm(el) { const snap = JSON.stringify(S); delete S.prom[el.dataset.id]; save(); render(); toast('約束を外しました', () => restore(snap)); },
    repOk(el) {
      const tid = el.dataset.id, R = el.dataset.w;
      const miss = light(tid, R) ? [] : promsOf(tid, add(R, -7)).filter((p) => !resOf(p));
      if (miss.length) {
        missIds = miss.map((p) => pid(`pres.${p.id}.v`)); render();
        const x = document.getElementById(missIds[0]); if (x) { x.scrollIntoView({ block: 'center' }); x.focus({ preventScroll: true }); }
        toast(`結果が未入力の約束があります（${miss.length}件）。できた・一部・できなかったを選んでください`); return;
      }
      S.rep[`${tid}|${R}`] = { at: nowIso() }; save(); render(); toast(`${md(R)}の週を確定しました`);
    },
    repUndo(el) { delete S.rep[`${el.dataset.id}|${el.dataset.w}`]; save(); render(); toast('確定を取り消しました'); },
    repWeek(el) {
      const n = el.dataset.d === '1' ? nextW(wk()) : prevW(wk());
      if (!n) return;
      hideToast(); S.ui.week = n; S.ui.step = null; S.ui.ftid = null; save(); render(); window.scrollTo(0, 0);
      if (el.dataset.d === '1') toast(`${md(n)}の週に進めました。今週の約束は「先週の約束」に移っています`);
    },
    openWeek(el) { S.ui.sel = el.dataset.id; S.ui.mdet = true; Object.assign(S.ui, { chip: '', cls: '', concern: false, q: '' }); save(); go('status'); },
    addMemo(el) {
      const tid = el.dataset.id, txt = String(getP(`ui.memo.${tid}`) || '').trim();
      if (!txt) { demand([[`ui.memo.${tid}`, 'メモ']]); return; }
      (S.master.memos[tid] = S.master.memos[tid] || []).push({ at: nowIso(), text: txt });
      setP(`ui.memo.${tid}`, ''); save(); render(); toast('メモを追記しました');
    },
    endSave(el) {
      const tid = el.dataset.id, t = DS.trainee(tid), f = S.ui.endf;
      if (!f || !demand([['ui.endf.end', '管理終了日'], ['ui.endf.reason', '終了の理由'], ['ui.endf.summary', '総評']])) return;
      modal('管理を終了しますか？', `${t.name}さんを「今週」「週次MTG」「新人の箱」の一覧と件数から外し、「管理終了」に保管します。あとから「管理に戻す」で戻せます。`, '管理を終了する', () => {
        const snap = JSON.stringify(S);
        S.master.ended[tid] = { start: f.start || '', end: f.end, reason: f.reason, summary: f.summary.trim(), strengths: (f.strengths || '').trim(), remaining: (f.remaining || '').trim(), support: (f.support || '').trim(), final: finalLine(t), at: nowIso() };
        if ((f.start || '') !== (t.start || '')) { if (S.master.added[tid]) S.master.added[tid].start = f.start; else S.master.edits[tid] = Object.assign(S.master.edits[tid] || {}, { start: f.start }); }
        S.ui.endf = null; if (S.ui.sel === tid) S.ui.sel = null; S.ui.mdet = false;
        save(); go('ended');
        toast(`${t.name}さんの管理を終了しました`, () => restore(snap), true);
      });
    },
    unend(el) {
      const tid = el.dataset.id, t = DS.trainee(tid);
      modal('管理に戻しますか？', `${t.name}さんを「今週」「週次MTG」「新人の箱」の一覧と件数に戻します。終了時の記録は消えます。`, '管理に戻す', () => {
        const snap = JSON.stringify(S);
        delete S.master.ended[tid]; save(); go('trainee-' + tid);
        toast(`${t.name}さんを管理に戻しました`, () => restore(snap), true);
      });
    },
    qadd(el) {
      const path = el.dataset.p, v = el.dataset.v, cur = String(getP(path) || '');
      if (!cur.includes(v)) setP(path, cur.trim() ? cur.trim().replace(/[。．.、\s]+$/, '') + '。' + v : v);
      unmiss(pid(path)); save(); render();
      const ta = document.getElementById(pid(path)); if (ta) { ta.focus({ preventScroll: true }); try { ta.setSelectionRange(ta.value.length, ta.value.length); } catch (e) { /* 何もしない */ } }
    },
    qdate(el) { setP(el.dataset.p, el.dataset.v); unmiss(pid(el.dataset.p)); save(); render(); },
    carry(el) {
      const w = wk(), tid = el.dataset.id, a = analysis(w, tid), pa = prevAnalysis(tid, w);
      if (!pa) return;
      const snap = JSON.stringify(S);
      const src = Object.assign({}, pa.snap || pa.draft || {}, Object.fromEntries(Object.entries(pa.final || {}).filter(([, v]) => !blank(v))));
      let n = 0;
      DRAFT_REQ.forEach((k) => { if (blank(a.draft[k]) && !blank(src[k])) { a.draft[k] = src[k]; n++; } });
      const d = pa.decisionId && S.decisions[pa.decisionId];
      if (d && blank(a.draft.verify)) {
        const s0 = st(d, w), v = s0.cur || {};
        a.draft.verify = `前週の施策「${s0.plan}」：実行 ${EXEC[s0.exec]}・効果 ${EFF[s0.effect]}${v.behavior ? '。行動：' + v.behavior : ''}${v.result ? '。結果：' + v.result : ''}${v.rethink ? '。見直し：' + v.rethink : ''}`;
        n++;
      }
      save(); render();
      toast(n ? `前週の内容を${n}項目に複写しました。必要な所だけ直してください` : '空欄がないため複写していません', n ? () => restore(snap) : null);
    },
    finishDraft(el) {
      const w = wk(), tid = el.dataset.id, ap = `analyses.${w}:${tid}`;
      if (!demand(DRAFT_REQ.map((k) => [`${ap}.draft.${k}`, FIELDS.find((f) => f[0] === k)[1]]))) return;
      const nx = focusIds(w).find((id) => !draftDone(analysis(w, id)));
      if (nx) { S.ui.ftid = nx; save(); render(); window.scrollTo(0, 0); toast(`原案がそろいました。次は${DS.trainee(nx).name}さんです`); }
      else toast('全員の原案がそろいました。MTGを開始できます');
    },
    fillPrev() {
      const w = wk(), pw = prevW(w);
      if (!pw || month(pw) !== month(w)) return;
      let n = 0;
      trainees(w).forEach((t) => { if (fcVal(t.id, w) == null) { const v = fcVal(t.id, pw); if (v != null) { setP(`weeks.${w}.forecasts.${t.id}`, { value: v, at: nowIso() }); n++; } } });
      save(); render(); toast(n ? `${n}名に前週の値を入れました` : '入れられる空欄はありませんでした');
    },
    saveTg() {
      const b = S.ui.tg; if (!b) return;
      const bad = Object.entries(b.v).filter(([, v]) => v !== '' && (typeof v !== 'number' || v < 0));
      if (bad.length) { const id = pid(`ui.tg.v.${bad[0][0]}`); missIds = bad.map(([k]) => pid(`ui.tg.v.${k}`)); render(); const el = document.getElementById(id); if (el) { el.scrollIntoView({ block: 'center' }); el.focus(); } toast('目標は0以上の数字で入力してください'); return; }
      let n = 0;
      Object.entries(b.v).forEach(([tid, v]) => { if (v === '') return; const k = `${tid}|${b.m}`; if (DS.target(tid, b.m) !== v) n++; S.master.targets[k] = v; });
      missIds = []; save(); render(); toast(n ? `${ym(b.m)}の目標を${n}名分保存しました` : '変更はありませんでした');
    },

    pickDate(el) { openCal(el.dataset.p); },
    reset() {
      modal('デモを初期化しますか？', 'このブラウザに保存した入力内容をすべて消し、架空データの初期状態に戻します。直後に表示される「元に戻す」で取り消せます。', '初期化する', () => {
        const snap = JSON.stringify(S);
        Store.clear(); S = MV.initialState(); DS.useLocal(S.master); missIds = [];
        S.ui = { week: CUR, sel: null, chip: '', cls: '', concern: false, q: '', mdet: false, scroll: 0, step: null, ftid: null, cq: '', cout: '' };
        save(); go('status'); toast('初期状態に戻しました', () => restore(snap), true);
      });
    },
    week(el) { hideToast(); const n = el.dataset.d === '1' ? nextW(wk()) : prevW(wk()); if (n) { S.ui.week = n; S.ui.step = null; S.ui.ftid = null; save(); render(); } },
    chip(el) { S.ui.chip = S.ui.chip === el.dataset.k ? '' : el.dataset.k; save(); render(); },
    clearF() { Object.assign(S.ui, { chip: '', cls: '', concern: false, q: '' }); save(); render(); },
    pick(el) {
      S.ui.sel = el.dataset.id;
      if (narrow()) { S.ui.scroll = window.scrollY; S.ui.mdet = true; save(); render(); window.scrollTo(0, 0); }
      else { save(); render(); }
    },
    back() { S.ui.mdet = false; save(); render(); requestAnimationFrame(() => window.scrollTo(0, S.ui.scroll || 0)); },
    useRef(el) {
      const w = wk(), m = DS.metric(el.dataset.id, w), v = refF(m);
      if (v == null) return;
      setP(`weeks.${w}.forecasts.${el.dataset.id}`, { value: r1(v), at: nowIso() }); save(); render();
    },
    bulk() {
      const w = wk(); let n = 0;
      trainees(w).forEach((t) => { if (fcVal(t.id, w) == null) { const v = refF(DS.metric(t.id, w)); if (v != null) { setP(`weeks.${w}.forecasts.${t.id}`, { value: r1(v), at: nowIso() }); n++; } } });
      save(); render(); toast(n ? `${n}名に参考値を入れました` : '入れられる空欄はありませんでした');
    },
    autoCls(el) { const p = `weeks.${wk()}.cls.${el.dataset.id}`, c = getP(p); if (c) { delete c.c; save(); render(); toast('自動判定に戻しました'); } },
    setCls(el) {
      const w = wk(), p = `weeks.${w}.cls.${el.dataset.id}`;
      const c = getP(p) || {};
      c.c = el.dataset.c;
      if (c.c === 'focus' && !(c.reasons || []).length) { const x = row(DS.trainee(el.dataset.id), w); c.reasons = x.auto ? ['under'] : []; }
      setP(p, c); save(); render();
    },
    reason(el) {
      const p = `weeks.${wk()}.cls.${el.dataset.id}.reasons`;
      const a = getP(p) || [], k = el.dataset.k;
      setP(p, a.includes(k) ? a.filter((x) => x !== k) : [...a, k]); save(); render();
    },
    goDraft(el) { S.ui.ftid = el.dataset.id; S.ui.step = 's3'; save(); go('mtg'); },
    continuePrep() {
      const w = wk();
      const un = trainees(w).find((t) => fcVal(t.id, w) == null);
      if (un) { S.ui.chip = 'unentered'; S.ui.sel = un.id; save(); go('status'); toast('着地予測が未入力の新人に絞り込みました'); return; }
      const id = focusIds(w).find((id) => !draftDone(analysis(w, id)));
      if (id) { S.ui.ftid = id; S.ui.step = 's3'; save(); go('mtg'); return; }
      toast('準備は完了しています。MTGを開始できます');
    },
    startMtg() {
      const w = wk(), r = rec(w);
      r.status = 'mtg'; r.startedAt = nowIso();
      focusIds(w).forEach((id) => analysis(w, id));
      S.ui.step = firstOpen(w); save(); go('mtg');
    },
    reopen() { const r = rec(wk()); r.status = 'mtg'; save(); render(); },
    step(el) { S.ui.step = el.dataset.k; save(); render(); window.scrollTo(0, 0); },
    ftid(el) { S.ui.ftid = el.dataset.id; save(); render(); },
    doneStep(el) { const r = rec(wk()); r.done[el.dataset.k] = !r.done[el.dataset.k]; save(); render(); },
    reviewOk(el) {
      const w = wk(), d = S.decisions[el.dataset.id];
      d.reviews = d.reviews || {};
      const v = d.reviews[w] = d.reviews[w] || {};
      const e = [];
      if (!v.exec) e.push('実行の状況を選んでください');
      if (v.exec && v.exec !== 'done' && (blank(v.reason) || blank(v.resched))) e.push('未実行の理由と再予定日を入力してください');
      if ((v.exec === 'done' || v.exec === 'partial') && !v.effect) v.effect = 'pending';
      if (v.exec === 'notStarted') v.effect = 'pending';
      if (v.effect === 'none' && (blank(v.rethink) || blank(v.newPlan))) e.push('改善なしの場合は、仮説の見直しと次の施策を入力してください');
      if (v.effect === 'hold' && blank(v.nextCheck)) e.push('判断保留の場合は、次回確認日を入力してください');
      const p = `decisions.${d.id}.reviews.${w}`, items = [[`${p}.exec`, '実行']];
      if (v.exec && v.exec !== 'done') items.push([`${p}.reason`, '未実行の理由'], [`${p}.resched`, '再予定日']);
      if (v.effect === 'none') items.push([`${p}.rethink`, '仮説の見直し'], [`${p}.newPlan`, '次の施策']);
      if (v.effect === 'hold') items.push([`${p}.nextCheck`, '次回確認日']);
      if (e.length) { v._err = e.join('／'); demand(items); return; }
      delete v._err; v.ok = true; v.at = nowIso();
      if (v.effect === 'none' && v.newPlan && !v.newDue) v.newDue = add(w, 8);
      save(); render();
    },
    closeDec(el) { const v = S.decisions[el.dataset.id].reviews[wk()]; v.close = !v.close; save(); render(); },
    decide(el) {
      const w = wk(), tid = el.dataset.id, a = analysis(w, tid), dc = a.dec || {};
      const e = [];
      if (blank(a.final.plan)) e.push('改善施策（最終決定）を入力してください');
      ['owner', 'due', 'verifyDate', 'cond', 'criteria'].forEach((k) => { if (blank(dc[k])) e.push({ owner: '担当', due: '実施期限', verifyDate: '効果の確認日', cond: '完了条件', criteria: '判断基準' }[k]); });
      const ap = `analyses.${w}:${tid}`;
      if (e.length) { a._err = '未入力：' + e.join('・'); demand([[`${ap}.final.plan`, '改善施策'], [`${ap}.dec.owner`, '担当'], [`${ap}.dec.due`, '実施期限'], [`${ap}.dec.verifyDate`, '効果の確認日'], [`${ap}.dec.cond`, '完了条件'], [`${ap}.dec.criteria`, '判断基準']]); return; }
      delete a._err;
      const id = a.decisionId || 'd' + ++S.seq;
      const old = S.decisions[id];
      S.decisions[id] = Object.assign(old || { id, tid, wk: w, analysisId: `${w}:${tid}`, reviews: {} }, { title: a.final.plan, owner: dc.owner, due: dc.due, verifyDate: dc.verifyDate, cond: dc.cond, criteria: dc.criteria });
      a.decisionId = id; save(); render();
      toast(`決定しました。翌週（${md(add(w, 7))}の週）の「前週の決定事項」に表示される予定です`);
    },
    saveRefl() {
      const w = wk(), r = rec(w), f = r.reflection || {};
      if (['changed', 'lacking', 'next'].some((k) => blank(f[k]))) { r._err = '3項目すべてを記入してください'; demand([[`weeks.${w}.reflection.changed`, '今週変えた指導'], [`weeks.${w}.reflection.lacking`, '自分に足りなかったこと'], [`weeks.${w}.reflection.next`, '翌週変える行動']]); return; }
      delete r._err; r.done.s5 = true; save(); render();
    },
    reflAct() {
      const w = wk(), r = rec(w), f = r.reflection || {};
      if (blank(f.next)) { r._err = '「翌週変える行動」を記入してください'; demand([[`weeks.${w}.reflection.next`, '翌週変える行動']]); return; }
      delete r._err;
      const id = r.reflDec || 'd' + ++S.seq;
      S.decisions[id] = Object.assign(S.decisions[id] || { id, tid: null, self: true, wk: w, analysisId: null, reviews: {}, owner: r.managerId, due: add(w, 11), cond: '翌週のMTGで実施内容を報告', verifyDate: add(w, 10), criteria: '新人の行動に変化があったか' }, { title: f.next });
      r.reflDec = id; save(); render(); toast('実行項目にしました（合意事項で期限などを調整できます）');
    },
    confirm() {
      const w = wk(), r = rec(w);
      r.status = 'done'; r.confirmedAt = nowIso(); save(); render(); window.scrollTo(0, 0);
      toast('合意事項を確定しました');
    },
    toCase(el) {
      const w = wk(), d = S.decisions[el.dataset.id], v = d.reviews[w];
      const a = d.analysisId ? S.analyses[d.analysisId] : null;
      const tids = [d.tid];
      const id = 'c' + ++S.seq;
      S.cases[id] = {
        id, src: d.id, srcWk: w, tids, at: TODAY,
        issue: anonymize(a?.final?.gap || a?.final?.hyp || d.title, tids),
        guidance: anonymize(st(d, w).plan, tids),
        period: `${md(d.wk)}〜${md(w)}（${Math.round((pd(w) - pd(d.wk)) / 604800000)}週間）`,
        before: anonymize(a?.final?.evid || '', tids),
        after: anonymize([v.behavior, v.result].filter(Boolean).join(' '), tids),
        outcome: v.effect, factors: anonymize(v.rethink || '', tids), conditions: '', trials: [], manual: '未反映',
      };
      rec(w).done.s4 = true; save(); render(); toast('教育事例集に転記しました（個人名は外しています）');
    },
    addTrial(el) { const c = S.cases[el.dataset.id]; c.trials = c.trials || []; c.trials.push({ id: 'x' + ++S.seq, tid: '', when: '', result: '', memo: '' }); save(); render(); },
    copy(el) {
      const ta = document.getElementById(el.dataset.t), msg = document.getElementById('copyMsg');
      const ok = () => (msg.textContent = 'コピーしました'), ng = () => { ta.select(); msg.textContent = 'コピーできませんでした。選択した文字をコピーしてください'; };
      try { navigator.clipboard.writeText(ta.value).then(ok, ng); } catch (e) { ng(); }
    },
  };

  /* ---------- モーダル・トースト ---------- */
  function modal(title, body, okLabel, onOk) {
    const m = document.getElementById('modal');
    m.innerHTML = `<div class="mbg"><div class="mdl" role="dialog" aria-modal="true" aria-labelledby="mt"><h3 id="mt">${esc(title)}</h3><p>${esc(body)}</p><div class="acts"><button class="btn ghost" id="mNo">キャンセル</button><button class="btn danger" id="mOk">${esc(okLabel)}</button></div></div></div>`;
    document.getElementById('mNo').onclick = () => (m.innerHTML = '');
    document.getElementById('mOk').onclick = () => { m.innerHTML = ''; onOk(); };
    document.getElementById('mNo').focus();
  }
  let toastT = null, toastKeep = false;
  function toast(msg, undo, keep) {
    hideToast();
    const el = document.createElement('div'); el.id = 'toast'; el.setAttribute('role', 'status'); el.className = 'show';
    el.innerHTML = `<span>${esc(msg)}</span>${undo ? '<button type="button" class="btn sm" id="undoBtn">元に戻す</button>' : ''}`;
    document.body.appendChild(el);
    if (undo) el.querySelector('#undoBtn').onclick = () => { hideToast(); undo(); };
    toastKeep = !!keep;
    toastT = setTimeout(hideToast, undo ? 6000 : 3000);
  }
  function hideToast() { clearTimeout(toastT); const el = document.getElementById('toast'); if (el) el.remove(); }

  /* ---------- カレンダー（日付の選択） ---------- */
  let cal = null;
  function openCal(path) {
    const v = getP(path) || TODAY >= S.ui.week && TODAY <= add(S.ui.week, 6) && TODAY || S.ui.week;
    cal = { path, y: +v.slice(0, 4), m: +v.slice(5, 7) - 1 };
    paintCal();
  }
  function paintCal() {
    const { y, m } = cal, v = getP(cal.path) || '';
    const start = new Date(y, m, 1).getDay(), n = new Date(y, m + 1, 0).getDate();
    let cells = '<span></span>'.repeat(start);
    for (let d = 1; d <= n; d++) {
      const x = iso(new Date(y, m, d)), wd = new Date(y, m, d).getDay();
      cells += `<button type="button" class="cd${x === v ? ' on' : ''}${x === TODAY ? ' td' : ''}${wd === 0 ? ' su' : wd === 6 ? ' sa' : ''}" data-cal="day" data-c="${x}" aria-label="${y}年${m + 1}月${d}日（${WD[wd]}）">${d}</button>`;
    }
    document.getElementById('modal').innerHTML = `<div class="mbg" data-cal="bg"><div class="mdl cal" role="dialog" aria-modal="true" aria-label="日付を選択">
<div class="calh"><button type="button" class="btn ghost ic" data-cal="prev" aria-label="前の月">‹</button><b>${y}年${m + 1}月</b><button type="button" class="btn ghost ic" data-cal="next" aria-label="次の月">›</button></div>
<div class="calg">${[...WD].map((x) => `<i>${x}</i>`).join('')}${cells}</div>
<div class="acts"><button type="button" class="btn ghost sm" data-cal="clear">日付を消す</button><button type="button" class="btn ghost sm" data-cal="close">閉じる</button></div></div></div>`;
    (document.querySelector('.cd.on') || document.querySelector('.cd.td') || document.querySelector('.cd')).focus();
  }
  function calAct(el, e) {
    const k = el.dataset.cal;
    if (k === 'bg' && e.target !== el) return;
    if (k === 'prev' || k === 'next') { const d = new Date(cal.y, cal.m + (k === 'next' ? 1 : -1), 1); cal.y = d.getFullYear(); cal.m = d.getMonth(); paintCal(); return; }
    const path = cal.path;
    if (k === 'day' || k === 'clear') { setP(path, k === 'day' ? el.dataset.c : ''); if (k === 'day') missIds = missIds.filter((x) => x !== pid(path)); save(); }
    cal = null; document.getElementById('modal').innerHTML = '';
    render();
    const b = document.getElementById(pid(path)); if (b) b.focus();
  }
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && cal) calAct({ dataset: { cal: 'close' } }, e); });
  document.addEventListener('toggle', (e) => {
    const d = e.target;
    if (d.tagName === 'DETAILS' && d.dataset.k) { S.ui.open = S.ui.open || {}; S.ui.open[d.dataset.k] = d.open; }
  }, true);
  let focusAfter = null;
  document.addEventListener('keydown', (e) => {
    const el = e.target, g = el.dataset && el.dataset.grp;
    if (e.key !== 'Enter' || !g || e.isComposing || e.keyCode === 229) return;
    e.preventDefault();
    let target = null;
    const ref = el.dataset.ref, v = String(el.value).replace(/[０-９．]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xFEE0)).trim();
    if (ref !== undefined && ref !== '' && v !== '' && !isNaN(+v) && Math.abs(+v - +ref) >= 0.05) target = el.dataset.rid;
    if (!target) {
      const all = [...document.querySelectorAll(`[data-grp="${g}"]`)].filter((x) => x === el || x.id !== el.dataset.rid);
      const nx = all[all.indexOf(el) + 1];
      target = nx ? nx.id : null;
    }
    focusAfter = target;
    el.dispatchEvent(new Event('change', { bubbles: true }));
    const t = target && document.getElementById(target);
    if (t) { t.focus(); if (t.select) t.select(); } else el.blur();
  });

  /* ---------- 描画・ルーティング ---------- */
  const narrow = () => window.matchMedia('(max-width: 899px)').matches;
  function route() {
    const h = location.hash.replace('#', '');
    if (h.startsWith('trainee-')) { view = 'trainee'; vtid = h.slice(8); }
    else if (h === 'add-trainee') { view = 'form'; vtid = null; }
    else if (h.startsWith('edit-')) { view = 'form'; vtid = h.slice(5); }
    else if (h.startsWith('end-')) { view = 'endform'; vtid = h.slice(4); }
    else view = ['status', 'mtg', 'cases', 'targets', 'forecasts', 'boxes', 'ended'].includes(h) ? h : 'status';
  }
  function go(v) { if (location.hash === '#' + v) render(); else location.hash = v; }
  function render() {
    const act = document.activeElement, aid = act && act.id, ss = act && act.selectionStart, se = act && act.selectionEnd;
    const V = { mtg: viewMtg, cases: viewCases, trainee: () => viewTrainee(vtid), form: () => viewForm(vtid), targets: viewTargets, forecasts: viewForecasts, boxes: viewBoxes, ended: viewEnded, endform: () => viewEndForm(vtid) };
    const inner = (V[view] || viewStatus)();
    document.getElementById('app').innerHTML = shell(inner);
    paintSave();
    missIds.forEach((id) => { const el = document.getElementById(id); if (el) { el.classList.add('miss'); const f = el.closest('.fld,.cl,.inc'); if (f) f.classList.add('hasmiss'); } });
    const fa = focusAfter && document.getElementById(focusAfter); focusAfter = null;
    if (fa) { fa.focus({ preventScroll: true }); if (fa.select) fa.select(); }
    else if (aid) { const el = document.getElementById(aid); if (el) { el.focus({ preventScroll: true }); try { if (ss != null) el.setSelectionRange(ss, se); } catch (e) { /* 日付等は不可 */ } } }
  }

  document.addEventListener('click', (e) => {
    const c = e.target.closest('[data-cal]');
    if (c && cal) { calAct(c, e); return; }
    const el = e.target.closest('[data-a]');
    if (!el || el.disabled) return;
    const fn = A[el.dataset.a];
    if (fn) { e.preventDefault(); fn(el); }
  });
  function onField(e) {
    const el = e.target;
    if (el.id === 'weekSel') { if (e.type === 'change') { hideToast(); S.ui.week = el.value; S.ui.step = null; S.ui.ftid = null; save(); render(); } return; }
    const path = el.dataset && el.dataset.b;
    if (!path) return;
    let v = el.type === 'checkbox' ? el.checked : el.value;
    if (el.dataset.t === 'num') { const z = String(v).replace(/[０-９．－]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xFEE0)).trim(); v = z === '' ? '' : isNaN(+z) ? z : +z; }
    if (missIds.includes(el.id)) unmiss(el.id);
    if (/\.forecasts\.[^.]+\.value$/.test(path)) {
      if (e.type !== 'change') return;
      if (v !== '' && (typeof v !== 'number' || v < 0)) {
        const prev = getP(path);
        el.value = prev == null ? '' : prev;
        fcErr[path] = '着地予測は0以上の数字で入力してください';
        render(); return;
      }
      delete fcErr[path];
    }
    setP(path, v);
    if (/\.forecasts\.[^.]+\.value$/.test(path)) setP(path.replace(/value$/, 'at'), nowIso());
    save();
    if (!el.dataset.r || e.isComposing || composing) return;
    if (e.type === 'change' || el.type === 'search') deferRender();
  }
  const fcErr = {};
  /* 再描画がクリックや日本語入力（IME）を妨げないよう、操作が終わってから描き直す */
  let down = false, pend = false, fb = null, composing = false;
  function deferRender() {
    setTimeout(() => { if (down) { pend = true; return; } render(); }, 0);
    clearTimeout(fb); fb = setTimeout(() => { if (pend) { pend = false; down = false; render(); } }, 700);
  }
  document.addEventListener('pointerdown', () => { down = true; }, true);
  document.addEventListener('pointerup', () => { down = false; if (pend) setTimeout(() => { if (pend) { pend = false; render(); } }, 0); }, true);
  document.addEventListener('compositionstart', () => { composing = true; });
  document.addEventListener('compositionend', (e) => { composing = false; if (e.target.type === 'search') onField({ target: e.target, type: 'input' }); });
  document.addEventListener('input', (e) => { if (e.target.type !== 'checkbox' && e.target.tagName !== 'SELECT') onField(e); });
  document.addEventListener('change', onField);
  const flush = () => { if (saveState === 'saving') { clearTimeout(saveTimer); doSave(); } };
  window.addEventListener('pagehide', flush);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flush(); });
  window.addEventListener('hashchange', () => { if (toastKeep) toastKeep = false; else hideToast(); missIds = []; Object.keys(fcErr).forEach((k) => delete fcErr[k]); route(); render(); window.scrollTo(0, 0); });

  route(); render();
  if (!Store.memoryOnly && !Store.load()) doSave();
})();
