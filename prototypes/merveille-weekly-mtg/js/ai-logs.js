/*
 * AI壁打ちの履歴の保管。1回を1つの記録として残し、古い回も自動では消さない。
 * 共有（公開URL）：Firestore の2つの場所に、同じ記録ID（logId）で同時に保存する（片方だけ残ることはない）。
 *   aiCoachLogs/{logId}   返答（res）。招待メンバーも読める
 *   aiBeforeLogs/{logId}  押す直前の入力（before）。招待メンバーは作るだけで読めない。読めるのは管理者だけ（firestore.rules で止める）
 *   appState/main には入れない。開いている人・週の分だけを読む。
 * ローカル確認（?localtest=1）：このブラウザの localStorage に、同じ2つの場所に分けて置く。
 */
(function () {
  const MV = (window.MV = window.MV || {});
  const LOGS = 'aiCoachLogs', BEFORE = 'aiBeforeLogs', KEY = 'merveille-weekly-mtg:ai-logs';
  /** 週のキーは日曜。以前の月曜のキーで残した記録も、同じ週として読む（保存済みの記録は書き換えない） */
  const weeksOf = (w) => { const d = new Date(w + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + 1); return [w, d.toISOString().slice(0, 10)]; };
  const inWeek = (x, w) => typeof x.week === 'string' && weeksOf(w).includes(x.week);
  const newId = () => 'a' + Date.now().toString(36).padStart(9, '0') + Math.random().toString(36).slice(2, 8);
  const parse = (s) => { try { return JSON.parse(s); } catch (e) { return null; } };
  const denied = (e) => !!e && e.code === 'permission-denied';
  const ASK = (owner) => (owner ? 'Firebaseの画面で最新の firestore.rules を公開してください。' : '管理者に連絡してください。');
  const loadErr = (e, owner) => (denied(e) ? 'AI壁打ちの保存ルールが未反映のため、これまでの履歴を読み込めません。' + ASK(owner) : 'これまでの履歴を読み込めませんでした。通信状況を確認して、ページを開き直してください。');
  const saveErr = (e, owner) => (denied(e) ? 'AI壁打ちの保存ルールが未反映のため、履歴に保存できていません。' + ASK(owner) : e && e.full ? 'ブラウザの保存容量が足りず、履歴に保存できていません。' : '履歴に保存できていません。通信状況を確認してください。');

  /**
   * 保管先の違いは io にまとめる。
   *   watch(場所, 人, 週のキーの一覧, 届いたとき, 失敗したとき) 戻り値は止める関数、put(id, 返答の記録, 直前の入力の記録)、wipe(人, 週のキーの一覧)、clear()
   */
  function make(io, session) {
    const owner = session.owner === true, fns = [], emit = () => fns.forEach((f) => { try { f(); } catch (e) { /* 画面側の失敗で止めない */ } });
    let mon = null; // 月間レビューで回数を数えている人と週 { key, logs, err, stop }
    let cur = null; // 今読んでいる人・週 { key, logs, before, err, errB, stop }
    const mine = new Map(); // この画面で実行した分。保存が確かめられるまで持つ
    function watch(tid, week) {
      const key = tid + '|' + week; if (cur && cur.key === key) return;
      if (cur) cur.stop.forEach((f) => f());
      const c = (cur = { key, logs: null, before: {}, err: '', errB: '', stop: [] });
      const on = (col, ok, ng) => { try { c.stop.push(io.watch(col, tid, weeksOf(week), (docs) => { if (cur === c) { ok(docs); emit(); } }, (e) => { if (cur === c) { ng(e); emit(); } })); } catch (e) { ng(e); } };
      on(LOGS, (d) => { c.logs = d; c.err = ''; }, (e) => { c.logs = c.logs || []; c.err = loadErr(e, owner); });
      if (owner) on(BEFORE, (d) => { c.before = Object.fromEntries(d.map((x) => [x.id, parse(x.before)])); c.errB = ''; }, (e) => { c.errB = loadErr(e, owner); });
    }
    async function send(id) {
      const m = mine.get(id); if (!m || m.state === 'saving') return;
      if (session.preview) { m.state = 'done'; emit(); return; } // リーダー表示中は、この画面に出すだけで保存しない
      m.state = 'saving'; m.err = ''; emit();
      try { await io.put(id, m.log, m.bef); m.state = 'done'; } catch (e) { m.state = 'error'; m.err = saveErr(e, owner); }
      // 読み込みが止まっていたら、つなぎ直す（ルールを反映したあとの再試行で、過去の分も出るようにする）
      if (m.state === 'done' && cur && (cur.err || cur.errB)) { const [t, w] = cur.key.split('|'); cur.stop.forEach((f) => f()); cur = null; watch(t, w); }
      emit();
    }
    return {
      onChange: (f) => fns.push(f),
      watch,
      /** 月間レビューの回数用：その人の、並んでいる週の返答の記録だけを読む */
      watchMonth(tid, weeks) {
        const key = tid + '|' + weeks.join(); if (mon && mon.key === key) return;
        if (mon) mon.stop();
        const c = (mon = { key, logs: null, err: false, stop: () => {} });
        if (!weeks.length) { c.logs = []; return; }
        try { c.stop = io.watch(LOGS, tid, weeks.flatMap(weeksOf), (d) => { if (mon === c) { c.logs = d; c.err = false; emit(); } }, () => { if (mon === c) { c.err = true; emit(); } }); } catch (e) { c.err = true; }
      },
      /** その週に壁打ちした回数。読み込み中は null、読めないときは -1 */
      count(tid, week, gen) {
        const c = mon && mon.key.startsWith(tid + '|') ? mon : null; if (c && c.err) return -1; if (!c || !c.logs) return null;
        const ids = new Set(c.logs.filter((x) => ['coach', 'plan'].includes(x.kind) && inWeek(x, week) && x.gen === gen).map((x) => x.id));
        mine.forEach((m, id) => { if (m.log.traineeId === tid && inWeek(m.log, week) && m.log.gen === gen) ids.add(id); });
        return ids.size;
      },
      /** その人・週の記録（古い順）。以前は課題（coach）とアクションプラン（plan）を分けて残していたので、両方を時系列で並べる。gen は初期データに戻すたびに変わる印 */
      get(tid, week, gen) {
        const c = cur && cur.key === tid + '|' + week ? cur : null, by = new Map();
        const hit = (x) => ['coach', 'plan'].includes(x.kind) && x.traineeId === tid && inWeek(x, week) && x.gen === gen;
        mine.forEach((m, id) => { if (hit(m.log)) by.set(id, Object.assign({}, m.log, { id, before: owner ? parse(m.bef.before) : null, res: parse(m.log.res) })); });
        ((c && c.logs) || []).filter(hit).forEach((x) => by.set(x.id, Object.assign({}, x, { res: parse(x.res), before: owner ? c.before[x.id] || (by.get(x.id) || {}).before || null : null })));
        const ng = [...mine].filter(([, m]) => m.state === 'error' && hit(m.log));
        return { logs: [...by.values()].sort((a, b) => (a.id < b.id ? -1 : 1)), loading: !c || c.logs == null, err: c ? c.err || c.errB : '', unsaved: ng.length, saveErr: ng.length ? ng[ng.length - 1][1].err : '' };
      },
      /** 1回分を残す。log = { traineeId, week, gen, at, by, res, before } */
      add(log) {
        const id = newId(), base = { kind: 'coach', traineeId: log.traineeId, week: log.week, gen: log.gen, at: log.at, by: String(log.by || '').slice(0, 60), byEmail: session.email };
        mine.set(id, { log: Object.assign({}, base, { res: JSON.stringify(log.res) }), bef: Object.assign({}, base, { before: JSON.stringify(log.before) }), state: '', err: '' });
        return send(id);
      },
      retry: () => Promise.all([...mine].filter(([, m]) => m.state === 'error').map(([id]) => send(id))),
      pending: () => [...mine.values()].some((m) => m.state !== 'done'),
      /** その人のその週の記録だけを、返答と直前の入力の両方から消す（管理者だけ）。保存の途中のものがあるときは消さない */
      async wipe(tid, week) {
        const hit = (x) => x.traineeId === tid && inWeek(x, week), ms = [...mine].filter(([, m]) => hit(m.log));
        if (!owner || ms.some(([, m]) => m.state === 'saving')) throw new Error('busy');
        await io.wipe(tid, weeksOf(week));
        ms.forEach(([id]) => mine.delete(id));
        [cur, mon].forEach((c) => { if (c && c.logs) c.logs = c.logs.filter((x) => !hit(x)); });
        emit();
      },
      /** 初期データに戻す・試作データを消す操作のときだけ使う（管理者だけ） */
      clear() { mine.clear(); if (cur) cur.stop.forEach((f) => f()); cur = null; if (mon) mon.stop(); mon = null; return io.clear(); },
    };
  }

  MV.createCloudAiLogs = function (fb, session) {
    const { fs, db } = fb;
    return make({
      watch: (col, tid, weeks, ok, ng) => fs.onSnapshot(fs.query(fs.collection(db, col), fs.where('traineeId', '==', tid), fs.where('week', 'in', weeks)), (qs) => {
        const out = []; if (qs && qs.forEach) qs.forEach((d) => out.push(Object.assign({}, d.data() || {}, { id: d.id }))); ok(out);
      }, ng),
      put(id, log, bef) {
        const b = fs.writeBatch(db), ts = { createdAt: fs.serverTimestamp() };
        b.set(fs.doc(db, LOGS, id), Object.assign({}, log, ts)); b.set(fs.doc(db, BEFORE, id), Object.assign({}, bef, ts));
        return b.commit();
      },
      async wipe(tid, weeks) {
        for (const col of [BEFORE, LOGS]) {
          const ids = [], qs = await fs.getDocs(fs.query(fs.collection(db, col), fs.where('traineeId', '==', tid), fs.where('week', 'in', weeks)));
          qs.forEach((d) => { const x = d.data() || {}; if (x.traineeId === tid && weeks.includes(x.week)) ids.push(d.id); });
          for (let i = 0; i < ids.length; i += 20) await Promise.all(ids.slice(i, i + 20).map((id) => fs.deleteDoc(fs.doc(db, col, id))));
        }
      },
      async clear() { for (const col of [BEFORE, LOGS]) { const ids = [], qs = await fs.getDocs(fs.collection(db, col)); qs.forEach((d) => ids.push(d.id)); for (let i = 0; i < ids.length; i += 20) await Promise.all(ids.slice(i, i + 20).map((id) => fs.deleteDoc(fs.doc(db, col, id)))); } },
    }, session);
  };

  MV.createLocalAiLogs = function (session) {
    const read = () => { const x = (() => { try { return parse(localStorage.getItem(KEY)); } catch (e) { return null; } })() || {}; return { [LOGS]: x[LOGS] || {}, [BEFORE]: x[BEFORE] || {} }; };
    const subs = new Set();
    return make({
      watch(col, tid, weeks, ok) {
        const f = () => ok(Object.entries(read()[col]).filter(([, x]) => x && x.traineeId === tid && weeks.includes(x.week)).map(([id, x]) => Object.assign({}, x, { id })));
        subs.add(f); setTimeout(f, 0); return () => subs.delete(f);
      },
      async put(id, log, bef) {
        const m = read(), ts = { createdAt: new Date().toISOString() }; m[LOGS][id] = Object.assign({}, log, ts); m[BEFORE][id] = Object.assign({}, bef, ts);
        try { localStorage.setItem(KEY, JSON.stringify(m)); } catch (e) { throw Object.assign(new Error('full'), { full: 1 }); }
        subs.forEach((f) => f());
      },
      async wipe(tid, weeks) {
        const m = read(); [LOGS, BEFORE].forEach((c) => Object.keys(m[c]).forEach((id) => { const x = m[c][id]; if (x && x.traineeId === tid && weeks.includes(x.week)) delete m[c][id]; }));
        localStorage.setItem(KEY, JSON.stringify(m)); subs.forEach((f) => f());
      },
      async clear() { localStorage.removeItem(KEY); subs.forEach((f) => f()); },
    }, session);
  };
})();
