/*
 * 週次面談 試作版（v4：1人ずつの箱）
 * 1人の新人の箱の中で、実績の確認・先週のアクションプラン・課題と解決策・翌週のアクションプランまで行き来する。
 * 使うのは招待された管理者とリーダー（組織の課・グループのリーダー）。記入者はログインした人の氏名で記録する。新人本人が開く画面は持たない。
 * 箱の外に出るのは、別の人に移るとき（左の人物リスト）だけ。
 * 外部データは data-source.js、保存は渡された保存先（共有：Firestore／ローカル確認：store.js）を通す。データはすべて架空。
 * ログインと招待の確認は auth.js が行い、通った人だけ MV.startApp で画面を作る。
 */
(function () {
 window.MV.startApp = function (opts) {
  const MV = window.MV, DS = MV.DataSource, Store = opts.store;
  const SES = opts.session || { email: '', owner: false };
  const PV = SES.preview || ''; // リーダー表示中は、選んだリーダーの番号（auth.js の「リーダー表示」）。保存はされない
  const INV = opts.invites || null;
  const ROLE = { admin: '管理者', leader: 'リーダー' };
  const REC = opts.recordings || null, AILOG = opts.aiLogs, LDS = (SES.owner && opts.leaderAnalysis) || null;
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
  // 今日と週：試作データは固定（12/18・12/13の週まで）。空から始めた実運用は端末の日付から決める（normalize のたびに取り直す）
  let TODAY, WEEKS, CUR;
  function clock() { TODAY = DS.today(); WEEKS = DS.weeks(); CUR = WEEKS.filter((w) => w <= TODAY).pop() || WEEKS[0]; }
  const monthOf = (w) => add(w, -1).slice(0, 7); // 面談で見る日報の月（前週の土曜まで）
  /** 月単位で見る画面（左の一覧、月間目標と目標達成基準）の月。今週を見ている間は暦の今日の月、前の週を選んだときはその週の面談の月 */
  const listMo = (w) => (w >= CUR ? TODAY.slice(0, 7) : monthOf(w));
  /** その月の月間の入力（予定稼働日数など）を置く週。月が変わった直後で、その月の面談の週がまだ来ていないときは、最初に来る週 */
  const moWeek = (w, mo) => { if (w && monthOf(w) === mo) return w; if (monthOf(CUR) === mo) return CUR; const x = DS.weekStart(mo + '-01'); return monthOf(x) === mo ? x : add(x, 7); };
  const mtgOf = (w) => add(w, 4); // 面談日は毎週木曜（その週の日曜から4日後）。今週の面談の期限もこの日
  const mLabel = (m) => `${Number(m.slice(5, 7))}月`;
  const uname = (id) => (id === 'self' ? '本人' : (DS.user(id) || {}).name || '');
  const ini = (name) => String(name || '').trim().charAt(0);
  /** 以前の主担当の氏名。記録として残しているだけで、画面と編集の権限には使わない（AIに送る前に伏せる名前と、以前の選択肢の引き継ぎにだけ使う） */
  const mainOf = (t) => (t ? String(t.main || (t.mainId ? uname(t.mainId) : '') || '').trim() : '');
  // ログインしている人の氏名（auth.js が 招待の表示名 → Googleアカウント名 → メールの@の前 の順で決める）
  const ME0 = String(SES.name || '').trim() || (SES.rootOwner ? MV.OWNER_NAME : String(SES.email || '').split('@')[0]) || '管理者';
  let ME = ME0; // 最初の管理者は、招待メンバーの画面で直した表示名（master.ownerName）を使う
  /** ログイン中の人が、組織のその人か：表示名と氏名が同じ（空白は無視）。表示名が名字だけのときは、その名字の人が登録者に1人だけなら同じ人とみなす */
  const sameNm = (v) => String(v || '').normalize('NFKC').replace(/\s+/g, '');
  const personOf = (nm) => {
    const me = sameNm(nm); if (!me) return null;
    const all = DS.trainees(), eq = all.filter((t) => sameNm(t.name) === me); if (eq.length) return eq.length === 1 ? eq[0] : null;
    const st = all.filter((t) => (/\s/.test(t.name.trim()) ? sameNm(t.name.trim().split(/\s+/)[0]) === me : sameNm(t.name).startsWith(me))); return st.length === 1 ? st[0] : null;
  };
  /** その人のグループと、その上の課のリーダー（本人は除く）。近い順 */
  const leadsOf = (tid) => { const o = orgOf(), out = []; for (let n = Object.hasOwn(o.mem, tid) ? orgNode(o.mem[tid]) : null, i = 0; n && i < 9; n = orgNode(n.parent), i++) if (n.lead && n.lead !== tid && DS.trainee(n.lead) && !endOf(n.lead)) out.push(n.lead); return out; };
  const meP = () => (PV ? DS.trainee(PV) : personOf(ME)); // ログイン中の人の、組織での登録
  const isMine = (tid) => { const p = meP(); return !!p && leadsOf(tid).includes(p.id); };
  /** 編集できる人：管理者は全員分、リーダーは自分のグループ（課のリーダーは課の全員）だけ。閲覧は全員分できる */
  const canEd = (tid) => !!SES.owner || (!!tid && isMine(tid));
  const p2 = (n) => String(n).padStart(2, '0');
  /** 編集日時（日付と時刻）。記入者の表示と編集履歴に使う */
  const nowTs = () => { const d = new Date(); return `${iso(d)}T${p2(d.getHours())}:${p2(d.getMinutes())}`; };
  const fmtTs = (ts) => (ts ? `${mdw(String(ts))} ${String(ts).slice(11, 16).replace(/[^\d:]/g, '')}`.trim() : '');

  /* ---------- 状態 ---------- */
  let S = Store.load(), endWipe = S && S.ui && S.ui.end && Object.values(S.ui.end).some((d) => d && (d.reason || d.end)); // endWipe：以前の版が残した理由の下書きがある
  let migrated = false;
  MV.toSundayWeeks(S);
  DS.useLocal((S && S.master) || {});
  clock();
  if (!S || S.v !== 2) {
    const old = Store.loadOld();
    S = MV.initialState();
    if (old && old.v === 1) { migrate(old, S); migrated = true; }
  }
  const uiDefault = () => ({ week: CUR, range: '8', cf: '', draft: {}, chg: {}, chgEv: {}, open: {}, end: {}, openGroups: {}, closedGroups: {} });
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
    keep(st.wk, (k, x) => {
      if (!okKey(k, /^\d{4}-\d{2}-\d{2}$/) || !isObj(x)) return false;
      return logs(x);
    });
    keep(st.recBoxes, (k, x) => byId(k, x) && okId(String(x.traineeId)) && logs(x));
    const M = st.master;
    if (!isObj(M)) return;
    keep(M.added, byId);
    ['edits', 'nx', 'log'].forEach((f) => keep(M[f], okId));
    keep(M.ended, (k, x) => { if (!okId(k) || !isObj(x)) return false; if (!['indep', 'transfer', 'quit', 'other'].includes(x.reason)) x.reason = 'other'; return true; });
    if (M.deleted != null && !isObj(M.deleted)) M.deleted = {};
    keep(M.deleted, (k, x) => okId(k) && isObj(x));
    keep(M.cls, (k, v) => okId(k) && ['focus', 'watch', 'normal'].includes(v));
    keep(M.targets, (k) => okKey(k, /^\d{4}-\d{2}$/));
    keep(M.metrics, (k, x) => { if (!okKey(k, /^\d{4}-\d{2}-\d{2}$/) || !isObj(x)) return false; if (x.month && !/^\d{4}-\d{2}$/.test(x.month)) delete x.month; return true; });
    if (isObj(M.pstd)) keep(M.pstd.per, okId);
    // MV日報の実績（毎朝の自動集計が入れる）、サポートありの手入力、氏名の紐付け
    keep(M.mv, (k, x) => { if (!okKey(k, /^\d{4}-\d{2}$/) || !isObj(x)) return false; if (!okDay(x.asOf)) x.asOf = ''; if (!isObj(x.sum)) x.sum = {}; return true; });
    keep(M.sup, (k, x) => okKey(k, /^\d{4}-\d{2}$/) && isObj(x));
    keep(M.mvMap, (k, x) => okId(k) && isObj(x));
    keep(M.mvMiss, (k, x) => okId(k) && isObj(x)); // MV日報に氏名が一致する人がいなかった人（自動集計が入れる）
    // 組織と計画：階層は本社、課、グループの順だけ。上の箱が見つからない箱は、消さずに一番上に出す
    if (M.org != null && !isObj(M.org)) delete M.org;
    if (M.org) {
      const O = M.org; ['nodes', 'mem'].forEach((k) => { if (!isObj(O[k])) O[k] = {}; });
      keep(O.nodes, (k, x) => { if (!byId(k, x) || !['hq', 'dept', 'group'].includes(x.kind)) return false; x.name = String(x.name || '').slice(0, 20) || '名称未設定'; if (!num(x.ord)) x.ord = 0; if (!isObj(x.m)) x.m = {}; keep(x.m, (m, p) => /^\d{4}-\d{2}$/.test(m) && isObj(p)); Object.values(x.m).forEach((p) => ['plan', 'rate', 'hc'].forEach((q) => { if (p[q] != null && !(num(p[q]) && p[q] >= 0)) delete p[q]; })); return true; });
      Object.values(O.nodes).forEach((x) => { const up = { dept: 'hq', group: 'dept' }[x.kind], p = typeof x.parent === 'string' && Object.hasOwn(O.nodes, x.parent) ? O.nodes[x.parent] : null; if (!up || !p || p.kind !== up) x.parent = ''; });
      keep(O.mem, (k, v) => okId(k) && typeof v === 'string' && Object.hasOwn(O.nodes, v) && O.nodes[v].kind !== 'hq');
      Object.values(O.nodes).forEach((x) => { if (x.lead != null && !(x.kind !== 'hq' && typeof x.lead === 'string' && Object.hasOwn(O.mem, x.lead) && O.mem[x.lead] === x.id)) delete x.lead; });
      if (O.edu != null && !isObj(O.edu)) delete O.edu;
      keep(O.edu, (k, v) => v === true && okId(k) && Object.hasOwn(O.mem, k) && O.nodes[O.mem[k]].lead === k);
    }
    // 月間目標を画面で直した印と、MV日報の即時取得の依頼（人を追加したときに入れ、自動集計が取り込んだら消す）
    keep(M.targetManual, (k, v) => okKey(k, /^\d{4}-\d{2}$/) && v === true);
    if (M.mvQueue != null) M.mvQueue = (Array.isArray(M.mvQueue) ? M.mvQueue : []).filter((x) => isObj(x) && okId(String(x.tid)));
  }
  /**
   * 以前の「配属・ラベル」1項目を、所属の箱（dept）と区分ラベル（label）に分ける。引き継ぎは最初の1度だけ行う（区分ラベルの選択肢がまだ無いことが目印）。
   * 箱はそのまま残し、箱の名前に区分（インハウスなど）が入っていれば、今の3種類に読み替えて区分ラベルにも写す。写したあとは箱の名前を変えても連動しない
   */
  function splitLabel(O, base, map) {
    const M = S.master, old = Object.keys(map), has = (d) => (v) => String(d || '').includes(v), guess = (d) => base.find(has(d)) || map[old.find(has(d))] || '';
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
    O.dept = O.dept.filter((v) => !old.includes(String(v).trim()) || DS.trainees().some((t) => String(t.dept || '').trim() === String(v).trim()));
  }
  /**
   * 以前の区分ラベル（インハウス・協力店・協力会社）を、今の3種類へ付け替える。管理者の画面で1度だけ行い（labelMoved が目印）、以前の名前は選択肢から外す。
   * 変えるのは区分ラベルだけで、ほかの項目と変更の記録には触れない。付け替えを保存する必要があれば true
   */
  function moveLabels(O, base, map) {
    const M = S.master, old = (v) => Object.hasOwn(map, String(v || '').trim());
    if (O.labelMoved === true) return false;
    // 選択肢を3種類にそろえたことがないデータは、先に3種類を足す
    if (!Array.isArray(O.labelOld)) { O.label = base.concat(O.label.filter((v) => !base.includes(v))); O.labelOld = []; }
    if (!SES.owner) return false;
    const was = O.label.length, hit = [M.added, M.edits].flatMap((m) => Object.values(m)).filter((t) => isObj(t) && old(t.label));
    hit.forEach((t) => { t.label = map[t.label.trim()]; if (!O.label.includes(t.label)) O.label.push(t.label); });
    O.label = O.label.filter((v) => !old(v));
    delete O.labelOld; O.labelMoved = true;
    return hit.length > 0 || O.label.length !== was;
  }
  /** 最初の管理者の表示名。招待の保存先（invites）はルールで最初の管理者を扱わないため、共有データに持つ */
  const ownerName = () => String((S.master || {}).ownerName || '').trim().slice(0, LIM.name);
  function normalize() {
    MV.toSundayWeeks(S); // 以前の月曜始まりの記録を、日曜始まりの週へ引き継ぐ（以前の画面を開いたままの人が保存した分も、届くたびにそろえる）
    cleanShared(S);
    ['prom', 'pres', 'wk', 'com', 'recBoxes'].forEach((k) => { if (!S[k] || typeof S[k] !== 'object') S[k] = {}; });
    if (!num(S.seq)) S.seq = 1000;
    // nx：以前の「来週の重点」の印（画面には出さず、保存だけ残す）、tgdef：全員共通の月間目標（月ごと）、blank・since：空から始めた実運用とその開始日
    // deleted：画面で削除した人の印（番号ごと）
    S.master = Object.assign({ added: {}, edits: {}, deleted: {}, targets: {}, targetManual: {}, tgdef: {}, people: [], pstd: { per: {} }, cls: {}, ended: {}, log: {}, nx: {} }, S.master || {});
    DS.useLocal(S.master);
    clock();
    S.ui = Object.assign(uiDefault(), S.ui || {});
    if (okDay(S.ui.week)) S.ui.week = DS.weekStart(S.ui.week);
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
    // 以前の「今週の一番の課題」は、課題・解決策の1番目「課題と事実」へまとめる。1番目がすでに書かれている週は、元の文も消さずに残す
    Object.values(S.wk).forEach((r) => {
      if (!r || typeof r.issue !== 'string' || !r.issue.trim()) return;
      if (!isObj(r.pre)) r.pre = {};
      const g = String(r.pre.gap || '').trim();
      if (!g) r.pre.gap = r.issue;
      if (!g || g === r.issue.trim()) delete r.issue;
    });
    Object.keys(S.master.tgdef).forEach((k) => { const v = S.master.tgdef[k]; if (num(v)) S.master.tgdef[k] = Math.round(v); else delete S.master.tgdef[k]; });
    // 所属の箱・区分ラベル・主担当の選択肢（全員で共有）。無ければ初期の選択肢と、いま登録されている値から作る
    const O = S.master.opts && typeof S.master.opts === 'object' ? S.master.opts : (S.master.opts = {});
    const SO = MV.seedOptions || { dept: [], label: [], main: [] };
    const uniq = (a) => [...new Set(a.map((x) => String(x || '').trim()).filter(Boolean))];
    if (!Array.isArray(O.dept)) O.dept = uniq([...(SO.dept || []), ...DS.trainees().map((t) => t.dept)]);
    if (!Array.isArray(O.main)) O.main = uniq([...(S.master.blank ? [] : SO.main || []), ...(S.master.people || []), ...DS.trainees().map(mainOf), ...(S.master.blank && !SES.owner ? [ME] : [])]);
    if (SES.rootOwner) ME = ownerName() || ME0;
    splitLabel(O, SO.label || [], SO.labelMap || {});
    O.dept = uniq(O.dept); O.label = uniq(O.label); O.main = uniq(O.main);
    return moveLabels(O, SO.label || [], SO.labelMap || {});
  }
  DS.useLocal((S && S.master) || {});
  clock();
  const moved = normalize();
  if (endWipe) Object.values(S.ui.end).forEach((d) => { if (d) { d.reason = ''; d.end = ''; } }); // 以前の版の下書きは、開いた画面にも出さない
  // 実運用では、開いたときは今週から始める（前に見ていた週のままにしない）
  if (S.master.blank) S.ui.week = CUR;
  /** 空から始める：試作の新人と記録を持たない状態。招待メンバーの表示名は引き継ぐ */
  const keepNames = (to) => ['ownerName', 'oldNames'].forEach((k) => { if (S.master[k]) to.master[k] = S.master[k]; });
  function blankState(people) {
    return { v: 2, seq: 1000, prom: {}, pres: {}, wk: {}, com: {},
      master: { added: {}, edits: {}, targets: {}, targetManual: {}, tgdef: {}, people: people || [], pstd: { per: {} }, cls: {}, ended: {}, log: {}, nx: {}, blank: true, since: DS.weekStart(DS.realToday()), by: ME, ts: nowTs(),
        opts: { dept: [], label: ((MV.seedOptions || {}).label || []).slice(), main: [...new Set((people || []).filter((n) => n && !isAdm(n)))] } } };
  }

  /** 以前の形式（v1）から、入力済みのアクションプラン・結果・メモ・管理終了・目標・目標達成基準・追加した新人を移す */
  function migrate(o, n) {
    const M = o.master || {};
    const known = new Set(DS.trainees().map((t) => t.id));
    const userIds = new Set();
    const keep = (tid) => { if (tid) userIds.add(tid); };
    const isUser = (id) => /^q/.test(id); // 画面で追加したアクションプラン（以前の試作で 'q' から始まるid）
    Object.values(o.prom || {}).forEach((p) => {
      if (!isUser(p.id)) return;
      n.prom[p.id] = { id: p.id, tid: p.tid, wk: p.wk, what: p.what || '', who: p.who || 'self', due: p.due || '', at: (p.at || p.wk).slice(0, 10) };
      if (o.pres && o.pres[p.id]) n.pres[p.id] = { v: o.pres[p.id].v, note: o.pres[p.id].note || '' };
      keep(p.tid);
    });
    // 以前の週次MTGで決めた施策（初期データ以外）は、その週のアクションプランとして移す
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
  if (moved) save(); // 以前の区分ラベルを付け替えたとき
  /** 管理を終える理由と日付は、「この人の管理を終了する」を押すまで保存しない。以前の版が端末に残した分も、ここで外れる（終了メモと引き継ぎの下書きは残す） */
  const noEnd = (st) => (st && isObj(st.ui) && isObj(st.ui.end) ? Object.assign({}, st, { ui: Object.assign({}, st.ui, { end: Object.fromEntries(Object.entries(st.ui.end).filter(([, d]) => isObj(d)).map(([k, d]) => { const x = Object.assign({}, d); delete x.reason; delete x.end; return [k, x]; })) }) }) : st);
  function doSave() {
    saveTimer = null;
    admTrim();
    let wrote = true;
    try { wrote = Store.save(noEnd(S)) !== false; saveState = 'ok'; } catch (e) { saveState = Store.memoryOnly ? 'mem' : 'fail'; }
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
  const syncMsg = () => (PV ? '保存されません' : `<i class="sd ${sync}" aria-hidden="true"></i>${SYNC[sync] || ''}${sync === 'error' && Store.lastError ? '（' + esc(Store.lastError) + '）' : ''}${sync === 'error' ? ' <button type="button" class="lnk" data-a="syncRetry">もう一度保存する</button>' : ''}`);
  let COMPEND = 0;
  function setSync(s) {
    if (s === 'error' && COMPEND && Date.now() - COMPEND < 15000) { COMPEND = 0; toast('メモを保存できませんでした' + (Store.lastError ? '（' + Store.lastError + '）' : '') + '。通信状況を確かめて「もう一度保存する」を押してください'); }
    if (s === 'saved') COMPEND = 0;
    if (s === sync && s !== 'error') return;
    sync = s;
    const el = document.getElementById('syncst');
    if (el) { el.className = `sync ${s}`; el.innerHTML = syncMsg(); }
    const mo = document.getElementById('msync'); // スマホで、保存できていないときだけ上に出す
    if (mo) { mo.className = `msync ${s}`; mo.innerHTML = syncMsg(); }
  }
  if (Store.cloud) Store.onStatus = setSync;

  /* ---------- 相手の変更を取り込む ---------- */
  // 入力中の欄があるときは、欄を離れるまで待ってから取り込む（書きかけの文字を消さない）
  let remoteWait = null;
  const editing = () => { const a = document.activeElement; return !!(a && root.contains(a) && a.matches('input,textarea,select,[contenteditable]')); };
  function tryRemote() {
    if (!remoteWait || saveTimer || editing() || document.querySelector('.modal')) return;
    const ui = S.ui, was = S;
    S = remoteWait; remoteWait = null; S.ui = ui;
    const lb = normalize();
    if (Store.adopt) Store.adopt(lb ? {} : S); // 付け替えたときは、届いた内容と違うので必ず送る
    if (carryDeleted(was, S) || lb) save(); // 届いた内容から削除の印が抜けていたら、足して保存し直す
    render();
  }
  /** 開いたままの画面も、日付が変わったら今日の日付に合わせる。面談の画面では、見ている週を変えない。入力中は終わるまで待つ */
  function dayTurn() {
    if (document.visibilityState === 'hidden' || DS.today() === TODAY || saveTimer || editing() || document.querySelector('.modal')) return;
    const was = CUR; clock(); if (S.ui.week === was && view !== 'box') S.ui.week = CUR;
    render();
  }
  function applyRemote(shared) { carryDeleted(shared, S); remoteWait = shared; tryRemote(); }
  /**
   * 人の削除の印を引き継ぐ。共有データは後から保存した方が残るため、削除前の画面を開いていた人が保存しても、削除した人が戻らないようにする。
   * 全消去や初期データへの戻しをまたいでは引き継がない（gen が変わる）。足した印があれば true
   */
  function carryDeleted(from, to) {
    const a = from && from.master, b = to && to.master;
    if (!isObj(a) || !isObj(b) || !isObj(a.deleted) || (a.gen || '') !== (b.gen || '')) return false;
    const add = Object.keys(a.deleted).filter((k) => okId(k) && isObj(a.deleted[k]) && !(isObj(b.deleted) && Object.hasOwn(b.deleted, k)));
    if (add.length) b.deleted = Object.assign({}, b.deleted, Object.fromEntries(add.map((k) => [k, a.deleted[k]])));
    return add.length > 0;
  }
  const newGen = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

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
  /* 個人の月間の数字（目標、現状、生産性、着地予測、区分）は、左の一覧と同じ listMo の月で出す。月次まとめなど、面談の月で見る所だけ mo を渡す */
  const tgOf = (tid, w, mo = listMo(w)) => DS.target(tid, mo);
  /** その月の予定稼働日数（月間）。今月の分が未入力なら、MV日報の稼働日数と残りの日数から出す（計算だけに使い、保存しない）。残りの日数も無ければ未入力のまま */
  function plOf(tid, w, mo = listMo(w)) { const p = planOf(metP(tid, moWeek(w, mo))), t = DS.trainee(tid); return p != null || mo !== TODAY.slice(0, 7) || !t ? p : moTot(t, mo).planned; }
  /** 未入力のまま計算に使っている、自動の予定稼働日数。入力欄に「自動20」のように薄く出す */
  const plAuto = (tid, w, mo = listMo(w)) => (planOf(metP(tid, moWeek(w, mo))) == null ? plOf(tid, w, mo) : null);
  /** 生産性の目標達成基準の自動計算：月間目標 ÷ 予定稼働日数（小数第2位）。どちらかが無ければ未算出 */
  function autoStd(tid, w, mo = listMo(w)) { const tg = tgOf(tid, w, mo), pl = plOf(tid, w, mo); return num(tg) && pl != null ? Math.round((int(tg) / pl) * 100) / 100 : null; }
  /** この人だけの目標達成基準があればその値、なければ自動計算。以前の全員共通の値（pstd.def）は使わない */
  function stdOf(tid, w, mo = listMo(w)) { const v = ((S.master.pstd || {}).per || {})[tid]; return num(v) ? v : autoStd(tid, w, mo); }
  function nums(tid, w, mo = listMo(w)) {
    let m = metP(tid, moWeek(w, mo)) || {};
    // 見ている週と月が違うとき（月が変わった直後など）は、週の記録ではなく、その月の実績から出す
    const t = mo === monthOf(w) ? null : DS.trainee(tid);
    if (t) { const o = mvCalc(t, w, mo); m = Object.assign({}, m, { prod: o.prod, fc: o.fc }); }
    else if (!num(m.fc) && plAuto(tid, w, mo) != null) m = Object.assign({}, m, { fc: mvCalc(DS.trainee(tid), w, mo).fc }); // 予定稼働日数が自動のときの着地予測
    const tg0 = tgOf(tid, w, mo), tg = num(tg0) ? int(tg0) : null, fc = num(m.fc) ? int(m.fc) : null, prod = num(m.prod) ? m.prod : null, std = stdOf(tid, w, mo);
    return { m, tg, fc, prod, std, planned: plOf(tid, w, mo), gap: fc != null && tg != null ? fc - tg : null };
  }
  /** 順調になるのは、生産性 >= 目標達成基準 かつ 着地予測 >= 月間目標 のときだけ。値が無いときは0とせず、要注意の理由に出す */
  const WAITD = 7;
  /** 今月の最初の7日で、まだ稼働の実績が無い人は「判定前」。前の月の結果でも、記録が無いことでも、要注意にしない */
  const waitT = (mo) => `${mLabel(mo)}の実績が入ると判定します`;
  function judge(tid, w, mo = listMo(w)) {
    const x = nums(tid, w, mo); if (mo === TODAY.slice(0, 7) && +TODAY.slice(8) <= WAITD && x.prod == null) return { c: 'wait', why: [waitT(mo)] };
    const why = [], noPlan = x.planned == null && (x.std == null || x.fc == null);
    if (x.prod == null) why.push('生産性の記録なし');
    else if (x.std != null && x.prod < x.std) why.push(`生産性が${ofMo(mo)}目標達成基準を下回る`);
    if (noPlan) why.push('予定稼働日数が未入力');
    if (x.tg == null) why.push('月間目標が未入力');
    else if (x.fc == null) { if (!noPlan) why.push('着地予測が未算出'); }
    else if (x.fc < x.tg) why.push('着地予測が目標未満');
    return { c: why.length ? 'watch' : 'normal', why };
  }
  function clsOf(tid, w, mo = listMo(w)) {
    if (preOf(DS.trainee(tid))) return { c: 'pre', auto: { c: 'pre', why: [] }, manual: false };
    const a = judge(tid, w, mo), man = S.master.cls[tid];
    return { c: man || a.c, auto: a, manual: !!man };
  }
  const CLS = { focus: '重点', watch: '要注意', normal: '順調', ended: '管理終了', pre: '稼働前', wait: '判定前' };
  const light = (tid, w) => clsOf(tid, w).c === 'normal';
  function whyText(tid, w) {
    const c = clsOf(tid, w);
    if (c.c === 'pre') return `${ymd(DS.trainee(tid).start)}から稼働`;
    if (c.manual) return `手動で${CLS[c.c]}にしています（自動判定は${CLS[c.auto.c]}）`;
    if (c.c === 'wait') return c.auto.why[0];
    if (c.c === 'normal') return '生産性・着地予測ともに目標を満たしています';
    return (c.auto.why.join('、') + 'のため要注意').replace('下回るのため', '下回るため');
  }

  /* ---------- 所属の箱・区分ラベル・主担当の選択肢（全員で共有。追加と削除ができる） ---------- */
  const OPTL = { dept: '所属の箱（課・部署）', label: '区分ラベル', main: '主担当' };
  const OPTX = { dept: '例：営業1課', label: '例：業務委託', main: '例：佐藤' };
  const useOf = (k, v) => DS.trainees().filter((t) => boxVal(t, k) === v).length;
  const labelOf = (t) => String(t.label || '').trim();
  /** 区分ラベルの色：管理する2種類（インハウス）だけに色を付け、アウトは白地とグレーの枠。ほかは名前ごとにいつも同じ色 */
  const LBC = { '': 'lb-none', 'インハウス（自社）': 'lb-g', 'インハウス（代理店）': 'lb-y', 'アウト（代理店）': 'lb-o' };
  const lblCls = (v) => (Object.hasOwn(LBC, v) ? LBC[v] : 'lb-x' + ([...v].reduce((n, c) => n + c.codePointAt(0), 0) % 4));
  const lblTag = (t) => `<span class="lbl ${lblCls(labelOf(t))}" title="区分ラベル：${esc(labelOf(t) || '未設定')}">${esc(labelOf(t) || '未設定')}</span>`;
  /** 管理者の表示名か。同じ表示名のリーダーがいるときはリーダーとして扱う。招待の一覧を読めるのは管理者だけなので、リーダーの画面で名前から分かるのは最初の管理者だけ */
  function isAdm(n) {
    n = String(n || '').trim(); if (!n) return false;
    const has = (role) => IV.list.some((x) => String(x.name || '').trim() === n && (x.role === 'admin' || x.email === OWNER ? 'admin' : 'leader') === role);
    if ((!SES.owner && n === ME) || has('leader')) return false;
    return n === MV.OWNER_NAME || n === ownerName() || (SES.owner && n === ME) || has('admin');
  }
  /**
   * 追加した管理者の名前を、全員で共有する主担当の選択肢から外す（リーダーの画面では管理者と見分けられず、0名の箱が残るため）。
   * 管理者がほかの変更を保存するときに一緒に直す。だれかの主担当になっている名前と、担当者名の記録（master.people）は変えない
   */
  function admTrim() {
    if (IV.st !== 'ok' || !S.master.opts || !Array.isArray(S.master.opts.main)) return;
    const l = S.master.opts.main.filter((v) => v === MV.OWNER_NAME || !isAdm(v) || useOf('main', v));
    if (l.length !== S.master.opts.main.length) S.master.opts.main = l;
  }
  /** 選択肢から選ぶ欄。選択肢から外した値をいま使っている人は、その値をそのまま残して見せる */
  function optSel(k, cur, attrs) {
    cur = String(cur || '').trim();
    const list = optsOf(k);
    const keep = cur && !list.includes(cur);
    return `<select ${attrs}><option value="">未設定</option>${list.map((v) => `<option value="${esc(v)}"${v === cur ? ' selected' : ''}>${esc(v)}</option>`).join('')}${keep ? `<option value="${esc(cur)}" selected>${esc(cur)}（選択肢から削除済み）</option>` : ''}</select>`;
  }
  /** 選択肢を編集：一覧と削除、追加の欄 */
  /* 選択肢の削除：1件ずつの削除ボタンは置かず、チェックを入れて「選択したN件を削除」、確かめてから消す */
  const OSEL = { dept: [], label: [], main: [] }, OCF = {};
  const oselOf = (k) => (OSEL[k] = (OSEL[k] || []).filter((v) => optsOf(k).includes(v)));
  function optEd(k) {
    const list = optsOf(k), sel = oselOf(k);
    const li = list.map((v) => { const n = useOf(k, v), on = sel.includes(v); return '<li' + (on ? ' class="on"' : '') + '><label class="opck"><input type="checkbox" data-a="opSel" data-k="' + k + '" data-v="' + esc(v) + '"' + (on ? ' checked' : '') + ' aria-label="' + esc(v) + 'を選ぶ"><span class="opv' + (k === 'label' ? ' lbl ' + lblCls(v) : '') + '">' + esc(v) + '</span></label>' + (n ? '<small class="mut">' + n + '名が使用中</small>' : '') + '</li>'; }).join('');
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
    save();
    return { msg: `${OPTL[k]}の選択肢に「${v}」を追加しました` };
  }
  function optDelV(k, v) {
    S.master.opts[k] = optsOf(k).filter((x) => x !== v);
    save();
    const n = useOf(k, v);
    return { msg: `「${v}」を選択肢から削除しました${n ? `。いま設定している${n}名の登録はそのまま残ります` : ''}` };
  }

  /* ---------- 新人と並び ---------- */
  const endOf = (tid) => S.master.ended[tid] || null;
  /** 週次面談の対象：管理終了の人と、組織でリーダーにした人（目標と実績だけを組織と計画に出す）を除く */
  const activeAt = (w) => DS.trainees().filter((t) => !endOf(t.id) && !orgRole(t.id) && !preOf(t) && (!t.start || t.start <= add(w, 6)));
  /** 稼働開始日がまだ来ていない人。一覧には残し、判定と合計には入れない。その日になれば自動で外れる */
  const preOf = (t) => !!t && okDay(t.start) && t.start > TODAY && !endOf(t.id) && !orgRole(t.id);
  const preTag = (t) => `<small class="prest">${+t.start.slice(5, 7)}/${+t.start.slice(8, 10)}から稼働</small>`;
  /** 稼働前の人の数字の画面（今週の面談、月間レビュー、推移、スマホの実績） */
  const preBody = (t) => `<div class="pad prep"><div class="card"><h3>数字</h3>${['現状', '目標', '生産性', '着地予測'].map((l) => `<div class="kv"><span class="k">${l}</span><div class="v mut">稼働前</div></div>`).join('')}</div><p class="mut sm">稼働開始日（${ymd(t.start)}）になると、通常の表示に変わります。<a href="${hp(t.id, 'info')}">基本情報を見る</a></p></div>`;
  const optsOf = (k) => ((S.master.opts || {})[k] || []);
  /** 左の一覧の並び：面談する人、順調の順。
   * ログイン中の人のグループのメンバーがいれば、その人たち（own）を先に、ほかの担当（rest）を後に並べる。いなければ全員が rest */
  /** 左の一覧の1人分の数字。月は listMo */
  const listCalc = (t, w) => mvCalc(t, w), listGap = (t, w) => nums(t.id, w).gap;
  function groups(w) {
    const list = activeAt(w).map((t) => ({ t, c: clsOf(t.id, w).c, gap: listGap(t, w) }));
    const by = (a, b) => (a.gap == null ? 1 : b.gap == null ? -1 : a.gap - b.gap);
    const rank = (a, b) => (a.c === b.c ? by(a, b) : a.c === 'focus' ? -1 : b.c === 'focus' ? 1 : a.c === 'normal' ? 1 : b.c === 'normal' ? -1 : 0);
    const meet = list.filter((x) => x.c !== 'normal').sort(rank);
    const norm = list.filter((x) => x.c === 'normal').sort(by);
    const pre = DS.trainees().filter(preOf).map((t) => ({ t, c: 'pre', gap: null }));
    const all = meet.concat(norm, pre), own = all.filter((x) => isMine(x.t.id)), rest = all.filter((x) => !own.includes(x));
    // 箱の並び順にそろえる
    { const ns = [...new Set([...optsOf('dept'), ...all.map((x) => String(x.t.dept || '').trim())])], at = (x) => { const d = String(x.t.dept || '').trim(); return d ? ns.indexOf(d) : ns.length; }; [own, rest].forEach((l) => l.sort((a, b) => at(a) - at(b))); }
    return { meet, norm, pre, own, rest, order: own.concat(rest) };
  }

  /* ---------- 週の記録・アクションプラン・結果・コメント ---------- */
  function rec(tid, w, create) {
    const k = `${tid}|${w}`;
    if (!S.wk[k] && create) S.wk[k] = {};
    return S.wk[k] || {};
  }
  const promsOf = (tid, w) => Object.values(S.prom).filter((p) => p.tid === tid && p.wk === w);
  /** 結果の1行。×は、以前の「動かした結果」が残っていれば先に出し、できなかった理由を続ける */
  const factOf = (r) => (!r ? '' : isX(r.v) ? [r.note, blankV(r.why) ? '' : '理由：' + r.why].filter((v) => !blankV(v)).join('　') : r.note || '');
  /** アクションプランの1行の文。以前の完了条件が別に残っていれば後ろにつなげる */
  const lineOf = (p) => MV.coach.line(p.what, p.cond);
  const resOf = (p) => (S.pres[p.id] && S.pres[p.id].v ? S.pres[p.id] : null);
  const carryOf = (p) => Object.values(S.prom).find((x) => x.carry === p.id) || null;
  const MEMO_BY = new Set(['u1', 'u2', 'memo']); // 氏名で書いたメモと、以前の形式のメモ（以前の本人のコメントは保存に残っても出さない）
  const comsOf = (tid, w) => Object.values(S.com).filter((c) => c.tid === tid && (c.name || MEMO_BY.has(c.by)) && (!w || c.wk === w)).sort((a, b) => { const x = a.wk + '|' + (a.ts || a.at || ''), y = b.wk + '|' + (b.ts || b.at || ''); return x < y ? -1 : x > y ? 1 : 0; });
  const dueText = (d) => (d === 'daily' ? '毎日' : d ? `${md(d)}まで` : '期限なし');
  // 先週の振り返りは「実行状況」と「効果検証」の2軸。値は本人の結果と同じ done / partial / no を使う
  const EXEC = { no: '× できなかった', partial: '× できなかった', done: '○ できた' };
  const OX = [['done', '○ できた'], ['no', '× できなかった']];
  const isX = (v) => v === 'no' || v === 'partial';
  /** 続けて何週目のアクションプランか。繰り越したときに cn として持たせる。cn の無い以前のアクションプランは、元のアクションプランまでさかのぼって数える */
  const contOf = (p) => (Number.isInteger(p.cn) && p.cn > 1 && p.cn < 1000 ? p.cn : p.carry ? chainOf(p).length + 1 : 1);
  const carryTag = (p) => { const n = contOf(p); return n > 1 ? `<span class="tag carry">継続${n}週目</span>` : ''; };
  const EV = { wait: '検証待ち', good: '改善あり', some: '一部改善', none: '改善なし', hold: '判断保留' };
  const evOf = (p) => { const r = resOf(p); return r && r.v !== 'no' ? r.ev || 'wait' : null; };
  /** 効果の検証が残っているアクションプラン（先週より前の3週。検証待ち、または確認日が来た判断保留） */
  function verifyList(tid, w) {
    const pw = add(w, -7);
    return Object.values(S.prom).filter((p) => p.tid === tid && p.wk < pw && p.wk >= add(w, -28)).filter((p) => {
      const e = evOf(p), r = resOf(p);
      return e === 'wait' || (e === 'hold' && (!r.chk || r.chk <= add(w, 6)));
    }).sort((a, b) => (a.wk < b.wk ? -1 : 1));
  }
  /** 持ち越しの経過（元のアクションプランまでさかのぼる） */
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
  /** ×のアクションプランを、翌週（いま開いている週）のアクションプランへそのまま写す。すでに写してあれば何もしない */
  function carryOver(p) {
    if (carryOf(p)) return null;
    const id = newId('q'), ts = nowTs();
    const c = { id, tid: p.tid, wk: add(p.wk, 7), what: p.what, who: p.who === 'u2' ? 'main' : p.who, due: '', carry: p.id, cn: contOf(p) + 1, auto: true, at: TODAY,
      meta: { prom: { name: ME, email: SES.email || '', ts } }, log: [{ g: 'prom', f: 'what', name: ME, email: SES.email || '', ts, text: p.what }] };
    if (!blankV(p.cond)) c.cond = p.cond;
    if (!blankV(p.crit)) c.crit = p.crit;
    if (p.vdate) c.vdate = up(p.vdate);
    S.prom[id] = c;
    return c;
  }
  /** ×から○に変えたら、手を入れていない繰り越しは外す */
  function syncCarry(p) {
    const r = resOf(p), c = carryOf(p);
    if (!(r && isX(r.v)) && c && c.auto) { delete S.prom[c.id]; delete S.pres[c.id]; }
  }
  function newId(pre) { let id; do { id = pre + ++S.seq; } while (S.prom[id] || S.com[id]); return id; }
  /** 基本情報の「変更の記録」。誰が変えたかを文の頭に入れる（例：片桐が主担当を河村に変更） */
  function addLog(tid, text) { (S.master.log[tid] = S.master.log[tid] || []).unshift({ at: TODAY, ts: nowTs(), name: ME, text: `${ME}が${text}` }); }

  /* ---------- 小さな部品 ---------- */
  const ICON = {
    done: '<svg class="ri done" viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="9"/><path d="M5.8 10.3l2.8 2.8 5.6-5.8" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    partial: '<svg class="ri partial" viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="8.2" fill="#fff" stroke-width="1.8"/><path d="M10 1.8a8.2 8.2 0 0 0 0 16.4z"/></svg>',
    no: '<svg class="ri no" viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="9"/><path d="M6.8 6.8l6.4 6.4M13.2 6.8l-6.4 6.4" stroke="#fff" stroke-width="2" stroke-linecap="round"/></svg>',
    none: '<svg class="ri none" viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="8.2" fill="none" stroke-width="1.6" stroke-dasharray="3 2.4"/></svg>',
  };
  const CHEV = (d) => `<svg class="chev" viewBox="0 0 16 16" aria-hidden="true"><path d="${d < 0 ? 'M10 3.5L5.5 8l4.5 4.5' : 'M6 3.5L10.5 8 6 12.5'}" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  const badge = (c) => `<span class="bd ${c}">${CLS[c]}</span>`;
  const av = (name) => `<i class="av" aria-hidden="true">${esc(ini(name))}</i>`;
  const gapCls = (g) => (g == null ? 'na' : g < 0 ? 'neg' : 'pos');
  const pidOf = (p) => 'f_' + p.replace(/[^\w]/g, '_');
  /** 押すとその場で書き換えられる文（表示はふつうの文、押すと入力欄になる） */
  const ce = (path, ph, o = {}) => `<${o.tag || 'div'} class="ce ${o.cls || ''}" id="${pidOf(path)}" contenteditable="plaintext-only" role="textbox" data-b="${esc(path)}" data-ph="${esc(ph)}"${o.single && /note/.test(o.cls || '') ? ' data-single="1"' : ' data-nl="1"'}${o.label ? ` aria-label="${esc(o.label)}"` : ''}>${esc(o.val ?? getP(path) ?? '')}</${o.tag || 'div'}>`;
  /** 値の入力欄（基本情報・月間目標など）。枠は押したときだけ出る */
  function ie(path, o = {}) {
    const v = getP(path);
    const at = `id="${pidOf(path)}" data-b="${esc(path)}"${o.num ? ' data-t="num"' : o.int ? ' data-t="int"' : o.type === 'date' ? ' data-t="date"' : ''}${o.log ? ` data-log="${esc(o.log)}"` : ''}${o.r ? ' data-r="1"' : ''} aria-label="${esc(o.label || '')}"`;
    if (o.type === 'date') { const iv = /^\d{4}-\d{2}-\d{2}$/.test(String(v || '').slice(0, 10)) ? String(v).slice(0, 10) : ''; const old = v && !iv ? `<small class="mut dtold">以前の入力：${esc(v)}</small>` : ''; return `<input class="ie dt ${o.cls || ''}" type="date"${o.max ? ` max="${o.max}"` : ''} ${at} autocomplete="off" value="${esc(iv)}">${old}`; }
    if (o.int) return `<input class="ie ${o.cls || ''}" type="number" step="1" min="0" inputmode="numeric" ${at} value="${esc(num(v) ? int(v) : '')}" placeholder="${esc(o.ph || '')}">`;
    return `<input class="ie ${o.cls || ''}" type="text" maxlength="${LIM.name}" ${at}${o.num ? ' inputmode="decimal" autocomplete="off"' : ''}${o.list ? ` list="${o.list}" autocomplete="off"` : ''} value="${esc(o.num && num(v) ? v.toFixed(2) : v ?? '')}" placeholder="${esc(o.ph || '空いている欄を押して入力')}">`;
  }
  function plainSel(path, opts, o = {}) {
    const v = getP(path) ?? '';
    return `<select class="ps ${o.cls || ''}" id="${pidOf(path)}" data-b="${esc(path)}" aria-label="${esc(o.label || '')}"${o.r ? ' data-r="1"' : ''}>${opts.map(([k, l]) => `<option value="${esc(k)}"${k === v ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
  }
  /** 以前のアクションプランに残る「誰が」の表示名（先週の振り返りと編集履歴で使う）。新しいアクションプランには持たせない */
  const whoLabel = (v, tid) => {
    if (v === 'self') return '本人';
    if (v === 'main' || v === 'u2') { const l = DS.trainee(leadsOf(tid)[0]); return l ? `リーダー ${l.name}` : 'リーダー'; }
    if (v === 'u1') return '片桐';
    return String(v || '').startsWith('n:') ? v.slice(2) : '';
  };

  /** 値の頭に付ける月の名前。今月なら「今月の」、過ぎた月なら「11月の」 */
  const ofMo = (mo) => (mo === moOf(TODAY) ? '今月の' : `${mLabel(mo)}の`);

  /* ---------- グラフ（インラインSVG） ---------- */
  /** 推移に出す週：生産性か獲得件数がある最初の週から、見ている週まで。途中の空の週も、空のまま並べる */
  const weeksOf = (tid, upto) => { const ws = WEEKS.filter((w) => w <= upto), i = ws.findIndex((w) => { const m = met(tid, w) || {}; return num(m.prod) || num(m.wins); }); return i < 0 ? [] : ws.slice(i); };
  const NOSTD = '目標達成基準は未設定（月間目標と目標達成基準で予定稼働日数を入力）';
  /** v：週ごとの生産性、st：同じ週の目標達成基準 */
  function trendText(v, st) {
    if (v.length < 2) return '推移を出すには2週分の数字が必要です';
    if (v.every((y, i) => num(st[i]) && y >= st[i])) return `${v.length}週とも目標達成基準を上回っています`;
    let up = 0, dn = 0;
    for (let i = v.length - 1; i > 0 && v[i] > v[i - 1]; i--) up++;
    for (let i = v.length - 1; i > 0 && v[i] < v[i - 1]; i--) dn++;
    if (up >= 2) return `${up}週続けて上がっています`;
    if (dn >= 2) return `${dn}週続けて下がっています`;
    return up ? '先週より上がっています' : dn ? '先週より下がっています' : '横ばいです';
  }

  /* ---------- 閲覧専用：リーダーが、自分のグループではない人を開いたとき ----------
   * 画面は共通のまま作り、最後に入力欄を読むだけの表示に変えて、編集のボタンを外す（lockView）。
   * 操作の側でも、ボタン（A の各操作）と入力（下の capture のイベント）の両方で止める。 */
  const roText = () => '閲覧専用（グループのリーダーと管理者だけが編集できます）';
  const roNote = (t) => `<p class="rolock" id="rolock" role="status">${esc(roText())}</p>`;
  const EDA = ['aiAsk', 'recUrl', 'recDel', 'res', 'chg', 'chgEv', 'ev', 'carryP', 'pSel', 'pDelSel', 'addProm', 'addCom', 'mbNote', 'mbEdit', 'setCls', 'reason', 'endIt', 'restore'];
  function lockView() {
    if (view !== 'box' || !vtid || canEd(vtid)) return;
    const b = root.querySelector('.mainc .bb'); if (!b) return;
    const all = (q, f) => b.querySelectorAll(q).forEach(f);
    // 選び直しのボタンは、選んである言葉だけを残す
    all('button.rw, button.evw', (x) => { const s = document.createElement('b'); s.className = x.className + ' rotx'; s.textContent = x.textContent; x.replaceWith(s); });
    all('.rseg[id^="seg_"]', (x) => { if (x.nextElementSibling) x.nextElementSibling.remove(); x.outerHTML = '<b class="rw none rotx">未入力</b>'; });
    all('.rseg.ev', (x) => { const on = x.querySelector('.on'); x.outerHTML = `<b class="evw rotx">${on ? on.textContent : ''}</b>`; });
    all('.rseg[aria-label="手動で決める区分"]', (x) => { const on = x.querySelector('.on'); x.outerHTML = `<b class="rotx">${on ? on.textContent : ''}</b>`; });
    all('[contenteditable]', (x) => { x.removeAttribute('contenteditable'); x.removeAttribute('role'); x.dataset.ph = '未記入'; x.classList.add('rotx'); });
    all(EDA.map((a) => `[data-a="${a}"]`).join() + ',.pck,.selbar,.cw.aside,.radd,.opbtn,.oped,#aihint,.aib,.pr[data-draft]', (x) => x.remove());
    all('#promsec .pl:empty', (x) => { x.innerHTML = '<p class="empty-note">この週のアクションプランはありません。</p>'; });
    all('#aibox:empty', (x) => { x.innerHTML = '<p class="mut sm">この週の壁打ちはまだありません。</p>'; });
    all('.mdate input', (x) => { x.disabled = true; });
    if (tab === 'info') all('.sec > p.mut', (x) => x.remove());
    all('.recs > .rnone', (x) => { x.textContent = '録音はまだありません'; });
    all('[data-b],[data-num],[data-sup],[data-rb]', (x) => { if (!x.matches('input,textarea,select')) return; x.disabled = true; x.classList.add('rotx'); if (x.placeholder) x.placeholder = '未記入'; });
    if (tab === 'end') { if (endOf(vtid)) all('.er', (x) => x.remove()); else b.innerHTML = '<div class="pad"><p class="empty-note">管理の終了は、グループのリーダーか管理者が行います。</p></div>'; }
  }
  /** 入力欄・ボタンが、だれの記録に書き込むものか。どの新人のものでもなければ空（月間目標の画面は、リーダーも全員分を変えられる） */
  function tidOf(el) {
    const d = el.dataset || {}, prom = (id) => (S.prom[id] || {}).tid || '', box = (id) => ((S.recBoxes || {})[id] || {}).traineeId || '';
    if (d.b) {
      const p = d.b.split('.');
      if (p[0] === 'wk' || (p[1] === 'targets' && view === 'box')) return p[p[0] === 'wk' ? 1 : 2].split('|')[0];
      if (p[0] === 'prom' || p[0] === 'pres') return prom(p[1]) || vtid;
      if ((p[0] === 'master' && ['added', 'edits'].includes(p[1])) || (p[0] === 'ui' && p[1] === 'end')) return p[2];
      if (p[0] === 'master' && p[1] === 'pstd' && view === 'box') return p[3];
      if (p[0] === 'ui' && p[1] === 'draft') return p[2].replace(/^aside_/, '');
      return '';
    }
    if (d.rb || d.recf || d.rdz || d.rnew) return box(d.rb) || d.tid || vtid;
    if (d.sup || (d.num && view === 'box')) return d.tid;
    return '';
  }
  const roOnly = (tid) => !tid || !canEd(tid);
  const roStop = (tid) => { if (!tid || canEd(tid)) return false; toast(roText()); return true; };
  // 入力・貼り付け・ファイルの選択とドロップは、ほかの処理より先に確かめて止める
  ['input', 'change', 'focusin', 'keydown', 'drop'].forEach((ev) => root.addEventListener(ev, (e) => {
    const el = ev === 'drop' ? e.target.closest && e.target.closest('[data-rdz]') : e.target; if (!el) return;
    const tid = tidOf(el); if (!tid || canEd(tid)) return;
    e.stopImmediatePropagation(); if (ev !== 'focusin' && !(ev === 'keydown' && e.key === 'Tab')) e.preventDefault();
    if (ev === 'change' || ev === 'drop') { roStop(tid); render(); }
  }, true));

  /* ---------- 画面：外枠 ---------- */
  let view = 'box', vtid = null, tab = 'now';
  /* ---------- スマホ（幅820px以下）----------
   * 上の帯は1段（3本線、ロゴ、いま開いている人、メモ）。左枠はふだん隠し、3本線で左から引き出す。下には4つのタブ（週報、実績、推移、録音）を固定する。
   * 週報は「数字の確認」「課題」「次の一手」を縦に続けて出し、上に固定した番号で移る。週報と実績、録音は同じ「今週の面談」の中身で、見せる画面だけを MP で切り替える（欄と保存はPCと同じ）。
   * 一覧はPCの左枠と同じものを使うので、並びと数字はいつも同じになる。PCの画面の中身は変えない */
  const MQ = matchMedia('(max-width:820px)');
  let MOB = MQ.matches, SHEET = '', MEMOM = false, MP = '1', MPT = null, MPK = false, STEPL = 0; // SHEET：引き出しが開いていれば pick。MP：見せている画面（1・2・3＝週報のいま見ている番号、num、rec）。STEPL：番号を押して移っている間。MPT：その画面を見ている人。MPK：スワイプで移った直後（見ていたタブのまま次の人へ）。MEMOM：スマホでメモを開いているか（端末には覚えない）
  MQ.addEventListener('change', () => {
    if (matchMedia('print').matches || MOB === MQ.matches) return; // 印刷で紙の幅になったときは変えない
    const a = document.activeElement; if (a && root.contains(a)) a.blur();
    MOB = MQ.matches; SHEET = ''; MEMOM = false; render();
  });
  const memoOn = () => (MOB ? MEMOM : MEMOO);
  /** シートの開け閉め。描き直さずに見た目だけ切り替える。開いている間は後ろの画面を触れなくする */
  function shApply() {
    const l = root.querySelector('.layout'), on = MOB && !!SHEET; if (!l) return;
    if (on) l.dataset.sh = SHEET; else delete l.dataset.sh;
    document.documentElement.classList.toggle('shopen', on);
    l.querySelectorAll('.appbar, .mainc, .mfoot').forEach((x) => { x.inert = on; });
    l.querySelectorAll('[data-sho]').forEach((b) => b.setAttribute('aria-expanded', String(on && b.dataset.sho === SHEET)));
    const sd = l.querySelector('.side');
    if (on && sd) { sd.setAttribute('role', 'dialog'); sd.setAttribute('aria-modal', 'true'); sd.setAttribute('aria-label', '週報の対象者'); }
  }
  function shSet(k) {
    const was = SHEET; SHEET = MOB ? k : ''; shApply();
    if (SHEET) {
      const sd = root.querySelector('.side'), on = SHEET === 'pick' && sd.querySelector('.plist a.on'); sd.scrollTop = 0;
      if (on) on.scrollIntoView({ block: 'center' });
      sd.querySelector('.msh .mx').focus({ preventScroll: true });
    } else if (was) { const b = root.querySelector(`[data-sho="${was}"]`); if (b) b.focus({ preventScroll: true }); setTimeout(tryRemote, 0); }
  }
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && SHEET && !document.querySelector('.modal')) shSet(''); });
  function mobBar(w) {
    const t = view === 'box' && vtid && DS.trainee(vtid), e = t && endOf(t.id), rl = t && orgRole(t.id);
    const who = t ? `<span class="mn">${esc(t.name)}</span>${rl ? ldTag('lead') : badge(e ? 'ended' : clsOf(t.id, w).c)}` : '';
    return `<header class="appbar"><button type="button" class="mico mham" data-a="shOpen" data-sho="pick" aria-haspopup="dialog" aria-expanded="false" aria-label="人の一覧を開く"><i></i><i></i><i></i></button><button type="button" class="brand" data-a="home" aria-label="週次面談のトップへ戻る">${MV.logo()}</button><p class="mwho">${who}</p>${memoTab()}</header>
<div class="malert"><p class="savest" id="savest">${saveMsg()}</p>${capMsg()}<p class="msync ${sync}" id="msync" role="status">${syncMsg()}</p></div>`;
  }
  /** 引き出しの下の方の、いま開いている人の分：所属と区分の理由、下のタブに無い画面、月次まとめの印刷 */
  function mobPer(w) {
    const t = view === 'box' && vtid && !orgRole(vtid) && DS.trainee(vtid); if (!t) return '';
    return `<div class="mper"><h6>${esc(t.name)}さん</h6>${boxMeta(t, w)}<nav class="snav" aria-label="この人の画面">${TABS.filter(([k]) => ['past', 'info', 'end'].includes(k)).map(([k, l]) => `<a href="${hp(t.id, k)}"${tab === k ? ' class="on"' : ''}>${l}</a>`).join('')}</nav>${PRB(t.id)}</div>`;
  }
  const MIC = { now: '<path d="M4 4h16v12H9l-5 4z"/>', num: '<path d="M5 20v-8M12 20V4M19 20v-5"/>', trend: '<path d="M4 16l5-6 4 4 7-9M4 21h16"/>', rec: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>' };
  /** 下に固定する部分：同じグループの何人目か、4つのタブ */
  function mobFoot() {
    const t = MOB && view === 'box' && vtid && DS.trainee(vtid); if (!t) return '';
    const st = tab === 'now' ? MP : '', ld = !!orgRole(t.id);
    const on = st === 'num' || st === 'rec' ? st : tab === 'recs' ? 'rec' : tab === 'trend' ? 'trend' : tab === 'now' ? 'now' : '';
    return `<div class="mfoot">${on === 'now' ? '<p class="mdots" hidden><span>左右にスワイプで同じグループの次の人へ</span><i role="img"></i></p>' : ''}<nav class="mnav" aria-label="画面の切り替え">${[['now', '週報'], ['num', '実績'], ['trend', '推移'], ['rec', '録音']].map(([k, l]) => `<button type="button" data-a="mTab" data-v="${k}"${on === k ? ' class="on" aria-current="page"' : ''}><svg viewBox="0 0 24 24" aria-hidden="true">${MIC[k]}</svg>${l}</button>`).join('')}</nav></div>`;
  }
  /** 同じグループの人（左の一覧の並びのまま。リーダーも含む） */
  const mates = () => { const a = vtid && root.querySelector(`.plist [data-tid="${CSS.escape(vtid)}"]`), x = a && a.closest('.pgx'); return x ? [...x.querySelectorAll(':scope > .gb > [data-tid]')].map((e) => e.dataset.tid) : []; };
  function mobDots() {
    const p = root.querySelector('.mdots'), ids = mates(), i = ids.indexOf(vtid); if (!p || ids.length < 2) return;
    p.hidden = false; const d = p.querySelector('i'); d.setAttribute('aria-label', `${ids.length}人中${i + 1}人目`);
    d.innerHTML = ids.length > 10 ? `${i + 1}/${ids.length}` : ids.map((x, j) => `<b${j === i ? ' class="on"' : ''}></b>`).join('');
  }
  /** 同じグループの前後の人へ移る。書きかけは先に保存し、保存できていないときだけ確かめる */
  function mateGo(d) {
    const ids = mates(), id = ids[ids.indexOf(vtid) + d]; if (!id || ids.indexOf(vtid) < 0) return;
    const a = document.activeElement; if (a && root.contains(a)) a.blur();
    flush();
    const go = () => { MPK = true; nav('box', id, tab === 'end' ? 'now' : tab); render(); const m = root.querySelector('.mainc'); if (m) m.classList.add(d > 0 ? 'inr' : 'inl'); };
    if (saveState === 'fail' || sync === 'error') { modal('まだ保存できていません', 'このまま次の人へ移りますか。書いた内容はこの画面に残っていますが、保存は終わっていません。', '移る', go, 0, 'とどまる'); return; }
    go();
  }
  (function swipe() {
    let s = null; const wide = (e) => { for (let x = e; x && x !== root; x = x.parentElement) if (x.scrollWidth > x.clientWidth + 2 && /auto|scroll/.test(getComputedStyle(x).overflowX)) return true; return false; };
    root.addEventListener('touchstart', (e) => {
      const p = e.touches[0]; s = null;
      // 表の横送り、入力中の欄、画面の端（端末の「戻る」）から始まった動きは使わない
      if (!MOB || SHEET || MEMOM || view !== 'box' || !vtid || e.touches.length > 1 || !e.target.closest('.mainc') || p.clientX < 24 || p.clientX > innerWidth - 24 || (editing() && e.target === document.activeElement) || e.target.closest('audio, input[type=range]') || wide(e.target)) return;
      s = { x: p.clientX, y: p.clientY };
    }, { passive: true });
    root.addEventListener('touchend', (e) => { const p = e.changedTouches[0], b = s; s = null; if (!b || document.querySelector('.modal')) return; const dx = p.clientX - b.x, dy = p.clientY - b.y; if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 2) mateGo(dx < 0 ? 1 : -1); }, { passive: true });
    root.addEventListener('touchcancel', () => { s = null; }, { passive: true });
  })();
  /* ---------- スマホの面談と実績の中身 ---------- */
  /** 目標まであと何件、1日に何件必要か。残日数が無いときや達成済みのときは言い方を変える */
  function needOf(o) {
    if (!num(o.plan)) return { c: 'na', t: '目標が未入力です' };
    if (!num(o.wins)) return { c: 'na', t: '現状がまだ入っていません' };
    const n = int(o.plan) - int(o.wins);
    if (n <= 0) return { c: 'ok', t: n < 0 ? `目標達成　${-n}件上振れ` : '目標達成' };
    if (!num(o.rest)) return { c: 'na', t: `契約あと${n}件　残り日数は未算出`, s: '残り日数は未算出' };
    if (o.rest <= 0) return { c: 'lk', t: `残り0日　契約あと${n}件不足` };
    return { c: 'lk', a: `残り${int(o.rest)}日で`, b: `契約 1日${Math.ceil(n / int(o.rest))}件`, z: '必要' };
  }
  /** short：すぐ上に「目標まで○件」と出ている枠では、件数を繰り返さない */
  const needHtml = (o, short) => { const x = needOf(o); return x.t ? `<b>${(short && x.s) || x.t}</b>` : `${x.a} <b>${x.b}</b> ${x.z}`; };
  /** 合算予実と目標の差 */
  const fcNote = (o) => { if (!num(o.fc) || !num(o.plan)) return '<span>-</span>'; const d = int(o.plan) - int(o.fc); return d > 0 ? `目標まで <em class="lk">あと${d}件不足</em>` : d < 0 ? `<em class="ov">目標より${-d}件上振れ</em>` : '<em class="ov">目標どおり</em>'; };
  const mNum = (v, u) => (num(v) ? `<b>${int(v).toLocaleString('ja-JP')}</b>${u}` : '<b>-</b>');
  function mobPill(t, w) {
    const e = mvOf(t.id, listMo(w)), at = e && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(e.at) ? e.at : '';
    return at && mvState().c !== 'late' ? `<span class="mvpl">MV日報 ${fmtTs(at)} 取得</span>` : mvPill(t, w);
  }
  function mobStep1(t, w) {
    const o = mvCalc(t, w), std = stdOf(t.id, w), pc = num(o.plan) && o.plan > 0 && num(o.wins) ? Math.floor((o.wins / o.plan) * 100) : null, left = num(o.plan) && num(o.wins) ? int(o.plan) - int(o.wins) : null, nd = needOf(o);
    return `<p class="mwk"><b>${mdw(w)}の週</b><span>実施日 ${mdw(mtgOf(w))}</span>${endOf(t.id) ? '' : mobPill(t, w)}</p>
<section class="mcard mnk"><p class="mrow"><b>${mLabel(listMo(w))}の実績</b><span>稼働日数 ${num(o.work) ? int(o.work) + '日' : '-'}　残り${num(o.rest) ? int(o.rest) + '日' : ' -'}</span></p>
<div class="mbig"><p class="mw">現状 ${mNum(o.wins, '件')}</p><p>目標 ${mNum(o.plan, '件')}</p></div>
<div class="mpb" role="img" aria-label="達成率 ${pc == null ? '未算出' : pc + '%'}"><i style="width:${Math.min(100, pc || 0)}%"></i></div>
<p class="mrow s"><span>達成率 ${pc == null ? '-' : pc + '%'}</span><span>${left == null ? '' : left > 0 ? `目標まで ${left}件` : left < 0 ? `上振れ ${-left}件` : '目標どおり'}</span></p>
<p class="mneed ${nd.c}">${needHtml(o)}</p>
<div class="mtwo"><div><span>合算予実</span><p>${mNum(o.fc, '件')}</p><small>${fcNote(o)}</small></div><div><span>月間生産性</span><p><b>${num(o.prod) ? o.prod.toFixed(2) : '-'}</b></p><small>${num(std) ? `${ofMo(listMo(w))}目標達成基準 ${std.toFixed(2)}${num(o.prod) ? (o.prod < std ? ' を下回る' : ' 以上') : ''}` : `${ofMo(listMo(w))}目標達成基準 未算出`}</small></div></div></section>`;
  }
  const mobStrip = (t, w) => { const o = mvCalc(t, w); return `<p class="mstrip"><span>現状 ${mNum(o.wins, '件')}</span><span>目標 ${mNum(o.plan, '件')}</span><em class="${needOf(o).c}">${needHtml(o)}</em></p>`; };
  const mobDet = (k, title, body, on) => `<details class="mdet" data-k="${k}"${S.ui.open[k] ?? on ? ' open' : ''}><summary>${title}</summary>${body}</details>`;
  const STEPS = ['数字の確認', '課題', '次の一手'], wkMP = () => /^[123]$/.test(MP);
  /** 番号の帯の下の端。ここより下が、帯に隠れずに見えるところ */
  const stepB = () => { const e = root.querySelector('.mstep'); return e ? parseFloat(getComputedStyle(e).top) + e.offsetHeight : 0; };
  function stepOn(v) {
    MP = v;
    root.querySelectorAll('.mstep button').forEach((b) => { const on = b.dataset.v === v; b.classList.toggle('on', on); if (on) b.setAttribute('aria-current', 'step'); else b.removeAttribute('aria-current'); });
  }
  /** 送った位置に合わせて、いま見ている番号を強める。見えている高さの上から4分の1に来ている部分を、いま見ている番号とする */
  function stepSpy() {
    if (!MOB || STEPL || SHEET || !wkMP() || !root.querySelector('.mstep')) return;
    const y = stepB(), at = y + (innerHeight - y) / 4, end = scrollY > 0 && scrollY + innerHeight >= document.documentElement.scrollHeight - 2;
    let v = '1'; ['2', '3'].forEach((k) => { const e = root.querySelector(`.mp[data-mp="${k}"]`); if (e && e.getBoundingClientRect().top <= at) v = k; });
    if (end) v = '3'; if (v !== MP) stepOn(v);
  }
  function stepGo(v) {
    const a = document.activeElement; if (a && root.contains(a) && a.matches('input, textarea, select, [contenteditable]')) a.blur(); // 書きかけは欄を離れたときに保存される
    const e = root.querySelector(`.mp[data-mp="${v}"]`); if (!e) return;
    stepOn(v); clearTimeout(STEPL); STEPL = setTimeout(stepEnd, 1200);
    window.scrollTo({ top: v === '1' ? 0 : Math.max(0, e.getBoundingClientRect().top + scrollY - stepB()), behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }
  function stepEnd() { clearTimeout(STEPL); STEPL = 0; }
  addEventListener('scroll', () => requestAnimationFrame(stepSpy), { passive: true });
  addEventListener('scrollend', () => { if (STEPL) stepEnd(); });
  ['touchstart', 'wheel'].forEach((k) => addEventListener(k, () => { if (STEPL) stepEnd(); }, { passive: true }));
  const mobNum = (t, w) => `<div class="mhd"><h2>${esc(t.name)}さんの実績</h2>${endOf(t.id) ? '' : mobPill(t, w)}</div>${mvSec(t, w)}`, mobRec = (t) => `<div class="mhd"><h2>${esc(t.name)}さんの録音</h2></div>${recSec(t)}`;
  /** リーダー本人の実績、推移、録音。「週報」のタブはグループの画面（viewTeam）なので、空を返す */
  function mobLead(t, w) {
    const k = tab === 'trend' ? 'trend' : MP; if (!['trend', 'num', 'rec'].includes(k)) return '';
    const h = k === 'trend' ? tabTrend(t, w) : `<div class="now mc"><div class="nm"><div class="mp" data-mp="${k}">${k === 'num' ? mobNum(t, w) : mobRec(t)}</div></div></div>`;
    return `${canEd(t.id) ? '' : roNote(t)}<section class="box">${boxHead(t, w)}<div class="bb t-${tab}">${h}</div></section>`;
  }
  function mobNow(t, w, o, foot) {
    const p = (k, h) => `<div class="mp" data-mp="${k}"${MP === k || (wkMP() && /^[123]$/.test(k)) ? '' : ' hidden'}>${h}</div>`, hd = (i) => `<h2 class="mph"><i>${i + 1}</i>${STEPS[i]}</h2>`;
    const steps = `<ol class="mstep">${STEPS.map((l, i) => `<li><button type="button" data-a="mStep" data-v="${i + 1}"${MP === String(i + 1) ? ' class="on" aria-current="step"' : ''}><i>${i + 1}</i>${l}</button></li>`).join('')}</ol>`;
    return `${wkMP() ? steps : ''}${p('1', `${hd(0)}${mobStep1(t, w)}${lastSec(t, w, o)}<section class="mcard"><h3>1件あたりの目安<span>契約1件に必要な数</span></h3>${MV.nippo.perCards(mvCalc(t, w), perOf(t, listMo(w)))}</section>`)}${p('2', `${hd(1)}${mobStrip(t, w)}${anaSec(t, w, o)}`)}${p('3', `${hd(2)}${mobStrip(t, w)}${promSec(t, w, o)}${mobDet('mshare', '共有事項', shareSec(t, w, o), !blankV(rec(t.id, w).share))}${mobDet('mai', 'AIと壁打ちする', aiSec(t, w))}<button type="button" class="btn msave" data-a="mSave">週報を保存</button>${foot}`)}${p('num', mobNum(t, w))}${p('rec', mobRec(t))}`;
  }
  const weekSw = (w) => { const i = WEEKS.indexOf(w); return `<div class="wsw"><button class="ib" data-a="week" data-d="-1"${i <= 0 ? ' disabled' : ''} aria-label="前の週">${CHEV(-1)}</button><b>${mdw(w)} の週</b><span class="wmtg">${MOB ? '実施日' : '面談日'} ${mdw(mtgOf(w))}</span><button class="ib" data-a="week" data-d="1"${i >= WEEKS.length - 1 ? ' disabled' : ''} aria-label="次の週">${CHEV(1)}</button></div>`; };
  const userChip = () => `<span class="uchip" title="${esc(SES.email)}"><b>${esc(ME)}</b><em${SES.owner ? '' : ' class="ld"'}>${ROLE[SES.owner ? 'admin' : 'leader']}</em></span>`;
  const pvBtn = () => (opts.leaderView && SES.rootOwner ? '<button type="button" class="btn sec sm pvb" data-a="pvOpen" aria-label="リーダー表示に切り替え">リーダー表示<span>に切り替え</span></button>' : '');
  /** 上の帯：アプリ名、週の切り替え（曜日つき）、氏名で探す、ログイン中の人 */
  function appbar(w) {
    if (MOB) return mobBar(w);
    return `<header class="appbar"><button type="button" class="brand" data-a="home" aria-label="週次面談のトップへ戻る" title="トップへ戻る">${MV.logo()}<span class="bsep" aria-hidden="true"></span><b>週次面談</b></button>
${weekSw(w)}
<label class="srch"><svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="7" cy="7" r="4.6" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M10.6 10.6l3 3" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg><input type="search" id="srchq" maxlength="60" value="${esc(SQ)}" placeholder="氏名で探す" aria-label="氏名で探す" autocomplete="off"></label>
${userChip()}${pvBtn()}</header>`;
  }
  let SQ = ''; // 上の帯の検索（氏名）
  let BOXT = {}, QON = false; // 箱ごとの全員、検索で箱の合計を絞っているか
  const qn = (x) => nfkc(x).toLowerCase().replace(/\s+/g, '');
  const qHit = (t) => (!SQ.trim() || qn(t.name).includes(qn(SQ)));
  /** 左の一覧を検索の文字で絞る（描き直さずに表示だけ切り替える）。箱の人数と合計も、当てはまる人の分にする */
  function applyQ() {
    const q = SQ.trim(), pl = root.querySelector('.plist'); if (!pl) return;
    let n = 0;
    pl.classList.toggle('q', !!q);
    pl.querySelectorAll('.pp, .ldp').forEach((a) => { const hit = !q || qHit(DS.trainee(a.dataset.tid)); a.hidden = !hit; if (hit) n++; });
    pl.querySelectorAll('.pgx').forEach((x) => {
      const vis = x.querySelectorAll('.pp:not([hidden]), .ldp:not([hidden])').length, k = !!q && !!vis; x.classList.toggle('qopen', k); x.hidden = !!q && !k;
      if (!q && !QON) return;
      const c = x.querySelector('.gc'), sm = x.querySelector('.gsum'), ts = (BOXT[x.dataset.g] || []).filter(qHit);
      if (c && !c.dataset.n) c.dataset.n = c.textContent;
      if (c && x.dataset.g !== 'ended') c.textContent = q ? vis + '名' : c.dataset.n;
      if (sm && ts.length) sm.outerHTML = boxSum(ts, S.ui.week);
    });
    QON = !!q;
    let nf = pl.querySelector('.qnone'); if (q && !n) { if (!nf) { nf = document.createElement('p'); nf.className = 'mut sm qnone'; pl.prepend(nf); } nf.textContent = `「${q}」に当てはまる人はいません`; } else if (nf) nf.remove();
  }
  /* ---------- 左枠の幅（このブラウザに覚える） ---------- */
  const SIDEK = 'merveille-weekly-mtg:side', SW = { def: 272, min: 232, max: 420 };
  const SIDE = (() => { let x = null; try { x = JSON.parse(localStorage.getItem(SIDEK)); } catch (e) { /* 読めないときは初期の幅 */ } x = isObj(x) ? x : {}; return { w: swFit(num(x.w) ? x.w : SW.def) }; })();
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
  /** 左下の「その他」。開くたびに覚えず、画面を開いたときは必ず閉じている */
  let MORE = false;
  const moreBox = (inner, on) => `<div class="sacc${MORE ? ' open' : ''}" data-k="more"><button type="button" class="sach${on ? ' on' : ''}" data-a="more" aria-expanded="${MORE}" aria-controls="sacc_more">${CARET}<span>その他</span></button><div class="sacb" id="sacc_more">${inner}</div></div>`;
  /* ---------- 自動アラート：いまあるデータだけで計算し、ラベルだけを氏名の横と左のカードに出す ----------
   * A1 目標未達ペース：計画と目標達成基準がある人で、生産性が目標達成基準の80%未満。または予定稼働日数の半分以上を終えて獲得が計画の70%未満（計画どおりのペースなら出さない）
   * A3 アクションプランの連続未達：継続2週目以上のアクションプランが×
   * A5 稼働あり獲得0：直近7日分の日別で稼働が3日以上あり、獲得がすべて0 */
  function recentDays(t, w) {
    const mo = monthOf(w), end = add(w, 6), rows = [add(mo + '-01', -1).slice(0, 7), mo, add(mo + '-01', 31).slice(0, 7)].flatMap((x) => MV.nippo.rowsOf(mvOf(t.id, x), x)).filter((r) => r.date <= end && r.work != null);
    const last = rows.length ? rows[rows.length - 1].date : null;
    return last ? { from: add(last, -6), to: last, rows: rows.filter((r) => r.date >= add(last, -6)) } : null;
  }
  function alertsOf(t, w) {
    if (endOf(t.id)) return [];
    const o = mvCalc(t, w), std = stdOf(t.id, w), pl = plOf(t.id, w), out = [];
    if (num(o.plan) && o.plan > 0 && num(std) && std > 0 && o.work > 0 && num(o.wins)) {
      const y = o.wins / o.work;
      if (y < std * 0.8 - 1e-9 || (pl && o.work >= pl / 2 && o.wins < o.plan * 0.7 - 1e-9 && y < o.plan / pl - 1e-9)) out.push({ k: 'A1', t: '目標未達ペース' });
    }
    // 先週のアクションプランで判定する。まだ判定していなければ、繰り越す前の結果で見る
    if (promsOf(t.id, add(w, -7)).map((p) => (resOf(p) ? p : p.carry && S.prom[p.carry]) || null).some((p) => p && resOf(p) && isX(resOf(p).v) && contOf(p) >= 2)) out.push({ k: 'A3', t: 'アクションプランの連続未達', s: '連続未達' });
    const z = recentDays(t, w), m = met(t.id, w) || {}, d = z ? z.rows.filter((r) => r.work > 0) : [];
    if (z ? d.length >= 3 && d.every((r) => r.wins === 0) : num(m.wkWorked) && m.wkWorked >= 3 && m.wins === 0) out.push({ k: 'A5', t: '稼働あり獲得0' });
    return out;
  }
  /** 左のカードは1つ目のラベルと残りの件数。氏名の横は当てはまるラベルをすべて並べる */
  const alBadge = (t, w) => { const a = alertsOf(t, w); return a.length ? `<span class="wal" title="${esc(a.map((x) => x.t).join('・'))}">${a[0].s || a[0].t}${a.length > 1 ? `ほか${a.length - 1}件` : ''}</span>` : ''; };
  const alTags = (t, w) => `<span class="als" id="alerts">${alertsOf(t, w).map((x) => `<span class="wal" data-k="${x.k}">${x.t}</span>`).join('')}</span>`;

  /* ---------- AIと壁打ちする（送信と匿名化は js/coach.js） ---------- */
  const AIST = {}; // 待っている間と失敗の表示だけ
  const aiKey = (t, w) => `${t.id}|${w}`;
  const aiInput = (t, w) => {
    const r = rec(t.id, w), p = r.pre || {}, al = (v) => String(v ?? '').trim();
    return { issue: al(p.gap) || al(r.issue), cause: al(p.cause), evidence: al(p.evid), plan: al(p.plan), goal: al(p.expect), promises: promsOf(t.id, w).filter((x) => al(x.what)).map((x) => ({ what: al(lineOf(x)) })) };
  };
  /** 課題・解決策のどれか1つか、アクションプランが1件あれば押せる */
  const aiReady = (t, w) => { const { promises, ...x } = aiInput(t, w); return promises.length > 0 || Object.values(x).some(Boolean); };
  /** 保存した記録と、管理者向けの見比べに使う今の入力 */
  const aiHist = (t, w) => { const g = AILOG.get(t.id, w, S.master.gen || ''); return { logs: MV.coach.cleanLogs(g.logs), loading: g.loading, err: g.err, saveErr: g.saveErr, unsaved: g.unsaved, key: `${t.id}_${w}`, open: S.ui.open, fmt: fmtTs, owner: SES.owner === true, now: aiInput(t, w) }; };
  const aiView = (t, w) => MV.coach.view(AIST[aiKey(t, w)], aiReady(t, w), aiHist(t, w));
  /** 開いている人・週の、AIの欄だけを描き直す */
  const aiDraw = () => { const t = view === 'box' && tab === 'now' && DS.trainee(vtid), b = document.getElementById('aibox'); if (t && b) { b.innerHTML = aiView(t, S.ui.week); lockView(); } };
  /** 月間レビューの、AI壁打ちの回数と週の詳細の履歴を描き直す */
  const mbDraw = () => {
    if (view !== 'box' || tab !== 'past' || !vtid) return;
    root.querySelectorAll('[data-aic]').forEach((e) => { e.textContent = aicT(AILOG.count(vtid, e.dataset.aic, S.master.gen || '')); });
    const b = document.getElementById('aipast'), t = DS.trainee(vtid); if (b && t && MB.w) b.innerHTML = aiPast(t, MB.w);
  };
  AILOG.onChange(() => { aiDraw(); mbDraw(); });
  function aiSec(t, w) {
    if (endOf(t.id)) return '';
    AILOG.watch(t.id, w);
    return `<section class="sec" id="aisec"><div class="sh"><h3>AIと壁打ちする</h3><span class="mut sm">${MV.coach.NOTE}</span></div><div id="aibox">${aiView(t, w)}</div></section>`;
  }
  /** 入力に合わせて、ボタンを押せるかどうかと、管理者向けの見比べだけを直す */
  function aiGate() {
    const t = DS.trainee(vtid), w = S.ui.week, b = document.getElementById('aibtn'); if (!t || !b) return;
    const on = aiReady(t, w); b.disabled = !on || !!(AIST[aiKey(t, w)] || {}).busy; document.getElementById('aihint').hidden = on;
    const c = document.getElementById('aicmp'); if (c) c.innerHTML = MV.coach.compare(aiHist(t, w));
  }
  /** 仮IDの番号の並びと、氏名と仮IDの対応 */
  const aiAll = () => DS.trainees().slice().sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const aiAlias = (all) => {
    const staff = [...new Set([...DS.users().map((u) => u.name), ...optsOf('main'), ...(S.master.people || []), ...(S.master.oldNames || []), MV.OWNER_NAME, ownerName(), ...all.map(mainOf), ...Object.values(S.com).map((c) => c.name), ME].map((x) => String(x || '').trim()).filter(Boolean))];
    return MV.coach.alias(all.map((x) => x.name), staff);
  };
  function aiCtx(t, w) {
    const all = aiAll(), i = all.findIndex((x) => x.id === t.id), al = aiAlias(all), mo = monthOf(w), o = mvCalc(t, w, mo); // 先週までの振り返りなので、面談の月の数字を渡す
    const kind = (r) => (r.training ? '研修' : r.work > 0 ? '稼働' : r.work === 0 ? '休み' : '未入力');
    const recent = [-7, -14, -21].map((n) => add(w, n)).map((x) => { const r = rec(t.id, x), p = r.pre || {}; return { week: md(x), issue: p.gap || r.issue || '', plan: p.plan || '', results: promsOf(t.id, x).filter((q) => !blankV(q.what)).map((q) => { const z = resOf(q); return { what: lineOf(q), judge: !z ? '未判定' : isX(z.v) ? '×' : '○', note: (z && z.note) || '', why: (z && z.why) || '' }; }) }; }).filter((r) => r.issue || r.plan || r.results.length);
    // 先週×だったアクションプランと、できなかった理由。同じ原因で止まらないかを確かめてもらう
    const lastMisses = promsOf(t.id, add(w, -7)).filter((q) => !blankV(q.what) && isX((resOf(q) || {}).v)).map((q) => { const z = resOf(q); return { what: lineOf(q), why: z.why || '', note: z.note || '' }; });
    return { al, memberId: al.id(i), recent, lastMisses, input: aiInput(t, w),
      kpi: { plan: o.plan, wins: o.wins, work: o.work, planned: planOf(metP(t.id, w)), rest: o.rest, prod: o.prod, std: stdOf(t.id, w, mo), fc: o.fc, visits: o.visits, face: o.face, main: o.main, talk: o.talk, deal: o.deal, ...MV.nippo.coachKpi(o, supOf(t.id, w, mo)) },
      comparison: MV.nippo.coachComparison(o),
      days: o.days.map((r) => ({ date: md(r.date), kind: kind(r), v: { visits: r.visits, face: r.face, main: r.main, talk: num(r.inTalk) || num(r.outTalk) ? (r.inTalk || 0) + (r.outTalk || 0) : null, talkIn: r.inTalk, talkOut: r.outTalk, dealIn: r.inDeal, dealOut: r.outDeal, wins: r.wins } })) };
  }
  async function aiRun(t, w) {
    const k = aiKey(t, w); if ((AIST[k] || {}).busy || !aiReady(t, w)) return;
    const c = aiCtx(t, w);
    const at = nowTs(), gen = S.master.gen || '';
    AIST[k] = { busy: 1 }; aiDraw();
    try {
      const res = await MV.coach.ask(MV.coach.payload(c)); delete AIST[k];
      // 待っている間に全消去や人の削除・管理終了があれば、残さない
      if ((S.master.gen || '') === gen && DS.trainee(t.id) && !endOf(t.id)) AILOG.add(Object.assign({ traineeId: t.id, week: w, gen }, MV.coach.makeLog(at, ME, res, c.al, c.input)));
    } catch (e) { AIST[k] = { err: e.message }; }
    aiDraw();
  }
  /** 初期データに戻すときだけ、壁打ちの履歴も消す。消し残しがあっても gen が違うので画面には出ない */
  const aiWipe = () => { if (LDS) LDS.clear().catch(() => toast('リーダー教育分析の記録に消せなかったものがあります。画面には出ませんが、Firebaseの画面で leaderAnalysis を確認してください')); return AILOG.clear().catch(() => toast('AI壁打ちの履歴に消せなかったものがあります。画面には出ませんが、Firebaseの画面で aiCoachLogs と aiBeforeLogs を確認してください')); };

  /* ---------- 月次まとめ（A4縦の印刷） ---------- */
  function monthReport(t, w) {
    const mo = monthOf(w), o = mvCalc(t, w, mo), std = stdOf(t.id, w, mo), pl = planOf(metP(t.id, w)), N = MV.nippo, na = o.has ? '-' : '未連携', sp = N.support(o, supOf(t.id, w, mo)), ws = WEEKS.filter((x) => monthOf(x) === mo && x <= w);
    const n = (v, u = '', e = na) => (num(v) ? int(v).toLocaleString('ja-JP') + u : e), y = (v) => (num(v) ? v.toFixed(2) : '未算出'), pc = (a, b) => (num(a) && b > 0 ? ((a / b) * 100).toFixed(2) + '%' : '-');
    const K = [['月間計画', n(o.plan, '件', '-')], ['獲得', n(o.wins, '件')], ['計画との差', num(o.plan) && num(o.wins) ? sgn(o.wins - o.plan) + '件' : '未算出'], ['着地予測', n(o.fc, '件', '未算出')], ['稼働日数', n(o.work, '日')], ['予定稼働日数', n(pl, '日', '-')], ['生産性', y(o.prod)], [`${ofMo(mo)}目標達成基準`, y(std)],
      ['訪問', n(o.visits)], ['総対面', `${n(o.face)}（${pc(o.face, o.visits)}）`], ['主権対面', `${n(o.main)}（${pc(o.main, o.face)}）`], ['商談', `${n(o.talk)}（${pc(o.talk, o.face)}）`], ['契約', n(o.deal, '件')], ['単独獲得', n(sp.solo, '件', '-')], ['研修', o.days.length ? o.days.filter((r) => r.training).length + '日' : na], ['休み', o.days.length ? o.days.filter((r) => r.work === 0 && !r.training).length + '日' : na]];
    const ps = ws.flatMap((x) => promsOf(t.id, x)).filter((p) => !blankV(p.what)), jd2 = ps.filter(resOf), ok = jd2.filter((p) => !isX(resOf(p).v)).length, go = ps.filter((p) => contOf(p) > 1);
    const tx = (v, e = '未記入') => (blankV(v) ? `<i>${e}</i>` : esc(v));
    const row = (x) => { const r = rec(t.id, x), p = r.pre || {}, q = ps.filter((a) => a.wk === x); return `<tr><th scope="row">${md(x)}の週</th><td>${tx(blankV(p.gap) ? r.issue : p.gap)}</td><td>${tx(p.plan)}</td><td>${q.length ? `<ul>${q.map((a) => { const z = resOf(a), c = contOf(a); return `<li><b>${z ? (isX(z.v) ? '×' : '○') : '未判定'}</b> ${esc(a.what)}${c > 1 ? `（継続${c}週目）` : ''}${z && !blankV(z.note) ? `<small>結果：${esc(z.note)}</small>` : ''}${z && isX(z.v) && !blankV(z.why) ? `<small>理由：${esc(z.why)}</small>` : ''}</li>`; }).join('')}</ul>` : '<i>アクションプランなし</i>'}</td></tr>`; };
    return `<header><h1>${esc(t.name)}　${+mo.slice(0, 4)}年${mLabel(mo)} 月次まとめ</h1><p>${esc(t.dept || '箱は未設定')}　${o.asOf ? `実績は${md(o.asOf)}まで` : 'MV日報 未連携'}　印刷日 ${ymd(DS.today())}</p></header>
<h2>今月の実績</h2><div class="prk">${K.map(([l, v]) => `<div><span>${l}</span><b>${v}</b></div>`).join('')}</div>
<h2>アクションプランの達成状況</h2><div class="prk p5">${[['アクションプラン', ps.length + '件'], ['○ できた', ok + '件'], ['× できなかった', jd2.length - ok + '件'], ['未判定', ps.length - jd2.length + '件'], ['達成率', pc(ok, jd2.length)]].map(([l, v]) => `<div><span>${l}</span><b>${v}</b></div>`).join('')}</div><p class="prn">達成率は、判定済みのアクションプランに占める○の割合です。${go.length ? `継続中を含むアクションプランは${go.length}件あります。` : ''}</p>
<h2>課題・打ち手・結果</h2><table><thead><tr><th scope="col">週</th><th scope="col">課題</th><th scope="col">変えた打ち手</th><th scope="col">アクションプランと結果</th></tr></thead><tbody>${ws.map(row).join('') || '<tr><td colspan="4">この月の記録はまだありません</td></tr>'}</tbody></table>`;
  }
  function printMonth(t, w) {
    if (!ownerOnly()) return; // リーダーからは、どの呼び出し方でも印刷しない
    document.getElementById('prt')?.remove();
    const d = document.createElement('div'); d.id = 'prt'; d.innerHTML = monthReport(t, w); document.body.appendChild(d);
    document.documentElement.classList.add('prt');
    const ttl = document.title; document.title = `月次まとめ_${mLabel(monthOf(w))}`;
    const off = () => { d.remove(); document.documentElement.classList.remove('prt'); document.title = ttl; window.removeEventListener('afterprint', off); };
    window.addEventListener('afterprint', off); window.print();
  }

  const mobWin = (t, w) => { const o = listCalc(t, w); return `<span class="gw">${num(o.wins) ? int(o.wins) + '件' : '-'}</span>`; };
  function sidebar(w, cur) {
    const g = groups(w), gw = (t) => (MOB ? mobWin(t, w) : ''); // スマホの行は、氏名、注意、現状の件数だけを見せる
    // 1人ずつのカード：1行目は区分の点・氏名・差、2行目は区分ラベル（設定した人だけ）と、その週に記入がある人の「記入済」
    const row = (x) => `<a draggable="false" class="pp${x.t.id === cur ? ' on' : ''}" href="${hp(x.t.id, tab === 'end' && x.t.id !== cur ? 'now' : tab)}" data-tid="${x.t.id}" title="${esc(`${CLS[x.c]}　面談日 ${mdw(mtgOf(w))}`)}"><span class="pl1"><i class="dot ${x.c}"></i><span class="nb"><span class="nm">${esc(x.t.name)}</span>${x.c === 'pre' ? preTag(x.t) : alBadge(x.t, w)}</span>${x.c === 'pre' ? '' : `<span class="gp ${gapCls(x.gap)}">${x.gap == null ? '未算出' : sgn(x.gap)}</span>${gw(x.t)}`}</span><span class="pl2">${sgOf() === 'dept' && isRookie(x.t) && orgNode(orgOf().mem[x.t.id]) && !/新人/.test(labelOf(x.t)) ? '<span class="lbl rk">新人</span>' : ''}${labelOf(x.t) ? lblTag(x.t) : ''}<span class="pdue ok"${filled(x.t.id, w) ? '' : ' hidden'}>記入済</span></span></a>`;
    const opt = (x) => `<option value="${x.t.id}"${x.t.id === cur ? ' selected' : ''}>${esc(x.t.name)}（${filled(x.t.id, w) ? '記入済・' : ''}${x.c === 'pre' ? preTag(x.t).replace(/<[^>]*>/g, '') : `${CLS[x.c]}・${x.gap == null ? '未算出' : sgn(x.gap)}`}）</option>`;
    const nNeed = activeAt(w).filter((t) => planNeed(t, w)).length; // 予定稼働日数（月間）が未入力の人数
    const nEnd = DS.trainees().filter((t) => endOf(t.id)).length, act = activeAt(w).length > 0;
    // スマホの「人を選ぶ」も、自分の担当を一番上にまとめる
    const og = (l, xs) => (xs.length ? `<optgroup label="${l} ${xs.length}名">${xs.map(opt).join('')}</optgroup>` : ''), ot = (xs) => xs.filter((x) => g.rest.includes(x));
    // 人と箱の操作。箱の操作は、一覧が出るPCだけに出す（CSS）
    const ab = (a, l, c = '') => `<button type="button" class="addt${c}" data-a="${a}">${l}</button>`;
    const tools = `<div class="addrow">${ab('addT', '人を追加')}${act ? ab('boxOrg', '箱を整理', ' boxorg') + (orgHas() ? '' : ab('gAdd', '箱を追加', ' boxadd')) : ''}${SES.owner ? ab('mvMap', '氏名紐付け') : ''}${SES.owner && DS.trainees().length ? ab('delPpl', '人を削除') : ''}</div>${act && GADD ? '<div class="bxinl"><input class="ie boxed" id="gaddn" maxlength="20" placeholder="新しい箱の名前" aria-label="新しい箱の名前"><button type="button" class="btn sec sm" data-a="gAddOk">追加する</button><button type="button" class="lnk" data-a="gAddNo">やめる</button></div>' : ''}`;
    return `<aside class="side">${MOB ? `<div class="msh"><button type="button" class="mico mham" data-a="shClose" aria-label="一覧を閉じる"><i></i><i></i><i></i></button>${MV.logo()}<b>週報の対象者</b><button type="button" class="mico mx" data-a="shClose" aria-label="閉じる">×</button></div>${pvBtn()}<div class="mtop">${weekSw(w)}</div>` : ''}
<label class="psel"><span>人を選ぶ</span><select data-a2="pick" aria-label="人を選ぶ">${cur ? '' : '<option value="">選んでください</option>'}${og('自分のグループ', g.own)}${og('面談する人', ot(g.meet))}${og('順調', ot(g.norm))}${og('稼働前', ot(g.pre))}${orgLeads().length ? `<optgroup label="リーダー ${orgLeads().length}名">${orgLeads().map((t) => `<option value="${t.id}"${t.id === cur ? ' selected' : ''}>${esc(t.name)}</option>`).join('')}</optgroup>` : ''}</select></label>
<div class="plist">${plistBody(w, g, cur, row)}</div>
<div class="navs"><nav class="snav tgnav" aria-label="月間目標と目標達成基準"><a href="#targets"${view === 'targets' ? ' class="on"' : ''}>月間目標と目標達成基準${nNeed ? `<em class="needb" title="予定稼働日数（月間）が未入力の人数">未入力 ${nNeed}名</em>` : ''}</a></nav><nav class="snav bdnav" aria-label="チーム一覧"><a href="#board"${view === 'board' || view === 'team' ? ' class="on"' : ''}>チーム一覧</a></nav><nav class="snav orgnav" aria-label="組織と計画"><a href="#org"${view === 'org' ? ' class="on"' : ''}>組織と計画</a></nav>
${MOB ? mobPer(w) : ''}${moreBox(`${tools}<nav class="snav"><a href="#ended"${view === 'ended' || (vtid && endOf(vtid)) ? ' class="on"' : ''}>管理終了<span>${nEnd}名</span></a>${SES.owner ? `<a href="#invites"${view === 'invites' ? ' class="on"' : ''}>招待メンバー</a>` : ''}</nav>${S.master.blank || !SES.rootOwner ? '' : '<button type="button" class="lnk rst" data-a="reset">試作データに戻す</button>'}`, ['ended', 'invites'].includes(view))}${LDS ? `<nav class="snav ldnav" aria-label="リーダー教育分析"><a href="#leaders"${view === 'leaders' || view === 'leader' ? ' class="on"' : ''}>リーダー教育分析<span class="adm">管理者のみ</span></a></nav>` : ''}</div>
${MOB ? '' : `<p class="savest" id="savest">${saveMsg()}</p>
${capMsg()}`}<div class="sfoot">${MOB ? userChip() : ''}<p class="sync ${sync}" id="syncst" role="status">${syncMsg()}</p>
<div class="acct"><p class="me" title="${esc(SES.email)}"><b>${esc(ME)}</b></p><button type="button" class="lnk lo" data-a="logout">ログアウト</button><span class="em" title="${esc(SES.email)}">${esc(SES.email)}</span></div></div>${sgrip()}
</aside>`;
  }

  /* ---------- 左の一覧：課ごとの開閉できる箱 ----------
   * 箱の見出しを押すと、その下に氏名が並ぶ。箱は開いて始まり、閉じた箱は各自のブラウザに覚える（S.ui.closedGroups）。
   * 組織のグループと管理終了の箱は閉じて始まり、開いた箱を覚える（S.ui.openGroups）。課の箱はいつも開いていて、開閉のボタンは無い。
   * 管理終了は一番下。自分のグループのメンバーがいるときは、その人たちの箱をさらに上に出す。検索のときは当てはまる箱を開いて見せる */
  /** 組織に人が入っていれば、左の一覧は課、グループ、人だけにする。以前の箱の登録はそのまま残る */
  const orgHas = () => { const m = orgOf().mem; return Object.keys(m).some((id) => orgNode(m[id]) && DS.trainee(id)); };
  const sgOf = () => 'dept';
  const CARET = '<svg class="car" viewBox="0 0 16 16" aria-hidden="true"><path d="M6 3.5l4.5 4.5L6 12.5" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  let GREN = null; // 左の一覧で名前を変えている箱 { key, md, name }
  let GADD = false; // 左の一覧で新しい箱の名前を入れている
  const gNode = (key) => (String(key).startsWith('org:') ? orgNode(key.slice(4)) : null);
  const gFix = (key) => { const n = gNode(key); return !!n && n.kind !== 'group'; };
  const gShut = (key) => key === 'ended' || !!gNode(key); // 閉じて始まる箱
  const gOpen = (key) => gFix(key) || (gShut(key) ? !!(S.ui.openGroups || {})[key] : !(S.ui.closedGroups || {})[key]);
  function gSet(key, on) {
    const k = gShut(key) ? 'openGroups' : 'closedGroups', o = (S.ui[k] = S.ui[k] || {});
    if (on === gShut(key)) o[key] = 1; else delete o[key];
  }
  function gBox(key, label, n, inner, o = {}) {
    const open = gOpen(key);
    const bx = o.box; // { md, name } 課・部署の箱（管理終了は含めない）
    const ren = bx && GREN && GREN.key === key;
    const head = ren
      ? '<span class="gbt grinw">' + CARET + '<input class="grin" data-gren="' + esc(key) + '" value="' + esc(GREN.value != null ? GREN.value : label) + '" maxlength="20" aria-label="' + esc(label) + 'の新しい名前"></span>'
      : (bx && bx.name
        ? '<div class="gbt gedit">'
          + '<button type="button" class="gtog" data-a="gTog" data-g="' + esc(key) + '" aria-expanded="' + open + '" aria-label="' + esc(label) + 'を開閉">' + CARET + '</button>'
          + '<button type="button" class="gl glbtn" data-a="gRen" data-g="' + esc(key) + '" title="押して名前を変える" aria-label="' + esc(label) + 'の名前を変える">' + esc(label) + '</button>'
          + '<button type="button" class="gc gcbtn" data-a="gTog" data-g="' + esc(key) + '" aria-expanded="' + open + '" aria-label="' + esc(label) + 'を開閉">' + n + '名</button>'
          + '</div>'
        : gFix(key) ? '<div class="gbt gfix"><span class="gl">' + esc(label) + '</span><span class="gc">' + n + '名</span></div>'
        : '<button type="button" class="gbt" data-a="gTog" data-g="' + esc(key) + '" aria-expanded="' + open + '">' + CARET + '<span class="gl">' + esc(label) + '</span><span class="gc">' + n + '名</span></button>');
    const drop = o.org ? ' data-drop="' + esc(o.org) + '" data-bk="org"' : bx ? ' data-drop="' + esc(bx.name) + '" data-bk="' + bx.md + '"' : '';
    const body = inner || (bx || o.org ? '<p class="gbempty">まだ誰もいません。人をここへドラッグすると入ります</p>' : '');
    return '<section class="pgx' + (open ? ' open' : '') + (o.cur ? ' hascur' : '') + (o.cls ? ' ' + o.cls : '') + (n ? '' : ' empty') + '" data-g="' + esc(key) + '"' + drop + '><h6 class="gh">' + head + '</h6>' + (o.sum || '') + '<div class="gb">' + body + '</div></section>';
  }
  /** 箱の全員の月間合計（目標＝計画、現状＝獲得と、その差）。差は、足りなければ不足、超えていれば上振れ、同じなら目標どおり。計画と獲得がそろっている人だけを足し、そろっていない人数を添える */
  function boxSum(ts, w) {
    ts = ts.filter((t) => !preOf(t)); if (!ts.length) return '';
    const xs = ts.map((t) => listCalc(t, w)).filter((o) => num(o.plan) && num(o.wins));
    const plan = xs.reduce((a, o) => a + Math.round(o.plan), 0), wins = xs.reduce((a, o) => a + Math.round(o.wins), 0);
    // 計画が無い人は「-」、獲得が無い人は「未連携」（今月の分が届く前は「-」）。両方そろっていない人は、合計に入れず人数を添える
    const os = ts.map((t) => listCalc(t, w)), one = (k, na) => { const y = os.filter((o) => num(o[k])); return xs.length ? `<b>${k === 'plan' ? plan : wins}件</b>` : y.length ? `<b>${y.reduce((a, o) => a + Math.round(o[k]), 0)}件</b>` : na; };
    const np = os.filter((o) => !num(o.plan)).length, nw = os.filter((o) => num(o.plan) && !num(o.wins)).length;
    const note = [xs.length && xs.length < ts.length ? `集計済み${xs.length}名分（${[np ? `目標 未入力${np}名` : '', nw ? `実績 未連携${nw}名` : ''].filter(Boolean).join('・')}）` : ''].filter(Boolean);
    const d = plan - wins, gap = !xs.length ? '<span>差 未算出</span>' : d > 0 ? `<span class="lk">不足 <b>${d}件</b></span>` : d < 0 ? `<span class="ov">上振れ <b>${-d}件</b></span>` : '<span class="ov"><b>目標どおり</b></span>';
    return `<div class="gsum${xs.length ? '' : ' none'}"><p><span>目標 ${one('plan', MV.nippo.BLANK)}</span><span>現状 ${one('wins', ts.some((t) => mvWait(t.id, listMo(w))) ? MV.nippo.BLANK : MV.nippo.NOLINK)}</span>${gap}</p>${note.map((x) => `<small>${x}</small>`).join('')}</div>`;
  }
  /** 左の一覧に出す箱と、その並び。箱は [名前, 中の人] */
  function listBoxes(g) {
    const md = sgOf(), rest = g.order, keyOf = (t) => String(t.dept || '').trim();
    const names = [...new Set([...optsOf(md), ...rest.map((x) => keyOf(x.t))].filter(Boolean))];
    const bx = names.map((nm) => [nm, rest.filter((x) => keyOf(x.t) === nm)]);
    const none = rest.filter((x) => !keyOf(x.t));
    if (none.length) bx.push(['', none]);
    // 人がいない箱も、移し先として見えるように出す（検索のときは出さない）
    // 試作データの選択肢は、誰も入っていなければ左の一覧には出さない（「箱を整理」には残る）
    const seedOpt = (MV.seedOptions || {})[md] || [];
    const shown = bx.filter(([nm, xs]) => xs.length || !seedOpt.includes(nm));
    const ownAt = (xs) => { const i = g.own.findIndex((x) => xs.includes(x)); return i < 0 ? g.own.length : i; }; // 自分の担当がいる箱を先に出す
    shown.sort((a, b2) => ownAt(a[1]) - ownAt(b2[1]) || (a[1].length ? 0 : 1) - (b2[1].length ? 0 : 1));
    return { md, rest, keyOf, shown, ownAt };
  }
  /** 組織の箱：課、グループ、人の順。リーダーは箱の先頭に赤いタグで、新人は「新人」のタグで示す */
  function orgTreeBoxes(w, g, cur, row) {
    const mo = listMo(w), rs = orgRoots(), many = rs.filter((n) => n.kind === 'hq').length > 1;
    const node = (n) => {
      const x = orgSum(n, mo), t = n.lead && DS.trainee(n.lead), mem = g.order.filter((y) => orgOf().mem[y.t.id] === n.id), ld = t && !endOf(t.id);
      const lead = ld ? `<a draggable="false" class="pe ldp${t.id === cur ? ' on' : ''}" href="${hp(t.id, 'now')}" data-tid="${t.id}"><span class="pen">${esc(t.name)}</span>${ldTag(orgRole(t.id))}${MOB && orgRole(t.id) !== 'edu' ? mobWin(t, w) : ''}</a>` : '';
      const d = num(x.plan) && num(x.wins) ? x.plan - x.wins : null, dept = n.kind === 'dept';
      const sum = `<div class="gsum"><p><span>目標 ${num(x.plan) ? `<b>${orgN(x.plan, '件')}</b>` : '-'}</span><span>現状 ${num(x.wins) ? `<b>${x.wins}件</b>` : '-'}</span>${d == null ? '<span>差 未算出</span>' : d > 0 ? `<span class="lk">不足 <b>${int(d)}件</b></span>` : d < 0 ? `<span class="ov">上振れ <b>${int(-d)}件</b></span>` : '<span class="ov"><b>目標どおり</b></span>'}</p>${x.edu ? `<small>教育担当${x.edu}名を除く</small>` : ''}</div>`;
      return gBox('org:' + n.id, many && dept ? orgPath(n) : n.name, x.live, lead + mem.map(row).join('') + orgKids(n.id).map(node).join(''), { cur: x.ps.some((y) => y.t.id === cur), org: n.id, sum, cls: 'og' + n.kind });
    };
    return rs.flatMap((n) => (n.kind === 'hq' ? orgKids(n.id) : [n])).map(node).join('');
  }
  function plistBody(w, g, cur, row) {
    const lds = orgLeads(); if (!g.order.length && !lds.length) return '';
    const has = (xs) => xs.some((x) => x.t.id === cur);
    BOXT = {};
    const { md, rest, keyOf, shown: all, ownAt } = listBoxes(g);
    // 組織に人が入っていれば組織の箱だけを出す。まだ組織に入っていない人は、見えなくならないように一番下の1つの箱にまとめる
    const org = orgHas(), shown = org ? [] : all, out0 = org ? rest.filter((x) => !orgNode(orgOf().mem[x.t.id])) : [];
    shown.forEach(([nm]) => { BOXT[md + ':' + nm] = rest.map((x) => x.t).filter((t) => keyOf(t) === nm); });
    const tree = org ? orgTreeBoxes(w, g, cur, row) + (out0.length ? gBox('noorg', '組織に未所属', out0.filter((x) => x.c !== 'pre').length, out0.map(row).join(''), { cur: has(out0) }) : '') : '';
    const box = ([nm, xs]) => gBox(md + ':' + nm, nm || '未設定', xs.filter((x) => x.c !== 'pre').length, xs.map(row).join(''), { cur: has(xs), box: { md, name: nm }, sum: boxSum(BOXT[md + ':' + nm], w) });
    const mine = shown.filter(([, xs]) => ownAt(xs) < g.own.length), them = shown.filter((x) => !mine.includes(x));
    // 月が変わった直後は、右の週報（前の月）と月が違うので、一覧の月を添える
    let out = '<p class="dhint">ドラッグで移動可</p>' + (listMo(w) === monthOf(w) ? '' : `<p class="lmo">${mLabel(listMo(w))}の目標と現状</p>`) + tree + mine.map(box).join('') + them.map(box).join('');
    const ended = DS.trainees().filter((t) => endOf(t.id));
    if (ended.length) out += gBox('ended', '管理終了', ended.length, ended.map((t) => '<a class="pe' + (t.id === cur ? ' on' : '') + '" href="' + hp(t.id, 'now') + '"><span class="pen">' + esc(t.name) + '</span><span class="mut sm">' + ymd(endOf(t.id).end) + '</span></a>').join(''), { cls: 'endg', cur: ended.some((t) => t.id === cur) });
    return out;
  }
  /* ---------- 左の一覧の箱を整理（課・部署）：名前の変更・並び順・まとめる・人ごとに移す ---------- */
  const BOXL = { dept: '課・部署' };
  let BX = null; // { k, sel: [], msg }
  const boxVal = (t, k) => (k === 'main' ? mainOf(t) : String(t[k] || '').trim());
  const boxNames = (k) => [...new Set([...optsOf(k), ...DS.trainees().map((t) => boxVal(t, k))].filter(Boolean))];
  const boxCount = (k, v) => DS.trainees().filter((t) => !endOf(t.id) && !orgRole(t.id) && boxVal(t, k) === v).length;
  function boxSetPerson(tid, k, v) {
    if (S.master.added && S.master.added[tid]) { S.master.added[tid][k] = v; return; }
    S.master.edits = S.master.edits || {};
    S.master.edits[tid] = Object.assign({}, S.master.edits[tid] || {});
    S.master.edits[tid][k] = v;
  }
  /** 主担当の名前を、担当の新人・候補・担当者名の記録でまとめて変える。返り値は変えた新人の人数 */
  function renameMain(v, nm) {
    const swap = (l) => [...new Set((l || []).map((x) => (x === v ? nm : x)))];
    if (S.master.opts && Array.isArray(S.master.opts.main)) S.master.opts.main = swap(S.master.opts.main);
    S.master.people = swap(S.master.people);
    let n = 0;
    DS.trainees().forEach((t) => { if (mainOf(t) === v) { boxSetPerson(t.id, 'main', nm); n++; } });
    return n;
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
    let n = 0;
    DS.trainees().forEach((t) => { if (boxVal(t, k) === v) { boxSetPerson(t.id, k, nm); addLog(t.id, BOXL[k] + 'の箱の名前を' + v + 'から' + nm + 'に変更'); n++; } });
    if (!gOpen(k + ':' + v)) { gSet(k + ':' + v, true); gSet(k + ':' + nm, false); }
    GREN = null;
    boxSaveSide(); toast('「' + v + '」を「' + nm + '」に変えました' + (n ? '（' + n + '名）' : ''));
  }
  /** 人をドラッグして別の箱へ移す */
  function gMovePerson(tid, k, v) {
    const t = DS.trainee(tid); if (!t || endOf(tid)) return;
    const from = orgNode(orgOf().mem[tid]);
    if (k === 'org') {
      const n = orgNode(v); if (!n || from === n || !ownerOnly()) return;
      orgPut(tid, v); gSet('org:' + v, true); boxSaveSide(); toast(`${t.name}さんを「${orgPath(n)}」へ移動しました`); return;
    }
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
        const k = ['main', 'org'].includes(g.over.dataset.bk) ? g.over.dataset.bk : 'dept';
        const v = g.over.dataset.drop || '';
        setTimeout(() => gMovePerson(g.tid, k, v), 0);
      }
    }
  };
  root.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || GREN || MOB) return;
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
    const ppl = DS.trainees().filter((t) => !endOf(t.id) && !orgRole(t.id));
    const psel = (t) => { const cur = boxVal(t, k); return '<select class="ie boxed bxp" data-bxp="' + esc(t.id) + '"' + ' aria-label="' + esc(t.name) + 'の箱"><option value=""' + (cur ? '' : ' selected') + '>未設定</option>' + names.map((v) => '<option value="' + esc(v) + '"' + (v === cur ? ' selected' : '') + '>' + esc(v) + '</option>').join('') + (cur && !names.includes(cur) ? '<option selected>' + esc(cur) + '</option>' : '') + '</select>'; };
    return '<div class="mdl bxm" role="dialog" aria-modal="true" aria-labelledby="bxt"><div class="bxhd"><h2 id="bxt">箱を整理</h2><button type="button" class="lnk" data-bx="close">閉じる</button></div>'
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
  function openBoxOrg() {
    if (document.querySelector('.modal')) return;
    BX = { k: 'dept', sel: [], msg: '' };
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
      if (a === 'add') {
        const inp = m.querySelector('#bxnew'), nm = boxClean(inp.value);
        if (!nm) { BX.msg = '箱の名前を入れてください'; boxDraw(); return; }
        if (nm.length > 20) { BX.msg = '20文字以内で入れてください'; boxDraw(); return; }
        if (boxNames(k).includes(nm)) { BX.msg = '「' + nm + '」はすでにある箱です'; boxDraw(); return; }
        S.master.opts[k] = optsOf(k).concat(nm);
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
        let n = 0;
        DS.trainees().forEach((t) => { if (boxVal(t, k) === v) { boxSetPerson(t.id, k, nm); addLog(t.id, BOXL[k] + 'の箱の名前を' + v + 'から' + nm + 'に変更'); n++; } });
        BX.sel = BX.sel.map((x) => (x === v ? nm : x));
        BX.msg = '「' + v + '」を「' + nm + '」に変えました' + (n ? '（' + n + '名）' : '');
        boxDone(); return;
      }
      if (a === 'del') {
        if (useOf(k, v)) return;
        S.master.opts[k] = optsOf(k).filter((x) => x !== v);
        BX.msg = '「' + v + '」の箱を削除しました';
        boxDone(); return;
      }
      if (a === 'up' || a === 'dn') {
        const names = boxNames(k), i = names.indexOf(v), j = a === 'up' ? i - 1 : i + 1;
        if (i < 0 || j < 0 || j >= names.length) return;
        [names[i], names[j]] = [names[j], names[i]];
        S.master.opts[k] = names.concat(optsOf(k).filter((x) => !names.includes(x)));
        BX.msg = '';
        boxDone(); return;
      }
      if (a === 'merge') {
        const sel = BX.sel.filter((x) => boxNames(k).includes(x));
        if (sel.length < 2) { BX.msg = 'まとめる箱を2つ以上選んでください'; boxDraw(); return; }
        const typed = boxClean(m.querySelector('#bxton').value), to = typed || m.querySelector('#bxto').value;
        if (!to) { BX.msg = 'まとめ先の箱を選ぶか、新しい箱の名前を入れてください'; boxDraw(); return; }
        let list = [...new Set([...boxNames(k), ...optsOf(k)])];
        if (!list.includes(to)) list = list.concat(to);
        let n = 0;
        DS.trainees().forEach((t) => { const cur = boxVal(t, k); if (sel.includes(cur) && cur !== to) { boxSetPerson(t.id, k, to); addLog(t.id, BOXL[k] + 'の箱を' + cur + 'から' + to + 'へまとめ'); n++; } });
        const gone = sel.filter((x) => x !== to);
        const at = Math.min(...sel.map((x) => list.indexOf(x)).filter((x) => x >= 0));
        list = list.filter((x) => !gone.includes(x));
        if (!list.includes(to)) list.splice(Math.max(0, at), 0, to);
        S.master.opts[k] = list;
        BX.sel = [];
        BX.msg = sel.map((x) => '「' + x + '」').join('') + 'を「' + to + '」にまとめました（' + n + '名を移動）';
        boxDone(); return;
      }
    });
  }

  /* ---------- 人を削除（管理者だけ）：複数選んでまとめて消す ---------- */
  function openDelPpl() {
    if (!ownerOnly() || document.querySelector('.modal')) return;
    const sel = new Set(), m = document.createElement('div');
    m.className = 'modal'; m.id = 'delpplm';
    const ppl = () => DS.trainees();
    const rows = ppl().map((t) => `<li><label class="dlr"><input type="checkbox" data-dl="${esc(t.id)}"><b>${esc(t.name)}</b><span class="mut sm">${esc(t.dept || '箱は未設定')}${endOf(t.id) ? '・管理終了' : ''}</span></label></li>`).join('');
    m.innerHTML = `<div class="mdl bxm" role="dialog" aria-modal="true" aria-labelledby="dlt"><div class="bxhd"><h2 id="dlt">人を削除</h2><button type="button" class="lnk" data-dla="close">閉じる</button></div><p class="mut sm bxlead">間違えて登録した人やテスト用の人を、一覧・集計・管理終了から外します。面談を終えた人は、削除ではなく「管理終了」を使ってください。</p><ul class="dll" aria-label="削除する人を選ぶ">${rows}</ul><div class="dlf"><span class="mut sm" role="status"></span><button type="button" class="btn danger" data-dla="ok" disabled>選んだ人を削除</button></div></div>`;
    document.body.appendChild(m);
    const onKey = (e) => { if (e.key === 'Escape' && document.querySelectorAll('.modal').length === 1) close(); };
    const close = () => { document.removeEventListener('keydown', onKey); m.remove(); setTimeout(tryRemote, 0); };
    document.addEventListener('keydown', onKey);
    const draw = () => { m.querySelector('[role="status"]').textContent = sel.size ? `${sel.size}名を選択中` : '削除する人にチェックを入れてください'; m.querySelector('[data-dla="ok"]').disabled = !sel.size; };
    draw();
    m.addEventListener('change', (e) => { const id = e.target.dataset.dl; if (!id) return; if (e.target.checked) sel.add(id); else sel.delete(id); draw(); });
    m.addEventListener('click', (e) => {
      if (e.target === m) return close();
      const b = e.target.closest('[data-dla]'); if (!b) return;
      if (b.dataset.dla === 'close') return close();
      const ts = ppl().filter((t) => sel.has(t.id)); if (!ts.length) return;
      modal(`${ts.length}名を削除しますか`, `<ul class="mdlist">${ts.map((t) => `<li>${esc(t.name)}</li>`).join('')}</ul><span class="mdn">全員の画面から消えます。この画面からは元に戻せません。MV日報のデータは変わりません。</span>`, '削除する', () => { close(); tryRemote(); delPeople(ts); }, 1); // 開いている間に届いた相手の変更を取り込んでから消す
    });
  }
  function delPeople(ts) {
    if (!ownerOnly()) return;
    const at = nowTs(), ids = new Set(ts.map((t) => t.id)), D = Object.assign({}, S.master.deleted);
    ids.forEach((id) => { D[id] = { at, by: ME }; });
    S.master.deleted = D;
    if (Array.isArray(S.master.mvQueue)) S.master.mvQueue = S.master.mvQueue.filter((x) => !ids.has(x.tid));
    if (isObj(S.master.mvMiss)) ids.forEach((id) => { delete S.master.mvMiss[id]; });
    undoSnap = null; // 前の操作の「元に戻す」で、削除した人が戻らないようにする
    if (isObj(S.master.org)) { const O = orgW(); ids.forEach((id) => { delete O.mem[id]; if (isObj(O.edu)) delete O.edu[id]; }); Object.values(O.nodes).forEach((n) => { if (ids.has(n.lead)) delete n.lead; }); }
    if (ids.has(vtid)) setNav({});
    DS.useLocal(S.master); clearTimeout(saveTimer); doSave(); if (Store.flush) Store.flush(); render();
    toast(`${ts.length}名を削除しました。空になった箱は「箱を整理」で消せます`);
  }

  /** 月次まとめの印刷は管理者だけに出す（押されたときも printMonth で止める） */
  const PRB = (tid) => (SES.owner ? `<button type="button" class="btn sec sm prb" data-a="prMonth" data-tid="${tid}">月次まとめを印刷</button>` : '');
  const TABS = [['now', '今週の面談'], ['past', '月間レビュー'], ['trend', '推移'], ['recs', '録音<span class="tbx">の一覧</span>'], ['info', '基本情報'], ['end', '管理終了']];
  /** 所属・入社日と、区分の理由。スマホではメニューの中に出す */
  const boxMeta = (t, w) => { const e = endOf(t.id); return `<div class="bt2"><p class="meta">${lblTag(t)}${esc(t.dept || '箱は未設定')}　入社 ${esc(jd(t.join)) || '未設定'}</p><p class="why">${e ? `${ymd(e.end)}に管理終了（${esc(REASON[e.reason] || 'その他')}）` : esc(whyText(t.id, w))}</p></div>`; };
  function boxHead(t, w) {
    const e = endOf(t.id), c = e ? 'ended' : clsOf(t.id, w).c;
    return `<header class="bh"><div class="bt1"><div class="bti"><div class="nml"><h1>${esc(t.name)}${badge(c)}</h1>${c === 'pre' ? preTag(t) : alTags(t, w)}${MOB ? '' : PRB(t.id)}</div></div>${e || MOB ? '' : mvPill(t, w)}</div>${MOB ? '' : boxMeta(t, w)}</header>
<nav class="tabs" role="tablist">${TABS.map(([k, l]) => `<a role="tab" href="${hp(t.id, k)}" data-tab="${k}"${tab === k ? ' class="on" aria-selected="true"' : ''}>${l}</a>`).join('')}</nav>${MOB && tab !== 'now' ? `<div class="mhd"><h2>${esc(t.name)}さんの${TABS.find((x) => x[0] === tab)[1].replace(/<.*/, '')}</h2></div>` : ''}`;
  }

  /* ---------- 今週の面談の記入 ---------- */
  const blankV = (v) => !String(v ?? '').trim();
  /** その週の課題・解決策かアクションプランに記入があるか。面談を実施した週は、この記入の有無で数える */
  const filled = (tid, w) => { const r = rec(tid, w); return [...Object.values(r.pre || {}), r.issue, r.mtgMemo].some((v) => !blankV(v)) || promsOf(tid, w).some((p) => !blankV(p.what)); };
  /** 書いた内容に合わせて、注意の印・保存日時・左のカードだけを描き直す（入力中の欄はそのまま） */
  function refreshMarks() {
    if (view !== 'box' || tab !== 'now' || !vtid) return;
    const t = DS.trainee(vtid), w = S.ui.week; if (!t || endOf(t.id)) return;
    const mk = (html) => { const d = document.createElement('div'); d.innerHTML = html; return d; };
    const mw = MOB && root.querySelector('.mwho .bd'); if (mw) mw.outerHTML = badge(clsOf(t.id, w).c);
    const ab = document.getElementById('alerts'); if (ab) ab.replaceWith(mk(alTags(t, w)).firstElementChild);
    aiGate();
    const f = document.getElementById('savedat'); if (f) f.textContent = savedText(t, w);
    const c = root.querySelector('.plist .pp[data-tid="' + t.id + '"] .pdue'); if (c) c.hidden = !filled(t.id, w);
    lockView();
  }
  // 左のカードを押している途中は描き直さない（押した場所が消えて押せなくなるのを防ぐ）
  let gHold = false;
  function schedMarks() { if (gHold) { setTimeout(schedMarks, 120); return; } refreshMarks(); }
  root.addEventListener('pointerdown', (e) => { if (e.target.closest && e.target.closest('.plist')) { gHold = true; setTimeout(() => { gHold = false; }, 1500); } }, true);
  document.addEventListener('click', () => setTimeout(() => { gHold = false; }, 0));
  /* ---------- 今週の面談 ---------- */
  /** 単独の獲得件数：獲得件数から上司サポートありを引いて出す。獲得件数か上司サポートありが無い以前のデータは、保存されている単独を使う */
  function soloOf(m) {
    m = m || {};
    if (num(m.wins) && num(m.assist)) return int(m.assist) <= int(m.wins) ? int(m.wins) - int(m.assist) : null;
    if (num(m.solo)) return int(m.solo);
    return null;
  }
  const assistOver = (m) => num(m.wins) && num(m.assist) && int(m.assist) > int(m.wins);
  // [キー, 編集欄の見出し, 単位, 型, 履歴と注意で使う短い名前, 欄の下の短い説明]
  const NUMF = [
    ['wk', '今週の数値', [['wkWorked', '今週の出勤日数', '日', 'int', '今週の出勤日数', '1〜7日'], ['wins', '今週の獲得件数', '件', 'int', '獲得件数', '成約の合計（1日に2件以上も合算）'], ['assist', 'うち上司サポートあり', '件', 'int', '上司サポートあり', '獲得件数の内数'], ['winDays', '今週、契約できた日数', '日', 'int', '契約できた日数', '1件以上取れた日（同じ日に2件以上でも1日）']]],
    ['mo', '月間累計・目標', [['tg', '月間目標（件数）', '件', 'int', '月間目標'], ['planned', '予定稼働日数（月間）', '日', 'int', '予定稼働日数（月間）'], ['worked', '実稼働日数（月間）', '日', 'int', '実稼働日数（月間）'], ['cum', '今月の獲得件数', '件', 'int', '今月の獲得件数'], ['prod', '生産性', '', 'num', '生産性'], ['fc', '着地予測', '件', 'int', '着地予測'], ['face', '対面件数', '件', 'int', '対面件数'], ['inHome', '宅内商談件数', '件', 'int', '宅内商談件数']]],
  ];
  const NUML = Object.fromEntries(NUMF.flatMap(([, , fs]) => fs.map(([k, l, u, t, s]) => [k, [s || l, u, t, l]])));
  /** 契約できた日の日別の件数。hitCounts が無い以前の記録は、選んだ日を各1件として扱う */
  const hitCnt = (m) => MV.nippo.hitCnt(m);
  const hitSum = (c) => Object.values(c).reduce((a, n) => a + n, 0);
  // 月間目標と目標達成基準の一覧と、実績の見出し：保存で描き直したあとも、次に選んだ欄へ移る
  let TLN = null;
  const tlNext = (i) => { TLN = i && i.matches && i.matches('.tl input,#mvsec input') ? { at: Date.now(), l: i.getAttribute('aria-label') } : null; };
  root.addEventListener('pointerdown', (e) => tlNext(e.target), true);
  root.addEventListener('keydown', (e) => { if (e.key !== 'Tab' || !e.target.matches('.tl input,#mvsec input')) return; const xs = [...root.querySelectorAll('.tl input,#mvsec input')]; tlNext(xs[xs.indexOf(e.target) + (e.shiftKey ? -1 : 1)]); }, true);
  function tlFocus() { const t = TLN; TLN = null; if (!t || Date.now() - t.at > 1500) return; const i = [...root.querySelectorAll('.tl input,#mvsec input')].find((x) => x.getAttribute('aria-label') === t.l); if (i && i !== document.activeElement) i.focus({ preventScroll: true }); }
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
  const fmtOf = (k, x) => { const [, u, ty] = NUML[k]; return x == null ? '-' : ty === 'num' ? (+x).toFixed(2) : `${int(x)}${u}`; };
  function logAuto(tid, w, o, before, ch, mark) {
    if (!ch.length) return;
    const r = rec(tid, w, true), ts = nowTs();
    ch.forEach((k) => (r.log = r.log || []).push({ g: 'num', f: k, name: ME, email: SES.email || '', ts, text: `${NUML[k][0]} ${fmtOf(k, num(before[k]) ? before[k] : null)}から${fmtOf(k, num(o[k]) ? o[k] : null)}（${mark}）` }));
  }
  const autoSummary = (o, ch) => (ch.length ? `（自動反映：${ch.map((k) => `${NUML[k][0]}${fmtOf(k, o[k])}`).join('、')}）` : '');
  /** 予定稼働日数は月に1つの値。直した週より後の、同じ月の週にもそろえる。空にしたときは、その月のどの週も空にする */
  function plannedMonth(tid, w, v) {
    WEEKS.filter((x) => x !== w && monthOf(x) === monthOf(w) && (v == null || x > w)).forEach((x) => {
      const m = met(tid, x); if (!m || !num(m.planned)) return;
      const o = Object.assign({}, m, { planned: v });
      if (!isMan(o, 'fc')) o.fc = v != null && num(o.prod) ? Math.round(o.prod * int(v)) : null;
      S.master.metrics[`${tid}|${x}`] = o;
    });
  }
  function saveNum(el) {
    const k = el.dataset.num, tid = el.dataset.tid, w = el.dataset.w || S.ui.week, [l, u, ty] = NUML[k];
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
    if (!unchanged) (r.log = r.log || []).push({ g: 'num', f: k, name: ME, email: SES.email || '', ts: nowTs(), text: `${l} ${fmtOf(k, prev)}から${fmtOf(k, v)}` });
    logAuto(tid, w, o, before, ch, '自動反映');
    r.at = TODAY;
    touch(tid, w); save();
    render();
    toast(unchanged ? `${l}を自動に戻しました${autoSummary(o, ch)}` : `${l}を${fmtOf(k, v)}にしました${autoSummary(o, ch)}`);
  }
  /** 月間目標を画面で直した印。印がある間は MV日報の計画で上書きしない。空にすると印を外し、MV日報の計画に戻す */
  function markTg(key, v) {
    const T = (S.master.targetManual = S.master.targetManual || {});
    if (v == null) delete T[key]; else T[key] = true;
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
  /** 先週のアクションプラン1件：実行状況（未着手／一部実行／実行済）と効果検証を、アイコンと言葉で出す */
  const dateOpts = (w, cur) => { const o = [['', '未設定']]; for (let i = 0; i < 21; i++) { const d = add(w, i); o.push([d, ymd(d)]); } if (cur && !o.some((x) => x[0] === cur)) o.splice(1, 0, [cur, ymd(cur)]); return o; };
  const dl = (label, body, cls) => `<div class="dl ${cls || ''}"><span class="dk">${label}</span>${body}</div>`;
  const roTxt = (v) => (v ? '<span class="ptx">' + esc(v) + '</span>' : '<span class="mut">未記入</span>');
  /** 削除ボタン：管理者だけに出す。持ち越しのアクションプランは、管理者以外には削除できないことを小さく出す */
  function delBtn(p, editable) {
    if (!editable || SES.owner) return '';
    return p.carry ? '<span class="mut sm delno">削除は管理者のみ</span>' : '';
  }
  /* アクションプランの削除：行ごとの削除ボタンは置かず、管理者だけ控えめなチェックを出し、選んだ分をまとめて確かめてから消す */
  const PSEL = new Set();
  const pck = (p, editable) => (editable && SES.owner ? '<label class="pck" title="選んで削除する"><input type="checkbox" data-a="pSel" data-id="' + p.id + '"' + (PSEL.has(p.id) ? ' checked' : '') + ' aria-label="このアクションプランを選ぶ"></label>' : '');
  function selBar(ps, sec) {
    if (!SES.owner) return '';
    const sel = ps.filter((p) => PSEL.has(p.id));
    return sel.length ? '<div class="selbar" id="selbar_' + sec + '" role="group" aria-label="選んだアクションプラン"><span>' + sel.length + '件を選択中</span><button type="button" class="btn danger sm" data-a="pDelSel" data-sec="' + sec + '">選択した' + sel.length + '件を削除</button><button type="button" class="lnk" data-a="pClr" data-sec="' + sec + '">選択を外す</button></div>' : '';
  }
  function resRow(p, o = {}) {
    const r = resOf(p), c = carryOf(p), ro = o.ro;
    const editing = !ro && (!r || S.ui.chg[p.id]);
    const segs = OX.map(([k, l]) => { const on = r && (r.v === k || (k === 'no' && r.v === 'partial')); return `<button type="button" data-a="res" data-id="${p.id}" data-v="${k}"${on ? ' class="on" aria-pressed="true"' : ' aria-pressed="false"'}>${l}</button>`; }).join('');
    let line;
    if (o.verify) {
      line = `<span class="mut sm">${md(p.wk)}の週のアクションプラン</span><b class="rw ${r.v}">${EXEC[r.v]}</b>${r.note ? `<span class="note">${esc(r.note)}</span>` : ''}`;
    } else if (editing) {
      line = `<div class="rseg" id="seg_${p.id}" role="group" aria-label="実行状況を選ぶ">${segs}</div>${r ? '' : '<span class="mut sm">実行状況を選んでください</span>'}`;
    } else if (r) {
      line = `${ro ? `<b class="rw ${r.v}">${EXEC[r.v]}</b>` : `<button type="button" class="rw ${r.v}" data-a="chg" data-id="${p.id}" title="押すと実行状況を選び直せます">${EXEC[r.v]}</button>`}`;
    } else line = '<b class="rw none">未入力</b>';
    if (r && r.v === 'partial' && !o.verify) line += '<span class="ptag">一部のみ</span>';
    // ×のアクションプランは、押すと翌週のアクションプランへ写せる（写したあとは二重に入らない）
    if (r && !o.verify) line += c ? `<span class="tag cdone">${ro ? '翌週へ繰り越し' : '繰り越し済み'}</span>` : !ro && isX(r.v) ? `<button type="button" class="btn sec sm cov" data-a="carryP" data-id="${p.id}">翌週のアクションプランへ繰り越す</button>` : '';
    // 動かした結果と書き添え
    let more = '';
    if (r && !o.simple) {
      // 書く欄は1つ。○は動かした結果（note）、×はできなかった理由（why）。×に以前の結果や翌週のアクションが残っていれば、読むだけで出す
      if (!o.verify) {
        const x = isX(r.v), k = x ? 'why' : 'note', l = x ? 'できなかった理由' : '動かした結果';
        more += dl(l + '（事実1行）', ro ? roTxt(r[k]) : ce(`pres.${p.id}.${k}`, x ? 'どこまでできたか（回数・件数）と、止まった場面・原因を事実で書く' : '実施した回数・件数と、変わった数字や場面を事実で書く', { tag: 'span', cls: 'note', single: 1, label: l }), 'rsl');
        if (x) more += [['動かした結果', r.note], ['翌週のアクション', r.next]].filter(([, v]) => !blankV(v)).map(([n, v]) => dl(n, roTxt(v), 'old')).join('');
      }
      const e = evOf(p);
      if (e) {
        const evSeg = `<div class="rseg sm ev" id="ev_${p.id}" role="group" aria-label="効果検証を選ぶ">${Object.entries(EV).map(([k, l]) => `<button type="button" data-a="ev" data-id="${p.id}" data-v="${k}"${e === k ? ' class="on" aria-pressed="true"' : ' aria-pressed="false"'}>${l}</button>`).join('')}</div>`;
        const evWord = ro ? `<b class="evw ${e}">${EV[e]}</b>` : `<button type="button" class="evw ${e}" data-a="chgEv" data-id="${p.id}" title="押すと効果検証を選び直せます">${EV[e]}</button>`;
        more += dl('効果検証', !ro && S.ui.chgEv && S.ui.chgEv[p.id] ? evSeg : evWord, 'evl');
        if (e === 'none') more += ro ? dl('仮説の見直しと次の施策', roTxt(r.hyp)) : dl('仮説の見直しと次の施策', ce(`pres.${p.id}.hyp`, 'なぜ効かなかったか、次に何を試すか', { tag: 'span', single: 1, label: '仮説の見直しと次の施策' }));
        if (e === 'hold') more += ro ? dl('次回確認日', r.chk ? ymd(r.chk) : '<span class="mut">未設定</span>') : dl('次回確認日', plainSel(`pres.${p.id}.chk`, dateOpts(add(p.wk, 7), r.chk), { label: '次回確認日', cls: 'auto' }));
      }
    }
    if (MOB && !ro && !o.verify) more += (blankV(p.cond) ? '' : dl('完了の条件', roTxt(p.cond))) + (dueOk(p.due) ? dl('確認する日', mdw(p.due)) : '');
    if (ro && !o.simple && (p.cond || p.vdate || p.crit)) more += (p.cond ? dl('完了条件', roTxt(p.cond)) : '') + (p.vdate || p.crit ? dl('効果の確認日', p.vdate ? ymd(p.vdate) : '<span class="mut">未設定</span>') + dl('判断基準', roTxt(p.crit)) : '');
    const waitTag = r && evOf(p) === 'wait' && !o.simple ? '<span class="wt">検証待ち</span>' : '';
    const whatEd = !ro && !o.verify;
    const whatHtml = whatEd ? ce(`prom.${p.id}.what`, 'アクションプランの文', { tag: 'span', cls: 'wt2', label: 'アクションプランの文' }) : esc(p.what);
    return `<div class="rr${o.verify ? ' vr' : ''}${PSEL.has(p.id) ? ' sel' : ''}" id="r_${p.id}" data-pid="${p.id}">${ICON[r ? r.v : 'none']}<div class="rt"><p class="what">${pck(p, !ro && !o.verify)}${whatHtml}${waitTag}${carryTag(p)}</p>${delBtn(p, !ro && !o.verify)}<div class="rl">${line}</div>${more ? `<div class="rmore">${more}</div>` : ''}</div><div class="rwho"><span>${esc(whoLabel(p.who, p.tid))}</span></div></div>`;
  }
  function lastSec(t, w, o = {}) {
    const pw = add(w, -7), ps = promsOf(t.id, pw), c = counts(ps);
    const cnt = ps.length ? `<span class="cnt">○ ${c.done}　× ${c.partial + c.no}${c.none ? `　<b>未入力 ${c.none}</b>` : ''}</span>` : '';
    const body = ps.length ? ps.map((p) => resRow(p)).join('') : `<p class="empty-note">前週のアクションプランはありません。</p>`;
    const vl = verifyList(t.id, w);
    const vsec = vl.length ? `<div class="vsec"><p class="vh">効果の検証が残っているアクションプラン<span class="mut sm">${vl.length}件　実行したあと、効果をまだ確かめていないアクションプランです</span></p>${vl.map((p) => resRow(p, { verify: 1 })).join('')}</div>` : '';
    return `<section class="sec" id="lastsec">${o.noHead ? '' : `<div class="sh"><h3>先週のアクションプラン<span>${MOB ? 'できたかを○×で判定' : `${md(pw)}の週に決めたアクションプラン　○・×で判定`}</span>${o.opt || ''}</h3>${cnt}</div>`}${selBar(ps, 'last')}${o.cmp ? '<div class="lbox">' : ''}<div class="rlist">${body}</div>${vsec}${o.cmp ? '</div>' : ''}</section>`;
  }
  /* ---------- 記入者と編集履歴 ----------
   * 課題・解決策・MTGメモ・共有事項は週の記録（wk）に、アクションプランはアクションプラン（prom）に、
   * meta（最新の記入者と日時）と log（編集ごとの記入者・日時・項目・内容）を持つ。appState/main で全員が共有する。 */
  const PROMF = { what: '行動と達成条件', who: '誰が', due: 'いつまで', cond: '完了条件', vdate: '効果の確認日', crit: '判断基準' };
  const flabel = (g, f) => { if (g === 'imp') return (IMPL[f] || [f])[0]; if (g === 'share') return '共有事項'; if (g === 'mtg') return 'MTGメモ'; const L = g === 'pre' ? PRE : null; const x = L && L.find((y) => y[0] === f); return x ? x[1] : g === 'prom' ? PROMF[f] || f : f; };
  const GNAME = { pre: '課題・解決策', mtg: 'MTGメモ', prom: 'アクションプラン', share: '共有事項' };
  const TRACKED = /^(wk\.\w+\|[\d-]+\.(pre\.\w+|share|mtgMemo)|prom\.\w+\.(what|who|due|cond|vdate|crit))$/;
  function trackOf(path) {
    let m = path.match(/^wk\.(\w+)\|([\d-]+)\.(pre)\.(\w+)$/);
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
    if (PV) toast(MV.PV_NOTE);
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

  /** 課題・解決策：何が起きていて（課題と事実）、なぜで（原因・根拠）、何を変え（解決策）、どうなれば○か（合格基準）を1本につなげる。
   *  空欄には、特定の場面に引っ張られないよう、書く観点だけを出す */
  const PRE = [
    ['gap', '課題と事実', '定量（目標達成基準を下回る数字）と定性（現場で起きている出来事）を事実ベースで書く'],
    ['cause', '本当の原因', 'なぜその数字・状態になっているのか、一番大きい要因を1つ書く'],
    ['evid', '根拠', 'その原因だと判断した裏づけ（MV日報の数字・同行・録音など）を書く'],
    ['plan', '解決策', '翌週までに変える具体的な行動（何を・どう変えるか）を書く'],
    ['expect', '合格基準', '翌週どうなっていれば達成（○）と迷わず判定できるかを書く'],
  ];
  const MTG_PH = '会話の中で出た「いいね」や気づき、方針の補足などを片桐・教育担当者のどちらでも自由に書き残す';
  function anaSec(t, w, o = {}) {
    const r = rec(t.id, w), base = `wk.${t.id}|${w}`, pre = r.pre || {};
    const row = ([k, l, ph], i) => `<div class="ar3"><p class="ak"><i>${i + 1}</i><b>${l}</b></p>${o.ro ? `<p class="av2">${roTxt(pre[k])}</p>` : ce(`${base}.pre.${k}`, ph, { cls: 'av2', label: l })}</div>`;
    const kp = `pre_${t.id}_${w}`, km = `mtg_${t.id}_${w}`;
    const memo = o.ro ? `<p class="av2 mtgm ro">${roTxt(r.mtgMemo)}</p>` : ce(`${base}.mtgMemo`, MTG_PH, { cls: 'av2 mtgm', label: 'MTGメモ', nl: 1 });
    return `<section class="sec" id="anasec"><div class="sh"><h3>${o.ro ? 'この週の課題・解決策' : '課題・解決策'}${o.opt || ''}</h3>${stampOf(r, 'pre', kp)}</div>
<div class="ana one"><div class="pre">${MOB && !o.ro ? PRE.slice(0, 3).map(row).join('') + mobDet('mplan', '解決策・合格基準', PRE.slice(3).map((x, i) => row(x, i + 3)).join(''), !blankV(pre.plan) || !blankV(pre.expect)) : PRE.map(row).join('')}${histOf(r, 'pre', kp)}</div>
${blankV(r.issue) ? '' : `<p class="oldiss"><b>以前の「今週の一番の課題」</b>${esc(r.issue)}</p>`}
${blankV(r.mtgMemo) ? '' : `<details class="oldmtg"${o.ro ? ' open' : ''}><summary>以前のMTGメモ<span class="mut sm">この欄は使わなくなりました。記入済みの内容だけ残しています</span></summary><p class="ah">MTGメモ${stampOf(r, 'mtg', km)}</p>${memo}${histOf(r, 'mtg', km)}</details>`}</div></section>`;
  }
  /** 共有事項：数字に出ない姿勢・行動の引っかかり（遅刻・指示不履行・報連相など）を事実で残す。アクションプランを決める前に確かめる */
  const sharePh = () => `${MOB ? '週報で' : '面談の場に'}共有しておきたい事実（勤務態度・体調・連絡事項など）を書く`;
  function shareSec(t, w, o = {}) {
    const own = rec(t.id, w), k = `share_${t.id}_${w}`;
    const head = o.noHead ? `<p class="ah rh">共有事項${stampOf(own, 'share', k)}</p>` : `<div class="sh"><h3>共有事項${o.opt || ''}</h3><span class="mut sm">数字に出ない姿勢・行動・ちょっとした引っかかり（遅刻・指示不履行・報連相など）</span>${stampOf(own, 'share', k)}</div>`;
    const body = o.ro ? `<p class="share ro">${roTxt(own.share)}</p>` : ce(`wk.${t.id}|${w}.share`, sharePh(), { cls: 'share', label: '共有事項' });
    return `<section class="sec" id="sharesec">${head}${body}${histOf(own, 'share', k)}</section>`;
  }
  /** 1件＝1行。以前の完了条件は、文の後ろにつなげて同じ枠に出す（書き直したときに1つの文にまとめて保存する） */
  const PROM_PH = '翌週までにやる行動と達成条件（何をどうすれば○か）を具体的に書く';
  const dueOk = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d || '');
  /** スマホの1件：やること、完了の条件、確認する日を分けて書く（保存先は以前からある what・cond・due） */
  function mobPromRow(p, draft) {
    const f = (g, l, h) => `<div class="mf"><p><i>${g}</i>${l}</p>${h}</div>`, d = dueOk(p.due) ? p.due : '';
    return `${draft ? '' : `<div class="mpk">${pck(p, true)}${carryTag(p)}</div>`}${f('何を', 'やること', ce(`prom.${p.id}.what`, '次の週報までにやる行動を書く', { cls: 'pt', label: 'やること', val: p.what || '' }))}${f('条件', '完了の条件', ce(`prom.${p.id}.cond`, 'どうなればできたと言えるかを書く', { cls: 'pt pf2', label: '完了の条件', val: p.cond || '' }))}${f('いつまでに', '確認する日', `<label class="mdate${d ? '' : ' em'}"><input type="date" class="pf2" data-b="prom.${p.id}.due" data-t="date" value="${d}" aria-label="確認する日"><span>日付を選ぶ</span><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M8 3v4M16 3v4"/></svg></label>`)}`;
  }
  function promRow(p, draft) {
    const ch = p.carry ? chainOf(p) : [], key = `prom_${p.id}`;
    const prog = ch.length ? `<p class="prog2">経過　${ch.map((x) => { const r = resOf(x); return `${md(x.wk)}の週 ${r ? EXEC[r.v] : '未入力'}${factOf(r) ? `（${esc(factOf(r))}）` : ''}${r && r.next ? `、翌週のアクション：${esc(r.next)}` : ''}`; }).join('　')}</p>` : '';
    // 効果の確認日と判断基準は、以前に書いたものがあるアクションプランだけに出す
    const det = p.vdate || p.crit ? `<div class="pd">${dl('効果の確認日', plainSel(`prom.${p.id}.vdate`, dateOpts(p.wk, p.vdate), { label: '効果の確認日', cls: 'auto' }))}${dl('判断基準', ce(`prom.${p.id}.crit`, 'どの数字・行動が変われば効果ありとするか', { tag: 'span', single: 1, label: '判断基準' }))}</div>` : '';
    return `<div class="pr${PSEL.has(p.id) ? ' sel' : ''}" id="pr_${p.id}" data-pid="${p.id}"${draft ? ` data-draft="${p.tid}"` : ''}>${MOB ? mobPromRow(p, draft) : `<div class="pw">${pck(p, true).replace('<input ', draft ? '<input disabled ' : '<input ')}${ce(`prom.${p.id}.what`, PROM_PH, { tag: 'span', cls: 'pt', label: '行動と達成条件', val: lineOf(p) })}${carryTag(p)}</div>`}<div class="pr2">${prog}${det}${delBtn(p, true)}<div class="pmeta">${stampOf(p, 'prom', key)}${histOf(p, 'prom', key)}</div></div></div>`;
  }
  /** まだ1件も無いときに、最初から出しておく1行目。欄に入ったときに記録を作り、空のまま離れたら消す */
  const DRAFT = {};
  const newProm = (id, tid, w) => (S.prom[id] = { id, tid, wk: w, what: '', who: '', due: '', at: TODAY, fresh: true });
  function draftRow(tid, w) {
    const k = `${tid}|${w}`; if (!DRAFT[k] || S.prom[DRAFT[k]] || S.com[DRAFT[k]]) DRAFT[k] = newId('q');
    return promRow({ id: DRAFT[k], tid, wk: w, what: '' }, true);
  }
  function promSec(t, w, o = {}) {
    const ps = promsOf(t.id, w), nc = ps.filter((p) => p.carry).length;
    return `<section class="sec" id="promsec">${o.noHead ? '' : `<div class="sh"><h3>${MOB ? '次のアクションプラン' : '翌週のアクションプラン'}${o.opt || ''}</h3>${nc ? `<span class="mut sm">先週からの繰り越し ${nc}件</span>` : ''}</div>`}
${MOB && !o.noHead ? `<p class="mut mwho2">何を・誰が・いつまでに を決めます（誰が：${esc(t.name)}）</p><div class="mown"><b>本人の言葉で書く</b><span>本人に言ってもらった言葉をそのまま書く</span></div>` : ''}${selBar(ps, 'prom')}<div class="pl">${ps.length ? ps.map((p) => promRow(p)).join('') : draftRow(t.id, w)}</div>
<button type="button" class="btn sec sm addp" data-a="addProm" data-tid="${t.id}" aria-label="アクションプランを追加"><i class="pls" aria-hidden="true"></i>追加</button></section>`;
  }
  /** 保存した日時（入力は自動で保存する） */
  function savedText(t, w) {
    const r = rec(t.id, w), ts = [].concat(r.log || []).map((e) => e.ts).filter(Boolean).sort().pop();
    return ts ? `最後の保存 ${fmtTs(ts)}` : r.at ? `${mdw(r.at)} 保存済み` : filled(t.id, w) ? '' : 'まだ記入はありません';
  }
  /** 右横のメモ（だれでも自由に書ける。書いた人の氏名で残る） */
  /* メモの幅：左の縁をドラッグするか「広げる」「戻す」で220pxから640pxの間で変える。本文の欄は480px残す（各自のブラウザに覚える） */
  const MW0 = 300, mwOk = (v) => Math.max(220, Math.min(640, Math.round(v)));
  const mwStyle = () => (num(S.ui.memoW) ? ' style="--mw:' + mwOk(S.ui.memoW) + 'px"' : '');
  const CBLK = [['', '全体'], ['num', '月間・週次の実績'], ['last', '先週のアクションプラン'], ['ana', '課題・解決策'], ['share', '共有事項'], ['prom', '翌週のアクションプラン'], ['rec', '録音データ']];
  /** メモの対象の欄。以前の「教育担当者の振り返り」へのメモは、課題・解決策のメモとして見せる */
  const blkOf = (c) => (c.block === 'refl' ? 'ana' : c.block || '');
  const cblkName = (k) => (CBLK.find((x) => x[0] === (k || '')) || CBLK[0])[1];
  /** メモ欄の開閉。端末ごとに覚え、はじめは閉じている。閉じている間は、画面の右端に「メモ」のボタンだけを残す */
  const MEMOK = 'mv_memo_v1';
  let MEMOO = false; try { MEMOO = localStorage.getItem(MEMOK) === '1'; } catch (e) { /* 覚えられないときは、開いている間だけ */ }
  const memoSet = (on) => { if (MOB) { MEMOM = on; render(); return; } MEMOO = on; try { localStorage.setItem(MEMOK, on ? '1' : '0'); } catch (e) { /* 画面の切り替えは続ける */ } render(); };
  const memoTab = () => {
    if (memoOn() || view !== 'box' || tab !== 'now' || !vtid || orgRole(vtid) || !DS.trainee(vtid)) return '';
    const n = comsOf(vtid, S.ui.week).length;
    return `<button type="button" class="mtab" data-a="memoOpen" aria-label="メモを開く${n ? `（${n}件）` : ''}">メモ${n ? `<b>${n}</b>` : ''}</button>`;
  };
  function comAside(t, w) {
    if (!memoOn()) return '';
    const all = comsOf(t.id, w), cf = S.ui.comF == null || S.ui.comF === 'refl' ? 'all' : S.ui.comF;
    const cs = cf === 'all' ? all : all.filter((c) => blkOf(c) === cf);
    const fsel = '<select class="ie boxed cmf" data-a2="comF" aria-label="メモを欄で絞り込む"><option value="all">すべて（' + all.length + '件）</option>' + CBLK.map(([k, l]) => { const n = all.filter((c) => blkOf(c) === k).length; return '<option value="' + k + '"' + (cf === k ? ' selected' : '') + '>' + l + '（' + n + '件）</option>'; }).join('') + '</select>';
    return `<aside class="cm" id="memo"><div class="msplit" data-msplit role="separator" aria-orientation="vertical" aria-label="メモの幅を変える" title="左右にドラッグして幅を変える"></div><div class="cmh"><h3>メモ<span>${MOB ? '週報のメモ' : '面談中のメモ'}（自由記載）</span></h3><button type="button" class="lnk cmw" data-a="memoW">${(S.ui.memoW || 0) >= 400 ? '戻す' : '広げる'}</button><button type="button" class="lnk" data-a="memoClose">閉じる</button></div><div class="cmfr">${fsel}</div><div class="cml">${cs.map(comItem).join('') || (all.length ? '<p class="mut sm">この欄のメモはまだありません。</p>' : '<p class="mut sm">この週のメモはまだありません。</p>')}</div>${comForm(t)}</aside>`;
  }
  const byName = (c) => c.name || (c.by === 'memo' ? '以前のメモ' : uname(c.by));
  const comItem = (c) => { const blk = blkOf(c), lbl = cblkName(blk), tag = blk ? `<button type="button" class="cbk cbkl" data-a="memoJump" data-k="${esc(blk)}" title="押すと「${esc(lbl)}」へ移動">${lbl}</button>` : `<button type="button" class="cbk cbkl" data-a="memoJump" data-k="" title="押すとページの先頭へ移動">${lbl}</button>`; return `<div class="ci" data-cid="${esc(c.id)}">${av(byName(c))}<div><p class="cn"><b>${esc(byName(c))}</b><span class="mut">${c.ts ? fmtTs(c.ts) : md(c.at)}</span>${tag}</p><p class="ct">${esc(c.text)}</p></div></div>`; };
  function comForm(t) {
    const k = `ui.draft.aside_${t.id}`;
    return `<div class="cw aside"><textarea id="${pidOf(k)}" maxlength="${LIM.text}" data-b="${esc(k)}" rows="4" placeholder="${MOB ? '気づきや、次の週報で話したいこと' : '面談中の気づきや、次の面談で話したいこと'}を書く（Enterで改行、Ctrl+Enterで書き込む）" aria-label="メモ">${esc(getP(k) || '')}</textarea>
<label class="cwk"><span>対象</span><select class="ie boxed" data-a2="comBlk" aria-label="メモの対象の欄">${CBLK.map(([k, l]) => `<option value="${k}"${(S.ui.comBlk || '') === k ? ' selected' : ''}>${l}</option>`).join('')}</select></label><div class="cwb"><button type="button" class="btn sec sm" data-a="addCom" data-tid="${t.id}">書き込む</button></div></div>`;
  }
  const lastSaved = (t) => { const a = Object.entries(S.wk).filter(([k]) => k.startsWith(t.id + '|')).map(([, r]) => r.at).filter(Boolean).sort().pop(); return a ? `最後の保存 ${md(a)}` : ''; };

  /* ---------- 録音データ：タイトルを付けて、音声ファイルかURLをそのまま並べる ----------
   * 音声は録音の保管先（recordings.js）に置く。録音の情報は作ったあとに書き換えられないため、直したタイトルは共有データの S.recBoxes[boxId].titles に持つ。
   * 新しい録音は1件ごとに boxId を分ける。以前の「箱」に入れた録音・表題・メモもそのまま同じ一覧に出す */
  const PLAY = {}, PROG = {}, RNEW = {};
  let recOn = false, RCOMP = false, RWAIT = 0;
  const rnewOf = (tid) => (RNEW[tid] = RNEW[tid] || { title: '', url: '' });
  const recBoxesOf = (tid) => Object.values(S.recBoxes || {}).filter((b) => b && b.traineeId === tid);
  const recsOf = (bid) => (REC ? REC.list() : []).filter((r) => r.boxId === bid);
  const mb1 = (n) => (n / 1048576).toFixed(1);
  /** 一覧に出す行：録音1件ずつと、録音の入っていない以前の箱。箱の情報が見つからない録音も出す。新しい順 */
  function recRows(tid) {
    const bx = recBoxesOf(tid), ids = new Set(bx.map((b) => b.id)), rs = REC.list().filter((r) => ids.has(r.boxId) || (r.traineeId === tid && !(S.recBoxes || {})[r.boxId]));
    const rows = rs.map((r) => ({ r, b: (S.recBoxes || {})[r.boxId] || null, at: String(r.createdAt || '') }));
    if (REC.ready()) bx.forEach((b) => { if (!rs.some((r) => r.boxId === b.id)) rows.push({ r: null, b, at: String(b.createdAt || '') }); });
    return rows.sort((x, y) => y.at.localeCompare(x.at));
  }
  const recTitle = (b, r) => String((b && r && isObj(b.titles) && typeof b.titles[r.id] === 'string' ? b.titles[r.id] : (b && b.title) || (r && r.title)) || '');
  /** 書き換える欄（タイトルかメモ）の読み書き。箱の情報が無い録音は、書いたときに作る */
  function recField(el) {
    const d = el.dataset, f = d.f, bid = d.rb, rid = d.rid || '', r = rid ? REC.list().find((x) => x.id === rid) : null;
    if (!['title', 'memo'].includes(f) || !okId(bid) || (rid && !r) || (!rid && !(S.recBoxes || {})[bid])) return null;
    const cur = () => (S.recBoxes || {})[bid] || null;
    return { key: `${bid}.${rid}.${f}`, get: () => (f === 'memo' ? String((cur() || {}).memo || '') : recTitle(cur(), r)),
      set: (v) => { const b = cur() || recNew(bid, r.traineeId, r.title); if (f === 'title' && r) { if (!isObj(b.titles)) b.titles = {}; b.titles[rid] = v; } else b[f] = v; return b; } };
  }
  const recNew = (id, tid, title) => ((S.recBoxes = S.recBoxes || {})[id] = { id, traineeId: tid, title: title || '', interviewer: '', dept: '', memo: '', createdBy: ME, createdAt: nowTs(), updatedBy: '', updatedAt: '', log: [] });
  function recRow({ r, b }, tid, memo) {
    const file = r && r.kind === 'file', u = r && !file ? MV.recOkUrl(r.url) : '', bid = b ? b.id : r.boxId, id = r ? r.id : '', x = r || b, ti = recTitle(b, r);
    const at = ` data-rb="${esc(bid)}" data-tid="${esc(tid)}"`, bt = (a, l) => `<button type="button" class="btn sec sm" data-a="${a}" data-id="${esc(id)}" data-bid="${esc(bid)}" data-tid="${esc(tid)}">${l}</button>`;
    return `<li class="rci" data-rid="${esc(id)}"><div class="ril"><span class="rk ${file ? 'f' : 'u'}">${file ? '音声' : r ? 'URL' : 'メモ'}</span><input class="ie boxed rbt"${at} data-rid="${esc(id)}" data-f="title" maxlength="${LIM.title}" value="${esc(ti)}" placeholder="タイトル" aria-label="録音のタイトル"><span class="ra">${file ? bt('recPlay', '再生') + bt('recSave', '保存') : u ? `<a class="btn sec sm" href="${esc(u)}" target="_blank" rel="noopener noreferrer">リンクを開く</a>` : ''}${roOnly(tid) || !REC.ready() ? '' : bt('recDel', '削除')}</span></div>`
      + `<div class="rin"><span class="rn">${esc(!r ? '録音は入っていません' : file ? r.fileName || '録音' : (r.fileName && r.fileName !== ti ? r.fileName + '　' : '') + (r.url || ''))}</span>${file ? `<span class="rs">${mb1(r.sizeBytes || 0)} MB</span>` : ''}<span class="rby">${esc(x.createdBy || '')} ${fmtTs(x.createdAt)}</span></div>`
      + (memo ? `<textarea class="ie boxed rme"${at} data-f="memo" maxlength="${LIM.memo}" rows="2" placeholder="メモ" aria-label="録音のメモ">${esc(b.memo || '')}</textarea>` : '') + (PLAY[id] ? `<audio class="rau" controls src="${PLAY[id]}"></audio>` : '') + '</li>';
  }
  const recInit = () => { if (!recOn) { recOn = true; REC.onChange(() => { capSync(); refreshRec(); }); REC.start(); } };
  /** 録音の保存容量：使っている量の目安と、8割に達したときに管理者だけへ出す知らせ（録音データの欄と左下） */
  const RCAP = 1024 * 1048576, recUsed = () => REC.list().reduce((n, r) => n + Math.ceil((r.sizeBytes || 0) / 3) * 4, 0);
  const capTx = () => { const u = SES.owner && REC ? recUsed() : 0; return u >= RCAP * 0.8 ? `録音の容量が残りわずかです（${Math.round(u / 1048576).toLocaleString('en-US')}MB / 1,024MB）` : ''; };
  const capMsg = () => (SES.owner && REC ? `<p class="capw" role="status">${capTx()}</p>` : '');
  const capSync = () => root.querySelectorAll('.capw').forEach((x) => { const v = capTx(); if (x.textContent !== v) x.textContent = v; });
  /** 録音の一覧：その人の録音を週をまたいで新しい順に。最初は10件で、「もっと見る」で10件ずつ増やす。週は登録した日の週。音声は「再生」を押したときだけ読み込む */
  const RMAX = 10, RSHOW = {};
  function recAll(t) {
    if (!REC) return '';
    recInit();
    const rows = recRows(t.id).filter((x) => x.r), n = RSHOW[t.id] || RMAX, tid = esc(t.id), del = !roOnly(t.id) && REC.ready();
    const li = rows.slice(0, n).map(({ r, b }) => {
      const file = r.kind === 'file', u = file ? '' : MV.recOkUrl(r.url), id = esc(r.id), d = String(r.createdAt || '').slice(0, 10), wk = /^\d{4}-\d{2}-\d{2}$/.test(d) ? `${mdw(add(d, -pd(d).getDay()))}の週` : '-';
      const bt = (a, l) => `<button type="button" class="btn sec sm" data-a="${a}" data-id="${id}" data-bid="${esc(b ? b.id : r.boxId)}" data-tid="${tid}">${l}</button>`;
      return `<li class="rci" data-rid="${id}"><div class="rai"><span class="raw">${wk}</span><span class="rk ${file ? 'f' : 'u'}">${file ? '音声' : 'URL'}</span><b class="rat">${esc(recTitle(b, r) || r.fileName || r.url || 'タイトルなし')}</b><span class="rby">${fmtTs(r.createdAt)}　${esc(r.createdBy || '')}</span><span class="ra">${file ? (PLAY[r.id] ? '' : bt('recPlay', '再生')) : u ? `<a class="btn sec sm" href="${esc(u)}" target="_blank" rel="noopener noreferrer">リンクを開く</a>` : ''}${del ? bt('recDel', '削除') : ''}</span></div>${PLAY[r.id] ? `<audio class="rau" controls src="${PLAY[r.id]}"></audio>` : ''}</li>`;
    }).join('');
    return `<section class="sec recs" id="recall"><div class="sh"><h3>録音の一覧${rows.length ? `<span>${rows.length}件</span>` : ''}</h3></div>${REC.error() ? `<p class="rerr" role="alert">${esc(REC.error())}</p>` : ''}`
      + (li ? `<ul class="rcl">${li}</ul>${rows.length > n ? `<p class="ram"><button type="button" class="btn sec sm" data-a="recMore" data-tid="${tid}">もっと見る</button></p>` : ''}` : `<p class="mut sm rnone">${REC.ready() || REC.error() ? 'まだ録音はありません' : '読み込んでいます'}</p>`) + '</section>';
  }
  function recSec(t) {
    if (!REC) return '';
    recInit();
    const used = recUsed(), cap = RCAP, id = esc(t.id), nw = rnewOf(t.id), rows = recRows(t.id), seen = new Set();
    const err = REC.error() ? '<p class="rerr" role="alert">' + esc(REC.error()) + '</p>' : '';
    // 以前の箱に書いたメモは、その箱の最初の行に1度だけ出す
    const li = rows.map((x) => { const m = !!(x.b && String(x.b.memo || '').trim() && !seen.has(x.b.id)); if (m) seen.add(x.b.id); return recRow(x, t.id, m); }).join('');
    return '<section class="sec recs" id="recsec"><div class="sh"><h3>録音データ</h3><span class="mut sm">音声ファイルやURLにタイトルを付けて、そのまま保管できます</span></div>'
      + '<div class="rcap"><span>保存容量の目安：' + mb1(used) + ' MB / 1,024 MB</span><span class="rbar" aria-hidden="true"><i style="width:' + Math.max(used ? 1 : 0, Math.min(100, (used / cap) * 100)).toFixed(1) + '%"></i></span></div>' + capMsg() + err
      + `<div class="radd" data-rdz="${id}" data-tid="${id}" tabindex="0" role="group" aria-label="録音データの追加"><input class="ie boxed" data-rnew="title" data-tid="${id}" maxlength="${LIM.title}" value="${esc(nw.title)}" placeholder="タイトル（あとで見分けられる短い名前）" aria-label="追加する録音のタイトル">`
      + `<div class="rar"><label class="btn sm rpick">音声ファイルを選ぶ<input type="file" class="rfile" accept="${MV.REC_ACCEPT}" data-recf="${id}" data-tid="${id}" multiple></label><span class="mut sm">この枠へのドラッグや貼り付けでも保存できます（1ファイル25MBまで）</span>${PROG[t.id] ? `<b class="rprog" role="status">保存中 ${PROG[t.id]}</b>` : ''}</div>`
      + `<div class="rar"><input class="ie boxed" type="url" data-rnew="url" data-tid="${id}" maxlength="${LIM.url}" value="${esc(nw.url)}" placeholder="GoogleドライブなどのURLを貼る" aria-label="GoogleドライブなどのURLを貼る"><button type="button" class="btn sec sm" data-a="recUrl" data-tid="${id}">URLを追加</button></div></div>`
      + (li ? `<ul class="rcl">${li}</ul>` : `<p class="mut sm rnone">${REC.ready() || err ? 'まだ録音はありません' : '読み込んでいます'}</p>`) + '</section>';
  }
  function refreshRec() {
    const all = tab === 'recs', el = document.getElementById(all ? 'recall' : 'recsec');
    if (!el || !vtid || view !== 'box' || !(all || tab === 'now')) return;
    const a = document.activeElement;
    // 一覧の欄を直している間と、日本語の変換中は待つ。追加の枠の欄は書きかけを RNEW に持っているので、描き直して同じ位置から続けられる
    const inNew = !!(a && a.dataset && a.dataset.rnew);
    if (RCOMP || (a && el.contains(a) && a.matches('input:not([type=file]),textarea') && !inNew)) { clearTimeout(RWAIT); RWAIT = setTimeout(refreshRec, 400); return; }
    const at = inNew ? [a.dataset.rnew, a.selectionStart] : null;
    const t = DS.trainee(vtid); if (!t) return;
    const d = document.createElement('div'); d.innerHTML = all ? recAll(t) : recSec(t);
    // 再生中のバーは、描き直しても止めずにそのまま移す
    el.querySelectorAll('audio.rau').forEach((x) => { const n = d.querySelector('[data-rid="' + x.closest('.rci').dataset.rid + '"] audio'); if (n && x.src === n.src && !x.paused) { n.addEventListener('loadedmetadata', () => { n.currentTime = x.currentTime; n.play().catch(() => {}); }, { once: true }); } });
    el.replaceWith(d.firstElementChild);
    if (at) { const n = root.querySelector(`#recsec [data-rnew="${at[0]}"]`); if (n) { n.focus({ preventScroll: true }); try { n.setSelectionRange(at[1], at[1]); } catch (e) { /* 位置を持てない欄 */ } } }
    lockView(); autosize();
  }
  const recMeta = (tid, bid, title) => ({ traineeId: tid, boxId: bid, title, interviewer: '', dept: '', memo: '', createdBy: ME, createdByEmail: SES.email || '', createdAt: nowTs(), updatedBy: '', updatedByEmail: '', updatedAt: '' });
  function recNewId() { let id; do { id = 'rb' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); } while ((S.recBoxes || {})[id]); return id; }
  /** 登録できたら、タイトルを共有データにも置く（あとで直せるように） */
  function recDone(tid, bid, title) { if (DS.trainee(tid)) { recNew(bid, tid, title); save(); } }
  async function recUpload(tid, files) {
    if (!REC || !DS.trainee(tid) || !files.length) return;
    if (PROG[tid]) { toast('前の録音を保存しています。終わってから追加してください'); return; }
    const nw = rnewOf(tid), typed = nw.title.trim(), fl = [...files]; let done = 0;
    for (const [i, f] of fl.entries()) {
      const bid = recNewId(), title = (typed ? typed.slice(0, LIM.title - 6) + (fl.length > 1 ? `（${i + 1}）` : '') : String(f.name || '').replace(/\.[^.]+$/, '')).slice(0, LIM.title);
      PROG[tid] = '0/' + Math.max(1, Math.ceil(f.size / 512000)); refreshRec();
      try {
        await REC.addFile(recMeta(tid, bid, title), f, (d, n) => { PROG[tid] = d + '/' + n; refreshRec(); });
        recDone(tid, bid, title); done++;
        toast('「' + (title || f.name) + '」を保存しました');
      } catch (e) { toast((e && e.message) || '保存できませんでした'); }
    }
    delete PROG[tid]; if (done && nw.title.trim() === typed) nw.title = '';
    refreshRec();
  }
  function recAddUrl(tid, url) {
    if (!REC || !DS.trainee(tid)) return;
    const nw = rnewOf(tid), title = nw.title.trim(), bid = recNewId();
    if (String(url).length > LIM.url) { toast(`URLは${LIM.url}文字以内で入れてください`); return; }
    if (!MV.recOkUrl(url)) { const f = root.querySelector('#recsec [data-rnew="url"]'); if (f) f.classList.add('bad'); toast('http:// か https:// で始まるURLを貼ってください'); return; }
    REC.addUrl(recMeta(tid, bid, title), url, title).then(() => {
      recDone(tid, bid, title); Object.assign(nw, { title: '', url: '' });
      const a = document.activeElement; if (a && a.dataset && a.dataset.rnew) a.blur();
      toast('URLを追加しました'); refreshRec();
    }, (e) => toast((e && e.message) || '保存できませんでした'));
  }
  function tabNow(t, w) {
    const lt = light(t.id, w);
    const o = { cmp: 1, opt: lt ? '<em class="opt">任意</em>' : '' };
    const foot = `<p class="foot mut sm" id="savedat">${savedText(t, w)}</p>${SES.owner ? `<p class="foot wkw"><button type="button" class="lnk" data-a="wkWipe" data-tid="${t.id}" data-w="${w}">この週の壁打ち履歴と編集履歴を消す</button></p>` : ''}`;
    if (MOB) return `<div class="now mc"><div class="nm">${mobNow(t, w, o, foot)}</div></div>`;
    return `<div class="now${memoOn() ? '' : ' mc'}"${memoOn() ? mwStyle() : ''}><div class="nm">${mvSec(t, w)}${lastSec(t, w, o)}${anaSec(t, w, o)}${promSec(t, w, o)}${aiSec(t, w)}${shareSec(t, w, o)}${recSec(t)}${foot}</div>${comAside(t, w)}</div>`;
  }

  /* ---------- 月間カレンダー（出勤・契約）：各週のカレンダーで選んだ日を、その月のひと月分にまとめて見せる ---------- */
  /** 日ごとの出勤と契約件数。カレンダーの日の値、見出しの合計、週のグラフのもとは、どれもこれ1つ（計算は mv-nippo.js の counter。本番データの照合でも同じものを使う） */
  const cntOf = (tid) => MV.nippo.counter({ entry: (mo) => mvOf(tid, mo), met: (x) => met(tid, x), weeks: WEEKS, monthOf });
  /** カレンダーで見ている月。人か週を変えたら、その週の月に戻る。さかのぼれるのは今月を入れて3か月分 */
  let CALM = {};
  function calMonths(t, w) {
    const max = moOf(TODAY), d = listMo(w) > max ? max : listMo(w), lo = orgStep(orgStep(max, -1), -1), min = d < lo ? d : lo;
    const mo = CALM.k === t.id + '|' + w ? CALM.mo : d;
    return { mo, prev: mo > min ? orgStep(mo, -1) : '', next: mo < max ? orgStep(mo, 1) : '' };
  }
  function monthCal(t, w) {
    const { mo, prev, next } = calMonths(t, w), { work, hit, days: hsum, nodate, lost, all } = cntOf(t.id).month(mo);
    const [yy, mm] = mo.split('-').map(Number);
    const first = new Date(yy, mm - 1, 1), nd = new Date(yy, mm, 0).getDate(), lead = first.getDay();
    const iso = (d) => mo + '-' + String(d).padStart(2, '0');
    const hdays = Object.keys(hit);
    let cells = ['日', '月', '火', '水', '木', '金', '土'].map((x) => '<span class="mch">' + x + '</span>').join('');
    for (let i = 0; i < lead; i++) cells += '<span class="mcc emp" aria-hidden="true"></span>';
    for (let d = 1; d <= nd; d++) {
      const x = iso(d), wk = work.has(x), h = hit[x] || 0;
      cells += '<span class="mcc' + (wk ? ' wk' : '') + (h ? ' ht' : '') + '" data-day="' + x + '" aria-label="' + mm + '/' + d + (wk ? ' 出勤' : '') + (h ? ' 契約' + h + '件' : '') + '"><b>' + d + '</b>' + (h ? '<em class="mcp">' + h + '件</em>' : wk ? '<i class="mcd" aria-hidden="true"></i>' : '') + '</span>';
    }
    const b = (d, to, l) => `<button type="button" class="ib" data-a="calMo" data-tid="${t.id}" data-d="${d}"${to ? '' : ' disabled'} aria-label="${l}">${CHEV(d)}</button>`;
    return `<div class="card mcalw" id="mcal"><div class="mchd"><h3>月間カレンダー（出勤・契約）</h3><span class="calleg"><span><i class="cdot work" aria-hidden="true"></i>出勤</span><span><i class="cdot hit" aria-hidden="true"></i>契約</span></span><div class="wsw omo cmo">${b(-1, prev, '前の月')}<b title="${yy}年${mm}月">${mm}月</b>${b(1, next, '次の月')}</div></div>
<div class="mcsum"><span class="mcs work">出勤 <b>${work.size}</b>日</span><span class="mcs hit">契約できた日 <b>${hdays.length}</b>日</span><span class="mcs tot">契約合計 <b>${all}</b>件</span></div>${nodate ? `<p class="mcnote mut sm">日付未選択の週：${nodate}週分（契約合計には入っていません）</p>` : ''}
<div class="mcg" role="img" aria-label="${yy}年${mm}月の出勤と契約">${cells}</div>${lost ? `<p class="mcnote mut sm" id="mclost">日付不明 ${lost}件（MV日報の月間累計 ${all}件のうち、日別に出ているのは${hsum}件）</p>` : ''}</div>`;
  }

  /* ---------- 月間レビューボード（管理者向け） ----------
   * 1か月分の数字・施策・翌週の結果を1画面で見返す。数字は既存のデータから自動で集計し、書き込みはしない（右のメモだけ書ける）。
   * 色は3系統だけ：ベース（白・グレー・紺）、要注意（赤）、順調・定着（黄緑）。途中と標準はグレー。
   * 週は日曜から土曜までで、その週の日曜がある月に入れる。月によって4週か5週になる */
  let MB = {}; // 開いている月と週の詳細 { tid, mo, w } と、フィードバックの入力枠 { note }。画面を移ると一覧に戻る
  const MBMIN = 0.8; // 目標達成基準の80%未満を要注意（赤）にする。目標未達ペースのラベルと同じ線
  const rt = (a, b) => (num(a) && num(b) && b > 0 ? a / b : null), pc2 = (v) => (num(v) ? (v * 100).toFixed(2) + '%' : '-');
  const sg2 = (v) => { const n = Math.round(v * 100) / 100; return (n > 0 ? '+' : n < 0 ? '-' : '±') + Math.abs(n).toFixed(2); };
  const moOf = (w) => w.slice(0, 7), moEnd = (mo) => add(add(mo + '-01', 31).slice(0, 7) + '-01', -1);
  const mvRows = (tid, mo) => MV.nippo.rowsOf(mvOf(tid, mo), mo);
  /** その週に書いた内容があるか（共有事項を含む） */
  const wrote = (tid, x) => filled(tid, x) || !blankV(rec(tid, x).share);
  const mbHas = (tid, x) => !!met(tid, x) || wrote(tid, x) || !!rec(tid, x).done || !!rec(tid, x).quiet;
  /** その月の週（新しい週まで）。稼働が始まる前の週は、記録があるときだけ出す */
  function mbWeeks(t, mo) {
    const out = []; let w = DS.weekStart(mo + '-01'); if (w < mo + '-01') w = add(w, 7);
    for (; moOf(w) === mo && w <= CUR; w = add(w, 7)) if (!t.start || add(w, 6) >= t.start || mbHas(t.id, w)) out.push(w);
    return out;
  }
  /** データのある月と、直近の月 */
  function mbMonths(t) {
    const ms = new Set([moOf(TODAY)]);
    WEEKS.forEach((x) => { if (mbHas(t.id, x)) ms.add(moOf(x)); });
    [S.master.mv, S.master.blank ? null : (MV.seedExternal || {}).mv].forEach((m) => Object.keys(m || {}).forEach((k) => { if (k.startsWith(t.id + '|')) ms.add(k.slice(-7)); }));
    return [...ms].filter((m) => m <= moOf(TODAY)).sort();
  }
  /** その週だけの実績。日別の記録があればそこから数え、無ければ週の数値を使う。手で直した週は、その値を優先する */
  function wkAct(t, x) {
    const m = met(t.id, x) || {}, man = m.manual || {}, end = add(x, 6);
    const ds = [...new Set([moOf(x), moOf(end)])].flatMap((mo) => mvRows(t.id, mo)).filter((r) => r.date >= x && r.date <= end), on = ds.filter((r) => r.work > 0), has = ds.some((r) => num(r.work));
    const sum = (k) => { const v = ds.map((r) => r[k]).filter(num); return v.length ? v.reduce((a, b) => a + b, 0) : null; }, pl = (a, b) => (num(a) || num(b) ? (a || 0) + (b || 0) : null);
    const work = has && !num(man.wkWorked) && !man.wkWorked ? on.length : num(m.wkWorked) ? int(m.wkWorked) : null, dw = sum('wins'), wins = has && dw != null && !man.wins ? dw : num(m.wins) ? int(m.wins) : null;
    return { work, wins, prod: rt(wins, work), visits: sum('visits'), face: sum('face'), main: sum('main'), talk: pl(sum('inTalk'), sum('outTalk')), deal: pl(sum('inDeal'), sum('outDeal')) };
  }
  /** 月間累計（暦の1日から月末、当月は集計日まで） */
  function moTot(t, mo) {
    const wm = WEEKS.filter((x) => monthOf(x) === mo && met(t.id, x)).pop() || [moWeek('', mo)].find((x) => met(t.id, x)); // 月が変わった直後は、先に入れた予定稼働日数だけがある
    const o = MV.nippo.calc({ month: mo, week: moEnd(mo), entry: mvOf(t.id, mo), rows: mvRows(t.id, mo), fb: wm ? metP(t.id, wm) || {} : {}, target: DS.target(t.id, mo) });
    // 予定稼働日数が無い月は、稼働日数の実績で代わりに計算する。まだ終わっていない月は、途中の日数で割ると高く出るので、残り日数が分かるときだけにする
    const pl = wm ? planOf(metP(t.id, wm)) : null, per = ((S.master.pstd || {}).per || {})[t.id], planned = pl != null ? pl : num(o.work) && num(o.rest) && o.has ? o.work + o.rest : num(o.work) && mo < moOf(TODAY) ? o.work : null;
    o.planned = planned;
    o.std = num(per) ? per : num(o.plan) && planned > 0 ? Math.round((int(o.plan) / planned) * 100) / 100 : null;
    return o;
  }
  /* 営業4工程。訪問数は目標の達成に必要な1日の件数に足りているかを出し、率の3つは同じ課でその月の目標を達成している人の平均と比べる（1.1倍以上は定着、0.9倍未満は詰まり） */
  const STG = [['visits', 'work', '訪問数', '件/日', 3], ['main', 'face', '主権対面率', '%', 10], ['talk', 'face', '商談移行率', '%', 10], ['deal', 'talk', '契約率', '%', 3]];
  const stTxt = (i, v) => (!num(v) ? '-' : i ? pc2(v) : int(v) + '件/日');
  /** 比べる相手：同じ課で、その月の現状が目標以上の人。いなければ、課で達成率が最も高い1人。本人、目標を持たない人、管理終了の人は入れない */
  function stagePeers(t, mo) {
    const dept = (id) => { let n = Object.hasOwn(orgOf().mem, id) ? orgNode(orgOf().mem[id]) : null; while (n && n.kind !== 'dept') n = orgNode(n.parent); return n ? n.id : ''; }, d = dept(t.id);
    const ps = !d ? [] : DS.trainees().filter((x) => x.id !== t.id && !endOf(x.id) && !preOf(x) && orgRole(x.id) !== 'edu' && dept(x.id) === d && DS.target(x.id, mo) > 0 && mvOf(x.id, mo)).map((x) => { const o = moTot(x, mo); return { o, r: num(o.wins) ? o.wins / DS.target(x.id, mo) : null }; }).filter((x) => num(x.r));
    const ok = ps.filter((x) => x.r >= 1), top = ps.slice().sort((a, b) => b.r - a.r || b.o.wins - a.o.wins)[0];
    return { hit: ok.length > 0, os: (ok.length ? ok : top ? [top] : []).map((x) => x.o) };
  }
  /**
   * 契約1件に必要な数のもと：直前2か月のうち、記録がある月だけの本人の実績の合計。無ければ、見ている月の本人の実績。
   * 獲得か訪問が0で本人の率が出せないときだけ、同じ課の達成者（いなければ課の達成率トップ）の、その月の実績で代用する。
   * 途中の段（対面、主権対面、商談）が0や空欄でも、本人の率を使う。b は合計、note は画面に出す根拠（<wbr> は折り返してよい所）
   */
  function perOf(t, mo) {
    const K = ['visits', 'face', 'main', 'inTalk', 'outTalk', 'talk', 'inDeal', 'outDeal', 'deal', 'wins'], can = (x) => x.visits > 0 && x.wins > 0;
    const sum = (os) => Object.fromEntries(K.map((k) => { const v = os.map((x) => x[k]).filter(num); return [k, v.length && v.length === os.length ? v.reduce((a, b) => a + b, 0) : null]; }));
    const m1 = add(mo + '-01', -1).slice(0, 7), own = (l) => { const p = l.filter((m) => mvOf(t.id, m)).map((m) => [m, moTot(t, m)]).filter(([, x]) => x.visits > 0), b = sum(p.map((x) => x[1])); return can(b) ? { b, note: `${p.map(([m]) => +m.slice(5)).join('・')}月の<wbr>実績から<wbr>算出` } : null; };
    const me = own([add(m1 + '-01', -1).slice(0, 7), m1]) || own([mo]); if (me) return me;
    const pe = stagePeers(t, mo), os = pe.os.filter(can);
    return os.length ? { b: sum(os), note: pe.hit ? '同じ課の<wbr>達成者の<wbr>率から<wbr>算出' : '課の<wbr>達成率トップの<wbr>率から<wbr>算出' } : { b: null, note: '比べられる<wbr>人が<wbr>いません' };
  }
  const NEEDX = 3; // 今月の1日平均の何倍を超えたら「届かない見込み」とするか
  /** 目標の達成に必要な1日の訪問数：残り件数を1件あたりの訪問数で割り戻し、残り稼働日数で割って切り上げる。数を出さないときは文 t。c は色、ng は1日目標目安も出さない印 */
  function needVisit(t, mo, o) {
    if (!(o.plan > 0)) return { t: '目標が<wbr>未入力です' };
    const left = int(o.plan) - (num(o.wins) ? int(o.wins) : 0), past = moEnd(mo) < TODAY, lack = `<span class="mlk">契約<wbr>あと${left.toLocaleString('ja-JP')}件。</span>`;
    const wm = WEEKS.filter((x) => monthOf(x) === mo).pop() || moWeek('', mo), rest = past ? 0 : num(o.rest) ? o.rest : !num(o.work) && wm ? planOf(metP(t.id, wm)) : null; // 月初でまだ実績が無いときは、予定稼働日数の全部
    if (num(rest) && rest <= 0) { const m = past ? `${+mo.slice(5)}月は` : '今月は'; return left <= 0 ? { ok: true, t: `契約の<wbr>目標、<wbr>${m}<wbr>達成` } : { ng: true, t: `${lack}${m}<wbr>終了` }; }
    if (left <= 0) return { ok: true, t: '契約の<wbr>目標は<wbr>達成済み' };
    if (!num(rest)) return { t: '残り日数が<wbr>未算出です' };
    const p = perOf(t, mo); if (!p.b) return { t: p.note };
    const n = Math.ceil((left * p.b.visits) / p.b.wins / rest - 1e-9), av = rt(o.visits, o.work);
    return av > 0 && n > av * NEEDX ? { ng: true, t: `${lack}今月の<wbr>残りでは<wbr>届かない<wbr>見込み`, note: p.note } : { n, note: p.note };
  }
  /** 週報の「1件あたり目安」と「1日目標目安」に渡す。届かない見込みと月の終了は、訪問数のカードと同じ文にする */
  const perGoal = (t, w) => { const mo = listMo(w), nd = needVisit(t, mo, mvCalc(t, w)); return Object.assign(perOf(t, mo), nd.ng || nd.ok ? { goal: nd.t } : {}); };
  function stages(t, mo, o) {
    const pe = stagePeers(t, mo), nd = needVisit(t, mo, o);
    return STG.map(([a, b, name, , min], i) => {
      const v = rt(o[a], o[b]), xs = pe.os.filter((x) => num(rt(x[a], x[b]))), base = xs.length ? xs.reduce((n, x) => n + x[a], 0) / xs.reduce((n, x) => n + x[b], 0) : null;
      const few = num(v) && o[b] < min;
      if (!i) return { i, name, v, nd, few, r: null, c: !num(v) || !num(nd.n) ? '' : int(v) >= nd.n ? 'g' : 'r' }; // 訪問数は必要な件数に足りているかだけを見る。工程の詰まりは率の3つで決める
      const r = num(v) && num(base) && base > 0 && !few ? v / base : null;
      return { i, name, v, a: o[a], b: o[b], base, by: !xs.length ? '' : pe.hit ? `同じ課の達成者平均（${xs.length}名）` : '課の達成率トップ', few, r, c: r == null ? '' : r >= 1.1 - 1e-9 ? 'g' : r < 0.9 - 1e-9 ? 'r' : 'n' };
    });
  }
  const prodCls = (v, std) => (!num(v) || !num(std) ? 'n' : v >= std - 1e-9 ? 'g' : v < std * MBMIN - 1e-9 ? 'r' : 'n');
  /** 週推移の傾向。途中の週と、稼働が0日の週は入れない */
  function mbTrend(list) {
    const v = list.filter((x) => x.w < CUR && num(x.act.prod)).map((x) => x.act.prod); if (v.length < 2) return '傾向は2週分の実績がそろうと出ます';
    let up = 0, dn = 0; for (let i = v.length - 1; i > 0 && v[i] > v[i - 1]; i--) up++; for (let i = v.length - 1; i > 0 && v[i] < v[i - 1]; i--) dn++;
    return up > 1 ? `${up}週続けて上がっています` : dn > 1 ? `${dn}週続けて下がっています` : up ? '直近の週は前の週より上がっています' : dn ? '直近の週は前の週より下がっています' : '直近の週は前の週と同じです';
  }
  const wkL = (x) => `${mdw(x)}の週`, stName = (c) => ({ g: '定着', r: '詰まり', n: '標準' }[c] || '判定なし');
  /** 上の3箱：数字の現在地、詰まりと持ち越し、リーダーへの確認点 */
  function mbSummary(t, o, st, list, mo) {
    const c = prodCls(o.prod, o.std), judged = st.filter((s) => s.r != null), weak = judged.slice().sort((a, b) => a.r - b.r)[0], ws = list.map((x) => x.w);
    const carry = ws.flatMap((x) => promsOf(t.id, x)).filter((p) => !blankV(p.what) && contOf(p) >= 2 && !((n) => n && ws.includes(n.wk))(carryOf(p)) && (resOf(p) || {}).v !== 'done').sort((a, b) => contOf(b) - contOf(a));
    const box1 = `<ul><li>月間累計 <b>${num(o.wins) ? int(o.wins) + '件' : '記録なし'}</b>${num(o.plan) ? `（目標${int(o.plan)}件${num(o.wins) ? `、差${sgn(o.wins - o.plan)}件` : ''}）` : '（目標は未入力）'}</li><li>生産性 <b class="c-${c}">${num(o.prod) ? o.prod.toFixed(2) : '未算出'}</b>${num(o.std) ? `（${ofMo(mo)}目標達成基準${o.std.toFixed(2)}${num(o.prod) ? `、差${sg2(o.prod - o.std)}` : ''}）` : `（${ofMo(mo)}目標達成基準は未設定）`}</li><li>週推移：${mbTrend(list)}</li></ul>`;
    const box2 = `<ul><li>${!weak ? (st.some((s) => s.by) ? '工程の詰まりは、比べる実績がそろうと出ます' : '工程の詰まり：比べられる人がいません') : weak.r < 1 ? `最も弱い工程は<b class="c-${weak.c}">${weak.name} ${stTxt(weak.i, weak.v)}</b>。${weak.by}は${stTxt(weak.i, weak.base)}` : `判定した率は、どれも${weak.by}以上です`}</li>${carry.length ? carry.map((p) => `<li><b class="c-r">${contOf(p)}週続く持ち越し</b> ${esc(p.what)}</li>`).join('') : '<li>複数週続く持ち越しはありません</li>'}</ul>`;
    const ask = [], noFill = list.filter((x) => x.due && x.blank), noWhy = ws.flatMap((x) => promsOf(t.id, x)).filter((p) => { const r = resOf(p); return r && isX(r.v) && blankV(r.why) && blankV(r.note); }).length, noRes = list.filter((x) => add(x.w, 7) < CUR).flatMap((x) => promsOf(t.id, x.w)).filter((p) => !blankV(p.what) && !resOf(p)).length;
    if (carry[0]) ask.push(`「${esc(carry[0].what)}」が${contOf(carry[0])}週続いています。同じ内容で続けるか、やり方を変えるかを確認する`);
    if (weak && weak.r < 1) ask.push(`${weak.name}を上げるために、次の同行で見る場面と、1つに絞った打ち手を確認する`);
    if (noFill.length) ask.push(`${noFill.map((x) => md(x.w)).join('・')}の週は課題と施策が未記入です。面談の内容を確認する`);
    if (noRes) ask.push(`結果が未判定のアクションプランが${noRes}件あります。できたかどうかを確認する`);
    if (noWhy) ask.push(`×の理由が書かれていないアクションプランが${noWhy}件あります。止まった場面を確認する`);
    if (c === 'r') ask.push(`生産性が${ofMo(mo)}目標達成基準の80%を下回っています。${mo === moOf(CUR) ? '残りの営業日' : '翌月'}の行動量をどう上げるかを確認する`);
    if (!ask.length) ask.push('大きな詰まりはありません。続けている施策のうち、ほかの新人にも広げられるものを確認する');
    const bx = (n, h, b) => `<section class="mbx"><h4><i>${n}</i>${h}</h4>${b}</section>`;
    return bx(1, '数字の現在地', box1) + bx(2, '詰まりと持ち越し', box2) + bx(3, 'リーダーへの確認点', `<ul>${ask.slice(0, 3).map((x) => `<li>${x}</li>`).join('')}</ul>`);
  }
  /** 週ごとの生産性の棒グラフ。棒の値は、目標達成基準の破線と重なるときに線の上へ逃がす。目標達成基準の文字は右の余白に置く */
  function mbChart(list, std, nm) {
    const xs = list.slice().reverse(), W0 = 560, H0 = 214, L = 14, R = 90, B = 164, T = 30, vs = xs.map((x) => x.act.prod).filter(num), hi = Math.max(0.1, ...vs, num(std) ? std : 0), slot = (W0 - L - R) / Math.max(1, xs.length), bw = Math.min(56, slot * 0.56);
    const Y = (v) => B - (v / hi) * (B - T), ys = num(std) ? Y(std) : null;
    const bars = xs.map((x, i) => {
      const v = x.act.prod, cx = L + slot * (i + 0.5), y = num(v) ? Y(v) : B; let ty = y - 7; if (ys != null && ty > ys - 5 && ty - 13 < ys + 4) ty = ys - 8;
      return `<g class="mbb ${prodCls(v, std)}" data-w="${x.w}"><rect x="${(cx - bw / 2).toFixed(1)}" y="${y.toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(0, B - y).toFixed(1)}" rx="3"/><text class="v" x="${cx.toFixed(1)}" y="${ty.toFixed(1)}" text-anchor="middle">${num(v) ? v.toFixed(2) : '未算出'}</text><text class="x" x="${cx.toFixed(1)}" y="${B + 18}" text-anchor="middle">${mdw(x.w)}</text><text class="x2" x="${cx.toFixed(1)}" y="${B + 35}" text-anchor="middle">${num(x.act.wins) ? x.act.wins + '件' : '-'} / ${num(x.act.work) ? x.act.work + '日' : '-'}${x.w === CUR ? '<tspan>・途中</tspan>' : ''}</text></g>`;
    }).join('');
    return `<svg class="mbc" viewBox="0 0 ${W0} ${H0}" role="img" aria-label="週ごとの生産性と目標達成基準"><line class="ax" x1="${L}" x2="${W0 - R}" y1="${B}" y2="${B}"/>${bars}${ys != null ? `<line class="sd" x1="${L}" x2="${W0 - R}" y1="${ys.toFixed(1)}" y2="${ys.toFixed(1)}"/><text class="sl" x="${W0 - R + 8}" y="${(ys - 9).toFixed(1)}">${nm}<tspan x="${W0 - R + 8}" dy="14">目標達成基準</tspan> <tspan x="${W0 - R + 8}" dy="15">${std.toFixed(2)}</tspan></text>` : ''}</svg>`;
  }
  /** 数字への効き目：施策を打った週と、その翌週を比べる */
  function mbEffect(t, x) {
    const nx = add(x.w, 7); if (nx > CUR) return '<p class="mut">翌週の実績が入ると出ます</p>';
    const a = x.act, b = wkAct(t, nx), mid = nx === CUR, out = [];
    if (num(a.prod) && num(b.prod)) { const d = b.prod - a.prod, c = d >= 0.05 - 1e-9 ? 'g' : d <= -0.05 + 1e-9 ? 'r' : 'n'; out.push(`<p><b class="c-${c}">${{ g: '上向き', r: '下向き', n: '横ばい' }[c]}</b>${mid ? '<span class="mut">（翌週は途中）</span>' : ''}</p><p>生産性 ${a.prod.toFixed(2)}から${b.prod.toFixed(2)}<span class="dfb">（${sg2(d)}）</span></p>`); }
    if (num(a.wins) && num(b.wins)) out.push(`<p>獲得 ${a.wins}件から${b.wins}件<span class="dfb">（${sgn(b.wins - a.wins)}件）</span></p>`);
    const s = STG.map(([p, q, name], i) => { const u = rt(a[p], a[q]), v = rt(b[p], b[q]); return num(u) && num(v) && u > 0 ? { i, name, u, v, r: Math.abs(v / u - 1) } : null; }).filter(Boolean).sort((p, q) => q.r - p.r)[0];
    if (s && s.r >= 0.05) out.push(`<p>${s.name} ${stTxt(s.i, s.u)}から${stTxt(s.i, s.v)}</p>`);
    const ev = {}; promsOf(t.id, x.w).forEach((p) => { const e = evOf(p); if (e && e !== 'wait') ev[e] = (ev[e] || 0) + 1; });
    const el = Object.entries(ev).map(([k, n]) => `${EV[k]}${n}件`).join('、'); if (el) out.push(`<p class="mut">効果検証：${el}</p>`);
    return out.join('') || '<p class="mut">比べる実績がありません</p>';
  }
  const aicT = (n) => (n == null ? '確認中' : n < 0 ? '読めません' : n + '回');
  function mbRow(t, x) {
    const { w, act: a } = x, r = rec(t.id, w), pre = r.pre || {}, gap = blankV(pre.gap) ? r.issue : pre.gap, ps = promsOf(t.id, w).filter((p) => !blankV(p.what)), nm = comsOf(t.id, w).length;
    const chip = '<span class="mch2 g">記入済み</span>', qt = r.quiet ? '<span class="mch2">問題なしの記録あり</span>' : '';
    const nums2 = `<span>獲得 <b>${num(a.wins) ? a.wins + '件' : '-'}</b></span><span>稼働 <b>${num(a.work) ? a.work + '日' : '-'}</b></span><span>生産性 <b>${num(a.prod) ? a.prod.toFixed(2) : '-'}</b></span>`;
    const open = `<button type="button" class="btn sec sm" data-a="mbOpen" data-w="${w}" aria-label="${wkL(w)}の詳細を開く">詳細を開く</button>`, cnt = `<p>メモ <b>${nm}件</b></p><p>AI壁打ち <b data-aic="${w}">${aicT(AILOG.count(t.id, w, S.master.gen || ''))}</b></p>`;
    if (x.blank) return `<tr class="mbz" data-w="${w}"><td colspan="5"><div><b>${wkL(w)}</b>${nums2}<span class="mut">${x.pre ? '運用を始める前の週' : '課題・施策は未記入'}</span>${qt}<span class="mbzc">メモ ${nm}件・AI壁打ち <i data-aic="${w}">${aicT(AILOG.count(t.id, w, S.master.gen || ''))}</i></span>${open}</div></td></tr>`;
    const plan = ps.length ? `<ol class="mbl">${ps.map((p, i) => { const n = contOf(p); return `<li><i>${i + 1}</i><div>${esc(lineOf(p))}<span class="mlb${n > 1 ? ' on' : ''}">${n > 1 ? `継続${n}週目` : '新規'}</span></div></li>`; }).join('')}</ol>` : '<p class="mut">アクションプランなし</p>';
    const res = ps.length ? `<ol class="mbl">${ps.map((p, i) => { const q = resOf(p), v = q && q.v, f = factOf(q); return `<li><i>${i + 1}</i><div><b class="mox ${v || 'none'}">${{ done: '○', no: '×', partial: '△' }[v] || '未判定'}</b> ${q ? (blankV(f) ? `<span class="mut">${v === 'done' ? '結果' : '理由'}は未記入</span>` : esc(f)) : `<span class="mut">${w === CUR ? '翌週の面談で判定' : ''}</span>`}</div></li>`; }).join('')}</ol>` : '<p class="mut">-</p>';
    return `<tr data-w="${w}"><td data-l="週と実績"><p class="mbw">${wkL(w)}</p><p class="mut">${md(w)}から${md(add(w, 6))}</p>${chip}<p class="mbn2">${nums2}</p></td><td data-l="課題と打った施策">${blankV(gap) ? '' : `<p><span class="mbk2">課題</span>${esc(gap)}</p>`}${blankV(pre.plan) ? '' : `<p><span class="mbk2">解決策</span>${esc(pre.plan)}</p>`}${plan}</td><td data-l="翌週の実行結果と事実">${res}</td><td data-l="数字への効き目">${mbEffect(t, x)}</td><td data-l="詳細・メモ">${open}${cnt}</td></tr>`;
  }
  /** 「リーダーへフィードバック」を押したときだけ、ボタンのすぐ下に重ねて開く入力枠。上の帯の週のメモとして残る（保存のしかたは今週の面談のメモと同じ） */
  const mbNoteBox = (t, w) => `<div class="mbnote" id="mbnote" role="dialog" aria-label="リーダーへフィードバック" aria-describedby="mbnoteh"><div class="mbnh"><h4 id="mbnoteh">${wkL(w)}のメモに残します</h4><button type="button" class="lnk" data-a="mbNoteX">閉じる</button></div>${comForm(t)}</div>`;
  function mbBoard(t, w, mo) {
    const ms = mbMonths(t), ys = [...new Set(ms.map((m) => m.slice(0, 4)))], y = mo.slice(0, 4), std0 = S.master.blank && S.master.since ? DS.weekStart(S.master.since) : '', o = moTot(t, mo);
    const list = mbWeeks(t, mo).reverse().map((x) => { const blank = !filled(t.id, x), pre = !!std0 && x < std0 && blank; return { w: x, act: wkAct(t, x), blank, pre, due: !pre && (x < CUR || !blank || mtgOf(x) <= TODAY) }; });
    AILOG.watchMonth(t.id, list.map((x) => x.w));
    const due = list.filter((x) => x.due), nOk = due.filter((x) => !x.blank).length, nNo = due.length - nOk, st = stages(t, mo, o), can = canEd(t.id) && !endOf(t.id);
    // 年の変わり目でも行き来できるように、前の年の12月と次の年の1月も並べる。同じ月が2つ並ぶときだけ年を付ける
    const nb = [`${+y - 1}-12`, `${+y + 1}-01`], pl = (m) => (!m.startsWith(y) && ms.includes(y + m.slice(4)) ? `${+m.slice(0, 4)}年` : '') + mLabel(m);
    const pills = ms.filter((m) => m.startsWith(y) || nb.includes(m)).map((m) => `<button type="button" data-a="mbMo" data-v="${m}"${m === mo ? ' class="on" aria-pressed="true"' : ' aria-pressed="false"'}>${pl(m)}</button>`).join('');
    const card0 = (s) => `<div class="mst ${s.c}"><p>1. ${s.name}</p>${num(s.nd.n) ? `<span class="mstl">達成に<wbr>必要な訪問</span><b><small>1日</small>${s.nd.n.toLocaleString('ja-JP')}<small>件</small></b>${s.c ? `<em>${s.c === 'g' ? '訪問は<wbr>足りている' : `訪問 1日<wbr>あと${(s.nd.n - int(s.v)).toLocaleString('ja-JP')}件`}</em>` : ''}` : `<b class="mstx${s.nd.ok ? ' ok' : s.nd.ng ? ' ng' : ''}">${s.nd.t}</b>`}<small><span>現状</span> <span>${stTxt(0, s.v)}</span></small>${s.nd.note ? `<small class="pnote">${s.nd.note}</small>` : ''}</div>`;
    const cards = st.map((s) => !s.i ? card0(s) : `<div class="mst ${s.c}"><p>${s.i + 1}. ${s.name}</p><b>${!num(s.v) ? '-' : (s.v * 100).toFixed(2) + '<small>%</small>'}</b><em>${s.few ? '件数が少ない' : stName(s.c)}</em><small>${num(s.base) ? `${s.by.replace(/同じ課の|達成者平均|（.*）|課の|達成率トップ/g, '<span>$&</span>')} <span>${stTxt(s.i, s.base)}</span>` : '<span>比べられる人が</span><span>いません</span>'}</small></div>`).join('');
    return `<div class="mb" id="mboard"><header class="mbh"><h2>管理者向け 月間レビューボード</h2><div class="mbm" role="group" aria-label="月を選ぶ">${pills}</div><p class="mbs"><span>記入済み <b class="${due.length && nOk === due.length ? 'c-g' : ''}">${nOk}/${due.length}週</b></span><span>未記入 <b class="${nNo ? 'c-r' : ''}">${nNo}週</b></span><label>年 <select data-a2="mbYear" aria-label="年を選ぶ">${ys.map((v) => `<option${v === y ? ' selected' : ''}>${v}</option>`).join('')}</select></label></p></header>
<section class="mbsum"><div class="mbt"><h3>管理者向け 10秒サマリー（自動集計）</h3>${can ? `<button type="button" class="btn sm" data-a="mbNote" aria-expanded="${!!MB.note}" aria-controls="mbnote">リーダーへフィードバック</button>${MB.note ? mbNoteBox(t, w) : ''}` : ''}</div><div class="mbxs">${mbSummary(t, o, st, list, mo)}</div></section>
<div class="mbmid"><section class="mbst"><div class="mbt"><h3>営業4工程の現在地（月間累計）</h3></div><div class="msts">${cards}</div><p class="mut sm mstn">率は<wbr>比べる<wbr>相手の<wbr>1.1倍以上が<wbr>定着、<wbr>0.9倍未満が<wbr>詰まりです。<wbr>${o.asOf && o.has ? `${md(o.asOf)}までの<wbr>実績` : 'MV日報の実績がまだありません'}</p></section>
<section class="mbch"><div class="mbt"><h3>週ごとの生産性推移</h3></div>${list.length ? mbChart(list, o.std, ofMo(mo)) : '<p class="empty-note">この月の週はまだありません。</p>'}<p class="mut sm">その週の獲得 ÷ その週の稼働日数。${num(o.std) ? `点線は${ofMo(mo)}目標達成基準 ${o.std.toFixed(2)}、` : ''}赤はその80%未満です。目標達成基準＝その月の月間目標 ÷ 予定稼働日数（目標を達成するのに必要な1日あたりの獲得件数）</p></section></div>
<section class="mbtb"><div class="mbt"><h3>週ごとの施策と結果のつながり（${mLabel(mo)}・全${list.length}週）</h3><span class="mut sm">新しい週が上です。月をまたぐ週は、日曜がある月に出します</span></div>${list.length ? `<table><thead><tr>${['週と実績', '課題と打った施策', '翌週の実行結果と事実', '数字への効き目', '詳細・メモ'].map((h) => `<th scope="col">${h}</th>`).join('')}</tr></thead><tbody>${list.map((x) => mbRow(t, x)).join('')}</tbody></table>` : '<p class="empty-note">この月の記録はまだありません。</p>'}</section></div>`;
  }
  /** 週の詳細：当時の記録・AI壁打ちの履歴・その週のメモを読む */
  function mbDetail(t, sel) {
    const a = wkAct(t, sel), m = Object.assign({}, met(t.id, sel), { wkWorked: a.work }), r = rec(t.id, sel), ps = promsOf(t.id, sel), cs = comsOf(t.id, sel);
    const c = r.cls || clsOf(t.id, sel, monthOf(sel)).c;
    AILOG.watch(t.id, sel);
    return `<div class="wd" id="mbdetail"><div class="mbback"><button type="button" class="btn sec sm" data-a="mbBack">月間一覧へ戻る</button>${canEd(t.id) && !endOf(t.id) && WEEKS.includes(sel) ? `<button type="button" class="lnk" data-a="mbEdit" data-w="${sel}">この週の記録を編集する</button>` : ''}</div>
<div class="sh"><h2>${md(sel)}の週</h2><span class="chip">${filled(t.id, sel) ? '記入済み' : '未記入'}</span>${r.quiet ? '<span class="chip">問題なしの記録あり</span>' : ''}</div>
<div class="stats"><div><span>生産性</span><b>${num(a.prod) ? a.prod.toFixed(2) : '未算出'}</b></div><div><span>獲得件数</span><b>${num(a.wins) ? a.wins + '件' : '-'}</b></div><div><span>区分</span><b>${CLS[c]}</b></div>${num(m.winDays) || num(m.solo) || num(m.assist) ? `<div><span>この週の出勤日数</span><b>${num(m.wkWorked) ? int(m.wkWorked) + '日' : '-'}</b></div>` : ''}${num(m.winDays) ? `<div><span>獲得日率（この週）</span><b>${num(m.wkWorked) && m.wkWorked ? (int(m.winDays) / int(m.wkWorked)).toFixed(2) : '未算出'}</b><small class="mut">${int(m.winDays)}日 / ${num(m.wkWorked) ? int(m.wkWorked) + '日' : '-'}</small></div>` : ''}${soloOf(m) != null || assistOver(m) ? `<div><span>単独</span><b>${soloOf(m) != null ? `${soloOf(m)}件` : '未算出'}</b>${assistOver(m) ? '<small class="mut">上司サポートが超過</small>' : soloOf(m) != null && num(m.wkWorked) && m.wkWorked ? `<small class="mut">単独生産性 ${(soloOf(m) / int(m.wkWorked)).toFixed(2)}</small>` : ''}</div>` : ''}${num(m.assist) ? `<div><span>上司サポートあり</span><b>${int(m.assist)}件</b>${num(m.wkWorked) && m.wkWorked ? `<small class="mut">サポートあり生産性 ${(int(m.assist) / int(m.wkWorked)).toFixed(2)}</small>` : ''}${(soloOf(m) != null && (int(m.assist) > soloOf(m) || (soloOf(m) === 0 && int(m.assist) > 0))) ? '<small class="dep">サポート依存に注意</small>' : ''}</div>` : ''}</div>
${PRE.some(([k]) => !blankV((r.pre || {})[k])) || !blankV(r.issue) || !blankV(r.mtgMemo) ? anaSec(t, sel, { ro: 1 }) : '<section class="sec"><div class="sh"><h3>この週の課題・解決策</h3></div><p class="empty-note">この週の課題・解決策は書かれていません。</p></section>'}
${String(r.share || '').trim() ? shareSec(t, sel, { ro: 1 }) : ''}
<section class="sec"><div class="sh"><h3>この週のアクションプランと結果</h3><span class="mut sm">実行状況と効果検証は翌週の面談で入力</span></div><div class="rlist">${ps.length ? ps.map((p) => resRow(p, { ro: 1 })).join('') : '<p class="empty-note">この週のアクションプランはありません。</p>'}</div></section>
<section class="sec" id="paisec"><div class="sh"><h3>この週のAI壁打ち</h3></div><div id="aipast">${aiPast(t, sel)}</div></section>
<section class="sec" id="pmemo"><div class="sh"><h3>この週のメモ</h3></div>${cs.map(comItem).join('') || '<p class="empty-note">この週のメモはありません。</p>'}</section>
</div>`;
  }
  const aiPast = (t, x) => MV.coach.view(null, false, aiHist(t, x), 1);
  function tabPast(t, w) {
    if (MB.tid !== t.id) MB = { tid: t.id };
    if (MB.w) return mbDetail(t, MB.w);
    const ms = mbMonths(t), cur = w === CUR ? moOf(TODAY) : moOf(w), mo = ms.includes(MB.mo) ? MB.mo : ms.includes(cur) ? cur : ms[ms.length - 1];
    return mbBoard(t, w, mo);
  }

  /* ---------- 推移 ---------- */
  /**
   * その週の生産性。週の記録に無いときは、日別の記録から実績のカードと同じ式（累計の獲得 ÷ 累計の稼働日数）で出す。
   * { y: 値か null, note: 値の補足, why: 出せない理由 }
   */
  function prodOf(t, w) {
    const m = met(t.id, w);
    if (!m) return { y: null, why: '日報の記録なし' };
    if (num(m.prod)) return { y: m.prod };
    const o = mvCalc(t, w, monthOf(w));
    if (num(o.prod)) return { y: o.prod, note: o.days.some((r) => r.work > 0 && !num(r.wins)) ? '獲得件数が空の稼働日あり' : '' };
    return { y: null, why: o.work === 0 ? '稼働が0日' : !num(o.work) ? '稼働日数の記録なし' : '獲得件数の記録なし' };
  }
  function tabTrend(t, w) {
    const all = weeksOf(t.id, w);
    const ws = S.ui.range === '4' ? all.slice(-4) : S.ui.range === '8' ? all.slice(-8) : all;
    const sm = {}, stds = ws.map((x) => { const m = monthOf(x); return m in sm ? sm[m] : (sm[m] = moTot(t, m).std); }); // 週ごとの、その月の目標達成基準
    const sruns = stds.reduce((a, p, i) => { const g = a[a.length - 1]; if (g && g.p === p && g.m === monthOf(ws[i])) g.to = i; else a.push({ p, m: monthOf(ws[i]), from: i, to: i }); return a; }, []).filter((g) => g.p != null);
    const rng = [['4', '4週'], ['8', '8週'], ['all', '入社から']].map(([k, l]) => `<button type="button" data-a="range" data-v="${k}"${S.ui.range === k ? ' class="on" aria-pressed="true"' : ' aria-pressed="false"'}>${l}</button>`).join('');
    if (!ws.length) return `<div class="pad"><p class="empty-note">日報の数字がまだありません。</p></div>`;
    // 生産性の折れ線
    const W0 = MOB ? 400 : 1000, H0 = 190, L = 48, R = 40;
    const po = ws.map((x) => prodOf(t, x)), pv = po.map((x) => x.y);
    const vs = pv.filter(num).concat(stds.filter(num));
    const lo = vs.length ? Math.max(0, Math.min(...vs) - 0.06) : 0, hi = vs.length ? Math.max(...vs) + 0.06 : 1;
    const every = (n) => { const s = Math.ceil(ws.length / n); return (i) => (ws.length - 1 - i) % s === 0; }, xl1 = every(MOB ? 6 : 16), xl2 = every(MOB ? 6 : 12); // 週が多いときは日付を間引く（右端の週は必ず出す）
    const X = (i) => L + (ws.length === 1 ? (W0 - L - R) / 2 : (i * (W0 - L - R)) / (ws.length - 1));
    const Y = (y) => 150 - ((y - lo) / (hi - lo)) * 120;
    const pts = pv.map((y, i) => (num(y) ? [X(i), Y(y), y, ws[i], i] : null)).filter(Boolean);
    // 空の週では線をつながない
    const segs = pts.reduce((a, p) => { const g = a[a.length - 1]; if (g && g[g.length - 1][4] === p[4] - 1) g.push(p); else a.push([p]); return a; }, []);
    const path = (g) => g.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join('');
    const line = segs.map(path).join(''), area = segs.map((g) => path(g) + `L${g[g.length - 1][0].toFixed(1)} 150L${g[0][0].toFixed(1)} 150Z`).join('');
    // 値の文字：点の上を基本に、目標達成基準の点線や前後の折れ線と重なるときは点の下に出す
    const lineY = (i, x) => { const g = segs.find((q) => q.some((p) => p[4] === i)), k = g.findIndex((p) => p[4] === i), q = g[x < g[k][0] ? k - 1 : k + 1]; return q ? g[k][1] + ((q[1] - g[k][1]) * (x - g[k][0])) / (q[0] - g[k][0]) : null; };
    const lab = pts.map((p) => {
      const st = stds[p[4]], bad = (c) => (st != null && Math.abs(Y(st) - c) < 9 ? 2 : 0) + [-14, 14].filter((d) => { const y = lineY(p[4], p[0] + d); return y != null && Math.abs(y - c) < 9; }).length;
      return p[1] + 28 < 164 && bad(p[1] + 18) < bad(p[1] - 16) ? p[1] + 22 : p[1] - 12;
    });
    // 目標達成基準の線は月ごとに段差をつける。文字は、値の文字と点に重ならない場所（線の右端の上、右端の下、左端の上、左端の下の順）に置く
    const half = ws.length > 1 ? (W0 - L - R) / (ws.length - 1) / 2 : (W0 - L - R) / 2, SX = (g) => [Math.max(L, X(g.from) - half), Math.min(W0 - R, X(g.to) + half)];
    // 長さが足りないか、ほかの文字に重なるときは「12月 1.25」に縮め、それでも重なれば線の上には出さない（どの月の値も、グラフの下の凡例に出す）
    const sls = sruns.map((g) => {
      const [a, b] = SX(g), v = g.p.toFixed(2), put = (tx, SB) => Object.assign({ tx, a, b }, [[1, -6], [1, 15], [0, -6], [0, 15]].map(([end, d]) => {
        const y = Y(g.p) + d, x1 = end ? b - SB : a, hit = pts.filter((p, i) => p[0] + 18 > x1 && p[0] - 18 < x1 + SB && (Math.abs(lab[i] - y) < 14 || Math.abs(p[1] - (y - 4)) < 11)).length + (b - a < SB ? 9 : 0);
        return { end, y, hit };
      }).reduce((m, c) => (c.hit < m.hit ? c : m)));
      const l = put(`${mLabel(g.m)}の目標達成基準 ${v}`, 146); if (!l.hit) return l;
      const n = put(`${mLabel(g.m)} ${v}`, 58); return n.hit ? null : n;
    }).filter(Boolean);
    const stdLeg = sruns.length ? `<p class="stdl">${sruns.map((g) => `<span>${mLabel(g.m)}の目標達成基準 <b>${g.p.toFixed(2)}</b></span>`).join('')}</p>` : '';
    const none = po.map((x, i) => [x, i]).filter(([x]) => x.y == null), part = po.map((x, i) => [x, i]).filter(([x]) => x.note);
    const svg1 = `<svg class="lc" viewBox="0 0 ${W0} ${H0}" role="img" aria-label="生産性の推移">${area ? `<path class="ar" d="${area}"/>` : ''}${sruns.map((g) => { const [a, b] = SX(g), y = Y(g.p).toFixed(1); return `<line class="sd" data-m="${g.m}" data-v="${g.p.toFixed(2)}" x1="${a.toFixed(1)}" x2="${b.toFixed(1)}" y1="${y}" y2="${y}"/>`; }).join('')}<path class="ln" d="${line}"/>${sls.map((q) => `<text class="sdl" x="${(q.end ? q.b : q.a).toFixed(1)}" y="${q.y.toFixed(1)}" text-anchor="${q.end ? 'end' : 'start'}">${q.tx}</text>`).join('')}${pts.map((p, i) => `<g class="pt"><circle cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="${i === pts.length - 1 ? 5 : 3.5}"${i === pts.length - 1 ? ' class="last"' : ''}/><text x="${p[0].toFixed(1)}" y="${lab[i].toFixed(1)}" text-anchor="middle"${i === pts.length - 1 ? ' class="b"' : ''}>${p[2].toFixed(2)}</text><title>${md(p[3])}の週 生産性 ${p[2].toFixed(2)}${po[p[4]].note ? `（${po[p[4]].note}）` : ''}</title></g>`).join('')}${none.map(([x, i]) => `<text class="nap" x="${X(i).toFixed(1)}" y="146" text-anchor="middle">未算出<title>${md(ws[i])}の週 ${x.why}</title></text>`).join('')}${ws.map((x, i) => (xl1(i) ? `<text class="xl" x="${X(i).toFixed(1)}" y="180" text-anchor="middle">${md(x)}</text>` : '')).join('')}</svg>`;
    const why = [none.length ? `未算出の週：${none.map(([x, i]) => `${md(ws[i])}（${x.why}）`).join('、')}` : '', part.length ? `獲得件数が空の稼働日がある週：${part.map(([, i]) => md(ws[i])).join('、')}（入っている日の合計で計算）` : ''].filter(Boolean).map((x) => `<p class="mut sm nwhy">${x}</p>`).join('');
    // 下がった週と、その後の流れ
    let cap = sruns.length ? `点線は月ごとの目標達成基準です。目標達成基準＝その月の月間目標 ÷ 予定稼働日数（目標を達成するのに必要な1日あたりの獲得件数）。` : `${NOSTD}　`;
    const last = segs[segs.length - 1] || [], v = last.map((p) => p[2]); // 空の週をまたいで「続けて」とは数えない
    let up = 0; for (let i = v.length - 1; i > 0 && v[i] > v[i - 1]; i--) up++;
    const dip = v.length - 1 - up;
    cap += up >= 2 && dip > 0 ? `${md(last[dip][3])}の週で一度下がり、その後は上がり続けています` : trendText(v, last.map((p) => stds[p[4]]));
    // 週ごとの獲得件数
    const cnt = cntOf(t.id), wv = ws.map((x) => cnt.week(x));
    const paceOf = (x) => { const g = tgOf(t.id, x, monthOf(x)); return num(g) ? int(int(g) / 4) : null; };
    // 週の目安は月ごとの月間目標から出す。目標が無い月には線を引かない
    const pc = ws.map(paceOf), runs = pc.reduce((a, p, i) => { const g = a[a.length - 1]; if (g && g.p === p) g.to = i; else a.push({ p, from: i, to: i }); return a; }, []).filter((g) => g.p != null);
    const mos = [...new Set(ws.map(monthOf))].map((m) => [m, DS.target(t.id, m)]).filter(([, g]) => num(g));
    const bmax = Math.max(1, ...wv.filter(num), ...pc.filter(num)) * 1.25;
    const BW = MOB ? 360 : 520, BH = 170, bl = 40, slot = (BW - bl - 20) / ws.length, bw = Math.min(34, Math.max(slot - 12, slot * 0.6));
    const BX = (i) => bl + ((i + 0.5) * (BW - bl - 20)) / ws.length, BY = (y) => 140 - (y / bmax) * 110;
    const svg2 = `<svg class="bc" viewBox="0 0 ${BW} ${BH}" role="img" aria-label="週ごとの獲得件数">${runs.map((g, i) => { const y = BY(g.p), x1 = bl + g.from * slot; return `<line class="pc" x1="${x1.toFixed(1)}" x2="${(bl + (g.to + 1) * slot).toFixed(1)}" y1="${y.toFixed(1)}" y2="${y.toFixed(1)}"/>${i ? '' : `<text class="pcl" x="${bl}" y="14">週の目安 ${runs.length > 1 ? '月ごとの線' : `週${g.p}件`}</text>`}`; }).join('')}${wv.map((y, i) => `<g class="bar"><rect x="${(BX(i) - bw / 2).toFixed(1)}" y="${BY(y || 0).toFixed(1)}" width="${bw.toFixed(1)}" height="${(140 - BY(y || 0)).toFixed(1)}" rx="3"${i === ws.length - 1 ? ' class="cur"' : ''}/><text x="${BX(i).toFixed(1)}" y="${(BY(y || 0) - 6).toFixed(1)}" text-anchor="middle">${num(y) ? y : ''}</text>${xl2(i) ? `<text class="xl" x="${BX(i).toFixed(1)}" y="160" text-anchor="middle">${md(ws[i])}</text>` : ''}<title>${md(ws[i])}の週 獲得 ${num(y) ? y + '件' : '-'}</title></g>`).join('')}</svg>`;
    // アクションプランの達成
    const pws = ws.filter((x) => x < w && promsOf(t.id, x).length);
    const ach = pws.map((x) => `<div class="ar2"><b>${md(x)}の週</b><span class="dots lg">${promsOf(t.id, x).map((p) => { const r = resOf(p); return `<i class="dot ${r ? r.v : 'none'}" title="${esc(p.what)}：${r ? EXEC[r.v] : '未入力'}"></i>`; }).join('')}</span></div>`).join('');
    return `<div class="pad trend"><div class="sh"><h2>推移<span>${md(ws[0])}の週から${ws.length}週</span></h2><div class="rseg sm" role="group" aria-label="期間">${rng}</div></div>
<div class="card"><h3>生産性</h3><p class="mut sm">${cap}</p>${svg1}${stdLeg}${why}</div>
<div class="two"><div class="card"><h3>週ごとの獲得件数</h3><p class="mut sm">${mos.length ? `週の目安（月間目標 ÷ 4）：${mos.map(([m, g]) => `${mLabel(m)} ${int(int(g) / 4)}件（目標${int(g)}件）`).join('、')}` : '月間目標が未入力のため、目安は出せません'}</p>${svg2}</div>
<div class="card"><h3>アクションプランの達成</h3>${MOB && !ach ? '' : '<p class="mut sm">黄緑は実行済、黄は一部実行、赤は未着手、灰色は未入力</p>'}${ach || '<p class="empty-note">この期間のアクションプランはありません。</p>'}</div></div><div class="two">${monthCal(t, w)}</div></div>`;
  }

  /* ---------- 基本情報 ---------- */
  function tabInfo(t, w) {
    const x = nums(t.id, w), j = judge(t.id, w), c = clsOf(t.id, w), pre = c.c === 'pre', mo = listMo(w), wt = j.c === 'wait' ? 'na' : 'red';
    const ed = (f) => (S.master.added[t.id] ? `master.added.${t.id}.${f}` : `master.edits.${t.id}.${f}`);
    if (!S.master.added[t.id] && S.master.edits[t.id] == null) S.master.edits[t.id] = {};
    ['name', 'dept', 'label', 'join', 'start', 'subId'].forEach((f) => { if (getP(ed(f)) === undefined) setP(ed(f), t[f] ?? ''); });
    const osel = (k, path) => `<div class="osel">${optSel(k, getP(path), `class="ps oselx" id="${pidOf(path)}" data-b="${esc(path)}" data-log="${OPTL[k]}" data-r="1" aria-label="${OPTL[k]}"`)}${k === 'dept' ? '<button type="button" class="lnk opbtn" data-a="boxOrg" data-k="dept">箱を管理</button></div>' : `<button type="button" class="lnk opbtn" data-a="optOpen" data-k="${k}" aria-expanded="${(S.ui.opo || {})[k] ? 'true' : 'false'}">${(S.ui.opo || {})[k] ? '選択肢の編集を閉じる' : '選択肢を編集'}</button></div>${(S.ui.opo || {})[k] ? optEd(k) : ''}`}`;
    const kv = (l, v, h) => `<div class="kv"><span class="k">${l}</span><div class="v">${v}${h ? `<small class="mut">${h}</small>` : ''}<em class="ing">入力中</em></div></div>`;
    const tk = `master.targets.${t.id}|${mo}`;
    if (getP(tk) === undefined) { const v0 = DS.ownTarget(t.id, mo); if (v0 != null) setP(tk, int(v0)); }
    const cmn = DS.commonTarget(mo);
    const per = S.master.pstd.per[t.id], as = autoStd(t.id, w);
    const cmp = (a, b, l1, l2, u) => (a == null || b == null ? `<b class="na">${a == null ? l1 + 'の記録なし' : l2 + 'が未算出'}</b>` : a >= b ? `<b class="grn">${l2} ${u(b)} 以上</b>` : `<b class="red">${l2} ${u(b)} 未満</b>`);
    const segs = [['', '自動判定に従う'], ['normal', '順調'], ['watch', '要注意'], ['focus', '重点']].map(([k, l]) => `<button type="button" data-a="setCls" data-tid="${t.id}" data-v="${k}"${(S.master.cls[t.id] || '') === k ? ' class="on" aria-pressed="true"' : ' aria-pressed="false"'}>${l}</button>`).join('');
    const log = (S.master.log[t.id] || []);
    return `<div class="info"><div class="il">
<section class="sec"><div class="sh"><h3>本人のこと</h3></div>
${kv('名前', ie(ed('name'), { label: '名前', log: '名前', r: 1 }))}${kv(OPTL.dept, osel('dept', ed('dept')), '左の一覧でまとめる箱です')}${kv(OPTL.label, osel('label', ed('label')), '箱とは別に、1人に1つ付けます')}${kv('入社日', ie(ed('join'), { type: 'date', label: '入社日', log: '入社日', r: 1 }), '年・月・日を選べます')}${kv('稼働開始日', ie(ed('start'), { type: 'date', label: '稼働開始日', log: '稼働開始日' }))}
${kv('サブ担当', ie(ed('subId'), { label: 'サブ担当', log: 'サブ担当' }))}</section>
<section class="sec"><div class="sh"><h3>目標と目標達成基準</h3></div><p class="mut sm">空いている値や欄を押すと、その場で書き換えられます。</p>
${kv(`${mLabel(mo)}の月間目標`, `${ie(tk, { int: 1, label: '月間目標', cls: 'n', ph: cmn != null ? `共通 ${int(cmn)}` : '-', log: `${mLabel(mo)}の月間目標`, r: 1 })}<span class="unit">件</span>`)}
${kv('月間目標の設定元', `<span>${num(getP(tk)) ? ((S.master.targetManual || {})[`${t.id}|${mo}`] ? '画面で入れた月間目標を使っています。空にすると、次の自動集計でMV日報の計画に戻ります' : ((S.master.mvSync || {}).targets || {})[`${t.id}|${mo}`] === getP(tk) ? 'MV日報の計画を使っています。書き換えると、入れた値を優先します' : 'この人の月間目標を使っています。空にすると全員共通の値を使います') : cmn != null ? `全員共通の月間目標（${int(cmn)}件）を使っています` : '未入力です。MV日報の計画から自動で入ります。ここか月間目標の画面でも入れられます'}</span>`)}
${kv('生産性の目標達成基準', `<b>${as == null ? '未算出' : as.toFixed(2)}</b><small class="mut">${as == null ? '月間目標と予定稼働日数（月間）がそろうと自動で計算します' : `月間目標 ${x.tg}件 ÷ 予定稼働日数 ${x.planned}日。目標を達成するのに必要な1日あたりの獲得件数です`}${num(per) ? '。今はこの人だけの目標達成基準を使っています' : ''}</small>`)}
${kv('この人だけの目標達成基準', `${ie(`master.pstd.per.${t.id}`, { num: 1, label: 'この人だけの目標達成基準', cls: 'n', ph: '未設定', log: 'この人だけの目標達成基準', r: 1 })}`, '入れると、自動計算の目標達成基準より優先されます')}</section>
<section class="sec"><div class="sh"><h3>区分</h3></div>
${kv('自動判定', pre ? badge('pre') : `${badge(j.c)}<small class="mut">${esc(j.why.join('、') || '生産性・着地予測ともに目標を満たしています')}</small>`)}
${kv('手動で決める区分', `<div class="rseg" role="group" aria-label="手動で決める区分">${segs}</div>`)}
${kv('今の表示', `${badge(c.c)}<small class="mut">${pre ? '稼働開始日になると判定を始めます' : c.manual ? '手動で決めているので、自動判定より優先しています' : '手動で決めていないので、自動判定をそのまま表示しています'}</small>`)}</section>
</div><aside class="ir"><h3>区分の決まり方</h3><div class="rule">
${pre ? '<div class="rl2"><span>生産性</span><b class="na">稼働前</b></div><div class="rl2"><span>着地予測</span><b class="na">稼働前</b></div>' : `<div class="rl2"><span>生産性 ${x.prod == null ? '-' : x.prod.toFixed(2)}</span>${cmp(x.prod, x.std, '生産性', `${ofMo(mo)}目標達成基準`, (v) => v.toFixed(2))}</div>
<div class="rl2"><span>着地予測 ${x.fc == null ? '未算出' : x.fc + '件'}</span>${x.tg == null ? '<b class="red">月間目標が未入力</b>' : x.fc == null ? `<b class="${wt}">着地予測が未算出</b>` : cmp(x.fc, x.tg, '着地予測', '月間目標', (v) => v + '件')}</div>`}
<div class="rl2 j"><span>自動判定</span>${badge(pre ? 'pre' : j.c)}</div></div>
<p class="sm">生産性が目標達成基準以上で、着地予測が月間目標以上のときだけ「順調」になります。どちらか一方でも下回るか、値が入っていないと「要注意」です。重点は手動で選びます。</p>
<h3>変更の記録</h3>${log.length ? `<ul class="log">${log.slice(0, 8).map((l) => `<li><span>${l.ts ? fmtTs(l.ts) : md(l.at)}</span>${esc(l.text)}</li>`).join('')}</ul>` : '<p class="mut sm">変更の記録はまだありません。</p>'}
<p class="mut sm">${lastSaved(t)}</p></aside></div>`;
  }

  /* ---------- 管理終了 ---------- */
  const REASON = { indep: '独り立ち', transfer: '異動', quit: '退職', other: 'その他' };
  const RDESC = { indep: '目標を自分で追える', transfer: '担当や部署が変わる', quit: '会社を離れる', other: 'メモに理由を書く' };
  function handDefault(t, w) {
    const all = Object.values(S.prom).filter((p) => p.tid === t.id && p.wk < w).reverse();
    const good = all.find((p) => (resOf(p) || {}).v === 'done');
    const sup = Object.values(S.prom).filter((p) => p.tid === t.id && p.who && p.who !== 'self').pop();
    const x = nums(t.id, w, monthOf(w)); // 引き継ぎに残す直近の数字
    return {
      st: good ? `「${good.what}」ができている` : '',
      rm: (rec(t.id, w).pre || {}).gap || '',
      su: sup ? sup.what : '',
      nu: `生産性 ${x.prod == null ? '-' : x.prod.toFixed(2)}、着地予測 ${x.fc == null ? '未算出' : x.fc + '件'}（目標 ${x.tg == null ? '-' : x.tg + '件'}）`,
    };
  }
  function tabEnd(t, w) {
    const e = endOf(t.id);
    if (e) {
      return `<div class="endv"><div class="el"><section class="sec"><div class="sh"><h3>管理終了の記録</h3></div>
<div class="kv"><span class="k">理由</span><div class="v">${esc(REASON[e.reason] || 'その他')}</div></div><div class="kv"><span class="k">稼働開始日</span><div class="v">${ymd(e.start) || '-'}</div></div><div class="kv"><span class="k">管理終了日</span><div class="v">${ymd(e.end)}</div></div>
<div class="kv"><span class="k">終了メモ</span><div class="v">${esc(e.memo || e.summary || '') || '<span class="mut">なし</span>'}</div></div>
<div class="kv"><span class="k">終了時の結果</span><div class="v">${esc(e.final || '') || '<span class="mut">なし</span>'}</div></div></section>
<section class="sec"><div class="sh"><h3>引き継ぎ</h3></div><div class="hand">${[['強み', e.strengths], ['残っている課題', e.remaining], ['続けたい支援', e.support], ['直近の数字', e.final]].map(([k, v]) => `<div><span>${k}</span><p>${esc(v || '') || '<span class="mut">なし</span>'}</p></div>`).join('')}</div></section></div>
<aside class="er"><h3>管理に戻すとき</h3><p class="sm">「管理に戻す」を押すと、記録はそのままで左の人物リストに戻ります。</p><button type="button" class="btn sec" data-a="restore" data-tid="${t.id}">管理に戻す</button></aside></div>`;
    }
    const d = (S.ui.end[t.id] = Object.assign({ reason: '', end: '', memo: '' }, S.ui.end[t.id] || {}));
    if (!d.reason) d.end = ''; // 理由を選ぶまで日付は持たない（以前の下書きに残っている今日の日付も使わない）
    const hd = handDefault(t, w);
    ['st', 'rm', 'su', 'nu'].forEach((k) => { if (d[k] == null) d[k] = hd[k]; });
    const P = `ui.end.${t.id}`;
    return `<div class="endv"><div class="el">
<section class="sec"><div class="sh"><h3>管理を終了する理由</h3></div><p class="mut sm">一つ選んでください。もう一度押すと外れます。</p><div class="rc" id="reasons" role="radiogroup" aria-label="管理を終了する理由">${Object.entries(REASON).map(([k, l]) => `<button type="button" role="radio" aria-checked="${d.reason === k}" class="rcd${d.reason === k ? ' on' : ''}" data-a="reason" data-tid="${t.id}" data-v="${k}"><b>${l}</b><small>${RDESC[k]}</small></button>`).join('')}</div></section>
<section class="sec"><div class="sh"><h3>終了の内容</h3></div><div class="kv"><span class="k">稼働開始日</span><div class="v">${ymd(t.start) || '-'}</div></div>${d.reason ? `<div class="kv"><span class="k">管理を終える日</span><div class="v">${ie(`${P}.end`, { type: 'date', label: '管理を終える日', cls: 'boxed', max: TODAY })}<small class="mut endn">この日から新人の一覧から外れます</small></div></div>` : ''}</section>
<section class="sec"><div class="sh"><h3>終了メモ</h3></div><textarea class="memo" maxlength="${LIM.text}" id="${pidOf(P + '.memo')}" data-b="${P}.memo" rows="2" placeholder="空いている欄を押して、終了の理由や様子を書く" aria-label="終了メモ">${esc(d.memo)}</textarea></section>
<section class="sec"><div class="sh"><h3>引き継ぎの下書き</h3></div><p class="mut sm">この箱の記録から下書きを作っています。押すとその場で直せます。</p>
<div class="hand">${[['強み', 'st'], ['残っている課題', 'rm'], ['続けたい支援', 'su'], ['直近の数字', 'nu']].map(([l, k]) => `<div><span>${l}</span>${ce(`${P}.${k}`, '空いている欄を押して書く', { cls: 'hv', label: l })}</div>`).join('')}</div></section>
</div><aside class="er"><h3>終了したあとの扱い</h3><p class="qt">月間レビュー、推移、メモはこの箱に残ります。管理終了の一覧からいつでも見られます。</p>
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
    const r = rsnOf(e), u = (v, s) => (v == null ? '<span class="mut">-</span>' : `<b>${v}</b>${s}`);
    const cell = (l, v, sub, c) => `<div class="ec ${c || ''}" role="cell"><span class="ecl" aria-hidden="true">${l}</span><span class="ecv">${v}</span>${sub ? `<small>${sub}</small>` : ''}</div>`;
    const miss = (k) => (x[k] != null && x.lack[k] ? `${x.lack[k]}か月 記録なし` : '');
    const tip = x.mos.map((mo) => { const o = x.M[mo], f = (v, s) => (v == null ? '-' : v + s); return `${mo.replace('-', '/')}　目標 ${f(o.tg, '件')}　実績 ${f(o.act, '件')}　稼働 ${f(o.days, '日')}`; }).join('\n');
    return `<div class="er2" role="row" data-tid="${t.id}"><div class="ec e-nm" role="cell"><b>${esc(t.name)}</b></div>
<div class="ec e-rs" role="cell"><span class="rpill ${r}">${REASON[r]}</span></div>
${cell('稼働開始', ymd(e.start || t.start) || '<span class="mut">-</span>')}${cell('管理終了', ymd(e.end) || '<span class="mut">-</span>')}
${cell('累計目標', u(x.tg, '件'), miss('tg'), 'ecn e-tg')}${cell('累計実績', u(x.act, '件'), miss('act'), 'ecn e-act')}
${cell('累計生産性', x.prod == null ? '<span class="mut">未算出</span>' : `<b>${x.prod.toFixed(2)}</b>`, `稼働 ${x.days == null ? '-' : x.days + '日'}${miss('days') ? `<br>${miss('days')}` : ''}`, 'ecn e-pr')}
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
    return `<section class="box page"><header class="ph2"><h1>管理終了</h1><p class="mut sm">管理を終了した人の箱です。開くと、月間レビュー・推移・メモをそのまま見られます。「管理に戻す」で人物リストに戻せます。</p></header>
<div class="ekpi" aria-label="管理終了の集計">${kpi('all', '管理終了 合計', n, '名')}${kpi('indep', '独り立ち', cnt('indep'), '名')}${kpi('transfer', '異動', cnt('transfer'), '名')}${kpi('quit', '退職', cnt('quit'), '名')}${kpi('rate', '独り立ち率', n ? Math.round((cnt('indep') / n) * 100) : null, n ? '%' : '未算出')}${kpi('sum', '累計獲得件数', total, total == null ? '-' : '件', total != null && acts.length < n ? `記録なし ${n - acts.length}名を除く` : '')}</div>
<div class="etabs" role="tablist" aria-label="理由で絞り込む">${tabs}</div>
<div class="elist" id="elist" role="tabpanel" aria-labelledby="etab_${endTab}">${body}</div></section>`;
  }
  /** 予定稼働日数（月間）が未入力か。月が変わった直後は、MV日報の稼働日数と残りの日数で分かっていれば未入力に数えない */
  const planNeed = (t, w) => { const mo = listMo(w); return plOf(t.id, w, mo) == null; };
  function viewTargets() {
    const w = S.ui.week, mo = listMo(w), pw = moWeek(w, mo);
    const ts = activeAt(w), cmn = DS.commonTarget(mo);
    if (getP(`master.tgdef.${mo}`) === undefined && cmn != null) setP(`master.tgdef.${mo}`, int(cmn)); // 前の月の共通値を引き継いで見せる
    return `<section class="box page"><header class="ph2"><h1>月間目標と目標達成基準<span>${mLabel(mo)}</span></h1><p class="mut sm">入れた値はその場で保存されます。区分の自動判定にすぐ反映されます。目標達成基準＝その月の月間目標 ÷ 予定稼働日数（目標を達成するのに必要な1日あたりの獲得件数）</p></header>
<div class="pad"><div class="kv wide"><span class="k">${mLabel(mo)}の月間目標（全員共通）</span><div class="v">${ie(`master.tgdef.${mo}`, { int: 1, label: '月間目標（全員共通）', cls: 'n boxed', ph: '-', r: 1 })}<span class="unit">件</span><small class="mut">この人の月間目標が空の人は、この値を使います</small></div></div>
<div class="tl"><div class="th"><span>名前</span><span>${mLabel(mo)}の月間目標</span><span>予定稼働日数<br>（月間）</span><span>目標達成基準<br>（自動）</span><span>この人だけの<br>目標達成基準</span><span>着地予測</span><span>今の区分</span></div>
${ts.length ? '' : '<p class="empty-note">まだ新人が登録されていません。</p>'}${ts.map((t) => { const tk = `master.targets.${t.id}|${mo}`; if (getP(tk) === undefined) { const v0 = DS.ownTarget(t.id, mo); if (v0 != null) setP(tk, int(v0)); } const x = nums(t.id, pw), mt = pw === w ? null : moTot(t, mo), pv = planOf(metP(t.id, pw)), pa = plAuto(t.id, w), as = autoStd(t.id, w), np = planNeed(t, w), fc = x.fc == null && mt && num(mt.fc) ? int(mt.fc) : x.fc; return `<div class="tr2${np ? ' need' : ''}"><a href="${hp(t.id, 'info')}">${esc(t.name)}</a><span data-l="月間目標">${ie(tk, { int: 1, label: `${t.name}の月間目標`, cls: 'n boxed tg' + (x.tg == null ? ' need' : ''), ph: cmn != null ? `共通 ${int(cmn)}` : '-', r: 1 })}<span class="unit">件</span></span><span data-l="予定稼働日数"><input class="ie boxed n pld" type="text" inputmode="numeric" autocomplete="off" data-num="planned" data-tid="${t.id}" data-w="${pw}" data-t="int" value="${pv == null ? '' : pv}" placeholder="${pa == null ? '-' : '自動' + pa}"${pa == null ? '' : ` title="${MV.nippo.AUTOT}"`} aria-label="${esc(t.name)}の予定稼働日数（月間）"${np ? ` aria-describedby="pn_${t.id}"` : ''}><span class="unit">日</span></span><span data-l="目標達成基準（自動）" class="ast">${as == null ? '未算出' : as.toFixed(2)}</span><span data-l="この人だけの目標達成基準">${ie(`master.pstd.per.${t.id}`, { num: 1, label: `${t.name}だけの目標達成基準`, cls: 'n boxed', ph: '未設定', r: 1 })}</span><span data-l="着地予測">${fc == null ? '未算出' : fc + '件'}</span><span>${badge(clsOf(t.id, w).c)}</span>${np ? `<p class="pneed" id="pn_${t.id}">予定稼働日数が未入力です（目標達成基準・着地予測は未算出）</p>` : ''}</div>`; }).join('')}</div>
<div class="opsec"><h2 class="oph">所属の箱・区分ラベルの選択肢</h2><p class="mut sm">人を追加と基本情報で選ぶ選択肢です。追加と削除ができ、全員で共通です。</p><div class="opgrid">${optEd('dept')}${optEd('label')}</div></div></div></section>`;
  }

  /* ---------- 組織と計画：本社、課、グループ、氏名の階層 ----------
   * 共有データの master.org に持つ。以前からある左の一覧の箱（所属の箱・主担当）とは別で、どちらも互いに書き換えない。
   *   nodes[id] = { id, kind: 'hq'|'dept'|'group', parent, name, ord, lead: 新人の番号, m: { 'YYYY-MM': { plan: 計画件数, rate: 計画比率, hc: 予定人数 } } }。計画件数は参考で、目標や達成率の計算には使わない
   *   mem[新人の番号] = 所属する課かグループの id
   *   edu[リーダーの番号] = true：目標なし（教育担当）。人数・計画・実績・達成率・着地見込みに入れず、獲得は内訳に参考として出すだけ
   * リーダーは課とグループに1人ずつ。面談・アクションプラン・週報の対象にせず、選ぶとチーム一覧（viewTeam）を開く。それまでの記録は消さない
   * 個人の目標は「月間目標と目標達成基準」と同じ master.targets、働き手の区分は区分ラベルを使う。実績はMV日報の獲得件数 */
  const ORGK = { hq: '本社', dept: '課', group: 'グループ' }, ORGUP = { dept: 'hq', group: 'dept' }, ORGDN = { hq: 'dept', dept: 'group' };
  let OMO = '', OMD = ''; // 月の切り替えで選んだ月と、選んだときの今月。月が変わったら今月に戻す
  const orgOf = () => (isObj(S.master.org) ? S.master.org : { nodes: {}, mem: {} });
  const orgW = () => { if (!isObj(S.master.org)) S.master.org = {}; const o = S.master.org; ['nodes', 'mem'].forEach((k) => { if (!isObj(o[k])) o[k] = {}; }); return o; };
  const orgNode = (id) => (Object.hasOwn(orgOf().nodes, id) ? orgOf().nodes[id] : null);
  /** 組織での役割：'lead' リーダー、'edu' 目標なし（教育担当）のリーダー、'' メンバーか未所属 */
  function orgRole(tid) {
    const o = orgOf(), n = Object.hasOwn(o.mem, tid) ? orgNode(o.mem[tid]) : null;
    return !n || n.lead !== tid ? '' : isObj(o.edu) && o.edu[tid] === true ? 'edu' : 'lead';
  }
  function orgSetRole(tid, role) {
    const o = orgW(), n = o.nodes[o.mem[tid]]; if (!n) return;
    if (role) { if (n.lead && n.lead !== tid && isObj(o.edu)) delete o.edu[n.lead]; n.lead = tid; } else if (n.lead === tid) delete n.lead;
    if (role === 'edu') (o.edu = isObj(o.edu) ? o.edu : {})[tid] = true; else if (isObj(o.edu)) delete o.edu[tid];
  }
  const orgRoleSel = (cur) => orgSel('role', '役割', [['', 'メンバー'], ['lead', 'リーダー'], ['edu', 'リーダー（目標なし・教育担当）']], cur);
  const ldTag = (role) => `<span class="tag ldr">リーダー</span>${role === 'edu' ? '<span class="mut sm">教育担当</span>' : ''}`;
  const orgSort = (l) => l.sort((a, b) => (a.ord || 0) - (b.ord || 0) || (a.id < b.id ? -1 : 1));
  const orgKids = (id) => orgSort(Object.values(orgOf().nodes).filter((n) => n.parent === id));
  const orgRoots = () => orgSort(Object.values(orgOf().nodes).filter((n) => !n.parent)).sort((a, b) => (a.kind === 'hq' ? 0 : 1) - (b.kind === 'hq' ? 0 : 1));
  /** その箱に直接いる人。リーダーが先頭。管理終了の人は、その月の実績があるときだけ残す */
  function orgMem(n, mo) {
    const l = DS.trainees().filter((t) => orgOf().mem[t.id] === n.id && (!endOf(t.id) || mvOf(t.id, mo)));
    return l.filter((t) => t.id === n.lead).concat(l.filter((t) => t.id !== n.lead));
  }
  /** リーダーを組織の並び順に */
  const orgLeads = () => { const out = [], go = (n) => { const t = n.lead && DS.trainee(n.lead); if (t && !endOf(t.id)) out.push(t); orgKids(n.id).forEach(go); }; orgRoots().forEach(go); return out; };
  const orgPath = (n) => { const a = []; for (let x = n; x; x = orgNode(x.parent)) a.unshift(x.name); return a.join(' '); };
  const orgMoOk = (mo) => mo >= add(TODAY.slice(0, 7) + '-01', -1).slice(0, 7) || Object.keys(S.master.mv || {}).some((k) => k.slice(-7) <= mo);
  const orgMo = () => (OMO && OMD === TODAY.slice(0, 7) ? OMO : TODAY.slice(0, 7));
  const orgStep = (mo, d) => (d > 0 ? add(mo + '-01', 31) : add(mo + '-01', -1)).slice(0, 7);
  const orgPl = (n, mo) => (isObj(n.m) && isObj(n.m[mo]) ? n.m[mo] : {});
  /** その月の計画がどの箱にも無いときに当てはめる月：前の月で一番近い月、無ければあとの月で一番近い月 */
  function orgEff(mo) {
    const ms = [...new Set(Object.values(orgOf().nodes).flatMap((n) => Object.keys(isObj(n.m) ? n.m : {}).filter((k) => Object.keys(n.m[k]).length)))].sort();
    return ms.includes(mo) || !ms.length ? mo : ms.filter((k) => k < mo).pop() || ms[0];
  }
  const orgNote = () => { const e = orgEff(orgMo()); return e === orgMo() ? '' : `<small class="mut ofn">${mLabel(e)}の組織で表示中</small>`; };
  /** 人数。目標なし（教育担当）を除いた数で、除いた人がいればその数を添える */
  const orgCnt = (g) => `${g.live}名${g.edu ? `<small class="mut edx">（教育担当${g.edu}名を除く）</small>` : ''}`;
  /** 月末の着地見込み：MV日報の合算予実。無ければ、集計日までの1日あたりの獲得を月末まで延ばす。終わった月は実績そのもの */
  function orgFc(o, mo) {
    if (!num(o.wins) || mo < TODAY.slice(0, 7)) return num(o.wins) ? o.wins : null;
    if (num(o.fc)) return int(o.fc);
    const d = String(o.asOf || '').slice(0, 7) === mo ? +o.asOf.slice(8, 10) : 0, last = +add(add(mo + '-01', 31).slice(0, 7) + '-01', -1).slice(8, 10);
    return d ? Math.round((o.wins / d) * last) : o.wins;
  }
  /** 箱の目標に足す1人分。目標なし（教育担当）、稼働開始日がまだ先の人、管理終了の人は足さない */
  const orgTg = (x) => (x.role === 'edu' || endOf(x.t.id) || (okDay(x.t.start) && x.t.start > TODAY) || !num(x.tg) ? null : int(x.tg));
  /**
   * その箱の下にいる全員と合計。目標なし（教育担当）のリーダーは、人数・実績・着地見込みに入れない
   * 目標（plan）は、どの箱もその月の個人目標の合計（メンバーとリーダー本人）。課と本社は下の箱の合計と同じになる。だれにも目標が無ければ null。箱に入れた計画件数は ref（参考）
   */
  function orgSum(n, mo, direct) {
    const ps = [];
    const go = (x) => { if (x.kind !== 'hq') orgMem(x, mo).forEach((t) => { if (preOf(t)) { ps.push({ t, n: x, role: '', name: t.name, wins: null, fc: null, tg: null, pre: true }); return; } const o = moTot(t, mo); ps.push({ t, n: x, role: orgRole(t.id), name: t.name, wins: num(o.wins) ? o.wins : null, fc: orgFc(o, mo), tg: DS.target(t.id, mo) }); }); if (!direct) orgKids(x.id).forEach(go); };
    go(n);
    const on = ps.filter((x) => x.role !== 'edu' && !x.pre), sum = (k) => { const v = on.map((x) => x[k]).filter(num); return v.length ? v.reduce((a, b) => a + b, 0) : null; };
    const tgs = ps.map(orgTg).filter(num), wins = sum('wins'), plan = tgs.length ? tgs.reduce((a, b) => a + b, 0) : null, ref = direct ? null : orgPl(n, orgEff(mo)).plan, br = orgBar(ps);
    return { ps, wins, fc: sum('fc'), plan, ref: num(ref) ? ref : null, live: on.filter((x) => !endOf(x.t.id)).length, edu: ps.filter((x) => x.role === 'edu' && !endOf(x.t.id)).length, br, ideal: br.share > 0.5 && plan > 0 && wins >= plan };
  }
  /**
   * 獲得の内訳：左からメンバー（多い順）、右端にリーダー。黄緑の長さがそのままメンバー比率になる
   * メンバーの獲得が半分を超え、目標にも届いているときだけ、箱の左端と数字を黄緑で強める
   */
  const orgPct = (a, b) => ((a / b) * 100).toFixed(2) + '%';
  function orgBar(ps) {
    const xs = ps.filter((x) => num(x.wins) && x.wins > 0), sum = (l) => l.reduce((a, x) => a + x.wins, 0), by = (r) => xs.filter((x) => x.role === r).sort((a, b) => b.wins - a.wins);
    const mem = by(''), all = mem.concat(by('lead')), tot = sum(all), share = tot ? sum(mem) / tot : null, c = new Map(mem.map((x, i) => [x, 'c' + (i % 3)])), cls = (x) => c.get(x) || 'l';
    const li = all.map((x) => `<li class="${cls(x)}"><i></i>${esc(x.name)} ${x.wins}件 <b>${orgPct(x.wins, tot)}</b></li>`).concat(by('edu').map((x) => `<li class="e"><i></i>${esc(x.name)} ${x.wins}件 参考</li>`)), MAX = 8;
    if (!li.length) return { html: '', share };
    return { share, html: `<div class="obr">${tot ? `<div class="obw"><div class="obs" role="img" aria-label="獲得の内訳 ${esc(all.map((x) => `${x.name} ${x.wins}件`).join('、'))}">${all.map((x) => `<i class="${cls(x)}" style="flex-grow:${x.wins}" data-tip="${esc(x.name)} ${x.wins}件 ${orgPct(x.wins, tot)}"><em><span>${Math.round((x.wins / tot) * 100)}%</span></em><em><span>${esc(x.name)} ${x.wins}件 ${Math.round((x.wins / tot) * 100)}%</span></em></i>`).join('')}</div><span class="obm${share > 0.5 ? ' g' : ''}">メンバー比率 <b>${(share * 100).toFixed(2)}%</b></span></div>` : ''}<ul class="obl">${li.slice(0, MAX).join('')}</ul>${li.length > MAX ? `<details class="obd"><summary>ほか${li.length - MAX}名</summary><ul class="obl">${li.slice(MAX).join('')}</ul></details>` : ''}</div>` };
  }
  /** 達成率：目標に対する実績の割合。目標が無いか0のときは出さない */
  const orgPg = (a, b) => (num(a) && num(b) && b > 0 ? `<b class="${a >= b ? 'grn' : ''}">${orgPct(a, b)}</b><i class="opb" aria-hidden="true"><i style="width:${Math.min(100, (a / b) * 100).toFixed(1)}%"></i></i>` : '-');
  const orgN = (v, u) => (num(v) ? int(v).toLocaleString('ja-JP') + u : '-');
  const orgFcV = (fc, plan) => (num(fc) && num(plan) && fc < plan ? `<span class="red">${orgN(fc, '件')}</span>` : orgN(fc, '件'));
  const orgCell = (l, x) => `<span data-l="${l}">${x}</span>`;
  const orgMoSw = () => { const mo = orgMo(), b = (d, off, l) => `<button type="button" class="ib" data-a="orgMo" data-d="${d}"${off ? ' disabled' : ''} aria-label="${l}">${CHEV(d)}</button>`; return `<div class="wsw omo">${b(-1, !orgMoOk(orgStep(mo, -1)), '前の月')}<b>${+mo.slice(0, 4)}年${mLabel(mo)}</b>${b(1, mo >= add(TODAY, 300).slice(0, 7), '次の月')}</div>`; };
  /** 箱の開閉。本社は開いて、課とグループは閉じて始まる */
  const orgOn = (n) => { const v = (S.ui.orgOpen || {})[n.id]; return v == null ? n.kind === 'hq' : !!v; };
  const orgShow = (id) => { for (let x = orgNode(id); x; x = orgNode(x.parent)) (S.ui.orgOpen = S.ui.orgOpen || {})[x.id] = 1; };
  /** 内訳の棒を、実績が0や未取得のときも枠と0%で出す（閲覧の画面で使う）。legend が無いときは棒とメンバー比率だけ */
  function orgBar0(g, legend) {
    const some = g.ps.some((x) => x.role !== 'edu' && x.wins > 0);
    if (some && legend) return g.br.html;
    if (some) return g.br.html.replace(/<ul class="obl">[\s\S]*$/, '</div>');
    const li = g.ps.filter((x) => x.role !== 'edu' && !x.pre).sort((a, b) => (a.role ? 1 : 0) - (b.role ? 1 : 0)).map((x) => `<li class="${x.role ? 'l' : 'c0'}"><i></i>${esc(x.name)} ${orgN(x.wins, '件')} <b>0.00%</b></li>`).concat(g.ps.filter((x) => x.role === 'edu').map((x) => `<li class="e"><i></i>${esc(x.name)} ${orgN(x.wins, '件')} 参考</li>`));
    return `<div class="obr"><div class="obw"><div class="obs" role="img" aria-label="獲得の内訳"></div><span class="obm">メンバー比率 <b>0.00%</b></span></div>${legend && li.length ? `<ul class="obl">${li.join('')}</ul>` : ''}</div>`;
  }
  /** その箱のチーム一覧。リーダーがいればリーダーの画面、いなければ箱の画面を開く */
  const orgHref = (n) => { const t = n.lead && DS.trainee(n.lead); return t && !endOf(t.id) ? hp(t.id, 'now') : '#team/' + n.id; };
  const orgKv = (g, tm) => { const kv = (l, v) => `<div><span>${l}</span><b>${v}</b></div>`; return `<div class="tkv">${kv('目標', orgN(g.plan, '件'))}${kv(tm ? '現状' : '実績', orgN(g.wins, '件'))}${kv('達成率', num(g.wins) && g.plan > 0 ? `<span class="${g.wins >= g.plan ? 'grn' : ''}">${orgPct(g.wins, g.plan)}</span>` : '-')}${kv('着地見込み', orgFcV(g.fc, g.plan))}</div>`; };
  /** チーム一覧：全員が見る画面。本社のまとめ、課の箱、課を押すとグループの箱、グループを押すとそのチームの画面 */
  let BDOPEN = '';
  function viewBoard() {
    const mo = orgMo(), rs = orgRoots(), hqs = rs.filter((n) => n.kind === 'hq'), ds = hqs.flatMap((n) => orgKids(n.id)).concat(rs.filter((n) => n.kind !== 'hq'));
    const face = (n, g, nm) => { const t = n.lead && DS.trainee(n.lead); return `<span class="bdh"><b>${esc(nm || n.name)}</b><span class="bdn">${orgCnt(g)}</span></span>${t && !endOf(t.id) ? `<span class="bdl">${ldTag(orgRole(t.id))} ${esc(t.name)}</span>` : ''}${orgKv(g)}${orgBar0(g)}`; };
    const card = (n, g, nm) => `<a class="bdc${g.ideal ? ' ideal' : ''}" href="${orgHref(n)}" data-node="${n.id}">${face(n, g, nm)}</a>`;
    const dept = (n) => {
      const ks = orgKids(n.id), g = orgSum(n, mo); if (!ks.length) return card(n, g);
      const on = BDOPEN === n.id;
      return `<button type="button" class="bdc${g.ideal ? ' ideal' : ''}${on ? ' on' : ''}" data-a="bdOpen" data-id="${n.id}" data-node="${n.id}" aria-expanded="${on}">${face(n, g)}</button>${on ? `<section class="bds" aria-label="${esc(n.name)}のグループ"><div class="bdg">${orgMem(n, mo).length ? card(n, orgSum(n, mo, 1), '課の直下') : ''}${ks.map((k) => card(k, orgSum(k, mo))).join('')}</div></section>` : ''}`;
    };
    return `<section class="box page" id="boardp"><header class="ph2 oph2"><h1>チーム一覧</h1>${orgMoSw()}${orgNote()}</header><div class="pad">${rs.length ? `${hqs.map((n) => { const g = orgSum(n, mo); return `<section class="tgr${g.ideal ? ' ideal' : ''}" data-node="${n.id}"><h2>${esc(n.name)}<span>${orgCnt(g)}</span></h2>${orgKv(g)}${orgBar0(g)}</section>`; }).join('')}<div class="bdg">${ds.map(dept).join('')}</div>` : '<p class="empty-note">まだ組織が登録されていません。</p>'}</div></section>`;
  }
  function viewOrg() {
    const mo = orgMo(), em = orgEff(mo), own = !!SES.owner, b = (a, l, d = '', c = 'lnk') => `<button type="button" class="${c}" data-a="${a}"${d}>${l}</button>`;
    const inp = (n, f, u, l, t) => { const v = orgPl(n, mo)[f], v0 = orgPl(n, em)[f]; return `<input class="ie boxed n" type="text" inputmode="${t === 'num' ? 'decimal' : 'numeric'}" autocomplete="off" data-org="${n.id}" data-f="${f}" data-t="${t}" value="${num(v) ? v : ''}" placeholder="${num(v0) ? v0 : '-'}" aria-label="${esc(orgPath(n))}の${l}"><span class="unit">${u}</span>`; };
    const person = (x) => {
      const t = x.t, tk = `master.targets.${t.id}|${mo}`, cmn = DS.commonTarget(mo), e = endOf(t.id), edu = x.role === 'edu';
      if (own && !edu && getP(tk) === undefined) { const v0 = DS.ownTarget(t.id, mo); if (v0 != null) setP(tk, int(v0)); }
      return `<li class="opr om" data-tid="${t.id}"><div class="opn"><a href="${hp(t.id, 'now')}">${esc(t.name)}</a>${x.role ? ldTag(x.role) : lblTag(t)}${e ? '<span class="mut sm">管理終了</span>' : own && mvMissed(t.id) ? '<span class="red sm">MV日報に一致する氏名なし</span>' : ''}${own ? b('orgPer', '編集', ` data-tid="${t.id}" aria-label="${esc(t.name)}の所属を編集"`) : ''}</div>${orgCell('個人目標', edu ? '-' : own && !e ? ie(tk, { int: 1, label: `${t.name}の${mLabel(mo)}の個人目標`, cls: 'n boxed', ph: cmn != null ? `共通 ${int(cmn)}` : '-', r: 1 }) + '<span class="unit">件</span>' : orgN(x.tg, '件'))}<span class="x"></span><span class="x"></span>${orgCell('実績', orgN(x.wins, '件'))}${orgCell('達成率', edu ? '-' : orgPg(x.wins, x.tg))}${orgCell('着地見込み', edu ? '-' : orgFcV(x.fc, x.tg))}</li>`;
    };
    const node = (n) => {
      const g = orgSum(n, mo), p = orgPl(n, em), on = orgOn(n), d = ` data-id="${n.id}"`, ks = orgKids(n.id), here = g.ps.filter((x) => x.n.id === n.id);
      const acts = own ? `<span class="opa">${ORGDN[n.kind] ? b('orgAdd', ORGK[ORGDN[n.kind]] + 'を追加', `${d} data-kind="${ORGDN[n.kind]}"`) : ''}${n.kind !== 'hq' ? b('orgMemAdd', 'メンバーを追加', d) : ''}${b('orgEdit', '編集', `${d} aria-label="${esc(n.name)}を編集"`)}</span>` : '';
      // 課を開いたときは、下のグループの達成率を横に並べる
      const cmp = on && n.kind === 'dept' && ks.length ? `<li class="ocp" aria-label="グループの達成率">${ks.map((k) => { const y = orgSum(k, mo); return `<div><span>${esc(k.name)}</span>${orgPg(y.wins, y.plan)}</div>`; }).join('')}</li>` : '';
      return `<li class="opn-${n.kind}${g.ideal ? ' ideal' : ''}" data-node="${n.id}"><div class="opr ob"><div class="opn"><button type="button" class="ogt" data-a="orgFold"${d} aria-expanded="${on}"${here.length || ks.length ? '' : ' disabled'}>${CHEV(1)}<b>${esc(n.name)}</b></button>${acts}</div>${orgCell('目標', `<span class="otv"><b class="otg">${orgN(g.plan, '件')}</b></span>${own ? `<span class="orp"><small class="mut orf">計画（参考）</small>${inp(n, 'plan', '件', '計画件数（参考）', 'int')}</span>` : num(g.ref) ? `<span class="orp"><small class="mut orf">計画（参考）</small><small class="mut orf">${orgN(g.ref, '件')}</small></span>` : ''}`)}${orgCell('計画比率', own ? inp(n, 'rate', '%', '計画比率', 'num') : num(p.rate) ? p.rate + '%' : '-')}${orgCell('人数', `<span class="opc">${g.live}名</span>${own ? `<small class="mut">予定</small>${inp(n, 'hc', '名', '予定人数', 'int')}` : num(p.hc) ? `<small class="mut">予定${int(p.hc)}名</small>` : ''}${g.edu ? `<small class="mut edx">（教育担当${g.edu}名を除く）</small>` : ''}`)}${orgCell('実績', orgN(g.wins, '件'))}${orgCell('達成率', orgPg(g.wins, g.plan))}${orgCell('着地見込み', orgFcV(g.fc, g.plan))}${g.br.html}</div>${on && (here.length || ks.length) ? `<ul>${cmp}${here.map(person).join('')}${ks.map(node).join('')}</ul>` : ''}</li>`;
    };
    const rs = orgRoots();
    return `<section class="box page" id="orgp"><header class="ph2 oph2"><h1>組織と計画</h1>${orgMoSw()}${orgNote()}${own ? b('orgAdd', '本社を追加', ' data-kind="hq"', 'btn sec sm') : ''}</header>
<div class="pad tl">${rs.length ? `<div class="opr oh" aria-hidden="true"><span>名前</span><span>目標</span><span>計画比率</span><span>人数</span><span>実績</span><span>達成率</span><span>着地見込み</span></div><ul class="orgt">${rs.map(node).join('')}</ul>` : '<p class="empty-note">まだ組織が登録されていません。</p>'}</div></section>`;
  }
  /* ---------- リーダー教育分析（管理者だけ。集計と表示、保管は js/leader-analysis.js） ---------- */
  /** 部下：リーダーのいる箱の人と、リーダーのいない下の箱の人 */
  const leadHas = (n) => !!(n.lead && DS.trainee(n.lead) && !endOf(n.lead) && orgOf().mem[n.lead] === n.id);
  function leadMems(n) {
    const out = [], go = (x) => { DS.trainees().forEach((t) => { if (orgOf().mem[t.id] === x.id && !orgRole(t.id) && !endOf(t.id)) out.push(t); }); orgKids(x.id).forEach((k) => { if (!leadHas(k)) go(k); }); };
    go(n); return out;
  }
  const leadNodes = () => { const out = [], go = (n) => { if (leadHas(n)) out.push(n); orgKids(n.id).forEach(go); }; orgRoots().forEach(go); return out; };
  let LDV = null;
  const leadDraw = () => { if (view !== 'leaders' && view !== 'leader') return; const a = document.activeElement; if (a && a.id === 'ldmemo') { const b = a.selectionStart; render(); const e = document.getElementById('ldmemo'); if (e) { e.focus(); e.setSelectionRange(b, b); } } else render(); };
  const leadView = () => LDV || (LDV = MV.leaders.view({
    esc, md, add, mLabel, pc2, sg2, fmtTs, preTag, toast, today: () => TODAY, cur: () => CUR, mob: () => MOB, now: nowTs, me: () => ME, gen: () => S.master.gen || '', draw: leadDraw,
    leads: leadNodes, members: leadMems, pre: preOf, role: orgRole, path: orgPath, trainee: (id) => DS.trainee(id), target: (id, mo) => DS.target(id, mo), month: moTot, box: orgSum, week: wkAct, filled,
    issue: (tid, w) => { const r = rec(tid, w), p = r.pre || {}; return String((blankV(p.gap) ? r.issue : p.gap) || '').trim(); },
    plans: (tid, w) => promsOf(tid, w).filter((p) => !blankV(p.what)).map((p) => { const r = resOf(p), m = Object.values(p.meta || {}).find((v) => v && v.name); return { what: lineOf(p), judge: !r ? '未判定' : isX(r.v) ? '×' : '○', why: String((r && r.why) || ''), who: whoLabel(p.who, tid) || (m ? `記入 ${m.name}` : '') }; }),
    alias: () => { const all = aiAll(); return { al: aiAlias(all), id: (tid) => `M-${String(all.findIndex((t) => t.id === tid) + 1).padStart(2, '0')}` }; },
  }, LDS));
  if (LDS) { LDS.onChange(leadDraw); root.addEventListener('input', (e) => { if (e.target.id === 'ldmemo') leadView().draft(e.target); }); }
  /** チーム一覧に出す、選んでいる週のアクションプラン。期限の早い1件と残りの件数。面談の対象でない人には出さない */
  function teamPlan(x) {
    if (x.role || endOf(x.t.id)) return '<span class="tpl">-</span>';
    const ps = promsOf(x.t.id, S.ui.week).filter((p) => !blankV(p.what)).sort((a, b) => ((a.due || '9') < (b.due || '9') ? -1 : 1)), p = ps[0];
    if (!p) return '<span class="tpl red">未入力</span>';
    const d = /^\d{4}-\d{2}-\d{2}$/.test(p.due || '') ? mdw(p.due) + 'まで' : p.due ? esc(p.due) : '';
    return `<span class="tpl" title="${esc(ps.map(lineOf).join('\n'))}"><span class="tpw">${esc(lineOf(p))}</span>${d ? `<b>${d}</b>` : '<b class="red">期限 未入力</b>'}${ps.length > 1 ? `<small class="mut">ほか${ps.length - 1}件</small>` : ''}</span>`;
  }
  /** 選んでいる週の前の週のアクションプランのうち、判定が×のものを内容のまま出す。無い人と、まだ判定していないものは何も出さない */
  function teamMiss(x) {
    const ps = x.role || endOf(x.t.id) ? [] : promsOf(x.t.id, add(S.ui.week, -7)).filter((p) => !blankV(p.what) && resOf(p) && isX(resOf(p).v)).map((p) => p.what.trim());
    if (!ps.length) return '<span class="tms"></span>';
    return `<span class="tms red${ps.length > 1 ? ' many' : ''}" title="${esc(ps.join('\n'))}">${ps.slice(0, 2).map((v, i) => `<span><i>${esc(v)}</i>${i && ps.length > 2 ? `<small>ほか${ps.length - 2}件</small>` : ''}</span>`).join('')}</span>`;
  }
  /** リーダーを選んだときの画面：本人の目標と実績、チームの合計と内訳、メンバーごとの達成状況 */
  function viewTeam(t, box) {
    const mo = orgMo(), n = box || orgNode(orgOf().mem[t.id]), g = orgSum(n, mo), role = t ? orgRole(t.id) : '', me = (t && g.ps.find((x) => x.t.id === t.id)) || {}, rest = g.ps.filter((x) => !t || x.t.id !== t.id);
    const kv = (l, v) => `<div><span>${l}</span><b>${v}</b></div>`;
    return `<section class="box page" id="teamp"><header class="ph2 oph2"><h1>${esc(t ? t.name : n.name)}</h1>${t ? ldTag(role) : ''}${orgMoSw()}${orgNote()}</header><div class="pad">
${t ? `<div class="tkv">${kv('目標', role === 'edu' ? '-' : orgN(me.tg, '件'))}${kv('現状', orgN(me.wins, '件'))}</div>` : ''}
<section class="tgr${g.ideal ? ' ideal' : ''}"><h2>${esc(orgPath(n))}<span>${orgCnt(g)}</span></h2>${orgKv(g, 1)}${orgBar0(g, 1)}</section>
${rest.length ? `<div class="opr otm oth" aria-hidden="true"><span>名前</span><span>現状 / 目標</span><span>達成率</span><span>着地見込み</span><span>今週のアクションプラン</span><span>先週の未達</span></div><ul class="tml">${rest.map((x) => { const edu = x.role === 'edu'; return `<li><a class="opr otm" href="${hp(x.t.id, 'now')}" data-tid="${x.t.id}"><span class="opn"><b>${esc(x.name)}</b>${x.role ? ldTag(x.role) : lblTag(x.t)}${x.pre ? preTag(x.t) : ''}</span>${orgCell('現状 / 目標', x.pre ? '稼働前' : `${num(x.wins) ? x.wins : '-'} / ${edu ? '-' : orgN(x.tg, '件')}`)}${orgCell('達成率', edu ? '-' : orgPg(x.wins, x.tg))}${orgCell('着地見込み', edu ? '-' : orgFcV(x.fc, x.tg))}${teamPlan(x)}${teamMiss(x)}</a></li>`; }).join('')}</ul>` : '<p class="empty-note">まだメンバーがいません。</p>'}</div></section>`;
  }
  /** 小さな入力の画面。save がメッセージを返したら、その内容を出して閉じない */
  function orgForm(title, body, ok, onSave) {
    if (!ownerOnly() || document.querySelector('.modal')) return null;
    const m = document.createElement('div'); m.className = 'modal';
    m.innerHTML = `<form class="mdl af ogf" role="dialog" aria-modal="true" aria-labelledby="ogt" novalidate><h2 id="ogt">${esc(title)}</h2>${body}<p class="merr" role="alert"></p><div class="mda"><button type="button" class="btn sec" data-m="no">やめる</button><button type="submit" class="btn">${ok}</button></div></form>`;
    document.body.appendChild(m);
    const fm = m.querySelector('form'), close = () => { m.remove(); setTimeout(tryRemote, 0); };
    m.addEventListener('click', (e) => { if (e.target === m || e.target.closest('[data-m="no"]')) close(); });
    m.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
    m.addEventListener('input', () => { m.querySelector('.merr').textContent = ''; });
    fm.addEventListener('submit', (e) => { e.preventDefault(); const er = onSave(fm.elements, m); if (er) m.querySelector('.merr').textContent = er; else close(); });
    const f = fm.querySelector('input,textarea,select'); if (f) f.focus();
    return m;
  }
  const orgDone = () => { save(); clearTimeout(saveTimer); DS.useLocal(S.master); doSave(); if (Store.flush) Store.flush(); render(); };
  const orgSel = (name, label, list, cur) => `<label><span>${label}</span><select class="ie boxed" name="${name}" aria-label="${label}">${list.map(([v, l]) => `<option value="${esc(v)}"${v === cur ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select></label>`;
  const orgNameNg = (nm, kind, parent, id) => (!nm ? '名前を入れてください' : Object.values(orgOf().nodes).some((n) => n.id !== id && n.kind === kind && n.parent === parent && n.name === nm) ? `「${nm}」はすでにあります` : '');
  const orgNmIn = (v, ph) => `<label><span>名前</span><input class="ie boxed" name="name" maxlength="20" autocomplete="off" value="${esc(v)}" placeholder="${ph}" aria-label="名前"></label>`;
  const orgPlaces = () => { const out = []; const go = (n) => { if (n.kind !== 'hq') out.push([n.id, orgPath(n)]); orgKids(n.id).forEach(go); }; orgRoots().forEach(go); return out; };
  function orgPut(tid, id) {
    const o = orgW(); if (o.mem[tid] === id) return;
    Object.values(o.nodes).forEach((n) => { if (n.lead === tid) delete n.lead; });
    if (isObj(o.edu)) delete o.edu[tid];
    if (id) o.mem[tid] = id; else delete o.mem[tid];
    addLog(tid, id ? `組織の所属を${orgPath(orgNode(id))}に変更` : '組織の所属から外した');
  }
  function orgAdd(kind, parent) {
    if (!ORGK[kind] || (ORGUP[kind] ? (orgNode(parent) || {}).kind !== ORGUP[kind] : parent)) return;
    orgForm(`${ORGK[kind]}を追加`, orgNmIn('', kind === 'hq' ? '例：本社' : kind === 'dept' ? '例：営業1課' : '例：Aグループ'), '追加する', (F) => {
      const nm = boxClean(F.name.value).slice(0, 20), ng = orgNameNg(nm, kind, parent); if (ng) return ng;
      const o = orgW(); let id; do { id = 'g' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); } while (o.nodes[id]);
      o.nodes[id] = { id, kind, parent, name: nm, ord: 1 + Math.max(0, ...Object.values(o.nodes).map((n) => n.ord || 0)), m: {}, by: ME, ts: nowTs() };
      if (parent) orgShow(parent);
      orgDone(); toast(`「${nm}」を追加しました`); return '';
    });
  }
  function orgEdit(id) {
    const n = orgNode(id); if (!n) return;
    const ups = Object.values(orgOf().nodes).filter((x) => x.kind === ORGUP[n.kind]).map((x) => [x.id, orgPath(x)]), here = orgMem(n, orgMo()).filter((t) => !endOf(t.id));
    const m = orgForm(`${n.name}を編集`, orgNmIn(n.name, '') + (ups.length ? orgSel('parent', `上の${ORGK[ORGUP[n.kind]]}`, n.parent ? ups : [['', '未設定']].concat(ups), n.parent) : '')
      + (n.kind !== 'hq' ? orgSel('lead', 'リーダー', [['', '未設定']].concat(here.map((t) => [t.id, t.name])), n.lead || '') : '')
      + '<div class="ogx"><button type="button" class="btn sec sm" data-g="-1">上へ移動</button><button type="button" class="btn sec sm" data-g="1">下へ移動</button><button type="button" class="btn danger sm" data-g="del">削除</button></div>', '保存する', (F) => {
      const x = orgNode(id); if (!x) return 'ほかの画面で削除されています';
      const nm = boxClean(F.name.value).slice(0, 20), up = F.parent ? F.parent.value : x.parent, ng = orgNameNg(nm, x.kind, up, id); if (ng) return ng;
      x.name = nm; x.parent = up; if (F.lead) { const v = F.lead.value; if (v && v !== x.lead) orgSetRole(v, 'lead'); else if (!v && x.lead) orgSetRole(x.lead, ''); }
      orgDone(); toast(`「${nm}」を保存しました`); return '';
    });
    if (!m) return;
    m.addEventListener('click', (e) => {
      const g = e.target.closest('[data-g]'); if (!g) return;
      if (g.dataset.g === 'del') {
        if (orgKids(id).length) { m.querySelector('.merr').textContent = `中の${ORGK[ORGDN[n.kind]]}を先に移すか削除してください`; return; }
        const ts = DS.trainees().filter((t) => orgOf().mem[t.id] === id);
        m.remove();
        modal(`「${n.name}」を削除しますか`, `入力した計画も消えます。${ts.length ? `所属している${ts.length}名は未所属になり、面談の記録と実績は残ります。` : ''}`, '削除する', () => { ts.forEach((t) => orgPut(t.id, '')); delete orgW().nodes[id]; orgDone(); toast(`「${n.name}」を削除しました`); }, 1);
        return;
      }
      const l = n.parent ? orgKids(n.parent) : orgRoots(), i = l.findIndex((x) => x.id === id), j = i + +g.dataset.g; if (!l[j] || (!n.parent && l[j].kind !== n.kind)) return;
      [l[i], l[j]] = [l[j], l[i]]; l.forEach((x, k) => { orgNode(x.id).ord = k + 1; }); orgDone();
    });
  }
  /** メンバーの追加。登録済みの氏名はその人を所属させ、無い氏名は新しく登録してMV日報の即時取得を依頼する */
  function orgMemAdd(id) {
    const n = orgNode(id); if (!n || n.kind === 'hq') return;
    const free = DS.trainees().filter((t) => !endOf(t.id) && !orgNode(orgOf().mem[t.id]));
    orgForm(`${n.name}にメンバーを追加`, `<label><span>氏名（1行に1名）</span><textarea class="ie boxed" name="names" rows="4" placeholder="例：山田 太郎" aria-label="氏名（1行に1名）"></textarea></label><div class="afl"><span class="afk">区分</span>${optSel('label', '', 'class="ie boxed" name="label" aria-label="区分"')}</div>` + orgRoleSel('')
      + (free.length ? `<fieldset class="ogl"><legend>登録済みの人</legend>${free.map((t) => `<label><input type="checkbox" name="have" value="${esc(t.id)}">${esc(t.name)}</label>`).join('')}</fieldset>` : ''), '追加する', (F, m) => {
      if (!orgNode(id)) return 'ほかの画面で削除されています';
      const key = (v) => qn(v), names = [], seen = new Set(), label = F.label.value.trim();
      for (const s of F.names.value.split(/\r?\n/)) { const v = boxClean(s); if (!v || seen.has(key(v))) continue; if (v.length > LIM.name) return `氏名は${LIM.name}文字以内で入れてください`; seen.add(key(v)); names.push(v); }
      const have = new Set([...m.querySelectorAll('[name="have"]:checked')].map((x) => x.value)), fresh = [];
      for (const v of names) {
        const hit = DS.trainees().filter((t) => key(t.name) === key(v)), t = hit.find((x) => !endOf(x.id));
        if (hit.length && !t) return `${v}さんは管理終了にいます。基本情報から面談を再開してください`;
        if (t && orgNode(orgOf().mem[t.id])) return `${v}さんはすでに${orgPath(orgNode(orgOf().mem[t.id]))}にいます。所属を変えるときは氏名の横の「編集」を使ってください`;
        if (t) have.add(t.id); else fresh.push(v);
      }
      const role = F.role.value; if (role && have.size + fresh.length > 1) return 'リーダーは1人だけ選んでください';
      if (role && n.lead) return `「${n.name}」にはすでにリーダーがいます。役割を選び直してください`;
      if (!have.size && !fresh.length) return '氏名を入れるか、登録済みの人を選んでください';
      const dept = (n.kind === 'dept' ? n : orgNode(n.parent) || n).name;
      if (fresh.length && !optsOf('dept').includes(dept)) S.master.opts.dept = optsOf('dept').concat(dept);
      fresh.forEach((name) => have.add(regPerson({ name, dept, label, join: '' })));
      DS.useLocal(S.master);
      have.forEach((x) => { orgPut(x, id); if (role) orgSetRole(x, role); });
      orgShow(id);
      orgDone(); toast(`${have.size}名を追加しました${fresh.length ? '。MV日報の数字は自動で取り込みます' : ''}`); return '';
    });
  }
  function orgPer(tid) {
    const t = DS.trainee(tid), n = t && orgNode(orgOf().mem[tid]); if (!n) return;
    orgForm(`${t.name}さんの所属`, orgSel('to', '所属', orgPlaces().concat([['', '所属から外す']]), n.id) + `<div class="afl"><span class="afk">区分</span>${optSel('label', t.label, 'class="ie boxed" name="label" aria-label="区分"')}</div>`
      + (endOf(tid) ? '' : orgRoleSel(orgRole(tid))), '保存する', (F) => {
      if (!DS.trainee(tid)) return 'ほかの画面で削除されています';
      const to = F.to.value, x = to && orgNode(to); if (to && !x) return 'ほかの画面で削除されています';
      if (F.label.value !== labelOf(t)) { boxSetPerson(tid, 'label', F.label.value); addLog(tid, `区分ラベルを${F.label.value || '未設定'}に変更`); }
      if (x && F.role && F.role.value && x.lead && x.lead !== tid && x.id !== orgOf().mem[tid]) return `「${x.name}」にはすでにリーダーがいます。役割を選び直してください`;
      orgPut(tid, to);
      if (x && F.role) orgSetRole(tid, F.role.value);
      orgDone(); toast(`${t.name}さんの所属を保存しました`); return '';
    });
  }
  /** 計画件数・計画比率・予定人数の保存（管理者だけ） */
  function saveOrg(el) {
    const n = orgNode(el.dataset.org), f = el.dataset.f; if (!ownerOnly() || !n || !['plan', 'rate', 'hc'].includes(f)) return;
    let v = parse(el, String(el.value).replace(/[０-９．]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).replace(/[,，%％件名]/g, ''));
    if (v === undefined || (f === 'rate' && v > 999)) { el.classList.add('bad'); toast(f === 'rate' ? '計画比率は0以上の数で入れてください（999まで。例：25）' : '整数で入れてください（9999まで。例：10）'); return; }
    if (f === 'rate' && v != null) v = Math.round(v * 100) / 100;
    const mo = orgMo(); if (!isObj(n.m)) n.m = {}; const p = Object.assign({}, n.m[mo]);
    if (v == null) delete p[f]; else p[f] = v;
    if (Object.keys(p).length) n.m[mo] = p; else delete n.m[mo];
    n.by = ME; n.ts = nowTs(); save(); render();
  }

  /* ---------- 招待メンバー（管理者だけ） ---------- */
  const IV = { st: 'idle', list: [], email: '', name: '', role: 'leader', ed: {} }; // ed：一覧で直している途中の表示名
  /** 失敗の知らせ。権限のエラーは、ルールの公開がまだのときと、開いている間に自分の権限が変わったときに起きる */
  const invNg = (e, what) => (e && e.code === 'permission-denied' ? `${what}できませんでした。最新の firestore.rules が公開されているかと、自分の権限を確認してください` : `${what}できませんでした。通信を確認して、もう一度お試しください`);
  const OWNER = String(MV.OWNER_EMAIL || '').toLowerCase();
  function loadInvites() {
    IV.st = 'loading';
    const adms = () => JSON.stringify(optsOf('main').filter(isAdm)), was = adms();
    const again = () => {
      if (document.querySelector('.modal')) return;
      // 管理者が分かって左の一覧の箱が変わるときも描き直す
      if (view === 'invites' || (!editing() && ((view === 'box' && tab === 'info') || was !== adms()))) render();
    };
    INV.list().then((l) => { IV.list = l; IV.st = 'ok'; again(); }).catch(() => { IV.st = 'err'; again(); });
  }
  const isLeadNm = (nm) => { const p = personOf(nm); return !!p && !!orgRole(p.id); };
  const ownNm = () => ownerName() || (SES.rootOwner ? ME : (IV.list.find((x) => x.email === OWNER) || {}).name || MV.OWNER_NAME || '');
  function viewInvites() {
    if (IV.st === 'idle') loadInvites();
    const others = IV.list.filter((x) => x.email !== OWNER).sort((a, b) => (a.email < b.email ? -1 : 1));
    /** 最初の管理者と自分には、権限を変えるボタンも外すボタンも出さない */
    const row = (x, fix) => {
      const adm = x.role === 'admin', em = esc(x.email);
      return `<div class="ivr" data-em="${em}"><span class="ivn"><input class="ie boxed" data-ivn="${em}" data-was="${esc(x.name || '')}" maxlength="${LIM.name}" value="${esc(IV.ed[x.email] ?? x.name ?? '')}" placeholder="Googleアカウント名を使用" aria-label="${em}の表示名" autocomplete="off"><button type="button" class="btn sm" data-a="invName" data-em="${em}"${(IV.ed[x.email] ?? x.name ?? '') === (x.name || '') ? ' disabled' : ''}>保存</button></span><span class="ive">${em}</span><span class="ivk"><span class="tag${adm ? ' own' : ''}">${ROLE[x.role]}</span>${adm || !x.name || !orgHas() || isLeadNm(x.name) ? '' : '<span class="red sm">組織に一致するリーダーなし</span>'}</span><span class="iva">${fix ? `<span class="mut sm">${fix}</span>` : `<button type="button" class="btn sec sm" data-a="invRole" data-em="${em}" data-v="${adm ? 'leader' : 'admin'}">${adm ? 'リーダーに変更' : '管理者に変更'}</button><button type="button" class="btn sec sm" data-a="invDel" data-em="${em}">招待を外す</button>`}</span></div>`;
    };
    const ownRow = row({ email: OWNER, role: 'admin', name: ownNm() }, '外せません');
    const list = IV.st === 'loading' || IV.st === 'idle' ? '<p class="empty-note">読み込んでいます</p>' : IV.st === 'err' ? '<p class="empty-note">招待メンバーを読み込めませんでした。<button type="button" class="lnk" data-a="invReload">もう一度読み込む</button></p>' : ownRow + (others.map((x) => row(x, x.email === SES.email ? '自分の権限は変えられません' : '')).join('') || '<p class="empty-note">まだ誰も招待していません。下の欄から追加してください。</p>');
    return `<section class="box page" id="invites"><header class="ph2"><h1>招待メンバー</h1><p class="mut sm">ここに登録したGoogleアカウントだけが、ログインしてこのアプリを使えます。登録していないアカウントでは、ログインしても中身は表示されません。</p></header>
<div class="pad">
<section class="ivs" id="roleinfo"><h3>権限は2種類です</h3><ul class="rlx"><li><b>リーダー</b>全員の記録を見られます。面談の記録やAI壁打ちなどの編集は、自分のグループのメンバーだけです。人の追加もできます。</li><li><b>管理者</b>全員の記録を編集できます。メンバーの招待と権限の変更、人の削除、壁打ち前の入力の見比べもできます。</li></ul><p class="mut sm">「組織と計画」のリーダーの氏名と、ここの表示名が同じ人を、そのグループのリーダーとして扱います。データの全消去と初期化は、最初の管理者だけができます。</p></section>
<section class="ivs"><h3>共有するURL</h3><p class="mut sm">招待した人には、このURLを伝えてください。登録したメールアドレスのGoogleアカウントでログインすると使えます。</p>
<div class="urlrow"><code id="appurl">${esc(MV.APP_URL || '')}</code><button type="button" class="btn sec sm" data-a="copyUrl">URLをコピー</button></div></section>
<section class="ivs"><h3>メンバー${IV.st === 'ok' ? `<span class="mut sm">${others.length + 1}名</span>` : ''}</h3><p class="mut sm">表示名は、メモや記入者の名前として画面に出ます。欄を直して「保存」を押すと変わります。これまでの記録に残る名前は変わりません。</p><div class="ivl">${list}</div></section>
<section class="ivs"><h3>招待を追加</h3><p class="mut sm">Googleアカウントのメールアドレスと、画面に出す氏名を入れてください。表示名を空けたときは、その人がログインしたときのGoogleアカウント名を使います。</p>
<div class="ivf"><label><span>メールアドレス</span><input class="ie boxed" type="email" inputmode="email" autocomplete="off" maxlength="${LIM.mail}" data-iv="email" value="${esc(IV.email)}" placeholder="例：name@example.com" aria-label="招待するメールアドレス"></label>
<label><span>表示名</span><input class="ie boxed" maxlength="${LIM.name}" data-iv="name" value="${esc(IV.name)}" placeholder="例：山田 太郎（フルネーム）" aria-label="表示名"></label>
<label class="ivro"><span>権限</span><select class="ie boxed" data-iv="role" aria-label="権限"><option value="leader"${IV.role === 'admin' ? '' : ' selected'}>リーダー（面談の記録・AI壁打ち）</option><option value="admin"${IV.role === 'admin' ? ' selected' : ''}>管理者（メンバー管理・人の削除・壁打ち前比較も可）</option></select></label>
<button type="button" class="btn" data-a="invAdd">招待に追加</button></div></section>
${SES.rootOwner ? `<section class="ivs" id="datasec"><h3>データの管理</h3><p class="mut sm">${S.master.blank ? `今は実運用のデータです（${md(S.master.since)}の週から）。` : '今は試作の架空データです。実際の新人さんを登録して使い始めるときは、試作データを消して空から始めてください。'}</p>
<div class="dbtns">${S.master.blank ? '' : '<button type="button" class="btn danger" data-a="blank">試作データをすべて消して空から始める</button>'}<button type="button" class="btn sec" data-a="reset">試作データに戻す</button></div></section>` : ''}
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
  function mvCalc(t, w, mo = listMo(w)) {
    const ms = [add(mo + '-01', -1).slice(0, 7), mo, add(mo + '-01', 31).slice(0, 7)];
    return MV.nippo.calc({ month: mo, week: w, entry: mvOf(t.id, mo), rows: ms.flatMap((x) => MV.nippo.rowsOf(mvOf(t.id, x), x)), fb: metP(t.id, moWeek(w, mo)) || {}, target: tgOf(t.id, w, mo) });
  }
  const supKey = (tid, w, mo = listMo(w)) => tid + '|' + mo;
  const supOf = (tid, w, mo = listMo(w)) => (S.master.sup || {})[supKey(tid, w, mo)] || {};
  /** MV日報とつながっているが、今月の分がまだ届いていない（月が変わった直後） */
  const mvWait = (tid, mo) => mo === TODAY.slice(0, 7) && !mvOf(tid, mo) && !!mvOf(tid, orgStep(mo, -1));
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
  /** その人の実績が入っているかどうか。どの人でも見出しの右上の同じ場所に出す（枠の幅も同じ）。毎朝の集計が止まっているときも、ここで知らせる */
  function mvPill(t, w) {
    const mo = listMo(w); if (mvWait(t.id, mo)) return mvState().c === 'late' ? `<span class="mvpl late" title="${esc(mvState().h)}"><b>MV日報 更新停止中</b>${mLabel(mo)}分は未取得</span>` : `<span class="mvpl off">${mLabel(mo)}の実績はまだありません</span>`;
    const e = mvOf(t.id, listMo(w)), at = e && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(e.at) ? e.at : '';
    if (!e) return `<span class="mvpl off">${(S.master.mvQueue || []).some((x) => x.tid === t.id) ? 'MV日報から取得待ち' : mvMissed(t.id) ? 'MV日報に一致する氏名なし' : 'MV日報 未連携'}</span>`;
    return !at ? '<span class="mvpl off">MV日報の見本データ</span>' : mvState().c === 'late' ? `<span class="mvpl late" title="${esc(mvState().h)}"><b>MV日報 更新停止中</b>${fmtTs(at)} 時点</span>` : `<span class="mvpl"><b>MV日報から自動取得済み</b>${fmtTs(at)} 時点</span>`;
  }
  /** 新人かどうか：箱（課・部署）の名前か区分ラベルに「新人」を含む人。サポートありの手入力は、この人たちにだけ出す */
  const isRookie = (t) => /新人/.test(`${t.dept || ''} ${labelOf(t)}`);
  /** 今月の記録がまだ1日も無いときに、日別明細へ並べる1日から今日までの空の行 */
  const blankDays = (mo) => (mo !== TODAY.slice(0, 7) ? [] : Array.from({ length: +TODAY.slice(8) }, (_, i) => ({ date: `${mo}-${String(i + 1).padStart(2, '0')}`, work: null })));
  const mvSec = (t, w) => MV.nippo.section({ o: mvCalc(t, w), pw: moWeek(w, listMo(w)), wait: mvWait(t.id, listMo(w)), blank: blankDays(listMo(w)), per: perGoal(t, w), sup: supOf(t.id, w), tid: t.id, tab: S.ui.mvTab, ro: !!endOf(t.id), planned: planOf(metP(t.id, moWeek(w, listMo(w)))), auto: plAuto(t.id, w), std: stdOf(t.id, w), rookie: isRookie(t), mob: MOB, open: !!S.ui.open.mvmore, need: MOB ? needHtml(mvCalc(t, w), true) : '', needc: MOB ? needOf(mvCalc(t, w)).c : '', fcn: MOB ? fcNote(mvCalc(t, w)) : '', mon: mLabel(listMo(w)), of: ofMo(listMo(w)) });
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
    schedMarks();
  }
  const mvQd = (tid) => (S.master.mvQueue || []).some((x) => x.tid === tid);
  /** 最後の自動集計で、MV日報に氏名が一致する人がいなかった人。依頼し直したあとは結果待ちにする */
  const mvMissed = (tid) => isObj((S.master.mvMiss || {})[tid]) && !mvQd(tid);
  function mvAsk(ids) { const at = nowTs(); S.master.mvQueue = (S.master.mvQueue || []).filter((x) => !ids.includes(x.tid)).concat(ids.map((tid) => ({ tid, at }))); }
  /** 氏名紐付け：週次面談の新人と、MV日報の氏名・番号の対応。毎朝の自動集計がこの対応を使う */
  function openMvMap() {
    if (document.querySelector('.modal')) return;
    const ts = DS.trainees().filter((t) => !endOf(t.id)), M = S.master.mvMap || {}, mo = monthOf(S.ui.week);
    const m = document.createElement('div');
    m.className = 'modal';
    m.innerHTML = `<form class="mdl mpm" role="dialog" aria-modal="true" aria-labelledby="mdlt" novalidate><h2 id="mdlt">氏名紐付け</h2><p class="mut sm">MV日報での氏名を確かめて保存すると、その人だけを毎朝の自動集計の対象にします。同姓同名の人がいるときは、番号（personId）も入れてください。氏名と番号を空にすると紐付けを外します。</p>
<div class="mpl"><div class="mph"><span>新人</span><span>MV日報の氏名</span><span>番号（任意）</span><span>実績</span></div>${ts.map((t) => { const x = M[t.id], e = mvOf(t.id, mo); return `<div class="mpr" data-tid="${esc(t.id)}"><b>${esc(t.name)}</b><input class="ie boxed" data-mp="name" maxlength="${LIM.name}" value="${esc(x ? x.name : t.name)}" aria-label="${esc(t.name)}のMV日報の氏名" placeholder="MV日報の氏名" autocomplete="off"><input class="ie boxed" data-mp="id" maxlength="64" value="${esc(x ? x.id : '')}" aria-label="${esc(t.name)}の番号" placeholder="番号（任意）" autocomplete="off"><span class="${mvMissed(t.id) ? 'red' : 'mut'} sm">${mvMissed(t.id) ? '一致なし' : e ? '取得済み' : mvQd(t.id) ? '取得待ち' : !x ? '紐付け前' : '次の集計から'}</span></div>`; }).join('') || '<p class="mut sm">登録されている新人がいません</p>'}</div>
<p class="merr" role="alert"></p><div class="mda">${ts.some((t) => !mvOf(t.id, mo) && !mvQd(t.id)) ? '<button type="button" class="btn sec" data-m="ask">未取得の人を取得</button>' : ''}<button type="button" class="btn sec" data-m="no">やめる</button><button type="submit" class="btn"${ts.length ? '' : ' disabled'}>この内容で紐付ける</button></div></form>`;
    document.body.appendChild(m);
    const close = () => { m.remove(); setTimeout(tryRemote, 0); }, err = m.querySelector('.merr');
    const f0 = m.querySelector('input'); if (f0) f0.focus();
    m.addEventListener('click', (e) => { if (e.target === m || e.target.closest('[data-m="no"]')) close(); });
    const ask = m.querySelector('[data-m="ask"]');
    if (ask) ask.addEventListener('click', () => { const ids = DS.trainees().filter((t) => !endOf(t.id) && !mvOf(t.id, mo) && !mvQd(t.id)).map((t) => t.id); mvAsk(ids); save(); close(); render(); toast(`${ids.length}名の取得を依頼しました`); });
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
      // 氏名や番号を直した、まだ実績の無い人は、すぐに取り直す
      const was = S.master.mvMap || {}, redo = Object.keys(out).filter((id) => mvMissed(id) && JSON.stringify([(was[id] || {}).name || (DS.trainee(id) || {}).name, (was[id] || {}).id || '']) !== JSON.stringify([out[id].name, out[id].id]));
      if (redo.length) mvAsk(redo);
      S.master.mvMap = out; save(); close(); render();
      toast('氏名の紐付けを保存しました。次の朝の自動集計から反映します');
    });
  }

  /* ---------- 人を追加（1人ずつ） ---------- */
  /** 1人を登録し、番号を返す（保存と描き直しは呼び出し側で行う）。人を追加と、組織と計画のメンバー追加で使う */
  function regPerson({ name, dept, label, join }) {
    let id; do { id = 'n' + ++S.seq; } while (DS.trainee(id) || S.master.added[id]);
    const ts = nowTs();
    S.master.added[id] = { id, code: '', name, dept, label, join, start: '', main: '', subId: '', by: ME, ts };
    // 月間目標は空のまま登録し、MV日報の計画から入れる。追加した人の分だけ、すぐに取り込むよう依頼する
    S.master.mvQueue = (S.master.mvQueue || []).filter((x) => x.tid !== id).concat({ tid: id, at: ts });
    // リーダーが追加した人は、そのまま編集できるように自分のグループへ入れる
    const p = SES.owner ? null : meP(); if (p && orgRole(p.id)) orgW().mem[id] = orgOf().mem[p.id];
    addLog(id, '新人として登録');
    return id;
  }
  function openAdd() {
    if (document.querySelector('.modal')) return;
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
<p class="aftg mut sm">月間目標はMV日報の計画から自動で入ります（登録後に「月間目標と目標達成基準」や基本情報から変更できます）</p>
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
      const dept = F.dept.value.trim(), label = F.label.value.trim();
      const id = regPerson({ name, dept, label, join: join || '' });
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
    view = ['targets', 'org', 'board', 'team', 'ended', 'invites', 'leaders', 'leader'].includes(n.view) ? n.view : 'box';
    vtid = ['box', 'team', 'leader'].includes(view) && typeof n.vtid === 'string' ? n.vtid : null;
    MB = {};
    if (TABS.some((x) => x[0] === n.tab)) tab = n.tab; else if (view === 'box') tab = 'now';
  }
  /** 今の画面を覚える。push のときは「戻る」で前の画面に戻れるよう履歴を1つ足す（URLは同じまま） */
  function saveNav(push) {
    const n = { view, vtid, tab }; if (PV) n.pv = PV; if (MOB && view === 'box' && tab === 'now' && !wkMP()) n.mp = MP; const k = JSON.stringify(n);
    if (k === navNow && !location.href.includes('#')) return;
    try { history[push && k !== navNow ? 'pushState' : 'replaceState']({ mvNav: n }, '', cleanUrl()); } catch (e) { /* 履歴が使えなくても画面は動く */ }
    navNow = k;
    if (PV) return; // リーダー表示で見た画面は、管理者の「前回の画面」にしない
    try { localStorage.setItem(NAVK, k); } catch (e) { /* 保存できないときは変数だけで持つ */ }
  }
  /** 画面を移る（描き直しは呼び出し側で行う） */
  function nav(v, id, tb) { SHEET = ''; MEMOM = false; setNav({ view: v, vtid: id, tab: tb }); route(); saveNav(true); }
  /** 以前のURL（#id=…・#p/…・#me/…・#targets・#ended・#invites）を画面に読み替える。どれでもなければ null */
  function parseHash(raw) {
    let h = raw.replace(/^#/, '');
    try { h = decodeURIComponent(h); } catch (e) { return null; }
    if (/^id=/.test(h)) { const q = new URLSearchParams(h); return { view: 'box', vtid: q.get('id'), tab: q.get('tab') }; }
    const [a, b, c] = h.split('/');
    if (['targets', 'org', 'board', 'ended', 'invites', 'leaders'].includes(a)) return { view: a };
    if (a === 'team' || a === 'leader') return { view: a, vtid: b };
    return a === 'p' || a === 'me' ? { view: 'box', vtid: b, tab: a === 'p' ? c : 'now' } : null;
  }
  const savedNav = () => {
    const h = history.state && history.state.mvNav; if (isObj(h) && (h.pv || '') === PV) return h; // 同じタブの再読み込みは、今の画面のまま
    if (PV) return null;
    let n = null; try { n = JSON.parse(localStorage.getItem(NAVK)); } catch (e) { /* 読めないときは最初の画面 */ } return isObj(n) ? n : null;
  };
  /** 組織の一番上の課の、先頭のグループの先頭の人（左の一覧と同じ並び。リーダーがいればリーダー）。人のいない箱はとばす */
  function topPerson() {
    if (!orgHas()) return null;
    const o = groups(S.ui.week).order, one = (n) => { const l = n.lead && DS.trainee(n.lead), m = o.find((x) => x.c !== 'pre' && orgOf().mem[x.t.id] === n.id); return l && !endOf(l.id) ? l.id : m ? m.t.id : null; };
    for (const d of orgRoots().flatMap((n) => (n.kind === 'hq' ? orgKids(n.id) : [n]))) for (const n of [...orgKids(d.id), d]) { const id = one(n); if (id) return id; }
    return null;
  }
  /** スマホの「実績」「録音」は「今週の面談」の中の切り替えなので、画面と一緒に覚えて戻す */
  const navMp = (n) => { const k = MOB && n && (n.tab || 'now') === 'now' && ['num', 'rec'].includes(n.mp) ? n.mp : ''; MP = k || '1'; MPK = !!k; };
  /** 開いたとき：以前のURLがあればその画面、なければ前回見ていた画面。記録が無いときや、その人がいないときは組織の先頭の人。URLから # 以降は消す */
  function startNav() {
    const n = parseHash(location.hash) || savedNav() || {}; setNav(n); navMp(n); route();
    if (view === 'box' && !vtid) { setNav({ vtid: topPerson() }); navMp(null); route(); }
    saveNav(false);
  }
  /** 「戻る・進む」と、開いたまま以前のURLを入れたとき */
  function onNav() {
    const n = location.href.includes('#') ? parseHash(location.hash) : history.state && history.state.mvNav;
    if (n) { setNav(n); navMp(n); }
    SHEET = ''; MEMOM = false; route(); saveNav(false); render();
  }
  /** 開けない画面（管理者以外の招待メンバー、いなくなった新人）は、今週の面談の先頭に戻す */
  function route() {
    if (view === 'invites' && !(SES.owner && INV)) setNav({});
    // リーダー教育分析は管理者だけ。リーダーが直接開いたら、チーム一覧に戻す
    if (view === 'leaders' || view === 'leader') { if (!LDS) setNav({ view: 'board' }); else if (view === 'leader' && !leadView().has(vtid)) setNav({ view: 'leaders' }); return; }
    if (view === 'team') { if (!orgNode(vtid) || orgNode(vtid).kind === 'hq') setNav({ view: 'board' }); return; }
    if (vtid && !DS.trainee(vtid)) setNav({});
    if (vtid && orgRole(vtid) && !(MOB && tab === 'trend')) tab = 'now';
  }
  let lastKey = '';
  function render() {
    route();
    const w = S.ui.week;
    if (view === 'box' && (!vtid || (!endOf(vtid) && !orgRole(vtid) && !preOf(DS.trainee(vtid)) && !activeAt(w).some((t) => t.id === vtid)))) {
      const g = groups(w);
      if (g.order.length) vtid = (g.order.find((x) => x.c !== 'pre') || g.order[0]).t.id;
    }
    if (vtid !== MPT) { if (/^[123]$/.test(MP) || (vtid && orgRole(vtid) && !MPK)) MP = '1'; MPT = vtid; } MPK = false;
    // 管理終了のタブを離れたら、選びかけの理由と日付を外す
    Object.entries(S.ui.end || {}).forEach(([id, d]) => { if (d && !(view === 'box' && tab === 'end' && vtid === id)) { d.reason = ''; d.end = ''; } });
    saveNav(false);
    const key = view + vtid + tab + (MOB && tab === 'now' ? (wkMP() ? 'wk' : MP) : '') + (tab === 'past' && MB.w && MB.tid === vtid ? MB.w : '');
    const sy = window.scrollY;
    let main = '';
    if (view === 'targets') main = viewTargets();
    else if (view === 'org') main = viewOrg();
    else if (view === 'board') main = viewBoard();
    else if (view === 'team') main = viewTeam(null, orgNode(vtid));
    else if (view === 'ended') main = viewEnded();
    else if (view === 'invites') main = viewInvites();
    else if (view === 'leaders') main = leadView().list();
    else if (view === 'leader') main = leadView().detail(vtid);
    else if (vtid && orgRole(vtid)) main = (MOB && mobLead(DS.trainee(vtid), w)) || viewTeam(DS.trainee(vtid));
    else if (vtid) {
      const t = DS.trainee(vtid);
      const pre = preOf(t) && ['now', 'past', 'trend'].includes(tab) && !(MOB && tab === 'now' && MP === 'rec');
      const body = pre ? preBody(t) : { now: tabNow, past: tabPast, trend: tabTrend, recs: recAll, info: tabInfo, end: tabEnd }[tab](t, w);
      main = `${canEd(t.id) ? '' : roNote(t)}<section class="box">${boxHead(t, w)}<div class="bb t-${tab}">${body}</div></section>`;
    } else if (!DS.trainees().some((t) => !endOf(t.id) && !orgRole(t.id))) main = '<section class="box page"><div class="pad first"><h2>まだ新人が登録されていません</h2><p class="mut">「人を追加」から、1人ずつ登録してください。登録した人は左の一覧に出て、すぐ' + (MOB ? '週報' : '今週の面談') + 'を書けます。</p><button type="button" class="btn" data-a="addT">人を追加</button></div></section>';
    else main = '<section class="box page"><p class="empty-note">' + (MOB ? 'この週の週報の対象者はいません。' : 'この週に面談する人はいません。') + '</p></section>';
    const st = SHEET && root.querySelector('.side') ? root.querySelector('.side').scrollTop : 0;
    root.innerHTML = `<div class="layout">${appbar(w)}${MOB ? '<div class="mback" data-a="shClose"></div>' : ''}${sidebar(w, view === 'leader' ? null : vtid)}<main class="mainc">${main}</main>${MOB && view === 'box' && tab === 'now' && vtid && !orgRole(vtid) && DS.trainee(vtid) ? comAside(DS.trainee(vtid), w) : ''}${mobFoot()}</div>${MOB ? '' : memoTab()}`;
    if (MOB) { mobDots(); const f = root.querySelector('.mfoot'); root.querySelector('.layout').style.setProperty('--mft', (f ? f.offsetHeight : 0) + 'px'); } // 下に固定した部分の高さ。本文の下の余白に足す
    shApply(); if (SHEET) root.querySelector('.side').scrollTop = st;
    if (SES.owner && REC) recInit(); // 左下の容量の知らせのため、どの画面でも録音の一覧（音声は含まない）を読む
    lockView(); autosize(); applyQ(); if (['targets', 'org', 'box'].includes(view)) tlFocus();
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
    if (PV && /ました/.test(msg) && !/ませんでした|コピー/.test(msg)) msg = MV.PV_NOTE; // 保存した・追加したなどの知らせは、実際には保存していないので言い換える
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
  /** 全員のデータを消す操作は最初の管理者だけ、招待の管理と人の削除は管理者だけが使える（Firestore のルールでも止める） */
  /** 管理者として入力した分を送り終えてから切り替える。送れないときは切り替えない */
  function pvGo(x) {
    if (!x) return;
    flush(); const end = Date.now() + 8000, busy = () => (Store.pending && Store.pending()) || AILOG.pending() || (LDS && LDS.pending()) || Object.keys(PROG).some((k) => PROG[k]);
    (function go() {
      if (!busy() && sync !== 'error' && saveState !== 'fail') { if (!opts.leaderView(x.id, x.name)) toast('このブラウザでは切り替えられません'); return; }
      if (Date.now() > end || sync === 'error' || saveState === 'fail') { toast('保存が終わっていないため切り替えられません。保存を確かめてから、もう一度押してください'); return; }
      setTimeout(go, 200);
    })();
  }
  const rootOnly = () => { if (SES.rootOwner) return true; toast('この操作は最初の管理者だけが使えます'); return false; };
  const ownerOnly = () => { if (SES.owner) return true; toast('この操作は管理者だけが使えます'); return false; };
  /** リーダー表示で選べる人：組織の課・グループのリーダー（リーダー教育分析と同じ並び） */
  const pvLeads = () => leadNodes().map((n) => ({ id: n.lead, name: DS.trainee(n.lead).name, at: orgPath(n) }));
  const A = {
    pvOpen() {
      if (!opts.leaderView || !rootOnly()) return;
      const ls = pvLeads(); if (!ls.length) { toast('組織にリーダーがいません。「組織と計画」で登録してください'); return; }
      modal('どのリーダーの画面を表示しますか', `<p class="mut sm">表示中に入力した内容は保存されません。</p><ul class="pvl">${ls.map((x, i) => `<li><label><input type="radio" name="pvl" value="${x.id}"${i ? '' : ' checked'}><span><b>${esc(x.name)}</b><small>${esc(x.at)}</small></span></label></li>`).join('')}</ul>`, '切り替える', () => pvGo(ls.find((x) => x.id === pick)));
      let pick = ls[0].id; [...document.querySelectorAll('.modal')].pop().addEventListener('change', (e) => { if (e.target.name === 'pvl') pick = e.target.value; });
    },
    ldMo(el) { if (!LDS) return; leadView().setPeriod(el.dataset.v); render(); },
    ldAi(el) { if (LDS && ownerOnly()) leadView().run(el.dataset.id); },
    ldRetry(el) { if (LDS && ownerOnly()) leadView().retry(el.dataset.k, el.dataset.id); },
    ldMemo(el) { if (LDS && ownerOnly()) leadView().saveMemo(el.dataset.id); },
    aiSave() { AILOG.retry(); },
    /** その新人のその週の、AI壁打ちの履歴（直前の入力の控えを含む）と編集履歴を消す。書いた内容・数字・メモ・録音と、ほかの週・ほかの人は変えない */
    wkWipe(el) {
      const { tid, w } = el.dataset, t = DS.trainee(tid); if (!ownerOnly() || !t || !WEEKS.includes(w)) return;
      modal('壁打ち履歴と編集履歴を消しますか', `${esc(t.name)}さんの${wkL(w)}の分を消します。元に戻せません。`, '消す', async () => {
        try { await AILOG.wipe(tid, w); } catch (e) { toast('壁打ち履歴を消せませんでした。通信を確認して、もう一度お試しください'); return; }
        [rec(tid, w), ...promsOf(tid, w)].forEach((r) => { if (!r) return; delete r.log; delete r.meta; });
        const r = rec(tid, w); if (r) r.at = '';
        save(); clearTimeout(saveTimer); doSave(); if (Store.flush) Store.flush(); render(); toast('壁打ち履歴と編集履歴を消しました');
      }, 1);
    },
    aiAsk() { const t = DS.trainee(vtid); if (t) aiRun(t, S.ui.week); },
    prMonth(el) { const t = DS.trainee(el.dataset.tid); if (t) printMonth(t, S.ui.week); },
    /** 左上のロゴ：どの画面からでも、今週・一覧の先頭の人（自分のグループのメンバーがいればその先頭）の「今週の面談」へ戻る */
    home() {
      clock();
      SQ = ''; MORE = false; GADD = false; GREN = null;
      S.ui.week = CUR;
      const org = orgHas(), g = groups(CUR), [nm, xs] = org ? ['', g.order] : listBoxes(g).shown[0] || ['', []], top = xs.find((x) => x.c !== 'pre') || xs[0];
      if (top && org) for (let n = orgNode(orgOf().mem[top.t.id]) || { id: '' }; n; n = orgNode(n.parent)) gSet(n.id ? 'org:' + n.id : 'noorg', true);
      else if (top) gSet('dept:' + nm, true); // 閉じてある箱でも、選んだ人が一覧に見えるように開く
      nav('box', top ? top.t.id : null, 'now'); save();
      lastKey = ''; render(); // 同じ人を開いていても、先頭から見せる
      const b = root.querySelector('.brand'); if (b) b.focus({ preventScroll: true });
    },
    memoOpen() { memoSet(true); const m = document.getElementById('memo'); if (m) { m.querySelector('[data-a="memoClose"]').focus({ preventScroll: true }); } },
    shOpen(el) { shSet(el.dataset.sho); },
    shClose() { shSet(''); },
    /** スマホ：実績の残り6つの開け閉め */
    mStep(el) { stepGo(el.dataset.v); },
    mTab(el) {
      const k = el.dataset.v, m = { now: '1', num: 'num', rec: 'rec' }[k], w0 = tab;
      if (m) MP = k === 'now' && tab === 'now' && /^[123]$/.test(MP) ? MP : m;
      const v = m ? 'now' : k; if (v !== w0) nav('box', vtid, v); render();
    },
    /** 入力は自動で保存しているので、待たずに書き込んで結果を知らせる */
    mSave() {
      const a = document.activeElement; if (a && root.contains(a)) a.blur();
      flush();
      if (saveState === 'fail' || sync === 'error') toast('保存できませんでした。上の「もう一度保存する」を押してください');
      else if (saveState === 'mem') toast('このブラウザでは保存できません');
      else toast(sync === 'offline' ? 'オフラインです。通信が戻ると保存されます' : '週報を保存しました');
    },
    memoClose() { memoSet(false); const b = root.querySelector('.mtab'); if (b) b.focus({ preventScroll: true }); },
    memoW() { if ((S.ui.memoW || 0) >= 400) delete S.ui.memoW; else S.ui.memoW = 440; save(); render(); },
    boxOrg() { openBoxOrg(); },
    delPpl() { openDelPpl(); },
    gRen(el) { const key = el.dataset.g, md = sgOf(), name = key.slice(md.length + 1); GREN = { key, md, name }; GADD = false; render(); const i = root.querySelector('.grin'); if (i) { i.focus(); i.select(); } },
    gAdd() { GADD = !GADD; GREN = null; render(); const i = document.getElementById('gaddn'); if (i) i.focus(); },
    gAddNo() { GADD = false; render(); },
    gAddOk() {
      const i = document.getElementById('gaddn'), k = sgOf(), nm = boxClean(i && i.value);
      if (!nm) { toast('箱の名前を入れてください'); if (i) i.focus(); return; }
      if (boxNames(k).includes(nm)) { toast('「' + nm + '」はすでにある箱です'); if (i) i.focus(); return; }
      S.master.opts[k] = optsOf(k).concat(nm);
      GADD = false;
      gSet(k + ':' + nm, true);
      boxSaveSide(); const nb = root.querySelector('.plist .pgx[data-drop="' + CSS.escape(nm) + '"]'); if (nb && nb.scrollIntoView) nb.scrollIntoView({ block: 'nearest' }); toast('「' + nm + '」の箱を追加しました');
    },
    gTog(el) { const k = el.dataset.g; gSet(k, !gOpen(k)); save(); render(); },
    more() { MORE = !MORE; if (!MORE) GADD = false; render(); const b = root.querySelector('.sach'); if (b) b.focus({ preventScroll: true }); },
    memoJump(el) {
      const k = el.dataset.k || '';
      if (MOB && MEMOM) memoSet(false); // メモのシートを閉じて、移った先が見えるようにする
      if (MOB && k) { MP = { num: 'num', last: '1', ana: '2', share: '3', prom: '3', rec: 'rec' }[k] || MP; if (tab === 'now') render(); }
      if (!k) { window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
      const map = { num: 'mvsec', last: 'lastsec', ana: 'anasec', share: 'sharesec', prom: 'promsec', rec: 'recsec' };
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
    recUrl(el) { recAddUrl(el.dataset.tid, rnewOf(el.dataset.tid).url); },
    recPlay(el) {
      const id = el.dataset.id, r = REC && REC.list().find((x) => x.id === id); if (!r) return;
      if (PLAY[id]) return;
      el.disabled = true; el.textContent = '読み込み中';
      REC.load(r).then((bl) => { PLAY[id] = URL.createObjectURL(bl); refreshRec(); const au = document.querySelector('[data-rid="' + id + '"] audio'); if (au) au.play().catch(() => {}); }, (e) => { toast((e && e.message) || '再生できませんでした'); refreshRec(); });
    },
    recMore(el) { const id = el.dataset.tid, n = RSHOW[id] || RMAX; RSHOW[id] = n + RMAX; refreshRec(); const f = document.querySelectorAll('#recall .rci')[n], b = f && f.querySelector('button, a'); if (b) b.focus({ preventScroll: true }); },
    recSave(el) {
      const id = el.dataset.id, r = REC && REC.list().find((x) => x.id === id); if (!r) return;
      REC.load(r).then((bl) => { const u = URL.createObjectURL(bl), a = document.createElement('a'); a.href = u; a.download = r.fileName || '録音'; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 4000); }, (e) => toast((e && e.message) || '保存できませんでした'));
    },
    recDel(el) {
      const { tid, id, bid } = el.dataset, r = id && REC ? REC.list().find((x) => x.id === id) : null, b = (S.recBoxes || {})[bid];
      if (!r && !b) return;
      const name = recTitle(b, r) || (r && (r.fileName || r.url)) || 'タイトルなし', last = !!b && recsOf(bid).every((x) => x.id === id), memo = last && String(b.memo || '').trim();
      modal('録音データを削除しますか', `「${esc(name)}」${memo ? 'と、一緒に書いてあるメモ' : ''}を削除します。削除した録音は元に戻せません。`, '削除する', async () => {
        try {
          if (r) await REC.remove(r);
          const c = (S.recBoxes || {})[bid];
          if (c && last) delete S.recBoxes[bid]; else if (c && isObj(c.titles)) delete c.titles[id];
          if (PLAY[id]) { URL.revokeObjectURL(PLAY[id]); delete PLAY[id]; }
          addLog(tid, '録音「' + name + '」を削除');
          save(); render(); toast('削除しました');
        } catch (e) { toast((e && e.message) || '削除できませんでした'); refreshRec(); }
      }, true, 'キャンセル');
    },
    week(el) { const i = WEEKS.indexOf(S.ui.week) + Number(el.dataset.d); if (WEEKS[i]) { S.ui.week = WEEKS[i]; MB = {}; save(); render(); } },
    res(el) {
      const p = S.prom[el.dataset.id]; if (!p) return;
      S.pres[p.id] = Object.assign(S.pres[p.id] || { note: '' }, { v: el.dataset.v });
      if (el.dataset.v !== 'no' && !S.pres[p.id].ev) S.pres[p.id].ev = 'wait'; // 実行したら、効果は検証待ちから始める
      delete S.ui.chg[p.id];
      syncCarry(p); touch(p.tid, add(p.wk, 7)); save();
      if (view === 'box') S.ui.focus = pidOf(`pres.${p.id}.${isX(el.dataset.v) ? 'why' : 'note'}`);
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
    carryP(el) {
      const p = S.prom[el.dataset.id]; if (!p) return;
      const c = carryOver(p); if (!c) { render(); return; }
      touch(p.tid, c.wk); save(); render();
      toast(`翌週のアクションプランへ繰り越しました（継続${c.cn}週目）`);
    },
    pSel(el) { const id = el.dataset.id; if (PSEL.has(id)) PSEL.delete(id); else PSEL.add(id); render(); },
    pClr(el) { const sec = el.dataset.sec, w = S.ui.week, wk = sec === 'last' ? add(w, -7) : w; promsOf(vtid, wk).forEach((p) => PSEL.delete(p.id)); render(); },
    pDelSel(el) {
      if (!SES.owner) return;
      const sec = el.dataset.sec, w = S.ui.week, wk = sec === 'last' ? add(w, -7) : w;
      const ps = promsOf(vtid, wk).filter((p) => PSEL.has(p.id)); if (!ps.length) return;
      modal('選択したアクションプランを削除しますか', '<span class="mdn">次の' + ps.length + '件を削除します。削除した記録は編集履歴に残ります。</span><ul class="mdlist">' + ps.map((p) => '<li>' + esc(lineOf(p) || '（未入力）') + '</li>').join('') + '</ul>', '削除する', () => {
        const ts = nowTs();
        ps.forEach((p) => {
          if (!S.prom[p.id]) return;
          const c = carryOf(p);
          if (c && c.auto && !resOf(c)) { delete S.prom[c.id]; delete S.pres[c.id]; }
          [p.wk, add(p.wk, 7)].forEach((x) => { const r = rec(p.tid, x, true); (r.log = r.log || []).push({ g: 'prom', f: 'prom_' + p.id, name: ME, email: SES.email || '', ts, text: 'アクションプラン「' + (lineOf(p) || '（未入力）') + '」を削除' }); });
          addLog(p.tid, 'アクションプラン「' + (lineOf(p) || '（未入力）') + '」を削除');
          delete S.prom[p.id]; delete S.pres[p.id]; PSEL.delete(p.id);
          touch(p.tid, p.wk);
        });
        save(); render();
        toast(ps.length === 1 ? 'アクションプランを削除しました' : 'アクションプランを' + ps.length + '件削除しました');
      }, true, 'キャンセル');
    },
    addProm(el) {
      // 書いていた行を先に閉じる（空の行はここで外れる）
      if (editing()) document.activeElement.blur();
      const tid = el.dataset.tid, w = S.ui.week, id = newId('q'); newProm(id, tid, w);
      S.ui.focus = pidOf(`prom.${id}.what`);
      render();
    },
    addT() { openAdd(); },
    orgMo(el) { OMO = orgStep(orgMo(), +el.dataset.d); OMD = TODAY.slice(0, 7); render(); },
    bdOpen(el) { const id = el.dataset.id; BDOPEN = BDOPEN === id ? '' : id; render(); const b = root.querySelector(`.bdc[data-id="${CSS.escape(id)}"]`); if (b) b.focus({ preventScroll: true }); },
    orgFold(el) { const n = orgNode(el.dataset.id), id = el.dataset.id; if (!n) return; const v = orgOn(n) ? 0 : 1; (S.ui.orgOpen = S.ui.orgOpen || {})[id] = v; save(); render(); const b = root.querySelector(`.ogt[data-id="${id}"]`); if (b) b.focus({ preventScroll: true }); },
    orgAdd(el) { if (ownerOnly()) orgAdd(el.dataset.kind, el.dataset.id || ''); },
    orgEdit(el) { if (ownerOnly()) orgEdit(el.dataset.id); },
    orgMemAdd(el) { if (ownerOnly()) orgMemAdd(el.dataset.id); },
    orgPer(el) { if (ownerOnly()) orgPer(el.dataset.tid); },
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
    mvMap() { if (ownerOnly()) openMvMap(); },
    mvTab(el) {
      S.ui.mvTab = el.dataset.v; save();
      root.querySelectorAll('.mvtabs [role="tab"]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.v === S.ui.mvTab)));
      root.querySelectorAll('[data-mvp]').forEach((p) => { p.hidden = p.dataset.mvp !== S.ui.mvTab; });
      const b = root.querySelector('.mvbig'), t = DS.trainee(vtid); if (b) b.hidden = !(S.ui.mvTab === 'day' && t && mvCalc(t, S.ui.week).days.length);
    },
    mvBig() {
      const t = DS.trainee(vtid), w = S.ui.week; if (!t) return;
      MV.nippo.openBig(t.name, mvCalc(t, w), listMo(w), () => { const b = root.querySelector('.mvbig'); if (b) b.focus({ preventScroll: true }); setTimeout(tryRemote, 0); });
    },
    blank() {
      if (rootOnly()) modal('試作データをすべて消して空から始めますか', `架空の新人と、アクションプラン・記入・メモ・編集履歴・AI壁打ちの履歴・月間目標をすべて消します。${Store.cloud ? '全員の画面が空になります。' : ''}招待メンバーはそのまま残ります。消した内容は元に戻せません。`, '消して空から始める', () => A.doBlank(), 1);
    },
    doBlank() {
      if (!rootOnly()) return;
      // 主担当の候補は招待メンバーの表示名だけを引き継ぐ（試作の担当者名は持ち込まない）
      const ppl = [...new Set(IV.list.map((x) => String(x.name || '').trim()).filter(Boolean))];
      const nx = blankState(ppl); keepNames(nx);
      Store.clear(); S = nx; S.master.gen = newGen(); S.ui = uiDefault(); remoteWait = null; normalize(); S.ui.week = CUR;
      doSave(); if (Store.flush) Store.flush();
      aiWipe(); nav('box', null, 'now'); render(); toast('試作データを消しました。「人を追加」から1人ずつ登録してください');
    },
    addCom(el) {
      // 入力欄の今の文字を読む（変換中・貼り付け直後・すぐ押したときも取りこぼさない）
      const tid = el.dataset.tid, k = `aside_${tid}`, ta = document.getElementById(pidOf(`ui.draft.${k}`));
      const txt = String((ta ? ta.value : S.ui.draft[k]) || '').trim();
      if (txt.length > LIM.text) { toast(`メモは${LIM.text}文字以内で書いてください`); return; }
      if (!txt) { if (ta) { ta.focus(); ta.classList.add('miss'); } toast('メモを書いてから「書き込む」を押してください'); return; }
      const id = newId('c'), blk = S.ui.comBlk === 'refl' ? '' : S.ui.comBlk || '';
      S.com[id] = { id, tid, wk: S.ui.week, by: 'user', name: ME, email: SES.email || '', text: txt, at: TODAY, ts: nowTs(), block: blk };
      // 絞り込み中で、書いたメモが隠れるときは「すべて」に戻す
      if (S.ui.comF != null && S.ui.comF !== 'all' && S.ui.comF !== blk) S.ui.comF = 'all';
      S.ui.draft[k] = ''; touch(tid, S.ui.week);
      COMPEND = Date.now(); const nb = MB.note; delete MB.note;
      clearTimeout(saveTimer); doSave(); if (Store.flush) Store.flush();
      render();
      const cml = root.querySelector('.cm .cml'), ci = root.querySelector('.cm [data-cid="' + id + '"]');
      if (cml) cml.scrollTop = cml.scrollHeight;
      if (ci) { ci.classList.add('newc'); if (!cml) ci.scrollIntoView({ block: 'nearest' }); setTimeout(() => ci.classList.remove('newc'), 2400); }
      if (nb) { const b = root.querySelector('[data-a="mbNote"]'); if (b) b.focus({ preventScroll: true }); }
      toast(nb ? `${wkL(S.ui.week)}のメモに書き込みました` : 'メモを書き込みました');
    },
    mbMo(el) { MB = { tid: vtid, mo: el.dataset.v }; render(); const b = root.querySelector('.mbm .on'); if (b) b.focus({ preventScroll: true }); },
    mbOpen(el) { MB = { tid: vtid, mo: root.querySelector('.mbm .on')?.dataset.v, w: el.dataset.w }; render(); const b = root.querySelector('[data-a="mbBack"]'); if (b) b.focus({ preventScroll: true }); },
    mbBack() { const w = MB.w; delete MB.w; render(); const b = root.querySelector(`[data-a="mbOpen"][data-w="${w}"]`); if (b) { b.scrollIntoView({ block: 'center' }); b.focus({ preventScroll: true }); } },
    mbEdit(el) { if (!WEEKS.includes(el.dataset.w)) return; S.ui.week = el.dataset.w; save(); nav('box', vtid, 'now'); render(); },
    mbNote() {
      if (MB.note) { A.mbNoteX(); return; }
      MB.note = true; render();
      const e = document.getElementById(pidOf(`ui.draft.aside_${vtid}`)); if (e) { e.focus({ preventScroll: true }); e.setSelectionRange(e.value.length, e.value.length); e.closest('.mbnote').scrollIntoView({ block: 'nearest' }); }
    },
    mbNoteX() { delete MB.note; render(); const b = root.querySelector('[data-a="mbNote"]'); if (b) b.focus({ preventScroll: true }); },
    range(el) { S.ui.range = el.dataset.v; save(); render(); },
    setCls(el) {
      const tid = el.dataset.tid, v = el.dataset.v;
      if (v) S.master.cls[tid] = v; else delete S.master.cls[tid];
      addLog(tid, v ? `区分を手動で${CLS[v]}に変更` : '区分を自動判定に戻した');
      save(); render();
    },
    calMo(el) { const t = DS.trainee(el.dataset.tid), w = S.ui.week, c = calMonths(t, w), mo = +el.dataset.d < 0 ? c.prev : c.next; if (!mo) return; CALM = { k: t.id + '|' + w, mo }; render(); const q = (d) => root.querySelector(`#mcal [data-d="${d}"]:not([disabled])`), f = q(el.dataset.d) || q(-el.dataset.d); if (f) f.focus({ preventScroll: true }); },
    reason(el) { const d = S.ui.end[el.dataset.tid]; d.reason = d.reason === el.dataset.v ? '' : el.dataset.v; document.getElementById('reasons')?.classList.remove('miss'); render(); }, // 同じ理由をもう一度押すと外れる。ここでは保存しない
    endIt(el) {
      const tid = el.dataset.tid, t = DS.trainee(tid), d = S.ui.end[tid];
      if (!d.reason) { const r = document.getElementById('reasons'); r.classList.add('miss'); r.querySelector('button').focus(); r.scrollIntoView({ block: 'center' }); toast('管理を終了する理由を選んでください'); return; }
      if (!d.end) { document.getElementById(pidOf(`ui.end.${tid}.end`))?.focus(); toast('管理を終える日を入れてください'); return; }
      if (d.end > TODAY) { document.getElementById(pidOf(`ui.end.${tid}.end`))?.focus(); toast('管理を終える日は、今日までの日付を入れてください'); return; }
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
    reset() { if (rootOnly()) modal('初期データに戻しますか', (S.master.blank ? '登録した新人と、その記録がすべて消えます。' : '') + (Store.cloud ? '全員で共有している入力はすべて消え、全員の画面が最初の架空データに戻ります。元に戻せません。' : 'このブラウザに保存した入力はすべて消え、最初の架空データに戻ります。'), '初期データに戻す', () => A.doReset(), 1); },
    doReset() { if (!rootOnly()) return; const nx = MV.initialState(); keepNames(nx); Store.clear(); S = nx; S.master.gen = newGen(); S.ui = uiDefault(); remoteWait = null; normalize(); doSave(); if (Store.flush) Store.flush(); aiWipe(); nav('box', null, 'now'); render(); toast('初期データに戻しました'); },
    syncRetry() { doSave(); if (Store.flush) Store.flush(); },
    logout() { flush(); if (Store.flush) Store.flush(); try { history.replaceState(null, '', cleanUrl()); } catch (e) { /* 履歴が使えなくてもログアウトはできる */ } opts.signOut && opts.signOut(); },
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
      const role = IV.role === 'admin' ? 'admin' : 'leader';
      INV.add(em, nm, role).then(() => {
        // リーダーの表示名は主担当の候補として、全員で共有する（管理者は候補にしない）
        if (nm && !(S.master.people || []).includes(nm)) { S.master.people = (S.master.people || []).concat(nm); save(); }
        if (nm && role === 'leader' && S.master.opts && !optsOf('main').includes(nm)) { S.master.opts.main = optsOf('main').concat(nm); save(); }
        IV.email = ''; IV.name = ''; IV.role = 'leader'; toast(`${nm || em}を${ROLE[role]}として招待に追加しました`); loadInvites(); render(); }, (e) => toast(invNg(e, '招待を追加')));
    },
    /** 表示名の変更。主担当は表示名で見分けているため、担当の新人と主担当の候補の名前も一緒にそろえる（そろえないと、本人が編集できなくなる） */
    invName(el) {
      if (!INV || !ownerOnly() || IV.st !== 'ok') return;
      const em = el.dataset.em, own = em === OWNER, x = own ? { email: OWNER, name: ownNm() } : IV.list.find((i) => i.email === em); if (!x) return;
      const old = String(x.name || '').trim(), nm = String(IV.ed[em] ?? old).trim().replace(/\s+/g, ' ').slice(0, LIM.name);
      if (nm === old) { delete IV.ed[em]; render(); return; }
      if (!nm) { toast('表示名を入れてください'); return; }
      const others = IV.list.filter((i) => i.email !== em && i.email !== OWNER).map((i) => i.name).concat(own ? [] : ownNm()).map((n) => String(n || '').trim());
      if (others.includes(nm)) { toast('同じ表示名の人がいます。リーダーを名前で見分けるため、別の名前にしてください'); return; }
      const save1 = own ? Promise.resolve() : INV.setName(em, nm, x.role);
      IV.st = 'saving';
      save1.then(() => {
        IV.st = 'ok'; if (own) S.master.ownerName = nm; else x.name = nm;
        delete IV.ed[em];
        if (old && !others.includes(old)) renameMain(old, nm);
        if (old) S.master.oldNames = [...new Set((S.master.oldNames || []).concat(old))]; // 前の名前も、AIに送る前に伏せる
        if (em === SES.email) ME = nm;
        DS.useLocal(S.master); clearTimeout(saveTimer); doSave(); render();
        toast(`表示名を「${nm}」に変えました${em === SES.email ? '' : '。本人の画面は、開き直すと切り替わります'}`);
      }, (e) => { IV.st = 'ok'; toast(invNg(e, '表示名を変更')); });
    },
    invRole(el) {
      if (!INV || !ownerOnly()) return;
      const em = el.dataset.em, to = el.dataset.v === 'admin' ? 'admin' : 'leader', x = IV.list.find((i) => i.email === em);
      if (!x || em === OWNER || em === SES.email) return;
      const who = x.name || em, can = to === 'admin' ? '全員の記録の編集、メンバーの招待と権限の変更、人の削除、壁打ち前の入力の見比べができるようになります。' : '全員の記録を見られますが、編集できるのは自分のグループのメンバーだけになります。メンバーの管理、人の削除、壁打ち前の入力の見比べはできなくなります。';
      modal(`${who}を${ROLE[to]}に変更しますか`, `${can}本人の画面は、開き直すと切り替わります。`, `${ROLE[to]}に変更する`, () => {
        INV.setRole(em, to).then(() => {
          // 主担当の候補も権限に合わせる：リーダーにした人は加え、管理者にした人は保存のときに外れる
          x.role = to;
          const nm = String(x.name || '').trim();
          if (nm && to === 'leader' && S.master.opts && !optsOf('main').includes(nm)) S.master.opts.main = optsOf('main').concat(nm);
          if (nm) { clearTimeout(saveTimer); doSave(); }
          toast(`${who}を${ROLE[to]}に変更しました`); loadInvites(); render(); }, (e) => toast(invNg(e, '権限を変更')));
      });
    },
    invDel(el) {
      if (!INV || !ownerOnly()) return;
      const em = el.dataset.em, x = IV.list.find((i) => i.email === em) || { email: em };
      if (em === OWNER || em === SES.email) return;
      modal(`${x.name || em}の招待を外しますか`, `${esc(em)} でログインしても、このアプリを使えなくなります。入力済みの記録は消えません。`, '招待を外す', () => {
        INV.remove(em).then(() => { toast(`${x.name || em}の招待を外しました`); loadInvites(); render(); }, (e) => toast(invNg(e, '招待を外すことが')));
      }, 1);
    },
  };

  // 新人の記録を変える操作は、編集できる人だけに通す
  EDA.forEach((a) => {
    const run = A[a];
    A[a] = (el) => { const d = (el && el.dataset) || {}, tid = d.tid || (S.prom[d.id] || {}).tid || ((S.recBoxes || {})[d.id] || {}).traineeId || vtid; if (!roStop(tid)) return run(el); };
  });

  /* ---------- イベント ---------- */
  root.addEventListener('click', (e) => {
    const el = e.target.closest('[data-a]');
    if (SHEET && el && ['addT', 'mvMap', 'delPpl', 'prMonth', 'reset'].includes(el.dataset.a)) shSet(''); // 確認や入力の画面を開く前にシートを閉じる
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
    // 以前の完了条件をつなげて出している行：書き直した時点で1つの文にまとめ、履歴の「前の内容」にも残す
    const q0 = pw0 != null && !MOB && el.classList.contains('pt') ? S.prom[path.split('.')[1]] : null, cond0 = q0 && !blankV(q0.cond) ? q0.cond : null;
    if (cond0 != null) { if (path in focusPrev) focusPrev[path] = lineOf(q0); delete q0.cond; }
    setP(path, v);
    if (path.startsWith('master.targets.')) markTg(path.slice('master.targets.'.length), v);
    const m = path.match(/^prom\.(\w+)\./);
    if (m && S.prom[m[1]]) { const p = S.prom[m[1]]; delete p.auto; delete p.fresh; touch(p.tid, p.wk);
      if (/\.what$/.test(path)) { const c = carryOf(p); if (c && (c.auto || (pw0 != null && c.what === pw0)) && c.what !== p.what) { c.what = p.what; if (cond0 != null && c.cond === cond0) delete c.cond; touch(c.tid, c.wk); } } }
    const pm = path.match(/^pres\.(\w+)\./);
    if (pm && S.prom[pm[1]]) touch(S.prom[pm[1]].tid, add(S.prom[pm[1]].wk, 7));
    const wm = path.match(/^wk\.(\w+)\|([\d-]+)\./);
    if (wm) touch(wm[1], wm[2]);
    save(); aiGate();
    const sd = document.getElementById('savedat'); if (sd && (m || pm || wm)) sd.textContent = `${md(TODAY)} 保存済み`;
    if (el.tagName === 'TEXTAREA') { el.style.height = 'auto'; el.style.height = el.scrollHeight + 2 + 'px'; }
  }
  root.addEventListener('input', (e) => { if (e.target.id === 'srchq') { SQ = e.target.value; applyQ(); } });
  root.addEventListener('input', (e) => { const iv = e.target.closest('[data-iv]'); if (iv) { IV[iv.dataset.iv] = iv.value; iv.classList.remove('miss'); return; } });
  root.addEventListener('input', (e) => { const n = e.target.closest('[data-ivn]'); if (n) { IV.ed[n.dataset.ivn] = n.value; n.parentNode.querySelector('button').disabled = n.value.trim() === n.dataset.was; } });
  root.addEventListener('keydown', (e) => { const n = e.target.closest('[data-ivn]'); if (n && e.key === 'Enter' && !e.isComposing) { e.preventDefault(); n.parentNode.querySelector('button').click(); } });
  root.addEventListener('keydown', (e) => { const iv = e.target.closest('[data-iv]'); if (iv && e.key === 'Enter' && !e.isComposing) { e.preventDefault(); A.invAdd(); } });
  root.addEventListener('input', (e) => { const el = e.target.closest('[data-b]'); if (el && el.tagName !== 'SELECT' && el.dataset.t !== 'date') onEdit(el); });
  root.addEventListener('change', (e) => {
    const el = e.target;
    if (el.dataset && el.dataset.num) { saveNum(el); return; }
    if (el.dataset && el.dataset.sup) { saveSup(el); return; }
    if (el.dataset && el.dataset.org) { saveOrg(el); return; }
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
  // 翌週のアクションプランの行に入ったとき：最初から出ている1行目の記録を作る
  root.addEventListener('focusin', (e) => {
    const el = e.target, row = el.classList && el.matches('.pt, .pf2') && el.closest('.pr'); if (!row) return;
    const id = row.dataset.pid;
    if (row.dataset.draft && !S.prom[id]) { newProm(id, row.dataset.draft, S.ui.week); const c = row.querySelector('.pck input'); if (c) c.disabled = false; }
  });
  // 「追加」を押した瞬間に空の行が消えて、ボタンの位置がずれるのを防ぐ
  root.addEventListener('mousedown', (e) => { if (e.target.closest('[data-a="addProm"]')) e.preventDefault(); });
  root.addEventListener('focusin', (e) => { const el = e.target; if (el.dataset && el.dataset.b && TRACKED.test(el.dataset.b) && !(el.dataset.b in focusPrev)) focusPrev[el.dataset.b] = getP(el.dataset.b) ?? ''; });
  function commitFocused(path) {
    if (!(path in focusPrev)) return;
    const prev = focusPrev[path]; delete focusPrev[path];
    if (commitEdit(path, prev)) save();
  }
  root.addEventListener('focusout', (e) => {
    setTimeout(tryRemote, 0);
    setTimeout(schedMarks, 0);
    const el = e.target;
    const was = el.dataset && el.dataset.b ? focusPrev[el.dataset.b] : null;
    if (el.dataset && el.dataset.b && el.tagName !== 'SELECT') commitFocused(el.dataset.b);
    if (!el.dataset || !el.dataset.b) return;
    const m = el.dataset.b.match(MOB ? /^prom\.(\w+)\.(what|cond|due)$/ : /^prom\.(\w+)\.what$/), q = m && S.prom[m[1]];
    if (el.type === 'date' && el.closest('.mdate')) el.closest('.mdate').classList.toggle('em', !el.value);
    // スマホは欄が3つあるので、同じ行の中を移る間と、ほかの欄に記入がある間は行を残す
    if (MOB && q && ((e.relatedTarget && el.closest('.pr') && el.closest('.pr').contains(e.relatedTarget)) || !blankV(q.cond) || !blankV(q.due))) return;
    if (m && S.prom[m[1]] && !String(S.prom[m[1]].what || '').trim()) {
      const p = S.prom[m[1]], fresh = p.fresh || (MOB && blankV(was)); if (!blankV(was) && (!MOB || m[2] === 'what')) p.what = was; // 取り消したら、消す前の文に戻す
      const s = snap();
      delete S.prom[p.id]; delete S.pres[p.id]; save();
      const row = document.getElementById('pr_' + p.id); if (row && row.parentElement.matches('.pl') && !promsOf(p.tid, p.wk).length) row.outerHTML = draftRow(p.tid, p.wk); else if (row) row.remove();
      if (!fresh) toast('アクションプランの文を消したので、そのアクションプランを外しました', s);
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
    if ((Store.pending && Store.pending()) || AILOG.pending() || (LDS && LDS.pending())) { e.preventDefault(); e.returnValue = ''; }
  });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flush(); else dayTurn(); });
  setInterval(dayTurn, 60000);
  if (Store.cloud) { Store.onRemote = applyRemote; Store.onPeek = (x) => { if (carryDeleted(x, S)) save(); }; }

  /* 録音データ：タイトルとメモの変更（編集履歴を残す）、ファイルの選択・ドラッグ・貼り付け */
  root.addEventListener('change', (e) => {
    const el = e.target;
    if (el.dataset && el.dataset.rb) {
      const o = recField(el); if (!o) return;
      const v = String(el.value || '').trim(), prev = o.key in RPREV ? RPREV[o.key] : o.get(); delete RPREV[o.key];
      if (prev === v) { if (o.get() !== v) { o.set(v); save(); } return; }
      const b = o.set(v), ts = nowTs();
      (b.log = b.log || []).push({ f: el.dataset.f, name: ME, email: SES.email || '', ts, prev, next: v });
      b.updatedAt = ts; b.updatedBy = ME; save();
      setTimeout(refreshRec, 0);
      return;
    }
    if (el.dataset && el.dataset.recf) { const fl = [...(el.files || [])]; el.value = ''; recUpload(el.dataset.recf, fl); return; }
    if (el.dataset && el.dataset.a2 === 'comBlk') { S.ui.comBlk = el.value; save(); return; }
    if (el.dataset && el.dataset.a2 === 'mbYear') { const t = DS.trainee(vtid), m = t && mbMonths(t).filter((x) => x.startsWith(el.value)).pop(); if (m) { MB = { tid: vtid, mo: m }; render(); } return; }
    if (el.dataset && el.dataset.a2 === 'comF') { S.ui.comF = el.value; save(); render(); return; }
    
  });
  root.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !e.isComposing && MB.note && e.target.closest('.mbsum')) A.mbNoteX(); });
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
    const el = e.target; if (!el.dataset) return;
    if (el.dataset.rnew) { rnewOf(el.dataset.tid)[el.dataset.rnew] = el.value; el.classList.remove('bad'); return; }
    if (!el.dataset.rb) return;
    const o = recField(el); if (!o) return;
    if (!(o.key in RPREV)) RPREV[o.key] = o.get();
    o.set(el.value); save();
  });
  root.addEventListener('dragover', (e) => { const z = e.target.closest && e.target.closest('[data-rdz]'); if (z) { e.preventDefault(); z.classList.add('over'); } });
  root.addEventListener('dragleave', (e) => { const z = e.target.closest && e.target.closest('[data-rdz]'); if (z) z.classList.remove('over'); });
  root.addEventListener('drop', (e) => { const z = e.target.closest && e.target.closest('[data-rdz]'); if (!z) return; e.preventDefault(); z.classList.remove('over'); const fl = [...((e.dataTransfer && e.dataTransfer.files) || [])]; if (fl.length) recUpload(z.dataset.rdz, fl); });
  root.addEventListener('keydown', (e) => { if (e.key !== 'Enter' || e.isComposing) return; const d = e.target.dataset || {}; if (d.rnew === 'url') { e.preventDefault(); const b = e.target.closest('.radd').querySelector('[data-a="recUrl"]'); if (b) b.click(); } else if (d.rnew === 'title') e.preventDefault(); });
  root.addEventListener('compositionstart', (e) => { if (e.target.closest('#recsec')) RCOMP = true; });
  document.addEventListener('compositionend', () => { RCOMP = false; });
  document.addEventListener('focusout', () => { RCOMP = false; });
  // 貼り付け：音声ファイルは「今週の面談」のどこでも、URLは録音データの枠を選んでいるときに登録する。入力欄への文字の貼り付けは変えない
  document.addEventListener('paste', (e) => {
    const z = root.querySelector('#recsec .radd'); if (!z || document.querySelector('.modal') || !e.clipboardData) return;
    const fl = [...(e.clipboardData.files || [])], au = fl.filter(MV.recIsAudio), at = z.contains(e.target), tid = z.dataset.rdz;
    if (roOnly(tid)) return;
    if (au.length || (at && fl.length)) { e.preventDefault(); recUpload(tid, au.length ? au : fl); return; }
    if (!at || e.target.matches('input')) return;
    const u = String(e.clipboardData.getData('text') || '').trim();
    if (u) { e.preventDefault(); recAddUrl(tid, u); }
  });

  // リーダー表示中の帯。画面の描き直しでは消えないように、#app の外に置く
  if (PV) {
    const el = document.createElement('div'); el.id = 'pvbar'; el.setAttribute('role', 'status');
    el.innerHTML = `<p><b>リーダー表示中（<span>${esc(ME)}</span>さんの画面）</b><em>保存されません</em></p><button type="button" class="btn">管理者に戻る</button>`;
    el.querySelector('button').addEventListener('click', () => opts.leaderBack());
    document.body.prepend(el); document.body.classList.add('pv');
    root.addEventListener('change', (e) => { if (e.target.matches('[data-b],[data-num],[data-rb]')) toast(MV.PV_NOTE); });
  }
  MV.app = { reset: A.reset, state: () => S, applyRemote };
  startNav();
  if (INV) loadInvites(); // 管理者の表示名を確かめて、以前の選択肢から外す
  render();
  if (migrated) { doSave(); toast('以前の保存内容を新しい形式に移しました'); }
  else if (!Store.memoryOnly && (endWipe || !Store.load())) doSave();
 };
})();
