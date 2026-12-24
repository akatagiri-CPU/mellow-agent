/*
 * 週次面談 試作版（v4：1人ずつの箱）
 * 1人の新人の箱の中で、実績の確認・先週の約束・課題と解決策・教育担当者の振り返り・今週の約束まで行き来する。
 * 使うのは招待された管理者（各新人の主担当）と片桐。記入者はログインした人の氏名で記録する。新人本人が開く画面は持たない。
 * 箱の外に出るのは、別の人に移るとき（左の人物リスト・前の人へ／次の人へ）だけ。
 * 外部データは data-source.js、保存は渡された保存先（共有：Firestore／ローカル確認：store.js）を通す。データはすべて架空。
 * ログインと招待の確認は auth.js が行い、通った人だけ MV.startApp で画面を作る。
 */
(function () {
 window.MV.startApp = function (opts) {
  const MV = window.MV, DS = MV.DataSource, Store = opts.store;
  const SES = opts.session || { email: '', owner: false };
  const INV = opts.invites || null;
  const REC = opts.recordings || null;
  const root = document.getElementById('app');

  /* ---------- 基本 ---------- */
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const pd = (s) => new Date(s.slice(0, 10) + 'T00:00');
  const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const add = (s, n) => { const d = pd(s); d.setDate(d.getDate() + n); return iso(d); };
  const md = (s) => (s ? `${pd(s).getMonth() + 1}/${pd(s).getDate()}` : '');
  const ymd = (s) => (s ? String(s).slice(0, 10).replace(/-/g, '/').replace(/[<>&"']/g, '') : '');
  /** 入社日などの表示：年月日がそろっていれば 2027/1/5 の形。以前の短い書き方（11/2 など）はそのまま出す */
  const WDN = '日月火水木金土';
  const wdOf = (s) => WDN[pd(s).getDay()];
  /** 曜日つきの月日（12/14(月)）。日付が無いときは空 */
  const mdw = (s) => (s ? `${md(s)}(${wdOf(s)})` : '');
  const jd = (s) => { const t = String(s || '').trim(); const m = t.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/); if (!m) return t; const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])); return `${m[1]}/${Number(m[2])}/${Number(m[3])}${isNaN(d) ? '' : `(${WDN[d.getDay()]})`}`; };
  /** 新人の箱へのリンク：#id=<新人>&tab=<タブ>。押したときは画面だけを切り替え、アドレスバーには出さない（下の goLink） */
  const hp = (id, t) => `#id=${encodeURIComponent(id)}&tab=${t || 'now'}`;
  const num = (v) => typeof v === 'number' && isFinite(v);
  const f2 = (v) => (num(v) ? v.toFixed(2) : '');
  // 件数（獲得件数・着地予測・月間目標・差）はすべて整数で出す。生産性だけは割合なので小数のまま
  const int = (v) => Math.round(v);
  const sgn = (v) => { const n = int(v); return (n > 0 ? '+' : n < 0 ? '-' : '±') + Math.abs(n); };
  // 今日と週：試作データは固定（12/18・12/14の週まで）。空から始めた実運用は端末の日付から決める（normalize のたびに取り直す）
  let TODAY, WEEKS, CUR;
  function clock() { TODAY = DS.today(); WEEKS = DS.weeks(); CUR = WEEKS.filter((w) => w <= TODAY).pop() || WEEKS[0]; }
  const monthOf = (w) => add(w, -2).slice(0, 7); // 面談で見る日報の月（前週の土曜まで）
  const mtgOf = (w) => add(w, 3); // 面談日は毎週木曜（その週の月曜から3日後）。今週の面談の期限もこの日
  const mLabel = (m) => `${Number(m.slice(5, 7))}月`;
  const uname = (id) => (id === 'self' ? '本人' : (DS.user(id) || {}).name || '');
  const ini = (name) => String(name || '').trim().charAt(0);
  /** 主担当の氏名（以前の形式の mainId は担当者の名前に読み替える） */
  const mainOf = (t) => (t ? String(t.main || (t.mainId ? uname(t.mainId) : '') || '').trim() : '');
  // ログインしている人の氏名（auth.js が 招待の表示名 → Googleアカウント名 → メールの@の前 の順で決める）
  const ME = String(SES.name || '').trim() || (SES.owner ? '片桐' : String(SES.email || '').split('@')[0]) || '管理者';
  const p2 = (n) => String(n).padStart(2, '0');
  /** 編集日時（日付と時刻）。記入者の表示と編集履歴に使う */
  const nowTs = () => { const d = new Date(); return `${iso(d)}T${p2(d.getHours())}:${p2(d.getMinutes())}`; };
  const fmtTs = (ts) => (ts ? `${mdw(String(ts))} ${String(ts).slice(11, 16).replace(/[^\d:]/g, '')}`.trim() : '');

  /* ---------- 状態 ---------- */
  let S = Store.load();
  let migrated = false;
  DS.useLocal((S && S.master) || {});
  clock();
  if (!S || S.v !== 2) {
    const old = Store.loadOld();
    S = MV.initialState();
    if (old && old.v === 1) { migrate(old, S); migrated = true; }
  }
  const uiDefault = () => ({ week: CUR, pw: {}, range: '8', cf: '', mf: '', draft: {}, chg: {}, chgEv: {}, pd: {}, open: {}, end: {}, lf: '', sideGroup: 'dept', openGroups: {}, closedGroups: {}, recIv: '', recDept: '' });
  /* ---------- 入力の上限と、共有データの点検 ---------- */
  const LIM = { name: 40, text: 2000, title: 100, memo: 1000, url: 2000, label: 100, mail: 254, num: 9999 };
  const okId = (k) => /^[A-Za-z0-9_-]{1,64}$/.test(k) && !['__proto__', 'constructor', 'prototype'].includes(k);
  const okDay = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v);
  const okKey = (k, re) => { const i = k.lastIndexOf('|'); return i > 0 && okId(k.slice(0, i)) && re.test(k.slice(i + 1)); };
  const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
  /** 共有データは画面以外からも書き換えられうるため、番号・区分・日付の形が正しいものだけを使う（番号や区分は画面の部品の属性にも入る） */
  function cleanShared(st) {
    const keep = (m, ok) => { if (isObj(m)) Object.keys(m).forEach((k) => { if (!ok(k, m[k])) delete m[k]; }); };
    const byId = (k, x) => { if (!okId(k) || !isObj(x)) return false; x.id = k; return true; };
    const row = (k, x) => byId(k, x) && okId(String(x.tid)) && okDay(x.wk);
    const logs = (x) => { if (x.log != null && !Array.isArray(x.log)) x.log = []; return true; };
    keep(st.prom, (k, x) => { if (!row(k, x)) return false; if (typeof x.due !== 'string') x.due = ''; return true; });
    keep(st.com, row);
    keep(st.pres, (k, x) => { if (!okId(k) || !isObj(x)) return false; if (!['done', 'partial', 'no'].includes(x.v)) x.v = ''; if (x.ev && !['wait', 'good', 'some', 'none', 'hold'].includes(x.ev)) delete x.ev; return true; });
    keep(st.wk, (k, x) => okKey(k, /^\d{4}-\d{2}-\d{2}$/) && isObj(x) && logs(x));
    keep(st.recBoxes, (k, x) => byId(k, x) && okId(String(x.traineeId)) && logs(x));
    const M = st.master;
    if (!isObj(M)) return;
    keep(M.added, byId);
    ['edits', 'nx', 'log'].forEach((f) => keep(M[f], okId));
    keep(M.ended, (k, x) => { if (!okId(k) || !isObj(x)) return false; if (!['indep', 'transfer', 'quit', 'other'].includes(x.reason)) x.reason = 'other'; return true; });
    keep(M.cls, (k, v) => okId(k) && ['focus', 'watch', 'normal'].includes(v));
    keep(M.targets, (k) => okKey(k, /^\d{4}-\d{2}$/));
    keep(M.metrics, (k, x) => { if (!okKey(k, /^\d{4}-\d{2}-\d{2}$/) || !isObj(x)) return false; if (x.month && !/^\d{4}-\d{2}$/.test(x.month)) delete x.month; return true; });
    if (isObj(M.pstd)) keep(M.pstd.per, okId);
    // MV日報の実績（毎朝の自動集計が入れる）、サポートありの手入力、氏名の紐付け
    keep(M.mv, (k, x) => { if (!okKey(k, /^\d{4}-\d{2}$/) || !isObj(x)) return false; if (!okDay(x.asOf)) x.asOf = ''; if (!isObj(x.sum)) x.sum = {}; return true; });
    keep(M.sup, (k, x) => okKey(k, /^\d{4}-\d{2}$/) && isObj(x));
    keep(M.mvMap, (k, x) => okId(k) && isObj(x));
    // 月間目標を画面で直した印と、MV日報の即時取得の依頼（人を追加したときに入れ、自動集計が取り込んだら消す）
    keep(M.targetManual, (k, v) => okKey(k, /^\d{4}-\d{2}$/) && v === true);
    if (M.mvQueue != null) M.mvQueue = (Array.isArray(M.mvQueue) ? M.mvQueue : []).filter((x) => isObj(x) && okId(String(x.tid)));
  }
  /**
   * 以前の「配属・ラベル」1項目を、所属の箱（dept）と区分ラベル（label）に分ける。引き継ぎは最初の1度だけ行う（区分ラベルの選択肢がまだ無いことが目印）。
   * 箱はそのまま残し、箱の名前に区分（インハウスなど）が入っていれば区分ラベルにも写す。写したあとは箱の名前を変えても連動しない
   */
  function splitLabel(O, base) {
    const M = S.master, guess = (d) => base.find((v) => String(d || '').includes(v)) || '';
    // 画面で追加した人の変更は added に1つにまとめる（edits にも残っていると、基本情報で直しても反映されないため）
    Object.keys(M.added).forEach((id) => { if (isObj(M.edits[id])) { Object.assign(M.added[id], M.edits[id]); delete M.edits[id]; } });
    DS.trainees().forEach((t) => {
      const add = M.added[t.id], own = add || M.edits[t.id];
      if (own && typeof own.label === 'string') return;
      const g = guess(t.dept);
      // 画面で追加した人は必ず label を持つ。無いのは、更新前の画面から追加された人だけ
      if (add) add.label = g; else if (g && !Array.isArray(O.label)) M.edits[t.id] = Object.assign({}, own, { label: g });
    });
    if (Array.isArray(O.label)) return;
    O.label = base.slice();
    // 以前の選択肢に入っていた区分の名前は、箱として使っている人がいなければ箱の一覧から外す
    O.dept = O.dept.filter((v) => !base.includes(String(v).trim()) || DS.trainees().some((t) => String(t.dept || '').trim() === String(v).trim()));
  }
  function normalize() {
    cleanShared(S);
    ['prom', 'pres', 'wk', 'com', 'recBoxes'].forEach((k) => { if (!S[k] || typeof S[k] !== 'object') S[k] = {}; });
    if (!num(S.seq)) S.seq = 1000;
    // nx：来週の重点（新人ごと。外すまで続く）、tgdef：全員共通の月間目標（月ごと）、blank・since：空から始めた実運用とその開始日
    S.master = Object.assign({ added: {}, edits: {}, targets: {}, targetManual: {}, tgdef: {}, people: [], pstd: { per: {} }, cls: {}, ended: {}, log: {}, nx: {} }, S.master || {});
    DS.useLocal(S.master);
    clock();
    S.ui = Object.assign(uiDefault(), S.ui || {});
    if (!WEEKS.includes(S.ui.week)) S.ui.week = CUR;
    // 以前の形式の u2（主担当）は、その新人の主担当として読み替える
    Object.values(S.prom).forEach((p) => { if (p.who === 'u2') p.who = 'main'; });
    // 月間目標は件数なので整数にそろえる（以前に小数で入れた値も四捨五入する）
    Object.keys(S.master.targets).forEach((k) => { const v = S.master.targets[k]; if (num(v)) S.master.targets[k] = Math.round(v); }); // 件数は整数で持つ
    Object.values(S.master.ended || {}).forEach((e) => { if (typeof e.final === 'string') e.final = e.final.replace(/(\d+\.\d+)(\s*件)/g, (m, n, u) => Math.round(+n) + u); });
    // 以前の指摘2項目（kat.gap / kat.view）は、MTGメモが無い週だけ1つの文に結合して読み込む。kat 自体は消さずに残す
    Object.values(S.wk).forEach((r) => {
      if (!r || typeof r !== 'object' || r.mtgMemo != null || !r.kat || typeof r.kat !== 'object') return;
      const parts = ['gap', 'view'].map((k) => String(r.kat[k] || '').trim()).filter(Boolean);
      if (!parts.length) return;
      r.mtgMemo = parts.join('\n');
      if (r.meta && r.meta.kat && !r.meta.mtg) r.meta.mtg = r.meta.kat;
      (r.log || []).forEach((e) => { if (e.g === 'kat') { e.g = 'mtg'; e.from = 'kat.' + e.f; e.f = 'mtgMemo'; } });
    });
    Object.keys(S.master.tgdef).forEach((k) => { const v = S.master.tgdef[k]; if (num(v)) S.master.tgdef[k] = Math.round(v); else delete S.master.tgdef[k]; });
    // 所属の箱・区分ラベル・主担当の選択肢（全員で共有）。無ければ初期の選択肢と、いま登録されている値から作る
    const O = S.master.opts && typeof S.master.opts === 'object' ? S.master.opts : (S.master.opts = {});
    const SO = MV.seedOptions || { dept: [], label: [], main: [] };
    const uniq = (a) => [...new Set(a.map((x) => String(x || '').trim()).filter(Boolean))];
    if (!Array.isArray(O.dept)) O.dept = uniq([...(SO.dept || []), ...DS.trainees().map((t) => t.dept)]);
    if (!Array.isArray(O.main)) O.main = uniq([...(S.master.blank ? [] : SO.main || []), ...(S.master.people || []), ...DS.trainees().map(mainOf), ...(S.master.blank ? [ME] : [])]);
    splitLabel(O, SO.label || []);
    O.dept = uniq(O.dept); O.label = uniq(O.label); O.main = uniq(O.main);
  }
  DS.useLocal((S && S.master) || {});
  clock();
  normalize();
  // 実運用では、開いたときは今週から始める（前に見ていた週のままにしない）
  if (S.master.blank) S.ui.week = CUR;
  /** 空から始める：試作の新人と記録を持たない状態。招待メンバーの表示名は引き継ぐ */
  function blankState(people) {
    return { v: 2, seq: 1000, prom: {}, pres: {}, wk: {}, com: {},
      master: { added: {}, edits: {}, targets: {}, targetManual: {}, tgdef: {}, people: people || [], pstd: { per: {} }, cls: {}, ended: {}, log: {}, nx: {}, blank: true, since: DS.monday(DS.realToday()), by: ME, ts: nowTs(),
        opts: { dept: [], label: ((MV.seedOptions || {}).label || []).slice(), main: [...new Set([...(people || []), ME].filter(Boolean))] } } };
  }

  /** 以前の形式（v1）から、入力済みの約束・結果・メモ・管理終了・目標・基準・追加した新人を移す */
  function migrate(o, n) {
    const M = o.master || {};
    const known = new Set(DS.trainees().map((t) => t.id));
    const userIds = new Set();
    const keep = (tid) => { if (tid) userIds.add(tid); };
    const isUser = (id) => /^q/.test(id); // 画面で追加した約束（以前の試作で 'q' から始まるid）
    Object.values(o.prom || {}).forEach((p) => {
      if (!isUser(p.id)) return;
      n.prom[p.id] = { id: p.id, tid: p.tid, wk: p.wk, what: p.what || '', who: p.who || 'self', due: p.due || '', at: (p.at || p.wk).slice(0, 10) };
      if (o.pres && o.pres[p.id]) n.pres[p.id] = { v: o.pres[p.id].v, note: o.pres[p.id].note || '' };
      keep(p.tid);
    });
    // 以前の週次MTGで決めた施策（初期データ以外）は、その週の約束として移す
    const seeded = /^(d[1-4]|h[1-6])$/;
    Object.values(o.decisions || {}).forEach((d) => {
      if (!d.tid || seeded.test(d.id)) return;
      const id = 'm' + d.id;
      n.prom[id] = { id, tid: d.tid, wk: d.wk, what: d.title || '', who: d.owner === 'u1' ? 'u1' : d.owner === 'u2' ? 'u2' : 'self', due: d.due || '', at: d.wk };
      if (o.pres && o.pres['d_' + d.id]) n.pres[id] = o.pres['d_' + d.id];
      keep(d.tid);
    });
    Object.entries(M.memos || {}).forEach(([tid, list]) => (list || []).forEach((x, i) => {
      const id = `mm${tid}_${i}`;
      const at = (x.at || TODAY).slice(0, 10);
      n.com[id] = { id, tid, wk: WEEKS.filter((w) => w <= at).pop() || WEEKS[0], by: 'memo', text: x.text || '', at };
      keep(tid);
    }));
    Object.entries(M.ended || {}).forEach(([tid, e]) => { n.master.ended[tid] = Object.assign({ memo: e.summary || '' }, e); keep(tid); });
    Object.entries(M.added || {}).forEach(([tid, t]) => { n.master.added[tid] = Object.assign({ dept: '新人' + (t.code || ''), mainId: 'u2', subId: '' }, t); });
    Object.entries(M.edits || {}).forEach(([tid, e]) => { if (known.has(tid)) n.master.edits[tid] = e; });
    Object.entries(M.targets || {}).forEach(([k, v]) => { if (known.has(k.split('|')[0]) || M.added?.[k.split('|')[0]]) n.master.targets[k] = v; });
    if (M.pstd) {
      Object.entries(M.pstd.per || {}).forEach(([tid, v]) => { if (known.has(tid) && num(v)) n.master.pstd.per[tid] = v; });
    }
    // 今の試作にいない以前の新人で、入力が残っている人は箱を作り直す
    userIds.forEach((tid) => {
      if (known.has(tid) || n.master.added[tid]) return;
      const L = (MV.legacyRoster || {})[tid];
      n.master.added[tid] = { id: tid, code: '', name: L ? L[0] : '以前の新人', dept: '以前の試作', join: L ? L[1] : '', start: (M.ended?.[tid]?.start) || '', mainId: 'u2', subId: '' };
    });
  }

  /* ---------- 保存 ---------- */
  let saveTimer = null, saveState = Store.memoryOnly ? 'mem' : 'ok';
  function save() { clearTimeout(saveTimer); saveTimer = setTimeout(doSave, 250); }
  function doSave() {
    saveTimer = null;
    let wrote = true;
    try { wrote = Store.save(S) !== false; saveState = 'ok'; } catch (e) { saveState = Store.memoryOnly ? 'mem' : 'fail'; }
    const el = document.getElementById('savest');
    if (el) el.innerHTML = saveMsg();
    if (!Store.cloud) setSync(saveState === 'ok' ? 'saved' : 'error');
    // 自分の変更を送ったときは、届いていた相手の変更より自分の変更を優先する（後から保存した方が残る）
    if (wrote && Store.cloud) remoteWait = null; else tryRemote();
  }
  const saveMsg = () => (saveState === 'fail' ? '保存に失敗しました <button class="lnk" data-a="retry">もう一度保存する</button>' : saveState === 'mem' ? 'このブラウザでは保存できません。再読み込みで消えます' : '');

  /* ---------- 保存の状態（左下に控えめに出す） ---------- */
  let sync = Store.cloud ? Store.status || 'saved' : 'saved';
  const SYNC = { saved: '保存済み', syncing: '同期中', offline: 'オフラインのため未保存', error: '保存できませんでした' };
  const syncMsg = () => `<i class="sd ${sync}" aria-hidden="true"></i>${SYNC[sync] || ''}${sync === 'error' && Store.lastError ? '（' + esc(Store.lastError) + '）' : ''}${sync === 'error' ? ' <button type="button" class="lnk" data-a="syncRetry">もう一度保存する</button>' : ''}`;
  let COMPEND = 0;
  function setSync(s) {
    if (s === 'error' && COMPEND && Date.now() - COMPEND < 15000) { COMPEND = 0; toast('メモを保存できませんでした' + (Store.lastError ? '（' + Store.lastError + '）' : '') + '。通信状況を確かめて「もう一度保存する」を押してください'); }
    if (s === 'saved') COMPEND = 0;
    if (s === sync && s !== 'error') return;
    sync = s;
    const el = document.getElementById('syncst');
    if (el) { el.className = `sync ${s}`; el.innerHTML = syncMsg(); }
  }
  if (Store.cloud) Store.onStatus = setSync;

  /* ---------- 相手の変更を取り込む ---------- */
  // 入力中の欄があるときは、欄を離れるまで待ってから取り込む（書きかけの文字を消さない）
  let remoteWait = null;
  const editing = () => { const a = document.activeElement; return !!(a && root.contains(a) && a.matches('input,textarea,select,[contenteditable]')); };
  function tryRemote() {
    if (!remoteWait || saveTimer || editing() || document.querySelector('.modal')) return;
    const ui = S.ui;
    S = remoteWait; remoteWait = null; S.ui = ui;
    normalize();
    if (Store.adopt) Store.adopt(S);
    render();
  }
  function applyRemote(shared) { remoteWait = shared; tryRemote(); }

  /* ---------- 値の出し入れ ---------- */
  function getP(path) { return path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), S); }
  function setP(path, v) {
    const ks = path.split('.'), last = ks.pop();
    let o = S;
    ks.forEach((k) => { if (o[k] == null || typeof o[k] !== 'object') o[k] = {}; o = o[k]; });
    if (v === undefined) delete o[last]; else o[last] = v;
  }
  const touch = (tid, w) => { const r = rec(tid, w, true); r.at = TODAY; };

  /* ---------- 判定 ---------- */
  const met = (tid, w) => DS.metric(tid, w);
  /** 予定稼働日数（月間）は月に1回入れれば足りるので、その週に無ければ同じ月の別の週の値を引き継ぐ（前の週を優先） */
  function metP(tid, w) {
    const m = metM(tid, w); if (!m) return m;
    const fc = fcOf(m); return (num(m.fc) ? m.fc : null) === fc ? m : Object.assign({}, m, { fc });
  }
  function metM(tid, w) {
    const m = met(tid, w);
    if (m && num(m.planned)) return m;
    const mo = monthOf(w), ws = WEEKS.filter((x) => x !== w && monthOf(x) === mo);
    const pick = ws.filter((x) => x < w).reverse().concat(ws.filter((x) => x > w)).find((x) => { const y = met(tid, x); return y && num(y.planned); });
    if (!pick) return m;
    return Object.assign({}, m || {}, { planned: met(tid, pick).planned, plannedFrom: pick });
  }
  /** 予定稼働日数（月間）。未入力や0日は、入っていない扱いにする */
  const planOf = (m) => (m && num(m.planned) && int(m.planned) > 0 ? int(m.planned) : null);
  /** 着地予測：手で入れた値があればその値。予定稼働日数が無ければ未算出。別の週から引き継いだ日数のときは、その日数で計算し直す */
  function fcOf(m) {
    if (m.manual && m.manual.fc && num(m.fc)) return m.fc;
    const pl = planOf(m); if (pl == null) return null;
    if (num(m.fc) && !m.plannedFrom) return m.fc;
    return num(m.prod) ? Math.round(m.prod * pl) : num(m.fc) ? m.fc : null;
  }
  const tgOf = (tid, w) => DS.target(tid, monthOf(w));
  /** 生産性の基準値の自動計算：月間目標 ÷ 予定稼働日数（小数第2位）。どちらかが無ければ未算出 */
  function autoStd(tid, w) { const tg = tgOf(tid, w), pl = planOf(metP(tid, w)); return num(tg) && pl != null ? Math.round((int(tg) / pl) * 100) / 100 : null; }
  /** この人だけの基準値があればその値、なければ自動計算。以前の全員共通の値（pstd.def）は使わない */
  function stdOf(tid, w) { const v = ((S.master.pstd || {}).per || {})[tid]; return num(v) ? v : autoStd(tid, w); }
  function nums(tid, w) {
    const m = metP(tid, w) || {};
    const tg0 = tgOf(tid, w), tg = num(tg0) ? int(tg0) : null, fc = num(m.fc) ? int(m.fc) : null, prod = num(m.prod) ? m.prod : null, std = stdOf(tid, w);
    return { m, tg, fc, prod, std, planned: planOf(m), gap: fc != null && tg != null ? fc - tg : null };
  }
  /** 通常になるのは、生産性 >= 基準値 かつ 着地予測 >= 月間目標 のときだけ。値が無いときは0とせず、要注意の理由に出す */
  function judge(tid, w) {
    const x = nums(tid, w), why = [], noPlan = x.planned == null && (x.std == null || x.fc == null);
    if (x.prod == null) why.push('生産性が未入力');
    else if (x.std != null && x.prod < x.std) why.push('生産性が基準未満');
    if (noPlan) why.push('予定稼働日数が未入力');
    if (x.tg == null) why.push('月間目標が未入力');
    else if (x.fc == null) { if (!noPlan) why.push('着地予測が未算出'); }
    else if (x.fc < x.tg) why.push('着地予測が目標未満');
    return { c: why.length ? 'watch' : 'normal', why };
  }
  function clsOf(tid, w) {
    const a = judge(tid, w), man = S.master.cls[tid];
    return { c: man || a.c, auto: a, manual: !!man };
  }
  const CLS = { focus: '重点', watch: '要注意', normal: '通常', ended: '管理終了' };
  const light = (tid, w) => clsOf(tid, w).c === 'normal';
  function whyText(tid, w) {
    const c = clsOf(tid, w);
    if (c.manual) return `手動で${CLS[c.c]}にしています（自動判定は${CLS[c.auto.c]}）`;
    if (c.c === 'normal') return '生産性・着地予測ともに基準を満たしています';
    return c.auto.why.join('、') + 'のため要注意';
  }

  /* ---------- 所属の箱・区分ラベル・主担当の選択肢（全員で共有。追加と削除ができる） ---------- */
  const OPTL = { dept: '所属の箱（課・部署）', label: '区分ラベル', main: '主担当' };
  const OPTX = { dept: '例：営業1課', label: '例：協力店', main: '例：佐藤' };
  const useOf = (k, v) => DS.trainees().filter((t) => boxVal(t, k) === v).length;
  const labelOf = (t) => String(t.label || '').trim();
  /** 区分ラベルの色：決まった3つと未設定は固定、ほかは名前ごとにいつも同じ色 */
  const LBC = { '': 'lb-none', 'インハウス': 'lb-g', '協力店': 'lb-y', '協力会社': 'lb-b' };
  const lblCls = (v) => (Object.hasOwn(LBC, v) ? LBC[v] : 'lb-x' + ([...v].reduce((n, c) => n + c.codePointAt(0), 0) % 4));
  const lblTag = (t) => `<span class="lbl ${lblCls(labelOf(t))}" title="区分ラベル：${esc(labelOf(t) || '未設定')}">${esc(labelOf(t) || '未設定')}</span>`;
  /** 選択肢から選ぶ欄。選択肢から外した値をいま使っている人は、その値をそのまま残して見せる */
  function optSel(k, cur, attrs) {
    cur = String(cur || '').trim();
    const list = optsOf(k), keep = cur && !list.includes(cur);
    return `<select ${attrs}><option value="">未設定</option>${list.map((v) => `<option value="${esc(v)}"${v === cur ? ' selected' : ''}>${esc(v)}</option>`).join('')}${keep ? `<option value="${esc(cur)}" selected>${esc(cur)}（選択肢から削除済み）</option>` : ''}</select>`;
  }
  /** 選択肢を編集：一覧と削除、追加の欄 */
  /* 選択肢の削除：1件ずつの削除ボタンは置かず、チェックを入れて「選択したN件を削除」、確かめてから消す */
  const OSEL = { dept: [], label: [], main: [] }, OCF = {};
  const oselOf = (k) => (OSEL[k] = (OSEL[k] || []).filter((v) => optsOf(k).includes(v)));
  function optEd(k) {
    const list = optsOf(k), sel = oselOf(k);
    const li = list.map((v) => { const n = useOf(k, v), on = sel.includes(v); return '<li' + (on ? ' class="on"' : '') + '><label class="opck"><input type="checkbox" data-a="opSel" data-k="' + k + '" data-v="' + esc(v) + '"' + (on ? ' checked' : '') + ' aria-label="' + esc(v) + 'を選ぶ"><span class="opv">' + esc(v) + '</span></label>' + (n ? '<small class="mut">' + n + '名が使用中</small>' : '') + '</li>'; }).join('');
    const used = sel.filter((v) => useOf(k, v));
    const bar = sel.length && !OCF[k] ? '<div class="opbar" role="group" aria-label="選んだ選択肢"><span>' + sel.length + '件を選択中</span><button type="button" class="btn danger sm" data-a="opAsk" data-k="' + k + '">選択した' + sel.length + '件を削除</button><button type="button" class="lnk" data-a="opClr" data-k="' + k + '">選択を外す</button></div>' : '';
    const cf = sel.length && OCF[k] ? '<div class="opcf" role="alertdialog" aria-label="選択肢の削除の確認"><p><b>' + OPTL[k] + 'の選択肢から' + sel.length + '件を削除しますか</b></p><ul>' + sel.map((v) => '<li>' + esc(v) + (useOf(k, v) ? '<small class="mut">' + useOf(k, v) + '名が使用中</small>' : '') + '</li>').join('') + '</ul>' + (used.length ? '<p class="mut sm">削除しても、いま設定している人の登録はそのまま残ります</p>' : '') + '<div class="opcfb"><button type="button" class="btn sec sm" data-a="opNo" data-k="' + k + '">キャンセル</button><button type="button" class="btn danger sm" data-a="opDo" data-k="' + k + '">削除する</button></div></div>' : '';
    return '<div class="oped" data-k="' + k + '"><p class="opth">' + OPTL[k] + 'の選択肢<span class="mut sm">全員で共通です。消すときはチェックを入れます</span></p><ul class="opl">' + (li || '<li class="mut">まだありません</li>') + '</ul>' + bar + cf + '<div class="opa"><input type="text" class="opin" maxlength="20" data-optin="' + k + '" placeholder="' + OPTX[k] + '" aria-label="' + OPTL[k] + 'の選択肢に追加する名前" autocomplete="off"><button type="button" class="btn sec sm" data-a="optAdd" data-k="' + k + '">追加</button></div></div>';
  }
  /** 選択肢の選択・削除の操作（画面と人を追加の両方で使う）。消したときは知らせる文を返す */
  function optAct(a, k, v) {
    if (a === 'opSel') { const s = oselOf(k), i = s.indexOf(v); if (i < 0) s.push(v); else s.splice(i, 1); delete OCF[k]; return ''; }
    if (a === 'opClr') { OSEL[k] = []; delete OCF[k]; return ''; }
    if (a === 'opAsk') { if (oselOf(k).length) OCF[k] = 1; return ''; }
    if (a === 'opNo') { delete OCF[k]; return ''; }
    if (a === 'opDo') {
      const s = oselOf(k).slice(); if (!s.length) return '';
      const used = s.reduce((n, x) => n + useOf(k, x), 0);
      s.forEach((x) => optDelV(k, x)); OSEL[k] = []; delete OCF[k];
      return s.length === 1 ? optDelMsg(k, s[0], used) : '選択肢から' + s.length + '件（' + s.join('、') + '）を削除しました' + (used ? '。いま設定している' + used + '名の登録はそのまま残ります' : '');
    }
    return '';
  }
  const optDelMsg = (k, v, n) => '「' + v + '」を選択肢から削除しました' + (n ? '。いま設定している' + n + '名の登録はそのまま残ります' : '');
  /** 追加・削除の本体。結果の知らせる文を返す（入れられないときは err） */
  function optAddV(k, v) {
    v = String(v || '').trim().replace(/\s+/g, ' ');
    if (!v) return { err: `${OPTL[k]}の名前を入れてください` };
    if (v.length > 20) return { err: '20文字以内で入れてください' };
    const list = optsOf(k);
    if (list.includes(v)) return { err: `「${v}」はすでに選択肢にあります` };
    S.master.opts[k] = list.concat(v);
    if (k === 'main' && !(S.master.people || []).includes(v)) S.master.people = (S.master.people || []).concat(v);
    save();
    return { msg: `${OPTL[k]}の選択肢に「${v}」を追加しました` };
  }
  function optDelV(k, v) {
    S.master.opts[k] = optsOf(k).filter((x) => x !== v);
    if (k === 'main') { S.master.people = (S.master.people || []).filter((x) => x !== v); if (S.ui.mf === v) S.ui.mf = ''; }
    save();
    const n = useOf(k, v);
    return { msg: `「${v}」を選択肢から削除しました${n ? `。いま設定している${n}名の登録はそのまま残ります` : ''}` };
  }

  /* ---------- 新人と並び ---------- */
  const endOf = (tid) => S.master.ended[tid] || null;
  const activeAt = (w) => DS.trainees().filter((t) => !endOf(t.id) && (!t.start || t.start <= add(w, 6)));
  /** 主担当の一覧（今の週に面談対象の人の主担当）と、左の一覧の絞り込み */
  const mains = (w) => [...new Set(activeAt(w).map(mainOf).filter(Boolean))];
  const NXF = ':nx'; // 絞り込み「重点のみ」
  const nxOf = (tid) => (S.master.nx || {})[tid] || null;
  const optsOf = (k) => ((S.master.opts || {})[k] || []);
  const mfOf = (w) => { const f = S.ui.mf || ''; return f === NXF || (f && optsOf('main').includes(f) && mains(w).includes(f)) ? f : ''; };
  /** 区分での絞り込み（箱をまたぐ）。選択肢と、選択肢から外したがまだ使っている区分、未設定の人がいれば未設定 */
  const LNONE = ':none';
  function lblList(w) {
    const ts = activeAt(w), used = ts.map(labelOf);
    return [...new Set([...optsOf('label'), ...used.filter(Boolean)])].map((v) => [v, v]).concat(used.includes('') ? [[LNONE, '未設定']] : []);
  }
  const lfOf = (w) => { const f = S.ui.lf || ''; return f && lblList(w).some((x) => x[0] === f) ? f : ''; };
  /** 左の一覧の並び：来週の重点 → 面談する人 → 通常。重点の人は一番上にまとめる */
  function groups(w) {
    const f = mfOf(w), l = lfOf(w);
    const list = activeAt(w).filter((t) => (f === NXF ? nxOf(t.id) : !f || mainOf(t) === f) && (!l || labelOf(t) === (l === LNONE ? '' : l))).map((t) => ({ t, c: clsOf(t.id, w).c, gap: nums(t.id, w).gap, nx: !!nxOf(t.id) }));
    const by = (a, b) => (a.gap == null ? 1 : b.gap == null ? -1 : a.gap - b.gap);
    const rank = (a, b) => (a.c === b.c ? by(a, b) : a.c === 'focus' ? -1 : b.c === 'focus' ? 1 : a.c === 'normal' ? 1 : b.c === 'normal' ? -1 : 0);
    const top = list.filter((x) => x.nx).sort(rank);
    const meet = list.filter((x) => !x.nx && x.c !== 'normal').sort(rank);
    const norm = list.filter((x) => !x.nx && x.c === 'normal').sort(by);
    return { top, meet, norm, order: top.concat(meet, norm) };
  }

  /* ---------- 週の記録・約束・結果・コメント ---------- */
  function rec(tid, w, create) {
    const k = `${tid}|${w}`;
    if (!S.wk[k] && create) S.wk[k] = {};
    return S.wk[k] || {};
  }
  const promsOf = (tid, w) => Object.values(S.prom).filter((p) => p.tid === tid && p.wk === w);
  const resOf = (p) => (S.pres[p.id] && S.pres[p.id].v ? S.pres[p.id] : null);
  const carryOf = (p) => Object.values(S.prom).find((x) => x.carry === p.id) || null;
  const MEMO_BY = new Set(['u1', 'u2', 'memo']); // 氏名で書いたメモと、以前の形式のメモ（以前の本人のコメントは保存に残っても出さない）
  const comsOf = (tid, w) => Object.values(S.com).filter((c) => c.tid === tid && (c.name || MEMO_BY.has(c.by)) && (!w || c.wk === w)).sort((a, b) => { const x = a.wk + '|' + (a.ts || a.at || ''), y = b.wk + '|' + (b.ts || b.at || ''); return x < y ? -1 : x > y ? 1 : 0; });
  const dueText = (d) => (d === 'daily' ? '毎日' : d ? `${md(d)}まで` : '期限なし');
  const overdue = (p) => !resOf(p) && p.due && p.due !== 'daily' && p.due < TODAY;
  // 先週の振り返りは「実行状況」と「効果検証」の2軸。値は本人の結果と同じ done / partial / no を使う
  const EXEC = { no: '× できなかった', partial: '× できなかった', done: '○ できた' };
  const OX = [['done', '○ できた'], ['no', '× できなかった']];
  const isX = (v) => v === 'no' || v === 'partial';
  const carryTag = (p) => { const n = p.carry ? chainOf(p).length : 0; return n ? `<span class="tag carry">持ち越し（${n + 1}週目）</span>` : ''; };
  const EV = { wait: '検証待ち', good: '改善あり', some: '一部改善', none: '改善なし', hold: '判断保留' };
  const evOf = (p) => { const r = resOf(p); return r && r.v !== 'no' ? r.ev || 'wait' : null; };
  /** 効果の検証が残っている約束（先週より前の3週。検証待ち、または確認日が来た判断保留） */
  function verifyList(tid, w) {
    const pw = add(w, -7);
    return Object.values(S.prom).filter((p) => p.tid === tid && p.wk < pw && p.wk >= add(w, -28)).filter((p) => {
      const e = evOf(p), r = resOf(p);
      return e === 'wait' || (e === 'hold' && (!r.chk || r.chk <= add(w, 6)));
    }).sort((a, b) => (a.wk < b.wk ? -1 : 1));
  }
  /** 持ち越しの経過（元の約束までさかのぼる） */
  function chainOf(p) {
    const out = []; let x = p.carry && S.prom[p.carry], n = 0;
    while (x && n++ < 52) { out.unshift(x); x = x.carry && S.prom[x.carry]; }
    return out;
  }
  function counts(ps) {
    const c = { done: 0, partial: 0, no: 0, none: 0 };
    ps.forEach((p) => { const r = resOf(p); c[r ? r.v : 'none']++; if (evOf(p) === 'wait') c.wait = (c.wait || 0) + 1; });
    return c;
  }
  /** 一部・できなかった約束は、翌週に「持ち越し」として自動で入れる。できたに変えたら、手を入れていない持ち越しは外す */
  function syncCarry(p) {
    const r = resOf(p), c = carryOf(p);
    const need = r && (r.v === 'partial' || r.v === 'no');
    if (need && !c) {
      const id = newId('q');
      S.prom[id] = { id, tid: p.tid, wk: add(p.wk, 7), what: p.what, who: p.who === 'u2' ? 'main' : p.who, due: p.due === 'daily' ? 'daily' : p.due ? add(p.due, 7) : '', carry: p.id, auto: true, at: TODAY };
    } else if (!need && c && c.auto) { delete S.prom[c.id]; delete S.pres[c.id]; }
  }
  function newId(pre) { let id; do { id = pre + ++S.seq; } while (S.prom[id] || S.com[id]); return id; }
  /** 基本情報の「変更の記録」。誰が変えたかを文の頭に入れる（例：片桐が主担当を河村に変更） */
  function addLog(tid, text) { (S.master.log[tid] = S.master.log[tid] || []).unshift({ at: TODAY, ts: nowTs(), name: ME, text: `${ME}が${text}` }); }
  /** 今週の状態（問題なし完了・来週の重点）の記録。その週の編集履歴に残す */
  function stLog(r, f, text) { const ts = nowTs(); (r.log = r.log || []).push({ g: 'st', f, name: ME, email: SES.email || '', ts, text }); r.meta = Object.assign(r.meta || {}, { st: { name: ME, email: SES.email || '', ts } }); return ts; }

  /* ---------- 小さな部品 ---------- */
  const ICON = {
    done: '<svg class="ri done" viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="9"/><path d="M5.8 10.3l2.8 2.8 5.6-5.8" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    partial: '<svg class="ri partial" viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="8.2" fill="#fff" stroke-width="1.8"/><path d="M10 1.8a8.2 8.2 0 0 0 0 16.4z"/></svg>',
    no: '<svg class="ri no" viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="9"/><path d="M6.8 6.8l6.4 6.4M13.2 6.8l-6.4 6.4" stroke="#fff" stroke-width="2" stroke-linecap="round"/></svg>',
    none: '<svg class="ri none" viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="8.2" fill="none" stroke-width="1.6" stroke-dasharray="3 2.4"/></svg>',
  };
  const CHEV = (d) => `<svg class="chev" viewBox="0 0 16 16" aria-hidden="true"><path d="${d < 0 ? 'M10 3.5L5.5 8l4.5 4.5' : 'M6 3.5L10.5 8 6 12.5'}" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  const DOWN = '<svg class="chev dn" viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 6l4.5 4.5L12.5 6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const badge = (c) => `<span class="bd ${c}">${CLS[c]}</span>`;
  const av = (name, cls) => `<i class="av ${cls || ''}" aria-hidden="true">${esc(ini(name))}</i>`;
  const gapCls = (g) => (g == null ? 'na' : g < 0 ? 'neg' : 'pos');
  const pidOf = (p) => 'f_' + p.replace(/[^\w]/g, '_');
  /** 押すとその場で書き換えられる文（表示はふつうの文、押すと入力欄になる） */
  const ce = (path, ph, o = {}) => `<${o.tag || 'div'} class="ce ${o.cls || ''}" id="${pidOf(path)}" contenteditable="plaintext-only" role="textbox" data-b="${esc(path)}" data-ph="${esc(ph)}"${o.single && /note/.test(o.cls || '') ? ' data-single="1"' : ' data-nl="1"'}${o.label ? ` aria-label="${esc(o.label)}"` : ''}>${esc(getP(path) ?? '')}</${o.tag || 'div'}>`;
  /** 値の入力欄（基本情報・月間目標など）。枠は押したときだけ出る */
  function ie(path, o = {}) {
    const v = getP(path);
    const at = `id="${pidOf(path)}" data-b="${esc(path)}"${o.num ? ' data-t="num"' : o.int ? ' data-t="int"' : o.type === 'date' ? ' data-t="date"' : ''}${o.log ? ` data-log="${esc(o.log)}"` : ''}${o.r ? ' data-r="1"' : ''} aria-label="${esc(o.label || '')}"`;
    if (o.type === 'date') { const iv = /^\d{4}-\d{2}-\d{2}$/.test(String(v || '').slice(0, 10)) ? String(v).slice(0, 10) : ''; const old = v && !iv ? `<small class="mut dtold">以前の入力：${esc(v)}</small>` : ''; return `<input class="ie dt ${o.cls || ''}" type="date" ${at} autocomplete="off" value="${esc(iv)}">${old}`; }
    if (o.int) return `<input class="ie ${o.cls || ''}" type="number" step="1" min="0" inputmode="numeric" ${at} value="${esc(num(v) ? int(v) : '')}" placeholder="${esc(o.ph || '')}">`;
    return `<input class="ie ${o.cls || ''}" type="text" maxlength="${LIM.name}" ${at}${o.num ? ' inputmode="decimal" autocomplete="off"' : ''}${o.list ? ` list="${o.list}" autocomplete="off"` : ''} value="${esc(o.num && num(v) ? v.toFixed(2) : v ?? '')}" placeholder="${esc(o.ph || '空いている欄を押して入力')}">`;
  }
  function plainSel(path, opts, o = {}) {
    const v = getP(path) ?? '';
    return `<select class="ps ${o.cls || ''}" id="${pidOf(path)}" data-b="${esc(path)}" aria-label="${esc(o.label || '')}"${o.r ? ' data-r="1"' : ''}>${opts.map(([k, l]) => `<option value="${esc(k)}"${k === v ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
  }
  /** 約束の「誰が」：本人、その新人の主担当、ログイン中の自分、片桐。主担当は名前で出す */
  const whoLabel = (v, tid) => {
    if (v === 'self') return '本人';
    if (v === 'main' || v === 'u2') { const m = mainOf(DS.trainee(tid)); return m ? `主担当 ${m}` : '主担当'; }
    if (v === 'u1') return '片桐';
    return String(v || '').startsWith('n:') ? v.slice(2) : '';
  };
  function WHO(p) {
    const mn = mainOf(DS.trainee(p.tid));
    const o = [['self', '本人'], ['main', mn ? `主担当（${mn}）` : '主担当']];
    if (ME !== '片桐' && ME !== mn) o.push([`n:${ME}`, ME]);
    o.push(['u1', '片桐']);
    if (p.who && !o.some((x) => x[0] === p.who)) o.push([p.who, whoLabel(p.who, p.tid)]);
    return o;
  }
  function dueOpts(p) {
    const o = [['daily', '毎日']];
    for (let i = 0; i < 14; i++) { const d = add(p.wk, i); o.push([d, `${md(d)}まで`]); }
    if (p.due && !o.some((x) => x[0] === p.due)) o.splice(1, 0, [p.due, `${md(p.due)}まで`]);
    if (!p.due) o.unshift(['', '期限なし']);
    return o;
  }

  /* ---------- グラフ（インラインSVG） ---------- */
  function gauge(x, c) {
    const pct = x.fc != null && x.tg ? Math.max(0, Math.min(1, x.fc / x.tg)) : 0;
    const col = c === 'normal' ? 'g' : c === 'focus' ? 'r' : 'y';
    return `<svg class="gauge ${col}" viewBox="0 0 120 68" aria-hidden="true"><path class="tr" d="M10 62a50 50 0 0 1 100 0" pathLength="100"/>${pct > 0 ? `<path class="fg" d="M10 62a50 50 0 0 1 100 0" pathLength="100" stroke-dasharray="${(pct * 100).toFixed(1)} 100"/>` : ''}<text x="60" y="60" text-anchor="middle">${x.fc != null && x.tg ? Math.round((x.fc / x.tg) * 100) + '%' : ''}</text></svg>`;
  }
  function prodBar(x) {
    if (x.prod == null || x.std == null) return '<div class="pbar"><i class="trk"></i></div>';
    const max = Math.max(x.std * 1.6, x.prod * 1.1);
    return `<div class="pbar ${x.prod >= x.std ? 'g' : 'y'}"><i class="trk"></i><i class="fil" style="width:${((x.prod / max) * 100).toFixed(1)}%"></i><i class="mk" style="left:${((x.std / max) * 100).toFixed(1)}%"></i></div>`;
  }
  const weeksOf = (tid, upto) => WEEKS.filter((w) => w <= upto && met(tid, w));
  function trendText(tid, w, ws) {
    const v = ws.map((x) => (met(tid, x) || {}).prod).filter(num);
    const std = stdOf(tid, w);
    if (v.length < 2) return '推移を出すには2週分の数字が必要です';
    if (std != null && v.every((y) => y >= std)) return `${v.length}週とも基準を上回っています`;
    let up = 0, dn = 0;
    for (let i = v.length - 1; i > 0 && v[i] > v[i - 1]; i--) up++;
    for (let i = v.length - 1; i > 0 && v[i] < v[i - 1]; i--) dn++;
    if (up >= 2) return `${up}週続けて上がっています`;
    if (dn >= 2) return `${dn}週続けて下がっています`;
    return up ? '先週より上がっています' : dn ? '先週より下がっています' : '横ばいです';
  }
  function spark(tid, w) {
    const ws = weeksOf(tid, w).slice(-4), std = stdOf(tid, w);
    const v = ws.map((x) => met(tid, x).prod);
    const vals = v.filter(num).concat(std != null ? [std] : []);
    if (v.filter(num).length < 2) return `<div class="spk na">${trendText(tid, w, ws)}</div>`;
    const lo = Math.min(...vals) - 0.05, hi = Math.max(...vals) + 0.05;
    const X = (i) => 8 + (i * 204) / Math.max(1, ws.length - 1), Y = (y) => 46 - ((y - lo) / (hi - lo)) * 40;
    const pts = v.map((y, i) => (num(y) ? [X(i), Y(y)] : null)).filter(Boolean);
    const line = pts.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join('');
    const area = line + `L${pts[pts.length - 1][0].toFixed(1)} 50L${pts[0][0].toFixed(1)} 50Z`;
    const last = pts[pts.length - 1];
    return `<svg class="spark" viewBox="0 0 220 52" aria-hidden="true"><path class="ar" d="${area}"/>${std != null ? `<line class="sd" x1="4" x2="216" y1="${Y(std).toFixed(1)}" y2="${Y(std).toFixed(1)}"/>` : ''}<path class="ln" d="${line}"/><circle cx="${last[0].toFixed(1)}" cy="${last[1].toFixed(1)}" r="3.6"/></svg><p class="cap">${trendText(tid, w, ws)}</p>`;
  }

  /* ---------- 画面：外枠 ---------- */
  let view = 'box', vtid = null, tab = 'now';
  /** 上の帯：アプリ名、週の切り替え（曜日つき）、氏名・主担当で探す、ログイン中の人 */
  function appbar(w) {
    const i = WEEKS.indexOf(w);
    return `<header class="appbar"><div class="brand">${MV.logo()}<span class="bsep" aria-hidden="true"></span><b>週次面談</b></div>
<div class="wsw"><button class="ib" data-a="week" data-d="-1"${i <= 0 ? ' disabled' : ''} aria-label="前の週">${CHEV(-1)}</button><b>${mdw(w)} の週</b><span class="wmtg">面談日 ${mdw(mtgOf(w))}</span><button class="ib" data-a="week" data-d="1"${i >= WEEKS.length - 1 ? ' disabled' : ''} aria-label="次の週">${CHEV(1)}</button></div>
<label class="srch"><svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="7" cy="7" r="4.6" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M10.6 10.6l3 3" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg><input type="search" id="srchq" maxlength="60" value="${esc(SQ)}" placeholder="氏名・主担当で探す" aria-label="氏名・主担当で探す" autocomplete="off"></label>
<span class="uchip" title="${esc(SES.email)}">${av(ME, 'sm')}<b>${esc(ME)}</b>${SES.owner ? '<em>管理者</em>' : ''}</span></header>`;
  }
  let SQ = ''; // 上の帯の検索（氏名・主担当）
  let SN = ''; // 左の一覧の検索（氏名）
  let BOXT = {}, QON = false; // 箱ごとの全員（来週の重点に出している人も含む）、検索で箱の合計を絞っているか
  const qn = (x) => nfkc(x).toLowerCase().replace(/\s+/g, '');
  const qHit = (t) => (SN.trim() ? qn(t.name).includes(qn(SN)) : !SQ.trim() || qn(t.name + mainOf(t)).includes(qn(SQ)));
  /** 左の一覧を検索の文字で絞る（描き直さずに表示だけ切り替える）。箱の人数と合計も、当てはまる人の分にする */
  function applyQ() {
    const q = (SN.trim() || SQ.trim()), pl = root.querySelector('.plist'); if (!pl) return;
    let n = 0;
    pl.classList.toggle('q', !!q);
    pl.querySelectorAll('.pp').forEach((a) => { const hit = !q || qHit(DS.trainee(a.dataset.tid)); a.hidden = !hit; if (hit) n++; });
    pl.querySelectorAll('.pgx').forEach((x) => {
      const vis = x.querySelectorAll('.pp:not([hidden])').length, k = !!q && !!vis; x.classList.toggle('qopen', k); x.hidden = (!!q && !k) || (!q && x.classList.contains('empty') && mfOf(S.ui.week) === NXF);
      if (!q && !QON) return;
      const c = x.querySelector('.gc'), sm = x.querySelector('.gsum'), ts = (BOXT[x.dataset.g] || []).filter(qHit);
      if (c && x.dataset.g !== 'ended') c.textContent = vis + '名';
      if (sm && ts.length) sm.outerHTML = boxSum(ts, S.ui.week);
    });
    QON = !!q;
    let nf = pl.querySelector('.qnone'); if (q && !n) { if (!nf) { nf = document.createElement('p'); nf.className = 'mut sm qnone'; pl.prepend(nf); } nf.textContent = `「${q}」に当てはまる人はいません`; } else if (nf) nf.remove();
  }
  /* ---------- 左枠の幅と、折りたたみの開閉（このブラウザに覚える） ---------- */
  const SIDEK = 'merveille-weekly-mtg:side', SW = { def: 272, min: 232, max: 420 };
  const SIDE = (() => { let x = null; try { x = JSON.parse(localStorage.getItem(SIDEK)); } catch (e) { /* 読めないときは初期の幅 */ } x = isObj(x) ? x : {}; return { w: swFit(num(x.w) ? x.w : SW.def), open: isObj(x.open) ? x.open : {} }; })();
  function swFit(n) { return Math.min(SW.max, Math.max(SW.min, Math.round(n))); }
  function sideSave() { try { localStorage.setItem(SIDEK, JSON.stringify(SIDE)); } catch (e) { /* 保存できないときは、開いている間だけ使う */ } }
  function sideW(n, keep) {
    SIDE.w = swFit(n); document.documentElement.style.setProperty('--sw', SIDE.w + 'px');
    const g = root.querySelector('.sgrip'); if (g) g.setAttribute('aria-valuenow', SIDE.w);
    if (keep) sideSave();
  }
  sideW(SIDE.w);
  const sgrip = () => `<div class="sgrip" role="separator" aria-orientation="vertical" tabindex="0" aria-label="左の一覧の幅" aria-valuemin="${SW.min}" aria-valuemax="${SW.max}" aria-valuenow="${SIDE.w}" title="ドラッグで幅を変えられます。ダブルクリックで元の幅に戻ります"></div>`;
  let SGR = null; // 幅を変えている間 { x, w, id, moved }
  root.addEventListener('pointerdown', (e) => {
    if (!e.target.closest('.sgrip') || e.button) return;
    e.preventDefault(); const sd = root.querySelector('.side');
    SGR = { x: e.clientX, w: sd ? sd.getBoundingClientRect().width : SIDE.w, id: e.pointerId, moved: false }; document.documentElement.classList.add('sizing');
  });
  document.addEventListener('pointermove', (e) => { if (!SGR || e.pointerId !== SGR.id) return; const d = e.clientX - SGR.x; if (!SGR.moved && Math.abs(d) < 3) return; SGR.moved = true; sideW(SGR.w + d); });
  const sgrEnd = (e) => { if (!SGR || e.pointerId !== SGR.id) return; const m = SGR.moved; SGR = null; document.documentElement.classList.remove('sizing'); if (m) sideSave(); };
  document.addEventListener('pointerup', sgrEnd); document.addEventListener('pointercancel', sgrEnd);
  root.addEventListener('dblclick', (e) => { if (e.target.closest('.sgrip')) sideW(SW.def, true); });
  root.addEventListener('keydown', (e) => { if (!e.target.closest('.sgrip')) return; const d = { ArrowLeft: -8, ArrowRight: 8 }[e.key]; if (d) { e.preventDefault(); sideW(SIDE.w + d, true); } else if (e.key === 'Home') { e.preventDefault(); sideW(SW.def, true); } });
  /** 折りたたみ1つ分。スマホでは見出しを出さず、中身を今までどおり並べる（CSS） */
  const sacc = (k, label, note, inner, on) => `<div class="sacc${SIDE.open[k] ? ' open' : ''}" data-k="${k}"><button type="button" class="sach${on ? ' on' : ''}" data-a="sacc" data-k="${k}" aria-expanded="${!!SIDE.open[k]}" aria-controls="sacc_${k}">${CARET}<span>${label}</span>${note ? `<em>${esc(note)}</em>` : ''}</button><div class="sacb" id="sacc_${k}">${inner}</div></div>`;
  function sidebar(w, cur) {
    const g = groups(w);
    // 今週の状態：問題なし（報告なし）で完了、または面談を確定した人は、一覧でも済んだことが分かるようにする
    const stOf = (tid) => { const r = rec(tid, w); return r.quiet ? ['q', '問題なし'] : r.done ? ['d', '確定済'] : null; };
    // 1人ずつのカード（2行）：区分の点・氏名・差、区分ラベル・進み具合と次にやること・期限。左枠を広げると、次にやることと期限を詳しく出す
    const row = (x) => {
      const st = stOf(x.t.id), g5 = guideOf(x.t, w), du = dueOf(x.t, w), mn = mainOf(x.t), who = `主担当 ${mn ? `<span class="mn">${esc(mn)}</span>` : '未設定'}`;
      return `<a draggable="false" class="pp${x.t.id === cur ? ' on' : ''}${st ? ' fin' : ''}${x.nx ? ' nx' : ''}" href="${hp(x.t.id, tab === 'end' && x.t.id !== cur ? 'now' : tab)}" data-tid="${x.t.id}" title="${esc(`${CLS[x.c]}　${g5.side}　主担当 ${mn || '未設定'}　面談日 ${du.txt}`)}"><span class="pl1"><i class="dot ${x.c}"></i><span class="nb"><span class="nm">${esc(x.t.name)}</span>${st ? `<span class="fk ${st[0]}">${st[1]}</span>` : ''}</span><span class="gp ${gapCls(x.gap)}">${x.gap == null ? '未算出' : sgn(x.gap)}</span></span><span class="pl2">${lblTag(x.t)}<span class="pl3"><span class="pn5">${g5.done}/5</span> <span class="nxs">${esc(g5.short)}</span><span class="nxl">${esc(g5.side)}（${who}）</span></span><span class="pdue ${du.cls}">${du.cls === 'ok' ? '' : `<span class="pdd">${md(du.d)}</span> `}<span class="pdl">${esc(du.side)}</span></span></span></a>`;
    };
    const opt = (x) => { const st = stOf(x.t.id); return `<option value="${x.t.id}"${x.t.id === cur ? ' selected' : ''}>${esc(x.t.name)}（${x.nx ? '来週の重点・' : ''}${st ? st[1] + '・' : ''}${CLS[x.c]}・${x.gap == null ? '未算出' : sgn(x.gap)}${mainOf(x.t) ? '・' + esc(mainOf(x.t)) : ''}）</option>`; };
    const nEnd = Object.keys(S.master.ended).length, act = activeAt(w).length > 0;
    // 絞り込みは共有している主担当の選択肢のうち、担当している人がいる人から作る（2人以上のとき）。来週の重点の人だけを見る「重点のみ」はいつでも出す
    const ms = optsOf('main').filter((x) => mains(w).includes(x)), f = mfOf(w);
    const fl = [['', '全員'], ...(ms.length >= 2 ? ms.map((m) => [m, m]) : []), [NXF, '重点のみ']];
    const filt = activeAt(w).length ? `<div class="mfil" role="group" aria-label="一覧を絞り込む">${fl.map(([k, l]) => `<button type="button" data-a="mf" data-v="${esc(k)}" class="${k === NXF ? 'nxf' : ''}${f === k ? ' on' : ''}" aria-pressed="${f === k}">${esc(l)}</button>`).join('')}</div>` : '';
    // 区分での絞り込み：PCはチップ、スマホは「人を選ぶ」の横の選ぶ欄
    const lf = lfOf(w), ll = [['', 'すべて'], ...lblList(w)];
    const lfil = activeAt(w).length ? `<div class="lfil" role="group" aria-label="区分で絞り込む"><span class="lfk">区分で絞り込み</span>${ll.map(([k, l]) => `<button type="button" data-a="lf" data-v="${esc(k)}" class="${k ? lblCls(k === LNONE ? '' : k) : 'la'}${lf === k ? ' on' : ''}" aria-pressed="${lf === k}">${esc(l)}</button>`).join('')}</div>` : '';
    const lsel = activeAt(w).length ? `<label class="lsel"><select data-a2="lf" aria-label="区分で絞り込む">${ll.map(([k, l]) => `<option value="${esc(k)}"${lf === k ? ' selected' : ''}>${k ? esc(l) : '区分：すべて'}</option>`).join('')}</select></label>` : '';
    const empty = f === NXF && !lf ? '<p class="mut sm">来週の重点にしている人はいません</p>' : '<p class="mut sm">いません</p>';
    return `<aside class="side">
<label class="psel"><span>人を選ぶ</span><select data-a2="pick" aria-label="人を選ぶ">${cur ? '' : '<option value="">選んでください</option>'}${g.top.length ? `<optgroup label="来週の重点 ${g.top.length}名">${g.top.map(opt).join('')}</optgroup>` : ''}<optgroup label="面談する人 ${g.meet.length}名">${g.meet.map(opt).join('')}</optgroup><optgroup label="通常 ${g.norm.length}名">${g.norm.map(opt).join('')}</optgroup></select></label>${lsel}
${mvStat()}
${act ? `<label class="sfind"><svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="7" cy="7" r="4.6" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M10.6 10.6l3 3" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg><input type="search" id="sideq" maxlength="60" value="${esc(SN)}" placeholder="名前でさがす..." aria-label="名前でさがす" autocomplete="off"></label>
<div class="sgrp" role="group" aria-label="左の一覧のまとめ方">${[['dept', '課ごと'], ['main', '担当ごと']].map(([k, l]) => `<button type="button" data-a="sideGroup" data-v="${k}"${sgOf() === k ? ' class="on"' : ''} aria-pressed="${sgOf() === k}">${l}</button>`).join('')}</div>
${sacc('filter', '絞り込み（区分・重点）', [lf && (ll.find(([k]) => k === lf) || [])[1], f && (fl.find(([k]) => k === f) || [])[1]].filter(Boolean).join('・'), lfil + filt)}` : ''}
${sacc('add', '追加・箱の整理', '', `<div class="addrow"><button type="button" class="addt" data-a="addT">人を追加</button>${SES.owner ? '<button type="button" class="addt" data-a="mvMap">氏名紐付け</button>' : ''}</div>${act ? `<div class="boxrow"><button type="button" class="addt boxadd" data-a="gAdd">箱を追加</button><button type="button" class="addt boxorg" data-a="boxOrg">箱を整理</button></div>${GADD ? '<div class="bxinl"><input class="ie boxed" id="gaddn" maxlength="20" placeholder="新しい箱の名前" aria-label="新しい箱の名前"><button type="button" class="btn sec sm" data-a="gAddOk">追加する</button><button type="button" class="lnk" data-a="gAddNo">やめる</button></div>' : ''}` : ''}`)}
<div class="plist">${plistBody(w, g, cur, row, f, empty, lf)}</div>
${sacc('admin', '管理メニュー（目標・終了・招待）', '', `<nav class="snav"><a href="#targets"${view === 'targets' ? ' class="on"' : ''}>月間目標と基準</a><a href="#ended"${view === 'ended' || (vtid && endOf(vtid)) ? ' class="on"' : ''}>管理終了<span>${nEnd}名</span></a>${SES.owner ? `<a href="#invites"${view === 'invites' ? ' class="on"' : ''}>招待メンバー</a>` : ''}</nav>${S.master.blank || !SES.owner ? '' : '<button type="button" class="lnk rst" data-a="reset">試作データに戻す</button>'}`, ['targets', 'ended', 'invites'].includes(view))}
<p class="savest" id="savest">${saveMsg()}</p>
<div class="sfoot"><p class="sync ${sync}" id="syncst" role="status">${syncMsg()}</p>
<div class="acct"><p class="me" title="${esc(SES.email)}"><b>${esc(ME)}</b></p><button type="button" class="lnk lo" data-a="logout">ログアウト</button><span class="em" title="${esc(SES.email)}">${esc(SES.email)}</span></div></div>${sgrip()}
</aside>`;
  }

  /* ---------- 左の一覧：課ごと（または担当ごと）の開閉できる箱 ----------
   * 箱の見出しを押すと、その下に氏名が並ぶ。箱は開いて始まり、閉じた箱は各自のブラウザに覚える（S.ui.closedGroups）。管理終了の箱だけは閉じて始まる（S.ui.openGroups）。
   * 来週の重点は一番上、管理終了は一番下。絞り込みや検索のときは当てはまる箱を開いて見せる */
  const sgOf = () => (S.ui.sideGroup === 'main' ? 'main' : 'dept');
  const CARET = '<svg class="car" viewBox="0 0 16 16" aria-hidden="true"><path d="M6 3.5l4.5 4.5L6 12.5" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  let GREN = null; // 左の一覧で名前を変えている箱 { key, md, name }
  let GADD = false; // 左の一覧で新しい箱の名前を入れている
  const gOpen = (key) => (key === 'ended' ? !!(S.ui.openGroups || {}).ended : !(S.ui.closedGroups || {})[key]);
  function gSet(key, on) {
    const k = key === 'ended' ? 'openGroups' : 'closedGroups', o = (S.ui[k] = S.ui[k] || {});
    if (on === (key === 'ended')) o[key] = 1; else delete o[key];
  }
  function gBox(key, label, n, inner, o = {}) {
    const open = !!o.force || gOpen(key);
    const bx = o.box; // { md, name } 課・部署／主担当の箱（来週の重点・管理終了は含めない）
    const ren = bx && GREN && GREN.key === key;
    const head = ren
      ? '<span class="gbt grinw">' + CARET + '<input class="grin" data-gren="' + esc(key) + '" value="' + esc(GREN.value != null ? GREN.value : label) + '" maxlength="20" aria-label="' + esc(label) + 'の新しい名前"></span>'
      : (bx && bx.name
        ? '<div class="gbt gedit">'
          + '<button type="button" class="gtog" data-a="gTog" data-g="' + esc(key) + '" aria-expanded="' + open + '" aria-label="' + esc(label) + 'を開閉">' + CARET + '</button>'
          + '<button type="button" class="gl glbtn" data-a="gRen" data-g="' + esc(key) + '" title="押して名前を変える" aria-label="' + esc(label) + 'の名前を変える">' + esc(label) + '</button>'
          + '<button type="button" class="gc gcbtn" data-a="gTog" data-g="' + esc(key) + '" aria-expanded="' + open + '" aria-label="' + esc(label) + 'を開閉">' + n + '名</button>'
          + '</div>'
        : '<button type="button" class="gbt" data-a="gTog" data-g="' + esc(key) + '" aria-expanded="' + open + '">' + CARET + '<span class="gl">' + esc(label) + '</span><span class="gc">' + n + '名</span></button>');
    const drop = bx ? ' data-drop="' + esc(bx.name) + '" data-bk="' + bx.md + '"' : '';
    const body = inner || (bx ? '<p class="gbempty">まだ誰もいません。人をここへドラッグすると入ります</p>' : '');
    return '<section class="pgx' + (open ? ' open' : '') + (o.cur ? ' hascur' : '') + (o.cls ? ' ' + o.cls : '') + (n ? '' : ' empty') + '" data-g="' + esc(key) + '"' + drop + '><h6 class="gh' + (o.cls === 'nxg' ? ' nxh' : '') + '">' + head + '</h6>' + (o.sum || '') + '<div class="gb">' + body + '</div></section>';
  }
  /** 箱の全員の月間合計（計画・獲得・不足）。計画と獲得がそろっている人だけを足し、そろっていない人数を添える */
  function boxSum(ts, w) {
    if (!ts.length) return '';
    const xs = ts.map((t) => mvCalc(t, w)).filter((o) => num(o.plan) && num(o.wins)), nx = ts.filter((t) => nxOf(t.id)).length;
    const plan = xs.reduce((a, o) => a + Math.round(o.plan), 0), wins = xs.reduce((a, o) => a + Math.round(o.wins), 0);
    const v = (n) => (xs.length ? `<b>${n}件</b>` : '未取得');
    const note = [xs.length && xs.length < ts.length ? `集計済み${xs.length}名分（未取得${ts.length - xs.length}名）` : '', nx ? `来週の重点${nx}名を含む` : ''].filter(Boolean);
    return `<div class="gsum"><p>計画 ${v(plan)} / 獲得 ${v(wins)} / 不足 ${v(Math.max(0, plan - wins))}</p>${note.map((x) => `<small>${x}</small>`).join('')}</div>`;
  }
  function plistBody(w, g, cur, row, f, empty, lf) {
    if (!activeAt(w).length) return '';
    const force = !!(f || lf), has = (xs) => xs.some((x) => x.t.id === cur);
    const head = (keys) => '<div class="psum"><p>面談する人 <b>' + g.meet.length + '</b>名<span>通常 <b>' + g.norm.length + '</b>名</span></p>' + (force || !keys.length ? '' : '<button type="button" class="lnk gall" data-a="gAll">' + (keys.some(gOpen) ? 'すべて閉じる' : 'すべて開く') + '</button>') + '</div><p class="dhint">ドラッグで移動可</p>';
    BOXT = {}; const keys = [];
    let out = '';
    if (g.top.length) { keys.push('nx'); out += gBox('nx', '来週の重点', g.top.length, g.top.map(row).join(''), { cls: 'nxg', force, cur: has(g.top) }); }
    if (f === NXF) return head(keys) + out + (g.top.length ? '' : empty);
    const md = sgOf(), rest = g.meet.concat(g.norm), keyOf = (t) => (md === 'main' ? mainOf(t) : String(t.dept || '').trim());
    const all = g.order.map((x) => x.t); // 箱の合計には、上の「来週の重点」に出している人も含める
    const names = [...new Set([...optsOf(md), ...rest.map((x) => keyOf(x.t))].filter(Boolean))];
    const bx = names.map((nm) => [nm, rest.filter((x) => keyOf(x.t) === nm)]);
    const none = rest.filter((x) => !keyOf(x.t));
    if (none.length) bx.push(['', none]);
    // 人がいない箱も、移し先として見えるように出す（絞り込み・検索のときは出さない）
    // 試作データの選択肢（主担当）は、誰も入っていなければ左の一覧には出さない（「箱を整理」には残る）
    const seedOpt = (MV.seedOptions || {})[md] || [];
    const shown = (force ? bx.filter(([, xs]) => xs.length) : bx.filter(([nm, xs]) => xs.length || !seedOpt.includes(nm)));
    shown.sort((a, b2) => (a[1].length ? 0 : 1) - (b2[1].length ? 0 : 1));
    shown.forEach(([nm]) => { keys.push(md + ':' + nm); BOXT[md + ':' + nm] = all.filter((t) => keyOf(t) === nm); });
    out += shown.map(([nm, xs]) => gBox(md + ':' + nm, nm || '未設定', xs.length, xs.map(row).join(''), { force, cur: has(xs), box: { md, name: nm }, sum: boxSum(BOXT[md + ':' + nm], w) })).join('') || empty;
    const ended = DS.trainees().filter((t) => endOf(t.id));
    if (ended.length) out += gBox('ended', '管理終了', ended.length, ended.map((t) => '<a class="pe' + (t.id === cur ? ' on' : '') + '" href="' + hp(t.id, 'now') + '"><span class="pen">' + esc(t.name) + '</span><span class="mut sm">' + ymd(endOf(t.id).end) + '</span></a>').join(''), { cls: 'endg', cur: ended.some((t) => t.id === cur) });
    if (ended.length) keys.push('ended');
    return head(keys) + out;
  }
  /* ---------- 左の一覧の箱を整理（課・部署／主担当）：名前の変更・並び順・まとめる・人ごとに移す ---------- */
  const BOXL = { dept: '課・部署', main: '主担当' };
  let BX = null; // { k, sel: [], msg }
  const boxVal = (t, k) => (k === 'main' ? mainOf(t) : String(t[k] || '').trim());
  const boxNames = (k) => [...new Set([...optsOf(k), ...DS.trainees().map((t) => boxVal(t, k))].filter(Boolean))];
  const boxCount = (k, v) => DS.trainees().filter((t) => !endOf(t.id) && boxVal(t, k) === v).length;
  function boxSetPerson(tid, k, v) {
    if (S.master.added && S.master.added[tid]) { S.master.added[tid][k] = v; return; }
    S.master.edits = S.master.edits || {};
    S.master.edits[tid] = Object.assign({}, S.master.edits[tid] || {});
    S.master.edits[tid][k] = v;
    if (k === 'main') delete S.master.edits[tid].mainId;
  }
  function boxSaveSide() { DS.useLocal(S.master); save(); clearTimeout(saveTimer); doSave(); if (Store.flush) Store.flush(); render(); }
  /** 左の一覧で箱の名前を変える：箱を整理の「名前を変更」と同じ処理（中の人の登録も変わり、記録に残る） */
  function gRenameCommit(cancel) {
    if (!GREN) return;
    const g = GREN, inp = root.querySelector('.grin'), k = g.md, v = g.name;
    const nm = boxClean(inp && inp.value);
    if (cancel || !nm || nm === v) { if (!cancel && !nm) toast('箱の名前を入れてください'); GREN = null; render(); return; }
    if (boxNames(k).includes(nm)) { toast('「' + nm + '」はすでにある箱です。1つにするときは「箱を整理」でまとめてください'); if (inp) { inp.focus(); inp.select(); } return; }
    const list = optsOf(k);
    S.master.opts[k] = list.includes(v) ? list.map((x) => (x === v ? nm : x)) : list.concat(nm);
    if (k === 'main') S.master.people = (S.master.people || []).map((x) => (x === v ? nm : x));
    let n = 0;
    DS.trainees().forEach((t) => { if (boxVal(t, k) === v) { boxSetPerson(t.id, k, nm); addLog(t.id, BOXL[k] + 'の箱の名前を' + v + 'から' + nm + 'に変更'); n++; } });
    if (!gOpen(k + ':' + v)) { gSet(k + ':' + v, true); gSet(k + ':' + nm, false); }
    GREN = null;
    boxSaveSide(); toast('「' + v + '」を「' + nm + '」に変えました' + (n ? '（' + n + '名）' : ''));
  }
  /** 人をドラッグして別の箱へ移す */
  function gMovePerson(tid, k, v) {
    const t = DS.trainee(tid); if (!t || endOf(tid)) return;
    const prev = boxVal(t, k);
    if (prev === v) return;
    boxSetPerson(tid, k, v);
    addLog(tid, BOXL[k] + 'の箱を' + (prev || '未設定') + 'から' + (v || '未設定') + 'へ移動');
    gSet(k + ':' + v, true);
    boxSaveSide();
    toast(t.name + 'さんを' + (v ? '「' + v + '」' : '未設定') + 'へ移動しました');
  }
  let GDRAG = null, GJUST = 0;
  const elOf = (n) => (n && (n.nodeType === 1 ? n : n.parentElement)) || null;
  let GP = null; // { tid, name, x0, y0, cx, cy, active, ghost, over, timer, pointerId, el }
  const clearDropH = () => root.querySelectorAll('.plist .pgx.droph').forEach((y) => y.classList.remove('droph'));
  const findDropAt = (x, y) => {
    const pl = root.querySelector('.plist');
    if (!pl) return null;
    const pr = pl.getBoundingClientRect();
    // 1. カーソル直下の要素から探す（左リストの中にあるとき）
    if (x >= pr.left - 12 && x <= pr.right + 12 && y >= pr.top - 4 && y <= pr.bottom + 4 && typeof document.elementFromPoint === 'function') {
      const hit = elOf(document.elementFromPoint(x, y));
      const bx = hit && hit.closest ? hit.closest('.plist .pgx[data-drop]') : null;
      if (bx && !bx.hidden && pl.contains(bx)) return bx;
    }
    // 2. 箱と箱のわずかな隙間や見出しテキスト上でも確実に拾う
    if (x >= pr.left - 20 && x <= pr.right + 20 && y >= pr.top && y <= pr.bottom) {
      let best = null, bestDist = 9999;
      pl.querySelectorAll('.pgx[data-drop]').forEach((bx) => {
        if (bx.hidden) return;
        const r = bx.getBoundingClientRect();
        if (r.height <= 0 || r.bottom < pr.top || r.top > pr.bottom) return;
        if (y >= r.top && y <= r.bottom) { best = bx; bestDist = 0; }
        else { const d = Math.min(Math.abs(y - r.top), Math.abs(y - r.bottom)); if (d < 8 && d < bestDist) { best = bx; bestDist = d; } }
      });
      if (best) return best;
    }
    return null;
  };
  const updateGpScroll = () => {
    if (!GP || !GP.active) return;
    const pl = root.querySelector('.plist');
    if (!pl) return;
    const r = pl.getBoundingClientRect();
    if (GP.cx < r.left - 48 || GP.cx > r.right + 48) return;
    const edge = 56;
    let dy = 0;
    if (GP.cy < r.top + edge) dy = GP.cy < r.top ? -22 : -Math.max(6, Math.round((r.top + edge - GP.cy) / 3));
    else if (GP.cy > r.bottom - edge) dy = GP.cy > r.bottom ? 22 : Math.max(6, Math.round((GP.cy - (r.bottom - edge)) / 3));
    if (dy) {
      const prev = pl.scrollTop;
      pl.scrollTop += dy;
      if (pl.scrollTop !== prev) updateGpOver();
    }
  };
  const updateGpOver = () => {
    if (!GP || !GP.active) return;
    const x = findDropAt(GP.cx, GP.cy);
    if (x !== GP.over) {
      clearDropH();
      GP.over = x;
      if (x) x.classList.add('droph');
    }
  };
  const endGp = (commit) => {
    if (!GP) return;
    const g = GP; GP = null; GDRAG = null;
    if (g.timer) clearInterval(g.timer);
    if (g.ghost) g.ghost.remove();
    if (g.el) g.el.classList.remove('dragging');
    document.body.classList.remove('pdragging');
    clearDropH();
    if (g.active) {
      GJUST = Date.now();
      if (commit && g.over) {
        const k = g.over.dataset.bk === 'main' ? 'main' : 'dept';
        const v = g.over.dataset.drop || '';
        setTimeout(() => gMovePerson(g.tid, k, v), 0);
      }
    }
  };
  root.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || GREN) return;
    const t = elOf(e.target);
    const a = t && t.closest ? t.closest('.plist .pp[data-tid]') : null;
    if (!a) return;
    // すでに別ドラッグがあれば片付ける
    if (GP) endGp(false);
    const nm = ((a.querySelector('.nm') && a.querySelector('.nm').textContent) || '').trim() || 'この人';
    GP = { tid: a.dataset.tid, name: nm, x0: e.clientX, y0: e.clientY, cx: e.clientX, cy: e.clientY, active: false, ghost: null, over: null, timer: null, pointerId: e.pointerId, el: a };
  });
  window.addEventListener('pointermove', (e) => {
    if (!GP || e.pointerId !== GP.pointerId) return;
    GP.cx = e.clientX; GP.cy = e.clientY;
    if (!GP.active) {
      if (Math.hypot(e.clientX - GP.x0, e.clientY - GP.y0) < 6) return;
      GP.active = true; GDRAG = GP.tid;
      GP.el.classList.add('dragging');
      document.body.classList.add('pdragging');
      const gh = document.createElement('div');
      gh.className = 'pghost';
      gh.textContent = GP.name + ' を移動中';
      document.body.appendChild(gh);
      GP.ghost = gh;
      GP.timer = setInterval(updateGpScroll, 30);
    }
    e.preventDefault();
    if (GP.ghost) { GP.ghost.style.left = (GP.cx + 12) + 'px'; GP.ghost.style.top = (GP.cy - 14) + 'px'; }
    updateGpScroll();
    updateGpOver();
  }, { passive: false });
  window.addEventListener('pointerup', (e) => {
    if (!GP || e.pointerId !== GP.pointerId) return;
    GP.cx = e.clientX; GP.cy = e.clientY;
    if (GP.active) updateGpOver();
    endGp(true);
  });
  window.addEventListener('pointercancel', (e) => { if (GP && e.pointerId === GP.pointerId) endGp(false); });
  window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && GP && GP.active) endGp(false); });
  // ブラウザ標準のリンクドラッグで邪魔されないようにする
  root.addEventListener('dragstart', (e) => { const t = elOf(e.target); if (t && t.closest && t.closest('.plist .pp[data-tid]')) e.preventDefault(); });
  // ドラッグのあとに続くクリックで、その人が開いたり箱が開閉したりしないようにする
  root.addEventListener('click', (e) => { const t = elOf(e.target); if (GJUST && Date.now() - GJUST < 400 && t && t.closest && t.closest('.plist .pp, .plist .pgx .gh')) { e.preventDefault(); e.stopPropagation(); GJUST = 0; } }, true);
  root.addEventListener('keydown', (e) => {
    const i = e.target.closest && e.target.closest('.grin');
    if (i) {
      if (e.isComposing) return;
      if (e.key === 'Enter') { e.preventDefault(); gRenameCommit(false); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); gRenameCommit(true); }
      return;
    }
    if (e.target.id === 'gaddn' && !e.isComposing) {
      if (e.key === 'Enter') { e.preventDefault(); A.gAddOk(); }
      else if (e.key === 'Escape') { e.preventDefault(); GADD = false; render(); }
    }
  });
  root.addEventListener('focusout', (e) => {
    if (!(e.target.matches && e.target.matches('.grin')) || !GREN) return;
    const key = GREN.key;
    setTimeout(() => { if (GREN && GREN.key === key && root.querySelector('.grin') === e.target) gRenameCommit(false); }, 0);
  });
  function boxDone() { DS.useLocal(S.master); save(); clearTimeout(saveTimer); doSave(); if (Store.flush) Store.flush(); render(); boxDraw(); }
  const boxClean = (v) => String(v || '').trim().replace(/\s+/g, ' ');
  function boxHtml() {
    const k = BX.k, names = boxNames(k), sel = BX.sel.filter((v) => names.includes(v));
    BX.sel = sel;
    const rows = names.map((v, i) => '<li class="bxr' + (sel.includes(v) ? ' on' : '') + '"><label class="pck"><input type="checkbox" data-bx="sel" data-v="' + esc(v) + '"' + (sel.includes(v) ? ' checked' : '') + ' aria-label="' + esc(v) + 'をまとめる対象に選ぶ"></label>'
      + '<input class="ie boxed bxn" data-bxn="' + esc(v) + '" value="' + esc(v) + '" maxlength="20" aria-label="' + esc(v) + 'の名前">'
      + '<button type="button" class="btn sec sm" data-bx="ren" data-v="' + esc(v) + '">名前を変更</button>'
      + '<span class="bxc">' + boxCount(k, v) + '名</span>'
      + '<span class="bxmv"><button type="button" class="btn sec sm" data-bx="up" data-v="' + esc(v) + '"' + (i === 0 ? ' disabled' : '') + '>上へ</button><button type="button" class="btn sec sm" data-bx="dn" data-v="' + esc(v) + '"' + (i === names.length - 1 ? ' disabled' : '') + '>下へ</button><button type="button" class="btn sec sm" data-bx="del" data-v="' + esc(v) + '"' + (useOf(k, v) ? ' disabled title="人がいる箱は、全員を別の箱へ移すと削除できます"' : '') + '>削除</button></span></li>').join('');
    const ppl = DS.trainees().filter((t) => !endOf(t.id));
    const psel = (t) => { const cur = boxVal(t, k); return '<select class="ie boxed bxp" data-bxp="' + esc(t.id) + '" aria-label="' + esc(t.name) + 'の箱"><option value=""' + (cur ? '' : ' selected') + '>未設定</option>' + names.map((v) => '<option value="' + esc(v) + '"' + (v === cur ? ' selected' : '') + '>' + esc(v) + '</option>').join('') + (cur && !names.includes(cur) ? '<option selected>' + esc(cur) + '</option>' : '') + '</select>'; };
    return '<div class="mdl bxm" role="dialog" aria-modal="true" aria-labelledby="bxt"><div class="bxhd"><h2 id="bxt">箱を整理</h2><button type="button" class="lnk" data-bx="close">閉じる</button></div>'
      + '<div class="sgrp bxtabs" role="tablist" aria-label="整理する箱の種類">' + [['dept', '課・部署'], ['main', '主担当']].map(([x, l]) => '<button type="button" role="tab" data-bx="tab" data-v="' + x + '"' + (k === x ? ' class="on" aria-selected="true"' : ' aria-selected="false"') + '>' + l + '</button>').join('') + '</div>'
      + '<p class="mut sm bxlead">' + BOXL[k] + 'の箱を、名前の変更・並び替え・まとめ・人ごとの移動で自由に組み替えられます。変えた内容は左の一覧と基本情報にすぐ反映されます。' + (k === 'dept' ? '各人の区分ラベルは変わりません。' : '') + '</p>'
      + '<div class="bxadd"><label for="bxnew">新しい箱を作る</label><input class="ie boxed" id="bxnew" maxlength="20" placeholder="箱の名前" aria-label="新しい箱の名前"><button type="button" class="btn sm" data-bx="add">箱を追加</button></div>'
      + '<ul class="bxl" aria-label="' + BOXL[k] + 'の箱">' + (rows || '<li class="mut sm">まだ箱はありません</li>') + '</ul>'
      + '<div class="bxmerge"><p class="bxmt"><b>選択した箱を1つにまとめる</b><span class="mut sm">' + (sel.length ? sel.length + '件を選択中（' + sel.map(esc).join('、') + '）' : '上の一覧でまとめる箱にチェックを入れてください') + '</span></p>'
      + '<div class="bxmr"><select class="ie boxed" id="bxto" aria-label="まとめ先の箱"><option value="">まとめ先の箱を選ぶ</option>' + names.map((v) => '<option value="' + esc(v) + '">' + esc(v) + '</option>').join('') + '</select><span class="mut sm">または</span><input class="ie boxed" id="bxton" maxlength="20" placeholder="新しい箱の名前" aria-label="まとめ先の新しい箱の名前"><button type="button" class="btn sm" data-bx="merge"' + (sel.length >= 2 ? '' : ' disabled') + '>選択した箱をまとめる</button></div></div>'
      + '<div class="bxppl"><p class="bxmt"><b>人ごとに箱を変える</b><span class="mut sm">まとめたあとも、いつでも別の箱や未設定へ移せます</span></p><ul>' + ppl.map((t) => '<li><span class="bxpn">' + esc(t.name) + '</span>' + psel(t) + '</li>').join('') + '</ul></div>'
      + '<p class="bxmsg" role="status">' + esc(BX.msg || '') + '</p></div>';
  }
  function boxDraw() {
    const m = document.getElementById('boxorgm'); if (!m || !BX) return;
    const a = document.activeElement, id = a && m.contains(a) ? a.id : '';
    m.innerHTML = boxHtml();
    if (id) { const e = document.getElementById(id); if (e) e.focus(); }
  }
  function openBoxOrg(kind) {
    if (document.querySelector('.modal')) return;
    BX = { k: kind || sgOf(), sel: [], msg: '' };
    const m = document.createElement('div');
    m.className = 'modal'; m.id = 'boxorgm';
    m.innerHTML = boxHtml();
    document.body.appendChild(m);
    const onKey = (e) => { if (e.key === 'Escape') close(); };
    const close = () => { document.removeEventListener('keydown', onKey); m.remove(); BX = null; setTimeout(tryRemote, 0); };
    document.addEventListener('keydown', onKey);
    m.addEventListener('change', (e) => {
      const el = e.target;
      if (el.dataset.bx === 'sel') { const v = el.dataset.v, i = BX.sel.indexOf(v); if (el.checked && i < 0) BX.sel.push(v); if (!el.checked && i >= 0) BX.sel.splice(i, 1); BX.msg = ''; boxDraw(); return; }
      if (el.dataset.bxp) {
        const k = BX.k, tid = el.dataset.bxp, t = DS.trainee(tid), v = el.value, prev = boxVal(t, k);
        if (v === prev) return;
        boxSetPerson(tid, k, v);
        addLog(tid, BOXL[k] + 'の箱を' + (prev || '未設定') + 'から' + (v || '未設定') + 'へ移動');
        BX.msg = t.name + 'さんを' + (v ? '「' + v + '」' : '未設定') + 'へ移しました';
        boxDone();
      }
    });
    m.addEventListener('click', (e) => {
      if (e.target === m) return close();
      const b = e.target.closest('[data-bx]'); if (!b || b.tagName !== 'BUTTON') return;
      const a = b.dataset.bx, k = BX.k, v = b.dataset.v;
      if (a === 'close') return close();
      if (a === 'tab') { BX.k = v === 'main' ? 'main' : 'dept'; BX.sel = []; BX.msg = ''; boxDraw(); return; }
      if (a === 'add') {
        const inp = m.querySelector('#bxnew'), nm = boxClean(inp.value);
        if (!nm) { BX.msg = '箱の名前を入れてください'; boxDraw(); return; }
        if (nm.length > 20) { BX.msg = '20文字以内で入れてください'; boxDraw(); return; }
        if (boxNames(k).includes(nm)) { BX.msg = '「' + nm + '」はすでにある箱です'; boxDraw(); return; }
        S.master.opts[k] = optsOf(k).concat(nm);
        if (k === 'main' && !(S.master.people || []).includes(nm)) S.master.people = (S.master.people || []).concat(nm);
        BX.msg = '「' + nm + '」の箱を追加しました';
        boxDone(); return;
      }
      if (a === 'ren') {
        const inp = [...m.querySelectorAll('[data-bxn]')].find((x) => x.dataset.bxn === v), nm = boxClean(inp && inp.value);
        if (!nm) { BX.msg = '箱の名前を入れてください'; boxDraw(); return; }
        if (nm === v) { BX.msg = '名前は変わっていません'; boxDraw(); return; }
        const names = boxNames(k);
        if (names.includes(nm)) { BX.msg = '「' + nm + '」はすでにある箱です。1つにするときはチェックを入れてまとめてください'; boxDraw(); return; }
        const list = optsOf(k);
        S.master.opts[k] = list.includes(v) ? list.map((x) => (x === v ? nm : x)) : list.concat(nm);
        if (k === 'main') S.master.people = (S.master.people || []).map((x) => (x === v ? nm : x));
        let n = 0;
        DS.trainees().forEach((t) => { if (boxVal(t, k) === v) { boxSetPerson(t.id, k, nm); addLog(t.id, BOXL[k] + 'の箱の名前を' + v + 'から' + nm + 'に変更'); n++; } });
        BX.sel = BX.sel.map((x) => (x === v ? nm : x));
        BX.msg = '「' + v + '」を「' + nm + '」に変えました' + (n ? '（' + n + '名）' : '');
        boxDone(); return;
      }
      if (a === 'del') {
        if (useOf(k, v)) return;
        S.master.opts[k] = optsOf(k).filter((x) => x !== v);
        if (k === 'main') { S.master.people = (S.master.people || []).filter((x) => x !== v); if (S.ui.mf === v) S.ui.mf = ''; }
        BX.msg = '「' + v + '」の箱を削除しました';
        boxDone(); return;
      }
      if (a === 'up' || a === 'dn') {
        const names = boxNames(k), i = names.indexOf(v), j = a === 'up' ? i - 1 : i + 1;
        if (i < 0 || j < 0 || j >= names.length) return;
        [names[i], names[j]] = [names[j], names[i]];
        S.master.opts[k] = names;
        BX.msg = '';
        boxDone(); return;
      }
      if (a === 'merge') {
        const sel = BX.sel.filter((x) => boxNames(k).includes(x));
        if (sel.length < 2) { BX.msg = 'まとめる箱を2つ以上選んでください'; boxDraw(); return; }
        const typed = boxClean(m.querySelector('#bxton').value), to = typed || m.querySelector('#bxto').value;
        if (!to) { BX.msg = 'まとめ先の箱を選ぶか、新しい箱の名前を入れてください'; boxDraw(); return; }
        let list = boxNames(k);
        if (!list.includes(to)) list = list.concat(to);
        let n = 0;
        DS.trainees().forEach((t) => { const cur = boxVal(t, k); if (sel.includes(cur) && cur !== to) { boxSetPerson(t.id, k, to); addLog(t.id, BOXL[k] + 'の箱を' + cur + 'から' + to + 'へまとめ'); n++; } });
        const gone = sel.filter((x) => x !== to);
        const at = Math.min(...sel.map((x) => list.indexOf(x)).filter((x) => x >= 0));
        list = list.filter((x) => !gone.includes(x));
        if (!list.includes(to)) list.splice(Math.max(0, at), 0, to);
        S.master.opts[k] = list;
        if (k === 'main') { S.master.people = (S.master.people || []).filter((x) => !gone.includes(x)); if (!S.master.people.includes(to)) S.master.people.push(to); if (gone.includes(S.ui.mf)) S.ui.mf = ''; }
        BX.sel = [];
        BX.msg = sel.map((x) => '「' + x + '」').join('') + 'を「' + to + '」にまとめました（' + n + '名を移動）';
        boxDone(); return;
      }
    });
  }

  function topbar(tid, w) {
    if (endOf(tid)) return `<div class="top"><p class="prog">管理終了した人の箱です。記録はそのまま見られます。</p><div class="tnav"><a class="btn sec" href="#ended">${CHEV(-1)}管理終了の一覧へ</a></div></div>`;
    const g = groups(w), i = g.order.findIndex((x) => x.t.id === tid);
    const mt = g.top.concat(g.meet); // 来週の重点の人も面談する人として数える
    const im = mt.findIndex((x) => x.t.id === tid), inn = g.norm.findIndex((x) => x.t.id === tid);
    const bars = mt.map((x, k) => `<i${im < 0 || k <= im ? ' class="on"' : ''}></i>`).join('');
    const label = i < 0 ? '今の絞り込みに入っていない人です' : im >= 0 ? `面談 ${mt.length}人中${im + 1}人目` : mt.length ? `面談する${mt.length}人が終わり、通常の確認　${g.norm.length}人中${inn + 1}人目` : `通常の確認　${g.norm.length}人中${inn + 1}人目`;
    const prev = g.order[i - 1], next = g.order[i + 1];
    return `<div class="top"><p class="prog"><span class="bars" aria-hidden="true">${bars}</span><span id="progtxt">${label}</span></p><div class="tnav"><button class="btn sec" data-a="go" data-tid="${prev ? prev.t.id : ''}"${prev ? '' : ' disabled'}>${CHEV(-1)}前の人へ</button><button class="btn" data-a="go" data-tid="${next ? next.t.id : ''}"${next ? '' : ' disabled'}>次の人へ${CHEV(1)}</button></div></div>`;
  }
  const TABS = [['now', '今週の面談'], ['past', '過去の週'], ['trend', '推移'], ['info', '基本情報'], ['end', '管理終了']];
  function boxHead(t, w) {
    const e = endOf(t.id), c = e ? 'ended' : clsOf(t.id, w).c;
    return `<header class="bh"><div class="bti"><h1>${esc(t.name)}${badge(c)}</h1><p class="meta">${lblTag(t)}${esc(t.dept || '箱は未設定')}　入社 ${esc(jd(t.join)) || '未設定'}　主担当 ${esc(mainOf(t) || '未設定')}</p></div>${e ? '' : mvPill(t, w)}<p class="why">${e ? `${ymd(e.end)}に管理終了（${esc(REASON[e.reason] || 'その他')}）` : esc(whyText(t.id, w))}</p></header>
<nav class="tabs" role="tablist">${TABS.map(([k, l]) => `<a role="tab" href="${hp(t.id, k)}" data-tab="${k}"${tab === k ? ' class="on" aria-selected="true"' : ''}>${l}</a>`).join('')}</nav>`;
  }

  /* ---------- 今週の次の一手と5項目の確認 ----------
   * 5項目（今週の数値・先週の約束・課題とMTGメモ・今週の約束・教育担当の振り返り）ごとに、
   * 何を埋めれば完了か（cond）と、いま足りないもの（miss）を事実で出す。押すとその欄へ移って最初の空欄に入る。 */
  const blankV = (v) => !String(v ?? '').trim();
  const WKF = [['wkWorked', '今週の出勤日数'], ['wins', '今週の獲得件数'], ['assist', 'うち上司サポートあり'], ['winDays', '契約できた日数']];
  const PREQ = [['gap', '事実'], ['cause', '本当の原因'], ['plan', '解決策'], ['expect', '合格基準']];
  /** 面談の期限：その週の面談日（木曜）。完了・あとN日・今日まで・N日超過 */
  function dueOf(t, w) {
    const r = rec(t.id, w), d = mtgOf(w), n = Math.round((pd(d) - pd(TODAY)) / 864e5);
    if (r.done || r.quiet) return { d, txt: mdw(d), left: '完了', side: '完了', cls: 'ok' };
    const left = n > 0 ? 'あと' + n + '日' : n === 0 ? '今日まで' : (-n) + '日超過';
    return { d, txt: mdw(d), left, side: n < 0 ? left : left, cls: n < 0 ? 'late' : n <= 1 ? 'soon' : '' };
  }
  function stepsOf(t, w) {
    const tid = t.id, m = metP(tid, w) || {}, r = rec(tid, w), base = 'wk.' + tid + '|' + w, lt = light(tid, w);
    const out = [];
    // 1) 今週の数値：4項目。上司サポートありは、獲得0件のときや、以前の形式で単独が入っているときは入っている扱い
    const has = (k) => num(m[k]) || (k === 'assist' && ((num(m.wins) && int(m.wins) === 0) || (num(m.wins) && num(m.solo)) || num(supOf(tid, w).wins)));
    const nm = WKF.filter(([k]) => !has(k));
    out.push({ k: 'num', name: '今週の数値', n: 4 - nm.length, of: 4, done: !nm.length, cond: '4項目すべて入力で完了', miss: nm.length ? '残り：' + nm.map((x) => x[1]).join('・') : '入力済み',
      act: '今週の数値を入れる（残り：' + nm.map((x) => x[1]).join('・') + '）', side: '今週の数値を入力', focus: nm.length ? '[data-num="' + nm[0][0] + '"]' : '' });
    // 2) 先週の約束：○・×の判定と、×の理由・翌週の対策
    const ps = promsOf(tid, add(w, -7)), un = ps.filter((p) => !resOf(p));
    const xs = ps.filter((p) => { const x = resOf(p); return x && isX(x.v) && (blankV(x.why) || blankV(x.next)); });
    const lmiss = [un.length ? '未判定' + un.length + '件' : '', xs.length ? '×の理由・翌週の対策が未記入' + xs.length + '件' : ''].filter(Boolean).join('、');
    const x0 = xs[0] && resOf(xs[0]);
    out.push({ k: 'last', name: '先週の約束', n: ps.length - un.length - xs.length, of: ps.length, none: !ps.length, done: !un.length && !xs.length, blocker: !!(un.length || xs.length),
      cond: '○・×判定と、×の理由・翌週の対策を入力で完了', miss: !ps.length ? '先週決めた約束はありません' : lmiss || 'すべて判定済み',
      act: un.length ? '先週の約束の結果を聞き、○か×を選ぶ（未判定' + un.length + '件）' : '×だった約束の理由と翌週の対策を書く（' + xs.length + '件）',
      side: un.length ? '先週の約束を判定（未判定' + un.length + '件）' : '×の理由と翌週の対策を記入',
      focus: un[0] ? '#seg_' + un[0].id + ' button' : xs[0] ? '[data-b="pres.' + xs[0].id + '.' + (blankV(x0.why) ? 'why' : 'next') + '"]' : '' });
    // 3) 課題・MTGメモ：面談する人は確定と同じ条件（一番の課題と課題・解決策4項目）、通常の人はどちらか記入
    const pre = r.pre || {}, iss = !blankV(r.issue) || PRE.some(([k]) => !blankV(pre[k])), memo = !blankV(r.mtgMemo);
    if (lt) out.push({ k: 'ana', name: '課題・解決策', n: iss || memo ? 1 : 0, of: 1, done: iss || memo, cond: '今週の一番の課題か課題・解決策を記入で完了', miss: '課題：' + (iss ? '記入済み' : '未記入') + (memo ? '　以前のMTGメモ：記入済み' : ''),
      act: '今週の一番の課題か、課題・解決策を書く', side: '課題・解決策を記入', focus: '[data-b="' + base + '.issue"]' });
    else {
      const pm = PREQ.filter(([k]) => blankV(pre[k])), im = blankV(r.issue), left = (im ? ['今週の一番の課題'] : []).concat(pm.map((x) => x[1]));
      out.push({ k: 'ana', name: '課題・解決策', n: 5 - left.length, of: 5, done: !left.length, cond: '今週の一番の課題と、課題・解決策の4項目を記入で完了', miss: left.length ? '残り：' + left.join('・') : '記入済み',
        act: '今週の課題を書く（残り：' + left.join('・') + '）', side: '課題を記入', focus: im ? '[data-b="' + base + '.issue"]' : pm.length ? '[data-b="' + base + '.pre.' + pm[0][0] + '"]' : '' });
    }
    // 4) 教育担当者の振り返り：3項目
    const rf = r.refl || {}, rm = REFL.filter(([k]) => blankV(rf[k]));
    out.push({ k: 'refl', name: '教育担当者の振り返り', n: 3 - rm.length, of: 3, done: !rm.length, blocker: !!rm.length, cond: '振り返りを記入で完了（3項目すべて）', miss: rm.length ? '残り：' + rm.map((x) => x[1]).join('・') : '記入済み',
      bmiss: '未記入' + rm.length + '項目', act: '教育担当の振り返りを書く（残り：' + rm.map((x) => x[1]).join('・') + '）', side: '教育担当の振り返りを記入', focus: rm.length ? '[data-b="' + base + '.refl.' + rm[0][0] + '"]' : '' });
    // 5) 今週の約束（教育担当者の振り返りで決めた行動が入る）：1件以上（何を・誰が・いつまで）
    const tw = promsOf(tid, w), full = tw.filter((p) => !blankV(p.what) && !blankV(p.who) && !blankV(p.due)), emp = tw.find((p) => blankV(p.what));
    out.push({ k: 'prom', name: '今週の約束', n: full.length, of: Math.max(tw.length, 1), done: full.length > 0, cond: '今週決める約束を1件以上登録で完了', miss: full.length ? full.length + '件登録済み' + (emp ? '（文が空の約束1件）' : '') : emp ? '文が空の約束があります' : 'まだ登録がありません',
      act: '今週の約束を1件以上決める（何を・誰が・いつまで）', side: '今週の約束を決める', focus: emp ? '[data-b="prom.' + emp.id + '.what"]' : '' });
    out.forEach((x) => { x.st = x.done ? 'ok' : x.n > 0 ? 'mid' : 'no'; if (!x.bmiss) x.bmiss = x.miss; });
    return out;
  }
  /** 一覧と見出しで使う要約：完了数、次にやること */
  function guideOf(t, w) {
    const r = rec(t.id, w), st = stepsOf(t, w), done = st.filter((x) => x.done).length, nx = st.filter((x) => !x.done);
    let side; const short = r.done || r.quiet ? '確認完了' : '次：' + (nx.length ? { num: '数値', last: '約束判定', ana: '課題', refl: '振り返り', prom: '約束' }[nx[0].k] : '確定');
    if (r.quiet) side = '今週は問題なしで完了しています';
    else if (r.done) side = '今週の確認は完了しています';
    else if (!nx.length) side = '次：面談を確定する';
    else side = '次：' + nx[0].side;
    return { st, done, nx, side, short };
  }
  const STL = { ok: '完了', mid: '進行中', no: 'まだ' };
  /** 今週の次の一手（いま何をするか1つ）と、5項目の確認リスト */
  function guideCard(t, w) {
    const r = rec(t.id, w), g = guideOf(t, w), du = dueOf(t, w), mn = mainOf(t), fin = r.done || r.quiet;
    const pill = '<span class="gpill' + (g.done === 5 || fin ? ' ok' : '') + '">確認 ' + g.done + '/5 完了</span>';
    const owner = '<span class="gown">担当 ' + (mn ? '<span class="mn">' + esc(mn) + '</span>' : '未設定') + '</span>';
    const due = '<span class="gdue ' + du.cls + '">面談日 <b>' + du.txt + '</b>・' + du.left + '</span>';
    let head, next, btn;
    if (r.quiet) { head = 'この週は問題なし（報告なし）で完了しています'; next = 'その次：次の人の面談に進む'; btn = '<button type="button" class="btn gbtn" data-a="nextP" data-tid="' + t.id + '">次の人の面談へ</button>'; }
    else if (r.done) { head = 'この週の面談は確定しています（' + mdw(r.done) + '）'; next = 'その次：次の人の面談に進む'; btn = '<button type="button" class="btn gbtn" data-a="nextP" data-tid="' + t.id + '">次の人の面談へ</button>'; }
    else if (!g.nx.length) { head = '5項目がそろいました。この週の面談を確定する'; next = 'その次：次の人の面談に進む'; btn = '<button type="button" class="btn gbtn" data-a="jump" data-k="foot" data-tid="' + t.id + '">確定の欄へ進む</button>'; }
    else { const a = g.nx[0], b = g.nx[1]; head = a.act; next = 'その次：' + (b ? b.side : 'この週の面談を確定する'); btn = '<button type="button" class="btn gbtn" data-a="jump" data-k="' + a.k + '" data-tid="' + t.id + '">' + a.name + 'を開く</button>'; }
    const blk = fin ? [] : g.st.filter((x) => x.blocker);
    const row = (x, i) => {
      const cur = !fin && g.nx[0] && g.nx[0].k === x.k;
      const pct = x.none ? 100 : x.of ? Math.round((x.n / x.of) * 100) : 0;
      return '<button type="button" class="gr ' + x.st + (cur ? ' cur' : '') + (x.blocker && !fin ? ' blk' : '') + '" data-a="jump" data-k="' + x.k + '" data-tid="' + t.id + '" id="gr_' + x.k + '"><span class="gnm"><i>' + (i + 1) + '</i>' + x.name + '</span><span class="gbar" aria-hidden="true"><i style="width:' + pct + '%"></i></span><span class="gcnt">' + (x.none ? 'なし' : x.n + '/' + x.of) + '</span><span class="gst ' + x.st + '">' + STL[x.st] + '</span><span class="gsub"><span class="gcond">' + esc(x.cond) + '</span><span class="gmiss">' + esc(x.miss) + '</span></span></button>';
    };
    const loop = '<span class="gloop" title="先週の結果を振り返りに生かし、来週変える行動を今週の約束に入れます"><span>先週の約束の結果</span>' + CHEV(1) + '<span>教育担当の振り返り</span>' + CHEV(1) + '<span>今週の約束</span></span>';
    const bk = blk.length ? '<p class="gblk" id="gblk" role="status"><b>振り返りが残っています</b>' + blk.map((x) => '<span>' + x.name + '：' + esc(x.bmiss) + '</span>').join('') + '</p>' : '';
    const cur1 = !fin && g.nx[0], go1 = cur1 ? '<button type="button" class="btn sec sm gl2" data-a="jump" data-k="' + cur1.k + '" data-tid="' + t.id + '">' + cur1.name + 'へ</button>' : '';
    const gk = 'guide_all', gopen = S.ui.open[gk] ? ' open' : '';
    return '<section class="guide" id="guide"><div class="gline">' + pill + '<b class="gl1">' + esc(fin ? head : g.side) + '</b>' + go1 + '</div><details class="cmp gd" data-k="' + gk + '"' + gopen + '><summary>確認項目を見る' + DOWN + '</summary><p class="eguide" id="eguide">枠のある欄を押すとそのまま編集でき、外を押すと自動保存されます</p><p class="glab">今週の次の一手' + (REC ? '<button type="button" class="lnk recj" data-a="recJump">録音データ</button>' : '') + '</p><div class="hero" id="hero"><p class="hmeta">' + pill + owner + due + '</p><p class="htitle" id="htitle">' + esc(head) + '</p><p class="hnext">' + esc(next) + '</p><div class="hact">' + btn + '</div></div>'
      + '<div class="gchk" id="gchk"><p class="gch"><b>今週の確認項目</b><span class="mut sm">5項目中' + g.done + '項目完了　押すとその欄へ移ります</span>' + loop + '</p>' + g.st.map(row).join('') + bk + '</div></details></section>';
  }
  /** 書いた内容に合わせて、次の一手・確認リスト・確定の前の残り・左のカードだけを描き直す（入力中の欄はそのまま） */
  function refreshGuide() {
    if (view !== 'box' || tab !== 'now' || !vtid) return;
    const t = DS.trainee(vtid), w = S.ui.week; if (!t || endOf(t.id)) return;
    const mk = (html) => { const d = document.createElement('div'); d.innerHTML = html; return d; };
    const g = document.getElementById('guide'); if (g) g.replaceWith(mk(guideCard(t, w)).firstElementChild);
    const f = root.querySelector('.foot');
    if (f) { root.querySelector('#fblk')?.remove(); const nb = mk(footer(t, w)).querySelector('#fblk'); if (nb) f.before(nb); }
    const c = root.querySelector('.plist .pp[data-tid="' + t.id + '"]');
    if (c) { const g5 = guideOf(t, w); const bi = c.querySelector('.pbar5 i'); if (bi) bi.style.width = g5.done * 20 + '%'; const n5 = c.querySelector('.pn5'); if (n5) n5.textContent = g5.done + '/5'; const l3 = c.querySelector('.pl3'); if (l3) l3.textContent = g5.side; }
  }
  // 次の一手やカードを押している途中は描き直さない（押した場所が消えて押せなくなるのを防ぐ）
  let gHold = false;
  function schedGuide() { if (gHold) { setTimeout(schedGuide, 120); return; } refreshGuide(); }
  root.addEventListener('pointerdown', (e) => { if (e.target.closest && e.target.closest('#guide, #fblk, .plist, .foot')) { gHold = true; setTimeout(() => { gHold = false; }, 1500); } }, true);
  document.addEventListener('click', () => setTimeout(() => { gHold = false; }, 0));
  /** 押した項目の欄へ移り、閉じていれば開いて、最初の空欄に入る */
  function jumpTo(tid, k) {
    const t = DS.trainee(tid), w = S.ui.week; if (!t) return;
    const lt = light(tid, w), st = stepsOf(t, w).find((x) => x.k === k);
    if (tab !== 'now') nav('box', tid, 'now');
    S.ui.open = S.ui.open || {};
    if (k === 'num') { S.ui.numEdit = S.ui.numEdit || {}; S.ui.numEdit[tid] = true; }
    if (k === 'prom' && st && !st.done && !st.focus) { const id = newId('q'); S.prom[id] = { id, tid, wk: w, what: '', who: 'self', due: add(w, 4), at: TODAY, fresh: true }; st.focus = '[data-b="prom.' + id + '.what"]'; }
    save(); render();
    const secId = { num: 'numedp', last: 'lastsec', ana: 'anasec', prom: 'promsec', refl: 'reflsec', foot: 'foot' }[k];
    let tg = st && st.focus ? root.querySelector(st.focus) : null;
    if (k === 'ana' && lt && tg == null) tg = root.querySelector('[data-b="wk.' + tid + '|' + w + '.mtgMemo"]');
    if (k === 'foot') tg = root.querySelector('.foot [data-a="confirm"]');
    const sec = document.getElementById(secId) || (tg && tg.closest('section')) || tg;
    if (!tg && sec && k === 'num') tg = sec.querySelector('input[data-num]');
    if (!tg && sec) tg = sec.querySelector('[contenteditable], input:not([type="checkbox"]), textarea, select, button');
    const box = (k === 'num' ? document.getElementById('numedp') : null) || sec;
    const fl = (tg && tg.closest('.rr, .pr, .ar3, .nef, .issue, .mtg')) || box;
    if (fl) { fl.classList.remove('flash'); void fl.offsetWidth; fl.classList.add('flash'); }
    for (let d = (tg || box) && (tg || box).closest('details'); d; d = d.parentElement && d.parentElement.closest('details')) d.open = true;
    if (tg) { tg.classList.add('jfoc'); tg.addEventListener('blur', () => tg.classList.remove('jfoc'), { once: true }); }
    if (tg) { tg.scrollIntoView({ behavior: 'smooth', block: 'center' }); tg.focus({ preventScroll: true }); placeEnd(tg); }
    else if (box) box.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  /* ---------- 今週の面談 ---------- */
  /** 単独の獲得件数：獲得件数から上司サポートありを引いて出す。獲得件数か上司サポートありが無い以前のデータは、保存されている単独を使う */
  function soloOf(m) {
    m = m || {};
    if (num(m.wins) && num(m.assist)) return int(m.assist) <= int(m.wins) ? int(m.wins) - int(m.assist) : null;
    if (num(m.solo)) return int(m.solo);
    return null;
  }
  const assistOver = (m) => num(m.wins) && num(m.assist) && int(m.assist) > int(m.wins);
  /** 生産性の内訳：獲得日率（獲得できた日÷出勤）と、単独（獲得件数から上司サポートありを引いた件数）・上司サポートありの獲得件数と、それぞれの生産性 */
  function prodBreak(tid, w) {
    const m = met(tid, w) || {};
    const worked = num(m.wkWorked) ? int(m.wkWorked) : null; // 今週ベース：今週の出勤日数で割る
    const wd = num(m.winDays) ? int(m.winDays) : null;
    const solo = soloOf(m), as = num(m.assist) ? int(m.assist) : null, over = assistOver(m);
    const rate = wd != null && worked ? (wd / worked).toFixed(2) : null;
    const sp = solo != null && worked ? (solo / worked).toFixed(2) : null;
    const ap = as != null && worked ? (as / worked).toFixed(2) : null;
    const tot = num(m.wins) && num(m.assist) ? int(m.wins) : solo != null && as != null ? solo + as : null;
    const ratio = tot ? Math.round((solo / tot) * 100) : null;
    const dep = solo != null && as != null && (as > solo || (solo === 0 && as > 0));
    const na = (t) => `<span class="na">${t}</span>`;
    // 3行を4列の格子に並べ、数字・補足・単独率の始まりを縦に揃える
    const row = (k, v1, v2, v3) => `<p class="pbr"><span class="pbk">${k}</span><span class="pbv pb1">${v1}</span><span class="pb2">${v2 || ''}</span><span class="pb3">${v3 || ''}</span></p>`;
    return `<div class="pbrk"><p class="pbh"><span class="pbt">今週ベース</span>今週の出勤日数で割った数字${worked == null ? '' : `（今週の出勤 ${worked}日）`}</p><div class="pbg">${row('獲得日率（今週）', rate == null ? na('未入力') : `<b>${rate}</b>`, rate == null ? '' : `（${wd}日 / ${worked}日）`)}<div class="pbs">${row('単独', solo == null ? na(over ? '未算出（上司サポートが超過）' : '未入力') : `<b>${solo}件</b>`, solo != null && sp != null ? `単独生産性 <b>${sp}</b>` : '', solo != null && ratio != null ? `単独率 ${ratio}%` : '')}${row('上司サポートあり', as == null ? na('未入力') : `<b>${as}件</b>`, as != null && ap != null ? `サポートあり生産性 <b>${ap}</b>` : '', dep ? '<span class="dep">サポート依存に注意</span>' : '')}</div></div></div>`;
  }
  function numCards(t, w) {
    const x = nums(t.id, w), c = clsOf(t.id, w).c;
    const fcTxt = x.fc == null ? '<b class="big na">未算出</b>' : `<b class="big">${x.fc}</b>`;
    const tgTxt = x.tg == null ? '/ 目標 未入力' : `/ 目標 ${x.tg}件`;
    const gap = x.gap == null ? '<span class="na">差は出せません</span>' : `<b class="${x.gap < 0 ? 'red' : 'grn'}">${sgn(x.gap)}件</b>`;
    const ptxt = x.prod == null ? '<b class="big na">未入力</b>' : `<b class="big${x.std != null && x.prod >= x.std ? ' grn' : ''}">${x.prod.toFixed(2)}</b>`;
    const pdiff = x.prod == null ? '日報の生産性が未入力です' : x.std == null ? '月間目標と予定稼働日数がそろうと基準値が出ます' : x.prod >= x.std ? `基準を ${(x.prod - x.std).toFixed(2)} 上回っています` : `基準まであと ${(x.std - x.prod).toFixed(2)}`;
    const impH = endOf(t.id) ? '' : `<div class="numh"><h3>今週の数値</h3><button type="button" class="lnk numed" data-a="numEdit" data-tid="${t.id}" aria-expanded="${numEditOpen(t.id) ? 'true' : 'false'}">${numEditOpen(t.id) ? '編集を閉じる' : '数値を編集'}</button>${rec(t.id, w).imp ? `<span class="stamp">${esc(impText(t.id, w))}</span>${histOf(rec(t.id, w), 'imp', `imp_${t.id}_${w}`)}` : ''}</div>`;
    return `${impH}<div class="cards3">
<div class="nc"><h4>今月の着地予測</h4><div class="gw">${gauge(x, c)}<div>${fcTxt}<span class="unit">${tgTxt}</span><p class="sub">目標との差 ${gap}</p></div></div></div>
<div class="nc pnc"><h4>生産性（件数÷出勤）</h4><p>${ptxt}<span class="unit">基準 ${x.std == null ? '未算出' : x.std.toFixed(2)}</span></p>${prodBar(x)}<p class="sub">${pdiff}</p>${prodBreak(t.id, w)}</div>
<div class="nc"><h4>生産性の推移<span>直近4週</span></h4>${spark(t.id, w)}</div>
</div>${warnNote(t, w)}${numEditOpen(t.id) && !endOf(t.id) ? numEditor(t, w) : ''}`;
  }
  /** 数値を編集：今週の数値と月間累計を分けて、その場で直せる */
  const numEditOpen = (tid) => !!((S.ui.numEdit || {})[tid]);
  // [キー, 編集欄の見出し, 単位, 型, 履歴と注意で使う短い名前, 欄の下の短い説明]
  const NUMF = [
    ['wk', '今週の数値', [['wkWorked', '今週の出勤日数', '日', 'int', '今週の出勤日数', '1〜7日'], ['wins', '今週の獲得件数', '件', 'int', '獲得件数', '成約の合計（1日に2件以上も合算）'], ['assist', 'うち上司サポートあり', '件', 'int', '上司サポートあり', '獲得件数の内数'], ['winDays', '今週、契約できた日数', '日', 'int', '契約できた日数', '1件以上取れた日（同じ日に2件以上でも1日）']]],
    ['mo', '月間累計・目標', [['tg', '月間目標（件数）', '件', 'int', '月間目標'], ['planned', '予定稼働日数（月間）', '日', 'int', '予定稼働日数（月間）'], ['worked', '実稼働日数（月間）', '日', 'int', '実稼働日数（月間）'], ['cum', '今月の獲得件数', '件', 'int', '今月の獲得件数'], ['prod', '生産性', '', 'num', '生産性'], ['fc', '着地予測', '件', 'int', '着地予測'], ['face', '対面件数', '件', 'int', '対面件数'], ['inHome', '宅内商談件数', '件', 'int', '宅内商談件数']]],
  ];
  const NUML = Object.fromEntries(NUMF.flatMap(([, , fs]) => fs.map(([k, l, u, t, s]) => [k, [s || l, u, t, l]])));
  const NUMH = Object.fromEntries(NUMF.flatMap(([, , fs]) => fs.map((f) => [f[0], f[5] || ''])));
  function stBadge(k, m, tid) {
    if (!DERIVED.includes(k)) return '';
    return m.manual && m.manual[k] ? `<em class="neman">手動</em><button type="button" class="lnk neback" data-a="numauto" data-num="${k}" data-tid="${tid}">自動に戻す</button>` : '<em class="neauto">自動</em>';
  }
  function numEditor(t, w) {
    const m = metP(t.id, w) || {}, tg0 = tgOf(t.id, w);
    const inp = (k) => {
      const [, u, ty, l] = NUML[k], v = k === 'tg' ? tg0 : m[k];
      const val = num(v) ? (ty === 'num' ? (+v).toFixed(2) : String(int(v))) : '';
      const attr = k === 'tg' ? `data-tg="1" data-tid="${t.id}"` : `data-num="${k}" data-tid="${t.id}"`;
      const hint = k === 'planned' && m.plannedFrom ? `${md(m.plannedFrom)}の週から引き継ぎ` : k === 'tg' && num(tg0) && !num(DS.ownTarget(t.id, monthOf(w))) ? '全員共通の値' : NUMH[k];
      const ph = k === 'wkWorked' ? '1〜7日' : '未入力';
      return `<div class="nef" data-k="${k}"><span class="nel">${l}${k === 'tg' ? '' : stBadge(k, m, t.id)}</span><span class="nei"><input type="text" inputmode="${ty === 'num' ? 'decimal' : 'numeric'}" ${attr} data-t="${ty}" value="${esc(val)}" placeholder="${ph}" aria-label="${l}">${u ? `<i>${u}</i>` : ''}</span>${hint ? `<small class="nehs">${esc(hint)}</small>` : ''}</div>`;
    };
    const r = rec(t.id, w), L = (r.log || []).filter((e) => e.g === 'num');
    const wn = numWarn(t.id, w);
    return `<div class="numed-p" id="numedp"><div class="neh"><b>数値を編集</b><span class="mut sm">欄を直して外を押すと保存されます。件数と日数は整数、生産性は小数第2位まで</span>${L.length ? histOf(r, 'num', `num_${t.id}_${w}`) : ''}</div>
<p class="newarn" id="newarn" role="status"${wn ? '' : ' hidden'}>${wn ? `数字の確認：${esc(wn)}` : ''}</p>
<p class="nehint mut sm">今週の数値は今週1週間分だけを入れます。月の合計は下の月間累計・目標に入れます。上の数値を変えると下の関連数値も自動で変わります</p>
${NUMF.map(([g, title, fs]) => `<div class="nedg" data-g="${g}"><p class="negl">${title}</p><div class="nedc">${g === 'wk' ? calBlock(t, w, m) : ''}<div class="negs">${fs.map(([k]) => inp(k)).join('')}</div></div></div>${g === 'wk' ? `<p class="nauto" id="nauto_wk">${autoWkText(m)}</p>` : `<p class="nauto" id="nauto_mo">${autoMoText(m)}</p><p class="nauto mut sm nepl">予定稼働日数（月間）は月初に1回入れれば他の週にも引き継がれます</p>`}`).join('')}</div>`;
  }
  /* ---------- 今週の数値をカレンダーから選ぶ（ここからココ） ----------
   * 最初の日と最後の日を押すと、その間をまとめて選ぶ。選んだ日をもう1回押すと1日だけ外れる。
   * 選んだ日は週の数値の記録に workDays（出勤した日）・hitDays（契約できた日）の日付の並びで持ち、日数は今週の出勤日数・契約できた日数に入れる。
   * 日付の並びが無い以前の記録や試作データは、数字だけのまま開ける */
  const CALK = { work: ['workDays', 'wkWorked', '出勤した日', '今週の出勤日数'], hit: ['hitDays', 'winDays', '契約できた日', '今週、契約できた日数'] };
  const CAL = {}; // 最初の日だけ押した状態（tid|週|種類 から日付）。保存しない
  const weekDays = (w) => [0, 1, 2, 3, 4, 5, 6].map((i) => add(w, i));
  const calHas = (m, kind) => !!(m && Array.isArray(m[CALK[kind][0]]));
  const calSel = (m, kind, w) => (calHas(m, kind) ? weekDays(w).filter((x) => m[CALK[kind][0]].includes(x)) : []);
  /** 契約できた日の日別の件数。hitCounts が無い以前の記録は、選んだ日を各1件として扱う */
  const hitCnt = (m) => { const o = {}, hc = (m && m.hitCounts) || {}; ((m && Array.isArray(m.hitDays)) ? m.hitDays : []).forEach((d) => { const n = int(hc[d]); o[d] = n >= 1 ? n : 1; }); return o; };
  const hitSum = (c) => Object.values(c).reduce((a, n) => a + n, 0);
  const hitMulti = (c) => Object.values(c).some((n) => n >= 2);
  /** 選んだ日を「12/14(月)〜12/18(金)、12/20(日)」の形にまとめる */
  function runsText(sel) {
    const out = []; let s = null, p = null;
    const put = () => { if (s) out.push(s === p ? mdw(s) : mdw(s) + '〜' + mdw(p)); };
    sel.forEach((x) => { if (s && add(p, 1) === x) { p = x; return; } put(); s = p = x; });
    put();
    return out.join('、');
  }
  /** カレンダーの下の一言：最初の日を押したところ、選んだ日、欄の数字と食い違うときは手入力中 */
  function calNote(tid, w, kind, m, val) {
    const a = CAL[tid + '|' + w + '|' + kind];
    if (a) return ['pick', '開始 ' + mdw(a) + '。最後の日を押してください（同じ日をもう1回押すとその1日だけ選びます）'];
    const sel = calSel(m, kind, w), v = nOrNull(val), cnt = v == null ? null : int(v);
    if (sel.length && cnt === sel.length) { const hc = kind === 'hit' ? hitCnt(m) : {}; return ['ok', kind === 'hit' && hitMulti(hc) ? '選んだ日：' + sel.map((x) => mdw(x) + ' ' + hc[x] + '件').join('、') + '（' + sel.length + '日／計' + hitSum(hc) + '件）' : '選んだ日：' + runsText(sel) + '（' + sel.length + '日）']; }
    if (cnt == null && !sel.length) return ['none', 'まだ選んでいません'];
    if (cnt === 0 && !sel.length) return ['ok', '選んだ日：なし（0日）'];
    return ['man', '手入力中（カレンダーで選び直すと上書き）'];
  }
  function calBlock(t, w, m) {
    const ws = weekDays(w), wsel = calSel(m, 'work', w), hc = hitCnt(m);
    const row = (kind) => {
      const [, nk, title, target] = CALK[kind], sel = calSel(m, kind, w), a = CAL[t.id + '|' + w + '|' + kind], [nc, nt] = calNote(t.id, w, kind, m, m[nk]);
      const cell = (x) => {
        const on = sel.includes(x), st = a === x, nw = kind === 'hit' && wsel.length && !wsel.includes(x);
        const badge = kind === 'hit' && on ? '<em class="cdn">' + hc[x] + '件</em>' : '';
        return '<button type="button" class="cdy' + (on ? ' on' : '') + (st ? ' st' : '') + (nw ? ' nw' : '') + '" data-a="calDay" data-kind="' + kind + '" data-day="' + x + '" data-tid="' + t.id + '" aria-pressed="' + on + '" aria-label="' + mdw(x) + (kind === 'hit' && on ? '　' + hc[x] + '件' : '') + '"><span class="cdd"><b>' + (pd(x).getDate() === 1 ? md(x) : '<span class="cdmo">' + (pd(x).getMonth() + 1) + '/</span>' + pd(x).getDate()) + '</b><span>(' + wdOf(x) + ')</span></span>' + (st ? '<em class="cdg s">開始</em>' : '') + badge + '</button>';
      };
      const cnts = kind === 'hit' && sel.length ? '<div class="calc" role="group" aria-label="日別の件数">' + ws.map((x) => (sel.includes(x) ? '<label class="chc"><input type="text" inputmode="numeric" data-hc="' + x + '" data-hitc="' + x + '" data-tid="' + t.id + '" value="' + hc[x] + '" aria-label="' + mdw(x) + 'の件数"><i>件</i></label>' : '<span></span>')).join('') + '</div>' : '';
      const pre = kind === 'work' ? '<button type="button" class="lnk calpre" data-a="calPre" data-p="wd" data-kind="work" data-tid="' + t.id + '">月〜金</button>' : '';
      return '<div class="calr" data-kind="' + kind + '"><div class="calrh"><span class="calt"><i class="cdot ' + kind + '" aria-hidden="true"></i>' + title + '</span><span class="calto">' + target + 'に入ります</span><span class="calacts">' + pre + '<button type="button" class="lnk calpre" data-a="calPre" data-p="clr" data-kind="' + kind + '" data-tid="' + t.id + '"' + (sel.length || a ? '' : ' disabled') + '>選択を外す</button></span></div><div class="cald" role="group" aria-label="' + title + 'を選ぶ">' + ws.map(cell).join('') + '</div>' + cnts + '<p class="calst ' + nc + '" role="status">' + esc(nt) + '</p>' + (kind === 'hit' ? '<p class="calcn">契約できた日は押すたびに件数が増えます（1回で1件、2回で2件）。件数欄を直接直すか0にすると減らせます</p>' : '') + '</div>';
    };
    return '<div class="calp" id="calp"><div class="calh"><p><b>カレンダーから選ぶ</b><span>出勤した日は最初の日と最後の日を押すと、その間をまとめて選べます。選んだ日をもう1回押すと1日だけ外れます</span></p><span class="calleg" aria-label="色の意味"><span><i class="cdot work" aria-hidden="true"></i>出勤</span><span><i class="cdot hit" aria-hidden="true"></i>契約</span></span></div><div class="calgrid">' + row('work') + row('hit') + '</div></div>';
  }
  /** カレンダーで選んだ日を保存し、日数を欄に入れる（欄を直したときと同じ自動計算・編集履歴・注意が動く） */
  function calSet(tid, kind, sel, counts) {
    const w = S.ui.week, [fk, nk, title] = CALK[kind], key = tid + '|' + w, m = metP(tid, w) || {};
    const prev = calSel(m, kind, w), had = calHas(m, kind);
    delete CAL[tid + '|' + w + '|' + kind];
    const dtxt = sel.length ? runsText(sel) : '選択なし';
    S.master.metrics = S.master.metrics || {};
    const o = Object.assign({}, S.master.metrics[key] || {});
    o[fk] = sel.slice(); o.month = o.month || monthOf(w);
    const pc = kind === 'hit' ? hitCnt(m) : {}, hc = {};
    if (kind === 'hit') { sel.forEach((d) => { const n = counts && counts[d] != null ? int(counts[d]) : pc[d]; hc[d] = n >= 1 ? n : 1; }); o.hitCounts = hc; }
    S.master.metrics[key] = o;
    DS.useLocal(S.master);
    const inp = document.querySelector('#numedp input[data-num="' + nk + '"][data-tid="' + tid + '"]');
    const cnt = sel.length ? sel.length : null, cur = num(m[nk]) ? int(m[nk]) : null;
    let did = false;
    if (inp && cnt !== cur) { inp.value = cnt == null ? '' : String(cnt); saveNum(inp, null, 'カレンダーで' + dtxt); did = true; }
    // 1日に2件以上の日があるとき（またはあったとき）は、今週の獲得件数も日別の合計に合わせる
    if (kind === 'hit' && (hitMulti(hc) || hitMulti(pc))) {
      const wi = document.querySelector('#numedp input[data-num="wins"][data-tid="' + tid + '"]'), tot = hitSum(hc), cw = num(m.wins) ? int(m.wins) : null;
      if (wi && tot !== cw) { wi.value = sel.length ? String(tot) : ''; saveNum(wi, null, 'カレンダーの日別件数で' + dtxt); did = true; }
    }
    if (did) return;
    const same = had && prev.join() === sel.join() && (kind !== 'hit' || JSON.stringify(pc) === JSON.stringify(hc));
    if (!same) { const r = rec(tid, w, true); (r.log = r.log || []).push({ g: 'num', f: nk, name: ME, email: SES.email || '', ts: nowTs(), text: title + ' ' + (prev.length ? runsText(prev) : '選択なし') + 'から' + dtxt + '（カレンダー）' }); }
    touch(tid, w); save(); render();
    toast(title + 'を' + dtxt + 'にしました');
  }
  const nOrNull = (v) => { const x = Number(String(v ?? '').trim().replace(/[０-９．]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))); return String(v ?? '').trim() !== '' && isFinite(x) && x >= 0 ? x : null; };
  /** 今週ベースの自動計算：単独生産性・サポートあり生産性・獲得日率（今週の出勤日数で割る） */
  function autoWkText(v) {
    const wk = nOrNull(v.wkWorked), as = nOrNull(v.assist), wd = nOrNull(v.winDays), wins = nOrNull(v.wins);
    const o = { wins, assist: as, solo: nOrNull(v.solo) };
    const solo = soloOf(o), over = assistOver(o);
    const f = (n) => (n != null && wk ? (n / wk).toFixed(2) : '未算出');
    const soloT = over ? '未算出（上司サポートが超過）' : solo == null ? '未算出' : `${solo}件`;
    const it = (l, v) => `<span class="nap">${l} <b>${v}</b></span>`;
    return [`<span class="nap">自動計算（今週ベース）：</span>`, it('単独', soloT), it('単独生産性', over ? '未算出' : f(solo)), it('上司サポートあり', as == null ? '未算出' : `${int(as)}件`), it('サポートあり生産性', f(as)), it('獲得日率', f(wd))].join(' ');
  }
  /** 月間の生産性の目安：今月の獲得件数 ÷ 実稼働日数（月間）。保存されている生産性は書き換えない */
  function autoMoText(v) {
    const cum = nOrNull(v.cum), wk = nOrNull(v.worked);
    return cum != null && wk ? `<span class="nap">生産性の自動計算目安 <b>${(cum / wk).toFixed(2)}</b></span> <span class="nap">（今月の獲得件数 ÷ 実稼働日数（月間））</span>` : '<span class="nap">生産性の自動計算目安 未算出</span> <span class="nap">（今月の獲得件数 ÷ 実稼働日数（月間））</span>';
  }
  function refreshAuto() {
    const p = document.getElementById('numedp'); if (!p) return;
    const v = {}; p.querySelectorAll('input[data-num]').forEach((i) => { v[i.dataset.num] = i.value; });
    const a = document.getElementById('nauto_wk'), b = document.getElementById('nauto_mo');
    if (a) a.innerHTML = autoWkText(v); if (b) b.innerHTML = autoMoText(v);
    // 入れている途中の数字でも、食い違いをすぐ知らせる
    const any = p.querySelector('input[data-tid]'); if (!any) return;
    const tid = any.dataset.tid, live = Object.assign({}, metP(tid, S.ui.week) || {});
    Object.entries(v).forEach(([k, x]) => { live[k] = nOrNull(x); });
    // カレンダーの選び方と欄の数字が食い違えば、その場で「手入力中」と知らせる
    const m0 = metP(tid, S.ui.week) || {};
    p.querySelectorAll('.calr').forEach((c) => { const kd = c.dataset.kind, s = c.querySelector('.calst'), [nc, nt] = calNote(tid, S.ui.week, kd, m0, v[CALK[kd][1]]); if (s) { s.className = 'calst ' + nc; s.textContent = nt; } });
    showWarn(tid, S.ui.week, live);
  }
  // 月間目標と基準の一覧：保存で描き直したあとも、次に選んだ欄へ移る
  let TLN = null;
  const tlNext = (i) => { TLN = i && i.matches && i.matches('.tl input') ? { at: Date.now(), l: i.getAttribute('aria-label') } : null; };
  root.addEventListener('pointerdown', (e) => tlNext(e.target), true);
  root.addEventListener('keydown', (e) => { if (e.key !== 'Tab' || !e.target.matches('.tl input')) return; const xs = [...root.querySelectorAll('.tl input')]; tlNext(xs[xs.indexOf(e.target) + (e.shiftKey ? -1 : 1)]); }, true);
  function tlFocus() { const t = TLN; TLN = null; if (!t || Date.now() - t.at > 1500) return; const i = [...root.querySelectorAll('.tl input')].find((x) => x.getAttribute('aria-label') === t.l); if (i && i !== document.activeElement) i.focus({ preventScroll: true }); }
  let numDown = null; // 押した先が数値の欄なら、保存で描き直したあとにその欄へ移る
  root.addEventListener('pointerdown', (e) => { const n = e.target.closest && e.target.closest('input[data-num]'); numDown = n ? { el: n, at: Date.now() } : null; }, true);
  const DERIVED = ['cum', 'worked', 'prod', 'fc'];
  const isMan = (o, k) => !!(o.manual && o.manual[k]);
  /** 自動で連動する欄の、今の上の数値から出した値。出せないときは undefined */
  function autoVal(k, o) {
    if (k === 'cum') return num(o.wins) ? Math.max(int(o.wins), num(o.cum) ? int(o.cum) : 0) : undefined;
    if (k === 'worked') return num(o.wkWorked) ? Math.max(int(o.wkWorked), num(o.worked) ? int(o.worked) : 0) : undefined;
    if (k === 'prod') return num(o.cum) && num(o.worked) && o.worked > 0 ? Math.round((int(o.cum) / int(o.worked)) * 100) / 100 : undefined;
    if (k === 'fc') return num(o.prod) && num(o.planned) ? Math.round(o.prod * int(o.planned)) : undefined;
    return undefined;
  }
  const sameVal = (a, b) => (a == null && b == null) || (a != null && b != null && Math.abs(a - b) < 0.0001);
  /** 変わった欄の先にある自動の欄を、順に計算し直す。手動にした欄は書き換えない */
  function cascade(o, before, start, ch) {
    const put = (k, v) => {
      if (v === undefined || v == null || isMan(o, k)) return false;
      const prev = num(o[k]) ? o[k] : null;
      if (sameVal(prev, v)) return false;
      o[k] = v; ch.push(k); return true;
    };
    const redoCum = (winsChanged) => {
      if (isMan(o, 'cum') || !num(o.wins)) return;
      const nw = int(o.wins), pc = num(before.cum) ? int(before.cum) : null, pw = num(before.wins) ? int(before.wins) : null;
      if (pc == null) { put('cum', nw); return; }
      if (!winsChanged) { if (pc < nw) put('cum', nw); return; }
      const d = pw == null ? nw : nw - pw;
      put('cum', Math.max(nw, Math.max(0, pc + d)));
    };
    const redoWorked = (prevWk) => {
      if (isMan(o, 'worked') || !num(o.wkWorked)) return;
      const nw = int(o.wkWorked), pw = num(before.worked) ? int(before.worked) : null;
      if (pw == null) { put('worked', nw); return; }
      const d = prevWk == null ? nw : nw - int(prevWk);
      put('worked', Math.max(nw, Math.max(0, pw + d)));
    };
    if (start === 'wins') {
      redoCum(true);
    } else if (start === 'wkWorked') {
      redoWorked(num(before.wkWorked) ? before.wkWorked : null);
    }
    if (ch.includes('cum') || ch.includes('worked') || start === 'cum' || start === 'worked') put('prod', autoVal('prod', o));
    if (ch.includes('prod') || start === 'prod' || start === 'planned') put('fc', autoVal('fc', o));
  }
  const fmtOf = (k, x) => { const [, u, ty] = NUML[k]; return x == null ? '未入力' : ty === 'num' ? (+x).toFixed(2) : `${int(x)}${u}`; };
  function logAuto(tid, w, o, before, ch, mark) {
    if (!ch.length) return;
    const r = rec(tid, w, true), ts = nowTs();
    ch.forEach((k) => (r.log = r.log || []).push({ g: 'num', f: k, name: ME, email: SES.email || '', ts, text: `${NUML[k][0]} ${fmtOf(k, num(before[k]) ? before[k] : null)}から${fmtOf(k, num(o[k]) ? o[k] : null)}（${mark}）` }));
  }
  const autoSummary = (o, ch) => (ch.length ? `（自動反映：${ch.map((k) => `${NUML[k][0]}${fmtOf(k, o[k])}`).join('、')}）` : '');
  function showWarn(tid, w, m) {
    const wa = document.getElementById('newarn'); if (!wa) return;
    const warn = m ? numWarnOf(m) : numWarn(tid, w), was = !wa.hidden;
    wa.hidden = !warn; wa.textContent = warn ? `数字の確認：${warn}` : '';
    // 入れている欄が見えたまま注意も見えるように、注意が画面の上に隠れていれば少しだけ動かす
    if (warn && !was) {
      const r = wa.getBoundingClientRect(), a = document.activeElement, ar = a && a.getBoundingClientRect ? a.getBoundingClientRect() : null;
      if (r.top < 0 && (!ar || ar.bottom - r.top + 8 <= innerHeight)) window.scrollBy(0, r.top - 8);
      else if (ar && ar.bottom > innerHeight && r.top - (ar.bottom - innerHeight + 8) >= 0) window.scrollBy(0, ar.bottom - innerHeight + 8);
    }
  }
  /** 予定稼働日数は月に1つの値。直した週より後の、同じ月の週にもそろえる。空にしたときは、その月のどの週も空にする */
  function plannedMonth(tid, w, v) {
    WEEKS.filter((x) => x !== w && monthOf(x) === monthOf(w) && (v == null || x > w)).forEach((x) => {
      const m = met(tid, x); if (!m || !num(m.planned)) return;
      const o = Object.assign({}, m, { planned: v });
      if (!isMan(o, 'fc')) o.fc = v != null && num(o.prod) ? Math.round(o.prod * int(v)) : null;
      S.master.metrics[`${tid}|${x}`] = o;
    });
  }
  function saveNum(el, next, via) {
    const k = el.dataset.num, tid = el.dataset.tid, w = S.ui.week, [l, u, ty] = NUML[k];
    const raw = String(el.value).trim().replace(/[０-９．]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
    let v;
    if (raw === '') v = null;
    else {
      const n = Number(raw);
      if (!isFinite(n) || n < 0 || (ty === 'int' && !Number.isInteger(n))) { el.classList.add('bad'); toast(ty === 'int' ? `${l}は整数で入れてください（例：3）` : `${l}は0以上の数で入れてください（例：0.45）`); return; }
      if (n > LIM.num) { el.classList.add('bad'); toast(`${l}は${LIM.num}以下で入れてください`); return; }
      if (k === 'planned' && (n < 1 || n > 31)) { el.classList.add('bad'); toast('予定稼働日数（月間）は1から31までの整数で入れてください'); return; }
      v = ty === 'num' ? Math.round(n * 100) / 100 : n;
    }
    el.classList.remove('bad');
    const m = metP(tid, w) || {}, prev = num(m[k]) ? m[k] : null;
    const key = `${tid}|${w}`;
    const wasMan = !!(S.master.metrics && S.master.metrics[key] && S.master.metrics[key].manual && S.master.metrics[key].manual[k]);
    const unchanged = (prev == null && v == null) || (prev != null && v != null && Math.abs(prev - v) < 0.0001);
    if (unchanged && !(DERIVED.includes(k) && v == null && wasMan)) return;
    const before = Object.assign({}, m);
    S.master.metrics = S.master.metrics || {};
    const o = Object.assign({}, m, S.master.metrics[key] || {});
    o.manual = Object.assign({}, o.manual || {});
    if (!unchanged) { if (v == null) o[k] = null; else o[k] = v; }
    if (DERIVED.includes(k)) { if (v == null) delete o.manual[k]; else if (!unchanged) o.manual[k] = true; }
    const ch = [];
    if (!unchanged) cascade(o, before, k, ch);
    if (k === 'planned' && !unchanged) {
      if (v == null && !isMan(o, 'fc') && num(o.fc)) { o.fc = null; ch.push('fc'); }
      plannedMonth(tid, w, v);
    }
    if (!Object.keys(o.manual).length) delete o.manual;
    o.month = o.month || monthOf(w);
    delete o.plannedFrom;
    S.master.metrics[key] = o;
    DS.useLocal(S.master);
    const r = rec(tid, w, true);
    if (!unchanged) (r.log = r.log || []).push({ g: 'num', f: k, name: ME, email: SES.email || '', ts: nowTs(), text: `${l} ${fmtOf(k, prev)}から${fmtOf(k, v)}${via ? `（${via}）` : ''}` });
    logAuto(tid, w, o, before, ch, '自動反映');
    r.at = TODAY;
    touch(tid, w); save();
    const nx0 = next && next.matches && next.matches('input[data-num]') ? next : numDown && Date.now() - numDown.at < 1500 ? numDown.el : null;
    const keep = nx0 && nx0.matches('input[data-num]') ? nx0.dataset.num : null;
    numDown = null;
    render();
    if (keep) { const nx = document.querySelector(`#numedp input[data-num="${keep}"]`); if (nx) nx.focus(); }
    toast(unchanged ? `${l}を自動に戻しました${autoSummary(o, ch)}` : `${l}を${fmtOf(k, v)}にしました${via ? `（${via}）` : ''}${autoSummary(o, ch)}`);
    showWarn(tid, w);
  }
  /** 月間目標を画面で直した印。印がある間は MV日報の計画で上書きしない。空にすると印を外し、MV日報の計画に戻す */
  function markTg(key, v) {
    const T = (S.master.targetManual = S.master.targetManual || {});
    if (v == null) delete T[key]; else T[key] = true;
  }
  /** 数値を編集の月間目標：その人のその月の月間目標を直す。空にすると全員共通の値を使う */
  function saveTg(el) {
    const tid = el.dataset.tid, w = S.ui.week, mo = monthOf(w), key = `${tid}|${mo}`;
    const raw = String(el.value).trim().replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
    const n = raw === '' ? null : Number(raw);
    if (n != null && (!Number.isInteger(n) || n < 0 || n > LIM.num)) { el.classList.add('bad'); toast('月間目標は整数で入れてください（例：15）'); return; }
    el.classList.remove('bad');
    const p0 = tgOf(tid, w), prev = num(p0) ? int(p0) : null;
    if (n === prev && (n != null || !num(DS.ownTarget(tid, mo)))) return;
    S.master.targets[key] = n; markTg(key, n);
    DS.useLocal(S.master);
    const now = tgOf(tid, w), nv = num(now) ? int(now) : null;
    const f = (x) => (x == null ? '未入力' : `${x}件`);
    const r = rec(tid, w, true);
    (r.log = r.log || []).push({ g: 'num', f: 'tg', name: ME, email: SES.email || '', ts: nowTs(), text: `月間目標 ${f(prev)}から${f(nv)}${n == null && nv != null ? '（全員共通の値）' : ''}` });
    addLog(tid, `${mLabel(mo)}の月間目標を${f(nv)}に変更`);
    touch(tid, w); save(); render();
    toast(`月間目標を${f(nv)}にしました`);
  }
  /** 手動にした欄を自動に戻し、今の上の数値から計算し直す（その先の自動の欄も続けて直す） */
  function numAuto(el) {
    const k = el.dataset.num, tid = el.dataset.tid, w = S.ui.week, l = NUML[k][0];
    const key = `${tid}|${w}`, m = metP(tid, w) || {}, before = Object.assign({}, m);
    S.master.metrics = S.master.metrics || {};
    const o = Object.assign({}, m, S.master.metrics[key] || {});
    o.manual = Object.assign({}, o.manual || {});
    delete o.manual[k];
    const ch = [];
    const put = (f) => { const v = autoVal(f, o); if (v === undefined || isMan(o, f) || sameVal(num(o[f]) ? o[f] : null, v)) return false; o[f] = v; ch.push(f); return true; };
    put(k);
    if (k === 'wins' && !isMan(o, 'cum') && num(o.wins) && (!num(o.cum) || int(o.cum) < int(o.wins))) { o.cum = int(o.wins); ch.push('cum'); }
    if (['wins', 'cum', 'worked'].includes(k) && (k !== 'wins' || ch.includes('cum'))) put('prod');
    if (k === 'prod' || ch.includes('prod')) put('fc');
    if (!Object.keys(o.manual).length) delete o.manual;
    o.month = o.month || monthOf(w);
    delete o.plannedFrom;
    S.master.metrics[key] = o;
    DS.useLocal(S.master);
    const r = rec(tid, w, true);
    (r.log = r.log || []).push({ g: 'num', f: k, name: ME, email: SES.email || '', ts: nowTs(), text: `${l}を自動に戻しました` });
    logAuto(tid, w, o, before, ch, '自動に戻す');
    r.at = TODAY;
    touch(tid, w); save(); render();
    toast(`${l}を自動に戻しました${ch.length ? `（${ch.map((x) => `${NUML[x][0]}${fmtOf(x, o[x])}`).join('、')}）` : ''}`);
    showWarn(tid, w);
  }
  /** 数字の食い違いや、ありえない値を知らせる（保存は止めない）。編集欄を開いているときは編集欄の下、閉じているときは数字のカードの下に出す */
  function numWarn(tid, w) { return numWarnOf(metP(tid, w) || {}); }
  function numWarnOf(m) {
    const out = [];
    const I = (k) => int(m[k]);
    if (num(m.wkWorked) && I('wkWorked') > 7) out.push(`今週の出勤日数${I('wkWorked')}日が7日を超えています（月の合計は予定稼働日数（月間）か実稼働日数（月間）に入れます）`);
    if (num(m.worked) && num(m.planned) && I('worked') > I('planned')) out.push(`実稼働日数（月間）${I('worked')}日が、予定稼働日数（月間）${I('planned')}日を超えています`);
    if (num(m.assist) && num(m.wins) && I('assist') > I('wins')) out.push(`上司サポートあり${I('assist')}件が、獲得件数${I('wins')}件を超えています`);
    if (num(m.winDays) && num(m.wkWorked) && I('winDays') > I('wkWorked')) out.push(`契約できた日数${I('winDays')}日が、今週の出勤日数${I('wkWorked')}日を超えています`);
    if (num(m.winDays) && num(m.wins) && I('winDays') > I('wins')) out.push(`契約できた日数${I('winDays')}日が、獲得件数${I('wins')}件を超えています`);
    if (num(m.cum) && num(m.wins) && I('cum') < I('wins')) out.push(`今月の獲得件数${I('cum')}件が、今週の獲得件数${I('wins')}件を下回っています`);
    if (num(m.worked) && num(m.wkWorked) && I('worked') < I('wkWorked')) out.push(`実稼働日数（月間）${I('worked')}日が、今週の出勤日数${I('wkWorked')}日を下回っています`);
    if (Array.isArray(m.hitDays) && Array.isArray(m.workDays) && m.workDays.length) { const off = m.hitDays.filter((x) => !m.workDays.includes(x)).sort(); if (off.length) out.push(`契約できた日（${off.map(mdw).join('、')}）が、出勤した日に入っていません`); }
    if (num(m.inHome) && num(m.face) && I('inHome') > I('face')) out.push(`宅内商談件数${I('inHome')}件が、対面件数${I('face')}件を超えています`);
    return out.join('。');
  }
  function warnNote(t, w) {
    if (numEditOpen(t.id) && !endOf(t.id)) return '';
    const warn = numWarn(t.id, w);
    return warn ? `<p class="numnote" id="numnote">数字の確認：${esc(warn)}</p>` : '';
  }
  function monthNums(t, w) {
    const m = metP(t.id, w), tg0 = tgOf(t.id, w), tg = num(tg0) ? int(tg0) : null;
    const asof = m && m.asOf ? `${md(m.asOf)}までの日報から` : '';
    const v = (k) => (m && num(m[k]) ? int(m[k]) : null); // 件数・日数は整数で出す
    const cell = (l, val, u, s) => `<div class="mc"><h4>${l}</h4><p>${val == null ? '<b class="na">未入力</b>' : `<b>${val}</b><span class="unit">${u}</span>`}</p>${s ? `<p class="sub">${s}</p>` : ''}</div>`;
    return `<section class="sec"><div class="sh"><h3>今月の数字</h3><span class="mut sm">${mLabel(monthOf(w))}の月間目標 ${num(tg) ? tg + '件' : '未入力'}</span></div>
<div class="mnum">${cell('今月の獲得件数', v('cum'), '件', `月間累計<br><span class="nw">${asof}</span>`)}${cell('実稼働日数（月間）', v('worked'), '日', '月間累計')}${cell('予定稼働日数（月間）', v('planned'), '日', '月間累計')}${cell('対面件数', v('face'), '件', '月間累計')}${cell('宅内商談件数', v('inHome'), '件', '月間累計')}</div></section>`;
  }
  /** 先週の約束1件：実行状況（未着手／一部実行／実行済）と効果検証を、アイコンと言葉で出す */
  const dateOpts = (w, cur) => { const o = [['', '未設定']]; for (let i = 0; i < 21; i++) { const d = add(w, i); o.push([d, ymd(d)]); } if (cur && !o.some((x) => x[0] === cur)) o.splice(1, 0, [cur, ymd(cur)]); return o; };
  const dl = (label, body, cls) => `<div class="dl ${cls || ''}"><span class="dk">${label}</span>${body}</div>`;
  const roTxt = (v) => (v ? '<span class="ptx">' + esc(v) + '</span>' : '<span class="mut">未記入</span>');
  /** 削除ボタン：管理者（片桐側）だけに出す。持ち越しの約束は、管理者以外には削除できないことを小さく出す */
  function delBtn(p, editable) {
    if (!editable || SES.owner) return '';
    return p.carry ? '<span class="mut sm delno">削除は管理者のみ</span>' : '';
  }
  /* 約束の削除：行ごとの削除ボタンは置かず、管理者だけ控えめなチェックを出し、選んだ分をまとめて確かめてから消す */
  const PSEL = new Set();
  const pck = (p, editable) => (editable && SES.owner ? '<label class="pck" title="選んで削除する"><input type="checkbox" data-a="pSel" data-id="' + p.id + '"' + (PSEL.has(p.id) ? ' checked' : '') + ' aria-label="この約束を選ぶ"></label>' : '');
  function selBar(ps, sec) {
    if (!SES.owner) return '';
    const sel = ps.filter((p) => PSEL.has(p.id));
    return sel.length ? '<div class="selbar" id="selbar_' + sec + '" role="group" aria-label="選んだ約束"><span>' + sel.length + '件を選択中</span><button type="button" class="btn danger sm" data-a="pDelSel" data-sec="' + sec + '">選択した' + sel.length + '件を削除</button><button type="button" class="lnk" data-a="pClr" data-sec="' + sec + '">選択を外す</button></div>' : '';
  }
  function resRow(p, o = {}) {
    const r = resOf(p), c = carryOf(p), ro = o.ro;
    const editing = !ro && (!r || S.ui.chg[p.id]);
    const segs = OX.map(([k, l]) => { const on = r && (r.v === k || (k === 'no' && r.v === 'partial')); return `<button type="button" data-a="res" data-id="${p.id}" data-v="${k}"${on ? ' class="on" aria-pressed="true"' : ' aria-pressed="false"'}>${l}</button>`; }).join('');
    let line;
    if (o.verify) {
      line = `<span class="mut sm">${md(p.wk)}の週の約束</span><b class="rw ${r.v}">${EXEC[r.v]}</b>${r.note ? `<span class="note">${esc(r.note)}</span>` : ''}`;
    } else if (editing) {
      line = `<div class="rseg" id="seg_${p.id}" role="group" aria-label="実行状況を選ぶ">${segs}</div>${r ? ce(`pres.${p.id}.note`, '事実を一言（例：9件中8件でメモあり）', { tag: 'span', cls: 'note', single: 1, label: '結果の一言' }) : '<span class="mut sm">実行状況を選んでください</span>'}`;
    } else if (r) {
      line = `${ro ? `<b class="rw ${r.v}">${EXEC[r.v]}</b>` : `<button type="button" class="rw ${r.v}" data-a="chg" data-id="${p.id}" title="押すと実行状況を選び直せます">${EXEC[r.v]}</button>`}${ro ? `<span class="note">${esc(r.note || '')}</span>` : ce(`pres.${p.id}.note`, '事実を一言', { tag: 'span', cls: 'note', single: 1, label: '結果の一言' })}${c && !o.noCarry ? `<span class="tag">${ro ? '翌週へ持ち越し' : '今週に持ち越し'}</span>` : ''}`;
    } else line = '<b class="rw none">未入力</b>';
    if (r && r.v === 'partial' && !o.verify) line += '<span class="ptag">一部のみ</span>';
    // 2軸目と書き添え（管理者の画面だけ）
    let more = '';
    if (r && !o.simple) {
      if (r.v !== 'done' && !o.verify) more += ro ? dl('できなかった理由', roTxt(r.why)) + dl('翌週のアクション', roTxt(r.next)) : dl('できなかった理由', ce(`pres.${p.id}.why`, 'なぜできなかったか', { tag: 'span', single: 1, label: 'できなかった理由' })) + dl('翌週のアクション', ce(`pres.${p.id}.next`, 'いつ、どうやり直すか', { tag: 'span', single: 1, label: '翌週のアクション' }));
      const e = evOf(p);
      if (e) {
        const evSeg = `<div class="rseg sm ev" id="ev_${p.id}" role="group" aria-label="効果検証を選ぶ">${Object.entries(EV).map(([k, l]) => `<button type="button" data-a="ev" data-id="${p.id}" data-v="${k}"${e === k ? ' class="on" aria-pressed="true"' : ' aria-pressed="false"'}>${l}</button>`).join('')}</div>`;
        const evWord = ro ? `<b class="evw ${e}">${EV[e]}</b>` : `<button type="button" class="evw ${e}" data-a="chgEv" data-id="${p.id}" title="押すと効果検証を選び直せます">${EV[e]}</button>`;
        more += dl('効果検証', !ro && S.ui.chgEv && S.ui.chgEv[p.id] ? evSeg : evWord, 'evl');
        if (e === 'none') more += ro ? dl('仮説の見直しと次の施策', roTxt(r.hyp)) : dl('仮説の見直しと次の施策', ce(`pres.${p.id}.hyp`, 'なぜ効かなかったか、次に何を試すか', { tag: 'span', single: 1, label: '仮説の見直しと次の施策' }));
        if (e === 'hold') more += ro ? dl('次回確認日', r.chk ? ymd(r.chk) : '<span class="mut">未設定</span>') : dl('次回確認日', plainSel(`pres.${p.id}.chk`, dateOpts(add(p.wk, 7), r.chk), { label: '次回確認日', cls: 'auto' }));
      }
    }
    if (ro && !o.simple && (p.cond || p.vdate || p.crit)) more += dl('完了条件', roTxt(p.cond)) + dl('効果の確認日', p.vdate ? ymd(p.vdate) : '<span class="mut">未設定</span>') + dl('判断基準', roTxt(p.crit));
    const waitTag = r && evOf(p) === 'wait' && !o.simple ? '<span class="wt">検証待ち</span>' : '';
    const whatEd = !ro && !o.verify;
    const whatHtml = whatEd ? ce(`prom.${p.id}.what`, '約束の文', { tag: 'span', cls: 'wt2', label: '約束の文' }) : esc(p.what);
    return `<div class="rr${o.verify ? ' vr' : ''}${PSEL.has(p.id) ? ' sel' : ''}" id="r_${p.id}" data-pid="${p.id}">${ICON[r ? r.v : 'none']}<div class="rt"><p class="what">${pck(p, !ro && !o.verify)}${whatHtml}${waitTag}${carryTag(p)}</p>${delBtn(p, !ro && !o.verify)}<div class="rl">${line}</div>${more ? `<div class="rmore">${more}</div>` : ''}</div><div class="rwho"><span>${esc(whoLabel(p.who, p.tid))}</span><span>${dueText(p.due)}</span></div></div>`;
  }
  function lastSec(t, w, o = {}) {
    const pw = add(w, -7), ps = promsOf(t.id, pw), c = counts(ps);
    const od = ps.filter(overdue).length;
    const cnt = ps.length ? `<span class="cnt">○ ${c.done}　× ${c.partial + c.no}${c.none ? `　<b>未入力 ${c.none}</b>` : ''}</span>${od && !o.light ? `<span class="od">期限を過ぎて未入力 ${od}件</span>` : ''}` : '';
    const body = ps.length ? ps.map((p) => resRow(p)).join('') : '<p class="empty-note">前週の約束はありません。</p>';
    const vl = verifyList(t.id, w);
    const vsec = vl.length ? `<div class="vsec"><p class="vh">効果の検証が残っている約束<span class="mut sm">${vl.length}件　実行したあと、効果をまだ確かめていない約束です</span></p>${vl.map((p) => resRow(p, { verify: 1 })).join('')}</div>` : '';
    const lg = `<p class="lguide" id="lguide">先週の面談で決めた約束が自動で並びます。○か×を選び、×のときは理由と翌週のアクションを残すと、○になるまで毎週ずっと自動で繰り越されます。削除は管理者（片桐側）のみできます。</p>`;
    return `<section class="sec" id="lastsec">${o.noHead ? '' : `<div class="sh"><h3>先週の約束<span>${md(pw)}の週に決めた約束　○・×で判定</span>${o.opt || ''}</h3>${cnt}</div>`}${selBar(ps, 'last')}${o.cmp ? '<div class="lbox">' : ''}<div class="rlist">${body}</div>${vsec}${o.cmp ? '</div>' : ''}${o.cmp ? cmp('lastg', t.id, 'この欄の使い方', '', lg) : lg}</section>`;
  }
  /* ---------- 記入者と編集履歴 ----------
   * 課題・解決策・MTGメモ・共有事項・振り返りは週の記録（wk）に、約束は約束（prom）に、
   * meta（最新の記入者と日時）と log（編集ごとの記入者・日時・項目・内容）を持つ。appState/main で全員が共有する。 */
  const PROMF = { what: '何を', who: '誰が', due: 'いつまで', cond: '完了条件', vdate: '効果の確認日', crit: '判断基準' };
  const STF = { quiet: '今週の状態', nx: '来週の重点' };
  const flabel = (g, f) => { if (g === 'imp') return (IMPL[f] || [f])[0]; if (g === 'st') return STF[f] || f; if (g === 'share') return '共有事項'; if (g === 'mtg') return 'MTGメモ'; const L = g === 'pre' ? PRE : g === 'refl' ? REFL : null; const x = L && L.find((y) => y[0] === f); return x ? x[1] : g === 'prom' ? PROMF[f] || f : f; };
  const GNAME = { pre: '教育担当者から見た課題・解決策', mtg: 'MTGメモ', refl: '教育担当者の振り返り', prom: '約束', st: '今週の状態', share: '共有事項' };
  const TRACKED = /^(wk\.\w+\|[\d-]+\.((pre|refl)\.\w+|share|mtgMemo)|prom\.\w+\.(what|who|due|cond|vdate|crit))$/;
  function trackOf(path) {
    let m = path.match(/^wk\.(\w+)\|([\d-]+)\.(pre|refl)\.(\w+)$/);
    if (m) return { own: rec(m[1], m[2], true), g: m[3], f: m[4], key: `${m[3]}_${m[1]}_${m[2]}` };
    m = path.match(/^wk\.(\w+)\|([\d-]+)\.mtgMemo$/);
    if (m) return { own: rec(m[1], m[2], true), g: 'mtg', f: 'mtgMemo', key: `mtg_${m[1]}_${m[2]}` };
    m = path.match(/^wk\.(\w+)\|([\d-]+)\.share$/);
    if (m) return { own: rec(m[1], m[2], true), g: 'share', f: 'share', key: `share_${m[1]}_${m[2]}` };
    m = path.match(/^prom\.(\w+)\.(what|who|due|cond|vdate|crit)$/);
    if (m && S.prom[m[1]]) return { own: S.prom[m[1]], g: 'prom', f: m[2], key: `prom_${m[1]}` };
    return null;
  }
  function valText(tr, v) {
    if (tr.g !== 'prom') return String(v ?? '');
    if (tr.f === 'who') return whoLabel(v, tr.own.tid);
    if (tr.f === 'due') return v ? dueText(v) : '期限なし';
    if (tr.f === 'vdate') return v ? ymd(v) : '未設定';
    return String(v ?? '');
  }
  /** 欄を書き終えたとき（欄を離れた・選び直した）に、記入者と日時を更新し、編集履歴に1件足す。前の内容は消さない */
  function commitEdit(path, prev) {
    const tr = trackOf(path); if (!tr) return false;
    const cur = getP(path);
    if (String(cur ?? '') === String(prev ?? '')) return false;
    const o = tr.own, ts = nowTs(), log = (o.log = o.log || []);
    if (String(prev ?? '').trim() && !log.some((e) => e.g === tr.g && e.f === tr.f)) {
      // その項目の最初の内容：同じまとまりの最初の記入者（なければ最新の記入者）が書いたものとして残す
      const m = log.find((e) => e.g === tr.g) || (o.meta || {})[tr.g] || {};
      log.push({ g: tr.g, f: tr.f, name: m.name || '以前の記入', ts: m.ts || '', text: valText(tr, prev) });
    }
    log.push({ g: tr.g, f: tr.f, name: ME, email: SES.email || '', ts, text: valText(tr, cur) });
    o.meta = Object.assign(o.meta || {}, { [tr.g]: { name: ME, email: SES.email || '', ts } });
    const st = document.getElementById(`st_${keyId(tr.key)}`); if (st) st.outerHTML = stampOf(o, tr.g, tr.key);
    const hw = document.getElementById(`hw_${keyId(tr.key)}`); if (hw) hw.outerHTML = histOf(o, tr.g, tr.key);
    return true;
  }
  const keyId = (k) => k.replace(/[^\w]/g, '_');
  /** 記入者と日時を薄く出す（例：記入：原 12/20 15:32） */
  const stampOf = (own, g, key) => { const m = own && own.meta && own.meta[g]; return `<span class="stamp" id="st_${keyId(key)}">${m && m.name ? `記入：${esc(m.name)}${m.ts ? ' ' + fmtTs(m.ts) : ''}` : ''}</span>`; };
  /** 編集履歴（N件）を押すと、記入者・日時・項目・内容を時系列で出す */
  function histOf(own, g, key) {
    const L = ((own && own.log) || []).filter((e) => e.g === g), k = `h_${keyId(key)}`;
    return `<div class="hw" id="hw_${keyId(key)}">${L.length ? `<details class="hist" data-k="${k}"${S.ui.open[k] ? ' open' : ''}><summary>編集履歴（${L.length}件）</summary><ol>${L.map((e) => `<li><p class="hm"><b>${esc(e.name || '以前の記入')}</b><span>${e.ts ? fmtTs(e.ts) : '日付なし'}</span><span>${esc(flabel(g, e.f))}</span></p><p class="ht">${esc(e.text) || '<span class="mut">（空欄）</span>'}</p></li>`).join('')}</ol></details>` : ''}</div>`;
  }

  /** 今週の分析：教育担当者から見た課題・解決策（教育担当の案）と、MTGメモ（面談中の気づき・良い発見・話し合ったこと）を並べる。
   *  一般論（頑張る・強化する・意識を高める）では埋まらないよう、事実・原因・根拠・誰がいつ直すか・合格ラインを書かせる */
  const PRE = [
    ['gap', '何が起きていて、何ができていないか（事実）', '感想や評価ではなく見た事実を書く。例：商談12件中9件が冒頭2分で断られ、ヒアリングに入れていない'],
    ['cause', 'なぜできていないのか（本当の原因）', '「意識が低い」「慣れ不足」はNG。詰まっている根本原因を書く。例：相手の困りごとを聞く前に商品説明から入っている'],
    ['evid', 'その根拠（数字・録音・同行で見たこと）', '推測だけで書かない。確認した数字・同行・録音で見た場面を書く。未確認ならいつ何で確認するかを書く'],
    ['plan', '教育担当としての解決策（いつ・誰が・何を直すか）', '「ロープレ強化」など抽象案はNG。例：火・木の朝礼後10分で冒頭トーク3パターンを録音確認し、木曜の同行2件で実践させる'],
    ['expect', '来週どうなっていれば合格か（具体的な変化）', '来週のMTGで○×判定できる状態で書く。例：商談の半数以上でヒアリング3項目を聞き切れ、獲得が週4件に戻る'],
  ];
  /** 各項目の意図・背景（何のために書くのか）。入力欄の上に短く出す */
  const PRE_WHY = { gap: '感想や決めつけを混ぜず、起きた出来事と数字だけを揃えて出発点を合わせる。', cause: '表面の現象ではなく、繰り返し詰まる構造や習慣の理由を言語化して対策のズレを防ぐ。', evid: '思い込みで指導しないよう、確認できる根拠を残し、後から見返せる状態にする。', plan: '「意識する」で終わらせず、期限と担当と行動まで落として実行と検証ができる形にする。', expect: '次の木曜の面談で○か×かを迷わず判定できる基準を先に決める。' };
  const ISSUE_WHY = '抽象的な言葉（頑張る・強化する等）だと翌週に判定できないため、今週いちばん詰まっている具体的な場面を1つだけ絞る。';
  const REFL_WHY = { chg: '指示や関わり方で変えたことを残し、何が効いたかを蓄積する。', lack: '先週の約束の○・×をふまえ、本人の問題と指導側の抜け漏れを切り分ける。', next: '気づきで終わらせず、自分が次週やる行動を1つ決めて下の「今週の約束」につなげる。' };
  const REFL_AIM = '新人だけを責める面談にしないため、主担当自身の指導の工夫と改善点を事実ベースで残す。ここに書いた来週の行動が下の「今週の約束」に入り、次の木曜に確認される。';
  const why = (t) => '<p class="why2">' + esc(t) + '</p>';
  const MTG_PH = '会話の中で出た「いいね」や気づき、方針の補足などを片桐・教育担当者のどちらでも自由に書き残す';
  const cmpHead = (k, tid, title, sum) => cmp(k, tid, title, sum, '').replace(/<\/div><\/details>$/, ''), CMPEND = '</div></details>';
  function anaSec(t, w, o = {}) {
    const r = rec(t.id, w), base = `wk.${t.id}|${w}`;
    const pre = r.pre || {};
    const row = (path, k, l, ph, n) => `<div class="ar3"><span class="ak">${n ? `<i>${n}</i>` : ''}${l}</span>${o.ro || !PRE_WHY[k] ? '' : why(PRE_WHY[k])}${o.ro ? `<p class="av2">${roTxt(getP(path))}</p>` : ce(path, ph, { cls: 'av2', label: l })}</div>`;
    const filled = PRE.filter(([k]) => pre[k]).length;
    const kp = `pre_${t.id}_${w}`, km = `mtg_${t.id}_${w}`;
    const hasMtg = !!String(r.mtgMemo || '').trim();
    const memo = o.ro ? `<p class="av2 mtgm ro">${roTxt(r.mtgMemo)}</p>` : ce(`${base}.mtgMemo`, MTG_PH, { cls: 'av2 mtgm', label: 'MTGメモ', nl: 1 });
    return `<section class="sec" id="anasec">${o.noHead ? '' : `<div class="sh"><h3>課題・解決策${o.opt || ''}</h3></div>`}
${o.ro || o.noIssue ? '' : issueSec(t, w, { noHead: 1, lab: 1, cmp: o.cmp })}
${o.cmp ? cmpHead('anar', t.id, '課題・解決策の5項目', filled + '/5項目') + why(ISSUE_WHY) : ''}<div class="ana one"><div class="pre"><p class="ah">教育担当者から見た課題・解決策<span class="mut sm">${filled}/5項目</span>${stampOf(r, 'pre', kp)}</p>${PRE.map(([k, l, ph], i) => row(`${base}.pre.${k}`, k, l, ph, i + 1)).join('')}${histOf(r, 'pre', kp)}</div>
${hasMtg ? `<details class="oldmtg"${o.ro ? ' open' : ''}><summary>以前のMTGメモ<span class="mut sm">この欄は使わなくなりました。記入済みの内容だけ残しています</span></summary><p class="ah">MTGメモ${stampOf(r, 'mtg', km)}</p>${memo}${histOf(r, 'mtg', km)}</details>` : ''}</div>${o.cmp ? CMPEND : ''}</section>`;
  }
  /** 教育担当者の振り返り（主担当が自分の指導を事実で振り返る）。来週変える行動は、教育担当の約束に入れられる */
  const REFL = [['chg', '今週、実際に変えた教え方', '「丁寧に教えた」はNG。同行の仕方・声かけ・確認頻度など変えた事実を書く'], ['lack', '自分の指導で足りなかったこと', '新人のせいにせず、自分の確認不足・教え方の甘さを事実で書く'], ['next', '来週、教育担当として変える具体行動', '来週必ず実行する自分の行動を1つ書く（下のボタンで約束に入れられる）']];
  function reflSec(t, w, o = {}) {
    const base = `wk.${t.id}|${w}.refl`, own = rec(t.id, w), r = own.refl || {}, kr = `refl_${t.id}_${w}`;
    const inProm = r.next && promsOf(t.id, w).some((p) => (p.who === 'main' || p.who === 'u2' || p.who === `n:${ME}`) && p.what === r.next);
    const btn = o.ro ? '' : inProm ? '<span class="mut sm inp">下の「今週の約束」に入っています</span>' : `<button type="button" class="btn sec sm" data-a="refl2prom" data-tid="${t.id}">教育担当の約束に入れる</button>`;
    const item = ([k, l, ph]) => `<div class="ar3"><span class="ak">${l}</span><div class="rv">${o.ro ? '' : why(REFL_WHY[k])}${o.ro ? `<p class="av2">${roTxt(r[k])}</p>` : ce(`${base}.${k}`, ph, { cls: 'av2', label: l })}${k === 'next' ? btn : ''}</div></div>`;
    const aim = '<p class="aim"><b>この欄の目的</b>' + esc(REFL_AIM) + '</p>', n = REFL.filter(([k]) => !blankV(r[k])).length;
    // 週報ページでは、来週の具体行動だけを出しておき、残りの2項目は開いて書く
    const body = o.cmp ? `<div class="refl">${item(REFL[2])}</div>${cmp('reflr', t.id, '教え方の振り返り2項目', `全体 ${n}/3項目`, aim + `<div class="refl">${REFL.slice(0, 2).map(item).join('')}</div>`)}` : `${o.ro ? '' : aim}<div class="refl">${REFL.map(item).join('')}</div>`;
    return `<section class="sec" id="reflsec">${o.noHead ? `<p class="ah rh">教育担当者の振り返り${stampOf(own, 'refl', kr)}</p>` : `<div class="sh"><h3>教育担当者の振り返り${o.opt || ''}</h3>${stampOf(own, 'refl', kr)}</div>`}${body}${histOf(own, 'refl', kr)}</section>`;
  }
  function issueSec(t, w, o = {}) {
    return `<section class="sec">${o.noHead ? '' : '<div class="sh"><h3>今週の一番の課題</h3></div>'}${o.lab ? '<p class="ik">今週の一番の課題</p>' : ''}${o.ro || o.cmp ? '' : why(ISSUE_WHY)}<div class="issue">${ce(`wk.${t.id}|${w}.issue`, '「頑張る」「強化する」など抽象表現はNG。例：初回接触からヒアリングに入れず3分で断られている', { cls: 'it', single: 1, label: '今週の一番の課題' })}</div></section>`;
  }
  /** 共有事項：数字に出ない姿勢・行動の引っかかり（遅刻・指示不履行・報連相など）を事実で残す。約束を決める前に確かめる */
  const SHARE_PH = '遅刻が多い、伝えてもやらない、報連相が抜けるなど、事実ベースで残す。例：水曜の朝礼に8分遅刻／前回指摘した商談メモの修正が2件未反映';
  function shareSec(t, w, o = {}) {
    const own = rec(t.id, w), k = `share_${t.id}_${w}`;
    const head = o.noHead ? `<p class="ah rh">共有事項${stampOf(own, 'share', k)}</p>` : `<div class="sh"><h3>共有事項${o.opt || ''}</h3><span class="mut sm">数字に出ない姿勢・行動・ちょっとした引っかかり（遅刻・指示不履行・報連相など）</span>${stampOf(own, 'share', k)}</div>`;
    const body = o.ro ? `<p class="share ro">${roTxt(own.share)}</p>` : ce(`wk.${t.id}|${w}.share`, SHARE_PH, { cls: 'share', label: '共有事項' });
    return `<section class="sec" id="sharesec">${head}${body}${histOf(own, 'share', k)}</section>`;
  }
  function promRow(p) {
    const ch = p.carry ? chainOf(p) : [];
    const prog = ch.length ? `<p class="prog2">経過　${ch.map((x) => { const r = resOf(x); return `${md(x.wk)}の週 ${r ? EXEC[r.v] : '未入力'}${r && r.note ? `（${esc(r.note)}）` : ''}${r && r.next ? `、翌週のアクション：${esc(r.next)}` : ''}`; }).join('　')}</p>` : '';
    const has = p.cond || p.vdate || p.crit || S.ui.pd[p.id];
    const det = has ? `<div class="pd">${dl('完了条件', ce(`prom.${p.id}.cond`, '「頑張る」ではなく、○×で判定できる完了ラインを書く', { tag: 'span', single: 1, label: '完了条件' }))}${dl('効果の確認日', plainSel(`prom.${p.id}.vdate`, dateOpts(p.wk, p.vdate), { label: '効果の確認日', cls: 'auto' }))}${dl('判断基準', ce(`prom.${p.id}.crit`, 'どの数字・行動が変われば効果ありとするか', { tag: 'span', single: 1, label: '判断基準' }))}</div>` : `<button type="button" class="lnk pdo" data-a="pdOpen" data-id="${p.id}">完了条件と効果の確認日を書く</button>`;
    return `<div class="pr${PSEL.has(p.id) ? ' sel' : ''}" id="pr_${p.id}" data-pid="${p.id}"><div class="pw">${pck(p, true)}${ce(`prom.${p.id}.what`, '抽象目標はNG。誰が見てもやったか分かる具体行動を書く', { tag: 'span', cls: 'pt', single: 1, label: '何を' })}${carryTag(p)}</div>${plainSel(`prom.${p.id}.who`, WHO(p), { label: '誰が' })}${plainSel(`prom.${p.id}.due`, dueOpts(p), { label: 'いつまで' })}<div class="pr2">${prog}${det}${delBtn(p, true)}<div class="pmeta">${stampOf(p, 'prom', `prom_${p.id}`)}${histOf(p, 'prom', `prom_${p.id}`)}</div></div></div>`;
  }
  function promSec(t, w, o = {}) {
    const ps = promsOf(t.id, w), nc = ps.filter((p) => p.carry).length;
    return `<section class="sec" id="promsec">${o.noHead ? '' : `<div class="sh"><h3>今週の約束${o.opt || ''}</h3>${nc ? `<span class="mut sm">持ち越し ${nc}件を自動で入れています</span>` : ''}</div>`}
${selBar(ps, 'prom')}<div class="pl${ps.length ? '' : ' none'}"><div class="ph"><span>何を（合意事項）</span><span>誰が</span><span>いつまで</span></div>${ps.map(promRow).join('')}
<button type="button" class="emptyrow" data-a="addProm" data-tid="${t.id}">空いている行を押して、約束を書く</button></div></section>`;
  }
  function footer(t, w) {
    const r = rec(t.id, w), lt = light(t.id, w);
    const ts = [].concat(r.log || []).map((e) => e.ts).filter(Boolean).sort().pop();
    const left = r.done ? [] : stepsOf(t, w).filter((x) => !x.done);
    const blk = left.length ? `<div class="fblk${lt ? ' soft' : ''}" id="fblk" role="status"><p><b>${lt ? 'まだ終わっていない項目' : '確定の前に残っていること'}</b>${lt ? '<span class="mut sm">通常の人は、このままでも確定できます</span>' : ''}</p><ul>${left.map((x) => `<li class="${x.blocker ? 'rb' : ''}"><button type="button" class="lnk fj" data-a="jump" data-k="${x.k}" data-tid="${t.id}">${x.name}</button><span>${esc(x.miss)}</span></li>`).join('')}</ul></div>` : '';
    return `${blk}<div class="foot" id="foot"><span class="mut sm" id="savedat">${ts ? `最後の保存 ${fmtTs(ts)}` : r.at ? `${mdw(r.at)} 保存済み` : 'まだ記入はありません'}</span>${r.done ? `<span class="okd">${md(r.done)} 確定</span><button type="button" class="lnk" data-a="unconfirm" data-tid="${t.id}">確定を取り消す</button>` : `<button type="button" class="lnk" data-a="confirm" data-tid="${t.id}">${lt ? 'この週を確定する（結果は任意）' : 'この週の面談を確定する'}</button>`}</div>`;
  }
  /** 右横のメモ（管理者と片桐の途中メモ。書いた人の氏名で残る） */
  /* メモの幅：左の縁をドラッグするか「広げる」「戻す」で220pxから640pxの間で変える。本文の欄は480px残す（各自のブラウザに覚える） */
  const MW0 = 300, mwOk = (v) => Math.max(220, Math.min(640, Math.round(v)));
  const mwStyle = () => (num(S.ui.memoW) ? ' style="--mw:' + mwOk(S.ui.memoW) + 'px"' : '');
  const CBLK = [['', '全体'], ['num', '月間・週次の実績'], ['last', '先週の約束'], ['ana', '課題・解決策'], ['share', '共有事項'], ['refl', '教育担当者の振り返り'], ['prom', '今週の約束'], ['rec', '録音データ']];
  const cblkName = (k) => (CBLK.find((x) => x[0] === (k || '')) || CBLK[0])[1];
  const SECBLK = { mvsec: 'num', lastsec: 'last', anasec: 'ana', sharesec: 'share', promsec: 'prom', reflsec: 'refl', recsec: 'rec' };
  /** 各欄の見出しに「メモ」ボタン（その欄のメモの件数つき）を足す */
  function memoBtns(html, t, w) {
    const cs = comsOf(t.id, w), n = (k) => cs.filter((c) => (c.block || '') === k).length;
    const b = (k) => '<button type="button" class="lnk mbk" data-a="memoBlk" data-k="' + k + '" title="右側のメモ欄をこの欄のタグ付きで開きます">この欄のメモを書く' + (n(k) ? ' <span class="mbn">' + n(k) + '</span>' : '') + '</button>';
    return html.replace(/(<section class="sec[^"]*" id="(\w+)"[^>]*>\s*<div class="sh"><h3>[\s\S]*?<\/h3>)/g, (m, a, id) => (SECBLK[id] ? a + b(SECBLK[id]) : a));
  }
  function comAside(t, w) {
    const all = comsOf(t.id, w), cf = S.ui.comF == null ? 'all' : S.ui.comF;
    const cs = cf === 'all' ? all : all.filter((c) => (c.block || '') === cf);
    const fsel = '<select class="ie boxed cmf" data-a2="comF" aria-label="メモを欄で絞り込む"><option value="all">すべて（' + all.length + '件）</option>' + CBLK.map(([k, l]) => { const n = all.filter((c) => (c.block || '') === k).length; return '<option value="' + k + '"' + (cf === k ? ' selected' : '') + '>' + l + '（' + n + '件）</option>'; }).join('') + '</select>';
    return `<aside class="cm" id="memo"><div class="msplit" data-msplit role="separator" aria-orientation="vertical" aria-label="メモの幅を変える" title="左右にドラッグして幅を変える"></div><div class="cmh"><h3>メモ<span>管理者・片桐の途中メモ</span></h3><button type="button" class="lnk cmw" data-a="memoW">${(S.ui.memoW || 0) >= 400 ? '戻す' : '広げる'}</button></div><div class="cmfr">${fsel}</div><div class="cml">${cs.map(comItem).join('') || (all.length ? '<p class="mut sm">この欄のメモはまだありません。</p>' : '<p class="mut sm">この週のメモはまだありません。</p>')}</div>${comForm(t)}</aside>`;
  }
  const byName = (c) => c.name || (c.by === 'memo' ? '以前のメモ' : uname(c.by));
  const comItem = (c) => { const blk = c.block || '', lbl = cblkName(blk), tag = blk ? `<button type="button" class="cbk cbkl" data-a="memoJump" data-k="${esc(blk)}" title="押すと「${esc(lbl)}」へ移動">${lbl}</button>` : `<button type="button" class="cbk cbkl" data-a="memoJump" data-k="" title="押すとページの先頭へ移動">${lbl}</button>`; return `<div class="ci" data-cid="${esc(c.id)}">${av(byName(c), 'sm')}<div><p class="cn"><b>${esc(byName(c))}</b><span class="mut">${c.ts ? fmtTs(c.ts) : md(c.at)}</span>${tag}</p><p class="ct">${esc(c.text)}</p></div></div>`; };
  function comForm(t) {
    const k = `ui.draft.aside_${t.id}`;
    const by = `<span class="asme">${esc(ME)}として書き込み</span>`;
    return `<div class="cw aside"><textarea id="${pidOf(k)}" maxlength="${LIM.text}" data-b="${esc(k)}" rows="4" placeholder="週の途中の気づきや、次の面談で話したいことを書く（Enterで改行、Ctrl+Enterで書き込む）" aria-label="メモ">${esc(getP(k) || '')}</textarea>
<label class="cwk"><span>対象</span><select class="ie boxed" data-a2="comBlk" aria-label="メモの対象の欄">${CBLK.map(([k, l]) => `<option value="${k}"${(S.ui.comBlk || '') === k ? ' selected' : ''}>${l}</option>`).join('')}</select></label><div class="cwb">${by}<button type="button" class="btn sec sm" data-a="addCom" data-tid="${t.id}">書き込む</button></div></div>`;
  }
  const lastSaved = (t) => { const a = Object.entries(S.wk).filter(([k]) => k.startsWith(t.id + '|')).map(([, r]) => r.at).filter(Boolean).sort().pop(); return a ? `最後の保存 ${md(a)}` : ''; };

  /** 今週の面談の上：来週の重点の切り替えと、問題なし（報告なし）で完了。どちらも記入者と日時を残す */
  const QW = {}; // 問題なしで完了を押したときの、先週の約束の未判定件数（確かめの表示）
  function stateBar(t, w) {
    const r = rec(t.id, w), q = r.quiet, nx = nxOf(t.id), k = `st_${t.id}_${w}`;
    const unq = promsOf(t.id, add(w, -7)).filter((p) => !resOf(p)).length;
    const qw = !q && !r.done && QW[t.id] && unq ? `<div class="qwarn" id="qwarn" role="alert"><p><b>先週の約束が未判定${unq}件あります</b><span>問題なしで完了しても、先週の約束の○・×は空のまま残ります。先に判定すると、振り返りが抜けません。</span></p><div class="qwb"><button type="button" class="btn sm" data-a="jump" data-k="last" data-tid="${t.id}">先に先週の約束を判定する</button><button type="button" class="btn sec sm" data-a="quiet" data-force="1" data-tid="${t.id}">判定せずに問題なしで完了する</button><button type="button" class="lnk" data-a="qwClose" data-tid="${t.id}">やめる</button></div></div>` : '';
    const nxb = `<button type="button" class="nxb${nx ? ' on' : ''}" data-a="nx" data-tid="${t.id}" aria-pressed="${!!nx}" title="${nx ? '押すと来週の重点から外します' : '押すと来週の重点にします'}">${nx ? '来週の重点' : '来週の重点にする'}</button>${nx && nx.name ? `<span class="stamp">${esc(nx.name)} ${fmtTs(nx.ts)}</span>` : ''}`;
    const qb = q || r.done ? '' : `<button type="button" class="btn sec sm qb" data-a="quiet" data-tid="${t.id}">今週は問題なし（報告なし）で完了</button>`;
    return `<div class="wst" id="wst"><div class="wsl">${nxb}</div>${qb}</div>${qw}${q ? `<div class="qdone" id="qdone" role="status"><p><b>今週は問題なし・報告なし</b><span>（${esc(q.name || '')} ${fmtTs(q.ts)}）</span></p><button type="button" class="lnk" data-a="unquiet" data-tid="${t.id}">取り消して編集する</button></div>` : ''}${histOf(r, 'st', k)}`;
  }
  /** 分析の記入数：課題・解決策と振り返りの記入した項目、MTGメモ（記入があれば1） */
  const anaCount = (t, w) => { const r = rec(t.id, w); return [r.pre, r.refl].reduce((n, o) => n + Object.values(o || {}).filter((v) => String(v || '').trim()).length, 0) + (String(r.mtgMemo || '').trim() ? 1 : 0); };
  /** 問題なし（報告なし）で完了した週：数字とメモだけを出す。記入済みの内容は消さずに残す */
  function quietView(t, w) {
    const r = rec(t.id, w), n = anaCount(t, w) + (r.issue ? 1 : 0) + promsOf(t.id, w).length;
    // 完了した週でも、数字に出ない引っかかり（共有事項）は確かめて書き足せる
    return `<div class="now"${mwStyle()}><div class="nm"><div class="gtop">${guideCard(t, w)}${stateBar(t, w)}</div>${mvSec(t, w)}${weekBox(t, w)}<p class="qnote mut sm">${n ? `この週に書いた内容（${n}項目）は残っています。` : ''}課題・約束を書き込むときは「取り消して編集する」を押してください。共有事項はこのまま書けます。</p>${shareSec(t, w)}</div>${comAside(t, w)}</div>`;
  }

  /* ---------- 録音データ：表題とメモを付けた箱に、音声ファイルかURLをそのまま入れる ----------
   * 箱の情報は共有データ（S.recBoxes）、音声は録音の保管先（recordings.js）に置く。削除はチェックして「選択したN件を削除」から */
  const RSEL = new Set(), PLAY = {}, PROG = {}, RHIST = {};
  let recOn = false;
  const recBoxesOf = (tid) => Object.values(S.recBoxes || {}).filter((b) => b && b.traineeId === tid).sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')));
  const recsOf = (bid) => (REC ? REC.list() : []).filter((r) => r.boxId === bid).sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')));
  const mb1 = (n) => (n / 1048576).toFixed(1);
  const RF = { title: '表題', interviewer: '面談実施者', dept: '課', memo: 'メモ' };
  function recItem(r) {
    const k = 'r:' + r.id, file = r.kind === 'file', u = file ? '' : MV.recOkUrl(r.url);
    const act = file ? '<button type="button" class="btn sec sm" data-a="recPlay" data-id="' + esc(r.id) + '">再生</button><button type="button" class="btn sec sm" data-a="recSave" data-id="' + esc(r.id) + '">保存</button>'
      : (u ? '<a class="btn sec sm" href="' + esc(u) + '" target="_blank" rel="noopener noreferrer">リンクを開く</a>' : '');
    return '<li class="rci' + (RSEL.has(k) ? ' sel' : '') + '" data-rid="' + esc(r.id) + '"><div class="ril"><label class="pck"><input type="checkbox" data-a="recSel" data-k="' + esc(k) + '"' + (RSEL.has(k) ? ' checked' : '') + ' aria-label="この録音を選ぶ"></label><span class="rk ' + (file ? 'f' : 'u') + '">' + (file ? '音声' : 'URL') + '</span><span class="rn" title="' + esc(file ? r.fileName : r.url) + '">' + esc((file ? r.fileName : r.fileName || r.url) || '録音') + '</span>' + (file ? '<span class="rs">' + mb1(r.sizeBytes || 0) + ' MB</span>' : '') + '<span class="rby mut sm">' + esc(r.createdBy || '') + ' ' + fmtTs(r.createdAt) + '</span><span class="ra">' + act + '</span></div>' + (PLAY[r.id] ? '<audio class="rau" controls src="' + PLAY[r.id] + '"></audio>' : '') + '</li>';
  }
  function recBox(b) {
    const k = 'b:' + b.id, rs = recsOf(b.id), lg = b.log || [];
    const hist = lg.length ? '<button type="button" class="lnk" data-a="recHist" data-id="' + esc(b.id) + '" aria-expanded="' + !!RHIST[b.id] + '">編集履歴 ' + lg.length + '件</button>' : '';
    const hl = RHIST[b.id] && lg.length ? '<ul class="rhl">' + lg.slice().reverse().map((e) => '<li>' + esc(e.name || '') + ' ' + fmtTs(e.ts) + '　' + (RF[e.f] || '') + '：' + esc(e.prev || '未記入') + ' から ' + esc(e.next || '未記入') + '</li>').join('') + '</ul>' : '';
    return '<div class="rbx' + (RSEL.has(k) ? ' sel' : '') + '" id="rb_' + esc(b.id) + '" data-bid="' + esc(b.id) + '">'
      + '<div class="rbh"><label class="pck"><input type="checkbox" data-a="recSel" data-k="' + esc(k) + '"' + (RSEL.has(k) ? ' checked' : '') + ' aria-label="この箱を選ぶ"></label><input class="ie boxed rbt" id="rbt_' + esc(b.id) + '" data-rb="' + esc(b.id) + '" data-f="title" maxlength="' + LIM.title + '" value="' + esc(b.title || '') + '" placeholder="表題（例：12/17 ロープレ振り返り）" aria-label="表題"></div>'
      + '<textarea class="ie boxed rme" data-rb="' + esc(b.id) + '" data-f="memo" maxlength="' + LIM.memo + '" rows="2" placeholder="切り抜いた箇所や次回確認したい要点" aria-label="メモ">' + esc(b.memo || '') + '</textarea>'
      + '<p class="rcs mut sm">作成 ' + esc(b.createdBy || '') + ' ' + fmtTs(b.createdAt) + (b.updatedAt ? '　最終編集 ' + esc(b.updatedBy || '') + ' ' + fmtTs(b.updatedAt) : '') + ' ' + hist + '</p>' + hl
      + '<div class="rdz" data-rdz="' + esc(b.id) + '"><label class="btn sec sm rpick">音声ファイルを選ぶ<input type="file" class="rfile" accept="' + MV.REC_ACCEPT + '" data-recf="' + esc(b.id) + '" multiple></label><span class="mut sm">ここへドラッグしても保存できます（1ファイル25MBまで）</span>' + (PROG[b.id] ? '<b class="rprog" role="status">保存中 ' + PROG[b.id] + '</b>' : '') + '</div>'
      + '<div class="rurl"><input class="ie boxed" type="url" maxlength="' + LIM.url + '" data-recu="' + esc(b.id) + '" placeholder="Googleドライブ等のURLを貼る" aria-label="Googleドライブ等のURLを貼る"><input class="ie boxed" maxlength="' + LIM.label + '" data-recl="' + esc(b.id) + '" placeholder="表示名（任意）" aria-label="表示名（任意）"><button type="button" class="btn sec sm" data-a="recUrl" data-id="' + esc(b.id) + '">URLを追加</button></div>'
      + (rs.length ? '<ul class="rcl">' + rs.map(recItem).join('') + '</ul>' : '<p class="mut sm rnone">まだ録音はありません</p>') + '</div>';
  }
  function recSec(t) {
    if (!REC) return '';
    if (!recOn) { recOn = true; REC.onChange(() => refreshRec()); REC.start(); }
    const all = REC.list(), used = all.reduce((n, r) => n + Math.ceil((r.sizeBytes || 0) / 3) * 4, 0), cap = 1024 * 1048576;
    const boxes = recBoxesOf(t.id);
    const ivs = [...new Set([...optsOf('main'), ...boxes.map((b) => b.interviewer)].map((x) => String(x || '').trim()).filter(Boolean))];
    const fIv = ivs.includes(S.ui.recIv) ? S.ui.recIv : '', fD = S.ui.recDept || '';
    const shown = boxes;
    const ids = new Set(boxes.map((b) => 'b:' + b.id)); boxes.forEach((b) => recsOf(b.id).forEach((r) => ids.add('r:' + r.id)));
    const sel = [...RSEL].filter((k) => ids.has(k)).length;
    const err = REC.error() ? '<p class="rerr" role="alert">' + esc(REC.error()) + '</p>' : '';
    return '<section class="sec recs" id="recsec"><div class="sh"><h3>録音データ</h3><span class="mut sm">トリミングした音声ファイルやURLをそのまま保管できます</span></div>'
      + '<div class="rcap"><span>保存容量の目安：' + mb1(used) + ' MB / 1,024 MB（無料枠）</span><span class="rbar" aria-hidden="true"><i style="width:' + Math.max(used ? 1 : 0, Math.min(100, (used / cap) * 100)).toFixed(1) + '%"></i></span></div>' + err
      + '<div class="rtool"><button type="button" class="btn sm" data-a="recAdd" data-tid="' + t.id + '">箱を追加</button></div>'
      + (sel ? '<div class="selbar" id="recselbar" role="group" aria-label="選んだ録音"><span>' + sel + '件を選択中</span><button type="button" class="btn danger sm" data-a="recDel" data-tid="' + t.id + '">選択した' + sel + '件を削除</button><button type="button" class="lnk" data-a="recClr">選択を外す</button></div>' : '')
      + (shown.length ? '<div class="rbxs">' + shown.map(recBox).join('') + '</div>' : '<p class="mut sm rnone">' + 'まだ箱はありません。「箱を追加」から作れます' + '</p>')
      + '</section>';
  }
  function refreshRec() {
    const el = document.getElementById('recsec');
    if (!el || !vtid || view !== 'box' || tab !== 'now') return;
    const a = document.activeElement;
    if (a && el.contains(a) && a.matches('input:not([type=checkbox]):not([type=file]),textarea')) { setTimeout(refreshRec, 400); return; }
    const t = DS.trainee(vtid); if (!t) return;
    const d = document.createElement('div'); d.innerHTML = memoBtns(recSec(t), t, S.ui.week); // 描き直しても「この欄のメモを書く」と件数を残す
    el.replaceWith(d.firstElementChild);
    autosize();
  }
  async function recUpload(bid, files) {
    const b = (S.recBoxes || {})[bid]; if (!b || !REC) return;
    for (const f of [...files]) {
      PROG[bid] = '0/' + Math.max(1, Math.ceil(f.size / 512000)); refreshRec();
      try {
        await REC.addFile({ traineeId: b.traineeId, boxId: bid, title: b.title || '', interviewer: b.interviewer || '', dept: b.dept || '', memo: '', createdBy: ME, createdByEmail: SES.email || '', createdAt: nowTs(), updatedBy: '', updatedByEmail: '', updatedAt: '' }, f, (d, n) => { PROG[bid] = d + '/' + n; refreshRec(); });
        toast('「' + f.name + '」を保存しました');
      } catch (e) { toast((e && e.message) || '保存できませんでした'); }
      delete PROG[bid]; refreshRec();
    }
  }
  /** 普段は閉じておく欄（開いたかどうかは各自のブラウザに覚える） */
  const cmp = (k, tid, title, sum, body, force) => `<details class="cmp" data-k="${k}_${tid}"${force || S.ui.open[`${k}_${tid}`] ? ' open' : ''}><summary><b>${title}</b><span class="mut sm">${sum}</span>${DOWN}</summary><div class="cmpb">${body}</div></details>`;
  /** 今週の数値と推移：着地予測・生産性・今週ベースの内訳・カレンダー・数値の編集 */
  function weekBox(t, w) {
    const x = nums(t.id, w), wn = numWarn(t.id, w);
    const sum = `着地予測 ${x.fc == null ? '未算出' : x.fc + '件'}${x.tg == null ? '' : '／目標 ' + x.tg + '件'}　生産性 ${x.prod == null ? '未入力' : x.prod.toFixed(2)}${wn ? '　<em class="cwn">数字の確認あり</em>' : ''}`;
    return cmp('wkn', t.id, '今週の数値と推移', sum, numCards(t, w) + monthNums(t, w) + monthCal(t, w), numEditOpen(t.id));
  }
  function tabNow(t, w) {
    const lt = light(t.id, w);
    if (rec(t.id, w).quiet) return quietView(t, w);
    const o = { cmp: 1, opt: lt ? '<em class="opt">任意</em>' : '' };
    return `<div class="now"${mwStyle()}><div class="nm"><div class="gtop">${guideCard(t, w)}${stateBar(t, w)}</div>${mvSec(t, w)}${weekBox(t, w)}${lastSec(t, w, o)}<div class="two">${anaSec(t, w, o)}${reflSec(t, w, o)}</div>${promSec(t, w, o)}${shareSec(t, w, o)}${recSec(t)}${footer(t, w)}</div>${comAside(t, w)}</div>`;
  }

  /* ---------- 月間カレンダー（出勤・契約）：各週のカレンダーで選んだ日を、その月のひと月分にまとめて見せる ---------- */
  function monthCalData(tid, mo) {
    const work = new Set(), hit = {};
    let nodate = 0;
    Object.keys(S.master.metrics || {}).forEach((key) => {
      const i = key.lastIndexOf('|'); if (i < 0 || key.slice(0, i) !== tid) return;
      const wk = key.slice(i + 1), m = S.master.metrics[key] || {};
      const wd = Array.isArray(m.workDays) ? m.workDays : null, hd = Array.isArray(m.hitDays) ? m.hitDays : null;
      (wd || []).forEach((d) => { if (String(d).slice(0, 7) === mo) work.add(d); });
      const hc = hitCnt(m);
      (hd || []).forEach((d) => { if (String(d).slice(0, 7) === mo) hit[d] = (hit[d] || 0) + hc[d]; });
      if (monthOf(wk) !== mo) return;
      const missW = !wd && num(m.wkWorked) && int(m.wkWorked) > 0;
      const missH = !hd && ((num(m.winDays) && int(m.winDays) > 0) || (num(m.wins) && int(m.wins) > 0));
      if (missW || missH) nodate++;
    });
    return { work, hit, nodate };
  }
  function monthCal(t, w, always) {
    const mo = monthOf(w), { work, hit, nodate } = monthCalData(t.id, mo);
    const [yy, mm] = mo.split('-').map(Number);
    const first = new Date(yy, mm - 1, 1), nd = new Date(yy, mm, 0).getDate(), lead = (first.getDay() + 6) % 7;
    const iso = (d) => mo + '-' + String(d).padStart(2, '0');
    const hdays = Object.keys(hit), hsum = hdays.reduce((a, d) => a + hit[d], 0);
    let cells = ['月', '火', '水', '木', '金', '土', '日'].map((x) => '<span class="mch">' + x + '</span>').join('');
    for (let i = 0; i < lead; i++) cells += '<span class="mcc emp" aria-hidden="true"></span>';
    for (let d = 1; d <= nd; d++) {
      const x = iso(d), wk = work.has(x), h = hit[x] || 0;
      cells += '<span class="mcc' + (wk ? ' wk' : '') + (h ? ' ht' : '') + '" data-day="' + x + '" aria-label="' + mm + '/' + d + (wk ? ' 出勤' : '') + (h ? ' 契約' + h + '件' : '') + '"><b>' + d + '</b>' + (h ? '<em class="mcp">' + h + '件</em>' : wk ? '<i class="mcd" aria-hidden="true"></i>' : '') + '</span>';
    }
    const body = '<div class="mcsum"><span class="mcs work"><i class="cdot work" aria-hidden="true"></i>出勤 <b>' + work.size + '</b>日</span><span class="mcs hit"><i class="cdot hit" aria-hidden="true"></i>契約できた日 <b>' + hdays.length + '</b>日</span><span class="mcs tot">契約合計 <b>' + hsum + '</b>件</span><span class="calleg"><span><i class="cdot work" aria-hidden="true"></i>出勤</span><span><i class="cdot hit" aria-hidden="true"></i>契約</span></span></div>'
      + (nodate ? '<p class="mcnote mut sm">日付未選択の週：' + nodate + '週分（数値合計は月間累計に表示）</p>' : '')
      + '<div class="mcg" role="img" aria-label="' + yy + '年' + mm + '月の出勤と契約">' + cells + '</div>'
      + '<p class="mcnote mut sm">各週のカレンダーで選んだ出勤した日と契約できた日を、月ごとにまとめて表示しています</p>';
    if (always) return '<div class="card mcalw" id="mcal"><h3>月間カレンダー（出勤・契約）<span class="mut sm">' + yy + '年' + mm + '月</span></h3>' + body + '</div>';
    const k = 'mcal_' + t.id;
    return '<details class="mcal" id="mcal" data-k="' + k + '"' + ((S.ui.open || {})[k] ? ' open' : '') + '><summary><b>月間カレンダーを見る（出勤・契約）</b><span class="mut sm">' + yy + '年' + mm + '月　出勤 ' + work.size + '日　契約 ' + hsum + '件</span></summary><div class="mcalb">' + body + '</div></details>';
  }

  /* ---------- 過去の週 ---------- */
  function tabPast(t, w) {
    const ws = WEEKS.filter((x) => x < w && (met(t.id, x) || promsOf(t.id, x).length || S.wk[`${t.id}|${x}`])).reverse();
    if (!ws.length) return '<div class="pad"><p class="empty-note">過去の週の記録はまだありません。</p></div>';
    const sel = ws.includes(S.ui.pw[t.id]) ? S.ui.pw[t.id] : ws[0];
    const dots = (x) => promsOf(t.id, x).map((p) => `<i class="dot ${(resOf(p) || {}).v || 'none'}"></i>`).join('');
    const list = ws.map((x) => { const m = met(t.id, x) || {}; return `<button type="button" class="wi${x === sel ? ' on' : ''}" data-a="pw" data-tid="${t.id}" data-w="${x}"><span><b>${md(x)}の週</b><span class="dots">${dots(x)}</span></span><span class="wv"><b>${num(m.prod) ? m.prod.toFixed(2) : '未入力'}</b><small>${num(m.wins) ? int(m.wins) + '件' : ''}</small></span></button>`; }).join('');
    const m = met(t.id, sel) || {}, r = rec(t.id, sel), ps = promsOf(t.id, sel);
    const c = r.cls || clsOf(t.id, sel).c;
    return `<div class="past"><div class="wl"><h6>週を選ぶ</h6>${list}</div><div class="wd">
<div class="sh"><h2>${md(sel)}の週</h2>${r.done ? `<span class="chip">${md(r.done)} 確定</span>` : '<span class="chip">未確定</span>'}</div>
<div class="stats"><div><span>生産性</span><b>${num(m.prod) ? m.prod.toFixed(2) : '未入力'}</b></div><div><span>獲得件数</span><b>${num(m.wins) ? int(m.wins) + '件' : '未入力'}</b></div><div><span>区分</span><b>${CLS[c]}</b></div>${num(m.winDays) || num(m.solo) || num(m.assist) ? `<div><span>今週の出勤日数</span><b>${num(m.wkWorked) ? int(m.wkWorked) + '日' : '未入力'}</b><small class="mut">今週ベース</small></div>` : ''}${num(m.winDays) ? `<div><span>獲得日率（今週）</span><b>${num(m.wkWorked) && m.wkWorked ? (int(m.winDays) / int(m.wkWorked)).toFixed(2) : '未算出'}</b><small class="mut">${int(m.winDays)}日 / ${num(m.wkWorked) ? int(m.wkWorked) + '日' : '未入力'}</small></div>` : ''}${soloOf(m) != null || assistOver(m) ? `<div><span>単独</span><b>${soloOf(m) != null ? `${soloOf(m)}件` : '未算出'}</b>${assistOver(m) ? '<small class="mut">上司サポートが超過</small>' : soloOf(m) != null && num(m.wkWorked) && m.wkWorked ? `<small class="mut">単独生産性 ${(soloOf(m) / int(m.wkWorked)).toFixed(2)}</small>` : ''}</div>` : ''}${num(m.assist) ? `<div><span>上司サポートあり</span><b>${int(m.assist)}件</b>${num(m.wkWorked) && m.wkWorked ? `<small class="mut">サポートあり生産性 ${(int(m.assist) / int(m.wkWorked)).toFixed(2)}</small>` : ''}${(soloOf(m) != null && (int(m.assist) > soloOf(m) || (soloOf(m) === 0 && int(m.assist) > 0))) ? '<small class="dep">サポート依存に注意</small>' : ''}</div>` : ''}</div>
<section class="sec"><div class="sh"><h3>この週の一番の課題</h3></div>${r.issue ? `<p class="issue ro">${esc(r.issue)}</p>` : '<p class="empty-note">この週の一番の課題は書かれていません。</p>'}</section>
${r.pre || String(r.mtgMemo || '').trim() ? anaSec(t, sel, { ro: 1, noHead: 1 }).replace('<section class="sec" id="anasec">', '<section class="sec" id="anasec"><div class="sh"><h3>この週の分析</h3><span class="mut sm">教育担当者から見た課題・解決策</span></div>') : ''}
${String(r.share || '').trim() ? shareSec(t, sel, { ro: 1 }) : ''}
<section class="sec"><div class="sh"><h3>この週の約束と振り返り</h3><span class="mut sm">実行状況と効果検証は翌週の面談で入力</span></div><div class="rlist">${ps.length ? ps.map((p) => resRow(p, { ro: 1 })).join('') : '<p class="empty-note">この週の約束はありません。</p>'}</div></section>
${r.refl && Object.values(r.refl).some(Boolean) ? reflSec(t, sel, { ro: 1 }) : ''}
${comsOf(t.id, sel).length ? `<section class="sec" id="pmemo"><div class="sh"><h3>この週のメモ</h3><span class="mut sm">管理者・片桐</span></div>${comsOf(t.id, sel).map(comItem).join('')}</section>` : ''}
</div></div>`;
  }

  /* ---------- 推移 ---------- */
  function tabTrend(t, w) {
    const all = weeksOf(t.id, w);
    const ws = S.ui.range === '4' ? all.slice(-4) : S.ui.range === '8' ? all.slice(-8) : all;
    const std = stdOf(t.id, w);
    const rng = [['4', '4週'], ['8', '8週'], ['all', '入社から']].map(([k, l]) => `<button type="button" data-a="range" data-v="${k}"${S.ui.range === k ? ' class="on" aria-pressed="true"' : ' aria-pressed="false"'}>${l}</button>`).join('');
    if (!ws.length) return `<div class="pad"><p class="empty-note">日報の数字がまだありません。</p></div>`;
    // 生産性の折れ線
    const W0 = 1000, H0 = 190, L = 48, R = 40;
    const pv = ws.map((x) => met(t.id, x).prod);
    const vs = pv.filter(num).concat(std != null ? [std] : []);
    const lo = Math.max(0, Math.min(...vs) - 0.06), hi = Math.max(...vs) + 0.06;
    const X = (i) => L + (ws.length === 1 ? (W0 - L - R) / 2 : (i * (W0 - L - R)) / (ws.length - 1));
    const Y = (y) => 150 - ((y - lo) / (hi - lo)) * 120;
    const pts = pv.map((y, i) => (num(y) ? [X(i), Y(y), y, ws[i]] : null)).filter(Boolean);
    const line = pts.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join('');
    const area = pts.length ? line + `L${pts[pts.length - 1][0].toFixed(1)} 150L${pts[0][0].toFixed(1)} 150Z` : '';
    const svg1 = `<svg class="lc" viewBox="0 0 ${W0} ${H0}" role="img" aria-label="生産性の推移">${area ? `<path class="ar" d="${area}"/>` : ''}${std != null ? `<line class="sd" x1="${L}" x2="${W0 - R}" y1="${Y(std).toFixed(1)}" y2="${Y(std).toFixed(1)}"/><text class="sdl" x="${W0 - R}" y="${(Y(std) - 6).toFixed(1)}" text-anchor="end">基準 ${std.toFixed(2)}</text>` : ''}<path class="ln" d="${line}"/>${pts.map((p, i) => `<g class="pt"><circle cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="${i === pts.length - 1 ? 5 : 3.5}"${i === pts.length - 1 ? ' class="last"' : ''}/><text x="${p[0].toFixed(1)}" y="${(p[1] - 12).toFixed(1)}" text-anchor="middle"${i === pts.length - 1 ? ' class="b"' : ''}>${p[2].toFixed(2)}</text><title>${md(p[3])}の週 生産性 ${p[2].toFixed(2)}</title></g>`).join('')}${ws.map((x, i) => `<text class="xl" x="${X(i).toFixed(1)}" y="180" text-anchor="middle">${md(x)}</text>`).join('')}</svg>`;
    // 下がった週と、その後の流れ
    let cap = std != null ? `点線は基準 ${std.toFixed(2)}。` : '';
    const v = pts.map((p) => p[2]);
    let up = 0; for (let i = v.length - 1; i > 0 && v[i] > v[i - 1]; i--) up++;
    const dip = v.length - 1 - up;
    cap += up >= 2 && dip > 0 ? `${md(pts[dip][3])}の週で一度下がり、その後は上がり続けています` : trendText(t.id, w, ws);
    // 週ごとの獲得件数
    const wv = ws.map((x) => { const y = met(t.id, x).wins; return num(y) ? int(y) : null; });
    const tg0 = tgOf(t.id, w), tg = num(tg0) ? int(tg0) : null, pace = tg != null ? int(tg / 4) : null;
    const bmax = Math.max(1, ...wv.filter(num), pace || 0) * 1.25;
    const BW = 520, BH = 170, bl = 40, bw = Math.min(34, (BW - bl - 20) / ws.length - 12);
    const BX = (i) => bl + ((i + 0.5) * (BW - bl - 20)) / ws.length, BY = (y) => 140 - (y / bmax) * 110;
    const svg2 = `<svg class="bc" viewBox="0 0 ${BW} ${BH}" role="img" aria-label="週ごとの獲得件数">${pace != null ? `<line class="pc" x1="${bl}" x2="${BW - 20}" y1="${BY(pace).toFixed(1)}" y2="${BY(pace).toFixed(1)}"/><text class="pcl" x="${bl}" y="${(BY(pace) - 6).toFixed(1)}">目標ペース 週${pace}件</text>` : ''}${wv.map((y, i) => `<g class="bar"><rect x="${(BX(i) - bw / 2).toFixed(1)}" y="${BY(y || 0).toFixed(1)}" width="${bw.toFixed(1)}" height="${(140 - BY(y || 0)).toFixed(1)}" rx="3"${i === ws.length - 1 ? ' class="cur"' : ''}/><text x="${BX(i).toFixed(1)}" y="${(BY(y || 0) - 6).toFixed(1)}" text-anchor="middle">${num(y) ? y : ''}</text><text class="xl" x="${BX(i).toFixed(1)}" y="160" text-anchor="middle">${md(ws[i])}</text><title>${md(ws[i])}の週 獲得 ${num(y) ? y + '件' : '未入力'}</title></g>`).join('')}</svg>`;
    // 約束の達成
    const pws = ws.filter((x) => x < w && promsOf(t.id, x).length);
    const ach = pws.map((x) => `<div class="ar2"><b>${md(x)}の週</b><span class="dots lg">${promsOf(t.id, x).map((p) => { const r = resOf(p); return `<i class="dot ${r ? r.v : 'none'}" title="${esc(p.what)}：${r ? EXEC[r.v] : '未入力'}"></i>`; }).join('')}</span></div>`).join('');
    return `<div class="pad trend"><div class="sh"><h2>推移<span>${md(ws[0])}の週から${ws.length}週</span></h2><div class="rseg sm" role="group" aria-label="期間">${rng}</div></div>
<div class="card"><h3>生産性</h3><p class="mut sm">${cap}</p>${svg1}</div>
<div class="two"><div class="card"><h3>週ごとの獲得件数</h3><p class="mut sm">${tg != null ? `目標${tg}件の月は、週${pace}件ほどが目安です` : '月間目標が未入力のため、目安は出せません'}</p>${svg2}</div>
<div class="card"><h3>約束の達成</h3><p class="mut sm">緑は実行済、黄は一部実行、赤は未着手、灰色は未入力</p>${ach || '<p class="empty-note">この期間の約束はありません。</p>'}</div></div></div>${monthCal(t, w, true)}`;
  }

  /* ---------- 基本情報 ---------- */
  function tabInfo(t, w) {
    const x = nums(t.id, w), j = judge(t.id, w), c = clsOf(t.id, w), mo = monthOf(w);
    const ed = (f) => (S.master.added[t.id] ? `master.added.${t.id}.${f}` : `master.edits.${t.id}.${f}`);
    if (!S.master.added[t.id] && S.master.edits[t.id] == null) S.master.edits[t.id] = {};
    ['name', 'dept', 'label', 'join', 'start', 'subId'].forEach((f) => { if (getP(ed(f)) === undefined) setP(ed(f), t[f] ?? ''); });
    if (getP(ed('main')) === undefined) setP(ed('main'), mainOf(t));
    if (INV && IV.st === 'idle') loadInvites(); // 招待メンバーの表示名も主担当の候補に出す（管理者だけ読める）
    const osel = (k, path) => `<div class="osel">${optSel(k, getP(path), `class="ps oselx" id="${pidOf(path)}" data-b="${esc(path)}" data-log="${OPTL[k]}" data-r="1" aria-label="${OPTL[k]}"`)}${k === 'dept' ? '<button type="button" class="lnk opbtn" data-a="boxOrg" data-k="dept">箱を管理</button></div>' : `<button type="button" class="lnk opbtn" data-a="optOpen" data-k="${k}" aria-expanded="${(S.ui.opo || {})[k] ? 'true' : 'false'}">${(S.ui.opo || {})[k] ? '選択肢の編集を閉じる' : '選択肢を編集'}</button></div>${(S.ui.opo || {})[k] ? optEd(k) : ''}`}`;
    const kv = (l, v, h) => `<div class="kv"><span class="k">${l}</span><div class="v">${v}${h ? `<small class="mut">${h}</small>` : ''}<em class="ing">入力中</em></div></div>`;
    const tk = `master.targets.${t.id}|${mo}`;
    if (getP(tk) === undefined) { const v0 = DS.ownTarget(t.id, mo); if (v0 != null) setP(tk, int(v0)); }
    const cmn = DS.commonTarget(mo);
    const per = S.master.pstd.per[t.id], as = autoStd(t.id, w);
    const cmp = (a, b, l1, l2, u) => (a == null || b == null ? `<b class="na">${a == null ? l1 + 'が未入力' : l2 + 'が未算出'}</b>` : a >= b ? `<b class="grn">${l2} ${u(b)} 以上</b>` : `<b class="red">${l2} ${u(b)} 未満</b>`);
    const segs = [['', '自動判定に従う'], ['normal', '通常'], ['watch', '要注意'], ['focus', '重点']].map(([k, l]) => `<button type="button" data-a="setCls" data-tid="${t.id}" data-v="${k}"${(S.master.cls[t.id] || '') === k ? ' class="on" aria-pressed="true"' : ' aria-pressed="false"'}>${l}</button>`).join('');
    const log = (S.master.log[t.id] || []);
    return `<div class="info"><div class="il">
<section class="sec"><div class="sh"><h3>本人のこと</h3></div>
${kv('名前', ie(ed('name'), { label: '名前', log: '名前', r: 1 }))}${kv(OPTL.dept, osel('dept', ed('dept')), '左の一覧でまとめる箱です')}${kv(OPTL.label, osel('label', ed('label')), '箱とは別に、1人に1つ付けます')}${kv('入社日', ie(ed('join'), { type: 'date', label: '入社日', log: '入社日', r: 1 }), '年・月・日を選べます')}${kv('稼働開始日', ie(ed('start'), { type: 'date', label: '稼働開始日', log: '稼働開始日' }))}
${kv('主担当', osel('main', ed('main')))}${kv('サブ担当', ie(ed('subId'), { label: 'サブ担当', log: 'サブ担当' }))}</section>
<section class="sec"><div class="sh"><h3>目標と基準</h3></div><p class="mut sm">空いている値や欄を押すと、その場で書き換えられます。</p>
${kv(`${mLabel(mo)}の月間目標`, `${ie(tk, { int: 1, label: '月間目標', cls: 'n', ph: cmn != null ? `共通 ${int(cmn)}` : '未入力', log: `${mLabel(mo)}の月間目標`, r: 1 })}<span class="unit">件</span>`)}
${kv('月間目標の設定元', `<span>${num(getP(tk)) ? ((S.master.targetManual || {})[`${t.id}|${mo}`] ? '画面で入れた月間目標を使っています。空にすると、次の自動集計でMV日報の計画に戻ります' : ((S.master.mvSync || {}).targets || {})[`${t.id}|${mo}`] === getP(tk) ? 'MV日報の計画を使っています。書き換えると、入れた値を優先します' : 'この人の月間目標を使っています。空にすると全員共通の値を使います') : cmn != null ? `全員共通の月間目標（${int(cmn)}件）を使っています` : '未入力です。MV日報の計画から自動で入ります。ここか月間目標の画面でも入れられます'}</span>`)}
${kv('生産性の基準値', `<b>${as == null ? '未算出' : as.toFixed(2)}</b><small class="mut">${as == null ? '月間目標と予定稼働日数（月間）がそろうと自動で計算します' : `月間目標 ${x.tg}件を予定稼働日数 ${x.planned}日で割った値です`}${num(per) ? '。今はこの人だけの基準値を使っています' : ''}</small>`)}
${kv('この人だけの基準値', `${ie(`master.pstd.per.${t.id}`, { num: 1, label: 'この人だけの基準値', cls: 'n', ph: '未設定', log: 'この人だけの基準値', r: 1 })}`, '入れると、自動計算の基準値より優先されます')}</section>
<section class="sec"><div class="sh"><h3>区分</h3></div>
${kv('自動判定', `${badge(j.c)}<small class="mut">${esc(j.why.join('、') || '生産性・着地予測ともに基準を満たしています')}</small>`)}
${kv('手動で決める区分', `<div class="rseg" role="group" aria-label="手動で決める区分">${segs}</div>`)}
${kv('今の表示', `${badge(c.c)}<small class="mut">${c.manual ? '手動で決めているので、自動判定より優先しています' : '手動で決めていないので、自動判定をそのまま表示しています'}</small>`)}</section>
</div><aside class="ir"><h3>区分の決まり方</h3><div class="rule">
<div class="rl2"><span>生産性 ${x.prod == null ? '未入力' : x.prod.toFixed(2)}</span>${cmp(x.prod, x.std, '生産性', '基準', (v) => v.toFixed(2))}</div>
<div class="rl2"><span>着地予測 ${x.fc == null ? '未算出' : x.fc + '件'}</span>${x.tg == null ? '<b class="red">月間目標が未入力</b>' : x.fc == null ? '<b class="red">着地予測が未算出</b>' : cmp(x.fc, x.tg, '着地予測', '月間目標', (v) => v + '件')}</div>
<div class="rl2 j"><span>自動判定</span>${badge(j.c)}</div></div>
<p class="sm">生産性が基準値以上で、着地予測が月間目標以上のときだけ「通常」になります。どちらか一方でも下回るか、値が入っていないと「要注意」です。重点は手動で選びます。</p>
<h3>変更の記録</h3>${log.length ? `<ul class="log">${log.slice(0, 8).map((l) => `<li><span>${l.ts ? fmtTs(l.ts) : md(l.at)}</span>${esc(l.text)}</li>`).join('')}</ul>` : '<p class="mut sm">変更の記録はまだありません。</p>'}
<p class="mut sm">${lastSaved(t)}</p></aside></div>`;
  }

  /* ---------- 管理終了 ---------- */
  const REASON = { indep: '独り立ち', transfer: '異動', quit: '退職', other: 'その他' };
  const RDESC = { indep: '目標を自分で追える', transfer: '担当や部署が変わる', quit: '会社を離れる', other: 'メモに理由を書く' };
  function handDefault(t, w) {
    const all = Object.values(S.prom).filter((p) => p.tid === t.id && p.wk < w).reverse();
    const good = all.find((p) => (resOf(p) || {}).v === 'done');
    const sup = Object.values(S.prom).filter((p) => p.tid === t.id && p.who !== 'self').pop();
    const x = nums(t.id, w);
    return {
      st: good ? `「${good.what}」ができている` : '',
      rm: rec(t.id, w).issue || '',
      su: sup ? sup.what : '',
      nu: `生産性 ${x.prod == null ? '未入力' : x.prod.toFixed(2)}、着地予測 ${x.fc == null ? '未算出' : x.fc + '件'}（目標 ${x.tg == null ? '未入力' : x.tg + '件'}）`,
    };
  }
  function tabEnd(t, w) {
    const e = endOf(t.id);
    if (e) {
      return `<div class="endv"><div class="el"><section class="sec"><div class="sh"><h3>管理終了の記録</h3></div>
<div class="kv"><span class="k">理由</span><div class="v">${esc(REASON[e.reason] || 'その他')}</div></div><div class="kv"><span class="k">稼働開始日</span><div class="v">${ymd(e.start) || '未入力'}</div></div><div class="kv"><span class="k">管理終了日</span><div class="v">${ymd(e.end)}</div></div>
<div class="kv"><span class="k">終了メモ</span><div class="v">${esc(e.memo || e.summary || '') || '<span class="mut">なし</span>'}</div></div>
<div class="kv"><span class="k">終了時の結果</span><div class="v">${esc(e.final || '') || '<span class="mut">なし</span>'}</div></div></section>
<section class="sec"><div class="sh"><h3>引き継ぎ</h3></div><div class="hand">${[['強み', e.strengths], ['残っている課題', e.remaining], ['続けたい支援', e.support], ['直近の数字', e.final]].map(([k, v]) => `<div><span>${k}</span><p>${esc(v || '') || '<span class="mut">なし</span>'}</p></div>`).join('')}</div></section></div>
<aside class="er"><h3>管理に戻すとき</h3><p class="sm">「管理に戻す」を押すと、記録はそのままで左の人物リストに戻ります。</p><button type="button" class="btn sec" data-a="restore" data-tid="${t.id}">管理に戻す</button></aside></div>`;
    }
    const d = (S.ui.end[t.id] = Object.assign({ reason: '', end: TODAY, memo: '' }, S.ui.end[t.id] || {}));
    const hd = handDefault(t, w);
    ['st', 'rm', 'su', 'nu'].forEach((k) => { if (d[k] == null) d[k] = hd[k]; });
    const P = `ui.end.${t.id}`;
    return `<div class="endv"><div class="el">
<section class="sec"><div class="sh"><h3>管理を終了する理由</h3></div><p class="mut sm">一つ選んでください。</p><div class="rc" id="reasons" role="radiogroup" aria-label="管理を終了する理由">${Object.entries(REASON).map(([k, l]) => `<button type="button" role="radio" aria-checked="${d.reason === k}" class="rcd${d.reason === k ? ' on' : ''}" data-a="reason" data-tid="${t.id}" data-v="${k}"><b>${l}</b><small>${RDESC[k]}</small></button>`).join('')}</div></section>
<section class="sec"><div class="sh"><h3>終了の内容</h3></div><div class="kv"><span class="k">稼働開始日</span><div class="v">${ymd(t.start) || '未入力'}</div></div><div class="kv"><span class="k">管理終了日</span><div class="v">${ie(`${P}.end`, { type: 'date', label: '管理終了日', cls: 'boxed' })}</div></div></section>
<section class="sec"><div class="sh"><h3>終了メモ</h3></div><textarea class="memo" maxlength="${LIM.text}" id="${pidOf(P + '.memo')}" data-b="${P}.memo" rows="2" placeholder="空いている欄を押して、終了の理由や様子を書く" aria-label="終了メモ">${esc(d.memo)}</textarea></section>
<section class="sec"><div class="sh"><h3>引き継ぎの下書き</h3></div><p class="mut sm">この箱の記録から下書きを作っています。押すとその場で直せます。</p>
<div class="hand">${[['強み', 'st'], ['残っている課題', 'rm'], ['続けたい支援', 'su'], ['直近の数字', 'nu']].map(([l, k]) => `<div><span>${l}</span>${ce(`${P}.${k}`, '空いている欄を押して書く', { cls: 'hv', label: l })}</div>`).join('')}</div></section>
</div><aside class="er"><h3>終了したあとの扱い</h3><p class="qt">過去の週の記録、推移、メモはこの箱に残ります。管理終了の一覧からいつでも見られます。</p>
<p class="sm">終了すると、左の人物リストと今週の面談の対象から外れ、「管理終了」の保管場所に移ります。</p>
<h3>管理に戻すとき</h3><p class="sm">管理終了の一覧でこの人の箱を開き、「管理に戻す」を押すと、記録はそのままで左の人物リストに戻ります。</p></aside>
<div class="endfoot"><span class="mut sm">終了した直後なら、画面の通知から取り消せます。</span><button type="button" class="btn danger" data-a="endIt" data-tid="${t.id}">この人の管理を終了する</button></div></div>`;
  }

  /* ---------- 管理終了の一覧・月間目標 ---------- */
  let endTab = 'all'; // 理由別のタブ。画面を開いている間だけ持ち、共有しない
  const rsnOf = (e) => (REASON[e.reason] ? e.reason : 'other');
  /**
   * 稼働開始日から管理終了日までの累計（目標・実績・稼働日数・生産性）と、最後の着地予測。
   * 週の記録には「その週の値」（wins・wkWorked）と「その月の累計」（cum・worked）が両方あるので、足すと二重になる。
   * 月ごとに、前の週までの累計＋その週の値と、入っている月の累計を比べて大きい方を採り（手で直した月の累計はその値を採る）、月の値だけを合計する。
   * 目標は、稼働開始の月から管理終了の月までの月間目標の合計（途中で始まった月・終わった月も1か月分で数える）。
   */
  function endTotals(t, e) {
    const start = String(e.start || t.start || '').slice(0, 10), end = String(e.end || '').slice(0, 10) || TODAY;
    const keys = Object.keys(S.master.metrics || {}).filter((k) => k.slice(0, k.lastIndexOf('|')) === t.id).map((k) => k.slice(k.lastIndexOf('|') + 1));
    const ws = [...new Set(WEEKS.concat(keys))].sort().filter((w) => w <= end && (!start || add(w, 6) >= start) && met(t.id, w));
    const M = {};
    let fc = null, fcMo = '';
    const step = (o, k, week, cum, man) => {
      if (num(cum) && man) { o[k] = int(cum); return; }
      if (!num(cum) && !num(week)) return;
      const run = (o[k] || 0) + (num(week) ? int(week) : 0);
      o[k] = num(cum) ? Math.max(int(cum), run) : run;
    };
    ws.forEach((w) => {
      const m = met(t.id, w), mo = m.month || monthOf(w), o = (M[mo] = M[mo] || { act: null, days: null });
      const wins = num(m.wins) ? m.wins : Array.isArray(m.hitDays) && m.hitDays.length ? hitSum(hitCnt(m)) : null;
      step(o, 'act', wins, m.cum, isMan(m, 'cum'));
      step(o, 'days', m.wkWorked, m.worked, isMan(m, 'worked'));
      if (num(m.fc)) { fc = int(m.fc); fcMo = mo; }
    });
    // 記録の無い以前の人は、終了時に書き残した文の着地予測を読む
    if (fc == null) { const g = String(e.final || '').match(/着地予測\s*(\d+)\s*件/); if (g) fc = +g[1]; }
    const from = start ? start.slice(0, 7) : Object.keys(M).sort()[0] || '';
    if (from) for (let mo = from, n = 0; mo <= end.slice(0, 7) && n < 240; mo = add(mo + '-28', 7).slice(0, 7), n++) M[mo] = M[mo] || { act: null, days: null };
    const mos = Object.keys(M).sort();
    mos.forEach((mo) => { const g = DS.target(t.id, mo); M[mo].tg = num(g) ? int(g) : null; });
    const sum = (k) => { const v = mos.map((mo) => M[mo][k]).filter(num); return v.length ? v.reduce((a, x) => a + x, 0) : null; };
    const tg = sum('tg'), act = sum('act'), days = sum('days');
    const lack = (k) => mos.filter((mo) => M[mo][k] == null).length;
    return { tg, act, days, prod: act != null && days ? act / days : null, fc, fcMo, mos, M, lack: { tg: lack('tg'), act: lack('act'), days: lack('days') } };
  }
  function endRow({ t, e, x }) {
    const r = rsnOf(e), u = (v, s) => (v == null ? '<span class="mut">未入力</span>' : `<b>${v}</b>${s}`);
    const cell = (l, v, sub, c) => `<div class="ec ${c || ''}" role="cell"><span class="ecl" aria-hidden="true">${l}</span><span class="ecv">${v}</span>${sub ? `<small>${sub}</small>` : ''}</div>`;
    const miss = (k) => (x[k] != null && x.lack[k] ? `${x.lack[k]}か月 未入力` : '');
    const tip = x.mos.map((mo) => { const o = x.M[mo], f = (v, s) => (v == null ? '未入力' : v + s); return `${mo.replace('-', '/')}　目標 ${f(o.tg, '件')}　実績 ${f(o.act, '件')}　稼働 ${f(o.days, '日')}`; }).join('\n');
    return `<div class="er2" role="row" data-tid="${t.id}"><div class="ec e-nm" role="cell"><b>${esc(t.name)}</b></div>
<div class="ec e-rs" role="cell"><span class="rpill ${r}">${REASON[r]}</span></div>
${cell('稼働開始', ymd(e.start || t.start) || '<span class="mut">未入力</span>')}${cell('管理終了', ymd(e.end) || '<span class="mut">未入力</span>')}
${cell('累計目標', u(x.tg, '件'), miss('tg'), 'ecn e-tg')}${cell('累計実績', u(x.act, '件'), miss('act'), 'ecn e-act')}
${cell('累計生産性', x.prod == null ? '<span class="mut">未算出</span>' : `<b>${x.prod.toFixed(2)}</b>`, `稼働 ${x.days == null ? '未入力' : x.days + '日'}${miss('days') ? `<br>${miss('days')}` : ''}`, 'ecn e-pr')}
${cell('最終着地予測', x.fc == null ? '<span class="mut">未算出</span>' : `<b>${x.fc}</b>件`, x.fc != null && x.fcMo ? `${mLabel(x.fcMo)}分` : '', 'ecn e-fc')}
<div class="ec e-op" role="cell"><a class="go" href="${hp(t.id, 'end')}" aria-label="${esc(t.name)}さんの箱を開く"${tip ? ` title="${esc('月別の内訳\n' + tip)}"` : ''}>箱を開く${CHEV(1)}</a></div></div>`;
  }
  function viewEnded() {
    const list = Object.entries(S.master.ended).map(([tid, e]) => ({ t: DS.trainee(tid), e })).filter((x) => x.t).sort((a, b) => (a.e.end < b.e.end ? 1 : -1));
    list.forEach((x) => { x.x = endTotals(x.t, x.e); });
    const cnt = (k) => list.filter((x) => k === 'all' || rsnOf(x.e) === k).length, n = list.length;
    const acts = list.map((x) => x.x.act).filter(num), total = acts.length ? acts.reduce((a, v) => a + v, 0) : null;
    const kpi = (k, l, v, s, sub) => `<div class="ek ${k}"><span>${l}</span><p>${v == null ? `<em>${s}</em>` : `<b>${v}</b>${s}`}</p>${sub ? `<small>${sub}</small>` : ''}</div>`;
    const shown = list.filter((x) => endTab === 'all' || rsnOf(x.e) === endTab);
    const tabs = [['all', 'すべて']].concat(Object.entries(REASON)).map(([k, l]) => `<button type="button" role="tab" id="etab_${k}" aria-controls="elist" aria-selected="${k === endTab}" class="etab ${k}${k === endTab ? ' on' : ''}" data-a="endTab" data-v="${k}">${l} (${cnt(k)})</button>`).join('');
    const head = ['名前', '理由', '稼働開始', '管理終了', '累計目標', '累計実績', '累計生産性', '最終着地予測', '操作'];
    const body = shown.length ? `<div class="etbl" role="table" aria-label="管理を終了した人の成果"><div class="eth" role="row">${head.map((h, i) => `<span role="columnheader"${i >= 4 && i <= 7 ? ' class="ecn"' : ''}>${h}</span>`).join('')}</div>${shown.map(endRow).join('')}</div>
<p class="enote mut sm">累計は、稼働開始日から管理終了日までの記録を月ごとにまとめた合計です。目標は開始月から終了月までの月間目標の合計（途中の月も1か月分）、生産性は累計実績÷実稼働日数の合計です。記録の無い月は含みません。</p>`
      : `<p class="empty-note">${n ? `「${REASON[endTab]}」で管理を終了した人はいません。「すべて」を押すと全員が出ます。` : '管理を終了した人はいません。'}</p>`;
    return `<section class="box page"><header class="ph2"><h1>管理終了</h1><p class="mut sm">管理を終了した人の箱です。開くと、過去の週・推移・メモをそのまま見られます。「管理に戻す」で人物リストに戻せます。</p></header>
<div class="ekpi" aria-label="管理終了の集計">${kpi('all', '管理終了 合計', n, '名')}${kpi('indep', '独り立ち', cnt('indep'), '名')}${kpi('transfer', '異動', cnt('transfer'), '名')}${kpi('quit', '退職', cnt('quit'), '名')}${kpi('rate', '独り立ち率', n ? Math.round((cnt('indep') / n) * 100) : null, n ? '%' : '未算出')}${kpi('sum', '累計獲得件数', total, total == null ? '未入力' : '件', total != null && acts.length < n ? `未入力 ${n - acts.length}名を除く` : '')}</div>
<div class="etabs" role="tablist" aria-label="理由で絞り込む">${tabs}</div>
<div class="elist" id="elist" role="tabpanel" aria-labelledby="etab_${endTab}">${body}</div></section>`;
  }
  function viewTargets() {
    const w = S.ui.week, mo = monthOf(w);
    const ts = activeAt(w), cmn = DS.commonTarget(mo);
    if (getP(`master.tgdef.${mo}`) === undefined && cmn != null) setP(`master.tgdef.${mo}`, int(cmn)); // 前の月の共通値を引き継いで見せる
    return `<section class="box page"><header class="ph2"><h1>月間目標と基準<span>${mLabel(mo)}</span></h1><p class="mut sm">入れた値はその場で保存されます。区分の自動判定にすぐ反映されます。生産性の基準値は、月間目標を予定稼働日数で割って自動で計算します。</p></header>
<div class="pad"><div class="kv wide"><span class="k">${mLabel(mo)}の月間目標（全員共通）</span><div class="v">${ie(`master.tgdef.${mo}`, { int: 1, label: '月間目標（全員共通）', cls: 'n boxed', ph: '未入力', r: 1 })}<span class="unit">件</span><small class="mut">この人の月間目標が空の人は、この値を使います</small></div></div>
<div class="tl"><div class="th"><span>名前</span><span>${mLabel(mo)}の月間目標</span><span>予定稼働日数<br>（月間）</span><span>基準値<br>（自動）</span><span>この人だけの<br>基準値</span><span>着地予測</span><span>今の区分</span></div>
${ts.length ? '' : '<p class="empty-note">まだ新人が登録されていません。</p>'}${ts.map((t) => { const tk = `master.targets.${t.id}|${mo}`; if (getP(tk) === undefined) { const v0 = DS.ownTarget(t.id, mo); if (v0 != null) setP(tk, int(v0)); } const x = nums(t.id, w), as = autoStd(t.id, w), np = x.planned == null; return `<div class="tr2${np ? ' need' : ''}"><a href="${hp(t.id, 'info')}">${esc(t.name)}</a><span data-l="月間目標">${ie(tk, { int: 1, label: `${t.name}の月間目標`, cls: 'n boxed tg', ph: cmn != null ? `共通 ${int(cmn)}` : '未入力', r: 1 })}<span class="unit">件</span></span><span data-l="予定稼働日数"><input class="ie boxed n pld" type="text" inputmode="numeric" autocomplete="off" data-num="planned" data-tid="${t.id}" data-t="int" value="${np ? '' : x.planned}" placeholder="未入力" aria-label="${esc(t.name)}の予定稼働日数（月間）"${np ? ` aria-describedby="pn_${t.id}"` : ''}><span class="unit">日</span></span><span data-l="基準値（自動）" class="ast">${as == null ? '未算出' : as.toFixed(2)}</span><span data-l="この人だけの基準値">${ie(`master.pstd.per.${t.id}`, { num: 1, label: `${t.name}だけの基準値`, cls: 'n boxed', ph: '未設定', r: 1 })}</span><span data-l="着地予測">${x.fc == null ? '未算出' : x.fc + '件'}</span><span>${badge(clsOf(t.id, w).c)}</span>${np ? `<p class="pneed" id="pn_${t.id}">予定稼働日数が未入力です（基準値・着地予測は未算出）</p>` : ''}</div>`; }).join('')}</div>
<div class="opsec"><h2 class="oph">所属の箱・区分ラベル・主担当の選択肢</h2><p class="mut sm">人を追加と基本情報で選ぶ選択肢です。追加と削除ができ、管理者全員で共通です。</p><div class="opgrid">${optEd('dept')}${optEd('label')}${optEd('main')}</div></div></div></section>`;
  }

  /* ---------- 招待メンバー（管理者だけ） ---------- */
  const IV = { st: 'idle', list: [], email: '', name: '' };
  const OWNER = String(MV.OWNER_EMAIL || '').toLowerCase();
  function loadInvites() {
    IV.st = 'loading';
    const again = () => {
      if (document.querySelector('.modal')) return;
      if (view === 'invites' || (view === 'box' && tab === 'info' && !editing())) render();
    };
    INV.list().then((l) => { IV.list = l; IV.st = 'ok'; again(); }).catch(() => { IV.st = 'err'; again(); });
  }
  /** 主担当の候補：招待メンバーの表示名、共有している担当者名、今の主担当、ログイン中の自分 */
  function people() {
    const out = [];
    const put = (n) => { n = String(n || '').trim(); if (n && !out.includes(n)) out.push(n); };
    (S.master.people || []).forEach(put);
    IV.list.forEach((x) => put(x.name));
    DS.trainees().forEach((t) => put(mainOf(t)));
    put(ME);
    return out;
  }
  function viewInvites() {
    if (IV.st === 'idle') loadInvites();
    const others = IV.list.filter((x) => x.email !== OWNER).sort((a, b) => (a.email < b.email ? -1 : 1));
    const row = (x, own) => `<div class="ivr"><span class="ivn">${av(x.name || x.email)}<b>${x.name ? esc(x.name) : '<span class="mut">Googleアカウント名を使用</span>'}</b></span><span class="ive">${esc(x.email)}</span><span class="ivk">${own ? '<span class="tag own">管理者</span>' : '<span class="tag">招待済み</span>'}</span><span class="iva">${own ? '<span class="mut sm">外せません</span>' : `<button type="button" class="btn sec sm" data-a="invDel" data-em="${esc(x.email)}">招待を外す</button>`}</span></div>`;
    const ownRow = row({ email: OWNER, name: (IV.list.find((x) => x.email === OWNER) || {}).name || (SES.owner ? ME : '片桐') }, true);
    const list = IV.st === 'loading' || IV.st === 'idle' ? '<p class="empty-note">読み込んでいます</p>' : IV.st === 'err' ? '<p class="empty-note">招待メンバーを読み込めませんでした。<button type="button" class="lnk" data-a="invReload">もう一度読み込む</button></p>' : ownRow + (others.map((x) => row(x, false)).join('') || '<p class="empty-note">まだ誰も招待していません。下の欄から追加してください。</p>');
    return `<section class="box page" id="invites"><header class="ph2"><h1>招待メンバー</h1><p class="mut sm">ここに登録したGoogleアカウントだけが、ログインしてこのアプリを使えます。登録していないアカウントでは、ログインしても中身は表示されません。</p></header>
<div class="pad">
<section class="ivs"><h3>共有するURL</h3><p class="mut sm">招待した人には、このURLを伝えてください。登録したメールアドレスのGoogleアカウントでログインすると使えます。</p>
<div class="urlrow"><code id="appurl">${esc(MV.APP_URL || '')}</code><button type="button" class="btn sec sm" data-a="copyUrl">URLをコピー</button></div></section>
<section class="ivs"><h3>メンバー${IV.st === 'ok' ? `<span class="mut sm">${others.length + 1}名</span>` : ''}</h3><p class="mut sm">表示名は、メモ・記入者・主担当の名前として画面に出ます。</p><div class="ivl">${list}</div></section>
<section class="ivs"><h3>招待を追加</h3><p class="mut sm">Googleアカウントのメールアドレスと、画面に出す氏名を入れてください。表示名を空けたときは、その人がログインしたときのGoogleアカウント名を使います。</p>
<div class="ivf"><label><span>メールアドレス</span><input class="ie boxed" type="email" inputmode="email" autocomplete="off" maxlength="${LIM.mail}" data-iv="email" value="${esc(IV.email)}" placeholder="例：name@example.com" aria-label="招待するメールアドレス"></label>
<label><span>表示名</span><input class="ie boxed" maxlength="${LIM.name}" data-iv="name" value="${esc(IV.name)}" placeholder="例：原" aria-label="表示名"></label>
<button type="button" class="btn" data-a="invAdd">招待に追加</button></div></section>
<section class="ivs" id="datasec"><h3>データの管理</h3><p class="mut sm">${S.master.blank ? `今は実運用のデータです（${md(S.master.since)}の週から）。` : '今は試作の架空データです。実際の新人さんを登録して使い始めるときは、試作データを消して空から始めてください。'}</p>
<div class="dbtns">${S.master.blank ? '' : '<button type="button" class="btn danger" data-a="blank">試作データをすべて消して空から始める</button>'}<button type="button" class="btn sec" data-a="reset">試作データに戻す</button></div></section>
</div></section>`;
  }
  /* ---------- 日報から入れた記録の表示 ---------- */
  const IMPF = [['wkWorked', '今週の出勤日数', '日'], ['worked', '実稼働日数（月間）', '日'], ['wins', '獲得件数', '件'], ['prod', '生産性', ''], ['planned', '予定稼働日数（月間）', '日'], ['cum', '今月の獲得件数', '件'], ['fc', '着地予測', '件'], ['face', '対面件数', '件'], ['inHome', '宅内商談件数', '件'], ['solo', '単独', '件'], ['assist', '上司サポートあり', '件'], ['winDays', '契約できた日数', '日']];
  const IMPL = Object.fromEntries(IMPF.map(([k, l, u]) => [k, [l, u]]));
  const nfkc = (s) => String(s || '').normalize('NFKC');
  const nospace = (s) => nfkc(s).replace(/\s+/g, '');
  const impText = (tid, w) => { const r = rec(tid, w); return r.imp ? `日報から反映：${r.imp.name} ${fmtTs(r.imp.ts)}` : ''; };

  /* ---------- MV日報との連携（毎朝の自動集計。scripts/sync-mv-nippo.mjs） ---------- */
  const mvOf = (tid, mo) => DS.mv(tid, mo);
  function mvCalc(t, w) {
    const mo = monthOf(w), ms = [add(mo + '-01', -1).slice(0, 7), mo, add(mo + '-01', 31).slice(0, 7)];
    return MV.nippo.calc({ month: mo, week: w, entry: mvOf(t.id, mo), rows: ms.flatMap((x) => MV.nippo.rowsOf(mvOf(t.id, x), x)), fb: metP(t.id, w) || {}, target: tgOf(t.id, w) });
  }
  const supKey = (tid, w) => tid + '|' + monthOf(w);
  const supOf = (tid, w) => (S.master.sup || {})[supKey(tid, w)] || {};
  const mvAt = () => { const a = (S.master.mvSync || {}).at; return typeof a === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(a) ? a : ''; };
  /** 連携の状態：自動連携中・更新が止まっている（前日より前）・未連携・見本 */
  function mvState() {
    const at = mvAt(), hm = at ? md(at.slice(0, 10)) + ' ' + at.slice(11, 16) : '';
    if (!at) return S.master.blank ? { c: 'off', t: 'MV日報 未連携', s: '', h: '自動集計の記録がまだありません' } : { c: 'demo', t: 'MV日報 連携の見本', s: '数字は例示', h: '数字はすべて例示です' };
    // 人を追加したときの即時取得で最終更新が新しくても、毎朝の全員分の集計が止まっていれば知らせる
    const all = (S.master.mvSync || {}).allAt;
    if ((typeof all === 'string' && all ? all : at).slice(0, 10) < add(DS.realToday(), -1)) return { c: 'late', t: 'MV日報 更新停止中', s: hm, h: '毎朝の自動集計が止まっています。最終更新：' + fmtTs(at) };
    return { c: 'ok', t: 'MV日報 連携中', s: hm, h: '最終更新：' + fmtTs(at) };
  }
  const mvStat = () => { const x = mvState(); return `<div class="mvst ${x.c}" id="mvst" role="status" title="${esc(x.h)}"><b><i aria-hidden="true"></i>${x.t}</b><span>${x.s}</span></div>`; };
  /** 氏名の右に出す、その人の実績が入っているかどうか */
  function mvPill(t, w) {
    const e = mvOf(t.id, monthOf(w)), at = e && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(e.at) ? e.at : '';
    if (!e) return `<span class="mvpl off">${(S.master.mvQueue || []).some((x) => x.tid === t.id) ? 'MV日報から取得待ち' : 'MV日報の実績は未取得'}</span>`;
    return !at ? '<span class="mvpl off">MV日報の見本データ</span>' : `<span class="mvpl"><b>MV日報から自動取得済み</b>${fmtTs(at)} 時点</span>`;
  }
  const mvSec = (t, w) => MV.nippo.section({ o: mvCalc(t, w), sup: supOf(t.id, w), tid: t.id, tab: S.ui.mvTab, ro: !!endOf(t.id), tag: mvOf(t.id, monthOf(w)) ? '<em class="mvtag">手入力不要</em>' : '' });
  /** サポートありの手入力（獲得のみ。その月の合計）。自動計算だけを描き直し、入力中の欄はそのままにする */
  function saveSup(el) {
    const tid = el.dataset.tid, w = S.ui.week, k = el.dataset.sup, t = DS.trainee(tid);
    if (!t || endOf(tid) || !['wins'].includes(k)) return;
    const raw = nfkc(el.value).trim(), n = raw === '' ? null : Number(raw);
    if (n != null && (!Number.isInteger(n) || n < 0 || n > LIM.num)) { el.classList.add('bad'); toast('サポートありは0以上の整数で入れてください（例：3）'); return; }
    el.classList.remove('bad'); el.value = n == null ? '' : String(n);
    const key = supKey(tid, w), cur = supOf(tid, w);
    if ((num(cur[k]) ? cur[k] : null) === n) return;
    S.master.sup = Object.assign({}, S.master.sup, { [key]: Object.assign({}, cur, { [k]: n, by: ME, ts: nowTs() }) });
    save();
    const a = document.getElementById('supauto'); if (a) a.innerHTML = MV.nippo.supportHtml(mvCalc(t, w), supOf(tid, w));
    schedGuide();
  }
  /** 氏名紐付け：週次面談の新人と、MV日報の氏名・番号の対応。毎朝の自動集計がこの対応を使う */
  function openMvMap() {
    if (document.querySelector('.modal')) return;
    const ts = DS.trainees().filter((t) => !endOf(t.id)), M = S.master.mvMap || {}, mo = monthOf(S.ui.week);
    const m = document.createElement('div');
    m.className = 'modal';
    m.innerHTML = `<form class="mdl mpm" role="dialog" aria-modal="true" aria-labelledby="mdlt" novalidate><h2 id="mdlt">氏名紐付け</h2><p class="mut sm">MV日報での氏名を確かめて保存すると、その人だけを毎朝の自動集計の対象にします。同姓同名の人がいるときは、番号（personId）も入れてください。氏名と番号を空にすると紐付けを外します。</p>
<div class="mpl"><div class="mph"><span>新人</span><span>MV日報の氏名</span><span>番号（任意）</span><span>実績</span></div>${ts.map((t) => { const x = M[t.id], e = mvOf(t.id, mo); return `<div class="mpr" data-tid="${esc(t.id)}"><b>${esc(t.name)}</b><input class="ie boxed" data-mp="name" maxlength="${LIM.name}" value="${esc(x ? x.name : t.name)}" aria-label="${esc(t.name)}のMV日報の氏名" placeholder="MV日報の氏名" autocomplete="off"><input class="ie boxed" data-mp="id" maxlength="64" value="${esc(x ? x.id : '')}" aria-label="${esc(t.name)}の番号" placeholder="番号（任意）" autocomplete="off"><span class="mut sm">${!x ? '紐付け前' : e ? '取得済み' : '次の集計から'}</span></div>`; }).join('') || '<p class="mut sm">登録されている新人がいません</p>'}</div>
<p class="merr" role="alert"></p><div class="mda"><button type="button" class="btn sec" data-m="no">やめる</button><button type="submit" class="btn"${ts.length ? '' : ' disabled'}>この内容で紐付ける</button></div></form>`;
    document.body.appendChild(m);
    const close = () => { m.remove(); setTimeout(tryRemote, 0); }, err = m.querySelector('.merr');
    const f0 = m.querySelector('input'); if (f0) f0.focus();
    m.addEventListener('click', (e) => { if (e.target === m || e.target.closest('[data-m="no"]')) close(); });
    m.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
    m.addEventListener('input', (e) => { e.target.classList.remove('bad'); err.textContent = ''; });
    m.querySelector('form').addEventListener('submit', (e) => {
      e.preventDefault();
      const out = Object.assign({}, S.master.mvMap), seen = new Set(), bad = (el, msg) => { el.classList.add('bad'); el.focus(); err.textContent = msg; };
      for (const r of m.querySelectorAll('.mpr')) {
        const ni = r.querySelector('[data-mp="name"]'), ii = r.querySelector('[data-mp="id"]'), name = nfkc(ni.value).trim().replace(/\s+/g, ' '), id = nfkc(ii.value).trim();
        if (!name && !id) { delete out[r.dataset.tid]; continue; }
        if (!name) return bad(ni, 'MV日報の氏名も入れてください');
        if (id && !/^[\w-]+$/.test(id)) return bad(ii, '番号は半角の英数字で入れてください');
        const k = id ? 'i:' + id : 'n:' + nospace(name);
        if (seen.has(k)) return bad(id ? ii : ni, id ? '同じ番号が2人に入っています' : '同じ氏名が2人います。番号で区別してください');
        seen.add(k); out[r.dataset.tid] = { name, id };
      }
      S.master.mvMap = out; save(); close(); render();
      toast('氏名の紐付けを保存しました。次の朝の自動集計から反映します');
    });
  }

  /* ---------- 人を追加（1人ずつ） ---------- */
  function openAdd() {
    if (document.querySelector('.modal')) return;
    if (INV && IV.st === 'idle') loadInvites();
    const f = mfOf(S.ui.week);
    const main0 = f && f !== NXF ? f : optsOf('main').includes(ME) ? ME : '';
    const m = document.createElement('div');
    m.className = 'modal';
    const OPED = (k) => (k === 'dept' ? ['箱を管理', '箱の管理を閉じる'] : ['選択肢を編集', '選択肢の編集を閉じる']);
    const selA = (k, name, cur) => optSel(k, cur, `class="ie boxed afsel" name="${name}" aria-label="${OPTL[k]}"`);
    const row = (k, name, cur) => `<span class="afo">${selA(k, name, cur)}<button type="button" class="lnk opbtn" data-m="opt" data-k="${k}" aria-expanded="false">${OPED(k)[0]}</button></span><span class="afed" data-k="${k}" hidden></span>`;
    m.innerHTML = `<form class="mdl af" role="dialog" aria-modal="true" aria-labelledby="mdlt" novalidate><h2 id="mdlt">人を追加</h2><p class="mut sm">1人ずつ登録します。氏名のほかは空けておき、あとから基本情報で直せます。</p>
<label><span>氏名<em class="req">必須</em></span><input class="ie boxed" name="name" maxlength="${LIM.name}" autocomplete="off" placeholder="氏名を入れる" aria-label="氏名"></label>
<div class="afl"><span class="afk">${OPTL.dept}</span>${row('dept', 'dept', '')}</div>
<div class="afl"><span class="afk">${OPTL.label}</span>${row('label', 'label', '')}</div>
<label><span>入社日</span><input class="ie boxed" name="join" type="date" autocomplete="off" aria-label="入社日"></label>
<div class="afl"><span class="afk">主担当</span>${row('main', 'main', main0)}</div>
<p class="aftg mut sm">月間目標はMV日報の計画から自動で入ります（登録後に数値を編集や基本情報から変更できます）</p>
<p class="merr" role="alert"></p>
<div class="mda"><button type="button" class="btn sec" data-m="no">やめる</button><button type="submit" class="btn">追加する</button></div></form>`;
    document.body.appendChild(m);
    const fm = m.querySelector('form'), err = m.querySelector('.merr');
    const close = () => { m.remove(); setTimeout(tryRemote, 0); };
    fm.elements.name.focus();
    /** 選択肢を編集したあと、選ぶ欄と編集の欄を描き直す（選んでいた値は残す） */
    const redraw = (k, focusIn) => {
      const sel = fm.elements[k], cur = sel.value;
      sel.outerHTML = selA(k, k, optsOf(k).includes(cur) ? cur : '');
      const ed = m.querySelector(`.afed[data-k="${k}"]`);
      if (!ed.hidden) ed.innerHTML = optEd(k);
      if (focusIn) { const i = ed.querySelector('.opin'); if (i) i.focus(); }
    };
    const addOpt = (k) => {
      const ed = m.querySelector(`.afed[data-k="${k}"]`), inp = ed.querySelector('.opin');
      const r = optAddV(k, inp.value);
      if (r.err) { inp.classList.add('bad'); inp.focus(); err.textContent = r.err; return; }
      const v = inp.value.trim().replace(/\s+/g, ' ');
      redraw(k, true); fm.elements[k].value = v; err.textContent = ''; toast(r.msg);
    };
    m.addEventListener('click', (e) => {
      if (e.target === m || e.target.closest('[data-m="no"]')) return close();
      const ob = e.target.closest('[data-m="opt"]');
      if (ob) { const k = ob.dataset.k, ed = m.querySelector(`.afed[data-k="${k}"]`); ed.hidden = !ed.hidden; ob.setAttribute('aria-expanded', String(!ed.hidden)); ob.textContent = OPED(k)[ed.hidden ? 0 : 1]; if (!ed.hidden) { ed.innerHTML = optEd(k); ed.querySelector('.opin').focus(); } return; }
      const a = e.target.closest('[data-a="optAdd"]');
      if (a) { e.preventDefault(); return addOpt(a.dataset.k); }
      const d = e.target.closest('[data-a^="op"]');
      if (d && /^op(Sel|Clr|Ask|No|Do)$/.test(d.dataset.a)) { e.preventDefault(); const msg = optAct(d.dataset.a, d.dataset.k, d.dataset.v); redraw(d.dataset.k); if (msg) { toast(msg); render(); } if (d.dataset.a === 'opAsk') m.querySelector(`.afed[data-k="${d.dataset.k}"] [data-a="opDo"]`)?.focus(); }
    });
    m.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') return close();
      if (e.key === 'Enter' && !e.isComposing && e.target.dataset && e.target.dataset.optin) { e.preventDefault(); addOpt(e.target.dataset.optin); }
    });
    m.addEventListener('input', (e) => { e.target.classList.remove('bad'); err.textContent = ''; });
    fm.addEventListener('submit', (e) => {
      e.preventDefault();
      const F = fm.elements, bad = (el, msg) => { el.classList.add('bad'); el.focus(); err.textContent = msg; };
      const name = F.name.value.trim().replace(/\s+/g, ' ');
      if (!name) return bad(F.name, '氏名を入れてください');
      if (name.length > LIM.name) return bad(F.name, `氏名は${LIM.name}文字以内で入れてください`);
      const join = parse({ dataset: { t: 'date' } }, F.join.value);
      if (join === undefined) return bad(F.join, '入社日をカレンダーから選んでください');
      const main = F.main.value.trim(), dept = F.dept.value.trim(), label = F.label.value.trim();
      let id; do { id = 'n' + ++S.seq; } while (DS.trainee(id) || S.master.added[id]);
      const ts = nowTs();
      S.master.added[id] = { id, code: '', name, dept, label, join: join || '', start: '', main, subId: '', by: ME, ts };
      // 月間目標は空のまま登録し、MV日報の計画から入れる。追加した人の分だけ、すぐに取り込むよう依頼する
      S.master.mvQueue = (S.master.mvQueue || []).filter((x) => x.tid !== id).concat({ tid: id, at: ts });
      if (main && !(S.master.people || []).includes(main)) S.master.people = (S.master.people || []).concat(main);
      addLog(id, `新人として登録（主担当 ${main || '未設定'}）`);
      if (S.ui.mf && (S.ui.mf === NXF || S.ui.mf !== main)) S.ui.mf = '';
      if (S.ui.lf && S.ui.lf !== (label || LNONE)) S.ui.lf = '';
      save(); m.remove();
      nav('box', id, 'now'); render();
      toast(`${name}さんを追加しました。MV日報の数字は自動で取り込みます`);
    });
  }
  function copyText(t) {
    if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(t);
    return new Promise((ok, ng) => {
      const ta = document.createElement('textarea'); ta.value = t; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      let r = false; try { r = document.execCommand('copy'); } catch (e) { r = false; }
      ta.remove(); r ? ok() : ng();
    });
  }

  /* ---------- 描画 ---------- */
  /* 開いている画面（view・新人・タブ）はURLに出さず、変数と履歴の状態と localStorage に持つ。
   * 履歴の状態：同じタブの再読み込みと「戻る」で使う。localStorage：開き直したときに使う。どちらも使えなければ変数だけで動く */
  const NAVK = 'mv_nav_v1';
  let navNow = '';
  const cleanUrl = () => location.pathname + location.search;
  function setNav(n) {
    view = ['targets', 'ended', 'invites'].includes(n.view) ? n.view : 'box';
    vtid = view === 'box' && typeof n.vtid === 'string' ? n.vtid : null;
    if (TABS.some((x) => x[0] === n.tab)) tab = n.tab; else if (view === 'box') tab = 'now';
  }
  /** 今の画面を覚える。push のときは「戻る」で前の画面に戻れるよう履歴を1つ足す（URLは同じまま） */
  function saveNav(push) {
    const n = { view, vtid, tab }, k = JSON.stringify(n);
    if (k === navNow && !location.href.includes('#')) return;
    try { history[push && k !== navNow ? 'pushState' : 'replaceState']({ mvNav: n }, '', cleanUrl()); } catch (e) { /* 履歴が使えなくても画面は動く */ }
    navNow = k;
    try { localStorage.setItem(NAVK, k); } catch (e) { /* 保存できないときは変数だけで持つ */ }
  }
  /** 画面を移る（描き直しは呼び出し側で行う） */
  function nav(v, id, tb) { setNav({ view: v, vtid: id, tab: tb }); route(); saveNav(true); }
  /** 以前のURL（#id=…・#p/…・#me/…・#targets・#ended・#invites）を画面に読み替える。どれでもなければ null */
  function parseHash(raw) {
    let h = raw.replace(/^#/, '');
    try { h = decodeURIComponent(h); } catch (e) { return null; }
    if (/^id=/.test(h)) { const q = new URLSearchParams(h); return { view: 'box', vtid: q.get('id'), tab: q.get('tab') }; }
    const [a, b, c] = h.split('/');
    if (['targets', 'ended', 'invites'].includes(a)) return { view: a };
    return a === 'p' || a === 'me' ? { view: 'box', vtid: b, tab: a === 'p' ? c : 'now' } : null;
  }
  const savedNav = () => { let n = history.state && history.state.mvNav; try { n = n || JSON.parse(localStorage.getItem(NAVK)); } catch (e) { /* 読めないときは最初の画面 */ } return isObj(n) ? n : null; };
  /** 開いたとき：以前のURLがあればその画面、なければ直前の画面。どちらでもURLから # 以降を消す */
  function startNav() { setNav(parseHash(location.hash) || savedNav() || {}); route(); saveNav(false); }
  /** 「戻る・進む」と、開いたまま以前のURLを入れたとき */
  function onNav() {
    const n = location.href.includes('#') ? parseHash(location.hash) : history.state && history.state.mvNav;
    if (n) setNav(n);
    route(); saveNav(false); render();
  }
  /** 開けない画面（管理者以外の招待メンバー、いなくなった新人）は、今週の面談の先頭に戻す */
  function route() {
    if (view === 'invites' && !(SES.owner && INV)) setNav({});
    if (vtid && !DS.trainee(vtid)) setNav({});
  }
  let lastKey = '';
  function render() {
    route();
    const w = S.ui.week;
    if (view === 'box' && (!vtid || (!endOf(vtid) && !activeAt(w).some((t) => t.id === vtid)))) {
      const g = groups(w);
      if (g.order.length) vtid = g.order[0].t.id;
    }
    saveNav(false);
    const key = view + vtid + tab;
    const sy = window.scrollY;
    let main = '';
    if (view === 'targets') main = viewTargets();
    else if (view === 'ended') main = viewEnded();
    else if (view === 'invites') main = viewInvites();
    else if (vtid) {
      const t = DS.trainee(vtid);
      let body = { now: tabNow, past: tabPast, trend: tabTrend, info: tabInfo, end: tabEnd }[tab](t, w);
      if (tab === 'now' && !rec(t.id, w).quiet) body = memoBtns(body, t, w);
      main = `${topbar(t.id, w)}<section class="box">${boxHead(t, w)}<div class="bb t-${tab}">${body}</div></section>`;
    } else if (!DS.trainees().some((t) => !endOf(t.id))) main = '<section class="box page"><div class="pad first"><h2>まだ新人が登録されていません</h2><p class="mut">「人を追加」から、1人ずつ登録してください。登録した人は左の一覧に出て、すぐ今週の面談を書けます。</p><button type="button" class="btn" data-a="addT">人を追加</button></div></section>';
    else if (lfOf(w)) main = '<section class="box page"><p class="empty-note">この区分の人はいません。「区分で絞り込み」を「すべて」に戻すと全員が出ます。</p></section>';
    else if (mfOf(w) === NXF) main = '<section class="box page"><p class="empty-note">来週の重点にしている人はいません。「全員」に戻すと全員が出ます。</p></section>';
    else main = '<section class="box page"><p class="empty-note">この週に面談する人はいません。</p></section>';
    root.innerHTML = `<div class="layout">${appbar(w)}${sidebar(w, vtid)}<main class="mainc">${main}</main></div>`;
    autosize(); applyQ(); if (view === 'targets') tlFocus();
    const ton = root.querySelector('.tabs a.on'); if (ton && ton.parentElement.scrollWidth > ton.parentElement.clientWidth) ton.parentElement.scrollLeft = Math.max(0, ton.offsetLeft - 40);
    if (key === lastKey) window.scrollTo(0, sy); else window.scrollTo(0, 0);
    lastKey = key;
    if (S.ui.focus) { const el = document.getElementById(S.ui.focus); S.ui.focus = null; if (el) { el.focus(); el.scrollIntoView({ block: 'center' }); placeEnd(el); } }
  }
  function placeEnd(el) {
    if (!el.isContentEditable) return;
    const r = document.createRange(); r.selectNodeContents(el); r.collapse(false);
    const s = window.getSelection(); s.removeAllRanges(); s.addRange(r);
  }
  function autosize() { root.querySelectorAll('textarea').forEach((t) => { t.style.height = 'auto'; t.style.height = t.scrollHeight + 2 + 'px'; }); }

  /* ---------- 通知・確認 ---------- */
  let toastTimer = null;
  function toast(msg, undo) {
    let el = document.getElementById('toast');
    if (!el) { el = document.createElement('div'); el.id = 'toast'; el.setAttribute('role', 'status'); document.body.appendChild(el); }
    el.innerHTML = `<span>${esc(msg)}</span>${undo ? '<button type="button" data-a="undo">取り消す</button>' : ''}<button type="button" class="x" data-a="closeToast" aria-label="通知を閉じる">閉じる</button>`;
    undoSnap = undo || null;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.remove(); undoSnap = null; }, undo ? 8000 : 4000);
  }
  let undoSnap = null;
  const snap = () => JSON.stringify(S);
  function restoreSnap(s) { S = JSON.parse(s); S.ui.focus = null; DS.useLocal(S.master); save(); }
  function modal(title, body, okLabel, onOk, danger, noLabel) {
    const m = document.createElement('div');
    m.className = 'modal';
    m.innerHTML = `<div class="mdl" role="dialog" aria-modal="true" aria-labelledby="mdlt"><h2 id="mdlt">${esc(title)}</h2>${/<ul/.test(body) ? `<div class="mdb">${body}</div>` : `<p>${body}</p>`}<div class="mda"><button type="button" class="btn sec" data-m="no">${esc(noLabel || 'やめる')}</button><button type="button" class="btn ${danger ? 'danger' : ''}" data-m="ok">${esc(okLabel)}</button></div></div>`;
    document.body.appendChild(m);
    m.querySelector('[data-m=ok]').focus();
    m.addEventListener('click', (e) => { const b = e.target.closest('[data-m]'); if (!b && e.target !== m) return; m.remove(); if (b && b.dataset.m === 'ok') onOk(); });
  }

  /* ---------- 操作 ---------- */
  /** 全員のデータを消す操作と招待の管理は、管理者だけが使える（Firestore のルールでも止める） */
  const ownerOnly = () => { if (SES.owner) return true; toast('この操作は管理者だけが使えます'); return false; };
  const A = {
    memoBlk(el) { S.ui.comBlk = el.dataset.k || ''; save(); S.ui.focus = pidOf(`ui.draft.aside_${vtid}`); render(); },
    memoW() { if ((S.ui.memoW || 0) >= 400) delete S.ui.memoW; else S.ui.memoW = 440; save(); render(); },
    boxOrg(el) { openBoxOrg(el.dataset.k); },
    sideGroup(el) { S.ui.sideGroup = el.dataset.v === 'main' ? 'main' : 'dept'; save(); render(); },
    gRen(el) { const key = el.dataset.g, md = sgOf(), name = key.slice(md.length + 1); GREN = { key, md, name }; GADD = false; render(); const i = root.querySelector('.grin'); if (i) { i.focus(); i.select(); } },
    gAdd() { GADD = !GADD; GREN = null; render(); const i = document.getElementById('gaddn'); if (i) i.focus(); },
    gAddNo() { GADD = false; render(); },
    gAddOk() {
      const i = document.getElementById('gaddn'), k = sgOf(), nm = boxClean(i && i.value);
      if (!nm) { toast('箱の名前を入れてください'); if (i) i.focus(); return; }
      if (boxNames(k).includes(nm)) { toast('「' + nm + '」はすでにある箱です'); if (i) i.focus(); return; }
      S.master.opts[k] = optsOf(k).concat(nm);
      if (k === 'main' && !(S.master.people || []).includes(nm)) S.master.people = (S.master.people || []).concat(nm);
      GADD = false;
      gSet(k + ':' + nm, true);
      boxSaveSide(); const nb = root.querySelector('.plist .pgx[data-drop="' + CSS.escape(nm) + '"]'); if (nb && nb.scrollIntoView) nb.scrollIntoView({ block: 'nearest' }); toast('「' + nm + '」の箱を追加しました');
    },
    gTog(el) { const k = el.dataset.g; gSet(k, !gOpen(k)); save(); render(); },
    gAll() { const ks = [...root.querySelectorAll('.plist .pgx')].map((x) => x.dataset.g), on = !ks.some(gOpen); ks.forEach((k) => gSet(k, on)); save(); render(); },
    sacc(el) { const k = el.dataset.k, on = !SIDE.open[k]; if (on) SIDE.open[k] = 1; else { delete SIDE.open[k]; if (k === 'add') GADD = false; } sideSave(); render(); const b = root.querySelector(`.sach[data-k="${k}"]`); if (b) b.focus({ preventScroll: true }); },
    memoJump(el) {
      const k = el.dataset.k || '';
      if (!k) { window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
      const map = { num: 'mvsec', last: 'lastsec', ana: 'anasec', share: 'sharesec', refl: 'reflsec', prom: 'promsec', rec: 'recsec' };
      const go = () => {
        const sid = map[k] || '';
        let t = sid ? document.getElementById(sid) : null;
        if (!t) { toast('この欄はいま表示されていません'); return; }
        let d = t.closest && t.closest('details');
        while (d) { d.open = true; d = d.parentElement && d.parentElement.closest('details'); }
        t.scrollIntoView({ behavior: 'smooth', block: 'start' });
        t.classList.remove('flash'); void t.offsetWidth; t.classList.add('flash');
        setTimeout(() => t.classList.remove('flash'), 2500);
      };
      if (tab !== 'now' && vtid) { nav('box', vtid, 'now'); render(); setTimeout(go, 80); }
      else go();
    },
    recJump() { const e = document.getElementById('recsec'); if (e) e.scrollIntoView({ block: 'start' }); },
    recIv(el) { S.ui.recIv = el.dataset.v || ''; save(); refreshRec(); },
    recAdd(el) {
      const t = DS.trainee(el.dataset.tid); if (!t) return;
      let id; do { id = 'rb' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); } while ((S.recBoxes || {})[id]);
      const iv = S.ui.recIv || ME;
      (S.recBoxes = S.recBoxes || {})[id] = { id, traineeId: t.id, title: '', interviewer: '', dept: '', memo: '', createdBy: ME, createdAt: nowTs(), updatedBy: '', updatedAt: '', log: [] };
      save(); S.ui.focus = 'rbt_' + id; render();
    },
    recSel(el) { const k = el.dataset.k; if (RSEL.has(k)) RSEL.delete(k); else RSEL.add(k); refreshRec(); },
    recClr() { RSEL.clear(); refreshRec(); },
    recHist(el) { RHIST[el.dataset.id] = !RHIST[el.dataset.id]; refreshRec(); },
    recUrl(el) {
      const bid = el.dataset.id, b = (S.recBoxes || {})[bid], box = document.getElementById('rb_' + bid); if (!b || !box || !REC) return;
      const ui = box.querySelector('[data-recu]'), li = box.querySelector('[data-recl]');
      if (ui.value.length > LIM.url || li.value.length > LIM.label) { toast(`URLは${LIM.url}文字、表示名は${LIM.label}文字以内で入れてください`); return; }
      if (!MV.recOkUrl(ui.value)) { ui.classList.add('bad'); toast('http:// か https:// で始まるURLを貼ってください'); return; }
      REC.addUrl({ traineeId: b.traineeId, boxId: bid, title: b.title || '', interviewer: b.interviewer || '', dept: b.dept || '', memo: '', createdBy: ME, createdByEmail: SES.email || '', createdAt: nowTs(), updatedBy: '', updatedByEmail: '', updatedAt: '' }, ui.value, li.value)
        .then(() => { ui.value = ''; li.value = ''; ui.blur(); li.blur(); toast('URLを追加しました'); refreshRec(); }, (e) => toast((e && e.message) || '保存できませんでした'));
    },
    recPlay(el) {
      const id = el.dataset.id, r = REC && REC.list().find((x) => x.id === id); if (!r) return;
      if (PLAY[id]) return;
      el.disabled = true; el.textContent = '読み込み中';
      REC.load(r).then((bl) => { PLAY[id] = URL.createObjectURL(bl); refreshRec(); const au = document.querySelector('[data-rid="' + id + '"] audio'); if (au) au.play().catch(() => {}); }, (e) => { toast((e && e.message) || '再生できませんでした'); refreshRec(); });
    },
    recSave(el) {
      const id = el.dataset.id, r = REC && REC.list().find((x) => x.id === id); if (!r) return;
      REC.load(r).then((bl) => { const u = URL.createObjectURL(bl), a = document.createElement('a'); a.href = u; a.download = r.fileName || '録音'; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 4000); }, (e) => toast((e && e.message) || '保存できませんでした'));
    },
    recDel(el) {
      const tid = el.dataset.tid, boxes = recBoxesOf(tid).filter((b) => RSEL.has('b:' + b.id));
      const bset = new Set(boxes.map((b) => b.id));
      const recs = recBoxesOf(tid).flatMap((b) => recsOf(b.id)).filter((r) => RSEL.has('r:' + r.id) && !bset.has(r.boxId));
      const inBox = boxes.reduce((n, b) => n + recsOf(b.id).length, 0);
      if (!boxes.length && !recs.length) return;
      const n = boxes.length + recs.length;
      const li = boxes.map((b) => '<li>箱「' + esc(b.title || '表題なし') + '」' + (recsOf(b.id).length ? '（中の録音' + recsOf(b.id).length + '件も削除）' : '') + '</li>').concat(recs.map((r) => '<li>' + esc(r.fileName || r.url || '録音') + '</li>')).join('');
      modal('選択した録音データを削除しますか', '<span class="mdn">次の' + n + '件を削除します。' + (inBox ? '箱を消すと、中の録音もすべて消えます。' : '') + '削除した録音は元に戻せません。</span><ul class="mdlist">' + li + '</ul>', '削除する', async () => {
        try {
          for (const b of boxes) for (const r of recsOf(b.id)) await REC.remove(r);
          for (const r of recs) await REC.remove(r);
          boxes.forEach((b) => { delete S.recBoxes[b.id]; addLog(tid, '録音の箱「' + (b.title || '表題なし') + '」を削除'); });
          RSEL.clear(); save(); render();
          toast(n === 1 ? '削除しました' : n + '件を削除しました');
        } catch (e) { toast((e && e.message) || '削除できませんでした'); refreshRec(); }
      }, true, 'キャンセル');
    },
    jump(el) { delete QW[el.dataset.tid]; jumpTo(el.dataset.tid, el.dataset.k); },
    qwClose(el) { delete QW[el.dataset.tid]; render(); },
    nextP(el) { const g = groups(S.ui.week), i = g.order.findIndex((x) => x.t.id === el.dataset.tid), n = g.order[i + 1] || g.order[0]; if (n && n.t.id !== el.dataset.tid) { nav('box', n.t.id, 'now'); render(); } else toast('この週の面談は全員分を見終わりました'); },
    week(el) { const i = WEEKS.indexOf(S.ui.week) + Number(el.dataset.d); if (WEEKS[i]) { S.ui.week = WEEKS[i]; save(); render(); } },
    go(el) { if (el.dataset.tid) { nav('box', el.dataset.tid, tab === 'end' ? 'now' : tab); render(); } },
    res(el) {
      const p = S.prom[el.dataset.id]; if (!p) return;
      S.pres[p.id] = Object.assign(S.pres[p.id] || { note: '' }, { v: el.dataset.v });
      if (el.dataset.v !== 'no' && !S.pres[p.id].ev) S.pres[p.id].ev = 'wait'; // 実行したら、効果は検証待ちから始める
      delete S.ui.chg[p.id];
      syncCarry(p); touch(p.tid, add(p.wk, 7)); save();
      if (view === 'box') S.ui.focus = pidOf(`pres.${p.id}.note`);
      render();
    },
    chg(el) { S.ui.chg[el.dataset.id] = 1; render(); },
    chgEv(el) { S.ui.chgEv[el.dataset.id] = 1; render(); document.querySelector(`#ev_${el.dataset.id} button.on`)?.focus(); },
    ev(el) {
      const p = S.prom[el.dataset.id]; if (!p || !S.pres[p.id]) return;
      S.pres[p.id].ev = el.dataset.v; delete S.ui.chgEv[p.id];
      touch(p.tid, S.ui.week); save();
      const f = el.dataset.v === 'none' ? `pres.${p.id}.hyp` : el.dataset.v === 'hold' ? `pres.${p.id}.chk` : '';
      if (f) S.ui.focus = pidOf(f);
      render();
    },
    pdOpen(el) { S.ui.pd[el.dataset.id] = 1; S.ui.focus = pidOf(`prom.${el.dataset.id}.cond`); render(); },
    refl2prom(el) {
      const tid = el.dataset.tid, w = S.ui.week, r = rec(tid, w).refl || {}, txt = String(r.next || '').trim();
      if (!txt) { S.ui.focus = pidOf(`wk.${tid}|${w}.refl.next`); render(); toast('来週、教育担当として変える具体行動を書いてから、約束に入れてください'); return; }
      const id = newId('q');
      // 主担当本人か片桐が押したときは主担当の約束、ほかの管理者が押したときはその人の約束にする
      const mn = mainOf(DS.trainee(tid)), ts = nowTs();
      S.prom[id] = { id, tid, wk: w, what: txt, who: ME === '片桐' || ME === mn ? 'main' : `n:${ME}`, due: add(w, 4), at: TODAY, from: 'refl',
        meta: { prom: { name: ME, email: SES.email || '', ts } }, log: [{ g: 'prom', f: 'what', name: ME, email: SES.email || '', ts, text: txt }] };
      touch(tid, w); save(); render();
      document.getElementById('pr_' + id)?.scrollIntoView({ block: 'center' });
      toast('教育担当の約束に入れました');
    },
    pSel(el) { const id = el.dataset.id; if (PSEL.has(id)) PSEL.delete(id); else PSEL.add(id); render(); },
    pClr(el) { const sec = el.dataset.sec, w = S.ui.week, wk = sec === 'last' ? add(w, -7) : w; promsOf(vtid, wk).forEach((p) => PSEL.delete(p.id)); render(); },
    pDelSel(el) {
      if (!SES.owner) return;
      const sec = el.dataset.sec, w = S.ui.week, wk = sec === 'last' ? add(w, -7) : w;
      const ps = promsOf(vtid, wk).filter((p) => PSEL.has(p.id)); if (!ps.length) return;
      modal('選択した約束を削除しますか', '<span class="mdn">次の' + ps.length + '件を削除します。削除した記録は編集履歴に残ります。</span><ul class="mdlist">' + ps.map((p) => '<li>' + esc(p.what || '（未入力）') + '</li>').join('') + '</ul>', '削除する', () => {
        const ts = nowTs();
        ps.forEach((p) => {
          if (!S.prom[p.id]) return;
          const c = carryOf(p);
          if (c && c.auto && !resOf(c)) { delete S.prom[c.id]; delete S.pres[c.id]; }
          [p.wk, add(p.wk, 7)].forEach((x) => { const r = rec(p.tid, x, true); (r.log = r.log || []).push({ g: 'prom', f: 'prom_' + p.id, name: ME, email: SES.email || '', ts, text: '約束「' + (p.what || '（未入力）') + '」を削除' }); });
          addLog(p.tid, '約束「' + (p.what || '（未入力）') + '」を削除');
          delete S.prom[p.id]; delete S.pres[p.id]; PSEL.delete(p.id);
          touch(p.tid, p.wk);
        });
        save(); render();
        toast(ps.length === 1 ? '約束を削除しました' : '約束を' + ps.length + '件削除しました');
      }, true, 'キャンセル');
    },
    addProm(el) {
      const tid = el.dataset.tid, w = S.ui.week, id = newId('q');
      S.prom[id] = { id, tid, wk: w, what: '', who: 'self', due: add(w, 4), at: TODAY, fresh: true };
      S.ui.focus = pidOf(`prom.${id}.what`);
      render();
    },
    confirm(el) {
      const tid = el.dataset.tid, w = S.ui.week;
      if (!light(tid, w)) {
        const miss = promsOf(tid, add(w, -7)).filter((p) => !resOf(p));
        if (miss.length) {
          const seg = document.querySelector(`#seg_${miss[0].id} button`);
          if (seg) { seg.scrollIntoView({ block: 'center' }); seg.focus(); }
          document.querySelectorAll('.rr').forEach((r) => r.classList.toggle('miss', miss.some((p) => p.id === r.dataset.pid)));
          toast(`先週の約束の結果が${miss.length}件未入力です。結果を選んでから確定してください`);
          return;
        }
      }
      if (!light(tid, w) && !rec(tid, w).quiet) {
        const xs = promsOf(tid, add(w, -7)).filter((p) => { const r = resOf(p); return r && isX(r.v) && (!String(r.why || '').trim() || !String(r.next || '').trim()); });
        if (xs.length) {
          let first = null;
          xs.forEach((p) => {
            const r = resOf(p);
            [['why', r.why], ['next', r.next]].forEach(([k, v]) => {
              if (String(v || '').trim()) return;
              const el = document.querySelector(`[data-b="pres.${p.id}.${k}"]`);
              if (el) { el.classList.add('miss'); if (!first) first = el; }
            });
          });
          if (first) { first.scrollIntoView({ block: 'center' }); first.focus(); }
          toast('×の約束に未入力があります：できなかった理由・翌週のアクション');
          return;
        }
      }
      const r0 = rec(tid, w);
      let soft = '';
      if (!light(tid, w) && !r0.quiet) {
        const miss = [], blank = (v) => !String(v || '').trim();
        if (blank(r0.issue)) miss.push(['今週の一番の課題', '#anasec .issue [contenteditable], #anasec .issue']);
        const pre = r0.pre || {}, sub = [['gap', '事実'], ['cause', '本当の原因'], ['plan', '解決策'], ['expect', '合格基準']].filter(([k]) => blank(pre[k]));
        if (sub.length) miss.push([`課題・解決策（${sub.map(([, l]) => l).join('・')}）`, `#anasec [data-b$=".pre.${sub[0][0]}"], #anasec`]);
        const ps = promsOf(tid, w).filter((p) => !blank(p.what) && !blank(p.who) && !blank(p.due));
        if (!ps.length) miss.push(['今週の約束', '#promsec']);
        // 振り返りは必ず書く：教育担当者の振り返り3項目が空なら確定しない
        const rf = r0.refl || {}, rm = REFL.filter(([k]) => blank(rf[k]));
        if (rm.length) miss.push([`教育担当者の振り返り（${rm.map(([, l]) => l).join('・')}）`, `#reflsec [data-b$=".refl.${rm[0][0]}"], #reflsec`]);
        if (miss.length) {
          const tgt = miss[0][1].split(', ').map((q) => document.querySelector(q)).find(Boolean);
          if (tgt) { tgt.scrollIntoView({ block: 'center' }); const f = tgt.matches('[contenteditable], input, textarea, button') ? tgt : tgt.querySelector('[contenteditable], input, textarea, button'); if (f) f.focus({ preventScroll: true }); }
          toast(`未入力の項目があります：${miss.map(([l]) => l).join('、')}`);
          return;
        }
        const short = [];
        if (String(pre.plan || '').trim().length < 8) short.push('解決策');
        if (ps.some((p) => String(p.what).trim().length < 8)) short.push('今週の約束');
        if (short.length) soft = `。具体性の確認：${short.join('と')}が短めです`;
      }
      const r = rec(tid, w, true); const s = snap();
      r.done = TODAY; r.cls = clsOf(tid, w).c; touch(tid, w); save(); render();
      toast(`${md(w)}の週の面談を確定しました${soft}`, s);
    },
    unconfirm(el) { const r = rec(el.dataset.tid, S.ui.week, true); delete r.done; delete r.cls; save(); render(); },
    nx(el) {
      const tid = el.dataset.tid, w = S.ui.week, r = rec(tid, w, true), on = !nxOf(tid);
      const ts = stLog(r, 'nx', on ? '来週の重点にした' : '来週の重点から外した');
      if (on) S.master.nx[tid] = { name: ME, email: SES.email || '', ts, wk: w }; else delete S.master.nx[tid];
      addLog(tid, on ? '来週の重点にした' : '来週の重点から外した');
      save(); render();
      toast(on ? '来週の重点にしました。一覧の一番上に出ます' : '来週の重点から外しました');
    },
    quiet(el) {
      const tid = el.dataset.tid, w = S.ui.week;
      // 先週の約束に未判定があるときは、黙って振り返りを飛ばさないよう、その場で件数を出して確かめる
      const un = promsOf(tid, add(w, -7)).filter((p) => !resOf(p)).length;
      if (un && !el.dataset.force) { QW[tid] = un; render(); document.getElementById('qwarn')?.scrollIntoView({ block: 'center' }); return; }
      delete QW[tid];
      const r = rec(tid, w, true);
      const ts = stLog(r, 'quiet', '問題なし（報告なし）で完了');
      r.quiet = { name: ME, email: SES.email || '', ts }; r.at = TODAY;
      save(); render();
      toast(`${md(w)}の週は問題なし（報告なし）で完了にしました`);
    },
    unquiet(el) {
      const tid = el.dataset.tid, w = S.ui.week, r = rec(tid, w, true);
      if (!r.quiet) return;
      stLog(r, 'quiet', '問題なし（報告なし）の完了を取り消した');
      delete r.quiet; r.at = TODAY;
      save(); render();
      toast('問題なしの完了を取り消しました。そのまま書き込めます');
    },
    addT() { openAdd(); },
    numauto(el) { numAuto(el); },
    optOpen(el) { const k = el.dataset.k; S.ui.opo = Object.assign({}, S.ui.opo || {}); S.ui.opo[k] = !S.ui.opo[k]; save(); render(); if (S.ui.opo[k]) { const i = root.querySelector(`.oped[data-k="${k}"] .opin`); if (i) i.focus(); } },
    optAdd(el) {
      const k = el.dataset.k || el.dataset.optin, box = el.closest('.oped'), inp = box && box.querySelector('.opin');
      const r = optAddV(k, inp ? inp.value : '');
      if (r.err) { if (inp) { inp.classList.add('bad'); inp.focus(); } toast(r.err); return; }
      render(); toast(r.msg);
      const ni = root.querySelector(`.oped[data-k="${k}"] .opin`); if (ni) ni.focus();
    },
    opSel(el) { optAct('opSel', el.dataset.k, el.dataset.v); render(); },
    opClr(el) { optAct('opClr', el.dataset.k); render(); },
    opAsk(el) { optAct('opAsk', el.dataset.k); render(); root.querySelector(`.oped[data-k="${el.dataset.k}"] .opcf [data-a="opDo"]`)?.focus(); },
    opNo(el) { optAct('opNo', el.dataset.k); render(); },
    opDo(el) { const m = optAct('opDo', el.dataset.k); render(); if (m) toast(m); },
    calDay(el) {
      const tid = el.dataset.tid, kind = el.dataset.kind, day = el.dataset.day, w = S.ui.week, ck = tid + '|' + w + '|' + kind;
      const ws = weekDays(w), sel = calSel(metP(tid, w) || {}, kind, w), a = CAL[ck];
      if (kind === 'hit') { // 押すたびに件数を1件ずつ増やす（選んでいない日は1件で選ぶ）
        const c = hitCnt(metP(tid, w) || {});
        c[day] = sel.includes(day) ? (c[day] || 1) + 1 : 1;
        calSet(tid, kind, ws.filter((x) => sel.includes(x) || x === day), c); return;
      }
      if (a) { const lo = a < day ? a : day, hi = a < day ? day : a; calSet(tid, kind, ws.filter((x) => sel.includes(x) || (x >= lo && x <= hi))); return; }
      if (sel.includes(day)) { calSet(tid, kind, sel.filter((x) => x !== day)); return; }
      CAL[ck] = day; render();
    },
    calPre(el) { calSet(el.dataset.tid, el.dataset.kind, el.dataset.p === 'wd' ? weekDays(S.ui.week).slice(0, 5) : []); },
    numEdit(el) { const tid = el.dataset.tid; S.ui.numEdit = S.ui.numEdit || {}; S.ui.numEdit[tid] = !S.ui.numEdit[tid]; save(); render(); },
    mvMap() { if (ownerOnly()) openMvMap(); },
    mvTab(el) {
      S.ui.mvTab = el.dataset.v; save();
      root.querySelectorAll('.mvtabs [role="tab"]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.v === S.ui.mvTab)));
      root.querySelectorAll('[data-mvp]').forEach((p) => { p.hidden = p.dataset.mvp !== S.ui.mvTab; });
      const b = root.querySelector('.mvbig'), t = DS.trainee(vtid); if (b) b.hidden = !(S.ui.mvTab === 'day' && t && mvCalc(t, S.ui.week).days.length);
    },
    mvBig() {
      const t = DS.trainee(vtid), w = S.ui.week; if (!t) return;
      MV.nippo.openBig(t.name, mvCalc(t, w), monthOf(w), () => { const b = root.querySelector('.mvbig'); if (b) b.focus({ preventScroll: true }); setTimeout(tryRemote, 0); });
    },
    blank() {
      if (ownerOnly()) modal('試作データをすべて消して空から始めますか', `架空の新人と、約束・記入・メモ・編集履歴・月間目標をすべて消します。${Store.cloud ? '管理者全員の画面が空になります。' : ''}招待メンバーはそのまま残ります。消した内容は元に戻せません。`, '消して空から始める', () => A.doBlank(), 1);
    },
    doBlank() {
      if (!ownerOnly()) return;
      // 主担当の候補は招待メンバーの表示名だけを引き継ぐ（試作の担当者名は持ち込まない）
      const ppl = [...new Set(IV.list.map((x) => String(x.name || '').trim()).filter(Boolean))];
      const nx = blankState(ppl);
      Store.clear(); S = nx; S.ui = uiDefault(); remoteWait = null; normalize(); S.ui.week = CUR;
      doSave(); if (Store.flush) Store.flush();
      nav('box', null, 'now'); render(); toast('試作データを消しました。「人を追加」から1人ずつ登録してください');
    },
    lf(el) { S.ui.lf = el.dataset.v; A.toFirst(); },
    mf(el) { S.ui.mf = el.dataset.v; A.toFirst(); },
    /** 絞り込みを変えたあと、開いている人が対象から外れたら先頭の人へ移る */
    toFirst() {
      save();
      const g = groups(S.ui.week);
      if (view === 'box' && g.order.length && !g.order.some((x) => x.t.id === vtid)) nav('box', g.order[0].t.id, tab === 'end' ? 'now' : tab);
      render();
    },
    addCom(el) {
      // 入力欄の今の文字を読む（変換中・貼り付け直後・すぐ押したときも取りこぼさない）
      const tid = el.dataset.tid, k = `aside_${tid}`, ta = document.getElementById(pidOf(`ui.draft.${k}`));
      const txt = String((ta ? ta.value : S.ui.draft[k]) || '').trim();
      if (txt.length > LIM.text) { toast(`メモは${LIM.text}文字以内で書いてください`); return; }
      if (!txt) { if (ta) { ta.focus(); ta.classList.add('miss'); } toast('メモを書いてから「書き込む」を押してください'); return; }
      const id = newId('c'), blk = S.ui.comBlk || '';
      S.com[id] = { id, tid, wk: S.ui.week, by: 'user', name: ME, email: SES.email || '', text: txt, at: TODAY, ts: nowTs(), block: blk };
      // 絞り込み中で、書いたメモが隠れるときは「すべて」に戻す
      if (S.ui.comF != null && S.ui.comF !== 'all' && S.ui.comF !== blk) S.ui.comF = 'all';
      S.ui.draft[k] = ''; touch(tid, S.ui.week);
      COMPEND = Date.now();
      clearTimeout(saveTimer); doSave(); if (Store.flush) Store.flush();
      render();
      const cml = root.querySelector('.cm .cml'), ci = root.querySelector('.cm [data-cid="' + id + '"]');
      if (cml) cml.scrollTop = cml.scrollHeight;
      if (ci) { ci.classList.add('newc'); if (!cml) ci.scrollIntoView({ block: 'nearest' }); setTimeout(() => ci.classList.remove('newc'), 2400); }
      toast('メモを書き込みました');
    },
    pw(el) { S.ui.pw[el.dataset.tid] = el.dataset.w; save(); render(); },
    range(el) { S.ui.range = el.dataset.v; save(); render(); },
    setCls(el) {
      const tid = el.dataset.tid, v = el.dataset.v;
      if (v) S.master.cls[tid] = v; else delete S.master.cls[tid];
      addLog(tid, v ? `区分を手動で${CLS[v]}に変更` : '区分を自動判定に戻した');
      save(); render();
    },
    reason(el) { S.ui.end[el.dataset.tid].reason = el.dataset.v; document.getElementById('reasons')?.classList.remove('miss'); save(); render(); },
    endIt(el) {
      const tid = el.dataset.tid, t = DS.trainee(tid), d = S.ui.end[tid];
      if (!d.reason) { const r = document.getElementById('reasons'); r.classList.add('miss'); r.querySelector('button').focus(); r.scrollIntoView({ block: 'center' }); toast('管理を終了する理由を選んでください'); return; }
      if (!d.end) { document.getElementById(pidOf(`ui.end.${tid}.end`))?.focus(); toast('管理終了日を入れてください'); return; }
      modal(`${t.name}さんの管理を終了しますか`, '左の人物リストと今週の面談の対象から外れます。記録はこの箱に残り、管理終了の一覧から見られます。', '終了する', () => {
        const s = snap();
        S.master.ended[tid] = { start: t.start || '', end: d.end, reason: d.reason, memo: (d.memo || '').trim(), strengths: d.st || '', remaining: d.rm || '', support: d.su || '', final: d.nu || '', at: TODAY };
        addLog(tid, `管理を終了（${REASON[d.reason]}）`);
        delete S.ui.end[tid];
        save(); nav('ended'); render();
        toast(`${t.name}さんの管理を終了しました`, s);
      }, 1);
    },
    endTab(el) { endTab = el.dataset.v; render(); document.getElementById('etab_' + endTab)?.focus(); },
    restore(el) {
      const tid = el.dataset.tid, t = DS.trainee(tid), s = snap();
      delete S.master.ended[tid]; addLog(tid, '管理に戻した'); save();
      nav('box', tid, 'now'); render();
      toast(`${t.name}さんを管理に戻しました`, s);
    },
    undo() { if (undoSnap) { restoreSnap(undoSnap); undoSnap = null; document.getElementById('toast')?.remove(); render(); } },
    closeToast() { document.getElementById('toast')?.remove(); },
    retry() { doSave(); },
    reset() { if (ownerOnly()) modal('初期データに戻しますか', (S.master.blank ? '登録した新人と、その記録がすべて消えます。' : '') + (Store.cloud ? '管理者全員で共有している入力はすべて消え、全員の画面が最初の架空データに戻ります。元に戻せません。' : 'このブラウザに保存した入力はすべて消え、最初の架空データに戻ります。'), '初期データに戻す', () => A.doReset(), 1); },
    doReset() { if (!ownerOnly()) return; Store.clear(); S = MV.initialState(); S.ui = uiDefault(); remoteWait = null; normalize(); doSave(); if (Store.flush) Store.flush(); nav('box', null, 'now'); render(); toast('初期データに戻しました'); },
    syncRetry() { doSave(); if (Store.flush) Store.flush(); },
    logout() { flush(); if (Store.flush) Store.flush(); opts.signOut && opts.signOut(); },
    copyUrl() { copyText(MV.APP_URL || '').then(() => toast('URLをコピーしました'), () => toast('コピーできませんでした。URLを選んでコピーしてください')); },
    invReload() { loadInvites(); render(); },
    invAdd() {
      if (!INV || !ownerOnly()) return;
      const em = IV.email.trim().toLowerCase(), nm = IV.name.trim();
      const bad = (msg) => { const f = root.querySelector('[data-iv="email"]'); if (f) { f.classList.add('miss'); f.focus(); } toast(msg); };
      if (!/^[^\s@/]+@[^\s@/]+\.[^\s@/]+$/.test(em)) return bad('メールアドレスを正しい形で入れてください（例：name@example.com）');
      if (em.length > LIM.mail || nm.length > LIM.name) return bad(`メールアドレスは${LIM.mail}文字、表示名は${LIM.name}文字以内で入れてください`);
      if (em === OWNER) return bad('このアドレスは管理者です。招待しなくても使えます');
      if (IV.list.some((x) => x.email === em)) return bad('このアドレスはすでに招待しています');
      INV.add({ email: em, name: nm }).then(() => {
        // 表示名は主担当の候補として、全員で共有する
        if (nm && !(S.master.people || []).includes(nm)) { S.master.people = (S.master.people || []).concat(nm); save(); }
        if (nm && S.master.opts && !optsOf('main').includes(nm)) { S.master.opts.main = optsOf('main').concat(nm); save(); }
        IV.email = ''; IV.name = ''; toast(`${nm || em}を招待に追加しました`); loadInvites(); render(); }, () => toast('招待を追加できませんでした。通信を確認して、もう一度お試しください'));
    },
    invDel(el) {
      if (!INV || !ownerOnly()) return;
      const em = el.dataset.em, x = IV.list.find((i) => i.email === em) || { email: em };
      if (em === OWNER) return;
      modal(`${x.name || em}の招待を外しますか`, `${esc(em)} でログインしても、このアプリを使えなくなります。入力済みの記録は消えません。`, '招待を外す', () => {
        INV.remove(em).then(() => { toast(`${x.name || em}の招待を外しました`); loadInvites(); render(); }, () => toast('招待を外せませんでした。通信を確認して、もう一度お試しください'));
      }, 1);
    },
  };

  /* ---------- イベント ---------- */
  root.addEventListener('click', (e) => {
    const el = e.target.closest('[data-a]');
    if (el && A[el.dataset.a] && !el.disabled) { e.preventDefault(); A[el.dataset.a](el); }
  });
  /** 画面内のリンク：URLを変えずに切り替える。別のタブで開く操作（Ctrl・Command・Shift）はブラウザに任せる */
  root.addEventListener('click', function goLink(e) {
    const a = e.target.closest && e.target.closest('a[href^="#"]');
    if (!a || e.defaultPrevented || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    const n = parseHash(a.getAttribute('href'));
    if (n) { nav(n.view, n.vtid, n.tab); render(); }
  });
  document.addEventListener('click', (e) => { const el = e.target.closest('#toast [data-a]'); if (el) A[el.dataset.a](el); });
  function parse(el, v) {
    if (el.dataset.t === 'date') {
      const d = String(v).trim().replace(/[０-９／]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
      if (d === '') return '';
      const m = d.match(/^(\d{4})[/.-](\d{1,2})[/.-](\d{1,2})$/);
      if (!m) return undefined;
      const x = `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
      return iso(pd(x)) === x ? x : undefined;
    }
    if (el.dataset.t === 'int') {
      const t = String(v).trim();
      if (t === '') return null;
      const n = Number(t);
      return Number.isInteger(n) && n >= 0 && n <= LIM.num ? n : undefined;
    }
    if (el.dataset.t !== 'num') return v;
    const s = String(v).trim().replace(/[０-９．]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
    if (s === '') return null;
    const n = Number(s);
    return isFinite(n) && n >= 0 && n <= LIM.num ? n : undefined;
  }
  function onEdit(el) {
    const path = el.dataset.b;
    const raw = el.isContentEditable ? (el.dataset.nl ? el.innerText.replace(/\r/g, '').replace(/\n$/, '') : el.textContent.replace(/\n/g, ' ')) : el.value; // 改行を残す（結果の一言だけは1行）
    let v = parse(el, raw);
    // 長すぎる文は上限で止める（以前からある長い文は消さず、それ以上増やせないようにする）
    if (el.isContentEditable && typeof v === 'string' && v.length > Math.max(LIM.text, String(getP(path) ?? '').length)) {
      v = v.slice(0, Math.max(LIM.text, String(getP(path) ?? '').length)); el.textContent = v; placeEnd(el); toast(`1つの欄に書けるのは${LIM.text}文字までです`);
    }
    if (v === undefined) { el.classList.add('bad'); return false; }
    el.classList.remove('bad', 'miss');
    if (path.startsWith('master.pstd.per.') && v == null) v = undefined; // 空欄は自動計算に戻す
    const pw0 = path.match(/^prom\.(\w+)\.what$/) && S.prom[path.split('.')[1]] ? S.prom[path.split('.')[1]].what : null;
    setP(path, v);
    if (path.startsWith('master.targets.')) markTg(path.slice('master.targets.'.length), v);
    const m = path.match(/^prom\.(\w+)\./);
    if (m && S.prom[m[1]]) { const p = S.prom[m[1]]; delete p.auto; delete p.fresh; touch(p.tid, p.wk);
      if (/\.what$/.test(path)) { const c = carryOf(p); if (c && (c.auto || (pw0 != null && c.what === pw0)) && c.what !== p.what) { c.what = p.what; touch(c.tid, c.wk); } } }
    const pm = path.match(/^pres\.(\w+)\./);
    if (pm && S.prom[pm[1]]) touch(S.prom[pm[1]].tid, add(S.prom[pm[1]].wk, 7));
    const wm = path.match(/^wk\.(\w+)\|([\d-]+)\./);
    if (wm) touch(wm[1], wm[2]);
    save();
    const sd = document.getElementById('savedat'); if (sd && (m || pm || wm)) sd.textContent = `${md(TODAY)} 保存済み`;
    if (el.tagName === 'TEXTAREA') { el.style.height = 'auto'; el.style.height = el.scrollHeight + 2 + 'px'; }
  }
  root.addEventListener('input', (e) => { const t = e.target; if (t.id !== 'srchq' && t.id !== 'sideq') return; const top = t.id === 'srchq', o = document.getElementById(top ? 'sideq' : 'srchq'); if (top) { SQ = t.value; SN = ''; } else { SN = t.value; SQ = ''; } if (o) o.value = ''; applyQ(); });
  root.addEventListener('input', (e) => { const iv = e.target.closest('[data-iv]'); if (iv) { IV[iv.dataset.iv] = iv.value; iv.classList.remove('miss'); return; } });
  root.addEventListener('keydown', (e) => { const iv = e.target.closest('[data-iv]'); if (iv && e.key === 'Enter' && !e.isComposing) { e.preventDefault(); A.invAdd(); } });
  root.addEventListener('input', (e) => { if (e.target.matches && e.target.matches('input[data-num]')) refreshAuto(); });
  root.addEventListener('input', (e) => { const el = e.target.closest('[data-b]'); if (el && el.tagName !== 'SELECT' && el.dataset.t !== 'date') onEdit(el); });
  root.addEventListener('change', (e) => {
    const el = e.target;
    if (el.dataset && el.dataset.num) { saveNum(el, e.relatedTarget); return; }
    if (el.dataset && (el.dataset.hitc || el.dataset.hc)) {
      const raw = String(el.value).trim().replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)), n = Number(raw);
      if (raw === '' || !Number.isInteger(n) || n < 0 || n > 99) { el.classList.add('bad'); toast('件数は0から99までの整数で入れてください（例：2）'); return; }
      const tid = el.dataset.tid, m = metP(tid, S.ui.week) || {}, c = hitCnt(m), day = el.dataset.hitc || el.dataset.hc;
      if (c[day] === n) return;
      if (n === 0) delete c[day]; else c[day] = n;
      calSet(tid, 'hit', weekDays(S.ui.week).filter((x) => c[x] >= 1), c); return;
    }
    if (el.dataset && el.dataset.tg) { saveTg(el); return; }
    if (el.dataset && el.dataset.sup) { saveSup(el); return; }
    if (el.dataset.a2 === 'lf') { S.ui.lf = el.value; A.toFirst(); return; }
    if (el.dataset.a2 === 'pick') { if (el.value) { nav('box', el.value, tab === 'end' ? 'now' : tab); render(); } return; }
    if (!el.dataset.b) return;
    const prev = getP(el.dataset.b);
    if (onEdit(el) === false) { toast(el.dataset.t === 'int' ? '件数は整数で入れてください（9999まで。例：10）' : el.dataset.t === 'date' ? '日付は 2026/10/20 の形で入れてください' : '0以上の数で入れてください'); return; }
    if (el.dataset.t === 'date' && el.type !== 'date' && el.value.trim()) el.value = ymd(getP(el.dataset.b) || '');
    if (el.dataset.log) { addLog(vtid, `${el.dataset.log}を${el.value === '' ? '空欄' : (el.dataset.t === 'date' ? jd(el.value) : el.value) + (el.dataset.t === 'int' && /目標/.test(el.dataset.log) ? '件' : '')}に変更`); save(); }
    if (el.tagName === 'SELECT' && TRACKED.test(el.dataset.b)) { delete focusPrev[el.dataset.b]; if (commitEdit(el.dataset.b, prev)) save(); }
    if (el.dataset.r || el.tagName === 'SELECT') render();
  });
  // 記入者と編集履歴：欄に入ったときの内容を覚えておき、欄を離れたときに変わっていれば1件残す
  const focusPrev = {};
  root.addEventListener('focusin', (e) => { const el = e.target; if (el.dataset && el.dataset.b && TRACKED.test(el.dataset.b) && !(el.dataset.b in focusPrev)) focusPrev[el.dataset.b] = getP(el.dataset.b) ?? ''; });
  function commitFocused(path) {
    if (!(path in focusPrev)) return;
    const prev = focusPrev[path]; delete focusPrev[path];
    if (commitEdit(path, prev)) save();
  }
  root.addEventListener('focusout', (e) => {
    setTimeout(tryRemote, 0);
    setTimeout(schedGuide, 0);
    const el = e.target;
    if (el.dataset && el.dataset.b && el.tagName !== 'SELECT') commitFocused(el.dataset.b);
    if (!el.dataset || !el.dataset.b) return;
    const m = el.dataset.b.match(/^prom\.(\w+)\.what$/);
    if (m && S.prom[m[1]] && !String(S.prom[m[1]].what || '').trim()) {
      const p = S.prom[m[1]], fresh = p.fresh, s = snap();
      delete S.prom[p.id]; delete S.pres[p.id]; save();
      const row = document.getElementById('pr_' + p.id); if (row) row.remove();
      if (!fresh) toast('約束の文を消したので、その約束を外しました', s);
    }
    if (el.dataset.r && el.tagName === 'INPUT' && el.type !== 'date') setTimeout(() => { if (!root.contains(document.activeElement) || document.activeElement === document.body) render(); }, 0);
  });
  root.addEventListener('keydown', (e) => {
    const el = e.target;
    if (e.key === 'Enter' && !e.isComposing && el.dataset && el.dataset.optin) { e.preventDefault(); A.optAdd(el); return; }
    if (e.key === 'Enter' && !e.isComposing && el.dataset && (el.dataset.single || (el.tagName === 'INPUT' && el.classList.contains('ie')))) { e.preventDefault(); el.blur(); }
  });
  root.addEventListener('toggle', (e) => { const d = e.target; if (d.dataset && d.dataset.k) { S.ui.open[d.dataset.k] = d.open; save(); } }, true);
  window.addEventListener('popstate', onNav);
  window.addEventListener('hashchange', () => { if (location.href.includes('#')) onNav(); });
  // 保存待ちのまま閉じたり再読み込みしたりしても、入力を失わない
  const flush = () => {
    // 書いている途中で閉じても、そこまでの内容を編集履歴に残す
    const a = document.activeElement;
    if (a && a.dataset && a.dataset.b && a.dataset.b in focusPrev) { const p = a.dataset.b; if (commitEdit(p, focusPrev[p])) save(); focusPrev[p] = getP(p) ?? ''; }
    if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; doSave(); } if (Store.flush) Store.flush(); };
  window.addEventListener('pagehide', flush);
  window.addEventListener('beforeunload', (e) => {
    flush();
    // 共有先にまだ届いていない変更があるときは、閉じる前にブラウザの確認を出す
    if (Store.pending && Store.pending()) { e.preventDefault(); e.returnValue = ''; }
  });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flush(); });
  if (Store.cloud) Store.onRemote = applyRemote;

  /* 録音データ：箱の表題・面談実施者・課・メモの変更（編集履歴を残す）、ファイルの選択とドラッグ */
  root.addEventListener('change', (e) => {
    const el = e.target;
    if (el.dataset && el.dataset.rb) {
      const b = (S.recBoxes || {})[el.dataset.rb]; if (!b) return;
      const f = el.dataset.f, v = String(el.value || '').trim(), key = el.dataset.rb + '.' + f;
      const prev = key in RPREV ? RPREV[key] : String(b[f] || ''); delete RPREV[key];
      if (prev === v) { if (b[f] !== v) { b[f] = v; save(); } return; }
      const ts = nowTs();
      (b.log = b.log || []).push({ f, name: ME, email: SES.email || '', ts, prev, next: v });
      b[f] = v; b.updatedAt = ts; b.updatedBy = ME; save();
      setTimeout(refreshRec, 0);
      return;
    }
    if (el.dataset && el.dataset.recf) { const fl = [...(el.files || [])]; el.value = ''; recUpload(el.dataset.recf, fl); return; }
    if (el.dataset && el.dataset.a2 === 'comBlk') { S.ui.comBlk = el.value; save(); return; }
    if (el.dataset && el.dataset.a2 === 'comF') { S.ui.comF = el.value; save(); render(); return; }
    if (el.dataset && el.dataset.a2 === 'recDept') { S.ui.recDept = el.value; save(); refreshRec(); }
  });
  root.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && e.target.id && e.target.closest('.cw.aside')) { e.preventDefault(); const b = e.target.closest('.cw.aside').querySelector('[data-a="addCom"]'); onEdit(e.target); e.target.blur(); if (b) A.addCom(b); } });
  root.addEventListener('pointerdown', (e) => {
    const h = e.target.closest && e.target.closest('[data-msplit]'); if (!h) return;
    const now = h.closest('.now'); if (!now) return;
    e.preventDefault(); h.classList.add('drag');
    let wv = null;
    const mv = (ev) => { const nr = now.getBoundingClientRect(); wv = Math.max(220, Math.min(mwOk(nr.right - ev.clientX), Math.round(nr.width - 480))); now.style.setProperty('--mw', wv + 'px'); };
    const up = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); h.classList.remove('drag'); if (wv != null) { S.ui.memoW = wv; save(); const b = root.querySelector('.cmw'); if (b) b.textContent = wv >= 400 ? '戻す' : '広げる'; } };
    window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up);
  });
  const RPREV = {};
  root.addEventListener('input', (e) => {
    const el = e.target; if (!el.dataset || !el.dataset.rb || el.tagName === 'SELECT') return;
    const b = (S.recBoxes || {})[el.dataset.rb]; if (!b) return;
    const key = el.dataset.rb + '.' + el.dataset.f;
    if (!(key in RPREV)) RPREV[key] = String(b[el.dataset.f] || '');
    b[el.dataset.f] = el.value; save();
  });
  root.addEventListener('dragover', (e) => { const z = e.target.closest && e.target.closest('[data-rdz]'); if (z) { e.preventDefault(); z.classList.add('over'); } });
  root.addEventListener('dragleave', (e) => { const z = e.target.closest && e.target.closest('[data-rdz]'); if (z) z.classList.remove('over'); });
  root.addEventListener('drop', (e) => { const z = e.target.closest && e.target.closest('[data-rdz]'); if (!z) return; e.preventDefault(); z.classList.remove('over'); const fl = [...((e.dataTransfer && e.dataTransfer.files) || [])]; if (fl.length) recUpload(z.dataset.rdz, fl); });

  MV.app = { reset: A.reset, state: () => S, applyRemote };
  startNav();
  render();
  if (migrated) { doSave(); toast('以前の保存内容を新しい形式に移しました'); }
  else if (!Store.memoryOnly && !Store.load()) doSave();
 };
})();
