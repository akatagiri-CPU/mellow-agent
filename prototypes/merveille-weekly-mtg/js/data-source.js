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
  let local = { added: {}, edits: {}, targets: {} };
  const merged = () => [
    ...X.trainees.map((t) => Object.assign({}, t, local.edits[t.id] || {})),
    ...Object.values(local.added).map((t) => Object.assign({}, t, local.edits[t.id] || {})),
  ];

  MV.DataSource = {
    sourceLabel: '試作データ',
    today: () => X.today,
    weeks: () => X.weeks.slice(),
    users: () => X.users,
    user: (id) => X.users.find((u) => u.id === id) || null,
    /** 画面からの登録内容（master）を接続する。本番では不要（既存アプリが正） */
    useLocal(m) { local = m; },
    trainees: () => merged(),
    trainee: (id) => merged().find((t) => t.id === id) || null,
    /** 月間目標（対象者・対象月別）。未設定は null */
    target: (tid, month) => {
      const k = `${tid}|${month}`;
      return k in local.targets ? local.targets[k] : X.targets[k] ?? null;
    },
    /**
     * 週の面談で見る日報の集計。取得できない場合は null。
     * { month: 対象月, prod: 生産性, wins: その週の獲得件数, cum: 月間累計の獲得件数, worked: 実稼働日数, planned: 予定稼働日数,
     *   face: 対面件数（月間累計）, inHome: 宅内商談件数（月間累計）, fc: 着地予測, asOf: 何日までの日報か }
     * 個々の値が null の場合は「未入力」「未算出」として扱い、ゼロ扱いしない。
     */
    metric: (tid, week) => X.metrics[`${tid}|${week}`] || null,
  };
})();
