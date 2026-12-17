/* 試作版の確認スクリプト（Playwright）
 * 実行：node prototypes/merveille-weekly-mtg/tests/check.js
 * 1) 実演場面1〜5と、これまでの確認（F1〜F5・時間表記なし）…PC幅1280
 * 2) 受け入れ確認：新人追加→目標設定→着地予測の一括入力→重点選定と事前記入→MTG確定…PC幅1280・スマホ幅390
 * 3) アーカイブと元に戻す、5) 教育事例集の複数人判定・着地予測の検証・引き継ぎ下書き・固定表示・翌週の初期値（PC1280・スマホ390）
 * 6) 一覧を下にスクロールしても名前が見出し行などに隠れない（PC1280・スマホ390）
 * 7) 上部メニューと表の行が重ならない（スクロール0〜1500を50刻み）、教育事例集の0件表示
 * 8) 週報：先週の約束3件の結果→今週の約束2件→確定→翌週へ進める→結果未入力が出て消える（PC1280・スマホ390）
 * 9) 通常管理の軽い週報、生産性と目標件数による自動判定（通常・要注意）、基準値の設定と上書き、手動指定の優先（PC1280・スマホ390）
 * 4)、前週を引き継ぐ、スマホの押しやすさ（44px・16px・横スクロールなし・数字キーボード）
 * データはすべて架空。ブラウザごとに別の保存領域で動かします。 */
const { chromium } = require('playwright');
const path = require('path');
const BASE = 'file://' + path.resolve(__dirname, '..', 'index.html');
let pass = 0, fail = 0;
const errs = [];
function mk(pg, tag) {
  pg.on('pageerror', (e) => errs.push(`[${tag}] ${e.message}`));
  const H = {};
  H.w = () => pg.waitForTimeout(150);
  H.has = async (t) => (await pg.innerText('body')).includes(t);
  H.ok = (n, v) => { if (v) pass++; else fail++; console.log(`${v ? 'OK' : 'NG'} [${tag}] ${n}`); };
  H.byText = async (t, sel = 'button') => { await pg.locator(sel, { hasText: t }).first().click(); await H.w(); };
  H.pick = async (loc, date) => { await loc.click(); await H.w(); await pg.locator(`.cd[data-c="${date}"]`).click(); await H.w(); };
  H.pickL = async (label, date, scope = 'main') => H.pick(pg.locator(scope).locator('label.fld', { hasText: label }).first().locator('button.dt'), date);
  H.fillL = async (label, v, scope = 'main') => { const l = pg.locator(scope).locator('label.fld', { hasText: label }).first().locator('input,textarea'); await l.fill(v); await l.dispatchEvent('change'); await H.w(); };
  return H;
}

/* ---------- 1) 実演場面1〜5とこれまでの確認 ---------- */
async function scenes(b) {
  const ctx = await b.newContext({ viewport: { width: 1280, height: 900 } });
  const pg = await ctx.newPage();
  const { w, has, ok, byText, pick, pickL, fillL } = mk(pg, '場面1〜5');
  const base=BASE;await pg.goto(base);await w();
  await byText('デモを初期化');await byText('初期化する');
  ok('3 week/prep',await has('12/14（月）〜12/18（金）・今週')&&await has('準備中'));
  await pg.locator('.tr',{hasText:'千葉 海斗'}).click();await w();ok('5 C no input',await has('通常管理のため、詳細の入力は不要です。'));
  await pg.locator('.tr',{hasText:'馬場 優花'}).click();await w();ok('6 B 12.7 +0.7',(await pg.innerText('.tr.on')).includes('12.7件 +0.7'));
  await pg.locator('label.ck',{hasText:'原が課題ありと判断'}).locator('input').check();await w();ok('7 cand',await has('原の判断で候補'));
  await byText('重点管理','.seg button');await byText('先輩の補助への依存');await pg.locator('.det summary',{hasText:'詳しく（補足）'}).click();await w();await fillL('補足','先輩が同席しないと商談を進められない','.det');
  ok('10 focus 3',(await pg.innerText('.chip.focus')).includes('3'));
  await pg.locator('.tr',{hasText:'浅野 遥人'}).click();await w();ok('12 rate',await has('宅内商談率 2.0%（対面100件・宅内2件）／仮の基準5%・差−3.0pt'));
  await byText('原案を記入する');ok('14 draft',(await pg.locator('.cl',{hasText:'改善施策'}).locator('textarea').inputValue()).includes('対面件数を1日20件から25件に増やすよう指示する。'));
  await byText('MTGを開始');ok('15 mtg',await has('MTG中')&&(await pg.innerText('.steps .on')).includes('前週の決定事項'));
  await byText('重点対象の分析','.steps button');await byText('浅野 遥人','.ftabs button');ok('16 snap',await has('時点で保存')&&(await pg.locator('.cl:not(.fin) textarea').count())===0);
  await fillL('判断のズレ','対面数は計画（週100件）を満たしている。母数の問題ではない');
  await fillL('不足している視点','同行で、顧客が返答する前に説明を続けていた。質問後に返答を待つ練習が必要');
  const fin=async(lbl,v)=>{const t=pg.locator('.cl.fin',{hasText:lbl}).locator('textarea');await t.fill(v);await t.dispatchEvent('change');await w();};
  await fin('原因の仮説','質問の後に顧客の返答を待たず、説明を続けている');await fin('改善施策','質問の後に返答を待つロープレを原と毎朝行う。同行1回で確認する');
  ok('21 変更 badges',(await pg.locator('.cl.chg').count())===2 && await has('訪問数が足りず、商談につながる母数が少ない。'));
  await pickL('実施期限','2026-12-19');await pickL('効果の確認日','2026-12-21');ok('F4 date shown jp',(await pg.locator('label.fld',{hasText:'実施期限'}).first().innerText()).includes('12/19（土）'));await fillL('実施の完了条件','ロープレ5回・同行1回');await fillL('効果の判断基準','同行時に返答を待てたか／宅内商談率');
  await byText('この施策で決定');ok('23 decided',await has('決定済み・実行管理に登録'));ok('F3 s3 hint',await has('翌週（12/21（月）の週）の「前週の決定事項」に表示される予定です'));
  await pg.locator('.snav a',{hasText:'教育事例集'}).click();await w();ok('F5 toast gone on nav',(await pg.locator('#toast').count())===0);await pg.goBack();await w();await byText('決定内容を更新');await pg.waitForTimeout(3300);ok('F5 toast gone after 3s',(await pg.locator('#toast').count())===0);
  await byText('合意事項','.steps button');ok('24 A listed',await has('質問の後に返答を待つロープレ'));ok('F3 s6 hint',await has('翌週（12/21（月）の週）の「前週の決定事項」に表示される予定です'));
  await byText('合意事項を確定','.acts button');ok('25 done',await has('確定後'));
  await pg.locator('[data-a=week][data-d="1"]').click();await w();ok('26 next week s1',await has('12/21（月）〜12/25（金）・翌週')&&(await pg.innerText('.steps .on')).includes('前週の決定事項'));
  const card=()=>pg.locator('article.dec',{hasText:'浅野 遥人'});
  const dD=pg.locator('article.dec',{hasText:'土屋 莉子'}).filter({hasText:'切り返しロープレ'});const hD=await dD.locator('header').innerText();
  ok('F1 D carried as 実行済・検証待ち',hD.includes('実行済')&&hD.includes('検証待ち')&&!hD.includes('期限超過'));
  const hB=await pg.locator('article.dec',{hasText:'浅野 遥人'}).locator('header').innerText();
  ok('F2 A (due 12/19) not overdue, shown 未記録',!hB.includes('期限超過')&&hB.includes('実行結果 未記録'));
  ok('F2 rule shown',await has('選択中の週の開始日（12/21（月））'));
  ok('F4 no native date inputs',(await pg.locator('input[type=date]').count())===0);
  await card().locator('label.fld',{hasText:'実行'}).first().locator('select').selectOption({label:'実行済'});await w();
  await pick(card().locator('label.fld',{hasText:'実施日'}).locator('button.dt'),'2026-12-17');
  await card().locator('button',{hasText:'この内容で記録'}).click();await w();
  ok('29 実行済+検証待ち',(await card().locator('header').innerText()).includes('実行済')&&(await card().locator('header').innerText()).includes('検証待ち'));
  ok('30 日報値',(await card().innerText()).includes('宅内商談率 2.0%（対面98件・宅内2件）'));
  const cf=async(lbl,v)=>{const t=card().locator('label.fld',{hasText:lbl}).locator('input,textarea');await t.fill(v);await t.dispatchEvent('change');await w();};
  await cf('行動の変化','同行時、質問の後に返答を待てていた');await cf('数値の結果','宅内商談率2.0%。変化なし');
  await card().locator('label.fld',{hasText:'効果'}).first().locator('select').selectOption({label:'改善なし'});await w();
  ok('31 hint',(await card().innerText()).includes('原因の仮説そのものを見直します')&&(await card().innerText()).includes('次の施策（この決定に追記）'));
  await card().locator('button',{hasText:'記録済み（更新）'}).click();await w();ok('32 err',(await card().innerText()).includes('改善なしの場合は、仮説の見直しと次の施策を入力してください'));
  await cf('仮説の見直し','返答は待てるようになったが、質問が商品寄りで宅内に入る理由を作れていない');await (async()=>{const t=card().locator('textarea[id$=_newPlan]');await t.fill('顧客の困りごとを聞く質問を2つ作り、ロープレする');await t.dispatchEvent('change');await w();})();
  await card().locator('button',{hasText:'記録済み（更新）'}).click();await w();
  await pg.locator('[data-a=week][data-d="-1"]').click();await w();await pg.locator('[data-a=week][data-d="1"]').click();await w();
  ok('35 one card',(await card().count())===1&&(await card().locator('textarea[id$=_behavior]').inputValue()).includes('同行時、質問の後に返答を待てていた'));
  await pg.reload();await w();ok('35 after reload',(await card().count())===1);
  await pg.locator('.snav a',{hasText:'今週'}).click();await w();await pg.locator('.tr',{hasText:'浅野 遥人'}).click();await w();
  await pg.locator('a',{hasText:'新人の箱を開く'}).click();await w();
  const h12=await pg.locator('article.hist',{hasText:'12/14（月）の週'}).textContent(), h21=await pg.locator('article.hist',{hasText:'12/21（月）の週'}).textContent();
  ok('37 12/14',h12.includes('原の原案')&&h12.includes('片桐の指摘')&&h12.includes('決定'));
  ok('37 12/21',h21.includes('行動の変化と結果')&&h21.includes('改善なし')&&h21.includes('次の施策'));
  
  const DUR=/\d+\s*(分|秒)|〜\s*\d+\s*分/;
  const texts=async()=>(await pg.innerText('body'))+' '+(await pg.$$eval('input,textarea',a=>a.map(e=>e.value+' '+e.placeholder).join(' ')));
  let bad=[], dateSeen=false;
  for(const wkDir of [0,-1]){
    if(wkDir) {await pg.goto(base+'#mtg');await w();await pg.locator('[data-a=week][data-d="-1"]').click();await w();}
    for(const h of ['status','cases','trainee-t01','trainee-t06']){await pg.goto(base+'#'+h);await w();const t=await texts();const m=t.match(DUR);if(m)bad.push(h+':'+m[0]);if(/\d+\/\d+（[日月火水木金土]）/.test(t))dateSeen=true;}
    await pg.goto(base+'#mtg');await w();
    for(const k of ['s1','s2','s3','s4','s5','s6']){await pg.locator(`.steps [data-k=${k}]`).click();await w();const t=await texts();const m=t.match(DUR);if(m)bad.push('mtg-'+k+':'+m[0]);}
  }
  ok('NO durations on screen '+JSON.stringify(bad),bad.length===0);
  ok('dates still shown',dateSeen);
  /* 前週を引き継ぐ（12/21の週で新人Aを重点にして原案を書く） */
  await pg.goto(base + '#status'); await w();
  await pg.selectOption('#weekSel', '2026-12-21'); await w();
  await pg.locator('.tr', { hasText: '浅野 遥人' }).click(); await w();
  await byText('重点管理', '.seg button');
  if (!(await pg.locator('.det .tog.on').count())) await byText('同じ課題が続いている', '.det .tog').catch(() => {});
  await byText('原案を記入する');
  const gap = pg.locator('textarea[id$=_draft_gap]');
  ok('引継 ボタンあり', (await pg.locator('button', { hasText: '前週を引き継ぐ' }).count()) === 1);
  await byText('前週を引き継ぐ');
  ok('引継 前週の最終決定を原案に複写', (await gap.inputValue()).includes('宅内商談率2%') && (await pg.locator('textarea[id$=_draft_verify]').inputValue()).includes('前週の施策'));
  await pg.locator('#undoBtn').click(); await w();
  ok('引継 元に戻す', (await gap.inputValue()) === '');
  await ctx.close();
}

/* ---------- 2) 受け入れ確認：新人追加→目標→着地予測→重点・事前記入→MTG確定 ---------- */
async function accept(b, width) {
  const mobile = width < 600;
  const ctx = await b.newContext(mobile ? { viewport: { width, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 } : { viewport: { width, height: 900 } });
  const pg = await ctx.newPage();
  const { w, has, ok, byText, pick, fillL } = mk(pg, `受入 幅${width}`);
  const NAME = '試作 花子';
  const toList = async () => { if (await pg.locator('.det .back').isVisible()) { await pg.locator('.det .back').click(); await w(); } };
  await pg.goto(BASE + '#boxes'); await w();
  ok('新人の箱の一覧（15名）', (await pg.locator('a.box').count()) === 15);
  // 新しい箱を作る（必須の未入力は欄へ移動して知らせる）
  await byText('新しい箱を作る', 'a');
  ok('箱を作る画面', await has('新しい箱を作る') && await has('任意') && await has('稼働開始日'));
  await byText('箱を作る', 'main button');
  ok('未入力→氏名欄へ移動', (await pg.evaluate(() => document.activeElement.id)) === 'f_ui_form_name' && (await pg.locator('.miss').count()) === 2 && (await pg.innerText('#toast')).includes('氏名'));
  await fillL('氏名', NAME);
  await pick(pg.locator('label.fld', { hasText: '入社日' }).locator('button.dt'), '2026-12-01');
  await pick(pg.locator('label.fld', { hasText: '稼働開始日' }).locator('button.dt'), '2026-12-15');
  ok('任意項目は選択式', (await pg.locator('main select').count()) === 3);
  await byText('箱を作る', 'main button');
  ok('作成→箱が開く', (await pg.innerText('#toast')).includes('箱を作りました') && await has('基本情報') && (await pg.locator('main h2').first().innerText()).includes(NAME));
  await pg.goto(BASE + '#status'); await w(); await toList();
  ok('今週の一覧に表示', (await pg.locator('.tr', { hasText: NAME }).count()) === 1);
  // 月間目標の設定
  await byText('月間目標の設定', 'a');
  ok('目標画面 前月の値が初期値', await has('前月の値') && (await pg.locator('.bd', { hasText: '保存済み' }).count()) >= 10);
  const tgRow = pg.locator('.tr', { hasText: NAME });
  ok('新人は未設定', (await tgRow.innerText()).includes('未設定'));
  const tgIn = tgRow.locator('input[data-grp=tg]');
  ok('目標欄は数字キーボード', (await tgIn.getAttribute('inputmode')) === 'decimal');
  await tgIn.fill('12'); await tgIn.press('Enter'); await w();
  await byText('まとめて保存');
  ok('目標をまとめて保存', (await pg.locator('.tr', { hasText: NAME }).innerText()).includes('保存済み') && (await pg.innerText('#toast')).includes('保存しました'));
  await pg.locator('main select').first().selectOption('2027-01'); await w();
  ok('翌月は前月の値を初期値に', (await pg.locator('.tr', { hasText: NAME }).locator('input[data-grp=tg]').inputValue()) === '12' && (await has('前月の値・未保存')));
  // 着地予測をまとめて入力
  await pg.goto(BASE + '#forecasts'); await w();
  ok('一括入力画面', await has('着地予測をまとめて入力') && (await pg.locator('.tr', { hasText: NAME }).innerText()).includes('未算出'));
  const before = await pg.locator('input[data-grp=fc]').evaluateAll((a) => a.filter((e) => e.value === '').length);
  await byText('参考値を入れる');
  const after = await pg.locator('input[data-grp=fc]').evaluateAll((a) => a.filter((e) => e.value === '').length);
  const noRef = await pg.locator('input[data-grp=fc][data-ref=""]').evaluateAll((a) => a.filter((e) => e.value === '').length);
  ok(`参考値を空欄に一括（空欄 ${before}→${after}、残りは未算出の${noRef}名）`, after < before && after === noRef);
  const first = pg.locator('input[data-grp=fc]').first();
  const ref = +(await first.getAttribute('data-ref'));
  await first.fill(String(ref + 2)); await first.press('Enter'); await w();
  ok('参考値と違う→根拠欄が出てフォーカス', (await pg.evaluate(() => document.activeElement.id)).endsWith('_reason'));
  await pg.keyboard.type('月末に研修日が入るため'); await pg.keyboard.press('Enter'); await w();
  const ids = await pg.locator('input[data-grp=fc]').evaluateAll((a) => a.map((e) => e.id));
  ok('Enterで次の人へ', (await pg.evaluate(() => document.activeElement.id)) === ids[2]);
  const mine = pg.locator('.tr', { hasText: NAME }).locator('input[data-grp=fc]');
  await mine.fill('10'); await mine.press('Enter'); await w();
  for (const id of await pg.locator('input[data-grp=fc]').evaluateAll((a) => a.filter((e) => e.value === '').map((e) => e.id))) {
    await pg.locator('#' + id).fill('8'); await pg.locator('#' + id).press('Enter'); await w();
  }
  ok('全員入力済み', (await pg.innerText('main')).includes(`入力済み ${ids.length - 1}/${ids.length - 1}名`));
  // 重点に選ぶ
  await pg.goto(BASE + '#status'); await w(); await toList();
  await pg.locator('.tr', { hasText: NAME }).click(); await w();
  ok('目標12件・着地10件', (await pg.locator('.tr', { hasText: NAME }).innerText()).includes('10.0件'));
  await pg.locator('label.ck', { hasText: '原が課題ありと判断' }).locator('input').check(); await w();
  await byText('重点管理', '.seg button');
  await byText('先輩の補助への依存');
  await pg.locator('.det summary', { hasText: '詳しく（補足）' }).click(); await w();
  await fillL('補足', '架空の確認用メモ', '.det');
  ok('重点3名（既存2名＋追加1名）', (await pg.innerText('.chip.focus')).includes('3'));
  // 事前記入
  await byText('原案を記入する');
  ok('原案画面', (await pg.innerText('.ftabs .on')).includes(NAME));
  await byText('原案の記入を終える');
  ok('必須未入力→最初の欄へ移動', (await pg.evaluate(() => document.activeElement.id)).endsWith('_draft_gap') && (await pg.innerText('#toast')).includes('未入力'));
  for (const k of ['gap', 'hyp', 'evid', 'plan', 'expect']) {
    await pg.locator('.cl').filter({ has: pg.locator(`textarea[id$=_draft_${k}]`) }).locator('.qchip').first().click(); await w();
  }
  ok('定番から選んで入力', (await pg.locator('textarea[id$=_draft_gap]').inputValue()).includes('目標') && (await pg.locator('textarea[id$=_draft_plan]').inputValue()) !== '');
  await byText('原案の記入を終える');
  ok('原案そろう', (await pg.innerText('#toast')).match(/原案がそろいました/) != null);
  // MTG
  await byText('MTGを開始');
  await byText('重点対象の分析', '.steps button');
  await byText(NAME, '.ftabs button');
  await pg.locator('label.fld', { hasText: '担当' }).locator('select').selectOption({ label: '原' }).catch(async () => { await pg.locator('label.fld', { hasText: '担当' }).locator('select').selectOption({ index: 2 }); });
  await w();
  await byText('翌週金曜', '.qchip'); await byText('翌週木曜', '.qchip');
  for (const k of ['cond', 'criteria']) await pg.locator(`input[id$=_dec_${k}]`).locator('xpath=ancestor::div[1]').locator('.qchip').first().click();
  await w();
  await byText('この施策で決定');
  ok('決定', await has('決定済み・実行管理に登録'));
  await byText('合意事項', '.steps button');
  ok('合意事項に表示', await has(NAME));
  await byText('合意事項を確定', '.acts button');
  ok('MTG確定', await has('確定後'));
  // 箱で履歴が1ページに見える
  await pg.locator('.snav a', { hasText: '新人の箱' }).click(); await w();
  await pg.locator('a.box', { hasText: NAME }).click(); await w();
  ok('箱の一番上が週報で、MTGの決定が今週の約束に入る', (await pg.locator('main .wrep').count()) === 1 && (await pg.locator('.rep.now .rr').innerText()).includes('MTGの決定'));
  await pg.locator('details.bmore > summary').click(); await w();
  const bt = await pg.locator('main').textContent();
  ok('箱に1ページで表示（基本情報〜メモ）', ['基本情報', '稼働開始日', '月間目標', '週別の着地予測', '未完了の決定事項 1件', '指導の記録', '関連する教育事例', 'メモ'].every((k) => bt.includes(k)));
  ok('箱に指導日・原案・指摘・決定', bt.includes('指導日') && bt.includes('原の原案') && bt.includes('片桐の指摘') && bt.includes('決定') && bt.includes('12/15（火）'));
  const memo = pg.locator('label.fld', { hasText: 'メモを追記' }).locator('textarea');
  await memo.fill('架空の確認用メモ。同行で質問の後に待てていた'); await memo.dispatchEvent('change'); await w();
  await byText('メモを追記', 'main button');
  ok('メモを日付付きで追記', (await pg.locator('.memo').count()) === 1 && (await pg.locator('.memo').innerText()).includes('同行で質問'));
  // 管理を終了する
  await pg.goto(BASE + '#status'); await w();
  const f0 = (await pg.locator('.chip.focus').textContent()).replace(/\s+/g, '');
  await pg.goBack(); await w();
  await byText('管理を終了する', 'main a');
  ok('終了画面：稼働開始日を初期表示・終了日は今日', (await pg.locator('label.fld', { hasText: '稼働開始日' }).locator('button.dt').innerText()).includes('12/15') && !(await pg.locator('label.fld', { hasText: '管理終了日' }).locator('button.dt').innerText()).includes('日付を選択'));
  ok('最終月の着地と目標を自動表示', await has('最終月の着地と目標') && await has('着地 10.0件／目標 12件'));
  await byText('管理を終了する', 'main button');
  ok('未入力→理由・総評を知らせる', (await pg.innerText('#toast')).includes('終了の理由') && (await pg.locator('.miss').count()) === 2);
  await pg.locator('label.fld', { hasText: '終了の理由' }).locator('select').selectOption({ label: '異動' }); await w();
  for (const [l, v] of [['総評', '架空の確認用。質問の型が定着した'], ['強み', '質問の後に待てる'], ['残課題', '紹介依頼'], ['効果のあった支援', '毎朝のロープレ']]) {
    const t = pg.locator('label.fld', { hasText: l }).first().locator('textarea'); await t.fill(v); await t.dispatchEvent('change'); await w();
  }
  await byText('管理を終了する', 'main button');
  ok('確認ダイアログ', (await pg.locator('.mdl').count()) === 1);
  await byText('管理を終了する', '.mdl button');
  ok('管理終了に移る', (await pg.evaluate(() => location.hash)) === '#ended' && (await pg.locator('a.box', { hasText: NAME }).count()) === 1);
  await pg.locator('#f_ui_er').selectOption('quit'); await w();
  ok('理由で絞り込み（退職→0件）', (await pg.locator('a.box').count()) === 0);
  await pg.locator('#f_ui_er').selectOption('transfer'); await w();
  ok('理由で絞り込み（異動→1件）', (await pg.locator('a.box', { hasText: NAME }).count()) === 1);
  await pg.locator('#f_ui_er').selectOption(''); await w();
  await pg.goto(BASE + '#status'); await w(); await toList();
  const f1 = (await pg.locator('.chip.focus').textContent()).replace(/\s+/g, '');
  ok(`今週の一覧と件数から消える（重点 ${f0}→${f1}）`, (await pg.locator('.tr', { hasText: NAME }).count()) === 0 && f0.startsWith('3名') && f1.startsWith('2名'));
  await pg.goto(BASE + '#boxes'); await w();
  ok('新人の箱からも外れる', (await pg.locator('a.box', { hasText: NAME }).count()) === 0);
  await pg.goto(BASE + '#ended'); await w();
  await pg.locator('a.box', { hasText: NAME }).click(); await w();
  ok('箱の中身と終了時の記録が読める', await has('管理終了の記録') && await has('質問の型が定着した') && await has('指導の記録'));
  // 管理に戻す
  await byText('管理に戻す', 'main button');
  await byText('管理に戻す', '.mdl button');
  ok('管理に戻る', await has('管理を終了する') && !(await has('管理終了の記録')));
  await pg.goto(BASE + '#status'); await w(); await toList();
  const f2 = (await pg.locator('.chip.focus').textContent()).replace(/\s+/g, '');
  ok('今週の一覧と件数に戻る', (await pg.locator('.tr', { hasText: NAME }).count()) === 1 && f2.startsWith('3名'));
  const sw = await pg.evaluate(() => document.documentElement.scrollWidth);
  ok(`横スクロールなし（${sw}px）`, sw <= width);
  await ctx.close();
}

/* ---------- 3) 箱の編集と、管理終了の取り消し ---------- */
async function archive(b) {
  const ctx = await b.newContext({ viewport: { width: 1280, height: 900 } });
  const pg = await ctx.newPage();
  const { w, has, ok, byText } = mk(pg, '箱の編集・終了の取り消し');
  await pg.goto(BASE + '#trainee-t03'); await w();
  await pg.locator('main a', { hasText: '編集' }).click(); await w();
  await pg.locator('label.fld', { hasText: '所属' }).locator('select').selectOption({ label: '営業部（2課）' }); await w();
  await byText('変更を保存');
  await pg.locator('details.bmore > summary').click(); await w();
  ok('箱から編集して保存', (await pg.innerText('#toast')).includes('更新しました') && (await pg.innerText('main')).includes('営業部（2課）'));
  await byText('管理を終了する', 'main a');
  const st = await pg.locator('label.fld', { hasText: '強み' }).locator('textarea').inputValue();
  ok('引き継ぎ下書きを初期値に転記（千葉）', st.includes('次回訪問日') && await has('引き継ぎの下書きから転記しました'));
  await pg.locator('label.fld', { hasText: '終了の理由' }).locator('select').selectOption({ label: '独り立ち' }); await w();
  const t = pg.locator('label.fld', { hasText: '総評' }).locator('textarea'); await t.fill('架空の確認用'); await t.dispatchEvent('change'); await w();
  await byText('管理を終了する', 'main button'); await byText('管理を終了する', '.mdl button');
  ok('終了直後に「元に戻す」', (await pg.locator('#undoBtn').count()) === 1 && (await pg.locator('a.box', { hasText: '千葉 海斗' }).count()) === 1);
  await pg.locator('#undoBtn').click(); await w();
  await pg.goto(BASE + '#boxes'); await w();
  ok('元に戻すで箱に戻る', (await pg.locator('a.box', { hasText: '千葉 海斗' }).count()) === 1);
  await pg.goto(BASE + '#ended'); await w();
  ok('空の管理終了に次の一手を表示', await has('新人の箱で「管理を終了する」を押すと'));
  await ctx.close();
}

/* ---------- 画面の決まり：青いボタンは1つまで、記号・注記なし ---------- */
async function design(b, width) {
  const ctx = await b.newContext(width < 600 ? { viewport: { width, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 } : { viewport: { width, height: 900 } });
  const pg = await ctx.newPage();
  const { w, ok } = mk(pg, `画面の決まり 幅${width}`);
  const look = async (name) => {
    const r = await pg.evaluate(() => {
      const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
      const prim = [...document.querySelectorAll('main .btn:not(.ghost)')].filter(vis).map((e) => e.innerText.trim());
      return { prim, sym: (document.body.innerText.match(/[■□★☆→※◆●]/g) || []) };
    });
    ok(`${name}: 青いボタン${r.prim.length}個（${r.prim.join('・')}）・記号なし${r.sym.length ? '（' + r.sym.join('') + '）' : ''}`, r.prim.length <= 1 && !r.sym.length);
  };
  for (const h of ['status', 'boxes', 'ended', 'add-trainee', 'trainee-t01', 'trainee-t03', 'end-t01', 'targets', 'forecasts', 'cases']) { await pg.goto(BASE + '#' + h); await w(); await look(h); }
  await pg.goto(BASE + '#mtg'); await w();
  for (const k of ['s1', 's2', 's3', 's4', 's5', 's6']) { await pg.locator(`.steps [data-k=${k}]`).click(); await w(); await look('mtg-' + k); }
  await pg.locator('button', { hasText: 'MTGを開始' }).first().click(); await w();
  for (const k of ['s1', 's2', 's3', 's4', 's5', 's6']) { await pg.locator(`.steps [data-k=${k}]`).click(); await w(); await look('MTG中-' + k); }
  const nav = await pg.locator('.snav a').allInnerTexts();
  ok(`メニュー5つ（${nav.join('・')}）`, nav.join('・') === '今週・週次MTG・新人の箱・管理終了・教育事例集');
  await ctx.close();
}

/* ---------- 6) 一覧を下にスクロールしても行が隠れない（PC1280・スマホ390） ---------- */
async function scrollCover(b, width) {
  const ctx = await b.newContext(width < 600 ? { viewport: { width, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 } : { viewport: { width, height: 900 } });
  const pg = await ctx.newPage();
  const { w, ok } = mk(pg, `スクロール 幅${width}`);
  for (const [h, sel] of [['status', '.tbl .tr b'], ['targets', '.tbl .tr b'], ['forecasts', '.tbl .tr b'], ['boxes', '.box .bn'], ['ended', '.box .bn']]) {
    await pg.goto(BASE + '#' + h); await w();
    const max = await pg.evaluate(() => document.documentElement.scrollHeight - innerHeight);
    const bad = []; let n = 0, seen = 0;
    for (let y = 0; y <= max + 10; y += 10) {
      await pg.evaluate((y) => window.scrollTo(0, y), y);
      const r = await pg.evaluate((sel) => {
        // 見える範囲：上の固定タブの下から、下の保存ボタンの帯（ある画面だけ）の上まで
        const nb = Math.max(0, document.querySelector('.snav').getBoundingClientRect().bottom); const out = []; let c = 0;
        const st = document.querySelector('main .stick'); const bot = st ? Math.min(innerHeight, st.getBoundingClientRect().top) : innerHeight;
        document.querySelectorAll(sel).forEach((e) => {
          if (!e.offsetParent) return; const r = e.getBoundingClientRect();
          if (r.top < nb || r.bottom > bot) return; c++;
          const hit = document.elementFromPoint(r.left + 4, r.top + r.height / 2);
          if (!(hit && (hit === e || e.contains(hit)))) out.push(e.textContent.trim());
        });
        return { out, c };
      }, sel);
      n++; seen += r.c; if (r.out.length) bad.push(`${y}:${r.out.join('/')}`);
    }
    ok(`${h}: ${n}か所のスクロール位置で、画面に見えている名前が他の表示に隠れない${bad.length ? '（' + bad.slice(0, 4).join(' | ') + '）' : ''}`, !bad.length && (seen > 0 || h === 'ended'));
  }
  await ctx.close();
}

/* ---------- 7) 上部メニューと表の行が重ならない（スクロール0〜1500を50刻み）・教育事例集の0件表示 ---------- */
async function menuOverlap(b, width) {
  const ctx = await b.newContext(width < 600 ? { viewport: { width, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 } : { viewport: { width, height: 900 } });
  const pg = await ctx.newPage();
  const { w, ok, has } = mk(pg, `メニュー 幅${width}`);
  for (const h of ['status', 'forecasts', 'targets', 'boxes', 'cases']) {
    await pg.goto(BASE + '#' + h); await w();
    const bad = []; let rows = 0;
    for (let y = 0; y <= 1500; y += 50) {
      await pg.evaluate((y) => window.scrollTo(0, y), y);
      const r = await pg.evaluate(() => {
        const m = document.querySelector('.snav').getBoundingClientRect(); const out = []; let c = 0;
        document.querySelectorAll('main .tr, main .box, main .case, main .card').forEach((e) => {
          if (!e.offsetParent) return; const r = e.getBoundingClientRect();
          if (r.bottom <= 0 || r.top >= innerHeight) return; c++;
          if (m.bottom > 0 && r.top < m.bottom - 0.5 && r.bottom > m.top + 0.5) out.push((e.querySelector('b,.bn') || e).textContent.trim().slice(0, 10));
        });
        return { out, c, y: scrollY };
      });
      rows += r.c; if (r.out.length) bad.push(`${y}:${r.out.join('/')}`);
    }
    ok(`${h}: スクロール0〜1500（50刻み）でメニューと行が重ならない${bad.length ? '（' + bad.slice(0, 4).join(' | ') + '）' : ''}`, !bad.length && rows > 0);
  }
  await pg.goto(BASE + '#cases'); await w();
  await pg.fill('#cq', 'ありえない検索語'); await pg.locator('#cq').dispatchEvent('input'); await w();
  ok('教育事例集：0件のとき次の一手を表示', await has('条件に合う事例はありません。検索語や絞り込みを変えてください。'));
  await ctx.close();
}

/* ---------- 8) 週報：約束と結果（PC1280・スマホ390） ---------- */
async function weekly(b, width) {
  const mob = width < 600;
  const ctx = await b.newContext(mob ? { viewport: { width, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 } : { viewport: { width, height: 900 } });
  const pg = await ctx.newPage();
  const { w, ok, has } = mk(pg, `週報 幅${width}`);
  const NAME = '堀 美咲';
  const chipN = async () => +(await pg.locator('.chip.nores b').innerText());
  // 週次MTG：重点の人を開くと最初に先週の約束と結果
  await pg.goto(BASE + '#mtg'); await w();
  await pg.locator('.steps [data-k=s3]').click(); await w();
  const order = await pg.evaluate(() => { const a = document.querySelector('.lastp'), c = document.querySelector('.cmp'); return !!a && !!c && !!(a.compareDocumentPosition(c) & Node.DOCUMENT_POSITION_FOLLOWING); });
  ok('週次MTG：先週の約束と結果が最初、その下で今週の約束を決める', order && await has('今週の約束を決める'));
  // 今週：結果未入力の件数とラベル。約束の欄を押すと週報へ
  await pg.goto(BASE + '#status'); await w();
  const n0 = await chipN();
  const rowH = pg.locator('.tr', { hasText: NAME });
  ok(`今週：件数カード「結果未入力」${n0}名・${NAME}に結果未入力ラベル`, n0 === 4 && (await rowH.locator('.pr').innerText()).includes('結果未入力'));
  await rowH.locator('.pr').click(); await w();
  ok('約束の欄を押すとその人の週報へ', (await pg.evaluate(() => location.hash)) === '#trainee-t08' && (await pg.locator('main .wrep').count()) === 1);
  const now = pg.locator('.rep.now');
  ok('最上部の要約（目標・着地予測・差・4週の達成数）', await has('今月の目標') && await has('現在の着地予測') && await has('目標との差') && /4週で 約束\d+件中 できた\d+・一部\d+・できなかった\d+/.test(await pg.locator('.rsum').innerText()));
  ok('過去4週分の行（新しい週が上）', (await pg.locator('.rep header b').allInnerTexts()).slice(0, 4).join('|') === '12/14（月）の週|12/7（月）の週|11/30（月）の週|11/23（月）の週');
  ok('先週の約束3件・期限超過の赤ラベル', (await now.locator('.rl').count()) === 3 && (await now.locator('.rl .bd.bad', { hasText: '期限超過' }).count()) === 3);
  // 結果を入れずに確定→未入力の約束に移動
  await now.locator('button', { hasText: 'この週を確定' }).click(); await w();
  ok('結果がそろうまで確定できず、未入力の約束に移動', (await now.locator('.seg.res.miss').count()) === 3 && (await pg.evaluate(() => document.activeElement && document.activeElement.classList.contains('res'))) && (await pg.innerText('#toast')).includes('結果が未入力'));
  // 3件の結果
  const vs = ['できた', '一部', 'できなかった'];
  for (let i = 0; i < 3; i++) {
    const cell = now.locator('.rm:not(.rn)').nth(i);
    await cell.locator('.seg.res button', { hasText: new RegExp('^' + vs[i] + '$') }).click(); await w();
    if (i === 1) { const t = now.locator('.rm:not(.rn)').nth(1).locator('input'); await t.fill('3回中1回'); await t.dispatchEvent('change'); await w(); }
  }
  ok('3件の結果を選ぶと期限超過が消える', (await now.locator('.rl .bd.bad').count()) === 0 && (await now.locator('.seg.res button.on').count()) === 3);
  // 今週の約束を2件
  const addP = async (what, who) => {
    const f = now.locator('.padd');
    const t = f.locator('label.fld', { hasText: '何を' }).locator('input'); await t.fill(what); await t.dispatchEvent('change'); await w();
    await f.locator('label.fld', { hasText: '誰が' }).locator('select').selectOption({ label: who }); await w();
    await f.locator('button', { hasText: '約束を追加' }).click(); await w();
  };
  await addP('架空の確認用：打診を1日3回以上する', '本人');
  await addP('架空の確認用：同行1回で打診を確認する', '主担当（原）');
  ok('今週の約束を2件追加', (await now.locator('.rr .pi').count()) === 2 && (await now.locator('.rr').innerText()).includes('主担当（原）・12/18（金）まで'));
  await now.locator('button', { hasText: 'この週を確定' }).click(); await w();
  ok('確定できる', (await pg.locator('.rep.now header').innerText()).includes('確定済み'));
  ok('確定後は「翌週へ進める」が青いボタン', (await pg.locator('main .btn:not(.ghost)').allInnerTexts()).join('') === '翌週へ進める');
  await pg.locator('main button', { hasText: '翌週へ進める' }).click(); await w();
  const now2 = pg.locator('.rep.now');
  const left = await now2.locator('.rl').allInnerTexts();
  ok('翌週へ進めると、今週の約束2件が先週の約束に移る', (await now2.locator('header').innerText()).includes('12/21（月）の週') && left.length === 2 && left[0].includes('打診を1日3回以上する') && left[1].includes('同行1回で打診を確認する'));
  ok('前の週の行は確定済みで、結果が読める', (await pg.locator('.rep').nth(1).innerText()).includes('確定済み') && (await pg.locator('.rep').nth(1).innerText()).includes('3回中1回'));
  // 今週画面に結果未入力
  await pg.goto(BASE + '#status'); await w();
  const n1 = await chipN();
  ok(`翌週の今週画面に「結果未入力」が出る（${n1}名）`, (await pg.locator('#weekSel').inputValue()) === '2026-12-21' && n1 === 1 && (await pg.locator('.tr', { hasText: NAME }).locator('.pr').innerText()).includes('結果未入力'));
  await pg.locator('.tr', { hasText: NAME }).locator('.pr').click(); await w();
  for (let i = 0; i < 2; i++) { await pg.locator('.rep.now .rm:not(.rn)').nth(i).locator('.seg.res button', { hasText: /^できた$/ }).click(); await w(); }
  await pg.goto(BASE + '#status'); await w();
  ok('結果を入れると今週画面の結果未入力が消える', (await chipN()) === 0 && !(await pg.locator('.tr', { hasText: NAME }).locator('.pr').innerText()).includes('結果未入力'));
  await pg.goto(BASE + '#trainee-t08'); await w();
  const sw = await pg.evaluate(() => document.documentElement.scrollWidth);
  ok(`週報に横スクロールなし（${sw}）`, sw <= width);
  if (mob) {
    const o = await pg.evaluate(() => { const r = document.querySelector('.rep.now'); const y = (s) => r.querySelector(s).getBoundingClientRect().top; return y('.h1') < y('.h2') && y('.h2') < y('.h3'); });
    ok('スマホは「先週の約束」「結果」「今週の約束」を縦3段', o);
  } else {
    const o = await pg.evaluate(() => { const r = document.querySelector('.rep.now'); const x = (s) => r.querySelector(s).getBoundingClientRect().left; return x('.h1') < x('.h2') && x('.h2') < x('.h3'); });
    ok('PCは3列', o);
  }
  await ctx.close();
}

/* ---------- 9) 通常管理の軽い週報と、生産性・目標件数による自動判定（PC1280・スマホ390） ---------- */
async function lightRep(b, width) {
  const mob = width < 600;
  const ctx = await b.newContext(mob ? { viewport: { width, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 } : { viewport: { width, height: 900 } });
  const pg = await ctx.newPage();
  const { w, ok, has } = mk(pg, `通常と要注意 幅${width}`);
  const chipN = async () => +(await pg.locator('.chip.nores b').innerText());
  const mainRow = (n) => pg.locator('.tbl .tr', { hasText: n });
  const liteRow = (n) => pg.locator('.lites .tr', { hasText: n });
  const back = async () => { if (mob && await pg.locator('.det .back').isVisible()) { await pg.locator('.det .back').click(); await w(); } };
  await pg.goto(BASE + '#status'); await w();
  ok('通常管理の人は一覧の下にまとめて表示', (await pg.locator('.lites .tr').count()) >= 5 && (await liteRow('城田 花音').count()) === 1 && (await mainRow('城田 花音').count()) === 0 && (await liteRow('千葉 海斗').count()) === 1);
  ok('通常の人は「結果未入力」の対象外（城田は結果未入力だが件数4名のまま）', (await chipN()) === 4 && !(await pg.locator('.lites').innerText()).includes('結果未入力'));
  const hT = await mainRow('堀 美咲').innerText(), iT = await mainRow('井上 陸').innerText();
  ok('判定理由の小ラベル（堀：生産性が基準未満、井上：生産性と目標件数の両方）', hT.includes('自動で要注意') && hT.includes('生産性が基準未満') && !hT.includes('目標件数に未達見込み') && iT.includes('生産性が基準未満') && iT.includes('目標件数に未達見込み'));
  const aT = await mainRow('浅野 遥人').innerText();
  ok('手動の重点管理は自動判定より優先（浅野は生産性が基準未満でも重点管理のまま）', aT.includes('重点管理') && !aT.includes('自動で要注意'));
  // 通常の人の週報：数字中心・結果が未入力でも確定できる
  await pg.goto(BASE + '#trainee-t10'); await w();
  ok('通常の週報：数字中心で、約束は任意', await has('通常管理のため、数字の確認が中心です') && (await pg.locator('.rtrend > div').count()) >= 2 && (await pg.locator('.rep.now header').innerText()).includes('通常管理：入力は任意'));
  ok('通常の週報：過去の約束は「詳しく」にたたむ', (await pg.locator('details[data-k="rep-t10"] .rep').count()) >= 1 && !(await pg.locator('details[data-k="rep-t10"]').getAttribute('open')));
  await pg.locator('.rep.now button', { hasText: 'この週を確定' }).click(); await w();
  ok('通常の週報：結果が未入力でも確定できる', (await pg.locator('.rep.now header').innerText()).includes('確定済み'));
  await pg.locator('.rep.now button', { hasText: '確定を取り消す' }).click(); await w();
  // 着地予測が目標を下回ると自動で要注意に上がり、結果が必須になる
  await pg.goto(BASE + '#status'); await w();
  await liteRow('城田 花音').click(); await w();
  const fc = pg.locator('.det label.fld', { hasText: '着地予測（件）' }).locator('input');
  await fc.fill('4'); await fc.press('Tab'); await w(); await back();
  const jT = await mainRow('城田 花音').innerText();
  ok(`着地予測を目標未満にすると自動で要注意に上がり、小ラベルが出る（結果未入力 ${await chipN()}名）`, (await liteRow('城田 花音').count()) === 0 && jT.includes('自動で要注意') && jT.includes('目標件数に未達見込み') && jT.includes('結果未入力') && (await chipN()) === 5);
  await pg.goto(BASE + '#trainee-t10'); await w();
  await pg.locator('.rep.now button', { hasText: 'この週を確定' }).click(); await w();
  ok('要注意に上がると通常の週報入力（結果必須）に切り替わる', !(await pg.locator('.rep.now header').innerText()).includes('確定済み') && (await pg.locator('.rep.now .seg.res.miss').count()) === 3 && (await pg.locator('.rsum').innerText()).includes('自動で要注意'));
  // 生産性の基準値：全員の値と新人ごとの上書き
  await pg.goto(BASE + '#targets'); await w();
  const setV = async (loc, v) => { await loc.fill(v); await loc.press('Tab'); await w(); };
  await setV(pg.locator('.tr', { hasText: '千葉 海斗' }).locator('input[id$=pstd_per_t03]'), '0.9');
  await pg.goto(BASE + '#status'); await w();
  const cT = await mainRow('千葉 海斗').innerText();
  ok('新人ごとの基準値で上書き（千葉を0.9にすると生産性が基準未満で要注意）', cT.includes('自動で要注意') && cT.includes('生産性が基準未満'));
  await pg.goto(BASE + '#targets'); await w();
  await setV(pg.locator('.pstd input'), '0.3');
  await setV(pg.locator('.tr', { hasText: '千葉 海斗' }).locator('input[id$=pstd_per_t03]'), '');
  await pg.goto(BASE + '#status'); await w();
  const iT2 = await mainRow('井上 陸').innerText();
  ok('全員の基準値を0.3にすると、井上の生産性の理由が消える（目標件数の理由は残る）', !iT2.includes('生産性が基準未満') && iT2.includes('目標件数に未達見込み') && (await liteRow('千葉 海斗').count()) === 1);
  // 手動指定を優先・自動判定に戻す
  await liteRow('千葉 海斗').click(); await w();
  await pg.locator('.det .seg button', { hasText: '要注意' }).click(); await w();
  ok('手動で要注意にすると自動判定より優先', (await pg.locator('.det').innerText()).includes('手動で指定しています'));
  await pg.locator('.det button', { hasText: '自動判定に戻す' }).click(); await w(); await back();
  ok('「自動判定に戻す」で通常に戻る', (await liteRow('千葉 海斗').count()) === 1);
  await ctx.close();
}

/* ---------- 4) スマホ幅390：押しやすさ・文字の大きさ・横スクロール ---------- */
function probe() {
  const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden'; };
  const small = [...document.querySelectorAll('button,a.btn,a.lnk,input:not([type=checkbox]),select,textarea,summary,.tog,.qchip')].filter(vis)
    .filter((e) => e.getBoundingClientRect().height < 44).map((e) => (e.className || e.tagName) + ':' + (e.innerText || e.value || '').slice(0, 12));
  const tiny = [...document.querySelectorAll('input,select,textarea')].filter(vis).filter((e) => parseFloat(getComputedStyle(e).fontSize) < 16).map((e) => e.id);
  const num = [...document.querySelectorAll('input[data-t=num]')].filter((e) => e.getAttribute('inputmode') !== 'decimal').length;
  return { sw: document.documentElement.scrollWidth, small, tiny, num };
}
async function mobile(b) {
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
  const pg = await ctx.newPage();
  const { w, ok } = mk(pg, 'スマホ390');
  const views = ['status', 'boxes', 'ended', 'add-trainee', 'edit-t01', 'end-t01', 'targets', 'forecasts', 'mtg', 'cases', 'trainee-t01'];
  for (const h of views) {
    await pg.goto(BASE + '#' + h); await w();
    const r = await pg.evaluate(probe);
    const txt = await pg.innerText('body');
    ok(`${h}: 時間・所要分の表記なし`, !/\d+\s*(分|秒)|〜\s*\d+\s*分/.test(txt));
    ok(`${h}: 横スクロールなし(${r.sw}) 44px未満${r.small.length} 16px未満${r.tiny.length} 数字欄${r.num} ${r.small.slice(0, 3).join(' ')}`, r.sw <= 390 && !r.small.length && !r.tiny.length && !r.num);
  }
  // 週次MTGの各手順も確認
  await pg.goto(BASE + '#mtg'); await w();
  for (const k of ['s1', 's2', 's3', 's4', 's5', 's6']) {
    await pg.locator(`.steps [data-k=${k}]`).click(); await w();
    const r = await pg.evaluate(probe);
    ok(`mtg-${k}: 横スクロールなし(${r.sw}) 44px未満${r.small.length} 16px未満${r.tiny.length} ${r.small.slice(0, 3).join(' ')}`, r.sw <= 390 && !r.small.length && !r.tiny.length);
  }
  await ctx.close();
}


/* ---------- 5) 依頼書との差分の修正（PC幅1280・スマホ幅390） ---------- */
async function fixes(b, width) {
  const mobile = width < 600;
  const ctx = await b.newContext(mobile ? { viewport: { width, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : { viewport: { width, height: 900 }, deviceScaleFactor: 2 });
  const pg = await ctx.newPage();
  const { w, has, ok } = mk(pg, `修正 幅${width}`);
  const shot = async (name, loc) => { if (!process.env.SHOTS) return; if (loc) { await loc.evaluate((e) => e.scrollIntoView({ block: 'center' })); await pg.waitForTimeout(100); } await pg.screenshot({ path: path.join(process.env.SHOTS, `${name}-${width}.png`) }); };
  const chips = async () => (await pg.locator('.chips').textContent()).replace(/\s+/g, '');
  const CHIPS = ['7名未達見込み', '2名重点選定済み', '1件検証待ち', '0件期限超過', '2名着地予測未入力'];
  await pg.goto(BASE + '#status'); await w();
  const c0 = await chips();
  ok('件数カードが修正前と同じ（7・2・1・0・2）', CHIPS.every((x) => c0.includes(x)));

  // 修正1・2：試した新人と、複数人の判定。追記欄は閉じない
  await pg.goto(BASE + '#cases'); await w();
  const card = () => pg.locator('article.case', { hasText: '初回訪問で' });
  const scopeTxt = async () => (await card().locator('header').innerText());
  const isOpen = async () => card().locator('details').evaluate((d) => d.open);
  await card().locator('summary').click(); await w();
  await card().locator('button', { hasText: '試した結果を追加' }).click(); await w();
  ok('修正2 追加しても追記欄が開いたまま', await isOpen());
  const row = () => card().locator('.trial').last();
  ok('修正1 未選択の行に案内', (await row().innerText()).includes('試した新人を選ぶと、複数人での確認として数えます'));
  const opts = await row().locator('label.fld', { hasText: '試した新人' }).locator('option').allInnerTexts();
  ok('修正1 選択肢にもとの新人（藤井）を含まない', opts.length === 15 && !opts.some((o) => o.includes('藤井')));
  await row().locator('label.fld', { hasText: '結果' }).locator('select').selectOption('improved'); await w();
  ok('修正2 結果を選んでも開いたまま', await isOpen());
  ok('修正1 新人未選択＋改善あり→1人で改善した方法', (await scopeTxt()).includes('1人で改善した方法'));
  await row().locator('label.fld', { hasText: '試した新人' }).locator('select').selectOption({ label: '馬場 優花（新人B）' }); await w();
  ok('修正1 新人を選ぶ→複数人で効果を確認', (await scopeTxt()).includes('複数人で効果を確認') && await isOpen());
  await shot('cases', row());
  await pg.locator('#f_ui_cout').selectOption('multi'); await w();
  ok('修正1 絞り込み「複数人で効果確認」に出る', (await pg.locator('article.case').count()) === 1 && (await card().count()) === 1);
  await pg.locator('#f_ui_cout').selectOption(''); await w();
  await row().locator('label.fld', { hasText: '試した新人' }).locator('select').selectOption(''); await w();
  ok('修正1 新人を外す→1人に戻る', (await scopeTxt()).includes('1人で改善した方法'));
  await pg.locator('#f_ui_cout').selectOption('multi'); await w();
  ok('修正1 絞り込みからも外れる', (await pg.locator('article.case').count()) === 0);
  await pg.locator('#f_ui_cout').selectOption(''); await w();
  await row().locator('label.fld', { hasText: '試した新人' }).locator('select').selectOption({ label: '馬場 優花（新人B）' }); await w();
  await row().locator('label.fld', { hasText: '結果' }).locator('select').selectOption('none'); await w();
  ok('修正1 結果を改善なし→1人に戻る', (await scopeTxt()).includes('1人で改善した方法'));
  await card().locator('button', { hasText: '試した結果を追加' }).click(); await w();
  await row().locator('label.fld', { hasText: '試した新人' }).locator('select').selectOption({ label: '馬場 優花（新人B）' }); await w();
  await row().locator('label.fld', { hasText: '結果' }).locator('select').selectOption('partial'); await w();
  ok('修正1 同じ新人に一部改善→複数人（同じ新人は1人と数える）', (await scopeTxt()).includes('複数人で効果を確認'));
  const fac = card().locator('label.fld', { hasText: '要因' }).locator('textarea');
  await fac.fill('型にして毎日口に出した'); await fac.dispatchEvent('change'); await w();
  await card().locator('label.fld', { hasText: 'マニュアル反映状況' }).locator('select').selectOption('検討中'); await w();
  const memo = row().locator('label.fld', { hasText: 'メモ' }).locator('input');
  await memo.fill('同じ型で改善'); await memo.dispatchEvent('change'); await w();
  ok('修正2 要因・反映状況・メモを入れても開いたまま', await isOpen());
  ok('修正1 事例の本文に個人名なし', !(await card().locator('dl').innerText()).includes('馬場'));

  // 修正3：着地予測の検証
  await pg.goto(BASE + '#status'); await w();
  const L = () => pg.locator('.lst .tr', { hasText: '林田 結衣' });
  const lRow0 = await L().textContent();
  await L().click(); await w();
  const fc = () => pg.locator('.det label.fld', { hasText: '着地予測（件）' });
  const put = async (v) => { const i = fc().locator('input'); await i.fill(v); await i.press('Tab'); await w(); };
  await put('-3');
  ok('修正3 -3は保存しない・メッセージ', (await fc().locator('input').inputValue()) === '' && (await fc().innerText()).includes('着地予測は0以上の数字で入力してください'));
  ok('修正3 一覧と未達見込み7名は変わらない', (await L().textContent()) === lRow0 && (await chips()).includes('7名未達見込み'));
  await shot('forecast-error', fc());
  await pg.reload(); await w();
  ok('修正3 再読込後も保存されていない', (await chips()).includes('2名着地予測未入力'));
  if (!(await fc().count())) { await L().click(); await w(); }
  await put('abc');
  ok('修正3 数字以外も保存しない', (await fc().locator('input').inputValue()) === '' && (await fc().innerText()).includes('0以上の数字'));
  await put('999');
  ok('修正3 999は保存し注意を出す', (await fc().locator('input').inputValue()) === '999' && (await fc().innerText()).includes('目標に比べて大きい値です。入力を確認してください'));
  await put('12.5');
  ok('修正3 小数12.5は保存', (await fc().locator('input').inputValue()) === '12.5' && (await L().textContent()).includes('12.5件'));
  await put('');
  ok('修正3 空欄→未入力に戻る', (await chips()).includes('2名着地予測未入力'));

  // 修正4・5：引き継ぎ下書き
  for (const [id, nm] of [['t03', '千葉'], ['t07', '五十嵐'], ['t15', '小田'], ['t06', '藤井']]) {
    await pg.goto(BASE + '#trainee-' + id); await w();
    const t = await pg.locator('#hoText').inputValue();
    const filled = ['強み：', '残課題：', '効果のあった支援：'].some((k) => { const m = t.split('\n').find((l) => l.startsWith(k)); return m && !/：(なし|未設定)/.test(m); });
    ok(`修正4 ${nm}の下書きに中身あり・「■」なし`, filled && !t.includes('■') && !t.includes('履歴から抽出できる記録がありません'));
    if (id === 't07') await shot('handover', pg.locator('#hoText'));
  }
  await pg.goto(BASE + '#trainee-t02'); await w();
  await pg.goto(BASE + '#status'); await w();
  await pg.selectOption('#weekSel', '2026-12-21'); await w();
  await pg.goto(BASE + '#trainee-t02'); await w();
  const bt = await pg.locator('#hoText').inputValue().catch(() => '');
  ok('修正4 材料がない人は「手で記入してください」', bt.includes('過去の指導記録がないため、下書きできません。手で記入してください'));
  // 追加：翌週は前週の値を薄く表示
  await pg.goto(BASE + '#status'); await w();
  if (await pg.locator('.det .back').isVisible()) { await pg.locator('.det .back').click(); await w(); }
  await pg.locator('.lst .tr', { hasText: '浅野 遥人' }).click(); await w();
  const ip = fc().locator('input');
  ok('追加 翌週の入力欄に前週の値を薄く表示', (await ip.inputValue()) === '' && (await ip.getAttribute('placeholder')).includes('前週 8.0件（未確定の参考）'));
  await shot('nextweek', fc());
  // 追加：決定事項の初期値（実施期限＝MTG日の1週間後、効果の確認日＝翌週のMTG日）
  await pg.selectOption('#weekSel', '2026-12-14'); await w();
  await pg.locator('button', { hasText: 'MTGを開始' }).first().click(); await w();
  await pg.locator('.steps [data-k=s3]').click(); await w();
  await pg.waitForTimeout(500);
  const exp = await pg.evaluate(() => { const S = JSON.parse(localStorage.getItem('merveille-weekly-mtg:v1')); const d = S.weeks['2026-12-14'].startedAt.slice(0, 10); const m = d >= '2026-12-14' && d <= '2026-12-20' ? d : '2026-12-17'; const x = new Date(m + 'T00:00'); x.setDate(x.getDate() + 7); return `${x.getMonth() + 1}/${x.getDate()}（${'日月火水木金土'[x.getDay()]}）`; });
  const due = await pg.locator('label.fld', { hasText: '実施期限' }).locator('button.dt').innerText();
  const vd = await pg.locator('label.fld', { hasText: '効果の確認日' }).locator('button.dt').innerText();
  ok(`追加 実施期限・効果の確認日の初期値（${due}／${vd}、想定 ${exp}）`, due === exp && vd === exp);
  // 修正5：タブの帯と固定表示が重ならない
  await pg.evaluate(() => window.scrollTo(0, 1200)); await w();
  const ov = await pg.evaluate(() => { const n = document.querySelector('.snav').getBoundingClientRect().bottom; const f = document.querySelector('.fixed').getBoundingClientRect().top; return [n, f]; });
  ok(`修正5 重点対象の固定欄がメニューに重ならず画面内に見える（メニュー下端${Math.round(ov[0])}・固定欄${ov[1]}）`, ov[1] >= Math.max(0, ov[0]));
  await shot('mtg-s3');
  if (!mobile) {
    await pg.goto(BASE + '#status'); await w();
    await pg.evaluate(() => window.scrollTo(0, 700)); await w();
    const r = await pg.evaluate(() => { const n = document.querySelector('.snav').getBoundingClientRect().bottom; const th = document.querySelector('.lst .th'); return [n, getComputedStyle(th).position, document.querySelector('.det').getBoundingClientRect().top]; });
    ok(`修正5 一覧の見出しは固定せず一緒にスクロールし、詳細はメニューに重ならない（メニュー下端${Math.round(r[0])}・見出し${r[1]}・詳細${r[2]}）`, r[1] !== 'sticky' && r[1] !== 'fixed' && r[2] >= Math.max(0, r[0]));
    await shot('status-scrolled');
  }
  const sw = await pg.evaluate(() => document.documentElement.scrollWidth);
  ok(`横スクロールなし（${sw}）`, sw <= width);
  await ctx.close();
}

(async () => {
  const b = await chromium.launch();
  await scenes(b);
  await accept(b, 1280);
  await accept(b, 390);
  await archive(b);
  await mobile(b);
  await design(b, 1280);
  await design(b, 390);
  await fixes(b, 1280);
  await fixes(b, 390);
  await scrollCover(b, 1280);
  await scrollCover(b, 390);
  await menuOverlap(b, 1280);
  await menuOverlap(b, 390);
  await weekly(b, 1280);
  await weekly(b, 390);
  await lightRep(b, 1280);
  await lightRep(b, 390);
  await b.close();
  console.log(`\n結果：OK ${pass} / NG ${fail}`);
  console.log('画面のエラー', errs.length ? errs : 'なし');
  process.exit(fail || errs.length ? 1 : 0);
})();
