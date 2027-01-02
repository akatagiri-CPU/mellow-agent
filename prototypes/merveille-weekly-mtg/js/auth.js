/*
 * 起動：ログインと招待の確認、共有データ（Firestore の appState/main）の読み書き。
 *
 * 公開URL（merveille-weekly-mtg.onrender.com など）では、必ず Google ログイン → 招待の確認を通す。
 *   最初の管理者（firebase-config.js の OWNER_EMAIL）か、Firestore の invites/{小文字のメールアドレス} がある人だけが使える。
 *   権限は2種類。最初の管理者と、招待の role が admin の人は管理者。それ以外（role の無い以前の招待も）はリーダー。
 *   ログインと確認が終わるまで、画面の中身（試作データ・名前）は読み込まない。
 * ローカル確認モード：ホストが 127.0.0.1 か localhost で、かつ ?localtest=1 を付けたときだけ。
 *   管理者としてログインした扱いで、保存はこのブラウザ（localStorage）、招待メンバーは画面確認用の仮の一覧。
 *   &role=admin で追加した管理者、&role=leader でリーダーの画面を確かめられる。&name=氏名 で表示名（主担当の照らし合わせに使う）も決められる。
 */
(function () {
  const MV = (window.MV = window.MV || {});
  const root = document.getElementById('app');
  const host = location.hostname;
  const LOCAL = (host === '127.0.0.1' || host === 'localhost') && new URLSearchParams(location.search).get('localtest') === '1';
  const APP_SCRIPTS = ['js/week-keys.js', 'js/seed.js', 'js/data-source.js', 'js/store.js', 'js/recordings.js', 'js/mv-nippo.js', 'js/coach.js', 'js/ai-logs.js', 'js/leader-analysis.js', 'js/app.js'];
  const OWNER = String(MV.OWNER_EMAIL || '').trim().toLowerCase();
  const lower = (e) => String(e || '').trim().toLowerCase();
  /** 権限は admin（管理者）か leader（リーダー）。決めていない値や、role の無い以前の招待はリーダーにする */
  const roleOf = (r) => (r === 'admin' ? 'admin' : 'leader');
  /** owner は管理者かどうか、rootOwner は最初の管理者（外すことも、リーダーに変えることもできない）かどうか */
  const sessionOf = (email, owner, name) => ({ email, owner, role: owner ? 'admin' : 'leader', rootOwner: email === OWNER, name });
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  /* ---------- リーダー表示（最初の管理者だけ） ----------
   * 管理者がリーダーの画面を見せるための表示。切り替えるときは印を1つ置いて読み直し、リーダーでログインしたときと同じ手順で画面を作る。
   * 印は読んだらすぐ消すので、再読み込みやログインし直しをすると管理者に戻る。最初の管理者と確かめられたときだけ使う。
   * 保存はしない：保存先を「読むだけ」に差し替え、Firestore への書き込みの関数も、すべて断るものに差し替える。 */
  const PVK = 'merveille-weekly-mtg:leader-view';
  MV.PV_NOTE = 'リーダー表示中のため保存されません';
  let PV = (() => {
    try { const x = JSON.parse(sessionStorage.getItem(PVK)); sessionStorage.removeItem(PVK); return x && typeof x.id === 'string' && x.id && Math.abs(Date.now() - x.at) < 60000 ? { id: x.id, name: String(x.name || '').slice(0, 40) } : null; } catch (e) { return null; }
  })();
  const pvSession = () => ({ email: '', owner: false, role: 'leader', rootOwner: false, name: PV.name, preview: PV.id });
  /** 切り替えの入口と出口。入口は最初の管理者、出口はリーダー表示中にだけ渡す */
  const pvEnter = (id, name) => { try { sessionStorage.setItem(PVK, JSON.stringify({ id, name, at: Date.now() })); } catch (e) { return false; } location.reload(); return true; };
  const pvOpts = (ses) => (ses.preview ? { leaderBack: () => location.reload() } : ses.rootOwner ? { leaderView: pvEnter } : {});
  const pvNo = () => Promise.reject(new Error(MV.PV_NOTE));
  const pvFb = (f) => Object.assign({}, f, { fs: Object.assign({}, f.fs, { setDoc: pvNo, updateDoc: pvNo, deleteDoc: pvNo, addDoc: pvNo, runTransaction: pvNo, writeBatch: () => ({ set() {}, update() {}, delete() {}, commit: pvNo }) }) });
  /** 切り替えた時点の内容を読むだけの保存先。開いている週などの表示の状態も、管理者の分とは分ける */
  const pvStore = (st) => ({ cloud: !!st.cloud, memoryOnly: false, status: 'saved', lastError: '', onStatus: null, onRemote: null, onPeek: null, load() { const x = st.load(); if (x) delete x.ui; return x; }, loadOld: () => null, save: () => true, adopt() {}, flush() {}, clear() {}, pending: () => false });
  const pvRec = (r) => Object.assign({}, r, { addFile: pvNo, addUrl: pvNo, remove: pvNo });

  /** 画面の部品を順に読む。1つ読むごとに、読み込み中の画面の進み具合を進める */
  function loadScripts(list) {
    let n = 0; const done = () => splashTo(50 + (++n / list.length) * 20);
    return list.reduce((p, src) => p.then(() => new Promise((ok, ng) => {
      const s = document.createElement('script');
      s.src = src; s.onload = () => { done(); ok(); }; s.onerror = () => ng(new Error('load ' + src));
      document.head.appendChild(s);
    })), Promise.resolve());
  }

  /* ---------- 公式ロゴ（ログイン画面と上の帯で共通） ---------- */
  // 画像を読めなかったときは、壊れた画像を出さずに会社名の文字に切り替える
  let logoNg = false;
  const LOGO_TXT = '<span class="mlogo-t">株式会社メルヴェイユ</span>';
  MV.logo = () => (logoNg ? LOGO_TXT : '<img class="mlogo" src="assets/merveille-logo.png" alt="株式会社メルヴェイユ">');
  document.addEventListener('error', (e) => {
    if (!e.target.matches || !e.target.matches('img.mlogo')) return;
    logoNg = true;
    e.target.outerHTML = LOGO_TXT;
  }, true);

  /* ---------- 読み込み中の画面 ----------
   * 進み具合は実際の段階で決める：ログインの部品 25、ログインの確認 40、招待の確認 50、画面の部品 70、共有データとMV日報の数字 85、描画 100。
   * 段階の間は、次の段階の手前まで少しずつ進める（追い越さない）。100 になったら、ふわっと消す。 */
  const TIPS = ['数字を見てから課題を話そう', '次の一手は本人に言ってもらおう', '小さく試して、すぐ測ろう', '今週の一件が来月の数字になる', 'やったかどうかを○×で振り返ろう'];
  const STAGES = [25, 40, 50, 70, 85, 100];
  let sp = null; // { el, v：表示中の値, to：終わった段階, ts：止める時計 }
  function splashDraw() { const n = Math.floor(sp.v); sp.el.querySelector('.ldg-n').textContent = n + '%'; sp.el.querySelector('.ldg-b i').style.width = n + '%'; sp.el.querySelector('.ldg-b').setAttribute('aria-valuenow', n); }
  function splash(text) {
    if (!sp) {
      const el = document.createElement('div'); el.id = 'splash';
      el.innerHTML = `<div class="ldg-c"><div class="ldg-r"><img src="assets/loading-illust.png" width="54" height="80" alt=""><p class="ldg-t">読み込み中<span class="ldg-d" aria-hidden="true"><i>.</i><i>.</i><i>.</i></span></p><b class="ldg-n">0%</b></div><div class="ldg-b" role="progressbar" aria-label="読み込みの進み具合" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><i></i></div><p class="ldg-q">${TIPS[0]}</p><p class="ldg-s" role="status"></p></div>`;
      document.body.appendChild(el);
      let k = 0; const q = el.querySelector('.ldg-q');
      sp = { el, v: 0, to: 0, ts: [
        setInterval(() => { const cap = (STAGES.find((x) => x > sp.to) || 100) - 1; sp.v = Math.max(sp.v, sp.to, Math.min(cap, sp.v + Math.max(0.06, (cap - sp.v) * 0.03))); splashDraw(); }, 100),
        setInterval(() => { q.classList.add('off'); setTimeout(() => { q.textContent = TIPS[++k % TIPS.length]; q.classList.remove('off'); }, 350); }, 3000),
        setTimeout(() => el.classList.add('slow'), 3000)] };
    }
    if (text) sp.el.querySelector('.ldg-s').textContent = text;
  }
  function splashTo(n) { if (sp) { sp.to = Math.max(sp.to, n); sp.v = Math.max(sp.v, sp.to); splashDraw(); } }
  function splashStop() { const x = sp; sp = null; x.ts.forEach((t) => { clearInterval(t); clearTimeout(t); }); return x.el; }
  /** すぐに消す（ログイン画面や案内を出すとき） */
  function splashOff() { if (sp) splashStop().remove(); }
  /** 本画面ができたあと：100% を見せてから、ふわっと消す */
  function splashEnd() { if (!sp) return; splashTo(100); const el = splashStop(); setTimeout(() => el.classList.add('out'), 200); setTimeout(() => el.remove(), 650); }

  /* ---------- ログイン前後のカード ---------- */
  function card(inner) {
    splashOff(); PV = null; // ログインし直したら、管理者に戻った状態から始める
    document.body.className = 'auth';
    root.innerHTML = `<div class="authw"><div class="authc" role="main"><div class="ab">${MV.logo()}<span class="bsep" aria-hidden="true"></span>週次面談</div>${inner}</div></div>`;
  }
  /**
   * アプリの中のブラウザ（LINE・Slack・Grok・Instagram など）かどうか。Googleのログインが途中で止まりやすい。
   * iPhoneの標準のSafariには Safari/ が入り、アプリ内の画面には入らない。ホーム画面に保存したアプリは対象外。
   * アプリが標準のSafari画面を使う場合は見分けられない。
   */
  function inApp() {
    const u = navigator.userAgent || '';
    if (/\bLine\/|FBAN|FBAV|FB_IAB|Instagram|Slack|Grok|Twitter|MicroMessenger|; wv\)/i.test(u)) return true;
    const home = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
    return /iPhone|iPad|iPod/.test(u) && !/Safari\//.test(u) && !home;
  }
  /** iPhone・iPad かどうか。iPadのSafariはMacと名乗るので、指で触れる画面かどうかで見分ける */
  const isIos = () => /iPhone|iPad|iPod/.test(navigator.userAgent || '') || (/Macintosh/.test(navigator.userAgent || '') && navigator.maxTouchPoints > 1);
  const storeOk = () => { try { const k = '__mvt'; sessionStorage.setItem(k, '1'); sessionStorage.removeItem(k); return true; } catch (e) { return false; } };
  /** 携帯・タブレットかどうか。窓（ポップアップ）を使わず、ページを移動してログインする */
  const isMobile = () => isIos() || /Android|Mobi/i.test(navigator.userAgent || '');
  const GUIDE = () => (isIos() ? '右下のSafariマークから通常のSafariで開き直すか、' : 'ChromeやSafariなど通常のブラウザで開き直すか、') + '下の『メールでログイン（パスワード不要）』をお使いください';
  /** Googleログインが開けないときは、案内を出してメールの入力欄へ進んでもらう */
  function guideMail() {
    const g = document.getElementById('aguide'), m = document.getElementById('mail');
    if (!g || !m) return;
    g.textContent = GUIDE(); g.hidden = false;
    m.focus({ preventScroll: true });
    g.scrollIntoView({ block: 'center' });
  }
  const MAILK = 'merveille-weekly-mtg:mail', LASTK = 'merveille-weekly-mtg:last', PICKK = 'merveille-weekly-mtg:pick', GOK = 'merveille-weekly-mtg:go';
  /** ブラウザの保存が使えないときも、ログインは続けられるようにする */
  const keep = (st, k, v) => { try { const s = window[st]; if (v === undefined) return s.getItem(k) || ''; if (v) s.setItem(k, v); else s.removeItem(k); } catch (e) { /* 保存できなくても続ける */ } return ''; };
  const mailOk = (v) => v.length <= 254 && /^[^\s@/]+@[^\s@/]+\.[^\s@/]+$/.test(v);
  const say = (text, good) => { const el = document.getElementById('amsg'); if (el) { el.textContent = text; el.classList.toggle('ok', !!good); } };
  function showLogin(msg) {
    card(`<h1>ログイン</h1>${inApp() ? '<p class="ainapp" role="note">アプリ内のブラウザではログインが止まることがあります。SafariまたはChromeで開き直すとスムーズです</p>' : ''}<p class="lead">招待されたメールアドレスでログインしてください。</p>
<button type="button" class="gbtn" id="login"></button>
<button type="button" class="lnk apick" id="pick">別のGoogleアカウントを選ぶ</button>
<p class="ainapp aguide" id="aguide" role="alert" hidden></p>
<form class="amail" id="mailf" novalidate><label for="mail">メールでログイン（パスワード不要）</label><input id="mail" type="email" inputmode="email" autocomplete="email" maxlength="254" placeholder="例：name@example.com"><button type="submit" class="gbtn sec">ログイン用のメールを受け取る</button></form>
<p class="amsg" id="amsg" role="alert">${esc(msg || '')}</p>
<p class="anote">利用できるのは、管理者が招待したアカウントだけです。</p>`);
    gate();
    document.getElementById('login').addEventListener('click', () => login(false));
    document.getElementById('pick').addEventListener('click', () => login(true));
    document.getElementById('mailf').addEventListener('submit', (e) => { e.preventDefault(); sendMail(e.target.querySelector('button')); });
  }
  /** Googleログインの準備ができるまでは、ボタンを押せないようにする（準備の前に押すと、ログインの窓がふさがれることがある） */
  function gate(going) {
    const a = document.getElementById('login'), b = document.getElementById('pick');
    if (!a || !b) return;
    a.disabled = b.disabled = !ready || !!going;
    a.textContent = going ? 'Googleの画面へ移動しています' : ready ? 'Googleアカウントでログイン' : '準備しています';
  }
  const setReady = () => { if (!ready) { ready = true; gate(); } };
  function showWait(text) { document.body.className = ''; root.innerHTML = ''; splash(text); }
  function showNotInvited(email) {
    card(`<h1>利用できません</h1><p class="lead">このアカウントは招待されていません。管理者にメールアドレスの登録を依頼してください。</p>
<p class="aem">ログイン中：${esc(email)}</p>
<button type="button" class="gbtn sec" id="relogin">別のアカウントで入り直す（ログアウト）</button>`);
    document.getElementById('relogin').addEventListener('click', switchUser);
  }
  function showError(title, text, email) {
    card(`<h1>${esc(title)}</h1><p class="lead">${esc(text)}</p>${email ? `<p class="aem">ログイン中：${esc(email)}</p>` : ''}
<button type="button" class="gbtn" id="retry">もう一度試す</button>
<button type="button" class="gbtn sec" id="relogin">別のアカウントで入り直す（ログアウト）</button>`);
    document.getElementById('retry').addEventListener('click', () => location.reload());
    document.getElementById('relogin').addEventListener('click', switchUser);
  }

  /* ---------- ローカル確認モード ---------- */
  function startLocal() {
    const KEY = 'merveille-weekly-mtg:invites-local';
    const read = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) { return {}; } };
    const write = (m) => localStorage.setItem(KEY, JSON.stringify(m));
    const invites = {
      list: () => Promise.resolve(Object.values(read()).map((x) => Object.assign({}, x, { role: roleOf(x.role) }))),
      add: (email, name, role) => { const m = read(); m[email] = { email, name: name || '', role: roleOf(role), invitedAt: new Date().toISOString(), invitedBy: OWNER }; write(m); return Promise.resolve(); },
      setRole: (em, role) => { const m = read(); if (!m[em]) return Promise.reject(new Error('not-found')); m[em].role = roleOf(role); write(m); return Promise.resolve(); },
      setName: (em, name, role) => { const m = read(); if (!m[em]) return Promise.reject(new Error('not-found')); Object.assign(m[em], { name, role: roleOf(role) }); write(m); return Promise.resolve(); },
      remove: (em) => { const m = read(); delete m[em]; write(m); return Promise.resolve(); },
    };
    const q = new URLSearchParams(location.search), role = q.get('role'), owner = role !== 'leader', nm = (q.get('name') || '').trim().slice(0, 40);
    const base = !owner ? sessionOf('leader@example.com', false, nm || 'リーダー') : role === 'admin' ? sessionOf('admin@example.com', true, nm || '追加した管理者') : sessionOf(OWNER, true, MV.OWNER_NAME || '管理者');
    const pv = base.rootOwner && PV, session = pv ? pvSession() : base, adm = session.owner, recs = () => MV.createLocalRecordings();
    // &splash=1：読み込み中の画面の確認用（&hold=ミリ秒 だけ、途中で待つ）
    if (q.get('splash') === '1') splash('');
    splashTo(50);
    loadScripts(APP_SCRIPTS).then(() => new Promise((r) => { if (sp) setTimeout(r, Math.min(60000, Number(q.get('hold')) || 0)); else r(); })).then(() => {
      document.body.className = '';
      MV.startApp({ store: pv ? pvStore(MV.Store) : MV.Store, session: Object.assign(session, { local: true }), invites: adm ? invites : null, recordings: pv ? pvRec(recs()) : recs(), aiLogs: MV.createLocalAiLogs(session), leaderAnalysis: adm ? MV.createLocalLeaders(session) : null, signOut: () => { location.href = location.pathname; }, ...pvOpts(session) });
      splashEnd();
    });
  }

  /* ---------- 公開URL：Google ログイン＋招待の確認＋共有データ ---------- */
  // ready：Googleログインのボタンを押せるか。Firebaseの準備が終わったときと、読み込めずに理由を伝えるときに true
  let fb = null, sdk = null, asked = false, ready = false, started = false, linking = false, linkNg = '';
  function startCloud() {
    // back：Googleの画面から戻ってきたところ。確認が終わるまではログインのボタンを出さない
    const byMail = location.search.includes('oobCode='), back = !byMail && !!keep('sessionStorage', GOK);
    keep('sessionStorage', GOK, '');
    // 前に使ったアカウントがあるときも、ログインの確認が終わるまでは読み込み中の画面にする（確認が進まなければログイン画面を出す）
    const known = !!keep('localStorage', LASTK) && !keep('sessionStorage', PICKK);
    if (byMail || back || known) showWait('ログインを確認しています'); else showLogin('');
    if (known && !byMail && !back) setTimeout(() => { if (!asked && sp) { ready = !!fb; showLogin(fb ? '' : SDKNG); } }, 15000);
    // 「戻る」で前の画面のまま表示されたときに、ボタンを押せる状態へ戻す
    window.addEventListener('pageshow', (e) => { if (e.persisted) { keep('sessionStorage', GOK, ''); gate(); } });
    // 戻ってきたあとに確認が進まないときは、待たせ続けずログイン画面を出す
    const late = back ? new Promise((r) => setTimeout(() => r({ code: 'mv/not-done' }), 15000)) : null;
    if (late) late.then(() => { if (!fb) { ready = true; showLogin(SDKNG); } });
    const B = MV.FIREBASE_SDK;
    sdk = Promise.all([import(B + 'firebase-app.js'), import(B + 'firebase-auth.js'), import(B + 'firebase-firestore.js')]).then(([ap, au, fs]) => {
      const app = ap.initializeApp(MV.firebaseConfig);
      fb = { au, fs, auth: au.getAuth(app), db: fs.getFirestore(app) };
      return fb;
    });
    sdk.then(() => {
      splashTo(25);
      fb.auth.languageCode = 'ja';
      linking = fb.au.isSignInWithEmailLink(fb.auth, location.href);
      if (linking) openMailLink(location.href);
      // ページを移動するログインの結果。成功は onAuthStateChanged に届くので、ここでは入れなかった理由だけを受け取る
      let user = null, told = false;
      const got = fb.au.getRedirectResult(fb.auth).then((r) => (r || !back ? null : { code: 'mv/not-done' }), (e) => e || {});
      const result = late ? Promise.race([got, late]) : got;
      result.then((e) => { if (e && !user && !started && !linking) { told = true; loginNg(e); } });
      // 最初の知らせは、ログインの窓を開くための部品まで読み終えたあとに届く。届かないときも、少し待って押せるようにする
      setTimeout(setReady, 5000);
      fb.au.onAuthStateChanged(fb.auth, (u) => {
        setReady(); asked = true; splashTo(40);
        user = u;
        if (linking) return; // メールのリンクの確認が終わるまで、前のログインや未ログインの画面を出さない
        if (u) onUser(u);
        else if (started) location.reload(); // ログアウトしたら画面の中身を残さない
        else result.then(() => { if (user) return; if (told) told = false; else showLogin(linkNg); }); // リンクで入れなかった理由は、ログイン画面に出したままにする
      });
    }).catch(() => { ready = true; showLogin(SDKNG); });
  }
  /** Googleの画面から戻ったのに入れなかったとき：理由と、メールでログインする案内を出す */
  function loginNg(e) {
    ready = true;
    showLogin(authMsg(e));
    if (!STOPPED.includes(e.code)) guideMail();
  }
  const STOPPED = ['auth/popup-closed-by-user', 'auth/cancelled-popup-request', 'auth/user-cancelled', 'auth/redirect-cancelled-by-user'];
  const SDKNG = 'ログインの準備ができませんでした。通信状況を確認して、ページを再読み込みしてください。';
  const authMsg = (e) => {
    const c = (e && e.code) || '';
    if (STOPPED.includes(c)) return 'ログインを中止しました。もう一度お試しください。';
    if (c === 'mv/not-done') return 'ログインが完了しませんでした。もう一度お試しください。';
    if (c === 'auth/network-request-failed') return '通信できませんでした。通信状況を確認して、もう一度お試しください。';
    if (c === 'auth/quota-exceeded' || c === 'auth/too-many-requests') return '送信できる回数の上限に達しました。時間をおくか、Googleアカウントでログインしてください。';
    if (c === 'auth/operation-not-allowed') return 'メールでのログインは、まだ使えません。Googleアカウントでログインするか、管理者に連絡してください。';
    if (c === 'auth/invalid-action-code' || c === 'auth/expired-action-code') return 'このリンクは期限切れか、使用済みです。もう一度メールを受け取ってください。';
    if (c === 'auth/invalid-email') return 'メールアドレスが、リンクを受け取ったものと違います。もう一度メールを受け取ってください。';
    if (c === 'auth/unauthorized-domain' || c === 'auth/unauthorized-continue-uri') return 'このURLではログインできません。管理者に連絡してください。';
    return 'ログインできませんでした。もう一度お試しください。';
  };
  /** 普段は前に使ったアカウントで進める。アカウントを選ぶ画面は、別のアカウントに切り替えるときだけ出す */
  function login(pick) {
    say('');
    pick = pick || !!keep('sessionStorage', PICKK);
    if (!fb) { say(SDKNG); return; }
    const g = document.getElementById('aguide');
    if (g) g.hidden = true;
    const p = new fb.au.GoogleAuthProvider();
    const last = keep('localStorage', LASTK);
    if (pick) p.setCustomParameters({ prompt: 'select_account' });
    else if (last) p.setCustomParameters({ login_hint: last });
    // 移動するログインは、このブラウザに控えを残せないと戻ってこられない
    if (!storeOk() && isMobile()) { guideMail(); return; }
    if (isMobile()) { goGoogle(p); return; }
    // 押した操作の中で、そのまま窓を開く。間に .then() などを挟むと、押した操作とみなされず窓がふさがれることがある
    fb.au.signInWithPopup(fb.auth, p).catch((e) => {
      const c = (e && e.code) || '';
      if (NOPOP.includes(c)) {
        if (!storeOk()) { guideMail(); return; }
        // それ以外のブラウザでは、ページを移動するログインに切り替える
        if (c !== 'auth/web-storage-unsupported') return goGoogle(p);
      }
      throw e;
    }).catch((e) => say(authMsg(e)));
  }
  /** ページを移動するログイン。戻ってきたことが分かるように印を残し、移動できなかったときは印を消して理由を出す */
  function goGoogle(p) {
    keep('sessionStorage', GOK, '1');
    gate(true);
    setTimeout(() => gate(), 8000); // 移動を途中で取り消したときも、もう一度押せるようにする
    return fb.au.signInWithRedirect(fb.auth, p).then(() => gate()).catch((e) => { keep('sessionStorage', GOK, ''); loginNg(e || {}); });
  }
  /** ログインの窓を開けない、または窓との受け渡しに使う保存がブラウザに制限されている */
  const NOPOP = ['auth/popup-blocked', 'auth/operation-not-supported-in-this-environment', 'auth/operation-not-supported-in-environment', 'auth/web-storage-unsupported'];
  /* ---------- メールリンクログイン（パスワードなし） ----------
   * 入れたアドレスにログイン用のリンクを送る。招待の有無はここでは答えず、リンクを開いたあと Google と同じ確認（onUser）を通す。 */
  function sendMail(btn) {
    const v = lower(document.getElementById('mail').value);
    if (!mailOk(v)) { say('メールアドレスを正しい形で入れてください（例：name@example.com）'); return; }
    say(''); btn.disabled = true;
    sdk.then(() => fb.au.sendSignInLinkToEmail(fb.auth, v, { url: location.origin + location.pathname, handleCodeInApp: true })).then(() => {
      keep('localStorage', MAILK, v);
      say('ログイン用のメールを送りました。届いたリンクを、この画面と同じブラウザで開いてください。見当たらないときは迷惑メールも確認してください。', true);
    }).catch((e) => say(fb ? authMsg(e) : SDKNG)).then(() => { btn.disabled = false; });
  }
  function openMailLink(href) {
    const go = (mail) => {
      showWait('ログインを確認しています');
      history.replaceState(null, '', location.pathname); // 一度きりのリンクをURLや履歴に残さない
      fb.au.signInWithEmailLink(fb.auth, mail, href).then((r) => { linking = false; keep('localStorage', MAILK, ''); onUser(r.user); }, (e) => { linking = false; linkNg = authMsg(e); showLogin(linkNg); });
    };
    const saved = keep('localStorage', MAILK);
    if (saved) { go(saved); return; }
    // 別のブラウザで開いたときは、本人の確認のためにアドレスを入れてもらう
    card(`<h1>メールアドレスの確認</h1><p class="lead">ログイン用のメールを受け取ったアドレスを入れてください。</p>
<form class="amail" id="mailc" novalidate><label for="mail">メールアドレス</label><input id="mail" type="email" inputmode="email" autocomplete="email" maxlength="254"><button type="submit" class="gbtn">ログインする</button></form><p class="amsg" id="amsg" role="alert"></p>`);
    document.getElementById('mailc').addEventListener('submit', (e) => { e.preventDefault(); const v = lower(document.getElementById('mail').value); if (mailOk(v)) go(v); else say('メールアドレスを正しい形で入れてください（例：name@example.com）'); });
  }
  function switchUser() { keep('sessionStorage', PICKK, '1'); logout(); }
  function logout() {
    keep('localStorage', LASTK, '');
    if (!fb) { location.href = location.pathname; return; }
    fb.au.signOut(fb.auth).catch(() => location.reload());
  }

  /**
   * 画面に出す氏名：最初の管理者は決めた氏名。招待メンバー（管理者・リーダー）は 招待の表示名 → Googleアカウント名 → メールの@の前。
   * 招待メンバー本人は invites に書き込めないため、Googleアカウント名は保存せず画面の表示にだけ使う。
   */
  function displayName(root, invName, u, email) {
    if (invName) return invName;
    if (root) return MV.OWNER_NAME || '片桐';
    return String((u && u.displayName) || '').trim() || email.split('@')[0];
  }

  async function onUser(u) {
    if (started) return;
    const email = lower(u.email);
    // 本人のものと確かめられていないメールアドレスでは入れない（他人のアドレスを名乗る登録への対策。ルールでも止める）
    if (u.emailVerified !== true) return showError('利用できません', 'メールアドレスの確認ができていません。Googleアカウントか、ログイン用のメールで入り直してください。', email);
    const isRoot = !!email && email === OWNER;
    showWait('招待を確認しています'); splashTo(40);
    let ok = isRoot, owner = isRoot, invName = '';
    if (email) {
      try {
        const d = await fb.fs.getDoc(fb.fs.doc(fb.db, MV.INVITES, email));
        if (d.exists()) { const x = d.data() || {}; ok = true; owner = isRoot || roleOf(x.role) === 'admin'; invName = String(x.name || '').trim(); }
      } catch (e) {
        // 招待されていない人は、ルールで読み取りが拒否される（最初の管理者は読めなくても使える）
        if (!isRoot) {
          if (e && e.code === 'permission-denied') ok = false;
          else return showError('確認できませんでした', '招待の確認ができませんでした。通信状況を確認して、もう一度お試しください。', email);
        }
      }
    }
    if (!ok) return showNotInvited(email);
    keep('localStorage', LASTK, email); keep('sessionStorage', PICKK, '');
    const name = displayName(isRoot, invName, u, email);
    showWait('読み込んでいます'); splashTo(50);
    const pv = isRoot && PV, f = pv ? pvFb(fb) : fb, session = pv ? pvSession() : sessionOf(email, owner, name), adm = session.owner;
    let store;
    try {
      await loadScripts(APP_SCRIPTS);
      store = await cloudStore(email, f); if (pv) store = pvStore(store); splashTo(85);
    } catch (e) {
      return showError('読み込めませんでした', e && e.code === 'permission-denied' ? '共有データを読む権限がありません。管理者に連絡してください。' : '共有データを読み込めませんでした。通信状況を確認して、もう一度お試しください。', email);
    }
    started = true;
    await new Promise((r) => setTimeout(r, 30)); // 描画の前に、進み具合を画面に出す
    document.body.className = '';
    const recs = MV.createCloudRecordings(f, { email, name });
    MV.startApp({ store, session, invites: adm ? cloudInvites(email) : null, recordings: pv ? pvRec(recs) : recs, aiLogs: MV.createCloudAiLogs(f, { email, owner: adm, preview: session.preview }), leaderAnalysis: adm ? MV.createCloudLeaders(f, { email }) : null, signOut: logout, ...pvOpts(session) });
    splashEnd();
  }

  /* ---------- 共有データ：appState/main ----------
   * 1つの文書に、画面の記録（S のうち ui 以外）を JSON 文字列で入れる：{ data, v, updatedAt, updatedBy }
   * 画面の表示状態（ui：開いている週・下書きなど）は共有せず、各自のブラウザに置く。
   * 同時に編集したときは、後から保存した方が残る（文書単位の後勝ち）。 */
  function cloudStore(email, f) {
    const { fs, db } = f;
    const ref = fs.doc(db, MV.STATE_DOC[0], MV.STATE_DOC[1]);
    const UIK = 'merveille-weekly-mtg:ui:' + email;
    // mine：画面が今持っている共有部分（最後に保存した内容か、取り込んだ相手の内容）。seen：最後に受け取った相手の内容
    let shared = null, mine = null, seen = null, wait = null, timer = null, inflight = 0, status = 'saved';
    const on = { status: null, remote: null, peek: null };
    const setStatus = (s) => { status = s; if (on.status) on.status(s); };
    const busy = () => wait != null || !!timer || inflight > 0;
    let lastErr = '';
    const errText = (e) => { const c = (e && e.code) || ''; return c === 'permission-denied' ? '権限エラー' : c === 'resource-exhausted' ? '容量上限' : c === 'invalid-argument' ? 'データが大きすぎます' : c === 'unavailable' || navigator.onLine === false ? '通信エラー' : c ? 'エラー：' + c : '通信エラー'; };
    function write() {
      timer = null;
      if (wait == null) return;
      const j = wait; wait = null; inflight++;
      if (j.length > 900000) console.warn('[save] 共有データが大きくなっています', j.length);
      setStatus(navigator.onLine === false ? 'offline' : 'syncing');
      fs.setDoc(ref, { data: j, v: 2, updatedAt: fs.serverTimestamp(), updatedBy: email }).then(() => {
        inflight--;
        lastErr = '';
        if (!busy()) setStatus('saved');
      }, (e) => {
        inflight--;
        console.error('[save]', e);
        lastErr = errText(e);
        mine = null; // 次の保存で必ず送り直す
        setStatus('error');
      });
    }
    window.addEventListener('offline', () => { if (busy()) setStatus('offline'); });
    window.addEventListener('online', () => { if (busy()) setStatus('syncing'); });
    const store = {
      cloud: true,
      memoryOnly: false,
      get status() { return status; },
      get lastError() { return lastErr; },
      set onStatus(f) { on.status = f; },
      set onRemote(f) { on.remote = f; },
      set onPeek(f) { on.peek = f; },
      load() {
        if (!shared) return null;
        let ui = null;
        try { ui = JSON.parse(localStorage.getItem(UIK)); } catch (e) { ui = null; }
        const st = JSON.parse(shared);
        if (ui) st.ui = ui;
        return st;
      },
      loadOld: () => null,
      /** 共有する中身が変わったときだけ送る（少し待ってまとめて送る）。送ったら true */
      save(state) {
        const rest = Object.assign({}, state);
        const ui = rest.ui; delete rest.ui;
        try { localStorage.setItem(UIK, JSON.stringify(Object.assign({}, ui || {}, { focus: null }))); } catch (e) { /* 表示状態だけなので無視 */ }
        const j = JSON.stringify(rest);
        if (j === mine) return false;
        mine = j; wait = j;
        clearTimeout(timer);
        timer = setTimeout(write, 600);
        setStatus(navigator.onLine === false ? 'offline' : 'syncing');
        return true;
      },
      /** 相手の変更を画面に取り込んだ */
      adopt(state) { const rest = Object.assign({}, state); delete rest.ui; mine = JSON.stringify(rest); },
      flush() { if (timer) { clearTimeout(timer); write(); } },
      clear() { /* 共有データは、初期データを保存し直すことで戻す */ },
      pending: () => busy(),
    };
    return new Promise((resolve, reject) => {
      let first = true;
      fs.onSnapshot(ref, (snap) => {
        const d = snap.exists() ? snap.data() : null;
        const j = d && typeof d.data === 'string' ? d.data : null;
        if (first) { first = false; shared = j; mine = j; seen = j; resolve(store); return; }
        if (snap.metadata && snap.metadata.hasPendingWrites) return; // 自分の書き込みの反映
        if (!j || j === mine || j === seen) return;
        if (busy()) { if (on.peek) on.peek(JSON.parse(j)); return; } // 自分の変更を送る途中は、自分の変更を優先する（後勝ち）。人の削除だけは引き継ぐ
        seen = j; shared = j;
        if (on.remote) on.remote(JSON.parse(j), d.updatedBy || '');
      }, (e) => {
        if (first) { first = false; reject(e); return; }
        setStatus('error');
      });
    });
  }

  /* ---------- 招待メンバー：invites/{小文字のメールアドレス} ---------- */
  function cloudInvites(by) {
    const { fs, db } = fb;
    return {
      list: () => fs.getDocs(fs.collection(db, MV.INVITES)).then((qs) => {
        const out = [];
        qs.forEach((d) => { const x = d.data() || {}; out.push({ email: lower(x.email || d.id), name: x.name || '', role: roleOf(x.role) }); });
        return out;
      }),
      add: (email, name, role) => fs.setDoc(fs.doc(db, MV.INVITES, lower(email)), { email: lower(email), name: name || '', role: roleOf(role), invitedAt: fs.serverTimestamp(), invitedBy: by }),
      setRole: (em, role) => fs.updateDoc(fs.doc(db, MV.INVITES, lower(em)), { role: roleOf(role) }),
      // 権限の無い以前の招待もルールで通るように、今の権限を一緒に入れる（権限は変わらない）
      setName: (em, name, role) => fs.updateDoc(fs.doc(db, MV.INVITES, lower(em)), { name, role: roleOf(role) }),
      remove: (em) => fs.deleteDoc(fs.doc(db, MV.INVITES, lower(em))),
    };
  }

  if (LOCAL) startLocal(); else startCloud();
})();
