/* アプリ内ブラウザの案内の確認（Playwright）
 * 実行：node prototypes/merveille-weekly-mtg/tests/check-inapp.js
 * ログイン画面だけを、このパソコンの中の小さなサーバーで開く。Firebase には接続しない。 */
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
  await b.close(); sv.close();
  console.log(`\n結果：OK ${pass} / NG ${fail}`);
  process.exit(fail ? 1 : 0);
})();
