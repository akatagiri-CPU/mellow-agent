/* 試作版の確認スクリプト（Playwright）
 * 実行：node prototypes/merveille-weekly-mtg/tests/check.js
 * 1人ずつの箱（v4）の確認。PC幅1280とスマホ幅390の両方で動かす。
 * 中で小さなサーバーを立て、画面の確認は http://127.0.0.1:<port>/index.html?localtest=1（ローカル確認モード）で行う。
 *  0) ログイン（パラメータなし・本番URLではログイン画面だけ、DOMに中身なし）、招待の確認、共有データの同期、招待メンバーの画面
 *     Firebase は偽物に差し替える（本物には接続しない）
 *  1) 人物リストでの切り替え、6つのタブが同じ箱の中で切り替わる
 *  2) 先週のアクションプランと結果がアイコンと言葉で出る、その場で結果を選べる、アクションプランの文が省略されない
 *  3) 持ち越しの自動化
 *  4) 順調の人の箱：数字が先、月間累計の表示、アクションプランを開いて書ける
 *  5) 前週のアクションプランがあるのに「なし」と出ない、「施策」の言葉が出ない
 *  6) 自動判定、個人の目標達成基準、手動区分の優先、値が無いときの扱い
 *  7) メモ（ログイン中の人の氏名で書く。今週の面談の右横で書き、週の詳細で読める）
 *  8) 管理終了と取り消し、管理終了の一覧から開いて管理に戻す
 *  9) 以前の保存形式（v1）からの移行で、アクションプラン・結果・メモ・管理終了を失わない
 * 10) スマホ：管理者のスマホ表示（押しやすさ、横スクロールなし、メモ）。新人本人の画面は持たない
 * 11) 画面に「＋」ボタン、禁止記号、絵文字、時間表記、件数の小数がない
 * 13) 先週の振り返り（実行状況と効果検証、検証待ちの残り）、管理者の事前記入とMTGメモ、完了条件と効果の確認日、管理者の振り返りとアクションプランに入れる、週の詳細で見返す、以前のv2保存内容
 * 14) 固定の見出し・ボタン・案内文に個人名「原」がない
 * 15) 主担当が複数（原・河村）：一覧の担当名、絞り込み、基本情報での変更、アクションプランの「誰が」、PCの左サイドバー固定
 * 16) 記入者と日時、再編集ごとの編集履歴（前の内容も残る）。編集日時は所要時間の表記に当たらない
 * 18) 本質が書ける週報：見出しとプレースホルダー、共有事項（記入・保存・記入者・編集履歴・折りたたみ・月間レビュー）
 * 17) 実運用の仕上げ：人を追加、試作データを消して空から始める（確認付き）
 * 12) 件数は整数（入力・自動計算・表示）、日付は 2026/10/20 の形、週の詳細は「翌週へ持ち越し」、提出の知らせがアクションプランに重ならない、スマホのタブが1行
 * 19) リーダー教育分析：状態ラベル、稼働前の除外、AI所見の条件、管理者だけに見えること、保存先、印刷に入らないこと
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

/** 左下の「その他」は必ず閉じて始まるので、画面を開くたびに一度だけ押して開いておく。閉じた状態は sideUi と ownFirst で確かめる */
/** 箱の6つのタブの文字。スマホでは「録音の一覧」を「録音」と短く出す */
const TABT = () => '今週の面談,月間レビュー,推移,録音の一覧,基本情報,管理終了';
const OPEN_SIDE = () => { const o = new MutationObserver(() => { const b = document.querySelector('.sacc:not(.open) .sach'); if (!b) return; o.disconnect(); setTimeout(() => { const x = document.querySelector('.sacc:not(.open) .sach'); if (x) { x.click(); if (document.activeElement) document.activeElement.blur(); } }, 0); }); o.observe(document, { childList: true, subtree: true }); };
/** スマホの幅では、人の一覧とほかの画面は3本線の引き出しの中、面談は3つの画面と下のタブに分かれる。
 *  試験が中のものを押す・読むときは、人の操作と同じ道順（3本線、下のタブ、ステップ、折りたたみ、メモのボタン）で先にそこを開く */
const mobM = (pg) => pg.viewportSize().width <= 820;
async function sheetTaps(b) {
  const c = await b.newContext(), p = await c.newPage(), L = Object.getPrototypeOf(p.locator('body')), P = Object.getPrototypeOf(p); await c.close();
  const org = { count: L.count, evaluate: L.evaluate }, small = (pg) => { const v = pg.viewportSize(); return !!v && v.width <= 820; };
  const MEMO = /#memo|comBlk|comF|addCom|cwk|\.cw\.aside|\.cml?\b|\.ci\b/;
  const ready = async (loc) => {
    const pg = loc.page(); if (!small(pg)) return '';
    // メモを開いた端末として始める試験では、閉じているメモを先に開く
    if (MEMO.test(String(loc)) && !(await org.count.call(loc))) await pg.evaluate(() => { const t = document.querySelector('.appbar .mtab'); if (t && localStorage.getItem('mv_memo_v1') === '1') t.click(); }).catch(() => 0);
    if (!(await org.count.call(loc))) return '';
    const q = await org.evaluate.call(loc.first(), (e) => {
      const l = document.querySelector('.layout'), $ = (x) => document.querySelector(x); if (!l || !$('.mham') || !l.contains(e)) return '';
      let did = ''; const memo = $('#memo'), side = e.closest('.side'), panel = e.closest('.mp[hidden]');
      if (memo && !memo.contains(e) && !e.closest('.appbar')) { $('[data-a="memoClose"]').click(); did = 'x'; }
      if (e.closest('.tabs')) return 'tab';
      if (panel) { const k = panel.dataset.mp; if (/\d/.test(k)) $('.mnav [data-v="now"]').click(); else $(`.mnav [data-v="${k}"]`).click(); did = 'x'; }
      return did + (side && !l.dataset.sh ? 's' : !side && l.dataset.sh ? 'c' : '');
    }).catch(() => '');
    if (q === 'tab') return q;
    // 引き出しは左から0.18秒で滑って出る。動いている途中の位置を測らないように、開き切るのを待つ
    if (/s/.test(q)) await pg.evaluate(async () => { document.querySelector('.mham').click(); const e = document.querySelector('.side'); if (e) await Promise.all(e.getAnimations().map((a) => a.finished.catch(() => 0))); }); else if (/c/.test(q)) await pg.evaluate(() => document.querySelector('.msh .mx').click());
    if (!(await org.count.call(loc))) return '';
    const g = await org.evaluate.call(loc.first(), (e) => {
      let did = ''; const x = !e.closest('.gh') && e.closest('.plist .pgx:not(.open):not(.qopen)'); if (x) { const t = x.querySelector(':scope > .gh [data-a="gTog"]'); if (t) { t.click(); did = 'g'; } }
      const D = 'details.mdet:not([open]), details.oldmtg:not([open])', su = e.closest('summary');
      for (let d = (su ? su.parentElement.parentElement : e).closest(D); d; d = d.parentElement.closest(D)) { d.open = true; did = 'g'; }
      return did;
    }).catch(() => '');
    if (q || g) await pg.waitForTimeout(40);
    return '';
  };
  for (const m of ['click', 'tap', 'dblclick', 'hover', 'fill', 'focus', 'press', 'type', 'pressSequentially', 'selectOption', 'isVisible', 'boundingBox', 'scrollIntoViewIfNeeded', 'check', 'uncheck']) {
    const f = L[m]; if (!f) continue;
    L[m] = async function (...a) {
      const r = await ready(this);
      if (r === 'tab') { if (m === 'click' || m === 'tap') return this.first().evaluate((e) => e.click()); if (m === 'isVisible') return true; }
      return f.apply(this, a);
    };
  }
  // 読むとき・測るときも、その画面を出してから。取得時刻の表示は「1 数字の確認」と実績の2か所にあるので、先頭を読む
  for (const m of ['innerText', 'allInnerTexts', 'textContent', 'inputValue', 'isEnabled', 'evaluate', 'evaluateAll']) { const f = L[m]; L[m] = async function (...a) { const one = m !== 'allInnerTexts' && m !== 'evaluateAll' && /'\.mvpl'/.test(String(this)) && small(this.page()); await ready(this); return f.apply(one ? this.first() : this, a); }; }
  { const f = L.count; L.count = async function () { if (MEMO.test(String(this))) await ready(this); return f.call(this); }; }
  for (const m of ['click', 'tap', 'fill', 'focus', 'hover', 'press', 'inputValue', 'isVisible', 'textContent']) P[m] = function (q, ...a) { return this.locator(q).first()[m](...a); };
  const sel = P.selectOption; P.selectOption = async function (q, v, o) {
    if (!q.startsWith('.psel') || !small(this)) return small(this) ? this.locator(q).first().selectOption(v, o) : sel.call(this, q, v, o);
    return this.locator(`.plist [data-tid="${v}"]`).first().click();
  };
  // 画面全体の文を確かめるときは、分かれている画面、引き出し、折りたたみの中もまとめて読む
  const it = P.innerText; P.innerText = async function (q, o) {
    if (q !== 'body' || !small(this)) return q === 'body' ? it.call(this, q, o) : this.locator(q).first().innerText(o);
    const st = await this.addStyleTag({ content: '.mp[hidden]{display:block!important}.side,.box>.bh,.box>.tabs{display:block!important}' }), ds = await this.evaluate(() => { const a = [...document.querySelectorAll('details.mdet:not([open])')]; a.forEach((d) => { d.open = true; }); return a.length; });
    const t = await it.call(this, q, o); await st.evaluate((e) => e.remove()); if (ds) await this.waitForTimeout(0); return t;
  };
}
/** スマホの幅のときだけ、面談の画面（1〜3、num：実績、rec：録音）や引き出し（side）を開く。PCでは何もしない */
async function mView(pg, k) { if (pg.viewportSize().width <= 820) await pg.locator(k === 'side' ? '.side .snav a' : /\d/.test(k) ? `[data-mp="${k}"] *` : k === 'num' ? '#mvsec' : '#recsec').first().isVisible(); }
async function open(b, width, tag, hash = '', o = {}) {
  const mobile = width < 500;
  const ctx = await b.newContext({ locale: 'ja-JP', viewport: { width, height: mobile ? 844 : 900 }, ...(mobile ? { isMobile: true, hasTouch: true } : {}) });
  const pg = await ctx.newPage();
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
  /** 月間レビューで、その週の詳しい記録を開く */
  H.week = async (d) => { if (await pg.locator('[data-a="mbBack"]').count()) await H.click('[data-a="mbBack"]'); await H.click(`.mbm [data-v="${d.slice(0, 7)}"]`); await H.click(`[data-a="mbOpen"][data-w="${d}"]`); };
  H.boxName = async () => (await pg.locator('.bh h1').innerText()).split('\n')[0].replace(/(重点|要注意|順調|管理終了|判定前)$/, '').trim();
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
const admin = () => me() === OWNER || (all()['invites/' + me()] || {}).role === 'admin';
const deny = () => { const e = new Error('denied'); e.code = 'permission-denied'; return e; };
const snap = (id, v) => ({ id, exists: () => v !== undefined, data: () => v, metadata: { hasPendingWrites: false } });
const online = () => (navigator.onLine ? Promise.resolve() : new Promise((r) => window.addEventListener('online', r, { once: true })));
export function getFirestore() { return {}; }
export function doc(db, c, id) { return { c, id, path: c + '/' + id }; }
export function collection(db, c) { return { c }; }
export function serverTimestamp() { return { __ts: 1 }; }
export async function getDoc(r) { if (!invited() || !ldOk(r.c)) throw deny(); return snap(r.id, all()[r.path]); }
export async function setDoc(r, v) {
  if (!invited() || !ldOk(r.c) || (r.c === LD && v.byEmail !== me()) || (r.c === 'invites' && (!admin() || r.id === OWNER || !['admin', 'leader'].includes(v.role)))) throw deny();
  const o = {}; Object.keys(v).forEach((k) => { o[k] = v[k] && v[k].__ts ? Date.now() : v[k]; });
  window.__writes = (window.__writes || 0) + 1;
  await online();
  if (window.__fakeFail) throw new Error('fail');
  const m = all(); m[r.path] = o; put(m); notify();
}
export async function updateDoc(r, v) { if (!admin() || r.c !== 'invites' || r.id === OWNER || (r.id === me() && v.role !== 'admin') || !all()[r.path]) throw deny(); const m = all(); Object.assign(m[r.path], v); put(m); notify(); }
export async function deleteDoc(r) { if (!admin() || (r.c === 'invites' && [OWNER, me()].includes(r.id))) throw deny(); const m = all(); delete m[r.path]; put(m); notify(); }
export async function getDocs(c) { if (!admin()) throw deny(); const m = all(); const d = Object.keys(m).filter((k) => k.startsWith(c.c + '/')).map((k) => snap(k.slice(c.c.length + 1), m[k])); return { docs: d, forEach: (f) => d.forEach(f) }; }
// AI壁打ちの2つの場所：直前の入力は管理者だけが読める。ルールが未反映のとき（__noAiRules）は、だれも読み書きできない
const LD = 'leaderAnalysis', ldOk = (c) => c !== LD || (admin() && !localStorage.getItem('__noAiRules')); // リーダー教育分析は管理者だけ
const aiCol = (c) => /^ai(Coach|Before)Logs$/.test(c), aiRead = (c) => invited() && !localStorage.getItem('__noAiRules') && (c !== 'aiBeforeLogs' || admin()) && ldOk(c);
export function where(f, op, v) { return [f, op === 'in' ? v : [v]]; }
export function query(c, ...w) { return { c: c.c, w }; }
export function writeBatch() {
  const q = []; return { set: (r, v) => q.push([r, v]), commit: async () => {
    window.__batches = (window.__batches || 0) + 1; await online();
    if (window.__fakeFail) throw new Error('fail');
    if (!invited() || localStorage.getItem('__noAiRules') || q.some(([r, v]) => !aiCol(r.c) || all()[r.path] || v.byEmail !== me())) throw deny();
    const m = all(); q.forEach(([r, v]) => { m[r.path] = Object.assign({}, v, { createdAt: Date.now() }); }); put(m); notify();
  } };
}
export function onSnapshot(r, next, err) {
  if (r.w) {
    if (!aiRead(r.c)) { setTimeout(() => err(deny()), 0); return () => {}; }
    let l = ''; const f = () => { const m = all(), d = Object.keys(m).filter((k) => k.startsWith(r.c + '/') && r.w.every(([a, v]) => v.includes(m[k][a]))).map((k) => snap(k.slice(r.c.length + 1), m[k])), j = JSON.stringify(d.map((x) => [x.id, r.c === LD && x.data()])); if (j === l) return; l = j; next({ forEach: (g) => d.forEach(g) }); };
    subs.push(f); setTimeout(f, 0); return () => { subs.splice(subs.indexOf(f), 1); };
  }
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
  await pg.addInitScript(OPEN_SIDE);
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
    await pg.click('#login'); await pg.waitForTimeout(1200); await pg.waitForFunction(() => 'appState/main' in JSON.parse(localStorage.getItem('__fakefs') || '{}'), null, { timeout: 8000 }).catch(() => 0);
    ok('招待された人は、メールアドレスを小文字にして確認され、アプリが開く', !!(await pg.$('.side')) && (await pg.locator('.bh h1').innerText()).includes('藤井 蓮'));
    const st = await fsGet(pg);
    ok('共有データが空のときは、初期データで appState/main を作る', !!st['appState/main'] && JSON.parse(st['appState/main'].data).v === 2 && st['appState/main'].updatedBy === 'hara@example.com' && !('ui' in JSON.parse(st['appState/main'].data)));
    ok('左下にログイン中のメールアドレスとログアウト', (await pg.locator('.acct .em').innerText()) === 'hara@example.com' && (await pg.locator('.acct [data-a="logout"]').innerText()) === 'ログアウト');
    ok('左下に保存の状態（保存済み）', (await pg.locator('#syncst').innerText()).trim() === '保存済み');
    ok('招待した人には「招待メンバー」のメニューを出さない', (await pg.locator('.snav a', { hasText: '招待メンバー' }).count()) === 0);
    await pg.evaluate(() => { location.hash = '#invites'; }); await pg.waitForTimeout(300);
    ok('招待した人が #invites を開いても、招待メンバーの画面は出ない', (await pg.locator('#invites').count()) === 0 && !!(await pg.$('.bh')));
    ok('メモは、招待の表示名（原）で書く（切り替えボタンはない）', (await pg.locator('.acct .me').innerText()).trim() === '原' && (await pg.locator('.byseg').count()) === 0);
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
    ok('招待の表示名が空なら、Googleアカウント名（河村）で出る', (await pg.locator('.acct .me').innerText()).includes('河村'));
    await grpOn(pg); await pg.evaluate(() => { location.hash = '#p/t23/now'; }); await pg.waitForTimeout(300);
    ok('自分のグループのメンバーには、メモを書ける', (await pg.locator('.cm [data-a="addCom"]').count()) === 1);
    ok('翌週のアクションプランに「誰が」の列と選ぶ欄は無い', (await pg.locator('#promsec select[aria-label="誰が"], #promsec .ph').count()) === 0 && !(await pg.locator('#promsec').innerText()).includes('誰が'));
    await pg.fill('#memo textarea', '河村からの申し送り'); await pg.click('#memo [data-a="addCom"]'); await pg.waitForTimeout(400);
    ok('メモは河村の氏名で記録される', (await pg.locator('.cm .ci').last().locator('.cn b').innerText()) === '河村');
    await pg.click('#promsec [data-a="addProm"]'); await pg.waitForTimeout(200); await pg.keyboard.type('河村が同行する'); await pg.evaluate(() => document.activeElement.blur()); await pg.waitForTimeout(300);
    const np = pg.locator('#promsec .pr', { hasText: '河村が同行する' }); 
    ok('リーダーは、自分のグループのメンバーにアクションプランを入れられる', (await np.locator('.stamp').innerText()).startsWith('記入：河村 '));
    ok('見出しに「主担当」は出ない', !(await pg.locator('.bh').innerText()).includes('主担当'));
    await pg.evaluate(() => { location.hash = '#p/t04/now'; }); await pg.waitForTimeout(300);
    ok('ほかのグループの人は、開けるが閲覧専用', (await pg.locator('#rolock').innerText()) === RO && (await pg.locator('.cm [data-a="addCom"], #promsec [data-a="addProm"]').count()) === 0);
    ok('リーダーには招待メンバーの画面を出さない（管理者だけ）', (await pg.locator('.snav a', { hasText: '招待メンバー' }).count()) === 0);
    await ctx.close();
    const t = await page(b, { user: 'tanaka@example.com', tag: '氏名・田中' });
    await t.pg.goto(`${ORIGIN}/index.html`);
    await t.pg.evaluate((x) => localStorage.setItem('__fakefs', x), seedFs);
    await t.pg.reload(); await t.pg.waitForTimeout(1200);
    ok('表示名もGoogleアカウント名も空なら、メールの@の前（tanaka）で出る', (await t.pg.locator('.acct .me').innerText()).trim() === 'tanaka');
    await t.ctx.close();
    const o = await page(b, { user: 'akatagiri@mellow-jp.biz', name: 'Akio K', tag: '氏名・管理者' });
    await o.pg.goto(`${ORIGIN}/index.html`); await o.pg.waitForTimeout(1200);
    ok('管理者は「片桐」で出る（Googleアカウント名ではなく）', (await o.pg.locator('.acct .me').innerText()).trim() === '片桐');
    await o.ctx.close();
  }
  // 原と片桐の2つの画面で、同じデータを見て書く
  {
    ok = okf('共有');
    const { ctx, pg: pa } = await page(b, { user: 'akatagiri@mellow-jp.biz', tag: '共有・片桐' });
    await pa.goto(`${ORIGIN}/index.html`);
    await pa.evaluate(() => localStorage.setItem('__fakefs', JSON.stringify({ 'invites/hara@example.com': { email: 'hara@example.com', name: '原' } })));
    await pa.reload(); await pa.waitForTimeout(1200);
    await grpOn(pa);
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
    ok('週の切り替えなど画面の表示状態は共有しない（片桐の画面の週は変わらない）', (await pa.locator('.wsw b').innerText()) === '12/13(日) の週' && (await ph.locator('.wsw b').innerText()) === '12/6(日) の週');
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
    const g1 = pa.locator('[data-b="wk.t04|2026-12-13.pre.gap"]');
    await g1.click(); await pa.keyboard.press('End'); await pa.keyboard.type('（片桐が補足）'); await pa.evaluate(() => document.activeElement.blur()); await pa.waitForTimeout(1300);
    ok('片桐が書き直した事前記入は、原の画面にも記入者「片桐」と編集履歴（6件）で出る', (await ph.locator('#anasec > .sh .stamp').innerText()).startsWith('記入：片桐 ') && (await ph.locator('.pre .hist summary').innerText()) === '編集履歴（6件）' && (await ph.locator('[data-b="wk.t04|2026-12-13.pre.gap"]').innerText()).includes('（片桐が補足）'));
    const g2 = ph.locator('[data-b="wk.t04|2026-12-13.pre.gap"]');
    await g2.click(); await ph.keyboard.press('End'); await ph.keyboard.type('（原が再修正）'); await ph.evaluate(() => document.activeElement.blur()); await ph.waitForTimeout(1300);
    await pa.locator('.pre .hist summary').click(); await pa.waitForTimeout(200);
    const hl = (await pa.locator('.pre .hist li').allInnerTexts()).filter((x) => x.includes('課題と事実'));
    ok('原が書き直すと、片桐の画面で記入者「原」・7件になり、片桐の書いた内容も履歴に残る', (await pa.locator('#anasec > .sh .stamp').innerText()).startsWith('記入：原 ') && (await pa.locator('.pre .hist summary').innerText()) === '編集履歴（7件）' && hl.length === 3 && /^片桐/.test(hl[1]) && hl[1].includes('（片桐が補足）') && !hl[1].includes('（原が再修正）') && /^原/.test(hl[2]) && hl[2].includes('（原が再修正）'));
    ok('履歴は共有データ（appState/main）に入っている', JSON.parse((await fsGet(pa))['appState/main'].data).wk['t04|2026-12-13'].log.filter((e) => e.g === 'pre' && e.f === 'gap').length === 3);
    // 人を追加も、全員で共有する
    await ph.evaluate(() => { location.hash = '#p/t21/now'; }); await ph.waitForTimeout(400);
    await ph.click('.side [data-a="addT"]'); await ph.waitForTimeout(200);
    ok('「人を追加」に主担当の欄は無い', (await ph.locator('.modal [name="main"]').count()) === 0 && !(await ph.locator('.modal').innerText()).includes('主担当'));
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
    const nav = await pg.locator('.snav:not(.mper .snav) a').allInnerTexts();
    ok('管理者には「月間目標と目標達成基準」「管理終了」の下に「招待メンバー」', nav.length === 6 && nav[1] === 'チーム一覧' && nav[2] === '組織と計画' && nav[4] === '招待メンバー' && nav[5].startsWith('リーダー教育分析'));
    if (width < 500) {
      await pg.click('.sach'); await pg.waitForTimeout(150);
      const r = await pg.evaluate(() => ({ side: document.querySelector('.side').getBoundingClientRect().height, hs: document.documentElement.scrollWidth > window.innerWidth + 1, em: !!document.querySelector('.acct .em').offsetParent, lo: document.querySelector('.acct .lo').getBoundingClientRect().height }));
      ok('スマホ：引き出しの中にメールアドレスとログアウト（横スクロールなし）', r.em && r.lo >= 32 && !r.hs);
      await pg.click('.sach'); await pg.waitForTimeout(150);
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
    ok('権限を選ばずに追加すると、リーダーになる', st['invites/hara@example.com'].role === 'leader' && Object.keys(st['invites/hara@example.com']).sort().join() === 'email,invitedAt,invitedBy,name,role' && (await rows().nth(1).locator('.ivk').innerText()) === 'リーダー');
    ok('追加した人が一覧に出る', (await rows().count()) === 2 && (await rows().nth(1).innerText()).includes('hara@example.com') && (await rows().nth(1).locator('[data-ivn]').inputValue()) === '原');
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

/* ---------- 1) 骨格：人物リスト、前後の人、進み具合、6つのタブ ---------- */
async function skeleton(b, width) {
  const H = await open(b, width, `骨格${width}`);
  const { pg, ok, has } = H;
  await H.reset();
  const mobile = width < 500;
  ok('最初の人は重点の藤井', (await H.boxName()) === '藤井 蓮');
  if (!mobile) {
    ok('「面談する人」「順調」の人数と「すべて閉じる」は一覧に出ない', !/面談する人|すべて閉じる|すべて開く/.test(await pg.locator('.side').evaluate((e) => [...e.children].filter((x) => !x.matches('.psel')).map((x) => x.textContent).join())));
    const dots = await pg.locator('.plist .pp').evaluateAll((as) => as.map((a) => a.querySelector('.dot').className.split(' ')[1]));
    ok('色点の並び（重点・要注意3・順調4）', dots.join(',') === 'focus,watch,watch,watch,normal,normal,normal,normal');
    const gaps = await pg.locator('.plist .pp .gp').allInnerTexts();
    ok('目標との差は整数（-4 -4 -2 -2 ±0 ±0 +1 +3）', gaps.join(' ') === '-4 -4 -2 -2 ±0 ±0 +1 +3');
    ok('差の色（マイナスは赤、0以上は緑）', (await pg.locator('.pp .gp.neg').count()) === 4 && (await pg.locator('.pp .gp.pos').count()) === 4);
  } else {
    ok('スマホでは人の一覧を3本線の引き出しに入れ、開くまで出さない', await pg.locator('.appbar .mham').isVisible() && !(await pg.evaluate(() => document.querySelector('.side').getClientRects().length)));
    ok('人を選ぶ切り替えにも整数の差（土屋 -4）', (await pg.locator('.psel option', { hasText: '土屋' }).innerText()).includes('-4') && !(await pg.locator('.psel select').innerText()).match(/\d\.\d/));
    await H.click('.sach'); // 「その他」を閉じた、開いた直後の状態で測る
    const tb = await pg.evaluate(() => { const a = [...document.querySelectorAll('.mnav button')].map((e) => e.getBoundingClientRect()); return { one: a.every((r) => Math.abs(r.top - a[0].top) < 1), nowrap: a.length === 4 && a.every((r) => r.height >= 44 && r.height < 64 && r.right <= innerWidth), side: document.querySelector('.appbar').getBoundingClientRect().height }; });
    ok('管理者のスマホ：下の4つのタブが1行に並ぶ', tb.one && tb.nowrap);
    ok(`管理者のスマホ：上部がコンパクト（帯の高さ ${Math.round(tb.side)}px）`, tb.side <= 56);
  }
  ok('旧い数値欄（今週の数値と推移・数値を編集・今月の数字・月間カレンダー）は今週の面談に出ない', await pg.evaluate(() => !document.querySelector('.cards3, .gauge, .mnum, .numh, #numedp, #calp, #mcal, [data-k^="wkn_"]') && !/今週の数値|数値を編集|今月の数字|月間カレンダー/.test(document.querySelector('.now').textContent)));
  await pg.evaluate(() => { window.__mark = 1; });
  await H.person('白石 悠');
  ok('人物リストで白石に切り替わる（ページの移動なし）', (await H.boxName()) === '白石 悠' && (await pg.evaluate(() => window.__mark)) === 1);
  const labels = TABT(pg).split(',');
  ok('箱のタブは6つ（コメントタブなし）', (await pg.locator('.tabs a').allInnerTexts()).join(',') === labels.join(','));
  let same = true;
  for (const l of labels) {
    await H.tab(l);
    const on = await pg.locator('.tabs a.on').innerText();
    const keep = (await H.boxName()) === '白石 悠' && (await pg.locator('.side').count()) === 1 && (await pg.evaluate(() => window.__mark)) === 1 && (await pg.locator('.modal').count()) === 0;
    if (on !== l || !keep) same = false;
    if (!(await H.noHScroll())) { same = false; console.log('  横スクロール', l); }
  }
  ok('6つのタブが同じ箱の中で切り替わり、人物リストと見出しが残る（横スクロールなし）', same);
  await H.tab('推移');
  await H.person('土屋 莉子');
  ok('人を変えてもタブはそのまま', (await pg.locator('.tabs a.on').innerText()) === '推移' && (await H.boxName()) === '土屋 莉子');
  ok('推移：折れ線・棒・アクションプランの達成', (await pg.locator('svg.lc .pt:not(.pf2)').count()) === 8 && (await pg.locator('svg.bc .bar').count()) === 8 && (await has('アクションプランの達成')) && (await has('12月の目標達成基準 0.59')));
  await H.click('.trend .rseg button', '4週');
  ok('推移：4週に切り替わる', (await pg.locator('svg.lc .pt:not(.pf2)').count()) === 4);
  await H.click('.trend .rseg button', '入社から');
  ok('推移：入社からに切り替わる', (await pg.locator('svg.lc .pt:not(.pf2)').count()) === 8);
  await H.tab('月間レビュー');
  await H.week('2026-12-06');
  ok('週の詳細：繰り越したアクションプランは「翌週へ繰り越し」', (await pg.locator('.wd').innerText()).includes('翌週へ繰り越し') && !(await pg.locator('.wd').innerText()).includes('繰り越し済み'));
  ok('週の詳細：選んだ週の中身', (await pg.locator('.wd h2').innerText()) === '12/6の週' && (await has('この週のアクションプランと結果')) && (await has('翌週の面談で入力')));
  await H.week('2026-11-22');
  ok('週の詳細：別の週を選ぶと同じ箱の中で切り替わる', (await pg.locator('.wd h2').innerText()) === '11/22の週' && (await has('訪問件数が計画に届いていない')) && (await pg.evaluate(() => window.__mark)) === 1);
  await H.ctx.close();
}

/* ---------- 2)〜5) 今週の面談：アクションプランと結果、持ち越し、期限超過、確定、順調の人 ---------- */
async function weekly(b, width) {
  const H = await open(b, width, `今週${width}`);
  const { pg, ok, has } = H;
  await H.reset();
  await H.person('土屋 莉子');
  const rows = pg.locator('#lastsec .rlist .rr');
  ok('先週のアクションプラン 12/6の週・3件', (await rows.count()) === 3 && (mobM(pg) || (await pg.locator('#lastsec .sh').innerText()).includes('12/6の週')));
  const icons = await rows.evaluateAll((rs) => rs.map((r) => r.querySelector('svg.ri').classList[1]));
  const words = await rows.locator('.rw').allInnerTexts();
  ok('実行状況はアイコンと言葉の両方（実行済・一部実行・未着手）', icons.join(',') === 'done,partial,no' && words.join(',') === '○ できた,× できなかった,× できなかった');
  ok('件数 実行済1 一部実行1 未着手1', (await pg.locator('#lastsec .cnt').innerText()).includes('○ 1　× 2') && (await rows.nth(1).locator('.ptag').innerText()) === '一部のみ');
  ok('繰り越したアクションプランには「繰り越し済み」と出て、ボタンは出ない', (await rows.nth(1).locator('.cdone').innerText()) === '繰り越し済み' && (await rows.nth(2).locator('.cdone').innerText()) === '繰り越し済み' && (await pg.locator('#lastsec .cov').count()) === 0);
  ok('翌週のアクションプラン：繰り越し2件に「継続2週目」が出る', (await has('先週からの繰り越し 2件')) && (await pg.locator('#promsec .pr .tag', { hasText: '継続2週目' }).count()) === 2);
  ok('今週の一番の課題の欄は無く、課題と事実にまとまっている', (await pg.locator('.issue, [data-b$=".issue"]').count()) === 0 && !(await has('今週の一番の課題')) && (await pg.locator('[data-b="wk.t04|2026-12-13.pre.gap"]').innerText()).length > 10);
  if (mobM(pg)) ok('翌週のアクションプランは、1件ずつ「何を」「完了の条件」「確認する日」の3つの欄で、「誰が」と空き行は無い', (await pg.locator('#promsec .ph, #promsec select[aria-label="誰が"], #promsec .emptyrow').count()) === 0 && (await pg.locator('#promsec .pr').evaluateAll((a) => a.every((e) => ['what', 'cond', 'due'].every((k) => e.querySelectorAll(`[data-b$=".${k}"]`).length === 1)))));
  else ok('翌週のアクションプランは、選ぶチェックと1行の入力枠だけで、見出しの列・「誰が」・完了条件の別枠・点線の空き行は無い', (await pg.locator('#promsec .ph, #promsec select[aria-label="誰が"], #promsec [data-b$=".cond"], #promsec .emptyrow').count()) === 0 && (await pg.locator('#promsec .pr').evaluateAll((a) => a.every((e) => e.querySelectorAll('.pw > .pck').length === 1 && e.querySelectorAll('.pw > .pt:not(.pf2)').length === 1))));
  ok('以前の約束に残る期限は、表示にも超過の判定にも使わない', (await pg.locator('.od, select[aria-label="いつまで"]').count()) === 0 && !/いつまで|期限なし|\d+\/\d+まで/.test(await pg.locator('#lastsec').innerText() + (mobM(pg) ? '' : await pg.locator('#promsec').innerText())));
  ok('前週のアクションプランがあるのに「なし」と出ない。アクションプランの呼び方は「アクションプラン」のまま', !(await has('前週のアクションプランはありません')) && !(await pg.locator('#lastsec .sh, #promsec .sh').allInnerTexts()).join('').includes('施策') && !(await has('初回')));
  ok('右（下）にこの週のメモが古い順（原・片桐だけ）', (await pg.locator('.cm .ci .cn b').allInnerTexts()).join(',') === '原,片桐');

  // アクションプランの文は省略しない
  const long = '断られたあとに一度だけ相手の言葉をくり返し、困りごとを一つ聞いてから、次の訪問日をその場で決めて手帳に書く';
  await H.click('#promsec [data-a="addProm"]');
  ok('「追加」を押すと行が増え、その行に入る', await pg.evaluate(() => document.activeElement && document.activeElement.classList.contains('pt')));
  await pg.keyboard.type(long); await H.blur();
  await pg.reload(); await H.w(250);
  const lp = pg.locator('#promsec .pr .pt:not(.pf2)', { hasText: '断られたあとに一度だけ' });
  const full = await lp.evaluate((e) => { const cs = getComputedStyle(e); return { t: e.textContent, clip: cs.textOverflow === 'ellipsis' || (cs.overflow === 'hidden' && e.scrollWidth > e.clientWidth + 1), h: e.getBoundingClientRect().height }; });
  ok('アクションプランの文は省略せず全文を折り返して表示（保存後も）', full.t === long && !full.clip && full.h > 30);
  const pf = await pg.locator('#lastsec .what').evaluateAll((es) => es.every((e) => { const cs = getComputedStyle(e); return cs.textOverflow !== 'ellipsis' && cs.whiteSpace !== 'nowrap'; }));
  ok('先週のアクションプランの文も省略しない', pf);
  // 文を空にすると外れる（取り消せる）
  await lp.click(); await pg.keyboard.press('Control+A'); await pg.keyboard.press('Delete'); await H.blur();
  ok('文を消したアクションプランは外れ、通知から取り消せる', (await pg.locator('#promsec .pr').count()) === 3 && (await pg.locator('#toast', { hasText: '外しました' }).count()) === 1);
  await H.click('#toast button', '取り消す');
  ok('取り消すとアクションプランが戻る', (await pg.locator('#promsec .pr').count()) === 4);

  // 藤井：結果が未入力。その場で選ぶ・持ち越しの自動化
  await H.person('藤井 蓮');
  ok('未入力の行は灰色の点線の丸', (await pg.locator('#lastsec .rlist svg.ri.none').count()) === 2 && (await pg.locator('#lastsec .cnt').innerText()).includes('未入力 2'));
  ok('期限を過ぎた記録があっても、期限の表示は出さない', (await pg.locator('.od').count()) === 0 && !(await pg.locator('#lastsec').innerText()).includes('期限'));
  await H.click('#lastsec .rlist .rr >> nth=0 >> .rseg button', '× できなかった');
  const r0 = pg.locator('#lastsec .rlist .rr').nth(0);
  ok('選んだあともアイコンと言葉で結果が分かる', (await r0.locator('svg.ri.no').count()) === 1 && (await r0.locator('.rw').innerText()) === '× できなかった');
  const c0 = pg.locator('#promsec .pr', { hasText: '1日10件の訪問を3日続ける' });
  ok('×にしただけでは翌週のアクションプランに入らず、「翌週のアクションプランへ繰り越す」が出る', (await c0.count()) === 0 && (await r0.locator('.cov').innerText()) === '翌週のアクションプランへ繰り越す');
  await r0.locator('.cov').click(); await H.w(250);
  ok('押すと内容がそのまま翌週のアクションプランに入り、「継続2週目」と「繰り越し済み」が出る', (await c0.count()) === 1 && (await c0.locator('.tag').innerText()) === '継続2週目' && (await r0.locator('.cdone').innerText()) === '繰り越し済み' && (await r0.locator('.cov').count()) === 0);
  await H.typeCe(r0.locator('.note'), '3日中2日で止まった');
  await H.click('#lastsec .rlist .rr >> nth=0 >> .rw');
  await H.click('#lastsec .rlist .rr >> nth=0 >> .rseg button', '○ できた');
  await H.typeCe(r0.locator('.note'), '3日中2日');
  ok('○ できたに変えると手を入れていない繰り越しは外れる', (await pg.locator('#promsec .pr', { hasText: '1日10件の訪問を3日続ける' }).count()) === 0 && (await pg.locator('#lastsec .rlist .rr').nth(0).locator('svg.ri.done').count()) === 1);
  ok('○の欄に書いた事実の一言が残る', (await pg.locator('#lastsec .rlist .rr').nth(0).innerText()).includes('3日中2日'));
  ok('未入力の件数が減る', (await pg.locator('#lastsec .cnt').innerText()).includes('未入力 1'));
  await H.click('#lastsec .rlist .rr >> nth=1 >> .rseg button', '× できなかった'); await H.click('#lastsec .rlist .rr >> nth=1 >> .cov');
  ok('ほかの×のアクションプランも繰り越せる', (await pg.locator('#promsec .pr', { hasText: '片桐と月間目標の立て方を確認する' }).locator('.tag').count()) === 1);
  const r1 = pg.locator('#lastsec .rlist .rr').nth(1);
  await H.typeCe(r1.locator('[data-b$=".why"]'), '訪問の件数が足りなかった');
  ok('×の下に書く欄は「できなかった理由（事実1行）」の1つだけ', (await r1.locator('.rmore [data-b]').evaluateAll((a) => a.map((e) => e.dataset.b.split('.').pop()).join())) === 'why');
  await pg.locator('#anasec [data-b$=".pre.gap"]').click(); await pg.keyboard.press('Control+A'); await pg.keyboard.press('Delete'); await H.blur();
  for (const k of ['gap', 'cause', 'plan', 'expect']) { const f = pg.locator(`#anasec [data-b$=".pre.${k}"]`); if (!(await f.innerText()).trim()) await H.typeCe(f, '訪問件数が足りず、話す機会そのものが少ない'); }
  await pg.locator('#promsec [data-a="addProm"]').first().click(); await H.w(200);
  await pg.keyboard.type('朝のうちに訪問先を10件決めてから出る'); await H.blur();
  ok('繰り越したアクションプランと並べて、新しいアクションプランも足せる', (await pg.locator('#promsec .pr').count()) >= 2 && (await pg.locator('#promsec .pr .tag.carry').count()) === 1);
  await H.tab('月間レビュー'); await H.week('2026-12-06');
  ok('週の詳細：12/6の週の結果が反映', (await pg.locator('.wd .rr').nth(0).locator('svg.ri.done').count()) === 1);
  await H.tab('今週の面談');

  // 週の切り替え：前の週でも前週のアクションプランを表示する
  await H.person('土屋 莉子');
  await H.click('.wsw .ib[data-d="-1"]');
  ok('12/6の週に切り替えると、先週（11/29の週）のアクションプラン3件が出る', (mobM(pg) || (await pg.locator('#lastsec .sh').innerText()).includes('11/29の週')) && (await pg.locator('#lastsec .rlist .rr').count()) === 3);
  await H.click('.wsw .ib[data-d="1"]');

  // 順調の人の箱
  await H.person('岡 美月');
  ok('順調のバッジと理由', (await pg.locator('.bh .bd.normal').count()) === 1 && (await has('生産性・着地予測ともに目標を満たしています')));
  ok('順調の人は、アクションプランと課題の4つの欄に「任意」と出る', (await pg.locator('.t-now .sh h3 .opt').allInnerTexts()).join() === '任意,任意,任意,任意');
  ok('前週のアクションプランがない人は「前週のアクションプランはありません。」', (await pg.locator('#lastsec').innerText()).includes('前週のアクションプランはありません。'));
  ok('1件も無い人にも、最初から1行目の入力枠が出ている', (await pg.locator('#promsec .pr .pt:not(.pf2)').count()) === 1 && (await pg.locator('#promsec .pt:not(.pf2)').innerText()) === '');
  await H.click('#promsec .pt:not(.pf2)');
  await pg.keyboard.type('来月の目標を本人と話して決める'); await H.blur();
  await pg.reload(); await H.w(250);
  ok('順調の人でもアクションプランを書ける（保存される）', (await pg.locator('#promsec .pr').count()) === 1 && (await pg.locator('#promsec').innerText()).includes('来月の目標を本人と話して決める'));
  await H.person('佐伯 陽');
  ok('順調の人でも先週のアクションプランと結果が見られる（アイコンと言葉）', (await pg.locator('#lastsec svg.ri.done').count()) === 1 && (await pg.locator('#lastsec').innerText()).includes('紹介の依頼を週3回切り出す'));
  await H.ctx.close();
}

/* ---------- 6) 自動判定・目標達成基準・手動区分 ---------- */
async function judge(b, width) {
  const H = await open(b, width, `判定${width}`);
  const { pg, ok, has } = H;
  await H.reset();
  await H.person('森 千夏');
  ok('森：着地予測が目標未満のため要注意', (await pg.locator('.bt2 .why').innerText()) === '着地予測が目標未満のため要注意');
  await H.person('白石 悠');
  ok('白石：生産性も着地予測も下回り要注意', (await pg.locator('.bt2 .why').innerText()) === '生産性が今月の目標達成基準を下回る、着地予測が目標未満のため要注意');
  await H.person('土屋 莉子');
  ok('土屋：両方の理由', (await pg.locator('.bt2 .why').innerText()) === '生産性が今月の目標達成基準を下回る、着地予測が目標未満のため要注意');
  await H.person('藤井 蓮');
  ok('藤井：手動の重点（自動判定は要注意）', (await pg.locator('.bh .bd.focus').count()) === 1 && (await pg.locator('.bt2 .why').innerText()).includes('手動で重点'));

  // 個人の目標達成基準（基本情報タブ）
  await H.person('岡 美月');
  await H.tab('基本情報');
  ok('基本情報：本人のこと・目標と目標達成基準・区分・区分の決まり方', (await has('本人のこと')) && (await has('目標と目標達成基準')) && (await has('区分の決まり方')) && (await has('変更の記録')));
  const per = pg.locator('[data-b="master.pstd.per.t24"]');
  await per.fill('0.7'); await per.press('Enter'); await H.w(250);
  ok('この人だけの目標達成基準0.7で要注意（生産性が目標達成基準未満）', (await pg.locator('.bh .bd.watch').count()) === 1 && (await pg.locator('.bt2 .why').innerText()) === '生産性が今月の目標達成基準を下回るため要注意');
  ok('区分の決まり方：目標達成基準 0.70 未満', (await pg.locator('.rule').innerText()).includes('今月の目標達成基準 0.70 未満'));
  ok('面談する人に移る（5名）', (await pg.locator('.psel optgroup[label^="面談する人"]').getAttribute('label')) === '面談する人 5名');
  ok('変更の記録に残る', (await pg.locator('.log').innerText()).includes('この人だけの目標達成基準を0.7に変更'));
  const per2 = pg.locator('[data-b="master.pstd.per.t24"]');
  await per2.fill(''); await per2.press('Enter'); await H.w(250);
  ok('空欄にすると自動計算の目標達成基準（11件 ÷ 17日 = 0.65）に戻り順調', (await pg.locator('.bh .bd.normal').count()) === 1);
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
  ok('月間目標が空なら0とせず、理由を出して要注意', (await pg.locator('.bt2 .why').innerText()) === '月間目標が未入力のため要注意' && (await pg.locator('.rule').innerText()).includes('月間目標が未入力'));
  const tg2 = pg.locator('[data-b="master.targets.t24|2026-12"]');
  await tg2.fill('11'); await tg2.press('Enter'); await H.w(250);
  ok('目標を戻すと順調', (await pg.locator('.bh .bd.normal').count()) === 1);

  // 手動区分の優先と自動判定に戻す
  await H.person('土屋 莉子');
  await H.click('.info .rseg button', '順調');
  ok('手動で順調にすると、自動判定（要注意）より優先', (await pg.locator('.bh .bd.normal').count()) === 1 && (await pg.locator('.bt2 .why').innerText()).includes('手動で順調にしています（自動判定は要注意）'));
  await H.tab('今週の面談');
  ok('手動で順調にすると、アクションプランと課題が「任意」になる', (await pg.locator('.t-now .sh h3 .opt').count()) === 4);
  await H.tab('基本情報');
  await H.click('.info .rseg button', '重点');
  ok('手動で重点', (await pg.locator('.bh .bd.focus').count()) === 1);
  await H.click('.info .rseg button', '自動判定に従う');
  ok('自動判定に従うに戻すと要注意', (await pg.locator('.bh .bd.watch').count()) === 1 && (await pg.locator('.info .rseg button.on').innerText()) === '自動判定に従う');

  // 月間目標と目標達成基準の画面：目標達成基準は 月間目標 ÷ 予定稼働日数 の自動計算
  await H.go('#targets');
  ok('月間目標と目標達成基準の画面。全員共通の目標達成基準の欄は無い', (await pg.locator('.tr2').count()) === 8 && !(await has('生産性の目標達成基準（全員）')) && (await pg.locator('[data-b="master.pstd.def"]').count()) === 0);
  const perO = pg.locator('[data-b="master.pstd.per.t15"]');
  await perO.fill('0.8'); await perO.press('Enter'); await H.w(250);
  ok('個人の値（小田0.8）が自動計算より優先', (await pg.locator('.tr2', { hasText: '小田 湊' }).locator('.bd.watch').count()) === 1 && (await pg.locator('.tr2', { hasText: '佐伯 陽' }).locator('.bd.normal').count()) === 1);
  const tgS = pg.locator('.tr2', { hasText: '佐伯 陽' }).locator('input.tg');
  await tgS.fill('12'); await tgS.press('Enter'); await H.w(250);
  ok('月間目標を上げると佐伯が要注意（着地予測が目標未満）', (await pg.locator('.tr2', { hasText: '佐伯 陽' }).locator('.bd.watch').count()) === 1);
  await H.go('#p/t25/now');
  ok('箱にもすぐ反映（目標達成基準も 12件 ÷ 17日 = 0.71 に上がる）', (await pg.locator('.bt2 .why').innerText()) === '生産性が今月の目標達成基準を下回る、着地予測が目標未満のため要注意');
  await H.ctx.close();
}

/* ---------- 7) メモ（ログイン中の人の氏名で書く） ---------- */
async function comments(b, width) {
  const H = await open(b, width, `申し送り${width}`);
  const { pg, ok, has } = H;
  await H.reset();
  await H.person('土屋 莉子');
  const cm = pg.locator('.cm');
  ok('右横の見出しは「メモ」（面談中のメモ（自由記載））', (await cm.locator('h3').innerText()).replace(/\s+/g, '') === (mobM(pg) ? 'メモ週報のメモ（自由記載）' : 'メモ面談中のメモ（自由記載）'));
  ok('入力欄の案内は、だれでも書ける言葉', (await cm.locator('textarea').getAttribute('placeholder')) === (mobM(pg) ? '気づきや、次の週報で話したいこと' : '面談中の気づきや、次の面談で話したいこと') + 'を書く（Enterで改行、Ctrl+Enterで書き込む）');
  ok('書き手の切り替えも「○○として書き込み」も無く、入力欄と同じ幅の「書き込む」だけが1行で出る', (await cm.locator('.byseg').count()) === 0 && !(await cm.innerText()).includes('として書き込み') && (await cm.locator('.cwb').innerText()).trim() === '書き込む' && await cm.evaluate((e) => { const r = (q) => e.querySelector(q).getBoundingClientRect(), b = r('.cwb .btn'), t = r('textarea'); return Math.abs(b.width - t.width) < 2 && Math.abs(b.left - t.left) < 2 && b.height <= 46; }));
  ok('メモ欄の見出し・案内に、役職や氏名を出さない', !/管理者|片桐|リーダー/.test(await cm.evaluate((e) => [e.querySelector('.cmh').textContent, e.querySelector('.cw').textContent, e.querySelector('textarea').placeholder].join())));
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
  // 週の詳細で、その週のメモを読める
  await H.tab('月間レビュー'); await H.week('2026-12-06');
  ok('週の詳細：その週のメモを読める（12/6の週 2件）', (await pg.locator('#pmemo .ci').count()) === 2 && (await pg.locator('#pmemo h3').innerText()) === 'この週のメモ');
  await H.week('2026-11-22');
  ok('週の詳細：メモの無い週は、無いことが分かる', (await pg.locator('#pmemo .ci').count()) === 0 && (await pg.locator('#pmemo').innerText()).includes('この週のメモはありません。'));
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
  ok('引き継ぎの下書きを箱の記録から作る', (await pg.locator('.hand').innerText()).includes((await pg.evaluate(() => window.MV.initialState().wk['t04|2026-12-13'].pre.gap)).slice(0, 15)) && (await pg.locator('.hand').innerText()).includes('生産性 0.38、着地予測 6件（目標 10件）'));
  const ED = '[data-b="ui.end.t04.end"]';
  ok('理由を選ぶまで、管理を終える日の欄も説明も出ない', (await pg.locator(ED).count()) === 0 && !(await pg.locator('.endv').innerText()).match(/管理を終える日|管理終了日|この日から/));
  await H.click('.btn.danger');
  // 理由は下書きにしない：もう一度押すと外れる、再読み込みやタブの移動で残らない、端末にも書かれない
  const K = 'merveille-weekly-mtg:v2', on = () => pg.locator('.rcd.on').count(), kept = () => pg.evaluate((k) => JSON.stringify((JSON.parse(localStorage.getItem(k)).ui || {}).end || {}), K);
  await H.click('.rcd', '異動'); const o1 = await on(); await H.click('.rcd', '異動'); ok('同じ理由をもう一度押すと、選択が外れて日付の欄も消える', o1 === 1 && (await on()) === 0 && (await pg.locator('.rcd[aria-checked="true"]').count()) === 0 && (await pg.locator(ED).count()) === 0);
  await H.click('.rcd', '退職'); await pg.fill(ED, '2026-12-17'); await H.blur(); await pg.locator('.endv textarea.memo').fill('書きかけの見本'); await H.blur(); await H.w(900); const k1 = await kept();
  await pg.reload(); await H.w(500); ok(`理由と日付は保存せず、再読み込みすると選ばれていない。終了メモの下書きは残る（${k1.length}字）`, (await pg.locator('#reasons').count()) === 1 && (await on()) === 0 && !/"(reason|end)":/.test(k1) && k1.includes('書きかけの見本') && (await pg.locator('.endv textarea.memo').inputValue()) === '書きかけの見本');
  await H.click('.rcd', '退職'); await H.go('#p/t04/past'); await H.go('#p/t04/end'); ok('ほかのタブへ移ると、選びかけの理由は外れる', (await on()) === 0);
  await H.w(900); await pg.evaluate((k) => { const s = JSON.parse(localStorage.getItem(k)); s.ui.end = { t04: { reason: 'indep', end: '2026-12-18', memo: '以前のメモ' }, t22: { reason: 'quit', end: '2026-12-18', memo: '' } }; s.master.ended.t23 = { start: '', end: '2026-12-01', reason: 'transfer', memo: '終了済みの見本', at: '2026-12-01' }; addEventListener('pagehide', () => localStorage.setItem(k, JSON.stringify(s))); }, K);
  await pg.reload(); await H.w(900); const k2 = await kept(), e23 = await pg.evaluate(() => window.MV.app.state().master.ended.t23); ok('以前の版が残した理由の下書きは、開いただけで消える。管理終了済みの人の記録とメモは変わらない', (await on()) === 0 && !/"(reason|end)":/.test(k2) && k2.includes('以前のメモ') && e23.reason === 'transfer' && e23.end === '2026-12-01' && e23.memo === '終了済みの見本');
  await pg.evaluate(() => { delete window.MV.app.state().master.ended.t23; }); await H.go('#p/t04/past'); await H.go('#p/t04/end');
  await H.click('.btn.danger');
  ok('理由を選ばないと終了できない', (await pg.locator('.rc.miss').count()) === 1 && (await pg.locator('.modal').count()) === 0);
  await H.click('.rcd', '独り立ち');
  ok('選んだ理由は紺の枠', (await pg.locator('.rcd.on').innerText()).includes('独り立ち'));
  ok('理由を選ぶと「管理を終える日」が空欄で出て、下に小さく説明が付く', (await pg.inputValue(ED)) === '' && (await has('管理を終える日')) && (await pg.locator('.endn').innerText()) === 'この日から新人の一覧から外れます' && await pg.evaluate((q) => document.querySelector('.endn').getBoundingClientRect().top >= document.querySelector(q).getBoundingClientRect().bottom && parseFloat(getComputedStyle(document.querySelector('.endn')).fontSize) <= 12, ED) && await H.noHScroll());
  await H.click('.btn.danger'); ok('日付が空のままでは終了できない', (await pg.locator('.modal').count()) === 0 && (await pg.locator('#toast').innerText()).includes('管理を終える日を入れてください'));
  await pg.fill(ED, '2026-12-19'); await H.blur(); await H.click('.btn.danger'); ok('先の日付では終了できない（押すとすぐに一覧から外れるため）', (await pg.locator('.modal').count()) === 0 && (await pg.locator('#toast').innerText()).includes('今日までの日付'));
  await pg.fill(ED, '2026-12-18'); await H.blur();
  await pg.locator('.endv textarea.memo').fill('切り返しの練習で安定してきた。');
  const hv = pg.locator('.hand .hv').nth(2);
  await hv.click(); await pg.keyboard.press('Control+A'); await pg.keyboard.type('月1回、原が数字を確認する'); await H.blur();
  await H.click('.btn.danger');
  ok('終了の直前に確認を出す', (await pg.locator('.modal').count()) === 1);
  await H.click('.modal .btn', '終了する');
  ok('管理終了の一覧に移り、土屋が載る', (await pg.locator('.er2', { hasText: '土屋 莉子' }).count()) === 1 && (await pg.locator('.er2').innerText()).includes('独り立ち'));
  if (width >= 500) ok('人物リストから外れる（7名）', (await pg.locator('.plist .pp').count()) === 7 && (await pg.locator('.pp', { hasText: '土屋' }).count()) === 0);
  else ok('人を選ぶ切り替えから外れる', (await pg.locator('.psel option', { hasText: '土屋' }).count()) === 0);
  await H.click('#toast button', '取り消す');
  ok('通知から取り消せる', (await pg.locator('.er2').count()) === 0);
  await H.go('#p/t04/end');
  await H.click('.rcd', '異動'); await pg.fill(ED, '2026-12-18'); await H.blur();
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
  await pg.selectOption('[data-a2="comBlk"]', 'rec');
  await pg.fill('.cw.aside textarea', '録音についてのメモ'); await pg.click('[data-a="addCom"]'); await H.w(300);
  ok('録音データへのメモに「録音データ」の印が付く', (await pg.locator('#memo .ci').last().locator('.cbk').innerText()) === '録音データ');
  await pg.fill('[data-rnew="url"]', 'javascript:alert(1)'); await pg.click('[data-a="recUrl"]'); await H.w(200);
  ok('javascript: のURLは受け付けない', (await pg.locator('.rci').count()) === 0 && (await pg.innerText('#toast')).includes('http://'));
  await pg.fill('[data-rnew="url"]', 'https://example.com/a'); await pg.click('[data-a="recUrl"]'); await H.w(700);
  ok('https のURLは追加できる', (await pg.locator('.rci a').getAttribute('href')) === 'https://example.com/a');
  ok('録音の欄を描き直しても、選んだメモの対象はそのまま', (await pg.locator('.cwk select').evaluate((e) => e.selectedOptions[0].textContent)) === '録音データ');
  ok('入力欄に文字数の上限がある', (await pg.locator('.cw.aside textarea').getAttribute('maxlength')) === '2000' && (await pg.locator('[data-rnew="title"]').getAttribute('maxlength')) === '100' && (await pg.locator('.rbt').getAttribute('maxlength')) === '100' && (await pg.locator('[data-rnew="url"]').getAttribute('maxlength')) === '2000');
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
    s.prom[X] = { id: X, tid: 't04', wk: '2026-12-13', what: 'だめ' }; s.prom.z1 = { id: X, tid: 't04', wk: '2026-12-06', what: X, who: X, due: X }; s.pres.z1 = { v: X, ev: X, note: X };
    s.com.z2 = { id: X, tid: 't04', wk: '2026-12-13', by: 'user', name: X, text: X, ts: X, at: X, block: X };
    s.recBoxes.z3 = { id: X, traineeId: 't04', title: X, memo: X, createdBy: X, createdAt: X, log: X };
    window.__inject = JSON.stringify(s);
    window.addEventListener('pagehide', () => localStorage.setItem(K, window.__inject));
  });
  await pg.reload(); await H.w(300);
  let bad = 0, seen = false;
  for (const h of ['#id=t04&tab=now', '#id=t04&tab=past', '#id=t04&tab=trend', '#id=t04&tab=info', '#id=t04&tab=end', '#id=t24&tab=end', '#id=n1&tab=now', '#id=n1&tab=info', '#ended', '#targets', '#org', '#invites']) {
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
  // ログインの受け渡しの部品。Rewrite で渡した先の応答には、設定案のヘッダーは付かない
  await ctx.route('**/__/auth/iframe', (rt) => rt.fulfill({ status: 200, contentType: 'text/html', body: '<p>relay</p>' }));
  const relay = await pg.evaluate(() => new Promise((r) => { const f = document.createElement('iframe'); f.src = '/__/auth/iframe'; f.onload = () => { let t = ''; try { t = f.contentDocument.body.textContent; } catch (e) { /* 止められたときは読めない */ } f.remove(); r(t); }; document.body.append(f); }));
  ok('ヘッダー付きでも、同じドメインのログインの受け渡し（/__/auth/iframe）を読める', relay === 'relay');
  await pg.goto(`${org}/index.html?localtest=1#id=t04&tab=now`); await pg.waitForTimeout(500);
  const wav = Buffer.alloc(8044, 128); wav.write('RIFF', 0); wav.writeUInt32LE(8036, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(8000, 28); wav.writeUInt16LE(1, 32); wav.writeUInt16LE(8, 34); wav.write('data', 36); wav.writeUInt32LE(8000, 40);
  await pg.setInputFiles('[data-recf]', { name: 'a.wav', mimeType: 'audio/wav', buffer: wav }); await pg.waitForTimeout(700);
  await pg.click('[data-a="recPlay"]'); await pg.waitForTimeout(700);
  ok('ヘッダー付きでも、録音（blob）を再生できる', (await pg.locator('.rau').evaluate((e) => e.readyState > 0 && e.src.startsWith('blob:'))));
  ok('ヘッダーで止められた読み込みがない', !blocked.length); if (blocked.length) console.log('  ', blocked);
  await ctx.close(); sv.close();
}

/* ---------- 9) 以前の保存形式からの移行 ---------- */
async function migrate(b) {
  const H = await open(b, 1280, '移行');
  const { pg, ok, has } = H;
  await pg.evaluate(() => { addEventListener('pagehide', () => {
    localStorage.clear();
    localStorage.setItem('merveille-weekly-mtg:v1', JSON.stringify({
      v: 1, seq: 50, weeks: {}, analyses: {}, decisions: { d1: { id: 'd1', tid: 't06', wk: '2026-11-29', title: '初期データ' }, d12: { id: 'd12', tid: 't04', wk: '2026-12-06', title: '同行で切り返しの場面を1回見る', owner: 'u2', due: '2026-12-10' } }, cases: {},
      prom: { q31: { id: 'q31', tid: 't04', wk: '2026-12-06', what: '断られた場面を1件日報に書く', who: 'self', due: '2026-12-11', at: '2026-12-10T15:30' }, p3: { id: 'p3', tid: 't01', wk: '2026-12-06', what: '初期データのアクションプラン', who: 'self' } },
      pres: { q31: { v: 'partial', note: '1件だけ書いた' } }, rep: {}, ui: {},
      master: { added: {}, edits: {}, targets: { 't04|2026-12': 10.6 }, archived: {}, memos: { t04: [{ at: '2026-12-09T10:00', text: '同行で入り方が良くなっていた' }] },
        ended: { t01: { start: '2026-10-15', end: '2026-12-11', reason: 'transfer', summary: '2課へ異動', strengths: '', remaining: '', support: '', final: '着地予測 8.0件', at: '2026-12-11T10:00' } }, pstd: { def: 0.45, per: {} } },
    }));
  }); });
  await pg.reload(); await H.w(300);
  ok('移行の通知', (await pg.locator('#toast', { hasText: '以前の保存内容を新しい形式に移しました' }).count()) === 1);
  await H.go('#p/t04/past'); await H.week('2026-12-06');
  const wd = await pg.locator('.wd').innerText();
  ok('入力済みのアクションプランと結果を移す', wd.includes('断られた場面を1件日報に書く') && wd.includes('1件だけ書いた'));
  ok('以前の週次MTGで決めた施策もアクションプランとして移す', wd.includes('同行で切り返しの場面を1回見る'));
  ok('初期データは重複させない', !(await H.text()).includes('初期データ'));
  await H.tab('月間レビュー');
  await H.week('2026-12-06');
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
    st.wk['t04|2026-12-13'].kat = { gap: '以前の指摘の1つ目', view: '以前の指摘の2つ目' };
    st.wk['t04|2026-12-13'].meta = Object.assign(st.wk['t04|2026-12-13'].meta || {}, { kat: { name: '片桐', ts: '2026-12-14T12:30' } });
    (st.wk['t04|2026-12-13'].log = st.wk['t04|2026-12-13'].log || []).push({ g: 'kat', f: 'gap', name: '片桐', ts: '2026-12-14T12:30', text: '以前の指摘の1つ目' }, { g: 'kat', f: 'view', name: '片桐', ts: '2026-12-14T12:30', text: '以前の指摘の2つ目' });
    Object.values(st.pres).forEach((r) => { delete r.ev; delete r.why; delete r.next; delete r.hyp; delete r.chk; });
    Object.values(st.prom).forEach((p) => { delete p.cond; delete p.vdate; delete p.crit; });
    st.ui = { week: '2026-12-13', pw: {}, range: '8', cf: '', by: 'u1', draft: {}, chg: {}, open: {}, end: {} };
    st.com.c900 = { id: 'c900', tid: 't04', wk: '2026-12-13', by: 'self', text: '以前に本人が書いたコメント', at: '2026-12-15' };
    st.ui.cf = '2026-12-07';
    st.wk['t04|2026-12-13'].issue = '以前の一番の課題だけの文'; // 課題と事実が空の週
    Object.assign(st.wk['t22|2026-12-13'], { issue: '以前の別の文', pre: { gap: 'すでに書かれた事実' }, refl: { chg: '以前の振り返り' } });
    st.com.c901 = { id: 'c901', tid: 't22', wk: '2026-12-13', by: 'user', name: '原', text: '以前の振り返りへのメモ', at: '2026-12-15', block: 'refl' };
    st.ui.comF = 'refl'; st.ui.comBlk = 'refl';
    st.prom.q900 = { id: 'q900', tid: 't04', wk: '2026-12-13', what: '以前の保存で入れたアクションプラン', who: 'self', due: '2026-12-18', at: '2026-12-15' };
    addEventListener('pagehide', () => { localStorage.clear(); localStorage.setItem('merveille-weekly-mtg:v2', JSON.stringify(st)); });
  });
  await pg.reload(); await H.w(300);
  await H.person('土屋 莉子');
  const rows = pg.locator('#lastsec .rlist .rr');
  ok('以前のv2保存内容でも開ける（入力したアクションプランも残る）', (await rows.count()) === 3 && (await pg.locator('#promsec .pr', { hasText: '以前の保存で入れたアクションプラン' }).count()) === 1);
  ok('以前の本人のコメントはメモに出さない（管理者・片桐のメモは残る）', !(await pg.locator('.cm').innerText()).includes('以前に本人が書いたコメント') && (await pg.locator('.cm .ci').count()) === 2);
  ok('効果検証が無い結果は「検証待ち」として扱う', (await rows.nth(0).locator('.evw').innerText()) === '検証待ち');
  await pg.evaluate(() => document.querySelectorAll('details.oldmtg').forEach((d) => (d.open = true))); await H.w();
  const mm = pg.locator('[data-b="wk.t04|2026-12-13.mtgMemo"]');
  ok('以前の指摘2項目は、MTGメモに自動でまとめて読み込まれる（消えない）', (await mm.innerText()).includes('以前の指摘の1つ目') && (await mm.innerText()).includes('以前の指摘の2つ目') && (await pg.locator('.oldmtg .ah .stamp').innerText()).startsWith('記入：片桐 ') && (await pg.locator('.oldmtg .hist summary').innerText()) === '編集履歴（2件）');
  const g0 = pg.locator('[data-b="wk.t04|2026-12-13.pre.gap"]');
  ok('以前の「今週の一番の課題」は、空だった「課題と事実」に引き継がれ、残りは空欄で書ける', (await g0.innerText()) === '以前の一番の課題だけの文' && (await pg.locator('#anasec .pre [contenteditable]').count()) === 5 && (await pg.locator('.oldiss').count()) === 0);
  await g0.click(); await pg.keyboard.press('Control+A'); await pg.keyboard.press('Delete'); await H.blur(); await pg.reload(); await H.w(300);
  ok('引き継いだ文を消すと、開き直しても戻らない', (await g0.innerText()) === '');
  await pg.locator('[data-b="wk.t04|2026-12-13.pre.gap"]').click(); await pg.keyboard.type('着地予測が目標に4件足りない'); await H.blur();
  await pg.reload(); await H.w(250);
  ok('書いた管理者の案が保存される', (await pg.locator('[data-b="wk.t04|2026-12-13.pre.gap"]').innerText()) === '着地予測が目標に4件足りない' && (await pg.locator('#promsec .pr', { hasText: '以前の保存で入れたアクションプラン' }).count()) === 1);
  await H.person('白石 悠');
  ok('両方書かれていた週は、課題と事実を変えず、以前の文も読める', (await pg.locator('[data-b="wk.t22|2026-12-13.pre.gap"]').innerText()) === 'すでに書かれた事実' && (await pg.locator('.oldiss').innerText()).includes('以前の別の文'));
  ok('以前の振り返りは画面に出ないが、保存には残る。振り返りへのメモは課題・解決策のメモとして読める', !(await H.has('教育担当者の振り返り')) && !(await H.has('教育担当の振り返り')) && await pg.evaluate(() => JSON.parse(localStorage.getItem('merveille-weekly-mtg:v2')).wk['t22|2026-12-13'].refl.chg === '以前の振り返り') && (await pg.locator('.cm .ci', { hasText: '以前の振り返りへのメモ' }).locator('.cbk').innerText()) === '課題・解決策');
  await H.person('土屋 莉子');
  ok('次に保存したとき、MTGメモに読み込んだ内容が保存され、以前の記録（kat）も消さずに残る', await pg.evaluate(() => { const r = JSON.parse(localStorage.getItem('merveille-weekly-mtg:v2')).wk['t04|2026-12-13']; return r.kat && r.kat.gap === '以前の指摘の1つ目' && r.mtgMemo === '以前の指摘の1つ目\n以前の指摘の2つ目'; }));
  await H.ctx.close();
}

/* ---------- 10) スマホ：管理者のスマホ表示。新人本人の画面は持たない ---------- */
async function phone(b) {
  const H = await open(b, 390, 'スマホ390', '');
  const { pg, ok } = H;
  await H.reset();
  await H.go('#p/t22/now');
  ok('管理者のスマホ：3本線が出て、下にも前後のボタンは無い', (await pg.locator('.appbar .mham').isVisible()) && (await pg.locator('.tnav').count()) === 0);
  ok('下のタブは4つで1行', (await pg.locator('.mnav button').allInnerTexts()).join(',') === '週報,実績,推移,録音' && (await pg.evaluate(() => { const t = document.querySelector('.mnav'), a = [...t.children].map((e) => e.getBoundingClientRect().top); return t.scrollWidth <= t.clientWidth + 1 && new Set(a).size === 1; })));
  await H.click('#lastsec .rlist .rr >> nth=1 >> .rseg button', '× できなかった');
  ok('白石の未入力の結果をその場で入れられる', (await pg.locator('#lastsec .rlist .rr').nth(1).locator('svg.ri.no').count()) === 1 && (await pg.locator('#lastsec .rlist .rr').nth(1).locator('.rw').innerText()) === '× できなかった');
  await pg.locator('.cm textarea').fill('一言の練習より先に、迷った理由を日報に書く話をします。');
  await H.click('.cm .btn', '書き込む');
  ok('スマホでもメモを書ける', (await pg.locator('.cm .ci').last().innerText()).includes('迷った理由を日報に書く'));
  const small2 = await pg.evaluate(() => [...document.querySelectorAll('.prb, .tabs a, .rseg button, [data-a="addProm"], .psel select, .wsw .ib, .ps, .cm .btn, .byseg button, .evw, .pdo, .cov, .tlh .lnk, .rw')].filter((e) => e.offsetParent && e.getBoundingClientRect().height < 44).map((e) => e.className + ':' + e.textContent.trim().slice(0, 8)));
  ok('管理者のスマホでも押す場所は44px以上', small2.length === 0); if (small2.length) console.log('  小さい', small2);
  const fs = await pg.evaluate(() => [...document.querySelectorAll('.cm textarea, .psel select')].every((e) => parseFloat(getComputedStyle(e).fontSize) >= 14));
  ok('入力欄の文字が小さすぎない', fs);
  let hs = true;
  for (const t of ['月間レビュー', '推移', '録音', '基本情報', '管理終了']) { await H.tab(t); if (!(await H.noHScroll())) { hs = false; console.log('  横スクロール', t); } }
  ok('どのタブも横スクロールなし', hs);
  // 以前の本人用リンクは管理画面に読み替える
  await H.go('#me/t22/now');
  ok('以前の本人用リンク（#me/…）は管理画面の今週の面談になる', (await H.nav()) === 't22/now' && (await pg.locator('.side').count()) === 1 && (await pg.locator('.tabs a').count()) === 6);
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
  // 効果の検証が残っているアクションプラン
  ok('効果の検証が残っているアクションプラン（11/29の週、判断保留で確認日が来たもの）', (await pg.locator('.vsec .rr').count()) === 1 && (await pg.locator('.vsec').innerText()).includes('原の訪問に1回同行する') && (await pg.locator('.vsec').innerText()).includes('判断保留'));
  ok('検証の残りは先週のアクションプランを増やさない（先週のアクションプランは3件のまま）', (await rows.count()) === 3);
  // 実行済でも検証待ちなら翌週に残る：白石の11/30のアクションプランを、12/6の週で検証待ちにする
  await H.person('白石 悠');
  await H.click('.wsw .ib[data-d="-1"]');
  await H.click('#lastsec .rlist .rr >> nth=0 >> .evw');
  await H.click('#lastsec .rlist .rr >> nth=0 >> .rseg.ev button', '検証待ち');
  await H.click('.wsw .ib[data-d="1"]');
  ok('検証待ちのままのアクションプランは、翌週にも検証対象として残る（重ねてアクションプランを作らない）', (await pg.locator('.vsec').innerText()).includes('提案のあとに聞く質問を2つ決める') && (await pg.locator('.vsec .wt').count()) === 1 && (await pg.locator('#promsec .pr', { hasText: '提案のあとに聞く質問を2つ決める' }).count()) === 0);
  await H.click('.vsec .evw');
  await H.click('.vsec .rseg.ev button', '改善あり');
  ok('検証が済むと残りから外れる', (await pg.locator('.vsec').count()) === 0);
  // 今週の分析：管理者の事前記入とMTGメモ
  await H.person('土屋 莉子');
  ok('面談の流れ：実績、先週のアクションプラン、課題・解決策、翌週のアクションプラン、共有事項、保存日時の順。教育担当者の振り返りは無い', await pg.evaluate(() => { const m = innerWidth <= 820, a = [m ? '.mnk' : '.kpis', '#lastsec', '#anasec', '#promsec', '#sharesec', '.foot'].map((q) => document.querySelector('.nm ' + q)); return a.every((e, i) => !i || (m ? !!(a[i - 1].compareDocumentPosition(e) & 4) : e.getBoundingClientRect().top > a[i - 1].getBoundingClientRect().top)) && (!m || a.map((e) => e.closest('.mp').dataset.mp).join('') === '112333') && !document.querySelector('#reflsec') && !/教育担当(者)?の振り返り/.test(document.body.innerText); }));
  ok(mobM(pg) ? '課題・解決策は、3項目が最初から見え、解決策と合格基準は折りたたみの中' : '課題・解決策5項目が番号付きで、折りたたみなしで最初から見えている', (await pg.locator('.pre .ar3').count()) === 5 && (await pg.locator('.pre .ak i').allInnerTexts()).join('') === '12345' && (await pg.locator('.pre .ak b').allInnerTexts()).join('|') === '課題と事実|本当の原因|根拠|解決策|合格基準' && await pg.evaluate(() => [...document.querySelectorAll('#anasec .pre .ce')].length === 5 && [...document.querySelectorAll('#anasec .pre .ce')].every((e, i) => (innerWidth <= 820 && i > 2 ? !!e.closest('.mdet') : !e.closest('details') && e.getBoundingClientRect().height >= 40))));
  ok('項目の見出しは濃い太字、例は中間のグレーで、本文と見分けがつく', await pg.evaluate(() => { const b = getComputedStyle(document.querySelector('.pre .ak b')), e = document.querySelector('.pre .ce'), t = e.textContent; e.textContent = ''; const p = getComputedStyle(e, '::before').color; e.textContent = t; return b.color === 'rgb(17, 24, 39)' && +b.fontWeight >= 700 && p === 'rgb(107, 114, 128)' && getComputedStyle(e).color === 'rgb(17, 24, 39)'; }));
  ok('課題・解決策は横いっぱいの1列に出る', await pg.evaluate(() => { if (innerWidth <= 820) { const a = [...document.querySelectorAll('.pre .ar3')].slice(0, 3).map((e) => e.getBoundingClientRect()); return a.every((r) => r.width > innerWidth * 0.8 && Math.abs(r.left - a[0].left) < 1); } const w = (q) => document.querySelector(q).getBoundingClientRect().width; return Math.abs(w('.pre .ar3') - w('#promsec')) < 2 && Math.abs(w('#anasec') - w('#promsec')) < 2; }));
  const mtg0 = await pg.evaluate(() => (JSON.parse(localStorage.getItem('merveille-weekly-mtg:v2') || '{}').wk || {})['t04|2026-12-13']?.mtgMemo ?? null);
  const preGap = pg.locator('[data-b="wk.t04|2026-12-13.pre.gap"]');
  const before = await preGap.innerText();


  await H.typeCe(pg.locator('[data-b="wk.t04|2026-12-13.pre.evid"]'), '（録音でも確認）'); await H.blur();
  await pg.reload(); await H.w(250);
  ok('以前のMTGメモの記録は消さずに残る', await pg.evaluate((m) => (JSON.parse(localStorage.getItem('merveille-weekly-mtg:v2')).wk['t04|2026-12-13'].mtgMemo ?? null) === m, mtg0));
  ok('ほかの項目を書いても、課題と事実はそのまま残る', (await pg.locator('[data-b="wk.t04|2026-12-13.pre.gap"]').innerText()) === before && (await pg.locator('[data-b="wk.t04|2026-12-13.pre.evid"]').innerText()).endsWith('（録音でも確認）'));
  // 翌週のアクションプラン：完了条件・効果の確認日・判断基準、持ち越しの経過
  const p0 = pg.locator('#promsec .pr').nth(0);
  ok(`以前の完了条件は${mobM(pg) ? '「完了の条件」の欄に入り' : '1行目の文につながり'}、効果の確認日と判断基準は以前の記録がある行だけに残る`, (mobM(pg) ? (await p0.locator('.pf2[data-b$=".cond"]').innerText()).trim() !== '' : /（完了条件：.+）$/.test(await p0.locator('.pt:not(.pf2)').innerText())) && !(await p0.locator('.pd').innerText()).includes('完了条件') && (await p0.locator('select[aria-label="効果の確認日"]').inputValue()) === '2026-12-21' && (await p0.locator('.pd').innerText()).includes('5件中3件以上'));
  const pc = pg.locator('#promsec .pr', { hasText: '同行して、決めた切り返しを確かめる' });
  ok('持ち越しは同じアクションプランを重ねず、経過を書き足す', (await pc.locator('.prog2').innerText()).includes('12/6の週 × できなかった') && (await pg.locator('#promsec .pr', { hasText: 'ロープレの型を見せる' }).count()) === 0);
  ok(mobM(pg) ? '入力はやること、完了の条件、確認する日の3つ' : '入力は行動と達成条件の1つだけ', (await pc.locator('[data-b]').evaluateAll((a) => a.map((e) => e.getAttribute('aria-label')).join())) === (mobM(pg) ? 'やること,完了の条件,確認する日' : '行動と達成条件') && (await pg.locator('.pdo').count()) === 0);
  await H.typeCe(pc.locator('.pt:not(.pf2)'), '。同行で決めた切り返しを2回使えたら○'); await H.blur();
  await p0.locator('select[aria-label="効果の確認日"]').selectOption('2026-12-23'); await H.w(200);
  await pg.reload(); await H.w(250);
  const pc2 = pg.locator('#promsec .pr', { hasText: '同行して、決めた切り返しを確かめる' });
  ok('1行に書いた達成条件と効果の確認日が保存される', (await pc2.locator('.pt:not(.pf2)').innerText()).includes('同行で決めた切り返しを2回使えたら○') && (await p0.locator('select[aria-label="効果の確認日"]').inputValue()) === '2026-12-23');
  // 順調の人：分析と振り返りは任意の折りたたみ
  await H.person('岡 美月');
  ok('順調の人の課題・解決策は任意', (await pg.locator('#anasec h3 .opt').count()) === 1);
  // 週の詳細で見返す
  await H.person('土屋 莉子');
  await H.tab('月間レビュー');
  await H.week('2026-12-06'); const wd = await pg.locator('.wd').innerText();
  ok('週の詳細：その週の課題・解決策・以前のMTGメモ・アクションプランの結果と効果検証', wd.includes('この週の課題・解決策') && wd.includes('会話が1往復で終わる訪問が多く') && wd.includes('MTGメモ') && wd.includes('断られた後の沈黙を本人が自覚できたのは良い前進') && wd.includes('× できなかった') && wd.includes('効果検証') && wd.includes('動かした結果（事実1行）') && wd.includes('できなかった理由（事実1行）') && wd.includes('翌週のアクション') && !wd.includes('教育担当者の振り返り'));
  ok('週の詳細：アクションプランの完了条件と効果の確認日も見返せる', wd.includes('訪問した件数のうち8割以上でメモがある') && wd.includes('2026/12/14'));
  if (width >= 500) ok('週の詳細：課題・解決策を読むだけで出し、以前のMTGメモは下にまとめて残す', await pg.evaluate(() => { const a = document.querySelector('.wd .pre'), k = document.querySelector('.wd .oldmtg'); return !!a && (!k || k.getBoundingClientRect().top >= a.getBoundingClientRect().bottom - 1); }));
  ok('週の詳細は読むだけ（入力欄なし）', (await pg.locator('.wd [contenteditable], .wd .rseg').count()) === 0);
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
  // 目標達成基準は小数第2位まで
  await H.go('#targets');
  ok('月間目標と目標達成基準：自動の目標達成基準は 0.65（11件 ÷ 17日）', (await pg.locator('.tr2', { hasText: '岡 美月' }).locator('.ast').innerText()).endsWith('0.65'));
  const pd = pg.locator('[data-b="master.pstd.per.t24"]'); await pd.fill('0.7'); await pd.press('Enter'); await H.w(250);
  ok('月間目標と目標達成基準：個人の目標達成基準も 0.70 の形で出る', (await pg.locator('[data-b="master.pstd.per.t24"]').inputValue()) === '0.70');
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
        ai: !document.querySelector('#mboard') && /施策/.test(txt.replace(/改善施策|次の施策/g, '')), // 「施策」は事前記入の項目名と、利用者が見出しを決めた月間レビューボードだけ
        dec: (txt.replace(/生産性 [\d.]+(から|（[^\d（）]*基準)[^\n]*/g, '').match(/\d\.\d+\s*件|[+\-−±]\d+\.\d/g) || []).join(','),
        od: document.querySelectorAll('.od').length,
        hs: document.documentElement.scrollWidth > window.innerWidth + 1,
      };
    });
    if (r.plus || r.sym || r.emoji || r.time || r.ai || r.dec || r.od > 1 || r.hs) bad.push(`${h} ${JSON.stringify(r)}`);
  }
  ok(`全${pages.length}画面：「＋」ボタン・禁止記号・絵文字・時間表記なし、「施策」は改善施策と次の施策の項目名、月間レビューボードだけ、件数と差に小数なし、期限超過ラベルは1つ以下、横スクロールなし`, bad.length === 0);
  bad.forEach((x) => console.log('  ', x));
  await H.ctx.close();
}

/* ---------- T-24 今週の入力項目（3項目）の確認（記入しやすさ・完了条件・初めてでも迷わない・振り返りの抜け防止）、URL、曜日、左のカード、削除の流れ ---------- */
async function t24(b, width) {
  const H = await open(b, width, 'T24-' + width);
  const { pg, ok } = H;
  const mobile = width < 500;
  const WD = '[日月火水木金土]';
  await H.reset();
  await H.go('#id=t22&tab=now');
  // URL：#id=<新人>&tab=<タブ>
  await H.go('#id=t04&tab=info');
  const nm04 = await pg.evaluate(() => window.MV.DataSource.trainee('t04').name);
  ok('#id=t04&tab=info で、その人の基本情報が開く', (await H.boxName()) === nm04 && (await pg.locator('.tabs a.on').innerText()) === '基本情報');
  await H.go('#id=t22&tab=past');
  ok('#id=t22&tab=past で、その人の月間レビューが開く', (await H.boxName()) === '白石 悠' && (await pg.locator('.tabs a.on').innerText()) === '月間レビュー');
  await H.tab('推移');
  ok('タブを押してもURLに # が出ず、開いたタブを覚える', (await H.nav()) === 't22/trend');
  await H.go('#p/t22/info');
  ok('以前の #p/… のリンクも開け、URLから # 以降が消える', (await H.nav()) === 't22/info' && (await pg.locator('.tabs a.on').innerText()) === '基本情報');
  await pg.goto(pg.url().split('#')[0] + '#id=t04&tab=past'); await H.w(600);
  ok('URLを直接開いても、その人とタブがそのまま出る', (await H.boxName()) === nm04 && (await pg.locator('.tabs a.on').innerText()) === '月間レビュー');
  // 曜日つきの日付
  await H.go('#id=t22&tab=now');
  ok('週の見出しは「12/13(日) の週」', (await pg.locator('.wsw b').innerText()) === '12/13(日) の週');
  ok('入社日は「2026/11/2(月)」のように曜日つき', new RegExp('入社 \\d{4}/\\d{1,2}/\\d{1,2}\\(' + WD.slice(1, -1).split('').join('|').replace(/^/, '(?:').replace(/$/, ')') + '\\)').test(await pg.locator('.bt2 .meta').innerText()));
  ok('メモの日時は「12/16(水) 18:40」の形', /^\d{1,2}\/\d{1,2}\([日月火水木金土]\) \d{2}:\d{2}$/.test(await pg.locator('.cm .ci .cn .mut').first().innerText()));
  ok('面談日は木曜の「12/17(木)」の形', (await pg.locator('.wsw .wmtg').textContent()) === `${mobM(pg) ? '実施日' : '面談日'} 12/17(木)`);
  // 左のカード
  if (!mobile) {
    const cards = await pg.locator('.plist .pp').evaluateAll((as) => as.map((a) => { const t = (q) => (a.querySelector(q) || {}).textContent || ''; return { id: a.dataset.tid, lbl: t('.lbl'), dot: !!a.querySelector('.pl1 .dot'), l2: a.querySelector('.pl2').innerText.replace(/\s+/g, ' ').trim(), h: a.getBoundingClientRect().height, gp: getComputedStyle(a.querySelector('.gp')).whiteSpace, gph: a.querySelector('.gp').getBoundingClientRect().height }; }));
    const wr = await pg.evaluate(() => { const s = window.MV.app.state(); return Object.keys(s.wk).filter((k) => k.endsWith('|2026-12-13') && [...Object.values(s.wk[k].pre || {}), s.wk[k].issue, s.wk[k].mtgMemo].some((v) => String(v || '').trim())).map((k) => k.split('|')[0]).concat(Object.values(s.prom).filter((p) => p.wk === '2026-12-13' && String(p.what || '').trim()).map((p) => p.tid)); });
    ok('左のカード：2行目は区分ラベル（設定した人だけ）と、その週に記入がある人の「記入済」だけ。「入力 X/3（○○%）」は出さない', cards.length >= 4 && cards.some((c) => wr.includes(c.id)) && cards.some((c) => !wr.includes(c.id)) && cards.every((c) => c.dot && c.h <= 56 && c.lbl !== '未設定' && c.l2 === [c.lbl, wr.includes(c.id) ? '記入済' : ''].filter(Boolean).join(' ')) && !/未確定|次：|超過|あと\d|入力 \d|%/.test(await pg.locator('.plist').innerText()));
    ok('左のカードの差（未算出を含む）は折り返さない', cards.every((c) => c.gp === 'nowrap' && c.gph < 24));
    await pg.fill('#srchq', '河村'); await H.w(200); const v0 = await pg.locator('.plist .pp:not([hidden])').count();
    await pg.fill('#srchq', '森'); await H.w(200);
    ok('上の検索は氏名だけで絞る（主担当の名前では当てはまらない）', v0 === 0 && (await pg.locator('.plist .pp:not([hidden]) .nm').allInnerTexts()).join() === '森 千夏' && (await pg.locator('#srchq').getAttribute('placeholder')) === '氏名で探す');
    await pg.fill('#srchq', ''); await H.w(200);
    ok('ログイン中の人の名前が上の帯に出る（固定の名前ではない）', (await pg.locator('.appbar .uchip b').innerText()) === '片桐');
  }
  // 禁止記号・横スクロール
  const bad = await pg.evaluate(() => { const t = document.body.innerText; return { sym: (t.match(/[＋★☆→■□▶▷※◆◇●⇒]/g) || []).join(''), hs: document.documentElement.scrollWidth > innerWidth + 1 }; });
  ok('上の帯・左のカードに禁止記号や「＋」がなく、横スクロールもない', !bad.sym && !bad.hs);
  await H.ctx.close();
}

/* ---------- 月間レビューボード（管理者向け） ---------- */
async function board(b, width) {
  const H = await open(b, width, `月間レビュー${width}`, '', { sideClosed: 1 }), { pg, ok } = H, mobile = width < 500, K = 'merveille-weekly-mtg:v2';
  const put = async (f) => { await H.w(900); await pg.evaluate(([src, k]) => { const s = JSON.parse(localStorage.getItem(k)); new Function('s', src)(s); addEventListener('pagehide', () => localStorage.setItem(k, JSON.stringify(s))); }, [f, K]); await pg.reload(); await H.w(400); };
  const t = (q) => pg.locator(q).innerText(), n = (q) => pg.locator(q).count();
  await H.reset(); await H.go('#p/t04/past');
  ok('組織の課に入っていない人は「比べられる人がいません」と出て、判定しない', (await pg.locator('.mst:not(:first-child) > small').allInnerTexts()).every((x) => x === '比べられる人がいません') && (await pg.locator('.mst:not(:first-child):is(.g, .r, .n)').count()) === 0);
  await put(`const N = {}, a = (id, kind, parent, ord) => { N[id] = { id, kind, parent, name: '見本' + id, ord, m: {} }; }; a('d1', 'dept', '', 1); a('g1', 'group', 'd1', 1); s.master.org = { nodes: N, mem: Object.fromEntries(['t04', 't21', 't22', 't23', 't24'].map((t) => [t, 'g1'])), edu: {} }; s.master.mv = Object.assign(s.master.mv || {}, { 't04|2026-10': { asOf: '2026-10-31', days: [], sum: {} }, 't04|2026-11': { asOf: '2026-11-30', days: [], sum: { work: 20, visits: 1000, wins: 5 } } });`); await H.go('#p/t04/past');
  ok('見出しは「管理者向け 月間レビューボード」で、以前の「週を選ぶ」一覧は無い', (await t('.mbh h2')) === '管理者向け 月間レビューボード' && (await n('.wl, .wi, #timeline')) === 0 && !(await H.has('過去の週')));
  ok('月の切り替えは横1行で、直近の月を選んだ状態から始まる', (await pg.locator('.mbm button').allInnerTexts()).join() === '10月,11月,12月' && (await t('.mbm .on')) === '12月' && await pg.evaluate(() => new Set([...document.querySelectorAll('.mbm button')].map((e) => Math.round(e.getBoundingClientRect().top))).size === 1));
  ok('記入済み・未記入・年の切り替えが出る', /記入済み 2\/2週/.test(await t('.mbs')) && /未記入 0週/.test(await t('.mbs')) && !(await t('#mboard')).includes('確定') && (await pg.locator('.mbs select').inputValue()) === '2026');
  const sm = await pg.locator('.mbx').allInnerTexts();
  ok('10秒サマリーは3箱：数字の現在地、詰まりと持ち越し、リーダーへの確認点', (await t('.mbsum h3')) === '管理者向け 10秒サマリー（自動集計）' && sm.length === 3 && ['数字の現在地', '詰まりと持ち越し', 'リーダーへの確認点'].every((x, i) => sm[i].includes(x)));
  ok(`数字の現在地：累計と目標、生産性と目標達成基準、週推移（${sm[0].replace(/\s+/g, ' ')}）`, /月間累計 4件（目標10件、差-6件）/.test(sm[0]) && /生産性 0\.36（今月の目標達成基準0\.59、差-0\.23）/.test(sm[0]) && sm[0].includes('週推移：'));
  ok('詰まりと持ち越し：最も弱い工程と、2週以上続く持ち越しが全件出る', sm[1].includes('最も弱い工程は契約率 11.11%') && (sm[1].match(/2週続く持ち越し/g) || []).length === 2);
  ok('リーダーへの確認点は1つから3つ', await pg.evaluate(() => { const k = document.querySelectorAll('.mbx')[2].querySelectorAll('li').length; return k >= 1 && k <= 3; }));
  const st = await pg.locator('.mst').allInnerTexts();
  ok('営業4工程：訪問数は達成に必要な1日の件数と現状（整数）、率は小数2桁で、4枚とも判定が出る', ['訪問数', '主権対面率', '商談移行率', '契約率'].every((x, i) => st[i].includes(`${i + 1}. ${x}`)) && /達成に必要な訪問\s*1日\d[\d,]*件/.test(st[0].replace(/\n/g, '')) && /現状\s*\d+件\/日/.test(st[0]) && st.slice(1).every((x) => /\d+\.\d{2}\s*%/.test(x)) && /訪問は足りている|訪問 1日あと[\d,]+件/.test(st[0]) && st.slice(1).every((x) => /定着|標準|詰まり/.test(x)));
  if (!mobile) ok('4枚は横1列に並ぶ', await pg.evaluate(() => new Set([...document.querySelectorAll('.mst')].map((e) => Math.round(e.getBoundingClientRect().top))).size === 1));
  // 計算の確認：日別の値から、画面とは別に数え直す
  const chk = await pg.evaluate(() => { const D = window.MV.DataSource, S = window.MV.app.state(), e = (S.master.mv || {})['t04|2026-12'] || window.MV.seedExternal.mv['t04|2026-12'], R = window.MV.nippo.rowsOf(e, '2026-12').filter((r) => r.date <= e.asOf), s = (k) => R.reduce((a, r) => a + (r[k] || 0), 0); return [Math.round(s('visits') / s('work')) + '', (s('main') / s('face') * 100).toFixed(2), ((s('inTalk') + s('outTalk')) / s('face') * 100).toFixed(2), ((s('inDeal') + s('outDeal')) / (s('inTalk') + s('outTalk')) * 100).toFixed(2)]; });
  ok(`4工程の値は、日別の合計から数え直した値と一致する（${chk.join('・')}）`, st.every((x, i) => x.includes(chk[i])));
  const ch = await pg.evaluate(() => { const g = [...document.querySelectorAll('.mbc .mbb')], l = document.querySelector('.mbc .sd').getBoundingClientRect(); return { w: g.map((e) => e.dataset.w), c: g.map((e) => e.classList[1]), hit: g.some((e) => { const v = e.querySelector('.v').getBoundingClientRect(); return v.top + 3 < l.bottom && v.bottom - 3 > l.top; }), sl: document.querySelector('.mbc .sl').textContent }; });
  ok('グラフ：その月の全週の棒と目標達成基準の破線。80%未満は赤で、数値は破線と重ならない', ch.w.join() === '2026-12-06,2026-12-13' && ch.c.join() === 'r,r' && !ch.hit && ch.sl === '今月の目標達成基準 0.59');
  ok('表は5列で、新しい週が上', (await pg.locator('.mbtb th').allTextContents()).join() === '週と実績,課題と打った施策,翌週の実行結果と事実,数字への効き目,詳細・メモ' && (await pg.locator('.mbtb tbody tr').evaluateAll((a) => a.map((x) => x.dataset.w))).join() === '2026-12-13,2026-12-06');
  const r1 = await t('.mbtb tr[data-w="2026-12-13"]'), r2 = await t('.mbtb tr[data-w="2026-12-06"]');
  ok('週は日曜から土曜までで、獲得・稼働・生産性と記入の状況が出る', r1.includes('12/13(日)の週') && r1.includes('12/13から12/19') && ['獲得', '稼働', '生産性'].every((x) => r1.includes(x)) && [r1, r2].every((x) => x.includes('記入済み')));
  ok('課題・解決策と、継続・新規の付いた施策が全件出る', r1.includes('課題') && r1.includes('解決策') && (r1.match(/継続2週目/g) || []).length === 2 && (r1.match(/新規/g) || []).length === 1);
  ok('翌週の結果：○・△・×と事実が施策と同じ番号で全件出る', ['○', '△', '×'].every((x) => r2.includes(x)) && r2.includes('9件中8件でメモあり') && r2.includes('記入は5日中2日だけ'));
  ok('数字への効き目：翌週との比べ方が出て、翌週がまだ無い週はその旨だけ', /上向き|下向き|横ばい/.test(r2) && r2.includes('生産性 0.25から0.25') && r1.includes('翌週の実績が入ると出ます'));
  ok('詳細・メモ：メモの件数とAI壁打ちの回数', r2.includes('メモ 2件') && r2.includes('AI壁打ち 0回') && (await n('[data-a="mbOpen"]')) === 2);
  // 色は、白・グレー・紺と、赤1色、黄緑1色だけ
  const col = await pg.evaluate(() => {
    const out = new Set(), hue = (c) => { const m = c.match(/[\d.]+/g).map(Number); if (m.length > 3 && !m[3]) return null; const [r, g, b] = m.map((x) => x / 255), hi = Math.max(r, g, b), lo = Math.min(r, g, b), d = hi - lo; if (d < 0.09) return null; return Math.round(60 * (hi === r ? ((g - b) / d + 6) % 6 : hi === g ? (b - r) / d + 2 : (r - g) / d + 4)); };
    document.querySelectorAll('#mboard, #mboard *').forEach((e) => { const s = getComputedStyle(e); ['color', 'backgroundColor', 'fill', 'stroke', 'borderTopColor', 'borderLeftColor'].forEach((k) => { if (!/^rgb/.test(s[k])) return; const h = hue(s[k]); if (h != null && !(h >= 200 && h <= 225) && !(h >= 350 || h <= 8) && !(h >= 78 && h <= 95)) out.add(`${e.className.baseVal ?? e.className}|${k}|${s[k]}`); }); });
    return [...out].slice(0, 8);
  });
  ok('ボードの色はベース・赤・黄緑の3系統だけ（黄色・オレンジが無い）', col.length === 0); if (col.length) console.log('  ', col);
  // 右のメモ欄は無く、サマリーが横いっぱい。一言はボタンを押したときだけ開く
  const lay = () => pg.evaluate(() => { const r = (q) => document.querySelector(q).getBoundingClientRect(), a = r('.mbsum'), m = r('.mbmid'), x = [...document.querySelectorAll('.mbx')].map((e) => e.getBoundingClientRect()); return { full: Math.abs(a.left - m.left) < 2 && Math.abs(a.right - m.right) < 2, rows: new Set(x.map((e) => Math.round(e.top))).size, minW: Math.min(...x.map((e) => e.width)), h: a.height, slack: Math.min(...[...document.querySelectorAll('.mbx')].map((e) => e.getBoundingClientRect().bottom - e.querySelector('ul').getBoundingClientRect().bottom)) }; });
  const l0 = await lay();
  ok(`右にメモ欄が無く、10秒サマリーが全幅（高さ${Math.round(l0.h)}px・1枚${Math.round(l0.minW)}px）`, (await n('.mb .cm, .mb #memo, .mb textarea, #mbnote')) === 0 && l0.full && (mobile || (l0.rows === 1 && l0.minW >= 280 && l0.slack <= 14)));
  const nb = '[data-a="mbNote"]', draft = '#mbnote textarea', coms = () => pg.evaluate(() => Object.values(window.MV.app.state().com).length), c0 = await coms();
  await pg.click(nb); await H.w(200);
  const pop = await pg.evaluate(() => { const r = document.querySelector('#mbnote').getBoundingClientRect(), b = document.querySelector('[data-a="mbNote"]').getBoundingClientRect(); return { below: r.top >= b.bottom - 1 && r.top - b.bottom < 20, inn: r.left >= 0 && r.right <= innerWidth, top: r.top >= 0 && r.bottom <= innerHeight }; }), l1 = await lay();
  ok('「リーダーへフィードバック」を押すと、すぐ下に入力枠が重なって開き、そのまま書ける。ほかの表示は動かない', (await t(nb)) === 'リーダーへフィードバック' && (await pg.getAttribute('#mbnote', 'aria-label')) === 'リーダーへフィードバック' && (await t('#mbnote h4')) === '12/13(日)の週のメモに残します' && pop.below && pop.inn && pop.top && Math.abs(l1.h - l0.h) < 1 && await pg.evaluate(() => document.activeElement.matches('#mbnote textarea')));
  if (process.env.SHOT) await pg.screenshot({ path: `${process.env.SHOT}/mbn_${width}.png` });
  await pg.click('#mbnote [data-a="addCom"]'); await H.w(200);
  ok('空のままでは書き込まず、枠も開いたまま', (await coms()) === c0 && (await n('#mbnote')) === 1);
  await pg.click(draft); await pg.keyboard.type('契約率の場面を'); await pg.keyboard.press('Escape'); await H.w(200);
  ok('Escで閉じてボタンに戻る。書き込まれない', (await n('#mbnote')) === 0 && (await coms()) === c0 && await pg.evaluate(() => document.activeElement.dataset.a === 'mbNote'));
  await pg.click(nb); await H.w(200);
  ok('開き直すと、書きかけの文が残っている', (await pg.inputValue(draft)) === '契約率の場面を');
  await pg.keyboard.type('確認してください'); await pg.click('#mbnote [data-a="addCom"]'); await H.w(300);
  const cs1 = await pg.evaluate(() => Object.values(window.MV.app.state().com).filter((c) => c.text === '契約率の場面を確認してください'));
  ok('書いたメモはその週のメモとして残り、件数が増えて枠は閉じる', cs1.length === 1 && cs1[0].tid === 't04' && cs1[0].wk === '2026-12-13' && cs1[0].name === '片桐' && (await coms()) === c0 + 1 && (await n('#mbnote')) === 0 && (await t('.mbtb tr[data-w="2026-12-13"]')).includes('メモ 3件'));
  await pg.click(nb); await H.w(150); await pg.keyboard.type('二件目の一言'); await pg.keyboard.press('Control+Enter'); await H.w(300);
  ok('Ctrl+Enterでも書き込める', (await coms()) === c0 + 2 && (await n('#mbnote')) === 0);
  await pg.click(nb); await H.w(150); await pg.click('[data-a="mbNoteX"]'); await H.w(150); const cl = await n('#mbnote'); await pg.click(nb); await H.w(150); await pg.click(nb); await H.w(150);
  ok('「閉じる」でも、ボタンをもう一度押しても閉じる', cl === 0 && (await n('#mbnote')) === 0);
  await pg.click(nb); await H.w(150); await H.go('#p/t04/now');
  ok('今週の面談の右のメモ欄はそのままで、書いた一言も読める', (await n(mobile ? '.layout > #memo' : '.now > #memo')) === 1 && (await n('#memo textarea')) === 1 && (await t('#memo')).includes('契約率の場面を確認してください') && (await t('#memo')).includes('二件目の一言'));
  await H.go('#p/t04/past'); ok('画面を移って戻ると、枠は閉じている', (await n('#mbnote')) === 0);
  if (!mobile) { await pg.reload(); await H.w(400); ok('再読み込みしても、書いた一言は残る', (await coms()) === c0 + 2); }
  // 以前の主担当の登録がほかの人でも、未設定でも、ボタンの言葉は同じで、画面には出ない
  const lb = [];
  for (const v of ["'河村'", "''", 'null']) { await put(`const E = s.master.edits; if (${v} == null) { if (s.tmpE) E.t04 = s.tmpE; else delete E.t04; delete s.tmpE; } else { if (!('tmpE' in s)) s.tmpE = E.t04 || null; E.t04 = Object.assign({}, E.t04, { main: ${v} }); }`); await H.go('#p/t04/past'); lb.push([await t(nb), (await t('.box')).includes('主担当 河村'), (await t('.box')).includes('主担当 原')].join('/')); }
  ok(`主担当がほかの人でも未設定でも「リーダーへフィードバック」（${lb.join('、')}）`, lb.join() === Array(3).fill('リーダーへフィードバック/false/false').join());
  // 週の詳細
  await pg.click('[data-a="mbOpen"][data-w="2026-12-06"]'); await H.w(300); const d = await t('#mbdetail');
  ok('詳細：当時の課題・アクションプラン・AI壁打ち・メモが読め、編集はできない', d.startsWith('月間一覧へ戻る') && ['12/6の週', 'この週の課題・解決策', 'この週のアクションプランと結果', 'この週のAI壁打ち', 'この週の壁打ちはありません。', 'この週のメモ', '聞くことを先に決めておくだけで'].every((x) => d.includes(x)) && (await n('#mbdetail [contenteditable], #mbdetail input, #mbdetail textarea')) === 0);
  ok('詳細を開くと先頭から見え、戻るボタンに移る', await pg.evaluate(() => document.activeElement.dataset.a === 'mbBack' && document.activeElement.getBoundingClientRect().top >= 0));
  await pg.click('[data-a="mbBack"]'); await H.w(300);
  ok('「月間一覧へ戻る」で元の月の一覧に戻り、開いた週のボタンに戻る', (await n('#mboard')) === 1 && (await t('.mbm .on')) === '12月' && await pg.evaluate(() => document.activeElement.dataset.w === '2026-12-06'));
  await pg.click('[data-a="mbOpen"][data-w="2026-12-06"]'); await H.w(200); await pg.click('[data-a="mbEdit"]'); await H.w(300);
  ok('「この週の記録を編集する」で、その週の今週の面談が開く', (await H.nav()) === 't04/now' && (await t('.wsw b')) === '12/6(日) の週');
  await H.go('#p/t04/past'); ok('ほかの画面から戻ると一覧から始まる', (await n('#mboard')) === 1);
  // 5週すべてに5件ずつ、長い文を入れる。未記入の週は1行
  const LONG = '訪問前に、その日の対象先ごとに聞くことを決めてメモに書き、断られた場面では理由を聞いてから次の質問に進む。'.repeat(3);
  await put(`const L = ${JSON.stringify(LONG)}; ['2026-11-01', '2026-11-08', '2026-11-15', '2026-11-22', '2026-11-29'].forEach((w, i) => { Object.values(s.prom).filter((p) => p.tid === 't04' && p.wk === w).forEach((p) => delete s.prom[p.id]); s.wk['t04|' + w] = { pre: { gap: '課題' + i + L + '課題の終わり', plan: L + '解決策の終わり' } }; for (let k = 0; k < 5; k++) { const id = 'h' + i + k; s.prom[id] = { id, tid: 't04', wk: w, what: L + '施策' + i + k + '終', who: 'self', due: '', at: w, cn: 1 }; s.pres[id] = { v: ['done', 'no', 'partial'][k % 3], note: L + '事実' + i + k + '終', why: '' }; } }); s.ui.week = '2026-12-13'; Object.keys(s.wk).filter((k) => k.startsWith('t04|2026-10')).forEach((k) => delete s.wk[k]); Object.values(s.prom).filter((p) => p.tid === 't04' && p.wk.startsWith('2026-10')).forEach((p) => delete s.prom[p.id]);`);
  await H.go('#p/t04/past'); await H.click('.mbm [data-v="2026-11"]');
  const full = await pg.evaluate(() => { const e = document.querySelector('.mbtb'), x = e.innerText, miss = []; for (let i = 0; i < 5; i++) { if (!x.includes('課題' + i)) miss.push('課題' + i); for (let k = 0; k < 5; k++) ['施策', '事実'].forEach((w) => { if (!x.includes(w + i + k + '終')) miss.push(w + i + k); }); } const cut = [...e.querySelectorAll('*')].filter((n) => { const s = getComputedStyle(n); return (n.scrollWidth > n.clientWidth + 1 && n.clientWidth > 0 && s.display !== 'inline') || s.textOverflow === 'ellipsis' || (s.webkitLineClamp && s.webkitLineClamp !== 'none') || (/hidden|auto|scroll/.test(s.overflowY) && n.scrollHeight > n.clientHeight + 1); }).map((n) => `${n.tagName}.${n.className} ${n.scrollWidth}/${n.clientWidth} ${n.textContent.slice(0, 24)}`); return { rows: e.querySelectorAll('tbody tr:not(.mbz)').length, miss, cut, bars: document.querySelectorAll('.mbb').length }; });
  ok(`5週すべてに5件ずつ長い文を入れても、全文が折り返して読める（${full.rows}週）`, full.rows === 5 && full.bars === 5 && !full.miss.length && !full.cut.length); if (full.miss.length || full.cut.length) console.log('  ', full.miss, full.cut);
  // 行末の閉じかっこを詰めるブラウザ（Chromium 131 と 138 で確認）では、「（±0件）」の端が欄から5px出ていた。幅を変えても出ないことと、詰めない指定を確かめる
  if (!mobile) {
    const sw = await pg.evaluate(() => { const e = document.querySelector('.mbtb'), bad = []; for (let x = 860; x <= 1260; x += 4) { e.style.width = x + 'px'; e.querySelectorAll('td p, td li, td li > div').forEach((n) => { if (n.scrollWidth > n.clientWidth + 1) bad.push(`${x}px ${n.scrollWidth}/${n.clientWidth} ${n.textContent.slice(0, 24)}`); }); } e.style.width = ''; return { bad, trim: getComputedStyle(e).textSpacingTrim, d: [...e.querySelectorAll('.dfb')].filter((n) => n.getClientRects().length !== 1).length, n: e.querySelectorAll('.dfb').length }; });
    ok(`表の幅を変えても文が欄から出ず、差のかっこは途中で切れない（差${sw.n}か所）`, !sw.bad.length && sw.n > 0 && sw.d === 0 && sw.trim === 'space-all'); if (sw.bad.length) console.log('  ', sw.bad.slice(0, 5));
  }
  ok('横スクロールなし', await H.noHScroll());
  await H.click('.mbm [data-v="2026-10"]');
  const z = await pg.evaluate(() => [...document.querySelectorAll('.mbtb tbody tr')].map((e) => [e.className, Math.round(e.getBoundingClientRect().height), e.innerText]));
  ok(`未記入の週は1行にまとまり、未記入の数に入る（${z.length}週・高さ${z.map((x) => x[1]).join()}）`, z.length >= 1 && z.every((x) => x[0] === 'mbz' && x[2].includes('未記入') && x[2].includes('詳細を開く') && (mobile || x[1] <= 48)) && (await t('.mbs')).includes(`未記入 ${z.length}週`));
  ok('禁止記号と「＋」が無く、所要時間の表現は利用者が決めた見出し「10秒サマリー」だけ', !/[★→■▶※⇒●◆＋]|\d+\s*(秒|分(?!の)|時間)/.test((await t('#mboard')).replace('10秒サマリー', '')));
  if (process.env.SHOT) await pg.screenshot({ path: `${process.env.SHOT}/mb_${width}.png`, fullPage: true });
  // ほかの担当のリーダーは見るだけ
  await pg.goto('about:blank'); await pg.goto(`${BASE}&role=leader&name=${encodeURIComponent('河村')}#p/t04/past`); await H.w(500);
  ok('リーダー：ほかの担当の新人のボードは読めるが、書き込み・編集のボタンは出ない', (await n('#mboard .mbtb tbody tr')) >= 1 && (await n('#mboard textarea, #mboard [data-a="mbNote"], #mboard [data-a="addCom"]')) === 0);
  await H.click('[data-a="mbOpen"]'); ok('リーダー：詳細は開け、編集のボタンは出ない', (await n('#mbdetail')) === 1 && (await n('[data-a="mbEdit"]')) === 0);
  await H.ctx.close();
}

/* ---------- 週は日曜始まり。以前の月曜のキーの引き継ぎ ---------- */
async function sundayKeys(b) {
  const H = await open(b, 1280, '日曜始まり'), { pg, ok } = H, K = 'merveille-weekly-mtg:v2';
  await H.reset(); await H.go('#p/t04/now'); await H.w(900);
  await pg.evaluate((k) => {
    const s = JSON.parse(localStorage.getItem(k)), mon = (w) => { const d = new Date(w + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); }, mv = (o) => Object.fromEntries(Object.entries(o || {}).map(([x, v]) => { const i = x.lastIndexOf('|'); return [x.slice(0, i + 1) + mon(x.slice(i + 1)), v]; }));
    s.wk = mv(s.wk); s.master.metrics = mv(s.master.metrics); [s.prom, s.com, s.master.nx || {}].forEach((m) => Object.values(m).forEach((x) => { if (x && x.wk) x.wk = mon(x.wk); })); s.ui.week = '2026-12-14';
    s.wk['t04|2026-12-14'].pre.gap = '月曜に書いた課題'; s.wk['t04|2026-12-13'] = { pre: { gap: '日曜に書いた課題' } };
    s.com.old1 = { id: 'old1', tid: 't04', wk: '2026-12-07', text: '以前の月曜の週のメモ', name: '片桐', ts: '2026-12-08T10:00' };
    const a = { aiCoachLogs: { a1: { kind: 'coach', traineeId: 't04', week: '2026-12-07', at: '2026-12-08T10:00', by: '片桐', gen: s.master.gen || '', res: JSON.stringify({ review: ['以前の月曜の週の事実'], points: ['点'], questions: ['問い'], plans: ['案'] }) } }, aiBeforeLogs: {} };
    window.__n = [Object.keys(s.wk).length, Object.keys(s.prom).length, Object.keys(s.com).length];
    addEventListener('pagehide', () => { localStorage.setItem(k, JSON.stringify(s)); localStorage.setItem('merveille-weekly-mtg:ai-logs', JSON.stringify(a)); localStorage.setItem('__n', JSON.stringify(window.__n)); });
  }, K);
  await pg.reload(); await H.w(500); await H.go('#p/t04/now');
  ok('上の帯は「12/13(日) の週」', (await pg.locator('.wsw b').innerText()) === '12/13(日) の週');
  const gap = await pg.locator('[data-b="wk.t04|2026-12-13.pre.gap"]').innerText();
  ok('同じ週が月曜と日曜の両方にあるときは、文をどちらも残す', gap.includes('月曜に書いた課題') && gap.includes('日曜に書いた課題'));
  await H.typeCe(pg.locator('[data-b="wk.t04|2026-12-13.pre.gap"]'), '（追記）'); await H.blur(); await H.w(900);
  const s = await pg.evaluate((k) => { const x = JSON.parse(localStorage.getItem(k)), day = (w) => new Date(w + 'T00:00:00Z').getUTCDay(); return { gap: x.wk['t04|2026-12-13'].pre.gap, bad: [...Object.keys(x.wk), ...Object.keys(x.master.metrics)].filter((q) => day(q.slice(-10)) !== 0).length + [...Object.values(x.prom), ...Object.values(x.com)].filter((q) => q.wk && day(q.wk) !== 0).length, n: [Object.keys(x.wk).length, Object.keys(x.prom).length, Object.keys(x.com).length], n0: JSON.parse(localStorage.getItem('__n')) }; }, K);
  ok(`引き継いだ週はそのまま編集でき、件数は減らない（${s.n0.join()} と ${s.n.join()}）`, s.gap.endsWith('（追記）') && s.bad === 0 && s.n[0] === s.n0[0] - 1 && s.n[1] >= s.n0[1] && s.n[2] === s.n0[2]);
  await H.go('#p/t04/past'); const row = await pg.locator('.mbtb tr[data-w="2026-12-06"]').innerText();
  ok('月間レビューでも、引き継いだ記入・アクションプラン・メモ・AI壁打ちの回数が出る', row.includes('会話が1往復で終わる訪問が多く') && row.includes('9件中8件でメモあり') && row.includes('メモ 3件') && row.includes('AI壁打ち 1回'));
  await H.week('2026-12-06'); const d = await pg.locator('#mbdetail').innerText();
  ok('週の詳細で、以前の月曜の週のメモとAI壁打ちの中身を読める', d.includes('以前の月曜の週のメモ') && d.includes('以前の月曜の週の事実') && (await pg.locator('#paisec button').count()) === 0);
  // 日曜に新しい週へ切り替わり、土曜は前の週のまま
  const DAYS = await pg.evaluate(() => ['2026-12-19', '2026-12-20', '2026-12-21', '2026-12-26', '2026-12-27', '2027-01-02', '2027-01-03'].map((x) => window.MV.DataSource.weekStart(x)));
  ok('日曜に新しい週へ切り替わり、土曜は前の週のまま', DAYS.join() === '2026-12-13,2026-12-20,2026-12-20,2026-12-20,2026-12-27,2026-12-27,2027-01-03');
  await H.ctx.close();
}
/** 共有データ（本番と同じ保存先）でも、以前の月曜のキーとAI壁打ちの履歴を引き継ぐ */
async function sundayShared(b) {
  const ok = okf('日曜始まり・共有'), { ctx, pg } = await page(b, { width: 1280, user: 'akatagiri@mellow-jp.biz', name: '片桐', tag: '日曜始まり・共有' });
  await pg.goto(`${ORIGIN}/js/week-keys.js`); // アプリを開く前にデータを置く（先に開くと、見本データの保存と重なることがある）
  await pg.evaluate(() => localStorage.setItem('__fakefs', JSON.stringify({
    'appState/main': { data: JSON.stringify({ v: 2, seq: 9, prom: { p1: { id: 'p1', tid: 'z1', wk: '2026-12-07', at: '2026-12-07', what: '以前の施策', who: 'self' } }, pres: { p1: { v: 'done', note: '以前の事実' } }, com: { c1: { id: 'c1', tid: 'z1', wk: '2026-12-07', text: '以前のメモ', name: '片桐', ts: '2026-12-08T10:00' } }, wk: { 'z1|2026-12-07': { pre: { gap: '以前の課題' } } }, master: { blank: true, since: '2026-12-07', added: { z1: { id: 'z1', name: '見本 一郎', main: '片桐', dept: '見本課' } }, edits: {}, ended: {}, targets: {}, metrics: { 'z1|2026-12-07': { wins: 2, prod: 0.4 } }, opts: { dept: ['見本課'], label: [], main: ['片桐'] } } }) },
    'aiCoachLogs/a1': { kind: 'coach', traineeId: 'z1', week: '2026-12-07', at: '2026-12-08T10:00', by: '片桐', byEmail: 'akatagiri@mellow-jp.biz', gen: '', res: JSON.stringify({ review: ['共有の以前の事実'], points: ['点'], questions: ['問い'], plans: ['案'] }) },
  })));
  await pg.goto(`${ORIGIN}/index.html`); await pg.waitForSelector('.bb'); await pg.evaluate(() => { location.hash = '#p/z1/past'; }); await pg.waitForSelector('.mbm');
  await pg.click('.mbm [data-v="2026-12"]'); await pg.waitForTimeout(500);
  const row = await pg.locator('.mbtb tr[data-w="2026-12-06"]').innerText();
  ok('以前の記入・施策・結果・メモ・AI壁打ちの回数が、日曜の週に出る', ['以前の課題', '以前の施策', '以前の事実', 'メモ 1件', 'AI壁打ち 1回', '獲得 2件'].every((x) => row.replace(/\s+/g, ' ').includes(x))); if (!row.includes('AI壁打ち 1回')) console.log('  ', row);
  await pg.click('[data-a="mbOpen"][data-w="2026-12-06"]'); await pg.waitForTimeout(500);
  ok('詳細でAI壁打ちの中身とメモを読める', (await pg.locator('#mbdetail').innerText()).includes('共有の以前の事実') && (await pg.locator('#pmemo').innerText()).includes('以前のメモ'));
  await ctx.close();
}
/** 緑は黄緑の1セットだけ。以前の濃い緑が残っていない */
async function oneGreen(b) {
  const ok = okf('カラー統一'), css = fs.readFileSync(path.join(DIR, 'index.html'), 'utf8'), js = fs.readdirSync(path.join(DIR, 'js')).map((f) => fs.readFileSync(path.join(DIR, 'js', f), 'utf8')).join('\n');
  ok('黄緑の変数は指定の4色', /--g:\s*#4d7c0f/.test(css) && /--g-bar:\s*#65a30d/.test(css) && /--g2:\s*#f0f9e2/.test(css) && /--g-bd:\s*#c8e49c/.test(css));
  const SET = ['#4d7c0f', '#65a30d', '#f0f9e2', '#c8e49c'], green = (h) => { const [r, g, c] = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)), hi = Math.max(r, g, c), d = hi - Math.min(r, g, c); if (d < 6) return false; const u = 60 * (hi === r ? ((g - c) / d + 6) % 6 : hi === g ? (c - r) / d + 2 : (r - g) / d + 4); return u >= 65 && u <= 175; };
  const left = [...new Set([...(css + js).matchAll(/#[0-9a-f]{6}\b/gi)].map((m) => m[0].toLowerCase()))].filter((h) => green(h) && !SET.includes(h));
  ok('画面と処理のコードに、黄緑の4色以外の緑が残っていない', left.length === 0); if (left.length) console.log('  ', left);
  const H = await open(b, 1280, 'カラー統一'), seen = new Set();
  for (const h of ['#p/t04/now', '#p/t04/past', '#p/t04/trend', '#p/t04/info', '#p/t04/end', '#p/t22/now', '#targets', '#ended', '#invites']) {
    await H.go(h); (await H.pg.evaluate(() => { const o = new Set(); document.querySelectorAll('body *').forEach((e) => { const s = getComputedStyle(e); ['color', 'backgroundColor', 'fill', 'stroke', 'borderTopColor', 'borderLeftColor'].forEach((k) => { const m = /^rgb\((\d+), (\d+), (\d+)\)$/.exec(s[k]); if (m) o.add('#' + m.slice(1).map((x) => (+x).toString(16).padStart(2, '0')).join('')); }); }); return [...o]; })).forEach((x) => seen.add(x));
  }
  const bad = [...seen].filter((h) => green(h) && !SET.includes(h)); ok('9つの画面の実際の表示でも、緑は黄緑の4色だけ', bad.length === 0 && seen.has('#4d7c0f')); if (bad.length) console.log('  ', bad);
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
  await H.reset();
  await H.go('#id=t22&tab=now');

  // 1) 面談日は毎週木曜：上の週の切り替え・左のカード
  if (!mobile) {
    ok('上の週の切り替えに「面談日 12/17(木)」が出る（週の見出しはそのまま）', (await txt('.appbar .wmtg')) === `${mobM(pg) ? '実施日' : '面談日'} 12/17(木)` && (await txt('.wsw b')) === '12/13(日) の週');
    await pg.locator('[data-a="week"][data-d="-1"]').first().click(); await wt(300);
    ok(`前の週に切り替えると面談日は12/10(木)（${await txt('.appbar .wmtg')}）`, (await txt('.appbar .wmtg')) === `${mobM(pg) ? '実施日' : '面談日'} 12/10(木)`);
    await pg.locator('[data-a="week"][data-d="1"]').first().click(); await wt(300);
  }
  ok('面談日・期限に土曜が出ていない', !(await pg.evaluate(() => [...document.querySelectorAll('.wmtg, .pp')].some((e) => (e.textContent + e.title).includes('(土)')))));

  ok('横スクロールなし', await H.noHScroll());
  const body = await pg.locator('body').innerText();
  ok('禁止記号・「＋」・時間の表記がない', !BAD.test(body) && !/\d+\s*分|分間|所要|時間/.test(body));
  await H.ctx.close();
}

async function labels(b) {
  const ok = okf('固定ラベル');
  const src = fs.readFileSync(path.join(DIR, 'js', 'app.js'), 'utf8');
  const left = ['原の振り返り', '原の事前記入', '原の約束', '原・片桐', '主担当 原', "'原'", '原案'].filter((x) => src.includes(x));
  ok('画面のコードに「原の振り返り」「原の事前記入」「原のアクションプラン」「原・片桐」などの固定表記がない', left.length === 0); if (left.length) console.log('  ', left);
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
      const fixed = [...document.querySelectorAll('h2,h3,h4,h6,.ah,.ak,.dk,.sh > span:not(.stamp),details.acc > summary b,.inp,.empty-note,.ph span,.cm h3,.snav a,.ivs > p,.ivf label > span')];
      const txt = fixed.map((e) => { const c = e.cloneNode(true); c.querySelectorAll('.stamp,.hw,.mn').forEach((x) => x.remove()); return c.textContent; });
      document.querySelectorAll('button:not(.rchips button):not([data-a="invDel"])').forEach((e) => { const c = e.cloneNode(true); c.querySelectorAll('.mn').forEach((x) => x.remove()); txt.push(c.textContent); });
      document.querySelectorAll('[placeholder]:not([data-iv="name"]),[data-ph]').forEach((e) => txt.push((e.getAttribute('placeholder') || '') + (e.getAttribute('data-ph') || '')));
      return txt.filter((t) => /原(?!因)/.test(t));
    });
    if (r.length) bad.push(`${h} ${r.join(' / ')}`);
  }
  ok(`全${pages.length}画面：固定の見出し・ボタン・案内文に個人名「原」がない（原因の「原」と、データの担当者名は除く）`, bad.length === 0);
  bad.forEach((x) => console.log('  ', x));
  await H.go('#p/t04/now');
  const t = await H.text();
  ok('「課題・解決策」「翌週のアクションプラン」「共有事項」「面談中のメモ（自由記載）」の表記', ['課題・解決策', '翌週のアクションプラン', '共有事項', '面談中のメモ（自由記載）'].every((x) => t.includes(x)) && !t.includes('途中メモ') && !t.includes('として書き込み') && !/管理者の(事前記入|振り返り|アクションプラン)/.test(t));
  ok('新人の氏名とページ（6つのタブ）はそのまま', (await H.boxName()) === '土屋 莉子' && (await pg.locator('.tabs a').allInnerTexts()).join(',') === TABT(pg) && !(await pg.locator('.bt2 .meta').innerText()).includes('主担当'));
  await H.ctx.close();
}

/** 組織のグループを足す：河村（k2）のグループに t23・t25、原（k1）のグループにほかの6名。s は共有データ */
// 左の一覧で閉じているグループの箱を、見出しを押して全部開く
const openGrps = async (pg) => { for (let i = 0; i < 20; i++) { const x = pg.locator('.pgx.oggroup:not(.open) > .gh [data-a="gTog"]'); if (!(await x.count())) return; await x.first().click(); await pg.waitForTimeout(60); } };
const GRP = `const M = s.master; M.added = Object.assign({}, M.added); [['k1', '原'], ['k2', '河村']].forEach(([id, name]) => { M.added[id] = { id, code: '', name, dept: '', label: '', join: '', start: '', main: '', subId: '' }; });
  const g = (id, name, ord, lead) => ({ id, kind: 'group', parent: 'd1', name, ord, lead, m: {} });
  M.org = { nodes: { d1: { id: 'd1', kind: 'dept', parent: '', name: '見本1課', ord: 1, m: {} }, g1: g('g1', '見本1-1', 2, 'k1'), g2: g('g2', '見本1-2', 1, 'k2') }, mem: { k1: 'g1', k2: 'g2', t23: 'g2', t25: 'g2' }, edu: {} };
  ['t21', 't04', 't22', 't24', 't26', 't15'].forEach((t) => { M.org.mem[t] = 'g1'; });`;
const RO = '閲覧専用（グループのリーダーと管理者だけが編集できます）';
/** 箱の開閉を1回呼んで、いまのデータを保存させる */
const saveNow = async (pg) => { await pg.evaluate(() => { const n = document.createElement('button'); n.dataset.a = 'orgFold'; n.dataset.id = 'g1'; document.getElementById('app').append(n); n.click(); n.click(); n.remove(); }); await pg.waitForTimeout(1100); };
/** 開いている画面のデータに組織を足して保存する */
const grpOn = async (pg) => { await pg.evaluate((src) => { const s = window.MV.app.state(); new Function('s', src)(s); window.MV.DataSource.useLocal(s.master); }, GRP); await saveNow(pg); };
/* ---------- 15) 主担当は画面に出ない（見出し・一覧・検索・基本情報・人を追加・月間目標と目標達成基準） ---------- */
async function owners(b, width) {
  const H = await open(b, width, `主担当${width}`);
  const { pg, ok } = H;
  const mobile = width < 500;
  await H.reset();
  const opts = async () => (await pg.locator('.psel option').allInnerTexts()).map((x) => x.split('（')[0]);
  ok('初期データの主担当は原6名・河村2名', await pg.evaluate(() => { const ts = window.MV.DataSource.trainees(); return ts.filter((t) => t.main === '原').length === 6 && ts.filter((t) => t.main === '河村').length === 2; }));
  ok('主担当・区分・重点の絞り込みは、左の一覧に無い', (await pg.locator('.mfil, .lfil, .lsel, #sideq, #mvst, .psum, .gall').count()) === 0 && !(await pg.locator('.side').innerText()).includes('絞り込み'));
  const HID = async () => !(await pg.locator('body').innerText()).includes('主担当') && await pg.evaluate(() => ![...document.querySelectorAll('[title],[aria-label],[placeholder]')].some((e) => /主担当|担当ごと/.test([e.title, e.getAttribute('aria-label'), e.getAttribute('placeholder')].join())));
  const seen = []; for (const h of ['#p/t24/now', '#p/t24/past', '#p/t24/trend', '#p/t24/recs', '#p/t24/info', '#p/t24/end', '#targets', '#org', '#board', '#ended', '#invites']) { await H.go(h); if (!(await HID())) seen.push(h); }
  ok(`どの画面にも「主担当」「担当ごと」の言葉が出ない（${seen.join('、')}）`, !seen.length);
  await H.go('#p/t24/now'); ok('見出しは、区分ラベル・課・入社日だけ', (await pg.locator('.bt2 .meta').innerText()).replace(/\s+/g, ' ') === 'インハウス（自社）新人C 入社 2026/8/3(月)');
  ok('人を選ぶ切り替えにも、担当者の名前は出ない', !/原|河村/.test((await pg.locator('.psel option').allInnerTexts()).join()));
  ok('「課ごと」「担当ごと」の切り替えは無く、一覧は課ごとだけ', (await pg.locator('.sgrp, [data-a="sideGroup"]').count()) === 0 && await pg.evaluate(() => [...document.querySelectorAll('.plist > .pgx')].every((x) => !x.dataset.g.startsWith('main:'))));
  await pg.evaluate(() => { window.MV.app.state().ui.sideGroup = 'main'; }); await H.go('#p/t24/info');
  ok('以前「担当ごと」を選んでいた人も課ごとで開く。基本情報に主担当の欄は無く、サブ担当は残る', await pg.evaluate(() => !document.querySelector('.pgx[data-g^="main:"]') && !!document.querySelector('.pgx[data-g^="dept:"]')) && (await pg.locator('select[aria-label="主担当"]').count()) === 0 && (await pg.locator('.info [data-b$=".subId"]').count()) === 1);
  await pg.fill('.info [data-b$=".subId"]', '佐藤'); await pg.locator('.info [data-b$=".subId"]').blur(); await H.w(400); await pg.reload(); await H.w(300);
  ok('基本情報を直すと、変更の記録に「誰が変えたか」が残る。以前の主担当の登録は消えない', (await pg.locator('.log li').first().innerText()).includes('片桐がサブ担当を佐藤に変更') && /\d{1,2}\/\d{1,2}\([日月火水木金土]\) \d{2}:\d{2}/.test(await pg.locator('.log li span').first().innerText()) && (await pg.evaluate(() => window.MV.DataSource.trainee('t24').main)) === '原');
  await H.go('#p/t04/now');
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
    ok('PC：縦に長いページを下まで送っても、月間目標と目標達成基準・管理終了・招待メンバー・保存済み・氏名・ログアウトが画面内に見える', r.long && r.y > 500 && r.all && r.sticky);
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
  ok('初期データにも記入者と日時（事前記入は主担当の原、MTGメモは片桐）', TS.test(await stamp('#anasec > .sh .stamp')) && (await stamp('#anasec > .sh .stamp')).startsWith('記入：原 ') && (await stamp('.oldmtg .ah .stamp')).startsWith('記入：片桐 '));
  const hp = () => pg.locator('.pre .hist summary').innerText();
  ok('薄い「編集履歴（5件）」がある（初めは閉じている）', (await hp()) === '編集履歴（5件）' && (await pg.locator('.pre .hist[open]').count()) === 0);
  const gap = pg.locator('[data-b="wk.t04|2026-12-13.pre.gap"]');
  const v0 = await gap.innerText();
  await H.typeCe(gap, '（1回目の書き直し）'); await H.blur();
  ok('書き直して欄を離れると、記入者がログイン中の片桐と今の日時に変わる', TS.test(await stamp('#anasec > .sh .stamp')) && (await stamp('#anasec > .sh .stamp')).startsWith('記入：片桐 '));
  ok('編集履歴が1件増える（6件）', (await hp()) === '編集履歴（6件）');
  await H.typeCe(gap, '（2回目）'); await H.blur();
  await pg.locator('.pre .hist summary').click(); await H.w();
  const items = await pg.locator('.pre .hist li').allInnerTexts();
  const gapItems = items.filter((x) => x.includes('課題と事実'));
  ok('もう一度書き直すと7件になり、前の内容も消えずに時系列で残る', (await hp()) === '編集履歴（7件）' && gapItems.length === 3 && gapItems[0].includes(v0) && gapItems[1].includes('（1回目の書き直し）') && !gapItems[1].includes('（2回目）') && gapItems[2].includes('（2回目）'));
  ok('履歴の各行に記入者・日付と時刻・項目・内容', /片桐\s+\d{1,2}\/\d{1,2}\([日月火水木金土]\) \d{2}:\d{2}\s+課題と事実/.test(gapItems[2]));
  await H.typeCe(gap, ''); await H.blur();
  ok('内容を変えずに欄を出入りしても履歴は増えない', (await hp()) === '編集履歴（7件）');
  // MTGメモ・管理者の振り返り
  ok('MTGメモの初期の履歴は1件', (await pg.locator('.oldmtg .hist summary').innerText()) === '編集履歴（1件）');
  await H.typeCe(pg.locator('[data-b="wk.t04|2026-12-13.mtgMemo"]'), '（追記）'); await H.blur();
  ok('MTGメモも記入者がログイン中の人に変わり、履歴が増える（1件から2件）', (await stamp('.oldmtg .ah .stamp')).startsWith('記入：片桐 ') && TS.test(await stamp('.oldmtg .ah .stamp')) && (await pg.locator('.oldmtg .hist summary').innerText()) === '編集履歴（2件）');
  await pg.locator('.oldmtg .hist summary').click(); await H.w();
  const mItems = await pg.locator('.oldmtg .hist li').allInnerTexts();
  ok('MTGメモの履歴：項目名は「MTGメモ」、前の内容も残る', mItems.length === 2 && mItems.every((x) => x.includes('MTGメモ')) && !mItems[0].includes('（追記）') && mItems[1].includes('（追記）'));
  // 翌週のアクションプラン
  const pr = pg.locator('#promsec .pr').first();
  ok('翌週のアクションプランにも記入者と日時、編集履歴（1件）', (await pr.locator('.stamp').innerText()).startsWith('記入：原 ') && (await pr.locator('.hist summary').innerText()) === '編集履歴（1件）');
  const what0 = await pr.locator('.pt:not(.pf2)').innerText();
  await H.typeCe(pr.locator('.pt:not(.pf2)'), '（言い方を変更）'); await H.blur();
  const pr2 = pg.locator('#promsec .pr').first();
  await pr2.locator('.hist summary').click(); await H.w();
  const pl = await pr2.locator('.hist li').allInnerTexts();
  ok('アクションプランを書き直すと履歴が増え、前の文も残る', (await pr2.locator('.hist summary').innerText()) === '編集履歴（2件）' && what0.startsWith(pl[0].split('\n').pop()) && pl[1].includes('（言い方を変更）') && (await pr2.locator('.stamp').innerText()).startsWith('記入：片桐 '));
  // 再読み込み・保存の中身
  await pg.reload(); await H.w(300);
  const st = await pg.evaluate(() => JSON.parse(localStorage.getItem('merveille-weekly-mtg:v2')));
  const w = st.wk['t04|2026-12-13'];
  ok('記入者・日時・履歴は保存され、再読み込みしても残る', (await hp()) === '編集履歴（7件）' && w.meta.pre.name === '片桐' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(w.meta.pre.ts) && w.log.filter((e) => e.g === 'pre' && e.f === 'gap').length === 3 && w.log.every((e) => e.name && e.text != null));
  ok('履歴は開いたまま見返せる（開閉の状態も残る）', (await pg.locator('.pre .hist[open]').count()) === 1);
  // 週の詳細でも記入者と履歴を見返せる
  await H.tab('月間レビュー'); await H.week('2026-12-06');
  ok('週の詳細でも記入者と編集履歴を読める', (await pg.locator('.wd #anasec > .sh .stamp').innerText()).startsWith('記入：原 ') && (await pg.locator('.wd .pre .hist summary').innerText()).startsWith('編集履歴'));
  ok('編集日時（12/14 08:50 など）は時間表記の禁止に当たらない（「分」「時間」の言葉は使わない）', !/\d+\s*分|分間|所要|時間/.test(await H.text()));
  await H.ctx.close();
}

/* ---------- 18) 本質が書ける週報：新しい見出し・プレースホルダー、共有事項（記入・保存・記入者・編集履歴・月間レビュー） ---------- */
async function shareNote(b, width) {
  const H = await open(b, width, `共有事項${width}`);
  const { pg, ok } = H;
  await H.reset();
  await H.go('#p/t04/now');
  const ph = (q) => pg.locator(q).first().getAttribute('data-ph');
  const B = 'wk.t04|2026-12-13';
  // 見出しとプレースホルダー（一般論では埋まらない文言）
  const GUIDE = { gap: '定量（目標達成基準を下回る数字）と定性（現場で起きている出来事）を事実ベースで書く', cause: 'なぜその数字・状態になっているのか、一番大きい要因を1つ書く', evid: 'その原因だと判断した裏づけ（MV日報の数字・同行・録音など）を書く', plan: '翌週までに変える具体的な行動（何を・どう変えるか）を書く', expect: '翌週どうなっていれば達成（○）と迷わず判定できるかを書く' };
  let pm = true; for (const k of Object.keys(GUIDE)) if ((await ph(`[data-b="${B}.pre.${k}"]`)) !== GUIDE[k]) pm = false;
  ok('課題・解決策の5項目は、場面の例を出さず、書く観点だけを案内する', pm && (await pg.locator('#anasec .ak span').count()) === 0);
  ok('見出しは濃い太字、案内は読める中間グレー', await pg.evaluate(() => { const b = getComputedStyle(document.querySelector('#anasec .ak b')), e = document.createElement('div'); e.className = 'ce av2'; e.dataset.ph = 'x'; document.querySelector('#anasec .ar3').appendChild(e); const c = getComputedStyle(e, '::before').color; e.remove(); return b.color === 'rgb(17, 24, 39)' && +b.fontWeight >= 700 && c === 'rgb(107, 114, 128)'; }));
  ok('MTGメモのプレースホルダー', (await ph(`[data-b="${B}.mtgMemo"]`)) === '会話の中で出た「いいね」や気づき、方針の補足などを片桐・教育担当者のどちらでも自由に書き残す');
  ok('以前の見出し（片桐の指摘・課題の捉え方のズレ・抜けている視点・本質）は画面に出ない', await pg.evaluate(() => !['片桐の指摘', '課題の捉え方のズレ', '抜けている視点・本質'].some((x) => document.body.innerHTML.includes(x))));
  ok('以前の見出しはソースにも残っていない', ['index.html', 'js/app.js', 'js/seed.js', 'README.md'].every((f) => !['片桐の指摘', '課題の捉え方のズレ', '抜けている視点・本質'].some((x) => require('fs').readFileSync(require('path').join(__dirname, '..', f), 'utf8').includes(x))));
  const pt = await pg.locator('#promsec').innerText(), html = await pg.locator('#app').innerHTML();
  ok('アクションプランは書き方の例を出さず、入力の案内だけにする', (await pg.locator('#promsec .pex').count()) === 0 && !pt.includes('書き方の例') && (await ph('#promsec .pt:not(.pf2)')) === (mobM(pg) ? '次の週報までにやる行動を書く' : '翌週までにやる行動と達成条件（何をどうすれば○か）を具体的に書く') && (await pg.locator('#promsec [data-a="addProm"]').evaluate((e) => getComputedStyle(e.querySelector('.pls'), '::before').content + e.textContent)) === '"＋"追加' && !/最初の質問3つ|商談率17%/.test(html));
  ok('「今週の約束」「先週の約束」は画面に残らず、翌週・先週のアクションプランにそろう', !/[今先]週の約束/.test(html) && (await pg.locator('#lastsec h3').innerText()).startsWith('先週のアクションプラン') && (await pg.locator('#promsec h3').innerText()).startsWith(mobM(pg) ? '次のアクションプラン' : '翌週のアクションプラン'));
  // 以前の記録（担当が片桐、期限あり）は壊さない
  await H.w(900);
  await pg.evaluate(() => { const k = 'merveille-weekly-mtg:v2', s = JSON.parse(localStorage.getItem(k)); s.prom.old1 = { id: 'old1', tid: 't04', wk: '2026-12-13', what: '以前の形の記録', who: 'u1', cond: '3件できたら○', due: '2026-12-18', at: '2026-12-15' }; s.prom.old2 = { id: 'old2', tid: 't04', wk: '2026-12-06', what: '以前の先週の記録', who: 'u1', due: 'daily', at: '2026-12-08' }; localStorage.setItem(k, JSON.stringify(s)); });
  await pg.reload(); await H.w(300);
  const o1 = pg.locator('#pr_old1'), rd = () => pg.evaluate(() => JSON.parse(localStorage.getItem('merveille-weekly-mtg:v2')).prom.old1);
  ok('以前の完了条件は同じ枠につながって見え、開いただけでは保存を変えない。先週の振り返りの担当はそのまま出る', (await o1.locator('.pt:not(.pf2)').innerText()) === (mobM(pg) ? '以前の形の記録' : '以前の形の記録（完了条件：3件できたら○）') && (!mobM(pg) || (await o1.locator('.pf2').first().innerText()) === '3件できたら○') && (await rd()).cond === '3件できたら○' && (await pg.locator('#r_old2 .rwho').innerText()).trim() === '片桐');
  await H.typeCe(o1.locator('.pt:not(.pf2)'), '追記'); await H.blur(); await H.w(300);
  const os = await pg.evaluate(() => JSON.parse(localStorage.getItem('merveille-weekly-mtg:v2')).prom);
  ok('書き直すと完了条件は1つの文にまとまって残り、以前の担当と期限は表示せず保存に残す', os.old1.due === '2026-12-18' && os.old1.who === 'u1' && (mobM(pg) ? os.old1.what === '以前の形の記録追記' && os.old1.cond === '3件できたら○' : os.old1.what === '以前の形の記録（完了条件：3件できたら○）追記' && !('cond' in os.old1)) && os.old2.due === 'daily' && !/12\/18まで|毎日/.test(await o1.innerText() + await pg.locator('#r_old2').innerText()));
  await pg.locator('#promsec [data-a="addProm"]').click(); await H.w(200); await pg.keyboard.type('期限なしの新しい行'); await H.blur(); await H.w(300);
  ok('新しい行は期限と担当を持たずに保存され、1件として数える', await pg.evaluate(() => { const p = Object.values(JSON.parse(localStorage.getItem('merveille-weekly-mtg:v2')).prom).find((x) => x.what === '期限なしの新しい行'); return !!p && !p.due && !p.who; }));
  await H.reset(); await H.go('#p/t04/now');
  const exs = await pg.evaluate(() => { return [...document.querySelectorAll('.now [data-ph], .now [placeholder]')].map((e) => e.dataset.ph || e.getAttribute('placeholder') || '').filter((x) => /例[）：:]|\d/.test(x.replace('要因を1つ', ''))); });
  ok(`週次面談の入力欄の案内に、具体例や数字が残っていない（${exs.join('／')}）`, exs.length === 0);
  // 共有事項：配置・初期データ・記入者・編集履歴
  const sec = pg.locator('#sharesec');
  ok('課題・解決策のあとに翌週のアクションプラン、AIの壁打ち、共有事項が続く', await pg.evaluate(() => { const a = document.querySelector('#anasec'), s = document.querySelector('#sharesec'); if (innerWidth <= 820) { const p = document.querySelector('#promsec'), i = document.querySelector('#aisec'); return [[a, p], [p, s], [p, i]].every(([x, y]) => x.compareDocumentPosition(y) & 4); } return a.nextElementSibling.id === 'promsec' && s.previousElementSibling.id === 'aisec' && s.previousElementSibling.previousElementSibling.id === 'promsec'; }));
  ok('共有事項の見出し・説明・プレースホルダー', (await sec.locator('h3').innerText()) === '共有事項' && (await sec.locator('.sh .mut').innerText()) === '数字に出ない姿勢・行動・ちょっとした引っかかり（遅刻・指示不履行・報連相など）' && (await ph(`[data-b="${B}.share"]`)) === (mobM(pg) ? '週報で' : '面談の場に') + '共有しておきたい事実（勤務態度・体調・連絡事項など）を書く');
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
  const r = st.wk['t04|2026-12-13'];
  ok('共有事項は wk.<tid>|<w>.share（文字列）に入り、meta.share と log（g: share）が残る（再読み込み後も）', typeof r.share === 'string' && r.share.includes('（2回目）') && r.share.includes('（面談で確認済み）') && r.meta.share.name === '片桐' && r.log.filter((e) => e.g === 'share').length === 3 && (await pg.locator('#sharesec .hist summary').innerText()) === '編集履歴（3件）');
  // 順調の人（折りたたみ）：共有事項の有無が分かり、開いて書ける
  await H.go('#p/t24/now');
  const acc = pg.locator('#sharesec');
  ok('順調の人にも共有事項があり、任意と出る', (await acc.count()) === 1 && (await acc.locator('h3 .opt').count()) === 1);
  await H.typeCe(acc.locator('[data-b="wk.t24|2026-12-13.share"]'), '月曜の日報提出が2週続けて翌日になった'); await H.blur();
  await pg.reload(); await H.w(300);
  ok('書いた共有事項は再読み込み後も残る', (await pg.locator('#sharesec').innerText()).includes('月曜の日報提出が2週続けて翌日になった'));
  // 週の詳細：記入がある週は読み取り専用で、記入者・日時・編集履歴も見られる
  await H.go('#p/t04/now');
  await H.click('.wsw .ib[data-d="-1"]');
  await H.typeCe(pg.locator('[data-b="wk.t04|2026-12-06.share"]'), '報連相：先週の同行日程の変更を当日まで伝えていなかった'); await H.blur();
  await H.click('.wsw .ib[data-d="1"]');
  await H.tab('月間レビュー');
  await H.week('2026-12-06');
  const ps = pg.locator('.wd #sharesec');
  ok('週の詳細：共有事項が記入された週は読み取り専用で出て、記入者・日時と編集履歴も見られる', (await ps.locator('.share.ro').innerText()) === '報連相：先週の同行日程の変更を当日まで伝えていなかった' && (await ps.locator('[contenteditable]').count()) === 0 && (await ps.locator('.stamp').innerText()).startsWith('記入：片桐 ') && (await ps.locator('.hist summary').innerText()) === '編集履歴（1件）');
  await H.week('2026-11-29');
  ok('週の詳細：共有事項がない週は出さない', (await pg.locator('.wd #sharesec').count()) === 0);
  await H.ctx.close();
}

/* ---------- 17) 実運用の仕上げ：人を追加、空から始める ---------- */
/** 画面の禁止事項（「＋」ボタン・禁止記号・絵文字・時間表記・件数の小数）。見つかったら内容を返す */
const BADSCAN = () => {
  const txt = (document.body.innerText + ' ' + [...document.querySelectorAll('[placeholder],[data-ph],[title],[aria-label]')].map((e) => (e.getAttribute('placeholder') || '') + (e.getAttribute('data-ph') || '') + (e.getAttribute('title') || '') + (e.getAttribute('aria-label') || '')).join(' ')).replace(/冒頭\d+分|朝礼後\d+分|\d+分で断られ|\d+分遅刻/g, '').replace(/○×/g, '');
  const r = {
    plus: [...document.querySelectorAll('button,a')].filter((e) => /[+＋](?![\d.])/.test(e.textContent)).length,
    sym: (txt.match(/[★☆→■□▶▷※◆◇●]/g) || []).join(''),
    emoji: /\p{Extended_Pictographic}/u.test(txt),
    time: (txt.match(/\d+\s*分|分間|所要|時間/g) || []).join(','),
    dec: (txt.replace(/生産性 [\d.]+(から|（[^\d（）]*基準)[^\n]*/g, '').match(/\d\.\d+\s*件|[+\-−±]\d+\.\d/g) || []).join(','),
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

  // 1) 新人を1人ずつ追加
  const addBtn = pg.locator('.side [data-a="addT"]');
  ok('左の一覧に「人を追加」ボタン（文字だけで「＋」は使わない）', (await addBtn.innerText()) === '人を追加' && (await addBtn.isVisible()));
  await addBtn.click(); await H.w();
  const f = pg.locator('.modal form.af');
  const labs = (await f.locator('label > span:first-child, .afl > .afk').allInnerTexts()).map((x) => x.replace('必須', '').trim());
  ok('押すと登録フォームが開く（氏名・所属の箱・区分ラベル・入社日。12月の月間目標と主担当の欄はない）', (await f.locator('h2').innerText()) === '人を追加' && labs.join(',') === '氏名,所属の箱（課・部署）,区分ラベル,入社日' && (await f.locator('[name="tg"]').count()) === 0 && !(await f.innerText()).includes('12月の月間目標'));
  ok('月間目標はMV日報から入る旨の案内が1つだけ出る', (await f.locator('.aftg').innerText()) === '月間目標はMV日報の計画から自動で入ります（登録後に「月間目標と目標達成基準」や基本情報から変更できます）');
  ok('入社日はカレンダーで年月日を選ぶ欄（type=date）', (await f.locator('[name="join"]').getAttribute('type')) === 'date');
  ok('区分ラベルの選択肢は未設定・3種類で、箱の選択肢には混ざらない', (await f.locator('[name="label"] option').allInnerTexts()).join(',') === '未設定,インハウス（自社）,インハウス（代理店）,アウト（代理店）' && !(await f.locator('[name="dept"] option').allInnerTexts()).some((x) => ['インハウス（自社）', 'インハウス（代理店）', 'アウト（代理店）'].includes(x)));
  await scan('人を追加のフォーム');
  await f.locator('button[type="submit"]').click(); await H.w();
  ok('氏名が空なら追加しない（「氏名を入れてください」）', (await f.locator('.merr').innerText()) === '氏名を入れてください' && (await pg.locator('.modal').count()) === 1);
  await f.locator('[name="name"]').fill('試験 太郎');
  // 所属の箱に新人Iを追加して選ぶ（フォームの中の「箱を管理」）
  ok('所属の箱の横は「箱を管理」、区分ラベルの横は「選択肢を編集」', (await f.locator('[data-m="opt"]').allInnerTexts()).join() === '箱を管理,選択肢を編集');
  await f.locator('[data-m="opt"][data-k="dept"]').click(); await H.w(150);
  await f.locator('.afed[data-k="dept"] .opin').fill('新人I'); await f.locator('.afed[data-k="dept"] [data-a="optAdd"]').click(); await H.w(400);
  ok('フォームの中で箱を追加すると、そのまま選ばれる', (await f.locator('[name="dept"]').inputValue()) === '新人I' && (await st()).master.opts.dept.includes('新人I'));
  await f.locator('[name="label"]').selectOption('インハウス（代理店）');
  await f.locator('[name="join"]').fill('2026-12-01');
  await f.locator('button[type="submit"]').click(); await H.w(450);
  const s1 = await st(), nid = Object.keys(s1.master.added)[0], nt = s1.master.added[nid] || {};
  ok('追加するとフォームが閉じ、その人の箱の「今週の面談」がそのまま開く', (await pg.locator('.modal').count()) === 0 && (await H.boxName()) === '試験 太郎' && (await H.nav()) === `${nid}/now` && (await pg.locator('.tabs a.on').innerText()) === '今週の面談');
  ok('区分ラベル・所属の箱・入社日（年月日）が見出しに出て、月間目標は未入力のまま', (await pg.locator('.bt2 .meta').innerText()).replace(/\s+/g, ' ') === 'インハウス（代理店）新人I 入社 2026/12/1(火)' && !(await H.text()).includes('目標 15件'));
  ok('左の一覧に現れる（9名になる）', (await names()).includes('試験 太郎') && (await names()).length === 9);
  ok('すぐ保存される（氏名・箱・区分ラベル・入社日。月間目標は入れず、MV日報の即時取得を依頼する）', nt.name === '試験 太郎' && nt.dept === '新人I' && nt.label === 'インハウス（代理店）' && nt.join === '2026-12-01' && s1.master.targets[`${nid}|2026-12`] == null && s1.master.mvQueue.length === 1 && s1.master.mvQueue[0].tid === nid && /^\d{4}-\d{2}-\d{2}T/.test(s1.master.mvQueue[0].at));
  ok('取り込みを待っていることが見出しに出る', (await pg.locator('.mvpl').innerText()) === 'MV日報から取得待ち');
  await H.tab('基本情報');
  ok('基本情報の月間目標は空で、変更の記録「片桐が新人として登録」', (await pg.locator(`[data-b="master.targets.${nid}|2026-12"]`).inputValue()) === '' && (await pg.locator('.log').innerText()).includes('片桐が新人として登録'));
  // 月間目標を空にした人は全員共通の月間目標を使う
  await H.go('#targets');
  const cg = pg.locator('[data-b="master.tgdef.2026-12"]'); await cg.fill('9'); await cg.press('Enter'); await H.w(250);
  await addBtn.click(); await H.w();
  await pg.locator('.modal [name="name"]').fill('試験 花子'); await pg.locator('.modal button[type="submit"]').click(); await H.w(450);
  const nid2 = Object.keys((await st()).master.added).find((k) => k !== nid);
  ok('氏名だけで追加でき、月間目標が空の間は全員共通の9件を使う', (await H.boxName()) === '試験 花子' && (await pg.locator('#mvsec .kpis').first().innerText()).includes('目標 9件') && (await st()).master.mvQueue.length === 2);
  await H.tab('基本情報');
  const tg2 = pg.locator(`[data-b="master.targets.${nid2}|2026-12"]`); await tg2.fill(''); await tg2.press('Enter'); await H.w(300);
  ok('基本情報で月間目標を空にすると「全員共通の月間目標（9件）を使っています」と出る', (await H.text()).includes('全員共通の月間目標（9件）を使っています') && !(await pg.locator('.bt2 .meta').innerText()).includes('片桐'));
  await pg.reload(); await H.w(300);
  ok('追加した新人は再読み込みしても残る', (await names()).filter((n) => n.startsWith('試験 ')).length === 2);

  // 2) 試作データを消して空から始める（片桐だけ、確認付き）
  await H.go('#invites');
  ok('招待メンバーの「データの管理」に「試作データをすべて消して空から始める」と「試作データに戻す」', (await pg.locator('#datasec [data-a="blank"]').innerText()) === '試作データをすべて消して空から始める' && (await pg.locator('#datasec [data-a="reset"]').innerText()) === '試作データに戻す');
  await H.click('#datasec [data-a="blank"]');
  ok('押すと確認が出る', (await pg.locator('.mdl h2').innerText()) === '試作データをすべて消して空から始めますか' && (await pg.locator('.mdl [data-m="ok"]').innerText()) === '消して空から始める');
  await scan('空から始める確認');
  await H.click('.mdl [data-m="no"]');
  ok('「やめる」なら何も消えない', (await names()).length === 10 && !(await st()).master.blank);
  await H.click('#datasec [data-a="blank"]'); await H.click('.mdl [data-m="ok"]'); await H.w(350);
  const s4 = await st();
  const curW = await pg.evaluate(() => { const d = new Date(); d.setDate(d.getDate() - d.getDay()); return `${d.getMonth() + 1}/${d.getDate()}(${'日月火水木金土'[d.getDay()]}) の週`; });
  const body = await H.text();
  ok('空になり「まだ新人が登録されていません」と「人を追加」が出る', body.includes('まだ新人が登録されていません') && (await names()).length === 0 && (await pg.locator('.mainc [data-a="addT"]').count()) === 1);
  ok('試作の新人・アクションプラン・記入・メモ・編集履歴は画面にも保存にも残らない', !['藤井 蓮', '土屋 莉子', '岡 美月', '試験 太郎'].some((n) => body.includes(n)) && s4.master.blank === true && ['prom', 'pres', 'wk', 'com'].every((k) => !Object.keys(s4[k]).length) && !Object.keys(s4.master.added).length && !Object.keys(s4.master.nx).length);
  ok('週は端末の今日から決まる（今日を含む週の日曜）', (await pg.locator('.wsw b').innerText()) === curW);
  ok('全員共通の目標達成基準は持たない', !('def' in s4.master.pstd));
  ok('実運用では左下の「試作データに戻す」を出さない（招待メンバーの画面だけ）', (await pg.locator('.sfoot [data-a="reset"]').count()) === 0);
  await H.click('.mainc [data-a="addT"]');
  await pg.locator('.modal [name="name"]').fill('実運用 一郎'); await pg.locator('.modal button[type="submit"]').click(); await H.w(450);
  ok('空の状態から1人目を追加でき、今週の面談が開く', (await H.boxName()) === '実運用 一郎' && (await names()).join(',') === '実運用 一郎');
  ok('日報の数字がない人は0と出さず「未連携」「未算出」', (await H.text()).includes('未算出') && (await H.text()).includes('未連携'));
  await scan('空から始めた画面');
  await pg.reload(); await H.w(300);
  ok('再読み込みしても実運用のまま（試作データに戻らない）', (await names()).join(',') === '実運用 一郎');
  await H.go('#invites');
  ok('実運用中は「データの管理」に開始の週が出て、「空から始める」は出さない', (await pg.locator('#datasec').innerText()).includes('今は実運用のデータです') && (await pg.locator('#datasec [data-a="blank"]').count()) === 0);
  await H.click('#datasec [data-a="reset"]');
  ok('実運用から「試作データに戻す」ときは、登録した新人も消えると確認に出る', (await pg.locator('.mdl p').innerText()).includes('登録した新人と、その記録がすべて消えます'));
  await H.click('.mdl [data-m="ok"]'); await H.w(350);
  ok('「試作データに戻す」で架空の8名に戻る', (await names()).length === 8 && !(await st()).master.blank);
  ok('新しい画面（フォーム・空の状態・確認）も「＋」・禁止記号・時間表記・件数の小数なし', bads.length === 0);
  bads.forEach((x) => console.log('  ', x));
  await H.ctx.close();
}

/* ---------- 左枠の幅・検索・折りたたみと、予定稼働日数からの目標達成基準の自動計算 ---------- */
async function sideUi(b, width) {
  const H = await open(b, width, `左枠${width}`, '', { sideClosed: 1 }), { pg, ok } = H, mobile = width < 500, SK = 'merveille-weekly-mtg:side', KEY = 'merveille-weekly-mtg:v2';
  const st = () => pg.evaluate(() => window.MV.app.state()), side = () => pg.evaluate((k) => JSON.parse(localStorage.getItem(k) || '{}'), SK);
  const W = () => pg.evaluate(() => Math.round(document.querySelector('.side').getBoundingClientRect().width));
  await H.reset(); await H.go('#id=t24&tab=now');
  if (!mobile) {
    ok('左枠の初期幅は272px', (await W()) === 272);
    const top = await pg.evaluate(() => ['.plist', '.tgnav a', '.sach', '.sfoot'].map((q) => document.querySelector(q).getBoundingClientRect().top));
    ok('上から、一覧・月間目標と目標達成基準・その他・保存とログアウトの順', top.every((y, i) => !i || y > top[i - 1]) && (await pg.locator('.side > *:visible').first().getAttribute('class')).includes('plist'));
    ok('4名が、送らずに押せる位置に出る', await pg.evaluate(() => { const p = document.querySelector('.plist').getBoundingClientRect(); return [...document.querySelectorAll('.plist .pp')].slice(0, 4).filter((a) => a.getBoundingClientRect().bottom <= p.bottom).length === 4; }));
    // 幅
    const drag = async (to) => { const g = await pg.locator('.sgrip').boundingBox(); await pg.mouse.move(g.x + 4, 400); await pg.mouse.down(); await pg.mouse.move(to - 40, 400, { steps: 3 }); await pg.mouse.move(to, 400, { steps: 3 }); await pg.mouse.up(); await H.w(120); };
    const l2 = () => pg.evaluate(() => [...document.querySelectorAll('.plist .pp .pl2')].map((a) => a.textContent).join('|')); const l2a = await l2();
    ok('カードの差は「+」「-」つきのまま（プラスの人も「+」が付く）', await pg.evaluate(() => { const g = [...document.querySelectorAll('.plist .pp .gp')].map((e) => e.textContent); return g.some((x) => /^\+\d+$/.test(x)) && g.some((x) => /^-\d+$/.test(x)); }));
    await drag(900); ok('右へ引いても420pxまで', (await W()) === 420 && (await side()).w === 420);
    ok('320px以上でもカードの中身は同じで、ドラッグの補足だけが増える', (await l2()) === l2a && await pg.evaluate(() => [...document.querySelectorAll('.dhint')].some((e) => e.getClientRects().length)));
    ok('広げても横スクロールなし', await H.noHScroll());
    await pg.reload(); await H.w(300); ok('幅は再読み込みしても残る', (await W()) === 420);
    await drag(60); ok('左へ引いても232pxまで', (await W()) === 232);
    ok('232pxでもカードの中身がはみ出さない', await pg.evaluate(() => [...document.querySelectorAll('.plist .pp')].every((a) => { const r = a.getBoundingClientRect(); return r.height <= 56 && [...a.querySelectorAll('.lbl,.pdue:not([hidden]),.gp')].every((e) => { const x = e.getBoundingClientRect(); return x.right <= r.right && x.left >= r.left; }); })));
    await pg.locator('.sgrip').dblclick(); await H.w(120); ok('ダブルクリックで272pxに戻る', (await W()) === 272 && (await side()).w === 272);
    await pg.locator('.sgrip').focus(); await pg.keyboard.press('ArrowRight'); ok('キーボードの矢印でも変えられる', (await W()) === 280); await pg.keyboard.press('Home');
    // 検索（上の帯だけ）
    const box = pg.locator('.plist .pgx:visible').first(), s0 = await box.locator('.gsum').innerText(), c0 = await box.locator('.gc').innerText();
    await pg.fill('#srchq', '藤井蓮'); await H.w(100);
    ok('名前でさがすと、その人だけになり（間の空白は無視）、箱の人数と合計もその人の分になる', (await pg.locator('.plist .pp:visible').count()) === 1 && (await box.locator('.gc').innerText()) === '1名' && /^目標 10件\s+現状 3件\s+不足 7件/.test(await box.locator('.gsum').innerText()));
    await pg.fill('#srchq', ''); await H.w(100);
    ok('消すと、人数と合計が元に戻る', (await box.locator('.gsum').innerText()) === s0 && (await box.locator('.gc').innerText()) === c0);
    ok('下の欄は「保存済み」「氏名」「ログアウト」の1行', await pg.evaluate(() => { const y = ['#syncst', '.acct .me', '.acct .lo'].map((q) => { const r = document.querySelector(q).getBoundingClientRect(); return (r.top + r.bottom) / 2; }); return Math.max(...y) - Math.min(...y) < 5; }));
  } else {
    await mView(pg, 'side'); ok('スマホの引き出しでは幅の変更を出さず、「その他」は閉じて始まり、人の一覧が出る', await pg.evaluate(() => { const v = (q) => [...document.querySelectorAll(q)].some((e) => e.getClientRects().length); return v('.sach') && !v('.sgrip') && !v('.addrow') && v('.tgnav') && v('.plist .pgx') && !v('.psel'); }));
  }
  // 予定稼働日数と目標達成基準
  await H.go('#targets');
  const row = (n) => pg.locator('.tr2', { hasText: n }), pl = (n) => row(n).locator('.pld'), put = async (n, v) => { await pl(n).fill(v); await pl(n).press('Tab'); await H.w(300); };
  ok('一覧に予定稼働日数（月間）の欄があり、17日が入っている', (await pg.locator('.tr2 .pld').count()) === 8 && (await pl('岡 美月').inputValue()) === '17' && (await pg.locator('.pneed').count()) === 0);
  ok('続けて入力できるよう、保存のあとも次の欄へ移る', await (async () => { await pl('岡 美月').fill('18'); await pl('岡 美月').press('Tab'); await H.w(300); return (await pg.evaluate(() => document.activeElement.getAttribute('aria-label'))) === '岡 美月だけの目標達成基準'; })());
  await put('岡 美月', '20');
  ok('20日にすると、目標達成基準 0.55（11件 ÷ 20日）と着地予測 13件（0.66 × 20日）に変わる', (await row('岡 美月').locator('.ast').innerText()).endsWith('0.55') && (await row('岡 美月').innerText()).includes('13件'));
  await put('岡 美月', '0'); ok('0日は入れられない', (await pl('岡 美月').evaluate((e) => e.classList.contains('bad'))) && (await st()).master.metrics['t24|2026-12-13'].planned === 20);
  await H.go('#id=t24&tab=info');
  ok('基本情報に計算のもとが出る', (await H.text()).includes('月間目標 11件 ÷ 予定稼働日数 20日。目標を達成するのに必要な1日あたりの獲得件数です'));
  // 空にしても、MV日報の残りの日数があれば自動の日数で計算を続ける。残りの日数も無い人だけ、未入力を知らせる
  await H.go('#targets'); await put('岡 美月', ''); const au = [await pl('岡 美月').inputValue(), await pl('岡 美月').getAttribute('placeholder'), await row('岡 美月').locator('.pneed').count(), (await row('岡 美月').innerText()).includes('未算出')].join();
  ok(`空にすると自動の日数で計算を続け、目標達成基準・着地予測が出る（${au}）`, au === ',自動17,0,false' && (await st()).master.metrics['t24|2026-12-13'].planned == null);
  await pg.evaluate(() => { const X = window.MV.app.state().master, k = 't24|2026-12', v = (X.mv || {})[k] || window.MV.seedExternal.mv[k]; X.mv = Object.assign({}, X.mv, { [k]: Object.assign({}, v, { sum: Object.assign({}, v.sum, { rest: null }) }) }); }); await H.go('#org'); await H.go('#targets');
  const y = await pl('岡 美月').evaluate((e) => { const c = getComputedStyle(e); return [c.backgroundColor, c.borderTopColor, c.borderTopWidth, c.borderTopStyle].join(); });
  ok(`空にすると黄色の枠と赤い注意が出て、目標達成基準・着地予測は未算出（${y}）`, y === 'rgb(255, 249, 219),rgb(227, 166, 0),2px,solid' && (await row('岡 美月').locator('.pneed').innerText()) === '予定稼働日数が未入力です（目標達成基準・着地予測は未算出）' && (await row('岡 美月').innerText()).split('未算出').length === 4);
  await H.go('#id=t24&tab=now');
  ok('その人の判定は「予定稼働日数が未入力のため要注意」', (await pg.locator('.bt2 .why').innerText()) === '予定稼働日数が未入力のため要注意');
  await H.go('#targets'); await put('岡 美月', '17'); await H.go('#id=t24&tab=now');
  ok('17日に戻すと順調に戻る', (await pg.locator('.bh .bd.normal').count()) === 1);
  // 以前の全員共通 0.5 が残っていても使わない
  await H.w(900);
  await pg.evaluate((k) => { const s = JSON.parse(localStorage.getItem(k)); s.master.pstd = { def: 0.5, per: {} }; s.master.targets['t25|2026-12'] = 12; addEventListener('pagehide', () => localStorage.setItem(k, JSON.stringify(s))); }, KEY);
  await pg.reload(); await H.w(400); await H.go('#id=t25&tab=now');
  ok('以前の共通の目標達成基準 0.5 が残っていても無視する（12件 ÷ 17日 = 0.71 で判定）', (await st()).master.pstd.def === 0.5 && (await pg.locator('.bt2 .why').innerText()).startsWith('生産性が今月の目標達成基準を下回る'));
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
    await mView(pg, 'side'); ok('スマホの引き出しは、一覧が枠の幅いっぱいで、区分の絞り込みは無い', (await pg.locator('.lsel').count()) === 0 && await pg.evaluate(() => { const r = document.querySelector('.plist').getBoundingClientRect(), s = document.querySelector('.side').getBoundingClientRect(); return r.left >= 0 && r.right <= s.right + 1 && r.width > s.width * 0.88 && s.right <= innerWidth; }));
    ok('横スクロールなし', await H.noHScroll());
    await H.ctx.close(); return;
  }
  // 見た目
  ok('左の一覧に、氏名の左の丸枠（イニシャル）が1つもない', (await pg.locator('.side .av').count()) === 0 && (await pg.locator('.plist .pp').count()) === 8);
  ok('氏名は区分の点のすぐ右から始まる', await pg.evaluate(() => { document.querySelectorAll('.plist .pgx').forEach((x) => x.classList.add('open')); const r = [...document.querySelectorAll('.plist .pp')].every((a) => { const p = a.getBoundingClientRect(), c = getComputedStyle(a); return a.querySelector('.dot').getBoundingClientRect().left - p.left - parseFloat(c.paddingLeft) < 3 && a.querySelector('.nm').getBoundingClientRect().left - a.querySelector('.dot').getBoundingClientRect().right < 10; }); return r; }));
  const col = await pg.evaluate(() => Object.fromEntries([...document.querySelectorAll('.plist .pp .lbl')].map((e) => [e.textContent, getComputedStyle(e).backgroundColor])));
  ok(`区分ラベルのバッジは区分を設定した人だけに出て、区分ごとに色が違う（${Object.keys(col).join('・')}）`, (await pg.locator('.plist .pp .lbl').count()) === 7 && Object.keys(col).sort().join() === ['インハウス（自社）', 'インハウス（代理店）', 'アウト（代理店）'].sort().join() && new Set(Object.values(col)).size === 3);
  ok('カードの中身が左の一覧からはみ出さない', await pg.evaluate(() => { const R = document.querySelector('.side').getBoundingClientRect().right; return [...document.querySelectorAll('.plist .pp, .plist .pp *')].every((e) => e.getBoundingClientRect().right <= R) && [...document.querySelectorAll('.plist .pl2')].every((e) => e.scrollWidth <= e.clientWidth + 1); }) && await H.noHScroll());
  // 箱の操作で区分ラベルは変わらない
  const l0 = await labels();
  await pg.click('.side .boxorg'); await H.w(200);
  const ren = async (from, to) => { await pg.fill(`#boxorgm [data-bxn="${from}"]`, to); await pg.click(`#boxorgm [data-bx="ren"][data-v="${from}"]`); await H.w(250); };
  await ren('新人A', 'インハウス営業1課');
  let p = await people();
  ok('箱を区分と同じ言葉を含む名前に変えても、区分ラベルは変わらない', p.t21.join() === 'インハウス営業1課,インハウス（自社）' && (await labels()) === l0);
  await ren('新人D', 'インハウス営業2課'); p = await people();
  ok('インハウス（代理店）の人の箱を「インハウス営業2課」に変えても、区分ラベルはそのまま', p.t04.join() === 'インハウス営業2課,インハウス（代理店）');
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
  ok(`同じ箱に違う区分ラベルを混在できる（${mix.join('・')}）`, mix.join() === ['インハウス（自社）', 'インハウス（代理店）', 'アウト（代理店）'].sort().join() && (await labels()) === l0);
  await pg.reload(); await H.w(300); ok('再読み込みしても区分ラベルは同じ', (await labels()) === l0);
  // 基本情報
  await H.go('#id=t22&tab=info');
  await pg.selectOption('select[aria-label="区分ラベル"]', 'インハウス（自社）'); await H.w(300); p = await people();
  ok('基本情報で区分ラベルだけを変えられ、箱は変わらない。見出しと変更の記録にも出る', p.t22.join() === '新人,インハウス（自社）' && (await pg.locator('.bh .lbl').innerText()) === 'インハウス（自社）' && (await pg.locator('.log').innerText()).includes('区分ラベル'));
  await pg.click('.osel [data-a="optOpen"][data-k="label"]'); await H.w(200);
  await pg.fill('.info .oped[data-k="label"] .opin', '業務委託'); await pg.click('.info .oped[data-k="label"] [data-a="optAdd"]'); await H.w(300);
  ok('区分ラベルの選択肢を追加すると、選ぶ欄に出て、箱には出ない', (await pg.locator('select[aria-label="区分ラベル"] option').allInnerTexts()).includes('業務委託') && !(await st()).master.opts.dept.includes('業務委託'));
  await pg.click('.osel [data-a="boxOrg"]'); await H.w(200); ok('基本情報の「箱を管理」で「箱を整理」が開く', (await pg.locator('#boxorgm h2').innerText()) === '箱を整理'); await pg.keyboard.press('Escape'); await H.w(200);
  ok('画面に禁止記号がない', !BAD.test(await H.text()));
  // 以前のデータ（箱と区分が1項目）の引き継ぎ
  const old = `const M = s.master; delete M.opts.label; M.opts.dept = ['インハウス', '協力店', '協力会社', '新人A', '外部研修'];
    M.added = { n1: { id: 'n1', name: '試験 一', dept: 'インハウス', join: '', start: '', main: '' }, n2: { id: 'n2', name: '試験 二', dept: '協力店2課', join: '', start: '', main: '' }, n3: { id: 'n3', name: '試験 三', dept: '外部研修', join: '', start: '', main: '' }, n4: { id: 'n4', name: '試験 四', dept: '新人A', join: '', start: '', main: '' } };
    M.edits = { t21: { dept: '協力会社A班' }, n4: { dept: '外部研修' } };`;
  await H.reset(); await boot(old); p = await people();
  ok('以前の値はすべて箱に残り、区分の名前が入っていた人は、今の3種類に読み替えて区分ラベルにも引き継ぐ', p.n1.join() === 'インハウス,インハウス（自社）' && p.n2.join() === '協力店2課,インハウス（代理店）' && p.n3.join() === '外部研修,' && p.t21.join() === '協力会社A班,インハウス（代理店）');
  ok('ドラッグで移した記録が別に残っていた人も、見えていた箱のまま引き継ぐ', p.n4.join() === '外部研修,');
  await pg.click('.side .boxorg'); await H.w(200);
  const bx = await pg.locator('#boxorgm [data-bxn]').evaluateAll((a) => a.map((e) => e.dataset.bxn));
  ok(`使っている箱は残り、誰もいない「協力店」「協力会社」だけ箱の一覧から外れる（${bx.join('・')}）`, ['インハウス', '協力店2課', '外部研修', '新人A', '協力会社A班'].every((x) => bx.includes(x)) && !bx.includes('協力店') && !bx.includes('協力会社'));
  // 以前の区分ラベルの付け替え：管理者の画面で1度だけ、今の3種類へ。ほかの項目と記録は変えない
  const NEW3 = ['インハウス（自社）', 'インハウス（代理店）', 'アウト（代理店）'], opl = async () => (await pg.locator('.opsec .oped[data-k="label"] .opv').allInnerTexts()).join(), lopt = async () => (await pg.locator('select[aria-label="区分ラベル"] option').allInnerTexts()).join();
  const keepOld = (l, edits) => `const M = s.master; delete M.opts.labelOld; delete M.opts.labelMoved; M.opts.label = ${JSON.stringify(l)}; M.edits = ${JSON.stringify(edits)};`;
  const OLD3 = ['インハウス', '協力店', '協力会社'];
  await H.reset(); await boot(keepOld(OLD3, {})); await H.go('#targets');
  ok(`以前の選択肢をだれも使っていなければ、3種類だけになる（${await opl()}）`, (await opl()) === NEW3.join());
  const OLDP = { t21: { label: 'インハウス' }, t22: { label: '協力店', dept: 'インハウス' }, t23: { label: '協力会社', memo: '残す' }, t24: { label: '業務委託' } };
  const ADDP = { n1: { id: 'n1', name: '試験 一', dept: '協力店', label: '協力店', join: '2026-10-01', start: '', main: '' }, n2: { id: 'n2', name: '試験 二', dept: '新人A', label: '', join: '', start: '', main: '' } };
  await H.reset(); await H.w(900); const s0 = await st();
  await boot(`${keepOld([...OLD3, '業務委託'], OLDP)} M.added = ${JSON.stringify(ADDP)}; M.ended.t23 = { reason: 'quit', end: '2026-12-01' }; M.log.t21 = [{ f: 'label', b: '協力店', a: 'インハウス' }]; M.opts.dept = ['インハウス', '協力店', '新人A'];`);
  await H.w(900); p = await people(); const s1 = await st(), M1 = s1.master;
  ok('以前の区分ラベルは、インハウスは自社、協力店と協力会社は代理店に付け替わり、保存される', M1.edits.t21.label === NEW3[0] && M1.edits.t22.label === NEW3[1] && M1.edits.t23.label === NEW3[1] && M1.added.n1.label === NEW3[1] && p.t21[1] === NEW3[0] && p.t22[1] === NEW3[1]);
  ok('自分で足した区分と未設定の人は変わらない', M1.edits.t24.label === '業務委託' && M1.added.n2.label === '');
  const back = JSON.parse(JSON.stringify(M1)); [['t21', 'インハウス'], ['t22', '協力店'], ['t23', '協力会社']].forEach(([k, v]) => { back.edits[k].label = v; }); back.added.n1.label = '協力店';
  ok('付け替えで、所属の箱・氏名・入社日・管理終了・変更の記録は変わらない', JSON.stringify([back.edits, back.added]) === JSON.stringify([OLDP, ADDP]) && JSON.stringify(M1.log) === JSON.stringify(Object.assign({}, s0.master.log, { t21: [{ f: 'label', b: '協力店', a: 'インハウス' }] })) && M1.ended.t23.end === '2026-12-01' && M1.opts.dept.join() === 'インハウス,協力店,新人A');
  ok('付け替えで、週の記録・アクションプラン・結果・メモ・数値は変わらない', ['wk', 'prom', 'pres', 'com'].every((k) => JSON.stringify(s1[k]) === JSON.stringify(s0[k])) && ['metrics', 'targets', 'mv', 'sup'].every((k) => JSON.stringify(M1[k]) === JSON.stringify(s0.master[k])));
  await H.go('#targets'); ok(`以前の3つは選択肢から外れ、自分で足した区分は残る（${await opl()}）`, (await opl()) === [...NEW3, '業務委託'].join());
  await pg.reload(); await H.w(900); const s2 = await st();
  ok('開き直しても、2回目は何も変わらない', ['wk', 'prom', 'pres', 'com', 'master'].every((k) => JSON.stringify(s2[k]) === JSON.stringify(s1[k])));
  await boot(`s.master.edits.t21.label = '協力店';`); await H.w(900);
  ok('付け替えは1度だけで、済んだあとに入れた値は書き換えない', (await st()).master.edits.t21.label === '協力店');
  // リーダーの画面では付け替えない
  { const q = await H.ctx.newPage(); await q.goto('about:blank'); await pg.evaluate(([k, e]) => { const s = JSON.parse(localStorage.getItem(k)); s.master.edits = e; delete s.master.opts.labelMoved; s.master.opts.label = ['インハウス（自社）', 'インハウス（代理店）', 'アウト（代理店）', '協力店']; s.master.opts.labelOld = ['協力店']; window.__s = JSON.stringify(s); addEventListener('pagehide', () => localStorage.setItem(k, window.__s)); }, [KEY, { t22: { label: '協力店' } }]);
    await pg.goto('about:blank'); await q.goto(`${BASE}&role=leader&name=${encodeURIComponent('河村')}`); await q.waitForTimeout(900);
    const l = await q.evaluate((k) => { const m = window.MV.app.state().master; return [m.edits.t22.label, m.opts.label.includes('協力店'), !!m.opts.labelMoved, JSON.parse(localStorage.getItem(k)).master.edits.t22.label]; }, KEY);
    ok('リーダーの画面では付け替えず、選択肢もそのまま', l.join() === '協力店,true,false,協力店'); await q.close(); await pg.goto(BASE); await H.w(900);
    ok('そのあと管理者が開くと付け替わる', (await st()).master.edits.t22.label === NEW3[1]); }
  await H.go('#id=t22&tab=info'); await pg.selectOption('select[aria-label="区分ラベル"]', 'アウト（代理店）'); await H.w(600);
  const tagc = await pg.locator('.bh .lbl').evaluate((e) => { const c = getComputedStyle(e); return [c.backgroundColor, c.borderTopWidth, c.borderTopColor]; }), rgb = (c) => c.match(/\d+/g).map(Number);
  ok(`アウトは白地にグレーの枠（${tagc.join(' ')}）`, tagc[0] === 'rgb(255, 255, 255)' && tagc[1] === '1px' && Math.max(...rgb(tagc[2])) - Math.min(...rgb(tagc[2])) <= 20);
  ok('左の一覧の区分ラベルは、名前が途中で切れない', await pg.evaluate(() => { document.querySelectorAll('.plist .pgx').forEach((x) => x.classList.add('open')); return [...document.querySelectorAll('.plist .pp .lbl')].filter((e) => e.offsetWidth).every((e) => e.scrollWidth <= e.clientWidth + 1); }));
  await H.reset(); await boot(old); p = await people(); await pg.click('.side .boxorg'); await H.w(200);
  await ren('インハウス', '営業1課'); await pg.keyboard.press('Escape'); await pg.reload(); await H.w(300); p = await people();
  ok('引き継いだあとに箱の名前を変えて再読み込みしても、区分ラベルは残る', p.n1.join() === '営業1課,インハウス（自社）');
  await H.go('#id=n4&tab=info'); await pg.selectOption('select[aria-label="所属の箱（課・部署）"]', '営業1課'); await H.w(300);
  ok('追加した人の箱も、基本情報から変えられる', (await people()).n4[0] === '営業1課');
  await H.ctx.close();
}

/** 共有データ：管理者が開くと1度だけ付け替えて保存し、古い画面の人が以前のラベルで保存し直しても、もう一度そろう */
async function labelShared(b) {
  const OW = fs.readFileSync(path.join(__dirname, '..', 'firebase-config.js'), 'utf8').match(/OWNER_EMAIL\s*=\s*'([^']+)'/)[1], ok = okf('区分の付け替え・共有'), { ctx, pg } = await page(b, { width: 1280, user: OW, tag: '区分の付け替え・共有' });
  const A = (id, label) => ({ id, name: `見本 ${id}`, main: '', dept: '見本課', label, join: '2026-12-01', start: '' });
  const doc = { v: 2, seq: 9, prom: {}, pres: {}, com: { c1: { id: 'c1', tid: 'z1', wk: '2026-12-20', text: '残すメモ', name: '見本', ts: '2026-12-21T10:00' } }, wk: { 'z1|2026-12-20': { pre: { gap: '残す課題' } } }, master: { blank: true, since: '2026-12-06', added: { z1: A('z1', 'インハウス'), z2: A('z2', '協力店'), z3: A('z3', '協力会社'), z4: A('z4', 'アウト（代理店）') }, edits: {}, ended: {}, targets: { 'z1|2026-12': 9 }, metrics: {}, opts: { dept: ['見本課'], label: ['インハウス（自社）', 'インハウス（代理店）', 'アウト（代理店）', 'インハウス', '協力店', '協力会社'], labelOld: ['インハウス', '協力店', '協力会社'], main: [] } } };
  await pg.goto(`${ORIGIN}/js/week-keys.js`); await pg.evaluate((d) => localStorage.setItem('__fakefs', JSON.stringify({ 'appState/main': { data: JSON.stringify(d) } })), doc);
  const got = () => pg.evaluate(() => JSON.parse(JSON.parse(localStorage.getItem('__fakefs'))['appState/main'].data)), lbs = (s) => ['z1', 'z2', 'z3', 'z4'].map((k) => s.master.added[k].label).join(), WANT = 'インハウス（自社）,インハウス（代理店）,インハウス（代理店）,アウト（代理店）';
  await pg.goto(`${ORIGIN}/index.html`); await pg.waitForSelector('.side'); await pg.waitForTimeout(1500); const s1 = await got();
  ok('管理者が開くだけで、共有データの区分ラベルが付け替わって保存される', lbs(s1) === WANT && s1.master.opts.labelMoved === true && s1.master.opts.label.join() === 'インハウス（自社）,インハウス（代理店）,アウト（代理店）');
  ok('共有データのほかの項目は変わらない', ['z1', 'z2', 'z3', 'z4'].every((k) => JSON.stringify({ ...s1.master.added[k], label: '' }) === JSON.stringify({ ...doc.master.added[k], label: '' })) && s1.com.c1.text === '残すメモ' && s1.wk['z1|2026-12-20'].pre.gap === '残す課題' && s1.master.targets['z1|2026-12'] === 9);
  const raw = () => pg.evaluate(() => JSON.parse(localStorage.getItem('__fakefs'))['appState/main'].data), r1 = await raw();
  await pg.reload(); await pg.waitForSelector('.side'); await pg.waitForTimeout(1500); ok('2回目に開いても、共有データは1文字も変わらない', (await raw()) === r1);
  await pg.evaluate((d) => window.MV.app.applyRemote(d), doc); await pg.waitForTimeout(1500);
  ok('古い画面の人が以前のラベルで保存し直しても、管理者の画面がそろえて保存する', lbs(await got()) === WANT && lbs(await pg.evaluate(() => window.MV.app.state())) === WANT);
  await ctx.close();
}

/* ---------- 箱の合計・丸枠・箱を追加・選択肢の見出し・月間目標の手入力の印 ---------- */
async function teamTotals(b, width) {
  const H = await open(b, width, `箱の合計${width}`), { pg, ok } = H, KEY = 'merveille-weekly-mtg:v2', K = 't21|2026-12';
  const st = () => pg.evaluate((k) => JSON.parse(localStorage.getItem(k)), KEY);
  const boot = async (src) => { await H.w(900); await pg.evaluate(([k, f]) => { const s = JSON.parse(localStorage.getItem(k)); new Function('s', f)(s); addEventListener('pagehide', () => localStorage.setItem(k, JSON.stringify(s))); }, [KEY, src]); await pg.reload(); await H.w(350); };
  const box = (g) => pg.locator(`.plist .pgx[data-g="${g}"]`), sum = (g) => box(g).locator('.gsum').evaluate((x) => [[...x.querySelectorAll('p span')].map((y) => y.textContent).join(' / '), ...[...x.querySelectorAll('small')].map((y) => y.textContent)].join('|'));
  const gap = (p, w) => (p > w ? `不足 ${p - w}件` : p < w ? `上振れ ${w - p}件` : '目標どおり'), look = (g) => box(g).locator('.gsum p span').last().evaluate((x) => { const b = getComputedStyle(x.querySelector('b') || x); return [getComputedStyle(x).color, b.color, b.fontWeight].join('|'); });
  const RED = 'rgb(185, 28, 28)|rgb(185, 28, 28)|700', GRN = 'rgb(77, 124, 15)|rgb(77, 124, 15)|700';
  const kpi = () => pg.evaluate(() => { const t = document.querySelectorAll('.kpis .kp')[1], n = (s) => +t.querySelector(s).textContent.replace(/[^\d]/g, ''); return [n('small'), n('b')]; });
  await H.reset(); await H.go('#id=t21&tab=now');
  ok('氏名の大見出しの左に丸枠がない', (await pg.locator('.bh .av').count()) === 0 && (await pg.locator('.bh h1').innerText()).includes('藤井 蓮'));
  if (width > 500) {
    await H.go('#id=t04&tab=now'); const a = await kpi(); await H.go('#id=t21&tab=now'); const c = await kpi();
    ok(`1人の箱の合計は、その人の計画と獲得に一致する（${await sum('dept:新人A')}）`, (await sum('dept:新人A')) === `目標 ${c[0]}件 / 現状 ${c[1]}件 / ${gap(c[0], c[1])}`);
    ok('合計は箱の名前の下で、閉じた箱の枠の中に出る', await pg.evaluate(() => [...document.querySelectorAll('.plist .pgx[data-drop]')].every((x) => { const s = x.querySelector('.gsum').getBoundingClientRect(), h = x.querySelector('.gh').getBoundingClientRect(), r = x.getBoundingClientRect(); return s.top >= h.bottom - 1 && s.bottom <= r.bottom && s.height > 0; })));
    await boot(`s.master.edits = { t21: { dept: '合同' }, t04: { dept: '合同' } }; s.master.opts.dept.push('合同');`);
    const P = a[0] + c[0], W = a[1] + c[1];
    ok(`複数人の箱は合算する（${await sum('dept:合同')}）`, (await sum('dept:合同')) === `目標 ${P}件 / 現状 ${W}件 / ${gap(P, W)}`);
    // 未取得の人が混ざる・全員未取得・計画を超えた箱
    await boot(`s.master.added = { n1: { id: 'n1', name: '試験 一', dept: '合同', label: '', join: '', start: '', main: '' }, n2: { id: 'n2', name: '試験 二', dept: '未取得の箱', label: '', join: '', start: '', main: '' } }; s.master.opts.dept.push('未取得の箱'); s.master.targets['t22|2026-12'] = 1;`);
    ok(`未取得の人は足さず、人数を添える（${await sum('dept:合同')}）`, (await sum('dept:合同')) === `目標 ${P}件 / 現状 ${W}件 / ${gap(P, W)}|集計済み2名分（目標 未入力1名）`);
    ok('全員に値が無ければ、0ではなく計画は「-」、獲得は未連携と出す', (await sum('dept:未取得の箱')) === '目標 - / 現状 未連携 / 差 未算出' && !/185, 28, 28|77, 124, 15/.test(await look('dept:未取得の箱')));
    ok(`不足は赤の太字（${await sum('dept:合同')}）`, P > W && (await look('dept:合同')) === RED);
    ok(`計画を超えた箱は「上振れ」を緑の太字で出す（${await sum('dept:新人B')}）`, /^目標 1件 \/ 現状 (\d+)件 \/ 上振れ \d+件/.test(await sum('dept:新人B')) && (await sum('dept:新人B')).startsWith(`目標 1件 / 現状 ${+/現状 (\d+)/.exec(await sum('dept:新人B'))[1]}件 / 上振れ ${+/現状 (\d+)/.exec(await sum('dept:新人B'))[1] - 1}件`) && (await look('dept:新人B')) === GRN);
    const bw = +/現状 (\d+)/.exec(await sum('dept:新人B'))[1];
    // 左枠を狭めても広げても、3つの欄が箱の幅いっぱいに並ぶ（3桁の件数でも崩れない）
    const fit = () => pg.evaluate(() => [...document.querySelectorAll('.plist .pgx[data-drop]')].filter((x) => x.querySelector('.gsum')).every((x) => { const p = x.querySelector('.gsum p').getBoundingClientRect(), ss = [...x.querySelectorAll('.gsum p span')], rs = ss.map((e) => e.getBoundingClientRect()); return Math.abs(p.width - x.clientWidth) <= 1 && rs.length === 3 && Math.abs(rs[0].left - p.left) <= 1 && Math.abs(rs[2].right - p.right) <= 1 && rs.every((r) => Math.abs(r.top - rs[0].top) < 1 && r.height < 24) && ss.every((e) => e.scrollWidth <= e.clientWidth + 1); }));
    for (const [n, t] of [[232, 150], [272, 150], [420, 150], [272, bw]]) {
      await boot(`s.master.targets['t22|2026-12'] = ${t};`); await pg.evaluate((v) => document.documentElement.style.setProperty('--sw', v + 'px'), n); await H.w(100);
      if (t === bw) ok(`計画と獲得が同じ箱は「目標どおり」を緑の太字で出す（${await sum('dept:新人B')}）`, (await sum('dept:新人B')).startsWith(`目標 ${bw}件 / 現状 ${bw}件 / 目標どおり`) && (await look('dept:新人B')) === GRN);
      else ok(`左枠${n}pxで、合計が箱の幅いっぱいに1行で並ぶ`, (await pg.evaluate(() => document.querySelector('.side').offsetWidth)) === n && (await fit()));
    }
    await boot(`s.master.nx = { t04: { name: '原', ts: '2026-12-16T10:00' } };`);
    ok('以前の「来週の重点」の印が残っていても、箱の合計は変わらず、別の箱も作らない', (await sum('dept:合同')).startsWith(`目標 ${P}件 / 現状 ${W}件 / ${gap(P, W)}`) && !(await pg.locator('.plist').innerText()).includes('来週の重点'));
    // 箱を追加の入力行
    await pg.click('.side .boxadd'); await H.w(200);
    ok('「箱を追加」の入力行が右端で切れない', await pg.evaluate(() => { const R = document.querySelector('.side').getBoundingClientRect(); return ['#gaddn', '[data-a="gAddOk"]', '[data-a="gAddNo"]'].every((q) => { const r = document.querySelector(q).getBoundingClientRect(); return r.width > 20 && r.right <= R.right - 8 && r.left >= R.left; }); }));
    await pg.click('[data-a="gAddNo"]'); await H.w(150);
    ok('合計の文字が枠からはみ出さない', await pg.evaluate(() => [...document.querySelectorAll('.gsum')].every((x) => [...x.children].every((c) => { const g = document.createRange(); g.selectNodeContents(c); return g.getBoundingClientRect().right <= x.getBoundingClientRect().right; }))));
  }
  // 一覧表の丸枠と、選択肢の見出し
  await H.go('#targets');
  ok('月間目標と目標達成基準の一覧に丸枠がない', (await pg.locator('.tl .av').count()) === 0 && (await pg.locator('.tl .tr2').count()) >= 8);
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
  ok('右上のログイン中の人に、丸い1文字アイコンは無い', (await pg.locator('.uchip .av').count()) === 0 && (await pg.locator('.uchip b').textContent()).trim().length > 0);
  // 即時取得で最終更新が新しくても、全員分の集計が止まっていれば知らせる
  await boot(`const d = new Date(Date.now() + 9 * 36e5).toISOString().slice(0, 16); s.master.mvSync = { at: d, allAt: '2026-12-01T07:00' }; s.master.mv = Object.assign({}, s.master.mv, { 't24|2026-12': Object.assign({}, window.MV.DataSource.mv('t24', '2026-12'), { at: d }) });`);
  const pill = () => pg.locator('.mvpl').innerText();
  await H.go('#p/t24/now'); ok('毎朝の集計が止まっていれば、即時取得のあとでも見出しの表示で知らせる', (await pill()).includes('更新停止中'));
  await boot(`const d = new Date(Date.now() + 9 * 36e5).toISOString().slice(0, 16); s.master.mvSync = { at: d, allAt: d };`);
  ok('毎朝の集計が動いていれば「自動取得済み」と、その人の取得日時を出す', (mobM(pg) ? /^MV日報 \d+\/\d+\(.\) \d\d:\d\d 取得$/ : /^MV日報から自動取得済み\s*\d+\/\d+\(.\) \d\d:\d\d 時点$/).test(await pill()));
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
  for (const [k, l] of [['past', '月間レビュー'], ['trend', '推移'], ['info', '基本情報'], ['end', '管理終了'], ['now', '今週の面談']]) {
    await H.tab(l); await pg.reload(); await H.w(250);
    await at(`t21/${k}`, `タブ「${l}」を開いて再読み込みしても、同じ人とタブ`); ok(`「${l}」が選ばれている`, (await on()) === l);
  }
  await H.person('白石 悠'); await at('t22/now', '新人の切り替え'); ok('白石の箱が出る', (await H.boxName()) === '白石 悠');
  await H.tab('基本情報'); await H.person('土屋 莉子'); await at('t04/info', '人を替えても開いているタブのまま');
  for (const v of ['targets', 'ended', 'invites']) {
    await pg.click(`.snav a[href="#${v}"]`); await H.w(200); const t = await title();
    await pg.reload(); await H.w(250); await at(v, `「${t}」を開いて再読み込みしても同じ画面`); ok(`「${t}」の見出しが出る`, (await title()) === t);
  }
  // 人と週の変更
  await H.go('#id=t21&tab=now');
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
  if (!mobile) { const [p5] = await Promise.all([H.ctx.waitForEvent('page'), pg.click('.snav a[href="#ended"]', { modifiers: ['ControlOrMeta'] })]); await p5.waitForURL(BASE, { timeout: 8000 }).catch(() => 0); await p5.waitForTimeout(400); ok('別のタブで開く操作も使え、開いた先のURLも # なし', p5.url() === BASE && (await H.nav()) === 'ended' && (await title()).includes('目標')); await p5.close(); }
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
  const H = await open(b, width, `週報${width}`);
  const { pg, ok } = H, mobile = width < 500, one = (s) => s.replace(/\s+/g, ' ').trim();
  await H.reset(); await H.go('#p/t04/now');
  // 計算：承認済みイメージの数字（21日・10件・4日・3件）で合わせる
  const calc = await pg.evaluate(() => {
    const days = Array.from({ length: 21 }, (_, i) => [i + 1, 1, 1, i < 10 ? 1 : 0, null, null, null, null, null, null, null, null]);
    const sum = { visits: 3231, face: 812, main: 284, inTalk: 44, outTalk: 26, inDeal: 9, outDeal: 1, rest: 8, fcWd: 14 }, N = window.MV.nippo;
    const o = N.calc({ month: '2026-12', week: '2026-12-20', entry: { asOf: '2026-12-23', days, sum }, rows: N.rowsOf({ days }, '2026-12'), target: 20 });
    const d = document.createElement('div'); d.innerHTML = N.section({ o, sup: { work: 4, talk: 12, wins: 3 }, tid: 'x', tag: '' });
    const small = (el) => [...el.querySelectorAll('.kp')].slice(6).map((e) => [...e.children].map((c) => c.textContent).join(' ')), kp = small(d);
    const rates = [{ face: 0, inTalk: 0, outTalk: 0, inDeal: 0, outDeal: 0 }, { face: 20, inTalk: 4, inDeal: 1 }, { face: 20, inTalk: 0, outTalk: 2, inDeal: 0, outDeal: 1 }, { face: null }].map((x) => { const e = document.createElement('div'); e.innerHTML = N.section({ o: Object.assign({}, o, { inTalk: null, outTalk: null, inDeal: null, outDeal: null }, x), sup: {}, tid: 'x', tag: '' }); return [...e.querySelectorAll('.kp small')].slice(6).map((c) => c.textContent).join(); });
    const past = N.calc({ month: '2026-12', week: '2026-12-06', entry: { asOf: '2026-12-23', days, sum }, rows: N.rowsOf({ days }, '2026-12'), target: 20 });
    const none = N.calc({ month: '2026-12', week: '2026-12-20', entry: null, rows: [], target: null });
    const o17 = N.calc({ month: '2026-12', week: '2026-12-20', entry: { asOf: '2026-12-23', days: [], sum: { work: 17, wins: 10 } }, rows: [], target: 20 });
    return { s: N.support(o17, { wins: 3 }), old: N.support(o17, { work: 30, talk: 99, wins: 3 }), zero: N.support(Object.assign({}, o17, { work: 0 }), { wins: 3 }), blank: N.support(Object.assign({}, o17, { work: null }), { wins: 3 }), t: d.textContent.replace(/\s+/g, ' '), past: [past.work, past.wins, past.visits], kp, rates, none: [none.work, none.wins, none.prod], over: N.support(o, { wins: 11 }).err };
  });
  ok('サポートありの自動計算は全体の稼働日数で割る（17日・10件・サポート3件：単独獲得7件・単独率70%・単独生産性0.41・サポート生産性0.18）', calc.s.solo === 7 && calc.s.ratio === 70 && calc.s.sp === 0.41 && calc.s.ap === 0.18);
  ok('以前の稼働・商談が残っていてもエラーにせず、同じ結果になる', JSON.stringify(calc.old) === JSON.stringify(calc.s));
  ok('全体の稼働日数が0か未取得なら、生産性だけ未算出', [calc.zero, calc.blank].every((x) => x.solo === 7 && x.ratio === 70 && x.sp === null && x.ap === null));
  ok('サポートありの入力欄は獲得の1つだけ', (await pg.locator('.spr input').count()) === 1 && (await pg.locator('.spr [data-sup="wins"]').count()) === 1);
  ok('転換率・合算予実・1日目標目安がイメージの数字と合う', ['25.13%', '34.98%', '5.42%', '3.20%', '20.45%', '3.85%', '合算予実 14件', '残獲得 10件', '訪問 404回 / 総対面 102回 / 主権対面 36回 / 商談 9件 / 契約 2件'].every((x) => calc.t.includes(x)));
  ok('主要数値の「商談」「契約」は宅内と宅外の率を出し、合計・残獲得は出さない', calc.kp.join('|') === '商談（内/外） 44 / 26 率 5.42% / 3.20%|契約（内/外） 9 / 1 率 20.45% / 3.85%');
  ok('率の分母が0か未取得の側だけ「-」になる（両方なら「率 - / -」）', calc.rates.join('|') === '率 - / -,率 - / -|率 20.00% / -,率 25.00% / -|率 0.00% / 10.00%,率 - / 50.00%|率 - / -,率 - / -');
  ok('前の週を見るときは、その週までの日別だけで計算する。無い数字は0にしない', calc.past.join() === '12,10,' && calc.none.every((x) => x === null) && calc.over.includes('超えています'));
  // 廃止した取り込みと、左上の表示
  ok('日報の貼り付けと「日報を取り込む」が無い', !(await H.has('日報を取り込む')) && !(await H.has('日報から取り込む')) && (await pg.locator('#impta').count()) === 0);
  ok('「その他」の中に、人と箱の操作がまとまっている', (await pg.locator('.sacb .addrow button').evaluateAll((a) => a.map((e) => e.textContent).join())) === '人を追加,箱を整理,箱を追加,氏名紐付け,人を削除');
  // 上段
  if (mobile) {
    await mView(pg, 'num');
    ok('実績の枠が10枚とも同じ幅で、2列に並ぶ', await pg.evaluate(() => { const a = [...document.querySelectorAll('.kp')].map((e) => e.getBoundingClientRect()); return a.length === 10 && a.every((r, i) => Math.abs(r.width - a[0].width) < 0.6 && Math.abs(r.top - a[i - (i % 2)].top) < 0.6 && Math.abs(r.height - a[i - (i % 2)].height) < 0.6); }) && (await pg.locator('.kp > span').allInnerTexts()).join() === '現状,月間生産性,稼働日数,目標まで,訪問,総対面,主権対面,商談,契約,合算予実');
    const rt = await pg.evaluate(() => { const k = [...document.querySelectorAll('.kp')], b = [...document.querySelectorAll('#mvp_act tbody tr')[2].cells].slice(2, 4).map((e) => e.textContent); return [[5, 6].map((i) => k[i].querySelector('small').textContent.match(/[\d.]+%/)[0]).join(), b.join()]; });
    ok(`「総対面」「主権対面」の率は、くわしい表の転換率の行と同じ（${rt[0]}）`, rt[0] === rt[1]);
    ok('長い率（100.00%）でも、カードの外に切れない', await pg.evaluate(() => [5, 6].every((i) => { const e = document.querySelectorAll('.kp')[i].querySelector('small'), t = e.innerHTML; e.textContent = '対面率 100.00%'; const g = document.createRange(); g.selectNodeContents(e); const r = g.getBoundingClientRect().right <= e.parentElement.getBoundingClientRect().right - 1; e.innerHTML = t; return r; })));
  } else {
  ok('主要数値が8枚とも同じ幅と高さで、PCは1行、スマホは2列に並ぶ', await pg.evaluate(() => { const a = [...document.querySelectorAll('.kp')].map((e) => e.getBoundingClientRect()), n = new Set(a.map((r) => Math.round(r.top))).size; return a.length === 8 && a.every((r) => Math.abs(r.width - a[0].width) < 0.6 && Math.abs(r.height - a[0].height) < 0.6) && (innerWidth >= 1280 ? n === 1 : innerWidth < 500 ? n === 4 : n <= 4) && document.querySelector('.kpis').scrollWidth <= document.querySelector('.kpis').clientWidth + 1; }) && (await pg.locator('.kp span').allInnerTexts()).join() === '稼働日数,現状,月間生産性,訪問,総対面,主権対面,商談（内/外）,契約（内/外）');
  const rt = await pg.evaluate(() => { const a = [...document.querySelectorAll('.kp small')].slice(6).map((e) => e.textContent.replace('率 ', '').split(' / ')), b = [...document.querySelectorAll('#mvp_act tbody tr')[2].cells].slice(4).map((e) => e.textContent); return [a.flat().join(), b.join()]; });
  ok(`「商談」「契約」の率は、下の表の転換率の行と同じ（${rt[0]}）`, rt[0] === rt[1] && rt[0].split(',').length === 4);
  ok('長い率（100.00% / 33.33%）でも、カードの外に切れず2行までに収まる', await pg.evaluate(() => { const s = [...document.querySelectorAll('.kp small')].slice(6), t = s.map((e) => e.textContent); s.forEach((e) => { e.textContent = '率 100.00% / 33.33%'; }); const r = s.every((e) => { const g = document.createRange(); g.selectNodeContents(e); return g.getBoundingClientRect().right <= e.parentElement.getBoundingClientRect().right - 1 && e.offsetHeight < 36; }); s.forEach((e, i) => { e.textContent = t[i]; }); return r; }));
  }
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
    const box = await pg.evaluate(() => ({ last: document.querySelector('#lastsec').getBoundingClientRect().top + scrollY, a: document.querySelector('#anasec').getBoundingClientRect().top, w: document.querySelector('#anasec').offsetWidth / document.querySelector('#promsec').offsetWidth, all: document.documentElement.scrollHeight }));
    ok(`課題・解決策が横幅いっぱいで、週報が長くなりすぎない（全体 ${box.all}px、先週のアクションプランまで ${Math.round(box.last)}px）`, box.w === 1 && box.all <= 3100 && box.last <= 860);
  } else {
    await pg.click('.sach'); await H.w();
    ok('引き出しの中で、保存の状態・ログアウト・メールアドレスが切れず重ならない', await pg.evaluate(() => {
      const w = document.querySelector('.side').getBoundingClientRect(), a = ['.sync', '.lo', '.em'].map((s) => { const e = document.querySelector('.side ' + s), g = document.createRange(); g.selectNodeContents(e); return { r: g.getBoundingClientRect(), t: e.textContent }; });
      return a[0].t.includes('保存済み') && a.every((x, i) => x.r.width > 0 && x.r.left >= 0 && x.r.right <= w.right && a.every((y, j) => j <= i || x.r.right <= y.r.left || y.r.right <= x.r.left || x.r.bottom <= y.r.top + 1 || y.r.bottom <= x.r.top + 1));
    }));
    await pg.click('.sach'); await H.w();
  }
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
  const seed = await pg.evaluate(() => Object.entries(window.MV.seedExternal.metrics).map(([k, m]) => [k, m.wins, m.solo, m.assist, m.winDays, m.wkWorked]));
  ok('初期データは全週で 単独と上司サポートありの合計が獲得件数、獲得できた日数は今週の稼働日数以下', seed.length > 0 && seed.every(([, w, s, a, d, wk]) => Number.isInteger(s) && Number.isInteger(a) && Number.isInteger(d) && s + a === (w || 0) && d <= wk));
  // 内訳の値が無いとき（以前のデータ）は未入力と出し、画面は壊れない
  await H.go('#p/t22/past'); await H.week('2026-12-06');
  const past = await txt('.wd .stats');
  ok('週の詳細の数字に獲得日率・単独・上司サポートありと補助依存の表示が出る', past.includes('獲得日率') && past.includes('単独') && past.includes('上司サポートあり'));
  // 月間累計（順調の人）
  await H.go('#p/t04/now').catch(() => {});
  // 広い画面で先週の振り返りが見えている
  if (width >= 1280) {
    await H.reset();
    await H.go('#p/t22/now');
    const mb = await pg.locator('#mvsec').boundingBox(), tb = await pg.locator('.tabs').boundingBox();
    ok(`タブのすぐ下から実績の欄が始まる（すき間 ${Math.round(mb.y - tb.y - tb.height)}px）`, mb.y - tb.y - tb.height < 30);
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
  const cause = pg.locator('#anasec [data-b$=".pre.cause"]');
  await cause.click(); await pg.keyboard.press('Control+A'); await pg.keyboard.press('Delete'); await H.blur(); await H.w(200);
  await cause.click(); await pg.keyboard.type('最後の一言は決めたが、場面ごとに使い分けられていない'); await H.blur(); await H.w(900);
  ok('確定しなくても、書いた内容は自動で保存され、保存した日時が出る', /^最後の保存 \d+\/\d+/.test(await txt('#savedat')) && await pg.evaluate(() => JSON.parse(localStorage.getItem('merveille-weekly-mtg:v2')).wk['t22|2026-12-13'].pre.cause === '最後の一言は決めたが、場面ごとに使い分けられていない'));
  await H.reset();
}

async function t19(b, width) {
  const H = await open(b, width, `生産性2種${width}`);
  const { pg, ok } = H;
  const txt = async (sel) => (await pg.locator(sel).first().innerText()).replace(/\s+/g, ' ');
  await H.reset();
  await H.go('#p/t22/now');
  ok('画面に古い言い方（補助）が残っていない', !(await pg.locator('body').innerText()).includes('補助'));
  ok('先週のアクションプランの下に「この欄の使い方」の説明は無い', (await pg.locator('#lguide').count()) === 0 && !(await pg.locator('#lastsec').innerText()).includes('この欄の使い方'));
  const ce = pg.locator('#lastsec .rlist .rr .what .ce');
  ok('先週のアクションプランの文が枠付きで直せる', (await ce.count()) === (await pg.locator('#lastsec .rlist .rr').count()) && (await ce.first().evaluate((e) => { const c = getComputedStyle(e); return e.isContentEditable && c.borderTopWidth === '1px' && c.borderTopColor === 'rgb(201, 214, 230)' && c.borderTopLeftRadius === '6px'; })));
  const waitRow = pg.locator('#lastsec .rlist .rr', { hasText: '検証待ち' }).first();
  if (await waitRow.count()) ok('検証待ちの表示はアクションプランの文の編集欄の外にある', (await waitRow.locator('.what .ce .wt').count()) === 0 && (await waitRow.locator('.what .wt').count()) === 1);
  const before = (await ce.first().textContent()).trim();
  await ce.first().click(); await pg.keyboard.press('End'); await pg.keyboard.type('（言い回しを直した）'); await H.blur(); await H.w(300);
  await pg.reload(); await H.w(300);
  await H.go('#p/t22/now');
  ok('直したアクションプランの文は再読み込み後も残る', (await pg.locator('#lastsec .rlist .rr .what .ce').first().textContent()).trim() === `${before}（言い回しを直した）`);
  const hist = await pg.evaluate(() => Object.values(JSON.parse(localStorage.getItem(Object.keys(localStorage).find((k) => localStorage.getItem(k) && localStorage.getItem(k).includes('"prom"'))) || '{}').prom || {}).some((p) => (p.log || []).some((e) => e.g === 'prom' && e.f === 'what')));
  ok('アクションプランの文の編集が編集履歴に残る', hist);
  await H.go('#p/t22/past'); await H.week('2026-12-06');
  ok('週の詳細ではアクションプランの文を直せず、案内文も出ない', (await pg.locator('.wd .rr .what .ce').count()) === 0 && (await pg.locator('#lguide').count()) === 0);
  const past = await txt('.wd .stats');
  ok('週の詳細に単独生産性とサポートあり生産性（今週ベース）が出る', past.includes('単独') && past.includes('単独生産性') && past.includes('上司サポートあり') && past.includes('サポートあり生産性'));
  if (width >= 1280) ok('横スクロールが出ない', !(await pg.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)));
  await H.reset();
}

/* ---------- T-19 追加（t488u）：先週のアクションプランを ○／× にし、× は ○ になるまで持ち越し、削除は管理者だけ ---------- */
async function t19b(b, width) {
  const H = await open(b, width, `先週のアクションプラン${width}`);
  const { pg, ok } = H;
  const tags = (sel) => pg.locator(sel).allInnerTexts();
  await H.reset();
  await H.go('#p/t04/now');
  ok('見出しは「先週のアクションプラン」、補足は「12/6の週に決めたアクションプラン　○・×で判定」', (await pg.locator('#lastsec .sh h3').innerText()).startsWith('先週のアクションプラン') && (await pg.locator('#lastsec .sh h3 span').innerText()) === (mobM(pg) ? 'できたかを○×で判定' : '12/6の週に決めたアクションプラン　○・×で判定') && !(await pg.locator('body').innerText()).includes('先週の振り返り'));
  ok('一部実行だったアクションプランは「× できなかった」と「一部のみ」で出る', (await pg.locator('#lastsec .rlist .rr').nth(1).locator('.rw').innerText()) === '× できなかった' && (await pg.locator('#lastsec .rlist .rr').nth(1).locator('.ptag').innerText()) === '一部のみ');
  ok('管理者には、先週のアクションプランと翌週のアクションプランの行ごとに「削除」ボタンを出さず、選ぶチェックだけを出す', (await pg.evaluate(() => [...document.querySelectorAll('#lastsec button, #promsec button')].filter((b) => b.textContent.trim() === '削除').length)) === 0 && (await pg.locator('.delp').count()) === 0 && (await pg.locator('#lastsec .rlist .pck input').count()) === (await pg.locator('#lastsec .rlist .rr').count()) && (await pg.locator('#promsec .pr .pck input').count()) === (await pg.locator('#promsec .pr').count()) && (await pg.locator('.selbar').count()) === 0);
  // アクションプランの文を直すと、繰り越したアクションプランの文もそろう
  await H.go('#p/t21/now');
  const src = pg.locator('#lastsec .rlist .rr').nth(0);
  await src.locator('.rseg button', { hasText: '× できなかった' }).click(); await H.w(200);
  await src.locator('.cov').click(); await H.w(200);
  const srcId = await src.getAttribute('data-pid');
  const sce = src.locator('.what .ce');
  await sce.click(); await pg.keyboard.press('End'); await pg.keyboard.type('（言い方を直した）'); await H.blur(); await H.w(250);
  ok('先週のアクションプランの文を直すと、繰り越したアクションプランの文も同じになる', await pg.evaluate((id) => { const S = JSON.parse(localStorage.getItem('merveille-weekly-mtg:v2')); const c = Object.values(S.prom).find((x) => x.carry === id); return !!c && c.what === S.prom[id].what && /（言い方を直した）$/.test(c.what); }, srcId));
  // × を繰り越すと、継続N週目が出る
  await H.reset();
  await H.go('#p/t04/now');
  await H.click('.wsw .ib[data-d="-1"]'); await H.click('.wsw .ib[data-d="-1"]');
  const e0 = pg.locator('#lastsec .rlist .rr').nth(0);
  await e0.locator('.rw').click(); await H.w(150);
  await e0.locator('.rseg button', { hasText: '× できなかった' }).click(); await H.w(200);
  const fill = async (loc, t) => { await loc.click(); await pg.keyboard.type(t); await H.blur(); await H.w(150); };
  if (!(await e0.locator('[data-b$=".why"]').innerText()).trim()) await fill(e0.locator('[data-b$=".why"]'), '朝の準備が間に合わなかった');
  await e0.locator('.cov').click(); await H.w(200);
  ok('11/29の週：×のアクションプランを繰り越すと、翌週のアクションプランに継続2週目が入る', (await tags(mobM(pg) ? '#promsec .pr' : '#promsec .pr .pw')).some((x) => x.includes('1日の訪問を計画どおり12件にする') && x.includes('継続2週目')));
  await H.click('.wsw .ib[data-d="1"]');
  const cr = pg.locator('#lastsec .rlist .rr', { hasText: '継続2週目' }).first();
  ok('12/6の週：先週のアクションプランに継続2週目が出る', (await cr.count()) === 1);
  await cr.locator('.rseg button', { hasText: '× できなかった' }).click(); await H.w(200);
  await fill(cr.locator('[data-b$=".why"]'), 'まだ準備が間に合わない');
  await cr.locator('.cov').click(); await H.w(200);
  ok('× が続いて繰り越すと、継続3週目として翌週のアクションプランに入る', (await tags(mobM(pg) ? '#promsec .pr' : '#promsec .pr .pw')).some((x) => x.includes('1日の訪問を計画どおり12件にする') && x.includes('継続3週目')));
  await H.click('.wsw .ib[data-d="1"]');
  const c3 = pg.locator('#lastsec .rlist .rr', { hasText: '継続3週目' }).first();
  ok('12/13の週：先週のアクションプランに継続3週目が出る', (await c3.count()) === 1);
  await c3.locator('.rseg button', { hasText: '○ できた' }).click(); await H.w(200);
  ok('○ できたにすると繰り越しは止まる', !(await tags(mobM(pg) ? '#promsec .pr' : '#promsec .pr .pw')).some((x) => x.includes('1日の訪問を計画どおり12件にする')));
  // 削除：確認してから消し、記録が残る
  const before = await pg.locator('#promsec .pr').count();
  const dname = (await pg.locator('#promsec .pr').first().locator('.pt:not(.pf2)').innerText()).trim();
  await pg.locator('#promsec .pr').first().locator('.pck input').click(); await H.w(200);
  ok('アクションプランにチェックを入れると「選択した1件を削除」「選択を外す」のバーが出る', (await pg.locator('#promsec .selbar [data-a="pDelSel"]').innerText()) === '選択した1件を削除' && (await pg.locator('#promsec .selbar [data-a="pClr"]').innerText()) === '選択を外す');
  await pg.locator('#promsec .selbar [data-a="pDelSel"]').click(); await H.w(200);
  ok('削除は確認の画面を出す（消すアクションプランの文・キャンセル・削除する）', (await pg.locator('.mdl').innerText()).includes('選択したアクションプランを削除しますか') && (await pg.locator('.mdl .mdlist').innerText()).includes(dname) && (await pg.locator('.mdl [data-m="no"]').innerText()) === 'キャンセル' && (await pg.locator('.mdl [data-m="ok"]').innerText()) === '削除する');
  await pg.locator('.mdl [data-m="no"]').click(); await H.w(200);
  ok('「キャンセル」なら消えない', (await pg.locator('#promsec .pr').count()) === before);
  await pg.locator('#promsec .selbar [data-a="pClr"]').click(); await H.w(200);
  ok('「選択を外す」でチェックとバーが消える', (await pg.locator('.selbar').count()) === 0 && (await pg.locator('#promsec .pck input:checked').count()) === 0);
  await pg.locator('#promsec .pr').first().locator('.pck input').click(); await H.w(200);
  await pg.locator('#promsec .selbar [data-a="pDelSel"]').click(); await H.w(200);
  await pg.locator('.mdl [data-m="ok"]').click(); await H.w(300);
  await pg.reload(); await H.w(300);
  ok('「削除する」でアクションプランが消え、再読み込み後も戻らない', (await pg.locator('#promsec .pr').count()) === before - 1 && !(await tags('#promsec .pr .pt:not(.pf2)')).includes(dname));
  ok('削除の記録が残る', await pg.evaluate((n) => { const S = JSON.parse(localStorage.getItem('merveille-weekly-mtg:v2')); return ((S.master.log || {}).t04 || []).some((e) => e.text.includes(`アクションプラン「${n}`) && e.text.includes('」を削除')) && Object.entries(S.wk).some(([k, r]) => k.startsWith('t04') && (r.log || []).some((e) => e.g === 'prom' && e.text.includes('を削除'))); }, dname));
  if (width >= 1280) ok('先週のアクションプランの画面で横スクロールが出ない', !(await pg.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)));
  await H.reset();
  await H.ctx.close();
  // 管理者以外：削除は出さず、持ち越しには「削除は管理者のみ」
  {
    const { ctx, pg: q } = await page(b, { width, user: 'kawamura@example.com', name: '河村', tag: `先週のアクションプラン・河村${width}` });
    const ok2 = okf(`先週のアクションプラン・河村${width}`);
    await q.goto(`${ORIGIN}/index.html`);
    await q.evaluate(() => localStorage.setItem('__fakefs', JSON.stringify({ 'invites/kawamura@example.com': { email: 'kawamura@example.com', name: '河村' } })));
    await q.goto(`${ORIGIN}/index.html#p/t04/now`); await q.reload(); await q.waitForTimeout(1200);
    ok2('管理者以外には削除のチェックも「削除」も出ない', (await q.locator('.delp, .pck, .selbar').count()) === 0 && (await q.locator('#lastsec .rlist .rr').count()) > 0);
    ok2('管理者以外には、繰り越したアクションプランに「削除は管理者のみ」と出る', (await q.locator('#promsec .pr .delno', { hasText: '削除は管理者のみ' }).count()) >= 1);
    await ctx.close();
  }
}

/* 推移：MV日報の過去3か月分が入ったとき（空から始めたデータ、0件の週、空の週、月ごとの目標、予定稼働日数なし） */
/* 実行した日で結果が変わらないよう、月の途中と月の境目の2つの日付に固定して確かめる（試験データの12週が3か月に収まる日付） */
async function trendBack(b, width) { for (const d of ['2026-12-24', '2027-01-02']) await trendBackAt(b, width, d); }
async function trendBackAt(b, width, today) {
  const H = await open(b, width, `推移の過去分${width}・${+today.slice(5, 7)}/${+today.slice(8)}`);
  const { pg, ok } = H, K = 'merveille-weekly-mtg:v2';
  await pg.clock.setFixedTime(new Date(today + 'T10:00:00'));
  await H.reset(); await H.w(900);
  const wk = await pg.evaluate((k) => {
    const s = JSON.parse(localStorage.getItem(k)), DS = window.MV.DataSource, iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const cur = DS.weekStart(DS.realToday()), at = (n) => { const d = new Date(cur + 'T00:00'); d.setDate(d.getDate() - 7 * n); return iso(d); }, mo = (w) => { const d = new Date(w + 'T00:00'); d.setDate(d.getDate() - 1); return iso(d).slice(0, 7); };
    const ws = Array.from({ length: 12 }, (_, i) => at(11 - i)), M = s.master;
    Object.assign(M, { blank: true, since: cur, added: { z1: { id: 'z1', name: '見本 一郎', main: '片桐', dept: '見本課' }, z2: { id: 'z2', name: '見本 次郎', main: '片桐', dept: '見本課' } }, edits: {}, ended: {}, metrics: {}, targets: {}, tgdef: {}, pstd: { def: 0.5, per: {} } });
    // 12週のうち、4週目は0件、6週目は記録なし
    ws.forEach((w, i) => { if (i !== 5) M.metrics['z1|' + w] = { month: mo(w), wins: i === 3 ? 0 : 1 + (i % 3), prod: i === 0 ? 0 : 0.2 + i / 100, cum: 3, worked: 10 }; });
    const ms = [...new Set(ws.map(mo))]; ms.forEach((m, i) => { if (i !== 1) M.targets['z1|' + m] = i ? 12 : 8; });
    s.prom = {}; s.pres = {}; s.com = {}; s.wk = {};
    addEventListener('pagehide', () => localStorage.setItem(k, JSON.stringify(s)));
    return { ws, ms };
  }, K);
  await pg.reload(); await H.w(500); await H.go('#id=z1&tab=trend');
  const read = () => pg.evaluate(() => { const q = (x) => [...document.querySelectorAll(x)]; return { pt: q('svg.lc .pt:not(.pf2)').length, bars: q('svg.bc .bar').map((g) => [g.querySelector('text').textContent, +g.querySelector('rect').getAttribute('height'), +g.querySelector('rect').getAttribute('width')]), pc: q('svg.bc .pc').length, sd: q('svg.lc .sd').length, leg: q('.stdl span').length, moves: (document.querySelector('svg.lc .ln').getAttribute('d').match(/M/g) || []).length, nan: /NaN|Infinity|undefined/.test(document.querySelector('.trend').innerHTML), t: document.querySelector('.trend').innerText, over: ['.lc .xl', '.bc .xl'].some((c) => { const r = q(c).map((e) => e.getBoundingClientRect()); return r.some((x, i) => i && x.left < r[i - 1].right - 0.5); }) }; });
  await H.click('.trend .rseg button', '入社から');
  let x = await read();
  ok(`入社から：始めた週より前の過去分も含めて12週が並ぶ（${x.bars.length}本・点${x.pt}）`, x.bars.length === 12 && x.pt === 11);
  ok('0件の週は「0」と出て棒の高さは0、記録がない週は空のまま', x.bars[3][0] === '0' && x.bars[3][1] === 0 && x.bars[5][0] === '' && x.bars[5][1] === 0 && x.bars.every((v) => v[2] > 0));
  ok('記録がない週で折れ線をつながない', x.moves === 2);
  ok('「続けて上がっています」は、空の週のあとからだけ数える（6週分で5週）', x.t.includes('5週続けて上がっています'));
  // 最後の週の月は、月が変わった直後だけ「終わった月」になる。今月かどうかは今日の日付で決める
  const nowMo = await pg.evaluate(() => window.MV.DataSource.realToday().slice(0, 7)), live = wk.ms[wk.ms.length - 1] >= nowMo, ends = wk.ms.filter((m, i) => i !== 1 && m < nowMo).length; ok(`予定稼働日数が無いときは、終わった月だけ稼働の実績で線を出し、途中の今月には出さない（${x.sd}本。以前の0.50は使わない）`, x.sd === ends && x.leg === ends && x.t.includes(`${+wk.ms[wk.ms.length - 1].slice(5)}月の目標達成基準`) === !live && !x.t.includes('0.50'));
  ok(`週の目安は月ごとの月間目標で引き、目標がない月には引かない（${x.pc}本）`, x.pc === wk.ms.length - 1 && x.t.includes('2件（目標8件）') && x.t.includes('3件（目標12件）'));
  ok('数字の崩れ（NaN など）と日付の重なりがない', !x.nan && !x.over);
  for (const [l, n] of [['8週', 8], ['4週', 4]]) { await H.click('.trend .rseg button', l); x = await read(); ok(`${l}：${n}週が並ぶ`, x.bars.length === n && !x.nan && !x.over && x.pt === (n === 8 ? 7 : 4)); }
  ok('横スクロールなし', await H.noHScroll());
  // 予定稼働日数を入れると、月間目標 ÷ 予定稼働日数 の点線が出る。今週のままだと暦の今月の分になるので、最後の週の月が前の月のときは、前の週を選んで入れる
  await H.go('#targets'); const turned = `${+wk.ms[wk.ms.length - 1].slice(5)}月` !== (await pg.locator('.ph2 h1 span').innerText()); if (turned) { await pg.evaluate((w) => { window.MV.app.state().ui.week = w; }, wk.ws[10]); await H.go('#org'); await H.go('#targets'); }
  const pl = pg.locator('.tr2', { hasText: '見本 一郎' }).locator('.pld'); await pl.fill('20'); await pl.press('Tab'); await H.w(300); if (turned) await pg.evaluate((w) => { window.MV.app.state().ui.week = w; }, wk.ws[11]);
  await H.go('#id=z1&tab=trend'); x = await read();
  ok('予定稼働日数を入れると目標達成基準の点線が出る（12件 ÷ 20日 = 0.60）', x.sd === 1 && x.t.includes('0.60') && !x.t.includes('目標達成基準は未設定'));
  await H.go('#id=z1&tab=past');
  const thu = await pg.evaluate(() => new Date().getDay() >= 4); // 空から始めたデータは端末の日付で動く。木曜（面談日）からは、書いていない今週の1週だけを未記入に数える
  let rowsN = 0; // 1月は新しい年の画面から始まるので、年を順に選んで全部の月を見る。最後に、今週がある月へ戻って未記入を読む
  for (const y of await pg.locator('.mbs select option').allInnerTexts()) { await pg.locator('.mbs select').selectOption(y); await H.w(120); for (const m of (await pg.locator('.mbm button').evaluateAll((a) => a.map((e) => e.dataset.v))).filter((v) => v.startsWith(y))) { await H.click(`.mbm [data-v="${m}"]`); rowsN += await pg.locator('.mbtb tbody tr').count(); } }
  const cw = wk.ws[11].slice(0, 7); await pg.locator('.mbs select').selectOption(cw.slice(0, 4)); await H.w(120); await H.click(`.mbm [data-v="${cw}"]`);
  ok(`月間レビューにも、始めた週より前の取り込んだ週が並び、未記入には数えない（${rowsN}週）`, rowsN >= 10 && (await pg.locator('.mbs').innerText()).includes(`未記入 ${thu ? 1 : 0}週`));
  // 取り込んだ数字が1つも無い人
  await H.go('#id=z2&tab=trend');
  ok('数字が無い人は「日報の数字がまだありません」', (await H.text()).includes('日報の数字がまだありません'));
  await H.ctx.close();
}

/* 推移の生産性：全部の点に値が出て重ならない・計算できる週は補い、できない週は理由を出す。空から始めたあとに試作の人が戻らない */
async function trendLabel(b, width) {
  const mob = width < 821;
  const H = await open(b, width, `生産性の値${width}`), { pg, ok } = H, K = 'merveille-weekly-mtg:v2';
  await H.reset(); await H.w(700);
  const seedWk = await pg.evaluate((k) => {
    const s = JSON.parse(localStorage.getItem(k)), DS = window.MV.DataSource, iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const cur = DS.weekStart(DS.realToday()), ws = Array.from({ length: 12 }, (_, i) => { const d = new Date(cur + 'T00:00'); d.setDate(d.getDate() - 7 * (11 - i)); return iso(d); }), mo = (w) => { const d = new Date(w + 'T00:00'); d.setDate(d.getDate() - 1); return iso(d).slice(0, 7); }, M = s.master;
    const p = (id, name) => ({ id, name, main: '片桐', dept: '見本課' });
    // 削除した人の記録だけが残っている状態（t04 は試作データにもいる番号）
    Object.assign(M, { blank: true, since: cur, added: { z1: p('z1', '見本 一郎'), z2: p('z2', '見本 次郎') }, edits: { t04: { label: 'インハウス（代理店）' } }, ended: {}, targets: { 't04|2026-12': 9 }, tgdef: {}, pstd: { per: { z1: 0.5 } }, mv: {}, metrics: { [`t04|${cur}`]: { wins: 1, prod: 0.3 } } });
    const v = [0.2, 0.31, 0.28, 0.44, 0.6, 0.33, 0.35, 0.4, 0.55, 0.47, 0.42, 0.5];
    ws.forEach((w, i) => { M.metrics['z1|' + w] = { month: mo(w), wins: 1, prod: v[i], cum: 3, worked: 10 }; });
    // 6週目：稼働0日。8週目：獲得0件で生産性だけ空。10週目：累計が空で、日別に獲得が空の稼働日がある
    M.metrics['z1|' + ws[5]] = { month: mo(ws[5]), cum: 0, worked: 0 }; M.metrics['z1|' + ws[7]] = { month: mo(ws[7]), wins: 0, cum: 0, worked: 4 };
    M.metrics['z1|' + ws[9]] = { month: mo(ws[9]), worked: 2 };
    const m9 = mo(ws[9]); M.mv['z1|' + m9] = { at: cur + 'T07:00', asOf: m9 + '-28', days: [[1, 1, 1, 1], [2, 1, 1, null]], sum: {} };
    s.prom = {}; s.pres = {}; s.com = {}; s.wk = { [`t04|${cur}`]: { issue: '残った記録' } }; s.ui.range = 'all';
    addEventListener('pagehide', () => localStorage.setItem(k, JSON.stringify(s)));
    return ws;
  }, K);
  const md = (w) => `${+w.slice(5, 7)}/${+w.slice(8)}`;
  await pg.reload(); await H.w(500); await H.go('#id=z1&tab=trend');
  const read = () => pg.evaluate(() => {
    const q = (x) => [...document.querySelectorAll(x)], box = (e) => { const r = e.getBBox(); return { l: r.x, r: r.x + r.width, t: r.y + 2, b: r.y + r.height - 2 }; }, hit = (a, c) => a.l < c.r && c.l < a.r && a.t < c.b && c.t < a.b;
    const T = q('svg.lc .pt:not(.pf2) text').map((e) => [e.textContent, box(e)]), S = q('svg.lc .sdl').map((e) => [e.textContent, box(e)]), all = T.concat(S), C = q('svg.lc .pt:not(.pf2) circle').map(box);
    return { c: C.length, v: T.map((x) => x[0]), over: all.filter((x, i) => all.some((y, j) => j > i && hit(x[1], y[1]))).map((x) => x[0]), dot: all.filter((x) => C.some((c) => hit(x[1], { l: c.l, r: c.r, t: c.t - 1, b: c.b + 1 }))).map((x) => x[0]), out: all.some((x) => x[1].l < 0 || x[1].r > 1000 || x[1].t < 0), base: S.map((x) => x[0]).join(), na: q('svg.lc .nap').length, why: q('.trend .nwhy').map((e) => e.textContent).join('|') };
  });
  let x = await read();
  ok(`描いた点の全部に値が出る（点${x.c}・値${x.v.length}）`, x.c === 11 && x.v.length === 11 && x.v.every((t) => /^\d\.\d\d$/.test(t)));
  ok(`右端の値が目標達成基準と同じ高さでも、値・目標達成基準の文字・点が重ならない（${x.over.concat(x.dot).join('・') || 'なし'}）`, (mob || x.base.includes('目標達成基準 0.50')) && (await pg.locator('.stdl span').last().innerText()).endsWith('の目標達成基準 0.50') && !x.over.length && !x.dot.length && !x.out && x.v[10] === '0.50');
  ok('稼働があって獲得0件の週は 0.00 と出る', x.v[6] === '0.00');
  ok(`獲得が空の稼働日がある週は、入っている日で計算して週を示す（${x.v[8]}）`, x.v[8] === '0.50' && x.why.includes(`獲得件数が空の稼働日がある週：${md(seedWk[9])}（入っている日の合計で計算）`));
  ok('計算できない週は「未算出」と理由を出す', x.na === 1 && x.why.includes(`未算出の週：${md(seedWk[5])}（稼働が0日）`));
  ok('文章に NaN や undefined が出ない・横スクロールなし', !/NaN|undefined/.test(await H.text()) && await H.noHScroll());
  // 復活防止：削除した人は、記録が残っていても、開き直しても、保存しても出てこない
  const people = () => pg.evaluate((k) => ({ ds: window.MV.DataSource.trainees().map((t) => t.id).sort().join(), add: Object.keys(JSON.parse(localStorage.getItem(k)).master.added).sort().join(), name: document.body.innerText.includes('土屋') }), K);
  const p1 = await people();
  await H.go('#targets'); const pl = pg.locator('.tr2', { hasText: '見本 一郎' }).locator('.pld'); await pl.fill('20'); await pl.press('Tab'); await H.w(700);
  await pg.reload(); await H.w(500); const p2 = await people();
  ok('空から始めた実運用では、消した t04 が開き直し・保存のあとも戻らない', [p1, p2].every((y) => y.ds === 'z1,z2' && y.add === 'z1,z2' && !y.name));
  await H.go('#id=t04&tab=now'); ok('消した人のURLを開いても、その人は出ない', !(await H.text()).includes('土屋') && (await people()).add === 'z1,z2');
  await H.ctx.close();
}

/* 人を削除：複数選んで確認してからまとめて消す。試作データの人も追加した人も、開き直し・保存・同期のあとに戻らない */
async function delPeopleT(b, width) {
  const H = await open(b, width, `人を削除${width}`), { pg, ok } = H, K = 'merveille-weekly-mtg:v2', mobile = width < 500;
  const M = () => pg.evaluate((k) => JSON.parse(localStorage.getItem(k)).master, K), ids = () => pg.evaluate(() => window.MV.DataSource.trainees().map((t) => t.id).sort().join());
  const openDl = async () => { await pg.locator('[data-a="delPpl"]').click(); await H.w(200); }, okB = '#delpplm [data-dla="ok"]';
  await H.reset(); await H.w(400);
  // 試作データの人（t04）を、管理終了にした人（t15）と一緒に消す
  await pg.evaluate((k) => { const s = JSON.parse(localStorage.getItem(k)); s.master.ended.t15 = { reason: 'quit', end: '2026-12-01' }; addEventListener('pagehide', () => localStorage.setItem(k, JSON.stringify(s))); }, K);
  await pg.reload(); await H.w(400);
  const btn = await pg.locator('.addrow .addt').evaluateAll((a) => a.filter((e) => e.getClientRects().length).map((e) => { const r = e.getBoundingClientRect(); return [e.textContent, r.left >= 0 && r.right <= innerWidth && r.width > 0 && e.scrollWidth <= e.clientWidth + 1]; }));
  ok(`「その他」に「人を削除」が出て、はみ出さない（${btn.map((x) => x[0]).join('・')}）`, btn.some((x) => x[0] === '人を削除') && btn.every((x) => x[1]) && await H.noHScroll());
  await openDl();
  const n0 = (await ids()).split(',').length, d = await pg.evaluate(() => { const m = document.querySelector('#delpplm .mdl'), r = m.getBoundingClientRect(); return { n: m.querySelectorAll('[data-dl]').length, btns: m.querySelectorAll('.dll button').length, in: r.left >= 0 && r.right <= innerWidth && m.scrollWidth <= m.clientWidth, h: Math.min(...[...m.querySelectorAll('.dlr')].map((e) => e.getBoundingClientRect().height)), t: m.innerText }; });
  ok(`全員がチェック欄つきで並び、行ごとの削除ボタンは無い（${d.n}名）`, d.n === n0 && d.btns === 0 && d.in && d.h >= 44 && d.t.includes('・管理終了'));
  ok('選ぶまで削除ボタンは押せない', await pg.locator(okB).isDisabled());
  await pg.locator('[data-dl="t04"]').check(); await pg.locator('[data-dl="t15"]').check();
  ok('選んだ人数が出る', (await pg.innerText('#delpplm [role="status"]')) === '2名を選択中');
  await pg.locator(okB).click(); await H.w(150);
  ok('確認に人数と氏名が出る', (await pg.locator('.mdl h2').last().innerText()) === '2名を削除しますか' && (await pg.locator('.mdlist li').allInnerTexts()).join() === '土屋 莉子,' + (await pg.locator('[data-dl="t15"] + b').innerText()));
  await pg.click('[data-m="no"]'); await H.w(150);
  ok('「やめる」では消えず、選んだ状態に戻る', (await ids()).split(',').length === n0 && (await pg.locator('#delpplm [data-dl]:checked').count()) === 2 && !Object.keys((await M()).deleted || {}).length);
  if (process.env.SHOT) await pg.screenshot({ path: `${process.env.SHOT}/dl_${width}.png` });
  await pg.locator(okB).click(); await H.w(150); await pg.click('[data-m="ok"]'); await H.w(400);
  const gone = async () => { const l = (await ids()).split(','); return l.length === n0 - 2 && !l.includes('t04') && !l.includes('t15') && !(await H.has('土屋')); };
  ok('一覧から消え、削除の印が番号ごとに残る', await gone() && Object.keys((await M()).deleted).sort().join() === 't04,t15' && (await pg.locator('.modal').count()) === 0);
  ok('管理終了の人数と一覧からも外れる', (await pg.locator('.side a[href="#ended"] span').textContent()) === '0名'); await H.go('#ended'); ok('管理終了の画面にも出ない', (await pg.locator('.mainc').innerText()).includes('0名') || !(await pg.locator('.mainc [data-tid="t15"]').count()));
  await H.go('#targets'); ok('月間目標と目標達成基準の一覧にも出ない', !(await H.has('土屋')));
  await H.go('#id=t04&tab=now'); ok('URLを直接開いても出ない', await gone() && !!(await pg.locator('.bh h1').count()));
  await pg.reload(); await H.w(500); ok('開き直しても戻らない', await gone());
  // 空になった箱を「箱を整理」で消す
  const boxOf = await pg.evaluate(() => { const s = window.MV.app.state(), used = window.MV.DataSource.trainees().map((t) => t.dept); return s.master.opts.dept.filter((x) => !used.includes(x))[0]; });
  await H.go('#id=t21&tab=info'); await pg.click('.osel [data-a="boxOrg"]'); await H.w(200);
  const del = pg.locator(`#boxorgm [data-bx="del"][data-v="${boxOf}"]`); ok(`削除した人だけがいた箱（${boxOf}）は、箱を整理で削除できる`, !!boxOf && await del.isEnabled());
  await del.click(); await H.w(300); ok('箱が消える', !(await pg.locator(`#boxorgm [data-bx="del"][data-v="${boxOf}"]`).count()) && !(await M()).opts.dept.includes(boxOf)); await pg.keyboard.press('Escape'); await H.w(150);
  // 空から始めた実運用：追加した人として残った t04 だけを消し、ほかの人と blank・since・数値は変えない
  await pg.evaluate((k) => {
    const s = JSON.parse(localStorage.getItem(k)), cur = window.MV.DataSource.weekStart(window.MV.DataSource.realToday()), p = (id, name, dept) => ({ id, name, main: '片桐', dept, label: '' });
    Object.assign(s.master, { blank: true, since: cur, deleted: {}, ended: {}, edits: {}, added: { t04: p('t04', '土屋 莉子', '見本テスト箱'), z1: p('z1', '見本 一郎', '見本課'), z2: p('z2', '見本 次郎', '見本課') }, metrics: { [`z1|${cur}`]: { wins: 2, prod: 0.4 }, [`t04|${cur}`]: { wins: 9, prod: 0.9 } }, targets: {}, mv: {}, mvQueue: [{ tid: 't04', at: 'x' }, { tid: 'z2', at: 'y' }], opts: { dept: ['見本課', '見本テスト箱'], label: [], main: ['片桐'] } });
    addEventListener('pagehide', () => localStorage.setItem(k, JSON.stringify(s)));
  }, K);
  await pg.reload(); await H.w(500); const keep = (m) => JSON.stringify([m.blank, m.since, m.added.z1, m.added.z2, m.metrics, m.targets, m.people]), b0 = keep(await M());
  await openDl(); await pg.locator('[data-dl="t04"]').check(); await pg.locator(okB).click(); await H.w(150); await pg.click('[data-m="ok"]'); await H.w(400);
  const m1 = await M(); ok('実運用でも t04 だけが消え、ほかの人の登録・数値・開始日は変わらない', (await ids()) === 'z1,z2' && keep(m1) === b0 && m1.mvQueue.map((x) => x.tid).join() === 'z2');
  await pg.reload(); await H.w(500); ok('実運用で開き直しても戻らない', (await ids()) === 'z1,z2' && !(await H.has('土屋')));
  if (!mobile) { await pg.click('.side [data-a="boxOrg"]'); await H.w(200); const d2 = pg.locator('#boxorgm [data-bx="del"][data-v="見本テスト箱"]'); ok('テスト用の箱も空になり削除できる', await d2.isEnabled()); await d2.click(); await H.w(300); ok('テスト用の箱が一覧から消える', !(await M()).opts.dept.includes('見本テスト箱') && (await M()).opts.dept.includes('見本課')); await pg.keyboard.press('Escape'); }
  await H.ctx.close();
}
/* 人を削除（共有）：削除前の画面を開いていた人の保存で戻らない。招待メンバーは使えない。初期データに戻すと削除の印も消える */
async function delShared(b) {
  const ok = okf('人を削除・共有'), { ctx, pg: pa } = await page(b, { user: 'akatagiri@mellow-jp.biz', tag: '人を削除・片桐' });
  await pa.goto(`${ORIGIN}/index.html`); await pa.evaluate(() => localStorage.setItem('__fakefs', JSON.stringify({ 'invites/hara@example.com': { email: 'hara@example.com', name: '原' } })));
  await pa.reload(); await pa.waitForTimeout(1200);
  await grpOn(pa);
  const { pg: ph } = await page(b, { ctx, user: 'hara@example.com', tag: '人を削除・原' }); await ph.goto(`${ORIGIN}/index.html`); await ph.waitForTimeout(1200);
  const has = (p) => p.evaluate(() => window.MV.DataSource.trainees().some((t) => t.id === 't04')), mst = async () => JSON.parse((await fsGet(pa))['appState/main'].data).master;
  ok('招待メンバーの画面には「人を削除」が出ない', !(await ph.locator('[data-a="delPpl"]').count()) && (await pa.locator('[data-a="delPpl"]').count()) === 1);
  // 原が書いている途中に、片桐が削除する。原の保存は後から届く
  await ph.fill('#memo textarea', '原の書きかけ');
  await pa.click('[data-a="delPpl"]'); await pa.locator('[data-dl="t04"]').check(); await pa.click('#delpplm [data-dla="ok"]'); await pa.click('.mdl [data-m="ok"]'); await pa.waitForTimeout(1200);
  ok('削除の印が共有データに入る', !!(await mst()).deleted.t04 && !(await has(pa)));
  await ph.click('#memo [data-a="addCom"]'); await ph.waitForTimeout(1400);
  const st = JSON.parse((await fsGet(pa))['appState/main'].data);
  ok('書いている途中だった人が保存しても、削除した人は戻らず、書いた内容も残る', !!st.master.deleted.t04 && Object.values(st.com).some((c) => c.text === '原の書きかけ') && !(await has(pa)) && !(await has(ph)));
  // 以前の画面が、削除の印の無い古い内容で丸ごと上書きした場合
  await ph.evaluate(() => { const f = JSON.parse(localStorage.getItem('__fakefs')), s = JSON.parse(f['appState/main'].data); delete s.master.deleted; s.com.zz = { id: 'zz', tid: 't21', wk: '2026-12-13', text: '古い画面の保存', name: '原', at: '2026-12-18' }; window.__old = JSON.stringify(s); });
  await ph.evaluate(async () => { const f = JSON.parse(localStorage.getItem('__fakefs')); f['appState/main'] = Object.assign({}, f['appState/main'], { data: window.__old }); localStorage.setItem('__fakefs', JSON.stringify(f)); });
  await pa.waitForTimeout(1600); const s2 = JSON.parse((await fsGet(pa))['appState/main'].data);
  ok('古い内容で上書きされても、開いている画面が削除の印を戻し、ほかの変更は残す', !!(s2.master.deleted || {}).t04 && !!s2.com.zz && !(await has(pa)));
  await pa.reload(); await pa.waitForTimeout(1200); ok('同期と開き直しのあとも戻らない', !(await has(pa)));
  await pa.evaluate(() => { location.hash = '#invites'; }); await pa.waitForTimeout(400); await pa.click('#datasec [data-a="reset"]'); await pa.click('.mdl [data-m="ok"]'); await pa.waitForTimeout(1400);
  ok('「初期データに戻す」では、削除の印を持ち越さず、相手の画面もそろう', !Object.keys((await mst()).deleted || {}).length && await has(pa) && await has(ph));
  await ctx.close();
}

/* 画面の整理：上の帯・進捗ガイド・確定などが無いこと、検索と印刷の位置、「記入済」、新人だけのサポートあり、以前の記録の引き継ぎ */
async function tidyUi(b, width) {
  const H = await open(b, width, `画面の整理${width}`), { pg, ok } = H, mobile = width < 500, K = 'merveille-weekly-mtg:v2', W = '2026-12-13'; await H.reset();
  const n = (q) => pg.locator(q).count(), box = (q) => pg.locator(q).first().boundingBox(), get = () => pg.evaluate((k) => JSON.parse(localStorage.getItem(k)), K);
  const put = async (f) => { await H.w(900); await pg.evaluate(([src, k]) => { const s = JSON.parse(localStorage.getItem(k)); new Function('s', src)(s); addEventListener('pagehide', () => localStorage.setItem(k, JSON.stringify(s))); }, [f, K]); await pg.reload(); await H.w(400); };
  // 上部
  await H.go('#p/t24/now');
  ok('2段目の帯（進み具合・前の人へ・次の人へ）が無い', !/人中\d+人目|前の人へ|次の人へ/.test(await H.text()) && (await n('.top, .tnav, .prog, #progtxt, .bars')) === 0);
  const h1 = mobile ? null : await box('.bh h1'), pr = await box(mobile ? '.mper .prb' : '.bh .nml .prb'), bx = await box('.box');
  ok(mobile ? '「月次まとめを印刷」は引き出しの、その人の欄にある' : '「月次まとめを印刷」は氏名と区分の横にあり、すぐ上から箱が始まる', (await n('.prb')) === 1 && (mobile ? pr.height >= 40 : pr.x > h1.x + h1.width - 1) && (mobile || Math.abs(pr.y + pr.height / 2 - h1.y - h1.height / 2) < 8) && (mobile || bx.y < 80));
  if (!mobile) { const s = await box('.srch'), w = await box('.appbar .wsw'), u = await box('.appbar .uchip'); ok(`検索は週切替のすぐ右に左寄せ（すき間 ${Math.round(s.x - w.x - w.width)}px）`, s.x - w.x - w.width >= 0 && s.x - w.x - w.width <= 24 && u.x > s.x + s.width); }
  // 今週の面談
  const gone = async () => (await n('#guide, .gline, #gchk, .wst, .nxb, .qb, #qwarn, #qdone, #fblk, .okd, .lguide, .mbk, .mvtag, .pn5, [data-a="confirm"], [data-a="unconfirm"], [data-a="nx"], [data-a="quiet"], [data-a="unquiet"], [data-a="jump"], [data-a="memoBlk"]')) === 0 && !/入力完了|未完了（|内訳を見る|確定の欄|確定する|確定を取り消す|来週の重点|問題なし|この欄の使い方|この欄のメモを書く|手入力不要|入力 \d\/3/.test(await H.text());
  const bad = []; for (const id of ['t22', 't24', 't04']) for (const t of ['now', 'past']) { await H.go(`#p/${id}/${t}`); if (!(await gone())) bad.push(id + t); }
  ok(`進捗ガイド・重点・問題なし・確定・使い方・メモのリンク・手入力不要が、どの画面にも無い${bad.join()}`, !bad.length);
  await H.go('#p/t22/now');
  const tb = mobile ? await box('.mstep') : await box('.tabs'), mv = await box(mobile ? '.mnk' : '#mvsec h3');
  if (mobile) ok(`番号の帯のすぐ下に見出しと週があり、今月の数字が始まる（${Math.round(mv.y - tb.y - tb.height)}px）`, mv.y - tb.y - tb.height < 90);
  else ok(`タブのすぐ下から「月間・週次の実績」が始まる（${Math.round(mv.y - tb.y - tb.height)}px）`, mv.y - tb.y - tb.height < 40 && (await pg.locator('.now > .nm > *').first().getAttribute('id')) === 'mvsec');
  if (!mobile) ok('最下部は保存日時と、管理者だけの履歴を消すリンクだけ', /^(最後の保存 |.*保存済み$|まだ記入はありません$)/.test((await pg.locator('.now > .nm > #savedat').innerText()).trim()) && (await pg.locator('.now > .nm > *').last().innerText()).trim() === 'この週の壁打ち履歴と編集履歴を消す' && (await n('.foot button')) === 1 && await pg.evaluate(() => document.getElementById('savedat').nextElementSibling.matches('.wkw:last-child')));
  // 記入すると、その場で左のカードと保存日時が変わる
  await put(`delete s.wk['t24|${W}']; Object.keys(s.prom).forEach((k) => { if (s.prom[k].tid === 't24' && s.prom[k].wk === '${W}') delete s.prom[k]; });`); await H.go('#p/t24/now');
  const done = () => (mobile ? pg.locator('.psel option[value="t24"]').textContent().then((x) => x.includes('記入済')) : pg.locator('.pp[data-tid="t24"] .pdue').isVisible());
  const d0 = await done(), s0 = await pg.locator('#savedat').innerText();
  await pg.locator(`[data-b="wk.t24|${W}.pre.gap"]`).click(); await pg.keyboard.type('見本の記入'); await H.blur(); await H.w(400); if (mobile) { await pg.reload(); await H.w(300); }
  ok('まだの人は「記入済」が出ず、書くとその場で出て、保存日時も変わる', !d0 && s0 === 'まだ記入はありません' && (await done()) && (await pg.locator('#savedat').innerText()).startsWith('最後の保存 '));
  if (!mobile) {
    const fit = () => pg.evaluate(() => [...document.querySelectorAll('.plist .pp .pl2')].every((l) => { const r = l.getBoundingClientRect(), k = [...l.children].filter((e) => !e.hidden).map((e) => e.getBoundingClientRect()); return r.height < 24 && k.every((x) => x.right <= r.right + 1 && Math.abs((x.top + x.height / 2) - (k[0].top + k[0].height / 2)) < 3) && [...l.querySelectorAll('.lbl')].every((e) => e.scrollWidth <= e.clientWidth + 1); }));
    ok('カードの2行目は1行に収まる（幅272px）', await fit());
    await pg.locator('.sgrip').focus(); for (let i = 0; i < 8; i++) await pg.keyboard.press('ArrowLeft'); await H.w(150);
    ok('一番狭い232pxでも1行に収まる', (await pg.evaluate(() => Math.round(document.querySelector('.side').getBoundingClientRect().width))) === 232 && await fit());
  }
  // サポートあり：新人の箱か新人区分の人にだけ出す
  const SUP = '.spr, [data-sup]', kpi = () => pg.locator('#mvsec .kpis').first().innerText();
  await put(`s.master.sup = Object.assign({}, s.master.sup, { 't22|2026-12': { wins: 2, by: '原', ts: '2026-12-16T10:00' } });`); await H.go('#p/t22/now');
  const k0 = await kpi(), v0 = await pg.locator('[data-sup="wins"]').inputValue(), dep = (d, l) => put(`s.master.edits.t22 = Object.assign({}, s.master.edits.t22, { dept: '${d}', label: '${l}' });`);
  await dep('一般', 'インハウス（自社）'); const a = await n(SUP), k1 = await kpi(), kept = (await get()).master.sup['t22|2026-12'].wins;
  await dep('', ''); const a0 = await n(SUP); await dep('一般', '新人'); const c = await n(SUP); await dep('新人課', ''); const d = await n(SUP), v1 = await pg.locator('[data-sup="wins"]').inputValue();
  ok('新人の箱か新人区分の人だけ「サポートあり」が出る。一般・未設定では行ごと出ず、ほかの実績は変わらない', a === 0 && a0 === 0 && c === 2 && d === 2 && k1 === k0);
  ok('隠している間も入力済みの値は残り、新人に戻すとそのまま出る', v0 === '2' && kept === 2 && v1 === '2');
  // 以前の確定・問題なし・来週の重点の記録
  await H.reset(); const OLDQ = { name: '原', email: '', ts: '2026-12-16T10:00' };
  await put(`s.wk['t04|${W}'].quiet = ${JSON.stringify(OLDQ)}; s.wk['t24|2026-12-06'] = { done: '2026-12-10', cls: 'normal' }; s.wk['t26|${W}'] = { quiet: ${JSON.stringify(OLDQ)} }; s.master.nx = { t24: ${JSON.stringify(OLDQ)} };`);
  await H.go('#p/t04/now');
  ok('以前「問題なし」で閉じた週も、書いた内容がそのまま出て編集できる', (await n('#anasec .pre .ce[contenteditable]')) === 5 && (await pg.locator(`[data-b="wk.t04|${W}.pre.gap"]`).innerText()).length > 5 && (await n('#promsec')) === 1);
  await pg.locator(`[data-b="wk.t04|${W}.pre.gap"]`).click(); await pg.keyboard.press('Control+End'); await pg.keyboard.type('（追記）'); await H.blur(); await H.w(900);
  await H.go('#p/t24/past'); const m24 = await pg.locator('.mbs').innerText(); await H.go('#p/t26/past'); const z = await pg.locator(`.mbtb tr[data-w="${W}"]`).innerText();
  ok(`記入の無い週は、以前の確定や問題なしの印があっても記入済みに数えない（${m24.replace(/\s+/g, ' ')}）`, !/記入済み 2\/2週/.test(m24) && /未記入 [12]週/.test(m24) && z.includes('未記入') && z.includes('問題なしの記録あり'));
  const s = await get();
  ok('以前の確定・問題なし・来週の重点の記録は、編集しても消えない', s.wk[`t04|${W}`].quiet.name === '原' && s.wk[`t04|${W}`].pre.gap.endsWith('（追記）') && s.wk['t24|2026-12-06'].done === '2026-12-10' && s.master.nx.t24.name === '原');
  ok('横スクロールなし', await H.noHScroll());
  await H.ctx.close();
}

/* 週報の一本線：課題・打ち手・結果。繰り越し・継続週数・結果1行・週の詳細の時系列・研修の日 */
async function weekOver(b, width) {
  const H = await open(b, width, `一本線${width}`), { pg, ok } = H, mobile = width < 500; await H.reset();
  const st = () => pg.evaluate(() => JSON.parse(localStorage.getItem('merveille-weekly-mtg:v2')));
  const shot = (n) => (process.env.SHOT ? pg.screenshot({ path: `${process.env.SHOT}/wo_${n}_${width}.png`, fullPage: true }) : null);
  await H.go('#p/t22/now'); await shot('now');
  const row = pg.locator('#lastsec .rlist .rr').last(), id = await row.getAttribute('data-pid');
  await row.locator('.rseg button', { hasText: '× できなかった' }).click(); await H.w(250);
  const R = pg.locator(`#lastsec .rr[data-pid="${id}"]`), src = (await st()).prom[id], n0 = await pg.locator('#promsec .pr').count();
  const keys = () => R.locator('.rmore [data-b]').evaluateAll((a) => a.map((e) => `${e.dataset.b.split('.').pop()}/${e.dataset.ph}`).join());
  ok('×にすると、書く欄は「できなかった理由（事実1行）」だけで、そこに入る。繰り越すボタンは残る', (await keys()) === 'why/どこまでできたか（回数・件数）と、止まった場面・原因を事実で書く' && (await R.locator('.rmore').innerText()).includes('できなかった理由（事実1行）') && !/動かした結果|翌週のアクション/.test(await R.locator('.rmore').innerText()) && await pg.evaluate(() => /\.why$/.test(document.activeElement.dataset.b || '')) && (await R.locator('.cov').count()) === 1);
  await H.typeCe(R.locator('[data-b$=".why"]'), '質問は4件で使えたが、値段の話で止まった'); await H.blur(); await H.w(300);
  ok('理由を書くと、その場で保存される', (await st()).pres[id].why === '質問は4件で使えたが、値段の話で止まった');
  if (process.env.SHOT) await pg.locator('#lastsec').screenshot({ path: `${process.env.SHOT}/wo_x_${width}.png` });
  await R.locator('.cov').click(); await H.w(300);
  const cp = Object.values((await st()).prom).filter((p) => p.carry === id);
  ok('「翌週のアクションプランへ繰り越す」で、文・担当・完了条件・判断基準がそのまま入り、継続回数を持つ', cp.length === 1 && cp[0].what === src.what && cp[0].who === src.who && (cp[0].cond || '') === (src.cond || '') && (cp[0].crit || '') === (src.crit || '') && cp[0].cn === 2 && cp[0].wk === '2026-12-13' && (await pg.locator('#promsec .pr').count()) === n0 + 1);
  await pg.reload(); await H.w(300); await H.go('#p/t22/now');
  ok('開き直しても「繰り越し済み」のままで、二重に入れるボタンは出ない', (await R.locator('.cdone').innerText()) === '繰り越し済み' && (await R.locator('.cov').count()) === 0);
  await pg.click('#promsec [data-a="addProm"]'); await H.w(200); await pg.keyboard.type('並べて足す新しいアクションプラン'); await H.blur();
  ok('繰り越したアクションプランと並べて、新しいアクションプランも入る', (await pg.locator('#promsec .pr').count()) === n0 + 2 && (await pg.locator('#promsec .pr .tag.carry', { hasText: '継続2週目' }).count()) >= 1);
  await shot('carry');
  // ○ に変えると、手を入れていない繰り越しは外れ、結果の1行は残る
  await R.locator('.rw').click(); await R.locator('.rseg button', { hasText: '○ できた' }).click(); await H.w(300);
ok('○に変えると、書く欄は「動かした結果（事実1行）」だけになる。理由は消さずに残し、繰り越しは外れる', (await keys()) === 'note/実施した回数・件数と、変わった数字や場面を事実で書く' && (await R.locator('.rmore').innerText()).includes('動かした結果（事実1行）') && (await st()).pres[id].why.includes('値段の話で止まった') && (await pg.locator('#promsec .pr').count()) === n0 + 1 && (await R.locator('.cov, .cdone').count()) === 0);
  // 以前の記録：×に残る「動かした結果」と「翌週のアクション」は、読むだけで出し、消さない
  await pg.evaluate((x) => { const k = 'merveille-weekly-mtg:v2', s = JSON.parse(localStorage.getItem(k)); s.pres[x] = { v: 'no', note: '以前の結果', why: '以前の理由', next: '以前の翌週のアクション' }; localStorage.setItem(k, JSON.stringify(s)); }, id); await pg.reload(); await H.w(300); await H.go('#p/t22/now');
  ok('以前の結果と翌週のアクションは読むだけで残り、書く欄は1つのまま', (await keys()).startsWith('why/') && (await keys()).split(',').length === 1 && (await R.locator('.dl.old').allInnerTexts()).join('|').includes('以前の結果') && (await R.locator('.dl.old').allInnerTexts()).join('|').includes('以前の翌週のアクション'));
  await H.typeCe(R.locator('[data-b$=".why"]'), 'に追記'); await H.blur(); await H.w(400); const pz = (await st()).pres[id];
  ok('理由を書き直しても、以前の値は保存に残る', pz.why === '以前の理由に追記' && pz.note === '以前の結果' && pz.next === '以前の翌週のアクション');
  ok('今週の面談で横スクロールが出ない', await H.noHScroll());
  // 日別明細：稼働・研修・休み
  await pg.evaluate(() => { const S = JSON.parse(localStorage.getItem('merveille-weekly-mtg:v2')), k = 't22|2026-12'; S.master.mv = S.master.mv || {}; const z = [0, 0, 0, 0, 0, 0, 0, 0, 0]; S.master.mv[k] = { asOf: '2026-12-18', src: 'nippo', sum: { visit: 20, meet: 10, face: 5, nego: 3, wins: 2, app: 0, work: 2, plan: 18, req: null }, days: [[14, 1, 10, 5, 3, 2, 1], [15, '研修', 0, 0, 0, 0, 0], [16, 0, 0, 0, 0, 0, 0], [17, 1, 10, 5, 2, 1, 1]] }; localStorage.setItem('merveille-weekly-mtg:v2', JSON.stringify(S)); });
  await pg.reload(); await H.w(300); await H.go('#p/t22/now');
  const tab = pg.locator('#mvsec [role="tab"]', { hasText: '日別' }); if (await tab.count()) { await tab.first().click(); await H.w(300); }
  const d = await pg.evaluate(() => { const a = [...document.querySelectorAll('#mvsec table.day .att')]; return { t: a.map((e) => e.textContent).join(), c: new Set(a.map((e) => getComputedStyle(e).backgroundColor)).size, days: window.MvNippo ? 1 : 0 }; });
  ok(`日別明細に稼働・研修・休みが別々の色で出る（${d.t}）`, /稼働/.test(d.t) && /研修/.test(d.t) && /休み/.test(d.t) && d.c === 3);
  if (process.env.SHOT) await pg.locator('#mvsec').screenshot({ path: `${process.env.SHOT}/wo_day_${width}.png` });
  await H.ctx.close();
}

/* AI壁打ちの履歴（保存・再読み込み・別の人の画面）と、管理者だけの見比べ */
async function aiLogs(b, width) {
  const tag = `壁打ちの履歴${width}`, ok = okf(tag), mobile = width < 500, W = '2026-12-13', K = `t22|${W}`;
  const { ctx, pg: pa } = await page(b, { width, user: 'akatagiri@mellow-jp.biz', name: '片桐', tag: `${tag}・片桐` });
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type', 'access-control-allow-methods': 'POST' };
  let n = 0, fail = false, gate = null;
  await ctx.route('https://merveille-weekly-mtg-ai.onrender.com/**', async (r) => {
    if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: cors });
    if (gate) await gate.p; if (fail) return r.abort(); n++;
    const id = JSON.parse(r.request().postData()).memberId;
    return r.fulfill({ status: 200, headers: cors, contentType: 'application/json', body: JSON.stringify({ review: [`${id}の事実${n}`, '<img src=x onerror=alert(1)>'], points: [`あいまい${n}`], questions: [`問い${n}`], plans: [`候補${n}`] }) });
  });
  await pa.goto(`${ORIGIN}/index.html`); await pa.evaluate(() => localStorage.setItem('__fakefs', JSON.stringify({ 'invites/hara@example.com': { email: 'hara@example.com', name: '原' } }))); await pa.reload(); await pa.waitForTimeout(1200);
  const go = async (p) => { await p.evaluate(() => { location.hash = '#p/t22/now'; }); await p.waitForTimeout(300); };
  const saved = async (p) => { await p.waitForTimeout(1100); return JSON.parse((await fsGet(p))['appState/main'].data); };
  const type = async (p, f, v) => { await p.locator(`[data-b="wk.${K}.pre.${f}"]`).click(); await p.keyboard.press('Control+A'); await p.keyboard.press('Delete'); if (v) await p.keyboard.type(v); await p.evaluate(() => document.activeElement.blur()); await p.waitForTimeout(300); };
  const run = async (p, k) => { await p.click('#aibtn'); await p.waitForFunction((x) => document.querySelector('#aibox').innerText.includes(`問い${x}`) && !document.querySelector('.aiw'), k); };
  await go(pa); await type(pa, 'gap', '商談で止まる'); await type(pa, 'plan', '質問を3つ聞く'); await type(pa, 'evid', '');
  ok('まだ壁打ちしていなければ、履歴も見比べも出ない', (await pa.locator('.aif, .aic').count()) === 0);
  // 保存した2つの場所を、記録IDの順に読む
  const logs = async (p, c) => { await p.waitForTimeout(150); return Object.entries(await fsGet(p)).filter(([k]) => k.startsWith(c + '/')).sort(([a], [z]) => (a < z ? -1 : 1)).map(([k, v]) => ({ ...v, id: k.split('/')[1] })); }, L = 'aiCoachLogs', F = 'aiBeforeLogs';
  await run(pa, 1); const s1 = await saved(pa), l1 = await logs(pa, L), f1 = await logs(pa, F), r1 = JSON.parse(l1[0].res), b1 = JSON.parse(f1[0].before), nm = await pa.evaluate(() => window.MV.DataSource.trainee('t22').name);
  const COM = ['at', 'by', 'byEmail', 'createdAt', 'gen', 'id', 'kind', 'traineeId', 'week'];
  ok('1回を1つの記録として、返答と直前の入力を別の場所に、同じ記録IDで残す', l1.length === 1 && f1.length === 1 && l1[0].id === f1[0].id && Object.keys(l1[0]).sort().join() === [...COM, 'res'].sort().join() && Object.keys(f1[0]).sort().join() === [...COM, 'before'].sort().join() && l1[0].traineeId === 't22' && l1[0].week === W && l1[0].kind === 'coach' && l1[0].by === '片桐' && r1.questions[0] === '問い1');
  ok('直前の入力は、押したときの6項目', b1.issue === '商談で止まる' && b1.plan === '質問を3つ聞く' && b1.evidence === '' && Object.keys(b1).sort().join() === 'cause,evidence,goal,issue,plan,promises' && b1.promises.length >= 1);
  ok('共有データ（appState/main）には、返答も直前の入力も入れない', !/aiLogs|問い1|"before"/.test(JSON.stringify(s1)));
  ok('返答は仮IDを氏名に戻して残す', r1.review[0] === `${nm}の事実1`);
  await pa.reload(); await pa.waitForTimeout(1200); await go(pa);
  const head = (p) => p.locator('.aih').innerText();
  ok(`読み込み直しても、最新の返答と日時・実行した人が出る（${(await head(pa)).replace(/\s+/g, ' ')}）`, (await pa.locator('.aic').first().innerText()).includes('問い1') && /第1回（最新）\s*\d{1,2}\/\d{1,2}\([日月火水木金土]\) \d{2}:\d{2}　片桐/.test(await head(pa)) && (await pa.locator('.aic img').count()) === 0);
  // 招待メンバーの画面（t22 のグループのリーダー）
  await grpOn(pa);
  const { pg: ph } = await page(b, { ctx, width, user: 'hara@example.com', name: '原', tag: `${tag}・原` }); await ph.goto(`${ORIGIN}/index.html`); await ph.waitForTimeout(1200); await go(ph);
  ok('別の人の画面でも、最新の返答が見られる', (await ph.locator('.aic').first().innerText()).includes('問い1'));
  ok('招待メンバーには、管理者用の見比べを出さない', !(await ph.locator('#aisec').innerHTML()).includes('管理者用') && (await ph.locator('.aia, #aicmp').count()) === 0 && (await pa.locator('.aia').count()) === 1);
  ok('招待メンバーの画面には、直前の入力そのものが届かない', !(await ph.locator('#aibox').innerHTML()).includes('質問を3つ聞く'));
  // 見比べ
  await pa.locator('.aia > summary').click(); await pa.waitForTimeout(200);
  ok('書き直す前は「変わった項目はありません」', (await pa.locator('.aicr > summary b').innerText()) === '変わった項目はありません' && (await pa.locator('.aid').count()) === 6 && (await pa.locator('.aid.ch').count()) === 0);
  await type(pa, 'gap', '商談の最初で止まる'); await type(pa, 'evid', '録音2件'); await type(pa, 'plan', '');
  const cmp = await pa.evaluate(() => Object.fromEntries([...document.querySelectorAll('.aid')].map((e) => [e.querySelector('h5').firstChild.textContent, [e.querySelector('em').textContent, ...[...e.querySelectorAll('p')].map((p) => p.lastChild ? p.textContent.replace(p.querySelector('small').textContent, '') : ''), (e.querySelector('ins') || {}).textContent || '']])));
  ok(`壁打ち前と今の入力を項目ごとに並べ、変わったところに印を付ける（${JSON.stringify(cmp['課題と事実'])}）`, cmp['課題と事実'].join('/') === '変更あり/商談で止まる/商談の最初で止まる/の最初' && cmp['根拠'].join('/') === '追加/-/録音2件/録音2件' && cmp['解決策'].join('/') === '削除/質問を3つ聞く/-/' && cmp['本当の原因'][0] === '変更なし' && (await pa.locator('.aicr > summary b').innerText()) === '変わった項目 3件：課題と事実・根拠・解決策');
  if (process.env.SHOT) await pa.locator('#aisec').screenshot({ path: `${process.env.SHOT}/al1_${width}.png` });
  // 2回目：招待メンバーが実行
  await type(pa, 'plan', '最初の質問を決める'); await pa.waitForTimeout(1100);
  await run(ph, 2); await ph.waitForTimeout(1200);
  const l2 = await logs(pa, L), f2 = (await logs(pa, F)).map((x) => JSON.parse(x.before));
  ok('2回目は新しい記録として足し、1回目と、それぞれの直前の入力を残す', l2.length === 2 && l2[1].by === '原' && l2[1].byEmail === 'hara@example.com' && f2[0].plan === '質問を3つ聞く' && f2[1].plan === '最初の質問を決める');
  ok('招待メンバーの画面でも、過去の履歴が見られる', (await ph.locator('.aif > summary').allInnerTexts()).join() === '過去の壁打ち履歴（全2回）');
  await pa.locator('.aif:not(.aia) > summary').click(); await pa.locator('.aipr > summary').click(); await pa.waitForTimeout(200);
  ok('管理者の画面にも届き、最新は2回目、履歴を開くと1回目が読める', (await head(pa)).startsWith('第2回（最新）') && (await pa.locator('.aipr').innerText()).includes('問い1') && (await pa.locator('.aicr').count()) === 2 && (await pa.locator('.aicr > summary').first().innerText()).startsWith('第2回（最新）'));
  const vis = await pa.evaluate(() => ({ t: document.querySelector('#aisec').textContent, hs: document.documentElement.scrollWidth > innerWidth + 1 }));
  ok('履歴と見比べに禁止記号と所要時間の表現がなく、横スクロールも出ない', !/[★→■▶※⇒●◆＋]|\d+\s*(秒|分|時間)/.test(vis.t) && !vis.hs);
  if (process.env.SHOT) await pa.locator('#aisec').screenshot({ path: `${process.env.SHOT}/al2_${width}.png` });
  fail = true; await pa.click('#aibtn'); await pa.waitForSelector('.aie'); fail = false;
  ok('失敗したときは記録を増やさず、前の返答を残す', (await logs(pa, L)).length === 2 && (await pa.locator('.aic').first().innerText()).includes('問い2'));
  // ルールが未反映のとき：返答は見せたまま、保存できていないことと直し方を出し、反映後にやり直せる
  await pa.evaluate(() => localStorage.setItem('__noAiRules', '1')); await run(pa, 3); await pa.waitForSelector('.aiu');
  const wt = await pa.locator('.aiu').innerText();
  ok('ルール未反映でも返答は出て、履歴に保存できていないことと直し方を管理者に出す', wt.includes('保存ルールが未反映のため、履歴に保存できていません') && wt.includes('最新の firestore.rules を公開してください') && wt.includes('1回分は消えます') && (await head(pa)).startsWith('第3回（最新）') && (await logs(pa, L)).length === 2 && (await logs(pa, F)).length === 2);
  if (process.env.SHOT) await pa.locator('#aisec').screenshot({ path: `${process.env.SHOT}/al3_${width}.png` });
  await ph.reload(); await ph.waitForTimeout(1200); await go(ph);
  ok('招待メンバーには、読み込めないことと、管理者への連絡を出す。壁打ちは押せる', (await ph.locator('.aie').innerText()) === 'AI壁打ちの保存ルールが未反映のため、これまでの履歴を読み込めません。管理者に連絡してください。' && await ph.locator('#aibtn').isEnabled() && (await ph.locator('.aic').count()) === 0);
  await pa.evaluate(() => localStorage.removeItem('__noAiRules')); await pa.click('[data-a="aiSave"]'); await pa.waitForFunction(() => !document.querySelector('.aiu'));
  ok('「もう一度保存する」で、反映後に保存できる', (await logs(pa, L)).length === 3 && JSON.parse((await logs(pa, F))[2].before).plan === '最初の質問を決める' && (await head(pa)).startsWith('第3回（最新）'));
  // 何回重ねても消えない
  await pa.evaluate(([w]) => { const f = JSON.parse(localStorage.getItem('__fakefs')), k = Object.keys(f).find((x) => x.startsWith('aiCoachLogs/')), i0 = k.split('/')[1]; for (let i = 0; i < 300; i++) { const id = 'a00' + String(i).padStart(12, '0'); f['aiCoachLogs/' + id] = { ...f[k], by: 'n' + i }; f['aiBeforeLogs/' + id] = { ...f['aiBeforeLogs/' + i0], by: 'n' + i }; } f['aiCoachLogs/abad00000001'] = { ...f[k], res: '{' }; f['aiCoachLogs/aold00000001'] = { ...f[k], gen: 'old' }; localStorage.setItem('__fakefs', JSON.stringify(f)); }, [W]);
  await pa.reload(); await pa.waitForTimeout(1200); await go(pa);
  ok('300回分を足しても1回も消えず、全部を振り返れる。形の崩れた記録と、戻す前の記録は出さない', (await head(pa)).startsWith('第303回（最新）') && (await pa.locator('.aipr').count()) === 302 && (await pa.locator('.aicr').count()) === 303 && (await logs(pa, L)).length === 305);
  if (!mobile) {
    let g; gate = { p: new Promise((x) => { g = x; }) }; await pa.click('#aibtn'); await pa.waitForTimeout(200);
    await pa.evaluate(() => { location.hash = '#invites'; }); await pa.waitForTimeout(300); await pa.click('[data-a="reset"]'); await pa.locator('.modal .btn.danger, .modal [data-m="ok"]').first().click(); await pa.waitForTimeout(1500); g(); gate = null; await pa.waitForTimeout(400); await go(pa);
    ok('初期データに戻すと壁打ちの記録も消え、待っていた返答も残さない', (await logs(pa, L)).length === 0 && (await logs(pa, F)).length === 0 && (await pa.locator('.aic, .aif, .aiw').count()) === 0 && await pa.locator('#aibtn').isEnabled());
  }
  // ローカル確認モードでも、2つの場所に分けて全件を残す
  const H = await open(b, width, `${tag}・ローカル`); await H.pg.route('https://merveille-weekly-mtg-ai.onrender.com/**', (q) => q.fulfill({ status: q.request().method() === 'OPTIONS' ? 204 : 200, headers: cors, contentType: 'application/json', body: JSON.stringify({ review: ['事実'], points: ['点'], questions: [`問い${++n}`], plans: ['案'] }) }));
  await H.go('#p/t22/now'); const n0 = n; for (let i = 0; i < 3; i++) { await H.pg.click('#aibtn'); await H.pg.waitForFunction((k) => (document.querySelector('.aih') || {}).innerText?.startsWith(`第${k}回`), i + 1); }
  await H.pg.reload(); await H.w(400); const lc = await H.pg.evaluate(() => JSON.parse(localStorage.getItem('merveille-weekly-mtg:ai-logs')));
  ok('ローカル確認モードでも、2つの場所に分けて全件を残し、開き直しても出る', n >= n0 + 3 && Object.keys(lc.aiCoachLogs).length === 3 && Object.keys(lc.aiCoachLogs).join() === Object.keys(lc.aiBeforeLogs).join() && (await H.pg.locator('.aih').innerText()).startsWith('第3回（最新）') && (await H.pg.locator('.aicr').count()) === 3 && !(await H.pg.evaluate(() => localStorage.getItem('merveille-weekly-mtg:v2') || '')).includes('問い'));
  await H.ctx.close();
  await ctx.close();
}

/* 翌週のアクションプラン：1件＝1行の入力枠、追加と空の行の後始末、AIとの壁打ちと履歴 */
async function planLine(b, width) {
  const tag = `1行のプラン${width}`, ok = okf(tag), mobile = width < 500, W = '2026-12-13', K = `t22|${W}`;
  const { ctx, pg } = await page(b, { width, user: 'akatagiri@mellow-jp.biz', name: '片桐', tag }), reqs = [];
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type', 'access-control-allow-methods': 'POST' };
  let bad = false;
  await ctx.route('https://merveille-weekly-mtg-ai.onrender.com/**', async (r) => {
    if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: cors });
    const q = JSON.parse(r.request().postData()); reqs.push(q); const n = reqs.length;
    return r.fulfill({ status: 200, headers: cors, contentType: 'application/json', body: JSON.stringify(bad ? { points: ['点だけ'] } : { review: q.input.issue ? [`${q.memberId}は商談で止まっている${n}`] : [], questions: ['何件できたら○ですか'], ...(q.input.promises.length ? { points: [`「意識する」は判定できない${n}`], plans: [`${q.memberId}が質問を3つ聞き、5件中3件でメモが残れば○`, '<b>候補</b>'] } : { points: [], plans: [] }) }) });
  });
  const seed = async (f) => { await pg.evaluate(([src]) => { const x = JSON.parse(localStorage.getItem('__fakefs')), d = JSON.parse(x['appState/main'].data); (new Function('s', src))(d); x['appState/main'].data = JSON.stringify(d); localStorage.setItem('__fakefs', JSON.stringify(x)); }, [f]); await pg.reload(); await pg.waitForTimeout(1200); };
  const go = async (p, id = 't22') => { await p.evaluate((h) => { location.hash = h; }, `#p/${id}/now`); await p.waitForTimeout(300); };
  const saved = async () => { await pg.waitForTimeout(1100); return JSON.parse((await fsGet(pg))['appState/main'].data); };
  const recs = async (c) => { await pg.waitForTimeout(150); return Object.entries(await fsGet(pg)).filter(([k]) => k.startsWith(c + '/')).sort(([a], [z]) => (a < z ? -1 : 1)).map(([, v]) => v); };
  const mine = (s) => Object.values(s.prom).filter((p) => p.tid === 't22' && p.wk === W), rows = pg.locator('#promsec .pr'), blur = async () => { await pg.evaluate(() => document.activeElement.blur()); await pg.waitForTimeout(250); };
  await pg.goto(`${ORIGIN}/index.html`); await pg.evaluate(() => localStorage.setItem('__fakefs', JSON.stringify({ 'invites/hara@example.com': { email: 'hara@example.com', name: '原' } }))); await pg.reload(); await pg.waitForTimeout(1200); await go(pg); await saved();
  await seed("Object.values(s.prom).filter((p) => p.tid === 't22' && p.wk === '2026-12-13').forEach((p) => { delete s.prom[p.id]; delete s.pres[p.id]; }); s.wk['t22|2026-12-13'].pre = {}; s.wk['t22|2026-12-13'].issue = '';"); await go(pg);
  // 1) 幅と1行目
  await mView(pg, '3'); const g = await pg.evaluate(() => { const mm = innerWidth <= 820, q = (x) => document.querySelector(x).getBoundingClientRect(), p = q('#promsec .pt:not(.pf2)'), c = mm ? { right: 0 } : q('#promsec .pck'), l = q('#promsec .pl'); return { gap: Math.round(l.right - p.right), lead: Math.round(p.left - c.right), w: Math.round(p.width), all: Math.round(l.width), h: Math.round(p.height) }; });
  ok(`空の人にも1行目があり、チェックのすぐ右から右端まで広がる（枠${g.w}／全体${g.all}）`, (await rows.count()) === 1 && g.gap <= 1 && (mobile || g.lead <= 12) && g.w >= g.all - 40 && g.h >= 40);
  if (process.env.SHOT) await pg.locator('#promsec').screenshot({ path: `${process.env.SHOT}/pl0_${width}.png` });
  const fill = async (f, v) => { await pg.locator(`[data-b="wk.${K}.pre.${f}"]`).click(); await pg.keyboard.press('Control+A'); await pg.keyboard.press('Delete'); if (v) await pg.keyboard.type(v); }, A = pg.locator('#aibtn');
  const heads = async (p = pg) => (await p.locator('#aibox .aic').first().locator('h4').allInnerTexts()).map((x) => x.replace(/^\d\s*/, '')).join();
  ok('どちらも空のうちはAIのボタンを押せず、理由を出す。空の行は選べない', await A.isDisabled() && (await pg.locator('#aihint').innerText()) === '課題・解決策、または翌週アクションプランを書くと押せます' && (mobile ? (await rows.locator('.pck').count()) === 0 : await rows.locator('.pck input').isDisabled()));
  ok('AIと壁打ちする場所は、翌週のアクションプランのすぐ下の1か所だけ', await pg.evaluate(() => document.querySelectorAll('[data-a="aiAsk"]').length === 1 && (innerWidth <= 820 ? document.querySelector('#aisec').closest('.mp').contains(document.querySelector('#promsec')) : document.querySelector('#aisec').previousElementSibling.id === 'promsec') && !document.querySelector('#promsec #aibox, #anasec #aibox')) && (await pg.locator('#aisec h3').innerText()) === 'AIと壁打ちする' && (await pg.locator('#aisec .sh .mut').innerText()) === '課題・解決策と翌週アクションプランをまとめてAIと壁打ちできます（登録済みの氏名は仮IDに置き換えて送信）' && (await A.innerText()) === 'AIと壁打ちする');
  // 課題だけの段階
  await fill('gap', '商談で止まる'); const on1 = await A.isEnabled(); await blur(); await A.click(); await pg.waitForSelector('#aibox .aic');
  ok('課題だけでも押せて、「深掘り・抜け漏れ」と「次のアクションを決めるための問いかけ」の2つを出す', on1 && reqs[0].input.promises.length === 0 && (await heads()) === '課題・解決策の深掘り・抜け漏れ,次のアクションを決めるための問いかけ');
  if (process.env.SHOT) await pg.locator('#aisec').screenshot({ path: `${process.env.SHOT}/un0_${width}.png` });
  await fill('gap', ''); await blur(); ok('消すと、その場で押せなくなる', await A.isDisabled());
  await pg.locator('#promsec .pt:not(.pf2)').click(); await blur();
  ok('1行目に入って何も書かずに離れても、行は残り、記録は増えない', (await rows.count()) === 1 && mine(await saved()).length === 0);
  await pg.locator('#promsec .pt:not(.pf2)').click();
  ok('1行目を押すと、そのまま書ける', await pg.evaluate(() => document.activeElement.matches('#promsec .pt:not(.pf2)')));
  await pg.keyboard.type('質問を意識する'); ok('アクションプランだけでも、その場でAIのボタンが押せる', await A.isEnabled());
  // 書いている途中で、そのまま追加を押す
  await pg.click('#promsec [data-a="addProm"]'); await pg.waitForTimeout(250);
  ok('書いた行はそのまま残り、「追加」で2行目が増えて、そこに入る', (await rows.count()) === 2 && (await rows.first().locator('.pt:not(.pf2)').innerText()) === '質問を意識する' && await pg.evaluate(() => document.activeElement === document.querySelectorAll('#promsec .pt:not(.pf2)')[1]));
  await pg.click('#promsec [data-a="addProm"]'); await pg.waitForTimeout(250);
  ok('空の行がある間に「追加」を押しても、空の行は増えない', (await rows.count()) === 2);
  await pg.keyboard.type('訪問を1日12件'); await blur(); const s1 = mine(await saved());
  ok('2件が保存され、1件＝1行の文だけを持つ（担当・期限・完了条件は空）', s1.map((p) => p.what).join() === '質問を意識する,訪問を1日12件' && s1.every((p) => !p.who && !p.due && !p.cond && !p.fresh));
  await rows.nth(1).locator('.pck input').click(); await pg.waitForTimeout(200); await pg.click('#promsec [data-a="pDelSel"]'); await pg.waitForTimeout(200); await pg.click('.modal [data-m="ok"]'); await pg.waitForTimeout(300);
  ok('チェックと一括削除は今までどおり使える', (await rows.count()) === 1);
  // 2) AIとの壁打ち
  await fill('gap', '商談で止まる'); await blur(); await A.click(); await pg.waitForFunction(() => document.querySelector('.aih')?.innerText.startsWith('第2回')); const q = reqs[1], nm = await pg.evaluate(() => window.MV.DataSource.trainee('t22').name);
  ok('課題とアクションプランを1回でまとめて送り、氏名は送らない', q.input.issue === '商談で止まる' && JSON.stringify(q.input.promises) === '[{"what":"質問を意識する"}]' && !('mode' in q) && !JSON.stringify(q).includes(nm.split(' ')[0]));
  ok('課題とのつながり・あいまいな点・問いかけ・書き直し案の4つで出し、仮IDは氏名に戻し、HTMLは文字のまま出す', (await heads()) === '課題・解決策とのつながり・抜け漏れ,あいまいな点・抜けている点,リーダーへの問いかけ,アクションプランの書き直し案（このまま使える1行）' && (await pg.locator('#aibox .aic ol li').first().innerText()) === `${nm}が質問を3つ聞き、5件中3件でメモが残れば○` && (await pg.locator('#aibox .aic ol li b').count()) === 0);
  ok('入力欄は書き換えない', (await rows.first().locator('.pt:not(.pf2)').innerText()) === '質問を意識する');
  await rows.first().locator('.pt:not(.pf2)').click(); await pg.keyboard.press('Control+A'); await pg.keyboard.type('質問を3つ聞き、5件中3件でメモが残れば○'); await blur();
  await pg.locator('.aif.aia > summary').click(); await pg.waitForTimeout(200);
  const cr = pg.locator('#aicmp .aicr').first();
  ok('管理者は、壁打ち前の課題とアクションプランを、今の入力と1か所で見比べられる', (await cr.locator('.aid').count()) === 6 && (await cr.locator('summary b').innerText()) === '変わった項目 1件：翌週のアクションプラン' && (await cr.locator('.aid').first().innerText()).includes('商談で止まる') && (await cr.locator('.aid').last().locator('p').first().innerText()).includes('質問を意識する') && (await cr.locator('.aid').last().locator('p').last().innerText()).includes('5件中3件'));
  await A.click(); await pg.waitForFunction(() => document.querySelector('#aibox').innerText.includes('過去の壁打ち履歴（全3回）')); const c2 = await recs('aiCoachLogs'), f2 = (await recs('aiBeforeLogs')).map((x) => JSON.parse(x.before));
  ok('1回ごとに、課題・解決策とアクションプランの両方を1つの記録に残し、共有データには入れない', c2.length === 3 && c2.every((x) => x.kind === 'coach' && x.by === '片桐') && f2.every((x) => Object.keys(x).join() === 'issue,cause,evidence,plan,goal,promises') && f2[0].promises.length === 0 && f2[1].issue === '商談で止まる' && f2[1].promises[0].what === '質問を意識する' && f2[2].promises[0].what.startsWith('質問を3つ') && !/planLogs|aiLogs/.test(JSON.stringify(await saved())));
  if (process.env.SHOT) await pg.locator('#aisec').screenshot({ path: `${process.env.SHOT}/pl1_${width}.png` });
  const { pg: ph } = await page(b, { ctx, width, user: 'hara@example.com', name: '原', tag: `${tag}・原` }); await ph.goto(`${ORIGIN}/index.html`); await ph.waitForTimeout(1200); await go(ph);
  ok('招待メンバーにも結果と履歴は見えるが、見比べは出ない', (await ph.locator('#aibox .aih').innerText()).startsWith('第3回（最新）') && (await ph.locator('#aibox .aif').count()) === 1 && (await ph.locator('.aia, #aicmp').count()) === 0);
  await ph.close(); await pg.reload(); await pg.waitForTimeout(1200); await go(pg);
  const fit = await pg.evaluate(() => { const e = document.getElementById('aibtn'), r = e.getBoundingClientRect(), p = e.closest('section').getBoundingClientRect(); return { t: e.textContent, ok: e.scrollWidth <= e.clientWidth + 1 && r.left >= p.left - 1 && r.right <= p.right + 1 && r.height <= 52 }; });
  ok('ボタンは「もう一度AIと壁打ちする」で1行に収まり、以前の言い方が画面に残っていない', fit.ok && fit.t === 'もう一度AIと壁打ちする' && !/具体性|チェック前|チェック履歴|AIに壁打ち|プランを壁打ち/.test(await pg.locator('body').innerText()));
  ok('読み込み直しても最新の結果が出る', (await pg.locator('#aibox .aih').innerText()).startsWith('第3回（最新）'));
  const vis = await pg.evaluate(() => ({ t: document.querySelector('#promsec').textContent.replace('＋', '') + document.querySelector('#aisec').textContent, hs: document.documentElement.scrollWidth > innerWidth + 1 }));
  ok('欄に禁止記号と所要時間の表現がなく、横スクロールも出ない', !/[★→■▶※⇒●◆]|\d+\s*(秒|分|時間)/.test(vis.t) && !vis.hs);
  bad = true; await A.click(); await pg.waitForSelector('#aibox .aie');
  ok('決めた形と違う返答は、残さずに知らせる', (await pg.locator('#aibox .aie').innerText()).includes('読み取れませんでした') && (await recs('aiCoachLogs')).length === 3); bad = false;
  // 3) 以前の記録
  await seed("s.prom.z7 = { id: 'z7', tid: 't22', wk: '2026-12-06', what: '先週×の行動', who: 'self', due: '', at: '2026-12-08' }; s.pres.z7 = { v: 'no', note: '', why: '値段の話で止まった' }; s.prom.z6 = { id: 'z6', tid: 't22', wk: '2026-12-06', what: '先週○の行動', who: 'self', due: '', at: '2026-12-08' }; s.pres.z6 = { v: 'done', note: '3件', why: '' };"); await go(pg);
  await A.click(); await pg.waitForFunction(() => document.querySelector('#aibox .aih')?.innerText.startsWith('第4回')); const lm = reqs[reqs.length - 1].lastMisses;
  ok('先週×だったアクションプランと、できなかった理由だけを「先週の×」として送る', lm.some((x) => x.what === '先週×の行動' && x.why === '値段の話で止まった') && !lm.some((x) => x.what === '先週○の行動'));
  // 2か所に分かれていたころの記録
  await pg.evaluate(() => { const f = JSON.parse(localStorage.getItem('__fakefs')), id = Object.keys(f).find((x) => x.startsWith('aiCoachLogs/')).split('/')[1]; const add = (n, kind, res, before) => { f['aiCoachLogs/' + n] = { ...f['aiCoachLogs/' + id], kind, by: n, res: JSON.stringify(res) }; f['aiBeforeLogs/' + n] = { ...f['aiBeforeLogs/' + id], kind, by: n, before: JSON.stringify(before) }; };
    add('a0000000000001', 'coach', { facts: ['以前の事実'], questions: ['以前の問い'], options: [{ action: '以前の打ち手', aim: '狙い', verify: '検証' }] }, { issue: '以前の課題', cause: '', evidence: '', plan: '以前の解決策', goal: '', promises: [] }); add('a0000000000002', 'plan', { points: ['以前の点'], questions: ['以前のプランの問い'], plans: ['以前の案'] }, { promises: [{ what: '以前のプラン' }] }); localStorage.setItem('__fakefs', JSON.stringify(f)); });
  await pg.reload(); await pg.waitForTimeout(1200); await go(pg);
  const od = await pg.evaluate(() => { const p = [...document.querySelectorAll('.aipr')].slice(-2).map((e) => e.textContent), c = [...document.querySelectorAll('#aicmp .aicr')].slice(-2); return { h: document.querySelector('.aih').innerText, n: document.querySelectorAll('.aipr').length, p, c: c.map((e) => e.querySelectorAll('.aid').length + e.textContent) }; });
  ok('以前の2種類の記録も、同じ履歴に古い順の回数で並び、当時の形で読める', od.h.startsWith('第6回（最新）') && od.n === 5 && /^第2回.*あいまいな点・抜けている点.*以前の点.*以前の案/s.test(od.p[0]) && /^第1回.*事実の整理.*以前の事実.*打ち手の候補と検証方法.*以前の打ち手/s.test(od.p[1]));
  ok('以前の見比べも、当時残した項目だけで読める', od.c[0].startsWith('1') && od.c[0].includes('以前のプラン') && od.c[1].startsWith('6') && od.c[1].includes('以前の課題'));
  const Z9 = mobile ? '同行する' : '同行する（完了条件：2回できたら○）';
  await seed("s.prom.z9 = { id: 'z9', tid: 't22', wk: '2026-12-13', what: '同行する', cond: '2回できたら○', who: 'main', due: '', at: '2026-12-15' }; s.prom.z8 = { id: 'z8', tid: 't22', wk: '2026-12-06', what: '先週の記録', cond: '1回できたら○', who: 'self', due: '', at: '2026-12-08' };"); await go(pg);
  ok('以前の完了条件は同じ枠に出て、先週の振り返りの文と担当は変わらない', (await pg.locator('#pr_z9 .pt:not(.pf2)').innerText()) === Z9 && (!mobile || (await pg.locator('#pr_z9 .pf2').first().innerText()) === '2回できたら○') && (await pg.locator('#r_z8 .wt2').innerText()) === '先週の記録' && (await pg.locator('#r_z8 .rwho').innerText()).trim() === '本人');
  await pg.locator('#pr_z9 .pt:not(.pf2)').click(); await blur(); const z0 = (await saved()).prom.z9;
  ok('入って離れただけでは、以前の記録も編集履歴も変わらない', z0.cond === '2回できたら○' && z0.what === '同行する' && !z0.log);
  if (mobile) { await pg.locator('#pr_z9 .pf2').first().click(); await pg.keyboard.press('Control+A'); await pg.keyboard.press('Delete'); } // スマホは、3つの欄がすべて空になったときに外れる
  await pg.locator('#pr_z9 .pt:not(.pf2)').click(); await pg.keyboard.press('Control+A'); await pg.keyboard.press('Delete'); await blur();
  const gone = await pg.locator('#pr_z9').count(); await pg.locator('#toast button').first().click(); await pg.waitForTimeout(400);
  ok('文を消すと外れ、通知から取り消すと消す前の文に戻る', gone === 0 && (await pg.locator('#pr_z9 .pt:not(.pf2)').innerText()) === '同行する' + (mobile ? '' : '（完了条件：2回できたら○）'));
  await pg.locator('#pr_z9 .pt:not(.pf2)').click(); await pg.keyboard.press('End'); await pg.keyboard.type('追記'); await blur(); const z = (await saved()).prom;
  ok('書き足すと1つの文にまとまり、担当の値は保存に残る。触っていない記録はそのまま', z.z9.what === Z9 + '追記' && !z.z9.cond && z.z9.who === 'main' && z.z8.cond === '1回できたら○');
  await ctx.close();
}

/* 要注意と注意のラベルは枠なしの赤文字。月次まとめの印刷は管理者だけ */
async function alertPrint(b, width) {
  const H = await open(b, width, `赤文字と印刷${width}`), { pg, ok } = H, mobile = width < 500; await H.reset();
  const as = async (n, role) => { await pg.goto('about:blank'); await pg.goto(`${BASE}&role=${role}&name=${encodeURIComponent(n)}`); await H.w(400); };
  /** 見えているものだけの、文字・色・背景・枠・余白 */
  const look = (q) => pg.evaluate((x) => [...document.querySelectorAll(x)].filter((e) => e.getClientRects().length).map((e) => { const s = getComputedStyle(e); return { t: e.textContent, c: s.color, bg: s.backgroundColor, bw: ['Top', 'Right', 'Bottom', 'Left'].reduce((a, k) => a + parseFloat(s[`border${k}Width`]), 0), sh: s.boxShadow, pad: parseFloat(s.paddingLeft) }; }), q);
  const RED = await pg.evaluate(() => { const e = document.createElement('i'); e.style.color = 'var(--r)'; document.body.appendChild(e); const c = getComputedStyle(e).color; e.remove(); return c; });
  const bare = (xs) => xs.length > 0 && xs.every((x) => x.c === RED && x.bg === 'rgba(0, 0, 0, 0)' && x.bw === 0 && x.sh === 'none' && x.pad === 0), framed = (xs) => xs.length > 0 && xs.every((x) => x.bg !== 'rgba(0, 0, 0, 0)' && x.bw > 0);
  await H.go('#p/t04/now');
  if (mobile) { // 帯の状態と引き出しの中の注意は、赤い枠つきの札で出す
    const m1 = await look('.mwho .bd'); await mView(pg, 'side'); const m2 = await look('.mper [class*="lb-"]'); await H.openAll(); await mView(pg, 'side'); const m3 = await look('.plist .wal');
    ok(`帯の「要注意」と、引き出しの「目標未達ペース」は赤い札（${m3.length}件）`, m1.map((x) => x.t).join() === '要注意' && [...m1, ...m3].every((x) => x.c === RED) && framed(m1) && m3.length >= 2 && m3.some((x) => x.t.startsWith('目標未達ペース')));
    ok('インハウス（代理店）の区分ラベルは枠つきのまま', framed(m2));
  }
  const w1 = await look('.bh .bd'), a1 = await look('.bh .wal');
  if (!mobile) {
  ok(`氏名の横の「要注意」「目標未達ペース」は、枠・背景なしの赤文字（${RED}）`, w1.map((x) => x.t).join() === '要注意' && a1.map((x) => x.t).includes('目標未達ペース') && bare(w1) && bare(a1));
  ok('インハウス（代理店）の区分ラベルは枠つきのまま', framed(await look('.bt2 .meta [class*="lb-"]')));
    await H.openAll(); const c = await look('.plist .wal'), l = await look('.plist .lbl');
    ok(`左のカードの注意のラベルも、すべて枠・背景なしの赤文字（${c.length}件）`, c.length >= 2 && c.some((x) => x.t.startsWith('目標未達ペース')) && bare(c));
    ok(`左のカードの区分ラベルは枠つきのまま（${[...new Set(l.map((x) => x.t))].join('・')}）`, l.some((x) => x.t === 'インハウス（自社）') && l.some((x) => x.t === 'インハウス（代理店）') && framed(l));
    await H.click('.pp[data-tid="t04"]'); ok('選んでいるカードでも赤文字のまま', bare(await look('.plist .pp.on .wal')));
  }
  // ほかの種類の注意のラベルも同じ見た目
  await pg.evaluate(() => { const S = window.MV.app.state(); S.prom.zz = { id: 'zz', tid: 't04', wk: '2026-12-06', what: '見本', who: 'self', due: '', at: '2026-12-07', cn: 2 }; S.pres.zz = { v: 'no', why: 'a' }; }); await H.go('#p/t24/now'); await H.go('#p/t04/now');
  const a2 = await look('.bh .wal'); if (!mobile) ok(`連続未達など、ほかの注意のラベルも同じ（${a2.map((x) => x.t).join('・')}）`, a2.length >= 2 && bare(a2));
  await H.go('#p/t24/now'); const nb = await look(mobile ? '.mwho .bd' : '.bh .bd'); ok('「順調」は黄緑の枠つきのまま', nb.map((x) => x.t).join() === '順調' && framed(nb) && nb[0].c !== RED);
  await H.go('#targets'); const tg = await look('.bd.watch'); ok('月間目標と目標達成基準の一覧の「要注意」も赤文字', bare(tg));
  ok('横スクロールなし', await H.noHScroll());
  // 印刷：管理者
  const spy = () => pg.evaluate(() => { window.__p = 0; window.print = () => { window.__p++; }; }), cnt = () => pg.evaluate(() => window.__p), TABS = ['now', 'past', 'trend', 'recs', 'info', 'end'];
  await as('片桐', 'admin'); await H.go('#p/t04/now'); await spy(); await pg.click('[data-a="prMonth"]'); await H.w(150);
  ok('管理者：「月次まとめを印刷」が出て、押すと印刷する', (await cnt()) === 1 && (await pg.locator('#prt').count()) === 1); await pg.evaluate(() => window.dispatchEvent(new Event('afterprint')));
  // 印刷：リーダー（自分のグループの人も、ほかの人も）
  await as('河村', 'leader'); await spy(); let seen = 0; for (const id of ['t23', 't04']) for (const x of TABS) { await H.go(`#p/${id}/${x}`); seen += await pg.locator('[data-a="prMonth"]').count(); if (await H.has('月次まとめを印刷')) seen++; }
  ok('リーダー：自分の担当でもほかの担当でも、6つのタブのどこにも「月次まとめを印刷」が出ない', seen === 0);
  for (const id of ['t23', 't04']) {
    await H.go(`#p/${id}/now`);
    await pg.evaluate((x) => { const e = document.createElement('button'); e.dataset.a = 'prMonth'; e.dataset.tid = x; document.querySelector('.bh').appendChild(e); e.click(); e.remove(); }, id); await H.w(150);
    ok(`リーダー：ボタンを作って呼び出しても印刷されない（${id === 't23' ? '自分の担当' : 'ほかの担当'}）`, (await cnt()) === 0 && (await pg.locator('#prt').count()) === 0 && (await pg.locator('#toast').innerText()).includes('この操作は管理者だけが使えます') && !(await pg.evaluate(() => document.documentElement.classList.contains('prt'))));
  }
  await H.ctx.close();
}

/* AIと壁打ちする・自動アラート・値の区別・月次まとめの印刷 */
async function coachEtc(b, width) {
  const H = await open(b, width, `AIと注意${width}`), { pg, ok } = H, mobile = width < 500; await H.reset();
  const URL0 = 'https://merveille-weekly-mtg-ai.onrender.com/api/ai-coach', reqs = [], KEYL = 'merveille-weekly-mtg:v2';
  const st = () => pg.evaluate((k) => JSON.parse(localStorage.getItem(k)), KEYL);
  const put = async (f, a) => { await H.w(400); await pg.evaluate(([k, src, x]) => { const s = Object.assign(window.MV.initialState(), JSON.parse(localStorage.getItem(k) || '{}')); (new Function('s', 'x', src))(s, x); localStorage.setItem(k, JSON.stringify(s)); }, [KEYL, f, a]); await pg.reload(); await H.w(300); };
  const shot = (n, o = { fullPage: true }) => (process.env.SHOT ? pg.screenshot({ path: `${process.env.SHOT}/co_${n}_${width}.png`, ...o }) : null);
  let mode = 'ok', gate;
  const GOOD = { review: ['M-05は稼働11日で獲得5件', '<img src=x onerror=alert(1)>'], points: ['何件で○かが無い'], questions: ['原因は何で確かめましたか', '打ち手は課題のどこに効きますか'], plans: ['最初の質問を3つ決め、5件中3件で聞き切れたら○', '録音を2件聞き、詰まる場面を1つ書き出せたら○'] };
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type', 'access-control-allow-methods': 'POST' };
  await pg.route('https://merveille-weekly-mtg-ai.onrender.com/**', async (r) => {
    if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: cors });
    reqs.push({ u: r.request().url(), b: r.request().postData() });
    if (gate) await gate.p;
    if (mode === 'down') return r.abort();
    return r.fulfill(mode === 'ok' ? { status: 200, headers: cors, contentType: 'application/json', body: JSON.stringify(GOOD) } : { status: 429, headers: cors, contentType: 'application/json', body: JSON.stringify({ error: '今月のAI壁打ちは上限の300回に達しました。来月また使えます' }) });
  });
  const B = pg.locator('#aibtn'), W = 'wk.t22|2026-12-13.pre.';
  const set = async (sel, v) => { await pg.locator(sel).click(); await pg.keyboard.press('Control+A'); await pg.keyboard.press('Delete'); if (v) await pg.keyboard.type(v); };
  // 1) 自分で書いてから押せる
  await put("Object.values(s.prom).filter((p) => p.tid === 't22' && p.wk === '2026-12-13').forEach((p) => delete s.prom[p.id]);"); await H.go('#id=t22&tab=now');
  ok('「AIと壁打ちする」は翌週のアクションプランのすぐ下にあり、課題・解決策があれば押せる', await pg.evaluate(() => { const a = document.querySelector('#aisec'), p = document.querySelector('#promsec'), m = a.closest('.mp'); return m ? m.dataset.mp === '3' && m.contains(p) && !!(p.compareDocumentPosition(a) & 4) : a.previousElementSibling.id === 'promsec'; }) && await B.isEnabled() && !(await pg.locator('#aihint').isVisible()));
  for (const f of ['gap', 'cause', 'evid', 'plan', 'expect']) await set(`[data-b="${W}${f}"]`, '');
  ok('課題・解決策もアクションプランも空にすると、その場で押せなくなり、理由を1行で出す', await B.isDisabled() && (await pg.locator('#aihint').innerText()) === '課題・解決策、または翌週アクションプランを書くと押せます');
  await set(`[data-b="${W}plan"]`, '質問を決める'); const p1 = await B.isEnabled(); await set(`[data-b="${W}plan"]`, ''); const p0 = await B.isDisabled();
  await pg.locator('#promsec .pt:not(.pf2)').click(); await H.w(250); await pg.keyboard.type('原さんが白石さんに質問を見せる');
  ok('解決策だけでも、アクションプランだけでも押せる', p1 && p0 && await B.isEnabled());
  await set(`[data-b="${W}gap"]`, '白石が商談で止まる。原因は聞く順番。sample@example.com'); await H.blur();
  // 2) 送る内容と待機の表示
  const hold = () => { let go; const p = new Promise((r) => { go = r; }); gate = { p, go }; };
  await H.w(400); const before = JSON.stringify((await st()).wk['t22|2026-12-13'].pre); hold();
  await B.click(); await H.w(200);
  ok('待っている間は「AIサーバーを起動して分析しています」と出て、二重に押せない', (await pg.locator('.aiw').innerText()).trim() === 'AIサーバーを起動して分析しています' && await B.isDisabled());
  await shot('busy', {}); gate.go(); gate = null; await pg.waitForSelector('.aic');
  const body = JSON.parse(reqs[0].b), all = await pg.evaluate(() => [...window.MV.DataSource.trainees().flatMap((t) => [t.name, ...t.name.split(' ')]), '河村', '片桐', '原さん', 'example.com']), memos = Object.values((await st()).com).map((c) => String(c.text || '').trim()).filter(Boolean); all.push(...memos);
  ok('決めた接続先に1回だけ送り、氏名・担当者名・メールアドレス・申し送りメモの本文を送らない', memos.length > 0 && reqs.length === 1 && reqs[0].u === URL0 && all.filter((x) => x.length > 1).every((x) => !reqs[0].b.includes(x)) && /^M-\d{2}$/.test(body.memberId) && Object.keys(body).join() === 'memberId,kpi,comparison,days,recent,lastMisses,input');
  ok('課題・アクションプラン・今月の数字・日別・直近の結果を送り、「原因」の文字は壊さない', body.input.issue.includes('原因は聞く順番') && body.input.issue.startsWith(body.memberId) && body.input.promises.length === 1 && body.kpi.wins === 5 && body.kpi.plan === 10 && body.days.length === 17 && body.days.some((d) => d.kind === '休み') && body.recent.length >= 1 && body.recent[0].results.length >= 1);
  const scr = await pg.evaluate(() => { const row = (n) => [...[...document.querySelectorAll('#mvp_act tbody tr')].find((r) => r.children[0].textContent === n).querySelectorAll('td')].map((e) => +e.textContent.replace(/[,%]/g, '')), c = [...document.querySelectorAll('#mvp_week table')].map((t) => [...t.querySelectorAll('tbody tr')].map((r) => [...r.querySelectorAll('td')].map((e) => +e.textContent.replace(/[,日件]/g, '').replace('±', '')))); return { sum: row('合計（全体）'), rate: row('転換率'), avg: row('1日平均')[0], c }; });
  const k2 = body.kpi, cp = body.comparison, wk = (x) => [x.visits, x.talk, x.wins].join(), sw = (r) => [r[0], r[3], r[4]].join();
  ok('宅内外の商談・契約、1日あたり訪問、各転換率は、画面の表と同じ数字を送る', [k2.visits, k2.face, k2.main, k2.talkIn, k2.talkOut, k2.dealIn, k2.dealOut].join() === scr.sum.join() && [k2.faceRate, k2.mainRate, k2.talkInRate, k2.talkOutRate, k2.dealInRate, k2.dealOutRate].join() === scr.rate.slice(1).join() && k2.visitsPerDay === scr.avg && k2.faceRate === 24.84);
  ok('平日・土日と先週比も画面と同じ数字を送り、日別にも宅内外を入れる', [cp.weekday, cp.weekend].map((x) => [x.work, x.wins, x.prod].join()).join('|') === scr.c[0].slice(0, 2).map((r) => r.join()).join('|') && wk(cp.thisWeek) === sw(scr.c[1][0]) && wk(cp.lastWeek) === sw(scr.c[1][1]) && wk(cp.diff) === sw(scr.c[1][2]) && 'deal' in cp.diff && 'work' in cp.diff && body.days.some((d) => ['talkIn', 'talkOut', 'dealIn', 'dealOut'].every((x) => typeof d[x] === 'number')));
  ok('サポートありが未入力なら、単独・サポートの数字は送らない', !['supportWins', 'soloWins', 'soloRate', 'soloProd', 'supportProd'].some((x) => x in k2));
  const cards = await pg.locator('.aic h4').allInnerTexts();
  ok('返答を4つの見出しで出す', cards.map((x) => x.replace(/^\d\s*/, '')).join() === '課題・解決策とのつながり・抜け漏れ,あいまいな点・抜けている点,リーダーへの問いかけ,アクションプランの書き直し案（このまま使える1行）' && (await pg.locator('.aic ol li').count()) === 2 && (await pg.locator('.ain').innerText()) === '参考にした視点を自分の言葉で上の欄に反映してください');
  ok('返答の中のHTMLは文字のまま出し、入力欄には書き込まない', (await pg.locator('.aic img').count()) === 0 && JSON.stringify((await st()).wk['t22|2026-12-13'].pre) === before);
  ok('AIの欄に時間の表現と禁止記号がなく、横スクロールも出ない', !/\d+\s*分|\d+\s*秒|時間|[★→■▶※⇒●◆＋]/.test(await pg.locator('#aisec').innerText()) && await H.noHScroll());
  await shot('ai');
  // 3) 失敗の表示と、別の人に移ったとき
  mode = 'limit'; await B.click(); await pg.waitForSelector('.aie'); const e1 = await pg.locator('.aie').innerText();
  mode = 'down'; await B.click(); await H.w(400); const e2 = await pg.locator('.aie').innerText();
  ok('上限や接続の失敗は日本語で知らせ、もう一度押せる', e1.includes('上限の300回') && e2 === 'AIサーバーにつながりませんでした。もう一度押してください' && await B.isEnabled());
  await pg.locator('#mvsec [data-sup="wins"]').fill('2'); await H.blur(); await H.w(300);
  await B.click(); await H.w(300); const k3 = JSON.parse(reqs[reqs.length - 1].b).kpi;
  ok('サポートありを入れると、単独・サポートの数字も送る', [k3.supportWins, k3.soloWins, k3.soloRate, k3.soloProd, k3.supportProd].join() === '2,3,60,0.27,0.18');
  mode = 'ok'; hold(); await B.click(); await H.w(100); await H.go('#id=t04&tab=now'); gate.go(); gate = null; await H.w(300);
  ok('待っている間に別の人へ移っても、その人の欄には出ない', (await pg.locator('.aic, .aiw').count()) === 0);
  await H.go('#id=t22&tab=now'); ok('元の人に戻ると、返答が見られる', (await pg.locator('.aih').count()) === 1 && (await pg.locator('.aiw').count()) === 0);
  ok('通信の上限は60000msで、window.AI_API_URL で接続先を変えられる', await pg.evaluate(async () => { window.AI_API_URL = 'https://ai.example/'; const u = window.MV.coach.url(); const f = window.fetch, s = window.setTimeout; let ms; window.setTimeout = (g, n) => { ms = n; return s(g, n); }; window.fetch = async () => ({ ok: false, json: async () => ({}) }); await window.MV.coach.ask({}).catch(() => 0); window.fetch = f; window.setTimeout = s; delete window.AI_API_URL; return u === 'https://ai.example/api/ai-coach' && ms === 60000; }));
  // 4) 自動アラート
  await H.reset();
  const D = (rows) => rows.map(([d, w, g]) => [d, w, 1, g, 100, 50, 30, 10, 4, 2, g, 0]);
  const mv = async (days, sum, plan, planned, extra = '') => { await put(`const k='t24|2026-12'; s.master.mv = s.master.mv || {}; s.master.mv[k] = { asOf: '2026-12-17', days: x.days, sum: x.sum }; s.master.targets = s.master.targets || {}; s.master.targets[k] = x.plan; s.master.metrics = s.master.metrics || {}; s.master.metrics['t24|2026-12-13'] = { planned: x.planned }; ${extra}`, { days, sum, plan, planned }); await H.go('#id=t24&tab=now'); return pg.evaluate(() => [...document.querySelectorAll('#alerts [data-k]')].map((e) => [e.dataset.k, e.textContent])); };
  const fine = D([[14, 1, 1], [15, 1, 1], [16, 1, 0], [17, 1, 1]]);
  const a0 = await mv(fine, { work: 10, wins: 10 }, 18, 18);
  ok(`計画どおりのペースなら注意を出さない（稼働が半分を超えて獲得が計画の70%未満でも）`, a0.length === 0 && (await pg.locator('.bh .wal').count()) === 0);
  const a1 = await mv(fine, { work: 10, wins: 7 }, 18, 18), a1b = await mv(fine, { work: 10, wins: 8 }, 18, 18), a1c = await mv(fine, { work: 10, wins: 9 }, 18, 18);
  ok(`A1：生産性が目標達成基準の80%未満か、進み具合が計画の70%未満なら、割合の説明なしでラベルだけを出す（${a1.map((x) => x[1])}／${a1b.map((x) => x[1])}）`, a1.length === 1 && a1[0][0] === 'A1' && a1[0][1] === '目標未達ペース' && a1b.length === 1 && a1b[0][1] === '目標未達ペース');
  await mv(fine, { work: 10, wins: 7 }, 18, 18); if (!mobile) await H.openAll();
  const lb = await pg.evaluate(() => { const h = document.querySelector('.bh h1').getBoundingClientRect(), g = document.querySelector('.bh #alerts .wal').getBoundingClientRect(), c = document.querySelector('.pp[data-tid="t24"] .wal'); return { side: g.left >= h.right - 1 && Math.abs(g.top + g.height / 2 - h.top - h.height / 2) < 8, bar: document.querySelectorAll('.alb, .albw').length, all: document.body.textContent, c: c && c.textContent, ct: c && c.title, cut: c && c.scrollWidth > c.clientWidth + 1 }; });
  ok('ラベルは氏名のすぐ横に出て、黄色い注意の帯と「目標達成基準…の○%」の説明はどこにも無い', lb.side && lb.bar === 0 && !/は目標達成基準[\d.]+の|は計画\d+件の/.test(lb.all) && await H.noHScroll());
  if (!mobile) ok('左のカードも「目標未達ペース」のラベルだけで、切れない', lb.c === '目標未達ペース' && lb.ct === '目標未達ペース' && !lb.cut);
  ok('A1：稼働が予定の半分に届かなければ、進み具合では出さない', a1c.length === 1 && (await mv(fine, { work: 8, wins: 7 }, 18, 18)).length === 0);
  const np = await mv(fine, { work: 10, wins: 1 }, null, null); ok('計画も目標達成基準も無い人には、目標未達を出さない', !np.some((x) => x[0] === 'A1'));
  const zero = D([[11, 1, 0], [12, '研修', 0], [13, 0, 0], [14, 1, 0], [15, 1, 0]]);
  const a5 = await mv(zero, { work: 10, wins: 10 }, 10, 18);
  ok(`A5：直近の稼働3日で獲得0件なら出し、研修と休みは数えない（${a5.map((x) => x[1])}）`, a5.length === 1 && a5[0][1] === '稼働あり獲得0');
  ok('A5：獲得が未入力の日や、稼働2日だけなら出さない', (await mv(D([[11, 1, 0], [14, 1, null], [15, 1, 0]]), { work: 10, wins: 10 }, 10, 18)).length === 0 && (await mv(D([[14, 1, 0], [15, 1, 0]]), { work: 10, wins: 10 }, 10, 18)).length === 0);
  const pr = "s.prom.z1 = { id: 'z1', tid: 't24', wk: '2026-12-06', what: '質問を3つ聞き切る', who: 'self', due: '2026-12-11', at: '2026-12-07', cn: 2 }; s.pres.z1 = { v: 'no', why: 'a', next: 'b' };";
  const a3 = await mv(fine, { work: 10, wins: 10 }, 10, 18, pr); await shot('alert', {});
  ok(`A3：継続2週目以上のアクションプランが×なら出す（${a3.map((x) => x[1])}）`, a3.length === 1 && a3[0][1] === 'アクションプランの連続未達');
  if (!mobile) { await H.openAll(); const c = await pg.evaluate(() => { const p = document.querySelector('.pp[data-tid="t24"]'), g = p.querySelector('.wal'), l = p.querySelector('.pl1').getBoundingClientRect(), r = p.querySelector('.gp').getBoundingClientRect(); return { t: g.textContent, h: g.title, in: r.right <= l.right + 1 && g.getBoundingClientRect().right <= r.left + 1 }; }); ok('左のカードに短いラベル「連続未達」が出て、差と重ならない', c.t === '連続未達' && c.h === 'アクションプランの連続未達' && c.in); }
  await pg.locator('#lastsec .rr[data-pid="z1"] .rw').click(); await pg.locator('#lastsec .rr[data-pid="z1"] .rseg button', { hasText: '○ できた' }).click(); await H.w(300);
  ok('○に変えると、氏名の横とカードのラベルが消える', (await pg.locator('.bh .wal').count()) === 0 && (mobile || (await pg.locator('.pp[data-tid="t24"] .wal').count()) === 0));
  ok('継続1週目の×では出さない', (await mv(fine, { work: 10, wins: 10 }, 10, 18, pr.replace('cn: 2', 'cn: 1'))).length === 0);
  // 5) 未連携・値なし・0件・休み・研修
  await mv([[11, 1, 1, 0, 100, 50, 30, 10, 4, 2, 0, 0], [14, '研修', 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], [15, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], [16, 1, 1, null, null, 50, 30, 10, 4, 2, null, null], [17, null, null, null, null, null, null, null, null, null, null, null]], { work: 2, wins: 0 }, 10, 18);
  await pg.click('#mvt_day'); await H.w(200);
  const v = await pg.evaluate(() => { const r = [...document.querySelectorAll('#mvp_day tbody tr')].map((e) => [...e.children].slice(2).map((x) => x.textContent)), c = [...document.querySelectorAll('#mvp_day tbody .att')].map((e) => getComputedStyle(e).backgroundColor); return { r, c: new Set(c).size, leg: document.querySelector('.mvleg').innerText, win: document.querySelectorAll('.kp')[innerWidth <= 820 ? 0 : 1].querySelector('b').textContent, over: [...document.querySelectorAll('#mvp_day td')].some((e) => e.scrollWidth > e.clientWidth + 1) }; });
  ok(`日別明細：稼働・研修・休みを色分けし、記録がある0は「0」、入っていない所はすべて「-」（${v.r.map((x) => x.slice(0, 3).join()).join('／')}）`, v.r.map((x) => x[0]).join() === '稼働,研修,休み,稼働,-' && v.c === 3 && v.r.map((x) => x[2]).join() === '0,-,-,-,-' && v.r[4].every((x) => x === '-') && ['稼働', '研修', '休み', '0件', '- 入力なし・休み・研修'].every((x) => v.leg.includes(x)) && !v.leg.includes('未入力'));
  ok('獲得0件はカードに「0件」と出る', v.win === '0件');
  ok('実績の欄（カード・3つの表・サポートあり）のどこにも「未入力」が無い', !(await pg.locator('#mvsec').evaluate((e) => e.textContent + [...e.querySelectorAll('[placeholder]')].map((x) => x.placeholder).join())).includes('未入力'));
  await pg.click('.mvbig'); await H.w(200);
  ok('一覧で大きく見る画面も「-」で出す', await pg.evaluate(() => { const t = document.querySelector('.mvbigm').textContent; return !t.includes('未入力') && [...document.querySelectorAll('.mvbigm tbody tr:last-child td')].slice(1).every((e) => e.textContent === '-'); }));
  await pg.keyboard.press('Escape'); await H.w(200);
  await pg.evaluate(() => { window.print = () => {}; }); await pg.click('[data-a="prMonth"]');
  ok('月次まとめの値も「未入力」と出さない', await pg.evaluate(() => { const t = document.getElementById('prt').textContent; window.dispatchEvent(new Event('afterprint')); return !t.includes('未入力') && t.includes('単独獲得-'); })); await shot('day', {});
  await put("s.master.added = { n1: { id: 'n1', name: '試験 一', dept: '', label: '', join: '', start: '', main: '' } };"); await H.go('#id=n1&tab=now');
  const k = await pg.evaluate(() => ({ kp: [...document.querySelectorAll('.kp b')].map((e) => e.textContent), c: getComputedStyle(document.querySelector('.kp .nolink')).backgroundColor, pill: document.querySelector('.mvpl').textContent, plan: document.querySelectorAll('.kp')[1].querySelector('small').textContent }));
  ok(`MV日報とつながっていない人は、0件でも「-」でもなく「未連携」と出す（${k.kp.join('・')}、${k.plan}）`, k.kp.filter((x) => x === '未連携').length === (mobile ? 9 : 7) && k.pill === 'MV日報 未連携' && !(await H.has('未取得'))); await shot('nolink', {});
  // 6) 月次まとめ
  await H.reset(); await H.go('#id=t04&tab=now');
  await put("const w = s.wk['t04|2026-12-06']; w.pre.plan = '見本の打ち手'.repeat(60);"); await H.go('#id=t04&tab=now');
  await pg.evaluate(() => { window.__p = 0; window.print = () => { window.__p++; }; }); await pg.click('[data-a="prMonth"]');
  await pg.emulateMedia({ media: 'print' });
  const q = await pg.evaluate(() => { const e = document.getElementById('prt'); return { n: window.__p, t: e.innerText, app: getComputedStyle(document.getElementById('app')).display, h: [...e.querySelectorAll('h2')].map((x) => x.textContent).join(), wk: [...e.querySelectorAll('tbody th')].map((x) => x.textContent).join(), nan: /NaN|undefined|null/.test(e.innerText) }; });
  ok(`印刷では月次まとめだけを出す（${q.h}／${q.wk}）`, q.n === 1 && q.app === 'none' && q.h === '今月の実績,アクションプランの達成状況,課題・打ち手・結果' && q.wk === '12/6の週,12/13の週' && q.t.includes('土屋 莉子') && q.t.includes('2026年12月 月次まとめ') && /達成率\s*\d+\.\d{2}%/.test(q.t) && !q.nan);
  if (!mobile) {
    await pg.setViewportSize({ width: 703, height: 1000 });
    ok('A4の幅からはみ出さず、文字が切れない', await pg.evaluate(() => { const e = document.getElementById('prt'), r = e.getBoundingClientRect(); return e.scrollWidth <= e.clientWidth + 1 && [...e.querySelectorAll('td,th,.prk div')].every((x) => x.scrollWidth <= x.clientWidth + 1 && x.getBoundingClientRect().right <= r.right + 1); }));
    const pdf = await pg.pdf({ preferCSSPageSize: true, printBackground: true, ...(process.env.SHOT ? { path: `${process.env.SHOT}/month_${width}.pdf` } : {}) }), box = /\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)/.exec(pdf.toString('latin1'));
    ok(`A4縦（${box && box.slice(1).join(' x ')}pt）で出る`, !!box && Math.abs(box[1] - 595) < 2 && Math.abs(box[2] - 842) < 2);
  }
  await pg.emulateMedia({ media: null }); await pg.evaluate(() => window.dispatchEvent(new Event('afterprint')));
  ok('印刷のあとは元の画面に戻る', (await pg.locator('#prt').count()) === 0 && (await pg.locator('#app').isVisible()));
  await H.ctx.close();
}

/* 実績の見出し行で予定稼働日数を直接入れる・目標達成基準の表示・左枠の「月間目標と目標達成基準」 */
async function planCard(b, width) {
  const H = await open(b, width, `実績の見出し${width}`, '', { sideClosed: 1 }), { pg, ok } = H, KEY = 'merveille-weekly-mtg:v2';
  await H.reset(); await H.go('#id=t24&tab=now');
  const inp = pg.locator('#mvsec [data-num="planned"]'), lines = () => pg.locator('.kpx').evaluateAll((a) => a.map((e) => [e.textContent, getComputedStyle(e).color].join('|'))), badge = pg.locator('.tgnav .needb');
  const st = () => pg.evaluate(() => window.MV.app.state()), wks = async () => { const m = (await st()).master.metrics; return Object.keys(m).filter((k) => k.startsWith('t24|2026-12')).map((k) => [k.slice(4), m[k].planned]); };
  const cut = () => pg.evaluate(() => [...document.querySelectorAll('.kp')].filter((e) => { const r = e.getBoundingClientRect(); return e.scrollWidth > e.clientWidth + 1 || [...e.children].some((c) => { const g = document.createRange(); g.selectNodeContents(c); return g.getBoundingClientRect().right > r.right; }); }).map((e) => e.textContent));
  const RED = await pg.evaluate(() => { const e = document.createElement('i'); e.style.color = 'var(--r)'; document.body.append(e); const c = getComputedStyle(e).color; e.remove(); return c; });
  // 見出し行の配置：広い画面では1行、スマホでは折り返す。どちらも重ならず、右端からはみ出さない
  const head = () => pg.evaluate(() => { const m = innerWidth <= 820, h = document.querySelector(m ? '#mvsec .mcard.min' : '#mvsec>.sh'), H = h.getBoundingClientRect(), rs = [...h.children].map((e) => e.getBoundingClientRect()), mid = rs.map((x) => (x.top + x.bottom) / 2); return { h: Math.round(H.height), one: Math.max(...mid) - Math.min(...mid) < 4, fit: rs.every((x) => x.left >= H.left - 1 && x.right <= H.right + 1), lap: rs.some((a, i) => rs.some((b, j) => j > i && a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1)), kp: m ? [Math.max(...[...document.querySelectorAll('.kp')].map((e) => e.offsetHeight))] : [...new Set([...document.querySelectorAll('.kp')].map((e) => e.offsetHeight))], rows: [...document.querySelectorAll('.kp')].every((e) => e.children.length === 3) }; });
  await mView(pg, 'num'); const h0 = await head();
  ok(`見出しの行が${width > 500 ? '1行に収まる' : '重ならずに折り返す'}（${JSON.stringify(h0)}）`, h0.fit && !h0.lap && (width < 500 || h0.one));
  ok(width > 500 ? '8枚のカードは3行（見出し・数字・補助）で、余白のない同じ高さ' : '10枚のカードは3行（見出し・数字・補助）で、高さは88px以下', h0.rows && h0.kp.length === 1 && h0.kp[0] <= 88 && (await pg.locator('.kp .kpx').count()) === 0);
  ok('見出しの行に予定17日と、目標達成基準 0.65（11件 ÷ 17日）が出る', (await inp.count()) === 1 && (await inp.inputValue()) === '17' && (await lines())[1].startsWith('今月の目標達成基準 0.65|') && (await pg.locator('.mvneed').count()) === 0);
  ok('全員入力済みならバッジを出さない', (await badge.count()) === 0);
  ok('「月間目標と目標達成基準」は折りたたみの外に1つだけ', (await pg.locator('.side a[href="#targets"]').count()) === 1 && (await pg.locator('.side a[href="#targets"]').isVisible()) && (await pg.locator('.sacc a[href="#targets"]').count()) === 0 && (await pg.locator('.sach').textContent()) === 'その他');
  await inp.fill('20'); await inp.press('Enter'); await H.w(300);
  ok('Enterで保存し、目標達成基準 0.55・着地予測 13件に変わる', (await inp.inputValue()) === '20' && (await lines())[1].startsWith('今月の目標達成基準 0.55|') && (await st()).master.metrics['t24|2026-12-13'].planned === 20 && (await st()).master.metrics['t24|2026-12-13'].fc === 13);
  await inp.fill('18'); await inp.press('Tab'); await H.w(300);
  ok('欄を離れても保存し、次の欄（サポートあり）へ移る', (await st()).master.metrics['t24|2026-12-13'].planned === 18 && (await pg.evaluate(() => document.activeElement.dataset.sup)) === 'wins');
  for (const x of ['0', '32', '1.5', 'あ']) { await inp.fill(x); await inp.press('Enter'); await H.w(120); ok(`「${x}」は保存しない`, (await inp.evaluate((e) => e.classList.contains('bad'))) && (await st()).master.metrics['t24|2026-12-13'].planned === 18); }
  await pg.evaluate(() => { const X = window.MV.app.state().master, k = 't24|2026-12', v = (X.mv || {})[k] || window.MV.seedExternal.mv[k]; X.mv = Object.assign({}, X.mv, { [k]: Object.assign({}, v, { sum: Object.assign({}, v.sum, { rest: null }) }) }); }); // MV日報の残りの日数も無い人
  await inp.fill(''); await inp.press('Enter'); await H.w(300);
  const c = await inp.evaluate((e) => { const x = getComputedStyle(e), p = getComputedStyle(e, '::placeholder'), cv = document.createElement('canvas').getContext('2d'); cv.font = `${p.fontWeight} ${p.fontSize} ${p.fontFamily}`; return { bg: x.backgroundColor, bd: x.borderTopColor, ph: p.color, t: e.placeholder, fit: cv.measureText(e.placeholder).width <= e.clientWidth + 1 }; });
  ok(`空にすると黄色の枠と赤い「予定 -」が出て、文字が切れない（${JSON.stringify(c)}）`, c.bg === 'rgb(255, 249, 219)' && c.bd === 'rgb(227, 166, 0)' && c.ph === RED && c.t === '-' && c.fit && (await lines())[0] === `予定|${RED}`);
  ok('目標達成基準は赤で「目標達成基準 未算出」。固定の0.50は出ない', (await lines())[1] === `今月の目標達成基準 未算出|${RED}` && !(await pg.locator('.kpis').first().innerText()).includes('0.50'));
  ok('空にすると、その月のどの週も空になる', (await wks()).length > 0 && (await wks()).every(([, v]) => v == null));
  ok('左枠に赤いバッジ「未入力 1名」が出て、文字が切れない', (await badge.innerText()) === '未入力 1名' && (await badge.evaluate((e) => { const r = e.getBoundingClientRect(), n = document.querySelector('.navs').getBoundingClientRect(); return r.left >= n.left && r.right <= n.right && getComputedStyle(e).color === 'rgb(185, 28, 28)'; })) && (width > 500 || (await pg.evaluate(() => { const n = document.querySelector('.navs'); return n.scrollWidth <= n.clientWidth + 1; }))));
  const h1 = await head(); ok(`未入力でも、見出しの行とカードの高さが変わらず、カードの下に案内の行も出ない（${JSON.stringify(h1)}）`, h1.h === h0.h && h1.kp.join() === h0.kp.join() && h1.one === h0.one && h1.fit && !h1.lap && (await pg.locator('.mvneed').count()) === 0);
  ok(`カードの中身が切れない（${(await cut()).join('・')}）`, (await cut()).length === 0);
  if (width > 500) for (const n of [232, 420]) { await pg.evaluate((v) => document.documentElement.style.setProperty('--sw', v + 'px'), n); await H.w(100); ok(`左枠${n}pxでも見出しの行・カード・バッジが切れない`, (await cut()).length === 0 && (await head()).fit && !(await head()).lap && (await inp.evaluate((e) => e.offsetWidth)) >= 36 && (await pg.locator('.tgnav a').evaluate((e) => e.scrollWidth <= e.clientWidth))); }
  await pg.locator('.tgnav a').click(); await H.w(200); ok('押すと「月間目標と目標達成基準」が開く', (await H.nav()) === 'targets');
  await pg.locator('.tr2', { hasText: '岡 美月' }).locator('.pld').fill('17'); await pg.keyboard.press('Tab'); await H.w(300); ok('一覧で入れてもバッジが消える', (await badge.count()) === 0);
  // この人だけの目標達成基準と、管理終了
  await H.w(900);
  await pg.evaluate((k) => { const s = JSON.parse(localStorage.getItem(k)); s.master.pstd = { def: 0.5, per: { t24: 0.7 } }; s.master.ended = { t25: { end: '2026-12-10', start: '', reason: 'indep', memo: '', final: '' } }; addEventListener('pagehide', () => localStorage.setItem(k, JSON.stringify(s))); }, KEY); await pg.reload(); await H.w(400);
  await H.go('#id=t24&tab=now'); ok('この人だけの目標達成基準があればその値を出す', (await lines())[1].startsWith('今月の目標達成基準 0.70|'));
  const ro = await pg.evaluate(() => { const d = document.createElement('div'); d.innerHTML = [17, null].map((planned) => window.MV.nippo.section({ o: window.MV.nippo.calc({ month: '2026-12', week: '2026-12-13', rows: [] }), sup: {}, tid: 'x', ro: true, planned, std: null, tag: '' })).join(''); return [d.querySelectorAll('[data-num]').length, ...[...d.querySelectorAll('.mvbar .kpx:first-child')].map((e) => e.textContent)]; });
  ok(`閲覧専用では入力欄を出さず、表示だけ（${ro.join('・')}）`, ro.join() === '0,予定 17日,予定 -');
  await H.go('#id=t25&tab=now'); ok('管理終了の人の画面に、予定稼働日数の入力欄がない', (await pg.locator('[data-num="planned"]').count()) === 0);
  ok('横スクロールなし・禁止記号なし', (await H.noHScroll()) && !/[★☆→■□▶▷※⇒◆◇●＋]/.test(await H.text()));
  await H.ctx.close();
}

/* 旧い数値欄を外したあとの、確認リストの「月間・週次の実績」と予定稼働日数の案内 */
async function noOldNums(b, width) {
  const KEY = 'merveille-weekly-mtg:v2';
  const H = await open(b, width, `旧数値欄なし${width}`);
  const { pg, ok } = H;
  const txt = async (sel) => (await pg.locator(sel).first().evaluate((e) => e.textContent).catch(() => '')).replace(/\s+/g, ' ');
  const OLD = /今週の数値|数値を編集|編集を閉じる|今月の数字|月間カレンダーを見る|カレンダーから選ぶ|生産性の推移/;
  await H.reset();
  const left = [];
  for (const id of ['t21', 't04', 't22', 't23', 't24', 't25', 't26', 't15']) {
    await H.go(`#id=${id}&tab=now`);
    if (OLD.test(await txt('.bh ~ *, .box')) || OLD.test(await txt('.now')) || (await pg.locator('.now input[data-num]:not(.mvbar [data-num="planned"]), .now .gauge, .now .cards3, .now #mcal').count()) || (await pg.locator('.now input[data-num]').count()) !== 1) left.push(id);
  }
  ok(`8名とも、今週の面談に旧い数値欄がない${left.length ? '（' + left.join() + '）' : ''}`, left.length === 0);
  await H.go('#id=t22&tab=now');
  ok('MV日報の実績8枚・サポートありの入力・3つのタブは残る', (await pg.locator('#mvsec .kp').count()) === (mobM(pg) ? 10 : 8) && (await pg.locator('#mvsec [data-sup="wins"]').isVisible()) && (await pg.locator('.mvtabs [role="tab"]').count()) === 3);
  ok('問題なしで完了した以前の週にも旧い数値欄は出ない', await (async () => { await pg.evaluate(() => { const s = window.MV.app.state(); s.wk['t26|2026-12-13'] = { quiet: { name: '片桐', ts: '2026-12-17T10:00' } }; }); await H.go('#id=t26&tab=now'); return !OLD.test(await txt('.now')) && (await pg.locator('#mvsec').count()) === 1; })());
  // MV日報の3項目がそろい、サポートありだけ空：その欄へ移り、入れると完了になる
  await H.reset(); await H.w(900);
  const edit = async (js) => { await pg.evaluate(([k, f]) => { const s = JSON.parse(localStorage.getItem(k)); s.master.metrics = s.master.metrics || {}; new Function('s', f)(s); addEventListener('pagehide', () => localStorage.setItem(k, JSON.stringify(s))); }, [KEY, js]); await pg.reload(); await H.w(500); };
  await edit("const m = s.master.metrics['t22|2026-12-13'] = Object.assign({}, window.MV.seedExternal.metrics['t22|2026-12-13'], s.master.metrics['t22|2026-12-13']); delete m.assist; delete m.solo; m.assist = null; m.solo = null; delete (s.master.sup || {})['t22|2026-12'];");
  await H.go('#id=t22&tab=now');
  ok('サポートありが空でも、未入力の催促を出さない', !(await txt('#supauto')).includes('未入力'));
  await pg.locator('#mvsec [data-sup="wins"]').click(); await pg.keyboard.type('1'); await pg.keyboard.press('Tab'); await H.w(500);
  ok('サポートありを入れると、その月の値として保存される', await pg.evaluate(() => window.MV.app.state().master.sup['t22|2026-12'].wins === 1));
  // 予定稼働日数の案内
  await edit("Object.keys(s.master.metrics).concat(Object.keys(window.MV.seedExternal.metrics)).filter((k) => k.startsWith('t24|2026-12')).forEach((k) => { s.master.metrics[k] = Object.assign({}, window.MV.seedExternal.metrics[k], s.master.metrics[k], { planned: null, fc: null }); }); " + "const X = s.master, k = 't24|2026-12', v = (X.mv || {})[k] || window.MV.seedExternal.mv[k]; X.mv = Object.assign({}, X.mv, { [k]: Object.assign({}, v, { sum: Object.assign({}, v.sum, { rest: null }) }) });"); // MV日報の残りの日数も無い人
  await H.go('#id=t24&tab=now');
  ok('予定稼働日数が空の人は、見出しの行の欄が黄色になる', (await pg.locator('#mvsec .mvbar .kpl.need').count()) === 1);
  await H.go('#targets'); ok('「月間目標と目標達成基準」でも、その人の欄が黄色', (await pg.locator('.tr2.need', { hasText: '岡 美月' }).count()) === 1);
  const pl = pg.locator('.tr2', { hasText: '岡 美月' }).locator('.pld'); await pl.fill('17'); await pl.press('Tab'); await H.w(300);
  await H.go('#id=t24&tab=now');
  ok('入れると黄色の欄が元に戻る', (await pg.locator('.mvbar .kpl.need').count()) === 0 && (await pg.locator('.mvbar .kpl').inputValue()) === '17');
  for (const q of ['id=t24&tab=past', 'id=t24&tab=trend', 'id=t24&tab=info', 'id=t24&tab=end', 'targets', 'ended']) { await H.go('#' + q); const h = await pg.locator('#app').innerText(); if (h.length < 60) left.push(q); }
  ok(`月間レビュー・推移・基本情報・管理終了・月間目標と目標達成基準が開ける${left.length ? '（' + left.join() + '）' : ''}`, left.length === 0);
  ok('横スクロールなし', await H.noHScroll());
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
  const meta = async () => (await pg.locator('.bt2 .meta').innerText()).replace(/\s+/g, ' ');
  const txt = async (sel) => (await pg.locator(sel).first().innerText().catch(() => '')).replace(/\s+/g, ' ');
  const BAD = /[★☆→■□▶▷※⇒◆◇●＋]/;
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

  // 2) 所属の箱・区分ラベル・主担当の共通の選択肢（月間目標と目標達成基準の画面にいつも出る）
  await go('#targets');
  const dl = async () => (await pg.locator('.opsec .oped[data-k="dept"] .opv').allInnerTexts());
  ok(`箱と区分ラベルの選択肢が別々に並ぶ（${(await dl()).join(',')}）`, (await pg.locator('.opsec .oped[data-k="label"] .opv').allInnerTexts()).join(',') === 'インハウス（自社）,インハウス（代理店）,アウト（代理店）' && (await dl()).includes('新人A') && !(await dl()).includes('インハウス（自社）'));
  ok('主担当の選択肢は出ない', (await pg.locator('.oped[data-k="main"]').count()) === 0);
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
  const LB = 'インハウス（自社）', used = () => pg.evaluate((v) => window.MV.DataSource.trainees().filter((t) => t.label === v).length, LB), n0 = await used(), lsel = 'select[aria-label="区分ラベル"]';
  ok(`使われている選択肢には「${n0}名が使用中」と出る`, n0 >= 2 && (await txt('.opsec .oped[data-k="label"] li:nth-child(1)')).includes(`${n0}名が使用中`));
  const om = pg.locator('.opsec .oped[data-k="label"]');
  await om.locator(`[data-a="opSel"][data-v="${LB}"]`).click(); await wt(250);
  await om.locator('.opbar [data-a="opAsk"]').click(); await wt(250);
  ok('使用中の選択肢を消す確認には「削除しても、いま設定している人の登録はそのまま残ります」と出る', (await om.locator('.opcf').innerText()).includes('削除しても、いま設定している人の登録はそのまま残ります'));
  await om.locator('.opcf [data-a="opDo"]').click(); await wt(400);
  ok('使用中の区分ラベルを削除しても、その人たちの登録はそのまま残り、そう知らせる', !(await st()).master.opts.label.includes(LB) && (await used()) === n0 && (await pg.locator('#toast', { hasText: `${n0}名の登録はそのまま残ります` }).count()) === 1);
  await go('#p/t23/info');
  ok('基本情報では、削除した区分ラベルを使っている人の値がそのまま残って見える', (await pg.locator(lsel).inputValue()) === LB && (await txt(lsel + ' option:checked')).includes('選択肢から削除済み') && (await meta()).includes(LB));
  await pg.locator('.osel [data-a="optOpen"][data-k="label"]').click(); await wt();
  ok('区分ラベルの横の「選択肢を編集」を押すと、一覧と追加の欄が開く', (await pg.locator('.info .oped[data-k="label"] .opin').count()) === 1 && (await pg.locator('.info .oped[data-k="label"] [data-a="optAdd"]').innerText()) === '追加');
  await pg.locator('.info .oped[data-k="label"] .opin').fill(LB); await pg.locator('.info .oped[data-k="label"] [data-a="optAdd"]').click(); await wt(400);
  ok('戻すと、選択肢の中から選ばれている', (await pg.locator(lsel).inputValue()) === LB && !(await txt(lsel + ' option:checked')).includes('削除済み'));
  await pg.locator('.osel [data-a="optOpen"][data-k="label"]').click(); await wt();
  ok('所属の箱の横に「箱を管理」、区分ラベルの横に「選択肢を編集」', (await pg.locator('select[aria-label="所属の箱（課・部署）"]').inputValue()) === '新人E' && (await pg.locator('.osel [data-a="boxOrg"]').innerText()) === '箱を管理' && (await pg.locator('select[aria-label="区分ラベル"]').inputValue()) === 'インハウス（自社）' && (await pg.locator('.osel [data-a="optOpen"][data-k="label"]').innerText()) === '選択肢を編集');
  ok('選択肢の画面に禁止記号と「＋」がない', !BAD.test(await pg.locator('body').innerText()));

  // 3) 人を追加：12月の月間目標の欄はなく、空のまま登録。入社日は年月日
  await pg.locator('.side [data-a="addT"]').click(); await wt();
  const f = pg.locator('.modal form.af');
  ok('人を追加に「12月の月間目標」の欄がない', (await f.locator('[name="tg"]').count()) === 0 && !(await f.innerText()).includes('月の月間目標'));
  ok('人を追加の案内は1つだけ（MV日報の計画）', (await f.locator('.aftg').count()) === 1 && (await f.locator('.aftg').innerText()).includes('MV日報の計画から自動で入ります'));
  await f.locator('[data-m="opt"][data-k="label"]').click(); await wt();
  ok('フォームの中で区分ラベルの選択肢が開く。主担当の欄は無い', (await f.locator('.afed[data-k="label"] .opv').count()) === 3 && (await f.locator('[name="main"], [data-k="main"]').count()) === 0);
  await f.locator('[data-m="opt"][data-k="label"]').click(); await wt();
  await f.locator('[name="name"]').fill('テスト太郎');
  await f.locator('[name="dept"]').selectOption('新人A'); await f.locator('[name="label"]').selectOption('インハウス（自社）');
  await f.locator('[name="join"]').fill('2027-01-05');
  ok('人を追加のフォームに禁止記号と「＋」がない', !BAD.test(await f.innerText()));
  await f.locator('button[type="submit"]').click(); await wt(450);
  const s3 = await st(), nid = Object.keys(s3.master.added).find((k) => s3.master.added[k].name === 'テスト太郎');
  ok(`追加した人の見出しは「インハウス（自社）、新人A 入社 2027/1/5(火)」（${await meta()}）`, (await meta()) === 'インハウス（自社）新人A 入社 2027/1/5(火)');
  ok('月間目標は今月も入社した月も空のまま', s3.master.targets[`${nid}|2026-12`] == null && s3.master.targets[`${nid}|2027-01`] == null);
  ok('試作の新人の月間目標は変えない（岡 美月は11件）', s3.master.targets['t24|2026-12'] === undefined || s3.master.targets['t24|2026-12'] === 11);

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
    ok('左の一覧は課ごとだけで、切り替えは無い', (await pg.locator('.sgrp').count()) === 0 && (await pg.locator('.plist .pgx[data-g^="dept:"]').count()) >= 2);
    const g0 = await pg.evaluate(() => ({ n: document.querySelectorAll('.plist .pgx').length, open: document.querySelectorAll('.plist .pgx.open').length, vis: [...document.querySelectorAll('.plist .pp')].filter((a) => a.getClientRects().length).length, sym: /[▶▼★→■]/.test(document.querySelector('.plist').innerText), svg: document.querySelectorAll('.plist .gbt svg.car').length }));
    ok(`開いた直後は箱が開いていて、全員の氏名が出る（箱${g0.n}個）。見出しの印は小さな図形`, g0.n >= 2 && g0.open === g0.n && g0.vis === 8 && !g0.sym && g0.svg === g0.n);
    const shutAll = async () => { await pg.evaluate(() => { let b; while ((b = document.querySelector('.plist .pgx.open :is(.gcbtn, button.gbt)'))) b.click(); }); await H.w(200); };
    await shutAll(); ok('箱は1つずつ閉じられる', (await pg.locator('.plist .pgx.open').count()) === 0);
    const h0 = await pg.locator('.plist .pgx .gbt').first().innerText();
    await pg.locator('.plist .pgx :is(.gcbtn, button.gbt)').first().click(); await H.w(200);
    const op = await pg.evaluate(() => { const s = document.querySelector('.plist .pgx.open'); return s ? { n: [...s.querySelectorAll('.pp')].filter((a) => a.getClientRects().length).length, c: s.querySelector('.gc').textContent, exp: s.querySelector(':is(.gcbtn, button.gbt)').getAttribute('aria-expanded') } : null; });
    ok(`箱の見出し（${h0.replace(/\s+/g, ' ')}）を押すと、その下に氏名が並ぶ`, !!op && op.n >= 1 && op.c === op.n + '名' && op.exp === 'true');
    await pg.reload(); await H.w(300);
    ok('開いた箱は再読み込みしても開いたまま（各自のブラウザに覚える）', (await pg.locator('.plist .pgx.open').count()) === 1 && Object.keys((await st()).ui.closedGroups).length === g0.n - 1);
    await pg.fill('#srchq', '藤井'); await H.w(200);
    ok('検索すると当てはまる人の箱が開き、ほかの箱は隠れる', (await pg.locator('.plist .pp:visible').count()) === 1 && (await pg.locator('.plist .pgx:visible').count()) === 1);
    await pg.fill('#srchq', ''); await H.w(200);
    const clip = await pg.evaluate(() => { const s = document.querySelector('.side').getBoundingClientRect(); return s.left >= 0 && [...document.querySelectorAll('.side button, .side a, .side .gbt')].filter((e) => e.getClientRects().length).every((e) => e.getBoundingClientRect().left >= s.left - 0.5) && document.documentElement.scrollWidth <= innerWidth + 1; });
    ok('左の欄の左端が切れていない・横スクロールなし', clip);
  } else {
    ok('スマホでは引き出しの一覧のまま', (await pg.locator('.sgrp').count()) === 0 && (await pg.locator('.plist').isVisible()));
  }
  // 録音データ
  await H.go('#id=t21&tab=now'); await H.w(200);
  ok('今週の面談に「録音データ」の欄がある', (await pg.locator('#recsec h3').innerText()) === '録音データ');
  ok('保存容量の目安が「（無料枠）」なしで出る', /^保存容量の目安：\d+\.\d MB \/ 1,024 MB$/.test(await pg.locator('#recsec .rcap span').first().innerText()) && !(await pg.locator('body').innerText()).includes('無料枠'));
  const L = () => pg.locator('#recsec .rci'), boxes = async () => Object.values((await st()).recBoxes), T1 = '[data-rnew="title"]', U1 = '[data-rnew="url"]', say = () => pg.locator('#toast').innerText();
  ok('箱の追加・チェック・面談実施者・課の欄は無く、タイトル・音声ファイル・URLがそのまま並ぶ', (await pg.locator('#recsec [data-a="recAdd"], #recsec input[type=checkbox], #recsec .rbx, #recsec .rchips, #recsec [data-a2="recDept"], #recsec [data-f="interviewer"], #recsec [data-f="dept"]').count()) === 0 && (await pg.locator('#recsec .radd').count()) === 1 && (await pg.locator('.rpick').innerText()).trim() === '音声ファイルを選ぶ' && (await pg.locator('#recsec [data-a="recUrl"]').innerText()) === 'URLを追加' && !(await pg.locator('#recsec').innerText()).includes('箱'));
  ok('タイトルの案内に、具体例が無い', (await pg.locator(T1).getAttribute('placeholder')) === 'タイトル（あとで見分けられる短い名前）');
  ok('開いただけでは、共有データに何も作らない', (await boxes()).length === 0);
  // 1回の操作で登録
  await pg.fill(T1, '12/17 ロープレ振り返り');
  await pg.locator('input.rfile').setInputFiles({ name: 'roleplay-1217.wav', mimeType: 'audio/wav', buffer: wavBuf() });
  await pg.waitForSelector('#recsec .rci .rk.f', { timeout: 5000 }).catch(() => {}); await H.w(500);
  let bx = await boxes();
  ok('タイトルを書いてファイルを選ぶだけで登録でき、ファイル名・MB・記入者・日時が出る', (await L().count()) === 1 && (await L().locator('.rbt').inputValue()) === '12/17 ロープレ振り返り' && /roleplay-1217\.wav/.test(await L().innerText()) && /0\.0 MB/.test(await L().locator('.rs').innerText()) && /片桐 \d+\/\d+\(.\) \d\d:\d\d/.test(await L().locator('.rby').innerText()));
  ok('共有データには以前と同じ形で1件だけ残り、タイトルの欄は空に戻る', bx.length === 1 && bx[0].title === '12/17 ロープレ振り返り' && bx[0].traineeId === 't21' && (await pg.inputValue(T1)) === '');
  await L().locator('[data-a="recPlay"]').click(); await H.w(400);
  ok('「再生」を押すと、その行に再生バーが出る（押したときだけ読み込む）', await pg.evaluate(() => { const a = document.querySelector('#recsec .rci audio'); return !!a && a.controls && a.src.startsWith('blob:'); }));
  const [dl] = await Promise.all([pg.waitForEvent('download'), L().locator('[data-a="recSave"]').click()]);
  ok('「保存」で、元のファイル名のまま手元に保存できる', dl.suggestedFilename() === 'roleplay-1217.wav');
  await pg.locator('input.rfile').setInputFiles({ name: 'big.mp3', mimeType: 'audio/mpeg', buffer: Buffer.alloc(25 * 1024 * 1024 + 10) }); await H.w(500);
  ok('25MBを超える音声は保存せず、トリミングかURLを案内する。空の記録も残さない', (await L().count()) === 1 && /25MBを超える音声は保存できません/.test(await say()) && (await boxes()).length === 1);
  await pg.fill(U1, 'javascript:alert(1)'); await pg.click('[data-a="recUrl"]'); await H.w(200);
  ok('javascript: などのURLは追加せず、空の記録も残さない', (await L().count()) === 1 && (await boxes()).length === 1);
  await pg.fill(T1, '同行の録音'); await pg.fill(U1, 'https://drive.google.com/file/d/abc/view'); await pg.press(U1, 'Enter'); await H.w(700);
  const ln = L().locator('a');
  ok('URLを追加すると「リンクを開く」で別のタブに開く', (await ln.count()) === 1 && (await ln.innerText()) === 'リンクを開く' && (await ln.getAttribute('target')) === '_blank' && (await ln.getAttribute('rel')) === 'noopener noreferrer' && (await ln.getAttribute('href')) === 'https://drive.google.com/file/d/abc/view' && (await pg.inputValue(U1)) === '');
  // ドラッグと貼り付け
  const give = (sel, ev, files, text) => pg.evaluate(([q, e, fs1, tx]) => { const d = new DataTransfer(); fs1.forEach(([n, t]) => d.items.add(new File([new Uint8Array(900)], n, { type: t }))); if (tx) d.setData('text', tx); const x = e === 'paste' ? new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true }) : new DragEvent(e, { dataTransfer: d, bubbles: true, cancelable: true }); document.querySelector(q).dispatchEvent(x); return x.defaultPrevented; }, [sel, ev, files, text || '']);
  await pg.fill(T1, 'ドラッグの録音'); await give(T1, 'drop', [['one.mp3', 'audio/mpeg']]); await H.w(900);
  ok('タイトルを書いている途中にファイルを落としても、すぐ一覧に出て、書く位置は欄に残る', (await L().count()) === 3 && (await L().locator('.rbt').evaluateAll((e) => e.map((x) => x.value))).includes('ドラッグの録音') && (await pg.inputValue(T1)) === '' && await pg.evaluate((q) => document.activeElement === document.querySelector(q), T1));
  await L().filter({ hasText: 'one.mp3' }).locator('[data-a="recDel"]').click(); await pg.locator('.modal [data-m="ok"]').click(); await H.w(700);
  await give('.radd', 'drop', [['drop-a.mp3', 'audio/mpeg'], ['drop-b.m4a', 'audio/mp4']]); await H.w(900);
  ok('枠にドラッグした複数の音声が、1件ずつファイル名のタイトルで登録される', (await L().count()) === 4 && (await L().locator('.rbt').evaluateAll((e) => e.map((x) => x.value))).filter((x) => /^drop-[ab]$/.test(x)).length === 2 && (await boxes()).length === 4);
  const pf = await give('body', 'paste', [['paste.wav', 'audio/wav']]); await H.w(700);
  ok('音声ファイルを貼り付けると登録される', pf && (await L().count()) === 5);
  const pu = await give('.radd', 'paste', [], 'https://example.com/pasted'); await H.w(700);
  ok('枠を選んでURLを貼り付けると登録される', pu && (await L().count()) === 6 && (await L().locator('a[href="https://example.com/pasted"]').count()) === 1);
  const keep = [await give(T1, 'paste', [], 'https://example.com/x'), await (async () => { if (!mobM(pg)) return give('.cw.aside textarea', 'paste', [], 'https://example.com/x'); await pg.click('.mtab'); await H.w(200); const r = await give('.cw.aside textarea', 'paste', [], 'https://example.com/x'); await pg.click('[data-a="memoClose"]'); return r; })(), await give('body', 'paste', [], 'https://example.com/x'), await give('body', 'paste', [['a.png', 'image/png']])]; await H.w(400);
  ok('文字の欄への貼り付けや、枠の外のURL・画像の貼り付けでは登録しない', keep.every((x) => !x) && (await L().count()) === 6);
  // タイトルをその場で直す
  const row = (u) => L().filter({ has: pg.locator(`a[href="${u}"]`) }), GD = 'https://drive.google.com/file/d/abc/view';
  await row(GD).locator('.rbt').fill('同行後の振り返り'); await pg.keyboard.press('Enter'); await H.w(900);
  await pg.reload(); await H.w(600);
  ok('タイトルを一覧で直すと、再読み込みしても残る', (await L().count()) === 6 && (await row(GD).locator('.rbt').inputValue()) === '同行後の振り返り');
  ok('録音データの欄に禁止記号・「＋」・時間の表記がなく、横スクロールも出ない', !(await pg.evaluate(BADSCAN)) && await H.noHScroll());
  // 確認つきの削除
  await row(GD).locator('[data-a="recDel"]').click(); await H.w(200);
  const md = await pg.locator('.modal').innerText();
  ok('削除の前に、タイトルと確認（キャンセル・削除する）を出す', md.includes('同行後の振り返り') && (await pg.locator('.modal [data-m="no"]').innerText()) === 'キャンセル' && (await pg.locator('.modal [data-m="ok"]').innerText()) === '削除する');
  await pg.locator('.modal [data-m="no"]').click(); await H.w(200);
  ok('キャンセルすると何も消えない', (await L().count()) === 6);
  await row(GD).locator('[data-a="recDel"]').click(); await pg.locator('.modal [data-m="ok"]').click(); await H.w(900);
  ok('削除するとその1件だけが消え、ほかは残る', (await L().count()) === 5 && (await row(GD).count()) === 0 && (await boxes()).length === 5);
  // 以前の「箱」（1つの箱に2件、メモつき。空の箱）と、箱の情報が無い録音
  const old = { traineeId: 't22', title: '以前の箱', interviewer: '原', dept: '1課', memo: '以前のメモ', createdBy: '原', createdByEmail: '', createdAt: '2026-12-10T10:00', updatedBy: '', updatedByEmail: '', updatedAt: '' };
  await pg.evaluate(async (o) => { const R = window.MV.createLocalRecordings(); await R.addUrl({ ...o, boxId: 'rbold' }, 'https://example.com/o1', '1件目'); await R.addUrl({ ...o, boxId: 'rbold', title: '' }, 'https://example.com/o2', '2件目'); await R.addUrl({ ...o, boxId: 'rbgone', title: '箱の無い録音' }, 'https://example.com/o3', ''); const k = 'merveille-weekly-mtg:v2', s = JSON.parse(localStorage.getItem(k)), { createdByEmail, updatedByEmail, ...b } = o; s.recBoxes.rbold = { id: 'rbold', ...b, log: [{ f: 'memo', name: '原', ts: '2026-12-10T10:05', prev: '', next: '以前のメモ' }] }; s.recBoxes.rbempty = { id: 'rbempty', ...b, title: '空の箱', memo: '空の箱のメモ', log: [] }; addEventListener('pagehide', () => localStorage.setItem(k, JSON.stringify(s))); }, old);
  await H.w(900); await pg.reload(); await H.w(500); const b0 = JSON.stringify((await st()).recBoxes.rbold);
  await H.go('#id=t22&tab=now'); await H.w(500);
  const o1 = 'https://example.com/o1', o2 = 'https://example.com/o2', o3 = 'https://example.com/o3', memos = () => pg.locator('#recsec .rme').evaluateAll((e) => e.map((x) => x.value).sort().join('|'));
  ok('以前の箱の録音は、箱の表題をタイトルとして全件が同じ一覧に出る。1件ごとの名前も読める', (await L().count()) === 4 && (await row(o1).locator('.rbt').inputValue()) === '以前の箱' && (await row(o1).innerText()).includes('1件目') && (await row(o2).innerText()).includes('2件目') && (await row(o3).locator('.rbt').inputValue()) === '箱の無い録音');
  ok('以前のメモと、録音の入っていない箱も失われず1度ずつ出る。見ただけでは書き換えない', (await memos()) === ['以前のメモ', '空の箱のメモ'].sort().join('|') && JSON.stringify((await st()).recBoxes.rbold) === b0);
  await row(o1).locator('.rbt').fill('直した1件目'); await H.blur(); await H.w(500);
  await row(o3).locator('.rbt').fill('直した3件目'); await H.blur(); await H.w(900); await pg.reload(); await H.w(600);
  const ro = (await st()).recBoxes;
  ok('以前の箱でも1件だけタイトルを直せて、もう1件・箱の表題・メモ・記録は変わらない', (await row(o1).locator('.rbt').inputValue()) === '直した1件目' && (await row(o2).locator('.rbt').inputValue()) === '以前の箱' && (await row(o3).locator('.rbt').inputValue()) === '直した3件目' && ro.rbold.title === '以前の箱' && ro.rbold.memo === '以前のメモ' && ro.rbold.interviewer === '原' && ro.rbold.log[0].next === '以前のメモ');
  await row(o1).locator('[data-a="recDel"]').click(); await pg.locator('.modal [data-m="ok"]').click(); await H.w(700);
  ok('以前の箱の1件を消しても、同じ箱のもう1件とメモは残る', (await L().count()) === 3 && (await row(o2).count()) === 1 && (await memos()).includes('以前のメモ') && !!(await st()).recBoxes.rbold);
  await row(o2).locator('[data-a="recDel"]').click(); const mm = await pg.locator('.modal').innerText(); await pg.locator('.modal [data-m="ok"]').click(); await H.w(700);
  ok('最後の1件を消すときは、メモも消えると伝えてから消す', mm.includes('一緒に書いてあるメモ') && (await L().count()) === 2 && !(await st()).recBoxes.rbold);
  await H.go('#id=t21&tab=now'); await H.w(300);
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
  await pg.selectOption('#memo [data-a2="comBlk"]', 'ana'); await pg.click('#memo textarea');
  ok('メモの対象の欄を選べる', (await pg.locator('#memo [data-a2="comBlk"]').inputValue()) === 'ana');
  await pg.keyboard.type('課題の書き方を次回そろえる'); await pg.keyboard.press('Control+Enter'); await H.w(300);
  ok('書き込んだメモに「課題・解決策」の印が付く', (await pg.locator('#memo .ci').last().locator('.cbk').innerText()) === '課題・解決策');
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

/* T-28：改行がそのまま残る、課題・解決策と教育担当者の振り返りの意図・背景、振り返りを翌週のアクションプランの上に */
async function t28(b, width) {
  const H = await open(b, width, `改行と意図${width}`);
  const { pg, ok } = H;
  await H.reset();
  await H.person('土屋 莉子');
  const st = () => pg.evaluate(() => JSON.parse(localStorage.getItem('merveille-weekly-mtg:v2')));
  ok('「課題・MTGメモ」の表記は残っていない', !(await pg.locator('.now > .nm')[mobM(pg) ? 'textContent' : 'innerText']()).includes('課題・MTGメモ'));
  ok('課題・解決策の5項目に、書く観点の案内が出る', (await pg.locator('#anasec .pre .ce[data-ph$="書く"]').count()) === 5);
  const chg = pg.locator('[data-b="wk.t04|2026-12-13.pre.evid"]');
  await chg.click(); await pg.keyboard.press('Control+A'); await pg.keyboard.type('2222'); await pg.keyboard.press('Enter'); await pg.keyboard.type('3333'); await H.blur();
  const gap = pg.locator('[data-b="wk.t04|2026-12-13.pre.gap"]');
  await gap.click(); await pg.keyboard.press('Control+A'); await pg.keyboard.type('1行目の事実'); await pg.keyboard.press('Enter'); await pg.keyboard.type('2行目の事実'); await H.blur();
  await H.w(500);
  const w = (await st()).wk['t04|2026-12-13'];
  ok('Enterで改行でき、改行のまま保存される（課題・解決策）', w.pre.evid === '2222\n3333' && w.pre.gap === '1行目の事実\n2行目の事実');
  await pg.reload(); await H.w(300); await H.person('土屋 莉子'); await mView(pg, '2');
  const two = await pg.evaluate(() => ['wk.t04|2026-12-13.pre.evid', 'wk.t04|2026-12-13.pre.gap'].map((b) => { const e = document.querySelector('[data-b="' + b + '"]'); const lh = parseFloat(getComputedStyle(e).lineHeight) || 20; return e.innerText.includes('\n') && getComputedStyle(e).whiteSpace === 'pre-wrap' && e.getBoundingClientRect().height > lh * 1.6; }));
  ok('再読み込みしても2行のまま出る（空白にならない）', two.every(Boolean));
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
  await H.go('#id=t22&tab=trend'); await H.w(300);
  ok('推移には月間カレンダー（出勤・契約）が開いた状態で出る', (await pg.locator('#mcal.mcalw h3').innerText()).includes('月間カレンダー（出勤・契約）') && (await pg.locator('#mcal .mcg').isVisible()));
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
    ok('箱の整理は課・部署だけで、主担当は無い', (await pg.locator('#boxorgm [data-bx="tab"]').count()) === 0 && !(await pg.locator('#boxorgm').innerText()).includes('主担当'));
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
  // つかんで少し動かしてから落とし先へ運ぶ（落とし先が一覧の外にあると、dragTo ではほとんど動かずに離してしまう）
  const dnd = async (srcSel, dstSel) => {
    const src = pg.locator(srcSel).first(), dst = pg.locator(dstSel).first(), mid = async (l) => { const r = await l.boundingBox(); return [r.x + r.width / 2, r.y + r.height / 2]; };
    await src.scrollIntoViewIfNeeded(); const [x, y] = await mid(src);
    await pg.mouse.move(x, y); await pg.mouse.down(); await pg.mouse.move(x + 20, y + 10, { steps: 3 });
    await dst.scrollIntoViewIfNeeded(); await pg.mouse.move(...await mid(dst), { steps: 4 }); await pg.mouse.move(...await mid(dst)); await pg.mouse.up();
  };
  await H.reset();
  if (!mobile) {
    await H.go('#id=t21&tab=now'); await H.w(300);
    const heads = () => pg.locator('.plist .pgx .gl').allInnerTexts();
    ok('左枠に「箱を追加」があり、ドラッグの説明文は初期の幅では出ない', !(await pg.locator('.plist .dhint').isVisible()) && (await pg.locator('.side .boxadd').innerText()) === '箱を追加');
    ok(`人がいない試作の選択肢（インハウスなど）は左の一覧に出ない（${(await heads()).join('・')}）`, !(await heads()).some((x) => ['インハウス（自社）', 'インハウス（代理店）', 'アウト（代理店）'].includes(x)));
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
    await pg.locator('.grin').fill('新人A組'); await pg.locator('#mvsec h3').first().click({ delay: 80 }); await H.w(400);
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

/* 権限：管理者とリーダー。招待での指定、切り替え、最初の管理者と自分の保護、追加した管理者とリーダーの画面 */
async function roles(b, width) {
  const tag = `権限${width}`, ok = okf(tag), OW = 'akatagiri@mellow-jp.biz', SUB = 'sub@example.com', LEAD = 'lead@example.com', OLD = 'old@example.com';
  const { ctx, pg } = await page(b, { width, user: OW, tag });
  const boot = async (p, h = '') => { await p.goto(`${ORIGIN}/index.html${h}`); await p.waitForTimeout(1200); };
  await pg.goto(`${ORIGIN}/index.html`); await pg.evaluate((e) => localStorage.setItem('__fakefs', JSON.stringify({ ['invites/' + e]: { email: e, name: '以前の人', invitedAt: 1, invitedBy: 'akatagiri@mellow-jp.biz' } })), OLD); await pg.reload(); await pg.waitForTimeout(1200);
  const inv = async (p) => { await p.evaluate(() => { location.hash = '#invites'; }); await p.waitForTimeout(500); }, row = (p, e) => p.locator(`.ivr[data-em="${e}"]`), kind = (p, e) => row(p, e).locator('.ivk').innerText();
  const chip = (p) => p.locator('.uchip em'), fits = async (p) => { await mView(p, 'side'); return p.evaluate(() => { const r = document.querySelector('.uchip em').getBoundingClientRect(); return r.width > 0 && r.right <= innerWidth && document.documentElement.scrollWidth <= innerWidth + 1; }); };
  ok('最初の管理者のヘッダーに「管理者」と出て、画面に収まる', (await chip(pg).innerText()) === '管理者' && await fits(pg));
  await inv(pg);
  ok('権限の違いを、画面の上で説明する', (await pg.locator('#invites .ivs').first().getAttribute('id')) === 'roleinfo' && (await pg.locator('#roleinfo li').count()) === 2 && !/[A-Za-z★→■▶※⇒●◆＋]/.test((await pg.locator('#roleinfo').innerText()).replace(/AI/g, '')));
  ok('権限の無い以前の招待は「リーダー」として出る', (await kind(pg, OLD)) === 'リーダー');
  const sel = pg.locator('[data-iv="role"]');
  ok('招待の権限は2つから選べ、最初は「リーダー」', (await sel.locator('option').allInnerTexts()).join('|') === 'リーダー（面談の記録・AI壁打ち）|管理者（メンバー管理・人の削除・壁打ち前比較も可）' && (await sel.inputValue()) === 'leader');
  const addM = async (p, e, n, r) => { await p.fill('[data-iv="email"]', e); await p.fill('[data-iv="name"]', n); await p.selectOption('[data-iv="role"]', r); await p.click('[data-a="invAdd"]'); await p.waitForTimeout(500); };
  await addM(pg, SUB, '管理の人', 'admin'); const back = await sel.inputValue(); await addM(pg, LEAD, '現場の人', 'leader'); const f1 = await fsGet(pg);
  ok('管理者とリーダーを選んで招待でき、追加のあとは「リーダー」に戻る', f1['invites/' + SUB].role === 'admin' && f1['invites/' + LEAD].role === 'leader' && (await kind(pg, SUB)) === '管理者' && (await kind(pg, LEAD)) === 'リーダー' && back === 'leader');
  if (process.env.SHOT) await pg.locator('#invites').screenshot({ path: `${process.env.SHOT}/ro_${width}.png` });
  ok('招待の画面で横スクロールが出ない', await fits(pg));
  const sw = async (p, e, yes = true) => { await row(p, e).locator('[data-a="invRole"]').click(); await p.waitForTimeout(150); const t = await p.locator('.mdl').innerText(); await p.click(`.mdl [data-m="${yes ? 'ok' : 'no'}"]`); await p.waitForTimeout(500); return t; };
  const m0 = await sw(pg, OLD, false), k0 = await kind(pg, OLD); const m1 = await sw(pg, OLD); const g1 = (await fsGet(pg))['invites/' + OLD];
  ok('確かめてから管理者に変えられる。やめると変わらず、変えても名前や招待の記録は残る', m0.includes('以前の人を管理者に変更しますか') && k0 === 'リーダー' && m1 === m0 && g1.role === 'admin' && g1.name === '以前の人' && g1.invitedAt === 1 && (await kind(pg, OLD)) === '管理者');
  const m2 = await sw(pg, OLD);
  ok('リーダーに戻せる', m2.includes('以前の人をリーダーに変更しますか') && (await fsGet(pg))['invites/' + OLD].role === 'leader' && (await kind(pg, OLD)) === 'リーダー');
  // 画面のボタンを使わず、直接呼び出したとき
  const force = async (p, a, e, v = '') => { await p.evaluate(([x, y, z]) => { const n = document.createElement('button'); n.dataset.a = x; n.dataset.em = y; n.dataset.v = z; document.getElementById('app').append(n); n.click(); n.remove(); }, [a, e, v]); await p.waitForTimeout(200); const n = await p.locator('.modal').count(); if (n) await p.click('.mdl [data-m="no"]'); return n; };
  ok('最初の管理者は外せず、リーダーにも変えられない', (await row(pg, OW).innerText()).includes('外せません') && (await row(pg, OW).locator('[data-a="invDel"], [data-a="invRole"]').count()) === 0 && (await force(pg, 'invDel', OW)) + (await force(pg, 'invRole', OW, 'leader')) === 0);
  // 追加した管理者
  const { pg: pa } = await page(b, { ctx, width, user: SUB, name: 'G名', tag: `${tag}・管理者` }); await boot(pa, '#p/t22/now');
  ok('追加した管理者は「管理者」と出て、人の削除・氏名紐付け・招待・選択削除が使える', (await chip(pa).innerText()) === '管理者' && (await pa.locator('[data-a="delPpl"]').count()) === 1 && (await pa.locator('[data-a="mvMap"]').count()) === 1 && (await pa.locator('.snav a[href="#invites"]').count()) === 1 && (await pa.locator('.pck').count()) > 0 && (await pa.locator('.acct .me').innerText()).trim() === '管理の人');
  await inv(pa);
  ok('追加した管理者は、最初の管理者と自分を外せず、自分をリーダーにできない', (await row(pa, OW).locator('[data-a="invDel"], [data-a="invRole"]').count()) === 0 && (await row(pa, SUB).locator('[data-a="invDel"], [data-a="invRole"]').count()) === 0 && (await row(pa, SUB).innerText()).includes('自分の権限は変えられません') && (await force(pa, 'invDel', SUB)) + (await force(pa, 'invRole', SUB, 'leader')) + (await force(pa, 'invDel', OW)) === 0);
  await addM(pa, 'new@example.com', '', 'leader'); const f2 = (await fsGet(pa))['invites/new@example.com'];
  ok('追加した管理者も招待でき、だれが招待したかが残る', f2.role === 'leader' && f2.invitedBy === SUB);
  await row(pa, 'new@example.com').locator('[data-a="invDel"]').click(); await pa.click('.mdl [data-m="ok"]'); await pa.waitForTimeout(500);
  ok('追加した管理者も、ほかの人の招待を外せる', !(await fsGet(pa))['invites/new@example.com']);
  // リーダー（権限の無い以前の招待も同じ）。壁打ち前の入力は、管理者にだけ届く
  await pa.evaluate(() => { const f = JSON.parse(localStorage.getItem('__fakefs')), g = JSON.parse(f['appState/main'].data).master.gen || '', x = { kind: 'coach', traineeId: 't22', week: '2026-12-13', gen: g, at: '2026-12-16T10:00', by: '見本', byEmail: 'x' }; f['aiCoachLogs/a00000000001'] = { ...x, res: JSON.stringify({ review: ['確認'], points: [], questions: ['問い'], plans: [] }) }; f['aiBeforeLogs/a00000000001'] = { ...x, before: JSON.stringify({ issue: '押す前の課題' }) }; localStorage.setItem('__fakefs', JSON.stringify(f)); });
  await boot(pa, '#p/t22/now'); await pa.reload(); await pa.waitForTimeout(1200);
  ok('追加した管理者は、壁打ち前の入力を見比べられる', (await pa.locator('.aia').count()) === 1 && (await pa.locator('#aicmp').textContent()).includes('押す前の課題'));
  await pg.evaluate((e) => { const f = JSON.parse(localStorage.getItem('__fakefs')); delete f['invites/' + e].role; localStorage.setItem('__fakefs', JSON.stringify(f)); }, OLD);
  const none = async (p) => (await chip(p).innerText()) === 'リーダー' && (await p.locator('[data-a="delPpl"], [data-a="mvMap"], [data-a="reset"], .snav a[href="#invites"], .pck, .aia, #aicmp').count()) === 0 && (await p.locator('[data-a="addT"]').count()) === 1 && (await p.locator('.snav a[href="#ended"]').count()) === 1 && await fits(p);
  for (const [e, n] of [[LEAD, 'リーダー'], [OLD, '権限の無い以前の招待']]) {
    const { pg: pl } = await page(b, { ctx, width, user: e, tag: `${tag}・${n}` }); await boot(pl, '#p/t22/now');
    ok(`${n}は「リーダー」と出て、壁打ちの返答は読めるが、主担当でない人の壁打ちはできず、管理者用の操作と見比べは出ない`, await none(pl) && (await pl.locator('.aic').count()) === 1 && (await pl.locator('#aibtn').count()) === 0 && (await pl.locator('#rolock').count()) === 1 && !(await pl.content()).includes('押す前の課題'));
    await pl.close();
  }
  await ctx.close();
  // ローカル確認モードのリーダー
  const H = await open(b, width, `${tag}・ローカル`); const adm = await chip(H.pg).innerText();
  await H.pg.goto(`${BASE}&role=leader#p/t22/now`); await H.w(500);
  ok('?localtest=1 は管理者、&role=leader を付けるとリーダーで開く', adm === '管理者' && await none(H.pg));
  await H.go('#invites'); const calls = []; for (const a of ['delPpl', 'mvMap', 'reset', 'blank', 'invAdd', 'invDel', 'invRole']) calls.push(await force(H.pg, a, LEAD, 'admin'));
  ok('リーダーは、招待の画面を開けず、直接呼び出しても管理者用の操作はできない', (await H.pg.locator('#invites').count()) === 0 && calls.every((x) => x === 0));
  await H.pg.goto(`${BASE}#invites`); await H.w(500); await addM(H.pg, SUB, '管理の人', 'admin'); await sw(H.pg, SUB); await H.pg.reload(); await H.w(500);
  ok('ローカル確認の仮の一覧でも、権限を選んで追加し、切り替えられる', (await kind(H.pg, SUB)) === 'リーダー');
  await H.ctx.close();
}

/* 組織と計画：本社、課、グループ、氏名の階層。計画の入力、チームリーダー、メンバーの追加、集計、権限、以前のデータとの共存 */
async function orgTree(b, width) {
  const H = await open(b, width, `組織${width}`), { pg, ok } = H, K = 'merveille-weekly-mtg:v2', st = () => pg.evaluate(() => JSON.parse(JSON.stringify(window.MV.app.state())));
  await H.reset(); const s0 = await st();
  const same = (s) => ['wk', 'prom', 'pres', 'com', 'recBoxes'].every((k) => JSON.stringify(s[k]) === JSON.stringify(s0[k]));
  await pg.click('.orgnav a'); await H.w(200);
  ok('左の「組織と計画」から開ける。組織が無いうちは、開いただけでは共有データに何も足さない', (await H.nav()) === 'org' && (await pg.locator('#orgp h1').innerText()) === '組織と計画' && (await pg.locator('#orgp .empty-note').count()) === 1 && !(await st()).master.org);
  const nd = (n) => pg.locator('li[data-node]').filter({ has: pg.locator(':scope > .ob .ogt b', { hasText: new RegExp(`^${n}$`) }) }).last().locator(':scope > .ob'), sub = async () => { await pg.click('.ogf [type="submit"]'); await H.w(150); }, cell = async (r, l) => (await r.locator(`[data-l="${l}"]`).innerText()).replace(/\s+/g, ''), per = (n) => pg.locator('.om', { hasText: n }), err = () => pg.locator('.ogf .merr').innerText();
  const add = async (l, n) => { await l.click(); await pg.fill('.ogf [name="name"]', n); await sub(); };
  await add(pg.locator('.oph2 [data-a="orgAdd"]'), '見本本社'); await add(nd('見本本社').locator('[data-kind="dept"]'), '見本1課'); await add(nd('見本本社').locator('[data-kind="dept"]'), '見本2課'); await add(nd('見本1課').locator('[data-kind="group"]'), 'Aグループ'); await add(nd('見本1課').locator('[data-kind="group"]'), 'Bグループ');
  const lv = await pg.evaluate(() => { const N = Object.values(window.MV.app.state().master.org.nodes), f = (n) => N.find((x) => x.name === n); return f('見本1課').parent === f('見本本社').id && f('Aグループ').parent === f('見本1課').id && f('見本本社').parent === ''; });
  ok('本社の下に課、課の下にグループを作れる。本社に直接メンバーは足せない', lv && (await nd('見本本社').locator('[data-a="orgMemAdd"]').count()) === 0 && (await nd('Aグループ').locator('[data-a="orgAdd"]').count()) === 0);
  await nd('見本1課').locator('[data-kind="group"]').click(); await sub(); const e0 = await err(); await pg.fill('.ogf [name="name"]', 'Aグループ'); await sub(); const e1 = await err(); await pg.click('.ogf [data-m="no"]');
  ok('名前が空のときと、同じ課に同じ名前のグループがあるときは追加しない', e0.includes('名前を入れて') && e1.includes('すでにあります') && (await pg.locator('li[data-node]').count()) === 5);
  // メンバー：登録済みの人、新しい人（複数行）、課の直下
  await nd('Aグループ').locator('[data-a="orgMemAdd"]').click(); await pg.locator('.ogl label', { hasText: '藤井 蓮' }).click(); await pg.fill('.ogf [name="names"]', '白石悠\n見本 太郎\n\n見本　太郎'); await sub();
  await nd('見本2課').locator('[data-a="orgMemAdd"]').click(); await pg.fill('.ogf [name="names"]', '岡 美月'); await sub();
  let s = await st(); const nw = Object.values(s.master.added).filter((t) => t.name === '見本 太郎'), nid = nw[0].id;
  ok('登録済みの氏名はその人が入り（空白の違いは区別しない）、無い氏名だけを1人新しく登録する', nw.length === 1 && Object.keys(s.master.added).length === Object.keys(s0.master.added).length + 1 && Object.keys(s.master.org.mem).sort().join() === ['t21', nid, ...(await pg.evaluate(() => window.MV.DataSource.trainees().filter((t) => ['白石 悠', '岡 美月'].includes(t.name)).map((t) => t.id)))].sort().join());
  ok('新しい人は、人を追加と同じくMV日報の即時取得を依頼する。登録済みの人は依頼しない', s.master.mvQueue.length === 1 && s.master.mvQueue[0].tid === nid && /^\d{4}-/.test(s.master.mvQueue[0].at));
  ok('区分は空のまま登録でき「未設定」と出る', nw[0].label === '' && (await per('見本 太郎').locator('.lbl').innerText()) === '未設定');
  await nd('Bグループ').locator('[data-a="orgMemAdd"]').click(); await pg.fill('.ogf [name="names"]', '藤井 蓮'); await sub(); const e2 = await err(); await pg.click('.ogf [data-m="no"]');
  ok('ほかの箱にいる人は、二重に入れずに知らせる', e2.includes('すでに見本本社 見本1課 Aグループにいます'));
  // 人数・実績の合計
  const w = await pg.evaluate(() => { const o = {}; window.MV.DataSource.trainees().forEach((t) => { const m = window.MV.DataSource.mv(t.id, '2026-12'); o[t.name] = m ? m.sum && typeof m.sum.wins === 'number' ? m.sum.wins : (m.days || []).reduce((a, d) => a + (d[3] || 0), 0) : null; }); return o; });
  const a2 = (await cell(nd('Aグループ'), '実績')), n1 = parseInt(await cell(per('藤井 蓮'), '実績'), 10), n2 = parseInt(await cell(per('白石 悠'), '実績'), 10), n3 = parseInt(await cell(per('岡 美月'), '実績'), 10);
  ok(`人数は自動で数え、実績は下の人の獲得を足す（${n1}・${n2}・${n3}）`, n1 === w['藤井 蓮'] && n2 === w['白石 悠'] && n3 === w['岡 美月'] && a2 === `${n1 + n2}件` && (await cell(nd('見本1課'), '実績')) === `${n1 + n2}件` && (await cell(nd('見本本社'), '実績')) === `${n1 + n2 + n3}件` && (await cell(nd('見本本社'), '人数')).startsWith('4名') && (await cell(nd('Aグループ'), '人数')).startsWith('3名') && (await cell(nd('Bグループ'), '人数')).startsWith('0名'));
  // 個人目標の合計を、画面の合計とは別に、1人ずつの値から足す
  const gl = (...n) => pg.evaluate((l) => l.reduce((a, x) => { const D = window.MV.DataSource, t = D.trainees().find((y) => y.name === x); return a + Math.round(D.target(t.id, '2026-12') || 0); }, 0), n), setT = async (n, v) => { await per(n).locator('[data-l="個人目標"] input').fill(String(v)); await H.blur(); await H.w(150); }, goal = async (l) => (await l.locator('.otg').innerText()).trim();
  ok('実績の無い人は0件とせず「-」、だれもいない箱の目標と達成率も「-」', (await cell(per('見本 太郎'), '実績')) === '-' && (await goal(nd('Bグループ'))) === '-' && (await cell(nd('Bグループ'), '達成率')) === '-' && (await cell(nd('Bグループ'), '実績')) === '-');
  // 計画の入力
  const put = async (n, f, v) => { await nd(n).locator(`[data-f="${f}"]`).fill(v); await H.blur(); await H.w(120); };
  await put('見本本社', 'plan', '４０'); await put('見本本社', 'rate', '100%'); await put('Aグループ', 'plan', '19'); await put('Aグループ', 'rate', '33.333'); await put('Aグループ', 'hc', '5');
  s = await st(); const N = (n, x = s) => Object.values(x.master.org.nodes).find((y) => y.name === n);
  ok('計画件数・計画比率・予定人数を月ごとに保存し、全角や記号つきでも読む', JSON.stringify(N('見本本社').m) === '{"2026-12":{"plan":40,"rate":100}}' && JSON.stringify(N('Aグループ').m) === '{"2026-12":{"plan":19,"rate":33.33,"hc":5}}');
  const gA = await gl('藤井 蓮', '白石 悠', '見本 太郎'), gH = gA + await gl('岡 美月');
  ok(`目標は個人目標の合計で、入れた計画件数は使わない。達成率も目標で割る（Aグループ${gA}件、本社${gH}件）`, gA > 0 && gA !== 19 && gH !== 40 && (await goal(nd('Aグループ'))) === `${gA}件` && (await goal(nd('見本1課'))) === `${gA}件` && (await goal(nd('見本本社'))) === `${gH}件` && (await cell(nd('Aグループ'), '達成率')) === ((n1 + n2) / gA * 100).toFixed(2) + '%' && (await cell(nd('見本本社'), '達成率')) === ((n1 + n2 + n3) / gH * 100).toFixed(2) + '%');
  ok('計画件数は「計画（参考）」として小さく残る', (await cell(nd('Aグループ'), '目標')).includes('計画（参考）') && await nd('Aグループ').locator('.orf').first().evaluate((e) => parseFloat(getComputedStyle(e).fontSize) <= 11.5));
  // 目標の値（人は入力欄）と、実績、達成率、着地見込みの縦の中央が、どの行でもそろう
  const level = () => pg.evaluate(() => [...document.querySelectorAll('#orgp .opr:not(.oh)')].map((r) => {
    const mid = (l) => { const c = r.querySelector(`[data-l="${l}"]`); if (!c) return null; const i = l === '個人目標' && c.querySelector('input'), g = document.createRange(); let n; if (i) g.selectNode(i); else { const w = document.createTreeWalker(c, NodeFilter.SHOW_TEXT); while ((n = w.nextNode()) && !n.textContent.trim()); g.selectNodeContents(n); } const q = g.getBoundingClientRect(); return (q.top + q.bottom) / 2; };
    const v = [mid('目標') ?? mid('個人目標'), mid('実績'), mid('達成率'), mid('着地見込み')], p = r.querySelector('.orp'), t = r.querySelector('.otg'), a = p && p.getBoundingClientRect(), b = t && t.getBoundingClientRect(), tag = r.querySelector('.opn').getBoundingClientRect();
    return { d: Math.max(...v) - Math.min(...v), apart: !p || a.left >= b.right || a.top >= b.bottom, fit: [...r.querySelectorAll('.opn .tag, .opn a')].every((e) => e.getBoundingClientRect().right <= tag.right + 1) };
  }));
  const lvOk = (L) => L.length >= 9 && L.every((x) => x.d < 1.5 && x.apart && x.fit), L1 = await level();
  ok(`目標の値は、本社、課、グループ、個人のどの行でも実績や達成率と同じ高さ。計画（参考）と重ならない（差 最大${Math.max(...L1.map((x) => x.d)).toFixed(1)}px）`, lvOk(L1));
  await put('Aグループ', 'plan', '1.5'); const bad = await pg.locator('#toast').innerText();
  ok('整数でない計画件数は保存しない', bad.includes('整数で') && N('Aグループ', await st()).m['2026-12'].plan === 19); await H.go('#org');
  if (!mobileW(width)) { await nd('見本本社').locator('[data-f="plan"]').click(); await pg.keyboard.type('5'); await pg.keyboard.press('Tab'); await H.w(200); ok('Tabで次の欄へ続けて入力できる', (await pg.evaluate(() => document.activeElement.dataset.f)) === 'rate'); await put('見本本社', 'plan', '40'); }
  // チームリーダーと個人目標
  await nd('Aグループ').locator('[data-a="orgEdit"]').click(); const cand = await pg.locator('.ogf [name="lead"] option').allInnerTexts(); await pg.selectOption('.ogf [name="lead"]', { label: '白石 悠' }); await sub();
  ok('リーダーはそのグループのメンバーから1人選べ、先頭に出る', cand.join() === '未設定,藤井 蓮,白石 悠,見本 太郎' && (await pg.locator('.om .tag.ldr').count()) === 1 && (await pg.locator('.om').first().innerText()).includes('白石 悠'));
  await per('見本 太郎').locator('[data-a="orgPer"]').click(); await pg.selectOption('.ogf [name="role"]', 'lead'); await sub();
  ok('別の人をリーダーにすると入れ替わる', N('Aグループ', await st()).lead === nid && (await pg.locator('.om .tag.ldr').count()) === 1);
  await per('見本 太郎').locator('[data-l="個人目標"] input').fill('12'); await H.blur(); await H.w(200); s = await st();
  ok('リーダー本人にも個人目標を入れられ、「月間目標と目標達成基準」と同じ場所に、手で入れた印つきで残る', s.master.targets[`${nid}|2026-12`] === 12 && s.master.targetManual[`${nid}|2026-12`] === true);
  // リーダー：面談・週報の対象から外れ、選ぶとチーム一覧が開く。記録は消えない
  const lst = () => pg.evaluate(() => [...document.querySelectorAll('.psel optgroup:not([label^="リーダー"]) option')].map((o) => o.textContent).join()), sg = (n) => nd(n).locator('.obs i').evaluateAll((e) => e.map((x) => [x.className, parseInt(x.dataset.tip.match(/ (\d+)件/)[1], 10)].join(':')).join()), pick = async (n, v) => { await per(n).locator('[data-a="orgPer"]').click(); await pg.selectOption('.ogf [name="role"]', v); await sub(); }, pc = (a, z) => (a / z * 100).toFixed(2) + '%', AG = () => nd('Aグループ'), ideal = () => AG().evaluate((e) => e.parentNode.classList.contains('ideal')), red = (l) => l.evaluate((e) => { const x = e.querySelector('.red'); return x ? getComputedStyle(x).borderTopWidth === '0px' && getComputedStyle(x).color : ''; });
  const l0 = await lst(), r0 = JSON.stringify((await st()).wk); await pick('藤井 蓮', 'lead'); const l1 = await lst(), rw = per('藤井 蓮');
  ok('リーダーには赤の「リーダー」が付き、面談する人の一覧から外れて「リーダー」にまとまる', (await rw.locator('.tag.ldr').innerText()) === 'リーダー' && await rw.locator('.tag.ldr').evaluate((e) => { const [r, g, b2] = getComputedStyle(e).color.match(/\d+/g).map(Number); return r > g + 60 && r > b2 + 60; }) && (await rw.locator('[data-l="個人目標"] input').count()) === 1 && l0.includes('藤井') && !l1.includes('藤井') && l1.includes('白石') && (await pg.locator('.plist .pp[data-tid="t21"]').count()) === 0 && (await pg.locator('.plist .ldp').allInnerTexts()).join().includes('藤井 蓮'));
  ok('内訳の棒は、メンバーが左、リーダーが右の別の色。メンバー比率を出す', (await sg('Aグループ')) === `c0:${n2},l:${n1}` && (await AG().locator('.obm b').innerText()) === pc(n2, n1 + n2) && (await AG().locator('.obl').innerText()).replace(/\s+/g, '').includes(`白石悠${n2}件${pc(n2, n1 + n2)}`) && (await nd('見本本社').locator('.obm b').innerText()) === pc(n2 + n3, n1 + n2 + n3) && await pg.evaluate(() => { const c = (q) => getComputedStyle(document.querySelector(q)).backgroundColor; return c('.obs i:not(.l)') !== c('.obs i.l'); }));
  const f1 = parseInt(await cell(per('藤井 蓮'), '着地見込み'), 10), f2 = parseInt(await cell(per('白石 悠'), '着地見込み'), 10); const g1 = await gl('藤井 蓮'), g2 = await gl('白石 悠'), rest = f1 + f2 - g1 - 12; await setT('見本 太郎', 12); await setT('白石 悠', Math.max(0, rest) + 1); const rd = await red(AG().locator('[data-l="着地見込み"]')); await setT('白石 悠', 0); await setT('見本 太郎', 0); await setT('藤井 蓮', f1 + f2); const rd2 = await red(AG().locator('[data-l="着地見込み"]')); await setT('藤井 蓮', g1); await setT('白石 悠', g2); await setT('見本 太郎', 12); const ga = g1 + g2 + 12;
  ok('着地見込みは下の人の見込みの合計。目標を下回るときだけ、枠なしの赤字になる', f1 >= n1 && f2 >= n2 && (await cell(AG(), '着地見込み')) === `${f1 + f2}件` && !!rd && rd2 === '');
  ok('課を開くと、下のグループの達成率が横に並ぶ', (await pg.locator('.ocp').count()) === 1 && (await pg.locator('.ocp > div').allInnerTexts()).map((x) => x.replace(/\s+/g, '')).join() === `Aグループ${pc(n1 + n2, ga)},Bグループ-` && await pg.locator('.ocp > div').evaluateAll((e) => Math.abs(e[0].getBoundingClientRect().top - e[1].getBoundingClientRect().top) < 1 && e[1].getBoundingClientRect().left > e[0].getBoundingClientRect().right));
  // チーム一覧
  const kv = async () => (await pg.locator('#teamp .tkv > div').allInnerTexts()).map((x) => x.replace(/\s+/g, '')).join();
  await rw.locator('a').click(); await H.w(200); const tk = `目標${ga}件,現状${n1 + n2}件,達成率${pc(n1 + n2, ga)},着地見込み${f1 + f2}件`;
  ok('リーダーを押すと週報ではなくチーム一覧が開き、本人の目標と実績、グループの合計、内訳、メンバーの順に並ぶ', (await pg.locator('#teamp').count()) === 1 && (await pg.locator('.bh, .bb, #promsec').count()) === 0 && (await kv()).endsWith(tk) && /^目標\d+件,現状/.test(await kv()) && (await pg.locator('#teamp .obm b').innerText()) === pc(n2, n1 + n2) && (await pg.locator('#teamp a.otm').count()) === 2 && (await pg.locator('#teamp input:not(#nxsec input), #teamp textarea').count()) === 0 && await pg.evaluate(() => { const y = (q) => document.querySelector(q).getBoundingClientRect().top; return y('#teamp .tkv') < y('#teamp .tgr') && y('#teamp .tgr') < y('#teamp .tml'); }));
  ok('チーム一覧も横スクロールが出ず、禁止記号がない', await H.noHScroll() && !(await pg.evaluate(BADSCAN)) && await pg.evaluate(() => [...document.querySelectorAll('.otm')].every((r) => { const c = [...r.querySelectorAll('[data-l]')].map((e) => { const g = document.createRange(); g.selectNodeContents(e); return g.getBoundingClientRect(); }); return c.every((x, i) => !i || x.left >= c[i - 1].right - 1 || x.top >= c[i - 1].bottom - 1); })));
  const tp = await pg.evaluate(() => { const S = window.MV.app.state(), id = window.MV.DataSource.trainees().find((t) => t.name === '白石 悠').id, w = S.ui.week, row = (n) => [...document.querySelectorAll('#teamp a.otm')].find((x) => x.innerText.includes(n)), a = row('白石 悠').querySelector('.tpl').innerText, b = row('見本 太郎').querySelector('.tpl'), ps = Object.values(S.prom).filter((p) => p.tid === id && p.wk === w && p.what); return { a, what: ps.map((p) => p.what.split('\n')[0].slice(0, 8)), n: ps.length, b: b.innerText, red: b.classList.contains('red') && getComputedStyle(b).borderTopWidth === '0px', h: Math.max(...[...document.querySelectorAll('#teamp a.otm')].map((x) => x.offsetHeight)), over: [...document.querySelectorAll('#teamp a.otm *')].some((e) => e.getBoundingClientRect().right > innerWidth) }; });
  ok('メンバーごとに達成率と今週のアクションプラン（何を・いつまでに）が並び、無い人は枠なしの赤字で「未入力」。1人2行に収まる', (tp.n ? tp.what.some((x) => tp.a.includes(x)) && /\d+\/\d+.*まで|期限 未入力/.test(tp.a) : tp.a === '未入力') && tp.b === '未入力' && tp.red && tp.h <= 76 && !tp.over);
  const pn = await pg.evaluate(() => { const S = window.MV.app.state(), id = window.MV.DataSource.trainees().find((t) => t.name === '白石 悠').id, k = JSON.stringify(S.prom); const add = (i, what, due) => { S.prom['zz' + i] = { id: 'zz' + i, tid: id, wk: S.ui.week, what, who: 'self', due }; }; Object.keys(S.prom).filter((x) => S.prom[x].tid === id && S.prom[x].wk === S.ui.week).forEach((x) => delete S.prom[x]); add(1, '見本の行動を先に行う', '2026-12-18'); add(2, '見本の後の行動', '2026-12-20'); return k; });
  await H.go('#org'); await rw.locator('a').click(); await H.w(200); const t2 = await pg.locator('#teamp a.otm', { hasText: '白石 悠' }).locator('.tpl').innerText(); await pg.evaluate((k) => { window.MV.app.state().prom = JSON.parse(k); }, pn); await H.go('#org'); await rw.locator('a').click(); await H.w(200);
  ok('アクションプランが複数あるときは、期限の早い1件と残りの件数を出す', t2.replace(/\s+/g, '').includes('見本の行動を先に行う12/18(金)までほか1件'));
  await pg.locator('#teamp a.otm', { hasText: '白石 悠' }).click(); await H.w(200); const wkp = await pg.evaluate(() => !!document.querySelector('.bb') && !document.getElementById('teamp') && document.querySelector(innerWidth <= 820 ? '.mwho' : '.mainc').innerText.includes('白石 悠'));
  await pg.goBack(); await H.w(300); ok('メンバーを押すとその人の週報へ移り、戻るとチーム一覧に戻る。リーダーの記録は残る', wkp && (await pg.locator('#teamp').count()) === 1 && JSON.stringify((await st()).wk) === r0);
  if (mobileW(width)) { await H.go('#org'); await pg.selectOption('.psel select', 't21'); } else { await H.go('#org'); await openGrps(pg); await pg.click('.plist .ldp[data-tid="t21"]'); }
  await H.w(200); ok('左の一覧と「人を選ぶ」のリーダーからも、チーム一覧が開く', (await pg.locator('#teamp h1').innerText()) === '藤井 蓮'); await H.go('#org');
  // 目標なし（教育担当）
  const cn = await cell(AG(), '人数'); await pick('藤井 蓮', 'edu');
  ok('教育担当のリーダーは、人数・実績・達成率・着地見込みに入れず、獲得は内訳に参考として出すだけ', (await sg('Aグループ')) === `c0:${n2}` && (await AG().locator('.obl .e').innerText()).replace(/\s+/g, '') === `藤井蓮${n1}件参考` && cn.startsWith('3名') && (await cell(AG(), '人数')).startsWith('2名') && (await cell(nd('見本本社'), '人数')).startsWith('3名') && (await per('藤井 蓮').locator('input').count()) === 0 && (await per('藤井 蓮').innerText()).includes('教育担当') && (await cell(per('藤井 蓮'), '達成率')) === '-' && (await cell(per('藤井 蓮'), '実績')) === `${n1}件` && (await cell(AG(), '実績')) === `${n2}件` && (await cell(nd('見本本社'), '実績')) === `${n2 + n3}件` && (await cell(AG(), '着地見込み')) === `${f2}件`);
  await per('藤井 蓮').locator('a').click(); await H.w(200); ok('教育担当も同じチーム一覧が開き、本人の目標は「-」。チームの目標にも入れない', (await kv()).startsWith(`目標-,現状${n1}件,目標${g2 + 12}件,現状${n2}件`) && (await pg.locator('#teamp header').innerText()).includes('教育担当')); await H.go('#org');
  const id0 = await pg.locator('.ideal').count(); await setT('見本 太郎', 0); await setT('白石 悠', n2); const id1 = await ideal(); await pick('白石 悠', 'lead'); await setT('藤井 蓮', 0); const id2 = await ideal() || parseInt(await goal(AG()), 10) > n1 + n2; await setT('藤井 蓮', g1);
  ok('メンバーの獲得が半分を超えて達成した箱だけ、黄緑で強める。リーダーが多く獲得した達成には付けない', id0 === 0 && id1 && !id2 && (await AG().locator('.obm b').innerText()) === pc(n1, n1 + n2) && !((await st()).master.org.edu || {}).t21); await setT('白石 悠', g2); await setT('見本 太郎', 12);
  await pick('白石 悠', ''); await pick('見本 太郎', 'lead'); ok('メンバーに戻すと、面談の一覧にも戻る', (await lst()) === l0);
  // 月の切り替え
  await pg.click('#orgp [data-a="orgMo"][data-d="1"]'); await H.w(150);
  ok('翌月の計画を先に入れられ、当月の計画は変わらない', (await pg.locator('.omo b').innerText()) === '2027年1月' && (await nd('見本本社').locator('[data-f="plan"]').inputValue()) === ''); await put('見本本社', 'plan', '55');
  s = await st(); ok('月ごとに別々に残る', N('見本本社').m['2027-01'].plan === 55 && N('見本本社').m['2026-12'].plan === 40 && (await cell(nd('見本本社'), '実績')) === '-'); await pg.click('#orgp [data-a="orgMo"][data-d="-1"]'); await H.w(150);
  // 移動・並び替え・開閉・削除
  await per('見本 太郎').locator('[data-a="orgPer"]').click(); await pg.selectOption('.ogf [name="to"]', { label: '見本本社 見本1課' }); await sub(); s = await st();
  ok('課の直下へ移せる。課の直下でもリーダーになれ、前のグループのリーダーからは外れる', N('見本1課').lead === nid && s.master.org.mem[nid] === N('見本1課').id && !N('Aグループ').lead && (await cell(nd('Aグループ'), '人数')).startsWith('2名') && (await cell(nd('見本1課'), '人数')).startsWith('3名'));
  await nd('Bグループ').locator('[data-a="orgEdit"]').click(); await pg.click('.ogf [data-g="-1"]'); await pg.click('.ogf [data-m="no"]'); const od = await pg.locator('.opn-group > .ob .ogt').allInnerTexts();
  await nd('Bグループ').locator('[data-a="orgEdit"]').click(); await pg.selectOption('.ogf [name="parent"]', { label: '見本本社 見本2課' }); await pg.fill('.ogf [name="name"]', 'Cグループ'); await sub();
  ok('並び順、名前、上の課を変えられる', od.join() === 'Bグループ,Aグループ' && N('Cグループ', await st()).parent === N('見本2課', await st()).id);
  await nd('見本1課').locator('.ogt').click(); const fold = await per('藤井 蓮').count(); await H.w(900); await pg.reload(); await H.w(500); const fold2 = await per('藤井 蓮').count(); await nd('見本1課').locator('.ogt').click();
  ok('箱を閉じられ、再読み込みしても画面と開閉と内容が残る', fold === 0 && fold2 === 0 && (await per('藤井 蓮').count()) === 1 && (await nd('見本本社').locator('[data-f="plan"]').inputValue()) === '40');
  const op = JSON.stringify((await st()).ui.orgOpen); await pg.evaluate(() => { window.MV.app.state().ui.orgOpen = {}; }); await H.go('#p/t24/now'); await H.go('#org'); const c0 = await pg.locator('li[data-node]').count(), m0 = await pg.locator('.om').count(); await nd('見本1課').locator('.ogt').click(); const c1 = await nd('Aグループ').count(), m1 = await per('藤井 蓮').count(); await nd('Aグループ').locator('.ogt').click();
  ok('はじめは課の箱が並び、課を押すとグループ、グループを押すとメンバーが出る', c0 === 3 && m0 === 0 && c1 === 1 && m1 === 0 && (await per('藤井 蓮').count()) === 1); await pg.evaluate((o) => { window.MV.app.state().ui.orgOpen = JSON.parse(o); }, op); await H.go('#targets'); await H.go('#org');
  await nd('見本1課').locator('[data-a="orgEdit"]').click(); await pg.click('.ogf [data-g="del"]'); const e3 = await err(); await pg.click('.ogf [data-m="no"]');
  ok('中にグループがある課は削除しない', e3.includes('中のグループを先に') && !!N('見本1課', await st()));
  ok('横スクロールが出ず、欄どうしが重ならない。禁止記号と時間の表現もない', await H.noHScroll() && !(await pg.evaluate(BADSCAN)) && await pg.evaluate(() => [...document.querySelectorAll('.opr:not(.oh)')].every((r) => { const c = [...r.querySelectorAll('input,.opc,[data-l="実績"],[data-l="達成率"],.unit')].map((e) => e.getBoundingClientRect()).filter((x) => x.width); return c.every((x, i) => x.right <= innerWidth && c.every((y, j) => j <= i || x.right <= y.left + 1 || y.right <= x.left + 1 || x.bottom <= y.top + 1 || y.bottom <= x.top + 1)); })));
  await nd('Aグループ').locator('[data-a="orgEdit"]').click(); await pg.click('.ogf [data-g="del"]'); const mt = await pg.locator('.modal').innerText(); await pg.click('.modal [data-m="ok"]'); await H.w(200); s = await st();
  ok('グループの削除は確認を出し、メンバーは未所属になるだけで登録は残る', mt.includes('2名は未所属') && !N('Aグループ') && !s.master.org.mem.t21 && await pg.evaluate(() => !!window.MV.DataSource.trainee('t21')));
  ok('以前からの面談の記録・メモ・録音と、登録済みの人の所属の箱・区分ラベル・主担当は変わらない', same(s) && JSON.stringify(s.master.edits) === JSON.stringify(s0.master.edits) && JSON.stringify(s.master.added[nid].dept) === '"見本1課"' && s0.master.opts.dept.every((x) => s.master.opts.dept.includes(x)));
  // 人の削除
  await H.w(900); await pg.evaluate(([k, id]) => { const x = JSON.parse(localStorage.getItem(k)), n = Object.values(x.master.org.nodes).find((y) => y.kind === 'group'); x.master.org.mem.t04 = n.id; n.lead = 't04'; x.master.org.edu = { t04: true, gone: true, t21: 1 }; x.master.org.mem['bad"id'] = n.id; x.master.org.mem.t23 = 'none'; x.master.org.nodes.zz = { id: 'zz', kind: 'dept', parent: 'gone', name: '上の無い課', ord: 9, m: { x: 1, '2026-12': { plan: '<b>' } } }; addEventListener('pagehide', () => localStorage.setItem(k, JSON.stringify(x))); }, [K, nid]); await pg.reload(); await H.w(500); s = await st();
  ok('形の崩れた所属は使わず、上の箱が見つからない課は消さずに一番上に出す', !('bad"id' in s.master.org.mem) && !('t23' in s.master.org.mem) && s.master.org.nodes.zz.parent === '' && (await nd('上の無い課').count()) === 1 && !('plan' in s.master.org.nodes.zz.m['2026-12']) && Object.keys(s.master.org.edu).join() === 't04');
  // リーダーは閲覧だけ
  await H.w(900); await pg.goto('about:blank'); await pg.goto(BASE + '&role=leader&name=' + encodeURIComponent('河村') + '#org'); await H.w(600);
  const before = JSON.stringify((await st()).master.org);
  const forced = await pg.evaluate(() => { const a = document.getElementById('app'), id = Object.keys(window.MV.app.state().master.org.nodes)[0]; let n = 0; for (const [x, d] of [['orgAdd', { kind: 'hq' }], ['orgEdit', { id }], ['orgMemAdd', { id }], ['orgPer', { tid: 't04' }]]) { const e = document.createElement('button'); e.dataset.a = x; Object.assign(e.dataset, d); a.append(e); e.click(); e.remove(); n += document.querySelectorAll('.modal').length; } const i = document.createElement('input'); Object.assign(i.dataset, { org: id, f: 'plan', t: 'int' }); i.value = '99'; a.append(i); i.dispatchEvent(new Event('change', { bubbles: true })); i.remove(); return n; });
  const L2 = await level(); ok(`入力欄の無いリーダーの画面でも、目標と実績の高さがそろう（差 最大${Math.max(...L2.map((x) => x.d)).toFixed(1)}px）`, L2.length > 0 && L2.every((x) => x.d < 1.5 && x.apart));
  ok('リーダーは全体を見られるが、入力欄と編集のボタンは無く、直接呼び出しても変えられない', (await nd('見本本社').count()) === 1 && /^\d+件計画（参考）40件$/.test(await cell(nd('見本本社'), '目標')) && (await pg.locator('#orgp input, #orgp [data-a^="orgAdd"], #orgp [data-a="orgEdit"], #orgp [data-a="orgPer"], #orgp [data-a="orgMemAdd"]').count()) === 0 && forced === 0 && JSON.stringify((await st()).master.org) === before && await H.noHScroll());
  await H.w(900); await pg.goto('about:blank'); await pg.goto(BASE + '#org'); await H.w(500); await pg.evaluate(() => { const n = document.createElement('button'); n.dataset.a = 'delPpl'; document.getElementById('app').append(n); n.click(); n.remove(); }); await pg.check('[data-dl="t04"]'); await pg.click('[data-dla="ok"]'); await pg.locator('.modal [data-m="ok"]').click(); await H.w(500); s = await st();
  ok('人を削除すると、組織の所属とリーダーからも外れる', !('t04' in s.master.org.mem) && Object.values(s.master.org.nodes).every((n) => n.lead !== 't04') && !s.master.org.edu.t04);
  await H.ctx.close();
}
const mobileW = (w) => w < 500;

/* 月の境目：月単位で見る画面は暦の今日の月、週報の振り返りは面談の月（前週の土曜まで）。実運用と同じく、端末の日付で動かす */
async function monthTurn(b, width) {
  const H = await open(b, width, `月の切り替え${width}`), { pg, ok } = H, K = 'merveille-weekly-mtg:v2', mob = mobileW(width), st = () => pg.evaluate(() => JSON.parse(JSON.stringify(window.MV.app.state())));
  await pg.clock.setFixedTime(new Date('2026-12-31T10:00:00')); await H.reset(); await H.w(900);
  await pg.evaluate((k) => {
    const s = JSON.parse(localStorage.getItem(k)), M = s.master, N = {}, a = (id, kind, parent, name, lead) => { N[id] = { id, kind, parent, name, ord: 1, lead, m: {} }; }, P = ['z1', 'z2', 'z3'];
    a('h', 'hq', '', '見本本社'); a('d1', 'dept', 'h', '見本1課'); a('g1', 'group', 'd1', '見本A', 'z1');
    Object.assign(M, { blank: true, since: '2026-12-06', added: Object.fromEntries(P.map((id, i) => [id, { id, name: `見本 ${'一二三'[i]}郎`, main: '', dept: '見本課', label: '', join: '', start: '2026-12-01' }])), edits: {}, ended: {}, metrics: {}, targetManual: {}, tgdef: {}, pstd: { per: {} }, org: { nodes: N, mem: { z1: 'g1', z2: 'g1', z3: 'g1' }, edu: {} } });
    M.targets = { 'z1|2026-12': 20, 'z2|2026-12': 12, 'z3|2026-12': 8 }; M.mv = {};
    P.forEach((id, i) => { M.metrics[id + '|2026-12-27'] = { month: '2026-12', planned: 20, worked: 20, cum: 10 + i, prod: 0.5, fc: 10 + i, asOf: '2026-12-31' }; M.mv[id + '|2026-12'] = { asOf: '2026-12-31', days: [[28, 1, 1, 10 + i]], sum: { work: 20, wins: 10 + i, rest: 0, fc: 10 + i } }; });
    s.prom = {}; s.pres = {}; s.com = {}; s.wk = {}; s.ui = {}; addEventListener('pagehide', () => localStorage.setItem(k, JSON.stringify(s)));
  }, K);
  const boot = async () => { await pg.reload(); await H.w(500); }, tx = (q) => pg.evaluate((x) => { const e = document.querySelector(x); return e ? e.textContent.replace(/\s+/g, ' ').trim() : ''; }, q);
  const see = async () => {
    const R = {}; await H.go('#org'); R.org = await tx('.omo b'); R.goal = await tx('li[data-node="g1"] .otg, li[data-node="d1"] .otg'); await H.go('#board'); R.board = await tx('.omo b'); R.card = await tx('.bdc[data-node="d1"] .tkv');
    await H.go('#targets'); R.tg = await tx('.ph2 h1 span'); R.side = await tx('.pgx[data-g="org:g1"] > .gsum p'); R.gp = await pg.evaluate(() => [...document.querySelectorAll('.plist .pp[data-tid] .gp')].map((e) => e.textContent).join()); R.lmo = await tx('.lmo');
    await pg.evaluate(() => document.querySelector('.ldnav a').click()); await H.w(200); R.lead = (await tx('.lcd .ltl > div')).slice(0, 12); R.sw = (await tx('.lsw')).replace(/\s/g, '');
    await H.go('#id=z2&tab=now'); R.now = await H.text(); return R;
  };
  await boot(); const a = await see();
  ok(`12/31は、どの画面も12月（${[a.org, a.board, a.tg, a.side, a.lead].join('、')}）`, a.org === '2026年12月' && a.board === '2026年12月' && a.tg === '12月' && a.side === '目標 40件現状 33件不足 7件' && a.lead.startsWith('グループの12月実績') && a.lmo === '' && a.gp === '-1,+4');
  // 開いたままの画面でも、日付が変われば切り替わる
  // 保存待ちの間は切り替えを見送る作り（1分ごとに見直す）なので、画面を移ったときの保存が終わってから日付を変える
  await H.go('#org'); await H.w(900); await pg.clock.setFixedTime(new Date('2027-01-01T08:00:00')); await pg.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await H.w(200);
  ok('開いたままでも、1/1になると組織と計画が1月に切り替わる', (await tx('.omo b')) === '2027年1月');
  await pg.clock.setFixedTime(new Date('2027-01-02T10:00:00')); await boot(); const c = await see();
  ok(`1/2（土）は、数字が無くても月単位の画面がすべて1月（${[c.org, c.board, c.tg, c.side, c.card, c.lead, c.sw].join('、')}）`, c.org === '2027年1月' && c.board === '2027年1月' && c.tg === '1月' && c.side === '目標 -現状 -差 未算出' && c.card.startsWith('目標-実績-') && c.lead.startsWith('グループの1月実績') && c.sw.endsWith('〜1月') && c.lmo === '1月の目標と現状' && c.gp === '未算出,未算出');
  ok('1/2の個人画面も、月間の実績は1月。12月の件数と基準を出さない', /1月/.test(c.now) && !/12月の(実績|目標達成基準)/.test(c.now) && (await pg.evaluate(() => window.MV.app.state().ui.week)) === '2026-12-27' && !c.now.includes('11件'));
  ok('横スクロール、計算できない表示、禁止記号がない', await H.noHScroll() && !/NaN|undefined|Infinity/.test(c.now) && !(await pg.evaluate(BADSCAN)));
  // 1月の目標と予定稼働日数を入れる。12月の値は変わらない
  const s0 = await st(); await H.go('#targets'); const row = pg.locator('.tr2', { hasText: '見本 二郎' }); ok('1月の予定稼働日数は、12月の値を写さず未入力', (await row.locator('.pld').inputValue()) === '' && (await pg.locator('.tr2.need').count()) === 2);
  await row.locator('.tg').fill('10'); await H.blur(); await H.w(200); await row.locator('.pld').fill('20'); await H.blur(); await H.w(300); const s1 = await st();
  ok('画面から入れた目標と予定稼働日数は1月の分に入り、12月の分は変わらない', s1.master.targets['z2|2027-01'] === 10 && s1.master.targets['z2|2026-12'] === 12 && s1.master.metrics['z2|2027-01-03'].planned === 20 && s1.master.metrics['z2|2027-01-03'].month === '2027-01' && JSON.stringify(s1.master.metrics['z2|2026-12-27']) === JSON.stringify(s0.master.metrics['z2|2026-12-27']));
  ok('1月の目標達成基準（10件 ÷ 20日）が出る。左の一覧とチーム一覧の目標も1月の10件', (await row.locator('.ast').innerText()) === '0.50' && (await tx('.pgx[data-g="org:g1"] > .gsum p')).startsWith('目標 10件') && await (async () => { await H.go('#board'); return (await tx('.bdc[data-node="d1"] .tkv')).startsWith('目標10件'); })());
  // MV日報の1月の数字が入ったとき、前の週を選んだとき、次の週に進んだとき
  await pg.evaluate(() => { const M = window.MV.app.state().master; M.mv['z3|2027-01'] = { asOf: '2027-01-01', days: [[1, 1, 1, 2]], sum: { work: 1, wins: 2, rest: 19, fc: 9 } }; M.targets['z3|2027-01'] = 11; window.MV.DataSource.useLocal(M); }); await H.go('#targets');
  ok(`MV日報の1月の数字が入ると、左の一覧の現状と不足に出る（${await tx('.pgx[data-g="org:g1"] > .gsum p')}）`, (await tx('.pgx[data-g="org:g1"] > .gsum p')) === '目標 21件現状 2件不足 19件' && (await tx('.plist .pp[data-tid="z3"] .gp')) === '-2' && (await pg.locator('.tr2', { hasText: '見本 三郎' }).locator('.ast').innerText()) === '0.55' && (await pg.locator('.tr2.need').count()) === 0);
  await pg.evaluate(() => { window.MV.app.state().ui.week = '2026-12-20'; }); await H.go('#org'); await H.go('#targets');
  ok('前の週を選ぶと、左の一覧と月間目標はその週の月（12月）に戻る', (await tx('.ph2 h1 span')) === '12月' && (await tx('.pgx[data-g="org:g1"] > .gsum p')) === '目標 40件現状 33件不足 7件' && (await tx('.lmo')) === '');
  await pg.clock.setFixedTime(new Date('2027-01-04T10:00:00')); await boot(); await H.go('#targets');
  ok('1/3の週に進んでも、先に入れた予定稼働日数と目標がそのまま使われる', (await tx('.ph2 h1 span')) === '1月' && (await row.locator('.pld').inputValue()) === '20' && (await row.locator('.tg').inputValue()) === '10' && (await tx('.lmo')) === '');
  await H.ctx.close();
}

/* 個人画面の月間の数字：月が変わった日から、暦の今月の実績と目標で出す。前の月は月間レビューで見る */
async function personMonth(b, width) {
  const H = await open(b, width, `個人画面の月${width}`), { pg, ok } = H, K = 'merveille-weekly-mtg:v2', mob = mobileW(width), at = (d) => pg.clock.setFixedTime(new Date(d + 'T10:00:00'));
  await at('2026-12-31'); await H.reset(); await H.w(700);
  await pg.evaluate((k) => {
    const s = JSON.parse(localStorage.getItem(k)), M = s.master, P = ['q1', 'q2'];
    Object.assign(M, { blank: true, since: '2026-12-06', added: Object.fromEntries(P.map((id, i) => [id, { id, name: `見本 ${'一二'[i]}郎`, main: '', dept: '見本課', label: '', join: '', start: '2026-11-01' }])), edits: {}, ended: {}, metrics: {}, cls: {}, targetManual: {}, tgdef: {}, pstd: { per: {} } });
    M.targets = { 'q1|2026-12': 30, 'q1|2027-01': 24, 'q1|2027-02': 21, 'q2|2026-12': 10 };
    const D = (n, f) => Array.from({ length: n }, (_, i) => [i + 1, i < 25 ? 1 : 0, i < 25 ? 1 : 0, i < 25 ? 1 : 0, 40, 60, 12, 6, 4, 1, 1, 0]);
    M.mv = { 'q1|2026-12': { at: '2026-12-31T05:00', asOf: '2026-12-30', days: D(31), sum: { work: 25, wins: 25, visits: 1000, face: 300, main: 150, rest: 0, fc: 25 } } };
    M.mvSync = { at: '2027-01-02T05:00', allAt: '2027-01-02T05:00' };
    M.metrics['q1|2026-12-27'] = { month: '2026-12', planned: 24, worked: 25, cum: 25, prod: 1, fc: 25, asOf: '2026-12-30' };
    s.prom = {}; s.pres = {}; s.com = {}; s.wk = { 'q1|2026-12-27': { pre: { gap: '見本の課題' } } }; s.ui = {}; addEventListener('pagehide', () => { if (!window.__keep) localStorage.setItem(k, JSON.stringify(s)); });
  }, K);
  const boot = async () => { await pg.reload(); await H.w(500); }, tx = (q) => pg.evaluate((x) => { const e = document.querySelector(x); return e ? e.textContent.replace(/\s+/g, ' ').trim() : ''; }, q);
  const see = async () => {
    await H.go('#org'); await H.go('#id=q1&tab=now'); if (mob) { await pg.locator('.mtabs [data-v="num"], .mfoot [data-v="num"], [data-a="mTab"][data-v="num"]').first().click().catch(() => {}); await H.w(150); }
    return pg.evaluate(() => {
      const t = (e) => (e ? e.textContent.replace(/\s+/g, ' ').trim() : ''), sec = document.querySelector('#mvsec'), c = window.MV.DataSource, kp = {};
      sec.querySelectorAll('.kp').forEach((e) => { kp[t(e.querySelector('span'))] = [t(e.querySelector('b')), t(e.querySelector('small'))].join('|'); });
      const days = [...sec.querySelectorAll('[data-mvp="day"] tbody th')].map(t);
      return { kp, days, tab: t(sec.querySelector('#mvt_day')), std: t([...sec.querySelectorAll('.mvbar .kpx')].pop()), plan: (sec.querySelector('[data-num="planned"]') || {}).value, pw: (sec.querySelector('[data-num="planned"]') || { dataset: {} }).dataset.w, goal: t(sec.querySelector('.mvgoal')), all: t(sec), cls: t(document.querySelector('.bh .bd, .mwho .bd')), why: t(document.querySelector('.why')), pill: t(document.querySelector('.mvpl')), al: [...document.querySelectorAll('#alerts .wal')].map(t).join() };
    });
  };
  await boot(); const d = await see(), g = (x, k) => x.kp[k] || '';
  ok(`月末の12/31は12月のまま（${g(d, '現状')}、${d.std}、${d.cls}、${d.why}）`, g(d, '現状').startsWith('25件') && g(d, '現状').includes('30件') && g(d, '稼働日数').startsWith('25日') && d.std.includes('1.25') && d.cls === '要注意' && d.days[0] === '12/1' && d.days.length === 31 && d.plan === '24');
  // 開いたまま日付が変わったとき
  await H.w(900); await at('2027-01-01'); await pg.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await H.w(250); const live = await pg.evaluate(() => document.querySelector('#mvsec').textContent);
  ok('個人画面を開いたままでも、1/1になると1月に切り替わる', live.includes('24件') && !live.includes('25件') && !live.includes('12/1'));
  await at('2027-01-02'); await boot(); const e = await see();
  ok(`1/2は、実績が無くても1月の目標と空の実績になる（${JSON.stringify(e.kp)}）`, g(e, '現状').startsWith('-') && g(e, '現状').includes('24件') && g(e, '稼働日数').startsWith('-') && g(e, '月間生産性').startsWith(mob ? '-' : '未算出') && ['訪問', '総対面', '主権対面'].every((k) => g(e, k).startsWith('-')) && !e.all.includes('未連携') && e.std.includes('未算出') && e.plan === '' && e.goal.includes('24件') && !e.goal.includes('30件'));
  ok(`日別明細は1/1から今日まで並ぶ（${e.days.join('、')}、${e.tab}）`, e.days.join() === '1/1,1/2' && e.tab.includes('0日分'));
  ok(`12月の結果では要注意にせず「判定前」と出す（${e.cls}、${e.why}、${e.pill}）`, e.cls === '判定前' && e.why === '1月の実績が入ると判定します' && e.al === '' && (mob || e.pill === '1月の実績はまだありません'));
  ok('左の一覧の目標と区分も同じ1月', await pg.evaluate(() => { const a = document.querySelector('.plist .pp[data-tid="q1"]'); return !!a && a.title.startsWith('判定前') && a.querySelector('.gp').textContent === '未算出'; }));
  ok('横スクロール、計算できない表示、禁止記号がない', await H.noHScroll() && !(await pg.evaluate(BADSCAN)) && !/NaN|Infinity|undefined/.test(e.all));
  if (process.env.SHOT) await pg.screenshot({ path: `${process.env.SHOT}_${width}.png`, fullPage: true });
  // 基本情報、月間レビュー、推移
  await H.go('#id=q1&tab=info'); const inf = await tx('.info');
  ok('基本情報の月間目標と区分の決まり方も1月', inf.includes('1月の月間目標') && !inf.includes('12月の') && inf.includes('1月の実績が入ると判定します'));
  await H.go('#id=q1&tab=past'); const m1 = await tx('.mbm .on'); await pg.click('.mbm [data-v="2026-12"]'); await H.w(200); const rv = await tx('#mboard');
  ok(`月間レビューは1月から始まり、12月を選ぶと12月の数字が見られる（${m1}）`, m1 === '1月' && rv.includes('月間累計 25件') && rv.includes('目標30件') && rv.includes('12月の目標達成基準1.25') && rv.includes('見本の課題') && await (async () => { await pg.click('.mbm [data-v="2027-01"]'); await H.w(150); const r = (await tx('.mbm .on')) === '1月'; await pg.click('.mbm [data-v="2026-12"]'); await H.w(150); return r; })());
  await H.go('#id=q1&tab=trend'); const cal = await tx('.cmo b'); await pg.click('#mcal [data-d="-1"]'); await H.w(150);
  ok(`推移のカレンダーも1月から始まり、12月に戻せる（${cal}）`, cal === '1月' && (await tx('#mcal .mcsum')).includes('契約合計 25件'));
  // 予定稼働日数は1月の分に入り、12月は変わらない
  await see(); if (mob) await pg.evaluate(() => { const i = document.querySelector('#mvsec [data-num="planned"]'); i.value = '20'; i.dispatchEvent(new Event('change', { bubbles: true })); }); else { await pg.fill('#mvsec [data-num="planned"]', '20'); await H.blur(); } await H.w(700);
  const sv = await pg.evaluate(() => { const M = window.MV.app.state().master; return [M.metrics['q1|2027-01-03'] && M.metrics['q1|2027-01-03'].planned, M.metrics['q1|2026-12-27'].planned, M.mv['q1|2026-12'].days.length, M.targets['q1|2026-12']].join(); }), f = await see();
  ok(`個人画面で入れた予定稼働日数は1月に入り、12月の記録は変わらない（${sv}、${f.std}）`, sv === '20,24,31,30' && f.plan === '20' && f.std.includes('1.20'));
  // 1月の実績が入った日
  await pg.evaluate(() => { const M = window.MV.app.state().master; M.mv['q1|2027-01'] = { at: '2027-01-03T05:00', asOf: '2027-01-02', days: [[1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], [2, 1, 1, 1, 40, 60, 12, 6, 4, 1, 1, 0]], sum: { work: 1, wins: 1, visits: 40, face: 12, main: 6, rest: 19, fc: 20 } }; window.MV.DataSource.useLocal(M); });
  const n = await see(); ok(`1月の実績が入ると、1月の数字で判定する（${g(n, '現状')}、${n.cls}、${n.why}）`, g(n, '現状').startsWith('1件') && g(n, '稼働日数').startsWith('1日') && n.days.join() === '1/1,1/2' && n.cls === '要注意' && n.why.includes('今月の目標達成基準を下回る') && !n.why.includes('12月'));
  // 予定稼働日数が未入力のときは、自動で計算した日数を入力欄に薄く出す。保存はしない
  const pl = () => pg.evaluate(() => { const i = document.querySelector('#mvsec [data-num="planned"]'), s = getComputedStyle(i, '::placeholder'), M = window.MV.app.state().master; return { v: i.value, ph: i.placeholder, need: i.classList.contains('need'), cut: i.scrollWidth > i.clientWidth + 1, t: i.title, c: s.color, saved: Object.entries(M.metrics).filter(([k, m]) => k.startsWith('q1|') && k > 'q1|2026-12-27' && m.planned != null).map(([k, m]) => k + '=' + m.planned).join() }; });
  await pg.evaluate(() => { const M = window.MV.app.state().master; delete M.metrics['q1|2027-01-03']; window.MV.DataSource.useLocal(M); }); const a1 = await see(), p1 = await pl(); await H.w(900); const ps1 = (await pl()).saved;
  ok(`未入力でも「自動20」と薄く出て、その日数の目標達成基準になる。入力欄は空のまま（${JSON.stringify(p1)}、${a1.std}）`, p1.v === '' && p1.ph === '自動20' && !p1.need && !p1.cut && p1.t.includes('自動で使っています') && a1.std.includes('1.20') && g(a1, '稼働日数').includes('19日') && ps1 === '');
  if (process.env.SHOT) { await pg.screenshot({ path: `${process.env.SHOT}a_${width}.png`, fullPage: true }); }
  await H.go('#targets'); const tr = await pg.evaluate(() => { const r = [...document.querySelectorAll('.tr2')].map((e) => [e.querySelector('a').textContent, e.querySelector('.pld').value, e.querySelector('.pld').placeholder, e.querySelector('.ast').textContent, e.classList.contains('need')].join('/')), i = document.querySelector('.pld'); return { r, cut: i.scrollWidth > i.clientWidth + 1 }; });
  ok(`月間目標の表も同じ「自動20」で、計算できない人だけ未入力の印が付く（${tr.r.join('、')}）`, tr.r.join() === '見本 一郎//自動20/1.20/false,見本 二郎//-/未算出/true' && !tr.cut);
  await H.go('#org'); await H.w(900); await at('2027-01-04'); await pg.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await H.w(250); await pg.evaluate(() => { window.MV.app.state().ui.week = '2027-01-03'; }); const a2 = await see(), p2 = await pl();
  ok(`次の週（1/3）に進んでも、自動の日数と目標達成基準で続ける（${p2.ph}、${a2.std}、${a2.why}）`, p2.v === '' && p2.ph === '自動20' && !p2.need && a2.std.includes('1.20') && !/未入力|未算出/.test(a2.why) && p2.saved === '');
  await pg.evaluate(() => { const i = document.querySelector('#mvsec [data-num="planned"]'); i.value = '24'; i.dispatchEvent(new Event('change', { bubbles: true })); }); await H.w(500); const a3 = await see(), p3 = await pl();
  ok(`入力すると、その日数が優先される（${p3.v}日、${a3.std}）`, p3.v === '24' && a3.std.includes('1.00') && p3.saved === 'q1|2027-01-03=24');
  await at('2027-01-02'); await pg.evaluate(() => { const M = window.MV.app.state().master; M.metrics['q1|2027-01-03'].planned = 20; window.MV.DataSource.useLocal(M); document.dispatchEvent(new Event('visibilitychange')); });
  // 前の週を選ぶと、その週の月に戻る
  await pg.evaluate(() => { window.MV.app.state().ui.week = '2026-12-20'; }); const pv = await see();
  ok('前の週を選ぶと、その週の月（12月）の数字になる', g(pv, '現状').includes('30件') && pv.days[0] === '12/1' && pv.days[pv.days.length - 1] === '12/26');
  // 実績が届かないまま8日になったら、記録なしを知らせる。ほかの月の変わり目（1/31から2/1）
  await pg.evaluate(() => { const A = window.MV.app, M = A.state().master; delete M.mv['q1|2027-01']; window.MV.DataSource.useLocal(M); A.state().ui.week = '2026-12-27'; });
  await H.go('#org'); await H.w(900); const turn = async (x) => { await at(x); await pg.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await H.w(200); };
  await turn('2027-01-08'); const w8 = await see(); ok(`8日になっても実績が無ければ、記録なしを知らせる（${w8.why}）`, w8.cls === '要注意' && w8.why.includes('生産性の記録なし'));
  await H.go('#org'); await H.w(900); await turn('2027-01-31'); const j31 = await see(); await H.go('#org'); await H.w(900); await turn('2027-02-01'); const f1 = await see();
  ok(`1/31は1月、2/1は2月に切り替わる（${g(j31, '現状')}、${g(f1, '現状')}）`, g(j31, '現状').includes('24件') && g(f1, '現状').includes('21件') && f1.days.every((x) => x.startsWith('2/')) && f1.cls === '判定前');
  await H.ctx.close();
}

/* グループと課の目標：メンバーとリーダー本人の個人目標の合計。全画面で同じ数字になる */
async function unitGoal(b, width) {
  const H = await open(b, width, `グループの目標${width}`), { pg, ok } = H, mob = mobileW(width); await H.reset();
  const set = (o = {}) => pg.evaluate((x) => {
    const S = window.MV.app.state(), M = S.master, N = {}, a = (id, kind, parent, name, ord, lead, plan) => { N[id] = { id, kind, parent, name, ord, lead, m: { '2026-12': { plan } } }; };
    a('h', 'hq', '', '見本本社', 1, '', 999); a('d1', 'dept', 'h', '見本1課', 1, '', 500); a('g1', 'group', 'd1', '見本A', 1, 't21', 300); a('g2', 'group', 'd1', '見本B', 2, 't23', 200); a('d3', 'dept', 'h', '見本3課', 2, 't26', 100);
    M.org = { nodes: N, mem: { t21: 'g1', t22: 'g1', t04: 'g1', t23: 'g2', t25: 'g2', t24: 'd1', t26: 'd3', t15: 'd3' }, edu: x.edu || {} };
    const G = { t21: 22, t22: 18, t04: 20, t23: 9, t25: 12, t24: 15, t26: 25, t15: 7, ...x.goal }; M.targets = Object.fromEntries(Object.entries(G).map(([t, v]) => [t + '|2026-12', v])); M.tgdef = {};
    M.edits.t15 = { ...M.edits.t15, start: x.pre ? '2027-01-05' : '2026-12-01' }; M.edits.t26 = { ...M.edits.t26, start: x.preLead ? '2027-01-05' : '2026-12-01' }; if (x.end) M.ended[x.end] = { reason: 'quit', end: '2026-12-10' };
    window.MV.DataSource.useLocal(M); S.ui.week = '2026-12-13'; S.ui.orgOpen = { h: 1, d1: 1, d3: 1, g1: 1, g2: 1 };
  }, o);
  const IDS = ['h', 'd1', 'g1', 'g2', 'd3'], n1 = (t) => { const m = /目標\s*(?:([\d,]+)件|-)/.exec(t || ''); return m ? (m[1] ? +m[1] : null) : undefined; };
  /** 各画面に出ている目標を、箱ごとに読む */
  const read = async () => {
    const R = {}; await H.go('#targets'); await H.go('#org'); R.org = await pg.evaluate((l) => Object.fromEntries(l.map((i) => [i, '目標' + document.querySelector(`#orgp li[data-node="${i}"]>.ob .otg`).textContent])), IDS);
    R.side = await pg.evaluate((l) => Object.fromEntries(l.filter((i) => document.querySelector(`.pgx[data-g="org:${i}"]`)).map((i) => [i, document.querySelector(`.pgx[data-g="org:${i}"]>.gsum`).textContent])), IDS);
    await H.go('#board'); if (!(await pg.locator('.bds').count())) await pg.click('.bdc[data-node="d1"]'); await H.w(120);
    R.board = await pg.evaluate((l) => Object.fromEntries(l.map((i) => [i, document.querySelector(`.tgr[data-node="${i}"] .tkv, .bdc[data-node="${i}"] .tkv`).textContent])), IDS);
    R.team = {}; for (const [i, h] of [['g1', '#p/t21/now'], ['g2', '#p/t23/now'], ['d3', '#p/t26/now']]) { await H.go(h); R.team[i] = await pg.evaluate(() => (document.querySelector('#teamp .tgr .tkv') || {}).textContent); }
    await H.go('#targets'); await pg.evaluate(() => { const a = document.querySelector('.ldnav a'); a.click(); }); await H.w(250);
    R.lead = await pg.evaluate(() => Object.fromEntries([...document.querySelectorAll('.lcd')].map((c) => [{ t21: 'g1', t23: 'g2', t26: 'd3' }[c.dataset.lead], '目標' + (/\/ ([\d,]+件|目標なし)/.exec(c.querySelector('.ltl>div').textContent) || [])[1].replace('目標なし', '-')])));
    return Object.fromEntries(Object.entries(R).map(([k, v]) => [k, Object.fromEntries(Object.entries(v).map(([i, t]) => [i, n1(t)]))]));
  };
  const check = async (name, want, o) => { await set(o); const R = await read(), all = Object.entries(R).flatMap(([k, v]) => Object.entries(v).map(([i, x]) => [k, i, x])), bad = all.filter(([, i, x]) => x !== want[i]); ok(`${name}（${JSON.stringify(want)}${bad.length ? `　違う所 ${JSON.stringify(bad)}` : ''}）`, !bad.length && all.length >= (mob ? 15 : 17) && Object.keys(R.lead).length >= 2); return R; };
  await check('リーダーに目標がある：グループは部下とリーダー本人の合計、課はグループと課の直下の人の合計、本社は課の合計。5つの画面で同じ', { g1: 60, g2: 21, d1: 96, d3: 32, h: 128 });
  await check('リーダーに目標が無い：0として数え、部下の合計になる', { g1: 38, g2: 12, d1: 65, d3: 32, h: 97 }, { goal: { t21: null, t23: null } });
  await check('教育担当のリーダーは、目標の数字が残っていても0として数える', { g1: 60, g2: 12, d1: 87, d3: 32, h: 119 }, { edu: { t23: true } });
  await check('稼働開始日がまだ先の人は、目標に入れない', { g1: 60, g2: 21, d1: 96, d3: 25, h: 121 }, { pre: 1 });
  await check('リーダー本人の稼働開始日がまだ先のときも、目標に入れない', { g1: 60, g2: 21, d1: 96, d3: 7, h: 103 }, { preLead: 1 });
  const o = { end: 't04', edu: { t23: true }, pre: 1 }; await check('管理終了の人は、目標に入れない（教育担当と稼働前の人もいる場合）', { g1: 40, g2: 12, d1: 67, d3: 25, h: 92 }, o);
  // 不足、上振れ、達成率、着地見込みも、この目標で計算する
  await H.go('#org'); const v = await pg.evaluate(() => { const c = (i, l) => document.querySelector(`#orgp li[data-node="${i}"]>.ob [data-l="${l}"]`).textContent, s = document.querySelector('.pgx[data-g="org:g1"]>.gsum'); return { w: parseInt(c('g1', '実績'), 10), r: c('g1', '達成率'), s: s && s.textContent }; });
  ok(`不足、達成率も、この目標で計算する（${v.r}、${v.s}）`, v.w > 0 && v.w < 40 && v.r === (v.w / 40 * 100).toFixed(2) + '%' && (mob || v.s.includes(`不足 ${40 - v.w}件`)));
  ok('だれかの目標を直すと、グループ、課、本社の目標がそろって変わる', await (async () => { await pg.locator('#orgp .om[data-tid="t22"] [data-l="個人目標"] input').fill('28'); await H.blur(); await H.w(200); return (await pg.evaluate(() => ['g1', 'd1', 'h'].map((i) => document.querySelector(`#orgp li[data-node="${i}"]>.ob .otg`).textContent).join())) === '50件,77件,102件'; })());
  ok('横スクロールが出ず、禁止記号もない', await H.noHScroll() && !(await pg.evaluate(BADSCAN)));
  await pg.evaluate(() => { const M = window.MV.app.state().master; Object.keys(M.targets).forEach((k) => { M.targets[k] = null; }); window.MV.DataSource.useLocal(M); }); await H.go('#board'); const no = await pg.evaluate(() => document.querySelector('.tgr .tkv').textContent);
  ok(`だれにも目標が無い箱は「-」のまま（${no}）`, no.startsWith('目標-') && no.includes('達成率-'));
  await H.ctx.close();
}

/* チーム一覧（閲覧用）、別の月への組織の当てはめ、左の一覧の課・グループ・人、教育担当を除いた人数、氏名の一致しない人 */
async function orgView(b, width) {
  const H = await open(b, width, `チーム一覧${width}`), { pg, ok } = H, st = () => pg.evaluate(() => JSON.parse(JSON.stringify(window.MV.app.state()))), tx = async (q) => (await pg.locator(q).innerText()).replace(/\s+/g, '');
  await H.reset(); const s0 = await st();
  const setup = () => pg.evaluate(() => {
    const S = window.MV.app.state(), M = S.master, D = window.MV.DataSource, T = (n) => D.trainees().find((t) => t.name.startsWith(n)).id, N = {}, a = (id, kind, parent, name, ord, plan) => { N[id] = { id, kind, parent, name, ord, m: { '2027-01': { plan, rate: 100, hc: 3 } } }; };
    a('h', 'hq', '', '見本本社', 1, 60); a('d1', 'dept', 'h', '見本1課', 1, 34); a('d2', 'dept', 'h', '見本2課', 2, 16); a('d3', 'dept', 'h', '見本3課', 3, 10); a('g1', 'group', 'd1', '1-1', 1, 20); a('g2', 'group', 'd1', '1-2', 2, 14); a('g3', 'group', 'd2', '2-1', 1, 16);
    [['x1', '見本 一郎'], ['x4', '見本 四郎']].forEach(([id, name]) => { M.added[id] = { id, code: '', name, dept: '見本3課', label: '', join: '', start: '', main: '', subId: '' }; });
    M.org = { nodes: N, mem: { [T('藤井')]: 'g1', [T('白石')]: 'g1', x1: 'g1', [T('中野')]: 'g2', [T('森')]: 'g3', [T('岡')]: 'g3', x4: 'd3' }, edu: { [T('森')]: true } }; N.g1.lead = T('藤井'); N.g3.lead = T('森'); N.d3.lead = 'x4'; M.mvMiss = { x1: { why: 'none' } }; M.mvQueue = []; D.useLocal(M); window.MV.app.state().ui.week = '2026-12-13';
  });
  const goalOf = (l) => pg.evaluate((n) => n.reduce((a, x) => { const D = window.MV.DataSource; return a + Math.round(D.target(D.trainees().find((t) => t.name.startsWith(x)).id, '2026-12') || 0); }, 0), l);
  await setup(); await H.go('#targets'); await pg.click('.bdnav a'); await H.w(200);
  ok('左の「チーム一覧」から開ける。本社のまとめの下に課の箱が並び、入力欄は無い', (await H.nav()) === 'board' && (await pg.locator('#boardp .bdc').evaluateAll((e) => e.map((x) => x.dataset.node).join())) === 'd1,d2,d3' && (await pg.locator('#boardp .tgr').count()) === 1 && (await pg.locator('#boardp input, #boardp textarea').count()) === 0);
  ok('組織が未設定の12月は、1月の計画を当てはめて「1月の組織で表示中」と小さく出す。実績と目標は12月のもの', (await pg.locator('.omo b').innerText()) === '2026年12月' && (await pg.locator('.ofn').innerText()) === '1月の組織で表示中' && (await tx('#boardp .tgr .tkv')).startsWith(`目標${await goalOf(['藤井', '白石', '中野', '岡'])}件実績`) && !(await tx('#boardp .tgr .tkv')).includes('実績-'));
  ok('人数は教育担当を除き、除いた人数を添える', (await tx('#boardp .tgr h2')) === '見本本社6名（教育担当1名を除く）' && (await tx('.bdc[data-node="d2"] .bdh')) === '見本2課1名（教育担当1名を除く）' && (await tx('.bdc[data-node="d1"] .bdh')) === '見本1課4名');
  await pg.click('.bdc[data-id="d1"]'); await H.w(100); const op = await pg.locator('.bds .bdc').evaluateAll((e) => e.map((x) => x.dataset.node).join());
  ok('課を押すとグループの箱が、その課のすぐ下に開く。横スクロールと禁止記号はない', op === 'g1,g2' && await H.noHScroll() && !(await pg.evaluate(BADSCAN)) && await pg.evaluate(() => { const r = (q) => document.querySelector(q).getBoundingClientRect(); return r('.bds').top >= r('.bdc[data-id="d1"]').bottom && [...document.querySelectorAll('.bdc')].every((e) => e.scrollWidth <= e.clientWidth + 1); }));
  await pg.click('.bdc[data-node="g1"]'); await H.w(200); ok('グループを押すと、リーダーのチーム一覧へ移る', (await pg.locator('#teamp h1').innerText()) === '藤井 蓮' && (await pg.locator('#teamp .ofn').count()) === 1 && (await tx('#teamp .tgr h2')) === '見本本社見本1課1-13名');
  await pg.goBack(); await H.w(300); const back = await pg.locator('.bds').count(); await pg.click('.bdc[data-node="g2"]'); await H.w(200);
  ok('戻ると開いていた課のまま。リーダーのいないグループも、チームの画面が開く', back === 1 && (await pg.locator('#teamp h1').innerText()) === '1-2' && (await pg.locator('#teamp a.otm').count()) === 1 && (await pg.locator('#teamp .tag.ldr').count()) === 0);
  await H.go('#board'); await pg.click('[data-a="orgMo"][data-d="1"]'); await H.w(150); await pg.click('.bdc[data-node="g1"]'); await H.w(200);
  ok('実績が無い月でも、内訳の棒の枠とメンバー比率0.00%、全員の内訳を出す。未取得は0件と書かない', (await pg.locator('.omo b').innerText()) === '2027年1月' && (await pg.locator('#teamp .ofn').count()) === 0 && await pg.locator('#teamp .obs').evaluate((e) => e.getBoundingClientRect().height >= 12 && e.getBoundingClientRect().width > 100) && (await tx('#teamp .obm')) === 'メンバー比率0.00%' && (await pg.locator('#teamp .obl li').count()) === 3 && !(await tx('#teamp .obl')).includes('0件') && await H.noHScroll());
  await H.go('#board'); await pg.click('.bdc[data-node="d3"]'); await H.w(200); ok('グループの無い課は、押すとそのままチームの画面が開き、リーダーも1名と数える', (await pg.locator('#teamp h1').innerText()) === '見本 四郎' && (await tx('#teamp .tgr h2')) === '見本本社見本3課1名');
  await pg.click('[data-a="orgMo"][data-d="-1"]'); await H.w(150);
  // 編集表：当てはめた計画は薄い見本で、保存はしない
  await H.go('#org'); const pi = pg.locator('li[data-node="h"] > .ob [data-f="plan"]'); ok('組織と計画では、当てはめた計画は薄い見本だけで、入力も保存もしない', (await pi.inputValue()) === '' && (await pi.getAttribute('placeholder')) === '60' && !(await st()).master.org.nodes.h.m['2026-12'] && (await tx('li[data-node="d2"] > .ob [data-l="人数"]')).includes('教育担当1名を除く'));
  // 左の一覧
  if (!mobileW(width)) {
    const side = await pg.evaluate(() => { const kids = (e) => [...e.querySelector(':scope > .gb').children].map((x) => (x.matches('.pgx') ? x.dataset.g : x.matches('.ldp') ? 'L' : 'm')).join(), B = (g) => document.querySelector(`.pgx[data-g="${g}"]`), n = (g) => B(g).querySelector(':scope > .gh .gc').textContent; return { top: [...document.querySelectorAll('.plist > .pgx')].map((x) => x.dataset.g).slice(0, 3).join(), d1: kids(B('org:d1')), g1: kids(B('org:g1')), d3: kids(B('org:d3')), n: ['org:d1', 'org:g1', 'org:d2', 'org:d3'].map(n).join(), dup: ['t21', 'x1', 'x4'].map((i) => document.querySelectorAll(`.plist [data-tid="${i}"]`).length).join(), lead: !!document.querySelector('.pgx[data-g="lead"]'), old: [...document.querySelectorAll('.plist > .pgx')].map((x) => x.dataset.g).includes('dept:見本3課'), rk: document.querySelectorAll('.pgx[data-g="org:g1"] .rk').length, tag: document.querySelector('.pgx[data-g="org:g1"] .ldp .ldr').textContent, over: [...document.querySelectorAll('.plist .pp, .plist .ldp')].some((e) => e.scrollWidth > e.clientWidth + 1) }; });
    ok('左の一覧は課、グループ、人の順。リーダーは先頭に赤いタグ、新人は「新人」のタグ。「リーダー」の箱と、組織と同じ名前の空の箱は無い', side.top === 'org:d1,org:d2,org:d3' && side.d1 === 'org:g1,org:g2' && side.g1 === 'L,m,m' && side.d3 === 'L' && side.dup === '1,1,1' && !side.lead && !side.old && side.rk === 1 && side.tag === 'リーダー' && !side.over);
    ok('左の人数は、課の直下のリーダーも数え、教育担当は除く', side.n === '4名,3名,1名,1名' && (await tx('.pgx[data-g="org:d2"] > .gsum')).includes('教育担当1名を除く'));
    // 課とグループの箱：目標、現状、差。数字はチーム一覧の目標と実績と同じ
    const gsum = () => pg.evaluate(() => Object.fromEntries([...document.querySelectorAll('.pgx[data-g^="org:"]')].map((x) => { const g = x.querySelector(':scope > .gsum'), p = g && g.querySelector('p'); if (!p) return [x.dataset.g.slice(4), null]; const R = p.getBoundingClientRect(), ss = [...p.children].map((e) => { const r = document.createRange(); r.selectNodeContents(e); return r.getBoundingClientRect(); }); return [x.dataset.g.slice(4), { t: [...p.children].map((e) => e.textContent).join('｜'), n: [...g.querySelectorAll('small')].map((e) => e.textContent).join(), c: getComputedStyle(p.children[2]).color, fit: ss.every((r, i) => r.left >= R.left - 0.5 && r.right <= R.right + 0.5 && r.height < 24 && (!i || r.left >= ss[i - 1].right)) && x.scrollWidth <= x.clientWidth + 1 }]; })));
    const G = await gsum();
    ok(`グループの箱にも、課と同じ形で目標、現状、差が出る（${Object.entries(G).map(([k, v]) => k + ' ' + (v && v.t)).join('、')}）`, Object.values(G).every((v) => v && v.fit && /^目標 (\d+件|-)｜現状 (\d+件|-)｜(不足 \d+件|上振れ \d+件|目標どおり|差 未算出)$/.test(v.t)));
    const pl0 = await pg.evaluate(() => { const o = window.MV.app.state().master.org; window.__og = JSON.stringify(o); const M = window.MV.app.state().master; window.__tg = JSON.stringify(M.targets); const on = (g) => Object.keys(o.mem).filter((t) => o.mem[t] === g), set = (g, v) => on(g).forEach((t, i) => { M.targets[t + '|2026-12'] = i ? 0 : v; }); set('g1', 188); set('g2', 1); return o.nodes.g1.lead; });
    await H.go('#board'); await H.go('#org'); const G2 = await gsum(), num1 = (t, k) => +(new RegExp(k + ' (\\d+)件').exec(t) || [])[1]; await pg.evaluate(() => { document.documentElement.style.setProperty('--sw', '232px'); }); await H.w(150); const G3 = await gsum(); await pg.evaluate(() => { document.documentElement.style.removeProperty('--sw'); });
    ok(`不足は赤、上振れは緑で、差は目標と現状の引き算と同じ。幅232pxでも切れない（${G2.g1.t}、${G2.g2.t}）`, !!pl0 && num1(G2.g1.t, '目標') === 188 && num1(G2.g1.t, '不足') === 188 - (num1(G2.g1.t, '現状') || 0) && G2.g1.c === 'rgb(185, 28, 28)' && num1(G2.g2.t, '上振れ') === num1(G2.g2.t, '現状') - 1 && G2.g2.c !== G2.g1.c && [G2, G3].every((g) => Object.values(g).every((v) => v.fit)));
    ok('グループの箱も、教育担当がいれば課と同じ注記を出し、人数から除く', G.g3.n === '教育担当1名を除く' && G.d2.n === G.g3.n && G.g1.n === '' && G.d1.n === '' && (await tx('.pgx[data-g="org:g3"] > .gh .gc')) === '1名');
    await pg.evaluate(() => { const M = window.MV.app.state().master; M.org = JSON.parse(window.__og); M.targets = JSON.parse(window.__tg); window.MV.DataSource.useLocal(M); }); await H.go('#board'); await H.w(200);
    const card = {}; for (const [d, gs] of [['d1', ['g1', 'g2']], ['d2', ['g3']]]) { if ((await pg.locator(`.bdc[data-node="${d}"]`).getAttribute('aria-expanded')) !== 'true') await pg.click(`.bdc[data-node="${d}"] .bdh b`); await H.w(200); for (const k of [d, ...gs]) card[k] = await pg.locator(`.bdc[data-node="${k}"] .tkv b`).evaluateAll((e) => e.slice(0, 2).map((x) => x.textContent).join()); }
    ok(`左の箱の目標と現状は、チーム一覧の目標と実績に一致する（${JSON.stringify(card)}）`, Object.entries(card).every(([k, v]) => /件/.test(v) && G[k].t.startsWith(`目標 ${v.split(',')[0]}｜現状 ${v.split(',')[1]}｜`)));
    await H.go('#org');
    const boxes = () => pg.evaluate(() => Object.fromEntries([...document.querySelectorAll('.pgx[data-g^="org:"]')].map((x) => [x.dataset.g.slice(4), [x.querySelector(':scope > .gb').offsetHeight > 0, x.querySelectorAll(':scope > .gh [data-a="gTog"]').length, x.offsetHeight > 0]])));
    const shut = await boxes(); ok(`課の箱は開閉のボタンが無く、いつも開いている。グループの箱は閉じて始まり、すべて並んで見える（${JSON.stringify(shut)}）`, Object.entries(shut).every(([k, v]) => v[2] && (k[0] === 'd' ? v[0] && v[1] === 0 : !v[0] && v[1] === 1)) && await pg.locator('.pgx[data-g="org:d3"] > .gb > .ldp').isVisible());
    await pg.evaluate(() => { const u = window.MV.app.state().ui; u.closedGroups = { 'org:d1': 1, 'org:d3': 1 }; }); await pg.click('.pgx[data-g="org:g1"] > .gh .gbt'); await H.w(150); const op = await boxes(); await pg.click('.pgx[data-g="org:d1"] > .gh'); await H.w(100); const op2 = await boxes();
    ok('グループを押すとメンバーが開く。前に課を閉じていた人にも課は開いて見え、課の見出しを押しても閉じない', op.g1[0] && !op.g2[0] && op.d1[0] && op.d3[0] && JSON.stringify(op) === JSON.stringify(op2) && await pg.locator('.pgx[data-g="org:g1"] .pp').first().isVisible());
    await pg.click('.pgx[data-g="org:g1"] > .gh .gbt'); await H.w(150); ok('もう一度押すとグループだけ閉じる', !(await boxes()).g1[0] && (await boxes()).d1[0]);
    await pg.evaluate(() => { window.MV.app.state().ui.openGroups = { 'org:g1': 1, 'org:g2': 1, 'org:g3': 1 }; }); await H.go('#board'); await H.go('#org');
    const q = pg.locator('.gsearch input, input[type="search"]').first(); await q.fill('藤井'); await H.w(300); const hit = await pg.evaluate(() => [...document.querySelectorAll('.plist .ldp, .plist .pp')].filter((e) => e.offsetHeight).map((e) => e.dataset.tid).join()); await q.fill(''); await H.w(300);
    ok('検索でリーダーも見つかり、消すと人数が元に戻る', hit === 't21' && (await pg.locator('.pgx[data-g="org:d1"] > .gh .gc').innerText()) === '4名');
    const drag = async (tid, g) => { const a = await pg.locator(`.plist .pp[data-tid="${tid}"]`).boundingBox(), t = await pg.locator(`.pgx[data-g="${g}"] > .gh`).boundingBox(); await pg.mouse.move(a.x + 60, a.y + 10); await pg.mouse.down(); await pg.mouse.move(a.x + 70, a.y + 20, { steps: 3 }); await pg.mouse.move(t.x + 60, t.y + t.height / 2, { steps: 6 }); await pg.mouse.up(); await H.w(500); };
    await drag('x1', 'org:g2'); const mv = (await st()).master; ok('ドラッグで別のグループへ移せる。以前の課・部署の登録は変わらない', mv.org.mem.x1 === 'g2' && mv.added.x1.dept === '見本3課'); await setup(); await H.go('#board'); await H.go('#org');
const oldSide = () => pg.evaluate(() => ({ top: [...document.querySelectorAll('.plist > .pgx')].map((x) => x.dataset.g), sw: document.querySelectorAll('.side .sgrp, .side [data-a="gAdd"]').length, no: [...document.querySelectorAll('.pgx[data-g="noorg"] .pp')].map((x) => x.dataset.tid), ids: [...document.querySelectorAll('.plist .pp, .plist .ldp')].map((x) => x.dataset.tid) })), all0 = await pg.evaluate(() => { const D = window.MV.DataSource, S = window.MV.app.state(); return D.trainees().filter((t) => !(S.master.ended || {})[t.id] && (!t.start || t.start <= '2026-12-19')).map((t) => t.id).sort().join(); });
    const keep = () => pg.evaluate(() => { const S = window.MV.app.state(), D = window.MV.DataSource; return JSON.stringify([S.wk, S.prom, S.pres, S.com, S.recBoxes, S.master.opts, S.master.edits, S.master.added, D.trainees().map((t) => [t.id, t.main, t.dept, D.mv(t.id, '2026-12')])]); }), k0 = await keep();
    await pg.evaluate(() => { window.MV.app.state().ui.sideGroup = 'main'; }); await H.go('#board'); await H.go('#org'); const o1 = await oldSide();
    ok('以前の「担当ごと」のまま保存されていても、旧体制の箱は出ない。課のあとに「組織に未所属」だけが続く', o1.sw === 0 && o1.top.filter((x) => x !== 'ended').join() === 'org:d1,org:d2,org:d3' + (o1.no.length ? ',noorg' : ''));
    ok('だれも見えなくならず、全員が1度ずつ出る', o1.ids.slice().sort().join() === all0);
    await pg.click('.brand'); await H.w(200); const o2 = await oldSide(); ok('左上のロゴを押しても旧体制の箱に戻らず、開いた人が一覧に見える', o2.sw === 0 && !o2.top.some((x) => /^(main|dept):/.test(x)) && (await pg.locator('.plist .pp.on:visible').count()) === 1);
    ok('主担当、以前の箱の登録、面談の記録、数字は変わらない', (await keep()) === k0);
    await pg.evaluate(() => { const M = window.MV.app.state().master; window.__org = M.org; M.org = { nodes: {}, mem: {}, edu: {} }; }); await H.go('#board'); await H.go('#org'); const o3 = await oldSide(); await setup();
    ok('組織がまだ無いときは、これまでの課ごとの一覧のまま', o3.sw === 1 && !o3.top.some((x) => x.startsWith('org:')));
  }
  // 氏名の一致しない人
  await H.go('#p/x1/now'); const pill = await pg.locator('.mvpl').innerText(); await H.go('#org');
  const map = async () => { await pg.evaluate(() => { const n = document.createElement('button'); n.dataset.a = 'mvMap'; document.getElementById('app').append(n); n.click(); n.remove(); }); await H.w(100); };
  await map(); const row = (id) => pg.locator(`.mpr[data-tid="${id}"]`), r1 = await row('x1').innerText(), r4 = await row('x4').innerText(); await pg.click('.modal [data-m="ask"]'); await H.w(200); let s = await st();
  ok('MV日報に氏名が一致しない人は、本人の画面と氏名紐付けで赤字で分かる', pill === 'MV日報に一致する氏名なし' && r1.includes('一致なし') && !r4.includes('一致なし'));
  ok('「未取得の人を取得」は、実績の無い人だけを即時取得に入れる', s.master.mvQueue.map((x) => x.tid).sort().join() === 'x1,x4' && s.master.mvQueue.every((x) => /^\d{4}-/.test(x.at)));
  await map(); ok('依頼した人は「取得待ち」になる', (await row('x1').innerText()).includes('取得待ち') && (await pg.locator('.modal [data-m="ask"]').count()) === 0); await pg.click('.modal [data-m="no"]');
  await pg.evaluate(() => { window.MV.app.state().master.mvQueue = []; }); await map(); await row('x1').locator('[data-mp="name"]').fill('見本 壱郎'); await pg.click('.modal [type="submit"]'); await H.w(200); s = await st();
  ok('一致しない人の氏名を直して紐付けると、その人だけをすぐに取り直す', s.master.mvQueue.map((x) => x.tid).join() === 'x1' && s.master.mvMap.x1.name === '見本 壱郎');
  ok('以前からの面談の記録と登録は変わらない', ['wk', 'prom', 'pres', 'com'].every((k) => JSON.stringify(s[k]) === JSON.stringify(s0[k])) && JSON.stringify(s.master.edits) === JSON.stringify(s0.master.edits) && JSON.stringify(s.master.opts) === JSON.stringify(s0.master.opts));
  // リーダー権限でも見られる
  await H.w(900); await pg.goto('about:blank'); await pg.goto(BASE + '&role=leader&name=' + encodeURIComponent('河村') + '#board'); await H.w(600);
  ok('管理者でない人もチーム一覧を見られる', (await pg.locator('#boardp .bdc').count()) === 3 && (await pg.locator('.bdnav a').count()) === 1 && await H.noHScroll());
  await H.ctx.close();
}

/* 獲得の内訳の棒：区間の中の氏名と件数、狭い区間の省略、吹き出し、区切りの白い線 */
async function barNames(b, width) {
  const touch = width < 500, ctx = await b.newContext({ viewport: { width, height: 900 }, locale: 'ja-JP', hasTouch: touch, isMobile: touch }), pg = await ctx.newPage(), ok = okf(`内訳の棒${width}`), er = []; pg.on('pageerror', (e) => er.push(e.message));
  await pg.goto(BASE + '#org'); await pg.waitForTimeout(600);
  await pg.evaluate(() => {
    const M = window.MV.app.state().master, D = window.MV.DataSource, P = D.trainees().filter((t) => D.mv(t.id, '2026-12')).map((t) => t.id), N = {}, a = (id, kind, parent, name, ord) => { N[id] = { id, kind, parent, name, ord, m: { '2026-12': { plan: 30 } } }; };
    a('h', 'hq', '', '見本本社', 1); a('d1', 'dept', 'h', '見本1課', 1); a('g1', 'group', 'd1', 'Aグループ', 1); a('g2', 'group', 'd1', 'Bグループ', 2);
    const mem = {}; P.slice(0, 3).forEach((id) => { mem[id] = 'g1'; }); P.slice(3).forEach((id) => { mem[id] = 'g2'; }); N.g1.lead = P[0]; M.org = { nodes: N, mem, edu: {} }; D.useLocal(M); location.hash = '#board';
  }); await pg.waitForTimeout(300);
  // 見えている文字は区間の中に丸ごと収まり、入りきらない文字は1文字も見えない
  const look = () => pg.evaluate(() => [...document.querySelectorAll('.obs')].map((o) => { const O = o.getBoundingClientRect(), xs = [...o.children].map((i) => { const r = i.getBoundingClientRect(), [p, s] = i.querySelectorAll('span'), box = (e) => { const g = document.createRange(); g.selectNodeContents(e); return g.getBoundingClientRect(); }, t = box(s), q = box(p), pc = { see: q.top < r.bottom - 1, fit: q.left >= r.left && q.right <= r.right, w: q.width, text: p.textContent, hid: s.getBoundingClientRect().left <= q.left && s.getBoundingClientRect().right >= q.right }; return { pc, l: r.left, r: r.right, w: r.width, tw: t.width, see: t.top < r.bottom - 1, fit: t.left >= r.left && t.right <= r.right && t.top >= r.top - 1, text: s.textContent, tip: i.dataset.tip, bg: getComputedStyle(i).backgroundColor, c: getComputedStyle(i).color, lead: i.classList.contains('l') }; }); return { xs, bg: getComputedStyle(o).backgroundColor, in: xs.every((x) => x.r <= O.right + 0.5) }; }));
  const good = (bs) => bs.length > 0 && bs.every((o) => o.in && o.xs.every((x) => (x.see ? x.fit && x.pc.hid : x.w < x.tw + 12) && (x.pc.see ? x.pc.fit : !x.see && x.w < x.pc.w + 6) && /^.+ \d+件 \d+%$/.test(x.text) && x.text.endsWith(' ' + x.pc.text) && x.pc.text === Math.round(parseFloat(x.tip.split(' ').pop())) + '%' && x.tip.startsWith(x.text.replace(/\d+%$/, '')) && /\d+\.\d\d%$/.test(x.tip)));
  const line = (bs) => bs.every((o) => o.bg === 'rgb(255, 255, 255)' && o.xs.every((x, i) => !i || (x.l - o.xs[i - 1].r >= 1 && x.l - o.xs[i - 1].r <= 3 && x.bg !== o.xs[i - 1].bg || (x.lead && o.xs[i - 1].lead))));
  const b0 = await look(), all = b0.flatMap((o) => o.xs);
  ok(`区間の中に「氏名 件数 割合」が出て、入りきらない区間は割合だけ、さらに狭ければ何も出ない（全部${all.filter((x) => x.see).length}、割合だけ${all.filter((x) => !x.see && x.pc.see).length}、省略${all.filter((x) => !x.pc.see).length}）`, good(b0) && (touch || all.some((x) => x.see)) && all.some((x) => !x.see && x.pc.see));
  ok('隣り合う区間の間に細い白い線があり、色も違う。リーダーは別の色に白い文字', line(b0) && all.filter((x) => x.lead).every((x) => x.bg === 'rgb(100, 116, 139)' && x.c === 'rgb(255, 255, 255)'));
  // 区間の色ごとに、文字と背景の明るさの比を測る（4.5以上なら読める）
  const cr = await pg.evaluate(() => { const g = document.createElement('canvas').getContext('2d', { willReadFrequently: true }), L = (c) => { g.fillStyle = c; g.fillRect(0, 0, 1, 1); return [...g.getImageData(0, 0, 1, 1).data].slice(0, 3).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }).reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0); }, o = {}; document.querySelectorAll('.obs i').forEach((e) => { const c = getComputedStyle(e), a = L(c.backgroundColor), t = L(c.color); o[e.className || 'c0'] = [Math.round((Math.max(a, t) + 0.05) / (Math.min(a, t) + 0.05) * 100) / 100, c.color]; }); return o; });
  ok(`文字の色は区間の濃さに合わせて白と濃い色を使い分け、どの区間でも読める（${JSON.stringify(cr)}）`, Object.keys(cr).length >= 4 && Object.values(cr).every((x) => x[0] >= 4.5) && new Set(Object.values(cr).map((x) => x[1])).size === 2);
  const tip = pg.locator('#kptip'), on = async (l) => { if (touch) await l.tap(); else await l.hover(); await pg.waitForTimeout(80); }, T = [];
  const segs = pg.locator('.bdc[data-node="d1"] .obs i'); for (let i = 0; i < await segs.count(); i++) { await on(segs.nth(i)); T.push((await tip.innerText()) === (await segs.nth(i).getAttribute('data-tip')) && await tip.evaluate((e) => { const r = e.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight; })); }
  ok(`${touch ? 'タップ' : 'マウスを乗せる'}と「氏名 件数 割合」が画面の中に出る。省略した区間でも出て、課の箱は開かない`, T.length >= 4 && T.every(Boolean) && (await pg.locator('.bds').count()) === 0);
  if (touch) { await segs.last().tap(); ok('もう一度タップすると消える', (await tip.count()) === 0); } else { await pg.locator('h1').first().hover(); ok('マウスを外すと消える', (await tip.count()) === 0); }
  await pg.locator('.bdc[data-node="d1"] .bdh b').click(); await pg.waitForTimeout(150); const g = pg.locator('.bdc[data-node="g1"]'); const opened = await g.count(); if (touch) { await g.locator('.obs i').first().tap(); await pg.waitForTimeout(150); }
  ok('箱のほかの場所を押すと、これまでどおり開く', opened === 1 && (await pg.locator('#boardp').count()) === 1);
  await g.locator('.bdh b').click(); await pg.waitForTimeout(250); const t1 = await look(); await on(pg.locator('#teamp .obs i').first());
  ok('リーダーの画面の棒でも、氏名と件数、吹き出し、白い線が出る', (await pg.locator('#teamp').count()) === 1 && good(t1) && line(t1) && t1[0].xs.some((x) => x.see) && (await tip.innerText()) === t1[0].xs[0].tip);
  await pg.evaluate(() => { location.hash = '#org'; }); await pg.waitForTimeout(250); const o1 = await look(); ok('組織と計画の棒も同じ見え方になる', good(o1) && line(o1));
  // 区間を狭めても文字がはみ出さない
  await pg.evaluate(() => { document.querySelector('.obs').style.cssText = 'flex:none;width:120px'; }); const n1 = await look(); ok('棒が狭くなっても、文字は隠れるだけではみ出さない', good(n1) && n1[0].xs.every((x) => !x.see || x.fit) && n1[0].xs.some((x) => !x.pc.see));
  ok('横スクロールと画面のエラーがなく、禁止記号もない', (await pg.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)) && !er.length && !(await pg.evaluate(BADSCAN)));
  await ctx.close();
}

/* リーダーの画面の「先週の未達」：前の週の×だけを内容のまま赤字で、無い人と判定前は空欄 */
async function longNames(b, width) {
  const H = await open(b, width, `長い氏名${width}`), { pg, ok } = H; await H.reset();
  const NM = { t22: 'ミホンロングネーム', t04: 'ミホンノトテモナガイナマエサンプル' };
  await pg.evaluate((nm) => { const M = window.MV.app.state().master; Object.entries(nm).forEach(([k, name]) => { M.edits[k] = Object.assign({}, M.edits[k], { name }); }); window.MV.DataSource.useLocal(M); }, NM); await H.go('#p/t22/now');
  for (const sw of [272, 232]) {
    await pg.evaluate((x) => { document.documentElement.style.setProperty('--sw', x + 'px'); document.querySelector('.side').style.width = x + 'px'; }, sw); await H.w(150);
    const r = await pg.evaluate(() => [...document.querySelectorAll('.plist .pp')].map((p) => { const R = (q) => { const e = p.querySelector(q); return e && e.getBoundingClientRect(); }, b = p.getBoundingClientRect(), n = p.querySelector('.nm'), a = p.querySelector('.wal'), g = R('.gp'), l = R('.pl2'), nr = R('.nm'), ar = R('.wal'), hit = (x, y) => x && y && x.left < y.right - 0.5 && y.left < x.right - 0.5 && x.top < y.bottom - 1 && y.top < x.bottom - 1; return { id: p.dataset.tid, under: !!ar && ar.top >= nr.bottom - 1, ok: n.scrollWidth <= n.clientWidth + 1 && (!a || a.scrollWidth <= a.clientWidth + 1) && [nr, ar, g].every((x) => !x || (x.left >= b.left && x.right <= b.right && x.bottom <= b.bottom)) && !hit(nr, ar) && !hit(nr, g) && !hit(ar, g) && !hit(ar, l) && !hit(nr, l) }; }));
    ok(`左の一覧${sw}px：長い氏名は折り返し、「目標未達ペース」は切れずに氏名の下へ回る。だれの行も重ならない`, r.length === 8 && r.every((x) => x.ok) && ['t22', 't04'].every((k) => r.find((x) => x.id === k).under) && (sw === 232 || r.some((x) => !x.under))); if (r.some((x) => !x.ok)) console.log(JSON.stringify(r));
  }
  await H.ctx.close();
}
async function teamMissed(b, width) {
  const H = await open(b, width, `先週の未達${width}`), { pg, ok } = H; await H.reset();
  await pg.evaluate(() => {
    const S = window.MV.app.state(), M = S.master, D = window.MV.DataSource, P = D.trainees().filter((t) => D.mv(t.id, '2026-12')).map((t) => t.id), L = '見本の長い行動'.repeat(12); S.ui.week = '2026-12-13';
    M.org = { nodes: { h: { id: 'h', kind: 'hq', parent: '', name: '見本本社', ord: 1, m: { '2026-12': { plan: 30 } } }, g: { id: 'g', kind: 'dept', parent: 'h', name: '見本1課', ord: 1, lead: P[0], m: { '2026-12': { plan: 30 } } } }, mem: {}, edu: {} }; P.slice(0, 6).forEach((id) => { M.org.mem[id] = 'g'; }); window.TP = P;
    Object.keys(S.prom).filter((k) => P.includes(S.prom[k].tid)).forEach((k) => { delete S.prom[k]; delete S.pres[k]; });
    let n = 0; const a = (i, wk, what, v) => { const id = 'tm' + (++n); S.prom[id] = { id, tid: P[i], wk, what, who: 'self', due: '2026-12-10' }; if (v) S.pres[id] = { v }; };
    a(1, '2026-12-06', '見本の<b>行動</b>を5回行う', 'no'); a(1, '2026-12-06', '見本の達成した行動', 'done'); a(1, '2026-12-13', '見本の今週の行動', 'no'); a(1, '2026-11-29', '見本の先々週の行動', 'no');
    a(2, '2026-12-06', '見本の判定前の行動'); a(3, '2026-12-06', '見本の未達1', 'no'); a(3, '2026-12-06', L, 'partial'); a(3, '2026-12-06', '見本の未達3', 'no'); a(4, '2026-12-06', L, 'no'); D.useLocal(M);
  });
  await H.go('#board'); await pg.click('.bdc[data-node="g"]'); await H.w(250);
  const r = await pg.evaluate(() => { const row = (i) => document.querySelector(`#teamp a.otm[data-tid="${window.TP[i]}"]`), m = (i) => row(i).querySelector('.tms'), R = (e) => e.getBoundingClientRect(), one = m(1), cs = getComputedStyle(one), lines = (i) => Math.round(R(m(i)).height / parseFloat(getComputedStyle(m(i)).lineHeight)); return { t: [1, 2, 3, 4, 5].map((i) => m(i).textContent), col: cs.color, red: getComputedStyle(document.querySelector('#teamp .tpl.red')).color, bd: cs.borderTopWidth, bg: cs.backgroundColor, ln: [1, 3, 4].map(lines), e: m(2).children.length, over: [...document.querySelectorAll('#teamp .tms, #teamp .tms *')].some((e) => R(e).right > R(e.closest('a')).right + 1), side: R(one).left >= R(row(1).querySelector('.tpl')).right - 1, below: R(one).top >= R(row(1).querySelector('.tpl')).bottom - 1, head: [...document.querySelectorAll('.oth > span')].map((x) => x.textContent).slice(-2).join(), al: Math.abs(R(document.querySelector('.oth > span:last-child')).left - R(one).left) < 2, lab: getComputedStyle(one, '::before').content, tip: m(3).title.split('\n').length }; });
  ok('先週の判定が×のものだけを、内容のまま出す。達成・今週・先々週のものは出さない', r.t[0] === '見本の<b>行動</b>を5回行う');
  ok('判定前だけの人と、アクションプランの無い人は空欄', r.t[1] === '' && r.e === 0 && r.t[4] === '');
  ok('未達が3件以上なら2件と残りの件数を出し、全件は吹き出しで読める', r.t[2].startsWith('見本の未達1見本の長い行動') && r.t[2].endsWith('ほか1件') && r.tip === 3);
  ok('枠なしの赤字で、長い内容も2行までに収まり、はみ出さない', r.col === r.red && r.bd === '0px' && r.bg === 'rgba(0, 0, 0, 0)' && r.ln.join() === '1,2,2' && !r.over);
  ok(mobileW(width) ? 'スマホでは今週のアクションプランの下に「先週の未達」と付けて出す' : '「今週のアクションプラン」の隣に「先週の未達」の列が並ぶ', mobileW(width) ? r.below && r.lab.includes('先週の未達') : r.side && r.al && r.head === '今週のアクションプラン,先週の未達');
  await pg.evaluate(() => { window.MV.app.state().ui.week = '2026-12-06'; }); await H.go('#org'); await H.go('#board'); await pg.click('.bdc[data-node="g"]'); await H.w(200);
  ok('週を切り替えると、その前の週の未達に変わる', (await pg.locator('#teamp .tms').allTextContents()).filter(Boolean).join() === '見本の先々週の行動');
  ok('横スクロールと禁止記号がない', await H.noHScroll() && !(await pg.evaluate(BADSCAN))); await H.ctx.close();
}

/* 録音の一覧（週をまたいで新しい順、10件ずつ、押したときだけ読み込む再生、権限）と、保存容量の知らせ */
async function recList(b, width) {
  const H = await open(b, width, `録音の一覧${width}`), { pg, ok } = H, K = 'merveille-weekly-mtg:v2'; await H.reset(); const R = () => pg.locator('#recall .rci');
  const put = (list) => pg.evaluate((a) => new Promise((done, ng) => { const q = indexedDB.open('merveille-weekly-mtg-rec', 1); q.onupgradeneeded = () => q.result.createObjectStore('recs', { keyPath: 'id' }); q.onerror = ng; q.onsuccess = () => { const t = q.result.transaction('recs', 'readwrite'), st = t.objectStore('recs'); a.forEach((x) => { if (x.del) st.delete(x.del); else st.put(x.wav ? { ...x, wav: 0, blob: new Blob([new Uint8Array(x.wav)], { type: 'audio/wav' }) } : x); }); t.oncomplete = () => { q.result.close(); done(); }; }; }), list);
  const base = { interviewer: '', dept: '', memo: '', createdByEmail: '', updatedBy: '', updatedAt: '' }, u = (i, at, title, o = {}) => ({ ...base, id: 'rq' + i, boxId: 'rbq' + i, traineeId: 't22', title, createdBy: '見本 太郎', createdAt: at, kind: 'url', fileName: '', mimeType: '', sizeBytes: 0, chunkCount: 0, url: `https://example.com/q${i}`, ...o });
  const wav = [...wavBuf(4000)], f = { kind: 'file', url: '', fileName: 'mihon.wav', mimeType: 'audio/wav', sizeBytes: wav.length, chunkCount: 1, wav };
  await H.go('#p/t22/recs'); await H.w(300);
  ok('各メンバーのページの「録音の一覧」。録音が無い人は「まだ録音はありません」とだけ出る', (await pg.locator(width < 500 ? '.mnav .on' : '.tabs a.on').innerText()) === (width < 500 ? '録音' : '録音の一覧') && (await pg.locator('#recall h3').innerText()) === '録音の一覧' && (await pg.locator('#recall .rnone').innerText()) === 'まだ録音はありません');
  await put([u(1, '2027-01-02T09:05', '見本の年明けの録音', f), u(2, '2026-12-27T10:00', '<b>見本</b>のロープレ' + 'の長い題名'.repeat(8)), u(3, '2026-12-26T18:30', '見本の同行', { createdBy: '見本 花子' }), u(4, '2026-12-26T09:00', '危ないURL', { url: 'javascript:alert(1)' }), ...Array.from({ length: 20 }, (_, i) => u(10 + i, `2026-11-${String(25 - i).padStart(2, '0')}T10:00`, `見本の録音${i}`)), u(90, '2026-12-28T10:00', 'ほかの人の録音', { traineeId: 't23' })]);
  await pg.evaluate((k) => { const s = window.MV.app.state(), s2 = JSON.parse(JSON.stringify(s)); s2.recBoxes = { rbq3: { id: 'rbq3', traineeId: 't22', title: '見本の同行', titles: { rq3: '直した題名' }, memo: '', createdBy: '見本 花子', createdAt: '2026-12-26T18:30', log: [] }, rbemp: { id: 'rbemp', traineeId: 't22', title: '空の箱', memo: '', createdBy: '原', createdAt: '2026-12-29T10:00', log: [] } }; addEventListener('pagehide', () => localStorage.setItem(k, JSON.stringify(s2))); }, K);
  await pg.addInitScript(() => { window.__get = 0; const o = IDBObjectStore.prototype.get; IDBObjectStore.prototype.get = function (...a) { window.__get++; return o.apply(this, a); }; });
  await pg.reload(); await H.w(600); await H.go('#p/t22/recs'); await H.w(300);
  const one = await R().evaluateAll((e) => e.slice(0, 3).map((x) => [x.querySelector('.raw').textContent, x.querySelector('.rk').textContent, x.querySelector('.rat').textContent, x.querySelector('.rby').textContent]));
  ok('週をまたいで新しい順に、週・種類・タイトル・登録日時・登録者が出る。週は登録した日の日曜から', JSON.stringify([one[0], one[2]]) === JSON.stringify([['12/27(日)の週', '音声', '見本の年明けの録音', '1/2(土) 09:05　見本 太郎'], ['12/20(日)の週', 'URL', '直した題名', '12/26(土) 18:30　見本 花子']]) && one[1][0] === '12/27(日)の週' && one[1][2].startsWith('<b>見本</b>の'));
  ok('最初は10件だけ。ほかの人の録音と、録音の入っていない箱は出さない。件数は全部の数', (await R().count()) === 10 && (await pg.locator('#recall h3 span').innerText()) === '24件' && !(await pg.locator('#recall').innerText()).includes('ほかの人') && !(await pg.locator('#recall').innerText()).includes('空の箱'));
  ok('表示しただけでは音声を読み込まない', (await pg.evaluate(() => window.__get)) === 0 && (await pg.locator('#recall audio').count()) === 0);
  const a1 = R().nth(1).locator('a'); ok('URLは別のタブで開くリンク。http 以外のURLはリンクにしない', (await a1.innerText()) === 'リンクを開く' && (await a1.getAttribute('href')) === 'https://example.com/q2' && (await a1.getAttribute('target')) === '_blank' && (await a1.getAttribute('rel')) === 'noopener noreferrer' && (await R().nth(3).locator('a').count()) === 0);
  await R().first().locator('[data-a="recPlay"]').click(); await H.w(500);
  ok('「再生」を押すと、その行の音声だけを読み込み、その場で再生できる', (await pg.evaluate(() => window.__get)) === 1 && (await pg.locator('#recall audio').count()) === 1 && await R().first().locator('audio').evaluate((e) => e.src.startsWith('blob:') && e.controls && e.readyState > 0));
  const more = pg.locator('[data-a="recMore"]'); await more.click(); await H.w(150); const n2 = await R().count(); await more.click(); await H.w(150);
  ok('「もっと見る」で10件ずつ増え、全部出たら消える。再生の欄は残る', n2 === 20 && (await R().count()) === 24 && (await more.count()) === 0 && (await pg.locator('#recall audio').count()) === 1);
  ok('長いタイトルでも崩れず、横スクロールと禁止記号がない', await H.noHScroll() && !(await pg.evaluate(BADSCAN)) && await R().evaluateAll((e) => e.every((x) => { const c = [...x.querySelectorAll('.raw,.rk,.rat,.rby,.ra')].map((y) => y.getBoundingClientRect()); return c.every((p, i) => p.right <= innerWidth && c.every((q, j) => i >= j || !p.width || !q.width || p.right <= q.left + 1 || q.right <= p.left + 1 || p.bottom <= q.top + 1 || q.bottom <= p.top + 1)); })));
  await R().nth(2).locator('[data-a="recDel"]').click(); await pg.locator('.modal [data-m="ok"]').click(); await H.w(700);
  ok('管理者は確認のあとに削除でき、その1件だけが消える', (await R().count()) === 23 && !(await pg.locator('#recall').innerText()).includes('直した題名'));
  await H.go('#p/t22/now'); await H.w(300); ok('今週の面談の「録音データ」には、これまでどおり全件が出る', (await pg.locator('#recsec .rci').count()) === 24);
  // チーム一覧のメンバー名から
  await pg.evaluate(() => { const M = window.MV.app.state().master, D = window.MV.DataSource; M.org = { nodes: { h: { id: 'h', kind: 'hq', parent: '', name: '見本本社', ord: 1, m: {} }, g: { id: 'g', kind: 'dept', parent: 'h', name: '見本1課', ord: 1, lead: 't21', m: {} } }, mem: { t21: 'g', t22: 'g' }, edu: {} }; D.useLocal(M); });
  await H.go('#board'); await pg.click('.bdc[data-node="g"]'); await H.w(200); await pg.locator('#teamp a.otm[data-tid="t22"] .opn b').click(); await H.w(200); await H.tab('録音');
  ok('チーム一覧のメンバー名からその人のページに入り、「録音の一覧」を開ける', (await H.nav()) === 't22/recs' && (await R().count()) >= 10);
  // 保存容量の知らせ
  const cap = () => pg.locator('.capw').allTextContents(), size = async (mb) => { await put([u(99, '2026-10-01T10:00', '見本の大きな録音', { ...f, wav: 0, sizeBytes: Math.round(mb * 1048576 * 0.75) })]); await pg.reload(); await H.w(700); };
  await H.go('#p/t22/now'); await H.w(900); await size(818); const c1 = await cap(), vis = await pg.locator('.capw:visible').count();
  ok('容量が8割に届くまでは、何も出さない', c1.length === 2 && c1.join('') === '' && vis === 0);
  await size(900); await mView(pg, 'rec'); const c2 = await cap(), css = await pg.locator('.capw').evaluateAll((e) => e.filter((x) => x.getClientRects().length).map((x) => { const s = getComputedStyle(x), r = x.getBoundingClientRect(); return [s.color, s.borderTopWidth, s.backgroundColor, r.right <= innerWidth && r.width > 100].join(); }));
  ok('8割を超えると、録音データの欄と左下（スマホは上の帯の下）に、枠なしの赤字で使用量を出す', c2.length === 2 && c2.every((x) => x === '録音の容量が残りわずかです（900MB / 1,024MB）') && css.every((x) => x === 'rgb(180, 35, 24),0px,rgba(0, 0, 0, 0),true' || /^rgb\(1\d\d, \d\d, \d\d\),0px,rgba\(0, 0, 0, 0\),true$/.test(x)) && (await pg.locator('#recsec .capw').count()) === 1 && (await pg.locator(width < 500 ? '.malert .capw:visible' : '.side > .capw:visible').count()) === 1 && await H.noHScroll());
  await H.go('#targets'); ok('録音の欄が無い画面でも、左下（スマホは上の帯の下）に出る', (await pg.locator(width < 500 ? '.malert .capw:visible' : '.side > .capw:visible').count()) === 1);
  // リーダー：見られるが、ほかの担当の録音は消せない。容量の知らせは出ない
  await grpOn(pg); await pg.goto('about:blank'); await pg.goto(BASE + '&role=leader&name=' + encodeURIComponent('河村') + '#p/t22/recs'); await H.w(600);
  ok('ほかのグループの人の録音は、一覧と再生だけができ、削除のボタンは無い。容量の知らせも出ない', (await R().count()) === 10 && (await pg.locator('#recall [data-a="recPlay"]').count()) > 0 && (await pg.locator('#recall [data-a="recDel"]').count()) === 0 && (await pg.locator('.capw').count()) === 0);
  await H.go('#p/t23/recs'); ok('自分のグループのメンバーの録音は、削除できる', (await R().count()) === 1 && (await pg.locator('#recall [data-a="recDel"]').count()) === 1);
  await H.ctx.close();
}

/* メモ欄の開閉：はじめは閉じる、右端の「メモ」と件数、端末ごとに覚える、閉じている間は中身が横に広がる */
async function memoPane(b, width) {
  const mobile = width < 500, ctx = await b.freshContext({ viewport: { width, height: mobile ? 844 : 900 }, locale: 'ja-JP', hasTouch: mobile, isMobile: mobile }), pg = await ctx.newPage(), er = [], ok = okf(`メモの開閉${width}`); pg.on('pageerror', (e) => er.push(e.message));
  const w = (n = 200) => pg.waitForTimeout(n), n = (q) => pg.locator(q).count(), noX = () => pg.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), nm = () => pg.evaluate(() => document.querySelector('.now .nm').getBoundingClientRect().width), full = () => pg.evaluate(() => { const a = document.querySelector('.now').getBoundingClientRect(), c = document.querySelector('.now .nm').getBoundingClientRect(); return Math.abs(a.width - c.width) < 1; });
  await pg.goto(BASE + '#p/t04/now'); await w(500);
  const cnt = await pg.evaluate(() => { const S = window.MV.app.state(); return Object.values(S.com).filter((c) => c.tid === 't04' && c.wk === S.ui.week).length; }), wide = await nm();
  const tab = pg.locator('.mtab'), look = await tab.evaluate((e) => { const r = e.getBoundingClientRect(); return { right: Math.round(innerWidth - r.right), w: r.width, h: r.height, y: r.top > 0 && r.bottom < innerHeight, t: e.textContent }; });
  ok(`はじめは閉じていて、${mobile ? '上の帯の' : ''}右端に小さな「メモ」と件数だけが残る（${JSON.stringify(look)}）`, (await n('#memo')) === 0 && (mobile ? look.right >= 0 && look.right <= 16 && look.w >= 44 : look.right === 0 && look.w <= 28) && look.h >= 44 && look.y && look.t === 'メモ' + (cnt || '') && cnt > 0);
  ok('閉じている間は、面談の中身が横いっぱいに広がる', await full() && await noX());
  ok('「メモ」のボタンが、面談の中身の文字やボタンに重ならない', await pg.evaluate(() => { const t = document.querySelector('.mtab').getBoundingClientRect(); return [...document.querySelectorAll('.now button, .now input, .now select, .now textarea, .now p, .now h3')].every((e) => { let r = e.getBoundingClientRect().right; for (let p = e.parentElement; p && !p.matches('.now'); p = p.parentElement) if (getComputedStyle(p).overflowX !== 'visible') r = Math.min(r, p.getBoundingClientRect().right); return !e.offsetWidth || r <= t.left + 1 || e.getBoundingClientRect().top >= t.bottom; }); })); // 横に送れる欄は、見えている端まで
  await tab.click(); await w();
  const o = await pg.evaluate(() => { const h = [...document.querySelectorAll('#memo .cmh button')], r = document.querySelector('#memo').getBoundingClientRect(); return { b: h.filter((x) => x.offsetWidth).map((x) => x.textContent), see: r.top < innerHeight && r.bottom > 0, row: h.filter((x) => x.offsetWidth).every((x, i, a) => !i || (Math.abs(x.getBoundingClientRect().top - a[0].getBoundingClientRect().top) < 2 && x.getBoundingClientRect().left >= a[i - 1].getBoundingClientRect().right)), ov: document.querySelector('#memo .cmh').scrollWidth <= document.querySelector('#memo .cmh').clientWidth + 1 }; });
  ok('押すと開き、「広げる」の隣に「閉じる」が並ぶ。「メモ」のボタンは消える', o.b.join() === (mobile ? '閉じる' : '広げる,閉じる') && o.see && o.row && o.ov && (await tab.count()) === 0 && await noX() && (mobile || (await pg.evaluate(() => scrollY)) === 0) && (mobile || (await nm()) < wide - 200));
  await pg.fill('#memo textarea', '見本の書きかけ'); if (!mobile) { await pg.click('.cmw'); await w(); ok('「広げる」もこれまでどおり使える', (await pg.locator('.cmw').innerText()) === '戻す'); }
  await pg.click('[data-a="memoClose"]'); await w(); const c1 = (await n('#memo')) === 0 && await full(); await pg.locator('.mtab').click(); await w();
  ok('閉じても書きかけは残り、広げた幅のあとでも横いっぱいに戻る', c1 && (await pg.inputValue('#memo textarea')) === '見本の書きかけ');
  await pg.click('#memo [data-a="addCom"]'); await w(900); await pg.reload(); await w(500); if (mobile) { ok('スマホのメモは画面をおおうので、開き直すと閉じて始まる', (await pg.evaluate(() => !document.querySelector('#memo'))) && (await n('.mtab')) === 1); await pg.click('.mtab'); await w(); } else ok('開いたままなら、次に開いたときも開いている', (await n('#memo')) === 1 && (await pg.evaluate(() => localStorage.getItem('mv_memo_v1'))) === '1');
  // 平日・土日と先週比の2つの表：メモ欄を開いたままでも重ならず、どちらも切れない
  const W0 = pg.viewportSize(), bad = [], dir = []; await pg.locator('#mvt_week').click();
  for (const x of mobile ? [390] : [1600, 1440, 1366, 1280, 1180, 1100, 1024, 900]) { await pg.setViewportSize({ width: x, height: W0.height }); await w(120); const m = await pg.evaluate(() => { const [a, z] = [...document.querySelectorAll('#mvp_week .mv2>div')].map((e) => ({ r: e.getBoundingClientRect(), t: e.querySelector('table').getBoundingClientRect(), cut: e.scrollWidth > e.clientWidth + 1 })), p = document.querySelector('#mvp_week'); const side = z.r.top < a.r.bottom - 1; return { side, ok: !a.cut && !z.cut && (side ? a.t.right <= z.t.left : a.t.bottom <= z.t.top) && z.t.right <= p.getBoundingClientRect().right && p.scrollHeight <= p.clientHeight + 1 }; }); dir.push(m.side); if (!m.ok) bad.push(x); }
  await pg.setViewportSize(W0); await w(150); if (mobile) { await pg.click('.mtab'); await w(); } ok(`メモ欄を開いても、2つの表は重ならず切れない。狭いときは縦に並ぶ（${bad.join()}）`, !bad.length && (mobile ? !dir[0] : dir[0] && !dir[dir.length - 1]));
  await pg.click('[data-a="memoClose"]'); await w(); const t2 = await pg.locator('.mtab').innerText(); await pg.reload(); await w(500);
  ok('閉じたら、次に開いたときも閉じている。件数は書いた分だけ増える', (await n('#memo')) === 0 && t2.replace(/\s/g, '') === `メモ${cnt + 1}` && (await n('.mtab')) === 1);
  ok('開閉は共有のデータに入れない', !(await pg.evaluate(() => JSON.stringify(window.MV.app.state()))).includes('mv_memo'));
  await pg.evaluate(() => { location.hash = '#p/t04/trend'; }); await w(); const e1 = await n('.mtab'); await pg.evaluate(() => { location.hash = '#board'; }); await w();
  ok('今週の面談のほかの画面には出ない。画面のエラーと禁止記号もない', e1 === 0 && (await n('.mtab')) === 0 && !er.length && !(await pg.evaluate(BADSCAN)));
  await ctx.close();
}

/* 実績の8枠：同じ大きさ、率の説明の吹き出し（PCはマウスとTab、スマホはタップ）。説明の式どおりに割ると、枠の率と同じになる */
async function kpTips(b, width) {
  const touch = width < 500, ctx = await b.newContext({ viewport: { width, height: 900 }, locale: 'ja-JP', hasTouch: touch, isMobile: touch }), pg = await ctx.newPage(), ok = okf(`実績の枠${width}`), er = []; pg.on('pageerror', (e) => er.push(e.message));
  await pg.goto(BASE + '#p/t22/now'); await pg.waitForTimeout(700);
  if (touch) { // スマホの枠は率の名前まで書いてあるので、吹き出しは無い。書いてある数字どうしを割って確かめる
    await mView(pg, 'num'); const K = Object.fromEntries((await pg.locator('.kp').evaluateAll((a) => a.map((e) => [e.querySelector('span').textContent, e.innerText.replace(/,/g, '').match(/\d+(?:\.\d+)?/g).map(Number)])))), p = (a, z) => +((a / z) * 100).toFixed(2);
    const T = []; let fit = true; for (let i = 0; i < 10; i++) { await pg.locator('.kp').nth(i).tap(); await pg.waitForTimeout(60); const x = await pg.evaluate(() => [...document.querySelectorAll('#kptip')].map((e) => { const r = e.getBoundingClientRect(); return [e.textContent, r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight]; })); fit = fit && x.length === 1 && x[0][1]; T.push((x[0] || [''])[0]); }
    ok('タップすると、枠ごとの説明が1つだけ、画面の中に出る', fit && T[0] === '目標＝月間目標の件数' && T[1].startsWith('生産性＝現状÷稼働日数') && T[2].startsWith('残＝') && T[3] === '目標までの件数を、残り日数で割って切り上げた数' && T[4] === '1日＝訪問÷稼働日数' && T[5] === '率＝総対面÷訪問' && T[6] === '率＝主権対面÷総対面' && T[7] === '内は宅内商談、外は宅外商談' && T[8] === '内は宅内契約、外は宅外契約' && T[9].startsWith('合算予実＝'));
    ok(`枠の数字どうしを割ると、表示している率、1日平均、生産性、合計と同じになる（${JSON.stringify(K)}）`, p(K.総対面[0], K.訪問[0]) === K.総対面[1] && p(K.主権対面[0], K.総対面[0]) === K.主権対面[1] && Math.round(K.訪問[0] / K.稼働日数[0]) === K.訪問[2] && Math.abs(K.現状[0] / K.稼働日数[0] - K.月間生産性[0]) < 0.0051 && K.商談[0] + K.商談[1] === K.商談[2] && K.契約[0] + K.契約[1] === K.契約[2] && K.現状[1] - K.現状[0] === K.目標まで[0] && !er.length);
    await ctx.close(); return;
  }
  const kp = pg.locator('.kp'), tip = pg.locator('#kptip'), sizes = await kp.evaluateAll((a) => [...new Set(a.map((e) => { const r = e.getBoundingClientRect(); return `${r.width.toFixed(0)}x${r.height.toFixed(0)}`; }))]), rows = await kp.evaluateAll((a) => new Set(a.map((e) => Math.round(e.getBoundingClientRect().top))).size);
  ok(`8枠が同じ大きさ（${sizes.join()}、${rows}行）`, sizes.length === 1 && rows === (touch ? 4 : 1) && (await tip.count()) === 0);
  const T = [], fit = []; for (let i = 0; i < 8; i++) { if (touch) await kp.nth(i).tap(); else await kp.nth(i).hover(); await pg.waitForTimeout(60); T.push(await tip.innerText()); fit.push(await tip.evaluate((e) => { const r = e.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight && document.querySelectorAll('#kptip').length === 1; })); }
  ok(`${touch ? 'タップ' : 'マウスを乗せる'}と、枠ごとの説明が1つだけ、画面の中に出る`, fit.every(Boolean) && T[0].startsWith('残＝') && T[1] === '目標＝月間目標の件数' && T[2].startsWith('生産性＝現状÷稼働日数\n合算予実＝') && T[3] === '1日＝訪問÷稼働日数' && T[4] === '率＝総対面÷訪問' && T[5] === '率＝主権対面÷総対面' && T[6] === '内の率＝宅内商談÷総対面\n外の率＝宅外商談÷総対面' && T[7] === '内の率＝宅内契約÷宅内商談\n外の率＝宅外契約÷宅外商談' && !/[★→■▶※⇒●◆＋]/.test(T.join()));
  const v = await kp.evaluateAll((a) => a.map((e) => ({ b: e.querySelector('b').textContent.replace(/,/g, '').match(/[\d.]+/g).map(Number), s: e.querySelector('small').textContent.replace(/,/g, '').match(/[\d.]+/g).map(Number) }))), V = { 稼働日数: v[0].b[0], 現状: v[1].b[0], 訪問: v[3].b[0], 総対面: v[4].b[0], 主権対面: v[5].b[0], 宅内商談: v[6].b[0], 宅外商談: v[6].b[1], 宅内契約: v[7].b[0], 宅外契約: v[7].b[1] };
  const f = (i, j = 0) => { const [x, y] = T[i].split('\n')[j].split('＝')[1].split('÷'); return V[x] / V[y]; }, p = (x) => +(x * 100).toFixed(2);
  ok('説明の式どおりに枠の数字を割ると、表示している値と同じになる', p(f(4)) === v[4].s[0] && p(f(5)) === v[5].s[0] && p(f(6)) === v[6].s[0] && p(f(6, 1)) === v[6].s[1] && p(f(7)) === v[7].s[0] && p(f(7, 1)) === v[7].s[1] && Math.round(f(3)) === v[3].s[1] && Math.abs(f(2) - v[2].b[0]) < 0.0051);
  if (touch) { await kp.nth(7).tap(); const c0 = await tip.count(); await kp.nth(6).tap(); await pg.locator('#mvsec h3').tap(); ok('もう一度タップするか、ほかをタップすると消える', c0 === 0 && (await tip.count()) === 0); }
  else { await pg.locator('#mvsec h3').hover(); const c0 = await tip.count(); await kp.nth(3).focus(); await pg.keyboard.press('Tab'); const c1 = await tip.innerText(); await pg.keyboard.press('Escape'); ok('マウスを外すと消え、Tabでも読め、Escで消える', c0 === 0 && c1 === T[4] && (await tip.count()) === 0); }
  const w = await pg.evaluate(() => { const x = window.MV.nippo.calc({ month: '2026-12', week: '2026-12-13', entry: null, rows: [], fb: { worked: 10, cum: 5, planned: 20 }, target: 9 }), e = document.createElement('div'); e.innerHTML = window.MV.nippo.section({ o: x, sup: {}, tid: 'x' }); return { rest: x.rest, fc: x.fc, t: [...e.querySelectorAll('.kp')].map((k) => k.dataset.tip) }; });
  ok('MV日報の値が無く計算で出したときは、その計算の式を出す', w.rest === 10 && w.fc === 10 && w.t[0] === '残＝予定稼働日数－稼働日数' && w.t[2].endsWith('合算予実＝現状÷稼働日数×稼働日数と残日数の合計'));
  ok('横スクロールと画面のエラーがない', (await pg.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)) && !er.length);
  await ctx.close();
}

/* この週の壁打ち履歴と編集履歴を消す：管理者だけ。その新人のその週の分だけが消え、ほかは変わらない（偽の Firestore） */
async function weekWipe(b, width) {
  const tag = `履歴を消す${width}`, ok = okf(tag), W = '2026-12-13', OWN = fs.readFileSync(path.join(DIR, 'firebase-config.js'), 'utf8').match(/[\w.-]+@[\w.-]+/)[0];
  const { ctx, pg } = await page(b, { width, user: 'kanri@example.com', name: '管理 花子', tag });
  await pg.goto(`${ORIGIN}/index.html`);
  await pg.evaluate(() => localStorage.setItem('__fakefs', JSON.stringify({ 'invites/kanri@example.com': { email: 'kanri@example.com', name: '管理 花子', role: 'admin' }, 'invites/leader@example.com': { email: 'leader@example.com', name: '見本 リーダー', role: 'leader' } }))); await pg.reload(); await pg.waitForTimeout(1200);
  const go = async (p, id) => { await p.evaluate((x) => { location.hash = `#p/${x}/now`; }, id); await p.waitForTimeout(300); }, box = `[data-b="wk.t22|${W}.pre.gap"]`;
  const type = async (v) => { await pg.locator(box).click(); await pg.keyboard.press('Control+A'); await pg.keyboard.type(v); await pg.evaluate(() => document.activeElement.blur()); await pg.waitForTimeout(1200); };
  await go(pg, 't22'); await type('見本の課題'); await type('見本の課題を直した');
  const all = async () => { const f = await fsGet(pg); return { f, s: JSON.parse(f['appState/main'].data) }; }, a0 = await all(), gen = a0.s.master.gen || '';
  await pg.evaluate(([gen, W]) => { const f = JSON.parse(localStorage.getItem('__fakefs')), put = (id, tid, week) => { const x = { kind: 'coach', traineeId: tid, week, gen, at: '2026-12-16T10:00', by: '見本', byEmail: 'leader@example.com' }; f['aiCoachLogs/' + id] = { ...x, res: JSON.stringify({ review: ['事実'], points: ['点'], questions: ['問い'], plans: ['案'] }) }; f['aiBeforeLogs/' + id] = { ...x, before: JSON.stringify({ issue: '前の課題', cause: '', evidence: '', plan: '', goal: '', promises: [] }) }; }; put('a01', 't22', W); put('a02', 't22', '2026-12-14'); put('a03', 't22', '2026-12-06'); put('a04', 't21', W); localStorage.setItem('__fakefs', JSON.stringify(f)); }, [gen, W]);
  await pg.reload(); await pg.waitForTimeout(1200); await go(pg, 't22');
  const L = pg.locator('[data-a="wkWipe"]'), ids = (f) => Object.keys(f).filter((k) => /^ai/.test(k)).sort().join();
  const txt = await pg.locator('.now')[mobM(pg) ? 'textContent' : 'innerText'](), sz = await L.evaluate((e) => parseFloat(getComputedStyle(e).fontSize));
  ok('管理者の週の画面に、小さな文字リンクで1つだけ出る。消す前は履歴・見比べ・記入者が出ている', (await L.count()) === 1 && (await L.innerText()) === 'この週の壁打ち履歴と編集履歴を消す' && sz <= 12.5 && txt.includes('編集履歴（') && txt.includes('壁打ち前の入力と見比べる') && txt.includes('最後の保存'));
  const b0 = await all(); await L.click(); const m = await pg.locator('.modal').innerText(); await pg.click('.modal [data-m="no"]'); await pg.waitForTimeout(300);
  ok('確認の画面に氏名と週が出て、やめると何も変わらない', m.includes('12/13(日)の週') && m.includes(await pg.evaluate(() => window.MV.DataSource.trainee('t22').name)) && ids((await all()).f) === ids(b0.f) && JSON.stringify((await all()).s.wk) === JSON.stringify(b0.s.wk));
  await L.click(); await pg.click('.modal [data-m="ok"]'); await pg.waitForTimeout(1300); const c = await all();
  ok('その新人のその週の壁打ちだけが、控えも合わせて消える（以前の月曜のキーも同じ週）', ids(c.f) === 'aiBeforeLogs/a03,aiBeforeLogs/a04,aiCoachLogs/a03,aiCoachLogs/a04');
  // 期待する形：その週の記録とアクションプランから log・meta・at だけを除いたもの
  const ex = JSON.parse(JSON.stringify(b0.s)), k = `t22|${W}`; [ex.wk[k], ...Object.values(ex.prom).filter((p) => p.tid === 't22' && p.wk === W)].forEach((r) => { delete r.log; delete r.meta; }); ex.wk[k].at = '';
  const sm = (x) => { const y = JSON.parse(JSON.stringify(x)); delete y.ui; return JSON.stringify(y, (q, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([p], [z]) => (p < z ? -1 : 1))) : v)); };
  ok('編集履歴と記入者・最後の保存だけが消え、書いた内容・MV日報の数字・ほかの週・ほかの新人は変わらない', sm(ex) === sm(c.s) && c.s.wk[k].pre.gap === '見本の課題を直した' && JSON.stringify(c.s.master) === JSON.stringify(b0.s.master));
  const see = async () => pg.evaluate((q) => { const last = document.querySelector('#lastsec'), n = document.querySelector('.now').cloneNode(true); n.querySelector('#lastsec').remove(); return { h: n.querySelectorAll('.hist').length, st: [...n.querySelectorAll('.stamp')].map((e) => e.textContent).join(''), ai: n.querySelectorAll('.aic,.aif,.aia').length, sv: n.querySelector('#savedat').textContent, last: !!last, hs: document.documentElement.scrollWidth > innerWidth + 1, t: document.querySelector(q).textContent }; }, box);
  const v1 = await see(); await pg.reload(); await pg.waitForTimeout(1200); await go(pg, 't22'); const v2 = await see();
  ok('画面からも消え、開き直しても戻らない。横スクロールも出ない', [v1, v2].every((v) => v.h === 0 && v.st === '' && v.ai === 0 && v.sv === '' && !v.hs && v.t === '見本の課題を直した'));
  await type('消したあとの記入'); ok('消したあとに書くと、また履歴が残る', ((await all()).s.wk[k].log || []).some((e) => e.text === '消したあとの記入'));
  const ro = await page(b, { ctx, width, user: 'leader@example.com', name: '見本 リーダー', tag: `${tag}・リーダー` }), q = ro.pg; await q.goto(`${ORIGIN}/index.html`); await q.waitForTimeout(1200); await go(q, 't21');
  const d0 = await all(); await q.evaluate((w) => { const e = document.createElement('button'); e.dataset.a = 'wkWipe'; e.dataset.tid = 't21'; e.dataset.w = w; document.getElementById('app').append(e); e.click(); e.remove(); }, W); await q.waitForTimeout(300); const d1 = await all();
  ok('管理者以外には出ず、直接呼び出しても消えない', (await q.locator('[data-a="wkWipe"]').count()) === 0 && (await q.locator('.modal').count()) === 0 && ids(d1.f) === ids(d0.f) && JSON.stringify(d1.s.wk) === JSON.stringify(d0.s.wk));
  const ow = await page(b, { ctx, width, user: OWN, name: '管理者', tag: `${tag}・最初の管理者` }); await ow.pg.goto(`${ORIGIN}/index.html`); await ow.pg.waitForTimeout(1200); await go(ow.pg, 't21');
  await ow.pg.click('[data-a="wkWipe"]'); await ow.pg.click('.modal [data-m="ok"]'); await ow.pg.waitForTimeout(1300); ok('最初の管理者も使える', ids((await all()).f) === 'aiBeforeLogs/a03,aiCoachLogs/a03');
  await ctx.close();
}

/* 招待メンバーの表示名：一覧でその場で直す。主担当の名前もそろい、最初の管理者の表示名も残る */
async function nameEdit(b, width) {
  const tag = `表示名${width}`, ok = okf(tag), OW = fs.readFileSync(path.join(DIR, 'firebase-config.js'), 'utf8').match(/OWNER_EMAIL = '([^']+)'/)[1], SUB = 'sub@example.com', LEAD = 'lead@example.com', LEAD2 = 'lead2@example.com';
  const { ctx, pg } = await page(b, { width, user: OW, tag });
  const boot = async (p, h = '') => { await p.goto(`${ORIGIN}/index.html${h}`); await p.waitForTimeout(1200); };
  await boot(pg); await pg.evaluate((l) => { const f = JSON.parse(localStorage.getItem('__fakefs') || '{}'); l.forEach(([e, name, role]) => { f['invites/' + e] = { email: e, name, role, invitedAt: 1, invitedBy: 'first@example.com' }; }); localStorage.setItem('__fakefs', JSON.stringify(f)); }, [[SUB, '見本 管理', 'admin'], [LEAD, '河村', 'leader'], [LEAD2, '', 'leader']]);
  const inv = async (p) => { await p.goto(`${ORIGIN}/js/week-keys.js`); await boot(p, '#invites'); }, row = (e, p = pg) => p.locator(`.ivr[data-em="${e}"]`), box = (e, p) => row(e, p).locator('[data-ivn]'), btn = (e, p) => row(e, p).locator('[data-a="invName"]'), say = (p = pg) => p.locator('#toast').innerText(), data = async () => JSON.parse((await fsGet(pg))['appState/main'].data);
  const set = async (e, v, p = pg) => { await box(e, p).fill(v); await btn(e, p).click(); await p.waitForTimeout(900); };
  const mains = (p = pg) => p.evaluate(() => window.MV.DataSource.trainees().map((t) => t.main || '').sort().join());
  await inv(pg);
  ok('一覧に丸い1文字アイコンが無く、表示名の欄と権限の印がそれぞれ同じ位置にそろう', (await pg.locator('.ivr').count()) === 4 && (await pg.locator('#invites .av, .uchip .av').count()) === 0 && await pg.evaluate((m) => { const x = (q, k) => new Set([...document.querySelectorAll(q)].map((e) => Math.round(e.getBoundingClientRect()[k]))).size === 1; return x('.ivn input', 'left') && x('.ivn input', 'width') && x('.ivk .tag', m ? 'right' : 'left'); }, width < 500));
  ok('追加の欄の案内は「例：山田 太郎（フルネーム）」', (await pg.locator('[data-iv="name"]').getAttribute('placeholder')) === '例：山田 太郎（フルネーム）');
  const hid = await btn(LEAD).isVisible(); await box(LEAD).fill('   '); const vis = await btn(LEAD).isVisible(); await btn(LEAD).click(); await pg.waitForTimeout(300); const t0 = await say();
  ok('「保存」は直したときだけ出る。空では保存しない', !hid && vis && t0.includes('表示名を入れてください') && (await fsGet(pg))['invites/' + LEAD].name === '河村');
  await set(LEAD, '見本 管理');
  ok('同じ表示名の人がいるときは保存しない', (await say()).includes('同じ表示名の人がいます') && (await fsGet(pg))['invites/' + LEAD].name === '河村');
  const b0 = await mains(), c0 = JSON.stringify((await data()).com); await box(LEAD).fill('見本　花子'); await box(LEAD).press('Enter'); await pg.waitForTimeout(1200);
  const g = (await fsGet(pg))['invites/' + LEAD], d1 = await data();
  ok('一覧で直してEnterで保存でき、権限と招待の記録は変わらない', g.name === '見本 花子' && g.role === 'leader' && g.invitedAt === 1 && g.invitedBy === 'first@example.com' && (await box(LEAD).inputValue()) === '見本 花子');
  ok('担当の新人の主担当と、主担当の候補も新しい名前にそろう。ほかの主担当とメモの記録は変わらない', b0.includes('河村') && (await mains()) === b0.split(',').map((x) => (x === '河村' ? '見本 花子' : x)).sort().join() && d1.master.opts.main.includes('見本 花子') && !d1.master.opts.main.includes('河村') && JSON.stringify(d1.com) === c0);
  // 組織のリーダーの氏名と表示名が同じなら、そのグループを編集できる
  const warn = (e) => row(e).locator('.red').count(); await grpOn(pg); await pg.evaluate(() => { const s = window.MV.app.state(); s.master.added.k2.name = '見本 花子'; window.MV.DataSource.useLocal(s.master); }); await saveNow(pg); await inv(pg);
  const { pg: pl } = await page(b, { ctx, width, user: LEAD, name: 'G名', tag: `${tag}・リーダー` }); await boot(pl, '#p/t23/now');
  ok('名前を変えたリーダーは、右上に新しい名前が出て、自分のグループのメンバーを編集できる', (await pl.locator('.uchip b').textContent()) === '見本 花子' && (await pl.locator('#rolock').count()) === 0 && (await pl.locator('#anasec [contenteditable]').count()) > 0);
  await set(LEAD2, '見本 次郎');
  ok('表示名が空だった人にも付けられる。組織のリーダーと名前が合わない人にだけ、赤字の知らせが出る', (await fsGet(pg))['invites/' + LEAD2].name === '見本 次郎' && (await warn(LEAD2)) === 1 && (await warn(LEAD)) === 0 && (await warn(SUB)) === 0 && (await row(LEAD2).innerText()).includes('組織に一致するリーダーなし') && await pg.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  // 最初の管理者
  await set(OW, '見本 一郎'); await inv(pg);
  ok('最初の管理者の表示名も一覧で直せて、開き直しても一覧と右上に出る', (await box(OW).inputValue()) === '見本 一郎' && (await pg.locator('.uchip b').textContent()) === '見本 一郎' && (await data()).master.ownerName === '見本 一郎' && !(await fsGet(pg))['invites/' + OW] && (await row(OW).innerText()).includes('外せません'));
  const { pg: pa } = await page(b, { ctx, width, user: SUB, name: 'G名', tag: `${tag}・管理者` }); await inv(pa);
  const seen = await box(OW, pa).inputValue(); await set(SUB, '見本 三郎', pa); const s1 = (await fsGet(pa))['invites/' + SUB];
  ok('追加した管理者にも同じ名前が見え、自分の表示名も直せる。権限の制約は変わらない', seen === '見本 一郎' && s1.name === '見本 三郎' && s1.role === 'admin' && (await pa.locator('.uchip b').textContent()) === '見本 三郎' && (await row(SUB, pa).innerText()).includes('自分の権限は変えられません') && (await pa.locator(`.ivr[data-em="${OW}"] [data-a="invDel"], .ivr[data-em="${OW}"] [data-a="invRole"]`).count()) === 0);
  // 保存できなかったとき（招待が先に外されていた）
  await inv(pg); await pg.evaluate((e) => { const f = JSON.parse(localStorage.getItem('__fakefs')); delete f['invites/' + e]; localStorage.setItem('__fakefs', JSON.stringify(f)); }, LEAD);
  await set(LEAD, '見本 四郎');
  ok('保存できなかったときは知らせ、主担当の名前も変えない', (await say()).includes('表示名を変更できませんでした') && (await box(LEAD).inputValue()) === '見本 四郎' && (await mains()).includes('見本 花子') && !(await mains()).includes('見本 四郎'));
  await inv(pg); await pg.click('#datasec [data-a="blank"]'); await pg.click('.mdl [data-m="ok"]'); await pg.waitForTimeout(1200);
  ok('空から始めても、最初の管理者の表示名は残る', (await data()).master.ownerName === '見本 一郎' && await pg.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  await ctx.close();
}

/* 編集できる範囲：全消去は最初の管理者だけ、リーダーの編集は自分のグループのメンバーだけ（閲覧は全員分） */
async function scope(b, width) {
  const tag = `編集範囲${width}`, H = await open(b, width, tag), { pg, ok } = H, K = 'merveille-weekly-mtg:v2';
  // 録音の箱を2人分用意しておく（t04 は原、t23・t25 は河村のグループ）
  await H.w(1200); // アプリの遅れて走る保存が済んでから書く（途中に割り込まれると、用意した箱が消える）
  await pg.evaluate((k) => { const s = JSON.parse(localStorage.getItem(k)); addEventListener('pagehide', () => localStorage.setItem(k, JSON.stringify(s))); s.recBoxes = Object.fromEntries([['rbx1', 't04'], ['rbx2', 't23']].map(([id, t]) => [id, { id, traineeId: t, title: '見本の箱', memo: '', createdBy: '原', createdAt: '2026-12-16T10:00', log: [] }])); localStorage.setItem(k, JSON.stringify(s)); }, K);
  const as = async (q, h) => { await pg.goto('about:blank'); await pg.goto(BASE + q + h); await H.w(400); }, lead = (h, n = '河村') => as(`&role=leader&name=${encodeURIComponent(n)}`, h);
  const edit = (f, x) => pg.evaluate(([src, k, y]) => { const s = JSON.parse(localStorage.getItem(k)); new Function('s', 'x', src)(s, y); addEventListener('pagehide', () => localStorage.setItem(k, JSON.stringify(s))); }, [f, K, x]);
  await edit(GRP);
  const dump = () => pg.evaluate(() => { const { ui, seq, ...s } = window.MV.app.state(); return JSON.stringify(s); });
  /** 画面に無いボタンを足して押す（操作の側でも止まることの確認）。確認の窓が出たら閉じて1を返す */
  const force = async (a, d = {}) => { await pg.evaluate(([x, y]) => { const n = document.createElement('button'); n.dataset.a = x; Object.assign(n.dataset, y); document.getElementById('app').append(n); n.click(); n.remove(); }, [a, d]); await H.w(40); const n = await pg.locator('.modal').count(); if (n) await pg.evaluate(() => document.querySelectorAll('.modal').forEach((m) => m.remove())); return n; };
  const say = () => pg.locator('#toast').innerText();
  const open3 = async () => { const r = []; for (const id of ['t04', 't23']) { await H.go(`#p/${id}/now`); r.push((await pg.locator('#rolock').count()) === 0 && (await pg.locator('#anasec [contenteditable]').count()) > 0); } return r.every(Boolean); };

  // 1. 最初の管理者
  await as('', '#invites');
  ok('最初の管理者：全消去と試作データへの戻し、招待の管理が使える', (await pg.locator('#datasec [data-a="blank"], #datasec [data-a="reset"]').count()) === 2 && (await pg.locator('.side [data-a="reset"]').count()) === 1 && (await pg.locator('[data-a="invAdd"]').count()) === 1 && (await force('blank')) + (await force('reset')) === 2);
  const info = await pg.locator('#roleinfo').innerText();
  ok('権限の説明：全消去は最初の管理者だけ、リーダーの編集は自分のグループのメンバーだけと分かる', info.includes('データの全消去と初期化は、最初の管理者だけができます') && info.includes('自分のグループのメンバーだけ') && !(await pg.locator('#roleinfo li').nth(1).innerText()).includes('全消去'));
  await pg.fill('[data-iv="email"]', 'x@example.com'); await pg.click('[data-a="invAdd"]'); await H.w(300);
  const msg = async () => { await pg.click('.ivr [data-a="invRole"]'); await H.w(100); const t = await pg.locator('.mdl').innerText(); await pg.click('.mdl [data-m="ok"]'); await H.w(300); return t; }, up = await msg(), down = await msg();
  ok('権限の変更の確認にも「全消去」は出ず、できることが正しい', !(up + down).includes('全消去') && up.includes('全員の記録の編集') && down.includes('自分のグループのメンバーだけ'));
  ok('最初の管理者：全員分を編集できる', await open3());

  // 2. 追加した管理者
  await as('&role=admin', '#invites');
  ok('追加した管理者：招待の管理・人の削除・氏名紐付けは使え、全消去と試作データへの戻しは出ない', (await pg.locator('.uchip em').innerText()) === '管理者' && (await pg.locator('[data-a="invAdd"]').count()) === 1 && (await pg.locator('[data-a="delPpl"]').count()) === 1 && (await pg.locator('[data-a="mvMap"]').count()) === 1 && (await pg.locator('#datasec, [data-a="blank"], [data-a="reset"]').count()) === 0);
  const a0 = await dump(); let am = 0; for (const a of ['blank', 'doBlank', 'reset', 'doReset']) am += await force(a); await pg.evaluate(() => window.MV.app.reset()); am += await pg.locator('.modal').count();
  ok('追加した管理者：直接呼び出しても、全消去と試作データへの戻しはできない', am === 0 && (await dump()) === a0 && (await say()).includes('最初の管理者だけ'));
  ok('追加した管理者：全員分を編集できる', await open3());

  // 3. リーダー：自分のグループのメンバー
  await lead('#p/t23/now');
  ok('リーダー：自分のグループのメンバーは、閲覧専用にならず、記入・壁打ち・録音・メモが使える', (await pg.locator('#rolock').count()) === 0 && await pg.locator('#aibtn').isEnabled() && (await pg.locator('.radd').count()) === 1 && (await pg.locator('[data-a="recDel"]').count()) === 1 && (await pg.locator('[data-a="addCom"]').count()) === 1);
  await pg.fill('#anasec [data-b$=".pre.gap"]', '自分の担当に書いた課題'); await H.w(400);
  await pg.fill('#memo textarea', '自分の担当へのメモ'); await pg.click('[data-a="addCom"]'); await H.w(300);
  const s1 = JSON.parse(await dump());
  ok('リーダー：自分のグループのメンバーへの記入が保存される', s1.wk['t23|2026-12-13'].pre.gap === '自分の担当に書いた課題' && Object.values(s1.com).some((c) => c.tid === 't23' && c.text === '自分の担当へのメモ' && c.name === '河村'));
  await H.go('#p/t23/info'); await pg.fill('.info [data-b$=".subId"]', '見本の担当'); await pg.locator('.info [data-b$=".subId"]').blur(); await H.w(400);
  ok('リーダー：自分のグループのメンバーの基本情報を直せる', (await dump()).includes('"subId":"見本の担当"'));
  await H.go('#p/t23/end');
  ok('リーダー：自分のグループのメンバーの管理を終了できる', await pg.locator('[data-a="endIt"]').isEnabled());

  // 4. リーダー：ほかのグループの人
  await H.go('#p/t04/now');
  ok('リーダー：ほかのグループの人は、理由つきで閲覧専用と出る', (await pg.locator('#rolock').innerText()) === RO && await pg.locator('#rolock').isVisible());
  if (process.env.SHOT) await pg.screenshot({ path: `${process.env.SHOT}/sc_${width}.png`, fullPage: true });
  const ACT = ['aiAsk', 'recUrl', 'recDel', 'res', 'chg', 'chgEv', 'ev', 'carryP', 'pSel', 'pDelSel', 'addProm', 'addCom', 'mbNote', 'mbEdit', 'setCls', 'reason', 'endIt', 'restore'];
  const free = () => pg.evaluate((A) => [...document.querySelectorAll('.bb [contenteditable], .bb input, .bb textarea, .bb select')].filter((x) => x.isContentEditable || (!x.disabled && !x.matches('.cmf, [data-a2="mbYear"]'))).length + document.querySelectorAll(A.map((a) => `.bb [data-a="${a}"]`).join()).length, ACT);
  const left = {}; for (const t of ['now', 'past', 'trend', 'recs', 'info', 'end']) { await H.go(`#p/t04/${t}`); left[t] = [await free(), (await pg.locator('#rolock').count()) === 1]; }
  ok('閲覧専用：6つのタブのどれにも、使える入力欄と編集のボタンが無い', Object.values(left).every(([n, r]) => n === 0 && r)); if (Object.values(left).some(([n]) => n)) console.log('  残り', JSON.stringify(left));
  await H.go('#p/t04/now');
  const see = mobM(pg) ? (await pg.locator('.bb').textContent()) + (await pg.locator('#memo').textContent()) : await pg.locator('.bb').innerText();
  ok('閲覧専用：課題・解決策、アクションプラン、結果、メモ、録音の箱は読める。印刷のボタンは無い', ['着地予測6件で目標10件', '同行して、決めた切り返しを確かめる', '○ できた', '同行1回目', '水曜の朝礼'].every((x) => see.includes(x)) && (await pg.locator('.rbt').inputValue()) === '見本の箱' && (await pg.locator('[data-a="prMonth"]').count()) === 0 && !/[★→■▶※⇒●◆＋]/.test(await pg.locator('#rolock').innerText()));
  ok('閲覧専用：横スクロールが出ない', await H.noHScroll());
  const b0 = await dump(), pid = JSON.parse(b0); const p04 = Object.values(pid.prom).filter((p) => p.tid === 't04').map((p) => p.id); let fm = 0;
  for (const a of ACT) { const d = /^(res|chg|chgEv|ev|carryP|pSel)$/.test(a) ? { id: p04[0], v: 'no' } : a === 'recUrl' || a === 'recDel' ? { tid: 't04', bid: 'rbx1' } : { tid: 't04', v: 'quit', sec: 'prom', force: '1' }; fm += await force(a, d); }
  ok('閲覧専用：直接呼び出しても、どの編集も動かない', fm === 0 && (await dump()) === b0 && (await say()).includes(RO));
  await pg.evaluate((id) => {
    const put = (d, v) => { const n = document.createElement('input'); Object.assign(n.dataset, d); document.getElementById('app').append(n); n.value = v; n.focus(); ['input', 'change'].forEach((e) => { document.getElementById('app').append(n); n.dispatchEvent(new Event(e, { bubbles: true })); }); n.remove(); };
    [{ b: 'wk.t04|2026-12-13.pre.gap' }, { b: 'wk.t04|2026-12-13.share' }, { b: `prom.${id}.what` }, { b: `pres.${id}.why` }, { b: 'master.edits.t04.name' }, { b: 'master.targets.t04|2026-12', t: 'int' }, { b: 'master.pstd.per.t04', t: 'num' }, { num: 'planned', tid: 't04' }, { sup: 'wins', tid: 't04' }, { rb: 'rbx1', f: 'title' }].forEach((d) => put(d, '5'));
  }, p04[0]); await H.w(300);
  ok('閲覧専用：入力の出来事を直接起こしても、記録は変わらない', (await dump()) === b0);

  // 5. リーダーにもこれまでどおり残すもの
  await H.go('#targets');
  await pg.fill('[data-b="master.targets.t04|2026-12"]', '12'); await pg.locator('[data-b="master.targets.t04|2026-12"]').blur(); await H.w(300);
  await pg.fill('[data-num="planned"][data-tid="t04"]', '18'); await pg.locator('[data-num="planned"][data-tid="t04"]').blur(); await H.w(300);
  await pg.fill('.oped[data-k="label"] .opin', '見本の区分'); await pg.click('.oped[data-k="label"] [data-a="optAdd"]'); await H.w(300);
  const s2 = JSON.parse(await dump());
  ok('リーダー：月間目標と目標達成基準は、全員分を今までどおり変えられ、選択肢も整理できる', s2.master.targets['t04|2026-12'] === 12 && s2.master.metrics['t04|2026-12-13'].planned === 18 && s2.master.opts.label.includes('見本の区分'));
  const org = async () => { await pg.evaluate(() => document.querySelector('.addrow [data-a="boxOrg"]').click()); }, close = () => pg.click('#boxorgm [data-bx="close"]');
  await org(); await pg.fill('#bxnew', '見本の課'); await pg.click('#boxorgm [data-bx="add"]'); await H.w(200); await pg.selectOption('[data-bxp="t04"]', '見本の課'); await H.w(200); await close();
  ok('リーダー：所属の箱の追加と、人の箱の移動ができる', (await pg.evaluate(() => window.MV.app.state().master.edits.t04.dept)) === '見本の課');
  // 組織と計画は見るだけで、リーダーが自分のグループを広げることはできない
  await H.go('#org'); const g0 = await pg.evaluate(() => JSON.stringify(window.MV.app.state().master.org)); let gm = 0; for (const a of ['orgAdd', 'orgEdit', 'orgMemAdd', 'orgPer']) gm += await force(a, { id: 'g2', tid: 't04', kind: 'group' });
  ok('リーダー：組織は変えられず、ほかのグループの人を自分のグループへ移せない', gm === 0 && (await pg.locator('#org [data-a="orgMemAdd"], #org [data-a="orgEdit"], #org [data-a="orgPer"]').count()) === 0 && (await pg.evaluate(() => JSON.stringify(window.MV.app.state().master.org))) === g0);
  if (width >= 1280) {
    await pg.setViewportSize({ width, height: 2200 }); await H.w(200); await openGrps(pg); // 一覧を送らずに、両方の箱が見える高さにする
    const f2 = await pg.locator('.plist .pp[data-tid="t04"]').first().boundingBox(), to = await pg.locator('.pgx[data-g="org:g2"] > .gh').boundingBox();
    await pg.mouse.move(f2.x + 40, f2.y + 10); await pg.mouse.down(); await pg.mouse.move(f2.x + 60, f2.y + 24, { steps: 3 }); await pg.mouse.move(to.x + 40, to.y + 8, { steps: 6 }); await pg.mouse.up(); await H.w(300);
    ok('リーダー：左の一覧のドラッグでも、グループは変えられない', (await pg.evaluate(() => JSON.stringify(window.MV.app.state().master.org))) === g0);
    await pg.setViewportSize({ width, height: 900 });
  }
  await pg.click('[data-a="addT"]'); await H.w(150); const def = await pg.locator('.af [name="main"]').count();
  await pg.fill('.af [name="name"]', '見本 新人'); await pg.click('.af [type="submit"]'); await H.w(400);
  ok('リーダー：人を追加すると自分のグループに入り、そのまま編集できる', def === 0 && await pg.evaluate(() => { const M = window.MV.app.state().master, t = Object.values(M.added).find((x) => x.name === '見本 新人'); return M.org.mem[t.id] === 'g2'; }) && (await pg.locator('.bh h1').innerText()).includes('見本 新人') && (await pg.locator('#rolock').count()) === 0 && (await pg.locator('#anasec [contenteditable]').count()) > 0);
  await lead('#p/t23/now', '組織にいない人'); const nb = [await free(), await pg.locator('#rolock').count()].join(); await H.go('#p/t04/now');
  ok('組織のリーダーではない人は、だれも編集できない（閲覧はできる）', nb === '0,1' && (await free()) === 0 && (await pg.locator('#anasec').count()) === 1);

  // 課のリーダーは、下のグループの全員を編集できる。メンバーと同じ名前の人には権限が付かない
  await edit(`const M = s.master, d = M.org.nodes.d1; M.added.k3 = { id: 'k3', code: '', name: '見本 課長', dept: '', label: '', join: '', start: '', main: '', subId: '' }; M.org.mem.k3 = 'd1'; d.lead = 'k3';`);
  await lead('#p/t23/now', '見本課長'); ok('課のリーダー：課の中のどのグループの人も編集できる', await open3());
  await lead('#p/t23/now', '見本'); ok('表示名が名字だけでも、その名字の人が1人だけなら同じ人とみなす', (await pg.locator('#rolock').count()) === (await pg.evaluate(() => window.MV.DataSource.trainees().filter((t) => t.name.startsWith('見本 ')).length > 1) ? 1 : 0));
  await lead('#p/t25/now', '森 千夏'); ok('同じグループのメンバーと同じ名前でログインしても、編集はできない', (await pg.locator('#rolock').count()) === 1 && (await free()) === 0);

  // 6. 氏名の照らし合わせ、組織に未所属の人、管理終了した人
  await edit(`delete s.master.org.mem.t25; s.master.ended.t04 = { start: '', end: '2026-12-17', reason: 'indep', at: '2026-12-17' }; s.master.ended.t23 = { start: '', end: '2026-12-17', reason: 'indep', at: '2026-12-17' };`);
  await lead('#p/t25/now', ' 河村 ');
  ok('組織に未所属の人は、管理者だけが編集できる（以前の主担当の名前では権限が付かない）', (await pg.locator('#rolock').innerText()) === RO && (await free()) === 0);
  await H.go('#p/t04/end'); const r1 = await pg.locator('[data-a="restore"]').count(); await H.go('#p/t23/end'); const r2 = await pg.locator('[data-a="restore"]').count();
  ok('管理に戻せるのも自分のグループの人だけ。表示名の前後の空白は無視して照らし合わせる', r1 === 0 && r2 === 1);
  await as('&role=admin', '#p/t25/now');
  ok('組織に未所属の人も、管理者は編集できる', (await pg.locator('#rolock').count()) === 0 && (await free()) > 0);
  await H.ctx.close();
}

/* 左下の「その他」と、ログイン中の人のグループの先頭の人から始まること */
async function ownFirst(b, width) {
  const H = await open(b, width, `担当最上位${width}`, '', { sideClosed: 1 }), { pg, ok } = H, mobile = width < 500, K = 'merveille-weekly-mtg:v2';
  const as = async (n, h = '', role = 'leader') => { await pg.goto('about:blank'); await pg.goto(`${BASE}&role=${role}&name=${encodeURIComponent(n)}${h}`); await H.w(400); };
  const edit = async (f) => { await H.w(900); /* 並び替えの保存が済んでから読む */ await pg.evaluate(([src, k]) => { const s = JSON.parse(localStorage.getItem(k)); new Function('s', src)(s); addEventListener('pagehide', () => localStorage.setItem(k, JSON.stringify(s))); }, [f, K]); };
  const heads = () => pg.evaluate(() => [...document.querySelectorAll('.plist .pgx .gl')].map((e) => e.textContent)), tids = (q = '.plist') => pg.evaluate((x) => [...document.querySelectorAll(`${x} .pp`)].map((e) => e.dataset.tid), q);
  const seen = (q) => pg.evaluate((x) => [...document.querySelectorAll(x)].some((e) => e.getClientRects().length), q);
  // その他
  ok('「その他」は閉じて始まり、中のボタンとリンクは見えない', (await pg.locator('.sach').innerText()).trim() === 'その他' && (await pg.locator('.sach').getAttribute('aria-expanded')) === 'false' && !(await seen('.sacb *')));
  await pg.click('.sach'); await H.w(); await openGrps(pg);
  ok('開くと、人の追加・管理終了・招待メンバーが出る', (await seen('[data-a="addT"]')) && (await seen('a[href="#ended"]')) && (await seen('a[href="#invites"]')) && (await seen('[data-a="boxOrg"]')) === !mobile && await H.noHScroll());
  await pg.reload(); await H.w(300);
  ok('開いたまま再読み込みしても、閉じて始まる', !(await seen('.sacb *')));
  await as('河村'); await pg.click('.sach'); await H.w(); await openGrps(pg);
  ok('リーダーの「その他」には、招待メンバー・人を削除・氏名紐付けが無く、人の追加と管理終了がある', (await seen('[data-a="addT"]')) && (await seen('a[href="#ended"]')) && (await pg.locator('a[href="#invites"], [data-a="delPpl"], [data-a="mvMap"]').count()) === 0);
  // 担当がいない人：これまでの並びと最初の人のまま
  await as('担当なし'); await pg.evaluate(() => { addEventListener('pagehide', () => localStorage.removeItem('mv_nav_v1')); }); await as('担当なし'); const plain = mobile ? null : [await heads(), await tids()];
  ok('担当が0名なら、最初の人はこれまでどおり', (await H.boxName()) === '藤井 蓮');
  if (!mobile) ok('担当が0名なら、箱の並びもこれまでどおり', plain[0].join() === (await pg.evaluate(() => window.MV.app.state().master.opts.dept.join())) && plain[0].length === 8);
  await H.go('#p/t24/trend'); await as('担当なし');
  ok('担当が0名なら、開き直したときに直前の画面から始まる', (await H.nav()) === 't24/trend');
  // グループのリーダー
  const forget = () => pg.evaluate(() => { addEventListener('pagehide', () => localStorage.removeItem('mv_nav_v1')); });
  await edit(GRP); await as('河村'); ok('リーダーが開き直しても、前回見ていた人とタブから始まる', (await H.nav()) === 't24/trend');
  // 前回の記録が無いとき、その人がいないとき：組織の一番上の課の、先頭のグループの先頭の人（リーダーと管理者で同じ）
  const topP = await pg.evaluate(() => { const o = window.MV.app.state().master.org, by = (p) => Object.values(o.nodes).filter((n) => (n.parent || '') === p).sort((a, b) => (a.ord || 0) - (b.ord || 0)), top = by('').flatMap((n) => (n.kind === 'hq' ? by(n.id) : [n])); for (const d of top) for (const g of [...by(d.id), d]) { const e = g.lead || Object.keys(o.mem).find((t) => o.mem[t] === g.id); if (e) return [g.id, g.lead || '']; } return []; });
  const okTop = async () => { const v = await H.nav(), id = v.split('/')[0]; return v.endsWith('/now') && (topP[1] ? id === topP[1] : await pg.evaluate(([i, g]) => window.MV.app.state().master.org.mem[i] === g, [id, topP[0]])); };
  const st0 = []; for (const [n, r] of [['河村', 'leader'], ['河村', 'admin'], ['担当なし', 'admin']]) { await forget(); await as(n, '', r); st0.push([await H.nav(), await okTop()]); }
  ok(`前回の記録が無ければ、組織の先頭の人から始まる。リーダーも管理者も同じ（${st0.map((x) => x[0]).join('、')}）`, st0.every((x) => x[1] && x[0] === st0[0][0]));
  await pg.evaluate(() => { addEventListener('pagehide', () => localStorage.setItem('mv_nav_v1', '{"view":"box","vtid":"nobody","tab":"trend"}')); }); await as('河村', '', 'admin'); ok('前回の人がもういないときも、組織の先頭の人から始まる', (await H.nav()) === st0[0][0]);
  await H.go('#board'); await as('河村', '', 'admin'); ok('チーム一覧を見ていたときは、チーム一覧から始まる', (await H.nav()) === 'board');
  if (mobile) { await H.go('#p/t04/now'); await pg.click('.mnav [data-v="num"]'); await H.w(200); await as('河村', '', 'admin'); const a = await pg.locator('.mnav .on').innerText(), v = await H.nav(); await pg.click('.mnav [data-v="rec"]'); await H.w(200); await pg.reload(); await H.w(400); ok(`スマホの「実績」「録音」も、開き直しや再読み込みで同じタブから始まる（${a}）`, a === '実績' && v === 't04/now' && (await pg.locator('.mnav .on').innerText()) === '録音'); await pg.click('.mnav [data-v="now"]'); }
  await H.go('#p/t23/now'); await as('河村');
  ok('スマホの「人を選ぶ」も、自分のグループが一番上', (await pg.locator('.psel optgroup').first().getAttribute('label')) === '自分のグループ 2名' && (await pg.locator('.psel option').count()) === 10 && (await pg.locator('.psel option').evaluateAll((a) => a.slice(0, 2).map((x) => x.value).sort().join())) === 't23,t25');
  if (mobile) await pg.selectOption('.psel select', 't04'); else { await openGrps(pg); await H.click('.pp[data-tid="t04"]'); } await H.w(300);
  await pg.reload(); await H.w(300); ok('同じタブの再読み込みでは、見ていた人のまま', (await pg.locator('#rolock').count()) === 1);
  await as('河村', '#p/t04/info'); ok('URLで新人を指定したときは、その人が開く', (await H.nav()) === 't04/info');
  await as('河村', '', 'admin'); ok('管理者でも、前回見ていた画面から始まる', (await H.nav()) === 't04/info');
  if (mobile) { ok('スマホで横スクロールなし', await H.noHScroll()); await H.ctx.close(); return; }
  await as('河村');
  const g1 = await pg.evaluate(() => [...document.querySelectorAll('.plist > .pgx')].map((x) => x.dataset.g)), a1 = await tids();
  ok(`左の一覧は課とグループで、自分のグループに2名、全員が1度ずつ出る（${g1.join('・')}）`, g1[0] === 'org:d1' && !g1.some((x) => /^(main|dept):/.test(x)) && (await tids('.pgx[data-g="org:g2"]')).join() === 't23,t25' && a1.length === 8 && new Set(a1).size === 8);
  // 組織がまだ無く、以前の「来週の重点」の印が残っている人がいるとき
  await edit(`delete s.master.org; delete s.master.added.k1; delete s.master.added.k2; const d = s.master.edits; ['t21', 't22', 't25', 't26'].forEach((t) => { d[t] = Object.assign({}, d[t], { dept: '新人B' }); }); s.master.nx = { t24: { name: '原', ts: '2026-12-16T10:00' }, t25: { name: '河村', ts: '2026-12-16T10:00' } };`);
  await as('担当なし'); await pg.evaluate(() => { addEventListener('pagehide', () => localStorage.removeItem('mv_nav_v1')); }); await as('担当なし'); const m = await tids('.pgx[data-g="dept:新人B"]');
  ok(`組織が無いときは、課ごとの箱に全員が入る（${m.join()}）`, m.slice().sort().join() === 't21,t22,t25,t26');
  const h3 = await heads(), a3 = await tids();
  ok(`以前の「来週の重点」の印があっても、別の箱は作らず、それぞれの箱に出る（${h3.join('・')}）`, !h3.some((x) => x.includes('来週の重点')) && a3.length === 8 && new Set(a3).size === 8);
  ok(`最初に開く人は、左の一覧の先頭の人と同じ（${await H.nav()}、${a3[0]}）`, (await H.nav()) === `${a3[0]}/now`);
  await as('担当なし'); ok('担当が0名のときも、来週の重点の箱は出ない', !(await heads()).some((x) => x.includes('来週の重点')) && (await tids()).length === 8);
  // 以前の絞り込みが残っているブラウザでも、全員が出る
  await edit(`Object.assign(s.ui || (s.ui = {}), { mf: ':nx', lf: '協力店' });`); await as('河村');
  ok('以前の絞り込みが覚えられていても、全員が出る', (await tids()).length === 8);
  // ログアウトして同じタブで入り直す
  await pg.evaluate(() => { location.hash = '#p/t04/trend'; }); await H.w(200);
  await pg.click('[data-a="logout"]'); await H.w(200);
  ok('ログアウトすると、履歴に開いていた人を残さない', await pg.evaluate(() => !(history.state && history.state.mvNav)));
  await H.ctx.close();
}

/* 見出しの「MV日報から自動取得済み」：どの人でも、同じ画面の幅なら同じ位置に出る */
async function pillFix(b) {
  for (const width of [1440, 1280, 1024, 900, 821, 768, 390]) {
    const H = await open(b, width, `取得表示${width}`), { pg, ok } = H;
    // 氏名とラベルの長さ、表示の種類を変える
    await pg.evaluate((k) => { const s = JSON.parse(localStorage.getItem(k)), e = s.master.edits; const set = (t, o) => { e[t] = Object.assign({}, e[t], o); }; set('t21', { name: '見本のとても長い氏名の新人さん' }); set('t04', { name: '見', dept: '長い名前の営業部第一課東京中央' }); addEventListener('pagehide', () => localStorage.setItem(k, JSON.stringify(s))); }, 'merveille-weekly-mtg:v2');
    await pg.reload(); await H.w(300);
    const at = [];
    for (const id of ['t21', 't04', 't22', 't23', 't24', 't25', 't26', 't15']) {
      await H.go(`#p/${id}/now`);
      at.push(...await pg.evaluate(() => { const m = innerWidth <= 820, p = document.querySelector('.mvpl'), h = (m ? p.parentElement : document.querySelector('.bh')).getBoundingClientRect(), out = []; for (const x of [p.innerHTML, '<b>MV日報から自動取得済み</b>12/28(水) 23:59 時点', 'MV日報 未連携']) { p.innerHTML = x; const r = p.getBoundingClientRect(), n = (m ? p.previousElementSibling || { getBoundingClientRect: () => ({ right: 0 }) } : document.querySelector('.bh .nml')).getBoundingClientRect(); if (m) { out.push(String(p.scrollWidth <= p.clientWidth + 1 && Math.abs(r.right - h.right) < 3 && r.left >= h.left && (n.right <= r.left || r.top >= n.bottom - 1))); continue; } out.push([Math.round(r.left - h.left), Math.round(r.top - h.top), Math.round(r.width), p.scrollWidth <= p.clientWidth + 1 && r.right <= h.right && r.left >= h.left && (n.right <= r.left || n.top >= r.bottom)].join()); } return out; }));
    }
    ok(`8名とも、氏名・ラベル・表示の種類が違っても${width <= 820 ? '右端にそろい' : '同じ位置と幅で'}、はみ出しも重なりもない（${[...new Set(at)].join(' / ')}）`, at.length === 24 && new Set(at).size === 1 && at[0].endsWith('true') && await H.noHScroll());
    await H.ctx.close();
  }
}

/* 契約件数：本番と同じ形（15日分で24件。20日の週は4件）が、マス・見出し・週グラフでそろう。日別に無い分は「日付不明」で出す */
async function calLive(b, width) {
  const H = await open(b, width, `契約件数${width}`), { pg, ok } = H;
  await H.reset();
  const live = [[3, 1], [7, 3], [8, 1], [10, 1], [11, 2], [12, 1], [13, 2], [14, 3], [16, 2], [18, 1], [20, 1], [21, 1], [25, 1], [26, 1], [28, 3]].map(([d, n]) => [d, 1, null, n]);
  await pg.evaluate(() => { const X = window.MV.seedExternal; X.today = '2026-12-30'; X.weeks.push('2026-12-20', '2026-12-27'); document.querySelector('[data-a="home"]').click(); }); await H.w(300);
  const put = async (cum) => {
    await pg.evaluate(([days, wins]) => { const M = window.MV.app.state().master; M.mv = M.mv || {}; M.metrics = M.metrics || {}; M.mv['t22|2026-12'] = { asOf: '2026-12-29', days, sum: { wins } }; M.metrics['t22|2026-12-20'] = { wins: 2, prod: 1, wkWorked: 4, hitDays: ['2026-12-21'], hitCounts: { '2026-12-21': 2 }, month: '2026-12' }; window.MV.DataSource.useLocal(M); location.hash = '#p/t22/info'; }, [live, cum]);
    await H.w(200); await H.go('#p/t22/trend'); await H.click('.trend .rseg button', '入社から'); await H.w(200);
    return pg.evaluate(() => {
      const q = (x) => document.querySelector(x), n = (e) => +e.textContent.replace(/\D/g, ''), ms = [...document.querySelectorAll('#mcal .mcp')];
      const fit = ms.every((e) => { const r = e.getBoundingClientRect(), c = e.parentElement.getBoundingClientRect(); return r.width > 8 && r.height > 8 && r.left >= c.left && r.right <= c.right && r.bottom <= c.bottom; });
      return { days: Object.fromEntries(ms.map((e) => [+e.parentElement.dataset.day.slice(8), n(e)])), sum: n(q('#mcal .tot b')), hit: n(q('#mcal .hit b')), fit, lost: (q('#mclost') || {}).textContent || '', bar: Object.fromEntries([...document.querySelectorAll('svg.bc .bar')].map((g) => [g.querySelector('title').textContent.match(/^\d+\/\d+/)[0], g.querySelector('text').textContent])) };
    });
  };
  const add = (o, a = 1, z = 31) => Object.entries(o).filter(([d]) => +d >= a && +d <= z).reduce((x, [, n]) => x + n, 0);
  let r = await put(24);
  ok(`本番と同じ15日分が、マス・見出し・月間累計とも24件でそろう（${JSON.stringify(r.days)}）`, add(r.days) === 24 && r.sum === 24 && r.hit === 15 && r.days[20] === 1 && r.fit && !r.lost);
  ok(`20日の週は、グラフもマスの合計も4件で、食い違う週の記録（2件）は使わない（${JSON.stringify(r.bar)}）`, r.bar['12/20'] === '4' && add(r.days, 20, 26) === 4);
  r = await put(25);
  ok(`日別に無い1件は「日付不明」と出し、見出しは月間累計に合わせる（${r.lost}）`, add(r.days) === 24 && r.sum === 25 && r.lost.startsWith('日付不明 1件') && await H.noHScroll());
  ok('追加した表示にも禁止記号が無い', !(await pg.evaluate(BADSCAN)));
  await H.ctx.close();
}

/* スマホの画面：上の帯、3本線の引き出し、下のタブ、面談の3ステップ、実績の枠、スワイプ、メモ、入力欄。PCの幅では、どの部品も出ない */
async function mobUi(b, width) {
  const mob = width <= 820, H = await open(b, width, `スマホ表示${width}`), { pg, ok } = H, n = (q) => pg.evaluate((s) => document.querySelectorAll(s).length, q); await H.reset();
  const raw = async (q) => { await pg.evaluate((s) => document.querySelector(s).click(), q); await H.w(120); if (q.startsWith('.mstep')) await rest0(); }; // 試験の補助を通さず、そのまま押す
  const rest0 = () => pg.evaluate(async () => { let y = -1, n = 0; for (let i = 0; i < 60 && n < 3; i++) { n = scrollY === y ? n + 1 : 0; y = scrollY; await new Promise((r) => setTimeout(r, 50)); } }), stepOn = () => pg.evaluate(() => [...document.querySelectorAll('.mstep .on')].map((e) => e.dataset.v).join());
  const org = () => pg.evaluate(() => {
    const D = window.MV.DataSource, M = window.MV.app.state().master, N = {}, a = (id, kind, parent, name, ord, lead) => { N[id] = { id, kind, parent, name, ord, lead, m: { '2026-12': { plan: 30 } } }; };
    a('d1', 'dept', '', '見本1課', 1); a('g1', 'group', 'd1', '見本1-1', 1, 't21'); a('g2', 'group', 'd1', '見本1-2', 2); a('d2', 'dept', '', '見本2課', 2, 't23');
    M.org = { nodes: N, mem: { t21: 'g1', t22: 'g1', t04: 'g1', t24: 'g2', t25: 'g2', t23: 'd2' }, edu: {} }; D.useLocal(M);
  });
  const list = () => pg.evaluate(() => [...document.querySelectorAll('.plist :is(.pgx, .pp, .ldp)')].map((e) => (e.matches('.pgx') ? [e.dataset.g, e.querySelector('.gc').textContent, (e.querySelector(':scope > .gsum') || {}).textContent] : [e.dataset.tid, (e.querySelector('.nm, .pen')).textContent, (e.querySelector('.wal, .ldr') || {}).textContent]).join('|')).join('\n'));
  await org(); await H.go('#p/t22/now');
  if (!mob) {
    const NEW = '.mham, .mfoot, .mnav, .mstep, .mp, .mhd, .mwho, .msh, .mback, .malert, .mper, .gw, .mf, .mdet';
    const bad = []; for (const h of ['#p/t22/now', '#p/t22/trend', '#p/t22/past', '#board', '#p/t21/now']) { await H.go(h); if (await n(NEW)) bad.push(h); } await H.go('#p/t22/now');
    ok(`PCの幅では、スマホの部品をどれも作らない（${bad.join()}）`, !bad.length && (await pg.locator('.side').isVisible()) && (await pg.locator('.appbar .wsw').isVisible()) && (await pg.locator('.tabs').isVisible()) && (await n('.kp')) === 8 && (await pg.locator('.tabs a').first().innerText()) === '今週の面談');
    const pc = await list(); await pg.setViewportSize({ width: 390, height: 844 }); await H.w(400);
    if ((await list()) !== pc) console.log(pc, '\n----\n', await list());
    ok('幅を狭めるとスマホの表示になり、一覧の並び、人数、目標と現状、リーダーと注意の表記はPCと同じ', (await n('.appbar .mham')) === 1 && (await list()) === pc && /リーダー/.test(pc) && /目標未達ペース/.test(pc) && /不足/.test(pc));
    await pg.setViewportSize({ width, height: 900 }); await H.w(400); ok('幅を戻すとPCの表示に戻る', (await n(NEW)) === 0 && (await list()) === pc && (await pg.locator('.side').isVisible())); await H.ctx.close(); return;
  }
  const at = (q) => pg.evaluate((s) => { const r = document.querySelector(s).getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom, w: r.width, h: r.height }; }, q), vis = (q) => pg.evaluate((s) => [...document.querySelectorAll(s)].some((e) => e.checkVisibility() && e.getClientRects().length > 0), q), txt = (q) => pg.evaluate((s) => document.querySelector(s).innerText.replace(/\s+/g, ' ').trim(), q);
  const mp = () => pg.evaluate(() => [...document.querySelectorAll('.mp')].filter((e) => e.offsetHeight).map((e) => e.dataset.mp).join());
  const set = (o) => pg.evaluate((x) => { const M = window.MV.app.state().master; M.mv = M.mv || {}; const e = window.MV.DataSource.mv('t22', '2026-12'), key = 't22|2026-12'; M.targets[key] = x.plan; M.mv[key] = Object.assign({}, e, { asOf: '2026-12-16', days: (e && e.days) || [], sum: Object.assign({}, e && e.sum, { wins: x.wins, rest: x.rest, fc: x.fc, work: 23, visits: 1268, face: 509, main: 225, inTalk: 25, outTalk: 4, inDeal: 23, outDeal: 1 }) }); window.MV.DataSource.useLocal(M); location.hash = '#board'; }, o).then(() => H.w(200)).then(() => H.go('#p/t22/now'));
  // 上の帯と下のタブ
  const bar = await pg.evaluate(() => { const a = document.querySelector('.appbar'); return { h: a.offsetHeight, p: getComputedStyle(a).position, c: [...a.children].map((e) => { const r = e.getBoundingClientRect(); return { c: e.className, l: r.left, r: r.right, w: r.width, h: r.height, y: r.top + r.height / 2 }; }) }; });
  ok(`上の帯は1段（高さ${bar.h}px）で、左から3本線、ロゴ、氏名と状態、メモ`, bar.h <= 56 && bar.p === 'sticky' && bar.c.map((x) => x.c.split(' ').pop()).join() === 'mham,brand,mwho,mtab' && bar.c.every((x, i) => Math.abs(x.y - bar.c[0].y) < 3 && (!i || x.l >= bar.c[i - 1].r - 0.5)) && [0, 3].every((i) => bar.c[i].w >= 44 && bar.c[i].h >= 44) && /白石 悠 要注意/.test(await txt('.mwho')));
  const nav = await pg.evaluate(() => { const v = document.querySelector('.mnav'), r = v.getBoundingClientRect(); return { b: Math.round(innerHeight - r.bottom), t: [...v.children].map((e) => e.textContent).join(), sz: [...v.children].every((e) => e.offsetWidth >= 44 && e.offsetHeight >= 44 && !!e.querySelector('svg')), on: v.querySelector('.on').textContent }; });
  ok(`下に固定のタブが4つ並び、上のタブ列は出ない（${nav.t}）`, nav.b === 0 && nav.t === '週報,実績,推移,録音' && nav.sz && nav.on === '週報' && !(await vis('.tabs')) && !(await vis('.side')));
  // 1 数字の確認
  await set({ plan: 30, wins: 24, rest: 3, fc: 27 });
  ok('週報は1、2、3の中身が縦に続けて全部出て、開いた最初は「1 数字の確認」が強調される', (await mp()) === '1,2,3' && (await txt('.mstep .on')) === '1 数字の確認' && (await pg.evaluate(() => scrollY === 0 && [...document.querySelectorAll('.mstep li')].map((e) => e.innerText.replace(/\s/g, '')).join())) === '1数字の確認,2課題,3次の一手' && (await pg.evaluate(() => { const a = [...document.querySelectorAll('.mp:not([hidden])')].map((e) => e.getBoundingClientRect()); return a.every((r, i) => !i || r.top >= a[i - 1].bottom - 1) && [...document.querySelectorAll('.mph')].map((e) => e.textContent).join() === '1数字の確認,2課題,3次の一手'; })));
  const s1 = await txt('.mnk');
  ok(`現状、目標、達成率、残り日数で割った必要件数、合算予実と月間生産性が出る（${s1}）`, /現状 24件 目標 30件 達成率 80% 目標まで 6件 残り3日で 契約 1日2件 必要 合算予実 27件 目標まで あと3件不足 月間生産性 1\.04 今月の目標達成基準 \d\.\d\d/.test(s1) && s1.includes('稼働日数 23日 残り3日') && (await pg.evaluate(() => document.querySelector('.mpb i').style.width)) === '80%');
  await pg.evaluate(() => { const M = window.MV.app.state().master; ['2026-10', '2026-11'].forEach((m, i) => { M.mv['t22|' + m] = { asOf: m + '-28', days: [], sum: i ? { work: 20, wins: 24, visits: 1268, face: 509, main: 225, inTalk: 25, outTalk: 4, inDeal: 23, outDeal: 1 } : {} }; }); window.MV.DataSource.useLocal(M); }); await set({ plan: 30, wins: 24, rest: 3, fc: 27 });
  ok('1件あたりの目安は3枚で、直前2か月の実績から出す', (await txt('[data-mp="1"] .mper1 + .pnote')).endsWith('11月の実績から算出') && (await txt('.mper1')) === '訪問 53件 対面 21件 主権対面 9件');
  const need = []; for (const o of [{ plan: 30, wins: 23, rest: 3, fc: 27 }, { plan: 30, wins: 30, rest: 3, fc: 30 }, { plan: 30, wins: 32, rest: 3, fc: 34 }, { plan: 30, wins: 24, rest: 0, fc: 24 }]) { await set(o); need.push(await txt('.mneed') + '/' + await txt('.mtwo small')); }
  ok(`必要件数は切り上げ。達成済み、上振れ、残り0日では言い方が変わる（${need.join('、')}）`, need.join() === '残り3日で 契約 1日3件 必要/目標まで あと3件不足,目標達成/目標どおり,目標達成 2件上振れ/目標より4件上振れ,残り0日 契約あと6件不足/目標まで あと6件不足');
  await set({ plan: 30, wins: 24, rest: 3, fc: 27 });
  ok('先週のアクションプランを1の画面で○×判定できる', await pg.evaluate(() => { const e = document.querySelector('[data-mp="1"] #lastsec'); return !!e && e.offsetHeight > 0 && !!e.querySelector('[data-a="res"], [data-a="chg"]'); }));
  // 2 課題、3 次の一手
  const l2 = await pg.evaluate(() => [...document.querySelectorAll('[data-mp="2"] .ak b')].filter((e) => e.getClientRects().length).map((e) => e.textContent).join()), strip = await txt('[data-mp="2"] .mstrip');
  ok('下に固定の「次へ」「戻る」は無く、「週報を保存」は3の最後に1つだけある', !(await n('.mact, .mfoot .btn')) && !/次へ|戻る/.test(await txt('.layout')) && await pg.evaluate(() => { const a = [...document.querySelectorAll('[data-a="mSave"]')], p = document.querySelector('[data-mp="3"]'); return a.length === 1 && a[0].textContent === '週報を保存' && p.contains(a[0]) && a[0].offsetHeight >= 44 && [...p.querySelectorAll('#promsec, #sharesec, #aisec')].every((e) => e.compareDocumentPosition(a[0]) & 4); }) && /^課題と事実,本当の原因,根拠/.test(l2) && strip === '現状 24件 目標 30件 残り3日で 契約 1日2件 必要');
  // 番号の帯：上に固定され、押すと見出しへ移り、送った位置に合わせて強調が変わる
  const seen = () => pg.evaluate(() => { const r = document.querySelector('.mstep').getBoundingClientRect(), a = document.querySelector('.appbar').getBoundingClientRect(); return { stick: Math.abs(r.top - a.bottom) < 1.5, h: [...document.querySelectorAll('.mph')].map((e) => Math.round(e.getBoundingClientRect().top - r.bottom)), y: scrollY }; });
  const jump = []; for (const v of ['2', '3', '1', '3', '2']) { await raw(`.mstep [data-v="${v}"]`); const x = await seen(); jump.push([v, await stepOn(), x.stick, x.h[v - 1]]); }
  ok(`番号を押すと、その見出しが帯のすぐ下に出て、その番号が強調される（${jump.map((x) => x.join(':')).join('、')}）`, jump.every(([v, on, st, h]) => v === on && st && h >= 0 && h < 30));
  await raw('.mstep [data-v="1"]'); const ys = await pg.evaluate(async () => { document.querySelector('.mstep [data-v="3"]').click(); const a = []; for (let i = 0; i < 12; i++) { a.push(scrollY); await new Promise((r) => requestAnimationFrame(r)); } return a; }); await rest0(); const yz = (await seen()).y; ok('番号を押したときは、一気に飛ばずなめらかに動く', yz > 500 && ys.some((y) => y > 0 && y < yz - 5));
  const spy = await pg.evaluate(async () => { const o = [], h = document.documentElement.scrollHeight; for (const y of [...Array(26).keys()].map((i) => Math.round((i / 25) * (h - innerHeight)))) { scrollTo(0, y); await new Promise((r) => setTimeout(r, 40)); o.push(document.querySelector('.mstep .on').dataset.v + (Math.abs(document.querySelector('.mstep').getBoundingClientRect().top - document.querySelector('.appbar').getBoundingClientRect().bottom) < 1.5 ? '' : 'x') + (document.querySelectorAll('.mstep .on').length === 1 && getComputedStyle(document.querySelector('.mstep .on')).backgroundColor !== getComputedStyle(document.querySelector('.mstep button:not(.on)')).backgroundColor ? '' : 'y')); } return o.join(''); });
  ok(`上から下まで送ると、強調が1、2、3の順に変わり、帯はずっと上に固定（${spy}）`, /^1+2+3+$/.test(spy)); await pg.evaluate(() => scrollTo(0, 1e6)); await H.w(100); const eb = await pg.evaluate(() => document.querySelector('.mfoot').getBoundingClientRect().top - document.querySelector('[data-a="mSave"]').getBoundingClientRect().bottom); ok('一番下まで送ると「週報を保存」が下のタブに隠れず見える', eb > 0);
  await pg.evaluate(() => scrollTo(0, 900)); await H.w(100); const k0 = await stepOn(); await pg.evaluate(() => window.MV.DataSource.useLocal(window.MV.app.state().master)); await H.w(200); ok('描き直しても、送った位置と強調は変わらない', (await stepOn()) === k0 && (await pg.evaluate(() => Math.abs(scrollY - 900) < 3)));
  await raw('.addp'); await H.w(200); const id = await pg.evaluate(() => [...document.querySelectorAll('#promsec .pr')].pop().dataset.pid), f = (k) => `[data-b="prom.${id}.${k}"]`;
  await pg.fill(f('what'), '見本の行動'); await pg.fill(f('cond'), '見本の条件'); await pg.fill(f('due'), '2026-12-20'); await raw('[data-a="mSave"]'); await H.w(200);
  const sv = await pg.evaluate(([k, i]) => { const p = JSON.parse(localStorage.getItem(k)).prom[i]; return p && [p.what, p.cond, p.due, (p.log || []).map((x) => x.f).join('+')].join(); }, ['merveille-weekly-mtg:v2', id]);
  ok(`やること、完了の条件、確認する日を分けて書け、「週報を保存」で保存される（${sv}）`, sv === '見本の行動,見本の条件,2026-12-20,what+cond+due' && (await txt('#toast')).includes('週報を保存しました'));
  await pg.reload(); await H.w(500); await raw('.mstep [data-v="3"]'); ok('開き直しても、書いた3つが残る', (await pg.evaluate((a) => a.map((q) => { const e = document.querySelector(q); return e.value ?? e.textContent; }).join(), [f('what'), f('cond'), f('due')])) === '見本の行動,見本の条件,2026-12-20');
  await raw('.addp'); await H.w(200); const c0 = await n('#promsec .pr'); await pg.evaluate(() => document.activeElement.blur()); await H.w(200); ok('何も書かずに離れた行は残らない', (await n('#promsec .pr')) === c0 - 1);
  const pcv = await pg.evaluate(() => { const o = document.querySelector('#sharesec'), a = document.querySelector('#aisec'); return !!o && !!a && !!document.querySelector('#anasec .mdet'); }); ok('解決策と合格基準、共有事項、AIの壁打ちも、折りたたみの中に残っている', pcv);
  // 実績
  await raw('.mnav [data-v="num"]'); const kp = await pg.evaluate(() => [...document.querySelectorAll('.kp')].filter((e) => e.offsetHeight).map((e) => e.innerText.replace(/\s+/g, ' ').trim()));
  ok(`実績は表ではなく枠で出る（${kp.join('／')}）`, (await mp()) === 'num' && kp.map((x) => x.split(' ')[0]).join() === '現状,月間生産性,稼働日数,目標まで,訪問,総対面,主権対面,商談,契約,合算予実' && kp[3] === '目標まで 6件 残り3日で 契約 1日2件 必要' && kp[4] === '訪問 1,268件 1日平均 55件' && kp[5] === '総対面 509件 対面率 40.14%' && kp[6] === '主権対面 225件 主権率 44.20%' && kp[7].replace(/\s/g, '') === '商談内25/外4合計29件' && kp[8].replace(/\s/g, '') === '契約内23/外1合計24件' && !(await vis('.mvt')));
  await raw('.mdet[data-k="mvmore"] summary'); const st = []; for (const x of ['act', 'day']) { await raw('#mvt_' + x); st.push(await pg.evaluate((y) => { const p = document.querySelector('#mvp_' + y), h = p.querySelector('tbody th, tbody td'); if (!h) return { none: 1 }; const x0 = h.getBoundingClientRect().left; p.scrollLeft = 120; const r = { mv: p.scrollLeft > 0, keep: Math.abs(h.getBoundingClientRect().left - x0) < 2 }; p.scrollLeft = 0; return r; }, x)); }
  ok(`詳しい表は折りたたみの中にあり、横に送っても左の項目名が残る（${JSON.stringify(st)}）`, st[0].mv && st[0].keep && (st[1].none || (st[1].mv && st[1].keep)));
  // 引き出し
  await raw('.mham'); await H.w(300); const dr = await at('.side'), gb = (g) => pg.evaluate((x) => document.querySelector(`.pgx[data-g="org:${x}"] > .gb`).offsetHeight > 0, g);
  ok('3本線で左から一覧が開き、後ろの画面は押せない', dr.l === 0 && dr.t === 0 && dr.w < width && dr.h >= 840 && (await pg.evaluate(() => document.querySelector('.mainc').inert && document.querySelector('.mfoot').inert)) && (await txt('.msh')).includes('週報の対象者') && (await txt('.mtop')).includes('の週'));
  ok('課の中は開いていて、グループは閉じて始まる。課とグループに目標、現状、差が出る', await gb('d1') && await gb('d2') && !(await gb('g1')) && (await pg.locator('.pgx[data-g^="org:"] > .gsum').evaluateAll((a) => a.length === 4 && a.every((e) => /^目標.+現状.+/.test(e.textContent)))));
  await raw('.pgx[data-g="org:g1"] > .gh .gbt'); const rows = await pg.evaluate(() => [...document.querySelectorAll('.pgx[data-g="org:g1"] > .gb > [data-tid]')].map((e) => ({ t: e.innerText.replace(/\s+/g, ' ').trim(), h: e.offsetHeight, fit: e.scrollWidth <= e.clientWidth + 1 })));
  ok(`グループを押すと人が出て、一覧は開いたまま。氏名、リーダーか注意、現状の件数が1行に並ぶ（${rows.map((x) => x.t).join('、')}）`, await gb('g1') && (await n('[data-sh]')) === 1 && rows.length === 3 && /リーダー \d+件$/.test(rows[0].t) && rows.some((x) => /目標未達ペース 24件$|白石 悠 24件$/.test(x.t)) && rows.every((x) => x.h >= 44 && x.fit));
  const ft = await pg.evaluate(() => document.querySelector('.side').innerText), ord = ['月間目標と目標達成基準', 'チーム一覧', '組織と計画', '月間レビュー', '基本情報', '管理終了', '月次まとめを印刷', 'ログアウト'].map((x) => ft.indexOf(x)); ok('一覧の下に、月間目標と目標達成基準、チーム一覧、組織と計画、ほかの画面、印刷、ログアウトがある', ord.every((x, i) => x > 0 && (!i || x > ord[i - 1])));
  const w0 = await txt('.wsw b'); await raw('.wsw [data-d="-1"]'); const w1 = await txt('.wsw b'), still = await n('[data-sh]'); await raw('.wsw [data-d="1"]'); ok('引き出しの中で週を替えられ、開いたまま', w0 !== w1 && still === 1 && (await txt('.wsw b')) === w0);
  await raw('.plist .pp[data-tid="t04"]'); await H.w(200); ok('人を押すと、その人に移って閉じる', (await H.nav()) === 't04/now' && !(await vis('.side')));
  const shut = []; for (const how of ['bg', 'x', 'esc']) { await raw('.mham'); await H.w(250); if (how === 'bg') await pg.touchscreen.tap(width - 8, 500); else if (how === 'x') await raw('.msh .mx'); else await pg.keyboard.press('Escape'); await H.w(); shut.push(await n('[data-sh]')); }
  ok('背景、×、Escのどれでも閉じ、後ろの画面がまた押せる', shut.join() === '0,0,0' && !(await pg.evaluate(() => document.querySelector('.mainc').inert)));
  // スワイプ
  const swipe = async (x0, x1, y1 = 420, q = '.mnk') => { await pg.evaluate(([a, c, y, s]) => { const e = document.querySelector(s), t = (x, yy) => new Touch({ identifier: 1, target: e, clientX: x, clientY: yy }), f0 = t(a, 400), f1 = t(c, y); e.dispatchEvent(new TouchEvent('touchstart', { bubbles: true, cancelable: true, touches: [f0], changedTouches: [f0] })); e.dispatchEvent(new TouchEvent('touchend', { bubbles: true, cancelable: true, touches: [], changedTouches: [f1] })); }, [x0, x1, y1, q]); await H.w(300); };
  const ids = await pg.evaluate(() => [...document.querySelectorAll('.pgx[data-g="org:g1"] > .gb > [data-tid]')].map((e) => e.dataset.tid)); await H.go(`#p/${ids[1]}/now`); await raw('.mnav [data-v="now"]');
  const dot = () => pg.evaluate(() => { const a = [...document.querySelectorAll('.mdots b')]; return `${a.findIndex((e) => e.className === 'on') + 1}/${a.length}`; }), d1 = await dot(); await swipe(300, 120); const p1 = await H.nav(), d2 = await dot(); await swipe(300, 120); const p2 = await H.nav(); await swipe(120, 300); const p3 = await H.nav(); await swipe(300, 250); await swipe(300, 180, 700); await swipe(385, 200); const p4 = await H.nav();
  ok(`左右のスワイプで同じグループの前後の人へ移り、何人目かを点で示す。端では止まり、短い動き、縦の動き、画面の端からでは移らない（${d1}、${d2}）`, d1 === '2/3' && d2 === '3/3' && p1 === ids[2] + '/now' && p2 === p1 && p3 === ids[1] + '/now' && p4 === p3);
  await swipe(120, 300); const ld = await H.nav(), lt = await vis('#teamp') && await vis('.mdots'); await swipe(300, 120, 420, '#teamp'); ok('リーダーの画面へも移れて、戻れる', ld === ids[0] + '/now' && lt && (await H.nav()) === ids[1] + '/now');
  await raw('.mstep [data-v="2"]'); const gap = `[data-b="wk.${ids[1]}|2026-12-13.pre.gap"]`; await pg.fill(gap, 'スワイプ前の書きかけ'); await swipe(300, 120, 420, '[data-mp="2"] .mstrip'); const kept = await pg.evaluate(([k, t]) => JSON.parse(localStorage.getItem(k)).wk[t + '|2026-12-13'].pre.gap, ['merveille-weekly-mtg:v2', ids[1]]);
  ok('書きかけは移る前に保存され、次の人は1の画面から始まる', kept === 'スワイプ前の書きかけ' && (await H.nav()) === ids[2] + '/now' && (await stepOn()) === '1' && (await pg.evaluate(() => scrollY)) === 0);
  await H.go(`#p/${ids[1]}/now`); await raw('.mstep [data-v="2"]'); await pg.evaluate(() => { window.__sv = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (k === 'merveille-weekly-mtg:v2') throw new Error('満杯'); return window.__sv.call(this, k, v); }; }); await pg.fill(gap, '保存できない書きかけ'); await swipe(300, 120, 420, '[data-mp="2"] .mstrip');
  const md = (await n('.modal')) === 1 && (await txt('.mdl')).includes('まだ保存できていません'); await raw('.modal [data-m="no"]'); const stay = await H.nav(); await pg.evaluate(() => { Storage.prototype.setItem = window.__sv; }); ok('保存できていないときは、移る前に確かめる', md && stay === ids[1] + '/now');
  // リーダー：下の4つのタブで本人の実績、推移、録音も見られる。下に固定した部分に中身が隠れない
  await pg.evaluate(() => { Storage.prototype.setItem = window.__sv || Storage.prototype.setItem; }); await H.go(`#p/${ids[0]}/now`);
  const clear = () => pg.evaluate(async () => { scrollTo(0, 1e6); await new Promise((r) => setTimeout(r, 120)); return Math.round(document.querySelector('.mfoot').getBoundingClientRect().top - document.querySelector('.mainc').lastElementChild.getBoundingClientRect().bottom); });
  const lnm = await txt('.mwho .mn'), lh = [], lg = [await clear()], on = () => txt('.mnav .on'), l0 = await vis('#teamp') && (await on()) === '週報' && (await n('.mnav button')) === 4 && !(await n('.mact'));
  for (const [k, q] of [['num', '.kp'], ['trend', '.t-trend svg'], ['rec', '#recsec .radd']]) { await raw(`.mnav [data-v="${k}"]`); lh.push([await on(), await vis(q), (await txt('.mwho .mn')) === lnm, !(await vis('#teamp')), await H.noHScroll()].join()); lg.push(await clear()); }
  ok(`リーダーの画面にも週報、実績、推移、録音のタブが出て、本人の中身が開く（${lh.join('／')}）`, l0 && lh.join('／') === ['実績', '推移', '録音'].map((x) => `${x},true,true,true,true`).join('／'));
  await raw('.mnav [data-v="trend"]'); const tz = await H.nav(); await swipe(300, 120, 420, '.t-trend .card'); const tn = await H.nav(); await raw('.mnav [data-v="now"]'); await H.go(`#p/${ids[0]}/now`);
  ok('リーダーの推移からスワイプすると、次の人の推移へ移る', tz === ids[0] + '/trend' && tn === ids[1] + '/trend' && await vis('#teamp'));
  await raw('.mnav [data-v="num"]'); await H.go('#board'); await H.go(`#p/${ids[0]}/now`); ok('ほかの画面からリーダーを開くと、週報のタブから始まる', await vis('#teamp') && (await on()) === '週報');
  const lb = await pg.evaluate(() => [...document.querySelectorAll('#teamp .tkv')].map((e) => [...e.querySelectorAll('span:first-child')].map((x) => x.textContent).slice(0, 2).join()).join('／')); ok(`リーダー本人もグループ枠も「目標」「現状」の表記（${lb}）`, lb === '目標,現状／目標,現状' && !/計画|実績/.test(await txt('#teamp .tgr')));
  for (const t of [ids[1], 't22']) { await H.go(`#p/${t}/now`); for (const v of ['1', '2', '3']) { await raw(`.mstep [data-v="${v}"]`); lg.push(await clear()); } await raw('.mnav [data-v="trend"]'); lg.push(await clear()); await raw('.mnav [data-v="now"]'); }
  ok(`一番下まで送ると、どの画面も下に固定した部分から24px以上空く（${lg.join()}）`, lg.every((x) => x >= 24));
  await pg.evaluate(() => { const S = window.MV.app.state(); window.__pr = S.prom; S.prom = {}; window.MV.DataSource.useLocal(S.master); }); await H.go(`#p/${ids[1]}/trend`);
  const em = await pg.evaluate(() => { scrollTo(0, 0); const e = [...document.querySelectorAll('.t-trend .empty-note')].find((x) => x.textContent === 'この期間のアクションプランはありません。'); if (!e) return null; e.scrollIntoView({ block: 'end' }); return Math.round(document.querySelector('.mfoot').getBoundingClientRect().top - e.getBoundingClientRect().bottom); });
  ok(`推移の「この期間のアクションプランはありません。」が下のタブに隠れない（すき間 ${em}px）`, em != null && em >= 0); await pg.evaluate(() => { const S = window.MV.app.state(); S.prom = window.__pr; }); await H.go('#p/t22/now');
  const mt = []; for (const h of ['1', '2', '3', 'num', 'rec']) { await raw(/\d/.test(h) ? `.mstep [data-v="${h}"]` : `.mnav [data-v="${h}"]`); mt.push(...await pg.evaluate(() => { const l = document.querySelector('.layout'); return [...(l.innerText.match(/.{0,6}面談.{0,6}/g) || []), ...[...l.querySelectorAll('[placeholder],[data-ph],[aria-label]')].filter((e) => e.offsetHeight).flatMap((e) => [e.placeholder, e.dataset.ph, e.getAttribute('aria-label')]).filter((x) => /面談/.test(x || '') && !/^週次面談の/.test(x))]; })); if (h === 'rec') await raw('.mnav [data-v="now"]'); else if (h === '3') continue; }
  ok(`週報の画面に「面談」の文言が残らず、日付は「実施日」（${[...new Set(mt)].join('／')}）`, !mt.length && /実施日 12\/17\(木\)/.test(await txt('.mwk')));
  ok('左右に払っても、ブラウザの「戻る」につながらない設定がある', await pg.evaluate(() => [document.documentElement, document.body, document.querySelector('.mainc')].every((e) => getComputedStyle(e).overscrollBehaviorX === 'none')));
  // メモ、推移、録音、入力欄
  await raw('.mtab'); const mm = await at('#memo'); await pg.fill('#memo textarea', '見本の書きかけ'); ok('メモは帯のボタンから、下から出るシートで開く', mm.l === 0 && Math.abs(mm.b - 844) < 2 && mm.w === width && mm.t >= bar.h);
  await raw('[data-a="memoClose"]'); const off = await n('#memo'); await raw('.mtab'); ok('「閉じる」で閉じ、書きかけは残る', off === 0 && (await pg.inputValue('#memo textarea')) === '見本の書きかけ'); await pg.fill('#memo textarea', ''); await raw('[data-a="memoClose"]');
  await raw('.mnav [data-v="trend"]'); const tr = (await H.nav()).endsWith('/trend') && await H.noHScroll() && await pg.evaluate(() => [...document.querySelectorAll('.t-trend svg')].every((s) => s.getBoundingClientRect().width / s.viewBox.baseVal.width > 0.7)); await raw('.mnav [data-v="rec"]'); const rc = (await mp()) === 'rec' && await vis('#recsec .radd') && await H.noHScroll(); await raw('.mnav [data-v="now"]'); ok('推移は文字が読める大きさ、録音は追加と一覧が出て、どちらも横にはみ出さない', tr && rc && (await mp()) === '1,2,3');
  const small = [], over = []; for (const h of ['#p/t22/now', '1', '2', '3', 'num', 'rec', '#p/t22/info', '#p/t22/past', '#p/t22/end', '#targets', '#org', '#board', '#ended']) { if (h[0] === '#') await H.go(h); else if (/\d/.test(h)) await raw(`.mstep [data-v="${h}"]`); else await raw(`.mnav [data-v="${h}"]`); small.push(...await pg.evaluate((k) => [...document.querySelectorAll('input:not([type=checkbox],[type=radio],[type=file]), select, textarea, [contenteditable]')].filter((e) => e.offsetWidth && parseFloat(getComputedStyle(e).fontSize) < 16).map((e) => k + ' ' + e.className), h)); if (!(await H.noHScroll())) over.push(h); if (/^[23]$|num/.test(h) || h === '1') { const c = await pg.evaluate(() => { scrollTo(0, 1e6); const f = document.querySelector('.mfoot').getBoundingClientRect().top, m = [...document.querySelectorAll('.mp:not([hidden]) :is(button, input, p, summary, .ce)')].filter((e) => e.checkVisibility()).map((e) => e.getBoundingClientRect().bottom); return Math.max(...m) <= f + 1; }); if (!c) over.push(h + '下'); } }
  ok(`どの画面も横にはみ出さず、下の固定の部分に中身が隠れたままにならない（${over.join()}）`, !over.length); ok(`入力欄と選択欄の文字は16px以上（${small.join()}）`, !small.length);
  ok('端末の切り欠きに合わせた設定がある', (await pg.getAttribute('meta[name=viewport]', 'content')).includes('viewport-fit=cover') && (await pg.evaluate(async () => (await (await fetch(location.pathname)).text()).split('safe-area-inset-bottom').length)) > 4);
  await H.go('#p/t22/now'); ok('禁止記号がない', !(await pg.evaluate(BADSCAN)));
  await H.ctx.close();
}
/* 読み込み中の画面：イラスト、「読み込み中」と％、3秒からのバー、ひとことの切り替え、終わったら消える。ログインが要るときはログイン画面 */
async function splashUi(b, width) {
  const OWNER_T = require('fs').readFileSync(require('path').join(__dirname, '..', 'firebase-config.js'), 'utf8').match(/OWNER_EMAIL\s*=\s*'([^']+)'/)[1];
  const ok = okf(`読み込み画面${width}`), mob = width < 500; let wait = 4200;
  for (const calm of [false, true]) {
    const { ctx, pg } = await page(b, { width, user: OWNER_T, tag: '読み込み画面' }); if (calm) { await pg.emulateMedia({ reducedMotion: 'reduce' }); wait = 0; }
    let open1; const gate = new Promise((x) => { open1 = x; });
    await pg.route('**/js/coach.js', async (r) => { await Promise.all([gate, new Promise((x) => setTimeout(x, wait))]); await r.continue(); });
    await pg.addInitScript(() => { window.__sp = []; const t0 = Date.now(); new MutationObserver((l) => l.forEach((m) => { if (m.target.id === 'splash' && m.target.classList.contains('out')) window.__out = m.target.querySelector('.ldg-n').textContent; })).observe(document, { attributes: true, attributeFilter: ['class'], subtree: true }); setInterval(() => { const e = document.getElementById('splash'); if (e) { const i = e.querySelector('img').getBoundingClientRect(); window.__sp.push({ t: Date.now() - t0, n: parseInt(e.querySelector('.ldg-n').textContent, 10), y: Math.round(i.top * 10) / 10, q: e.querySelector('.ldg-q').textContent, bar: getComputedStyle(e.querySelector('.ldg-b')).opacity, w: e.querySelector('.ldg-b i').getBoundingClientRect().width, out: e.classList.contains('out') }); } }, 50); });
    await pg.goto(`${ORIGIN}/index.html`, { waitUntil: 'commit' }); await pg.waitForSelector('#splash', { timeout: 30000 }); await pg.waitForTimeout(400);
    const g = await pg.evaluate(() => { const R = (q) => { const r = document.querySelector('#splash ' + q).getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom, w: r.width, h: r.height, m: (r.top + r.bottom) / 2 }; }, i = document.querySelector('#splash img'); return { i: R('img'), t: R('.ldg-t'), n: R('.ldg-n'), c: R('.ldg-c'), row: R('.ldg-r'), ok: i.complete && i.naturalWidth > 0, src: i.getAttribute('src'), txt: document.querySelector('#splash .ldg-r').textContent, an: getComputedStyle(i).animationName, sw: document.documentElement.scrollWidth, d: document.querySelectorAll('#splash .ldg-d i').length }; });
    open1(); if (calm) { ok('動きを減らす設定では、イラストの動きと点の点滅を止める', g.an === 'none'); await ctx.close(); continue; }
    const im = await pg.evaluate(async () => { const e = document.querySelector('.ldg-r img'), s = getComputedStyle(e); await e.decode(); const c = document.createElement('canvas'), w = c.width = e.naturalWidth, h = c.height = e.naturalHeight, x = c.getContext('2d'); x.drawImage(e, 0, 0); const d = x.getImageData(0, 0, w, h).data, A = (i, j) => d[(j * w + i) * 4 + 3]; let white = 0, edge = 0; for (let j = 1; j < h - 1; j++) for (let i = 1; i < w - 1; i++) if (A(i, j) > 40 && (A(i - 1, j) < 20 || A(i + 1, j) < 20 || A(i, j - 1) < 20 || A(i, j + 1) < 20)) { edge++; const k = (j * w + i) * 4; if (Math.min(d[k], d[k + 1], d[k + 2]) > 215) white++; } return { box: s.borderTopWidth === '0px' && s.boxShadow === 'none' && s.borderTopLeftRadius === '0px' && s.backgroundColor === 'rgba(0, 0, 0, 0)', corner: [A(0, 0), A(w - 1, 0), A(0, h - 1), A(w - 1, h - 1)].every((v) => v === 0), white, edge }; });
    ok(`イラストは背景が透けていて、枠・影・角丸が無く、輪郭に白いフチが残らない（輪郭${im.edge}点のうち白${im.white}点）`, im.box && im.corner && im.edge > 300 && im.white / im.edge < 0.01);
    ok(`小さめのイラストの右に「読み込み中」と％が1行に並ぶ（${Math.round(g.i.w)}px、${g.txt}）`, g.ok && g.src === 'assets/loading-illust.png' && g.i.h >= 64 && g.i.h <= 82 && g.i.w < g.i.h && /^読み込み中\.\.\.\d+%$/.test(g.txt) && g.d === 3 && g.i.r < g.t.l && g.t.r < g.n.l + 1 && Math.abs(g.t.m - g.row.m) < 4 && Math.abs(g.n.m - g.row.m) < 4 && g.t.b - g.t.t < 40);
    ok('横にはみ出さず、画面の中央にまとまる', g.sw <= width && g.c.l >= 16 && g.c.r <= width - 16 && Math.abs((g.c.l + g.c.r) / 2 - width / 2) < 2 && Math.abs((g.c.t + g.c.b) / 2 - (mob ? 844 : 900) / 2) < 30 && g.i.l >= g.c.l - 1 && g.n.r <= g.c.r + 1);
    await pg.waitForFunction(() => window.__sp.length && !document.getElementById('splash') && !!document.querySelector('.layout'), null, { timeout: 30000 }); const L = await pg.evaluate(() => window.__sp), N = L.map((x) => x.n), T0 = L[0].t;
    ok(`％は戻らずに進み、段階の間も止まらず、最後は100%になって消える（${[...new Set(N)].join()}）`, N.every((x, i) => !i || x >= N[i - 1]) && new Set(N).size >= 6 && (await pg.evaluate(() => window.__out)) === '100%' && L.filter((x) => x.t - T0 < 3800).every((x) => x.n < 100));
    ok('イラストはゆっくり上下に動く', Math.max(...L.map((x) => x.y)) - Math.min(...L.map((x) => x.y)) > 3 && g.an !== 'none');
    ok('細いバーは3秒たってから出て、％に合わせて伸びる', L.filter((x) => x.t - T0 < 2700).every((x) => +x.bar === 0) && L.some((x) => +x.bar > 0.9 && x.w > 0)); ok(`ひとことが3秒ごとに切り替わる（${[...new Set(L.map((x) => x.q))].join('／')}）`, new Set(L.map((x) => x.q)).size >= 2);
    ok('消えたあとは、本画面だけが残る', (await pg.locator('.side').count()) === 1 && (await pg.locator('#splash').count()) === 0); await ctx.close();
  }
  { const { ctx, pg } = await page(b, { width, tag: '読み込み画面' }); await pg.addInitScript(() => localStorage.setItem('merveille-weekly-mtg:last', 'a@example.com')); await pg.goto(`${ORIGIN}/index.html`); await pg.waitForSelector('#login', { timeout: 30000 }); ok('前に使ったことがあっても、ログインが切れていればログイン画面になる', (await pg.locator('#splash').count()) === 0); await ctx.close(); }
}
/* ---------- リーダー教育分析（管理者だけの画面） ---------- */
/** 架空の組織（課3つ、リーダー3人）と、10月から12月の実績。rep のときは、週報とアクションプランを3週分入れる */
const LDSEED = (rep) => {
  const X = MV.seedExternal, M = MV.app.state().master, S = MV.app.state(), N = {}, a = (id, kind, parent, name, ord, lead) => { N[id] = { id, kind, parent, name, ord, lead, m: {} }; };
  X.today = '2026-12-18';
  for (let d = new Date('2026-10-04T00:00Z'); d < new Date('2026-12-14T00:00Z'); d.setUTCDate(d.getUTCDate() + 7)) { const w = d.toISOString().slice(0, 10); if (!X.weeks.includes(w)) X.weeks.push(w); } X.weeks.sort();
  a('d1', 'dept', '', '見本1課', 1); a('d2', 'dept', '', '見本2課', 2, 't26'); a('d3', 'dept', '', '見本3課', 3);
  a('g1', 'group', 'd1', '見本1-1', 1, 't21'); a('g2', 'group', 'd1', '見本1-2', 2, 't23'); a('g3', 'group', 'd2', '見本2-1', 1);
  M.org = { nodes: N, mem: { t21: 'g1', t22: 'g1', t04: 'g1', t24: 'g1', t23: 'g2', t25: 'g2', t26: 'd2', t15: 'g2' }, edu: { t23: true } };
  M.added = M.added || {}; M.edits = M.edits || {}; M.edits.t15 = Object.assign({}, M.edits.t15, { join: '2027-01-05', start: '2027-01-05' });
  M.mv = M.mv || {}; M.targets = M.targets || {};
  // 1日おきに働き、月ごとの生産性が決めた値になるようにする
  const put = (t, mo, p, tg) => { const last = mo === '2026-12' ? 17 : 28, days = []; let c = 0; for (let d = 1, n = 0; d <= last; d++) { if (d % 7 === 0 || d % 7 === 3) continue; n++; const w = Math.round(n * p + Math.sin(d) * 0.4) - c; c += Math.max(0, w); days.push([d, 1, null, Math.max(0, w)]); } const o = MV.nippo.rowsOf({ days: [[1, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]] }, mo)[0]; M.mv[t + '|' + mo] = { asOf: mo + '-' + last, days, sum: { work: days.length, wins: c, visits: days.length * 60, face: days.length * 14, main: days.length * 7, inTalk: days.length * 3, outTalk: days.length, inDeal: c, outDeal: 0, rest: 8 } }; M.targets[t + '|' + mo] = tg; };
  [['t22', .5, .7, 1.1, 18], ['t04', .9, .9, .6, 20], ['t24', .6, .8, .8, 15], ['t21', 1, 1.1, 1.2, 22], ['t23', .4, .4, .5, 0], ['t25', .5, .6, .9, 12], ['t26', 1.2, 1, .9, 25]].forEach(([t, x, y, z, g]) => { put(t, '2026-10', x, g); put(t, '2026-11', y, g); put(t, '2026-12', z, g); });
  if (!rep) { Object.keys(S.wk).forEach((k) => delete S.wk[k]); Object.keys(S.prom).forEach((k) => delete S.prom[k]); }
  else { [['2026-11-01', '訪問の時間帯が合わず在宅に当たっていない', '16時から18時に40件訪問する', 'done'], ['2026-11-15', '商談に入っても比較の話で止まる', '比較表を先に見せて3件試す', 'done'], ['2026-11-29', '主権者に会えていない', '不在の家に土曜に再訪する', 'no']].forEach(([w, g, p, v], i) => ['t22', 't04'].slice(0, 1 + (i % 2)).forEach((t) => { S.wk[t + '|' + w] = { pre: { gap: g } }; const id = 'zz' + t + i; S.prom[id] = { id, tid: t, wk: w, what: p, who: '', due: '', at: w, meta: { what: { name: '見本 花子' } } }; S.pres[id] = { v, note: '', why: v === 'no' ? '土曜が研修だった' : '' }; })); }
  MV.DataSource.useLocal(M); document.querySelector('[data-a="home"]').click();
};
const LDROW = (pg) => pg.evaluate(() => [...document.querySelectorAll('.lcd')].map((c) => ({ id: c.dataset.lead, st: c.querySelector('.lst').textContent, tl: [...c.querySelectorAll('.ltl>div')].map((d) => d.innerText.replace(/\s+/g, ' ')), ms: [...c.querySelectorAll('.lms li')].map((l) => l.innerText.replace(/\s+/g, ' ')), t: c.innerText })));
async function leadAna(b, width) {
  const H = await open(b, width, `リーダー教育分析${width}`), { pg, ok } = H, mob = width < 821;
  await H.reset();
  // 状態ラベルの判定
  const J = await pg.evaluate(() => { const { judge: j, move: m, LABEL: L } = window.MV.leaders, u = 'up', d = 'down', f = 'flat'; return { one: [j([u]), j([d]), j([f]), j([''])], maj: [j([u, u, d]), j([d, d, u]), j([u, u, '']), j([u, ''])], mix: [j([u, d]), j([u, d, f]), j([u, u, d, d])], flat: [j([u, f]), j([f, f])], mv: [m(0.79, 1.04), m(0.8, 0.75), m(0.8, 0.84), m(0.8, 0.76), m(null, 1)], L: [L.good, L.mixed, L.bad] }; });
  ok(`状態ラベル：部下が1名でも、上がれば「伸びている」、下がれば「伸び悩んでいる」（${J.one}）`, J.one.join() === 'good,bad,flat,none' && J.L.join() === '部下が伸びている,部下の結果が分かれている,部下が伸び悩んでいる');
  ok(`状態ラベル：過半数で決め、過半数でなく上下が混ざれば「分かれている」（${J.maj}・${J.mix}・${J.flat}）`, J.maj.join() === 'good,bad,good,good' && J.mix.join() === 'mixed,mixed,mixed' && J.flat.join() === 'flat,flat');
  ok(`前月との差が0.05未満は横ばい、前月が無ければ比べない（${J.mv}）`, J.mv.join() === 'up,down,flat,flat,');
  await pg.evaluate(LDSEED, false); await H.w(300);
  // 左メニューの一番下
  const nv = await pg.evaluate(() => { const l = [...document.querySelectorAll('.side .navs>*')], e = l[l.length - 1]; return [e.className, e.innerText.replace(/\s+/g, ' ').trim()]; });
  ok(`左メニューの一番下に「リーダー教育分析」と「管理者のみ」（${nv}）`, nv[0].includes('ldnav') && /リーダー教育分析 ?管理者のみ/.test(nv[1]));
  if (mob) await H.click('.mham'); await H.click('.ldnav a'); await H.w(300);
  ok('押すと一覧が開き、URLには出ない', (await H.nav()) === 'leaders' && (await pg.locator('#leadsp h1').innerText()) === 'リーダー教育分析');
  let c = await LDROW(pg); const [a, e] = c;
  ok(`部下のいるリーダーだけを、課・グループの順に1枚ずつ（${c.map((x) => x.id)}）`, c.map((x) => x.id).join() === 't21,t23' && (await pg.locator('.lnt').innerText()).includes('中野 葵さんは、部下がいないため一覧に出していません'));
  ok(`状態ラベルは部下の生産性の前月からの動き（${c.map((x) => x.st)}）`, a.st === '部下が伸び悩んでいる' && e.st === '部下が伸びている');
  ok(`グループの実績と目標（部下とリーダー本人の合計）、本人の実績と生産性、週報とアクションプラン（${a.tl}）`, /^グループの12月実績 43 \/ 75件 達成率 57\.33% ?うち部下 29件$/.test(a.tl[0]) && /^リーダー本人の12月 14 \/ 22件 達成率 63\.64% ?生産性 1\.17$/.test(a.tl[1]) && /^10月〜12月の記録 週報 ?0週 アクションプラン 0件$/.test(a.tl[2]));
  ok(`教育担当は「目標なし（教育担当）」（${e.tl[1]}）`, e.tl[1].includes('6件') && e.tl[1].includes('目標なし（教育担当）') && !e.tl[1].includes('達成率'));
  ok(`部下ごとに、実績と目標、月ごとの生産性、前月からの動き（${a.ms[0]}）`, a.ms.length === 3 && a.ms[0].includes('7 / 20件') && a.ms[0].includes('0.90 10月 0.90 11月 0.58 12月') && a.ms[0].includes('低下 0.90から0.58') && a.ms[1].includes('上昇 0.70から1.08'));
  ok(`稼働前の人は灰色で「1/5から稼働」。人数、実績、目標に入れない（${e.ms}）`, e.ms.length === 2 && /小田 湊 1\/5から稼働/.test(e.ms[1]) && e.t.includes('部下1名（ほか稼働前1名）') && e.tl[0].includes('11 / 12件') && await pg.locator('.lms li.pre').count() === 1);
  const sum = await pg.locator('.lsum').innerText();
  ok('全体のまとめは、数字から言えることを3行か4行', sum.includes('全体のまとめ（10月〜12月）') && (await pg.locator('.lsum li').count()) === 4 && sum.includes('比べられる4名のうち2名です（低下 2名、横ばい 0名）') && sum.includes('藤井 蓮 43/75件、森 千夏 11/12件'));
  ok('週報が3週未満の間は、AI所見を出さない', c.every((x) => x.t.includes('週報が3週たまるとAI所見が出ます（いま0週）')) && !sum.includes('NaN') && await H.noHScroll());
  const scan = async (n) => { const r = await pg.evaluate(BADSCAN); ok(`${n}に、禁止の記号や所要時間の言葉がない（${JSON.stringify(r)}）`, !r.plus && !r.sym && !r.emoji && !r.time); };
  await scan('一覧');
  // 月の切り替え
  await H.click('.lsw button', '11月'); c = await LDROW(pg);
  ok(`11月に切り替えると、11月の実績と10月からの動きになる（${c.map((x) => x.st)}）`, c[0].tl[0].startsWith('グループの11月実績') && c[0].tl[2].startsWith('11月の記録') && c[0].ms[2].includes('上昇 0.60から0.80') && (await pg.locator('.lsum h2').innerText()) === '全体のまとめ（11月）');
  await H.click('.lsw button', '10月〜12月');
  // 詳細
  await H.click('.lcd[data-lead="t21"]'); await H.w(300);
  const d = await pg.evaluate(() => ({ h: document.querySelector('#leaderp header').innerText, tl: [...document.querySelectorAll('.ltl.big>div')].map((x) => x.innerText.replace(/\s+/g, ' ')), g: document.querySelectorAll('.lch2 g').length, pt: document.querySelectorAll('.lch2 g:first-of-type circle').length, cur: !!document.querySelector('.lch2 .cur'), x: document.querySelector('.lch2').textContent, cmp: [...document.querySelectorAll('.cmp tbody tr')].map((r) => [...r.children].map((q) => q.innerText.trim())), th: [...document.querySelectorAll('.cmp th[scope=col]')].map((q) => q.textContent), lk: document.querySelector('#ldlink').innerText, ai: document.querySelector('.laib').innerText, ask: document.querySelectorAll('.lask').length, btn: document.querySelectorAll('[data-a="ldAi"]').length }));
  ok('カードを押すと詳細が開く（氏名、所属、管理者のみ、状態ラベル、一覧に戻る）', ['リーダー教育分析の一覧に戻る', '藤井 蓮', '見本1課 見本1-1 リーダー', '部下3名', '管理者のみ', '部下が伸び悩んでいる'].every((x) => d.h.includes(x)));
  ok(`上段の4つ（${d.tl}）`, d.tl.length === 4 && d.tl[2].startsWith('週報の記入 0週') && d.tl[3].startsWith('アクションプラン 0件 ○ 0件 × 0件'));
  ok(`部下全員の週ごとの生産性を1つの折れ線に重ね、10月の最初の日曜から出す。当月は薄く塗る（${d.g}本、${d.pt}週）`, d.g === 3 && d.pt === 11 && d.cur && d.x.includes('10/4') && d.x.includes('12月'));
  ok(`部下の比較表（${JSON.stringify(d.cmp[0])}）`, d.th.join() === '部下,12月実績,生産性,12月の目標達成基準,訪問,対面率,商談率,12月の動き' && d.cmp.length === 3 && d.cmp[0].slice(1, 7).join() === '7 / 20件,0.58,1.18,720件,23.33%,28.57%' && d.cmp[0][7].includes('低下'));
  ok('指導と結果のつながりは、記録が無い間は案内だけ', d.lk.includes('週報とアクションプランが入ると、ここに週ごとの指導内容とその後の数字が並びます') && ['何を指導したか', '実行できたか', 'その後どうなったか', '指導の傾向'].every((x) => d.lk.includes(x)));
  ok('詳細でも、週報が3週未満の間はAI所見も次に聞くことも出さず、数字の比較だけ', d.ai.includes('週報が3週たまるとAI所見が出ます（いま0週）') && d.ai.includes('根拠の数字') && !d.ask && !d.btn && await H.noHScroll());
  await scan('詳細');
  // 週報3週分：AI所見を作る
  const sent = [], ANS = (n) => ({ review: [`M-04の生産性は0.70から1.08に上がっています（${n}回目）`], points: [], questions: ['M-06の課題を、ひと言で言うと何ですか', '次の週に、何件を一緒に確かめますか'], plans: [] });
  await pg.route('**/api/ai-coach', (r) => { if (r.request().method() === 'POST') sent.push(r.request().postDataJSON()); return r.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type' }, contentType: 'application/json', body: JSON.stringify(ANS(sent.length)) }); });
  // 今月の実績がまだ1件も無い月初でも、暦の今月を当月として出す
  await pg.evaluate(() => { window.MV.seedExternal.today = '2027-01-01'; document.querySelector('[data-a="home"]').click(); }); await H.go('#leaders');
  ok('月が変わった1日から、実績が無くても今月は1月になり、「10月〜1月」が出る', (await pg.locator('.lsw').innerText()).replace(/\s+/g, '') === '10月11月12月1月10月〜1月' && (await LDROW(pg))[0].tl[0].startsWith('グループの1月実績') && !(await H.text()).includes('NaN') && await H.noHScroll());
  await pg.evaluate(LDSEED, true); await H.w(200); await H.go('#leader/t21');
  await pg.evaluate(() => { const S = window.MV.app.state(); window.__w3 = S.wk; S.wk = Object.fromEntries(Object.entries(S.wk).filter(([k]) => !k.endsWith('11-29'))); window.__p3 = S.prom; S.prom = Object.fromEntries(Object.entries(S.prom).filter(([, p]) => p.wk !== '2026-11-29')); }); await H.go('#leaders'); await H.go('#leader/t21');
  ok('2週ではまだ出さない（いま2週）', (await pg.locator('.laib').innerText()).includes('（いま2週）') && !(await pg.locator('[data-a="ldAi"]').count()));
  await pg.evaluate(() => { const S = window.MV.app.state(); S.wk = window.__w3; S.prom = window.__p3; }); await H.go('#leaders'); await H.go('#leader/t21');
  const rows = await pg.evaluate(() => [...document.querySelectorAll('.lnk2 tbody tr')].map((r) => [...r.children].map((q) => q.innerText.replace(/\s+/g, ' ').trim())));
  ok(`指導と結果のつながり：週、部下、課題、アクションプラン、誰が、実行、その後2週間と前の2週間との差（${JSON.stringify(rows[0])}）`, rows.length === 4 && rows[0].slice(0, 6).join() === '11/29の週,白石 悠,主権者に会えていない,不在の家に土曜に再訪する,記入 見本 花子,×' && /^1\.11 前の2週間から \+0\.41$/.test(rows[0][6]) && rows[3][5] === '○');
  ok('押すまではAIに送らない', sent.length === 0 && (await pg.locator('[data-a="ldAi"]').innerText()) === 'AI所見を作る');
  await H.click('[data-a="ldAi"]'); await H.w(500);
  const js = JSON.stringify(sent[0] || {}), ai = await pg.locator('.laib').innerText(), ask = await pg.locator('.lask li').allInnerTexts();
  ok('送る内容は仮IDだけで、氏名を含まない。課題と実行の結果、部下の生産性が入る', sent.length === 1 && !['藤井', '白石', '土屋', '岡 美月', '花子'].some((n) => js.includes(n)) && /^M-\d+$/.test(sent[0].memberId) && js.includes('主権者に会えていない') && js.includes('0.70') && sent[0].recent.length === 3);
  ok('所見には根拠の数字を必ず添え、氏名に戻して出す', ai.includes('白石 悠の生産性は0.70から1.08に上がっています（1回目）') && ai.includes('根拠の数字') && ai.includes('白石 悠さん：生産性 11月 0.70、12月 1.08（上昇）') && ai.includes('作り直す'));
  ok(`次に聞くことは、数字の確認、課題の言語化、次の一手の順で3問（${ask.map((x) => x.split('\n')[0])}）`, ask.length === 3 && ask[0].startsWith('数字の確認') && ask[0].includes('0.70') && ask[1].startsWith('課題の言語化') && ask[1].includes('岡 美月の課題') && ask[2].startsWith('次の一手を本人に言わせる'));
  await H.click('[data-a="ldAi"]', '作り直す'); await H.w(500);
  ok('「作り直す」で更新する', (await pg.locator('.laib').innerText()).includes('（2回目）') && sent.length === 2);
  // 管理者メモ
  await pg.fill('#ldmemo', '次の面談で商談の数を確かめる'); ok('書きかけのメモは、保存していないことが分かる', (await pg.locator('#ldmst').innerText()) === '未保存の変更があります');
  await H.click('[data-a="ldMemo"]'); await H.w(300);
  const st = await pg.evaluate(() => { const l = JSON.parse(localStorage.getItem('merveille-weekly-mtg:leader-analysis')), s = JSON.stringify(window.MV.app.state()); return { l, s: ['（2回目）', '商談の数を確かめる', '部下が伸び悩んでいる', 'leaderAnalysis'].filter((x) => s.includes(x)) }; });
  ok(`保存先は共有データの外（${Object.keys(st.l)}）`, Object.keys(st.l).sort().join() === 'ai_t21_2026-12,memo_t21_2026-12' && st.l['ai_t21_2026-12'].label === '部下が伸び悩んでいる' && st.l['memo_t21_2026-12'].body === '次の面談で商談の数を確かめる' && !st.s.length);
  await H.go('#leaders'); ok('一覧のカードにも、AI所見と次に聞くことが出る', (await LDROW(pg))[0].t.includes('（2回目）') && (await LDROW(pg))[0].t.includes('次に聞くこと') && await H.noHScroll());
  // 印刷に入らない
  await H.go('#leader/t21'); await pg.emulateMedia({ media: 'print' }); const pv = await pg.locator('.ldpg').isVisible(); await pg.emulateMedia({ media: 'screen' });
  await H.go('#p/t22/past'); await pg.evaluate(() => { window.print = () => { window.__pr = document.querySelector('#prt') && document.querySelector('#prt').innerText; }; }); await pg.evaluate(() => document.querySelector('[data-a="prMonth"]').click()); await H.w(500);
  const pr = (await pg.evaluate(() => window.__pr || (document.querySelector('#prt') || {}).innerText)) || '';
  ok('月次まとめの印刷に、教育分析の内容は入らない。分析の画面も印刷に出ない', !pv && pr.includes('月次まとめ') && !['リーダー教育分析', '（2回目）', '商談の数を確かめる', '伸び悩んでいる', '根拠の数字'].some((x) => pr.includes(x)));
  await H.ctx.close();
  // リーダー
  const L = await open(b, width, `教育分析・リーダー${width}`); await L.pg.goto(BASE + '&role=leader'); await L.w(300); await L.pg.evaluate(LDSEED, true); await L.w(300);
  L.ok('リーダーには、左メニューに出さない', !(await L.pg.locator('.ldnav').count()) && !(await L.text()).includes('リーダー教育分析'));
  for (const h of ['#leaders', '#leader/t21']) { await L.go(h); L.ok(`リーダーが ${h} を直接開くと、チーム一覧に戻る`, (await L.nav()) === 'board' && !(await L.pg.locator('.ldpg').count()) && !!(await L.pg.locator('#boardp').count())); }
  await L.pg.evaluate(() => localStorage.setItem('mv_nav_v1', JSON.stringify({ view: 'leader', vtid: 't21' }))); await L.pg.goto(BASE + '&role=leader#leader/t21'); await L.pg.reload(); await L.w(300);
  L.ok('開き直しても見えない', !(await L.pg.locator('.ldpg').count()));
  await L.ctx.close();
}
/** 共有の保存先：管理者だけが読み書きでき、appState/main には入らない */
async function leadShared(b) {
  const { ctx, pg } = await page(b, { user: 'akatagiri@mellow-jp.biz', tag: '教育分析・共有' }), ok = okf('教育分析・共有');
  await pg.goto(`${ORIGIN}/index.html`); await pg.evaluate(() => localStorage.setItem('__fakefs', JSON.stringify({ 'invites/hara@example.com': { email: 'hara@example.com', name: '原', role: 'leader' }, 'invites/sub@example.com': { email: 'sub@example.com', name: '見本 次郎', role: 'admin' } })));
  await pg.reload(); await pg.waitForSelector('.side'); await pg.waitForTimeout(500); await pg.evaluate(LDSEED, true);
  await pg.route('**/api/ai-coach', (r) => r.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type' }, contentType: 'application/json', body: JSON.stringify({ review: ['分析の所見の見本'], points: [], questions: ['問い1', '問い2'], plans: [] }) }));
  await pg.evaluate(() => { localStorage.setItem('__noAiRules', '1'); location.hash = '#leader/t21'; }); await pg.waitForTimeout(500);
  ok('ルールの公開前は、読み込めない理由を出す', (await pg.locator('.laib').innerText()).includes('firestore.rules を公開してください'));
  await pg.click('[data-a="ldAi"]'); await pg.waitForTimeout(700);
  ok('保存できないときも、所見は画面に残り、やり直せる', (await pg.locator('.laib').innerText()).includes('分析の所見の見本') && (await pg.locator('.laib').innerText()).includes('保存できていません') && await pg.locator('[data-a="ldRetry"]').count() === 1);
  await pg.evaluate(() => localStorage.removeItem('__noAiRules')); await pg.click('[data-a="ldRetry"]'); await pg.waitForTimeout(500);
  await pg.fill('#ldmemo', '管理者だけのメモの見本'); await pg.click('[data-a="ldMemo"]'); await pg.waitForTimeout(1200);
  const st = await fsGet(pg), ks = Object.keys(st).filter((k) => k.startsWith('leaderAnalysis/')).sort();
  ok(`leaderAnalysis に保存する（${ks}）`, ks.join() === 'leaderAnalysis/ai_t21_2026-12,leaderAnalysis/memo_t21_2026-12' && st[ks[0]].byEmail === 'akatagiri@mellow-jp.biz' && st[ks[0]].body.includes('分析の所見の見本') && !(await pg.locator('.laib .aie').count()));
  ok('共有データ（appState/main）には入らない', !!st['appState/main'] && !['分析の所見の見本', '管理者だけのメモの見本'].some((x) => st['appState/main'].data.includes(x)));
  const ad = await page(b, { ctx, user: 'sub@example.com', tag: '教育分析・追加した管理者' }); await ad.pg.goto(`${ORIGIN}/index.html#leader/t21`); await ad.pg.waitForSelector('.side'); await ad.pg.waitForTimeout(900);
  ok('招待の権限が管理者の人も見られる', (await ad.pg.locator('.laib').innerText()).includes('分析の所見の見本') && (await ad.pg.locator('#ldmemo').inputValue()) === '管理者だけのメモの見本');
  const le = await page(b, { ctx, user: 'hara@example.com', tag: '教育分析・共有のリーダー' }); await le.pg.goto(`${ORIGIN}/index.html#leader/t21`); await le.pg.waitForSelector('.side'); await le.pg.waitForTimeout(700);
  const no = await le.pg.evaluate(async () => { const f = await import(`https://www.gstatic.com/firebasejs/${[...performance.getEntriesByType('resource')].map((e) => (e.name.match(/firebasejs\/([\d.]+)\/firebase-firestore/) || [])[1]).find(Boolean)}/firebase-firestore.js`), t = async (g) => { try { await g(); return 'ok'; } catch (e) { return e.code; } }, r = f.doc({}, 'leaderAnalysis', 'ai_t21_2026-12'); return [await t(() => f.getDoc(r)), await t(() => f.getDocs(f.collection({}, 'leaderAnalysis'))), await t(() => new Promise((y, n) => f.onSnapshot(f.query(f.collection({}, 'leaderAnalysis'), f.where('kind', 'in', ['ai'])), y, n))), await t(() => f.setDoc(r, { kind: 'ai', body: 'x', byEmail: 'hara@example.com' })), await t(() => f.deleteDoc(r))]; });
  ok(`リーダーには画面が出ず、保存先も読めず書けない（${no}）`, !(await le.pg.locator('.ldnav, .ldpg').count()) && no.length === 5 && no.every((x) => x === 'permission-denied') && (await fsGet(pg))[ks[0]].body === st[ks[0]].body);
  await ctx.close();
}

/* リーダー表示：最初の管理者だけが切り替えられ、そのリーダーでログインしたときと同じ画面になる。保存はされない */
const PVTX = 'リーダー表示中のため保存されません';
/** 管理者の画面から、選んだリーダーの表示に切り替える */
async function pvIn(pg, id) {
  if (pg.viewportSize().width <= 820 && !(await pg.locator('.side .pvb').isVisible())) await pg.click('.mham');
  await pg.locator('.pvb:visible').click(); await pg.locator(`.pvl input[value="${id}"]`).check(); await pg.click('.modal [data-m="ok"]'); await pg.waitForSelector('#pvbar'); await pg.waitForTimeout(500);
}
async function leadView(b, width) {
  const H = await open(b, width, `リーダー表示${width}`), { pg, ok } = H, mob = mobileW(width), K = 'merveille-weekly-mtg:v2';
  await H.reset(); await H.w(900); await pg.evaluate(LDSEED, true); await H.w(600);
  const raw = () => pg.evaluate((k) => localStorage.getItem(k), K), db0 = await raw(), nm = await pg.evaluate(() => window.MV.DataSource.trainee('t21').name);
  const btn = () => pg.locator('.pvb').count();
  ok('最初の管理者には「リーダー表示に切り替え」が1つ出る（PCは上の帯の名前の横、スマホは3本線のメニューの上）', (await btn()) === 1 && (await pg.locator(mob ? '.side>.pvb' : '.uchip+.pvb').innerText()).replace(/\s+/g, '') === 'リーダー表示に切り替え');
  for (const [l, q] of [['追加した管理者', '&role=admin'], ['リーダー', '&role=leader&name=' + encodeURIComponent(nm)]]) {
    await pg.goto('about:blank'); await pg.goto(BASE + q); await H.w(500); await pg.evaluate(() => { const e = document.createElement('button'); e.dataset.a = 'pvOpen'; document.getElementById('app').append(e); e.click(); }); await H.w(100);
    ok(`${l}には切り替えが出ず、直接呼んでも開かない`, (await btn()) === 0 && !(await pg.locator('.modal, #pvbar').count()));
  }
  // 印だけを置いて読み直しても、最初の管理者でなければ切り替わらない
  for (const q of ['&role=admin', '&role=leader']) { await pg.goto('about:blank'); await pg.goto(BASE + q); await H.w(300); await pg.evaluate(() => sessionStorage.setItem('merveille-weekly-mtg:leader-view', JSON.stringify({ id: 't21', name: 'x', at: Date.now() }))); await pg.reload(); await H.w(500); ok(`切り替えの印を置いても変わらない（${q}）`, !(await pg.locator('#pvbar').count()) && await pg.evaluate(() => !sessionStorage.getItem('merveille-weekly-mtg:leader-view'))); }

  // 同じ人で本当にログインしたときと、全部の画面を比べる
  const HS = ['#p/t21/now', ...['now', 'past', 'trend', 'recs', 'info', 'end'].flatMap((t) => [`#p/t22/${t}`, `#p/t25/${t}`]), '#targets', '#board', '#org', '#ended', '#invites', '#leaders', '#leader/t21'];
  const look = () => pg.evaluate(() => { const c = document.getElementById('app').cloneNode(true); c.querySelectorAll('.sync,.msync,.em').forEach((e) => e.remove()); c.querySelectorAll('[title=""]').forEach((e) => e.removeAttribute('title')); c.querySelectorAll('.uchip,.me').forEach((e) => e.removeAttribute('title')); return c.innerHTML; });
  const walk = async () => { const o = {}; for (const h of HS) { await H.go(h); o[h] = await look(); if (mob && /now$/.test(h) && await pg.locator('.mnav').count()) for (const x of ['num', 'rec']) { const t = pg.locator(`.mnav [data-v="${x}"]`); if (await t.count()) { await t.first().click(); await H.w(120); o[h + x] = await look(); } } } return o; };
  // 実際のリーダーは別の端末で開くので、管理者が開いた箱や画面の状態は外しておく
  await pg.evaluate(([k, x]) => { const d = JSON.parse(x); delete d.ui; addEventListener('pagehide', () => { localStorage.setItem(k, JSON.stringify(d)); localStorage.removeItem('mv_nav_v1'); }); }, [K, db0]); await pg.goto('about:blank'); await pg.goto(BASE + '&role=leader&name=' + encodeURIComponent(nm)); await H.w(500); const real = await walk();
  await pg.evaluate(([k, x]) => { addEventListener('pagehide', () => localStorage.setItem(k, x)); }, [K, db0]); await pg.goto('about:blank'); await pg.goto(BASE); await H.w(500); await H.go('#targets'); const nav0 = await pg.evaluate(() => localStorage.getItem('mv_nav_v1'));
  await H.w(400); const db1 = await raw(); await pvIn(pg, 't21');
  ok(`帯に、だれの画面か、保存されないこと、戻るボタンが出る（${(await pg.locator('#pvbar').innerText()).replace(/\s+/g, ' ')}）`, (await pg.locator('#pvbar').innerText()).replace(/\s+/g, '') === `リーダー表示中（${nm}さんの画面）保存されません管理者に戻る`.replace(/\s+/g, ''));
  const pv = await walk(), diff = Object.keys(real).filter((h) => real[h] !== pv[h]);
  ok(`リーダーでログインしたときと、${Object.keys(real).length}の画面がすべて同じ${diff.length ? '　違う画面 ' + diff : ''}`, !diff.length && Object.keys(pv).length === Object.keys(real).length);
  if (process.env.PVDIFF) diff.slice(0, 2).forEach((h) => { let i = 0; while (real[h][i] === pv[h][i]) i++; console.log(h, '\n R', real[h].slice(i - 80, i + 160), '\n P', pv[h].slice(i - 80, i + 160)); });
  // 管理者だけのものは出ない
  for (const h of ['#leaders', '#leader/t21', '#invites']) { await H.go(h); ok(`${h} を直接開いても、管理者だけの画面は出ない`, !(await pg.locator('.ldpg, .ivs, .ldnav, .pvb, #datasec, [data-a="prMonth"], [data-a="blank"], [data-a="reset"], [data-a="delPpl"], [data-a="mvMap"], [data-a="wkWipe"]').count()) && !(await H.text()).includes('リーダー教育分析')); }
  await H.go('#targets'); const tg = await pg.evaluate(() => [...document.querySelectorAll('.tr2')].map((r) => !!r.querySelector('input:not([disabled])'))); await H.go('#p/t25/now'); const ro = await pg.locator('#rolock').count(); await H.go('#p/t22/now');
  ok('編集できるのは自分のグループだけで、ほかのグループは閲覧専用', tg.some(Boolean) && ro === 1 && (await pg.locator('#rolock').count()) === 0);
  // 入力、追加、管理終了、録音を試しても、保存されない
  const say = () => pg.evaluate(() => (document.querySelector('#toast span') || {}).textContent || ''), hush = () => pg.evaluate(() => { const e = document.getElementById('toast'); if (e) e.remove(); });
  await pg.fill('#anasec [data-b$=".pre.gap"]', '説明用に書いた課題'); await H.blur(); await H.w(400); const m1 = await say(); await hush();
  ok('週報に書くと、その場には出て「保存されません」と知らせる', m1 === PVTX && (await pg.locator('#anasec [data-b$=".pre.gap"]').innerText()).includes('説明用に書いた課題'));
  if (mob) { await pg.locator('[data-a="mSave"]').first().click(); await H.w(300); ok('「週報を保存」を押しても保存せず、そのことを知らせる', (await say()) === PVTX); await hush(); }
  await pg.fill('#memo textarea', '説明用のメモ'); await pg.click('[data-a="addCom"]'); await H.w(300); ok('メモを書き込んだときも同じ', (await say()) === PVTX); await hush(); if (mob && await pg.locator('#memo [data-a="memoClose"]').count()) await pg.click('#memo [data-a="memoClose"]');
  await H.go('#targets'); const ti = pg.locator('.tr2 input:not([disabled])').first(); await ti.fill('33'); await H.blur(); await H.w(400); ok('月間目標を変えたときも同じ', (await say()) === PVTX); await hush();
  await H.go('#p/t22/end'); await pg.locator('[data-a="reason"]').first().click(); await H.w(150); const de = pg.locator('.bb input[type="date"]').first(); if (await de.count() && !(await de.inputValue())) await de.fill('2026-12-18'); await pg.locator('[data-a="endIt"]').click(); await H.w(200); if (await pg.locator('.modal [data-m="ok"]').count()) await pg.click('.modal [data-m="ok"]'); await H.w(400);
  ok(`管理終了を押したときも同じ（${await say()}）`, (await say()) === PVTX); await hush();
  await H.w(500); ok('端末の保存内容は、切り替える前から1文字も変わらない', (await raw()) === db1);
  ok('帯は画面を移っても上に残り、横スクロール、禁止記号、重なりがない', await (async () => { await H.go('#board'); await pg.evaluate(() => scrollTo(0, 9999)); await H.w(100); const r = await pg.evaluate(() => { const p = document.getElementById('pvbar').getBoundingClientRect(), a = document.querySelector('.appbar').getBoundingClientRect(); return p.top === 0 && p.height > 30 && a.top >= p.bottom - 1; }); return r && await H.noHScroll() && !(await pg.evaluate(BADSCAN)); })());
  // 再読み込みと「管理者に戻る」
  await pg.reload(); await H.w(600); ok('再読み込みをすると、管理者に戻る。前に見ていた管理者の画面から始まる', !(await pg.locator('#pvbar').count()) && (await btn()) === 1 && (await pg.locator('.uchip em').innerText()) === '管理者' && (await H.nav()) === 'targets' && (await pg.evaluate(() => localStorage.getItem('mv_nav_v1'))) === nav0);
  await pvIn(pg, 't26'); const t26 = await pg.locator('#pvbar').innerText(); await pg.click('#pvbar button'); await H.w(900);
  ok('ほかのリーダーも選べ、「管理者に戻る」で戻る。保存内容はそのまま', !t26.includes(nm) && !(await pg.locator('#pvbar').count()) && (await btn()) === 1 && (await raw()) === db1);
  await H.ctx.close();
}
/** 共有データ（偽の Firestore）でも、切り替え中は1件も書き込まない */
async function leadViewShared(b) {
  const OW = fs.readFileSync(path.join(DIR, 'firebase-config.js'), 'utf8').match(/OWNER_EMAIL\s*=\s*'([^']+)'/)[1];
  const { ctx, pg } = await page(b, { user: OW, tag: 'リーダー表示・共有' }), ok = okf('リーダー表示・共有'), W = (n) => pg.waitForTimeout(n);
  await pg.addInitScript(() => { const o = Storage.prototype.setItem; window.__wr = []; Storage.prototype.setItem = function (k, v) { if (k === '__fakefs') window.__wr.push(1); return o.call(this, k, v); }; });
  await pg.goto(`${ORIGIN}/index.html`); await pg.evaluate(() => localStorage.setItem('__fakefs', JSON.stringify({ 'invites/sub@example.com': { email: 'sub@example.com', name: '見本 次郎', role: 'admin' } })));
  await pg.reload(); await pg.waitForSelector('.side'); await W(500); await pg.evaluate(LDSEED, true); await W(1500);
  await pg.route('**/api/ai-coach', (r) => r.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type' }, contentType: 'application/json', body: JSON.stringify({ review: ['見本の返答'], points: [], questions: ['問い1'], plans: [] }) }));
  // 入力した直後に切り替えても、管理者の入力は送り終えてから切り替わる
  await pg.evaluate(() => { const s = window.MV.app.state(); s.com.adm1 = { id: 'adm1', tid: 't22', wk: '2026-12-13', by: 'user', name: '見本', text: '切り替える直前のメモ', at: '2026-12-18' }; document.querySelector('[data-a="home"]').click(); });
  await pvIn(pg, 't21'); const f0 = JSON.stringify(await fsGet(pg));
  ok('切り替える直前に管理者が入力した分は、送り終えている', f0.includes('切り替える直前のメモ'));
  const go = async (h) => { await pg.evaluate((x) => { location.hash = x; }, h); await W(300); };
  await go('#p/t22/now'); await pg.fill('#anasec [data-b$=".pre.gap"]', '共有しない課題'); await pg.evaluate(() => document.activeElement.blur()); await W(300);
  await pg.fill('#memo textarea', '共有しないメモ'); await pg.click('[data-a="addCom"]'); await W(300);
  await pg.evaluate(() => { const S = window.MV.app.state(); S.ui.open = {}; }); if (await pg.locator('#aibtn').isEnabled()) { await pg.click('#aibtn'); await W(300); if (await pg.locator('.modal [data-m="ok"]').count()) await pg.click('.modal [data-m="ok"]'); await W(900); }
  ok('AI壁打ちは画面の中だけで試せる', (await pg.locator('#app').innerText()).includes('見本の返答'));
  const fe = { name: 'a.mp3', mimeType: 'audio/mpeg', buffer: Buffer.from('abc') }, fi = pg.locator('input[type="file"][data-recf]').first(); await fi.setInputFiles(fe); await W(700);
  ok('録音を追加しても保存されず、そのことを知らせる', (await pg.locator('#toast').innerText()).includes(PVTX));
  await go('#targets'); await pg.locator('.tr2 input:not([disabled])').first().fill('44'); await pg.evaluate(() => document.activeElement.blur()); await W(400);
  await pg.evaluate(() => { const A = ['syncRetry', 'retry', 'aiSave']; A.forEach((a) => { const e = document.createElement('button'); e.dataset.a = a; document.getElementById('app').append(e); e.click(); e.remove(); }); document.dispatchEvent(new Event('visibilitychange')); }); await W(1500);
  ok('Firestore への書き込みは0件で、内容も変わらない', (await pg.evaluate(() => window.__wr.length)) === 0 && JSON.stringify(await fsGet(pg)) === f0);
  // ほかの人が保存しても、切り替え中の画面は書き戻さない
  const ad = await page(b, { ctx, user: 'sub@example.com', tag: 'リーダー表示・追加した管理者' }); await ad.pg.goto(`${ORIGIN}/index.html`); await ad.pg.waitForSelector('.side'); await ad.pg.waitForTimeout(700);
  ok('追加した管理者には切り替えが出ない', !(await ad.pg.locator('.pvb').count()));
  await ad.pg.evaluate(() => { const s = window.MV.app.state(); s.com.sub1 = { id: 'sub1', tid: 't22', wk: '2026-12-13', by: 'user', name: '見本', text: 'ほかの人のメモ', at: '2026-12-18' }; document.querySelector('[data-a="home"]').click(); }); await ad.pg.waitForTimeout(1500);
  const f1 = JSON.stringify(await fsGet(pg)); await pg.evaluate(() => document.querySelector('[data-a="home"]').click()); await W(1200);
  ok('切り替え中にほかの人が保存した内容も、消さない', f1.includes('ほかの人のメモ') && JSON.stringify(await fsGet(pg)) === f1 && (await pg.evaluate(() => window.__wr.length)) === 0);
  await pg.click('#pvbar button'); await pg.waitForSelector('.pvb'); await W(800); const t = JSON.stringify(await pg.evaluate(() => window.MV.app.state()));
  ok('戻ると最新の内容で始まり、切り替え中の入力は残らない', t.includes('ほかの人のメモ') && t.includes('切り替える直前のメモ') && !t.includes('共有しない') && !JSON.stringify(await fsGet(pg)).includes('共有しない'));
  // 送れないときは切り替えない
  await pg.evaluate(() => { window.__fakeFail = 1; const s = window.MV.app.state(); s.com.adm2 = { id: 'adm2', tid: 't22', wk: '2026-12-13', by: 'user', name: '見本', text: '送れないメモ', at: '2026-12-18' }; document.querySelector('[data-a="home"]').click(); }); await W(200);
  await pg.click('.pvb'); await pg.click('.modal [data-m="ok"]'); await W(1800);
  ok('管理者の入力が送れていないときは、切り替えずに知らせる', !(await pg.locator('#pvbar').count()) && (await pg.locator('#toast').innerText()).includes('保存が終わっていないため切り替えられません'));
  await ctx.close();
}

async function calPre(b, width) {
  const H = await open(b, width, `推移と稼働前${width}`), { pg, ok } = H, mob = width < 821;
  await H.reset(); await H.click('.trend .rseg button', '入社から').catch(() => {});
  // 月ごとの目標達成基準、日ごとの契約。週の記録（4件）とMV日報の日別（3件）をわざと食い違わせる
  const shape = await pg.evaluate(() => window.MV.nippo.rowsOf({ days: [[3, 1, 11, 22, 33, 44, 55, 66, 77, 88, 99, 100, 101]] }, '2026-12')[0]);
  const at = Object.values(shape).indexOf(11) >= 0 ? Object.entries(shape).find(([k, v]) => k === 'wins') : null;
  await pg.evaluate(() => { const X = window.MV.seedExternal; ['2026-10-25', '2026-10-18', '2026-10-11', '2026-10-04'].forEach((w) => { if (!X.weeks.includes(w)) X.weeks.unshift(w); }); X.weeks.sort(); Object.keys(X.metrics).forEach((k) => { if (k.startsWith('t22|') && k < 't22|2026-12') delete X.metrics[k]; }); document.querySelector('[data-a="home"]').click(); }); await H.w(300);
  const winCol = [11, 22, 33, 44, 55].indexOf(at && at[1]) + 2, row = (l) => l.map(([d, n]) => { const a = [d, 1]; for (let i = 2; i < winCol; i++) a.push(null); a.push(n); return a; });
  await pg.evaluate(([o, D0]) => {
    const M = window.MV.app.state().master; M.mv = M.mv || {}; M.metrics = M.metrics || {}; M.targets = M.targets || {};
    Object.entries(o).forEach(([m, days]) => { M.mv['t22|2026-' + m] = { asOf: '2026-' + m + '-' + (m === '12' ? '17' : '28'), days, sum: m === '12' ? { work: 11, wins: 6, rest: 6 } : {} }; });
    ['2026-10-11', '2026-10-18', '2026-11-08', '2026-11-15', '2026-12-06', '2026-12-13'].forEach((w) => { M.metrics['t22|' + w] = { wins: 4, prod: 0.6, wkWorked: 5, hitDays: [w], hitCounts: { [w]: 4 }, workDays: [w], month: w.slice(0, 7), planned: w < '2026-11' ? 20 : w < '2026-12' ? 0 : 16, worked: w < '2026-11' ? 18 : 0 }; });
    M.targets['t22|2026-10'] = 12; M.targets['t22|2026-11'] = 5; M.targets['t22|2026-12'] = 20; window.MV.DataSource.useLocal(M); location.hash = '#p/t22/trend';
  }, [{ 10: row([[12, 1], [13, 0], [20, 2]]), 11: row([[9, 1], [10, 1], [11, 0], [17, 2], [18, 0]]), 12: row([[1, 1], [7, 1], [8, 2], [9, 0], [14, 2], [15, 0]]) }]);
  await H.w(500); await H.click('.trend .rseg button', '入社から'); await H.w(200);
  const cal = () => pg.evaluate(() => { const q = (x) => document.querySelector('#mcal ' + x), n = (e) => +e.textContent.replace(/\D/g, ''); return { mo: q('.cmo b').textContent, days: Object.fromEntries([...document.querySelectorAll('#mcal .mcp')].map((e) => [e.parentElement.dataset.day, n(e)])), sum: n(q('.tot b')), hit: n(q('.hit b')), work: n(q('.work b')), dots: document.querySelectorAll('#mcal .mcc.wk').length, off: [...document.querySelectorAll('#mcal .cmo button')].map((e) => e.disabled) }; });
  const bars = () => pg.evaluate(() => Object.fromEntries([...document.querySelectorAll('svg.bc .bar')].map((g) => [g.querySelector('title').textContent.match(/^\d+\/\d+/)[0], g.querySelector('text').textContent])));
  let c = await cal(); const g = await bars(), add = (o) => Object.values(o).reduce((a, x) => a + x, 0), wk = (o, a, z) => String(Object.entries(o).filter(([d]) => d >= a && d <= z).reduce((x, [, n]) => x + n, 0));
  ok(`契約合計は、日ごとの契約の合計と同じ（${JSON.stringify(c)}）`, c.mo === '12月' && add(c.days) === 6 && c.sum === 6 && c.hit === 4 && c.work === 6 && c.dots === 6);
  ok(`週のグラフも同じ日別の合計で、食い違う週の記録（4件）は使わない（${JSON.stringify(g)}）`, g['12/6'] === '3' && g['12/6'] === wk(c.days, '2026-12-06', '2026-12-12') && g['12/13'] === '2' && g['12/13'] === wk(c.days, '2026-12-13', '2026-12-19'));
  // 枠、幅、余白と凡例
  const lay = await pg.evaluate(() => { const r = (e) => e.getBoundingClientRect(), k = document.querySelector('#mcal'), c0 = document.querySelector('.trend .two .card'), day = r(k.querySelector('.mcc[data-day]')), s = getComputedStyle(k), s0 = getComputedStyle(c0), h = r(k.querySelector('h3')), l = r(k.querySelector('.calleg')), gr = r(k.querySelector('.mcg')); return { in: !!k.closest('.trend'), x: Math.abs(r(k).left - r(c0).left) + Math.abs(r(k).right - r(c0).right), bd: s.borderTopWidth === s0.borderTopWidth && s.borderTopColor === s0.borderTopColor && s.borderRadius === s0.borderRadius && s.padding === s0.padding, fill: gr.width / (r(k).width - parseFloat(s.paddingLeft) * 2), sq: day.width / day.height, one: Math.abs(r(k.querySelector('.cmo')).top + r(k.querySelector('.cmo')).height / 2 - h.top - h.height / 2) < 6, sw: r(k.querySelector('.cmo')).right - r(k).right < 0 && k.scrollWidth <= k.clientWidth, full: r(k).width / r(document.querySelector('.trend > .card')).width, tx: ['.mcc b', '.mcp'].map((x) => getComputedStyle(k.querySelector(x)).fontSize).join(), near: Math.abs(l.top + l.height / 2 - h.top - h.height / 2) < 6 ? l.left - h.right : l.left === h.left ? 0 : 999 }; });
  ok(`カレンダーは「週ごとの獲得件数」と同じ枠・左端・幅で、凡例は見出しの横。PCのマスは正方形に近く、スマホは横幅いっぱい（${JSON.stringify(lay)}）`, lay.in && lay.sw && (mob ? lay.full > 0.99 && lay.tx === '12.5px,9px' : lay.full < 0.52 && lay.one && Math.abs(lay.sq - 1) < 0.1 && lay.tx === '12.5px,10px') && lay.x < 1.5 && lay.bd && lay.fill > 0.98 && lay.near >= 0 && lay.near < 24 && await H.noHScroll());
  // 前の月、次の月
  ok('今月より先には進めない', c.off.join() === 'false,true'); await pg.click('#mcal [data-d="-1"]'); await H.w(150); c = await cal(); const n1 = c.mo === '11月' && add(c.days) === c.sum && c.sum === 4 && c.off.join() === 'false,false';
  await pg.click('#mcal [data-d="-1"]'); await H.w(150); c = await cal(); ok(`10月までさかのぼれて、それより前には進めない（${JSON.stringify(c)}）`, n1 && c.mo === '10月' && c.sum === 3 && c.off.join() === 'true,false' && await H.noHScroll());
  await pg.click('#mcal [data-d="1"]'); await pg.click('#mcal [data-d="1"]'); await H.w(150); c = await cal(); ok('次の月で戻れる', c.mo === '12月' && c.off.join() === 'false,true');
  // 目標達成基準の線：10月は 12 ÷ 20、11月は予定が無いので稼働の実績 5 ÷ 5、12月は 20 ÷ 16
  const std = () => pg.evaluate(() => ({ l: [...document.querySelectorAll('svg.lc .sd')].map((e) => [e.dataset.m, e.dataset.v, +e.getAttribute('x1'), +e.getAttribute('x2'), +e.getAttribute('y1')]), leg: [...document.querySelectorAll('.stdl span')].map((e) => e.innerText.replace(/\s+/g, ' ').trim()), sv: [...document.querySelectorAll('svg.lc .sdl')].map((e) => e.textContent), t: document.querySelector('.trend').innerText, hit: (() => { const t = [...document.querySelectorAll('svg.lc .sdl, svg.lc .pt text')].map((e) => e.getBoundingClientRect()); return t.some((a, i) => t.some((b, j) => j > i && a.left < b.right - 1 && b.left < a.right - 1 && a.top + 3 < b.bottom - 3 && b.top + 3 < a.bottom - 3)); })() }));
  let s = await std();
  ok(`線は月ごとの段差になり、予定稼働日数が無い終わった月は稼働日の実績で出す（${JSON.stringify(s.l)}）`, s.l.map((x) => x[0] + ' ' + x[1]).join() === '2026-10 0.60,2026-11 1.00,2026-12 1.25' && s.l.every((x, i) => !i || (x[2] === s.l[i - 1][3] && x[4] !== s.l[i - 1][4])));
  ok(`線ごとに月名が付き、文字は重ならない（${s.leg.join('、')}／${s.sv.join('、')}）`, s.leg.join() === '10月の目標達成基準 0.60,11月の目標達成基準 1.00,12月の目標達成基準 1.25' && !s.hit && s.t.includes('目標達成基準＝その月の月間目標 ÷ 予定稼働日数（目標を達成するのに必要な1日あたりの獲得件数）') && !/目標ペース/.test(s.t));
  await pg.evaluate(() => { const M = window.MV.app.state().master; delete M.mv['t22|2026-11']; delete window.MV.seedExternal.mv['t22|2026-11']; window.MV.DataSource.useLocal(M); location.hash = '#p/t22/info'; }); await H.w(200); await H.go('#p/t22/trend'); s = await std();
  ok(`予定も実績も無い月だけ、線を出さない（${JSON.stringify(s.l.map((x) => x[0]))}）`, s.l.map((x) => x[0]).join() === '2026-10,2026-12');
  // 稼働前
  await H.reset(); const side = async () => { if (mob) { await pg.click('.mham').catch(() => {}); await H.w(250); } }, close = async () => { if (mob) { await pg.click('.side .mx').catch(() => {}); await H.w(250); } };
  await H.go('#p/t24/now'); const sum = () => pg.evaluate(() => { const e = document.querySelector('.plist .pp[data-tid="t24"]').closest('.pgx'); return [e.querySelector('.gc').textContent, e.querySelector('.gsum') ? e.querySelector('.gsum').textContent : '']; }), s0 = await sum();
  await pg.evaluate(() => { const M = window.MV.app.state().master; M.edits.t24 = Object.assign({}, M.edits.t24, { start: '2027-01-05' }); M.cls.t24 = 'focus'; window.MV.DataSource.useLocal(M); location.hash = '#p/t24/info'; }); await H.w(400);
  const row1 = () => pg.evaluate(() => { const e = document.querySelector('.plist .pp[data-tid="t24"]'); return e ? e.innerText.replace(/\s+/g, ' ') : ''; }); await side(); const s1 = await sum(), r1 = await row1(), col = await pg.evaluate(() => { const x = getComputedStyle(document.querySelector('.prest')); return [x.color, parseFloat(x.fontSize)]; });
  ok(`稼働開始日が先の人も一覧に残り、名前の横に小さな灰色で「1/5から稼働」と出る（${r1}）`, r1.includes('1/5から稼働') && !/未算出|要注意|重点|[+-]\d/.test(r1) && col[0] === 'rgb(107, 107, 101)' && col[1] <= 12);
  ok(`箱の人数と合計には入れない（${s0} から ${s1}）`, parseInt(s1[0], 10) === parseInt(s0[0], 10) - 1 && s1[1] !== s0[1]);
  if (!mob) { const q = pg.locator('.side input[type="search"], .side .q input, .appbar input').first(); if (await q.count()) { await q.fill((await pg.evaluate(() => window.MV.DataSource.trainee('t24').name)).slice(0, 2)); await H.w(250); ok('検索でも見つかる', await pg.locator('.plist .pp[data-tid="t24"]').isVisible()); await q.fill(''); await H.w(200); } } await close();
  ok('基本情報は見られて、区分は「稼働前」', (await pg.locator('.info').innerText()).includes('稼働開始日') && (await pg.locator('.info').innerText()).includes('稼働前') && !(await pg.locator('.info .il').innerText()).match(/自動判定\s*要注意/));
  const seen = []; for (const k of ['now', 'past', 'trend']) { await H.go('#p/t24/' + k); seen.push((await pg.locator('.bb').innerText()).replace(/\s+/g, ' ')); }
  ok(`数字の欄はどのタブでも「稼働前」（${seen[0]}）`, seen.every((x) => x.includes('現状 稼働前 目標 稼働前 生産性 稼働前 着地予測 稼働前')) && !(await pg.locator('.bh, .mwho').first().innerText()).match(/要注意|重点|未達/) && await H.noHScroll());
  ok('追加した表示にも禁止記号が無い', !(await pg.evaluate(BADSCAN)));
  await pg.evaluate(() => { const X = window.MV.seedExternal; X.today = '2027-01-05'; X.weeks.push('2026-12-20', '2026-12-27', '2027-01-03'); document.querySelector('[data-a="home"]').click(); }); await H.w(400); await H.go('#p/t24/now');
  ok('稼働開始日になったら、自動で通常の表示に戻る', !(await row1()).includes('から稼働') && !(await pg.locator('.prep').count()) && (await pg.locator('#mvsec').count()) === 1);
  await H.ctx.close();
}

/* 月間レビューの4工程の比較：同じ課の達成者の平均、達成者がいなければ課の達成率トップ、だれもいなければ比較なし */
async function peerCmp(b, width) {
  const H = await open(b, width, `同じ課との比較${width}`), { pg, ok } = H, mob = width < 500; await H.reset();
  // t22 が本人。1課：t21（リーダー）、t04、t24、t23（教育担当）。2課：t25（達成していても入れない）、t26
  const set = (tg, mem = {}, edu = true) => pg.evaluate(([tg, mem, edu]) => { const D = window.MV.DataSource, S = window.MV.app.state(), M = S.master, N = {}, a = (id, kind, parent, ord, lead) => { N[id] = { id, kind, parent, name: '見本' + id, ord, lead, m: {} }; }; a('d1', 'dept', '', 1); a('d2', 'dept', '', 2); a('g1', 'group', 'd1', 1, 't21'); a('g2', 'group', 'd1', 2, 't23'); a('g3', 'group', 'd2', 1); M.org = { nodes: N, mem: Object.assign({ t22: 'g1', t21: 'g1', t04: 'g1', t24: 'g2', t23: 'g2', t25: 'g3', t26: 'g3' }, mem), edu: edu ? { t23: true } : {} }; Object.entries(tg).forEach(([t, v]) => { M.targets[t + '|2026-12'] = v; }); D.useLocal(M); }, [tg, mem, edu]);
  // 画面とは別に、日別の値から数え直す
  const calc = (ids) => pg.evaluate((ids) => { const S = window.MV.app.state(), D = window.MV.DataSource, T = { v: 0, w: 0, f: 0, m: 0, t: 0, d: 0 }; ids.forEach((id) => { const e = D.mv(id, '2026-12'); window.MV.nippo.rowsOf(e, '2026-12').filter((r) => r.date <= e.asOf).forEach((r) => { T.v += r.visits || 0; T.w += r.work || 0; T.f += r.face || 0; T.m += r.main || 0; T.t += (r.inTalk || 0) + (r.outTalk || 0); T.d += (r.inDeal || 0) + (r.outDeal || 0); }); }); const p = (a, b) => (a / b * 100).toFixed(2) + '%'; return [Math.round(T.v / T.w) + '件/日', p(T.m, T.f), p(T.t, T.f), p(T.d, T.t)].slice(1); }, ids);
  const wins = await pg.evaluate(() => Object.fromEntries(['t21', 't22', 't04', 't24', 't23', 't25', 't26'].map((id) => { const e = window.MV.DataSource.mv(id, '2026-12'); return [id, window.MV.nippo.rowsOf(e, '2026-12').filter((r) => r.date <= e.asOf).reduce((a, r) => a + (r.wins || 0), 0)]; })));
  const cards = async () => { await H.go('#p/t04/info'); await H.go('#p/t22/past'); return (await pg.locator('.mst:not(:first-child) > small').allInnerTexts()).map((x) => x.replace(/\s+/g, ' ').trim()); };
  const fit = async () => (await H.noHScroll()) && await pg.evaluate(() => { const c = [...document.querySelectorAll('.mst')]; return c.length === 4 && c.every((e) => { const r = e.getBoundingClientRect(), s = e.querySelector(':scope > small').getBoundingClientRect(); return s.left >= r.left - 1 && s.right <= r.right + 1 && s.bottom <= r.bottom + 1; }); });
  const sw = (await H.go('#p/t22/past'), await pg.locator('.mst').count());
  // 1 達成者あり（t21 と t24 が達成、t04 は未達、教育担当と別の課と本人は達成していても入れない）
  await set({ t21: wins.t21, t24: Math.max(1, wins.t24 - 1), t04: wins.t04 + 5, t23: 1, t25: 1, t26: 1, t22: 1 }); let c = await cards(), e = (await calc(['t21', 't24'])).map((v) => `同じ課の達成者平均（2名） ${v}`);
  ok(`同じ課の達成者の平均と比べ、人数を添える（${c.join('、')}）`, sw === 4 && c.join() === e.join() && await fit());
  ok('以前の「ほかの新人平均」「前の月」は出ない。名前も出さない', !/ほかの新人平均|前の月 /.test(await pg.locator('.msts, .mbsum').allInnerTexts().then((x) => x.join())) && !(await pg.locator('.msts').innerText()).includes(await pg.evaluate(() => window.MV.DataSource.trainee('t21').name)));
  // 2 達成者なし：達成率が最も高い人（t24）
  await set({ t21: wins.t21 * 4 + 4, t24: wins.t24 + 1, t04: wins.t04 * 4 + 4, t23: 1, t25: 1, t26: 1, t22: 1 }); c = await cards(); e = (await calc(['t24'])).map((v) => `課の達成率トップ ${v}`);
  ok(`達成者がいなければ、課で達成率が最も高い人と比べる（${c.join('、')}）`, c.join() === e.join() && await fit());
  // 3 比べられる人なし：同じ課に残るのは教育担当だけ
  await set({}, { t21: 'g3', t04: 'g3', t24: 'g3' }); c = await cards();
  ok(`課に比べられる人がいなければ「比べられる人がいません」と出し、判定しない（${c[0]}）`, c.length === 3 && c.every((x) => x === '比べられる人がいません') && (await pg.locator('.mst:not(:first-child):is(.g, .r, .n)').count()) === 0 && await fit());
  ok('禁止記号が無い', !(await pg.evaluate(BADSCAN)));
  // 訪問数：達成に必要な1日の件数（残り件数 × 直前2か月の1件あたりの訪問数 ÷ 残り稼働日数、切り上げ）
  const M = (visits, wins, x = {}) => Object.assign({ work: 20, visits, face: 300, main: 100, inTalk: 20, outTalk: 10, inDeal: wins, outDeal: 0, wins }, x), NO = {};
  const mv = (o, id = 't22') => pg.evaluate(([o, id]) => { const D = window.MV.DataSource, X = window.MV.app.state().master; X.mv = X.mv || {}; Object.entries(o).forEach(([m, sum]) => { X.mv[id + '|2026-' + m] = { asOf: '2026-' + m + '-' + (m === '12' ? '17' : '28'), days: [], sum }; }); D.useLocal(X); }, [o, id]);
  const c1 = async (mo) => { await cards(); if (mo) { await pg.click(`.mbm [data-v="2026-${mo}"]`); await H.w(200); } return (await pg.locator('.mst').first().innerText()).replace(/\s+/g, ''); }, P2 = { t21: wins.t21, t24: Math.max(1, wins.t24 - 1), t04: wins.t04 + 5, t23: 1 };
  const per1 = async () => { await H.go('#p/t22/now'); if (mob) { await pg.click('.mnav [data-v="num"]'); await H.w(200); const x = [(await pg.locator('[data-mp="num"] .mper1 b').first().innerText()), (await pg.locator('[data-mp="num"] .mper1 + .pnote').innerText())]; await pg.click('.mnav [data-v="now"]'); await H.w(200); const y = [(await pg.locator('[data-mp="1"] .mper1 b').first().innerText()), (await pg.locator('[data-mp="1"] .mper1 + .pnote').innerText())]; return x.join() === y.join() ? x.join() : 'ちがう'; } return [(await pg.locator('.mvt tr', { hasText: '1件あたり目安' }).locator('td').first().innerText()), (await pg.locator('.mvg2 .pnote').innerText()).replace('1件あたり目安は', '')].join(); };
  await set(Object.assign({ t22: 10 }, P2), { t21: 'g1', t04: 'g1', t24: 'g2' }); await mv({ 10: M(1000, 4), 11: M(2000, 6), 12: M(1700, 5, { work: 11, rest: 6 }) });
  let a = await c1(), g = await per1(); ok(`実績あり：残り5件 × 300件 ÷ 残り6日で、1日250件。根拠は直前2か月（${a}、${g}）`, a.includes('達成に必要な訪問1日250件') && a.includes('訪問1日あと95件') && a.includes('現状155件/日') && a.endsWith('10・11月の実績から算出') && g === '300,10・11月の実績から算出' && (await H.go('#p/t22/past'), await fit()));
  await mv({ 10: NO }); a = await c1(); ok(`記録が1か月だけなら、その月だけで出す（${a}）`, a.includes('1日278件') && !a.includes('同じ課'));
  await mv({ 10: M(1000, 4), 11: M(2000, 6), 12: M(0, 0, { work: 0, rest: 20 }) }); a = await c1(); ok(`月初は、残りを月の目標の全部として出す（${a}）`, a.includes('1日150件'));
  await mv({ '09': M(900, 3), 10: M(1100, 7), 11: M(500, 2, { work: 10, rest: 4 }) }); await pg.evaluate(() => { const X = window.MV.app.state().master; X.targets['t22|2026-11'] = 6; window.MV.DataSource.useLocal(X); }); a = await c1('11'); const wk = (w) => pg.evaluate((w) => { window.MV.app.state().ui.week = w; }, w); await wk('2026-11-22'); await H.go('#p/t04/now'); g = await per1(); await wk('2026-12-13');
  ok(`終わった月は「11月は終了」と不足を出し、もとの2か月は見ている月に合わせてずれる（${a}、${g}）`, a.includes('契約あと4件。11月は終了') && !a.includes('達成に必要') && g === '200,9・10月の実績から算出');
  // 実績なし：同じ課の達成者の率、達成者がいなければ課の達成率トップの率
  const vw = (ids) => pg.evaluate((ids) => { let v = 0, w = 0; ids.forEach((id) => { const e = window.MV.DataSource.mv(id, '2026-12'); window.MV.nippo.rowsOf(e, '2026-12').filter((r) => r.date <= e.asOf).forEach((r) => { v += r.visits || 0; w += r.wins || 0; }); }); return v / w; }, ids);
  await mv({ '09': NO, 10: NO, 11: NO, 12: M(2600, 0, { work: 11, rest: 20 }) }); const r2 = await vw(['t21', 't24']); a = await c1(); g = await per1();
  ok(`実績なし：同じ課の達成者の率で代用し、その旨を出す（${a}、${g}）`, a.includes(`1日${Math.ceil(10 * r2 / 20 - 1e-9).toLocaleString('ja-JP')}件`) && a.endsWith('同じ課の達成者の率から算出') && g === `${Math.round(r2).toLocaleString('ja-JP')},同じ課の達成者の率から算出` && (await H.go('#p/t22/past'), await fit()));
  await mv({ 11: M(900, 0) }); a = await c1(); ok('直前2か月も今月も獲得が0なら、同じ課の達成者の率で代用する', a.endsWith('同じ課の達成者の率から算出')); await mv({ 11: NO });
  await set({ t22: 10, t21: wins.t21 * 4 + 4, t24: wins.t24 + 1, t04: wins.t04 * 4 + 4 }); a = await c1(); const r1 = await vw(['t24']); ok(`達成者もいなければ、課の達成率トップの率で出す（${a}）`, a.includes(`1日${Math.ceil(10 * r1 / 20 - 1e-9).toLocaleString('ja-JP')}件`) && a.endsWith('課の達成率トップの率から算出'));
  await set({}, { t21: 'g3', t04: 'g3', t24: 'g3' }); a = await c1(); g = await per1(); ok(`だれとも比べられなければ「比べられる人がいません」（${a}、${g}）`, a.includes('比べられる人がいません') && !a.includes('達成に必要') && g === '-,比べられる人がいません');
  // 達成済み
  await mv({ 11: M(2000, 6), 12: M(1700, 5, { work: 11, rest: 6 }) }); await set({ t22: 5 }); a = await c1(); const a5 = a; await set({ t22: 4 }); a = await c1(); ok(`達成済み：必要な件数の代わりに「達成済み」と出し、判定しない（${a}）`, [a5, a].every((x) => x.includes('契約の目標は達成済み') && !x.includes('達成に必要')) && (await pg.locator('.mst:first-child:is(.g, .r, .n)').count()) === 0 && await fit());
  // 本人の実績が1か月分でもあれば、本人の率を使う（途中の段が0や空欄でも同じ）
  await set(Object.assign({ t22: 10 }, P2), { t21: 'g1', t04: 'g1', t24: 'g2' });
  await mv({ 10: NO, 11: M(2000, 8, { face: null, main: 0, inTalk: 0, outTalk: 0 }) }); a = await c1(); g = await per1(); ok(`本人の実績が1か月分だけで、途中の段が0や空欄でも、本人の率で出す（${a}、${g}）`, a.includes('1日209件') && a.endsWith('11月の実績から算出') && g === '250,11月の実績から算出');
  await mv({ 11: NO }); a = await c1(); ok(`直前2か月の記録が無くても、今月の本人の実績があれば代用しない（${a}）`, a.includes('1日284件') && a.endsWith('12月の実績から算出') && !a.includes('同じ課'));
  // 現実的でない数（今月の1日平均の3倍を超える）は、数字の代わりに文で出す。ちょうど3倍までは数字
  const goal = async () => { if (mob) return ''; await H.go('#p/t22/now'); return (await pg.locator('.mvg2').innerText()).replace(/\s+/g, ''); };
  const line = () => pg.evaluate(() => { const bad = [], C = /[\p{L}\p{N}・]/u; document.querySelectorAll('.mst, .mstn').forEach((c) => { const w = document.createTreeWalker(c, NodeFilter.SHOW_TEXT); let n; while ((n = w.nextNode())) { let p = null; for (let i = 0; i < n.data.length; i++) { const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + 1); const y = r.getBoundingClientRect(); if (!y.width) { p = null; continue; } if (p && y.top - p.top > 6 && C.test(n.data[i]) && C.test(n.data[i - 1])) bad.push(n.data.slice(Math.max(0, i - 4), i) + '/' + n.data.slice(i, i + 4)); p = y; } } }); document.querySelectorAll('.mst').forEach((c) => { const b = c.getBoundingClientRect(); c.querySelectorAll('*').forEach((e) => { const r = e.getBoundingClientRect(); if (r.width && (r.left < b.left - 1 || r.right > b.right + 1)) bad.push('はみ出し ' + e.textContent); }); }); return bad; });
  await mv({ 11: M(2000, 2), 12: M(1100, 5, { work: 11, rest: 2 }) }); a = await c1(); let ln = await line(), go = await goal();
  ok(`今月の1日平均の3倍を超えるときは「届かない見込み」と不足だけを出す（${a}、${ln.join('、')}）`, a.includes('契約あと5件。今月の残りでは届かない見込み') && !/達成に必要|1日\d/.test(a) && !ln.length && (mob || (go.includes('1日目標目安：契約あと5件。今月の残りでは届かない見込み') && !go.includes('訪問'))));
  await mv({ 11: M(600, 5), 12: M(1100, 5, { work: 11, rest: 2 }) }); a = await c1(); const x3 = a; await mv({ 11: M(602, 5) }); a = await c1(); ok(`ちょうど3倍は数字、超えたら文に変わる（${x3}、${a}）`, x3.includes('1日300件') && a.includes('届かない見込み'));
  // 残り稼働日が0日
  await mv({ 11: M(2000, 6), 12: M(1700, 5, { work: 17, rest: 0 }) }); a = await c1(); ln = await line(); go = await goal(); ok(`残り稼働日が0日で未達なら「今月は終了」と不足を出す（${a}、${ln.join('、')}）`, a.includes('契約あと5件。今月は終了') && !a.includes('達成に必要') && !ln.length && (mob || go.includes('1日目標目安：契約あと5件。今月は終了')));
  await set({ t22: 125 }); await c1(); ln = await line(); ok(`不足が3桁でも、語の途中で折れず枠からはみ出さない（${ln.join('、')}）`, !ln.length && await fit());
  await set({ t22: 5 }); a = await c1(); ok(`残り稼働日が0日で届いていれば「今月は達成」（${a}）`, a.includes('契約の目標、今月は達成') && !a.includes('不足') && (await pg.locator('.mst:first-child .mstx.ok').count()) === 1);
  await set({ t22: 10 }, { t21: 'g3', t04: 'g3', t24: 'g3' }); await mv({ 11: NO, 12: M(1700, 0, { work: 11, rest: 6 }) }); await c1(); ln = await line(); await set({ t22: 10 }, { t21: 'g1', t04: 'g1', t24: 'g2' }); await set({ t21: 99, t04: 99, t24: 99 }); await mv({ 12: M(4000, 0, { work: 11, rest: 20 }) }); a = await c1(); ln = ln.concat(await line()); ok(`代用の根拠や「比べられる人がいません」も、語の途中で折れない（${a}、${ln.join('、')}）`, !ln.length && a.endsWith('課の達成率トップの率から算出'));
  ok('追加した表示にも禁止記号が無い', !(await pg.evaluate(BADSCAN)));
  // 年が変わった1月の画面では、取り込んだ11月と12月の実績を使う
  await set({ t22: 10 }, { t21: 'g1', t04: 'g1', t24: 'g2' }); await mv({ 10: M(9000, 1), 11: M(1000, 4), 12: M(2000, 6, { work: 20, rest: 0 }) });
  await pg.evaluate((sum) => { const X = window.MV.seedExternal, S = window.MV.app.state(), M = S.master; X.today = '2027-01-08'; X.weeks.push('2026-12-20', '2026-12-27', '2027-01-03'); M.targets['t22|2027-01'] = 10; M.mv['t22|2027-01'] = { asOf: '2027-01-07', days: [], sum }; window.MV.DataSource.useLocal(M); window.MV.app.home ? window.MV.app.home() : document.querySelector('[data-a="home"]').click(); }, M(1000, 2, { work: 5, rest: 12 })); await H.w(300); await H.go('#p/t04/info'); await H.go('#p/t22/past');
  a = (await pg.locator('.mst').first().innerText()).replace(/\s+/g, ''); ok(`1月の画面の目安は、11月と12月の実績から出る（${a}）`, a.includes('1日200件') && a.endsWith('11・12月の実績から算出'));
  await H.ctx.close();
}

/* 「次の一手」の枠とカードは無くした。アクションプランに一本化し、以前の保存データは残す */
async function noNext(b, width) {
  const mob = width < 500, H = await open(b, width, `次の一手の枠なし${width}`), { pg, ok } = H, K = 'merveille-weekly-mtg:v2', W = '2026-12-13', P = '2026-12-06'; await H.reset();
  const OLD = { [P]: { what: '以前の見本の一手', due: '2026-12-11', v: 'done' }, [W]: { what: '今週の見本の一手', due: '2026-12-18' } };
  await pg.evaluate((old) => { const D = window.MV.DataSource, S = window.MV.app.state(), M = S.master, N = {}, a = (id, kind, parent, name, ord, lead) => { N[id] = { id, kind, parent, name, ord, lead, m: {} }; }; a('h', 'hq', '', '見本本社', 0); a('d1', 'dept', 'h', '見本1課', 1); a('g1', 'group', 'd1', '見本1-1', 1, 't21'); M.org = { nodes: N, mem: { t21: 'g1', t22: 'g1', t04: 'g1', t24: 'g1' }, edu: {} }; Object.keys(old).forEach((w) => { S.wk['t22|' + w] = Object.assign({}, S.wk['t22|' + w], { nx: old[w] }); }); D.useLocal(M); addEventListener('pagehide', () => localStorage.setItem('merveille-weekly-mtg:v2', JSON.stringify(S))); }, OLD);
  await pg.reload(); await H.w(400);
  const none = async () => (await pg.locator('#nxsec, #nxline, .nx, .nxi, .nxr, .nxq').count()) === 0 && !/メンバーごとの次の一手|今週の次の一手|先週の次の一手|見本の一手/.test(await H.text());
  await H.go('#p/t21/now'); const names = await pg.locator('#teamp .tml a').evaluateAll((l) => l.map((e) => e.dataset.tid).sort().join()), cells = await pg.locator('#teamp .tml .tpl').count(), cols = mob ? '' : (await pg.locator('#teamp .otm.oth span').allInnerTexts()).join('、');
  ok(`リーダーの週報に「メンバーごとの次の一手」の枠が無く、下の表が続く${cols && `（${cols}）`}`, await none() && names === 't04,t22,t24' && cells === 3 && (mob || cols === '名前、現状 / 目標、達成率、着地見込み、今週のアクションプラン、先週の未達') && await H.noHScroll());
  const gap = await pg.evaluate(() => { const a = document.querySelector('#teamp .tgr').getBoundingClientRect(), b = [...document.querySelectorAll('#teamp .oth, #teamp .tml')].find((e) => e.offsetHeight).getBoundingClientRect(); return Math.round(b.top - a.bottom); }); ok(`合計の枠のすぐ下に表が来る（${gap}px）`, gap >= 0 && gap <= 40);
  await H.go('#p/t22/now'); ok('個人の画面に「今週の次の一手」のカードが無い', await none() && (await pg.locator('#promsec').count()) === 1);
  // アクションプランはこれまでどおり下の表に出る。以前の保存データは、記入しても消えない
  const pt = pg.locator('#promsec .pt').first(); await pt.click(); await pg.keyboard.press('Control+A'); await pg.keyboard.type('見本のアクションプラン'); await H.blur(); await H.w(800);
  const s = await pg.evaluate((k) => JSON.parse(localStorage.getItem(k)), K); ok('以前に保存した次の一手のデータは、画面に出ないだけで消えない', Object.keys(OLD).every((w) => JSON.stringify(s.wk['t22|' + w].nx) === JSON.stringify(OLD[w])));
  await H.go('#p/t21/now'); ok('個人の画面で書いたアクションプランが、週報の表に出る', (await pg.locator('#teamp .tml a[data-tid="t22"]').innerText()).includes('見本のアクションプラン') || (await pg.locator('#teamp .tml a[data-tid="t22"] .tpl').getAttribute('title')).includes('見本のアクションプラン'));
  await H.ctx.close();
}
/** 左上のロゴ：どの画面からでも、今週・先頭の人の「今週の面談」へ戻る */
async function logoHome(b, width) {
  const H = await open(b, width, `ロゴで戻る${width}`, '', { sideClosed: 1 }), { pg, ok } = H, mobile = width < 500, B = '.appbar button.brand', K = 'merveille-weekly-mtg:v2';
  const as = async (n, role) => { await pg.goto('about:blank'); await pg.goto(`${BASE}&role=${role}&name=${encodeURIComponent(n)}`); await H.w(400); };
  const st = () => pg.evaluate(() => { const on = document.querySelector('.sgrp .on'), p = document.querySelector('.plist .pp'), sel = document.querySelector('.plist .pp.on'), q = document.querySelector('#srchq') || { value: '' }; return { grp: on && on.textContent, first: p && p.dataset.tid, sel: sel && sel.dataset.tid, seen: !!sel && sel.getClientRects().length > 0, wk: document.querySelector('.wsw b').textContent, tab: (document.querySelector('.tabs a.on') || {}).textContent, q: q.value, hid: document.querySelectorAll('.plist .pp[hidden], .plist .pgx[hidden]').length, y: Math.round(scrollY), modal: document.querySelectorAll('.modal').length, more: document.querySelector('.sach').getAttribute('aria-expanded') }; });
  const data = () => pg.evaluate(() => { const { ui, seq, ...x } = window.MV.app.state(); return JSON.stringify(x); });
  const home = async (tid) => { const x = await st(), nv = await H.nav(); const good = nv === `${tid}/now` && x.grp === null && x.first === tid && x.sel === tid && (mobile || x.seen) && x.wk === '12/13(日) の週' && x.tab === '今週の面談' && x.q === '' && !x.hid && x.y === 0 && !x.modal && x.more === 'false'; if (!good) console.log('  ', nv, JSON.stringify(x)); return good; };
  await H.reset();
  const lk = await pg.locator(B).evaluate((e) => { const s = getComputedStyle(e), r = e.getBoundingClientRect(); return { cur: s.cursor, h: r.height, x: r.left, label: e.getAttribute('aria-label'), text: e.innerText.trim(), logo: !!e.querySelector('.mlogo'), bg: s.backgroundColor }; });
  ok(`左上のロゴ${mobile ? '' : 'と「週次面談」'}は1つのボタン（高さ${Math.round(lk.h)}px）`, lk.cur === 'pointer' && lk.logo && lk.text === (mobile ? '' : '週次面談') && lk.label === '週次面談のトップへ戻る' && lk.x >= 0 && (!mobile || lk.h >= 44) && await H.noHScroll());
  if (!mobile) { await pg.hover(B); await H.w(300); ok('乗せると色が変わる', (await pg.locator(B).evaluate((e) => getComputedStyle(e).backgroundColor)) !== lk.bg); await pg.mouse.move(700, 600); }
  // 管理者（自分の担当がいない）：担当ごとの一覧の先頭の人へ
  await as('担当なし', 'admin'); await H.go('#p/t24/now'); await pg.click(B); await H.w(300);
  const top = (await st()).first; let same = 0;
  ok(`管理者：自分のグループが無ければ、一覧の先頭の人（${top}）を開き、空の画面にしない`, !!top && await home(top) && (await pg.locator('#mvsec').count()) === 1);
  for (const [h, nm] of [['#invites', '招待メンバー'], ['#targets', '月間目標と目標達成基準'], ['#ended', '管理終了の一覧'], ['#p/t24/past', '月間レビュー'], ['#p/t24/trend', '推移'], ['#p/t24/info', '基本情報'], ['#p/t24/end', '管理終了'], [`#p/${top}/now`, '同じ人の今週の面談']]) {
    await H.go(h); await H.w(150);
    const away = h.includes(top) || (await H.nav()) !== `${top}/now`;
    const d0 = await data(); await pg.click(B); await H.w(250); if ((await data()) === d0) same++; ok(`${nm}から、先頭の人の「今週の面談」へ戻る`, away && await home(top));
  }
  await pg.click('.wsw [data-d="-1"]'); await H.w(200); if (!mobile) { await pg.fill('#srchq', '森'); await H.w(200); } await pg.click('.sach'); await H.w(150);
  const x0 = await st(); await pg.click(B); await H.w(250);
  ok('前の週・検索中・「その他」を開いた状態からも、今週・検索なし・閉じた状態に戻る', x0.wk === '12/6(日) の週' && x0.more === 'true' && (mobile || (x0.q === '森' && x0.hid > 0)) && await home(top));
  await H.go('#p/t24/past'); await H.click('[data-a="mbOpen"]'); await pg.click(B); await H.w(250); ok('月間レビューの週の詳細からも戻る', (await pg.locator('#mbdetail').count()) === 0 && await home(top));
  await pg.goBack(); await H.w(300); ok('ブラウザの「戻る」で、押す前の画面に戻れる', (await H.nav()) === 't24/past');
  await H.go('#targets'); await pg.focus(B); await pg.keyboard.press('Enter'); await H.w(250); const k1 = await home(top), f1 = await pg.evaluate(() => document.activeElement.matches('.brand'));
  await H.go('#invites'); await pg.focus(B); await pg.keyboard.press('Space'); await H.w(250); ok('キーボード（Enter・スペース）でも戻れ、ボタンに留まる', k1 && f1 && await home(top));
  ok('どの画面でロゴを押しても、記録は変わらない', same === 8);
  if (!mobile) { await pg.locator('.plist .pgx').first().locator(':is(.gcbtn, button.gbt)').first().click(); await H.w(200); const c = (await st()).seen; await pg.click(B); await H.w(250); ok('先頭の箱を閉じていても、開いて選んだ人が見える', !c && await home(top)); }
  // 書いている途中で押しても、書いた内容は残る
  const gap = `#anasec [data-b="wk.${top}|2026-12-13.pre.gap"]`; await pg.click(gap); await pg.keyboard.press('Control+End'); await pg.keyboard.type('途中の文'); await pg.click(B); await H.w(900);
  ok('書いている途中で押しても、書いた内容は保存される', (await pg.evaluate(([k, t]) => JSON.parse(localStorage.getItem(k)).wk[`${t}|2026-12-13`].pre.gap, [K, top])).includes('途中の文'));
  // 組織のリーダー：自分のグループの先頭の人へ
  await H.w(900); await pg.evaluate(([src, k]) => { const s = JSON.parse(localStorage.getItem(k)); new Function('s', src)(s); addEventListener('pagehide', () => localStorage.setItem(k, JSON.stringify(s))); }, [GRP, K]);
  for (const role of ['leader', 'admin']) {
    await as('河村', role); await H.go('#p/t04/past'); await pg.click(B); await H.w(300);
    ok(`${role === 'leader' ? 'リーダー' : '管理者'}：自分のグループの先頭の人へ戻り、編集できる`, await home('t23') && (await pg.locator('#rolock').count()) === 0);
  }
  // 登録が0人でも止まらない
  await H.w(900); await pg.evaluate((k) => { const s = JSON.parse(localStorage.getItem(k)); s.master.blank = true; s.master.since = '2026-12-13'; s.master.added = {}; addEventListener('pagehide', () => localStorage.setItem(k, JSON.stringify(s))); }, K); await pg.reload(); await H.w(400); await H.go('#targets'); await pg.click(B); await H.w(250);
  ok('まだ誰も登録していないときは、登録の案内に戻る', (await H.has('まだ新人が登録されていません')) && !(await H.has('undefined')));
  await H.ctx.close();
}

/* 主担当は画面から無くしたが、以前からのデータ（人ごとの主担当と、共有の候補）は壊さない */
async function noAdmin(b, width) {
  const tag = `管理者を除く${width}`, ok = okf(tag), ADM = 'sub@example.com', mobile = width < 500;
  const { ctx, pg } = await page(b, { width, user: ADM, tag });
  const put = (p, src) => p.evaluate((x) => { const f = JSON.parse(localStorage.getItem('__fakefs')), d = JSON.parse(f['appState/main'].data); (new Function('s', x))(d); f['appState/main'].data = JSON.stringify(d); localStorage.setItem('__fakefs', JSON.stringify(f)); }, src);
  const M = async (p) => JSON.parse((await fsGet(p))['appState/main'].data).master;
  const inv = { [ADM]: ['管理の人', 'admin'], 'sub2@example.com': ['別の管理者', 'admin'], 'lead@example.com': ['現場の人', 'leader'], 'same1@example.com': ['同じ名前', 'admin'], 'same2@example.com': ['同じ名前', 'leader'] };
  await pg.goto(`${ORIGIN}/index.html`); await pg.evaluate(([m, by]) => localStorage.setItem('__fakefs', JSON.stringify(Object.fromEntries(Object.entries(m).map(([e, [name, role]]) => ['invites/' + e, { email: e, name, role, invitedAt: 1, invitedBy: by }])))), [inv, ADM]);
  await pg.reload(); await pg.waitForFunction(() => 'appState/main' in JSON.parse(localStorage.getItem('__fakefs') || '{}')); await pg.waitForTimeout(700);
  // 以前の招待で、管理者の名前も選択肢に入っている共有データ
  const again = async (p, src) => { await p.goto(`${ORIGIN}/js/week-keys.js`); if (src) await put(p, src); await p.goto(`${ORIGIN}/index.html`); await p.waitForTimeout(1200); };
  const side = async (p, h = '#p/t04/now') => { await p.evaluate((x) => { location.hash = x; }, h); await p.waitForTimeout(450); };
  const fits = (p) => p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), none = async (p) => (await p.locator('select[aria-label="主担当"], [name="main"], [data-k="main"], .sgrp, .pgx[data-g^="main:"]').count()) === 0;
  const memo = async (p) => { await side(p); await p.fill('#memo textarea', '確認のメモ'); await p.locator('#memo button', { hasText: '書き込む' }).click(); await p.waitForTimeout(1200); };
  await again(pg, `s.master.opts.main = ['原', '河村', '片桐', '管理の人', '別の管理者', '現場の人', '同じ名前']; s.master.people = s.master.opts.main.slice();`);
  await side(pg); ok('左の一覧に主担当の箱は出ない', await none(pg) && await fits(pg));
  if (mobile) ok('「人を選ぶ」にも管理者の名前の見出しは出ない', !/管理の人|別の管理者|片桐/.test(await pg.locator('.psel').innerHTML()));
  if (process.env.SHOT) await pg.screenshot({ path: `${process.env.SHOT}/na_${width}.png` });
  await side(pg, '#p/t24/info'); const n1 = await none(pg); await pg.evaluate(() => document.querySelector('[data-a="addT"]').click()); await pg.waitForTimeout(200);
  ok('基本情報にも人を追加にも、主担当の欄は無い', n1 && await none(pg)); await pg.click('.modal [data-m="no"]'); await pg.waitForTimeout(150);
  // 管理者が保存すると、共有の選択肢からも外れ、リーダーの画面にも出なくなる
  await memo(pg); const m1 = await M(pg);
  ok('管理者が保存すると、使われていない「追加した管理者」の名前だけが共有の選択肢から外れ、担当者名の記録は残る', m1.opts.main.join() === '原,河村,片桐,現場の人,同じ名前' && m1.people.includes('管理の人') && m1.people.includes('別の管理者'));
  const { pg: pl } = await page(b, { ctx, width, user: 'lead@example.com', tag: `${tag}・リーダー` }); await pl.goto(`${ORIGIN}/index.html`); await pl.waitForTimeout(1200); await side(pl);
  await pl.evaluate(() => document.querySelector('[data-a="addT"]').click()); await pl.waitForTimeout(200); ok('リーダーの画面にも、主担当の箱と欄は無い', await none(pl)); await pl.close();
  // すでに管理者が主担当になっている新人
  await again(pg, `s.master.opts.main = ['原', '河村', '別の管理者', '現場の人']; s.master.edits.t24 = Object.assign({}, s.master.edits.t24, { main: '別の管理者' }); s.master.edits.t26 = Object.assign({}, s.master.edits.t26, { main: '片桐' });`); await side(pg);
  ok('だれが主担当でも、一覧には全員が出る', (await pg.locator('.plist .pp').count()) === 8 && await none(pg));
  await memo(pg); const m2 = await M(pg);
  ok('保存しても、設定済みの主担当と選択肢の名前は変わらない', m2.edits.t24.main === '別の管理者' && m2.edits.t26.main === '片桐' && m2.opts.main.includes('別の管理者'));
  // 招待と権限の変更
  await pg.evaluate(() => { location.hash = '#invites'; }); await pg.waitForTimeout(500);
  const add = async (e, n, r) => { await pg.fill('[data-iv="email"]', e); await pg.fill('[data-iv="name"]', n); await pg.selectOption('[data-iv="role"]', r); await pg.click('[data-a="invAdd"]'); await pg.waitForTimeout(1100); };
  await add('a2@example.com', '新しい管理者', 'admin'); await add('l2@example.com', '新しいリーダー', 'leader'); const o1 = (await M(pg)).opts.main;
  ok('招待したとき、リーダーだけが主担当の候補に加わる', o1.includes('新しいリーダー') && !o1.includes('新しい管理者'));
  const sw = async (e) => { await pg.locator(`.ivr[data-em="${e}"] [data-a="invRole"]`).click(); await pg.waitForTimeout(150); await pg.click('.mdl [data-m="ok"]'); await pg.waitForTimeout(1100); };
  await sw('a2@example.com'); await sw('l2@example.com'); const o2 = (await M(pg)).opts.main; await side(pg);
  ok('権限を変えると、共有の候補も合わせて変わる', o2.includes('新しい管理者') && !o2.includes('新しいリーダー') && await fits(pg));
  await ctx.close();
}

(async () => {
  const sv = await serve();
  ORIGIN = `http://127.0.0.1:${sv.address().port}`;
  BASE = `${ORIGIN}/index.html?localtest=1`;
  const b = await chromium.launch();
  await sheetTaps(b);
  // メモ欄は閉じて始まる。中身を確かめる試験では、開いた状態を覚えた端末として始める（開閉そのものは memoPane で、覚えのない端末から確かめる）
  const ctx0 = b.newContext.bind(b); b.freshContext = ctx0;
  b.newContext = async (...x) => { const c = await ctx0(...x); await c.addInitScript(() => { try { if (localStorage.getItem('mv_memo_v1') === null) localStorage.setItem('mv_memo_v1', '1'); } catch (e) { /* 空の画面 */ } }); return c; };
  await auth(b);
  await invites(b);
  for (const w of [1280, 390]) await noAdmin(b, w);
  for (const w of [1280, 390]) await roles(b, w);
  for (const w of [1280, 390, 1440, 1100, 820]) await orgTree(b, w);
  for (const w of [1280, 390]) await weekWipe(b, w);
  for (const w of [1440, 1280, 390]) await kpTips(b, w);
  for (const w of [1440, 1280, 390]) await orgView(b, w);
  for (const w of [1440, 390]) await barNames(b, w);
  await longNames(b, 1440);
  for (const w of [1440, 1280, 390]) await teamMissed(b, w);
  for (const w of [1440, 390]) await recList(b, w);
  for (const w of [1440, 1280, 390]) await memoPane(b, w);
  for (const w of [1280, 390]) await nameEdit(b, w);
  for (const w of [1280, 390]) await scope(b, w);
  for (const w of [1280, 390]) await ownFirst(b, w);
  for (const w of [1280, 390]) await logoHome(b, w);
  await pillFix(b);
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
    await noOldNums(b, w);
    await trendBack(b, w);
    await trendLabel(b, w);
    await delPeopleT(b, w);
    await tidyUi(b, w);
    await weekOver(b, w);
    await coachEtc(b, w);
    if (w < 1440) { await aiLogs(b, w); await planLine(b, w); }
    await planCard(b, w);
    await board(b, w);
    await t22(b, w);
    await t24(b, w);
    await t25(b, w);
    await t26(b, w);
    await t28(b, w);
  }
  await weekReport(b, 1440);
  await board(b, 1440);
  await sundayKeys(b);
  await sundayShared(b);
  await oneGreen(b);
  await boxLabel(b, 1440);
  await labelShared(b);
  await Promise.all([1440, 1280, 390].map((w) => unitGoal(b, w)));
  await Promise.all([1280, 390].map((w) => monthTurn(b, w)));
  await Promise.all([1280, 390].map((w) => personMonth(b, w)));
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
  for (const w of [1280, 390]) await alertPrint(b, w);
  await t30(b, 1280);
  await t30(b, 390);
  await t30(b, 1440);
  await t32login(b);
  for (const w of [1280, 390]) await t32(b, w);
  await t32csp(b);
  await delShared(b);
  await labels(b);
  await migrate(b);
  await migrateV2(b);
  await phone(b);
  for (const w of [390, 1280]) await mobUi(b, w);
  for (const w of [390, 1280]) await noNext(b, w);
  for (const w of [390, 1280]) await peerCmp(b, w);
  for (const w of [390, 1280]) await splashUi(b, w);
  for (const w of [390, 1280]) { await calPre(b, w); await calLive(b, w); }
  for (const w of [390, 1280]) await leadAna(b, w);
  await leadShared(b);
  for (const w of [390, 1280]) await leadView(b, w);
  await leadViewShared(b);
  await b.close();
  sv.close();
  console.log(`\n結果：OK ${pass} / NG ${fail}`);
  console.log(errs.length ? '画面のエラー：\n' + errs.join('\n') : '画面のエラー なし');
  process.exit(fail || errs.length ? 1 : 0);
})();
