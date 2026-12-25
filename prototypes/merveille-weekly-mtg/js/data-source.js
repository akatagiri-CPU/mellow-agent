/*
 * 接続レイヤー：既存アプリ（新人一覧・担当者・日報）から取得する値はすべてここを通す。
 * 本番接続時は、この各関数の中身を既存API／DB取得に置き換える。画面側（app.js）は変更不要にする。
 *
 * 未確認事項（試作では推測で実装していない）
 *  - 生産性の定義・単位：未確認。prod は日報から渡される値をそのまま表示するだけで、計算しない。
 *  - 着地予測：日報から算出済みの値（fc）を受け取る想定。試作では架空の値を入れている。
 */
(function () {
  const MV = (window.MV = window.MV || {});
  const X = MV.seedExternal;
  // 画面から登録・編集した新人と月間目標（試作ではブラウザ内保存。本番は既存アプリの登録機能に書き込む）
  // local.blank が true のときは「空から始めた」実運用：試作の新人・日報・目標は使わず、今日と週は端末の日付から決める
  let local = { added: {}, edits: {}, targets: {} };
  const blank = () => !!local.blank;
  // 画面で削除した人（master.deleted に印がある人）は、試作データの人も追加した人も、どこにも出さない
  const merged = () => [
    ...(blank() ? [] : X.trainees.map((t) => Object.assign({}, t, (local.edits || {})[t.id] || {}))),
    ...Object.values(local.added || {}).map((t) => Object.assign({}, t, (local.edits || {})[t.id] || {})),
  ].filter((t) => !Object.hasOwn(local.deleted || {}, t.id));
  const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  /** その日を含む週の月曜 */
  const monday = (s) => { const d = new Date(s + 'T00:00'); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return iso(d); };
  const realToday = () => iso(new Date());
  /** 実運用の週：空から始めた週の月曜から、今週の月曜まで。MV日報の過去分（直近3か月まで）が入っていれば、その最初の週から */
  function realWeeks() {
    const cur = monday(realToday());
    let w = local.since && local.since <= cur ? monday(local.since) : cur;
    const lim = new Date(w + 'T00:00'); lim.setDate(lim.getDate() - 100);
    const min = iso(lim);
    Object.keys(local.metrics || {}).forEach((k) => { const x = k.slice(-10); if (/^\d{4}-\d{2}-\d{2}$/.test(x) && x < w && x >= min && monday(x) === x) w = x; });
    const out = [];
    while (w <= cur && out.length < 260) { out.push(w); const d = new Date(w + 'T00:00'); d.setDate(d.getDate() + 7); w = iso(d); }
    return out;
  }
  const num = (v) => typeof v === 'number' && isFinite(v);
  /** その人だけの月間目標（画面で入れた値 → 試作の値）。無ければ null */
  const own = (tid, month) => {
    const k = `${tid}|${month}`, T = local.targets || {};
    const v = k in T ? T[k] : blank() ? null : X.targets[k] ?? null;
    return num(v) ? v : null;
  };
  /** 全員共通の月間目標：その月の値、無ければそれより前で一番新しい月の値 */
  const common = (month) => {
    const G = local.tgdef || {};
    const k = Object.keys(G).filter((m) => m <= month && num(G[m])).sort().pop();
    return k ? G[k] : null;
  };

  MV.DataSource = {
    get sourceLabel() { return blank() ? '実運用' : '試作データ'; },
    today: () => (blank() ? realToday() : X.today),
    weeks: () => (blank() ? realWeeks() : X.weeks.slice()),
    monday,
    realToday,
    users: () => X.users,
    user: (id) => X.users.find((u) => u.id === id) || null,
    /** 画面からの登録内容（master）を接続する。本番では不要（既存アプリが正） */
    useLocal(m) { local = m; },
    trainees: () => merged(),
    trainee: (id) => merged().find((t) => t.id === id) || null,
    /** 月間目標（対象者・対象月別）。その人の値が無ければ全員共通の値。どちらも無ければ null */
    target: (tid, month) => { const v = own(tid, month); return v != null ? v : common(month); },
    ownTarget: own,
    commonTarget: common,
    /**
     * 週の面談で見る日報の集計。取得できない場合は null。
     * { month: 対象月, prod: 生産性, wins: その週の獲得件数, cum: 月間累計の獲得件数, worked: 実稼働日数, planned: 予定稼働日数,
     *   face: 対面件数（月間累計）, inHome: 宅内商談件数（月間累計）, fc: 着地予測, asOf: 何日までの日報か }
     * 個々の値が null の場合は「未入力」「未算出」として扱い、ゼロ扱いしない。
     */
    // 日報の取り込みで入れた値は master.metrics に持ち、試作の日報の値より優先する（空から始めた実運用でも使う）
    /** MV日報の1か月分の実績（自動集計が master.mv に入れる）。無ければ、試作のときだけ見本を返す */
    mv: (tid, month) => { const k = `${tid}|${month}`; return (local.mv || {})[k] || (blank() ? null : (X.mv || {})[k]) || null; },
    metric: (tid, week) => {
      const k = `${tid}|${week}`, base = blank() ? null : X.metrics[k] || null, ov = (local.metrics || {})[k];
      return ov ? Object.assign({}, base || {}, ov) : base;
    },
  };
})();
