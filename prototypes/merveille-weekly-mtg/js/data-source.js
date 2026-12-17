/*
 * 接続レイヤー：既存アプリ（新人一覧・担当者・日報）から取得する値はすべてここを通す。
 * 本番接続時は、この各関数の中身を既存API／DB取得に置き換える。画面側（app.js）は変更不要にする。
 *
 * 未確認事項（試作では推測で実装していない）
 *  - 生産性の定義・単位：未確認。prod は日報から渡される値をそのまま表示するだけで、計算しない。
 *  - 日報の取得方法・更新日時・対象期間：未確認。updatedAt はスナップショット取得日時の想定。
 */
(function () {
  const MV = (window.MV = window.MV || {});
  const X = MV.seedExternal;
  // 画面から登録・編集した新人と月間目標（試作ではブラウザ内保存。本番は既存アプリの登録機能に書き込む）
  let local = { added: {}, edits: {}, targets: {} };
  const merged = () => [
    ...X.trainees.map((t) => Object.assign({}, t, local.edits[t.id] || {})),
    ...Object.values(local.added),
  ];

  MV.DataSource = {
    linked: false, // true にすると「未連携」表示を外す
    sourceLabel: '試作データ',
    productivity: { label: '生産性', unit: '', definitionConfirmed: false },

    weeks: () => X.weeks.slice(),
    users: () => X.users,
    user: (id) => X.users.find((u) => u.id === id) || null,
    orgs: () => X.orgs,
    assignments: () => X.assignments,
    /** 画面からの登録内容（master）を接続する。本番では不要（既存アプリが正） */
    useLocal(m) { local = m; },
    trainees: () => merged(),
    trainee: (id) => merged().find((t) => t.id === id) || null,
    org: (id) => X.orgs.find((o) => o.id === id) || null,

    /** 月間目標（対象者・対象月別）。未設定は null */
    target: (tid, month) => (local.targets[`${tid}|${month}`] ?? X.targets[`${tid}|${month}`] ?? null),

    /**
     * 週の月曜時点の日報集計スナップショット。取得できない場合は null。
     * { cum: 当月累計獲得件数, worked: 実稼働日数, planned: 当月予定稼働日数,
     *   prod: 生産性（定義未確認）, face: 前週の対面件数, inHome: 前週の宅内商談件数, updatedAt }
     * 個々の値が null の場合は「未連携」として扱い、ゼロ扱いしない。
     */
    metric: (tid, week) => X.metrics[`${tid}|${week}`] || null,
  };
})();
