/* アプリ内ブラウザの案内と、携帯のGoogleログインの確認（Playwright）
 * 実行：node prototypes/merveille-weekly-mtg/tests/check-inapp.js
 * ログイン画面だけを、このパソコンの中の小さなサーバーで開く。Firebase には接続しない（携帯のログインは試験用の偽物に差し替える）。 */
const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
const http = require('http');
const DIR = path.resolve(__dirname, '..');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json', '.png': 'image/png' };
const NOTE = 'アプリ内のブラウザではログインが止まることがあります。SafariまたはChromeで開き直すとスムーズです';
const IOS = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)';
const AND = 'Mozilla/5.0 (Linux; Android 14; Pixel 8';
const CASES = [
  ['iPhoneのSafari', IOS + ' Version/18.0 Mobile/15E148 Safari/604.1', false],
  ['AndroidのChrome', AND + ') AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36', false],
  ['LINE', IOS + ' Mobile/15E148 Safari Line/14.0.0', true],
  ['Slack', IOS + ' Mobile/15E148 Slack/24.1', true],
  ['iPhoneのアプリ内の画面', IOS + ' Mobile/15E148', true],
  ['Androidのアプリ内の画面', AND + '; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/120.0 Mobile Safari/537.36', true],
];
/* ---------- 携帯のGoogleログイン ----------
 * 押した操作の中でそのまま窓を開くこと、窓を開けない環境ではページを移動せずメールの欄へ案内すること。
 * window.__block に入れたエラーで窓を開けない状態を、window.__popup と __redirect で呼び出しの回数を表す。 */
const FAKE = {
  'firebase-app.js': 'export const initializeApp = () => ({});',
  'firebase-auth.js': `const ls = []; const ng = (c) => Object.assign(new Error(c), { code: 'auth/' + c });
export const getAuth = () => ({}), isSignInWithEmailLink = () => false, getRedirectResult = () => Promise.resolve(null);
export class GoogleAuthProvider { setCustomParameters(p) { window.__param = p; } }
export const onAuthStateChanged = (a, f) => { ls.push(f); if (!window.__late) setTimeout(() => f(null), 0); };
export async function sendSignInLinkToEmail(a, m) { window.__mail = m; }
export async function signInWithPopup() { window.__popup = (window.__popup || 0) + 1; if (window.__block) throw ng(window.__block); const u = { email: 'a@example.com', emailVerified: true }; ls.forEach((f) => f(u)); return { user: u }; }
export async function signInWithRedirect() { window.__redirect = (window.__redirect || 0) + 1; }
export async function signOut() {}`,
  'firebase-firestore.js': `export const getFirestore = () => ({}), doc = () => ({}); export async function getDoc() { throw Object.assign(new Error('x'), { code: 'permission-denied' }); }`,
};
async function phoneLogin(b, base) {
  let pass = 0, fail = 0;
  const ok = (n, v) => { if (v) pass++; else fail++; console.log(`${v ? 'OK' : 'NG'} [携帯ログイン] ${n}`); };
  const SAF = IOS + ' Version/18.0 Mobile/15E148 Safari/604.1', CR = ' AppleWebKit/537.36 (KHTML, like Gecko)', MAILT = '下の『メールでログイン（パスワード不要）』をお使いください';
  const IT = '右下のSafariマークから通常のSafariで開き直すか、' + MAILT, OT = 'ChromeやSafariなど通常のブラウザで開き直すか、' + MAILT;
  const boot = async (o, before) => {
    const pc = !!o.w && !o.touch, ctx = await b.newContext({ locale: 'ja-JP', viewport: { width: o.w || 390, height: 844 }, ...(pc ? {} : { hasTouch: true, isMobile: !o.w }), ...(o.ua ? { userAgent: o.ua } : {}) });
    await ctx.route((u) => u.hostname !== '127.0.0.1', (rt) => { const f = FAKE[rt.request().url().split('/').pop()]; return f ? rt.fulfill({ status: 200, headers: { 'content-type': 'text/javascript', 'access-control-allow-origin': '*' }, body: f }) : rt.abort(); });
    if (before) await before(ctx);
    const pg = await ctx.newPage(); pg.on('pageerror', (e) => ok('画面のエラー：' + e.message, false));
    await pg.goto(`${base}/index.html`); return { ctx, pg };
  };
  const ready = (pg, timeout = 5000) => pg.waitForFunction(() => { const x = document.getElementById('login'); return x && !x.disabled; }, null, { timeout });
  const calls = (pg) => pg.evaluate(() => [window.__popup || 0, window.__redirect || 0].join());
  const press = (pg, id) => pg.evaluate((x) => { document.getElementById(x).click(); return window.__popup || 0; }, id);
  const bt = (pg) => pg.evaluate(() => ['login', 'pick'].map((x) => document.getElementById(x)).map((e) => [e.disabled, e.textContent].join()).join('|'));
  const WAIT = 'true,準備しています|true,別のGoogleアカウントを選ぶ', DONE = 'false,Googleアカウントでログイン|false,別のGoogleアカウントを選ぶ';
  {
    let go; const gate = new Promise((r) => { go = r; });
    const { ctx, pg } = await boot({ ua: SAF }, (c) => c.route(/firebase-auth\.js/, async (rt) => { await gate; await rt.fallback(); }));
    await pg.waitForTimeout(300);
    const b0 = await bt(pg), n0 = await press(pg, 'login'), m0 = await pg.locator('#mail').isEnabled(); go(); await ready(pg);
    ok('準備が終わるまでは「準備しています」と出て押せず、終わると押せるようになる', b0 === WAIT && n0 === 0 && (await bt(pg)) === DONE);
    ok('準備を待っている間も、メールの欄は使える', m0);
    ok('ボタンを押した操作の中で、間を置かずにログインの窓を開く（signInWithPopup を同期で呼ぶ）', (await press(pg, 'login')) === 1);
    await pg.waitForTimeout(300); ok('そのまま招待の確認へ進み、ページを移動するログインは使わない', (await pg.innerText('body')).includes('このアカウントは招待されていません') && (await calls(pg)) === '1,0');
    await ctx.close();
  }
  {
    const { ctx, pg } = await boot({ ua: SAF }, (c) => c.addInitScript(() => { window.__late = 1; })); await pg.waitForTimeout(600); const b0 = await bt(pg); await ready(pg, 8000);
    ok('ログイン状態の知らせが届かなくても、少し待つと押せるようになる', b0 === WAIT && (await bt(pg)) === DONE); await ctx.close();
  }
  {
    const { ctx, pg } = await boot({ ua: SAF }); await ready(pg);
    ok('「別のGoogleアカウントを選ぶ」も、その場で窓を開いて選ぶ画面を出す', (await press(pg, 'pick')) === 1 && (await pg.evaluate(() => window.__param.prompt)) === 'select_account'); await ctx.close();
    const x = await boot({ ua: SAF }); await ready(x.pg); await x.pg.evaluate(() => { window.__block = 'popup-closed-by-user'; }); await x.pg.click('#login'); await x.pg.waitForTimeout(150);
    ok('窓を閉じただけのときは、中止の知らせだけで案内は出さない', (await x.pg.innerText('#amsg')).includes('ログインを中止しました') && !(await x.pg.locator('#aguide').isVisible()) && (await calls(x.pg)) === '1,0'); await x.ctx.close();
  }
  const noStore = (c) => c.addInitScript(() => { const f = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (this === window.sessionStorage) throw new Error('denied'); return f.call(this, k, v); }; });
  for (const [nm, o, text, code, before] of [
    ['iPhoneのSafariの画面（アプリ内から開いたものを含む）', { ua: SAF }, IT],
    ['iPhoneのSafari（保存が使えないと返ったとき）', { ua: SAF }, IT, 'web-storage-unsupported'],
    ['iPhoneのアプリ内の画面（窓に対応していないと返ったとき）', { ua: IOS + ' Mobile/15E148' }, IT, 'operation-not-supported-in-this-environment'],
    ['iPad（Macと名乗るSafari）', { ua: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15', w: 820, touch: true }, IT, '', (c) => c.addInitScript(() => Object.defineProperty(navigator, 'maxTouchPoints', { get: () => 5 }))],
    ['Androidのアプリ内の画面', { ua: AND + '; wv)' + CR + ' Version/4.0 Chrome/120.0 Mobile Safari/537.36' }, OT],
    ['PCで sessionStorage が使えないとき', { w: 1280 }, OT, '', noStore],
    ['AndroidのChrome', { ua: AND + ')' + CR + ' Chrome/120.0 Mobile Safari/537.36' }, ''],
    ['PC', { w: 1280 }, ''],
  ]) {
    const { ctx, pg } = await boot(o, before); await ready(pg);
    const hid = !(await pg.locator('#aguide').isVisible()); await pg.evaluate((c) => { window.__block = c; }, code || 'popup-blocked');
    await pg.click('#login'); await pg.waitForTimeout(200); const n = await calls(pg);
    if (!text) { ok(`${nm}：窓がふさがれたら、これまでどおりページを移動するログインに切り替える`, n === '1,1' && !(await pg.locator('#aguide').isVisible())); await ctx.close(); continue; }
    const s = await pg.evaluate(() => { const g = document.getElementById('aguide'), r = g.getBoundingClientRect(), f = document.getElementById('mailf').getBoundingClientRect(); return { t: g.textContent, up: r.bottom <= f.top, in: r.width > 0 && r.top >= 0 && r.bottom <= innerHeight, focus: document.activeElement.id, msg: document.getElementById('amsg').textContent, fit: document.documentElement.scrollWidth <= innerWidth }; });
    ok(`${nm}：ページを移動せず、日本語の案内を出してメールの欄へ進める`, hid && n === '1,0' && s.t === text && s.up && s.in && s.focus === 'mail' && s.msg === '' && s.fit);
    if (process.env.SHOT && nm.startsWith('iPhoneのSafariの画面')) await pg.screenshot({ path: `${process.env.SHOT}/ph_390.png` });
    await pg.fill('#mail', 'a@example.com'); await pg.click('#mailf button'); await pg.waitForTimeout(150);
    const mail = (await pg.innerText('#amsg')).includes('ログイン用のメールを送りました') && (await pg.evaluate(() => window.__mail)) === 'a@example.com';
    await pg.evaluate(() => { window.__block = 'popup-closed-by-user'; }); await pg.click('#login'); await pg.waitForTimeout(150);
    ok(`${nm}：そのままメールを受け取れ、もう一度押すと案内は消える`, mail && !(await pg.locator('#aguide').isVisible())); await ctx.close();
  }
  ok('接続先（authDomain）は変えていない', fs.readFileSync(path.join(DIR, 'firebase-config.js'), 'utf8').includes("authDomain: 'merveille-weekly-mtg.firebaseapp.com'"));
  return [pass, fail];
}

(async () => {
  const sv = http.createServer((req, res) => {
    const f = path.resolve(DIR, decodeURIComponent(req.url.split('?')[0]).replace(/^\/+/, '') || 'index.html');
    if (!f.startsWith(DIR) || !fs.existsSync(f) || !fs.statSync(f).isFile()) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream' });
    res.end(fs.readFileSync(f));
  });
  await new Promise((ok) => sv.listen(0, '127.0.0.1', ok));
  const b = await chromium.launch();
  let pass = 0, fail = 0;
  for (const [name, userAgent, want] of CASES) {
    const ctx = await b.newContext({ locale: 'ja-JP', userAgent, viewport: { width: 390, height: 844 } });
    await ctx.route((u) => u.hostname !== '127.0.0.1', (rt) => rt.abort());
    const pg = await ctx.newPage();
    await pg.goto(`http://127.0.0.1:${sv.address().port}/index.html`);
    await pg.waitForTimeout(250);
    const good = (await pg.innerText('body')).includes(NOTE) === want && (await pg.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    if (good) pass++; else fail++;
    console.log(`${good ? 'OK' : 'NG'} [アプリ内ブラウザ] ${name}：案内を${want ? '出す' : '出さない'}、横スクロールなし`);
    await ctx.close();
  }
  const [p, f] = await phoneLogin(b, `http://127.0.0.1:${sv.address().port}`); pass += p; fail += f;
  await b.close(); sv.close();
  console.log(`\n結果：OK ${pass} / NG ${fail}`);
  process.exit(fail ? 1 : 0);
})();
