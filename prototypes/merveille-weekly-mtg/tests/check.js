/* 試作版の確認スクリプト（Playwright）
 * 実行：node prototypes/merveille-weekly-mtg/tests/check.js
 * 1人ずつの箱（v4）の確認。PC幅1280とスマホ幅390の両方で動かす。
 * 中で小さなサーバーを立て、画面の確認は http://127.0.0.1:<port>/index.html?localtest=1（ローカル確認モード）で行う。
 *  0) ログイン（パラメータなし・本番URLではログイン画面だけ、DOMに中身なし）、招待の確認、共有データの同期、招待メンバーの画面
 *     Firebase は偽物に差し替える（本物には接続しない）
 *  1) 人物リストと前の人へ／次の人へ、面談の進み具合、5つのタブが同じ箱の中で切り替わる
 *  2) 先週の約束と結果がアイコンと言葉で出る、その場で結果を選べる、約束の文が省略されない
 *  3) 持ち越しの自動化、期限超過ラベルの数、確定（未入力があると確定できない）
 *  4) 通常の人の箱：数字が先、月間累計の表示、約束を開いて書ける、結果が未入力でも確定できる
 *  5) 前週の約束があるのに「なし」と出ない、「施策」の言葉が出ない
 *  6) 自動判定、個人の基準値、手動区分の優先、値が無いときの扱い
 *  7) メモ（ログイン中の人の氏名で書く。今週の面談の右横で書き、過去の週で読める）
 *  8) 管理終了と取り消し、管理終了の一覧から開いて管理に戻す
 *  9) 以前の保存形式（v1）からの移行で、約束・結果・メモ・管理終了を失わない
 * 10) スマホ：管理者のスマホ表示（押しやすさ、横スクロールなし、メモ）。新人本人の画面は持たない
 * 11) 画面に「＋」ボタン、禁止記号、絵文字、時間表記、件数の小数がない
 * 13) 先週の振り返り（実行状況と効果検証、検証待ちの残り）、管理者の事前記入とMTGメモ、完了条件と効果の確認日、管理者の振り返りと約束に入れる、過去の週で見返す、以前のv2保存内容
 * 14) 固定の見出し・ボタン・案内文に個人名「原」がない
 * 15) 主担当が複数（原・河村）：一覧の担当名、絞り込み、基本情報での変更、約束の「誰が」、PCの左サイドバー固定
 * 16) 記入者と日時、再編集ごとの編集履歴（前の内容も残る）。編集日時は所要時間の表記に当たらない
 * 18) 本質が書ける週報：見出しとプレースホルダー、共有事項（記入・保存・記入者・編集履歴・折りたたみ・問題なしの週・過去の週）
 * 17) 実運用の仕上げ：人を追加、未入力のまま「今週は問題なし（報告なし）」で完了と取り消し、来週の重点のオン・オフと「重点のみ」、試作データを消して空から始める（確認付き）
 * 12) 件数は整数（入力・自動計算・表示）、日付は 2026/10/20 の形、過去の週は「翌週へ持ち越し」、提出の知らせが約束に重ならない、スマホのタブが1行
 * T-32) 公開前の守り：ログインの選び方・メールリンク、録音欄の描き直し、共有データの点検、文字数の上限、管理者だけの操作、ヘッダー設定案での動作（アプリ内ブラウザの案内は check-inapp.js）
 * データはすべて架空。ブラウザごとに別の保存領域で動かします。 */
const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
const http = require('http');
const DIR = path.resolve(__dirname, '..');
let ORIGIN = '';
let BASE = ''; // ローカル確認モード：http://127.0.0.1:<port>/index.html?localtest=1
const PROD = 'https://merveille-weekly-mtg.onrender.com';
const SDK = '**/firebasejs/**';
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css' };
/** 試作のフォルダをそのまま配る小さなサーバー */
function fileOf(urlPath) {
  const rel = decodeURIComponent(urlPath.split('?')[0]).replace(/^\/+/, '') || 'index.html';
  const f = path.resolve(DIR, rel);
  return f.startsWith(DIR) && fs.existsSync(f) && fs.statSync(f).isFile() ? f : null;
}
function serve(headers) {
  return new Promise((ok) => {
    const sv = http.createServer((req, res) => {
      const f = fileOf(req.url);
      if (!f) { res.writeHead(404); res.end('not found'); return; }
      res.writeHead(200, Object.assign({ 'content-type': TYPES[path.extname(f)] || 'application/octet-stream' }, headers));
      fs.createReadStream(f).pipe(res);
    });
    sv.listen(0, '127.0.0.1', () => ok(sv));
  });
}
let pass = 0, fail = 0;
const errs = [];

/** 週報ページの閉じてある欄（details.cmp）を開いておく。中の欄を調べる試験で使う */
const OPEN_ALL = () => new MutationObserver(() => document.querySelectorAll('details.cmp:not([open])').forEach((d) => { d.open = true; })).observe(document, { childList: true, subtree: true });
/** 左枠の折りたたみ（絞り込み・追加と箱の整理・管理メニュー）を開いた状態で始める。閉じた状態は sideUi で確かめる */
const OPEN_SIDE = () => { try { const k = 'merveille-weekly-mtg:side'; if (!localStorage.getItem(k)) localStorage.setItem(k, JSON.stringify({ w: 272, open: { filter: 1, add: 1, admin: 1 } })); } catch (e) { /* 保存できない場所では何もしない */ } };
async function open(b, width, tag, hash = '', o = {}) {
  const mobile = width < 500;
  const ctx = await b.newContext({ locale: 'ja-JP', viewport: { width, height: mobile ? 844 : 900 }, ...(mobile ? { isMobile: true, hasTouch: true } : {}) });
  const pg = await ctx.newPage();
  if (!o.closed) await pg.addInitScript(OPEN_ALL);
  if (!o.sideClosed) await pg.addInitScript(OPEN_SIDE);
  pg.on('pageerror', (e) => errs.push(`[${tag}] ${e.message}`));
  await pg.goto(BASE + hash);
  await pg.waitForTimeout(200);
  const H = { pg, ctx };
  H.w = (ms = 150) => pg.waitForTimeout(ms);
  H.text = () => pg.innerText('body');
  H.has = async (t) => (await H.text()).includes(t);
  H.ok = (n, v) => { if (v) pass++; else fail++; console.log(`${v ? 'OK' : 'NG'} [${tag}] ${n}`); };
  H.go = async (h) => { await pg.evaluate((x) => { location.hash = x; }, h); await H.w(200); };
  H.click = async (sel, text) => { const l = text ? pg.locator(sel, { hasText: text }).first() : pg.locator(sel).first(); await l.click(); await H.w(); };
  H.tab = async (label) => H.click('.tabs a', label);
  H.person = async (name) => {
    if (mobile) { const v = await pg.locator('.psel option', { hasText: name }).first().getAttribute('value'); await pg.selectOption('.psel select', v); await H.w(200); }
    else { await H.openBox(name); await H.click('.pp', name); }
  };
  /** 左の一覧で、その人の入っている箱が閉じていれば開く */
  H.openBox = async (name) => { await pg.evaluate((n) => { const a = [...document.querySelectorAll('.plist .pp')].find((x) => x.textContent.includes(n)); const s = a && a.closest('.pgx'); if (s && !s.classList.contains('open') && !s.classList.contains('qopen')) s.querySelector(':is(.gcbtn, button.gbt)').click(); }, name); await H.w(); };
  H.openAll = async () => { await pg.evaluate(() => document.querySelectorAll('.plist .pgx:not(.open):not(.qopen) :is(.gcbtn, button.gbt)').forEach((b) => b.click())); await H.w(); };
  H.boxName = async () => (await pg.locator('.bh h1').innerText()).split('\n')[0].replace(/(重点|要注意|通常|管理終了)$/, '').trim();
  H.noHScroll = async () => pg.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
  H.typeCe = async (loc, txt) => { await loc.click(); await pg.keyboard.press('Control+End'); await pg.keyboard.type(txt); await H.w(); };
  H.blur = async () => { await pg.evaluate(() => document.activeElement && document.activeElement.blur()); await H.w(); };
  H.reset = async () => { await pg.evaluate(() => { addEventListener('pagehide', () => localStorage.clear()); localStorage.clear(); history.replaceState(null, '', location.pathname + location.search); }); await pg.reload(); await H.w(250); };
  /** 開いている画面（覚えた内容）。URLに # があるときは、そのURLを返して不合格にする */
  H.nav = () => pg.evaluate(() => { if (location.href.includes('#')) return location.href; const n = JSON.parse(localStorage.getItem('mv_nav_v1')); return n.view === 'box' ? `${n.vtid}/${n.tab}` : n.view; });
  return H;
}

/* ---------- 0) ログイン・招待の確認・共有データ（Firebase は試験用の偽物に差し替える） ----------
 * 偽の Firebase は、同じブラウザの localStorage（__fakefs）を Firestore の代わりにし、
 * 別のタブの変更は storage イベントで受け取る。ログイン中の人はタブごとに sessionStorage で持つ。
 * 招待されていない人が invites を読むと、本物のルールと同じく permission-denied を返す。 */
const FAKE = {
  'firebase-app.js': `export function initializeApp(c) { return { options: c }; }`,
  'firebase-auth.js': `
const ls = [];
const nm = () => sessionStorage.getItem('__fakeName') || '';
let user = sessionStorage.getItem('__fakeUser') ? { email: sessionStorage.getItem('__fakeUser'), displayName: nm(), emailVerified: !sessionStorage.getItem('__fakeUnver') } : null;
export function getAuth() { return {}; }
export class GoogleAuthProvider { setCustomParameters(p) { window.__param = p; } }
export function isSignInWithEmailLink(a, h) { return /[?&]oobCode=/.test(h); }
export async function sendSignInLinkToEmail(a, em, o) { window.__mail = [em, o.url, o.handleCodeInApp]; }
export async function signInWithEmailLink(a, em, h) {
  if (/oobCode=bad/.test(h)) { const e = new Error('bad'); e.code = 'auth/invalid-action-code'; throw e; }
  user = { email: em, displayName: nm(), emailVerified: true }; sessionStorage.setItem('__fakeUser', em); ls.forEach((f) => f(user)); return { user };
}
export function onAuthStateChanged(a, cb) { ls.push(cb); setTimeout(() => cb(user), 0); return () => {}; }
export function getRedirectResult() { return Promise.resolve(null); }
export async function signInWithPopup() {
  window.__popup = (window.__popup || 0) + 1;
  const em = sessionStorage.getItem('__fakeLogin');
  if (sessionStorage.getItem('__fakeBlock')) { const e = new Error('blocked'); e.code = 'auth/popup-blocked'; throw e; }
  if (!em) { const e = new Error('closed'); e.code = 'auth/popup-closed-by-user'; throw e; }
  user = { email: em, displayName: nm(), emailVerified: true }; sessionStorage.setItem('__fakeUser', em); ls.forEach((f) => f(user)); return { user };
}
export async function signInWithRedirect() { window.__redirect = (window.__redirect || 0) + 1; }
export async function signOut() { user = null; sessionStorage.setItem('__fakeUser', ''); ls.forEach((f) => f(null)); }`,
  'firebase-firestore.js': `
const K = '__fakefs', OWNER = 'akatagiri@mellow-jp.biz';
const all = () => JSON.parse(localStorage.getItem(K) || '{}');
const put = (m) => localStorage.setItem(K, JSON.stringify(m));
const subs = [];
const notify = () => subs.forEach((f) => f());
window.addEventListener('storage', (e) => { if (e.key === K) notify(); });
const me = () => (sessionStorage.getItem('__fakeUser') || '').toLowerCase();
const invited = () => me() === OWNER || !!all()['invites/' + me()];
const deny = () => { const e = new Error('denied'); e.code = 'permission-denied'; return e; };
const snap = (id, v) => ({ id, exists: () => v !== undefined, data: () => v, metadata: { hasPendingWrites: false } });
const online = () => (navigator.onLine ? Promise.resolve() : new Promise((r) => window.addEventListener('online', r, { once: true })));
export function getFirestore() { return {}; }
export function doc(db, c, id) { return { c, id, path: c + '/' + id }; }
export function collection(db, c) { return { c }; }
export function serverTimestamp() { return { __ts: 1 }; }
export async function getDoc(r) { if (!invited()) throw deny(); return snap(r.id, all()[r.path]); }
export async function setDoc(r, v) {
  if (!invited() || (r.c === 'invites' && me() !== OWNER)) throw deny();
  const o = {}; Object.keys(v).forEach((k) => { o[k] = v[k] && v[k].__ts ? Date.now() : v[k]; });
  window.__writes = (window.__writes || 0) + 1;
  await online();
  if (window.__fakeFail) throw new Error('fail');
  const m = all(); m[r.path] = o; put(m); notify();
}
export async function deleteDoc(r) { if (me() !== OWNER) throw deny(); const m = all(); delete m[r.path]; put(m); notify(); }
export async function getDocs(c) { if (me() !== OWNER) throw deny(); const m = all(); const d = Object.keys(m).filter((k) => k.startsWith(c.c + '/')).map((k) => snap(k.slice(c.c.length + 1), m[k])); return { docs: d, forEach: (f) => d.forEach(f) }; }
export function onSnapshot(r, next, err) {
  if (!invited()) { setTimeout(() => err(deny()), 0); return () => {}; }
  let last = '\\u0000';
  const fire = () => { const v = all()[r.path]; const j = JSON.stringify(v); if (j === last) return; last = j; next(snap(r.id, v)); };
  subs.push(fire); setTimeout(fire, 0); return () => {};
}`,
};
async function fakeSdk(ctx, mode = 'fake') {
  await ctx.route(SDK, (rt) => {
    if (mode === 'block') return rt.abort();
    const name = rt.request().url().split('/').pop();
    rt.fulfill({ status: 200, headers: { 'content-type': 'text/javascript', 'access-control-allow-origin': '*' }, body: FAKE[name] || '' });
  });
}
/** 本番のURLへの通信を、このフォルダのファイルで答える（本番URLでもログインを飛ばせないことの確認用） */
async function prodRoute(ctx) {
  await ctx.route(`${PROD}/**`, (rt) => {
    const u = new URL(rt.request().url());
    const f = fileOf(u.pathname);
    if (!f) return rt.fulfill({ status: 404, body: '' });
    rt.fulfill({ status: 200, headers: { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream' }, body: fs.readFileSync(f) });
  });
}
const NAMES = ['藤井 蓮', '土屋 莉子', '岡 美月', '片桐', '主担当'];
/** ログイン前のDOMに、アプリの中身・架空データ・名前が無いこと */
async function bare(pg) {
  return pg.evaluate((names) => {
    const html = document.documentElement.outerHTML;
    return {
      login: !!document.querySelector('.authc') && document.body.classList.contains('auth'),
      side: !!document.querySelector('.side, .layout, .bh'),
      names: names.filter((n) => html.includes(n)),
      seed: !!(window.MV && (window.MV.seedExternal || window.MV.initialState || window.MV.app)) || !!document.querySelector('script[src*="seed"]'),
    };
  }, NAMES);
}
async function page(b, { width = 1280, user = '', login = '', name = '', tag, ctx: c0 } = {}) {
  const mobile = width < 500;
  const ctx = c0 || await b.newContext({ locale: 'ja-JP', viewport: { width, height: mobile ? 844 : 900 }, ...(mobile ? { isMobile: true, hasTouch: true } : {}) });
  if (!c0) await fakeSdk(ctx);
  const pg = await ctx.newPage();
  await pg.addInitScript(OPEN_ALL); await pg.addInitScript(OPEN_SIDE);
  pg.on('pageerror', (e) => errs.push(`[${tag}] ${e.message}`));
  await pg.addInitScript(([u, l, n]) => { if (!sessionStorage.getItem('__fakeInit')) { sessionStorage.setItem('__fakeInit', '1'); sessionStorage.setItem('__fakeUser', u); sessionStorage.setItem('__fakeLogin', l); sessionStorage.setItem('__fakeName', n); } }, [user, login, name]);
  return { ctx, pg };
}
const okf = (tag) => (n, v) => { if (v) pass++; else fail++; console.log(`${v ? 'OK' : 'NG'} [${tag}] ${n}`); };
const fsGet = (pg) => pg.evaluate(() => JSON.parse(localStorage.getItem('__fakefs') || '{}'));

async function auth(b) {
  let ok = okf('ログイン');
  // パラメータなしの 127.0.0.1：ログイン画面だけ（SDK が読めなくてもログイン画面のまま）
  {
    const ctx = await b.newContext({ locale: 'ja-JP', viewport: { width: 1280, height: 900 } });
    await fakeSdk(ctx, 'block');
    const pg = await ctx.newPage(); pg.on('pageerror', (e) => errs.push(`[ログイン] ${e.message}`));
    await pg.goto(`${ORIGIN}/index.html`); await pg.waitForTimeout(400);
    const r = await bare(pg);
    ok('http://127.0.0.1 をパラメータなしで開くと、Googleログインの画面だけが出る', r.login && !r.side && (await pg.locator('#login').innerText()) === 'Googleアカウントでログイン');
    ok('ログイン前のDOMに、アプリの中身・架空データ・名前が無い（試作データの読み込みもしない）', !r.side && !r.names.length && !r.seed);
    if (r.names.length) console.log('  ', r.names);
    await pg.click('#login'); await pg.waitForTimeout(200);
    ok('Firebase を読めないときは、ログインの準備ができない旨を出す', (await pg.locator('#amsg').innerText()).includes('ログインの準備ができませんでした'));
    for (const u of [`${ORIGIN}/index.html?localtest=0`, `${ORIGIN}/?localtest=true`, `${ORIGIN.replace('127.0.0.1', 'localhost')}/index.html`]) {
      await pg.goto(u); await pg.waitForTimeout(300);
      const x = await bare(pg);
      ok(`${u.replace(ORIGIN, '').replace(/:\d+/, '')} もログイン画面（ローカル確認は ?localtest=1 のときだけ）`, x.login && !x.side && !x.seed);
    }
    await ctx.close();
  }
  // 本番のURL：?localtest=1 を付けてもログインを飛ばせない
  {
    const ctx = await b.newContext({ locale: 'ja-JP', viewport: { width: 1280, height: 900 } });
    await prodRoute(ctx); await fakeSdk(ctx);
    const pg = await ctx.newPage(); pg.on('pageerror', (e) => errs.push(`[本番URL] ${e.message}`));
    for (const u of [`${PROD}/?localtest=1`, `${PROD}/index.html?localtest=1#p/t04/now`, `${PROD}/#targets`]) {
      await pg.goto(u); await pg.waitForTimeout(400);
      const x = await bare(pg);
      ok(`本番URL ${u.replace(PROD, '')} でもログイン画面のまま（中身なし）`, x.login && !x.side && !x.seed && !x.names.length);
    }
    await ctx.close();
  }
  // 招待されていない人
  {
    const { ctx, pg } = await page(b, { user: 'stranger@example.com', tag: '未招待' });
    ok = okf('未招待');
    await pg.goto(`${ORIGIN}/index.html`); await pg.waitForTimeout(400);
    const t = await pg.innerText('body'), r = await bare(pg);
    ok('招待されていない人には案内だけを出す', t.includes('このアカウントは招待されていません。管理者にメールアドレスの登録を依頼してください。') && t.includes('stranger@example.com'));
    ok('招待されていない人には、アプリの中身・名前・試作データを一切出さない', !r.side && !r.names.length && !r.seed);
    ok('「別のアカウントで入り直す（ログアウト）」ボタンがある', (await pg.locator('#relogin').innerText()) === '別のアカウントで入り直す（ログアウト）');
    await pg.click('#relogin'); await pg.waitForTimeout(300);
    ok('ログアウトするとログイン画面に戻る', !!(await pg.$('#login')));
    // ポップアップがふさがれたら、ページを移動するログインに切り替える
    await pg.evaluate(() => sessionStorage.setItem('__fakeBlock', '1'));
    await pg.click('#login'); await pg.waitForTimeout(200);
    ok('ポップアップがふさがれたときは signInWithRedirect に切り替える', (await pg.evaluate(() => [window.__popup, window.__redirect])).join() === '1,1');
    await ctx.close();
  }
  // 招待された人（原）がログインし、初めての共有データを作る
  {
    const { ctx, pg } = await page(b, { login: 'Hara@Example.com', tag: '招待済み' });
    ok = okf('招待済み');
    await pg.goto(`${ORIGIN}/index.html`); await pg.waitForTimeout(300);
    ok('最初はログイン画面', !!(await pg.$('#login')));
    await pg.evaluate(() => localStorage.setItem('__fakefs', JSON.stringify({ 'invites/hara@example.com': { email: 'hara@example.com', name: '原' } })));
    await pg.click('#login'); await pg.waitForTimeout(1200);
    ok('招待された人は、メールアドレスを小文字にして確認され、アプリが開く', !!(await pg.$('.side')) && (await pg.locator('.bh h1').innerText()).includes('藤井 蓮'));
    const st = await fsGet(pg);
    ok('共有データが空のときは、初期データで appState/main を作る', !!st['appState/main'] && JSON.parse(st['appState/main'].data).v === 2 && st['appState/main'].updatedBy === 'hara@example.com' && !('ui' in JSON.parse(st['appState/main'].data)));
    ok('左下にログイン中のメールアドレスとログアウト', (await pg.locator('.acct .em').innerText()) === 'hara@example.com' && (await pg.locator('.acct [data-a="logout"]').innerText()) === 'ログアウト');
    ok('左下に保存の状態（保存済み）', (await pg.locator('#syncst').innerText()).trim() === '保存済み');
    ok('招待した人には「招待メンバー」のメニューを出さない', (await pg.locator('.snav a', { hasText: '招待メンバー' }).count()) === 0);
    await pg.evaluate(() => { location.hash = '#invites'; }); await pg.waitForTimeout(300);
    ok('招待した人が #invites を開いても、招待メンバーの画面は出ない', (await pg.locator('#invites').count()) === 0 && !!(await pg.$('.bh')));
    ok('メモは、招待の表示名（原）で書く（切り替えボタンはない）', (await pg.locator('.cm .asme').innerText()) === '原として書き込み' && (await pg.locator('.byseg').count()) === 0);
    ok('左下にログイン中の氏名', (await pg.locator('.acct .me').innerText()).includes('原'));
    await pg.click('.acct [data-a="logout"]'); await pg.waitForTimeout(600);
    const r = await bare(pg);
    ok('ログアウトすると、画面の中身を残さずログイン画面に戻る', r.login && !r.side && !r.seed);
    await ctx.close();
  }
  // 表示名が空の招待メンバーは、Googleアカウント名（なければメールの@の前）で出る
  {
    ok = okf('氏名');
    const seedFs = JSON.stringify({ 'invites/kawamura@example.com': { email: 'kawamura@example.com', name: '' }, 'invites/tanaka@example.com': { email: 'tanaka@example.com' } });
    const { ctx, pg } = await page(b, { user: 'kawamura@example.com', name: '河村', tag: '氏名・河村' });
    await pg.goto(`${ORIGIN}/index.html`);
    await pg.evaluate((x) => localStorage.setItem('__fakefs', x), seedFs);
    await pg.reload(); await pg.waitForTimeout(1200);
    ok('招待の表示名が空なら、Googleアカウント名（河村）で出る', (await pg.locator('.acct .me').innerText()).includes('河村') && (await pg.locator('.cm .asme').innerText()) === '河村として書き込み');
    await pg.evaluate(() => { location.hash = '#p/t04/now'; }); await pg.waitForTimeout(300);
    ok('約束の「誰が」に、本人・主担当（原）・ログイン中の自分（河村）・片桐が出る', (await pg.locator('#promsec .pr').first().locator('select[aria-label="誰が"] option').allInnerTexts()).join(',') === '本人,主担当（原）,河村,片桐');
    await pg.fill('#memo textarea', '河村からの申し送り'); await pg.click('#memo [data-a="addCom"]'); await pg.waitForTimeout(400);
    ok('メモは河村の氏名で記録される', (await pg.locator('.cm .ci').last().locator('.cn b').innerText()) === '河村');
    await pg.click('#reflsec [data-a="refl2prom"]'); await pg.waitForTimeout(400);
    const np = pg.locator('#promsec .pr', { hasText: '同行の帰りに、断られた場面を本人と1件ずつ振り返る' });
    ok('主担当でない人が「管理者の約束に入れる」を押すと、その人（河村）の約束になる', (await np.locator('select[aria-label="誰が"]').inputValue()) === 'n:河村' && (await np.locator('.stamp').innerText()).startsWith('記入：河村 '));
    await pg.evaluate(() => { location.hash = '#p/t23/now'; }); await pg.waitForTimeout(300);
    await pg.click('#promsec [data-a="addProm"]'); await pg.waitForTimeout(200);
    ok('河村が主担当の人では、「誰が」は 本人・主担当（河村）・片桐', (await pg.locator('#promsec .pr').first().locator('select[aria-label="誰が"] option').allInnerTexts()).join(',') === '本人,主担当（河村）,片桐' && (await pg.locator('.bh .meta').innerText()).includes('主担当 河村'));
    ok('招待した人には主担当の候補に招待の一覧を読まない（管理者だけ）', (await pg.locator('.snav a', { hasText: '招待メンバー' }).count()) === 0);
    await ctx.close();
    const t = await page(b, { user: 'tanaka@example.com', tag: '氏名・田中' });
    await t.pg.goto(`${ORIGIN}/index.html`);
    await t.pg.evaluate((x) => localStorage.setItem('__fakefs', x), seedFs);
    await t.pg.reload(); await t.pg.waitForTimeout(1200);
    ok('表示名もGoogleアカウント名も空なら、メールの@の前（tanaka）で出る', (await t.pg.locator('.cm .asme').innerText()) === 'tanakaとして書き込み');
    await t.ctx.close();
    const o = await page(b, { user: 'akatagiri@mellow-jp.biz', name: 'Akio K', tag: '氏名・管理者' });
    await o.pg.goto(`${ORIGIN}/index.html`); await o.pg.waitForTimeout(1200);
    ok('管理者は「片桐」で出る（Googleアカウント名ではなく）', (await o.pg.locator('.cm .asme').innerText()) === '片桐として書き込み');
    await o.ctx.close();
  }
  // 原と片桐の2つの画面で、同じデータを見て書く
  {
    ok = okf('共有');
    const { ctx, pg: pa } = await page(b, { user: 'akatagiri@mellow-jp.biz', tag: '共有・片桐' });
    await pa.goto(`${ORIGIN}/index.html`);
    await pa.evaluate(() => localStorage.setItem('__fakefs', JSON.stringify({ 'invites/hara@example.com': { email: 'hara@example.com', name: '原' } })));
    await pa.reload(); await pa.waitForTimeout(1200);
    const { pg: ph } = await page(b, { ctx, user: 'hara@example.com', tag: '共有・原' });
    await ph.goto(`${ORIGIN}/index.html#p/t04/now`); await ph.waitForTimeout(1000);
    await pa.evaluate(() => { location.hash = '#p/t04/now'; }); await pa.waitForTimeout(300);
    const n0 = await ph.locator('.cm .ci').count();
    // 初めて開いたときの保存（起動の少しあと）は数えず、下書きを書き始めてからの送信だけを数える
    await pa.waitForFunction(() => document.querySelector('#syncst').innerText.trim() === '保存済み'); await pa.evaluate(() => { window.__writes = 0; });
    await pa.fill('#memo textarea', '共有の確認：片桐から原へのメモ');
    await pa.waitForTimeout(500);
    ok('下書きを書いている間は共有に送らない（保存済みのまま）', (await pa.locator('#syncst').innerText()).trim() === '保存済み' && !(await pa.evaluate(() => window.__writes)));
    await pa.click('#memo [data-a="addCom"]'); await pa.waitForTimeout(350);
    ok('書き込むと待たずにすぐ共有へ送る', (await pa.evaluate(() => window.__writes)) >= 1);
    await pa.waitForTimeout(900);
    ok('書き込んだあとは「保存済み」', (await pa.locator('#syncst').innerText()).trim() === '保存済み');
    ok('片桐のメモが、原の画面にもそのまま出る', (await ph.locator('.cm .ci').count()) === n0 + 1 && (await ph.innerText('#memo')).includes('共有の確認：片桐から原へのメモ'));
    // 原が入力中のときは、欄を離れるまで取り込まない
    await ph.fill('#memo textarea', '原の書きかけ');
    await pa.fill('#memo textarea', '二つ目のメモ'); await pa.click('#memo [data-a="addCom"]'); await pa.waitForTimeout(1200);
    ok('原が書いている途中の文字は、相手の変更で消えない', (await ph.locator('#memo textarea').inputValue()) === '原の書きかけ');
    await ph.evaluate(() => document.activeElement.blur()); await ph.waitForTimeout(400);
    ok('欄を離れると、相手の変更を取り込む（書きかけの下書きは残る）', (await ph.innerText('#memo')).includes('二つ目のメモ') && (await ph.locator('#memo textarea').inputValue()) === '原の書きかけ');
    // 表示状態（開いている週）は共有しない
    await ph.click('.wsw [data-a="week"][data-d="-1"]'); await ph.waitForTimeout(900);
    ok('週の切り替えなど画面の表示状態は共有しない（片桐の画面の週は変わらない）', (await pa.locator('.wsw b').innerText()) === '12/14(月) の週' && (await ph.locator('.wsw b').innerText()) === '12/7(月) の週');
    await ph.click('.wsw [data-a="week"][data-d="1"]'); await ph.waitForTimeout(300);
    // オフライン
    await ctx.setOffline(true);
    await pa.fill('#memo textarea', 'オフラインのメモ'); await pa.click('#memo [data-a="addCom"]'); await pa.waitForTimeout(1200);
    ok('オフラインのときは「オフラインのため未保存」', (await pa.locator('#syncst').innerText()).includes('オフラインのため未保存'));
    await ctx.setOffline(false); await pa.waitForTimeout(800);
    ok('通信が戻ると送り直して「保存済み」、原の画面にも届く', (await pa.locator('#syncst').innerText()).trim() === '保存済み' && (await ph.innerText('#memo')).includes('オフラインのメモ'));
    // 保存の失敗
    await pa.evaluate(() => { window.__fakeFail = 1; });
    await pa.fill('#memo textarea', '失敗するメモ'); await pa.click('#memo [data-a="addCom"]'); await pa.waitForTimeout(1200);
    ok('保存できなかったときは知らせて、もう一度保存できる', (await pa.locator('#syncst').innerText()).includes('保存できませんでした'));
    await pa.evaluate(() => { window.__fakeFail = 0; });
    await pa.click('#syncst [data-a="syncRetry"]'); await pa.waitForTimeout(400);
    ok('もう一度保存すると「保存済み」になり、原の画面にも届く', (await pa.locator('#syncst').innerText()).trim() === '保存済み' && (await ph.innerText('#memo')).includes('失敗するメモ'));
    // 記入者と編集履歴も共有される
    await pa.evaluate(() => { location.hash = '#p/t04/now'; }); await ph.evaluate(() => { location.hash = '#p/t04/now'; }); await pa.waitForTimeout(300);
    const g1 = pa.locator('[data-b="wk.t04|2026-12-14.pre.gap"]');
    await g1.click(); await pa.keyboard.press('End'); await pa.keyboard.type('（片桐が補足）'); await pa.evaluate(() => document.activeElement.blur()); await pa.waitForTimeout(1300);
    ok('片桐が書き直した事前記入は、原の画面にも記入者「片桐」と編集履歴（6件）で出る', (await ph.locator('.pre .ah .stamp').innerText()).startsWith('記入：片桐 ') && (await ph.locator('.pre .hist summary').innerText()) === '編集履歴（6件）' && (await ph.locator('[data-b="wk.t04|2026-12-14.pre.gap"]').innerText()).includes('（片桐が補足）'));
    const g2 = ph.locator('[data-b="wk.t04|2026-12-14.pre.gap"]');
    await g2.click(); await ph.keyboard.press('End'); await ph.keyboard.type('（原が再修正）'); await ph.evaluate(() => document.activeElement.blur()); await ph.waitForTimeout(1300);
    await pa.locator('.pre .hist summary').click(); await pa.waitForTimeout(200);
    const hl = (await pa.locator('.pre .hist li').allInnerTexts()).filter((x) => x.includes('何が起きていて、何ができていないか（事実）'));
    ok('原が書き直すと、片桐の画面で記入者「原」・7件になり、片桐の書いた内容も履歴に残る', (await pa.locator('.pre .ah .stamp').innerText()).startsWith('記入：原 ') && (await pa.locator('.pre .hist summary').innerText()) === '編集履歴（7件）' && hl.length === 3 && /^片桐/.test(hl[1]) && hl[1].includes('（片桐が補足）') && !hl[1].includes('（原が再修正）') && /^原/.test(hl[2]) && hl[2].includes('（原が再修正）'));
    ok('履歴は共有データ（appState/main）に入っている', JSON.parse((await fsGet(pa))['appState/main'].data).wk['t04|2026-12-14'].log.filter((e) => e.g === 'pre' && e.f === 'gap').length === 3);
    // 問題なし（報告なし）で完了・来週の重点・人を追加も、全員で共有する
    await pa.evaluate(() => { location.hash = '#p/t21/now'; }); await pa.waitForTimeout(300);
    await pa.click('[data-a="quiet"]'); await pa.waitForTimeout(200); if (await pa.locator('#qwarn').count()) { await pa.click('#qwarn [data-force]'); await pa.waitForTimeout(200); } await pa.click('.nxb'); await pa.waitForTimeout(1300);
    await ph.evaluate(() => { location.hash = '#p/t21/now'; }); await ph.waitForTimeout(400);
    ok('片桐が「問題なし（報告なし）で完了」「来週の重点」にすると、原の画面にも記入者「片桐」で出る', (await ph.locator('#qdone p').innerText()).includes('（片桐 ') && (await ph.locator('.nxb').getAttribute('aria-pressed')) === 'true' && (await ph.locator('.plist h6.nxh').count()) === 1);
    const sh = JSON.parse((await fsGet(pa))['appState/main'].data);
    ok('問題なしの完了と来週の重点は共有データ（appState/main）に入っている', sh.wk['t21|2026-12-14'].quiet.name === '片桐' && sh.master.nx.t21.name === '片桐');
    await ph.click('.side [data-a="addT"]'); await ph.waitForTimeout(200);
    ok('原が「人を追加」を開くと、主担当の初期値は原', (await ph.locator('.modal [name="main"]').inputValue()) === '原');
    await ph.fill('.modal [name="name"]', '共有 試験'); await ph.click('.modal button[type="submit"]'); await ph.waitForTimeout(1300);
    ok('原が追加した新人は、片桐の一覧にも出る', (await pa.locator('.plist .pp .nm').allInnerTexts()).includes('共有 試験'));
    // 空から始めると、原の画面も空になる
    await pa.evaluate(() => { location.hash = '#invites'; }); await pa.waitForTimeout(400);
    await pa.click('#datasec [data-a="blank"]'); await pa.click('.mdl [data-m="ok"]'); await pa.waitForTimeout(1300);
    ok('片桐が空から始めると、共有データも原の画面も空になる', JSON.parse((await fsGet(pa))['appState/main'].data).master.blank === true && (await ph.locator('.plist .pp').count()) === 0 && (await ph.innerText('body')).includes('まだ新人が登録されていません'));
    // 初期データに戻す（実運用のときは招待メンバーの画面から）
    await pa.evaluate(() => { location.hash = '#invites'; }); await pa.waitForTimeout(400);
    await pa.click('#datasec [data-a="reset"]');
    ok('「試作データに戻す」は確認を出す（初期データに戻す）', (await pa.locator('.mdl h2').innerText()) === '初期データに戻しますか' && (await pa.locator('.mdl [data-m="ok"]').innerText()) === '初期データに戻す');
    await pa.click('.mdl [data-m="ok"]'); await pa.waitForTimeout(1000);
    const st = await fsGet(pa), same = await pa.evaluate((d) => { const s = window.MV.initialState(), x = JSON.parse(d); return ['prom', 'pres', 'wk', 'com'].every((k) => JSON.stringify(s[k]) === JSON.stringify(x[k])); }, st['appState/main'].data);
    ok('初期データに戻すと、共有データ（appState/main）が最初の架空データになる', same);
    await ph.evaluate(() => { location.hash = '#p/t04/now'; }); await ph.waitForTimeout(400);
    ok('原の画面も最初の架空データに戻る', !(await ph.innerText('#memo')).includes('共有の確認'));
    await ctx.close();
  }
}

/* ---------- 0b) 招待メンバー（管理者だけ） ---------- */
async function invites(b) {
  for (const width of [1280, 390]) {
    const ok = okf(`招待メンバー${width}`);
    const { ctx, pg } = await page(b, { width, user: 'AKatagiri@Mellow-JP.biz', tag: `招待メンバー${width}` });
    await pg.goto(`${ORIGIN}/index.html`); await pg.waitForTimeout(1200);
    ok('管理者（大文字まじりでも小文字で照合）はアプリが開く', !!(await pg.$('.side')));
    const nav = await pg.locator('.snav a').allInnerTexts();
    ok('管理者には「月間目標と基準」「管理終了」の下に「招待メンバー」', nav.length === 3 && nav[2] === '招待メンバー');
    if (width < 500) {
      const r = await pg.evaluate(() => ({ side: document.querySelector('.side').getBoundingClientRect().height, hs: document.documentElement.scrollWidth > window.innerWidth + 1, em: !!document.querySelector('.acct .em').offsetParent, lo: document.querySelector('.acct .lo').getBoundingClientRect().height }));
      ok(`スマホ：上部メニュー内にメールアドレスとログアウト（上部の高さ ${Math.round(r.side)}px、横スクロールなし）`, r.em && r.lo >= 32 && !r.hs && r.side <= 220);
    }
    await pg.click('.snav a:has-text("招待メンバー")'); await pg.waitForTimeout(500);
    ok('招待メンバーの画面が開く', (await pg.locator('#invites h1').innerText()) === '招待メンバー');
    const rows = () => pg.locator('.ivr');
    ok('管理者は「管理者」と表示され、外すボタンがない', (await rows().count()) === 1 && (await rows().first().innerText()).includes('管理者') && (await rows().first().innerText()).includes('akatagiri@mellow-jp.biz') && (await rows().first().locator('[data-a="invDel"]').count()) === 0);
    ok('共有URLとコピーのボタン', (await pg.locator('#appurl').innerText()) === PROD && (await pg.locator('[data-a="copyUrl"]').innerText()) === 'URLをコピー');
    await pg.click('[data-a="copyUrl"]'); await pg.waitForTimeout(200);
    ok('URLをコピーすると知らせる', (await pg.locator('#toast').innerText()).includes('コピー'));
    ok('追加のボタンは「招待に追加」（「＋」は使わない）', (await pg.locator('[data-a="invAdd"]').innerText()) === '招待に追加');
    await pg.fill('[data-iv="email"]', 'hara-example'); await pg.click('[data-a="invAdd"]'); await pg.waitForTimeout(200);
    ok('メールアドレスの形でないときは追加しない', (await pg.locator('#toast').innerText()).includes('メールアドレスを正しい形') && (await rows().count()) === 1);
    await pg.fill('[data-iv="email"]', '  Hara@Example.COM '); await pg.fill('[data-iv="name"]', '原'); await pg.click('[data-a="invAdd"]'); await pg.waitForTimeout(500);
    const st = await fsGet(pg);
    ok('メールアドレスは小文字・前後の空白なしで invites/{email} に保存される', !!st['invites/hara@example.com'] && st['invites/hara@example.com'].name === '原' && st['invites/hara@example.com'].invitedBy === 'akatagiri@mellow-jp.biz');
    ok('追加した人が一覧に出る', (await rows().count()) === 2 && (await rows().nth(1).innerText()).includes('hara@example.com') && (await rows().nth(1).innerText()).includes('原'));
    await pg.fill('[data-iv="email"]', 'hara@example.com'); await pg.click('[data-a="invAdd"]'); await pg.waitForTimeout(200);
    ok('同じアドレスは二重に追加しない', (await pg.locator('#toast').innerText()).includes('すでに招待') && (await rows().count()) === 2);
    await pg.fill('[data-iv="email"]', ''); await H0blur(pg);
    await rows().nth(1).locator('[data-a="invDel"]').click(); await pg.waitForTimeout(200);
    ok('外すときは確認を出す', (await pg.locator('.mdl h2').innerText()) === '原の招待を外しますか');
    await pg.click('.mdl [data-m="no"]'); await pg.waitForTimeout(200);
    ok('やめると外さない', (await rows().count()) === 2);
    await rows().nth(1).locator('[data-a="invDel"]').click(); await pg.click('.mdl [data-m="ok"]'); await pg.waitForTimeout(500);
    ok('確認して外すと、一覧と invitesから消える', (await rows().count()) === 1 && !(await fsGet(pg))['invites/hara@example.com']);
    ok('横スクロールなし', await pg.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
    await ctx.close();
  }
  // ローカル確認モードでは、招待メンバーは仮の一覧で画面を確かめられる
  const ok = okf('招待メンバー（ローカル確認）');
  const ctx = await b.newContext({ locale: 'ja-JP', viewport: { width: 1280, height: 900 } });
  const pg = await ctx.newPage(); pg.on('pageerror', (e) => errs.push(`[ローカル確認] ${e.message}`));
  await pg.goto(BASE + '#invites'); await pg.waitForTimeout(500);
  ok('?localtest=1 では管理者としてログインした扱いで開く', (await pg.locator('.acct .em').innerText()) === 'akatagiri@mellow-jp.biz' && (await pg.locator('#invites h1').count()) === 1);
  await pg.fill('[data-iv="email"]', 'sub@example.com'); await pg.fill('[data-iv="name"]', '原'); await pg.click('[data-a="invAdd"]'); await pg.waitForTimeout(300);
  ok('仮の一覧に追加できる', (await pg.locator('.ivr').count()) === 2);
  await pg.reload(); await pg.waitForTimeout(500);
  ok('仮の一覧はこのブラウザに残る', (await pg.locator('.ivr').count()) === 2);
  ok('ローカル確認では保存の状態は「保存済み」', (await pg.locator('#syncst').innerText()).trim() === '保存済み');
  await ctx.close();
}
const H0blur = (pg) => pg.evaluate(() => document.activeElement && document.activeElement.blur());

/* ---------- 1) 骨格：人物リスト、前後の人、進み具合、5つのタブ ---------- */
async function skeleton(b, width) {
  const H = await open(b, width, `骨格${width}`);
  const { pg, ok, has } = H;
  await H.reset();
  const mobile = width < 500;
  ok('最初の人は重点の藤井', (await H.boxName()) === '藤井 蓮');
  if (!mobile) {
    ok('面談する人 4名・通常 4名', (await pg.locator('.plist .psum p').innerText()).replace(/\s/g, '') === '面談する人4名通常4名');
    const dots = await pg.locator('.plist .pp').evaluateAll((as) => as.map((a) => a.querySelector('.dot').className.split(' ')[1]));
    ok('色点の並び（重点・要注意3・通常4）', dots.join(',') === 'focus,watch,watch,watch,normal,normal,normal,normal');
    const gaps = await pg.locator('.plist .pp .gp').allInnerTexts();
    ok('目標との差は整数（-4 -4 -2 -2 ±0 ±0 +1 +3）', gaps.join(' ') === '-4 -4 -2 -2 ±0 ±0 +1 +3');
    ok('差の色（マイナスは赤、0以上は緑）', (await pg.locator('.pp .gp.neg').count()) === 4 && (await pg.locator('.pp .gp.pos').count()) === 4);
  } else {
    ok('スマホでは人を選ぶ切り替えを出す', await pg.locator('.psel select').isVisible());
    ok('人を選ぶ切り替えにも整数の差（土屋 -4）', (await pg.locator('.psel option', { hasText: '土屋' }).innerText()).includes('-4') && !(await pg.locator('.psel select').innerText()).match(/\d\.\d/));
    const tb = await pg.evaluate(() => { const a = [...document.querySelectorAll('.tabs a')].map((e) => e.getBoundingClientRect()); const t = document.querySelector('.tabs'); return { one: a.every((r) => Math.abs(r.top - a[0].top) < 1 && r.height < 50), nowrap: [...document.querySelectorAll('.tabs a')].every((e) => e.getBoundingClientRect().height < 50), side: document.querySelector('.side').getBoundingClientRect().height }; });
    ok('管理者のスマホ：5つのタブが1行（「管理終了」が折り返さない）', tb.one && tb.nowrap);
    ok(`管理者のスマホ：上部がコンパクト（人を選ぶ・週・ボタンの高さ ${Math.round(tb.side)}px）`, tb.side <= 200);
  }
  const fcCard = (await pg.locator('.cards3 .nc').first().innerText()).replace(/\s+/g, ' ');
  ok('着地予測は整数（藤井 6 / 目標 10件、目標との差 -4件）', (await pg.locator('.cards3 .big').first().innerText()) === '6' && fcCard.includes('/ 目標 10件') && fcCard.includes('目標との差 -4件'));
  ok('進み具合 4人中1人目', (await pg.locator('#progtxt').innerText()) === '面談 4人中1人目' && (await pg.locator('.bars i').count()) === 4 && (await pg.locator('.bars i.on').count()) === 1);
  await pg.evaluate(() => { window.__mark = 1; });
  await H.click('.tnav .btn:not(.sec)');
  ok('次の人へで土屋、4人中2人目', (await H.boxName()) === '土屋 莉子' && (await pg.locator('#progtxt').innerText()) === '面談 4人中2人目');
  for (let i = 0; i < 3; i++) await H.click('.tnav .btn:not(.sec)');
  ok('面談する人の次は通常の人（岡）', (await H.boxName()) === '岡 美月' && (await pg.locator('#progtxt').innerText()) === '面談する4人が終わり、通常の確認　4人中1人目');
  await H.click('.tnav .btn.sec');
  ok('前の人へで森に戻る', (await H.boxName()) === '森 千夏');
  await H.person('白石 悠');
  ok('人物リストで白石に切り替わる（ページの移動なし）', (await H.boxName()) === '白石 悠' && (await pg.evaluate(() => window.__mark)) === 1);
  const labels = ['今週の面談', '過去の週', '推移', '基本情報', '管理終了'];
  ok('箱のタブは5つ（コメントタブなし）', (await pg.locator('.tabs a').allInnerTexts()).join(',') === labels.join(','));
  let same = true;
  for (const l of labels) {
    await H.tab(l);
    const on = await pg.locator('.tabs a.on').innerText();
    const keep = (await H.boxName()) === '白石 悠' && (await pg.locator('.side').count()) === 1 && (await pg.evaluate(() => window.__mark)) === 1 && (await pg.locator('.modal').count()) === 0;
    if (on !== l || !keep) same = false;
    if (!(await H.noHScroll())) { same = false; console.log('  横スクロール', l); }
  }
  ok('5つのタブが同じ箱の中で切り替わり、人物リストと見出しが残る（横スクロールなし）', same);
  await H.tab('推移');
  await H.person('土屋 莉子');
  ok('人を変えてもタブはそのまま', (await pg.locator('.tabs a.on').innerText()) === '推移' && (await H.boxName()) === '土屋 莉子');
  ok('推移：折れ線・棒・約束の達成', (await pg.locator('svg.lc .pt').count()) === 8 && (await pg.locator('svg.bc .bar').count()) === 8 && (await has('約束の達成')) && (await has('基準 0.59')));
  await H.click('.trend .rseg button', '4週');
  ok('推移：4週に切り替わる', (await pg.locator('svg.lc .pt').count()) === 4);
  await H.click('.trend .rseg button', '入社から');
  ok('推移：入社からに切り替わる', (await pg.locator('svg.lc .pt').count()) === 8);
  await H.tab('過去の週');
  ok('過去の週：持ち越しは「翌週へ持ち越し」', (await pg.locator('.wd').innerText()).includes('翌週へ持ち越し') && !(await pg.locator('.wd').innerText()).includes('今週に持ち越し'));
  ok('過去の週：週の一覧と選んだ週の中身', (await pg.locator('.wl .wi').count()) === 7 && (await pg.locator('.wd h2').innerText()) === '12/7の週' && (await has('この週の約束と振り返り')) && (await has('翌週の面談で入力')));
  await H.click('.wl .wi', '11/23の週');
  ok('過去の週：別の週を選ぶと同じ箱の中で切り替わる', (await pg.locator('.wd h2').innerText()) === '11/23の週' && (await has('訪問件数が計画に届いていない')) && (await pg.evaluate(() => window.__mark)) === 1);
  await H.ctx.close();
}

/* ---------- 2)〜5) 今週の面談：約束と結果、持ち越し、期限超過、確定、通常の人 ---------- */
async function weekly(b, width) {
  const H = await open(b, width, `今週${width}`);
  const { pg, ok, has } = H;
  await H.reset();
  await H.person('土屋 莉子');
  const rows = pg.locator('#lastsec .rlist .rr');
  ok('先週の約束 12/7の週・3件', (await rows.count()) === 3 && (await pg.locator('#lastsec .sh').innerText()).includes('12/7の週'));
  const icons = await rows.evaluateAll((rs) => rs.map((r) => r.querySelector('svg.ri').classList[1]));
  const words = await rows.locator('.rw').allInnerTexts();
  ok('実行状況はアイコンと言葉の両方（実行済・一部実行・未着手）', icons.join(',') === 'done,partial,no' && words.join(',') === '○ できた,× できなかった,× できなかった');
  ok('件数 実行済1 一部実行1 未着手1', (await pg.locator('#lastsec .cnt').innerText()).includes('○ 1　× 2') && (await rows.nth(1).locator('.ptag').innerText()) === '一部のみ');
  ok('持ち越しには「今週に持ち越し」', (await rows.nth(1).innerText()).includes('今週に持ち越し') && (await rows.nth(2).innerText()).includes('今週に持ち越し'));
  ok('今週の約束：持ち越し2件を自動で入れている', (await has('持ち越し 2件を自動で入れています')) && (await pg.locator('#promsec .pr .tag', { hasText: '持ち越し' }).count()) === 2);
  ok('今週の課題（大きな一文）', (await pg.locator('.issue .it').innerText()) === '断られた後の切り返しで止まる');
  ok('今週の約束の見出し 何を・誰が・いつまで', width < 500 || (await pg.locator('#promsec .ph').innerText()).replace(/\s+/g, '') === '何を（合意事項）誰がいつまで');
  ok('期限超過のラベルは出ない（結果が入っている）', (await pg.locator('.od').count()) === 0);
  ok('前週の約束があるのに「なし」と出ない。約束の呼び方は「約束」のまま', !(await has('前週の約束はありません')) && !(await pg.locator('#lastsec .sh, #promsec .sh').allInnerTexts()).join('').includes('施策') && !(await has('初回')));
  ok('右（下）にこの週のメモが古い順（原・片桐だけ）', (await pg.locator('.cm .ci .cn b').allInnerTexts()).join(',') === '原,片桐');

  // 約束の文は省略しない
  const long = '断られたあとに一度だけ相手の言葉をくり返し、困りごとを一つ聞いてから、次の訪問日をその場で決めて手帳に書く';
  await H.click('#promsec .emptyrow');
  ok('空いている行を押すと、その行が入力欄になる', await pg.evaluate(() => document.activeElement && document.activeElement.classList.contains('pt')));
  await pg.keyboard.type(long); await H.blur();
  await pg.reload(); await H.w(250);
  const lp = pg.locator('#promsec .pr .pt', { hasText: '断られたあとに一度だけ' });
  const full = await lp.evaluate((e) => { const cs = getComputedStyle(e); return { t: e.textContent, clip: cs.textOverflow === 'ellipsis' || (cs.overflow === 'hidden' && e.scrollWidth > e.clientWidth + 1), h: e.getBoundingClientRect().height }; });
  ok('約束の文は省略せず全文を折り返して表示（保存後も）', full.t === long && !full.clip && full.h > 30);
  const pf = await pg.locator('#lastsec .what').evaluateAll((es) => es.every((e) => { const cs = getComputedStyle(e); return cs.textOverflow !== 'ellipsis' && cs.whiteSpace !== 'nowrap'; }));
  ok('先週の約束の文も省略しない', pf);
  // 文を空にすると外れる（取り消せる）
  await lp.click(); await pg.keyboard.press('Control+A'); await pg.keyboard.press('Delete'); await H.blur();
  ok('文を消した約束は外れ、通知から取り消せる', (await pg.locator('#promsec .pr').count()) === 3 && (await pg.locator('#toast', { hasText: '外しました' }).count()) === 1);
  await H.click('#toast button', '取り消す');
  ok('取り消すと約束が戻る', (await pg.locator('#promsec .pr').count()) === 4);

  // 藤井：結果が未入力。その場で選ぶ・持ち越しの自動化・期限超過・確定
  await H.person('藤井 蓮');
  ok('未入力の行は灰色の点線の丸', (await pg.locator('#lastsec .rlist svg.ri.none').count()) === 2 && (await pg.locator('#lastsec .cnt').innerText()).includes('未入力 2'));
  ok('期限超過は1か所だけ控えめに出す', (await pg.locator('.od').count()) === 1 && (await pg.locator('.od').innerText()) === '期限を過ぎて未入力 2件' && (await pg.locator('.side .od, .rr .od').count()) === 0);
  await H.click('#lastsec .rlist .rr >> nth=0 >> .rseg button', '× できなかった');
  const r0 = pg.locator('#lastsec .rlist .rr').nth(0);
  ok('選んだあともアイコンと言葉で結果が分かる', (await r0.locator('svg.ri.no').count()) === 1 && (await r0.locator('.rw').innerText()) === '× できなかった');
  ok('一部にすると今週の約束に持ち越しが自動で入る', (await pg.locator('#promsec .pr', { hasText: '1日10件の訪問を3日続ける' }).locator('.tag').count()) === 1 && (await has('持ち越し 1件を自動で入れています')) && (await r0.innerText()).includes('今週に持ち越し'));
  await H.typeCe(r0.locator('.note'), '3日中2日');
  await H.click('#lastsec .rlist .rr >> nth=0 >> .rw');
  await H.click('#lastsec .rlist .rr >> nth=0 >> .rseg button', '○ できた');
  ok('○ できたに変えると手を入れていない持ち越しは外れる', (await pg.locator('#promsec .pr', { hasText: '1日10件の訪問を3日続ける' }).count()) === 0 && (await pg.locator('#lastsec .rlist .rr').nth(0).locator('svg.ri.done').count()) === 1);
  ok('事実の一言は残る', (await pg.locator('#lastsec .rlist .rr').nth(0).innerText()).includes('3日中2日'));
  ok('期限超過の件数が減る', (await pg.locator('.od').innerText()) === '期限を過ぎて未入力 1件');
  await H.click('.foot .lnk', '確定');
  const foc = await pg.evaluate(() => { const a = document.activeElement; return !!(a && a.closest('#seg_' + (document.querySelectorAll('#lastsec .rlist .rr')[1].dataset.pid))); });
  ok('未入力があると確定できず、未入力の結果へ移る', foc && (await pg.locator('#toast', { hasText: '1件未入力' }).count()) === 1 && (await pg.locator('.okd').count()) === 0);
  await H.click('#lastsec .rlist .rr >> nth=1 >> .rseg button', '× できなかった');
  ok('× できなかったでも持ち越しが入る', (await pg.locator('#promsec .pr', { hasText: '片桐と月間目標の立て方を確認する' }).locator('.tag').count()) === 1);
  await H.click('.foot .lnk', '確定');
  ok('×の約束にできなかった理由・翌週のアクションが空なら確定できない', (await pg.locator('#toast', { hasText: '×の約束に未入力があります：できなかった理由・翌週のアクション' }).count()) === 1 && (await pg.locator('.okd').count()) === 0 && (await pg.evaluate(() => document.activeElement && document.activeElement.dataset.b)) === `pres.${await pg.locator('#lastsec .rlist .rr').nth(1).getAttribute('data-pid')}.why`);
  const r1 = pg.locator('#lastsec .rlist .rr').nth(1);
  await H.typeCe(r1.locator('[data-b$=".why"]'), '訪問の件数が足りなかった');
  await H.typeCe(r1.locator('[data-b$=".next"]'), '午前中に訪問を3件入れる');
  await H.click('.foot .lnk', '確定');
  ok('先週の結果を入れても、今週の一番の課題が空なら確定できない', (await pg.locator('#toast', { hasText: '未入力の項目があります' }).count()) === 1 && (await pg.locator('.okd').count()) === 0 && (await pg.locator('#toast').innerText()).includes('今週の一番の課題'));
  await H.typeCe(pg.locator('#anasec .issue [contenteditable]'), '訪問件数が足りず、話す機会そのものが少ない');
  await pg.locator('#promsec .emptyrow, #promsec [data-a="addProm"]').first().click(); await H.w(200);
  await pg.keyboard.type('朝のうちに訪問先を10件決めてから出る'); await H.blur();
  await H.click('.foot .lnk', '確定');
  ok('教育担当者の振り返りが空なら確定できない（振り返りは必ず書く）', (await pg.locator('#toast', { hasText: '教育担当者の振り返り' }).count()) === 1 && (await pg.locator('.okd').count()) === 0);
  for (const f of await pg.locator('#reflsec [data-b*=".refl."]').all()) { if (!(await f.innerText()).trim()) { await f.click(); await pg.keyboard.type('同行のあとに毎回3つの確認をした'); await H.blur(); } }
  await H.click('.foot .lnk', '確定');
  ok('すべて入れると確定できる', (await pg.locator('.okd').innerText()) === '12/18 確定');
  await H.tab('過去の週');
  ok('過去の週：12/7の週の結果が反映', (await pg.locator('.wd .rr').nth(0).locator('svg.ri.done').count()) === 1);
  await H.tab('今週の面談');

  // 週の切り替え：前の週でも前週の約束を表示する
  await H.person('土屋 莉子');
  await H.click('.wsw .ib[data-d="-1"]');
  ok('12/7の週に切り替えると、先週（11/30の週）の約束3件が出る', (await pg.locator('#lastsec .sh').innerText()).includes('11/30の週') && (await pg.locator('#lastsec .rlist .rr').count()) === 3);
  await H.click('.wsw .ib[data-d="1"]');

  // 通常の人の箱
  await H.person('岡 美月');
  ok('通常のバッジと理由', (await pg.locator('.bh .bd.normal').count()) === 1 && (await has('生産性・着地予測ともに基準を満たしています')));
  ok('通常は着地ゲージと生産性のバーが緑', (await pg.locator('.gauge.g').count()) === 1 && (await pg.locator('.pbar.g').count()) === 1);
  const mn = await pg.locator('.mnum').innerText();
  ok('実績は「月間累計」と「何日までの日報から」を添える', mn.includes('今月の獲得件数') && mn.includes('月間累計') && mn.includes('12/13までの日報から') && mn.includes('実稼働日数') && mn.includes('予定稼働日数') && mn.includes('対面件数') && mn.includes('宅内商談件数'));
  ok('通常の人は、約束と課題の5つの欄に「任意」と出る', (await pg.locator('.t-now .sh h3 .opt').allInnerTexts()).join() === '任意,任意,任意,任意,任意');
  ok('前週の約束がない人は「前週の約束はありません。」', (await pg.locator('#lastsec').innerText()).includes('前週の約束はありません。'));
  await H.click('#promsec .emptyrow');
  await pg.keyboard.type('来月の目標を本人と話して決める'); await H.blur();
  await pg.reload(); await H.w(250);
  ok('通常の人でも約束を書ける（保存される）', (await pg.locator('#promsec .pr').count()) === 1 && (await pg.locator('#promsec').innerText()).includes('来月の目標を本人と話して決める'));
  await H.person('佐伯 陽');
  ok('通常の人でも先週の約束と結果が見られる（アイコンと言葉）', (await pg.locator('#lastsec svg.ri.done').count()) === 1 && (await pg.locator('#lastsec').innerText()).includes('紹介の依頼を週3回切り出す'));
  await H.person('岡 美月');
  await H.click('.foot .lnk', '確定');
  ok('通常の人は結果が未入力でも確定できる', (await pg.locator('.okd').count()) === 1);
  await H.ctx.close();
}

/* ---------- 6) 自動判定・基準値・手動区分 ---------- */
async function judge(b, width) {
  const H = await open(b, width, `判定${width}`);
  const { pg, ok, has } = H;
  await H.reset();
  await H.person('森 千夏');
  ok('森：着地予測が目標未満のため要注意', (await pg.locator('.bh .why').innerText()) === '着地予測が目標未満のため要注意');
  await H.person('白石 悠');
  ok('白石：生産性も着地予測も下回り要注意', (await pg.locator('.bh .why').innerText()) === '生産性が基準未満、着地予測が目標未満のため要注意');
  await H.person('土屋 莉子');
  ok('土屋：両方の理由', (await pg.locator('.bh .why').innerText()) === '生産性が基準未満、着地予測が目標未満のため要注意');
  await H.person('藤井 蓮');
  ok('藤井：手動の重点（自動判定は要注意）', (await pg.locator('.bh .bd.focus').count()) === 1 && (await pg.locator('.bh .why').innerText()).includes('手動で重点'));

  // 個人の基準値（基本情報タブ）
  await H.person('岡 美月');
  await H.tab('基本情報');
  ok('基本情報：本人のこと・目標と基準・区分・区分の決まり方', (await has('本人のこと')) && (await has('目標と基準')) && (await has('区分の決まり方')) && (await has('変更の記録')));
  const per = pg.locator('[data-b="master.pstd.per.t24"]');
  await per.fill('0.7'); await per.press('Enter'); await H.w(250);
  ok('この人だけの基準値0.7で要注意（生産性が基準未満）', (await pg.locator('.bh .bd.watch').count()) === 1 && (await pg.locator('.bh .why').innerText()) === '生産性が基準未満のため要注意');
  ok('区分の決まり方：基準 0.70 未満', (await pg.locator('.rule').innerText()).includes('基準 0.70 未満'));
  if (width >= 500) ok('人物リストで面談する人に移る（5名）', (await pg.locator('.plist .psum p').innerText()).replace(/\s/g, '').startsWith('面談する人5名'));
  ok('変更の記録に残る', (await pg.locator('.log').innerText()).includes('この人だけの基準値を0.7に変更'));
  const per2 = pg.locator('[data-b="master.pstd.per.t24"]');
  await per2.fill(''); await per2.press('Enter'); await H.w(250);
  ok('空欄にすると自動計算の基準値（11件 ÷ 17日 = 0.65）に戻り通常', (await pg.locator('.bh .bd.normal').count()) === 1);
  // 件数は整数だけ
  const tgI = pg.locator('[data-b="master.targets.t24|2026-12"]');
  ok('月間目標の入力は step=1', (await tgI.getAttribute('step')) === '1');
  await tgI.fill('10.5'); await tgI.press('Enter'); await H.w(250);
  ok('小数の月間目標は入れられない（通知が出て値は変わらない）', (await pg.locator('#toast', { hasText: '件数は整数' }).count()) === 1 && (await pg.evaluate(() => JSON.parse(localStorage.getItem('merveille-weekly-mtg:v2')).master.targets['t24|2026-12'])) === 11);
  await H.tab('今週の面談'); await H.tab('基本情報');
  // 日付はカレンダーで年・月・日を選ぶ（type=date）。保存は 2026-10-20 の形
  const dts = await pg.locator('.info input.dt').evaluateAll((es) => es.map((e) => [e.type, e.value]));
  ok('入社日・稼働開始日はカレンダーで年月日を選ぶ欄（type=date）で、値は 2026-10-20 の形', dts.length >= 2 && dts.every(([ty, v]) => ty === 'date' && /^2026-\d{2}-\d{2}$/.test(v)));
  const sd2 = pg.locator('.info input.dt').nth(1);
  await sd2.fill('2026-11-02'); await H.w(250);
  ok('稼働開始日をカレンダーで 2026-11-02 にすると、そのまま保存・表示', (await pg.locator('.info input.dt').nth(1).inputValue()) === '2026-11-02' && (await pg.evaluate(() => JSON.parse(localStorage.getItem('merveille-weekly-mtg:v2')).master.edits.t24.start)) === '2026-11-02');
  // 値が無いとき
  const tg = pg.locator('[data-b="master.targets.t24|2026-12"]');
  await tg.fill(''); await tg.press('Enter'); await H.w(250);
  ok('月間目標が空なら0とせず「未入力」、要注意', (await pg.locator('.bh .why').innerText()) === '月間目標が未入力のため要注意' && (await pg.locator('.rule').innerText()).includes('月間目標が未入力'));
  await H.tab('今週の面談');
  ok('今週の面談でも「目標 未入力」「差は出せません」', (await pg.locator('.cards3').innerText()).includes('目標 未入力') && (await pg.locator('.cards3').innerText()).includes('差は出せません'));
  await H.tab('基本情報');
  const tg2 = pg.locator('[data-b="master.targets.t24|2026-12"]');
  await tg2.fill('11'); await tg2.press('Enter'); await H.w(250);
  ok('目標を戻すと通常', (await pg.locator('.bh .bd.normal').count()) === 1);

  // 手動区分の優先と自動判定に戻す
  await H.person('土屋 莉子');
  await H.click('.info .rseg button', '通常');
  ok('手動で通常にすると、自動判定（要注意）より優先', (await pg.locator('.bh .bd.normal').count()) === 1 && (await pg.locator('.bh .why').innerText()).includes('手動で通常にしています（自動判定は要注意）'));
  await H.tab('今週の面談');
  ok('手動で通常にすると、約束と課題が「任意」になる', (await pg.locator('.t-now .sh h3 .opt').count()) === 5);
  await H.tab('基本情報');
  await H.click('.info .rseg button', '重点');
  ok('手動で重点', (await pg.locator('.bh .bd.focus').count()) === 1);
  await H.click('.info .rseg button', '自動判定に従う');
  ok('自動判定に従うに戻すと要注意', (await pg.locator('.bh .bd.watch').count()) === 1 && (await pg.locator('.info .rseg button.on').innerText()) === '自動判定に従う');

  // 月間目標と基準の画面：基準値は 月間目標 ÷ 予定稼働日数 の自動計算
  await H.go('#targets');
  ok('月間目標と基準の画面。全員共通の基準値の欄は無い', (await pg.locator('.tr2').count()) === 8 && !(await has('生産性の基準値（全員）')) && (await pg.locator('[data-b="master.pstd.def"]').count()) === 0);
  const perO = pg.locator('[data-b="master.pstd.per.t15"]');
  await perO.fill('0.8'); await perO.press('Enter'); await H.w(250);
  ok('個人の値（小田0.8）が自動計算より優先', (await pg.locator('.tr2', { hasText: '小田 湊' }).locator('.bd.watch').count()) === 1 && (await pg.locator('.tr2', { hasText: '佐伯 陽' }).locator('.bd.normal').count()) === 1);
  const tgS = pg.locator('.tr2', { hasText: '佐伯 陽' }).locator('input.tg');
  await tgS.fill('12'); await tgS.press('Enter'); await H.w(250);
  ok('月間目標を上げると佐伯が要注意（着地予測が目標未満）', (await pg.locator('.tr2', { hasText: '佐伯 陽' }).locator('.bd.watch').count()) === 1);
  await H.go('#p/t25/now');
  ok('箱にもすぐ反映（基準値も 12件 ÷ 17日 = 0.71 に上がる）', (await pg.locator('.bh .why').innerText()) === '生産性が基準未満、着地予測が目標未満のため要注意');
  await H.ctx.close();
}

/* ---------- 7) メモ（ログイン中の人の氏名で書く） ---------- */
async function comments(b, width) {
  const H = await open(b, width, `申し送り${width}`);
  const { pg, ok, has } = H;
  await H.reset();
  await H.person('土屋 莉子');
  const cm = pg.locator('.cm');
  ok('右横の見出しは「メモ」（管理者・片桐の途中メモ）', (await cm.locator('h3').innerText()).replace(/\s+/g, '') === 'メモ管理者・片桐の途中メモ');
  ok('入力欄の案内は管理者向けの言葉', (await cm.locator('textarea').getAttribute('placeholder')) === '週の途中の気づきや、次の面談で話したいことを書く（Enterで改行、Ctrl+Enterで書き込む）');
  ok('書き手の切り替えボタンはなく、ログイン中の氏名で書く（「片桐として書き込み」）', (await cm.locator('.byseg').count()) === 0 && (await cm.locator('.asme').innerText()) === '片桐として書き込み');
  ok('新人本人の書き込みはない', !(await cm.innerText()).includes('土屋 莉子') && !(await has('コメント')));
  ok('初期データのメモは書いた人の氏名と日時（原 12/12 18:40 の形）', /^\d{1,2}\/\d{1,2}\([日月火水木金土]\) \d{2}:\d{2}$/.test(await pg.locator('.cm .ci .cn .mut').first().innerText()) && (await pg.locator('.cm .ci .cn b').first().innerText()) === '原');
  await H.click('.cm .btn', '書き込む');
  ok('空のままでは書き込まない', (await pg.locator('#toast', { hasText: 'メモを書いてから' }).count()) === 1);
  await cm.locator('textarea').fill('来週の同行で、切り返しの一言を一緒に確かめます。');
  await H.click('.cm .btn', '書き込む');
  const last = pg.locator('.cm .ci').last();
  ok('書き込むと最後にログイン中の氏名（片桐）と日付・時刻で出る', (await last.innerText()).includes('来週の同行で') && (await last.locator('.cn b').innerText()) === '片桐' && /^\d{1,2}\/\d{1,2}\([日月火水木金土]\) \d{2}:\d{2}$/.test(await last.locator('.cn .mut').innerText()));
  await pg.reload(); await H.w(250);
  ok('再読み込みしても残る', (await pg.locator('.cm .ci .cn b').allInnerTexts()).join(',') === '原,片桐,片桐' && (await pg.locator('.cm .ci').last().innerText()).includes('来週の同行で'));
  ok('保存されたメモに氏名・メールアドレス・日時が入る', await pg.evaluate(() => { const c = Object.values(JSON.parse(localStorage.getItem('merveille-weekly-mtg:v2')).com).find((x) => x.text.startsWith('来週の同行で')); return c.name === '片桐' && c.email === 'akatagiri@mellow-jp.biz' && /T\d{2}:\d{2}$/.test(c.ts); }));
  // 過去の週で、その週のメモを読める
  await H.tab('過去の週');
  ok('過去の週：その週のメモを読める（12/7の週 2件）', (await pg.locator('#pmemo .ci').count()) === 2 && (await pg.locator('#pmemo h3').innerText()) === 'この週のメモ');
  await H.click('.wl .wi', '11/23の週');
  ok('過去の週：メモの無い週は欄を出さない', (await pg.locator('#pmemo').count()) === 0);
  await H.ctx.close();
}

/* ---------- 8) 管理終了と管理に戻す ---------- */
async function ending(b, width) {
  const H = await open(b, width, `管理終了${width}`);
  const { pg, ok, has } = H;
  await H.reset();
  await H.person('土屋 莉子');
  await H.tab('管理終了');
  ok('理由4つ・終了の内容・終了メモ・引き継ぎの下書き', (await pg.locator('.rcd').count()) === 4 && (await has('終了の内容')) && (await has('終了メモ')) && (await has('引き継ぎの下書き')));
  ok('引き継ぎの下書きを箱の記録から作る', (await pg.locator('.hand').innerText()).includes('断られた後の切り返しで止まる') && (await pg.locator('.hand').innerText()).includes('生産性 0.38、着地予測 6件（目標 10件）'));
  ok('管理終了日はカレンダーで選ぶ欄で、初期値は今日（2026-12-18）', (await pg.locator('[data-b="ui.end.t04.end"], .endv input.dt').first().inputValue()) === '2026-12-18');
  await H.click('.btn.danger');
  ok('理由を選ばないと終了できない', (await pg.locator('.rc.miss').count()) === 1 && (await pg.locator('.modal').count()) === 0);
  await H.click('.rcd', '独り立ち');
  ok('選んだ理由は紺の枠', (await pg.locator('.rcd.on').innerText()).includes('独り立ち'));
  await pg.locator('.endv textarea.memo').fill('切り返しの練習で安定してきた。');
  const hv = pg.locator('.hand .hv').nth(2);
  await hv.click(); await pg.keyboard.press('Control+A'); await pg.keyboard.type('月1回、原が数字を確認する'); await H.blur();
  await H.click('.btn.danger');
  ok('終了の直前に確認を出す', (await pg.locator('.modal').count()) === 1);
  await H.click('.modal .btn', '終了する');
  ok('管理終了の一覧に移り、土屋が載る', (await pg.locator('.er2', { hasText: '土屋 莉子' }).count()) === 1 && (await pg.locator('.er2').innerText()).includes('独り立ち'));
  if (width >= 500) ok('人物リストから外れる（面談する人 3名）', (await pg.locator('.plist .psum p').innerText()).replace(/\s/g, '').startsWith('面談する人3名') && (await pg.locator('.pp', { hasText: '土屋' }).count()) === 0);
  else ok('人を選ぶ切り替えから外れる', (await pg.locator('.psel option', { hasText: '土屋' }).count()) === 0);
  await H.click('#toast button', '取り消す');
  ok('通知から取り消せる', (await pg.locator('.er2').count()) === 0);
  await H.go('#p/t04/end');
  await H.click('.rcd', '異動');
  await H.click('.btn.danger'); await H.click('.modal .btn', '終了する');
  await H.click('.er2', '土屋 莉子');
  ok('管理終了の一覧から箱を開ける（記録が残る）', (await H.boxName()) === '土屋 莉子' && (await pg.locator('.bh .bd.ended').count()) === 1 && (await has('管理終了の記録')));
  ok('引き継ぎで直した内容が残る', (await pg.locator('.hand').innerText()).includes('月1回、原が数字を確認する'));
  await H.tab('今週の面談');
  ok('終了後もメモが残る', (await pg.locator('.cm .ci').count()) === 2);
  await H.tab('管理終了');
  await H.tab('管理終了');
  await H.click('.btn', '管理に戻す');
  ok('管理に戻すと人物リストに戻る（記録そのまま）', (await H.boxName()) === '土屋 莉子' && (await pg.locator('.bh .bd.watch').count()) === 1 && (await pg.locator('#lastsec .rlist .rr').count()) === 3);
  await H.ctx.close();
}

/* ---------- T-32 公開前の守り ---------- */
const INV32 = JSON.stringify({ 'invites/hara@example.com': { email: 'hara@example.com', name: '原' } });
async function t32login(b) {
  const ok = okf('T32-ログイン');
  const { ctx, pg } = await page(b, { login: 'hara@example.com', tag: 'T32' });
  await pg.goto(`${ORIGIN}/index.html`); await pg.waitForTimeout(200); await pg.evaluate((x) => localStorage.setItem('__fakefs', x), INV32);
  const par = () => pg.evaluate(() => JSON.stringify(window.__param || null));
  await pg.evaluate(() => sessionStorage.setItem('__fakeBlock', '1'));
  await pg.click('#login'); await pg.waitForTimeout(150);
  ok('普段のログインでは、アカウントの選択を強制しない', (await par()) === 'null');
  await pg.click('#pick'); await pg.waitForTimeout(150);
  ok('「別のGoogleアカウントを選ぶ」のときだけ選択の画面を出す', (await par()) === '{"prompt":"select_account"}');
  await pg.fill('#mail', 'abc'); await pg.click('#mailf button'); await pg.waitForTimeout(100);
  ok('メールの形が違うと送らない', (await pg.innerText('#amsg')).includes('正しい形') && !(await pg.evaluate(() => window.__mail)));
  await pg.fill('#mail', 'Hara@Example.com'); await pg.click('#mailf button'); await pg.waitForTimeout(150);
  ok('ログイン用のメールを送り、案内を出す', (await pg.evaluate(() => window.__mail.join())) === `hara@example.com,${ORIGIN}/index.html,true` && (await pg.innerText('#amsg')).startsWith('ログイン用のメールを送りました'));
  await pg.goto(`${ORIGIN}/index.html?mode=signIn&oobCode=bad`); await pg.waitForTimeout(300);
  ok('期限切れのリンクは、理由を出してログイン画面に戻す', (await pg.innerText('#amsg')).includes('期限切れか、使用済み') && !!(await pg.$('#login')) && !pg.url().includes('oobCode'));
  await pg.goto(`${ORIGIN}/index.html?mode=signIn&oobCode=good`); await pg.waitForTimeout(1200);
  ok('同じブラウザでリンクを開くと、招待を確かめてアプリが開く。リンクはURLに残さない', !!(await pg.$('.side')) && !pg.url().includes('oobCode') && !(await pg.evaluate(() => localStorage.getItem('merveille-weekly-mtg:mail'))));
  ok('招待した人の画面に「試作データに戻す」を出さない', (await pg.locator('[data-a="reset"]').count()) === 0);
  const before = (await fsGet(pg))['appState/main'].data;
  await pg.evaluate(() => window.MV.app.reset()); await pg.waitForTimeout(150);
  ok('招待した人は、直接呼び出しても全データを戻せない', (await pg.locator('.modal').count()) === 0 && (await pg.innerText('#toast')).includes('管理者だけ') && (await fsGet(pg))['appState/main'].data === before);
  await ctx.close();
  const s = await page(b, { tag: 'T32' });
  await s.pg.goto(`${ORIGIN}/index.html?mode=signIn&oobCode=good`); await s.pg.waitForTimeout(300);
  ok('別のブラウザでリンクを開いたら、メールアドレスを確かめる', (await s.pg.innerText('body')).includes('メールアドレスの確認'));
  await s.pg.fill('#mail', 'x@example.com'); await s.pg.click('#mailc button'); await s.pg.waitForTimeout(400);
  ok('メールで入っても、招待されていなければ使えない', (await s.pg.innerText('body')).includes('このアカウントは招待されていません') && !(await s.pg.$('.side')));
  await s.ctx.close();
  const v = await page(b, { user: 'hara@example.com', tag: 'T32' });
  await v.pg.goto(`${ORIGIN}/index.html`); await v.pg.evaluate((x) => { localStorage.setItem('__fakefs', x); sessionStorage.setItem('__fakeUnver', '1'); }, INV32); await v.pg.reload(); await v.pg.waitForTimeout(500);
  ok('確かめられていないメールアドレスでは、招待済みのアドレスでも入れない', (await v.pg.innerText('body')).includes('メールアドレスの確認ができていません') && !(await v.pg.$('.side')));
  await v.ctx.close();
}
async function t32(b, width) {
  const H = await open(b, width, 'T32-' + width);
  const { pg, ok } = H;
  await H.reset(); await H.go('#id=t04&tab=now');
  const rb = pg.locator('#recsec .sh .mbk');
  await rb.click(); await H.w(200);
  await pg.fill('.cw.aside textarea', '録音についてのメモ'); await pg.click('[data-a="addCom"]'); await H.w(300);
  ok('録音データの欄に「この欄のメモを書く」と件数1', (await rb.innerText()).replace(/\s/g, '') === 'この欄のメモを書く1');
  await pg.click('#recsec [data-a="recAdd"]'); await H.w(300); await H.blur();
  await pg.locator('#recsec [data-a="recSel"]').first().click(); await H.w(500);
  ok('箱を選んで録音の欄を描き直しても残る', (await rb.count()) === 1 && (await rb.innerText()).replace(/\s/g, '') === 'この欄のメモを書く1' && (await pg.locator('#recselbar').count()) === 1);
  await pg.fill('[data-recu]', 'javascript:alert(1)'); await pg.click('[data-a="recUrl"]'); await H.w(200);
  ok('javascript: のURLは受け付けない', (await pg.locator('.rci').count()) === 0 && (await pg.innerText('#toast')).includes('http://'));
  await pg.fill('[data-recu]', 'https://example.com/a'); await pg.click('[data-a="recUrl"]'); await H.w(700);
  ok('https のURLは追加でき、そのあとも「この欄のメモを書く」が残る', (await pg.locator('.rci a').getAttribute('href')) === 'https://example.com/a' && (await rb.count()) === 1);
  await rb.click(); await H.w(200);
  ok('描き直したあとのボタンも効く（対象が録音データになる）', (await pg.locator('.cwk select').evaluate((e) => e.selectedOptions[0].textContent)) === '録音データ');
  ok('入力欄に文字数の上限がある', (await pg.locator('.cw.aside textarea').getAttribute('maxlength')) === '2000' && (await pg.locator('.rbt').getAttribute('maxlength')) === '100' && (await pg.locator('[data-recu]').getAttribute('maxlength')) === '2000');
  const ce = pg.locator('#anasec [contenteditable]').first();
  await ce.evaluate((e) => { e.focus(); e.textContent = 'あ'.repeat(2100); e.dispatchEvent(new InputEvent('input', { bubbles: true })); }); await H.w(100);
  ok('文章の欄は2000文字で止める', (await ce.evaluate((e) => e.textContent.length)) === 2000);
  await H.blur();
  // 共有データに仕込まれた値を、画面の部品として動かさない
  await pg.goto('about:blank');
  await pg.goto(BASE); await H.w(300);
  await pg.evaluate(() => {
    const K = 'merveille-weekly-mtg:v2', s = JSON.parse(localStorage.getItem(K)), X = '"><img src=x onerror="window.__x=1">';
    s.master.added[X] = { id: X, name: 'だめ' }; s.master.added.n1 = { id: X, name: X, dept: X, join: X, start: X, main: X };
    s.master.mv = { 't04|2026-12': { asOf: X, at: X, days: [[1, X, X], X, [2, 1, 1, 1]], sum: { visits: X } }, [X]: X }; s.master.sup = { 't04|2026-12': { work: X, wins: X } }; s.master.mvMap = { t04: { name: X, id: X } }; s.master.mvSync = { at: X };
    s.master.cls.t04 = X; s.master.ended = { t24: { reason: X, end: X, start: X, final: X } };
    s.prom[X] = { id: X, tid: 't04', wk: '2026-12-14', what: 'だめ' }; s.prom.z1 = { id: X, tid: 't04', wk: '2026-12-07', what: X, who: X, due: X }; s.pres.z1 = { v: X, ev: X, note: X };
    s.com.z2 = { id: X, tid: 't04', wk: '2026-12-14', by: 'user', name: X, text: X, ts: X, at: X, block: X };
    s.recBoxes.z3 = { id: X, traineeId: 't04', title: X, memo: X, createdBy: X, createdAt: X, log: X };
    window.__inject = JSON.stringify(s);
    window.addEventListener('pagehide', () => localStorage.setItem(K, window.__inject));
  });
  await pg.reload(); await H.w(300);
  let bad = 0, seen = false;
  for (const h of ['#id=t04&tab=now', '#id=t04&tab=past', '#id=t04&tab=trend', '#id=t04&tab=info', '#id=t04&tab=end', '#id=t24&tab=end', '#id=n1&tab=now', '#id=n1&tab=info', '#ended', '#targets', '#invites']) {
    await H.go(h);
    const q = await pg.evaluate(() => [document.querySelectorAll('img[src="x"]').length, window.__x ? 1 : 0, document.querySelector('.mainc') ? 0 : 1, document.body.textContent.includes('<img src=x')]);
    bad += q[0] + q[1] + q[2]; seen = seen || q[3];
  }
  ok('共有データに仕込まれたHTMLは、ただの文字として出て、どの画面でも動かない', bad === 0 && seen);
  await pg.evaluate(() => { location.hash = '#%E0%A4%A'; }); await H.w(200);
  ok('壊れたURLでも画面が止まらない', (await pg.locator('.mainc').count()) === 1);
  await H.ctx.close();
}
/** ヘッダーの設定案（render-headers.yaml）を付けて配り、ログイン・画面・音声が止まらないことを確かめる */
async function t32csp(b) {
  const ok = okf('T32-ヘッダー');
  const y = fs.readFileSync(path.join(DIR, 'render-headers.yaml'), 'utf8'), hd = {};
  for (const m of y.matchAll(/name: (.+)\n\s+value: (.+)/g)) hd[m[1]] = m[2];
  ok('必要なヘッダー5つがある', Object.keys(hd).join() === 'X-Content-Type-Options,X-Frame-Options,Referrer-Policy,Permissions-Policy,Content-Security-Policy');
  const sv = await serve(hd), org = `http://127.0.0.1:${sv.address().port}`, blocked = [];
  const { ctx, pg } = await page(b, { login: 'hara@example.com', tag: 'T32-ヘッダー' });
  pg.on('console', (m) => { if (/Content Security Policy/.test(m.text())) blocked.push(m.text()); });
  await pg.goto(`${org}/index.html`); await pg.waitForTimeout(300); await pg.evaluate((x) => localStorage.setItem('__fakefs', x), INV32);
  await pg.click('#login'); await pg.waitForTimeout(1200);
  ok('ヘッダー付きでも、Firebase を読み込んでログインでき、ロゴも出る', !!(await pg.$('.side')) && (await pg.locator('.mlogo').evaluate((e) => e.naturalWidth > 0)));
  await pg.goto(`${org}/index.html?localtest=1#id=t04&tab=now`); await pg.waitForTimeout(500);
  await pg.click('#recsec [data-a="recAdd"]'); await pg.waitForTimeout(200); await pg.evaluate(() => document.activeElement.blur());
  const wav = Buffer.alloc(8044, 128); wav.write('RIFF', 0); wav.writeUInt32LE(8036, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(8000, 28); wav.writeUInt16LE(1, 32); wav.writeUInt16LE(8, 34); wav.write('data', 36); wav.writeUInt32LE(8000, 40);
  await pg.setInputFiles('[data-recf]', { name: 'a.wav', mimeType: 'audio/wav', buffer: wav }); await pg.waitForTimeout(700);
  await pg.click('[data-a="recPlay"]'); await pg.waitForTimeout(700);
  ok('ヘッダー付きでも、録音（blob）を再生でき、再生後も「この欄のメモを書く」が残る', (await pg.locator('.rau').evaluate((e) => e.readyState > 0 && e.src.startsWith('blob:'))) && (await pg.locator('#recsec .mbk').count()) === 1);
  ok('ヘッダーで止められた読み込みがない', !blocked.length); if (blocked.length) console.log('  ', blocked);
  await ctx.close(); sv.close();
}

/* ---------- 9) 以前の保存形式からの移行 ---------- */
async function migrate(b) {
  const H = await open(b, 1280, '移行');
  const { pg, ok, has } = H;
  await pg.evaluate(() => {
    localStorage.clear();
    localStorage.setItem('merveille-weekly-mtg:v1', JSON.stringify({
      v: 1, seq: 50, weeks: {}, analyses: {}, decisions: { d1: { id: 'd1', tid: 't06', wk: '2026-11-30', title: '初期データ' }, d12: { id: 'd12', tid: 't04', wk: '2026-12-07', title: '同行で切り返しの場面を1回見る', owner: 'u2', due: '2026-12-10' } }, cases: {},
      prom: { q31: { id: 'q31', tid: 't04', wk: '2026-12-07', what: '断られた場面を1件日報に書く', who: 'self', due: '2026-12-11', at: '2026-12-10T15:30' }, p3: { id: 'p3', tid: 't01', wk: '2026-12-07', what: '初期データの約束', who: 'self' } },
      pres: { q31: { v: 'partial', note: '1件だけ書いた' } }, rep: {}, ui: {},
      master: { added: {}, edits: {}, targets: { 't04|2026-12': 10.6 }, archived: {}, memos: { t04: [{ at: '2026-12-09T10:00', text: '同行で入り方が良くなっていた' }] },
        ended: { t01: { start: '2026-10-15', end: '2026-12-11', reason: 'transfer', summary: '2課へ異動', strengths: '', remaining: '', support: '', final: '着地予測 8.0件', at: '2026-12-11T10:00' } }, pstd: { def: 0.45, per: {} } },
    }));
  });
  await pg.reload(); await H.w(300);
  ok('移行の通知', (await pg.locator('#toast', { hasText: '以前の保存内容を新しい形式に移しました' }).count()) === 1);
  await H.go('#p/t04/past');
  const wd = await pg.locator('.wd').innerText();
  ok('入力済みの約束と結果を移す', wd.includes('断られた場面を1件日報に書く') && wd.includes('1件だけ書いた'));
  ok('以前の週次MTGで決めた施策も約束として移す', wd.includes('同行で切り返しの場面を1回見る'));
  ok('初期データは重複させない', !(await H.text()).includes('初期データ'));
  await H.tab('過去の週');
  await H.click('.wl .wi', '12/7の週');
  ok('以前のメモはメモとして残す', (await pg.locator('#pmemo').innerText()).includes('同行で入り方が良くなっていた'));
  await H.tab('基本情報');
  ok('月間目標の入力を移す（小数は整数に丸める）', (await pg.locator('[data-b="master.targets.t04|2026-12"]').inputValue()) === '11');
  await H.go('#ended');
  ok('管理終了の記録を移す（今の試作にいない人も箱を作り直す）', (await pg.locator('.er2', { hasText: '浅野 遥人' }).count()) === 1 && (await pg.locator('.er2').innerText()).includes('異動'));
  await H.click('.er2', '浅野 遥人');
  ok('移した管理終了の箱を開ける', (await has('管理終了の記録')) && (await has('2課へ異動')));
  ok('移した記録の件数も整数（着地予測 8件）', (await has('着地予測 8件')) && !(await has('8.0件')));
  await pg.reload(); await H.w(250);
  ok('移行後は新しい形式で保存され、再読み込みしても残る', (await pg.evaluate(() => !!localStorage.getItem('merveille-weekly-mtg:v2'))) && (await pg.locator('#toast', { hasText: '移しました' }).count()) === 0 && (await H.has('管理終了の記録')));
  await H.ctx.close();
}

/* ---------- 9b) 項目を足す前の v2 保存内容でも壊れない ---------- */
async function migrateV2(b) {
  const H = await open(b, 1280, '移行v2');
  const { pg, ok } = H;
  await H.reset();
  await pg.evaluate(() => {
    const st = window.MV.initialState();
    Object.values(st.wk).forEach((r) => { delete r.pre; delete r.mtgMemo; delete r.refl; if (r.meta) delete r.meta.mtg; if (r.log) r.log = r.log.filter((e) => e.g !== 'mtg'); });
    // 以前の指摘2項目（kat.gap / kat.view）だけが残っている週（MTGメモは無い）
    st.wk['t04|2026-12-14'].kat = { gap: '以前の指摘の1つ目', view: '以前の指摘の2つ目' };
    st.wk['t04|2026-12-14'].meta = Object.assign(st.wk['t04|2026-12-14'].meta || {}, { kat: { name: '片桐', ts: '2026-12-14T12:30' } });
    (st.wk['t04|2026-12-14'].log = st.wk['t04|2026-12-14'].log || []).push({ g: 'kat', f: 'gap', name: '片桐', ts: '2026-12-14T12:30', text: '以前の指摘の1つ目' }, { g: 'kat', f: 'view', name: '片桐', ts: '2026-12-14T12:30', text: '以前の指摘の2つ目' });
    Object.values(st.pres).forEach((r) => { delete r.ev; delete r.why; delete r.next; delete r.hyp; delete r.chk; });
    Object.values(st.prom).forEach((p) => { delete p.cond; delete p.vdate; delete p.crit; });
    st.ui = { week: '2026-12-14', pw: {}, range: '8', cf: '', by: 'u1', draft: {}, chg: {}, open: {}, end: {} };
    st.com.c900 = { id: 'c900', tid: 't04', wk: '2026-12-14', by: 'self', text: '以前に本人が書いたコメント', at: '2026-12-15' };
    st.ui.cf = '2026-12-07';
    st.prom.q900 = { id: 'q900', tid: 't04', wk: '2026-12-14', what: '以前の保存で入れた約束', who: 'self', due: '2026-12-18', at: '2026-12-15' };
    localStorage.clear(); localStorage.setItem('merveille-weekly-mtg:v2', JSON.stringify(st));
  });
  await pg.reload(); await H.w(300);
  await H.person('土屋 莉子');
  const rows = pg.locator('#lastsec .rlist .rr');
  ok('以前のv2保存内容でも開ける（入力した約束も残る）', (await rows.count()) === 3 && (await pg.locator('#promsec .pr', { hasText: '以前の保存で入れた約束' }).count()) === 1);
  ok('以前の本人のコメントはメモに出さない（管理者・片桐のメモは残る）', !(await pg.locator('.cm').innerText()).includes('以前に本人が書いたコメント') && (await pg.locator('.cm .ci').count()) === 2);
  ok('効果検証が無い結果は「検証待ち」として扱う', (await rows.nth(0).locator('.evw').innerText()) === '検証待ち');
  await pg.evaluate(() => document.querySelectorAll('details.oldmtg').forEach((d) => (d.open = true))); await H.w();
  const mm = pg.locator('[data-b="wk.t04|2026-12-14.mtgMemo"]');
  ok('以前の指摘2項目は、MTGメモに自動でまとめて読み込まれる（消えない）', (await mm.innerText()).includes('以前の指摘の1つ目') && (await mm.innerText()).includes('以前の指摘の2つ目') && (await pg.locator('.oldmtg .ah .stamp').innerText()).startsWith('記入：片桐 ') && (await pg.locator('.oldmtg .hist summary').innerText()) === '編集履歴（2件）');
  ok('分析・振り返りは空欄で出て、その場で書ける', (await pg.locator('.pre .ah').innerText()).includes('0/5項目') && (await pg.locator('#reflsec [contenteditable]').count()) === 3);
  await pg.locator('[data-b="wk.t04|2026-12-14.pre.gap"]').click(); await pg.keyboard.type('着地予測が目標に4件足りない'); await H.blur();
  await pg.reload(); await H.w(250);
  ok('書いた管理者の案が保存される', (await pg.locator('[data-b="wk.t04|2026-12-14.pre.gap"]').innerText()) === '着地予測が目標に4件足りない' && (await pg.locator('#promsec .pr', { hasText: '以前の保存で入れた約束' }).count()) === 1);
  ok('次に保存したとき、MTGメモに読み込んだ内容が保存され、以前の記録（kat）も消さずに残る', await pg.evaluate(() => { const r = JSON.parse(localStorage.getItem('merveille-weekly-mtg:v2')).wk['t04|2026-12-14']; return r.kat && r.kat.gap === '以前の指摘の1つ目' && r.mtgMemo === '以前の指摘の1つ目\n以前の指摘の2つ目'; }));
  await H.ctx.close();
}

/* ---------- 10) スマホ：管理者のスマホ表示。新人本人の画面は持たない ---------- */
async function phone(b) {
  const H = await open(b, 390, 'スマホ390', '');
  const { pg, ok } = H;
  await H.reset();
  await H.go('#p/t22/now');
  ok('管理者のスマホ：人を選ぶ切り替えと前後の人', (await pg.locator('.psel select').isVisible()) && (await pg.locator('.tnav .btn').count()) === 2);
  ok('タブは5つで1行', (await pg.locator('.tabs a').allInnerTexts()).join(',') === '今週の面談,過去の週,推移,基本情報,管理終了' && (await pg.evaluate(() => { const t = document.querySelector('.tabs'); return t.scrollWidth <= t.clientWidth + 1; })));
  await H.click('#lastsec .rlist .rr >> nth=1 >> .rseg button', '× できなかった');
  ok('白石の未入力の結果をその場で入れられる', (await pg.locator('#lastsec .rlist .rr').nth(1).locator('svg.ri.no').count()) === 1 && (await pg.locator('#lastsec .rlist .rr').nth(1).locator('.rw').innerText()) === '× できなかった');
  await pg.locator('.cm textarea').fill('一言の練習より先に、迷った理由を日報に書く話をします。');
  await H.click('.cm .btn', '書き込む');
  ok('スマホでもメモを書ける', (await pg.locator('.cm .ci').last().innerText()).includes('迷った理由を日報に書く'));
  const small2 = await pg.evaluate(() => [...document.querySelectorAll('.tnav .btn, .tabs a, .rseg button, .emptyrow, .psel select, .wsw .ib, .ps, .foot .lnk, .cm .btn, .byseg button, .evw, .pdo, #reflsec .btn, .rw')].filter((e) => e.offsetParent && e.getBoundingClientRect().height < 44).map((e) => e.className + ':' + e.textContent.trim().slice(0, 8)));
  ok('管理者のスマホでも押す場所は44px以上', small2.length === 0); if (small2.length) console.log('  小さい', small2);
  const fs = await pg.evaluate(() => [...document.querySelectorAll('.cm textarea, .psel select')].every((e) => parseFloat(getComputedStyle(e).fontSize) >= 14));
  ok('入力欄の文字が小さすぎない', fs);
  let hs = true;
  for (const t of ['過去の週', '推移', '基本情報', '管理終了']) { await H.tab(t); if (!(await H.noHScroll())) { hs = false; console.log('  横スクロール', t); } }
  ok('どのタブも横スクロールなし', hs);
  // 以前の本人用リンクは管理画面に読み替える
  await H.go('#me/t22/now');
  ok('以前の本人用リンク（#me/…）は管理画面の今週の面談になる', (await H.nav()) === 't22/now' && (await pg.locator('.side').count()) === 1 && (await pg.locator('.tabs a').count()) === 5);
  await H.go('#p/t22/com');
  ok('以前のコメントタブのリンクも今週の面談になる', (await H.nav()) === 't22/now' && (await pg.locator('.tabs a.on').innerText()) === '今週の面談');
  await H.ctx.close();
}

/* ---------- 12) 先週の振り返り（実行状況と効果検証）・今週の分析・管理者の振り返り ---------- */
async function review(b, width) {
  const H = await open(b, width, `振り返り${width}`);
  const { pg, ok, has } = H;
  await H.reset();
  await H.person('土屋 莉子');
  const rows = pg.locator('#lastsec .rlist .rr');
  // 実行状況と効果検証の2軸
  ok('効果検証：実行済は一部改善、一部実行は検証待ち、未着手は効果検証なし', (await rows.nth(0).locator('.evw').innerText()) === '一部改善' && (await rows.nth(1).locator('.evw').innerText()) === '検証待ち' && (await rows.nth(2).locator('.evw').count()) === 0);
  ok('検証待ちは控えめな印で出す', (await rows.nth(1).locator('.wt').innerText()) === '検証待ち' && (await rows.nth(0).locator('.wt').count()) === 0);
  ok('一部実行・未着手には未実行理由と次の対応・再予定', (await rows.nth(1).innerText()).includes('できなかった理由') && (await rows.nth(1).innerText()).includes('翌週のアクション') && (await rows.nth(2).innerText()).includes('朝礼後') === false && (await rows.nth(2).innerText()).includes('日報の最初の欄') && (await rows.nth(0).innerText()).includes('できなかった理由') === false && !(await pg.locator('#lastsec').innerText()).match(/未実行理由|次の対応・再予定/));
  await H.click('#lastsec .rlist .rr >> nth=1 >> .rw');
  ok('実行状況は押してその場で切り替えられる（未着手／一部実行／実行済）', (await rows.nth(1).locator('.rseg button').allInnerTexts()).join(',') === '○ できた,× できなかった');
  await H.click('#lastsec .rlist .rr >> nth=1 >> .rseg button', '× できなかった');
  // 効果検証を切り替える
  await H.click('#lastsec .rlist .rr >> nth=0 >> .evw');
  ok('効果検証の5つ（検証待ち／改善あり／一部改善／改善なし／判断保留）', (await rows.nth(0).locator('.rseg.ev button').allInnerTexts()).join(',') === '検証待ち,改善あり,一部改善,改善なし,判断保留');
  await H.click('#lastsec .rlist .rr >> nth=0 >> .rseg.ev button', '改善なし');
  ok('改善なしにすると「仮説の見直しと次の施策」を書ける（その欄に移る）', (await rows.nth(0).innerText()).includes('仮説の見直しと次の施策') && (await pg.evaluate(() => document.activeElement && document.activeElement.getAttribute('aria-label'))) === '仮説の見直しと次の施策');
  await pg.keyboard.type('メモの中身より、断られた後の一言が足りない'); await H.blur();
  await H.click('#lastsec .rlist .rr >> nth=0 >> .evw');
  await H.click('#lastsec .rlist .rr >> nth=0 >> .rseg.ev button', '判断保留');
  ok('判断保留にすると「次回確認日」を選べる', (await rows.nth(0).locator('select[aria-label="次回確認日"]').count()) === 1);
  await rows.nth(0).locator('select[aria-label="次回確認日"]').selectOption('2026-12-22'); await H.w(200);
  await pg.reload(); await H.w(250);
  ok('効果検証・次回確認日・仮説の見直しが保存される', (await rows.nth(0).locator('.evw').innerText()) === '判断保留' && (await rows.nth(0).locator('select[aria-label="次回確認日"]').inputValue()) === '2026-12-22' && (await pg.evaluate((id) => JSON.parse(localStorage.getItem('merveille-weekly-mtg:v2')).pres[id].hyp, await rows.nth(0).getAttribute('data-pid'))) === 'メモの中身より、断られた後の一言が足りない');
  // 効果の検証が残っている約束
  ok('効果の検証が残っている約束（11/30の週、判断保留で確認日が来たもの）', (await pg.locator('.vsec .rr').count()) === 1 && (await pg.locator('.vsec').innerText()).includes('原の訪問に1回同行する') && (await pg.locator('.vsec').innerText()).includes('判断保留'));
  ok('検証の残りは確定の対象を増やさない（先週の約束は3件のまま）', (await rows.count()) === 3);
  // 実行済でも検証待ちなら翌週に残る：白石の11/30の約束を、12/7の週で検証待ちにする
  await H.person('白石 悠');
  await H.click('.wsw .ib[data-d="-1"]');
  await H.click('#lastsec .rlist .rr >> nth=0 >> .evw');
  await H.click('#lastsec .rlist .rr >> nth=0 >> .rseg.ev button', '検証待ち');
  await H.click('.wsw .ib[data-d="1"]');
  ok('検証待ちのままの約束は、翌週にも検証対象として残る（重ねて約束を作らない）', (await pg.locator('.vsec').innerText()).includes('提案のあとに聞く質問を2つ決める') && (await pg.locator('.vsec .wt').count()) === 1 && (await pg.locator('#promsec .pr', { hasText: '提案のあとに聞く質問を2つ決める' }).count()) === 0);
  await H.click('.vsec .evw');
  await H.click('.vsec .rseg.ev button', '改善あり');
  ok('検証が済むと残りから外れる', (await pg.locator('.vsec').count()) === 0);
  // 今週の分析：管理者の事前記入とMTGメモ
  await H.person('土屋 莉子');
  ok('面談の流れ：実績、今週の数値、先週の約束、課題・解決策と教育担当者の振り返り（PCは横並び）、今週の約束、共有事項、確定の順', await pg.evaluate(() => { const y = (q) => document.querySelector('.nm ' + q).getBoundingClientRect().top, ids = ['.kpis', '.cards3', '#lastsec', '#anasec', '#promsec', '#sharesec', '.foot'].map(y); return ids.every((v, i) => !i || v > ids[i - 1]) && (innerWidth > 820 ? Math.abs(y('#anasec') - y('#reflsec')) < 2 : y('#reflsec') > y('#anasec') && y('#reflsec') < y('#promsec')); }));
  ok('教育担当者から見た課題・解決策5項目（番号付き）が全幅で出て、右のMTGメモ欄は無い', (await pg.locator('.pre .ah').innerText()).startsWith('教育担当者から見た課題・解決策') && (await pg.locator('.pre .ar3').count()) === 5 && (await pg.locator('.pre .ak i').allInnerTexts()).join('') === '12345' && (await pg.locator('.pre .ak').allInnerTexts()).map((x) => x.replace(/^\d\s*/, '')).join('|') === '何が起きていて、何ができていないか（事実）|なぜできていないのか（本当の原因）|その根拠（数字・録音・同行で見たこと）|教育担当としての解決策（いつ・誰が・何を直すか）|来週どうなっていれば合格か（具体的な変化）' && (await pg.locator('#anasec .ana.one').count()) === 1 && (await pg.locator('#anasec > .ana > .mtg').count()) === 0);
  ok('課題・解決策は横いっぱいに出る（右半分が空かない）', await pg.evaluate(() => { const a = document.querySelector('.pre').getBoundingClientRect(), k = document.querySelector('#anasec .ana').getBoundingClientRect(); return Math.abs(a.width - k.width) < 2; }));
  const mtg0 = await pg.evaluate(() => (JSON.parse(localStorage.getItem('merveille-weekly-mtg:v2') || '{}').wk || {})['t04|2026-12-14']?.mtgMemo ?? null);
  const preGap = pg.locator('[data-b="wk.t04|2026-12-14.pre.gap"]');
  const before = await preGap.innerText();


  const is = pg.locator('.issue .it'); await is.click(); await pg.keyboard.press('Control+A'); await pg.keyboard.type('断られた理由を本人の言葉で集める'); await H.blur();
  await pg.reload(); await H.w(250);
  ok('以前のMTGメモの記録は消さずに残る', await pg.evaluate((m) => (JSON.parse(localStorage.getItem('merveille-weekly-mtg:v2')).wk['t04|2026-12-14'].mtgMemo ?? null) === m, mtg0));
  ok('決めた課題を書いても、管理者の案はそのまま残る', (await pg.locator('[data-b="wk.t04|2026-12-14.pre.gap"]').innerText()) === before && (await pg.locator('.issue .it').innerText()) === '断られた理由を本人の言葉で集める');
  // 今週の約束：完了条件・効果の確認日・判断基準、持ち越しの経過
  const p0 = pg.locator('#promsec .pr').nth(0);
  ok('約束の2行目に完了条件・効果の確認日・判断基準', (await p0.locator('.pd').innerText()).includes('完了条件') && (await p0.locator('select[aria-label="効果の確認日"]').inputValue()) === '2026-12-21' && (await p0.locator('.pd').innerText()).includes('5件中3件以上'));
  const pc = pg.locator('#promsec .pr', { hasText: '同行して、決めた切り返しを確かめる' });
  ok('持ち越しは同じ約束を重ねず、経過を書き足す', (await pc.locator('.prog2').innerText()).includes('12/7の週 × できなかった') && (await pg.locator('#promsec .pr', { hasText: 'ロープレの型を見せる' }).count()) === 0);
  ok('空の完了条件は「書く」のリンクだけ（行を圧迫しない）', (await pc.locator('.pd').count()) === 0 && (await pc.locator('.pdo').count()) === 1);
  await pc.locator('.pdo').click(); await H.w();
  ok('リンクを押すと完了条件の欄に移る', (await pg.evaluate(() => document.activeElement.getAttribute('aria-label'))) === '完了条件');
  await pg.keyboard.type('同行で決めた切り返しを2回使えた'); await H.blur();
  await pg.locator('#promsec .pr', { hasText: '同行して、決めた切り返しを確かめる' }).locator('select[aria-label="効果の確認日"]').selectOption('2026-12-23'); await H.w(200);
  await pg.reload(); await H.w(250);
  const pc2 = pg.locator('#promsec .pr', { hasText: '同行して、決めた切り返しを確かめる' });
  ok('完了条件と効果の確認日が保存される', (await pc2.locator('.pd').innerText()).includes('同行で決めた切り返しを2回使えた') && (await pc2.locator('select[aria-label="効果の確認日"]').inputValue()) === '2026-12-23');
  // 管理者の振り返り
  ok('教育担当者の振り返り3項目', (await pg.locator('#reflsec h3').innerText()) === '教育担当者の振り返り' && (await pg.locator('#reflsec .ak').allInnerTexts()).join(',') === '来週、教育担当として変える具体行動,今週、実際に変えた教え方,自分の指導で足りなかったこと');
  const n0 = await pg.locator('#promsec .pr').count();
  await H.click('#reflsec .btn', '教育担当の約束に入れる');
  const np = pg.locator('#promsec .pr', { hasText: '同行の帰りに、断られた場面を本人と1件ずつ振り返る' });
  ok('「教育担当の約束に入れる」で主担当（原）の今週の約束に入る', (await pg.locator('#promsec .pr').count()) === n0 + 1 && (await np.locator('select[aria-label="誰が"]').inputValue()) === 'main' && (await np.locator('select[aria-label="誰が"] option:checked').innerText()) === '主担当（原）' && (await pg.locator('#toast', { hasText: '教育担当の約束に入れました' }).count()) === 1);
  ok('約束に入れた人と日時が約束に残る', /^記入：片桐 \d{1,2}\/\d{1,2}\([日月火水木金土]\) \d{2}:\d{2}$/.test(await np.locator('.stamp').innerText()));
  ok('入れたあとは二重に入らない', (await pg.locator('#reflsec .btn', { hasText: '教育担当の約束に入れる' }).count()) === 0 && (await has('下の「今週の約束」に入っています')));
  ok('ボタンに「＋」を使わない', !(await pg.locator('#reflsec').innerText()).includes('＋'));
  await H.person('藤井 蓮');
  await H.click('#reflsec .btn', '教育担当の約束に入れる');
  ok('来週変える具体行動が空なら、書く欄に移る', (await pg.locator('#toast', { hasText: '教育担当として変える具体行動を書いてから' }).count()) === 1 && (await pg.evaluate(() => document.activeElement.getAttribute('aria-label'))) === '来週、教育担当として変える具体行動');
  // 通常の人：分析と振り返りは任意の折りたたみ
  await H.person('岡 美月');
  ok('通常の人の課題・解決策と教育担当者の振り返りは任意', (await pg.locator('#anasec h3 .opt').count()) === 1 && (await pg.locator('#reflsec h3 .opt').count()) === 1);
  // 過去の週で見返す
  await H.person('土屋 莉子');
  await H.tab('過去の週');
  const wd = await pg.locator('.wd').innerText();
  ok('過去の週：その週の教育担当者から見た課題・解決策・MTGメモ・実行状況と効果検証・教育担当者の振り返り', wd.includes('教育担当者から見た課題・解決策') && wd.includes('会話が1往復で終わる訪問が多く') && wd.includes('MTGメモ') && wd.includes('断られた後の沈黙を本人が自覚できたのは良い前進') && wd.includes('× できなかった') && wd.includes('効果検証') && wd.includes('教育担当者の振り返り') && wd.includes('同行の日程を週の初めに2回押さえる'));
  ok('過去の週：約束の完了条件と効果の確認日も見返せる', wd.includes('訪問した件数のうち8割以上でメモがある') && wd.includes('2026/12/14'));
  if (width >= 500) ok('過去の週：課題・解決策を読むだけで出し、以前のMTGメモは下にまとめて残す', await pg.evaluate(() => { const a = document.querySelector('.wd .pre'), k = document.querySelector('.wd .oldmtg'); return !!a && (!k || k.getBoundingClientRect().top >= a.getBoundingClientRect().bottom - 1); }));
  ok('過去の週は読むだけ（入力欄なし）', (await pg.locator('.wd [contenteditable], .wd .rseg').count()) === 0);
  ok('横スクロールなし', await H.noHScroll());
  // 新人本人用の画面・リンク・導線は持たない
  await H.tab('基本情報');
  ok('基本情報に本人用の入力画面へのリンクがない', !(await H.has('本人の入力画面')) && (await pg.locator('a[href^="#me/"]').count()) === 0);
  let meLinks = 0;
  for (const h of ['#p/t04/now', '#p/t04/past', '#p/t04/trend', '#p/t04/info', '#p/t04/end', '#targets', '#ended']) { await H.go(h); meLinks += await pg.locator('a[href*="#me/"], [data-a="submit"]').count(); if (await H.has('提出')) meLinks++; }
  ok('どの画面にも本人用の画面・提出・リンクの導線がない', meLinks === 0);
  // 教育担当者から見た課題・解決策の項目名は、PCでは1行に収まる（スマホは折り返してよい）
  if (width >= 500) {
  await H.go('#p/t04/now');
  const wrap = await pg.locator('.ana .ak').evaluateAll((es) => es.filter((e) => e.getBoundingClientRect().height > parseFloat(getComputedStyle(e).lineHeight) * 1.4 || e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent));
  ok('PC：課題・解決策の項目名は1行で収まる（途中で折り返さない）', wrap.length === 0); if (wrap.length) console.log('  折り返し', wrap);
  }
  // 基準値は小数第2位まで
  await H.go('#targets');
  ok('月間目標と基準：自動の基準値は 0.65（11件 ÷ 17日）', (await pg.locator('.tr2', { hasText: '岡 美月' }).locator('.ast').innerText()).endsWith('0.65'));
  const pd = pg.locator('[data-b="master.pstd.per.t24"]'); await pd.fill('0.7'); await pd.press('Enter'); await H.w(250);
  ok('月間目標と基準：個人の基準値も 0.70 の形で出る', (await pg.locator('[data-b="master.pstd.per.t24"]').inputValue()) === '0.70');
  await H.ctx.close();
}

/* ---------- 11) 禁止事項（全画面） ---------- */
async function banned(b, width) {
  const H = await open(b, width, `禁止事項${width}`);
  const { pg, ok } = H;
  await H.reset();
  const pages = [];
  for (const tid of ['t21', 't04', 't24']) for (const t of ['now', 'past', 'trend', 'info', 'end']) pages.push(`#p/${tid}/${t}`);
  pages.push('#targets', '#ended', '#invites');
  const bad = [];
  for (const h of pages) {
    await H.go(h);
    await pg.evaluate(() => document.querySelectorAll('details').forEach((d) => (d.open = true)));
    const r = await pg.evaluate(() => {
      const txt = (document.body.innerText + ' ' + [...document.querySelectorAll('[placeholder],[data-ph],[title],[aria-label]')].map((e) => (e.getAttribute('placeholder') || '') + (e.getAttribute('data-ph') || '') + (e.getAttribute('title') || '') + (e.getAttribute('aria-label') || '')).join(' ')).replace(/冒頭\d+分|朝礼後\d+分|\d+分で断られ|\d+分遅刻/g, '').replace(/○×/g, '');
      // 事実の例（冒頭2分・朝礼後10分・3分で断られ・8分遅刻）と「○×判定」は、所要時間の表記・AI記号に当たらないので除く
      const plusBtn = [...document.querySelectorAll('button,a')].filter((e) => /[+＋](?![\d.])/.test(e.textContent)).length; // 差の「+0.4」は数字なので対象外
      return {
        plus: plusBtn,
        sym: (txt.match(/[★☆→■□▶▷※◆◇●]/g) || []).join(''),
        emoji: /\p{Extended_Pictographic}/u.test(txt),
        time: (txt.match(/\d+\s*分|分間|所要|時間/g) || []).join(','),
        ai: /施策/.test(txt.replace(/改善施策|次の施策/g, '')), // 「施策」は事前記入の項目名だけ
        dec: (txt.match(/\d\.\d+\s*件|[+\-−±]\d+\.\d/g) || []).join(','),
        od: document.querySelectorAll('.od').length,
        hs: document.documentElement.scrollWidth > window.innerWidth + 1,
      };
    });
    if (r.plus || r.sym || r.emoji || r.time || r.ai || r.dec || r.od > 1 || r.hs) bad.push(`${h} ${JSON.stringify(r)}`);
  }
  ok(`全${pages.length}画面：「＋」ボタン・禁止記号・絵文字・時間表記なし、「施策」は改善施策と次の施策の項目名だけ、件数と差に小数なし、期限超過ラベルは1つ以下、横スクロールなし`, bad.length === 0);
  bad.forEach((x) => console.log('  ', x));
  await H.ctx.close();
}

/* ---------- T-24 今週の次の一手と5項目の確認（記入しやすさ・完了条件・初めてでも迷わない・振り返りの抜け防止）、URL、曜日、左のカード、削除の流れ ---------- */
async function t24(b, width) {
  const H = await open(b, width, 'T24-' + width);
  const { pg, ok } = H;
  const mobile = width < 500;
  const WD = '[日月火水木金土]';
  const act = () => pg.evaluate(() => { const a = document.activeElement; return a ? { b: a.dataset.b || '', num: a.dataset.num || '', last: !!a.closest('#lastsec'), seg: !!a.closest('.rseg'), numed: !!a.closest('#numedp'), prom: !!a.closest('#promsec'), refl: !!a.closest('#reflsec'), inView: (() => { const r = a.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; })() } : {}; });
  await H.reset();
  await H.go('#id=t22&tab=now');
  // 3) 初めてでも迷わない：今週の次の一手
  const meta = await pg.locator('#hero .hmeta').innerText();
  ok('今週の次の一手：確認 X/5 完了・担当・面談日（木曜・曜日つき・あとN日など）が出る', /確認 \d\/5 完了/.test(meta) && meta.includes('担当 原') && new RegExp('面談日 \\d{1,2}/\\d{1,2}\\(' + WD.slice(1, -1).split('').join('|').replace(/^/, '(?:').replace(/$/, ')') + '\\)・(あと\\d+日|今日まで|\\d+日超過)').test(meta.replace(/\s+/g, ' ')));
  ok('次の一手は1行の行動と「その次：」と青いボタン1つ', (await pg.locator('#htitle').innerText()).startsWith('先週の約束の結果を聞き、○か×を選ぶ（未判定1件）') && (await pg.locator('#hero .hnext').innerText()).startsWith('その次：') && (await pg.locator('#hero .hact .btn').count()) === 1 && (await pg.locator('#hero .hact .btn').innerText()) === '先週の約束を開く');
  ok('次の一手は数値のカードより上にある', await pg.evaluate(() => document.querySelector('#hero').getBoundingClientRect().top < document.querySelector('.cards3').getBoundingClientRect().top));
  // 2) 完了条件の見やすさ：5項目すべてに、何で完了か・いま何が足りないか
  const rows = await pg.locator('#gchk .gr').evaluateAll((rs) => rs.map((r) => ({ k: r.dataset.k, nm: r.querySelector('.gnm').textContent, cond: r.querySelector('.gcond').textContent, miss: r.querySelector('.gmiss').textContent, st: r.querySelector('.gst').textContent, cnt: r.querySelector('.gcnt').textContent })));
  ok('5項目が順番どおり（今週の数値・先週の約束・課題・解決策・教育担当者の振り返り・今週の約束）', rows.map((r) => r.nm.replace(/^\d/, '')).join(',') === '今週の数値,先週の約束,課題・解決策,教育担当者の振り返り,今週の約束');
  ok('5項目すべてに完了条件（〜で完了）と、いま足りないもの・済んだことが出る', rows.length === 5 && rows.every((r) => /で完了/.test(r.cond) && r.miss.trim().length > 1 && ['完了', '進行中', 'まだ'].includes(r.st)));
  const R = Object.fromEntries(rows.map((r) => [r.k, r]));
  ok('完了条件の文：数値は4項目、先週の約束は○・×と×の理由・対策、今週の約束は1件以上、振り返りは記入', R.num.cond === '4項目すべて入力で完了' && R.last.cond === '○・×判定と、×の理由・翌週の対策を入力で完了' && R.prom.cond === '今週決める約束を1件以上登録で完了' && R.refl.cond.startsWith('振り返りを記入で完了'));
  ok('足りないものを具体的に出す（先週の約束：未判定1件、振り返り：残りの項目名）', R.last.miss === '未判定1件' && R.last.st === '進行中' && R.refl.miss.startsWith('残り：今週、実際に変えた教え方') && R.refl.st === 'まだ' && R.refl.cnt === '0/3');
  if (!mobile) ok('確認の行は2段（項目名・バー・件数・状態が1段目、条件が2段目）で、項目名は1行', await pg.evaluate(() => [...document.querySelectorAll('#gchk .gr')].every((r) => { const n = r.querySelector('.gnm').getBoundingClientRect(), p = r.querySelector('.gst').getBoundingClientRect(), s = r.querySelector('.gsub').getBoundingClientRect(); return Math.abs(n.top + n.height / 2 - (p.top + p.height / 2)) < 6 && s.top >= n.bottom - 1 && n.height < 30; })));
  // 4) 振り返りの抜け防止：確認リストと確定の近くの両方に出す
  ok('未判定の先週の約束と空の振り返りは、確認リストで赤い残り項目として出る', (await pg.locator('#gr_last.blk').count()) === 1 && (await pg.locator('#gr_refl.blk').count()) === 1 && (await pg.locator('#gblk').innerText()).includes('先週の約束：未判定1件') && (await pg.locator('#gblk').innerText()).includes('教育担当者の振り返り：未記入3項目'));
  const fb = await pg.locator('#fblk').innerText();
  ok('確定の欄のすぐ上にも「確定の前に残っていること」として出る', fb.includes('確定の前に残っていること') && fb.includes('先週の約束') && fb.includes('未判定1件') && fb.includes('教育担当者の振り返り') && await pg.evaluate(() => document.querySelector('#fblk').nextElementSibling.classList.contains('foot')));
  // 1) 記入しやすさ：ボタン・行を押すと、その欄へ移って最初の空欄に入る
  await pg.locator('#hero .hact .btn').click(); await H.w(900);
  let a = await act();
  ok('次の一手のボタンで、先週の約束の未判定の○×ボタンへ移って入る', a.last && a.seg && a.inView);
  await pg.locator('#gr_refl').click(); await H.w(900);
  a = await act();
  ok('振り返りの行を押すと、振り返りの最初の空欄（今週、実際に変えた教え方）に入る', a.refl && a.b === 'wk.t22|2026-12-14.refl.chg' && a.inView);
  await pg.locator('#gr_num').click(); await H.w(900);
  a = await act();
  ok('今週の数値の行を押すと、閉じていた「数値を編集」が開き、その欄に入る', (await pg.locator('#numedp').count()) === 1 && a.numed && !!a.num && a.inView);
  // 確定の守り：振り返りが空なら確定できない
  await pg.locator('#lastsec .rr', { has: pg.locator('.rseg') }).first().locator('.rseg button', { hasText: '○ できた' }).click(); await H.w(250);
  ok('判定すると確認リストの先週の約束が完了になり、次の一手が振り返りに変わる', (await pg.locator('#gr_last .gst').innerText()) === '完了' && (await pg.locator('#htitle').innerText()).startsWith('教育担当の振り返りを書く'));
  await pg.locator('.foot [data-a="confirm"]').click(); await H.w(300);
  ok('振り返りが空のままでは確定できず、振り返りの欄へ移る', (await pg.locator('#toast').innerText()).includes('教育担当者の振り返り') && (await pg.locator('.okd').count()) === 0 && (await act()).refl);
  for (const k of ['chg', 'lack', 'next']) { await pg.locator('[data-b="wk.t22|2026-12-14.refl.' + k + '"]').click(); await pg.keyboard.type('同行の回数を週2回に増やした'); await H.blur(); }
  ok('振り返りを書くと5項目がそろい、次の一手は「確定の欄へ進む」になる', (await pg.locator('#hero .gpill').innerText()) === '確認 5/5 完了' && (await pg.locator('#hero .hact .btn').innerText()) === '確定の欄へ進む' && (await pg.locator('#fblk').count()) === 0);
  await pg.locator('.foot [data-a="confirm"]').click(); await H.w(300);
  ok('5項目がそろえば確定でき、次の一手は「確定しています」になる', (await pg.locator('.okd').count()) === 1 && (await pg.locator('#htitle').innerText()).startsWith('この週の面談は確定しています'));
  // 問題なしで完了：先週の約束に未判定があれば、件数を出して確かめる
  await H.reset();
  await H.go('#id=t22&tab=now');
  await pg.locator('[data-a="quiet"]').first().click(); await H.w(250);
  ok('未判定があるときの「問題なしで完了」は、その場で未判定の件数を出して止まる（黙って完了しない）', (await pg.locator('#qwarn').innerText()).includes('先週の約束が未判定1件あります') && (await pg.locator('#qdone').count()) === 0);
  await pg.locator('#qwarn [data-a="jump"]').click(); await H.w(900);
  ok('「先に先週の約束を判定する」で未判定の約束へ移る', (await pg.locator('#qwarn').count()) === 0 && (await act()).seg);
  await pg.locator('[data-a="quiet"]').first().click(); await H.w(250);
  await pg.locator('#qwarn [data-force]').click(); await H.w(250);
  ok('「判定せずに問題なしで完了する」を選んだときだけ完了になる', (await pg.locator('#qdone').count()) === 1 && (await pg.locator('#hero .hact .btn').innerText()) === '次の人の面談へ');
  await pg.locator('[data-a="unquiet"]').click(); await H.w(250);
  // 通常の人（折りたたみ）でも、押すと開いて入れる
  await H.go('#id=t24&tab=now');
  await pg.locator('#gr_prom').click(); await H.w(900);
  a = await act();
  ok('通常の人：今週の約束の行を押すと、新しい約束の「何を」に入る', a.b.startsWith('prom.') && a.b.endsWith('.what') && a.inView);
  ok('通常の人の完了条件は「今週の一番の課題か課題・解決策を記入で完了」', (await pg.locator('#gr_ana .gcond').innerText()) === '今週の一番の課題か課題・解決策を記入で完了');
  // URL：#id=<新人>&tab=<タブ>
  await H.go('#id=t04&tab=info');
  const nm04 = await pg.evaluate(() => window.MV.DataSource.trainee('t04').name);
  ok('#id=t04&tab=info で、その人の基本情報が開く', (await H.boxName()) === nm04 && (await pg.locator('.tabs a.on').innerText()) === '基本情報');
  await H.go('#id=t22&tab=past');
  ok('#id=t22&tab=past で、その人の過去の週が開く', (await H.boxName()) === '白石 悠' && (await pg.locator('.tabs a.on').innerText()) === '過去の週');
  await H.tab('推移');
  ok('タブを押してもURLに # が出ず、開いたタブを覚える', (await H.nav()) === 't22/trend');
  await H.go('#p/t22/info');
  ok('以前の #p/… のリンクも開け、URLから # 以降が消える', (await H.nav()) === 't22/info' && (await pg.locator('.tabs a.on').innerText()) === '基本情報');
  await pg.goto(pg.url().split('#')[0] + '#id=t04&tab=past'); await H.w(600);
  ok('URLを直接開いても、その人とタブがそのまま出る', (await H.boxName()) === nm04 && (await pg.locator('.tabs a.on').innerText()) === '過去の週');
  // 曜日つきの日付
  await H.go('#id=t22&tab=now');
  ok('週の見出しは「12/14(月) の週」', (await pg.locator('.wsw b').innerText()) === '12/14(月) の週');
  ok('入社日は「2026/11/2(月)」のように曜日つき', new RegExp('入社 \\d{4}/\\d{1,2}/\\d{1,2}\\(' + WD.slice(1, -1).split('').join('|').replace(/^/, '(?:').replace(/$/, ')') + '\\)').test(await pg.locator('.bh .meta').innerText()));
  ok('メモの日時は「12/16(水) 18:40」の形', /^\d{1,2}\/\d{1,2}\([日月火水木金土]\) \d{2}:\d{2}$/.test(await pg.locator('.cm .ci .cn .mut').first().innerText()));
  ok('面談日（期限）は木曜の「12/17(木)」の形', (await pg.locator('#hero .gdue b').innerText()) === '12/17(木)');
  // 左のカード
  if (!mobile) {
    const cards = await pg.locator('.plist .pp').evaluateAll((as) => as.map((a) => { const t = (q) => (a.querySelector(q) || {}).textContent || ''; return { lbl: t('.lbl'), dot: !!a.querySelector('.pl1 .dot'), n: t('.pn5'), s: t('.nxs'), l: t('.nxl'), due: t('.pdl'), h: a.getBoundingClientRect().height, gp: getComputedStyle(a.querySelector('.gp')).whiteSpace, gph: a.querySelector('.gp').getBoundingClientRect().height }; }));
    ok('左のカード：2行で、区分の点・区分ラベル・X/5・次にやること・期限が出る', cards.length >= 4 && cards.every((c) => c.dot && c.lbl && c.h <= 56 && /^\d\/5$/.test(c.n) && (c.s.startsWith('次：') || c.s === '確認完了') && c.l.includes('主担当') && /^(あと\d+日|今日まで|\d+日超過|完了)$/.test(c.due)));
    ok('左のカードの差（未算出を含む）は折り返さない', cards.every((c) => c.gp === 'nowrap' && c.gph < 24));
    await pg.fill('#srchq', '河村'); await H.w(200);
    const vis = await pg.locator('.plist .pp:not([hidden])').count();
    ok('上の検索で主担当（河村）の人だけに絞れる', vis >= 1 && vis < cards.length && (await pg.locator('.plist .pp:not([hidden])').evaluateAll((as) => as.every((a) => a.querySelector('.mn').textContent === '河村'))));
    await pg.fill('#srchq', ''); await H.w(200);
    ok('ログイン中の人の名前が上の帯に出る（固定の名前ではない）', (await pg.locator('.appbar .uchip b').innerText()) === '片桐');
  }
  // 禁止記号・横スクロール
  const bad = await pg.evaluate(() => { const t = document.body.innerText; return { sym: (t.match(/[＋★☆→■□▶▷※◆◇●⇒]/g) || []).join(''), hs: document.documentElement.scrollWidth > innerWidth + 1 }; });
  ok('次の一手・確認リスト・左のカードに禁止記号や「＋」がなく、横スクロールもない', !bad.sym && !bad.hs);
  await H.ctx.close();
}

/* ---------- 14) 固定の見出し・ボタン・案内文に個人名「原」がない ---------- */

/* ---------- 面談日は毎週木曜、今週の数値をカレンダーで選ぶ（ここからココ） ---------- */
async function t25(b, width) {
  const H = await open(b, width, 'T25-' + width);
  const { pg, ok } = H;
  const mobile = width < 500;
  const wt = (ms = 250) => pg.waitForTimeout(ms);
  const BAD = /[★☆→■□▶▷※⇒◆◇●＋]/;
  const txt = async (sel) => (await pg.locator(sel).first().innerText().catch(() => '')).replace(/\s+/g, ' ');
  const tc = async (sel) => (await pg.locator(sel).first().evaluate((e) => e.textContent).catch(() => '')).replace(/\s+/g, ' ');
  const st = () => pg.evaluate(() => JSON.parse(localStorage.getItem('merveille-weekly-mtg:v2')));
  const day = (k, d) => pg.locator(`[data-a="calDay"][data-kind="${k}"][data-day="${d}"]`).first();
  const tap = async (k, d) => { await day(k, d).click(); await wt(250); };
  const val = (k) => pg.locator(`#numedp input[data-num="${k}"]`).inputValue();
  const onDays = (k) => pg.locator(`.calr[data-kind="${k}"] .cdy.on`).evaluateAll((a) => a.map((e) => e.dataset.day.slice(5)).join(','));
  const note = (k) => txt(`.calr[data-kind="${k}"] .calst`);
  const setNum = async (k, v) => { const i = pg.locator(`#numedp input[data-num="${k}"]`); await i.fill(v); await i.press('Tab'); await wt(350); };
  const pre = async (k, p) => { await pg.locator(`.calr[data-kind="${k}"] [data-a="calPre"][data-p="${p}"]`).click(); await wt(300); };
  await H.reset();
  await H.go('#id=t22&tab=now');

  // 1) 面談日は毎週木曜：今週の次の一手・上の週の切り替え・左のカード
  ok(`今週の次の一手は「面談日 12/17(木)」で、あとN日・超過は木曜から数える（${await txt('#hero .gdue')}）`, (await pg.locator('#hero .gdue b').innerText()) === '12/17(木)' && (await txt('#hero .gdue')) === '面談日 12/17(木)・1日超過');
  if (!mobile) {
    ok('上の週の切り替えに「面談日 12/17(木)」が出る（週の見出しはそのまま）', (await txt('.appbar .wmtg')) === '面談日 12/17(木)' && (await txt('.wsw b')) === '12/14(月) の週');
    const dues = await pg.locator('.plist .pp .pdue').evaluateAll((a) => a.map((e) => e.textContent));
    ok(`左のカードの期限は面談日の木曜（${dues.join(' / ')}）`, dues.length >= 4 && dues.every((x) => x === '完了' || /^12\/17 (あと\d+日|今日まで|\d+日超過)$/.test(x)));
    await pg.locator('[data-a="week"][data-d="-1"]').first().click(); await wt(300);
    ok(`前の週に切り替えると面談日は12/10(木)（${await txt('.appbar .wmtg')}）`, (await txt('.appbar .wmtg')) === '面談日 12/10(木)');
    await pg.locator('[data-a="week"][data-d="1"]').first().click(); await wt(300);
  }
  ok('面談日・期限に土曜が出ていない', !(await pg.evaluate(() => [...document.querySelectorAll('.gdue,.pdue,.wmtg')].some((e) => e.textContent.includes('(土)')))));

  // 2) 数値を編集：カレンダーと数字の欄が両方ある
  await pg.locator('.numh .numed').click(); await wt();
  ok('数値を編集にカレンダー（出勤した日・契約できた日の7日分）と数字の4欄が両方ある', (await pg.locator('#calp .calr[data-kind="work"] .cdy').count()) === 7 && (await pg.locator('#calp .calr[data-kind="hit"] .cdy').count()) === 7 && (await pg.locator('#numedp .nedg[data-g="wk"] input[data-num]').count()) === 4);
  ok('カレンダーのマスに「面談」の文字は出さない', (await pg.locator('#calp .cdg', { hasText: '面談' }).count()) === 0 && !(await pg.locator('#calp').innerText()).includes('面談'));
  ok('案内文：出勤した日は最初の日と最後の日を押すとまとめて選べる・もう1回押すと1日だけ外れる', (await txt('#calp .calh')).includes('出勤した日は最初の日と最後の日を押すと、その間をまとめて選べます') && (await txt('#calp .calh')).includes('もう1回押すと1日だけ外れます'));
  ok('案内文：契約できた日は押すたびに件数が増える', (await txt('.calr[data-kind="hit"] .calcn')).includes('契約できた日は押すたびに件数が増えます（1回で1件、2回で2件）'));
  ok('日付の並びが無い以前の記録は数字のまま開き、「手入力中」と出る', (await val('wkWorked')) === '5' && (await note('work')).startsWith('手入力中（カレンダーで選び直すと上書き）') && (await onDays('work')) === '');
  await setNum('wkWorked', '');
  ok(`今週の出勤日数を空にすると確認リストの今週の数値は3/4（${await txt('#gr_num .gcnt')}）`, (await txt('#gr_num .gcnt')) === '3/4');

  // 3) ここからココ：12/14 を押して 12/18 を押す
  await tap('work', '2026-12-14');
  ok('最初の日を押すと「開始」の印が付き、最後の日を押すよう案内する（数字はまだ変わらない）', (await pg.locator('.calr[data-kind="work"] .cdy.st').getAttribute('data-day')) === '2026-12-14' && (await txt('.calr[data-kind="work"] .cdy.st')).includes('開始') && (await note('work')).startsWith('開始 12/14(月)。最後の日を押してください') && (await val('wkWorked')) === '');
  await tap('work', '2026-12-18');
  ok(`12/14(月)から12/18(金)を押すと5日が選ばれ、今週の出勤日数が5（${await onDays('work')}）`, (await val('wkWorked')) === '5' && (await onDays('work')) === '12-14,12-15,12-16,12-17,12-18' && (await pg.locator('.calr[data-kind="work"] .cdy.st').count()) === 0);
  ok(`選んだ日をまとめて表示（${await note('work')}）`, (await note('work')) === '選んだ日：12/14(月)〜12/18(金)（5日）');
  ok(`獲得日率など自動計算が5日で計算し直される（${await txt('#nauto_wk')}）`, (await txt('#nauto_wk')).includes('獲得日率 0.60') && (await txt('#nauto_wk')).includes('単独生産性 0.20'));
  ok(`確認リストの今週の数値が4/4に戻る（${await txt('#gr_num .gcnt')}）`, (await txt('#gr_num .gcnt')) === '4/4');
  ok('知らせにカレンダーで選んだ日が出る', (await txt('#toast')).includes('今週の出勤日数を5日にしました（カレンダーで12/14(月)〜12/18(金)）'));
  ok('編集履歴にカレンダーで選んだことが残る', (await tc('#numedp .hist')).includes('今週の出勤日数 未入力から5日（カレンダーで12/14(月)〜12/18(金)）'));

  // 逆の順（12/18 を押してから 12/14）
  await pre('work', 'clr');
  ok('選択を外すと出勤した日が0件になり、数字も空になる', (await onDays('work')) === '' && (await val('wkWorked')) === '' && (await note('work')) === 'まだ選んでいません');
  await tap('work', '2026-12-18'); await tap('work', '2026-12-14');
  ok('逆の順（12/18 から 12/14）でも5日が選ばれる', (await val('wkWorked')) === '5' && (await onDays('work')) === '12-14,12-15,12-16,12-17,12-18');
  // 1日だけ外す
  await tap('work', '2026-12-16');
  ok(`選んだ日をもう1回押すとその1日だけ外れて4日（${await note('work')}）`, (await val('wkWorked')) === '4' && (await onDays('work')) === '12-14,12-15,12-17,12-18' && (await note('work')) === '選んだ日：12/14(月)〜12/15(火)、12/17(木)〜12/18(金)（4日）');
  ok('獲得日率は4日で計算し直される', (await txt('#nauto_wk')).includes('獲得日率 0.75'));
  // 同じ日を2回で1日だけ選ぶ
  await tap('work', '2026-12-16'); await tap('work', '2026-12-16');
  ok('外した日を2回押すとその1日だけ戻り5日', (await val('wkWorked')) === '5' && (await onDays('work')) === '12-14,12-15,12-16,12-17,12-18');
  // 月〜金
  await pre('work', 'clr'); await pre('work', 'wd');
  ok('「月〜金」で月曜から金曜の5日がまとめて選ばれる', (await val('wkWorked')) === '5' && (await onDays('work')) === '12-14,12-15,12-16,12-17,12-18');

  // 4) 契約できた日
  await tap('hit', '2026-12-15'); await tap('hit', '2026-12-16');
  await tap('hit', '2026-12-16');
  ok('契約できた日をもう1回押すと外れずに2件になる', (await day('hit', '2026-12-16').locator('.cdn').innerText()) === '2件' && (await pg.locator('.calc input[data-hc="2026-12-16"]').inputValue()) === '2');
  const h16 = pg.locator('.calc input[data-hc="2026-12-16"]'); await h16.fill('1'); await h16.press('Tab'); await wt(350);
  ok('件数欄を1に直すと1件に戻る', (await day('hit', '2026-12-16').locator('.cdn').innerText()) === '1件');
  ok(`契約できた日を12/15から12/16で選ぶと、今週、契約できた日数が2（${await note('hit')}）`, (await val('winDays')) === '2' && (await onDays('hit')) === '12-15,12-16' && (await note('hit')) === '選んだ日：12/15(火)〜12/16(水)（2日）');
  ok('獲得日率は2日÷5日で0.40（件数欄を1件に戻すと獲得件数は日別の合計2件）', (await txt('#nauto_wk')).includes('獲得日率 0.40') && (await val('wins')) === '2');
  ok('契約できた日のカレンダーで、出勤していない日（土日）は点線になる', (await pg.locator('.calr[data-kind="hit"] .cdy.nw').count()) === 2);
  await tap('work', '2026-12-16');
  ok(`出勤した日から外した日に契約があると、やさしく知らせる（${await txt('#newarn')}）`, (await txt('#newarn')).includes('契約できた日（12/16(水)）が、出勤した日に入っていません'));
  await tap('work', '2026-12-16'); await tap('work', '2026-12-16');
  ok('出勤した日に戻すと知らせが消える', !(await txt('#newarn')).includes('出勤した日に入っていません'));

  // 5) 数字を直接入れる
  const wi = pg.locator('#numedp input[data-num="wkWorked"]');
  await wi.fill('6'); await wt(200);
  ok('数字を直接入れると、その場で「手入力中（カレンダーで選び直すと上書き）」と出る', (await note('work')) === '手入力中（カレンダーで選び直すと上書き）');
  await wi.press('Tab'); await wt(350);
  ok('直接入れた数字（6日）はそのまま保存され、カレンダーの選択は消さない', (await val('wkWorked')) === '6' && (await onDays('work')) === '12-14,12-15,12-16,12-17,12-18' && (await note('work')) === '手入力中（カレンダーで選び直すと上書き）');
  ok('直接入れた数字で獲得日率が計算し直される', (await txt('#nauto_wk')).includes('獲得日率 0.33'));
  await pre('work', 'wd');
  ok('カレンダーで選び直すと上書きされて5日に戻る', (await val('wkWorked')) === '5' && (await note('work')).startsWith('選んだ日：'));

  // 6) 保存して開き直しても残る
  const s0 = (await st()).master.metrics['t22|2026-12-14'];
  ok('選んだ日は週の数値の記録に日付で残る（workDays・hitDays）', JSON.stringify(s0.workDays) === JSON.stringify(['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18']) && JSON.stringify(s0.hitDays) === JSON.stringify(['2026-12-15', '2026-12-16']) && s0.wkWorked === 5 && s0.winDays === 2);
  await pg.reload(); await wt(400);
  if (!(await pg.locator('#numedp').count())) { await pg.locator('.numh .numed').click(); await wt(); }
  ok('開き直しても選んだ日と数字が残る', (await onDays('work')) === '12-14,12-15,12-16,12-17,12-18' && (await onDays('hit')) === '12-15,12-16' && (await val('wkWorked')) === '5' && (await val('winDays')) === '2');

  // 7) 見た目：横スクロールなし・7日が1段・文字がはみ出さない・禁止記号なし
  const lay = await pg.evaluate(() => {
    const cs = [...document.querySelectorAll('.calr[data-kind="work"] .cdy')];
    return { rows: new Set(cs.map((c) => Math.round(c.getBoundingClientRect().top))).size, clip: [...document.querySelectorAll('#calp .cdy')].filter((c) => c.scrollWidth > c.clientWidth + 1).length, minW: Math.min(...cs.map((c) => c.getBoundingClientRect().width)), inside: cs.every((c) => c.getBoundingClientRect().right <= innerWidth) };
  });
  ok(`7日分が1段に並び、マスの文字がはみ出さない（${JSON.stringify(lay)}）`, lay.rows === 1 && lay.clip === 0 && lay.inside && lay.minW >= 30);
  ok('横スクロールなし', await H.noHScroll());
  const body = await pg.locator('body').innerText();
  ok('禁止記号・「＋」・時間の表記がない', !BAD.test(body) && !/\d+\s*分|分間|所要|時間/.test(body));
  await H.ctx.close();
}

async function labels(b) {
  const ok = okf('固定ラベル');
  const src = fs.readFileSync(path.join(DIR, 'js', 'app.js'), 'utf8');
  const left = ['原の振り返り', '原の事前記入', '原の約束', '原・片桐', '主担当 原', "'原'", '原案'].filter((x) => src.includes(x));
  ok('画面のコードに「原の振り返り」「原の事前記入」「原の約束」「原・片桐」などの固定表記がない', left.length === 0); if (left.length) console.log('  ', left);
  const H = await open(b, 1280, '固定ラベル');
  const { pg } = H;
  await H.reset();
  const pages = ['#p/t04/now', '#p/t04/past', '#p/t04/trend', '#p/t04/info', '#p/t04/end', '#p/t24/now', '#targets', '#ended', '#invites'];
  const bad = [];
  for (const h of pages) {
    await H.go(h);
    await pg.evaluate(() => document.querySelectorAll('details').forEach((d) => (d.open = true)));
    const r = await pg.evaluate(() => {
      // 見出し・項目名・ボタン・案内文だけを見る（新人名・担当者名・記入者・入力内容などのデータは除く）
      const fixed = [...document.querySelectorAll('h2,h3,h4,h6,.ah,.ak,.dk,.sh > span:not(.stamp),details.acc > summary b,.asme,.inp,.empty-note,.ph span,.cm h3,.snav a,.ivs > p,.ivf label > span')];
      const txt = fixed.map((e) => { const c = e.cloneNode(true); c.querySelectorAll('.stamp,.hw,.mn').forEach((x) => x.remove()); return c.textContent; });
      document.querySelectorAll('button:not(.mfil button):not(.rchips button):not([data-a="invDel"])').forEach((e) => txt.push(e.textContent));
      document.querySelectorAll('[placeholder]:not([data-iv="name"]),[data-ph]').forEach((e) => txt.push((e.getAttribute('placeholder') || '') + (e.getAttribute('data-ph') || '')));
      return txt.filter((t) => /原(?!因)/.test(t));
    });
    if (r.length) bad.push(`${h} ${r.join(' / ')}`);
  }
  ok(`全${pages.length}画面：固定の見出し・ボタン・案内文に個人名「原」がない（原因の「原」と、データの担当者名は除く）`, bad.length === 0);
  bad.forEach((x) => console.log('  ', x));
  await H.go('#p/t04/now');
  const t = await H.text();
  ok('「教育担当者から見た課題・解決策」「教育担当者の振り返り」「教育担当の約束に入れる」「共有事項」「管理者・片桐の途中メモ」の表記', ['教育担当者から見た課題・解決策', '教育担当者の振り返り', '教育担当の約束に入れる', '共有事項', '管理者・片桐の途中メモ'].every((x) => t.includes(x)) && !/管理者の(事前記入|振り返り|約束)/.test(t));
  ok('新人の氏名とページ（5つのタブ）はそのまま', (await H.boxName()) === '土屋 莉子' && (await pg.locator('.tabs a').allInnerTexts()).join(',') === '今週の面談,過去の週,推移,基本情報,管理終了' && (await pg.locator('.bh .meta').innerText()).includes('主担当 原'));
  await H.ctx.close();
}

/* ---------- 15) 主担当が複数いるときの見分け（一覧の担当名・絞り込み・基本情報で変更） ---------- */
async function owners(b, width) {
  const H = await open(b, width, `主担当${width}`);
  const { pg, ok } = H;
  const mobile = width < 500;
  await H.reset();
  const opts = async () => (await pg.locator('.psel option').allInnerTexts()).map((x) => x.split('（')[0]);
  ok('初期データの主担当は原6名・河村2名', await pg.evaluate(() => { const ts = window.MV.DataSource.trainees(); return ts.filter((t) => t.main === '原').length === 6 && ts.filter((t) => t.main === '河村').length === 2; }));
  ok('主担当が2人以上なので、一覧の上に「全員」「原」「河村」と「重点のみ」の絞り込み', (await pg.locator('.mfil button').allInnerTexts()).join(',') === '全員,原,河村,重点のみ' && (await pg.locator('.mfil button.on').innerText()) === '全員');
  ok('絞り込みのボタンは丸いピル型ではなく角丸6pxの小さいボタン', (await pg.locator('.mfil button').evaluateAll((bs) => bs.every((x) => getComputedStyle(x).borderRadius === '6px' && x.getBoundingClientRect().height <= 36))));
  if (!mobile) {
    const lab = await pg.locator('.plist .pp').evaluateAll((as) => as.map((a) => `${a.querySelector('.nm').textContent}:${(a.querySelector('.mn') || {}).textContent || ''}`));
    ok('一覧の各行に主担当名が小さく出る（森 千夏・佐伯 陽は河村）', lab.length === 8 && lab.includes('森 千夏:河村') && lab.includes('佐伯 陽:河村') && lab.includes('藤井 蓮:原'));
  } else ok('スマホの人を選ぶ切り替えにも主担当名が出る', (await pg.locator('.psel option', { hasText: '森 千夏' }).innerText()).includes('河村'));
  await H.click('.mfil button', '河村');
  const names = mobile ? await opts() : await pg.locator('.plist .pp .nm').allInnerTexts();
  ok('「河村」で絞り込むと、河村の担当（森 千夏・佐伯 陽）だけになり、その人の箱に移る', names.join(',') === '森 千夏,佐伯 陽' && (await H.boxName()) === '森 千夏');
  ok('絞り込み中の進み具合と次の人へも、担当の人だけ', (await pg.locator('#progtxt').innerText()) === '面談 1人中1人目');
  await H.click('.tnav .btn:not(.sec)');
  ok('次の人へで佐伯 陽（河村の担当）', (await H.boxName()) === '佐伯 陽');
  await H.click('.mfil button', '全員');
  ok('「全員」で8名に戻る', (mobile ? await opts() : await pg.locator('.plist .pp').allInnerTexts()).length === 8);
  // 基本情報で主担当を変える
  await H.go('#p/t24/info');
  const mi = pg.locator('select[aria-label="主担当"]');
  ok('基本情報の主担当は共通の選択肢から選ぶ欄で、原・河村・片桐が出る', (await mi.inputValue()) === '原' && (await mi.locator('option').allInnerTexts()).join(',') === '未設定,原,河村,片桐');
  await mi.selectOption('河村'); await H.w(300);
  ok('主担当を河村にすると、見出しの「主担当」がすぐ変わる', (await pg.locator('.bh .meta').innerText()).includes('主担当 河村'));
  await H.click('.mfil button', '河村');
  ok('絞り込みにもすぐ反映（河村の担当が3名）', (mobile ? await opts() : await pg.locator('.plist .pp .nm').allInnerTexts()).length === 3);
  await H.click('.mfil button', '全員');
  await H.go('#p/t24/info');
  await pg.locator('.osel [data-a="optOpen"][data-k="main"]').click(); await H.w(200);
  await pg.locator('.oped[data-k="main"] .opin').fill('佐藤'); await pg.locator('.oped[data-k="main"] [data-a="optAdd"]').click(); await H.w(300);
  await pg.locator('select[aria-label="主担当"]').selectOption('佐藤'); await H.w(300);
  ok('選択肢を編集で佐藤を追加して選ぶと、絞り込みに加わる', (await pg.locator('.mfil button').allInnerTexts()).join(',') === '全員,原,河村,佐藤,重点のみ' && (await pg.locator('.bh .meta').innerText()).includes('主担当 佐藤'));
  await pg.reload(); await H.w(300);
  ok('主担当の変更は保存され、変更の記録に「誰が変えたか」も残る（片桐が主担当を佐藤に変更）', (await pg.locator('.bh .meta').innerText()).includes('主担当 佐藤') && (await pg.locator('.log li').first().innerText()).includes('片桐が主担当を佐藤に変更') && /\d{1,2}\/\d{1,2}\([日月火水木金土]\) \d{2}:\d{2}/.test(await pg.locator('.log li span').first().innerText()));
  // 約束の「誰が」：本人・主担当（名前）・片桐
  await H.go('#p/t04/now');
  const who = await pg.locator('#promsec .pr').first().locator('select[aria-label="誰が"] option').allInnerTexts();
  ok('約束の「誰が」は 本人・主担当（原）・片桐から選ぶ（固定の「主担当 原」ではない）', who.join(',') === '本人,主担当（原）,片桐');
  if (!mobile) {
    // PC：左サイドバーは画面の高さに固定し、縦に長いページでも左下が見える
    await pg.setViewportSize({ width: 1280, height: 720 }); await H.w(200);
    await pg.evaluate(() => window.scrollTo(0, document.body.scrollHeight)); await H.w(200);
    const r = await pg.evaluate(() => {
      const vis = (q) => { const e = document.querySelector(q); if (!e) return false; const b = e.getBoundingClientRect(); return b.height > 0 && b.top >= 0 && b.bottom <= window.innerHeight + 1; };
      const pl = document.querySelector('.plist');
      return {
        long: document.documentElement.scrollHeight > window.innerHeight * 2, y: window.scrollY,
        all: ['.snav a[href="#targets"]', '.snav a[href="#ended"]', '.snav a[href="#invites"]', '#syncst', '.acct .me', '.acct .lo'].every(vis),
        em: (() => { const f = document.querySelector('.sfoot').getBoundingClientRect(); return f.height <= 34 && !!document.querySelector('.acct .me').title; })(),
        list: getComputedStyle(pl).overflowY === 'auto' && pl.scrollHeight > pl.clientHeight,
        sticky: getComputedStyle(document.querySelector('.side')).position === 'sticky',
      };
    });
    ok('PC：縦に長いページを下まで送っても、月間目標と基準・管理終了・招待メンバー・保存済み・氏名・ログアウトが画面内に見える', r.long && r.y > 500 && r.all && r.sticky);
    ok('PC：人物リストだけがサイドバーの中で送れる', r.list);
    ok('PC：下の欄は1行。メールアドレスは氏名に重ねると出る', r.em);
    await H.click('.snav a', '招待メンバー');
    ok('PC：ページを送った状態からでも左下のメニューを押せる', (await pg.locator('#invites h1').count()) === 1);
  }
  await H.ctx.close();
}

/* ---------- 16) 記入者と日時、編集履歴（再編集ごとに残る） ---------- */
async function history(b, width) {
  const H = await open(b, width, `編集履歴${width}`);
  const { pg, ok } = H;
  await H.reset();
  await H.go('#p/t04/now');
  const TS = /^記入：(\S+) (\d{1,2}\/\d{1,2}\([日月火水木金土]\) \d{2}:\d{2})$/;
  const stamp = (q) => pg.locator(q).first().innerText();
  await pg.evaluate(() => document.querySelectorAll('details.oldmtg').forEach((d) => (d.open = true))); await H.w();
  ok('初期データにも記入者と日時（事前記入は主担当の原、MTGメモは片桐）', TS.test(await stamp('.pre .ah .stamp')) && (await stamp('.pre .ah .stamp')).startsWith('記入：原 ') && (await stamp('.oldmtg .ah .stamp')).startsWith('記入：片桐 ') && (await stamp('#reflsec .stamp')).startsWith('記入：原 '));
  const hp = () => pg.locator('.pre .hist summary').innerText();
  ok('薄い「編集履歴（5件）」がある（初めは閉じている）', (await hp()) === '編集履歴（5件）' && (await pg.locator('.pre .hist[open]').count()) === 0);
  const gap = pg.locator('[data-b="wk.t04|2026-12-14.pre.gap"]');
  const v0 = await gap.innerText();
  await H.typeCe(gap, '（1回目の書き直し）'); await H.blur();
  ok('書き直して欄を離れると、記入者がログイン中の片桐と今の日時に変わる', TS.test(await stamp('.pre .ah .stamp')) && (await stamp('.pre .ah .stamp')).startsWith('記入：片桐 '));
  ok('編集履歴が1件増える（6件）', (await hp()) === '編集履歴（6件）');
  await H.typeCe(gap, '（2回目）'); await H.blur();
  await pg.locator('.pre .hist summary').click(); await H.w();
  const items = await pg.locator('.pre .hist li').allInnerTexts();
  const gapItems = items.filter((x) => x.includes('何が起きていて、何ができていないか（事実）'));
  ok('もう一度書き直すと7件になり、前の内容も消えずに時系列で残る', (await hp()) === '編集履歴（7件）' && gapItems.length === 3 && gapItems[0].includes(v0) && gapItems[1].includes('（1回目の書き直し）') && !gapItems[1].includes('（2回目）') && gapItems[2].includes('（2回目）'));
  ok('履歴の各行に記入者・日付と時刻・項目・内容', /片桐\s+\d{1,2}\/\d{1,2}\([日月火水木金土]\) \d{2}:\d{2}\s+何が起きていて、何ができていないか（事実）/.test(gapItems[2]));
  await H.typeCe(gap, ''); await H.blur();
  ok('内容を変えずに欄を出入りしても履歴は増えない', (await hp()) === '編集履歴（7件）');
  // MTGメモ・管理者の振り返り
  ok('MTGメモの初期の履歴は1件', (await pg.locator('.oldmtg .hist summary').innerText()) === '編集履歴（1件）');
  await H.typeCe(pg.locator('[data-b="wk.t04|2026-12-14.mtgMemo"]'), '（追記）'); await H.blur();
  ok('MTGメモも記入者がログイン中の人に変わり、履歴が増える（1件から2件）', (await stamp('.oldmtg .ah .stamp')).startsWith('記入：片桐 ') && TS.test(await stamp('.oldmtg .ah .stamp')) && (await pg.locator('.oldmtg .hist summary').innerText()) === '編集履歴（2件）');
  await pg.locator('.oldmtg .hist summary').click(); await H.w();
  const mItems = await pg.locator('.oldmtg .hist li').allInnerTexts();
  ok('MTGメモの履歴：項目名は「MTGメモ」、前の内容も残る', mItems.length === 2 && mItems.every((x) => x.includes('MTGメモ')) && !mItems[0].includes('（追記）') && mItems[1].includes('（追記）'));
  await H.typeCe(pg.locator('[data-b="wk.t04|2026-12-14.refl.lack"]'), '（追記）'); await H.blur();
  ok('管理者の振り返りも記入者と履歴が変わる', (await stamp('#reflsec .stamp')).startsWith('記入：片桐 ') && (await pg.locator('#reflsec .hist summary').innerText()) === '編集履歴（4件）');
  // 今週の約束
  const pr = pg.locator('#promsec .pr').first();
  ok('今週の約束にも記入者と日時、編集履歴（1件）', (await pr.locator('.stamp').innerText()).startsWith('記入：原 ') && (await pr.locator('.hist summary').innerText()) === '編集履歴（1件）');
  const what0 = await pr.locator('[aria-label="何を"]').innerText();
  await H.typeCe(pr.locator('[aria-label="何を"]'), '（言い方を変更）'); await H.blur();
  await pr.locator('select[aria-label="誰が"]').selectOption('u1'); await H.w(250);
  const pr2 = pg.locator('#promsec .pr').first();
  await pr2.locator('.hist summary').click(); await H.w();
  const pl = await pr2.locator('.hist li').allInnerTexts();
  ok('約束を書き直す・「誰が」を変えるたびに履歴が増え、前の文も残る（変える前の「本人」は最初に書いた原の記入として残る）', (await pr2.locator('.hist summary').innerText()) === '編集履歴（4件）' && pl[0].includes(what0) && pl[1].includes('（言い方を変更）') && /^原\s.*誰が\s+本人$/s.test(pl[2]) && /^片桐\s.*誰が\s+片桐$/s.test(pl[3]) && (await pr2.locator('.stamp').innerText()).startsWith('記入：片桐 '));
  // 再読み込み・保存の中身
  await pg.reload(); await H.w(300);
  const st = await pg.evaluate(() => JSON.parse(localStorage.getItem('merveille-weekly-mtg:v2')));
  const w = st.wk['t04|2026-12-14'];
  ok('記入者・日時・履歴は保存され、再読み込みしても残る', (await hp()) === '編集履歴（7件）' && w.meta.pre.name === '片桐' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(w.meta.pre.ts) && w.log.filter((e) => e.g === 'pre' && e.f === 'gap').length === 3 && w.log.every((e) => e.name && e.text != null));
  ok('履歴は開いたまま見返せる（開閉の状態も残る）', (await pg.locator('.pre .hist[open]').count()) === 1);
  // 過去の週でも記入者と履歴を見返せる
  await H.tab('過去の週');
  ok('過去の週でも記入者と編集履歴を読める', (await pg.locator('.wd .pre .stamp').innerText()).startsWith('記入：原 ') && (await pg.locator('.wd .pre .hist summary').innerText()).startsWith('編集履歴'));
  ok('編集日時（12/14 08:50 など）は時間表記の禁止に当たらない（「分」「時間」の言葉は使わない）', !/\d+\s*分|分間|所要|時間/.test(await H.text()));
  await H.ctx.close();
}

/* ---------- 18) 本質が書ける週報：新しい見出し・プレースホルダー、共有事項（記入・保存・記入者・編集履歴・過去の週） ---------- */
async function shareNote(b, width) {
  const H = await open(b, width, `共有事項${width}`);
  const { pg, ok } = H;
  await H.reset();
  await H.go('#p/t04/now');
  const ph = (q) => pg.locator(q).first().getAttribute('data-ph');
  const B = 'wk.t04|2026-12-14';
  // 見出しとプレースホルダー（一般論では埋まらない文言）
  ok('今週の一番の課題：見出しとプレースホルダー', (await pg.locator('#anasec .ik').innerText()) === '今週の一番の課題' && (await ph(`[data-b="${B}.issue"]`)) === '「頑張る」「強化する」など抽象表現はNG。例：初回接触からヒアリングに入れず3分で断られている');
  const PRE = {
    gap: '感想や評価ではなく見た事実を書く。例：商談12件中9件が冒頭2分で断られ、ヒアリングに入れていない',
    cause: '「意識が低い」「慣れ不足」はNG。詰まっている根本原因を書く。例：相手の困りごとを聞く前に商品説明から入っている',
    evid: '推測だけで書かない。確認した数字・同行・録音で見た場面を書く。未確認ならいつ何で確認するかを書く',
    plan: '「ロープレ強化」など抽象案はNG。例：火・木の朝礼後10分で冒頭トーク3パターンを録音確認し、木曜の同行2件で実践させる',
    expect: '来週のMTGで○×判定できる状態で書く。例：商談の半数以上でヒアリング3項目を聞き切れ、獲得が週4件に戻る',
  };
  let pm = true;
  for (const [k, v] of Object.entries(PRE)) if ((await ph(`[data-b="${B}.pre.${k}"]`)) !== v) { pm = false; console.log('  ', k); }
  ok('教育担当者から見た課題・解決策の5項目のプレースホルダー（事実・原因・根拠・解決策・合格ライン）', pm);
  ok('MTGメモのプレースホルダー', (await ph(`[data-b="${B}.mtgMemo"]`)) === '会話の中で出た「いいね」や気づき、方針の補足などを片桐・教育担当者のどちらでも自由に書き残す');
  ok('以前の見出し（片桐の指摘・課題の捉え方のズレ・抜けている視点・本質）は画面に出ない', await pg.evaluate(() => !['片桐の指摘', '課題の捉え方のズレ', '抜けている視点・本質'].some((x) => document.body.innerHTML.includes(x))));
  ok('以前の見出しはソースにも残っていない', ['index.html', 'js/app.js', 'js/seed.js', 'README.md'].every((f) => !['片桐の指摘', '課題の捉え方のズレ', '抜けている視点・本質'].some((x) => require('fs').readFileSync(require('path').join(__dirname, '..', f), 'utf8').includes(x))));
  ok('教育担当者の振り返りのプレースホルダー', (await ph(`[data-b="${B}.refl.chg"]`)) === '「丁寧に教えた」はNG。同行の仕方・声かけ・確認頻度など変えた事実を書く' && (await ph(`[data-b="${B}.refl.lack"]`)) === '新人のせいにせず、自分の確認不足・教え方の甘さを事実で書く' && (await ph(`[data-b="${B}.refl.next"]`)) === '来週必ず実行する自分の行動を1つ書く（下のボタンで約束に入れられる）');
  ok('今週の約束のプレースホルダー（何を・完了条件・判断基準）', (await ph('#promsec [aria-label="何を"]')) === '抽象目標はNG。誰が見てもやったか分かる具体行動を書く' && (await ph('#promsec [aria-label="完了条件"]')) === '「頑張る」ではなく、○×で判定できる完了ラインを書く' && (await ph('#promsec [aria-label="判断基準"]')) === 'どの数字・行動が変われば効果ありとするか');
  // 共有事項：配置・初期データ・記入者・編集履歴
  const sec = pg.locator('#sharesec');
  ok('課題・解決策と教育担当者の振り返りが並び、そのあとに今週の約束、共有事項が続く', await pg.evaluate(() => { const a = document.querySelector('#anasec'), s = document.querySelector('#sharesec'), p = document.querySelector('#reflsec'); return a.nextElementSibling === p && a.parentElement.nextElementSibling.id === 'promsec' && s.previousElementSibling.id === 'promsec'; }));
  ok('共有事項の見出し・説明・プレースホルダー', (await sec.locator('h3').innerText()) === '共有事項' && (await sec.locator('.sh .mut').innerText()) === '数字に出ない姿勢・行動・ちょっとした引っかかり（遅刻・指示不履行・報連相など）' && (await ph(`[data-b="${B}.share"]`)) === '遅刻が多い、伝えてもやらない、報連相が抜けるなど、事実ベースで残す。例：水曜の朝礼に8分遅刻／前回指摘した商談メモの修正が2件未反映');
  const sv = pg.locator(`[data-b="${B}.share"]`);
  const v0 = await sv.innerText();
  ok('試作データの共有事項（土屋 莉子）と記入者・日時（記入：原 12/16(水) 09:20）、編集履歴（1件）', v0.startsWith('水曜の朝礼に8分遅刻。') && (await sec.locator('.stamp').innerText()) === '記入：原 12/16(水) 09:20' && (await sec.locator('.hist summary').innerText()) === '編集履歴（1件）');
  await H.typeCe(sv, '（面談で確認済み）'); await H.blur();
  ok('書き直して欄を離れると、記入者がログイン中の片桐と今の日時に変わり、履歴が2件になる', /^記入：片桐 \d{1,2}\/\d{1,2}\([日月火水木金土]\) \d{2}:\d{2}$/.test(await sec.locator('.stamp').innerText()) && (await sec.locator('.hist summary').innerText()) === '編集履歴（2件）');
  await H.typeCe(sv, '（2回目）'); await H.blur();
  await sec.locator('.hist summary').click(); await H.w();
  const li = await sec.locator('.hist li').allInnerTexts();
  ok('もう一度書き直すと3件になり、前の内容も消えずに時系列で残る（項目は「共有事項」）', li.length === 3 && /^原\s+12\/16\(水\) 09:20\s+共有事項\s+水曜の朝礼に8分遅刻。/.test(li[0]) && li[1].includes('（面談で確認済み）') && !li[1].includes('（2回目）') && /^片桐\s+\d{1,2}\/\d{1,2}\([日月火水木金土]\) \d{2}:\d{2}\s+共有事項/.test(li[2]) && li[2].includes('（2回目）'));
  await pg.reload(); await H.w(300);
  const st = await pg.evaluate(() => JSON.parse(localStorage.getItem('merveille-weekly-mtg:v2')));
  const r = st.wk['t04|2026-12-14'];
  ok('共有事項は wk.<tid>|<w>.share（文字列）に入り、meta.share と log（g: share）が残る（再読み込み後も）', typeof r.share === 'string' && r.share.includes('（2回目）') && r.share.includes('（面談で確認済み）') && r.meta.share.name === '片桐' && r.log.filter((e) => e.g === 'share').length === 3 && (await pg.locator('#sharesec .hist summary').innerText()) === '編集履歴（3件）');
  // 通常の人（折りたたみ）：共有事項の有無が分かり、開いて書ける
  await H.go('#p/t24/now');
  const acc = pg.locator('#sharesec');
  ok('通常の人にも共有事項があり、任意と出る', (await acc.count()) === 1 && (await acc.locator('h3 .opt').count()) === 1);
  await H.typeCe(acc.locator('[data-b="wk.t24|2026-12-14.share"]'), '月曜の日報提出が2週続けて翌日になった'); await H.blur();
  await pg.reload(); await H.w(300);
  ok('書いた共有事項は再読み込み後も残る', (await pg.locator('#sharesec').innerText()).includes('月曜の日報提出が2週続けて翌日になった'));
  // 問題なし（報告なし）で完了した週でも、共有事項は確かめて書ける
  await H.go('#p/t22/now');
  await H.click('[data-a="quiet"]'); await H.w(150); if (await pg.locator('#qwarn').count()) { await H.click('#qwarn [data-force]'); await H.w(150); }
  ok('問題なしで完了した週でも共有事項は見えて書ける', (await pg.locator('#qdone').count()) === 1 && (await pg.locator('#sharesec [contenteditable]').count()) === 1 && (await pg.locator('#sharesec').innerText()).includes('火曜に同行の集合場所を伝えたが'));
  // 過去の週：記入がある週は読み取り専用で、記入者・日時・編集履歴も見られる
  await H.go('#p/t04/now');
  await H.click('.wsw .ib[data-d="-1"]');
  await H.typeCe(pg.locator('[data-b="wk.t04|2026-12-07.share"]'), '報連相：先週の同行日程の変更を当日まで伝えていなかった'); await H.blur();
  await H.click('.wsw .ib[data-d="1"]');
  await H.tab('過去の週');
  await H.click('.wl .wi', '12/7の週');
  const ps = pg.locator('.wd #sharesec');
  ok('過去の週：共有事項が記入された週は読み取り専用で出て、記入者・日時と編集履歴も見られる', (await ps.locator('.share.ro').innerText()) === '報連相：先週の同行日程の変更を当日まで伝えていなかった' && (await ps.locator('[contenteditable]').count()) === 0 && (await ps.locator('.stamp').innerText()).startsWith('記入：片桐 ') && (await ps.locator('.hist summary').innerText()) === '編集履歴（1件）');
  await H.click('.wl .wi', '11/30の週');
  ok('過去の週：共有事項がない週は出さない', (await pg.locator('.wd #sharesec').count()) === 0);
  await H.ctx.close();
}

/* ---------- 17) 実運用の仕上げ：人を追加、問題なし（報告なし）で完了、来週の重点、空から始める ---------- */
/** 画面の禁止事項（「＋」ボタン・禁止記号・絵文字・時間表記・件数の小数）。見つかったら内容を返す */
const BADSCAN = () => {
  const txt = (document.body.innerText + ' ' + [...document.querySelectorAll('[placeholder],[data-ph],[title],[aria-label]')].map((e) => (e.getAttribute('placeholder') || '') + (e.getAttribute('data-ph') || '') + (e.getAttribute('title') || '') + (e.getAttribute('aria-label') || '')).join(' ')).replace(/冒頭\d+分|朝礼後\d+分|\d+分で断られ|\d+分遅刻/g, '').replace(/○×/g, '');
  const r = {
    plus: [...document.querySelectorAll('button,a')].filter((e) => /[+＋](?![\d.])/.test(e.textContent)).length,
    sym: (txt.match(/[★☆→■□▶▷※◆◇●]/g) || []).join(''),
    emoji: /\p{Extended_Pictographic}/u.test(txt),
    time: (txt.match(/\d+\s*分|分間|所要|時間/g) || []).join(','),
    dec: (txt.match(/\d\.\d+\s*件|[+\-−±]\d+\.\d/g) || []).join(','),
    hs: document.documentElement.scrollWidth > window.innerWidth + 1,
  };
  return r.plus || r.sym || r.emoji || r.time || r.dec || r.hs ? JSON.stringify(r) : '';
};
async function ops(b, width) {
  const H = await open(b, width, `実運用${width}`);
  const { pg, ok } = H;
  const mobile = width < 500;
  await H.reset();
  const st = () => pg.evaluate(() => JSON.parse(localStorage.getItem('merveille-weekly-mtg:v2')));
  const names = async () => (mobile ? (await pg.locator('.psel option:not([value=""])').allInnerTexts()).map((x) => x.split('（')[0]) : await pg.locator('.plist .pp .nm').allInnerTexts());
  const bads = [];
  const scan = async (h) => { await pg.evaluate(() => document.querySelectorAll('details').forEach((d) => (d.open = true))); const r = await pg.evaluate(BADSCAN); if (r) bads.push(`${h} ${r}`); };
  const TSR = '\\d{1,2}\\/\\d{1,2}\\([日月火水木金土]\\) \\d{2}:\\d{2}';
  const stHist = () => pg.locator('.now .gtop > .hw .hist');

  // 1) 新人を1人ずつ追加
  const addBtn = pg.locator('.side [data-a="addT"]');
  ok('左の一覧に「人を追加」ボタン（文字だけで「＋」は使わない）', (await addBtn.innerText()) === '人を追加' && (await addBtn.isVisible()));
  await addBtn.click(); await H.w();
  const f = pg.locator('.modal form.af');
  const labs = (await f.locator('label > span:first-child, .afl > .afk').allInnerTexts()).map((x) => x.replace('必須', '').trim());
  ok('押すと登録フォームが開く（氏名・所属の箱・区分ラベル・入社日・主担当。12月の月間目標の欄はない）', (await f.locator('h2').innerText()) === '人を追加' && labs.join(',') === '氏名,所属の箱（課・部署）,区分ラベル,入社日,主担当' && (await f.locator('[name="tg"]').count()) === 0 && !(await f.innerText()).includes('12月の月間目標'));
  ok('月間目標はMV日報から入る旨の案内が1つだけ出る', (await f.locator('.aftg').innerText()) === '月間目標はMV日報の計画から自動で入ります（登録後に数値を編集や基本情報から変更できます）');
  ok('入社日はカレンダーで年月日を選ぶ欄（type=date）', (await f.locator('[name="join"]').getAttribute('type')) === 'date');
  ok('主担当の初期値はログイン中の管理者（片桐）で、共通の選択肢に原・河村が出る', (await f.locator('[name="main"]').inputValue()) === '片桐' && (await f.locator('[name="main"] option').allInnerTexts()).join(',').startsWith('未設定,原,河村'));
  ok('区分ラベルの選択肢は未設定・インハウス・協力店・協力会社で、箱の選択肢には混ざらない', (await f.locator('[name="label"] option').allInnerTexts()).join(',') === '未設定,インハウス,協力店,協力会社' && !(await f.locator('[name="dept"] option').allInnerTexts()).some((x) => ['インハウス', '協力店', '協力会社'].includes(x)));
  await scan('人を追加のフォーム');
  await f.locator('button[type="submit"]').click(); await H.w();
  ok('氏名が空なら追加しない（「氏名を入れてください」）', (await f.locator('.merr').innerText()) === '氏名を入れてください' && (await pg.locator('.modal').count()) === 1);
  await f.locator('[name="name"]').fill('試験 太郎');
  // 所属の箱に新人Iを追加して選ぶ（フォームの中の「箱を管理」）
  ok('所属の箱の横は「箱を管理」、区分ラベルの横は「選択肢を編集」', (await f.locator('[data-m="opt"]').allInnerTexts()).join() === '箱を管理,選択肢を編集,選択肢を編集');
  await f.locator('[data-m="opt"][data-k="dept"]').click(); await H.w(150);
  await f.locator('.afed[data-k="dept"] .opin').fill('新人I'); await f.locator('.afed[data-k="dept"] [data-a="optAdd"]').click(); await H.w(400);
  ok('フォームの中で箱を追加すると、そのまま選ばれる', (await f.locator('[name="dept"]').inputValue()) === '新人I' && (await st()).master.opts.dept.includes('新人I'));
  await f.locator('[name="label"]').selectOption('協力店');
  await f.locator('[name="join"]').fill('2026-12-01');
  await f.locator('[name="main"]').selectOption('河村');
  await f.locator('button[type="submit"]').click(); await H.w(450);
  const s1 = await st(), nid = Object.keys(s1.master.added)[0], nt = s1.master.added[nid] || {};
  ok('追加するとフォームが閉じ、その人の箱の「今週の面談」がそのまま開く', (await pg.locator('.modal').count()) === 0 && (await H.boxName()) === '試験 太郎' && (await H.nav()) === `${nid}/now` && (await pg.locator('.tabs a.on').innerText()) === '今週の面談');
  ok('区分ラベル・所属の箱・入社日（年月日）・主担当が見出しに出て、月間目標は未入力のまま', (await pg.locator('.bh .meta').innerText()).replace(/\s+/g, ' ') === '協力店新人I 入社 2026/12/1(火) 主担当 河村' && !(await H.text()).includes('目標 15件'));
  ok('左の一覧に現れる（9名になる）', (await names()).includes('試験 太郎') && (await names()).length === 9);
  ok('すぐ保存される（氏名・箱・区分ラベル・入社日・主担当。月間目標は入れず、MV日報の即時取得を依頼する）', nt.name === '試験 太郎' && nt.dept === '新人I' && nt.label === '協力店' && nt.join === '2026-12-01' && nt.main === '河村' && s1.master.targets[`${nid}|2026-12`] == null && s1.master.mvQueue.length === 1 && s1.master.mvQueue[0].tid === nid && /^\d{4}-\d{2}-\d{2}T/.test(s1.master.mvQueue[0].at));
  ok('取り込みを待っていることが見出しに出る', (await pg.locator('.mvpl').innerText()) === 'MV日報から取得待ち');
  await H.tab('基本情報');
  ok('基本情報の月間目標は空で、変更の記録「片桐が新人として登録」', (await pg.locator(`[data-b="master.targets.${nid}|2026-12"]`).inputValue()) === '' && (await pg.locator('.log').innerText()).includes('片桐が新人として登録'));
  // 月間目標を空にした人は全員共通の月間目標を使う
  await H.go('#targets');
  const cg = pg.locator('[data-b="master.tgdef.2026-12"]'); await cg.fill('9'); await cg.press('Enter'); await H.w(250);
  await addBtn.click(); await H.w();
  await pg.locator('.modal [name="name"]').fill('試験 花子'); await pg.locator('.modal button[type="submit"]').click(); await H.w(450);
  const nid2 = Object.keys((await st()).master.added).find((k) => k !== nid);
  ok('氏名だけで追加でき、月間目標が空の間は全員共通の9件を使う', (await H.boxName()) === '試験 花子' && (await H.text()).includes('目標 9件') && (await st()).master.mvQueue.length === 2);
  await H.tab('基本情報');
  const tg2 = pg.locator(`[data-b="master.targets.${nid2}|2026-12"]`); await tg2.fill(''); await tg2.press('Enter'); await H.w(300);
  ok('基本情報で月間目標を空にすると「全員共通の月間目標（9件）を使っています」と出る', (await H.text()).includes('全員共通の月間目標（9件）を使っています') && (await pg.locator('.bh .meta').innerText()).includes('主担当 片桐'));
  await pg.reload(); await H.w(300);
  ok('追加した新人は再読み込みしても残る', (await names()).filter((n) => n.startsWith('試験 ')).length === 2);

  // 2) 今週は問題なし（報告なし）で完了
  await H.go(`#p/${nid2}/now`);
  ok('今週の面談の上に「今週は問題なし（報告なし）で完了」ボタン', (await pg.locator('[data-a="quiet"]').innerText()) === '今週は問題なし（報告なし）で完了');
  await H.click('[data-a="quiet"]'); await H.w(150); if (await pg.locator('#qwarn').count()) { await H.click('#qwarn [data-force]'); await H.w(150); }
  ok('未入力のままワンクリックで完了し、上部に「今週は問題なし・報告なし（片桐 M/D HH:MM）」', new RegExp(`^今週は問題なし・報告なし（片桐 ${TSR}）$`).test((await pg.locator('#qdone p').innerText()).trim()));
  await H.go('#p/t04/now');
  const w0 = (await st()).wk['t04|2026-12-14'];
  await H.click('[data-a="quiet"]'); await H.w(300); if (await pg.locator('#qwarn').count()) { await H.click('#qwarn [data-force]'); await H.w(300); }
  const w1 = (await st()).wk['t04|2026-12-14'];
  ok('記入のある人でも完了でき、先週の振り返り・管理者の事前記入などは消さずに残す（画面では閉じる）', JSON.stringify(w1.pre) === JSON.stringify(w0.pre) && w1.mtgMemo === w0.mtgMemo && JSON.stringify(w1.refl) === JSON.stringify(w0.refl) && w1.quiet.name === '片桐' && (await pg.locator('#anasec, #promsec, #lastsec').count()) === 0 && (await pg.locator('.qnote').innerText()).includes('項目）は残っています'));
  ok('完了した週は「確定する」「問題なしで完了」のボタンを出さず、メモは書ける', (await pg.locator('[data-a="confirm"], [data-a="quiet"]').count()) === 0 && (await pg.locator('#memo textarea').count()) === 1);
  ok('左の一覧でも今週済んだことが分かる（問題なし）', mobile ? (await pg.locator('.psel option', { hasText: '土屋 莉子' }).innerText()).includes('問題なし') : (await pg.locator('.pp', { hasText: '土屋 莉子' }).locator('.fk').innerText()) === '問題なし');
  await stHist().locator('summary').click(); await H.w();
  const q1 = await stHist().locator('li').allInnerTexts();
  ok('編集履歴に「問題なし（報告なし）で完了」と記入者・日時が残る', (await stHist().locator('summary').innerText()) === '編集履歴（1件）' && new RegExp(`^片桐\\s+${TSR}\\s+今週の状態\\s+問題なし（報告なし）で完了$`).test(q1[0].trim()));
  await scan('問題なしで完了した週');
  await pg.reload(); await H.w(300);
  ok('再読み込みしても完了のまま', (await pg.locator('#qdone').count()) === 1);
  await H.click('#qdone [data-a="unquiet"]'); await H.w(200);
  ok('「取り消して編集する」で通常の編集に戻り、前に書いた内容もそのまま出る', (await pg.locator('#qdone').count()) === 0 && (await pg.locator('#anasec').count()) === 1 && (await pg.locator('[data-b="wk.t04|2026-12-14.pre.gap"]').innerText()) === w0.pre.gap && (await pg.locator('[data-a="quiet"]').count()) === 1);
  await pg.evaluate(() => document.querySelectorAll('.now .gtop > .hw details').forEach((d) => (d.open = true)));
  const q2 = await stHist().locator('li').allInnerTexts();
  ok('取り消しも編集履歴に残る（2件・前の完了も消えない）', (await stHist().locator('summary').innerText()) === '編集履歴（2件）' && q2[0].includes('で完了') && q2[1].includes('完了を取り消した'));
  ok('取り消すと、左の一覧の「問題なし」も消える', mobile ? !(await pg.locator('.psel option', { hasText: '土屋 莉子' }).innerText()).includes('問題なし') : (await pg.locator('.pp', { hasText: '土屋 莉子' }).locator('.fk').count()) === 0);

  // 3) 来週の重点
  await H.go('#p/t24/now'); // 岡 美月：通常の区分の人
  const nb = pg.locator('.nxb');
  ok('今週の面談の上に「来週の重点にする」（オフ）', (await nb.innerText()) === '来週の重点にする' && (await nb.getAttribute('aria-pressed')) === 'false');
  await nb.click(); await H.w(300);
  ok('押すと「来週の重点」（オン）になり、記入者と日時が出る', (await nb.innerText()) === '来週の重点' && (await nb.getAttribute('aria-pressed')) === 'true' && new RegExp(`^片桐 ${TSR}$`).test(await pg.locator('.wsl .stamp').innerText()));
  if (!mobile) ok('左の一覧の一番上に「来週の重点 1名」として出て、目印が付く', (await pg.locator('.plist h6').first().innerText()).replace(/\s/g, '') === '来週の重点1名' && (await pg.locator('.plist .pp .nm').first().innerText()) === '岡 美月' && (await pg.locator('.plist .pp').first().getAttribute('class')).includes('nx'));
  else ok('スマホの人を選ぶにも「来週の重点」のまとまりが一番上', (await pg.locator('.psel optgroup').first().getAttribute('label')) === '来週の重点 1名' && (await pg.locator('.psel option').first().innerText()).startsWith('岡 美月（来週の重点'));
  ok('進み具合でも面談する人に数える', (await pg.locator('#progtxt').innerText()).startsWith('面談 '));
  await H.click('.mfil button', '重点のみ');
  ok('「重点のみ」で来週の重点の人だけになる', (await names()).join(',') === '岡 美月' && (await pg.locator('.mfil button.on').innerText()) === '重点のみ');
  const s3 = await st();
  ok('オンは共有データに保存され、記入者と日時と履歴が残る', s3.master.nx.t24 && s3.master.nx.t24.name === '片桐' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(s3.master.nx.t24.ts) && s3.wk['t24|2026-12-14'].log.some((e) => e.g === 'st' && e.f === 'nx' && e.text === '来週の重点にした'));
  await H.click('.mfil button', '全員');
  await nb.click(); await H.w(300);
  ok('もう一度押すとオフに戻り、一覧の「来週の重点」もなくなる', (await nb.innerText()) === '来週の重点にする' && (mobile ? (await pg.locator('.psel optgroup[label^="来週の重点"]').count()) === 0 : (await pg.locator('.plist h6.nxh').count()) === 0) && !(await st()).master.nx.t24);
  await pg.evaluate(() => document.querySelectorAll('.now .gtop > .hw details').forEach((d) => (d.open = true)));
  const n2 = await stHist().locator('li').allInnerTexts();
  ok('オン・オフとも編集履歴に記入者と日時で残る', n2.length === 2 && new RegExp(`^片桐\\s+${TSR}\\s+来週の重点\\s+来週の重点にした$`).test(n2[0].trim()) && n2[1].includes('来週の重点から外した'));
  await H.click('.mfil button', '重点のみ');
  ok('重点の人がいないときの「重点のみ」は空で、その旨を出す', mobile ? (await pg.locator('.psel option').count()) === 0 : (await pg.locator('.plist').innerText()).includes('来週の重点にしている人はいません'));
  await H.click('.mfil button', '全員');
  await H.tab('基本情報');
  ok('基本情報の変更の記録にも「片桐が来週の重点にした／外した」', (await pg.locator('.log').innerText()).includes('片桐が来週の重点から外した') && (await pg.locator('.log').innerText()).includes('片桐が来週の重点にした'));
  await H.go('#p/t24/now'); await pg.locator('.nxb').click(); await H.w(250);
  await scan('来週の重点にした人');

  // 4) 試作データを消して空から始める（片桐だけ、確認付き）
  await H.go('#invites');
  ok('招待メンバーの「データの管理」に「試作データをすべて消して空から始める」と「試作データに戻す」', (await pg.locator('#datasec [data-a="blank"]').innerText()) === '試作データをすべて消して空から始める' && (await pg.locator('#datasec [data-a="reset"]').innerText()) === '試作データに戻す');
  await H.click('#datasec [data-a="blank"]');
  ok('押すと確認が出る', (await pg.locator('.mdl h2').innerText()) === '試作データをすべて消して空から始めますか' && (await pg.locator('.mdl [data-m="ok"]').innerText()) === '消して空から始める');
  await scan('空から始める確認');
  await H.click('.mdl [data-m="no"]');
  ok('「やめる」なら何も消えない', (await names()).length === 10 && !(await st()).master.blank);
  await H.click('#datasec [data-a="blank"]'); await H.click('.mdl [data-m="ok"]'); await H.w(350);
  const s4 = await st();
  const curW = await pg.evaluate(() => { const d = new Date(); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return `${d.getMonth() + 1}/${d.getDate()}(${'日月火水木金土'[d.getDay()]}) の週`; });
  const body = await H.text();
  ok('空になり「まだ新人が登録されていません」と「人を追加」が出る', body.includes('まだ新人が登録されていません') && (await names()).length === 0 && (await pg.locator('.mainc [data-a="addT"]').count()) === 1);
  ok('試作の新人・約束・記入・メモ・編集履歴は画面にも保存にも残らない', !['藤井 蓮', '土屋 莉子', '岡 美月', '試験 太郎'].some((n) => body.includes(n)) && s4.master.blank === true && ['prom', 'pres', 'wk', 'com'].every((k) => !Object.keys(s4[k]).length) && !Object.keys(s4.master.added).length && !Object.keys(s4.master.nx).length);
  ok('週は端末の今日から決まる（今日を含む週の月曜）', (await pg.locator('.wsw b').innerText()) === curW);
  ok('全員共通の基準値は持たない', !('def' in s4.master.pstd));
  ok('実運用では左下の「試作データに戻す」を出さない（招待メンバーの画面だけ）', (await pg.locator('.sfoot [data-a="reset"]').count()) === 0);
  await H.click('.mainc [data-a="addT"]');
  await pg.locator('.modal [name="name"]').fill('実運用 一郎'); await pg.locator('.modal button[type="submit"]').click(); await H.w(450);
  ok('空の状態から1人目を追加でき、今週の面談が開く', (await H.boxName()) === '実運用 一郎' && (await names()).join(',') === '実運用 一郎');
  ok('日報の数字がない人は0と出さず「未入力」「未算出」', (await H.text()).includes('未算出') && (await H.text()).includes('未入力'));
  await H.click('[data-a="quiet"]'); await H.w(150); if (await pg.locator('#qwarn').count()) { await H.click('#qwarn [data-force]'); await H.w(150); }
  ok('未入力のまま今週は問題なし（報告なし）で完了できる', (await pg.locator('#qdone').count()) === 1);
  await scan('空から始めた画面');
  await pg.reload(); await H.w(300);
  ok('再読み込みしても実運用のまま（試作データに戻らない）', (await names()).join(',') === '実運用 一郎' && (await pg.locator('#qdone').count()) === 1);
  await H.go('#invites');
  ok('実運用中は「データの管理」に開始の週が出て、「空から始める」は出さない', (await pg.locator('#datasec').innerText()).includes('今は実運用のデータです') && (await pg.locator('#datasec [data-a="blank"]').count()) === 0);
  await H.click('#datasec [data-a="reset"]');
  ok('実運用から「試作データに戻す」ときは、登録した新人も消えると確認に出る', (await pg.locator('.mdl p').innerText()).includes('登録した新人と、その記録がすべて消えます'));
  await H.click('.mdl [data-m="ok"]'); await H.w(350);
  ok('「試作データに戻す」で架空の8名に戻る', (await names()).length === 8 && !(await st()).master.blank);
  ok('新しい画面（フォーム・問題なしの完了・来週の重点・空の状態・確認）も「＋」・禁止記号・時間表記・件数の小数なし', bads.length === 0);
  bads.forEach((x) => console.log('  ', x));
  await H.ctx.close();
}

/* ---------- 左枠の幅・検索・折りたたみと、予定稼働日数からの基準値の自動計算 ---------- */
async function sideUi(b, width) {
  const H = await open(b, width, `左枠${width}`, '', { sideClosed: 1 }), { pg, ok } = H, mobile = width < 500, SK = 'merveille-weekly-mtg:side', KEY = 'merveille-weekly-mtg:v2';
  const st = () => pg.evaluate(() => window.MV.app.state()), side = () => pg.evaluate((k) => JSON.parse(localStorage.getItem(k) || '{}'), SK);
  const W = () => pg.evaluate(() => Math.round(document.querySelector('.side').getBoundingClientRect().width));
  await H.reset(); await H.go('#id=t24&tab=now');
  if (!mobile) {
    ok('左枠の初期幅は272px', (await W()) === 272);
    const top = await pg.evaluate(() => ['#mvst', '.sfind', '.sgrp', '.sach[data-k="filter"]', '.sach[data-k="add"]', '.plist', '.sach[data-k="admin"]', '.sfoot'].map((q) => document.querySelector(q).getBoundingClientRect().top));
    ok('上から、連携状態・検索・課ごとの切り替え・折りたたみ2つ・一覧・管理メニュー・保存とログアウトの順', top.every((y, i) => !i || y > top[i - 1]));
    const shut = () => pg.evaluate(() => ['.lfil', '.mfil', '.addrow', '.boxrow', '.snav'].every((q) => !document.querySelector(q).getClientRects().length));
    ok('折りたたみ3つは、最初はすべて閉じている', await shut());
    ok('4名が、送らずに押せる位置に出る', await pg.evaluate(() => { const p = document.querySelector('.plist').getBoundingClientRect(); return [...document.querySelectorAll('.plist .pp')].slice(0, 4).filter((a) => a.getBoundingClientRect().bottom <= p.bottom).length >= 3; }));
    for (const k of ['filter', 'add', 'admin']) await H.click(`.sach[data-k="${k}"]`);
    ok('押すと中身が出る', await pg.evaluate(() => ['.lfil', '.mfil', '.addrow', '.boxrow', '.snav'].every((q) => document.querySelector(q).getClientRects().length)));
    await pg.reload(); await H.w(300);
    ok('開閉は再読み込みしても残る', (await pg.locator('.sacc.open').count()) === 3);
    await pg.locator('.lfil button').getByText('協力店', { exact: true }).click(); await H.w(200); await H.click('.sach[data-k="filter"]');
    ok('閉じていても、絞り込み中の区分が見出しに出る', (await pg.locator('.sach[data-k="filter"] em').innerText()) === '協力店');
    await H.click('.sach[data-k="filter"]'); await pg.locator('.lfil button').getByText('すべて', { exact: true }).click(); await H.w(200);
    // 幅
    const drag = async (to) => { const g = await pg.locator('.sgrip').boundingBox(); await pg.mouse.move(g.x + 4, 400); await pg.mouse.down(); await pg.mouse.move(to - 40, 400, { steps: 3 }); await pg.mouse.move(to, 400, { steps: 3 }); await pg.mouse.up(); await H.w(120); };
    ok('初期の幅では短い表示（次：課題）', await pg.evaluate(() => { const a = document.querySelector('.pp'); return a.querySelector('.nxs').getClientRects().length === 1 && !a.querySelector('.nxl').getClientRects().length; }));
    await drag(900); ok('右へ引いても420pxまで', (await W()) === 420 && (await side()).w === 420);
    ok('320px以上では、次にやることと主担当、面談日、ドラッグの補足まで出る', await pg.evaluate(() => { const v = (q) => [...document.querySelectorAll(q)].some((e) => e.getClientRects().length); return v('.nxl') && v('.pdd') && v('.dhint') && !v('.nxs'); }) && (await pg.locator('.plist .pp .pdue').first().innerText()).startsWith('12/17'));
    ok('広げても横スクロールなし', await H.noHScroll());
    await pg.reload(); await H.w(300); ok('幅は再読み込みしても残る', (await W()) === 420);
    await drag(60); ok('左へ引いても232pxまで', (await W()) === 232);
    ok('232pxでもカードの中身がはみ出さない', await pg.evaluate(() => [...document.querySelectorAll('.plist .pp')].every((a) => { const r = a.getBoundingClientRect(); return r.height <= 56 && [...a.querySelectorAll('.lbl,.pl3,.pdue,.gp')].every((e) => { const x = e.getBoundingClientRect(); return x.right <= r.right && x.left >= r.left; }); })));
    await pg.locator('.sgrip').dblclick(); await H.w(120); ok('ダブルクリックで272pxに戻る', (await W()) === 272 && (await side()).w === 272);
    await pg.locator('.sgrip').focus(); await pg.keyboard.press('ArrowRight'); ok('キーボードの矢印でも変えられる', (await W()) === 280); await pg.keyboard.press('Home');
    // 検索
    await pg.click('.sgrp button:has-text("担当ごと")'); await H.w(200);
    const box = pg.locator('.plist .pgx:visible').first(), s0 = await box.locator('.gsum').innerText(), c0 = await box.locator('.gc').innerText();
    await pg.fill('#sideq', '藤井蓮'); await H.w(100);
    ok('名前でさがすと、その人だけになり（間の空白は無視）、箱の人数と合計もその人の分になる', (await pg.locator('.plist .pp:visible').count()) === 1 && (await box.locator('.gc').innerText()) === '1名' && /^計画 10件 \/ 獲得 3件 \/ 不足 7件/.test(await box.locator('.gsum').innerText()));
    await pg.fill('#sideq', '河村'); await H.w(100);
    ok('左の検索は氏名だけを見る（主担当の名前では出ない）', (await pg.locator('.plist .pp:visible').count()) === 0 && (await pg.locator('.qnone').innerText()).includes('河村'));
    await pg.fill('#srchq', '河村'); await H.w(100);
    ok('上の検索に入れると、左の検索は空になる', (await pg.inputValue('#sideq')) === '' && (await pg.locator('.plist .pp:visible').count()) >= 1);
    await pg.fill('#srchq', ''); await H.w(100);
    ok('消すと、人数と合計が元に戻る', (await box.locator('.gsum').innerText()) === s0 && (await box.locator('.gc').innerText()) === c0);
    ok('下の欄は「保存済み」「氏名」「ログアウト」の1行', await pg.evaluate(() => { const y = ['#syncst', '.acct .me', '.acct .lo'].map((q) => { const r = document.querySelector(q).getBoundingClientRect(); return (r.top + r.bottom) / 2; }); return Math.max(...y) - Math.min(...y) < 5; }));
  } else {
    ok('スマホでは左枠の検索・折りたたみの見出し・幅の変更を出さず、今までのボタンが並ぶ', await pg.evaluate(() => { const v = (q) => [...document.querySelectorAll(q)].some((e) => e.getClientRects().length); return !v('.sfind') && !v('.sach') && !v('.sgrip') && !v('.boxrow') && v('.addrow') && v('.mfil') && v('.snav') && v('.psel select'); }) && await pg.evaluate(() => document.querySelector('.side').offsetHeight <= 200));
  }
  // 予定稼働日数と基準値
  await H.go('#targets');
  const row = (n) => pg.locator('.tr2', { hasText: n }), pl = (n) => row(n).locator('.pld'), put = async (n, v) => { await pl(n).fill(v); await pl(n).press('Tab'); await H.w(300); };
  ok('一覧に予定稼働日数（月間）の欄があり、17日が入っている', (await pg.locator('.tr2 .pld').count()) === 8 && (await pl('岡 美月').inputValue()) === '17' && (await pg.locator('.pneed').count()) === 0);
  ok('続けて入力できるよう、保存のあとも次の欄へ移る', await (async () => { await pl('岡 美月').fill('18'); await pl('岡 美月').press('Tab'); await H.w(300); return (await pg.evaluate(() => document.activeElement.getAttribute('aria-label'))) === '岡 美月だけの基準値'; })());
  await put('岡 美月', '20');
  ok('20日にすると、基準値 0.55（11件 ÷ 20日）と着地予測 13件（0.66 × 20日）に変わる', (await row('岡 美月').locator('.ast').innerText()).endsWith('0.55') && (await row('岡 美月').innerText()).includes('13件'));
  await put('岡 美月', '0'); ok('0日は入れられない', (await pl('岡 美月').evaluate((e) => e.classList.contains('bad'))) && (await st()).master.metrics['t24|2026-12-14'].planned === 20);
  await H.go('#id=t24&tab=info');
  ok('基本情報に計算のもとが出る', (await H.text()).includes('月間目標 11件を予定稼働日数 20日で割った値です'));
  await H.go('#id=t24&tab=now'); await pg.evaluate(() => { const s = window.MV.app.state(); s.ui.numEdit = { t24: 1 }; }); await H.go('#targets'); await H.go('#id=t24&tab=now');
  await pg.evaluate(() => document.querySelectorAll('details.cmp').forEach((d) => { d.open = true; }));
  ok('週報の編集欄にも同じ20日が出る', (await pg.locator('#numedp input[data-num="planned"]').inputValue()) === '20');
  await H.go('#targets'); await put('岡 美月', '');
  const y = await pl('岡 美月').evaluate((e) => { const c = getComputedStyle(e); return [c.backgroundColor, c.borderTopColor, c.borderTopWidth, c.borderTopStyle].join(); });
  ok(`空にすると黄色の枠と赤い注意が出て、基準値・着地予測は未算出（${y}）`, y === 'rgb(255, 249, 219),rgb(227, 166, 0),2px,solid' && (await row('岡 美月').locator('.pneed').innerText()) === '予定稼働日数が未入力です（基準値・着地予測は未算出）' && (await row('岡 美月').innerText()).split('未算出').length === 4);
  await H.go('#id=t24&tab=now');
  ok('その人の判定は「予定稼働日数が未入力のため要注意」', (await pg.locator('.bh .why').innerText()) === '予定稼働日数が未入力のため要注意');
  await H.go('#targets'); await put('岡 美月', '17'); await H.go('#id=t24&tab=now');
  ok('17日に戻すと通常に戻る', (await pg.locator('.bh .bd.normal').count()) === 1);
  // 以前の全員共通 0.5 が残っていても使わない
  await H.w(900);
  await pg.evaluate((k) => { const s = JSON.parse(localStorage.getItem(k)); s.master.pstd = { def: 0.5, per: {} }; s.master.targets['t25|2026-12'] = 12; addEventListener('pagehide', () => localStorage.setItem(k, JSON.stringify(s))); }, KEY);
  await pg.reload(); await H.w(400); await H.go('#id=t25&tab=now');
  ok('以前の共通の基準値 0.5 が残っていても無視する（12件 ÷ 17日 = 0.71 で判定）', (await st()).master.pstd.def === 0.5 && (await pg.locator('.bh .why').innerText()).startsWith('生産性が基準未満'));
  await H.go('#targets');
  ok('横スクロールなし・禁止記号なし', (await H.noHScroll()) && !/[★☆→■□▶▷※⇒◆◇●＋]/.test(await H.text()));
  await H.ctx.close();
}

/* ---------- 所属の箱と区分ラベルの分離・区分での絞り込み・以前のデータの引き継ぎ ---------- */
async function boxLabel(b, width) {
  const BAD = /[★☆→■□▶▷※⇒◆◇●＋]/;
  const H = await open(b, width, `箱と区分${width}`), { pg, ok } = H, mobile = width < 500, KEY = 'merveille-weekly-mtg:v2';
  const st = () => pg.evaluate((k) => JSON.parse(localStorage.getItem(k)), KEY);
  const people = () => pg.evaluate(() => Object.fromEntries(window.MV.DataSource.trainees().map((t) => [t.id, [t.dept, t.label || '']])));
  const labels = async () => JSON.stringify(Object.values(await people()).map((x) => x[1]));
  const boot = async (f, a) => { await pg.evaluate(([k, src, arg]) => { const s = JSON.parse(localStorage.getItem(k)); new Function('s', 'a', src)(s, arg); addEventListener('pagehide', () => localStorage.setItem(k, JSON.stringify(s))); }, [KEY, f, a]); await pg.reload(); await H.w(350); };
  const all = () => pg.evaluate(() => [...document.querySelectorAll('.plist .pp')].map((a) => a.dataset.tid).sort().join());
  await H.reset(); await H.go('#id=t21&tab=now');
  if (mobile) {
    const sel = pg.locator('.lsel select');
    ok('スマホは「人を選ぶ」の横で区分を選べ、重ならない', (await sel.locator('option').allInnerTexts()).join() === '区分：すべて,インハウス,協力店,協力会社,未設定' && await pg.evaluate(() => { const r = (s) => document.querySelector(s).getBoundingClientRect(); return r('.psel select').right <= r('.lsel').left && r('.lsel').right <= innerWidth && document.querySelector('.side').offsetHeight <= 200; }));
    await sel.selectOption('協力店'); await H.w(250);
    ok('選ぶと「人を選ぶ」がその区分の人だけになり、先頭の人へ移る', (await pg.locator('.psel option').evaluateAll((o) => o.map((x) => x.value).sort().join())) === 't04,t22' && ['t04/now', 't22/now'].includes(await H.nav()));
    ok('横スクロールなし', await H.noHScroll());
    await H.ctx.close(); return;
  }
  // 見た目
  ok('左の一覧に、氏名の左の丸枠（イニシャル）が1つもない', (await pg.locator('.side .av').count()) === 0 && (await pg.locator('.plist .pp').count()) === 8);
  ok('氏名は区分の点のすぐ右から始まる', await pg.evaluate(() => { document.querySelectorAll('.plist .pgx').forEach((x) => x.classList.add('open')); const r = [...document.querySelectorAll('.plist .pp')].every((a) => { const p = a.getBoundingClientRect(), c = getComputedStyle(a); return a.querySelector('.dot').getBoundingClientRect().left - p.left - parseFloat(c.paddingLeft) < 3 && a.querySelector('.nm').getBoundingClientRect().left - a.querySelector('.dot').getBoundingClientRect().right < 10; }); return r; }));
  const col = await pg.evaluate(() => Object.fromEntries([...document.querySelectorAll('.plist .pp .lbl')].map((e) => [e.textContent, getComputedStyle(e).backgroundColor])));
  ok(`区分ラベルのバッジが全員に出て、区分ごとに色が違う（${Object.keys(col).join('・')}）`, (await pg.locator('.plist .pp .lbl').count()) === 8 && Object.keys(col).sort().join() === ['インハウス', '協力店', '協力会社', '未設定'].sort().join() && new Set(Object.values(col)).size === 4);
  ok('カードの中身と絞り込みが左の一覧からはみ出さない', await pg.evaluate(() => { const R = document.querySelector('.side').getBoundingClientRect().right; return [...document.querySelectorAll('.plist .pp, .plist .pp *, .lfil button')].every((e) => e.getBoundingClientRect().right <= R) && [...document.querySelectorAll('.plist .pl2')].every((e) => e.scrollWidth <= e.clientWidth + 1); }) && await H.noHScroll());
  // 箱の操作で区分ラベルは変わらない
  const l0 = await labels();
  await pg.click('.side .boxorg'); await H.w(200);
  const ren = async (from, to) => { await pg.fill(`#boxorgm [data-bxn="${from}"]`, to); await pg.click(`#boxorgm [data-bx="ren"][data-v="${from}"]`); await H.w(250); };
  await ren('新人A', 'インハウス営業1課');
  let p = await people();
  ok('箱を区分と同じ言葉を含む名前に変えても、区分ラベルは変わらない', p.t21.join() === 'インハウス営業1課,インハウス' && (await labels()) === l0);
  await ren('新人D', 'インハウス営業2課'); p = await people();
  ok('協力店の人の箱を「インハウス営業2課」に変えても、区分ラベルは協力店のまま', p.t04.join() === 'インハウス営業2課,協力店');
  await pg.click('#boxorgm [data-bx="dn"][data-v="インハウス営業1課"]'); await H.w(200);
  await pg.fill('#boxorgm #bxnew', '試験の箱'); await pg.click('#boxorgm [data-bx="add"]'); await H.w(250);
  ok('並び替えと追加をしても、区分ラベルは変わらない', (await labels()) === l0);
  const del = (v) => pg.locator(`#boxorgm [data-bx="del"][data-v="${v}"]`);
  ok('人がいる箱は削除できず、空の箱だけ削除できる', (await del('新人B').isDisabled()) && (await del('試験の箱').isEnabled()));
  await del('試験の箱').click(); await H.w(250);
  ok('空の箱を削除でき、区分ラベルは変わらない', !(await st()).master.opts.dept.includes('試験の箱') && (await labels()) === l0);
  // 同じ箱に違う区分を混ぜる
  for (const v of ['インハウス営業1課', '新人B', '新人F', '新人H']) { await pg.check(`#boxorgm [data-bx="sel"][data-v="${v}"]`); await H.w(100); }
  await pg.fill('#boxorgm #bxton', '新人'); await pg.click('#boxorgm [data-bx="merge"]'); await H.w(300); await pg.keyboard.press('Escape'); await H.w(200);
  const mix = await pg.locator('.plist .pgx[data-g="dept:新人"] .pp .lbl').evaluateAll((a) => a.map((e) => e.textContent).sort());
  ok(`同じ箱にインハウスと協力店などを混在できる（${mix.join('・')}）`, mix.join() === ['インハウス', '協力店', '協力会社', '未設定'].sort().join() && (await labels()) === l0);
  await pg.reload(); await H.w(300); ok('再読み込みしても区分ラベルは同じ', (await labels()) === l0);
  // 箱をまたいだ区分の絞り込み
  const chip = (t) => pg.locator('.lfil button').getByText(t, { exact: true });
  ok('「区分で絞り込み」に、すべてと各区分が並ぶ', (await pg.locator('.lfil button').allInnerTexts()).join() === 'すべて,インハウス,協力店,協力会社,未設定' && (await chip('すべて').getAttribute('aria-pressed')) === 'true');
  await chip('協力店').click(); await H.w(250);
  ok('協力店を選ぶと、別々の箱の協力店の人だけが出る', (await all()) === 't04,t22' && (await pg.locator('.plist .pgx[data-drop]').count()) === 2 && (await pg.locator('.plist .pp:visible').count()) === 2 && ['t04/now', 't22/now'].includes(await H.nav()));
  await pg.click('.mfil [data-v=":nx"]'); await H.w(200); ok('重点のみと組み合わせて0人になっても画面が止まらない', (await all()) === '' && (await pg.locator('.progtxt, #progtxt').innerText()) === '今の絞り込みに入っていない人です'); await pg.click('.mfil [data-v=""]'); await H.w(200);
  await chip('未設定').click(); await H.w(250); ok('未設定の人だけも出せる', (await all()) === 't15');
  await chip('すべて').click(); await H.w(250); ok('「すべて」で全員に戻る', (await all()).split(',').length === 8);
  // 基本情報
  await H.go('#id=t22&tab=info');
  await pg.selectOption('select[aria-label="区分ラベル"]', 'インハウス'); await H.w(300); p = await people();
  ok('基本情報で区分ラベルだけを変えられ、箱は変わらない。見出しと変更の記録にも出る', p.t22.join() === '新人,インハウス' && (await pg.locator('.bh .lbl').innerText()) === 'インハウス' && (await pg.locator('.log').innerText()).includes('区分ラベル'));
  await pg.click('.osel [data-a="optOpen"][data-k="label"]'); await H.w(200);
  await pg.fill('.info .oped[data-k="label"] .opin', '業務委託'); await pg.click('.info .oped[data-k="label"] [data-a="optAdd"]'); await H.w(300);
  ok('区分ラベルの選択肢を追加すると、選ぶ欄と絞り込みに出て、箱には出ない', (await pg.locator('.lfil button').allInnerTexts()).includes('業務委託') && (await pg.locator('select[aria-label="区分ラベル"] option').allInnerTexts()).includes('業務委託') && !(await st()).master.opts.dept.includes('業務委託'));
  await chip('業務委託').click(); await H.w(250); ok('誰もいない区分では、いないことを知らせる', (await all()) === '' && (await pg.locator('.plist').innerText()).includes('いません')); await chip('すべて').click(); await H.w(200);
  await pg.click('.osel [data-a="boxOrg"]'); await H.w(200); ok('基本情報の「箱を管理」で「箱を整理」が開く', (await pg.locator('#boxorgm h2').innerText()) === '箱を整理'); await pg.keyboard.press('Escape'); await H.w(200);
  ok('画面に禁止記号がない', !BAD.test(await H.text()));
  // 以前のデータ（箱と区分が1項目）の引き継ぎ
  const old = `const M = s.master; delete M.opts.label; M.opts.dept = ['インハウス', '協力店', '協力会社', '新人A', '外部研修'];
    M.added = { n1: { id: 'n1', name: '試験 一', dept: 'インハウス', join: '', start: '', main: '' }, n2: { id: 'n2', name: '試験 二', dept: '協力店2課', join: '', start: '', main: '' }, n3: { id: 'n3', name: '試験 三', dept: '外部研修', join: '', start: '', main: '' }, n4: { id: 'n4', name: '試験 四', dept: '新人A', join: '', start: '', main: '' } };
    M.edits = { t21: { dept: '協力会社A班' }, n4: { dept: '外部研修' } };`;
  await H.reset(); await boot(old); p = await people();
  ok('以前の値はすべて箱に残り、区分の名前が入っていた人は区分ラベルにも引き継ぐ', p.n1.join() === 'インハウス,インハウス' && p.n2.join() === '協力店2課,協力店' && p.n3.join() === '外部研修,' && p.t21.join() === '協力会社A班,協力会社');
  ok('ドラッグで移した記録が別に残っていた人も、見えていた箱のまま引き継ぐ', p.n4.join() === '外部研修,');
  await pg.click('.side .boxorg'); await H.w(200);
  const bx = await pg.locator('#boxorgm [data-bxn]').evaluateAll((a) => a.map((e) => e.dataset.bxn));
  ok(`使っている箱は残り、誰もいない「協力店」「協力会社」だけ箱の一覧から外れる（${bx.join('・')}）`, ['インハウス', '協力店2課', '外部研修', '新人A', '協力会社A班'].every((x) => bx.includes(x)) && !bx.includes('協力店') && !bx.includes('協力会社'));
  await ren('インハウス', '営業1課'); await pg.keyboard.press('Escape'); await pg.reload(); await H.w(300); p = await people();
  ok('引き継いだあとに箱の名前を変えて再読み込みしても、区分ラベルは残る', p.n1.join() === '営業1課,インハウス');
  await H.go('#id=n4&tab=info'); await pg.selectOption('select[aria-label="所属の箱（課・部署）"]', '営業1課'); await H.w(300);
  ok('追加した人の箱も、基本情報から変えられる', (await people()).n4[0] === '営業1課');
  await H.ctx.close();
}

/* ---------- 箱の合計・丸枠・箱を追加・選択肢の見出し・月間目標の手入力の印 ---------- */
async function teamTotals(b, width) {
  const H = await open(b, width, `箱の合計${width}`), { pg, ok } = H, KEY = 'merveille-weekly-mtg:v2', K = 't21|2026-12';
  const st = () => pg.evaluate((k) => JSON.parse(localStorage.getItem(k)), KEY);
  const boot = async (src) => { await H.w(900); await pg.evaluate(([k, f]) => { const s = JSON.parse(localStorage.getItem(k)); new Function('s', f)(s); addEventListener('pagehide', () => localStorage.setItem(k, JSON.stringify(s))); }, [KEY, src]); await pg.reload(); await H.w(350); };
  const box = (g) => pg.locator(`.plist .pgx[data-g="${g}"]`), sum = async (g) => (await box(g).locator('.gsum').innerText()).replace(/\n+/g, '|');
  const kpi = () => pg.evaluate(() => { const t = document.querySelectorAll('.kpis .kp')[1], n = (s) => +t.querySelector(s).textContent.replace(/[^\d]/g, ''); return [n('small'), n('b')]; });
  await H.reset(); await H.go('#id=t21&tab=now');
  ok('氏名の大見出しの左に丸枠がない', (await pg.locator('.bh .av').count()) === 0 && (await pg.locator('.bh h1').innerText()).includes('藤井 蓮'));
  if (width > 500) {
    await H.go('#id=t04&tab=now'); const a = await kpi(); await H.go('#id=t21&tab=now'); const c = await kpi();
    ok(`1人の箱の合計は、その人の計画と獲得に一致する（${await sum('dept:新人A')}）`, (await sum('dept:新人A')) === `計画 ${c[0]}件 / 獲得 ${c[1]}件 / 不足 ${Math.max(0, c[0] - c[1])}件`);
    ok('合計は箱の名前の下で、閉じた箱の枠の中に出る', await pg.evaluate(() => [...document.querySelectorAll('.plist .pgx[data-drop]')].every((x) => { const s = x.querySelector('.gsum').getBoundingClientRect(), h = x.querySelector('.gh').getBoundingClientRect(), r = x.getBoundingClientRect(); return s.top >= h.bottom - 1 && s.bottom <= r.bottom && s.height > 0; })));
    await boot(`s.master.edits = { t21: { dept: '合同' }, t04: { dept: '合同' } }; s.master.opts.dept.push('合同');`);
    const P = a[0] + c[0], W = a[1] + c[1];
    ok(`複数人の箱は合算する（${await sum('dept:合同')}）`, (await sum('dept:合同')) === `計画 ${P}件 / 獲得 ${W}件 / 不足 ${Math.max(0, P - W)}件`);
    await pg.click('.sgrp button:has-text("担当ごと")'); await H.w(250);
    ok('担当ごとの箱にも合計が出る', (await pg.locator('.plist .pgx[data-drop] .gsum').count()) === (await pg.locator('.plist .pgx[data-drop]').count()) && /^計画 \d+件 \/ 獲得 \d+件 \/ 不足 \d+件$/.test(await sum('main:河村')));
    await pg.click('.sgrp button:has-text("課ごと")'); await H.w(200);
    // 未取得の人が混ざる・全員未取得・来週の重点・計画を超えた箱
    await boot(`s.master.added = { n1: { id: 'n1', name: '試験 一', dept: '合同', label: '', join: '', start: '', main: '' }, n2: { id: 'n2', name: '試験 二', dept: '未取得の箱', label: '', join: '', start: '', main: '' } }; s.master.opts.dept.push('未取得の箱'); s.master.targets['t22|2026-12'] = 1;`);
    ok(`未取得の人は足さず、人数を添える（${await sum('dept:合同')}）`, (await sum('dept:合同')) === `計画 ${P}件 / 獲得 ${W}件 / 不足 ${Math.max(0, P - W)}件|集計済み2名分（未取得1名）`);
    ok('全員が未取得なら、0ではなく未取得と出す', (await sum('dept:未取得の箱')) === '計画 未取得 / 獲得 未取得 / 不足 未取得');
    ok('計画を超えた箱の不足は0件（負にしない）', (await sum('dept:新人B')).endsWith('不足 0件'));
    await H.go('#id=t04&tab=now'); await pg.locator('[data-a="nx"], button:has-text("来週の重点にする")').first().click(); await H.w(300);
    ok(`上の「来週の重点」に出している人も合計に含める（${await sum('dept:合同')}）`, (await sum('dept:合同')).startsWith(`計画 ${P}件 / 獲得 ${W}件`) && (await sum('dept:合同')).endsWith('来週の重点1名を含む'));
    // 箱を追加の入力行
    await pg.click('.side .boxadd'); await H.w(200);
    ok('「箱を追加」の入力行が右端で切れない', await pg.evaluate(() => { const R = document.querySelector('.side').getBoundingClientRect(); return ['#gaddn', '[data-a="gAddOk"]', '[data-a="gAddNo"]'].every((q) => { const r = document.querySelector(q).getBoundingClientRect(); return r.width > 20 && r.right <= R.right - 8 && r.left >= R.left; }); }));
    await pg.click('[data-a="gAddNo"]'); await H.w(150);
    ok('合計の文字が枠からはみ出さない', await pg.evaluate(() => [...document.querySelectorAll('.gsum')].every((x) => [...x.children].every((c) => { const g = document.createRange(); g.selectNodeContents(c); return g.getBoundingClientRect().right <= x.getBoundingClientRect().right; }))));
  }
  // 一覧表の丸枠と、選択肢の見出し
  await H.go('#targets');
  ok('月間目標と基準の一覧に丸枠がない', (await pg.locator('.tl .av').count()) === 0 && (await pg.locator('.tl .tr2').count()) >= 8);
  ok('選択肢の見出しと注記は縦に並ぶ', await pg.evaluate(() => [...document.querySelectorAll('.opsec .opth')].every((p) => { const r = document.createRange(); r.selectNodeContents(p.firstChild); return p.querySelector('span').getBoundingClientRect().top >= r.getBoundingClientRect().bottom - 2; })));
  // 月間目標を画面で直したときだけ印を付け、空にすると外す
  const tg = pg.locator(`[data-b="master.targets.${K}"]`), man = async () => (await st()).master.targetManual;
  ok('画面を開いただけでは、手入力の印は付かない', Object.keys(await man()).length === 0);
  await tg.fill('15'); await tg.press('Enter'); await H.w(250);
  ok('一覧で直すと印が付く（15件でも手入力として残す）', (await man())[K] === true && (await st()).master.targets[K] === 15);
  await H.go('#id=t21&tab=info'); ok('基本情報に、画面で入れた値だと出る', (await H.text()).includes('画面で入れた月間目標を使っています'));
  await tg.fill(''); await tg.press('Enter'); await H.w(250);
  ok('空にすると印が外れる（次の集計でMV日報の計画に戻る）', !(K in (await man())));
  await tg.fill('12'); await tg.press('Enter'); await H.w(250); ok('基本情報で直しても印が付く', (await man())[K] === true);
  // 管理終了の一覧
  await boot(`s.master.ended = { t25: { end: '2026-12-10', start: '', reason: 'indep', memo: '', final: '' } };`); await H.go('#ended');
  ok('管理終了の一覧に丸枠がない', (await pg.locator('.elist .er2').count()) >= 1 && (await pg.locator('.elist .av').count()) === 0);
  ok('右上のログイン中の人の丸枠は残る', (await pg.locator('.uchip .av').count()) === 1);
  // 即時取得で最終更新が新しくても、全員分の集計が止まっていれば知らせる
  await boot(`const d = new Date(Date.now() + 9 * 36e5).toISOString().slice(0, 16); s.master.mvSync = { at: d, allAt: '2026-12-01T07:00' };`);
  ok('毎朝の集計が止まっていれば、即時取得のあとでも知らせる', (await pg.locator('#mvst').innerText()).includes('更新停止中'));
  await boot(`const d = new Date(Date.now() + 9 * 36e5).toISOString().slice(0, 16); s.master.mvSync = { at: d, allAt: d };`);
  ok('毎朝の集計が動いていれば「連携中」と最終更新の日時を1行で出す', /連携中\s*\d+\/\d+ \d\d:\d\d$/.test(await pg.locator('#mvst').innerText()) && (width < 500 || await pg.evaluate(() => document.querySelector('#mvst').offsetHeight <= 32)));
  ok('横スクロールなし・禁止記号なし', (await H.noHScroll()) && !/[★☆→■□▶▷※⇒◆◇●＋]/.test(await H.text()));
  await H.ctx.close();
}

/* ---------- アドレスバーに # を出さない・画面の状態を覚える ---------- */
async function cleanUrl(b, width) {
  const H = await open(b, width, `URL${width}`), { pg, ok } = H, mobile = width < 500, seen = [];
  const at = async (want, what) => { const n = await H.nav(), hit = await pg.evaluate(() => [location.pathname + location.search + location.hash, document.querySelector('.mainc') ? 1 : 0].join()); seen.push(hit); ok(`${what}（${n}）`, n === want && hit === '/index.html?localtest=1,1'); };
  const title = async () => (await pg.locator('.mainc h1, .mainc h2').first().innerText()).trim(), on = () => pg.locator('.tabs a.on').innerText();
  await H.reset(); await at('t21/now', '最初は今週の面談の先頭の人。URLに # なし');
  // 画面・新人・タブの切り替えと、それぞれの再読み込み
  for (const [k, l] of [['past', '過去の週'], ['trend', '推移'], ['info', '基本情報'], ['end', '管理終了'], ['now', '今週の面談']]) {
    await H.tab(l); await pg.reload(); await H.w(250);
    await at(`t21/${k}`, `タブ「${l}」を開いて再読み込みしても、同じ人とタブ`); ok(`「${l}」が選ばれている`, (await on()) === l);
  }
  await H.person('白石 悠'); await at('t22/now', '新人の切り替え'); ok('白石の箱が出る', (await H.boxName()) === '白石 悠');
  await H.tab('基本情報'); await H.person('土屋 莉子'); await at('t04/info', '人を替えても開いているタブのまま');
  for (const v of ['targets', 'ended', 'invites']) {
    await pg.click(`.snav a[href="#${v}"]`); await H.w(200); const t = await title();
    await pg.reload(); await H.w(250); await at(v, `「${t}」を開いて再読み込みしても同じ画面`); ok(`「${t}」の見出しが出る`, (await title()) === t);
  }
  // 前の人へ・次の人へ、週の変更
  await H.go('#id=t21&tab=now'); const nm = await H.boxName();
  await pg.click('.tnav [data-a]:has-text("次の人へ")'); await H.w(200); const n2 = await H.nav(), nm2 = await H.boxName(); ok(`次の人へ（${n2}）`, nm2 !== nm && /^\w+\/now$/.test(n2));
  await pg.click('.tnav [data-a]:has-text("前の人へ")'); await H.w(200); await at('t21/now', '前の人へ');
  await pg.locator('[data-a="week"][data-d="-1"]').first().click(); await H.w(200); ok('週を変えてもURLに # が出ない', /^\w+\/now$/.test(await H.nav()));
  await pg.locator('[data-a="week"][data-d="1"]').first().click(); await H.w(200);
  // ブラウザの「戻る・進む」
  await H.go('#id=t21&tab=now'); await H.tab('推移'); await pg.click('.snav a[href="#targets"]'); await H.w(200);
  await pg.goBack(); await H.w(250); await at('t21/trend', '「戻る」で前の画面に戻る'); await pg.goForward(); await H.w(250); await at('targets', '「進む」で元の画面');
  // 以前のURLから新しく開く
  for (const [h, want] of [['#id=t04&tab=past', 't04/past'], ['#p/t22/info', 't22/info'], ['#targets', 'targets'], ['#ended', 'ended'], ['#invites', 'invites'], ['#id=t04&tab=xxx', 't04/now'], ['#id=nobody&tab=info', 't21/now']]) {
    const p2 = await H.ctx.newPage(); await p2.goto(BASE + h); await p2.waitForTimeout(300);
    const r = await p2.evaluate(() => { const n = JSON.parse(localStorage.getItem('mv_nav_v1')); return [n.view === 'box' ? `${n.vtid}/${n.tab}` : n.view, location.href]; });
    ok(`以前のURL ${h} で開くと、その画面を出してすぐ # を消す`, r[0] === want && r[1] === BASE); await p2.close();
  }
  await pg.reload(); await H.w(250); await at('targets', '別のタブで違う人を開いても、このタブの再読み込みは元の画面');
  const p3 = await H.ctx.newPage(); await p3.goto(BASE + '#id=t22&tab=trend'); await p3.waitForTimeout(250); await p3.close();
  const p4 = await H.ctx.newPage(); await p4.goto(BASE); await p4.waitForTimeout(300); ok('開き直すと、最後に見ていた画面から始まる', (await p4.locator('.tabs a.on').innerText()) === '推移' && (await p4.locator('.bh h1').innerText()).includes('白石 悠')); await p4.close();
  if (!mobile) { const [p5] = await Promise.all([H.ctx.waitForEvent('page'), pg.click('.snav a[href="#ended"]', { modifiers: ['ControlOrMeta'] })]); await p5.waitForTimeout(400); ok('別のタブで開く操作も使え、開いた先のURLも # なし', p5.url() === BASE && (await H.nav()) === 'ended' && (await title()).includes('目標')); await p5.close(); }
  // 覚えた内容が壊れている・保存できないとき
  await pg.evaluate(() => { localStorage.setItem('mv_nav_v1', '{"view":"<img>","vtid":["x"],"tab":7}'); history.replaceState(null, '', location.pathname + location.search); }); await pg.reload(); await H.w(250); await at('t21/now', '覚えた内容が壊れていても先頭の人から始まる');
  const c2 = await b.newContext({ viewport: { width, height: 844 } }), q = await c2.newPage();
  await q.addInitScript(() => { const o = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (k === 'mv_nav_v1') throw new Error('full'); return o.call(this, k, v); }; });
  q.on('pageerror', (e) => errs.push(`[URL] ${e.message}`)); await q.goto(BASE); await q.waitForTimeout(250); await q.click('.tabs a:has-text("推移")'); await q.waitForTimeout(200);
  ok('localStorage に保存できなくても画面は切り替わる', (await q.locator('.tabs a.on').innerText()) === '推移' && q.url() === BASE); await c2.close();
  await H.ctx.close();
}

/* ---------- 週報ページ：MV日報の実績・サポートありの自動計算・3つのタブ・拡大表示・氏名紐付け ---------- */
async function weekReport(b, width) {
  const H = await open(b, width, `週報${width}`, '', { closed: true });
  const { pg, ok } = H, mobile = width < 500, one = (s) => s.replace(/\s+/g, ' ').trim();
  await H.reset(); await H.go('#p/t04/now');
  // 計算：承認済みイメージの数字（21日・10件・4日・3件）で合わせる
  const calc = await pg.evaluate(() => {
    const days = Array.from({ length: 21 }, (_, i) => [i + 1, 1, 1, i < 10 ? 1 : 0, null, null, null, null, null, null, null, null]);
    const sum = { visits: 3231, face: 812, main: 284, inTalk: 44, outTalk: 26, inDeal: 9, outDeal: 1, rest: 8, fcWd: 14 }, N = window.MV.nippo;
    const o = N.calc({ month: '2026-12', week: '2026-12-21', entry: { asOf: '2026-12-23', days, sum }, rows: N.rowsOf({ days }, '2026-12'), target: 20 });
    const d = document.createElement('div'); d.innerHTML = N.section({ o, sup: { work: 4, talk: 12, wins: 3 }, tid: 'x', tag: '' });
    const small = (el) => [...el.querySelectorAll('.kp')].slice(6).map((e) => [...e.children].map((c) => c.textContent).join(' ')), kp = small(d);
    const rates = [{ main: 0, inTalk: 0, outTalk: 0, inDeal: 0, outDeal: 0 }, { main: 20, inTalk: 4, inDeal: 1 }, { main: 20, inTalk: 0, outTalk: 2, inDeal: 0, outDeal: 1 }, { main: null }].map((x) => { const e = document.createElement('div'); e.innerHTML = N.section({ o: Object.assign({}, o, { inTalk: null, outTalk: null, inDeal: null, outDeal: null }, x), sup: {}, tid: 'x', tag: '' }); return [...e.querySelectorAll('.kp small')].slice(6).map((c) => c.textContent).join(); });
    const past = N.calc({ month: '2026-12', week: '2026-12-07', entry: { asOf: '2026-12-23', days, sum }, rows: N.rowsOf({ days }, '2026-12'), target: 20 });
    const none = N.calc({ month: '2026-12', week: '2026-12-21', entry: null, rows: [], target: null });
    const o17 = N.calc({ month: '2026-12', week: '2026-12-21', entry: { asOf: '2026-12-23', days: [], sum: { work: 17, wins: 10 } }, rows: [], target: 20 });
    return { s: N.support(o17, { wins: 3 }), old: N.support(o17, { work: 30, talk: 99, wins: 3 }), zero: N.support(Object.assign({}, o17, { work: 0 }), { wins: 3 }), blank: N.support(Object.assign({}, o17, { work: null }), { wins: 3 }), t: d.textContent.replace(/\s+/g, ' '), past: [past.work, past.wins, past.visits], kp, rates, none: [none.work, none.wins, none.prod], over: N.support(o, { wins: 11 }).err };
  });
  ok('サポートありの自動計算は全体の稼働日数で割る（17日・10件・サポート3件：単独獲得7件・単独率70%・単独生産性0.41・サポート生産性0.18）', calc.s.solo === 7 && calc.s.ratio === 70 && calc.s.sp === 0.41 && calc.s.ap === 0.18);
  ok('以前の稼働・商談が残っていてもエラーにせず、同じ結果になる', JSON.stringify(calc.old) === JSON.stringify(calc.s));
  ok('全体の稼働日数が0か未取得なら、生産性だけ未算出', [calc.zero, calc.blank].every((x) => x.solo === 7 && x.ratio === 70 && x.sp === null && x.ap === null));
  ok('サポートありの入力欄は獲得の1つだけ', (await pg.locator('.spr input').count()) === 1 && (await pg.locator('.spr [data-sup="wins"]').count()) === 1);
  ok('転換率・合算予実・1日目標目安がイメージの数字と合う', ['25.13%', '34.98%', '15.49%', '9.15%', '20.45%', '3.85%', '合算予実 14件', '残獲得 10件', '訪問 404回 / 総対面 102回 / 主権対面 36回 / 商談 9件 / 契約 2件'].every((x) => calc.t.includes(x)));
  ok('主要数値の「商談」「契約」は宅内と宅外の率を出し、合計・残獲得は出さない', calc.kp.join('|') === '商談（内/外） 44 / 26 率 15.49% / 9.15%|契約（内/外） 9 / 1 率 20.45% / 3.85%');
  ok('率の分母が0か未取得の側だけ「-」になる（両方なら「率 - / -」）', calc.rates.join('|') === '率 - / -,率 - / -|率 20.00% / -,率 25.00% / -|率 0.00% / 10.00%,率 - / 50.00%|率 - / -,率 - / -');
  ok('前の週を見るときは、その週までの日別だけで計算する。無い数字は0にしない', calc.past.join() === '13,10,' && calc.none.every((x) => x === null) && calc.over.includes('超えています'));
  // 廃止した取り込みと、左上の表示
  ok('日報の貼り付けと「日報を取り込む」が無い', !(await H.has('日報を取り込む')) && !(await H.has('日報から取り込む')) && (await pg.locator('#impta').count()) === 0);
  ok('左上に「人を追加」「氏名紐付け」と連携状態', (await pg.locator('.side .addrow button').allInnerTexts()).join() === '人を追加,氏名紐付け' && (await pg.locator('#mvst').innerText()).includes('MV日報'));
  // 上段
  ok('主要数値が8枚、1段の横並び', await pg.evaluate(() => { const a = [...document.querySelectorAll('.kp')]; return a.length === 8 && a.every((e) => e.offsetTop === a[0].offsetTop); }) && (await pg.locator('.kp span').allInnerTexts()).join() === '稼働日数,獲得合計,月間生産性,訪問,総対面,主権対面,商談（内/外）,契約（内/外）');
  const rt = await pg.evaluate(() => { const a = [...document.querySelectorAll('.kp small')].slice(6).map((e) => e.textContent.replace('率 ', '').split(' / ')), b = [...document.querySelectorAll('#mvp_act tbody tr')[2].cells].slice(4).map((e) => e.textContent); return [a.flat().join(), b.join()]; });
  ok(`「商談」「契約」の率は、下の表の転換率の行と同じ（${rt[0]}）`, rt[0] === rt[1] && rt[0].split(',').length === 4);
  ok('長い率（100.00% / 33.33%）でも1行で、カードの外に切れない', await pg.evaluate(() => { const s = [...document.querySelectorAll('.kp small')].slice(6), t = s.map((e) => e.textContent); s.forEach((e) => { e.textContent = '率 100.00% / 33.33%'; }); const r = s.every((e) => { const g = document.createRange(); g.selectNodeContents(e); return g.getBoundingClientRect().right <= e.parentElement.getBoundingClientRect().right - 1 && e.offsetHeight < 20; }); s.forEach((e, i) => { e.textContent = t[i]; }); return r; }));
  ok('主要数値と入力欄が枠からはみ出さない', await pg.evaluate(() => [...document.querySelectorAll('.kp b, .kp small, .kp span')].every((e) => e.scrollWidth <= e.clientWidth + 1 || getComputedStyle(e).display === 'inline') && document.querySelector('.spr').scrollWidth <= document.querySelector('.spr').clientWidth + 1));
  const put = async (k, v) => { await pg.fill(`[data-sup="${k}"]`, v); await H.blur(); };
  await put('wins', '1');
  const auto = one(await pg.locator('#supauto').innerText());
  ok(`入力すると横に自動計算が出る（${auto}）`, /単独獲得 \d+件 単独率 \d+% 単独生産性 \d\.\d\d サポート生産性 \d\.\d\d/.test(auto));
  const row = await pg.evaluate(() => { const r = (e) => e.getBoundingClientRect(), p = document.querySelector('.spr'), l = r(p.querySelector('.spl')), i = r(p.querySelector('.spi')), a = [...p.querySelectorAll('.spa > span')].map(r); return { w: l.width, one: Math.abs((l.top + l.bottom) / 2 - (i.top + i.bottom) / 2) < 3, line: a.every((x) => Math.abs(x.top - a[0].top) < 2), in: a.every((x) => x.right <= r(p).right) }; });
  ok(`「自動計算」が見え、${mobile ? '入力欄の下' : '入力欄と同じ1行'}に枠内で並ぶ`, row.w > 30 && row.in && row.one === !mobile && (mobile || row.line));
  await put('wins', '1.5');
  ok('小数は保存せず、直し方を出す', (await pg.locator('#toast').innerText()).includes('整数') && (await pg.locator('[data-sup="wins"]').getAttribute('class')) === 'bad');
  await pg.reload(); await H.w(300);
  ok('入力は再読み込み後も残る', (await pg.inputValue('[data-sup="wins"]')) === '1' && one(await pg.locator('#supauto').innerText()) === auto);
  await put('wins', '99');
  ok('獲得合計を超える数は計算せずに知らせる', (await pg.locator('#supauto').innerText()).includes('超えています'));
  await put('wins', '1');
  // タブ
  const h = () => pg.evaluate(() => [document.documentElement.scrollHeight, document.querySelector('.mvp:not([hidden])').offsetHeight].join());
  const big = pg.locator('.mvbig'), h0 = await h();
  ok('最初は「行動量・転換率」で、拡大ボタンは出ない', (await pg.locator('.mvtabs [aria-selected="true"]').innerText()) === '行動量・転換率' && !(await big.isVisible()));
  await pg.click('#mvt_week');
  const wt = one(await pg.locator('#mvp_week').innerText());
  ok('「平日・土日／先週比」に平日・土日・合計と今週・先週・先週比', ['平日', '土日', '合計', '今週', '先週', '先週比'].every((x) => wt.includes(x)) && !(await big.isVisible()));
  await pg.click('#mvt_day');
  const n = await pg.locator('#mvp_day tbody tr').count();
  ok('日別明細は枠の中だけが縦に動く', n >= 10 && (await pg.locator('#mvt_day').innerText()) === `日別明細（${n}日分）` && (await pg.evaluate(() => { const e = document.querySelector('#mvp_day'); return e.scrollHeight > e.clientHeight + 20; })));
  const h1 = await h();
  ok(`タブを替えても週報の高さは変わらない（${h0} と ${h1}）`, h0.split(',')[1] === h1.split(',')[1] && Math.abs(parseInt(h0, 10) - parseInt(h1, 10)) <= (mobile ? 60 : 2));
  // 拡大表示
  const opened = async () => { await big.click(); await H.w(); };
  await opened();
  const v = await pg.evaluate(() => { const m = document.querySelector('.mvm').getBoundingClientRect(), s = document.querySelector('.mvmb'); return { in: m.left >= 0 && m.right <= innerWidth + 1 && m.top >= 0 && m.bottom <= innerHeight + 1, all: s.scrollHeight <= s.clientHeight + 1, rows: s.querySelectorAll('tbody tr').length }; });
  ok('「一覧で大きく見る」で全日分が1画面に入る', v.in && v.all && v.rows === n);
  const month31 = await pg.evaluate(() => { const m = document.querySelector('.mvm'), tb = m.querySelector('tbody'); while (tb.children.length < 31) tb.append(tb.children[0].cloneNode(true)); m.style.setProperty('--rows', 32); const s = m.querySelector('.mvmb'); return s.scrollHeight <= s.clientHeight + 1 && m.getBoundingClientRect().bottom <= innerHeight + 1; });
  ok('31日分でも縦に動かさず一望できる', month31);
  const back = async () => (await pg.locator('.mvm').count()) === 0 && (await pg.locator('#mvp_day').isVisible()) && (await pg.evaluate(() => document.activeElement.className.includes('mvbig')));
  await pg.click('.mvm button:has-text("元のサイズに戻す")'); const b1 = await back();
  await opened(); await pg.click('.mvm button:has-text("閉じる")'); const b2 = await back();
  await opened(); await pg.keyboard.press('Escape'); const b3 = await back();
  ok('元のサイズに戻す・閉じる・Escで、元のタブに戻る', b1 && b2 && b3 && (await h()) === h1);
  // 縦の長さ
  if (!mobile) {
    const box = await pg.evaluate(() => ({ last: document.querySelector('#lastsec').getBoundingClientRect().top + scrollY, a: document.querySelector('#anasec').getBoundingClientRect().top, r: document.querySelector('#reflsec').getBoundingClientRect().top, all: document.documentElement.scrollHeight }));
    ok(`課題・解決策と振り返りが横に並び、週報が短く収まる（全体 ${box.all}px、先週の約束まで ${Math.round(box.last)}px）`, Math.abs(box.a - box.r) < 2 && box.all <= 2100 && box.last <= 860);
  } else ok(`スマホの上部が200px以下（${await pg.evaluate(() => Math.round(document.querySelector('.side').offsetHeight))}px）、絞り込み・保存の状態・ログアウト・メールアドレスが切れず重ならない`, await pg.evaluate(() => {
    const q = (s) => document.querySelector('.side ' + s), r = (s) => q(s).getBoundingClientRect(), f = q('.mfil'), y = q('.sync');
    return document.querySelector('.side').offsetHeight <= 200 && f.scrollWidth <= f.clientWidth + 1 && y.scrollWidth <= y.clientWidth + 1 && y.textContent.includes('保存済み') && r('.mfil').right <= r('.sync').left && r('.sync').right <= r('.lo').left && r('.lo').right <= innerWidth && r('.em').right + 8 <= r('.snav a').left;
  }));
  // 氏名紐付け
  const mp = async () => { await pg.click('.side [data-a="mvMap"]'); await H.w(); };
  await mp();
  await pg.fill('.mpr[data-tid="t04"] [data-mp="name"]', '土屋　莉子'); await pg.fill('.mpr[data-tid="t04"] [data-mp="id"]', 'p 1');
  await pg.click('.mpm [type="submit"]');
  ok('氏名紐付け：番号の書き方が違うと保存しない', (await pg.locator('.mpm .merr').innerText()).includes('番号'));
  await pg.fill('.mpr[data-tid="t04"] [data-mp="id"]', 'p-1'); await pg.fill('.mpr[data-tid="t21"] [data-mp="id"]', 'p-1');
  await pg.click('.mpm [type="submit"]');
  ok('氏名紐付け：同じ番号は2人に使えない', (await pg.locator('.mpm .merr').innerText()).includes('同じ番号'));
  await pg.fill('.mpr[data-tid="t21"] [data-mp="id"]', ''); await pg.click('.mpm [type="submit"]'); await H.w();
  await pg.reload(); await H.w(300); await mp();
  ok('氏名紐付け：保存した内容が残る', (await pg.inputValue('.mpr[data-tid="t04"] [data-mp="name"]')) === '土屋 莉子' && (await pg.inputValue('.mpr[data-tid="t04"] [data-mp="id"]')) === 'p-1');
  const bad = await pg.evaluate(BADSCAN); await pg.keyboard.press('Escape');
  ok(`禁止記号・「＋」・時間表記がない${bad ? '（' + bad + '）' : ''}`, !bad && !(await pg.evaluate(BADSCAN)) && (await H.noHScroll()));
  await H.reset(); await H.ctx.close();
}

async function prodBreak(b, width) {
  const H = await open(b, width, `生産性内訳${width}`);
  const { pg, ok } = H;
  const txt = async (sel) => (await pg.locator(sel).first().innerText()).replace(/\s+/g, ' ');
  await H.reset();
  await H.go('#p/t22/now');
  const pc = await txt('.cards3 .nc.pnc');
  ok('生産性カードの見出しは「生産性（件数÷出勤）」', pc.includes('生産性（件数÷出勤）'));
  ok('白石 悠：今週ベースの獲得日率（今週） 0.60（3日 / 5日）', pc.includes('今週ベース') && pc.replace(/(\d) （/g, '$1（').includes('獲得日率（今週） 0.60（3日 / 5日）'));
  ok('白石 悠：単独1件、単独生産性 0.20（今週の稼働5日で割る）、単独率 33%', pc.includes('単独 1件 単独生産性 0.20 単独率 33%'));
  ok('白石 悠：上司サポートあり 2件で「サポート依存に注意」が出る', /上司サポートあり 2件[\s\S]*サポート依存に注意/.test(pc) && (await pg.locator('.cards3 .dep').count()) === 1);
  ok('白石 悠：生産性 0.47 と基準 0.59 はそのまま出る', pc.includes('0.47') && pc.includes('基準 0.59'));
  await H.go('#p/t15/now');
  const od = await txt('.cards3 .nc.pnc');
  ok('小田 湊：単独4件・上司サポートあり1件、単独率 80%で、補助依存の表示は出ない', od.includes('単独 4件') && od.includes('単独率 80%') && od.includes('上司サポートあり 1件') && !od.includes('サポート依存に注意'));
  ok('小田 湊：獲得日率が高い（5日 / 5日）', od.replace(/(\d) （/g, '$1（').includes('1.00（5日 / 5日）'));
  const seed = await pg.evaluate(() => Object.entries(window.MV.seedExternal.metrics).map(([k, m]) => [k, m.wins, m.solo, m.assist, m.winDays, m.wkWorked]));
  ok('初期データは全週で 単独と上司サポートありの合計が獲得件数、獲得できた日数は今週の稼働日数以下', seed.length > 0 && seed.every(([, w, s, a, d, wk]) => Number.isInteger(s) && Number.isInteger(a) && Number.isInteger(d) && s + a === (w || 0) && d <= wk));
  const brkTxt = pc + ' ' + od;
  ok('生産性の内訳に「＋」とAI記号がない', !/[＋]/.test(brkTxt) && !/[★☆→■□▶▷※◆◇●⇒]/.test(brkTxt));
  // 内訳の値が無いとき（以前のデータ）は未入力と出し、画面は壊れない
  await H.go('#p/t22/past');
  const past = await txt('.wd .stats');
  ok('過去の週の数字に獲得日率・単独・上司サポートありと補助依存の表示が出る', past.includes('獲得日率') && past.includes('単独') && past.includes('上司サポートあり'));
  // 月間累計（通常の人）
  await H.go('#p/t04/now').catch(() => {});
  // 広い画面で先週の振り返りが見えている
  if (width >= 1280) {
    await H.reset();
    await H.go('#p/t22/now');
    // 一番上は「今週の次の一手」と5項目の確認。先週の約束はその行かボタンを押せば1回で移れる
    const gb = await pg.locator('#gchk').boundingBox();
    ok('次の一手と5項目の確認が最初の画面の高さに収まる', gb && gb.y + gb.height <= (await pg.evaluate(() => innerHeight)));
    await pg.locator('#gr_last').click(); await H.w(900);
    const lb = await pg.locator('#lastsec').boundingBox();
    ok('先週の約束の行を押すと、先週の振り返りが画面の高さの中に収まる', lb && lb.y >= 0 && lb.y + lb.height <= (await pg.evaluate(() => innerHeight)));
    ok('横スクロールが出ない', !(await pg.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)));
  }
  await H.reset();
}

async function t18(b, width) {
  const H = await open(b, width, `精度改善${width}`);
  const { pg, ok } = H;
  const txt = async (sel) => (await pg.locator(sel).first().innerText()).replace(/\s+/g, ' ');
  await H.reset();
  await H.go('#p/t22/now');
  ok('今週の数値の見出しに「数値を編集」がある', (await pg.locator('.numh .numed').innerText()) === '数値を編集');
  await pg.locator('.numh .numed').click(); await H.w(200);
  ok('押すと編集欄が開き、ボタンは「編集を閉じる」になる', (await pg.locator('#numedp').count()) === 1 && (await pg.locator('.numh .numed').innerText()) === '編集を閉じる');
  ok('編集欄は「今週の数値」と「月間累計」に分かれている', (await pg.locator('#numedp .negl').allInnerTexts()).join(',') === '今週の数値,月間累計・目標');
  ok('今週の数値の欄は4つ、月間累計・目標の欄は8つ', (await pg.locator('#numedp .nedg[data-g="wk"] input').count()) === 4 && (await pg.locator('#numedp .nedg[data-g="mo"] input').count()) === 8);
  const st = await pg.locator('#numedp input[data-num="assist"]').evaluate((e) => { const c = getComputedStyle(e); return [c.borderTopWidth, c.borderTopColor, c.backgroundColor, c.borderTopLeftRadius].join('|'); });
  ok('入力欄は枠1px・白地・角丸6px', st === '1px|rgb(201, 214, 230)|rgb(255, 255, 255)|6px');
  ok('編集欄を開いても横スクロールが出ない', !(await pg.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)));
  const solo = pg.locator('input[data-num="assist"]');
  await solo.fill('3'); await solo.press('Tab'); await H.w(300);
  let pc = await txt('.cards3 .nc.pnc');
  ok('単独を0件にすると単独生産性0.00・単独率0%になり、サポート依存に注意が出る', pc.includes('単独 0件 単独生産性 0.00 単独率 0%') && pc.includes('サポート依存に注意'));
  const wk = pg.locator('input[data-num="wkWorked"]');
  await wk.fill('6'); await wk.press('Tab'); await H.w(300);
  pc = await txt('.cards3 .nc.pnc');
  ok('今週の稼働日数を6日にすると獲得日率は3日 / 6日で0.50', pc.replace(/(\d) （/g, '$1（').includes('獲得日率（今週） 0.50（3日 / 6日）'));
  const wins = pg.locator('input[data-num="wins"]');
  await wins.fill('1.5'); await wins.press('Tab'); await H.w(300);
  ok('件数に小数を入れると保存せず知らせる', (await pg.locator('#toast').innerText()).includes('獲得件数は整数で入れてください'));
  await pg.reload(); await H.w(300);
  await H.go('#p/t22/now');
  pc = await txt('.cards3 .nc.pnc');
  ok('編集した数値は再読み込み後も残る', pc.replace(/(\d) （/g, '$1（').includes('獲得日率（今週） 0.50（3日 / 6日）') && pc.includes('単独 0件'));
  const hw = pg.locator('#numedp details.hist');
  if (await hw.count()) { if (!(await hw.evaluate((d) => d.open))) await hw.locator('summary').click(); }
  const ht = (await pg.locator('#numedp .hw').innerText().catch(() => '')).replace(/\s+/g, ' ');
  ok('編集履歴に記入者と変更前から変更後が残る', ht.includes('片桐') && ht.includes('上司サポートあり 2件から3件') && ht.includes('今週の出勤日数 5日から6日'));
  // 月間の生産性を編集すると判定が変わる
  await H.go('#p/t15/now');
  if (!(await pg.locator('#numedp').count())) { await pg.locator('.numh .numed').click(); await H.w(200); }
  const pr = pg.locator('input[data-num="prod"]');
  await pr.fill('0.30'); await pr.press('Tab'); await H.w(300);
  ok('月間の生産性を基準より下にすると通常ではなくなる', (await pg.locator('.bh .bd.normal').count()) === 0);
  await pg.locator('.numh .numed').click(); await H.w(200);
  ok('「編集を閉じる」で編集欄が閉じる', (await pg.locator('#numedp').count()) === 0);
  await H.reset();
  await H.go('#p/t24/now');
  const mn = (await pg.locator('.mnum').innerText()).replace(/\s+/g, ' ');
  ok('月間累計の欄は月間の項目だけで、単独・上司サポートありは混ざらない', mn.includes('実稼働日数（月間）') && mn.includes('予定稼働日数（月間）') && !mn.includes('単独') && !mn.includes('上司サポートあり'));
  // 確定の必須項目
  await H.reset();
  await H.go('#p/t22/now');
  const rr = pg.locator('#lastsec .rlist .rr');
  for (let i = 0; i < (await rr.count()); i++) { const b2 = rr.nth(i).locator('.rseg button', { hasText: '○ できた' }); if (await b2.count()) { await b2.click(); await H.w(150); } }
  const cause = pg.locator('#anasec [data-b$=".pre.cause"]');
  await cause.click(); await pg.keyboard.press('Control+A'); await pg.keyboard.press('Delete'); await H.blur(); await H.w(200);
  await pg.locator('.foot [data-a="confirm"]').click(); await H.w(300);
  const tt = await pg.locator('#toast').innerText().catch(() => '');
  ok('白石 悠：本当の原因が空なら、課題・解決策（本当の原因）を挙げて確定を止める', tt.includes('未入力の項目があります：課題・解決策（本当の原因）') && (await pg.locator('.okd').count()) === 0);
  await cause.click(); await pg.keyboard.type('最後の一言は決めたが、場面ごとに使い分けられていない'); await H.blur(); await H.w(200);
  await pg.locator('.foot [data-a="confirm"]').click(); await H.w(300);
  ok('白石 悠：教育担当者の振り返りが空なら、振り返りを挙げて確定を止める（振り返りは必ず書く）', (await pg.locator('#toast').innerText().catch(() => '')).includes('教育担当者の振り返り') && (await pg.locator('.okd').count()) === 0);
  for (const k of ['chg', 'lack', 'next']) { const f = pg.locator(`[data-b="wk.t22|2026-12-14.refl.${k}"]`); if (!(await f.innerText()).trim()) { await f.click(); await pg.keyboard.type('同行のあとに毎回3つの確認をした'); await H.blur(); await H.w(150); } }
  await pg.locator('.foot [data-a="confirm"]').click(); await H.w(300);
  ok('必須項目がそろえば確定できる', (await pg.locator('.okd').count()) === 1);
  await H.reset();
}

async function t19(b, width) {
  const H = await open(b, width, `生産性2種${width}`);
  const { pg, ok } = H;
  const txt = async (sel) => (await pg.locator(sel).first().innerText()).replace(/\s+/g, ' ');
  await H.reset();
  await H.go('#p/t22/now');
  const pc = await txt('.cards3 .nc.pnc');
  ok('生産性カードに単独1件・単独生産性 0.20 と、上司サポートあり2件・サポートあり生産性 0.40 が出る', pc.includes('単独 1件 単独生産性 0.20') && pc.includes('上司サポートあり 2件 サポートあり生産性 0.40') && pc.includes('サポート依存に注意'));
  ok('画面に古い言い方（補助）が残っていない', !(await pg.locator('body').innerText()).includes('補助'));
  ok('先週の振り返りの案内文が出る', (await pg.locator('#lastsec #lguide').innerText()).trim() === '先週の面談で決めた約束が自動で並びます。○か×を選び、×のときは理由と翌週のアクションを残すと、○になるまで毎週ずっと自動で繰り越されます。削除は管理者（片桐側）のみできます。');
  const ce = pg.locator('#lastsec .rlist .rr .what .ce');
  ok('先週の約束の文が枠付きで直せる', (await ce.count()) === (await pg.locator('#lastsec .rlist .rr').count()) && (await ce.first().evaluate((e) => { const c = getComputedStyle(e); return e.isContentEditable && c.borderTopWidth === '1px' && c.borderTopColor === 'rgb(201, 214, 230)' && c.borderTopLeftRadius === '6px'; })));
  const waitRow = pg.locator('#lastsec .rlist .rr', { hasText: '検証待ち' }).first();
  if (await waitRow.count()) ok('検証待ちの表示は約束の文の編集欄の外にある', (await waitRow.locator('.what .ce .wt').count()) === 0 && (await waitRow.locator('.what .wt').count()) === 1);
  const before = (await ce.first().textContent()).trim();
  await ce.first().click(); await pg.keyboard.press('End'); await pg.keyboard.type('（言い回しを直した）'); await H.blur(); await H.w(300);
  await pg.reload(); await H.w(300);
  await H.go('#p/t22/now');
  ok('直した約束の文は再読み込み後も残る', (await pg.locator('#lastsec .rlist .rr .what .ce').first().textContent()).trim() === `${before}（言い回しを直した）`);
  const hist = await pg.evaluate(() => Object.values(JSON.parse(localStorage.getItem(Object.keys(localStorage).find((k) => localStorage.getItem(k) && localStorage.getItem(k).includes('"prom"'))) || '{}').prom || {}).some((p) => (p.log || []).some((e) => e.g === 'prom' && e.f === 'what')));
  ok('約束の文の編集が編集履歴に残る', hist);
  await H.go('#p/t22/past');
  ok('過去の週では約束の文を直せず、案内文も出ない', (await pg.locator('.wd .rr .what .ce').count()) === 0 && (await pg.locator('#lguide').count()) === 0);
  const past = await txt('.wd .stats');
  ok('過去の週に単独生産性とサポートあり生産性（今週ベース）が出る', past.includes('単独') && past.includes('単独生産性') && past.includes('上司サポートあり') && past.includes('サポートあり生産性'));
  // 数値を編集：入力中に自動計算が変わる
  await H.reset();
  await H.go('#p/t22/now');
  await pg.locator('.numh .numed').click(); await H.w(200);
  ok('数値を編集に自動計算（今週ベース）と月間の自動計算目安が出る', (await txt('#nauto_wk')) === '自動計算（今週ベース）： 単独 1件 単独生産性 0.20 上司サポートあり 2件 サポートあり生産性 0.40 獲得日率 0.60' && (await txt('#nauto_mo')).includes('自動計算目安 0.45'));
  const solo = pg.locator('input[data-num="wins"]');
  await solo.fill('5'); await H.w(150);
  ok('入力中（欄を離れる前）に単独生産性が 0.60 に変わる', (await txt('#nauto_wk')).includes('単独生産性 0.60'));
  const wk = pg.locator('input[data-num="wkWorked"]');
  await wk.click(); await pg.keyboard.press('Control+A'); await pg.keyboard.type('6'); await H.w(150);
  ok('今週の稼働日数を入力中に変えるとサポートあり生産性も計算し直す', (await txt('#nauto_wk')).includes('単独生産性 0.50') && (await txt('#nauto_wk')).includes('サポートあり生産性 0.33'));
  await wk.press('Tab'); await H.w(300);
  ok('保存した後も自動計算の表示が合っている', (await txt('#nauto_wk')).includes('サポートあり生産性 0.33'));
  // 通常の人の折りたたみの先週の振り返りにも案内文
  await H.go('#p/t25/now');
  ok('通常の人の先週の振り返りにも案内文が出る', (await pg.locator('#lguide').count()) === 1);
  if (width >= 1280) ok('横スクロールが出ない', !(await pg.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)));
  await H.reset();
}

/* ---------- T-19 追加（t488u）：先週の約束を ○／× にし、× は ○ になるまで持ち越し、削除は管理者だけ ---------- */
async function t19b(b, width) {
  const H = await open(b, width, `先週の約束${width}`);
  const { pg, ok } = H;
  const tags = (sel) => pg.locator(sel).allInnerTexts();
  await H.reset();
  await H.go('#p/t04/now');
  ok('見出しは「先週の約束」、補足は「12/7の週に決めた約束　○・×で判定」', (await pg.locator('#lastsec .sh h3').innerText()).startsWith('先週の約束') && (await pg.locator('#lastsec .sh h3 span').innerText()) === '12/7の週に決めた約束　○・×で判定' && !(await pg.locator('body').innerText()).includes('先週の振り返り'));
  ok('一部実行だった約束は「× できなかった」と「一部のみ」で出る', (await pg.locator('#lastsec .rlist .rr').nth(1).locator('.rw').innerText()) === '× できなかった' && (await pg.locator('#lastsec .rlist .rr').nth(1).locator('.ptag').innerText()) === '一部のみ');
  ok('管理者には、先週の約束と今週の約束の行ごとに「削除」ボタンを出さず、選ぶチェックだけを出す', (await pg.evaluate(() => [...document.querySelectorAll('#lastsec button, #promsec button')].filter((b) => b.textContent.trim() === '削除').length)) === 0 && (await pg.locator('.delp').count()) === 0 && (await pg.locator('#lastsec .rlist .pck input').count()) === (await pg.locator('#lastsec .rlist .rr').count()) && (await pg.locator('#promsec .pr .pck input').count()) === (await pg.locator('#promsec .pr').count()) && (await pg.locator('.selbar').count()) === 0);
  // 約束の文を直すと、自動で入れた持ち越しの文もそろう
  await H.go('#p/t21/now');
  const src = pg.locator('#lastsec .rlist .rr').nth(0);
  await src.locator('.rseg button', { hasText: '× できなかった' }).click(); await H.w(200);
  const srcId = await src.getAttribute('data-pid');
  const sce = src.locator('.what .ce');
  await sce.click(); await pg.keyboard.press('End'); await pg.keyboard.type('（言い方を直した）'); await H.blur(); await H.w(250);
  ok('先週の約束の文を直すと、自動の持ち越しの文も同じになる', await pg.evaluate((id) => { const S = JSON.parse(localStorage.getItem('merveille-weekly-mtg:v2')); const c = Object.values(S.prom).find((x) => x.carry === id); return !!c && c.what === S.prom[id].what && /（言い方を直した）$/.test(c.what); }, srcId));
  // × は ○ になるまで毎週持ち越し、持ち越し（N週目）が出る
  await H.reset();
  await H.go('#p/t04/now');
  await H.click('.wsw .ib[data-d="-1"]'); await H.click('.wsw .ib[data-d="-1"]');
  const e0 = pg.locator('#lastsec .rlist .rr').nth(0);
  await e0.locator('.rw').click(); await H.w(150);
  await e0.locator('.rseg button', { hasText: '× できなかった' }).click(); await H.w(200);
  const fill = async (loc, t) => { await loc.click(); await pg.keyboard.type(t); await H.blur(); await H.w(150); };
  if (!(await e0.locator('[data-b$=".why"]').innerText()).trim()) await fill(e0.locator('[data-b$=".why"]'), '朝の準備が間に合わなかった');
  if (!(await e0.locator('[data-b$=".next"]').innerText()).trim()) await fill(e0.locator('[data-b$=".next"]'), '前日の夕方に準備する');
  ok('11/30の週：× にすると今週の約束に持ち越し（2週目）が入る', (await tags('#promsec .pr .pw')).some((x) => x.includes('1日の訪問を計画どおり12件にする') && x.includes('持ち越し（2週目）')));
  await H.click('.wsw .ib[data-d="1"]');
  const cr = pg.locator('#lastsec .rlist .rr', { hasText: '持ち越し（2週目）' }).first();
  ok('12/7の週：先週の約束に持ち越し（2週目）が出る', (await cr.count()) === 1);
  await cr.locator('.rseg button', { hasText: '× できなかった' }).click(); await H.w(200);
  await fill(cr.locator('[data-b$=".why"]'), 'まだ準備が間に合わない');
  await fill(cr.locator('[data-b$=".next"]'), '朝礼で前日の準備を確認する');
  ok('× が続くと持ち越し（3週目）として翌週の約束に入る', (await tags('#promsec .pr .pw')).some((x) => x.includes('1日の訪問を計画どおり12件にする') && x.includes('持ち越し（3週目）')));
  await H.click('.wsw .ib[data-d="1"]');
  const c3 = pg.locator('#lastsec .rlist .rr', { hasText: '持ち越し（3週目）' }).first();
  ok('12/14の週：先週の約束に持ち越し（3週目）が出る', (await c3.count()) === 1);
  await c3.locator('.rseg button', { hasText: '○ できた' }).click(); await H.w(200);
  ok('○ できたにすると持ち越しは止まる', !(await tags('#promsec .pr .pw')).some((x) => x.includes('1日の訪問を計画どおり12件にする')));
  // 削除：確認してから消し、記録が残る
  const before = await pg.locator('#promsec .pr').count();
  const dname = (await pg.locator('#promsec .pr').first().locator('.pt').innerText()).trim();
  await pg.locator('#promsec .pr').first().locator('.pck input').click(); await H.w(200);
  ok('約束にチェックを入れると「選択した1件を削除」「選択を外す」のバーが出る', (await pg.locator('#promsec .selbar [data-a="pDelSel"]').innerText()) === '選択した1件を削除' && (await pg.locator('#promsec .selbar [data-a="pClr"]').innerText()) === '選択を外す');
  await pg.locator('#promsec .selbar [data-a="pDelSel"]').click(); await H.w(200);
  ok('削除は確認の画面を出す（消す約束の文・キャンセル・削除する）', (await pg.locator('.mdl').innerText()).includes('選択した約束を削除しますか') && (await pg.locator('.mdl .mdlist').innerText()).includes(dname) && (await pg.locator('.mdl [data-m="no"]').innerText()) === 'キャンセル' && (await pg.locator('.mdl [data-m="ok"]').innerText()) === '削除する');
  await pg.locator('.mdl [data-m="no"]').click(); await H.w(200);
  ok('「キャンセル」なら消えない', (await pg.locator('#promsec .pr').count()) === before);
  await pg.locator('#promsec .selbar [data-a="pClr"]').click(); await H.w(200);
  ok('「選択を外す」でチェックとバーが消える', (await pg.locator('.selbar').count()) === 0 && (await pg.locator('#promsec .pck input:checked').count()) === 0);
  await pg.locator('#promsec .pr').first().locator('.pck input').click(); await H.w(200);
  await pg.locator('#promsec .selbar [data-a="pDelSel"]').click(); await H.w(200);
  await pg.locator('.mdl [data-m="ok"]').click(); await H.w(300);
  await pg.reload(); await H.w(300);
  ok('「削除する」で約束が消え、再読み込み後も戻らない', (await pg.locator('#promsec .pr').count()) === before - 1 && !(await tags('#promsec .pr .pt')).includes(dname));
  ok('削除の記録が残る', await pg.evaluate((n) => { const S = JSON.parse(localStorage.getItem('merveille-weekly-mtg:v2')); return ((S.master.log || {}).t04 || []).some((e) => e.text.includes(`約束「${n}」を削除`)) && Object.entries(S.wk).some(([k, r]) => k.startsWith('t04') && (r.log || []).some((e) => e.g === 'prom' && e.text.includes('を削除'))); }, dname));
  if (width >= 1280) ok('先週の約束の画面で横スクロールが出ない', !(await pg.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)));
  await H.reset();
  await H.ctx.close();
  // 管理者以外：削除は出さず、持ち越しには「削除は管理者のみ」
  {
    const { ctx, pg: q } = await page(b, { width, user: 'kawamura@example.com', name: '河村', tag: `先週の約束・河村${width}` });
    const ok2 = okf(`先週の約束・河村${width}`);
    await q.goto(`${ORIGIN}/index.html`);
    await q.evaluate(() => localStorage.setItem('__fakefs', JSON.stringify({ 'invites/kawamura@example.com': { email: 'kawamura@example.com', name: '河村' } })));
    await q.goto(`${ORIGIN}/index.html#p/t04/now`); await q.reload(); await q.waitForTimeout(1200);
    ok2('管理者以外には削除のチェックも「削除」も出ない', (await q.locator('.delp, .pck, .selbar').count()) === 0 && (await q.locator('#lastsec .rlist .rr').count()) > 0);
    ok2('管理者以外には、持ち越しの約束に「削除は管理者のみ」と出る', (await q.locator('#promsec .pr .delno', { hasText: '削除は管理者のみ' }).count()) >= 1);
    await ctx.close();
  }
}

/* ---------- T-20（t489u）：上の数値を変えると下の関連数値が自動で変わり、直接入力した欄は手動として残す ---------- */
async function t20(b, width) {
  const H = await open(b, width, `数値の自動連動${width}`);
  const { pg, ok } = H;
  const vals = () => pg.evaluate(() => Object.fromEntries([...document.querySelectorAll('#numedp input[data-num]')].map((i) => [i.dataset.num, i.value])));
  const nel = (k) => pg.locator(`#numedp .nef:has(input[data-num="${k}"]) .nel`);
  const setv = async (k, v) => { const i = pg.locator(`input[data-num="${k}"]`); await i.fill(v); await i.press('Tab'); await H.w(300); };
  const openEd = async (id) => { await H.go(`#p/${id}/now`); if (!(await pg.locator('#numedp').count())) { await pg.locator('.numh .numed').click(); await H.w(200); } };
  const logs = (id) => pg.evaluate((id) => { const S = JSON.parse(localStorage.getItem('merveille-weekly-mtg:v2')); return Object.entries(S.wk || {}).filter(([k]) => k.startsWith(id)).flatMap(([, r]) => (r.log || []).filter((e) => e.g === 'num').map((e) => e.text)); }, id);
  const noScroll = async () => !(await pg.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1));
  await H.reset();
  await openEd('t21');
  let v = await vals();
  ok('開いただけでは保存済みの数値は変わらない（今週2件、今月3件、生産性0.33）', v.wins === '2' && v.cum === '3' && v.prod === '0.33');
  ok('自動で変わる欄には控えめな「自動」が出る', (await pg.locator('#numedp .neauto').count()) === 4 && (await pg.locator('#numedp .neman').count()) === 0);
  ok('数値を編集の下に自動で変わることの案内が出る', (await pg.locator('#numedp .nehint').innerText()).trim() === '今週の数値は今週1週間分だけを入れます。月の合計は下の月間累計・目標に入れます。上の数値を変えると下の関連数値も自動で変わります');
  // 1. 獲得件数を変えると 今月の獲得件数、生産性、着地予測 が続けて変わる
  await setv('wins', '5');
  v = await vals();
  ok('獲得件数を5件にすると今月の獲得件数6件、生産性0.55、着地予測9件に自動で変わる', v.wins === '5' && v.cum === '6' && v.prod === '0.55' && v.fc === '9');
  const tt = await pg.locator('#toast').innerText().catch(() => '');
  ok('知らせに自動で変わった数値が出る', tt.includes('獲得件数を5件にしました') && tt.includes('自動反映：今月の獲得件数6件、生産性0.55、着地予測9件'));
  ok('自動で変わった数値は編集履歴に「自動反映」として残る', (await logs('t21')).some((x) => x === '今月の獲得件数 3件から6件（自動反映）'));
  ok('自動で変わっても欄は「自動」のまま', (await pg.locator('#numedp .neman').count()) === 0);
  if (width === 1280) { await pg.setViewportSize({ width: 1440, height: 900 }); await H.w(200); await pg.locator('#toast .x, #toast button').first().click({ timeout: 1500 }).catch(() => {}); await H.w(400); await pg.locator('#numedp').screenshot({ path: '/workspace/weekly-mtg-verify21/t20-1-auto-cascade.png' }); await pg.setViewportSize({ width, height: 900 }); }
  ok('数値を編集を開いても横スクロールが出ない', await noScroll());
  // 2. 今週の稼働日数を変えると 実稼働日数（月間）、生産性、着地予測 が変わる
  await setv('wkWorked', '7');
  v = await vals();
  ok('今週の稼働日数を7日にすると実稼働日数（月間）13日、生産性0.46、着地予測8件に自動で変わる', v.worked === '13' && v.prod === '0.46' && v.fc === '8');
  // 3. 生産性を直接入れると手動になり、上の数値を変えても上書きされない
  await setv('prod', '0.90');
  ok('生産性を直接入れると「手動」と「自動に戻す」が出る', (await nel('prod').locator('.neman').innerText()) === '手動' && (await nel('prod').locator('[data-a="numauto"]').innerText()) === '自動に戻す');
  v = await vals();
  ok('生産性を直接入れると着地予測は手動の生産性から計算する（0.90×17日で15件）', v.fc === '15');
  if (width === 1280) { await pg.setViewportSize({ width: 1440, height: 900 }); await H.w(200); await pg.locator('#toast .x, #toast button').first().click({ timeout: 1500 }).catch(() => {}); await H.w(400); await pg.locator('#numedp').screenshot({ path: '/workspace/weekly-mtg-verify21/t20-2-manual-override.png' }); await pg.setViewportSize({ width, height: 900 }); }
  await setv('assist', '3');
  v = await vals();
  ok('手動にした生産性は、上司サポートありを変えても上書きされない', v.wins === '5' && v.cum === '6' && v.prod === '0.90' && v.fc === '15');
  await pg.reload(); await H.w(400);
  await openEd('t21');
  ok('手動の指定は再読み込み後も残る', (await nel('prod').locator('.neman').count()) === 1 && (await vals()).prod === '0.90');
  // 4. 自動に戻す
  await pg.locator('[data-a="numauto"][data-num="prod"]').click(); await H.w(300);
  v = await vals();
  ok('「自動に戻す」で生産性は今月の獲得件数÷実稼働日数（月間）に戻り、着地予測も計算し直す', v.prod === '0.46' && v.fc === '8');
  ok('「自動に戻す」のあと「手動」は消え、「自動」に戻る', (await nel('prod').locator('.neman').count()) === 0 && (await nel('prod').locator('.neauto').count()) === 1);
  ok('「自動に戻す」が編集履歴に残る', (await logs('t21')).some((x) => x.includes('生産性を自動に戻しました')));
  if (width === 1280) { await pg.setViewportSize({ width: 1440, height: 900 }); await H.w(200); await pg.locator('#toast .x, #toast button').first().click({ timeout: 1500 }).catch(() => {}); await H.w(400); await pg.locator('#numedp').screenshot({ path: '/workspace/weekly-mtg-verify21/t20-3-after-reset.png' }); await pg.setViewportSize({ width, height: 900 }); }
  // 獲得件数は直接入れる欄で、「手動」「自動に戻す」は出ない
  await setv('wins', '9');
  await setv('assist', '2');
  v = await vals();
  ok('獲得件数は直接入れる欄で、上司サポートありを変えても獲得件数は変わらず「手動」「自動」も出ない', v.wins === '9' && (await nel('wins').locator('.neman').count()) === 0 && (await nel('wins').locator('.neauto').count()) === 0 && (await pg.locator('#numedp input[data-num="solo"]').count()) === 0);
  // 5 と 6. 今月が今週を下回る状態
  await H.reset();
  await openEd('t21');
  await setv('cum', '1');
  ok('今月の獲得件数を今週より少なく直接入れると、止めずに知らせる', (await pg.locator('#newarn').isVisible()) && (await pg.locator('#newarn').innerText()).includes('今月の獲得件数1件が、今週の獲得件数2件を下回っています'));
  await setv('wins', '4');
  v = await vals();
  ok('今月の獲得件数を手動にしているときは、獲得件数を変えても今月の獲得件数は変わらない', v.wins === '4' && v.cum === '1');
  await pg.locator('[data-a="numauto"][data-num="cum"]').click(); await H.w(300);
  ok('今月の獲得件数の「自動に戻す」で今週の獲得件数を下回らない値に戻る', (await vals()).cum === '4');
  await H.reset();
  await openEd('t21');
  await setv('worked', '2');
  ok('実稼働日数（月間）を今週の稼働日数より少なく直接入れると、止めずに知らせる', (await pg.locator('#newarn').isVisible()) && (await pg.locator('#newarn').innerText()).includes('実稼働日数（月間）2日が、今週の出勤日数5日を下回っています'));
  await H.reset();
  await openEd('t21');
  await setv('wins', '5'); await setv('cum', '3');
  v = await vals();
  ok('今週5件、今月3件の食い違いは、今月の獲得件数が手動なら残る', v.cum === '3');
  await pg.locator('[data-a="numauto"][data-num="cum"]').click(); await H.w(300);
  ok('自動に戻すと今月の獲得件数は今週の獲得件数以上になる', Number((await vals()).cum) >= 5);
  await H.reset();
  await openEd('t21');
  await setv('wins', '5'); await setv('cum', '3');
  await pg.locator('[data-a="numauto"][data-num="cum"]').click(); await H.w(300);
  await setv('wins', '6');
  v = await vals();
  ok('獲得件数を変えると、今月の獲得件数が今週を下回らないように自動で直る', v.wins === '6' && Number(v.cum) >= 6);
  // 7. 記号
  const body = await pg.locator('#numedp').innerText();
  ok('数値を編集に禁止記号と「＋」がない', !/[★☆→■□▶▷※◆◇●＋]/.test(body));
  ok('数値を編集を開いても横スクロールが出ない（手動の表示あり）', await noScroll());
  await H.reset();
  await H.ctx.close();
}


/* ---------- T-21：着地予測の数字を半円の下へ、単独は獲得件数から上司サポートありを引いて出す、数字の食い違いの注意 ---------- */
async function t21(b, width) {
  const H = await open(b, width, `着地予測と上司サポート${width}`);
  const { pg, ok } = H;
  const wt = (ms = 250) => pg.waitForTimeout(ms);
  const go = H.go;
  const reset = H.reset;
  const txt = async (sel) => (await pg.locator(sel).first().innerText().catch(() => '')).replace(/\s+/g, ' ');
  const noScroll = async () => !(await pg.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1));
  const vals = () => pg.evaluate(() => Object.fromEntries([...document.querySelectorAll('#numedp input[data-num]')].map((i) => [i.dataset.num, i.value])));
  const setv = async (k, v) => { const i = pg.locator(`input[data-num="${k}"]`); await i.fill(v); await i.press('Tab'); await wt(350); };
  const openEd = async (id) => { await go(`#p/${id}/now`); if (!(await pg.locator('#numedp').count())) { await pg.locator('.numh .numed').click(); await wt(); } };
  const closeEd = async () => { if (await pg.locator('#numedp').count()) { await pg.locator('.numh .numed').click(); await wt(); } };
  await reset();
    const tids = ['t21', 't04', 't22', 't23', 't24', 't25', 't26', 't15'];
    const bad = [];
    for (const id of tids) { await go(`#p/${id}/now`); if (await pg.locator('#numnote').count()) bad.push(id + ':' + (await txt('#numnote'))); }
    ok(`初期データで数字の確認の注意が出ない（${tids.length}名）${bad.length ? ' ' + bad.join(' / ') : ''}`, bad.length === 0);
    for (const id of ['t22', 't21', 't04', 't15']) {
      await go(`#p/${id}/now`);
      const g = await pg.evaluate(() => { const svg = document.querySelector('.cards3 .gw svg.gauge'), tx = document.querySelector('.cards3 .gw > div'), nc = document.querySelector('.cards3 > .nc:nth-child(2)'), c1 = document.querySelector('.cards3 > .nc:first-child'); if (!svg || !tx) return null; const a = svg.getBoundingClientRect(), t = tx.getBoundingClientRect(), n = nc.getBoundingClientRect(), c = c1.getBoundingClientRect(); return { top: t.top, bottom: a.bottom, right: t.right, nleft: n.left, cright: c.right, text: tx.innerText.replace(/\s+/g, ' ') }; });
      ok(`${id}：着地予測の数字が半円の下にあり、生産性カードに重ならない（${g ? g.text : 'なし'}）`, g && g.top >= g.bottom - 2 && (width <= 820 ? g.right <= g.cright + 1 : g.right <= g.nleft + 1 && g.right <= g.cright + 1));
    }
    await go('#p/t22/now');
    await pg.evaluate(() => { const el = document.querySelector('.cards3 .gw > div'); el.querySelector('b.big').textContent = '100'; el.querySelector('.unit').textContent = '/ 目標 80件'; });
    const g2 = await pg.evaluate(() => { const tx = document.querySelector('.cards3 .gw > div'), n = document.querySelector('.cards3 > .nc:nth-child(2)'), svg = document.querySelector('.cards3 .gw svg.gauge'); return { right: tx.getBoundingClientRect().right, nleft: n.getBoundingClientRect().left, top: tx.getBoundingClientRect().top, bottom: svg.getBoundingClientRect().bottom }; });
    ok(`100 / 目標 80件 でも下に収まり重ならない`, (width <= 820 || g2.right <= g2.nleft + 1) && g2.top >= g2.bottom - 2);
    ok(`横スクロールなし`, await noScroll());
    await reset(); await openEd('t22');
    const wkKeys = await pg.evaluate(() => [...document.querySelectorAll('#numedp .nedg[data-g="wk"] input[data-num]')].map((i) => i.dataset.num));
    const wkLabels = (await pg.locator('#numedp .nedg[data-g="wk"] .nel').allInnerTexts()).map((x) => x.trim());
    ok(`単独の入力欄がなく、今週の数値は4つ（${wkKeys.join(',')}）`, wkKeys.join(',') === 'wkWorked,wins,assist,winDays' && wkLabels.join(',') === '今週の出勤日数,今週の獲得件数,うち上司サポートあり,今週、契約できた日数' && !(await pg.locator('#numedp').innerText()).includes('単独（サポートなし）'));
    ok(`獲得件数に手動・自動の表示がない`, (await pg.locator('#numedp .nef:has(input[data-num="wins"]) .nel em').count()) === 0);
    await setv('wins', '10'); await setv('assist', '2');
    const aw = await txt('#nauto_wk'); const pc = await txt('.cards3 .nc.pnc');
    const wk = Number((await vals()).wkWorked);
    const sp = (8 / wk).toFixed(2), ap = (2 / wk).toFixed(2);
    ok(`獲得件数10・上司サポートあり2で 自動計算に 単独 8件・単独生産性 ${sp}・上司サポートあり 2件・サポートあり生産性 ${ap}（${aw}）`, aw.includes('単独 8件') && aw.includes(`単独生産性 ${sp}`) && aw.includes('上司サポートあり 2件') && aw.includes(`サポートあり生産性 ${ap}`));
    ok(`生産性カードに 単独 8件・単独率 80%・上司サポートあり 2件（${pc}）`, pc.includes(`単独 8件 単独生産性 ${sp} 単独率 80%`) && pc.includes(`上司サポートあり 2件 サポートあり生産性 ${ap}`));
    await pg.locator('input[data-num="assist"]').fill('4'); await wt(150);
    ok(`上司サポートありを入力中に変えると単独が 6件 に変わる`, (await txt('#nauto_wk')).includes('単独 6件'));
    await pg.locator('input[data-num="assist"]').fill('2'); await pg.locator('input[data-num="assist"]').press('Tab'); await wt(300);
    await reset(); await openEd('t21');
    const v0 = await vals();
    await setv('wins', '5');
    const v1 = await vals();
    ok(`獲得件数を変えると今月の獲得件数・生産性・着地予測が自動で変わる（${JSON.stringify(v0)} から ${JSON.stringify(v1)}）`, v1.wins === '5' && Number(v1.cum) === Number(v0.cum) + 3 && Math.abs(Number(v1.prod) - Math.round(Number(v1.cum) / Number(v1.worked) * 100) / 100) < 0.001 && Number(v1.fc) === Math.round(Number(v1.prod) * Number(v1.planned)));
    ok(`獲得件数に手動の表示が出ない`, (await pg.locator('#numedp .nef:has(input[data-num="wins"]) .neman').count()) === 0);
    await setv('cum', '4');
    ok(`今月の獲得件数を直接入れると手動になる`, (await pg.locator('#numedp .nef:has(input[data-num="cum"]) .neman').count()) === 1);
    await pg.locator('[data-a="numauto"][data-num="cum"]').click(); await wt(350);
    ok(`自動に戻すで今月の獲得件数が自動に戻る`, (await pg.locator('#numedp .nef:has(input[data-num="cum"]) .neman').count()) === 0 && Number((await vals()).cum) >= 5);
    await reset(); await openEd('t22');
    await setv('wkWorked', '15'); await setv('worked', '21'); await setv('planned', '17'); await setv('assist', '5'); await setv('wins', '3'); await setv('inHome', '200');
    const ew = await txt('#newarn');
    const need = ['今週の出勤日数15日が7日を超えています', '実稼働日数（月間）21日が、予定稼働日数（月間）17日を超えています', '上司サポートあり5件が、獲得件数3件を超えています', '宅内商談件数200件が、対面件数'];
    ok(`編集欄の下に警告が出る（${ew}）`, (await pg.locator('#newarn').isVisible()) && need.every((x) => ew.includes(x)));
    ok(`上司サポートが超過のとき単独は未算出`, (await txt('.cards3 .nc.pnc')).includes('未算出（上司サポートが超過）'));
    await closeEd();
    const nw = await txt('#numnote');
    ok(`編集欄を閉じても数字のカードの下に警告が出る（${nw}）`, (await pg.locator('#numnote').isVisible().catch(() => false)) && need.every((x) => nw.includes(x)) && (await pg.evaluate(() => { const c = document.querySelector('.cards3'), n = document.querySelector('#numnote'); return n && c && n.getBoundingClientRect().top >= c.getBoundingClientRect().bottom - 1; })));
    await openEd('t22'); await setv('winDays', '9'); await closeEd();
    const nw2 = await txt('#numnote');
    ok(`獲得できた日数の警告（${nw2}）`, nw2.includes('契約できた日数9日が') && nw2.includes('件を超えています'));
    ok(`警告に禁止記号と「＋」がない`, !/[★☆→■□▶▷※◆◇●＋]/.test(nw2 + ew));
    ok(`警告表示でも横スクロールなし`, await noScroll());
    await reset(); await go('#p/t22/now');
    const body = await pg.locator('body').innerText();
    ok(`画面に先輩サポートあり・単独（サポートなし）が残っていない`, !body.includes('先輩サポートあり') && !body.includes('単独（サポートなし）'));
  await H.ctx.close();
}

/* T-22 人を追加と数値を編集の分かりやすさ：入社日の年月日、配属・ラベルと主担当の共通の選択肢（追加・削除）、
 * 新人の月間目標はMV日報から入れる（手で直した値を優先）、数値を編集の月間目標、予定稼働日数（月間）の引き継ぎ、今週と月間の言葉、注意をすぐ出す */
async function t22(b, width) {
  const H = await open(b, width, `新人追加と数値編集${width}`);
  const { pg, ok } = H;
  const mobile = width < 500;
  const wt = (ms = 250) => pg.waitForTimeout(ms);
  const go = H.go;
  const st = () => pg.evaluate(() => JSON.parse(localStorage.getItem('merveille-weekly-mtg:v2')));
  const meta = async () => (await pg.locator('.bh .meta').innerText()).replace(/\s+/g, ' ');
  const txt = async (sel) => (await pg.locator(sel).first().innerText().catch(() => '')).replace(/\s+/g, ' ');
  const BAD = /[★☆→■□▶▷※⇒◆◇●＋]/;
  const filt = async () => (await pg.locator('.mfil button').allInnerTexts()).join(',');
  const openEd = async (id) => { await go(`#p/${id}/now`); if (!(await pg.locator('#numedp').count())) { await pg.locator('.numh .numed').click(); await wt(); } };
  const editState = async (fn) => { await pg.evaluate(fn); await pg.reload(); await wt(300); };
  await H.reset();

  // 1) 入社日：カレンダーで年月日、表示は 2027/1/5。以前の短い書き方もそのまま出す
  await go('#p/t24/info');
  const ji = pg.locator('input[aria-label="入社日"]');
  ok('基本情報の入社日はカレンダーで年月日を選ぶ欄', (await ji.getAttribute('type')) === 'date');
  await ji.fill('2027-01-05'); await wt(350);
  ok(`入社日 2027-01-05 は見出しで「入社 2027/1/5」（${await meta()}）`, (await meta()).includes('入社 2027/1/5') && (await st()).master.edits.t24.join === '2027-01-05');
  await editState(() => { const s = JSON.parse(localStorage.getItem('merveille-weekly-mtg:v2')); s.master.edits.t24.join = '11/2'; localStorage.setItem('merveille-weekly-mtg:v2', JSON.stringify(s)); });
  ok('以前の短い書き方 11/2 はそのまま「入社 11/2」と出て壊れない', (await meta()).includes('入社 11/2') && (await pg.locator('.dtold').innerText()).includes('11/2'));
  await editState(() => { const s = JSON.parse(localStorage.getItem('merveille-weekly-mtg:v2')); s.master.edits.t24.join = '2027/1'; localStorage.setItem('merveille-weekly-mtg:v2', JSON.stringify(s)); });
  ok(`「2027/1」の文字は 1/3 などに化けず、そのまま出る（${await meta()}）`, (await meta()).includes('入社 2027/1') && !(await meta()).includes('1/3'));
  await H.reset(); await go('#p/t24/now');
  ok(`試作の新人の入社日は年月日で出る（${await meta()}）`, (await meta()).includes('入社 2026/8/3'));

  // 2) 所属の箱・区分ラベル・主担当の共通の選択肢（月間目標と基準の画面にいつも出る）
  await go('#targets');
  const dl = async () => (await pg.locator('.opsec .oped[data-k="dept"] .opv').allInnerTexts());
  const ml = async () => (await pg.locator('.opsec .oped[data-k="main"] .opv').allInnerTexts());
  ok(`箱と区分ラベルの選択肢が別々に並ぶ（${(await dl()).join(',')}）`, (await pg.locator('.opsec .oped[data-k="label"] .opv').allInnerTexts()).join(',') === 'インハウス,協力店,協力会社' && (await dl()).includes('新人A') && !(await dl()).includes('インハウス'));
  ok(`主担当の選択肢は原・河村・片桐（${(await ml()).join(',')}）`, (await ml()).join(',') === '原,河村,片桐');
  await pg.locator('.opsec .oped[data-k="dept"] .opin').fill('外部研修'); await pg.locator('.opsec .oped[data-k="dept"] [data-a="optAdd"]').click(); await wt(400);
  ok('箱の選択肢を追加でき、保存される', (await dl()).includes('外部研修') && (await st()).master.opts.dept.includes('外部研修'));
  await pg.locator('.opsec .oped[data-k="dept"] .opin').fill('外部研修'); await pg.locator('.opsec .oped[data-k="dept"] .opin').press('Enter'); await wt(300);
  ok('同じ名前は2つ入らない（知らせが出る）', (await dl()).filter((x) => x === '外部研修').length === 1 && (await pg.locator('#toast', { hasText: 'すでに選択肢にあります' }).count()) === 1);
  const od = pg.locator('.opsec .oped[data-k="dept"]');
  ok('選択肢には1件ずつの「削除」ボタンがなく、チェックだけが並ぶ（選ぶまで削除の操作は出ない）', (await pg.locator('.oped [data-a="optDel"], .oped .opdel').count()) === 0 && (await pg.evaluate(() => [...document.querySelectorAll('.oped button')].filter((b) => b.textContent.trim() === '削除').length)) === 0 && (await od.locator('.opl input[type="checkbox"][data-a="opSel"]').count()) === (await od.locator('.opl li').count()) && (await pg.locator('.opbar, .opcf').count()) === 0);
  await od.locator('[data-a="opSel"][data-v="外部研修"]').click(); await wt(250);
  ok('チェックを入れると「選択した1件を削除」と「選択を外す」が出る', (await od.locator('.opbar [data-a="opAsk"]').innerText()) === '選択した1件を削除' && (await od.locator('.opbar [data-a="opClr"]').innerText()) === '選択を外す' && (await od.locator('[data-a="opSel"][data-v="外部研修"]').isChecked()));
  await od.locator('.opbar [data-a="opAsk"]').click(); await wt(250);
  ok('削除の前に、選んだ名前と「キャンセル」「削除する」の確認が出る（ブラウザの確認窓ではない）', (await od.locator('.opcf').innerText()).includes('外部研修') && (await od.locator('.opcf [data-a="opNo"]').innerText()) === 'キャンセル' && (await od.locator('.opcf [data-a="opDo"]').innerText()) === '削除する');
  await od.locator('.opcf [data-a="opNo"]').click(); await wt(250);
  ok('キャンセルなら消えない', (await dl()).includes('外部研修') && (await od.locator('.opcf').count()) === 0);
  await od.locator('.opbar [data-a="opAsk"]').click(); await wt(250);
  await od.locator('.opcf [data-a="opDo"]').click(); await wt(400);
  ok('箱の選択肢を削除できる', !(await dl()).includes('外部研修') && !(await st()).master.opts.dept.includes('外部研修'));
  ok('使われている選択肢には「2名が使用中」と出る（河村）', (await txt('.opsec .oped[data-k="main"] li:nth-child(2)')).includes('2名が使用中'));
  const om = pg.locator('.opsec .oped[data-k="main"]');
  await om.locator('[data-a="opSel"][data-v="河村"]').click(); await wt(250);
  await om.locator('.opbar [data-a="opAsk"]').click(); await wt(250);
  ok('使用中の選択肢を消す確認には「削除しても、いま設定している人の登録はそのまま残ります」と出る', (await om.locator('.opcf').innerText()).includes('削除しても、いま設定している人の登録はそのまま残ります'));
  await om.locator('.opcf [data-a="opDo"]').click(); await wt(400);
  const s2 = await st();
  ok('使用中の主担当（河村）を削除しても、その2名の登録はそのまま残り、そう知らせる', !s2.master.opts.main.includes('河村') && (await pg.evaluate(() => window.MV.DataSource.trainees().filter((t) => t.main === '河村').length)) === 2 && (await pg.locator('#toast', { hasText: '2名の登録はそのまま残ります' }).count()) === 1);
  ok(`左の絞り込みも選択肢に合わせて変わる（${await filt()}）`, (await filt()) === '全員,重点のみ');
  await go('#p/t23/info');
  ok('基本情報では、削除した主担当を使っている人の値がそのまま残って見える', (await pg.locator('select[aria-label="主担当"]').inputValue()) === '河村' && (await txt('select[aria-label="主担当"] option:checked')).includes('選択肢から削除済み') && (await meta()).includes('主担当 河村'));
  await pg.locator('.osel [data-a="optOpen"][data-k="main"]').click(); await wt();
  ok('基本情報の主担当の横に「選択肢を編集」があり、押すと一覧と追加の欄が開く', (await pg.locator('.info .oped[data-k="main"] .opin').count()) === 1 && (await pg.locator('.info .oped[data-k="main"] [data-a="optAdd"]').innerText()) === '追加');
  await pg.locator('.info .oped[data-k="main"] .opin').fill('河村'); await pg.locator('.info .oped[data-k="main"] [data-a="optAdd"]').click(); await wt(400);
  ok(`戻すと絞り込みにも河村が戻る（${await filt()}）`, (await filt()) === '全員,原,河村,重点のみ' && (await pg.locator('select[aria-label="主担当"]').inputValue()) === '河村');
  ok('所属の箱の横に「箱を管理」、区分ラベルの横に「選択肢を編集」', (await pg.locator('select[aria-label="所属の箱（課・部署）"]').inputValue()) === '新人E' && (await pg.locator('.osel [data-a="boxOrg"]').innerText()) === '箱を管理' && (await pg.locator('select[aria-label="区分ラベル"]').inputValue()) === 'インハウス' && (await pg.locator('.osel [data-a="optOpen"][data-k="label"]').innerText()) === '選択肢を編集');
  ok('選択肢の画面に禁止記号と「＋」がない', !BAD.test(await pg.locator('body').innerText()));

  // 3) 人を追加：12月の月間目標の欄はなく、空のまま登録。入社日は年月日
  await pg.locator('.side [data-a="addT"]').click(); await wt();
  const f = pg.locator('.modal form.af');
  ok('人を追加に「12月の月間目標」の欄がない', (await f.locator('[name="tg"]').count()) === 0 && !(await f.innerText()).includes('月の月間目標'));
  ok('人を追加の案内は1つだけ（MV日報の計画）', (await f.locator('.aftg').count()) === 1 && (await f.locator('.aftg').innerText()).includes('MV日報の計画から自動で入ります'));
  await f.locator('[data-m="opt"][data-k="main"]').click(); await wt();
  ok('フォームの中で主担当の選択肢が開く（原・河村・片桐）', (await f.locator('.afed[data-k="main"] .opv').allInnerTexts()).sort().join(',') === ['原', '河村', '片桐'].sort().join(','));
  await f.locator('[data-m="opt"][data-k="main"]').click(); await wt();
  await f.locator('[name="name"]').fill('テスト太郎');
  await f.locator('[name="dept"]').selectOption('新人A'); await f.locator('[name="label"]').selectOption('インハウス');
  await f.locator('[name="join"]').fill('2027-01-05');
  await f.locator('[name="main"]').selectOption('片桐');
  ok('人を追加のフォームに禁止記号と「＋」がない', !BAD.test(await f.innerText()));
  await f.locator('button[type="submit"]').click(); await wt(450);
  const s3 = await st(), nid = Object.keys(s3.master.added).find((k) => s3.master.added[k].name === 'テスト太郎');
  ok(`追加した人の見出しは「インハウス、新人A 入社 2027/1/5(火) 主担当 片桐」（${await meta()}）`, (await meta()) === 'インハウス新人A 入社 2027/1/5(火) 主担当 片桐');
  ok('月間目標は今月も入社した月も空のまま', s3.master.targets[`${nid}|2026-12`] == null && s3.master.targets[`${nid}|2027-01`] == null);
  ok('試作の新人の月間目標は変えない（岡 美月は11件）', s3.master.targets['t24|2026-12'] === undefined || s3.master.targets['t24|2026-12'] === 11);

  // 4) 数値を編集：見出し、月間目標の欄、今週と月間の区別
  await openEd(nid);
  const wkl = (await pg.locator('#numedp .nedg[data-g="wk"] .nel').allInnerTexts()).map((x) => x.trim());
  ok(`今週の数値の見出し（${wkl.join(',')}）`, wkl.join(',') === '今週の出勤日数,今週の獲得件数,うち上司サポートあり,今週、契約できた日数');
  const wkh = await pg.locator('#numedp .nedg[data-g="wk"] .nehs').allInnerTexts();
  ok(`今週の数値の短い説明（${wkh.join(',')}）`, wkh.join(',') === '1〜7日,成約の合計（1日に2件以上も合算）,獲得件数の内数,1件以上取れた日（同じ日に2件以上でも1日）' && (await pg.locator('input[data-num="wkWorked"]').getAttribute('placeholder')) === '1〜7日');
  const mol = (await pg.locator('#numedp .nedg[data-g="mo"] .nel').allInnerTexts()).map((x) => x.replace(/自動に戻す|手動|自動/g, '').trim());
  ok(`月間累計・目標の見出し（${mol.join(',')}）`, mol.join(',') === '月間目標（件数）,予定稼働日数（月間）,実稼働日数（月間）,今月の獲得件数,生産性,着地予測,対面件数,宅内商談件数');
  ok('数値を編集に「獲得できた日数」「12月の」がない', !(await txt('#numedp')).includes('獲得できた日数') && !(await txt('#numedp')).includes('12月の'));
  ok('予定稼働日数（月間）は月初に1回で引き継がれる旨の案内', (await txt('#numedp')).includes('予定稼働日数（月間）は月初に1回入れれば他の週にも引き継がれます'));
  const tgi = pg.locator('#numedp input[data-tg]');
  ok('月間目標（件数）の欄は、MV日報の計画が入るまで空', (await tgi.inputValue()) === '');
  // 今週の出勤日数に21と入れると、保存の前からすぐ注意が出て、画面を動かさずに見える
  const wki = pg.locator('input[data-num="wkWorked"]');
  await wki.scrollIntoViewIfNeeded(); await wki.fill('21'); await wt(200);
  const inView = async () => pg.evaluate(() => { const r = document.getElementById('newarn').getBoundingClientRect(); return !document.getElementById('newarn').hidden && r.height > 0 && r.top >= 0 && r.bottom <= innerHeight; });
  const inp = await pg.evaluate(() => { const r = document.querySelector('input[data-num="wkWorked"]').getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; });
  const dbg = await pg.evaluate(() => { const a = document.getElementById('newarn').getBoundingClientRect(), b = document.querySelector('input[data-num="wkWorked"]').getBoundingClientRect(); return `warn ${Math.round(a.top)}-${Math.round(a.bottom)} input ${Math.round(b.top)}-${Math.round(b.bottom)} h ${innerHeight}`; });
  ok(`今週の出勤日数に21と入れた瞬間に注意が出て、入力欄と同じ画面に見える（${dbg}）`, inp && (await inView()) && (await txt('#newarn')).includes('今週の出勤日数21日が7日を超えています'));
  await wki.press('Tab'); await wt(400);
  ok('保存したあとも注意は編集欄の上に出たまま', (await inView()) && (await txt('#newarn')).includes('今週の出勤日数21日が7日を超えています'));
  if (!mobile) {
    const order = await pg.evaluate(() => { const a = document.getElementById('newarn').getBoundingClientRect(), b = document.querySelector('#numedp .nedg[data-g="wk"]').getBoundingClientRect(); return a.bottom <= b.top; });
    ok('注意は今週の数値の欄より上にある', order);
  }
  await wki.fill('5'); await wki.press('Tab'); await wt(400);
  ok('直すと注意が消える', await pg.locator('#newarn').isHidden());
  await tgi.fill('18'); await tgi.press('Tab'); await wt(400);
  ok('月間目標（件数）を18にすると今月の着地予測の「/ 目標 18件」がすぐ変わる', (await txt('.cards3')).includes('目標 18件') && (await st()).master.targets[`${nid}|2026-12`] === 18);
  ok('月間目標の変更は編集履歴に残る', (await pg.evaluate(() => JSON.stringify(JSON.parse(localStorage.getItem('merveille-weekly-mtg:v2')).wk))).includes('月間目標 未入力から18件') && await pg.evaluate(() => Object.values(JSON.parse(localStorage.getItem('merveille-weekly-mtg:v2')).master.targetManual).includes(true)));
  // 目標との差：岡 美月（着地予測11件）
  await openEd('t24');
  const tgo = pg.locator('#numedp input[data-tg]');
  ok('岡 美月の月間目標（件数）は11', (await tgo.inputValue()) === '11');
  await tgo.fill('5'); await tgo.press('Tab'); await wt(400);
  ok(`月間目標を5にすると「/ 目標 5件」と目標との差 +6件（${await txt('.cards3 .nc:first-child')}）`, (await txt('.cards3 .nc:first-child')).includes('目標 5件') && (await txt('.cards3 .nc:first-child')).includes('目標との差 +6件'));
  await tgo.fill('11'); await tgo.press('Tab'); await wt(400);
  ok('11に戻すと目標との差 ±0件', (await txt('.cards3 .nc:first-child')).includes('目標との差 ±0件'));

  // 5) 予定稼働日数（月間）は同じ月の別の週にも引き継ぐ
  await openEd(nid);
  await pg.locator('[data-a="week"][data-d="-1"]').first().click(); await wt(300);
  await openEd(nid);
  const pl = pg.locator('input[data-num="planned"]');
  await pl.fill('20'); await pl.press('Tab'); await wt(400);
  await pg.locator('[data-a="week"][data-d="1"]').first().click(); await wt(300);
  await openEd(nid);
  ok(`12/14の週で予定稼働日数（月間）が空なら、12/7の週の20日を引き継ぐ（${await txt('#numedp .nef[data-k="planned"]')}）`, (await pg.locator('input[data-num="planned"]').inputValue()) === '20' && (await txt('#numedp .nef[data-k="planned"]')).includes('12/7の週から引き継ぎ'));

  // 6) 自動計算の言葉が途中で折り返さない、月間累計・目標は2段
  await openEd('t22');
  const split = await pg.evaluate(() => [...document.querySelectorAll('#nauto_wk .nap, #nauto_mo .nap')].filter((s) => s.getClientRects().length !== 1 || s.getBoundingClientRect().height > 24).map((s) => s.textContent));
  ok(`自動計算の言葉（未算出など）が途中で折り返さない（${split.join(' / ')}）`, split.length === 0 && (await pg.locator('#nauto_wk .nap').count()) >= 5);
  await pg.locator('input[data-num="assist"]').fill('9'); await wt(200);
  const split2 = await pg.evaluate(() => [...document.querySelectorAll('#nauto_wk .nap')].filter((s) => s.getClientRects().length !== 1 || s.getBoundingClientRect().height > 24).map((s) => s.textContent));
  ok('上司サポートが超過して「未算出」になっても途中で折り返さない', split2.length === 0 && (await txt('#nauto_wk')).includes('未算出'));
  await pg.locator('input[data-num="assist"]').fill('2'); await pg.locator('input[data-num="assist"]').press('Tab'); await wt(300);
  if (!mobile) {
    const rows = await pg.evaluate(() => new Set([...document.querySelectorAll('#numedp .nedg[data-g="mo"] .nef')].map((e) => Math.round(e.getBoundingClientRect().top))).size);
    const wrows = await pg.evaluate(() => new Set([...document.querySelectorAll('#numedp .nedg[data-g="wk"] .nef')].map((e) => Math.round(e.getBoundingClientRect().top))).size);
    ok(`月間累計・目標の8つの欄は2段にそろう（${rows}段）、今週の数値は1段（${wrows}段）`, rows === 2 && wrows === 1);
    const clip = await pg.evaluate(() => [...document.querySelectorAll('#numedp .nel')].filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent));
    ok(`数値を編集の見出しがはみ出さない（${clip.join(',')}）`, clip.length === 0);
  }
  ok('数値を編集を開いた画面に禁止記号と「＋」がない', !BAD.test(await pg.locator('body').innerText()));
  ok('横スクロールなし', await H.noHScroll());
  await H.ctx.close();
}

/* T-26/T-27：録音データの箱（面談実施者・表題・課・メモ、音声の直接保存と再生、URL、チェックして削除）、左の一覧の開閉できる箱（課ごと・担当ごと）、メモの改行と幅 */
function wavBuf(n = 16000) {
  const b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVE', 8); b.write('fmt ', 12); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(8000, 24); b.writeUInt32LE(16000, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.sin(i / 8) * 8000), 44 + i * 2);
  return b;
}
async function t26(b, width) {
  const H = await open(b, width, `録音と左の箱${width}`);
  const { pg, ok } = H;
  const mobile = width < 500;
  await H.reset();
  const st = () => pg.evaluate(() => window.MV.app.state());
  if (!mobile) {
    ok('左の一覧のまとめ方は「課ごと」「担当ごと」で、最初は課ごと', (await pg.locator('.sgrp button').allInnerTexts()).join(',') === '課ごと,担当ごと' && (await pg.locator('.sgrp button.on').innerText()) === '課ごと');
    const g0 = await pg.evaluate(() => ({ n: document.querySelectorAll('.plist .pgx').length, open: document.querySelectorAll('.plist .pgx.open').length, vis: [...document.querySelectorAll('.plist .pp')].filter((a) => a.getClientRects().length).length, sym: /[▶▼★→■]/.test(document.querySelector('.plist').innerText), svg: document.querySelectorAll('.plist .gbt svg.car').length }));
    ok(`開いた直後は箱が開いていて、全員の氏名が出る（箱${g0.n}個）。見出しの印は小さな図形`, g0.n >= 2 && g0.open === g0.n && g0.vis === 8 && !g0.sym && g0.svg === g0.n);
    await pg.click('.gall'); await H.w(200);
    ok('「すべて閉じる」で全部閉じ、ボタンが「すべて開く」に変わる', (await pg.locator('.plist .pgx.open').count()) === 0 && (await pg.locator('.gall').innerText()) === 'すべて開く');
    const h0 = await pg.locator('.plist .pgx .gbt').first().innerText();
    await pg.locator('.plist .pgx :is(.gcbtn, button.gbt)').first().click(); await H.w(200);
    const op = await pg.evaluate(() => { const s = document.querySelector('.plist .pgx.open'); return s ? { n: [...s.querySelectorAll('.pp')].filter((a) => a.getClientRects().length).length, c: s.querySelector('.gc').textContent, exp: s.querySelector(':is(.gcbtn, button.gbt)').getAttribute('aria-expanded') } : null; });
    ok(`箱の見出し（${h0.replace(/\s+/g, ' ')}）を押すと、その下に氏名が並ぶ`, !!op && op.n >= 1 && op.c === op.n + '名' && op.exp === 'true');
    await pg.reload(); await H.w(300);
    ok('開いた箱は再読み込みしても開いたまま（各自のブラウザに覚える）', (await pg.locator('.plist .pgx.open').count()) === 1 && Object.keys((await st()).ui.closedGroups).length === g0.n - 1);
    await pg.locator('.sgrp button', { hasText: '担当ごと' }).click(); await H.w(200);
    const heads = await pg.locator('.plist .pgx .gl').allInnerTexts();
    ok(`担当ごとにすると主担当ごとの箱になる（${heads.join('・')}）`, heads.includes('原') && heads.includes('河村') && (await st()).ui.sideGroup === 'main');
    await pg.click('.gall'); await H.w(200); await pg.locator('.plist .pgx[data-g="main:河村"] :is(.gcbtn, button.gbt)').click(); await H.w(200);
    const kaw = await pg.evaluate(() => [...document.querySelectorAll('.plist .pgx.open .pp')].filter((a) => a.getClientRects().length).map((a) => a.querySelector('.mn').textContent));
    ok('河村の箱を開くと河村が担当する人だけが並ぶ', kaw.length >= 1 && kaw.every((x) => x === '河村'));
    await pg.locator('.plist .pgx.open[data-g="main:河村"] :is(.gcbtn, button.gbt)').click(); await H.w(200);
    await pg.fill('#srchq', '藤井'); await H.w(200);
    ok('検索すると当てはまる人の箱が開き、ほかの箱は隠れる', (await pg.locator('.plist .pp:visible').count()) === 1 && (await pg.locator('.plist .pgx:visible').count()) === 1);
    await pg.fill('#srchq', ''); await H.w(200);
    await H.click('.mfil button', '河村');
    ok('絞り込みを押すと、当てはまる箱は開いて見える', (await pg.locator('.plist .pp:visible').count()) >= 1);
    await H.click('.mfil button', '全員');
    const clip = await pg.evaluate(() => { const s = document.querySelector('.side').getBoundingClientRect(); return s.left >= 0 && [...document.querySelectorAll('.side button, .side a, .side .gbt')].filter((e) => e.getClientRects().length).every((e) => e.getBoundingClientRect().left >= s.left - 0.5) && document.documentElement.scrollWidth <= innerWidth + 1; });
    ok('左の欄の左端が切れていない・横スクロールなし', clip);
  } else {
    ok('スマホでは左の箱の切り替えは出さず、人を選ぶ切り替えのまま', !(await pg.locator('.sgrp').isVisible()) && (await pg.locator('.psel select').isVisible()));
  }
  // 録音データ
  await H.go('#id=t21&tab=now'); await H.w(200);
  ok('今週の面談に「録音データ」の欄と、上から飛べるボタンがある', (await pg.locator('#recsec h3').innerText()) === '録音データ' && (await pg.locator('#guide .recj').count()) === 1);
  ok('保存容量の目安（無料枠 1,024 MB）が出る', /^保存容量の目安：\d+\.\d MB \/ 1,024 MB（無料枠）$/.test(await pg.locator('#recsec .rcap span').first().innerText()));
  ok('「箱を追加」ボタン（「＋」なし）', (await pg.locator('#recsec [data-a="recAdd"]').innerText()) === '箱を追加');
  await pg.locator('#recsec [data-a="recAdd"]').click(); await H.w(200);
  await pg.locator('#recsec .rbt').first().fill('12/17 ロープレ振り返り'); await pg.keyboard.press('Enter'); await H.w(200);
  let bx = Object.values((await st()).recBoxes);
  ok('箱を追加すると表題を書ける（面談実施者や課の入力は不要）', bx.length === 1 && bx[0].title === '12/17 ロープレ振り返り' && bx[0].traineeId === 't21');
  ok('録音データに担当者の絞り込み・課の絞り込み・面談実施者・課の欄はない', (await pg.locator('#recsec .rchips').count()) === 0 && (await pg.locator('#recsec [data-a2="recDept"]').count()) === 0 && (await pg.locator('#recsec [data-f="interviewer"], #recsec [data-f="dept"]').count()) === 0 && (await pg.locator('#recsec .sh .mut').innerText()) === 'トリミングした音声ファイルやURLをそのまま保管できます');
  await pg.locator('#recsec [data-a="recAdd"]').click(); await H.w(200);
  await pg.locator('#recsec .rbt').nth(1).fill('同行後の振り返り'); await pg.keyboard.press('Enter'); await H.w(200);
  const mm = pg.locator('#recsec .rbx').nth(1).locator('[data-f="memo"]');
  await mm.fill('冒頭の切り返しを次回確認'); await mm.press('Tab'); await H.w(300);
  bx = Object.values((await st()).recBoxes);
  ok('メモを書くとそのまま保存される', bx.some((x) => x.title === '同行後の振り返り' && x.memo === '冒頭の切り返しを次回確認'));
  await pg.locator('#recsec .rbx').first().locator('input.rfile').setInputFiles({ name: 'roleplay-1217.wav', mimeType: 'audio/wav', buffer: wavBuf() });
  await pg.waitForSelector('#recsec .rci .rk.f', { timeout: 5000 }).catch(() => {});
  ok('音声ファイルを直接保存でき、ファイル名・MB・記入者・日時が出る', (await pg.locator('#recsec .rci').count()) === 1 && /roleplay-1217\.wav/.test(await pg.locator('#recsec .rci').innerText()) && /0\.0 MB/.test(await pg.locator('#recsec .rci .rs').innerText()) && /片桐 \d+\/\d+\(.\) \d\d:\d\d/.test(await pg.locator('#recsec .rci .rby').innerText()));
  await pg.locator('#recsec .rci [data-a="recPlay"]').click(); await H.w(400);
  ok('「再生」を押すと、その行に再生バーが出る（押したときだけ読み込む）', await pg.evaluate(() => { const a = document.querySelector('#recsec .rci audio'); return !!a && a.controls && a.src.startsWith('blob:'); }));
  await pg.locator('#recsec .rbx').first().locator('input.rfile').setInputFiles({ name: 'big.mp3', mimeType: 'audio/mpeg', buffer: Buffer.alloc(25 * 1024 * 1024 + 10) }); await H.w(500);
  ok('25MBを超える音声は保存せず、トリミングかURLを案内する', (await pg.locator('#recsec .rci').count()) === 1 && /25MBを超える音声は保存できません/.test(await pg.locator('#toast').innerText()));
  const u1 = pg.locator('#recsec .rbx').nth(1).locator('[data-recu]');
  await u1.fill('javascript:alert(1)'); await pg.locator('#recsec .rbx').nth(1).locator('[data-a="recUrl"]').click(); await H.w(200);
  ok('javascript: などのURLは追加しない', (await pg.locator('#recsec .rci').count()) === 1);
  await pg.locator('#recsec .rbx').nth(1).locator('[data-recu]').fill('https://drive.google.com/file/d/abc/view');
  await pg.locator('#recsec .rbx').nth(1).locator('[data-recl]').fill('同行の録音');
  await pg.locator('#recsec .rbx').nth(1).locator('[data-a="recUrl"]').click(); await H.w(400);
  const ln = pg.locator('#recsec .rbx').nth(1).locator('.rci a');
  ok('URLを追加すると「リンクを開く」で別のタブに開く', (await ln.innerText()) === 'リンクを開く' && (await ln.getAttribute('target')) === '_blank' && (await ln.getAttribute('rel')) === 'noopener noreferrer' && (await ln.getAttribute('href')) === 'https://drive.google.com/file/d/abc/view');
  ok('箱ごと・行ごとの削除ボタンは無い', (await pg.locator('#recsec button', { hasText: '削除' }).count()) === 0);
  await pg.reload(); await H.w(500);
  ok('再読み込みしても箱と録音が残る', (await pg.locator('#recsec .rbx').count()) === 2 && (await pg.locator('#recsec .rci').count()) === 2);
  ok('録音データの欄に禁止記号・「＋」・時間の表記がない', !(await pg.evaluate(BADSCAN)));
  await pg.locator('#recsec .rbx').first().locator('.rbh input[type=checkbox]').click(); await H.w(200);
  ok('箱をチェックすると「選択した1件を削除」が出る', (await pg.locator('#recselbar .btn.danger').innerText()) === '選択した1件を削除');
  await pg.locator('#recselbar .btn.danger').click(); await H.w(200);
  ok('削除の前に確認（キャンセル・削除する）が出て、中の録音も消えると伝える', (await pg.locator('.modal [data-m="no"]').innerText()) === 'キャンセル' && (await pg.locator('.modal [data-m="ok"]').innerText()) === '削除する' && /中の録音/.test(await pg.locator('.modal').innerText()));
  await pg.locator('.modal [data-m="no"]').click(); await H.w(200);
  ok('キャンセルすると何も消えない', (await pg.locator('#recsec .rbx').count()) === 2);
  await pg.locator('#recselbar .btn.danger').click(); await H.w(200);
  await pg.locator('.modal [data-m="ok"]').click(); await H.w(600);
  ok('削除すると箱と中の録音が消え、もう一方の箱は残る', (await pg.locator('#recsec .rbx').count()) === 1 && (await pg.locator('#recsec .rci').count()) === 1 && Object.keys((await st()).recBoxes).length === 1);
  // メモ：改行・幅
  const ta = pg.locator('.cw.aside textarea');
  await ta.click(); await pg.keyboard.type('1行目'); await pg.keyboard.press('Enter'); await pg.keyboard.type('2行目'); await H.w(150);
  ok('メモはEnterで改行できる（書き込まれない）', (await ta.inputValue()) === '1行目\n2行目');
  await pg.keyboard.press('Control+Enter'); await H.w(300);
  const ct = await pg.evaluate(() => { const e = [...document.querySelectorAll('.cm .ct')].pop(); return { t: e.innerText, ws: getComputedStyle(e).whiteSpace, h: e.getBoundingClientRect().height }; });
  ok('Ctrl+Enterで書き込むと、改行のまま2行で出る', ct.t === '1行目\n2行目' && ct.ws === 'pre-wrap' && ct.h > 30);
  if (!mobile) {
    const w0 = await pg.evaluate(() => document.querySelector('.cm').getBoundingClientRect().width);
    await pg.locator('.cmw').click(); await H.w(200);
    const w1 = await pg.evaluate(() => document.querySelector('.cm').getBoundingClientRect().width);
    ok(`「広げる」でメモの幅が広がる（${Math.round(w0)}px から ${Math.round(w1)}px）`, w1 > w0 + 60 && (await pg.locator('.cmw').innerText()) === '戻す');
    const sp = await pg.locator('.msplit').boundingBox();
    await pg.mouse.move(sp.x + 4, sp.y + 200); await pg.mouse.down(); await pg.mouse.move(sp.x + 4 - 400, sp.y + 200, { steps: 4 }); await pg.mouse.up(); await H.w(200);
    const w2 = await pg.evaluate(() => document.querySelector('.cm').getBoundingClientRect().width);
    const lim = await pg.evaluate(() => Math.min(640, Math.round(document.querySelector('.now').getBoundingClientRect().width - 480)));
    const tw = await pg.evaluate(() => { const a = document.querySelector('.cw.aside textarea'), c = document.querySelector('.cm'); return a.getBoundingClientRect().right <= c.getBoundingClientRect().right + 0.5 && getComputedStyle(a).resize === 'vertical'; });
    ok(`左の縁をドラッグして幅を変えられ、640pxと本文の幅の範囲に収まり、入力欄も一緒に広がる（${Math.round(w2)}px、上限${lim}px）`, Math.abs(w2 - lim) < 2 && (await st()).ui.memoW === lim && tw && (await H.noHScroll()));
    await pg.locator('.cmw').click(); await H.w(200);
  }
  // メモ：欄ごとのメモ・絞り込み・右に固定・課題・解決策は1列
  ok('見出しは「メモ」', (await pg.locator('#memo h3').innerText()).startsWith('メモ') && !(await pg.locator('#memo').innerText()).includes('申し送り'));
  ok('以前のメモには「全体」の印が付く', (await pg.locator('#memo .ci .cbk').first().innerText()) === '全体');
  ok('課題・解決策の右にMTGメモの欄は無く、横いっぱい', (await pg.locator('#anasec .ana.one').count()) === 1 && (await pg.locator('#anasec .ana > .mtg').count()) === 0);
  await pg.locator('#anasec .mbk').click(); await H.w(300);
  ok('欄の「メモ」を押すと、メモの対象がその欄になり入力欄に移る', (await pg.locator('#memo [data-a2="comBlk"]').inputValue()) === 'ana' && await pg.evaluate(() => document.activeElement && document.activeElement.closest('.cw.aside') !== null));
  await pg.keyboard.type('課題の書き方を次回そろえる'); await pg.keyboard.press('Control+Enter'); await H.w(300);
  ok('書き込んだメモに「課題・解決策」の印が付き、欄の「メモ」に件数が出る', (await pg.locator('#memo .ci').last().locator('.cbk').innerText()) === '課題・解決策' && (await pg.locator('#anasec .mbk .mbn').innerText()) === '1');
  await pg.locator('#memo [data-a2="comF"]').selectOption('ana'); await H.w(300);
  ok('メモを欄で絞り込める', (await pg.locator('#memo .ci').count()) === 1);
  await pg.locator('#memo [data-a2="comF"]').selectOption('all'); await H.w(300);
  if (!mobile) {
    await pg.evaluate(() => window.scrollTo(0, 1200)); await H.w(200);
    const sk = await pg.evaluate(() => { const c = document.querySelector('.cm').getBoundingClientRect(), a = document.querySelector('.cw.aside textarea').getBoundingClientRect(); return window.scrollY >= 1000 && c.top >= 0 && c.top < 80 && a.top >= 0 && a.bottom <= innerHeight + 1; });
    ok('下までスクロールしても、右のメモと入力欄が画面に見えている', sk);
    await pg.locator('.cw.aside textarea').click(); await pg.keyboard.type('下から書ける');
    ok('スクロールしたまま入力できる', (await pg.locator('.cw.aside textarea').inputValue()) === '下から書ける' && (await pg.evaluate(() => window.scrollY)) >= 1000);
  }
  ok('横スクロールなし', await H.noHScroll());
  await H.ctx.close();
}

/* T-28：改行がそのまま残る、課題・解決策と教育担当者の振り返りの意図・背景、振り返りを今週の約束の上に */
async function t28(b, width) {
  const H = await open(b, width, `改行と意図${width}`);
  const { pg, ok } = H;
  await H.reset();
  await H.person('土屋 莉子');
  const st = () => pg.evaluate(() => JSON.parse(localStorage.getItem('merveille-weekly-mtg:v2')));
  const names = await pg.locator('#gchk .gr .gnm').allInnerTexts();
  ok(`今週の確認項目は上からの並びと同じ（${names.join(' / ')}）`, names.map((x) => x.replace(/\s/g, '')).join(',') === '1今週の数値,2先週の約束,3課題・解決策,4教育担当者の振り返り,5今週の約束');
  ok('「課題・MTGメモ」の表記は残っていない', !(await pg.locator('#guide').innerText()).includes('MTGメモ'));
  ok('教育担当者の振り返りが今週の約束のすぐ上', await pg.evaluate(() => { const a = document.getElementById('reflsec').getBoundingClientRect(), p = document.getElementById('promsec').getBoundingClientRect(), s = document.getElementById('sharesec').getBoundingClientRect(); return a.bottom <= p.top + 1 && p.bottom <= s.top + 1; }));
  ok('課題・解決策の5項目と今週の一番の課題に意図・背景が出る', (await pg.locator('#anasec .why2').count()) === 6 && (await pg.locator('#anasec .why2').first().innerText()).startsWith('抽象的な言葉'));
  ok('教育担当者の振り返りに「この欄の目的」と3項目の意図が出る', (await pg.locator('#reflsec .aim').innerText()).includes('下の「今週の約束」に入り') && (await pg.locator('#reflsec .why2').count()) === 3);
  const chg = pg.locator('[data-b="wk.t04|2026-12-14.refl.chg"]');
  await chg.click(); await pg.keyboard.press('Control+A'); await pg.keyboard.type('2222'); await pg.keyboard.press('Enter'); await pg.keyboard.type('3333'); await H.blur();
  const gap = pg.locator('[data-b="wk.t04|2026-12-14.pre.gap"]');
  await gap.click(); await pg.keyboard.press('Control+A'); await pg.keyboard.type('1行目の事実'); await pg.keyboard.press('Enter'); await pg.keyboard.type('2行目の事実'); await H.blur();
  const nx = pg.locator('[data-b="wk.t04|2026-12-14.refl.next"]');
  await nx.click(); await pg.keyboard.press('Control+A'); await pg.keyboard.type('同行を週2回にする'); await pg.keyboard.press('Enter'); await pg.keyboard.type('帰社後にその日の振り返りを書く'); await H.blur();
  await H.w(500);
  const w = (await st()).wk['t04|2026-12-14'];
  ok('Enterで改行でき、改行のまま保存される（振り返り・課題・解決策）', w.refl.chg === '2222\n3333' && w.pre.gap === '1行目の事実\n2行目の事実');
  await pg.reload(); await H.w(300); await H.person('土屋 莉子');
  const two = await pg.evaluate(() => ['wk.t04|2026-12-14.refl.chg', 'wk.t04|2026-12-14.pre.gap'].map((b) => { const e = document.querySelector('[data-b="' + b + '"]'); const lh = parseFloat(getComputedStyle(e).lineHeight) || 20; return e.innerText.includes('\n') && getComputedStyle(e).whiteSpace === 'pre-wrap' && e.getBoundingClientRect().height > lh * 1.6; }));
  ok('再読み込みしても2行のまま出る（空白にならない）', two.every(Boolean));
  await pg.locator('#reflsec [data-a="refl2prom"]').click(); await H.w(300);
  ok('来週の行動を約束に入れると「下の「今週の約束」に入っています」と出て、下の今週の約束に入る', (await pg.locator('#reflsec .inp').innerText()) === '下の「今週の約束」に入っています' && (await pg.locator('#promsec').innerText()).includes('帰社後にその日の振り返りを書く'.slice(0, 4)));
  // t518u：メモの書き込みが確実に残る
  if (width >= 1280) {
    await H.go('#p/t04/now'); await H.w(300);
    const cnt0 = await pg.locator('#memo .cml .ci').count();
    await pg.locator('#memo [data-a2="comF"]').selectOption('ana'); await H.w(250);
    await pg.locator('#memo [data-a2="comBlk"]').selectOption('share'); await H.w(150);
    await pg.fill('#memo textarea', '絞り込み中に書いたメモ'); await pg.click('#memo [data-a="addCom"]'); await H.w(300);
    ok('別の欄で絞り込み中に書いても、書いたメモが見える（すべてに戻る）', (await pg.locator('#memo [data-a2="comF"]').inputValue()) === 'all' && (await pg.locator('#memo .cml').innerText()).includes('絞り込み中に書いたメモ'));
    for (let i = 1; i <= 5; i++) { await pg.fill('#memo textarea', '連続メモ' + i + '\n2行目'); await pg.click('#memo [data-a="addCom"]'); await H.w(200); }
    const vis = await pg.evaluate(() => { const l = document.querySelector('#memo .cml'), c = [...l.querySelectorAll('.ci')].pop(), a = l.getBoundingClientRect(), b = c.getBoundingClientRect(); return c.innerText.includes('連続メモ5') && b.top >= a.top - 1 && b.bottom <= a.bottom + 1; });
    ok('メモを続けて書くと一覧が一番下まで動き、新しいメモが一覧の中に見える', vis && (await pg.locator('#memo .cml .ci').count()) === cnt0 + 6);
    await pg.evaluate(() => { const ta = document.querySelector('#memo textarea'); ta.value = '変換直後に押したメモ'; });
    await pg.click('#memo [data-a="addCom"]'); await H.w(300);
    ok('入力欄の文字がまだ反映されていなくても（変換中・貼り付け直後）書き込める', (await pg.locator('#memo .cml').innerText()).includes('変換直後に押したメモ') && (await pg.locator('#memo textarea').inputValue()) === '');
    await pg.reload(); await H.w(400); await H.go('#p/t04/now'); await H.w(300);
    const after = await pg.locator('#memo .cml').innerText();
    ok('再読み込みしても書いたメモが残っている', after.includes('絞り込み中に書いたメモ') && after.includes('連続メモ5') && after.includes('変換直後に押したメモ'));
  }
  // t519u：契約は1日2件以上の日もある
  await H.go('#id=t22&tab=now'); await H.w(300);
  await pg.locator('.numh .numed').click(); await H.w(300);
  const dayB = (d) => pg.locator('[data-a="calDay"][data-kind="hit"][data-day="' + d + '"]').first();
  for (const d of ['2026-12-17', '2026-12-18']) { await dayB(d).click(); await H.w(300); }
  ok('契約できた日を選ぶと、その日の下に件数の枠（1件）が出る', (await pg.locator('.calc input[data-hitc]').count()) === 2 && (await pg.locator('.calc input[data-hitc="2026-12-17"]').inputValue()) === '1');
  const hc = pg.locator('.calc input[data-hitc="2026-12-17"]'); await hc.fill('2'); await hc.press('Tab'); await H.w(450);
  const nv = (k) => pg.locator('#numedp input[data-num="' + k + '"]').inputValue();
  const wn1 = await pg.locator('#newarn').isHidden();
  ok('12/17に2件・12/18に1件で、契約できた日数2日・獲得件数3件・注意なし', (await nv('winDays')) === '2' && (await nv('wins')) === '3' && wn1);
  ok('カレンダーの下に日別の件数と合計が出る', (await pg.locator('.calr[data-kind="hit"] .calst').innerText()).includes('選んだ日：12/17(木) 2件、12/18(金) 1件（2日／計3件）'));
  ok('説明は1日2件以上でも迷わない書き方', (await pg.locator('.nef[data-k="winDays"] .nehs').innerText()) === '1件以上取れた日（同じ日に2件以上でも1日）' && (await pg.locator('.nef[data-k="wins"] .nehs').innerText()) === '成約の合計（1日に2件以上も合算）');
  const noX = await pg.evaluate(() => { const c = document.querySelector('.calc'); return c && c.scrollWidth <= c.clientWidth + 1 && document.documentElement.scrollWidth <= window.innerWidth; });
  ok('件数の枠ははみ出さない（横スクロールなし）', noX);
  await pg.reload(); await H.w(400);
  if (!(await pg.locator('#numedp').count())) { await pg.locator('.numh .numed').click(); await H.w(300); }
  ok('再読み込みしても日別の件数（2件・1件）と2日・3件が残る', (await pg.locator('.calc input[data-hitc="2026-12-17"]').inputValue()) === '2' && (await pg.locator('.calc input[data-hitc="2026-12-18"]').inputValue()) === '1' && (await nv('winDays')) === '2' && (await nv('wins')) === '3');
  await dayB('2026-12-18').click(); await H.w(400);
  ok('選んだ日をもう1回押すと件数が増える（12/18が2件、獲得件数4件）', (await nv('winDays')) === '2' && (await nv('wins')) === '4');
  const h18 = pg.locator('.calc input[data-hc="2026-12-18"]'); await h18.fill('0'); await h18.press('Tab'); await H.w(400);
  ok('件数欄を0にすると、その日が外れて合計に連動する（1日・2件）', (await nv('winDays')) === '1' && (await nv('wins')) === '2');
  const wi = pg.locator('#numedp input[data-num="wins"]'); await wi.fill('5'); await wi.press('Tab'); await H.w(400);
  ok('獲得件数を手入力で日数より多くしても注意は出ず保存される', (await nv('wins')) === '5' && (await pg.locator('#newarn').isHidden()));
  await H.go('#p/t04/now'); await H.w(300);
  const bad = await pg.evaluate(BADSCAN);
  ok(`今週の面談に禁止記号・「＋」・時間表記・横スクロールがない${bad ? '（' + bad + '）' : ''}`, !bad);
  await H.ctx.close();
}


/* 件数クリック加算・コンパクトな色分けカレンダー・日報の自動反映・月間カレンダー・箱を整理・録音データのシンプル化 */
async function t29(b, width) {
  const H = await open(b, width, 'T29-' + width);
  const { pg, ok } = H;
  const mobile = width < 500;
  const st = () => pg.evaluate(() => JSON.parse(localStorage.getItem('merveille-weekly-mtg:v2')));
  await H.reset();
  await H.go('#id=t22&tab=now'); await H.w(300);
  await pg.locator('.numh .numed').click(); await H.w(300);
  const hit = (d) => pg.locator('[data-a="calDay"][data-kind="hit"][data-day="' + d + '"]').first();
  const nv = (k) => pg.locator('#numedp input[data-num="' + k + '"]').inputValue();
  await hit('2026-12-16').click(); await H.w(300);
  ok('契約できた日は1回押すと1件で選ばれる', (await hit('2026-12-16').locator('.cdn').innerText()) === '1件' && (await nv('winDays')) === '1');
  await hit('2026-12-16').click(); await H.w(300);
  await hit('2026-12-16').click(); await H.w(300);
  ok('同じ日を押すたびに増える（3回で3件）、日数は1日・獲得件数3件', (await hit('2026-12-16').locator('.cdn').innerText()) === '3件' && (await nv('winDays')) === '1' && (await nv('wins')) === '3');
  ok('件数欄は data-hc で直接直せる', (await pg.locator('.calc input[data-hc="2026-12-16"]').inputValue()) === '3');
  ok('カレンダーに「面談」の文字がない', !(await pg.locator('#calp').innerText()).includes('面談'));
  ok('凡例（出勤・契約）がある', (await pg.locator('#calp .calh .calleg').innerText()).replace(/\s/g, '') === '出勤契約');
  const col = await pg.evaluate(() => { const w = document.querySelector('.calr[data-kind="work"]'), h = document.querySelector('.calr[data-kind="hit"]'); return { side: h.getBoundingClientRect().left >= w.getBoundingClientRect().right - 1, hh: h.getBoundingClientRect().height, wh: w.querySelector('.cdy').getBoundingClientRect().height, rows: new Set([...w.querySelectorAll('.cdy')].map((e) => Math.round(e.getBoundingClientRect().top))).size, over: document.documentElement.scrollWidth - innerWidth }; });
  ok(`カレンダーはコンパクト（${JSON.stringify(col)}）`, col.hh > 0 && col.wh <= 56 && col.rows === 1 && col.over <= 1 && (width >= 900 ? col.side : !col.side));
  const wk = (d) => pg.locator('[data-a="calDay"][data-kind="work"][data-day="' + d + '"]').first();
  await wk('2026-12-14').click(); await H.w(200); await wk('2026-12-18').click(); await H.w(300);
  ok('出勤した日はここからココの範囲選択のまま', (await nv('wkWorked')) === '5');
  // 月間カレンダー
  ok('今週の面談に「月間カレンダーを見る（出勤・契約）」がある', (await pg.locator('#mcal summary b').innerText()) === '月間カレンダーを見る（出勤・契約）');
  await pg.locator('#mcal summary').click(); await H.w(200);
  const ms = (await pg.locator('#mcal .mcsum').innerText()).replace(/\s+/g, ' ');
  ok(`月間カレンダーに出勤・契約の合計が出る（${ms}）`, ms.replace(/ /g, '').includes('出勤5日') && ms.replace(/ /g, '').includes('契約できた日1日') && ms.replace(/ /g, '').includes('契約合計3件') && (await pg.locator('#mcal .mcc.ht .mcp').innerText()) === '3件' && (await pg.locator('#mcal .mcc.wk').count()) === 5);
  await H.go('#id=t22&tab=trend'); await H.w(300);
  ok('推移にも月間カレンダー（出勤・契約）が開いた状態で出る', (await pg.locator('#mcal.mcalw h3').innerText()).includes('月間カレンダー（出勤・契約）') && (await pg.locator('#mcal .mcg').isVisible()));
  ok('推移で横スクロールなし', await H.noHScroll());
  // 箱を整理
  if (!mobile) {
    await H.go('#id=t22&tab=now'); await H.w(200);
    ok('左の一覧に「箱を整理」がある', (await pg.locator('.side .boxorg').innerText()) === '箱を整理');
    await pg.locator('.side .boxorg').click(); await H.w(250);
    ok('「箱を整理」が開く', (await pg.locator('#boxorgm h2').innerText()) === '箱を整理');
    const ren = async (from, to) => { const i = pg.locator(`#boxorgm [data-bxn="${from}"]`); await i.fill(to); await pg.locator(`#boxorgm [data-bx="ren"][data-v="${from}"]`).click(); await H.w(300); };
    await ren('新人B', '新人Bチーム');
    let s = await st();
    ok('箱の名前を変えられる（中の人の登録も変わる）', s.master.opts.dept.includes('新人Bチーム') && !s.master.opts.dept.includes('新人B'));
    await ren('新人Bチーム', '新人B');
    const before = (await st()).master.opts.dept.slice();
    await pg.locator('#boxorgm [data-bx="dn"][data-v="' + before[0] + '"]').click(); await H.w(300);
    ok('「下へ」で並び順を変えられる', (await st()).master.opts.dept[1] === before[0]);
    await pg.locator('#boxorgm [data-bx="up"][data-v="' + before[0] + '"]').click(); await H.w(300);
    await pg.locator('#boxorgm #bxnew').fill('新人まとめ'); await pg.locator('#boxorgm [data-bx="add"]').click(); await H.w(300);
    ok('新しい箱を作れる', (await st()).master.opts.dept.includes('新人まとめ'));
    await pg.locator('#boxorgm [data-bx="sel"][data-v="新人B"]').check(); await H.w(200);
    await pg.locator('#boxorgm [data-bx="sel"][data-v="新人D"]').check(); await H.w(200);
    await pg.locator('#boxorgm #bxto').selectOption('新人まとめ'); await pg.locator('#boxorgm [data-bx="merge"]').click(); await H.w(400);
    s = await st();
    const dep = (tid) => ((s.master.edits || {})[tid] || {}).dept;
    ok('新人Bと新人Dの箱を1つにまとめられる', dep('t22') === '新人まとめ' && dep('t04') === '新人まとめ' && !s.master.opts.dept.includes('新人B') && !s.master.opts.dept.includes('新人D'));
    const heads = await pg.locator('.plist .pgx .gl').allInnerTexts();
    ok(`左の一覧にまとめた箱が出る（${heads.join('・')}）`, heads.includes('新人まとめ'));
    await pg.locator('#boxorgm [data-bxp="t04"]').selectOption(''); await H.w(300);
    s = await st();
    ok('人ごとに別の箱（未設定）へ戻せる（分離）', ((s.master.edits || {}).t04 || {}).dept === '');
    await pg.locator('#boxorgm [data-bx="tab"][data-v="main"]').click(); await H.w(250);
    ok('主担当の箱も整理できる', (await pg.locator('#boxorgm .bxlead').innerText()).startsWith('主担当'));
    await pg.keyboard.press('Escape'); await H.w(200);
    ok('Escで閉じる', (await pg.locator('#boxorgm').count()) === 0);
    await pg.reload(); await H.w(400);
    ok('まとめた箱は再読み込みしても残る', (await pg.locator('.plist .pgx .gl').allInnerTexts()).includes('新人まとめ'));
  }
  await H.ctx.close();
}

/* T-30 今週ベースの3行の縦揃え・左の箱のその場での名前変更・人のドラッグ移動・着地予測の半円の色 */
async function t30(b, width) {
  const H = await open(b, width, 'T30-' + width);
  const { pg, ok } = H;
  const mobile = width < 500;
  const st = () => pg.evaluate(() => JSON.parse(localStorage.getItem('merveille-weekly-mtg:v2')));
  const dnd = async (srcSel, dstSel) => pg.locator(srcSel).first().dragTo(pg.locator(dstSel).first());
  await H.reset();
  await H.go('#id=t21&tab=now'); await H.w(300);
  const cols = await pg.evaluate(() => {
    const L = (sel) => [...document.querySelectorAll('.pbrk .pbg ' + sel)].map((e) => Math.round(e.getBoundingClientRect().left * 10) / 10);
    return { k: L('.pbk'), v: L('.pb1'), d: L('.pb2'), x: L('.pb3'), txt: [...document.querySelectorAll('.pbrk .pbg .pbr')].map((r) => r.textContent.replace(/\s+/g, ' ').trim()), rows: document.querySelectorAll('.pbrk .pbg .pbr').length, over: document.documentElement.scrollWidth - innerWidth };
  });
  const same = (a) => a.length === 3 && a.every((x) => Math.abs(x - a[0]) <= 1);
  ok(`今週ベースの3行：項目名が左で揃う（${cols.k.join('/')}）`, same(cols.k));
  ok(`今週ベースの3行：数字（0.40・1件・1件）の始まりが同じ縦線（${cols.v.join('/')}）`, same(cols.v) && cols.v[0] > cols.k[0]);
  ok(`今週ベースの3行：補足（日数・生産性）の始まりが同じ縦線（${cols.d.join('/')}）`, same(cols.d) && cols.d[0] > cols.v[0]);
  ok(`今週ベースの3行：単独率の列がそろう（${cols.x.join('/')}）`, same(cols.x) && cols.x[0] > cols.d[0]);
  ok(`今週ベースの中身は変わらない（${cols.txt.join(' / ')}）`, cols.txt[0].startsWith('獲得日率（今週）') && cols.txt[1].includes('単独率') && cols.txt[2].startsWith('上司サポートあり') && cols.over <= 1);
  // 半円の色は区分の色（重点は赤）
  const gc = await pg.evaluate(() => ({ g: document.querySelector('.cards3 .gauge').getAttribute('class'), dot: (document.querySelector('.plist .pp[data-tid="t21"] .dot') || {}).className || '' }));
  ok(`着地予測の半円は区分の色で塗る（藤井は手動で重点：${gc.g}）`, gc.g === 'gauge r');
  await H.go('#id=t26&tab=now'); await H.w(300);
  ok('通常の人（中野）の半円は緑', (await pg.locator('.cards3 .gauge').getAttribute('class')) === 'gauge g');
  await H.go('#id=t22&tab=now'); await H.w(300);
  ok('要注意の人（白石）の半円は黄', (await pg.locator('.cards3 .gauge').getAttribute('class')) === 'gauge y');
  if (!mobile) {
    await H.go('#id=t21&tab=now'); await H.w(300);
    const heads = () => pg.locator('.plist .pgx .gl').allInnerTexts();
    ok('左枠に「箱を追加」があり、ドラッグの説明文は初期の幅では出ない', !(await pg.locator('.plist .dhint').isVisible()) && (await pg.locator('.side .boxadd').innerText()) === '箱を追加');
    ok(`人がいない試作の選択肢（インハウスなど）は左の一覧に出ない（${(await heads()).join('・')}）`, !(await heads()).some((x) => ['インハウス', '協力店', '協力会社'].includes(x)));
    ok('名前のある箱は、どれも名前を押して変えられる', (await pg.locator('.plist .pgx[data-drop] .glbtn').count()) === (await pg.locator('.plist .pgx[data-drop]').count()));
    // その場で名前を変える
    const box = (nm) => pg.locator('.plist .pgx[data-g="dept:' + nm + '"]');
    await box('新人B').locator('.glbtn').click(); await H.w(200);
    ok('箱の名前を押すと入力欄になる', (await pg.locator('.grin').count()) === 1 && (await pg.locator('.grin').inputValue()) === '新人B');
    await pg.locator('.grin').fill('新人B・D'); await pg.keyboard.press('Enter'); await H.w(400);
    let s = await st();
    ok('Enterで箱の名前が変わり、中の人の登録も変わる', s.master.opts.dept.includes('新人B・D') && !s.master.opts.dept.includes('新人B') && ((s.master.edits || {}).t22 || {}).dept === '新人B・D' && (await heads()).includes('新人B・D'));
    ok('名前の変更が変更の記録に残る', JSON.stringify((s.master.log || {}).t22 || []).includes('箱の名前を新人Bから新人B・Dに変更'));
    await box('新人B・D').locator('.glbtn').click(); await H.w(200);
    await pg.locator('.grin').fill('やめる名前'); await pg.keyboard.press('Escape'); await H.w(300);
    s = await st();
    ok('Escでは名前を変えない', s.master.opts.dept.includes('新人B・D') && (await pg.locator('.grin').count()) === 0);
    await box('新人A').locator('.glbtn').click(); await H.w(200);
    await pg.locator('.grin').fill('新人A組'); await pg.locator('.numh h3').click({ delay: 80 }); await H.w(400);
    s = await st();
    ok('入力欄の外を押しても名前が変わる', s.master.opts.dept.includes('新人A組'));
    await box('新人A組').locator('.glbtn').click(); await H.w(200);
    await pg.locator('.grin').fill('新人A'); await pg.keyboard.press('Enter'); await H.w(400);
    const openBefore = await box('新人D').evaluate((e) => e.classList.contains('open'));
    await box('新人D').locator(':is(.gcbtn, button.gbt)').click(); await H.w(200);
    ok('見出しの人数を押すと開閉し、名前の入力欄は出ない', (await box('新人D').evaluate((e) => e.classList.contains('open'))) !== openBefore && (await pg.locator('.grin').count()) === 0);
    // ドラッグで移す
    await pg.evaluate(() => document.querySelectorAll('.plist .pgx.open :is(.gcbtn, button.gbt)').forEach((x) => x.click())); await H.w(200);
    const nav0 = await H.nav();
    if (!(await box('新人A').evaluate((e) => e.classList.contains('open')))) { await box('新人A').locator(':is(.gcbtn, button.gbt)').click(); await H.w(200); }
    const src = box('新人A').locator('.pp').first();
    const tid = await src.getAttribute('data-tid');
    // 閉じた箱の見出しへ落とす
    await src.dragTo(box('新人B・D').locator('.gh')); await H.w(500);
    s = await st();
    const cnt = async (nm) => box(nm).locator('.gc').innerText().catch(() => 'なし');
    ok(`閉じた箱の見出しへドラッグして移せる（${tid}）`, ((s.master.edits || {})[tid] || {}).dept === '新人B・D' && (await cnt('新人B・D')) === '2名' && (await cnt('新人A')) === '0名');
    ok('移した先の箱が開く', await box('新人B・D').evaluate((e) => e.classList.contains('open')));
    ok('ドラッグのあとで、その人の画面に切り替わらない', (await H.nav()) === nav0);
    ok('移動のお知らせが出る', (await pg.locator('#toast').innerText().catch(() => '')).includes('「新人B・D」へ移動しました'));
    ok('移動が変更の記録に残る', JSON.stringify((s.master.log || {})[tid] || []).includes('新人B・Dへ移動'));
    await pg.reload(); await H.w(400);
    s = await st();
    ok('移した箱は再読み込みしても残る', ((s.master.edits || {})[tid] || {}).dept === '新人B・D');
    // 開いた箱の中へ落とす
    if (!(await box('新人E').evaluate((e) => e.classList.contains('open')))) { await box('新人E').locator(':is(.gcbtn, button.gbt)').click(); await H.w(200); }
    if (!(await box('新人B・D').evaluate((e) => e.classList.contains('open')))) { await box('新人B・D').locator(':is(.gcbtn, button.gbt)').click(); await H.w(200); }
    await box('新人B・D').locator('.pp[data-tid="' + tid + '"]').dragTo(box('新人E').locator('.gh')); await H.w(500);
    s = await st();
    ok('開いた箱の見出しへドラッグしても移せる', ((s.master.edits || {})[tid] || {}).dept === '新人E');
    // 担当ごと
    await pg.locator('.sgrp button', { hasText: '担当ごと' }).click(); await H.w(300);
    const mbox = (nm) => pg.locator('.plist .pgx[data-g="main:' + nm + '"]');
    const cur = await pg.evaluate((id) => { const a = document.querySelector('.plist .pp[data-tid="' + id + '"]'); return a ? a.closest('.pgx').dataset.g.slice(5) : ''; }, tid);
    const to = cur === '河村' ? '原' : '河村';
    await pg.evaluate((g) => { const x = document.querySelector('.plist .pgx[data-g="' + g + '"]'); if (x && !x.classList.contains('open')) x.querySelector(':is(.gcbtn, button.gbt)').click(); }, 'main:' + cur); await H.w(200);
    await dnd('.plist .pp[data-tid="' + tid + '"]', '.plist .pgx[data-g="main:' + to + '"] .gh'); await H.w(500);
    s = await st();
    ok(`担当ごとでもドラッグで主担当の箱を移せる（${cur}から${to}）`, ((s.master.edits || {})[tid] || {}).main === to);
    await pg.locator('.sgrp button', { hasText: '課ごと' }).click(); await H.w(300);
    // 箱を追加
    await pg.locator('.side .boxadd').click(); await H.w(200);
    await pg.locator('#gaddn').fill('新人まとめ2'); await pg.keyboard.press('Enter'); await H.w(400);
    ok('左の一覧の「箱を追加」で、人がいない箱も作れる', (await st()).master.opts.dept.includes('新人まとめ2') && (await heads()).includes('新人まとめ2'));
    await pg.evaluate(() => document.querySelectorAll('.plist .pgx.open :is(.gcbtn, button.gbt)').forEach((x) => x.click())); await H.w(200);
    await pg.evaluate((g) => { const x = document.querySelector('.plist .pgx[data-g="' + g + '"]'); if (x && !x.classList.contains('open')) x.querySelector(':is(.gcbtn, button.gbt)').click(); }, 'dept:新人E'); await H.w(200);
    await dnd('.plist .pp[data-tid="' + tid + '"]', '.plist .pgx[data-g="dept:新人まとめ2"] .gh'); await H.w(500);
    ok('追加した空の箱へもドラッグで入れられる', (((await st()).master.edits || {})[tid] || {}).dept === '新人まとめ2');
    ok('左の一覧に禁止の記号や「＋」がない', !/[＋★→■▶※]|\+(?!\d)/.test(await pg.locator('.side').innerText()));
    ok('横スクロールなし', await H.noHScroll());
  }
  await H.ctx.close();
}

(async () => {
  const sv = await serve();
  ORIGIN = `http://127.0.0.1:${sv.address().port}`;
  BASE = `${ORIGIN}/index.html?localtest=1`;
  const b = await chromium.launch();
  await auth(b);
  await invites(b);
  for (const w of [1280, 390]) {
    await skeleton(b, w);
    await weekly(b, w);
    await judge(b, w);
    await comments(b, w);
    await ending(b, w);
    await review(b, w);
    await banned(b, w);
    await owners(b, w);
    await history(b, w);
    await ops(b, w);
    await shareNote(b, w);
    await weekReport(b, w);
    await cleanUrl(b, w);
    await boxLabel(b, w);
    await teamTotals(b, w);
    await sideUi(b, w);
    await prodBreak(b, w);
    await t18(b, w);
    await t19(b, w);
    await t19b(b, w);
    await t20(b, w);
    await t21(b, w);
    await t22(b, w);
    await t24(b, w);
    await t25(b, w);
    await t26(b, w);
    await t28(b, w);
  }
  await weekReport(b, 1440);
  await boxLabel(b, 1440);
  await teamTotals(b, 1440);
  await sideUi(b, 1440);
  await t22(b, 1440);
  await t24(b, 1440);
  await t25(b, 1440);
  await t26(b, 1440);
  await t28(b, 1440);
  await t29(b, 1280);
  await t29(b, 390);
  await t29(b, 1440);
  await t30(b, 1280);
  await t30(b, 390);
  await t30(b, 1440);
  await t32login(b);
  for (const w of [1280, 390]) await t32(b, w);
  await t32csp(b);
  await labels(b);
  await migrate(b);
  await migrateV2(b);
  await phone(b);
  await b.close();
  sv.close();
  console.log(`\n結果：OK ${pass} / NG ${fail}`);
  console.log(errs.length ? '画面のエラー：\n' + errs.join('\n') : '画面のエラー なし');
  process.exit(fail || errs.length ? 1 : 0);
})();
