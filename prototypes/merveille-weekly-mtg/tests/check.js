/* 試作版の確認スクリプト（Playwright）
 * 実行：node prototypes/merveille-weekly-mtg/tests/check.js
 * 1人ずつの箱（v4）の確認。PC幅1280とスマホ幅390の両方で動かす。
 *  1) 人物リストと前の人へ／次の人へ、面談の進み具合、6つのタブが同じ箱の中で切り替わる
 *  2) 先週の約束と結果がアイコンと言葉で出る、その場で結果を選べる、約束の文が省略されない
 *  3) 持ち越しの自動化、期限超過ラベルの数、確定（未入力があると確定できない）
 *  4) 通常の人の箱：数字が先、月間累計の表示、約束を開いて書ける、結果が未入力でも確定できる
 *  5) 前週の約束があるのに「なし」と出ない、「施策」の言葉が出ない
 *  6) 自動判定、個人の基準値、全員の基準値、手動区分の優先、値が無いときの扱い
 *  7) コメント（タブで書いたものが今週の面談の右に出る）
 *  8) 管理終了と取り消し、管理終了の一覧から開いて管理に戻す
 *  9) 以前の保存形式（v1）からの移行で、約束・結果・コメント・管理終了を失わない
 * 10) スマホ：本人の入力と提出、縦の長さ、押しやすさ、横スクロールなし、管理者のスマホ表示
 * 11) 画面に「＋」ボタン、禁止記号、絵文字、時間表記、件数の小数がない
 * 13) 先週の振り返り（実行状況と効果検証、検証待ちの残り）、原の事前記入と片桐の指摘、完了条件と効果の確認日、原の振り返りと約束に入れる、過去の週で見返す、以前のv2保存内容
 * 12) 件数は整数（入力・自動計算・表示）、日付は 2026/10/20 の形、過去の週は「翌週へ持ち越し」、提出の知らせが約束に重ならない、スマホのタブが1行
 * データはすべて架空。ブラウザごとに別の保存領域で動かします。 */
const { chromium } = require('playwright');
const path = require('path');
const BASE = 'file://' + path.resolve(__dirname, '..', 'index.html');
let pass = 0, fail = 0;
const errs = [];

async function open(b, width, tag, hash = '') {
  const mobile = width < 500;
  const ctx = await b.newContext({ locale: 'ja-JP', viewport: { width, height: mobile ? 844 : 900 }, ...(mobile ? { isMobile: true, hasTouch: true } : {}) });
  const pg = await ctx.newPage();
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
    else await H.click('.pp', name);
  };
  H.boxName = async () => (await pg.locator('.bh h1').innerText()).split('\n')[0].replace(/(重点|要注意|通常|管理終了)$/, '').trim();
  H.noHScroll = async () => pg.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
  H.typeCe = async (loc, txt) => { await loc.click(); await pg.keyboard.press('End'); await pg.keyboard.type(txt); await H.w(); };
  H.blur = async () => { await pg.evaluate(() => document.activeElement && document.activeElement.blur()); await H.w(); };
  H.reset = async () => { await pg.evaluate(() => { localStorage.clear(); location.hash = ''; }); await pg.reload(); await H.w(250); };
  return H;
}

/* ---------- 1) 骨格：人物リスト、前後の人、進み具合、6つのタブ ---------- */
async function skeleton(b, width) {
  const H = await open(b, width, `骨格${width}`);
  const { pg, ok, has } = H;
  await H.reset();
  const mobile = width < 500;
  ok('最初の人は重点の藤井', (await H.boxName()) === '藤井 蓮');
  if (!mobile) {
    ok('面談する人 4名・通常 4名', (await pg.locator('.plist h6').nth(0).innerText()).includes('4名') && (await pg.locator('.plist h6').nth(1).innerText()).includes('4名'));
    const dots = await pg.locator('.plist .pp').evaluateAll((as) => as.map((a) => a.querySelector('.dot').className.split(' ')[1]));
    ok('色点の並び（重点・要注意3・通常4）', dots.join(',') === 'focus,watch,watch,watch,normal,normal,normal,normal');
    const gaps = await pg.locator('.plist .pp .gp').allInnerTexts();
    ok('目標との差は整数（-4 -4 -2 -2 ±0 ±0 +1 +3）', gaps.join(' ') === '-4 -4 -2 -2 ±0 ±0 +1 +3');
    ok('差の色（マイナスは赤、0以上は緑）', (await pg.locator('.pp .gp.neg').count()) === 4 && (await pg.locator('.pp .gp.pos').count()) === 4);
  } else {
    ok('スマホでは人を選ぶ切り替えを出す', await pg.locator('.psel select').isVisible());
    ok('人を選ぶ切り替えにも整数の差（土屋 -4）', (await pg.locator('.psel option', { hasText: '土屋' }).innerText()).includes('-4') && !(await pg.locator('.psel select').innerText()).match(/\d\.\d/));
    const tb = await pg.evaluate(() => { const a = [...document.querySelectorAll('.tabs a')].map((e) => e.getBoundingClientRect()); const t = document.querySelector('.tabs'); return { one: a.every((r) => Math.abs(r.top - a[0].top) < 1 && r.height < 50), nowrap: [...document.querySelectorAll('.tabs a')].every((e) => e.getBoundingClientRect().height < 50), side: document.querySelector('.side').getBoundingClientRect().height }; });
    ok('管理者のスマホ：6つのタブが1行（「管理終了」が折り返さない）', tb.one && tb.nowrap);
    ok(`管理者のスマホ：上部がコンパクト（人を選ぶ・週・ボタンの高さ ${Math.round(tb.side)}px）`, tb.side <= 160);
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
  const labels = ['今週の面談', '過去の週', '推移', 'コメント', '基本情報', '管理終了'];
  ok('箱のタブは6つ', (await pg.locator('.tabs a').allInnerTexts()).join(',') === labels.join(','));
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
  ok('推移：折れ線・棒・約束の達成', (await pg.locator('svg.lc .pt').count()) === 8 && (await pg.locator('svg.bc .bar').count()) === 8 && (await has('約束の達成')) && (await has('基準 0.50')));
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
  ok('先週の振り返り 12/7の週・3件', (await rows.count()) === 3 && (await pg.locator('#lastsec .sh').innerText()).includes('12/7の週'));
  const icons = await rows.evaluateAll((rs) => rs.map((r) => r.querySelector('svg.ri').classList[1]));
  const words = await rows.locator('.rw').allInnerTexts();
  ok('実行状況はアイコンと言葉の両方（実行済・一部実行・未着手）', icons.join(',') === 'done,partial,no' && words.join(',') === '実行済,一部実行,未着手');
  ok('件数 実行済1 一部実行1 未着手1', (await pg.locator('#lastsec .cnt').innerText()).includes('実行済 1　一部実行 1　未着手 1'));
  ok('持ち越しには「今週に持ち越し」', (await rows.nth(1).innerText()).includes('今週に持ち越し') && (await rows.nth(2).innerText()).includes('今週に持ち越し'));
  ok('今週の約束：持ち越し2件を自動で入れている', (await has('持ち越し 2件を自動で入れています')) && (await pg.locator('#promsec .pr .tag', { hasText: '持ち越し' }).count()) === 2);
  ok('今週の課題（大きな一文）', (await pg.locator('.issue .it').innerText()) === '断られた後の切り返しで止まる');
  ok('今週の約束の見出し 何を・誰が・いつまで', width < 500 || (await pg.locator('#promsec .ph').innerText()).replace(/\s+/g, '') === '何を（合意事項）誰がいつまで');
  ok('期限超過のラベルは出ない（結果が入っている）', (await pg.locator('.od').count()) === 0);
  ok('前週の約束があるのに「なし」と出ない。約束の呼び方は「約束」のまま', !(await has('前週の約束はありません')) && !(await pg.locator('#lastsec .sh, #promsec .sh').allInnerTexts()).join('').includes('施策') && !(await has('初回')));
  ok('右（下）にこの週のコメントが古い順', (await pg.locator('.cm .ci .cn b').allInnerTexts()).join(',') === '土屋 莉子,原,片桐');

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
  await H.click('#lastsec .rlist .rr >> nth=0 >> .rseg button', '一部実行');
  const r0 = pg.locator('#lastsec .rlist .rr').nth(0);
  ok('選んだあともアイコンと言葉で結果が分かる', (await r0.locator('svg.ri.partial').count()) === 1 && (await r0.locator('.rw').innerText()) === '一部実行');
  ok('一部にすると今週の約束に持ち越しが自動で入る', (await pg.locator('#promsec .pr', { hasText: '1日10件の訪問を3日続ける' }).locator('.tag').count()) === 1 && (await has('持ち越し 1件を自動で入れています')) && (await r0.innerText()).includes('今週に持ち越し'));
  await H.typeCe(r0.locator('.note'), '3日中2日');
  await H.click('#lastsec .rlist .rr >> nth=0 >> .rw');
  await H.click('#lastsec .rlist .rr >> nth=0 >> .rseg button', '実行済');
  ok('実行済に変えると手を入れていない持ち越しは外れる', (await pg.locator('#promsec .pr', { hasText: '1日10件の訪問を3日続ける' }).count()) === 0 && (await pg.locator('#lastsec .rlist .rr').nth(0).locator('svg.ri.done').count()) === 1);
  ok('事実の一言は残る', (await pg.locator('#lastsec .rlist .rr').nth(0).innerText()).includes('3日中2日'));
  ok('期限超過の件数が減る', (await pg.locator('.od').innerText()) === '期限を過ぎて未入力 1件');
  await H.click('.foot .lnk', '確定');
  const foc = await pg.evaluate(() => { const a = document.activeElement; return !!(a && a.closest('#seg_' + (document.querySelectorAll('#lastsec .rlist .rr')[1].dataset.pid))); });
  ok('未入力があると確定できず、未入力の結果へ移る', foc && (await pg.locator('#toast', { hasText: '1件未入力' }).count()) === 1 && (await pg.locator('.okd').count()) === 0);
  await H.click('#lastsec .rlist .rr >> nth=1 >> .rseg button', '未着手');
  ok('未着手でも持ち越しが入る', (await pg.locator('#promsec .pr', { hasText: '片桐と月間目標の立て方を確認する' }).locator('.tag').count()) === 1);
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
  ok('約束と課題は任意・折りたたみ4つ（分析と原の振り返りも任意）', (await has('任意')) && (await pg.locator('details.acc').count()) === 4 && (await pg.locator('details.acc[open]').count()) === 0);
  ok('前週の約束がない人は「約束はありません」', (await pg.locator('details.acc').nth(0).locator('summary').innerText()).includes('約束はありません'));
  await H.click('details.acc >> nth=0 >> summary');
  ok('開くと「前週の約束はありません。」', await has('前週の約束はありません。'));
  await H.click('details.acc >> nth=2 >> summary');
  await H.click('details.acc >> nth=2 >> .emptyrow');
  await pg.keyboard.type('来月の目標を本人と話して決める'); await H.blur();
  await pg.reload(); await H.w(250);
  ok('通常の人でも約束を開いて書ける（保存される）', (await pg.locator('details.acc').nth(2).locator('summary').innerText()).includes('1件') && (await pg.locator('details.acc').nth(2).getAttribute('open')) !== null);
  await H.person('佐伯 陽');
  ok('通常の人でも先週の約束が見られる', (await pg.locator('details.acc').nth(0).locator('summary').innerText()).includes('1件'));
  await H.click('details.acc >> nth=0 >> summary');
  ok('開くと約束と結果（アイコンと言葉）', (await pg.locator('details.acc').nth(0).locator('svg.ri.done').count()) === 1 && (await pg.locator('details.acc').nth(0).innerText()).includes('紹介の依頼を週3回切り出す'));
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
  if (width >= 500) ok('人物リストで面談する人に移る（5名）', (await pg.locator('.plist h6').nth(0).innerText()).includes('5名'));
  ok('変更の記録に残る', (await pg.locator('.log').innerText()).includes('この人だけの基準値を0.7に変更'));
  const per2 = pg.locator('[data-b="master.pstd.per.t24"]');
  await per2.fill(''); await per2.press('Enter'); await H.w(250);
  ok('空欄にすると共通の基準値に戻り通常', (await pg.locator('.bh .bd.normal').count()) === 1);
  // 件数は整数だけ
  const tgI = pg.locator('[data-b="master.targets.t24|2026-12"]');
  ok('月間目標の入力は step=1', (await tgI.getAttribute('step')) === '1');
  await tgI.fill('10.5'); await tgI.press('Enter'); await H.w(250);
  ok('小数の月間目標は入れられない（通知が出て値は変わらない）', (await pg.locator('#toast', { hasText: '件数は整数' }).count()) === 1 && (await pg.evaluate(() => JSON.parse(localStorage.getItem('merveille-weekly-mtg:v2')).master.targets['t24|2026-12'])) === 11);
  await H.tab('今週の面談'); await H.tab('基本情報');
  // 日付は 2026/10/20 の形
  const dts = await pg.locator('.info input.dt').evaluateAll((es) => es.map((e) => e.value));
  ok('入社日・稼働開始日は 2026/10/20 の形', dts.length >= 2 && dts.every((v) => /^2026\/\d{2}\/\d{2}$/.test(v)));
  const sd = pg.locator('.info input.dt').nth(1);
  await sd.fill('2026/13/40'); await sd.press('Enter'); await H.w(250);
  ok('ありえない日付は入れられない', (await pg.locator('#toast', { hasText: '2026/10/20 の形' }).count()) === 1);
  await H.tab('今週の面談'); await H.tab('基本情報');
  const sd2 = pg.locator('.info input.dt').nth(1);
  await sd2.fill('2026-11-2'); await sd2.press('Enter'); await H.w(250);
  ok('2026-11-2 と入れても 2026/11/02 で保存・表示', (await pg.locator('.info input.dt').nth(1).inputValue()) === '2026/11/02');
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
  ok('手動で通常にすると軽い箱になる', (await pg.locator('details.acc').count()) === 4 && (await pg.locator('#anasec').isVisible()) === false);
  await H.tab('基本情報');
  await H.click('.info .rseg button', '重点');
  ok('手動で重点', (await pg.locator('.bh .bd.focus').count()) === 1);
  await H.click('.info .rseg button', '自動判定に従う');
  ok('自動判定に従うに戻すと要注意', (await pg.locator('.bh .bd.watch').count()) === 1 && (await pg.locator('.info .rseg button.on').innerText()) === '自動判定に従う');

  // 全員の基準値（月間目標の画面）
  await H.go('#targets');
  ok('月間目標と基準の画面', (await has('生産性の基準値（全員）')) && (await pg.locator('.tr2').count()) === 8);
  const def = pg.locator('[data-b="master.pstd.def"]');
  await def.fill('0.56'); await def.press('Enter'); await H.w(250);
  const rowNk = pg.locator('.tr2', { hasText: '中野 葵' });
  ok('全員の基準値0.56で中野（0.55）が要注意', (await rowNk.locator('.bd.watch').count()) === 1);
  const perO = pg.locator('[data-b="master.pstd.per.t15"]');
  await perO.fill('0.8'); await perO.press('Enter'); await H.w(250);
  ok('個人の値（小田0.8）が共通の値より優先', (await pg.locator('.tr2', { hasText: '小田 湊' }).locator('.bd.watch').count()) === 1 && (await pg.locator('.tr2', { hasText: '佐伯 陽' }).locator('.bd.normal').count()) === 1);
  const tgS = pg.locator('.tr2', { hasText: '佐伯 陽' }).locator('input.tg');
  await tgS.fill('12'); await tgS.press('Enter'); await H.w(250);
  ok('月間目標を上げると佐伯が要注意（着地予測が目標未満）', (await pg.locator('.tr2', { hasText: '佐伯 陽' }).locator('.bd.watch').count()) === 1);
  await H.go('#p/t25/now');
  ok('箱にもすぐ反映', (await pg.locator('.bh .why').innerText()) === '着地予測が目標未満のため要注意');
  await H.ctx.close();
}

/* ---------- 7) コメント ---------- */
async function comments(b, width) {
  const H = await open(b, width, `コメント${width}`);
  const { pg, ok } = H;
  await H.reset();
  await H.person('土屋 莉子');
  await H.tab('コメント');
  ok('週で絞り込む（すべての週 7件）', (await pg.locator('.coms .wl .wi').nth(0).innerText()).includes('7件'));
  ok('週の区切りと古い順', (await pg.locator('.wsep').allInnerTexts()).join(',') === '11/30の週,12/7の週,12/14の週');
  ok('本人は右寄せ、主担当とコンサルは左寄せ', (await pg.locator('.bub.me').count()) === 3 && (await pg.locator('.bub:not(.me)').count()) === 4);
  ok('役割の表示（本人・主担当・コンサル）', (await pg.locator('.bub .role').allInnerTexts()).join(',') === '本人,主担当,コンサル,本人,本人,主担当,コンサル');
  await H.click('.coms .byseg button', '原');
  await H.click('.coms .btn', '書き込む');
  ok('空のままでは書き込まない', (await pg.locator('#toast', { hasText: 'コメントを書いてから' }).count()) === 1);
  await pg.locator('.coms textarea').fill('来週の同行で、切り返しの一言を一緒に確かめます。');
  await H.click('.coms .btn', '書き込む');
  ok('書き込むと一覧の最後に原（主担当）で出る', (await pg.locator('.bub').last().innerText()).includes('来週の同行で') && (await pg.locator('.bub').last().locator('.role').innerText()) === '主担当');
  await H.click('.coms .wl .wi', '12/7の週');
  ok('週で絞り込める', (await pg.locator('.bub').count()) === 2);
  await H.tab('今週の面談');
  ok('今週の面談の右側にも出る', (await pg.locator('.cm').innerText()).includes('来週の同行で'));
  await pg.locator('.cm textarea').fill('切り返しを一つに決められたか、次回確認します。');
  await H.click('.cm .btn', '書き込む');
  ok('右側からも書ける', (await pg.locator('.cm .ci').last().innerText()).includes('切り返しを一つに決められたか'));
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
  ok('管理終了日は 2026/12/18 の形', (await pg.locator('[data-b="ui.end.t04.end"], .endv input.dt').first().inputValue()) === '2026/12/18');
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
  if (width >= 500) ok('人物リストから外れる（面談する人 3名）', (await pg.locator('.plist h6').nth(0).innerText()).includes('3名') && (await pg.locator('.pp', { hasText: '土屋' }).count()) === 0);
  else ok('人を選ぶ切り替えから外れる', (await pg.locator('.psel option', { hasText: '土屋' }).count()) === 0);
  await H.click('#toast button', '取り消す');
  ok('通知から取り消せる', (await pg.locator('.er2').count()) === 0);
  await H.go('#p/t04/end');
  await H.click('.rcd', '異動');
  await H.click('.btn.danger'); await H.click('.modal .btn', '終了する');
  await H.click('.er2', '土屋 莉子');
  ok('管理終了の一覧から箱を開ける（記録が残る）', (await H.boxName()) === '土屋 莉子' && (await pg.locator('.bh .bd.ended').count()) === 1 && (await has('管理終了の記録')));
  ok('引き継ぎで直した内容が残る', (await pg.locator('.hand').innerText()).includes('月1回、原が数字を確認する'));
  await H.tab('コメント');
  ok('終了後もコメントが残る', (await pg.locator('.bub').count()) === 7);
  await H.tab('管理終了');
  await H.click('.btn', '管理に戻す');
  ok('管理に戻すと人物リストに戻る（記録そのまま）', (await H.boxName()) === '土屋 莉子' && (await pg.locator('.bh .bd.watch').count()) === 1 && (await pg.locator('#lastsec .rlist .rr').count()) === 3);
  await H.ctx.close();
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
  await H.tab('コメント');
  ok('以前のメモはコメントとして残す', (await pg.locator('.coms').innerText()).includes('同行で入り方が良くなっていた'));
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
    Object.values(st.wk).forEach((r) => { delete r.pre; delete r.kat; delete r.refl; });
    Object.values(st.pres).forEach((r) => { delete r.ev; delete r.why; delete r.next; delete r.hyp; delete r.chk; });
    Object.values(st.prom).forEach((p) => { delete p.cond; delete p.vdate; delete p.crit; });
    st.ui = { week: '2026-12-14', pw: {}, range: '8', cf: '', by: 'u1', draft: {}, chg: {}, open: {}, end: {} };
    st.prom.q900 = { id: 'q900', tid: 't04', wk: '2026-12-14', what: '以前の保存で入れた約束', who: 'self', due: '2026-12-18', at: '2026-12-15' };
    localStorage.clear(); localStorage.setItem('merveille-weekly-mtg:v2', JSON.stringify(st));
  });
  await pg.reload(); await H.w(300);
  await H.person('土屋 莉子');
  const rows = pg.locator('#lastsec .rlist .rr');
  ok('以前のv2保存内容でも開ける（入力した約束も残る）', (await rows.count()) === 3 && (await pg.locator('#promsec .pr', { hasText: '以前の保存で入れた約束' }).count()) === 1);
  ok('効果検証が無い結果は「検証待ち」として扱う', (await rows.nth(0).locator('.evw').innerText()) === '検証待ち');
  ok('分析・振り返りは空欄で出て、その場で書ける', (await pg.locator('.pre .ah').innerText()).includes('0/5項目') && (await pg.locator('#reflsec [contenteditable]').count()) === 3);
  await pg.locator('[data-b="wk.t04|2026-12-14.pre.gap"]').click(); await pg.keyboard.type('着地予測が目標に4件足りない'); await H.blur();
  await pg.reload(); await H.w(250);
  ok('書いた原案が保存される', (await pg.locator('[data-b="wk.t04|2026-12-14.pre.gap"]').innerText()) === '着地予測が目標に4件足りない' && (await pg.locator('#promsec .pr', { hasText: '以前の保存で入れた約束' }).count()) === 1);
  await H.ctx.close();
}

/* ---------- 10) スマホ：本人の入力と提出、管理者のスマホ表示 ---------- */
async function phone(b) {
  const H = await open(b, 390, 'スマホ390', '');
  const { pg, ok } = H;
  await H.reset();
  await H.go('#me/t22/now');
  ok('本人の画面：名前と週、主担当', (await pg.locator('.bh').innerText()).includes('白石 悠') && (await pg.locator('.bh').innerText()).includes('12/14の週の週報　主担当 原'));
  ok('本人の画面のタブは5つ（管理終了なし）', (await pg.locator('.tabs a').allInnerTexts()).join(',') === '今週の面談,過去の週,推移,コメント,基本情報');
  ok('人物リストは出さない', (await pg.locator('.side').count()) === 0);
  ok('数字は2列', await pg.evaluate(() => { const c = [...document.querySelectorAll('.m2 .nc')].map((e) => e.getBoundingClientRect()); return c.length === 2 && Math.abs(c[0].top - c[1].top) < 2; }));
  ok('最初の画面で先週の結果まで見える', await pg.evaluate(() => { const s = document.querySelector('.mr .seg3'); return s && s.getBoundingClientRect().bottom <= window.innerHeight; }));
  const meTxt = await pg.locator('.me').innerText();
  ok('本人の画面には分析・振り返りを出さない（結果の3択と提出だけ）', !/効果検証|原の事前記入|片桐の指摘|原の振り返り|未実行理由|完了条件|検証待ち/.test(meTxt) && (await pg.locator('.mr').nth(0).locator('.seg3 button').allInnerTexts()).join(',') === 'できた,一部,できなかった');
  ok('先週の約束の結果 1件 未入力', (await pg.locator('.me .sh', { hasText: '先週の約束の結果' }).innerText()).includes('1件 未入力'));
  const small = await pg.evaluate(() => [...document.querySelectorAll('.me button, .me input, .me textarea, .me select, .tabs a')].filter((e) => e.offsetParent && e.getBoundingClientRect().height < 44).map((e) => e.textContent.trim().slice(0, 12) || e.tagName));
  ok('押す場所は44px以上', small.length === 0); if (small.length) console.log('  小さい', small);
  const fs = await pg.evaluate(() => [...document.querySelectorAll('.me input, .me textarea, .me select')].every((e) => parseFloat(getComputedStyle(e).fontSize) >= 16));
  ok('入力欄の文字は16px以上（拡大されない）', fs);
  ok('横スクロールなし', await H.noHScroll());
  const hgt = await pg.evaluate(() => document.documentElement.scrollHeight);
  ok(`縦の長さが長すぎない（${hgt}px）`, hgt <= 1500);
  await H.click('.btn.wide');
  ok('未入力があると提出できず、未入力の結果へ移る', (await pg.locator('#toast', { hasText: '1件未入力' }).count()) === 1 && (await pg.evaluate(() => !!document.activeElement.closest('.seg3'))));
  await H.click('.mr >> nth=1 >> .seg3 button', '一部');
  ok('3択を押すと色と言葉で分かる', (await pg.locator('.mr').nth(1).locator('.seg3 button.on.partial').innerText()) === '一部');
  await pg.locator('.mr').nth(1).locator('input').fill('ロープレは1回だけ');
  await pg.locator('.me textarea.it').fill('最後の一言を言う前に、相手の返事を待てない');
  await H.click('.me .emptyrow');
  await pg.keyboard.type('クロージングの一言を毎朝声に出す'); await H.blur();
  await H.click('.btn.wide');
  ok('原さんに提出できる', (await pg.locator('#subd').innerText()).includes('原さんに提出しました') && (await pg.locator('#subd').innerText()).includes('12/18 原さんに提出済み'));
  const ov = await pg.evaluate(() => { const n = document.getElementById('subd').getBoundingClientRect(); const fl = [...document.querySelectorAll('#toast')].map((e) => e.getBoundingClientRect()); const rows = [...document.querySelectorAll('.mp, .me .emptyrow')].map((e) => e.getBoundingClientRect()); const hit = (a, r) => a.left < r.right && a.right > r.left && a.top < r.bottom && a.bottom > r.top; return { inView: n.top >= 0 && n.bottom <= window.innerHeight, over: rows.some((r) => hit(n, r) || fl.some((f) => hit(f, r))) }; });
  ok('提出後の知らせは画面内に出て、今週の約束の行に重ならない', ov.inView && !ov.over);
  ok('一部にした約束は持ち越しとして入る', (await pg.locator('.mp', { hasText: '決めた一言をロープレで練習する' }).locator('.tag').count()) === 1);
  let hs = true;
  for (const t of ['過去の週', '推移', 'コメント', '基本情報']) { await H.tab(t); if (!(await H.noHScroll())) { hs = false; console.log('  横スクロール', t); } }
  ok('本人の画面のほかのタブも横スクロールなし', hs);
  await H.tab('コメント');
  await pg.locator('.coms textarea').fill('一言を3場面分つくりました。');
  await H.click('.coms .btn', '書き込む');
  ok('本人のコメントは本人として右寄せ', (await pg.locator('.bub.me').last().innerText()).includes('一言を3場面分つくりました'));
  // 管理者がスマホで見る
  await H.go('#p/t22/now');
  ok('管理者の画面に結果と提出内容が届く', (await pg.locator('#lastsec .rlist .rr').nth(1).locator('svg.ri.partial').count()) === 1 && (await pg.locator('#lastsec .rlist .rr').nth(1).locator('.evw').innerText()) === '検証待ち' && (await pg.locator('.issue .it').innerText()).includes('相手の返事を待てない'));
  ok('管理者のスマホ：人を選ぶ切り替えと前後の人', (await pg.locator('.psel select').isVisible()) && (await pg.locator('.tnav .btn').count()) === 2);
  const small2 = await pg.evaluate(() => [...document.querySelectorAll('.tnav .btn, .tabs a, .rseg button, .emptyrow, .psel select, .wsw .ib, .ps, .foot .lnk, .cm .btn, .byseg button, .evw, .pdo, #reflsec .btn, .rw')].filter((e) => e.offsetParent && e.getBoundingClientRect().height < 44).map((e) => e.className + ':' + e.textContent.trim().slice(0, 8)));
  ok('管理者のスマホでも押す場所は44px以上', small2.length === 0); if (small2.length) console.log('  小さい', small2);
  await H.ctx.close();
}

/* ---------- 12) 先週の振り返り（実行状況と効果検証）・今週の分析・原の振り返り ---------- */
async function review(b, width) {
  const H = await open(b, width, `振り返り${width}`);
  const { pg, ok, has } = H;
  await H.reset();
  await H.person('土屋 莉子');
  const rows = pg.locator('#lastsec .rlist .rr');
  // 実行状況と効果検証の2軸
  ok('効果検証：実行済は一部改善、一部実行は検証待ち、未着手は効果検証なし', (await rows.nth(0).locator('.evw').innerText()) === '一部改善' && (await rows.nth(1).locator('.evw').innerText()) === '検証待ち' && (await rows.nth(2).locator('.evw').count()) === 0);
  ok('検証待ちは控えめな印で出す', (await rows.nth(1).locator('.wt').innerText()) === '検証待ち' && (await rows.nth(0).locator('.wt').count()) === 0);
  ok('一部実行・未着手には未実行理由と次の対応・再予定', (await rows.nth(1).innerText()).includes('未実行理由') && (await rows.nth(1).innerText()).includes('次の対応・再予定') && (await rows.nth(2).innerText()).includes('朝礼後') === false && (await rows.nth(2).innerText()).includes('日報の最初の欄') && (await rows.nth(0).innerText()).includes('未実行理由') === false);
  await H.click('#lastsec .rlist .rr >> nth=1 >> .rw');
  ok('実行状況は押してその場で切り替えられる（未着手／一部実行／実行済）', (await rows.nth(1).locator('.rseg button').allInnerTexts()).join(',') === '未着手,一部実行,実行済');
  await H.click('#lastsec .rlist .rr >> nth=1 >> .rseg button', '一部実行');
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
  // 今週の分析：原の事前記入と片桐の指摘
  await H.person('土屋 莉子');
  ok('面談の流れ：数字 → 先週の振り返り → 分析と課題 → 今週の約束 → 原の振り返り', await pg.evaluate(() => { const ids = ['.cards3', '#lastsec', '#anasec', '#promsec', '#reflsec', '.foot'].map((q) => document.querySelector('.nm ' + q).getBoundingClientRect().top); return ids.every((y, i) => !i || y > ids[i - 1]); }));
  ok('原の事前記入5項目（番号付き）と片桐の指摘2項目', (await pg.locator('.pre .ar3').count()) === 5 && (await pg.locator('.pre .ak i').allInnerTexts()).join('') === '12345' && (await pg.locator('.pre .ak').allInnerTexts()).map((x) => x.replace(/^\d\s*/, '')).join(',') === '現状と理想の差,原因の仮説,定量・定性の根拠,改善施策,期待する変化と期限' && (await pg.locator('.kat .ak').allInnerTexts()).join(',') === '判断のズレ,不足している視点');
  if (width >= 500) ok('原案と片桐の指摘は横に並べて見比べられる', await pg.evaluate(() => { const a = document.querySelector('.pre').getBoundingClientRect(), k = document.querySelector('.kat').getBoundingClientRect(); return Math.abs(a.top - k.top) < 2 && k.left > a.right - 1; }));
  const preGap = pg.locator('[data-b="wk.t04|2026-12-14.pre.gap"]');
  const before = await preGap.innerText();
  const kg = pg.locator('[data-b="wk.t04|2026-12-14.kat.gap"]');
  await kg.click(); await pg.keyboard.press('Control+A'); await pg.keyboard.type('記録がそろう前に言葉を決めると、合わない切り返しになる'); await H.blur();
  const is = pg.locator('.issue .it'); await is.click(); await pg.keyboard.press('Control+A'); await pg.keyboard.type('断られた理由を本人の言葉で集める'); await H.blur();
  await pg.reload(); await H.w(250);
  ok('片桐の指摘や決めた課題を書いても、原案はそのまま残る', (await pg.locator('[data-b="wk.t04|2026-12-14.pre.gap"]').innerText()) === before && (await pg.locator('[data-b="wk.t04|2026-12-14.kat.gap"]').innerText()).includes('合わない切り返し') && (await pg.locator('.issue .it').innerText()) === '断られた理由を本人の言葉で集める');
  // 今週の約束：完了条件・効果の確認日・判断基準、持ち越しの経過
  const p0 = pg.locator('#promsec .pr').nth(0);
  ok('約束の2行目に完了条件・効果の確認日・判断基準', (await p0.locator('.pd').innerText()).includes('完了条件') && (await p0.locator('select[aria-label="効果の確認日"]').inputValue()) === '2026-12-21' && (await p0.locator('.pd').innerText()).includes('5件中3件以上'));
  const pc = pg.locator('#promsec .pr', { hasText: '同行して、決めた切り返しを確かめる' });
  ok('持ち越しは同じ約束を重ねず、経過を書き足す', (await pc.locator('.prog2').innerText()).includes('12/7の週 一部実行') && (await pg.locator('#promsec .pr', { hasText: 'ロープレの型を見せる' }).count()) === 0);
  ok('空の完了条件は「書く」のリンクだけ（行を圧迫しない）', (await pc.locator('.pd').count()) === 0 && (await pc.locator('.pdo').count()) === 1);
  await pc.locator('.pdo').click(); await H.w();
  ok('リンクを押すと完了条件の欄に移る', (await pg.evaluate(() => document.activeElement.getAttribute('aria-label'))) === '完了条件');
  await pg.keyboard.type('同行で決めた切り返しを2回使えた'); await H.blur();
  await pg.locator('#promsec .pr', { hasText: '同行して、決めた切り返しを確かめる' }).locator('select[aria-label="効果の確認日"]').selectOption('2026-12-23'); await H.w(200);
  await pg.reload(); await H.w(250);
  const pc2 = pg.locator('#promsec .pr', { hasText: '同行して、決めた切り返しを確かめる' });
  ok('完了条件と効果の確認日が保存される', (await pc2.locator('.pd').innerText()).includes('同行で決めた切り返しを2回使えた') && (await pc2.locator('select[aria-label="効果の確認日"]').inputValue()) === '2026-12-23');
  // 原の振り返り
  ok('原の振り返り3項目', (await pg.locator('#reflsec .ak').allInnerTexts()).join(',') === '変更した指導,自分の不足,翌週変える行動');
  const n0 = await pg.locator('#promsec .pr').count();
  await H.click('#reflsec .btn', '原の約束に入れる');
  const np = pg.locator('#promsec .pr', { hasText: '同行の帰りに、断られた場面を本人と1件ずつ振り返る' });
  ok('「原の約束に入れる」で主担当の今週の約束に入る', (await pg.locator('#promsec .pr').count()) === n0 + 1 && (await np.locator('select[aria-label="誰が"]').inputValue()) === 'u2' && (await pg.locator('#toast', { hasText: '原の約束に入れました' }).count()) === 1);
  ok('入れたあとは二重に入らない', (await pg.locator('#reflsec .btn', { hasText: '原の約束に入れる' }).count()) === 0 && (await has('原の約束に入っています')));
  ok('ボタンに「＋」を使わない', !(await pg.locator('#reflsec').innerText()).includes('＋'));
  await H.person('藤井 蓮');
  await H.click('#reflsec .btn', '原の約束に入れる');
  ok('翌週変える行動が空なら、書く欄に移る', (await pg.locator('#toast', { hasText: '翌週変える行動を書いてから' }).count()) === 1 && (await pg.evaluate(() => document.activeElement.getAttribute('aria-label'))) === '翌週変える行動');
  // 通常の人：分析と振り返りは任意の折りたたみ
  await H.person('岡 美月');
  ok('通常の人の分析と原の振り返りは任意の折りたたみ（閉じている）', (await pg.locator('details.acc', { hasText: '分析と原の振り返り' }).count()) === 1 && (await pg.locator('details.acc', { hasText: '分析と原の振り返り' }).getAttribute('open')) === null && !(await pg.locator('#anasec').isVisible()));
  // 過去の週で見返す
  await H.person('土屋 莉子');
  await H.tab('過去の週');
  const wd = await pg.locator('.wd').innerText();
  ok('過去の週：その週の原案・片桐の指摘・実行状況と効果検証・原の振り返り', wd.includes('原の事前記入') && wd.includes('会話が1往復で終わる訪問が多く') && wd.includes('片桐の指摘') && wd.includes('準備だけでは切り返しは出てこない') && wd.includes('一部実行') && wd.includes('効果検証') && wd.includes('原の振り返り') && wd.includes('同行の日程を週の初めに2回押さえる'));
  ok('過去の週：約束の完了条件と効果の確認日も見返せる', wd.includes('訪問した件数のうち8割以上でメモがある') && wd.includes('2026/12/14'));
  ok('過去の週は読むだけ（入力欄なし）', (await pg.locator('.wd [contenteditable], .wd .rseg').count()) === 0);
  ok('横スクロールなし', await H.noHScroll());
  // 本人の画面の過去の週には、管理者用の項目を出さない
  const NG_ME = /区分|分析|原の事前記入|片桐の指摘|効果検証|検証待ち|未実行理由|次の対応|完了条件|効果の確認日|判断基準|原の振り返り|実行済|一部実行|未着手|確定/;
  let leak = [];
  await H.go('#me/t04/past');
  for (const wk of ['12/7の週', '11/30の週', '11/23の週']) {
    await H.click('.wl .wi', wk);
    const t = await pg.locator('.wd').innerText();
    const m = t.match(NG_ME); if (m) leak.push(`${wk}:${m[0]}`);
  }
  ok('本人の過去の週：区分・分析・効果検証・未実行理由・完了条件・原の振り返りを出さない', leak.length === 0); if (leak.length) console.log('  出ている', leak);
  await H.click('.wl .wi', '12/7の週');
  const mw = await pg.locator('.wd').innerText();
  ok('本人の過去の週：生産性・獲得件数・この週の課題・この週の約束（できた／一部／できなかった＋メモ）', mw.includes('生産性') && mw.includes('獲得件数') && mw.includes('この週の課題') && mw.includes('この週の約束') && (await pg.locator('.wd .rw').allInnerTexts()).join(',') === 'できた,一部,できなかった' && mw.includes('9件中8件でメモあり') && (await pg.locator('.wd .stats > div').count()) === 2);
  ok('本人の過去の週は読むだけ', (await pg.locator('.wd [contenteditable], .wd .rseg, .wd select, .wd input').count()) === 0);
  await H.go('#me/t04/trend');
  ok('本人の推移も本人の言葉（できた・一部・できなかった）', (await H.has('緑はできた、黄は一部、赤はできなかった')) && !(await H.has('実行済')));
  // 原の事前記入の項目名は1行に収まる
  await H.go('#p/t04/now');
  const wrap = await pg.locator('.ana .ak').evaluateAll((es) => es.filter((e) => e.getBoundingClientRect().height > parseFloat(getComputedStyle(e).lineHeight) * 1.4 || e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent));
  ok('原の事前記入と片桐の指摘の項目名は1行で収まる（途中で折り返さない）', wrap.length === 0); if (wrap.length) console.log('  折り返し', wrap);
  // 基準値は小数第2位まで
  await H.go('#targets');
  ok('月間目標と基準：全員の基準値は 0.50', (await pg.locator('[data-b="master.pstd.def"]').inputValue()) === '0.50');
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
  for (const tid of ['t21', 't04', 't24']) for (const t of ['now', 'past', 'trend', 'com', 'info', 'end']) pages.push(`#p/${tid}/${t}`);
  pages.push('#targets', '#ended', '#me/t22/now', '#me/t22/past', '#me/t22/trend', '#me/t22/com', '#me/t22/info');
  const bad = [];
  for (const h of pages) {
    await H.go(h);
    await pg.evaluate(() => document.querySelectorAll('details').forEach((d) => (d.open = true)));
    const r = await pg.evaluate(() => {
      const txt = document.body.innerText + ' ' + [...document.querySelectorAll('[placeholder],[data-ph],[title],[aria-label]')].map((e) => (e.getAttribute('placeholder') || '') + (e.getAttribute('data-ph') || '') + (e.getAttribute('title') || '') + (e.getAttribute('aria-label') || '')).join(' ');
      const plusBtn = [...document.querySelectorAll('button,a')].filter((e) => /[+＋](?![\d.])/.test(e.textContent)).length; // 差の「+0.4」は数字なので対象外
      return {
        plus: plusBtn,
        sym: (txt.match(/[★☆→■□▶▷※◆◇●○]/g) || []).join(''),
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

(async () => {
  const b = await chromium.launch();
  for (const w of [1280, 390]) {
    await skeleton(b, w);
    await weekly(b, w);
    await judge(b, w);
    await comments(b, w);
    await ending(b, w);
    await review(b, w);
    await banned(b, w);
  }
  await migrate(b);
  await migrateV2(b);
  await phone(b);
  await b.close();
  console.log(`\n結果：OK ${pass} / NG ${fail}`);
  console.log(errs.length ? '画面のエラー：\n' + errs.join('\n') : '画面のエラー なし');
  process.exit(fail || errs.length ? 1 : 0);
})();
