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
 * 携帯・タブレットは窓を使わずページを移動し、PCは押した操作の中でそのまま窓を開くこと。戻ってきたあとに入れなくても、日本語で案内すること。
 * window.__block に入れたエラーで窓を開けない状態を、window.__popup と __redirect で呼び出しの回数を表す。
 * window.__back は、Googleの画面から戻ったときの結果（user は成功、hang は返事なし、ほかはエラー）を表す。 */
const FAKE = {
  'firebase-app.js': 'export const initializeApp = () => ({});',
  'firebase-auth.js': `const ls = []; const ng = (c) => Object.assign(new Error(c), { code: 'auth/' + c });
export const getAuth = () => ({}), isSignInWithEmailLink = () => false, getRedirectResult = () => { const b = window.__back; return !b ? Promise.resolve(null) : b === 'user' ? Promise.resolve({ user: U }) : b === 'hang' ? new Promise(() => {}) : Promise.reject(ng(b)); };
const U = { email: 'a@example.com', emailVerified: true };
export class GoogleAuthProvider { setCustomParameters(p) { window.__param = p; } }
export const onAuthStateChanged = (a, f) => { ls.push(f); if (!window.__late) setTimeout(() => f(window.__back === 'user' ? U : null), 0); };
export async function sendSignInLinkToEmail(a, m) { window.__mail = m; }
export async function signInWithPopup() { window.__popup = (window.__popup || 0) + 1; if (window.__block) throw ng(window.__block); ls.forEach((f) => f(U)); return { user: U }; }
export async function signInWithRedirect() { window.__redirect = (window.__redirect || 0) + 1; if (window.__rng) throw ng(window.__rng); return new Promise(() => {}); }
export async function signOut() { window.__back = ''; ls.forEach((f) => f(null)); }`,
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
  const press = (pg, id) => pg.evaluate((x) => { document.getElementById(x).click(); return [window.__popup || 0, window.__redirect || 0].join(); }, id);
  const bt = (pg) => pg.evaluate(() => ['login', 'pick'].map((x) => document.getElementById(x)).map((e) => [e.disabled, e.textContent].join()).join('|'));
  const WAIT = 'true,準備しています|true,別のGoogleアカウントを選ぶ', DONE = 'false,Googleアカウントでログイン|false,別のGoogleアカウントを選ぶ';
  {
    let go; const gate = new Promise((r) => { go = r; });
    const { ctx, pg } = await boot({ w: 1280 }, (c) => c.route(/firebase-auth\.js/, async (rt) => { await gate; await rt.fallback(); }));
    await pg.waitForTimeout(300);
    const b0 = await bt(pg), n0 = await press(pg, 'login'), m0 = await pg.locator('#mail').isEnabled(); go(); await ready(pg);
    ok('準備が終わるまでは「準備しています」と出て押せず、終わると押せるようになる', b0 === WAIT && n0 === '0,0' && (await bt(pg)) === DONE);
    ok('準備を待っている間も、メールの欄は使える', m0);
    ok('PC：ボタンを押した操作の中で、間を置かずにログインの窓を開く（signInWithPopup を同期で呼ぶ）', (await press(pg, 'login')) === '1,0');
    await pg.waitForTimeout(300); ok('そのまま招待の確認へ進み、ページを移動するログインは使わない', (await pg.innerText('body')).includes('このアカウントは招待されていません') && (await calls(pg)) === '1,0');
    await ctx.close();
  }
  {
    const { ctx, pg } = await boot({ ua: SAF }, (c) => c.addInitScript(() => { window.__late = 1; })); await pg.waitForTimeout(600); const b0 = await bt(pg); await ready(pg, 8000);
    ok('ログイン状態の知らせが届かなくても、少し待つと押せるようになる', b0 === WAIT && (await bt(pg)) === DONE); await ctx.close();
  }
  {
    const { ctx, pg } = await boot({ w: 1280 }); await ready(pg);
    ok('PC：「別のGoogleアカウントを選ぶ」も、その場で窓を開いて選ぶ画面を出す', (await press(pg, 'pick')) === '1,0' && (await pg.evaluate(() => window.__param.prompt)) === 'select_account'); await ctx.close();
    const x = await boot({ w: 1280 }); await ready(x.pg); await x.pg.evaluate(() => { window.__block = 'popup-closed-by-user'; }); await x.pg.click('#login'); await x.pg.waitForTimeout(150);
    ok('PC：窓を閉じただけのときは、中止の知らせだけで案内は出さない', (await x.pg.innerText('#amsg')).includes('ログインを中止しました') && !(await x.pg.locator('#aguide').isVisible()) && (await calls(x.pg)) === '1,0'); await x.ctx.close();
    const y = await boot({ w: 1280 }); await ready(y.pg); await y.pg.evaluate(() => { window.__block = 'popup-blocked'; }); await y.pg.click('#login'); await y.pg.waitForTimeout(150);
    ok('PC：窓がふさがれたら、これまでどおりページを移動するログインに切り替える', (await calls(y.pg)) === '1,1'); await y.ctx.close();
  }
  const GO = 'merveille-weekly-mtg:go', IPAD = (c) => c.addInitScript(() => Object.defineProperty(navigator, 'maxTouchPoints', { get: () => 5 }));
  const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';
  const noStore = (c) => c.addInitScript(() => { const f = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (this === window.sessionStorage) throw new Error('denied'); return f.call(this, k, v); }; });
  // 携帯・タブレット：窓を使わず、ページを移動する
  for (const [nm, o, before] of [
    ['iPhoneのSafariの画面（アプリ内から開いたものを含む）', { ua: SAF }],
    ['iPhoneのアプリ内の画面', { ua: IOS + ' Mobile/15E148' }],
    ['iPad（iPadと名乗る）', { ua: SAF.replace('iPhone; CPU iPhone OS', 'iPad; CPU OS'), w: 820, touch: true }],
    ['iPad（Macと名乗るSafari）', { ua: MAC, w: 820, touch: true }, IPAD],
    ['AndroidのChrome', { ua: AND + ')' + CR + ' Chrome/120.0 Mobile Safari/537.36' }],
    ['Androidのタブレット', { ua: AND + ')' + CR + ' Chrome/120.0 Safari/537.36', w: 820, touch: true }],
  ]) {
    const { ctx, pg } = await boot(o, before); await ready(pg);
    const n = await press(pg, 'login'), s = await pg.evaluate((k) => [document.getElementById('login').disabled, document.getElementById('login').textContent, sessionStorage.getItem(k)].join(), GO);
    ok(`${nm}：窓を使わず、押した操作の中でページを移動するログインを呼ぶ`, n === '0,1' && s === 'true,Googleの画面へ移動しています,1'); await ctx.close();
  }
  { const { ctx, pg } = await boot({ ua: MAC, w: 1280 }); await ready(pg); ok('指で触れる画面のないMacはPCとして扱い、窓を開く', (await press(pg, 'login')) === '1,0'); await ctx.close(); }
  {
    const { ctx, pg } = await boot({ ua: SAF }); await ready(pg); await press(pg, 'pick');
    ok('携帯：「別のGoogleアカウントを選ぶ」もページを移動し、選ぶ画面を出す', (await calls(pg)) === '0,1' && (await pg.evaluate(() => window.__param.prompt)) === 'select_account');
    await pg.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
    ok('携帯：「戻る」で元の画面に戻ると、もう一度押せる', (await bt(pg)) === DONE && (await pg.evaluate((k) => sessionStorage.getItem(k), GO)) === null); await ctx.close();
  }
  { const { ctx, pg } = await boot({ ua: SAF }); await ready(pg); await press(pg, 'login'); const b0 = await bt(pg); await ready(pg, 12000); ok('携帯：移動が途中で止まっても、少し待つともう一度押せる', b0.startsWith('true,Googleの画面へ') && (await bt(pg)) === DONE); await ctx.close(); }
  const guide = async (pg) => { const s = await pg.evaluate(() => { const g = document.getElementById('aguide'), r = g.getBoundingClientRect(), f = document.getElementById('mailf').getBoundingClientRect(); return { t: g.textContent, up: r.bottom <= f.top, in: r.width > 0 && r.top >= 0 && r.bottom <= innerHeight, focus: document.activeElement.id, msg: document.getElementById('amsg').textContent, fit: document.documentElement.scrollWidth <= innerWidth }; }); return { ...s, good: s.up && s.in && s.focus === 'mail' && s.fit }; };
  // ログインを始められないとき
  for (const [nm, o, text, set] of [['iPhone', { ua: SAF }, IT], ['PC', { w: 1280 }, OT]]) {
    const { ctx, pg } = await boot(o, noStore); await ready(pg); await pg.evaluate(() => { window.__block = 'popup-blocked'; }); await pg.click('#login'); await pg.waitForTimeout(150); const g = await guide(pg);
    ok(`${nm}：sessionStorage が使えないときは移動せず、日本語の案内を出してメールの欄へ進める`, (await calls(pg)) === (nm === 'PC' ? '1,0' : '0,0') && g.t === text && g.good);
    await pg.fill('#mail', 'a@example.com'); await pg.click('#mailf button'); await pg.waitForTimeout(150);
    ok(`${nm}：案内のあと、そのままメールを受け取れる`, (await pg.innerText('#amsg')).includes('ログイン用のメールを送りました') && (await pg.evaluate(() => window.__mail)) === 'a@example.com'); await ctx.close();
  }
  { const { ctx, pg } = await boot({ ua: SAF }); await ready(pg); await pg.evaluate(() => { window.__rng = 'network-request-failed'; }); await pg.click('#login'); await pg.waitForTimeout(150); const g = await guide(pg); ok('携帯：移動できなかったときは理由と案内を出し、もう一度押せる', g.msg.includes('通信できませんでした') && g.t === IT && g.good && (await bt(pg)) === DONE && (await pg.evaluate((k) => sessionStorage.getItem(k), GO)) === null); await ctx.close(); }
  // Googleの画面から戻ってきたとき
  const back = (v, late) => (c) => c.addInitScript(([k, x, l]) => { if (!sessionStorage.getItem('__once')) { sessionStorage.setItem('__once', '1'); sessionStorage.setItem(k, '1'); window.__back = x; if (l) window.__late = 1; } }, [GO, v, late]);
  {
    let go; const gate = new Promise((r) => { go = r; });
    const { ctx, pg } = await boot({ ua: SAF }, async (c) => { await back('user')(c); await c.route(/firebase-auth\.js/, async (rt) => { await gate; await rt.fallback(); }); });
    await pg.waitForTimeout(200); const w = await pg.innerText('body'); go(); await pg.waitForTimeout(400);
    ok('戻ってきた直後は「ログインを確認しています」と出し、そのまま招待の確認へ進む', w.includes('ログインを確認しています') && (await pg.innerText('body')).includes('このアカウントは招待されていません'));
    await pg.click('#relogin'); await pg.waitForTimeout(200); ok('入り直すを押すと、ログイン画面に戻る', !!(await pg.$('#login')) && (await bt(pg)) === DONE && (await pg.innerText('#amsg')) === ''); await ctx.close();
  }
  for (const [nm, v, msg, g0] of [
    ['エラーのとき', 'internal-error', 'ログインできませんでした', true], ['通信が切れたとき', 'network-request-failed', '通信できませんでした', true], ['受け渡しの控えが無いとき', '', 'ログインが完了しませんでした', true],
    ['保存が使えないとき', 'web-storage-unsupported', 'ログインできませんでした', true], ['許可していないドメインのとき', 'unauthorized-domain', 'このURLではログインできません', true], ['本人がやめたとき', 'user-cancelled', 'ログインを中止しました', false],
  ]) {
    const { ctx, pg } = await boot({ ua: SAF }, back(v)); await ready(pg); await pg.waitForTimeout(250); const g = await guide(pg);
    ok(`戻ってきたが入れなかった（${nm}）：白い画面にならず、日本語の理由${g0 ? 'とメールの案内' : ''}が残る`, g.msg.includes(msg) && (g0 ? g.t === IT && g.good : !(await pg.locator('#aguide').isVisible())) && (await bt(pg)) === DONE);
    if (process.env.SHOT && v === '') await pg.screenshot({ path: `${process.env.SHOT}/back_390.png` });
    if (v === '') { await pg.reload(); await ready(pg); ok('読み込み直すと、理由は消えて普通のログイン画面になる', (await pg.innerText('#amsg')) === ''); }
    await ctx.close();
  }
  await Promise.all([['返事が来ないとき', back('hang', 1), 'ログインが完了しませんでした'], ['部品の読み込みが終わらないとき', async (c) => { await back('')(c); await c.route(/firebase-auth\.js/, () => {}); }, 'ログインの準備ができませんでした']].map(async ([nm, before, msg]) => {
    const { ctx, pg } = await boot({ ua: SAF }, before); await ready(pg, 20000);
    ok(`戻ってきたあと${nm}も、待たせ続けずログイン画面と理由を出す`, (await pg.innerText('#amsg')).includes(msg)); await ctx.close();
  }));
  // 接続先
  const conf = (host) => { const w = {}; new Function('window', ...(host ? ['location'] : []), fs.readFileSync(path.join(DIR, 'firebase-config.js'), 'utf8'))(w, { hostname: host }); return w.MV.firebaseConfig.authDomain; };
  const FB = 'merveille-weekly-mtg.firebaseapp.com', RD = 'merveille-weekly-mtg.onrender.com';
  ok('接続先（authDomain）は、公開URLのときだけ同じドメイン。ほかは firebaseapp.com のまま', conf(RD) === RD && ['127.0.0.1', 'localhost', FB, 'x.' + RD, RD + '.example.com', ''].every((h) => conf(h) === FB));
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
