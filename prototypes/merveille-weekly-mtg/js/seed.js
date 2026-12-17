/*
 * 試作データ（すべて架空）。実在の新人情報は含みません。
 * 「外部データ」= 既存アプリ・日報から取得する想定の値（data-source.js 経由でのみ参照）
 * 「アプリ記録」= 週次MTGで新たに保存する記録（store.js で保存）
 */
(function () {
  const MV = (window.MV = window.MV || {});

  const WEEKS = ['2026-11-30', '2026-12-07', '2026-12-14', '2026-12-21'];
  // 各週の月曜時点で取得できる日報の集計（前週金曜まで）
  const WORKED = { '2026-11-30': 18, '2026-12-07': 4, '2026-12-14': 9, '2026-12-21': 14 };

  // code, 氏名, 入社日, 月間目標[11月,12月], 1日あたり獲得の試作値[11月,12月], 生産性の試作値[週ごと], 対面件数[週ごと], 宅内商談件数[週ごと], サブ担当
  const T = [
    ['A', '浅野 遥人', '2026-10-01', [11, 12], [0.5, 0.45], [0.46, 0.44, 0.42, 0.43], [95, 90, 100, 98], [3, 2, 2, 2], 'u3'],
    ['B', '馬場 優花', '2026-10-01', [11, 12], [0.6, 0.7], [0.66, 0.7, 0.72, 0.73], [80, 85, 82, 84], [4, 4, 5, 5], 'u3'],
    ['C', '千葉 海斗', '2026-09-16', [12, 12], [0.7, 0.75], [0.78, 0.79, 0.8, 0.81], [88, 90, 92, 90], [5, 5, 6, 5], 'u4'],
    ['D', '土屋 莉子', '2026-10-15', [9, 10], [0.4, 0.35], [0.4, 0.39, 0.38, 0.41], [70, 72, 75, 78], [2, 2, 2, 3], 'u3'],
    ['E', '江口 大翔', '2026-11-04', [6, 8], [0.3, 0.3], [0.44, 0.45, 0.45, 0.46], [60, 65, 66, 70], [2, 2, 2, 3], 'u4'],
    ['F', '藤井 紗季', '2026-09-16', [12, 14], [0.4, 0.8], [0.6, 0.74, 0.78, 0.79], [90, 92, 95, 94], [3, 5, 5, 6], 'u4'],
    ['G', '五十嵐 蓮', '2026-09-16', [13, 14], [0.65, 0.6], [0.57, 0.56, 0.55, 0.56], [85, 84, 86, 85], [4, 4, 4, 4], 'u3'],
    ['H', '堀 美咲', '2026-11-04', [6, 8], [0.4, 0.45], [0.58, 0.59, 0.6, 0.61], [70, 72, 74, 75], [3, 3, 3, 4], 'u4'],
    ['I', '井上 陸', '2026-11-17', [3, 6], [0.2, 0.25], [0.39, 0.4, 0.4, 0.41], [50, 55, 58, 60], [1, 2, 2, 2], 'u3'],
    ['J', '城田 花音', '2026-12-01', [null, 5], [0, 0.3], [null, 0.56, 0.58, 0.59], [null, 40, 52, 55], [null, 1, 2, 2], 'u4'],
    ['K', '久保 悠真', '2026-10-15', [11, 12], [0.55, 0.55], [null, null, null, null], [80, 78, 80, 82], [3, 3, 3, 3], 'u3'],
    ['L', '林田 結衣', '2026-10-01', [11, 12], [0.6, 0.65], [0.66, 0.67, 0.68, 0.68], [82, 84, 85, 86], [4, 4, 4, 5], 'u4'],
    ['M', '宮本 颯', '2026-11-17', [3, 6], [0.3, 0.35], [0.46, 0.47, 0.47, 0.48], [52, 56, 60, 62], [2, 2, 2, 2], 'u3'],
    ['N', '野村 心春', '2026-12-01', [null, 5], [0, 0.2], [null, 0.4, 0.41, 0.42], [null, 38, 50, 52], [null, 1, 1, 1], 'u4'],
    ['O', '小田 湊', '2026-09-16', [13, 14], [0.8, 0.85], [0.86, 0.87, 0.88, 0.88], [95, 96, 98, 97], [6, 6, 7, 6], 'u3'],
  ];

  function plannedDays(join, month) {
    if (month === '2026-11') return join >= '2026-11-17' ? 10 : join >= '2026-11-04' ? 16 : 19;
    return 19;
  }
  function workedDays(join, wk) {
    if (wk === '2026-11-30') return join >= '2026-11-17' ? 9 : join >= '2026-11-04' ? 15 : 18;
    return WORKED[wk];
  }

  const trainees = [];
  const targets = {}; // `${tid}|${YYYY-MM}` -> 件数
  const metrics = {}; // `${tid}|${week}` -> snapshot
  T.forEach((r, i) => {
    const [code, name, join, tg, rate, prod, face, inHome, sub] = r;
    const id = 't' + String(i + 1).padStart(2, '0');
    trainees.push({
      id, code, name, join, orgId: 'o1', mainId: 'u2', subId: sub,
      next: code === 'A' ? '同行でのトーク確認' : '週次面談', nextDue: '2026-12-18',
      kpi: { label: '宅内商談率', std: 0.05, provisional: true },
    });
    if (tg[0] != null) targets[`${id}|2026-11`] = tg[0];
    targets[`${id}|2026-12`] = tg[1];
    WEEKS.forEach((wk, wi) => {
      const month = wk === '2026-11-30' ? '2026-11' : '2026-12';
      if (join > (month === '2026-11' ? '2026-11-27' : '2026-12-31')) return;
      const worked = workedDays(join, wk);
      const r0 = month === '2026-11' ? rate[0] : rate[1];
      metrics[`${id}|${wk}`] = {
        cum: Math.round(r0 * worked),
        worked: code === 'M' && wk === '2026-12-14' ? null : worked, // 日報欠損の例
        planned: plannedDays(join, month),
        prod: prod[wi],
        face: face[wi],
        inHome: inHome[wi],
        updatedAt: wk + 'T06:00',
      };
    });
  });

  MV.seedExternal = {
    users: [
      { id: 'u1', name: '片桐', role: 'coach' },
      { id: 'u2', name: '原', role: 'manager' },
      { id: 'u3', name: '田辺', role: 'senior' },
      { id: 'u4', name: '森', role: 'senior' },
    ],
    orgs: [{ id: 'o1', name: '営業部（新人育成）' }, { id: 'o2', name: '営業部（2課）' }],
    assignments: [
      { id: 'as1', orgId: 'o1', managerId: 'u2', coachId: 'u1', from: '2026-09-01', to: null, traineeIds: trainees.map((t) => t.id) },
    ],
    trainees, targets, metrics, weeks: WEEKS,
  };

  /* ---------- アプリ記録の初期値 ---------- */
  MV.initialState = function () {
    const ext = MV.seedExternal;
    const tid = (code) => ext.trainees.find((t) => t.code === code).id;
    const ref = (m) => (m && m.cum != null && m.worked > 0 && m.planned != null ? m.cum / m.worked * m.planned : null);
    const r1 = (v) => Math.round(v * 10) / 10;
    function forecasts(wk, skip, override) {
      const out = {};
      ext.trainees.forEach((t) => {
        if (skip.includes(t.code)) return;
        const m = ext.metrics[`${t.id}|${wk}`];
        const v = ref(m);
        if (v == null) return;
        out[t.id] = { value: r1(v), at: wk + 'T09:00' };
      });
      Object.entries(override || {}).forEach(([code, f]) => (out[tid(code)] = f));
      return out;
    }
    const cls = (o) => Object.fromEntries(Object.entries(o).map(([code, v]) => [tid(code), v]));
    const A = tid('A'), D = tid('D'), E = tid('E'), F = tid('F');

    const analyses = {};
    analyses[`2026-11-30:${F}`] = {
      wk: '2026-11-30', tid: F,
      draft: {
        gap: '11月の着地見込み7件。目標12件に対し5件不足。',
        hyp: '商品説明が長く、顧客の要望を聞く前に提案に入っている。',
        evid: '定量：宅内商談率3.2%。定性：同行で要件確認の質問が1問だけだった。',
        plan: '原が毎朝、要件確認の質問を一緒に考える。',
        expect: '12/7までに要件確認の質問を3問以上できる。',
        verify: '',
      },
      coach: { zure: '質問を「考える」だけでは現場で再現できない。', shiten: '型を固定して反復練習する視点が不足。' },
      final: {
        gap: '11月の着地見込み7件。目標12件に対し5件不足。',
        hyp: '商品説明が長く、顧客の要望を聞く前に提案に入っている。',
        evid: '定量：宅内商談率3.2%。定性：同行で要件確認の質問が1問だけだった。',
        plan: 'ロープレで初回訪問の最初の3問を固定し、毎朝練習する。',
        expect: '12/7までに、同行時に3問を聞いてから提案に入れる。',
        verify: '',
      },
      dec: { owner: 'u2', due: '2026-12-04', cond: '5営業日すべて練習を実施', verifyDate: '2026-12-07', criteria: '同行で3問を聞いてから提案に入れたか／獲得件数' },
      decisionId: 'd1',
    };
    analyses[`2026-12-07:${D}`] = {
      wk: '2026-12-07', tid: D,
      draft: {
        gap: '12月の着地見込み4.8件。目標10件に対し5.2件不足。',
        hyp: '断られた後に会話を続けられず、訪問を終えている。',
        evid: '定量：宅内商談率2.8%。定性：日報に「断られた」の記載が多い。',
        plan: '断り文句への切り返しを原が資料で説明する。',
        expect: '12/16までに宅内商談を週3件。',
        verify: '',
      },
      coach: { zure: '資料の説明だけでは口に出せるようにならない。', shiten: '先輩との反復と、録音での確認が抜けている。' },
      final: {
        gap: '12月の着地見込み4.8件。目標10件に対し5.2件不足。',
        hyp: '断られた後に会話を続けられず、訪問を終えている。',
        evid: '定量：宅内商談率2.8%。定性：日報に「断られた」の記載が多い。',
        plan: '切り返しロープレを先輩と週2回（火・木）実施し、録音を原が確認する。',
        expect: '12/16までに、切り返し後に会話が続く場面が同行で確認できる。',
        verify: '',
      },
      dec: { owner: 'u3', due: '2026-12-11', cond: '2回実施し、録音を原が確認', verifyDate: '2026-12-16', criteria: '切り返し後に会話が続いた割合（同行で確認）' },
      decisionId: 'd2',
    };
    analyses[`2026-12-07:${E}`] = {
      wk: '2026-12-07', tid: E,
      draft: {
        gap: '12月の着地見込み4.8件。目標8件に対し3.2件不足。', hyp: 'アポ取りのトークが固まっていない。',
        evid: '定量：アポ取得率が低い。定性：未観察。同行で確認する。', plan: '原が同行し、アポ取りトークを確認する。',
        expect: '12/14までに課題を特定する。', verify: '',
      },
      coach: { zure: '', shiten: '確認後に何を判断するかを決めておく。' },
      final: {
        gap: '12月の着地見込み4.8件。目標8件に対し3.2件不足。', hyp: 'アポ取りのトークが固まっていない。',
        evid: '定量：アポ取得率が低い。定性：未観察。同行で確認する。', plan: '原が同行1回でアポ取りトークを確認する。',
        expect: '12/14までに課題を1つに特定する。', verify: '',
      },
      dec: { owner: 'u2', due: '2026-12-10', cond: '同行1回・メモを共有', verifyDate: '2026-12-14', criteria: '課題を1つに特定できたか' },
      decisionId: 'd3',
    };
    analyses[`2026-12-14:${A}`] = {
      wk: '2026-12-14', tid: A,
      draft: {
        gap: '宅内商談率2%（対面100件中2件）。仮の基準5%に対し3ポイント不足。',
        hyp: '訪問数が足りず、商談につながる母数が少ない。',
        evid: '定量：対面100件・宅内商談2件。定性：本人は「会える件数が少ない」と話している。同行は未実施。',
        plan: '原が毎朝の目標設定で、対面件数を1日20件から25件に増やすよう指示する。',
        expect: '12/25までに対面25件/日、宅内商談を週3件以上。',
        verify: '',
      },
      coach: { zure: '', shiten: '' }, final: {}, dec: { owner: 'u2' }, decisionId: null,
    };
    analyses[`2026-12-14:${D}`] = {
      wk: '2026-12-14', tid: D,
      draft: {
        gap: '12月の着地見込み6.3件。目標10件に対し3.7件不足。',
        hyp: '切り返しはできるようになったが、宅内に入る打診をしていない。',
        evid: '', plan: '', expect: '', verify: '',
      },
      coach: { zure: '', shiten: '' }, final: {}, dec: { owner: 'u2' }, decisionId: null,
    };

    const decisions = {
      d1: {
        id: 'd1', tid: F, wk: '2026-11-30', analysisId: `2026-11-30:${F}`,
        title: 'ロープレで初回訪問の最初の3問を固定し、毎朝練習する。',
        owner: 'u2', due: '2026-12-04', cond: '5営業日すべて練習を実施', verifyDate: '2026-12-07', criteria: '同行で3問を聞いてから提案に入れたか／獲得件数',
        reviews: {
          '2026-12-07': {
            exec: 'done', date: '2026-12-04', effect: 'improved',
            behavior: '同行2回とも、最初に3問を聞いてから提案に入れていた。', result: '12月第1週の獲得2件（11月は週平均1.6件）。',
            ok: true, close: true, at: '2026-12-10T15:20',
          },
        },
      },
      d2: {
        id: 'd2', tid: D, wk: '2026-12-07', analysisId: `2026-12-07:${D}`,
        title: '切り返しロープレを先輩と週2回（火・木）実施し、録音を原が確認する。',
        owner: 'u3', due: '2026-12-11', cond: '2回実施し、録音を原が確認', verifyDate: '2026-12-16', criteria: '切り返し後に会話が続いた割合（同行で確認）',
        reviews: { '2026-12-14': { exec: 'done', date: '2026-12-10', effect: 'pending', ok: false } },
      },
      d3: {
        id: 'd3', tid: E, wk: '2026-12-07', analysisId: `2026-12-07:${E}`,
        title: '原が同行1回でアポ取りトークを確認する。',
        owner: 'u2', due: '2026-12-10', cond: '同行1回・メモを共有', verifyDate: '2026-12-14', criteria: '課題を1つに特定できたか',
        reviews: {},
      },
      d4: {
        id: 'd4', tid: null, wk: '2026-12-07', analysisId: null, self: true,
        title: '新人への指摘を1回1点に絞る。',
        owner: 'u2', due: '2026-12-11', cond: '面談記録で指摘が1点になっている', verifyDate: '2026-12-14', criteria: '新人が次の行動を自分の言葉で言えるか',
        reviews: {},
      },
    };

    const weeks = {
      '2026-11-30': {
        status: 'done', managerId: 'u2', coachId: 'u1', participants: ['u1', 'u2'],
        forecasts: forecasts('2026-11-30', [], {}),
        cls: cls({ F: { c: 'focus', reasons: ['under', 'skill'], note: '' } }),
        done: { s1: true, s2: true, s3: true, s4: true, s5: true },
        reflection: { changed: '質問の型を渡すようにした。', lacking: '指示が抽象的だった。', next: '' },
        startedAt: '2026-12-03T15:00', confirmedAt: '2026-12-03T15:30',
      },
      '2026-12-07': {
        status: 'done', managerId: 'u2', coachId: 'u1', participants: ['u1', 'u2'],
        forecasts: forecasts('2026-12-07', [], {}),
        cls: cls({
          D: { c: 'focus', reasons: ['under', 'skill'], note: '' },
          E: { c: 'focus', reasons: ['under'], note: '' },
        }),
        done: { s1: true, s2: true, s3: true, s4: true, s5: true },
        reflection: { changed: '型を決めて反復させる指導に変えた。', lacking: '1回の面談で指摘を詰め込みすぎた。', next: '新人への指摘を1回1点に絞る。' },
        reflDec: 'd4',
        startedAt: '2026-12-10T15:00', confirmedAt: '2026-12-10T15:31',
      },
      '2026-12-14': {
        status: 'prep', managerId: 'u2', coachId: 'u1', participants: ['u1', 'u2'],
        forecasts: forecasts('2026-12-14', ['L', 'M'], { A: { value: 8.0, reason: '月末に社内研修が1日入るため', at: '2026-12-16T18:10' } }),
        cls: cls({
          A: { c: 'focus', reasons: ['under'], note: '' },
          D: { c: 'focus', reasons: ['under'], note: '' },
          E: { c: 'watch', next: '2026-12-21', memo: '同行が未実施。来週の同行後に判断する。' },
        }),
        done: {}, reflection: {},
      },
    };

    const cases = {
      c1: {
        id: 'c1', src: 'd1', tids: [F], at: '2026-12-10',
        issue: '初回訪問で、要望を聞く前に商品説明を始めてしまう',
        guidance: 'ロープレで最初の3問を固定し、毎朝練習する。',
        period: '11/30〜12/7（1週間）',
        before: '要件確認の質問が1問。週平均獲得1.6件。',
        after: '同行2回とも3問を聞いてから提案。翌週の獲得2件。',
        outcome: 'improved', factors: '質問を「型」として固定し、毎日口に出した。', conditions: '商品知識はあるが、会話の順序が崩れている新人',
        trials: [], manual: '未反映',
      },
      c2: {
        id: 'c2', src: null, tids: [], at: '2026-11-20',
        issue: '獲得件数が伸びない新人に、訪問件数の増加だけを指示した',
        guidance: '1日の訪問目標を20件から25件に引き上げた。',
        period: '過去の事例（2週間）',
        before: '宅内商談率2%前後。', after: '訪問件数は増えたが、宅内商談率は2%のまま。疲労の訴えが増えた。',
        outcome: 'none', factors: '商談の進め方に課題があり、量を増やしても率が変わらなかった。', conditions: '対面件数がすでに計画を満たしている新人には効果が出にくい',
        trials: [], manual: '検討中',
      },
    };

    return { v: 1, seq: 10, weeks, analyses, decisions, cases, ui: {}, master: { added: {}, edits: {}, targets: {}, archived: {} } };
  };
})();
