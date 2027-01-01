/*
 * リーダー教育分析（管理者だけの画面）：状態ラベルの判定、保管、一覧と詳細の表示。
 *
 * 保管先：Firestore の leaderAnalysis/{種類_リーダーの番号_月}。読み書きできるのは管理者だけ（firestore.rules で止める）。
 *   ai   AI所見と次に聞くこと。作ったときの状態ラベルと、根拠の数字も一緒に残す
 *   memo 管理者メモ
 *   appState/main には何も入れない。ローカル確認（?localtest=1）では、このブラウザの localStorage に置く。
 * 数字は、週報とMV日報の記録を画面で開くたびに集計する（app.js の集計の部品を x で受け取る）。
 */
(function () {
  const MV = (window.MV = window.MV || {});
  const COL = 'leaderAnalysis', KEY = 'merveille-weekly-mtg:leader-analysis', START = '2026-10', NEED = 3, FLAT = 0.05;
  const num = (v) => typeof v === 'number' && isFinite(v), obj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
  const parse = (s) => { try { return JSON.parse(s); } catch (e) { return null; } };

  /* ---------- 状態ラベルの判定 ---------- */
  /** 前の値からの動き。推移タブの「上向き・下向き」と同じく、小数第2位で0.05未満の差は横ばいにする。比べられないときは空 */
  const move = (a, b) => { if (!num(a) || !num(b)) return ''; const d = Math.round(b * 100) - Math.round(a * 100); return d >= FLAT * 100 ? 'up' : d <= -FLAT * 100 ? 'down' : 'flat'; };
  const LABEL = { good: '部下が伸びている', mixed: '部下の結果が分かれている', bad: '部下が伸び悩んでいる', flat: '部下は横ばい', none: '前月と比べられない' };
  /** 部下ごとの動きから、リーダーの状態を決める。比べられる人のうち過半数で見る（1名でも同じ） */
  function judge(ms) {
    const l = ms.filter(Boolean), up = l.filter((m) => m === 'up').length, dn = l.filter((m) => m === 'down').length;
    return !l.length ? 'none' : up * 2 > l.length ? 'good' : dn * 2 > l.length ? 'bad' : up && dn ? 'mixed' : 'flat';
  }

  /* ---------- 保管 ---------- */
  const idOf = (kind, leaderId, month) => `${kind}_${leaderId}_${month}`;
  const denied = (e) => !!e && e.code === 'permission-denied', RULE = 'リーダー教育分析の保存ルールが未反映のため、';
  const PUB = 'Firebaseの画面で最新の firestore.rules を公開してください。';
  /** io：watch(届いたとき, 失敗したとき) 戻り値は止める関数、put(id, 記録)、del(id)、clear() */
  function make(io, session) {
    const fns = [], emit = () => fns.forEach((f) => { try { f(); } catch (e) { /* 画面側の失敗で止めない */ } }), mine = new Map(); // この画面で保存した分。id ごとに { rec, state, err }
    let docs = null, err = '', stop = null;
    // 読めなかったときは、描き直しのたびにつなぎ直さない（保存に成功したら、もう一度つなぐ）
    const watch = () => {
      if (stop) return; stop = () => {};
      try { stop = io.watch((d) => { docs = d; err = ''; emit(); }, (e) => { err = denied(e) ? `${RULE}保存した内容を読み込めません。${PUB}` : '保存した内容を読み込めませんでした。通信状況を確認して、ページを開き直してください。'; emit(); }) || stop; } catch (e) { err = '保存した内容を読み込めませんでした。ページを開き直してください。'; }
    };
    async function send(id) {
      const m = mine.get(id); if (!m || m.state === 'saving') return false;
      const rec = m.rec; m.state = 'saving'; m.err = ''; emit();
      try { await io.put(id, rec); m.state = m.rec === rec ? 'done' : ''; } catch (e) { m.state = 'error'; m.err = denied(e) ? `${RULE}保存できていません。${PUB}` : '保存できていません。通信状況を確認してください。'; }
      if (m.state === '') return send(id); // 送っている間に書き直した分を続けて送る
      if (m.state === 'done' && err) { err = ''; stop(); stop = null; watch(); }
      emit(); return m.state === 'done';
    }
    return {
      onChange: (f) => fns.push(f), watch,
      /** 1件の記録。gen は初期データに戻すたびに変わる印で、違うものは使わない */
      get(kind, leaderId, month, gen) {
        const id = idOf(kind, leaderId, month), m = mine.get(id), d = m && m.state !== 'done' ? m.rec : (docs || {})[id] || (m && m.rec);
        return d && d.kind === kind && d.gen === gen && typeof d.body === 'string' ? d : null;
      },
      state: (kind, leaderId, month) => { const m = mine.get(idOf(kind, leaderId, month)); return m ? { saving: m.state === 'saving', err: m.err } : { saving: false, err: '' }; },
      loading: () => docs == null && !err, error: () => err,
      save(r) {
        const id = idOf(r.kind, r.leaderId, r.month), rec = { kind: r.kind, leaderId: r.leaderId, month: r.month, gen: r.gen, label: r.label || '', body: r.body, at: r.at, by: String(r.by || '').slice(0, 60), byEmail: session.email }, m = mine.get(id);
        if (m) m.rec = rec; else mine.set(id, { rec, state: '', err: '' });
        return send(id);
      },
      retry: (kind, leaderId, month) => send(idOf(kind, leaderId, month)),
      pending: () => [...mine.values()].some((m) => m.state !== 'done'),
      /** 初期データに戻す・試作データを消す操作のときだけ使う */
      clear() { mine.clear(); docs = {}; emit(); return io.clear(); },
    };
  }
  MV.createCloudLeaders = function (fb, session) {
    const { fs, db } = fb;
    return make({
      watch: (ok, ng) => fs.onSnapshot(fs.query(fs.collection(db, COL), fs.where('kind', 'in', ['ai', 'memo'])), (qs) => { const out = {}; qs.forEach((d) => { out[d.id] = d.data() || {}; }); ok(out); }, ng),
      put: (id, rec) => fs.setDoc(fs.doc(db, COL, id), Object.assign({}, rec, { updatedAt: fs.serverTimestamp() })),
      async clear() { const ids = [], qs = await fs.getDocs(fs.collection(db, COL)); qs.forEach((d) => ids.push(d.id)); for (let i = 0; i < ids.length; i += 20) await Promise.all(ids.slice(i, i + 20).map((id) => fs.deleteDoc(fs.doc(db, COL, id)))); },
    }, session);
  };
  MV.createLocalLeaders = function (session) {
    const read = () => { let x = null; try { x = parse(localStorage.getItem(KEY)); } catch (e) { x = null; } return obj(x) ? x : {}; }; let fn = null;
    return make({
      watch(ok) { fn = () => ok(read()); setTimeout(fn, 0); return () => { fn = null; }; },
      async put(id, rec) { const m = read(); m[id] = Object.assign({}, rec, { updatedAt: new Date().toISOString() }); localStorage.setItem(KEY, JSON.stringify(m)); if (fn) fn(); },
      async clear() { localStorage.removeItem(KEY); if (fn) fn(); },
    }, session);
  };

  /* ---------- 画面 ---------- */
  const TONE = { up: 'g', down: 'r', flat: 'n' }, WORD = { up: '上昇', down: '低下', flat: '横ばい' };
  const COLORS = ['#4d7c0f', '#004b9e', '#c2410c', '#7c3aed', '#0f766e', '#be185d', '#a16207', '#475569'];
  const ASK = ['数字の確認', '課題の言語化', '次の一手を本人に言わせる'];
  /**
   * x：app.js の集計の部品。
   *   画面の状態は { period } だけで、'all'（10月から当月）か 'YYYY-MM'。開き直すと 'all' に戻る
   */
  function view(x, store) {
    const { esc, md, mLabel, pc2, sg2 } = x, AI = {}, DRAFT = {}; // AI：待っている間と失敗の表示、DRAFT：書きかけの管理者メモ
    let period = 'all';
    const p2 = (v) => (num(v) ? v.toFixed(2) : '-'), cnt = (v, u = '件') => (num(v) ? Math.round(v).toLocaleString('ja-JP') + u : '-');
    const rate = (a, b) => (num(a) && b > 0 ? pc2(a / b) : '-'), sum = (l) => { const v = l.filter(num); return v.length ? v.reduce((a, b) => a + b, 0) : null; };
    const next = (mo) => x.add(mo + '-01', 31).slice(0, 7), prev = (mo) => x.add(mo + '-01', -1).slice(0, 7);
    /** 見られる月：2026年10月から今月まで（多くなったら新しい6か月）。月初で、まだだれの実績も入っていない月は出さない */
    const months = () => { const out = []; for (let m = START, i = 0; m <= x.today().slice(0, 7) && i < 120; m = next(m), i++) out.push(m); while (out.length > 1 && !x.hasMonth(out[out.length - 1])) out.pop(); return out.length ? out.slice(-6) : [x.today().slice(0, 7)]; };
    /** 見ている期間：ms は対象の月、mo は当月（期間の最後の月）、span は表示の言葉 */
    function range() {
      const all = months(); if (period !== 'all' && !all.includes(period)) period = 'all';
      const mo = period === 'all' ? all[all.length - 1] : period, ms = period === 'all' ? all : [mo];
      return { all, mo, ms, line: all.filter((m) => m <= mo), span: ms.length > 1 ? `${mLabel(ms[0])}〜${mLabel(mo)}` : mLabel(mo) };
    }
    /** 日曜始まりの週のうち、最初の月から当月の末まで（まだ来ていない週は入れない）。週は、その日曜がある月に数える */
    const weeks = (from, mo) => { const out = [], d = new Date(from + '-01T00:00'); let w = x.add(from + '-01', (7 - d.getDay()) % 7); for (; w.slice(0, 7) <= mo && w <= x.cur(); w = x.add(w, 7)) out.push(w); return out; };

    /* ---------- 集計 ---------- */
    /** 1人分：月ごとの生産性と、前月からの動き */
    function person(t, R) {
      const by = {}; R.line.forEach((m) => { by[m] = x.month(t, m); });
      const o = by[R.mo], pm = R.line.includes(prev(R.mo)) ? by[prev(R.mo)] : x.month(t, prev(R.mo)), mv = move(pm.prod, o.prod);
      const first = R.line.filter((m) => num(by[m].prod))[0];
      return { t, by, o, before: pm.prod, mv, first, tg: x.target(t.id, R.mo) };
    }
    /** 動きの言葉。前月の数字が無い人は、数字が始まった月を出す */
    const moveT = (p, R) => (p.mv ? `${WORD[p.mv]} <b>${p2(p.before)}から${p2(p.o.prod)}</b>` : !num(p.o.prod) ? '当月の数字なし' : p.first === R.mo ? `${mLabel(R.mo)}から稼働` : '前月の数字なし');
    /** 部下：同じ箱の人と、リーダーのいない下の箱の人。リーダー本人、ほかのリーダー、管理終了の人は入れない */
    function team(n, R) {
      const ps = x.members(n), on = ps.filter((t) => !x.pre(t)).map((t) => person(t, R)), pre = ps.filter(x.pre), me = person(x.trainee(n.lead), R), edu = x.role(n.lead) === 'edu';
      const ws = weeks(R.ms[0], R.mo), all = weeks(R.all[0], R.mo), wrote = (l) => l.filter((w) => on.some((p) => x.filled(p.t.id, w)));
      const plans = ws.flatMap((w) => on.flatMap((p) => x.plans(p.t.id, w).map((q) => ({ w, p, q })))), done = plans.filter((r) => r.q.judge === '○').length, miss = plans.filter((r) => r.q.judge === '×').length;
      const wins = sum(on.map((p) => p.o.wins)), plan = sum(on.map((p) => p.tg));
      const g = x.box(n, R.mo); // グループ（課）の目標と実績は、左の一覧やチーム一覧と同じ合計を使う
      return { gp: g.plan, gw: g.wins, unit: n.kind === 'dept' ? '課' : 'グループ', n, id: n.lead, name: me.t.name, path: x.path(n), me, edu, on, pre, wins, plan, noPlan: on.filter((p) => !num(p.tg)).length, st: judge(on.map((p) => p.mv)), ws, wrote: wrote(ws), gate: wrote(all).length, plans, done, miss };
    }
    const teams = (R) => x.leads().map((n) => team(n, R));

    /* ---------- 部品 ---------- */
    const tag = '<span class="adm">管理者のみ</span>', badge = (st) => `<span class="lst ${st}">${LABEL[st]}</span>`;
    const sw = (R) => `<div class="rseg sm lsw" role="group" aria-label="見る月">${R.all.map((m) => [m, mLabel(m)]).concat(R.all.length > 1 ? [['all', `${mLabel(R.all[0])}〜${mLabel(R.all[R.all.length - 1])}`]] : []).map(([k, l]) => { const on = period === k || (period === 'all' && R.all.length === 1); return `<button type="button" data-a="ldMo" data-v="${k}" class="${on ? 'on' : ''}" aria-pressed="${on}">${l}</button>`; }).join('')}</div>`;
    const bar = (a, b) => `<i class="lbar" aria-hidden="true"><i class="${num(a) && b > 0 && a >= b ? 'ok' : ''}" style="width:${num(a) && b > 0 ? Math.min(100, (a / b) * 100).toFixed(1) : 0}%"></i></i>`;
    /** 月ごとの生産性の小さな棒 */
    function mini(p, R, max) {
      return `<span class="lmini" role="img" aria-label="${esc('生産性 ' + R.line.map((m) => `${mLabel(m)} ${p2(p.by[m].prod)}`).join('、'))}">${R.line.map((m) => { const v = p.by[m].prod; return `<span class="${m === R.mo ? 'cur' : ''}"><i style="height:${num(v) ? Math.max(2, (v / max) * 22).toFixed(1) : 0}px"></i><em>${p2(v)}</em><small>${mLabel(m)}</small></span>`; }).join('')}</span>`;
    }
    const wins = (a, b) => `${num(a) ? Math.round(a) : '-'}<small> / ${num(b) ? cnt(b) : '目標なし'}</small>`;
    function tiles(T, R, big) {
      const mo = mLabel(R.mo), box = (l, v, s) => `<div><span>${l}</span><b>${v}</b><small>${s}</small></div>`;
      const mem = box(`${T.unit}の${mo}実績`, wins(T.gw, T.gp), T.on.length ? `達成率 ${rate(T.gw, T.gp)}　<span>うち部下 ${cnt(T.wins)}</span>${T.noPlan ? `（目標未入力${T.noPlan}名）` : ''}` : '稼働中の部下なし');
      const me = box(`リーダー本人の${mo}`, T.edu ? cnt(T.me.o.wins) : wins(T.me.o.wins, T.me.tg), `${T.edu ? '目標なし（教育担当）' : `達成率 ${rate(T.me.o.wins, T.me.tg)}`}　<span>生産性 ${p2(T.me.o.prod)}</span>`);
      const w = `${T.wrote.length}週`, pl = `${T.plans.length}件`, ox = `○ ${T.done}件　× ${T.miss}件${T.plans.length - T.done - T.miss ? `　未判定 ${T.plans.length - T.done - T.miss}件` : ''}`;
      return `<div class="ltl${big ? ' big' : ''}">${mem}${me}${big ? box('週報の記入', w, `${R.span}　部下${T.on.length}名のだれかが記入した週`) + box('アクションプラン', pl, ox) : box(`${R.span}の記録`, `<em>週報</em>${w}`, `アクションプラン ${pl}`)}</div>`;
    }
    const gateT = (n) => `週報が${NEED}週たまるとAI所見が出ます（いま${n}週）`;
    /** 保存したAI所見。形が違うものは使わない */
    function saved(T, R) {
      const d = store.get('ai', T.id, R.mo, x.gen()), b = d && parse(d.body), strs = (a) => Array.isArray(a) && a.length > 0 && a.every((v) => typeof v === 'string');
      return d && obj(b) && strs(b.review) && strs(b.asks) && strs(b.nums) ? { at: d.at, by: d.by, review: b.review, asks: b.asks, nums: b.nums } : null;
    }

    /* ---------- 一覧 ---------- */
    function facts(L, R) {
      const mo = mLabel(R.mo), ps = L.flatMap((T) => T.on), cmp = ps.filter((p) => p.mv), n = (k) => cmp.filter((p) => p.mv === k).length, out = [];
      out.push(cmp.length ? `${mo}に生産性が前月より上がった部下は、比べられる${cmp.length}名のうち${n('up')}名です（低下 ${n('down')}名、横ばい ${n('flat')}名）` : `${mo}と前月の両方に数字がある部下がいないため、生産性の動きは比べられません`);
      if (R.ms.length > 2) { const a = ps.map((p) => move(p.by[R.ms[0]].prod, p.o.prod)).filter(Boolean); if (a.length) out.push(`${mLabel(R.ms[0])}と${mo}を比べると、${a.length}名のうち${a.filter((v) => v === 'up').length}名の生産性が上がり、${a.filter((v) => v === 'down').length}名が下がっています`); }
      const has = L.filter((T) => T.gp > 0 && num(T.gw)), ng = has.filter((T) => T.gw < T.gp), live = R.mo === x.today().slice(0, 7);
      if (has.length) out.push(ng.length ? `グループの実績が${mo}の目標に${live ? 'まだ' : ''}届いていないチームは、${has.length}チームのうち${ng.length}チームです（${ng.map((T) => `${esc(T.name)} ${Math.round(T.gw)}/${cnt(T.gp)}`).join('、')}）` : `目標のある${has.length}チームすべてで、グループの実績が${mo}の目標に届いています`);
      const nw = L.filter((T) => !T.wrote.length).length, pl = L.reduce((a, T) => a + T.plans.length, 0);
      out.push(nw === L.length ? `${R.span}の週報は、どのチームにもまだ記入がありません。指導の中身は、週報が入ってから見られます` : `${R.span}に週報の記入があるのは${L.length}チームのうち${L.length - nw}チーム、アクションプランは合わせて${pl}件です`);
      return out;
    }
    function card(T, R) {
      const max = Math.max(0.01, ...T.on.flatMap((p) => R.line.map((m) => p.by[m].prod)).filter(num)), s = T.gate >= NEED ? saved(T, R) : null;
      const rows = T.on.map((p) => `<li data-tid="${p.t.id}"><span class="ln">${esc(p.t.name)}</span><span class="lw">${wins(p.o.wins, p.tg)}</span>${bar(p.o.wins, p.tg)}${mini(p, R, max)}<span class="lmv c-${TONE[p.mv] || 'n'}">${moveT(p, R)}</span></li>`).join('') + T.pre.map((t) => `<li class="pre" data-tid="${t.id}"><span class="ln">${esc(t.name)}</span>${x.preTag(t)}</li>`).join('');
      return `<a class="lcd" href="#leader/${encodeURIComponent(T.id)}" data-lead="${T.id}"><div class="lch"><div><b>${esc(T.name)}</b><span>${esc(T.path)} リーダー${T.edu ? '（新人教育担当）' : ''}　部下${T.on.length}名${T.pre.length ? `（ほか稼働前${T.pre.length}名）` : ''}</span></div>${badge(T.st)}</div>${tiles(T, R)}<ul class="lms">${rows}</ul>
<div class="lai">${s ? `<h4>AI所見</h4><p>${esc(s.review[0])}</p><h4>次に聞くこと</h4><p>${esc(s.asks[0])}</p>` : `<h4>AI所見</h4><p class="mut">${T.gate >= NEED ? 'まだ作っていません。詳細の画面で作れます' : gateT(T.gate)}</p>`}</div></a>`;
    }
    function list() {
      store.watch();
      const R = range(), all = teams(R), L = all.filter((T) => T.on.length || T.pre.length), no = all.filter((T) => !L.includes(T)), asOf = L.flatMap((T) => T.on).map((p) => p.o.asOf || '').filter((v) => v.startsWith(R.mo)).sort().pop();
      return `<section class="box page ldpg" id="leadsp"><header class="ph2 ldh"><h1>リーダー教育分析</h1>${tag}${sw(R)}<p class="mut">リーダーごとに、部下の数字の変化と、週報・アクションプランの記録を並べて見ます。リーダー本人の数字は分けて出しています。</p></header><div class="pad">
${L.length ? `<section class="lsum"><h2>全体のまとめ（${R.span}）</h2><ul>${facts(L, R).map((v) => `<li>${v}</li>`).join('')}</ul></section><div class="lgr">${L.map((T) => card(T, R)).join('')}</div>` : '<p class="empty-note">部下のいるリーダーがまだいません。「組織と計画」で、リーダーとメンバーを登録すると出ます。</p>'}
<ul class="lnt">${no.length ? `<li>${no.map((T) => `${esc(T.path)}の${esc(T.name)}さん`).join('、')}は、部下がいないため一覧に出していません</li>` : ''}<li>実績と生産性（獲得件数 ÷ 稼働日数）はMV日報、目標は「月間目標と目標達成基準」の数字です${asOf ? `（${mLabel(R.mo)}は${md(asOf)}まで）` : ''}</li><li>右上の状態は、部下の生産性が前月から上がったか下がったかの人数で決めています。前月との差が0.05未満は横ばいです</li><li>1か月の動きだけでは決めつけず、週報の内容と合わせて見てください</li></ul></div></section>`;
    }

    /* ---------- 詳細 ---------- */
    /** 部下全員の週ごとの生産性。稼働が0日の週と記録の無い週では線をつながない */
    function chart(T, R) {
      const ws = weeks(R.all[0], R.mo), mob = x.mob(), W = mob ? 360 : 640, H = mob ? 220 : 240, L = 34, B = H - 26, RR = 12, top = 14;
      const S = T.on.map((p, i) => ({ p, c: COLORS[i % COLORS.length], d: i >= COLORS.length, v: ws.map((w) => x.week(p.t, w).prod) })), vs = S.flatMap((s) => s.v).filter(num);
      if (!vs.length) return '<p class="empty-note">週ごとの実績がまだありません。</p>';
      const hi = Math.max(1, Math.ceil(Math.max(...vs) * 2) / 2), X = (i) => L + ((i + 0.5) * (W - L - RR)) / ws.length, Y = (v) => B - (v / hi) * (B - top), ti = []; for (let v = 0; v <= hi + 1e-9; v += hi > 2 ? 1 : 0.5) ti.push(v);
      const step = Math.ceil(ws.length / (mob ? 6 : 13)), a = ws.findIndex((w) => w.startsWith(R.mo)), slot = (W - L - RR) / ws.length;
      const line = (s) => s.v.map((v, i) => (num(v) ? `${i && num(s.v[i - 1]) ? 'L' : 'M'}${X(i).toFixed(1)} ${Y(v).toFixed(1)}` : '')).join('');
      return `<ul class="lleg">${S.map((s) => `<li><i style="background:${s.c}"${s.d ? ' class="d"' : ''}></i>${esc(s.p.t.name)}</li>`).join('')}</ul><svg class="lch2" viewBox="0 0 ${W} ${H}" role="img" aria-label="部下${T.on.length}名の週ごとの生産性">${a >= 0 ? `<rect class="cur" x="${(L + a * slot).toFixed(1)}" y="${top - 12}" width="${((ws.length - a) * slot).toFixed(1)}" height="${B - top + 12}"/><text x="${(L + a * slot + 6).toFixed(1)}" y="${top}">${mLabel(R.mo)}</text>` : ''}${ti.map((v) => `<line x1="${L}" x2="${W - RR}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}"/><text x="${L - 6}" y="${(Y(v) + 4).toFixed(1)}" text-anchor="end">${v.toFixed(1)}</text>`).join('')}${ws.map((w, i) => ((ws.length - 1 - i) % step ? '' : `<text x="${X(i).toFixed(1)}" y="${H - 6}" text-anchor="middle">${md(w)}</text>`)).join('')}${S.map((s) => `<g data-tid="${s.p.t.id}"><path d="${line(s)}" stroke="${s.c}"${s.d ? ' stroke-dasharray="5 4"' : ''}/>${s.v.map((v, i) => (num(v) ? `<circle cx="${X(i).toFixed(1)}" cy="${Y(v).toFixed(1)}" r="3" fill="${s.c}"><title>${esc(s.p.t.name)} ${md(ws[i])}の週 ${p2(v)}</title></circle>` : '')).join('')}</g>`).join('')}</svg>`;
    }
    function compare(T, R) {
      const mo = mLabel(R.mo), H = ['部下', `${mo}実績`, '生産性', `${mo}の<wbr>目標達成基準`, '訪問', '対面率', '商談率', `${mo}の動き`], C = T.on.map((p) => { const o = p.o; return [`<b>${esc(p.t.name)}</b>`, wins(o.wins, p.tg), p2(o.prod), p2(o.std), cnt(o.visits), rate(o.face, o.visits), rate(o.talk, o.face), `<span class="lmv c-${TONE[p.mv] || 'n'}">${moveT(p, R)}</span>`]; });
      return `<table class="ltb cmp"><thead><tr>${H.map((h) => `<th scope="col">${h}</th>`).join('')}</tr></thead><tbody>${C.map((r) => `<tr>${r.map((v, i) => (i ? `<td data-l="${H[i].replace('<wbr>', '')}"><span>${v}</span></td>` : `<th scope="row">${v}</th>`)).join('')}</tr>`).join('')}${T.pre.map((t) => `<tr class="pre"><th scope="row"><b>${esc(t.name)}</b></th><td colspan="${H.length - 1}">${x.preTag(t)}</td></tr>`).join('')}</tbody></table><p class="mut sm">対面率は総対面 ÷ 訪問、商談率は商談数 ÷ 総対面です。</p>`;
    }
    /** 続いた2週間の生産性。稼働の記録が無ければ null */
    const two = (t, w) => { const l = [w, x.add(w, 7)].filter((v) => v <= x.cur()).map((v) => x.week(t, v)).filter((v) => num(v.work) && num(v.wins)); const k = sum(l.map((v) => v.work)); return k > 0 ? sum(l.map((v) => v.wins)) / k : null; };
    /** 指導と結果：アクションプラン1件につき1行。課題だけの週も1行にする */
    function links(T) {
      return T.ws.slice().reverse().flatMap((w) => T.on.flatMap((p) => {
        const ps = x.plans(p.t.id, w), is = x.issue(p.t.id, w); if (!ps.length && !is) return [];
        const a = two(p.t, x.add(w, -14)), b = two(p.t, w), mid = x.add(w, 13) >= x.today();
        return (ps.length ? ps : [null]).map((q) => ({ w, p, is, q, a, b, mid, d: num(a) && num(b) ? b - a : null }));
      }));
    }
    function linkSec(T, R) {
      const rows = links(T), pr = rows.filter((r) => r.q), av = (j) => { const l = pr.filter((r) => r.q.judge === j && num(r.d)); return l.length ? `${j}のあとは平均 ${sg2(l.reduce((a, r) => a + r.d, 0) / l.length)}（${l.length}件）` : ''; }, ups = pr.filter((r) => move(r.a, r.b) === 'up').length, dns = pr.filter((r) => move(r.a, r.b) === 'down').length;
      const box = [['何を指導したか', '週報で挙げた課題と、決めたアクションプラン', pr.length ? `アクションプラン ${pr.length}件` : ''], ['実行できたか', '翌週の振り返りで付けた○と×', pr.length ? `○ ${T.done}件　× ${T.miss}件` : ''], ['その後どうなったか', 'その週から2週間の生産性と、前の2週間との差', pr.length ? `上昇 ${ups}件　低下 ${dns}件` : ''], ['指導の傾向', '実行できたときと、できなかったときの差', [av('○'), av('×')].filter(Boolean).join('、')]];
      const H = ['週', '部下', '週報で挙げた課題', 'アクションプラン', '誰が', '実行', 'その後2週間の生産性'];
      const after = (r) => (num(r.b) ? `${p2(r.b)}${num(r.d) ? `<small class="c-${TONE[move(r.a, r.b)]}">前の2週間から ${sg2(r.d)}</small>` : '<small>前の2週間の数字なし</small>'}${r.mid ? '<small>途中の数字</small>' : ''}` : '-');
      return `<section class="card llk" id="ldlink"><h3>指導と結果のつながり<span>アクションプランごとに、実行とその後2週間の数字を並べる</span></h3><ol class="lst4">${box.map(([h, s, v]) => `<li><b>${h}</b><span>${s}</span>${v ? `<em>${v}</em>` : ''}</li>`).join('')}</ol>
${rows.length ? `<table class="ltb lnk2"><thead><tr>${H.map((h) => `<th scope="col">${h}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr><th scope="row">${md(r.w)}の週</th>${[esc(r.p.t.name), r.is ? esc(r.is) : '<span class="mut">未記入</span>', r.q ? esc(r.q.what) : '<span class="mut">なし</span>', (r.q && esc(r.q.who)) || '-', r.q ? `<b class="ox ${r.q.judge === '○' ? 'o' : r.q.judge === '×' ? 'x' : ''}">${r.q.judge}</b>` : '-', after(r)].map((v, i) => `<td data-l="${H[i + 1]}">${v}</td>`).join('')}</tr>`).join('')}</tbody></table>` : '<p class="lemp">週報とアクションプランが入ると、ここに週ごとの指導内容とその後の数字が並びます</p>'}</section>`;
    }
    /** 根拠の数字（部下ごとの前月と当月の生産性、当月の実績） */
    const numsOf = (T, R) => T.on.map((p) => `${p.t.name}さん：生産性 ${mLabel(prev(R.mo))} ${p2(p.before)}、${mLabel(R.mo)} ${p2(p.o.prod)}${p.mv ? `（${WORD[p.mv]}）` : ''}、${mLabel(R.mo)}実績 ${num(p.o.wins) ? cnt(p.o.wins) : '-'}${num(p.tg) ? `（目標${cnt(p.tg)}）` : ''}`);
    function aiBox(T, R) {
      const k = T.id + '|' + R.mo, st = AI[k] || {}, s = T.gate >= NEED ? saved(T, R) : null, ss = store.state('ai', T.id, R.mo);
      const err = store.error() ? `<p class="aie" role="alert">${esc(store.error())}</p>` : '', nums = (l) => `<div class="lnum"><b>根拠の数字</b><ul>${l.map((v) => `<li>${esc(v)}</li>`).join('')}</ul></div>`;
      const btn = (l) => `<button type="button" class="btn sec sm" data-a="ldAi" data-id="${T.id}"${st.busy ? ' disabled' : ''}>${l}</button>`;
      const msg = st.busy ? '<p class="aiw" role="status"><i aria-hidden="true"></i>AIサーバーを起動して分析しています</p>' : st.err ? `<p class="aie" role="alert">${esc(st.err)}</p>` : '';
      const un = ss.err ? `<div class="aie" role="alert"><p>${esc(ss.err)}</p><button type="button" class="btn sec sm" data-a="ldRetry" data-k="ai" data-id="${T.id}">もう一度保存する</button></div>` : '';
      const head = `<h3>AI所見${s ? `<span>${mLabel(R.mo)}分　${esc(x.fmtTs(s.at))}　${esc(s.by)}</span>` : ''}</h3>`;
      if (T.gate < NEED) return `<section class="card laib">${head}<p class="lgate">${gateT(T.gate)}</p>${nums(numsOf(T, R))}</section>`;
      return `<section class="card laib">${head}${err}${s ? `<ul class="lrv">${s.review.map((v) => `<li>${esc(v)}</li>`).join('')}</ul>${nums(s.nums)}` : store.loading() ? '<p class="mut sm">保存した所見を読み込んでいます</p>' : `<p class="mut">まだ作っていません。</p>${nums(numsOf(T, R))}`}${msg}${un}${s ? btn('作り直す') : store.loading() ? '' : btn('AI所見を作る')}<p class="mut sm">氏名は仮IDに置き換えて送ります。生産性だけで決めつけず、本人の話と合わせて見てください。</p></section>
${s ? `<section class="card lask"><h3>${esc(T.name)}さんに次に聞くこと</h3><ol>${s.asks.map((v, i) => `<li><b>${ASK[i] || ''}</b>${esc(v)}</li>`).join('')}</ol></section>` : ''}`;
    }
    function memoBox(T, R) {
      const k = T.id + '|' + R.mo, d = store.get('memo', T.id, R.mo, x.gen()), ss = store.state('memo', T.id, R.mo), v = k in DRAFT ? DRAFT[k] : d ? d.body : '';
      return `<section class="card lmemo"><h3>管理者メモ<span>${mLabel(R.mo)}分　管理者だけが読めます</span></h3><textarea id="ldmemo" class="ie boxed" data-k="${esc(k)}" maxlength="2000" rows="3" aria-label="管理者メモ" placeholder="面談で確かめたこと、次に見ること">${esc(v)}</textarea><div class="lmb"><button type="button" class="btn sec sm" data-a="ldMemo" data-id="${T.id}">メモを保存</button><span class="mut sm" id="ldmst" role="status">${ss.saving ? '保存中' : k in DRAFT && (!d || DRAFT[k] !== d.body) ? '未保存の変更があります' : d && d.body ? `${esc(x.fmtTs(d.at))}　${esc(d.by)}` : ''}</span></div>${ss.err ? `<p class="aie" role="alert">${esc(ss.err)}</p>` : ''}</section>`;
    }
    const find = (id, R) => { const n = x.leads().find((v) => v.lead === id); return n ? team(n, R) : null; };
    function detail(id) {
      store.watch();
      const R = range(), T = find(id, R); if (!T) return '<section class="box page ldpg"><p class="empty-note">リーダーが見つかりません。</p></section>';
      return `<section class="box page ldpg" id="leaderp"><header class="ph2 ldh"><a class="lbk" href="#leaders">リーダー教育分析の一覧に戻る</a><h1>${esc(T.name)}</h1><span class="lwh">${esc(T.path)} リーダー${T.edu ? '（新人教育担当）' : ''}　部下${T.on.length}名${T.pre.length ? `（ほか稼働前${T.pre.length}名）` : ''}</span>${tag}${badge(T.st)}${sw(R)}</header><div class="pad">${tiles(T, R, 1)}
<div class="lcols"><div><section class="card"><h3>部下${T.on.length}名の生産性の推移<span>週ごとの獲得件数 ÷ 稼働日数</span></h3>${chart(T, R)}</section><section class="card" id="ldcmp"><h3>部下の比較</h3>${compare(T, R)}</section>${T.gate >= NEED ? memoBox(T, R) : ''}</div><div>${aiBox(T, R)}${T.gate >= NEED ? '' : memoBox(T, R)}</div></div>${linkSec(T, R)}</div></section>`;
    }

    /* ---------- AI所見（送信と匿名化は js/coach.js と同じ呼び出し口） ---------- */
    /**
     * サーバーは「課題・原因・根拠・解決策」を読み、所見を最大3件、問いかけを2件返す。リーダー1人の指導の記録を、その欄に当てはめて送る。
     * 次に聞くことの1問目（数字の確認）は、返答に頼らず手元の数字から作る。2問目と3問目に返答の問いかけを使う
     */
    async function run(id) {
      const R = range(), T = find(id, R), k = id + '|' + R.mo; if (!T || T.gate < NEED || (AI[k] || {}).busy) return;
      const gen = x.gen(), mo = mLabel(R.mo), who = x.alias(), rows = links(Object.assign({}, T, { ws: weeks(R.all[0], R.mo) })), nums = numsOf(T, R), L = who.id(T.id);
      const cut = (l, n) => { let s = ''; for (const v of l) { if ((s + v).length > n) break; s += (s ? '\n' : '') + v; } return s; }, up = T.on.filter((p) => p.mv === 'up').map((p) => p.t.name);
      const tot = (f) => sum(T.on.map((p) => p.o[f])), work = tot('work');
      const c = {
        al: who.al, memberId: L, days: [], comparison: {}, lastMisses: [],
        kpi: { plan: T.plan, wins: T.wins, work, prod: work > 0 && num(T.wins) ? Math.round((T.wins / work) * 100) / 100 : null, visits: tot('visits'), face: tot('face'), main: tot('main'), talk: tot('talk'), deal: tot('deal') },
        recent: [...new Set(rows.map((r) => r.w))].slice(0, 4).map((w) => { const l = rows.filter((r) => r.w === w), seen = new Set(); return { week: md(w), issue: cut(l.filter((r) => r.is && !seen.has(r.p.t.id) && seen.add(r.p.t.id)).map((r) => `${r.p.t.name}：${r.is}`), 480), plan: '', results: l.filter((r) => r.q).slice(0, 10).map((r) => ({ what: `${r.p.t.name}：${r.q.what}`.slice(0, 500), judge: r.q.judge, note: num(r.b) ? `その後2週間の生産性 ${p2(r.b)}${num(r.d) ? `（前の2週間から${sg2(r.d)}）` : ''}` : '', why: r.q.why.slice(0, 250) })) }; }),
        input: {
          issue: cut([`この資料は、リーダー（${T.name}）が部下${T.on.length}名をどう育てているかの振り返りです。kpi は部下全員の${mo}の合計です。${num(T.gp) ? `リーダー本人を含む${T.unit}の目標は${cnt(T.gp)}、実績は${cnt(T.gw)}です。` : ''}`, `部下の生産性の変化を教育の結果として見ます。${up.length ? `${mo}に生産性が上がった部下は${up.join('、')}です。` : ''}`], 900),
          cause: cut([`週報の記入は${T.gate}週。${mo}までのアクションプランのうち、指導のあと2週間で生産性が上がったものは${rows.filter((r) => r.q && move(r.a, r.b) === 'up').length}件、下がったものは${rows.filter((r) => r.q && move(r.a, r.b) === 'down').length}件です。`], 900),
          evidence: cut(nums, 900),
          plan: '部下ごとの数字の変化と、週報の課題、アクションプランの実行をつなげて、リーダーの指導の効いている点と足りない点を見る。所見には必ず根拠の数字を添え、言い切りすぎない。',
          goal: 'リーダーへの問いかけは2件。1件目は、部下の課題をリーダー自身の言葉にさせる問い。2件目は、次の一手をリーダー本人に言わせる問い。', promises: [],
        },
      };
      AI[k] = { busy: 1 }; x.draw();
      try {
        const r = await MV.coach.ask(MV.coach.payload(c)), f = (s) => who.al.unmask(s).trim().slice(0, 600); delete AI[k];
        const q = T.on.slice().sort((a, b) => Math.abs((b.mv ? b.o.prod - b.before : 0)) - Math.abs((a.mv ? a.o.prod - a.before : 0)))[0];
        const one = q && q.mv ? `${q.t.name}さんの生産性は、${mLabel(prev(R.mo))}の${p2(q.before)}から${mo}は${p2(q.o.prod)}です。この変化は、どの行動の数字から来ていると見ていますか` : `${T.unit}の${mo}実績は、目標${cnt(T.gp)}に対して${cnt(T.gw)}です。この差は、どの行動の数字から来ていると見ていますか`;
        const ok = Array.isArray(r.review) && r.review.length && r.questions.length; if (!ok) throw new Error('AIの返答を読み取れませんでした。もう一度押してください');
        // 待っている間に、初期データに戻したり、リーダーが外れたりしたときは残さない
        if (x.gen() === gen && x.leads().some((n) => n.lead === id)) store.save({ kind: 'ai', leaderId: id, month: R.mo, gen, label: LABEL[T.st], at: x.now(), by: x.me(), body: JSON.stringify({ review: r.review.slice(0, 3).map(f), asks: [one].concat(r.questions.slice(0, 2).map(f)), nums }) });
      } catch (e) { AI[k] = { err: e.message }; }
      x.draw();
    }
    function saveMemo(id) {
      const R = range(), el = document.getElementById('ldmemo'), k = id + '|' + R.mo; if (!el) return;
      const v = el.value.trim().slice(0, 2000), d = store.get('memo', id, R.mo, x.gen()); delete DRAFT[k];
      if (v !== (d ? d.body : '') || store.state('memo', id, R.mo).err) store.save({ kind: 'memo', leaderId: id, month: R.mo, gen: x.gen(), label: '', body: v, at: x.now(), by: x.me() }).then((ok) => { if (ok) x.toast('管理者メモを保存しました'); });
      x.draw();
    }
    return {
      list, detail, run, saveMemo, retry: (kind, id) => store.retry(kind, id, range().mo),
      setPeriod(v) { period = v === 'all' || months().includes(v) ? v : 'all'; },
      has: (id) => x.leads().some((n) => n.lead === id),
      draft(el) { DRAFT[el.dataset.k] = el.value; const s = document.getElementById('ldmst'); if (s) s.textContent = '未保存の変更があります'; },
    };
  }
  MV.leaders = { judge, move, LABEL, view, NEED };
})();
