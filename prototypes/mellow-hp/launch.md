# 公開と移転の手順（下書き）

前提：今のHPを解約し、ドメイン mellow-jp.biz を新しいHPに移す。公開先は無料の静的ホスティング。

## 最初に確認すること

**今のHPを解約する前に、メールとドメインの契約を確認する。** 今のHPと同じ会社でまとめて契約している場合、解約と同時に次の2つが止まるおそれがある。

1. @mellow-jp.biz のメール
2. ドメイン mellow-jp.biz の契約そのもの

確認する項目

- [ ] ドメインをどの会社で契約しているか（要確認）
- [ ] メールをどの会社のサーバーで使っているか（要確認）
- [ ] HPだけを解約し、ドメインとメールを残せるか（要確認）
- [ ] 今のDNS設定の控え（とくにメール用の MX、TXT）
- [ ] 今のHPのページURL一覧（移転後の転送に使う）

## 公開先

第一候補は Cloudflare Pages。

| 候補 | 判断 | 理由 |
| --- | --- | --- |
| Cloudflare Pages | 第一候補 | HTML、CSS、JSだけのサイトをそのまま置け、独自ドメインを付けられる |
| Vercel 無料プラン | 使わない | 利用規約で、個人または非営利の利用に限られている |
| GitHub Pages | 使わない | 公式の説明で、事業サイトの無料の置き場所としての利用は想定外とされている |

mellow-jp.biz をそのまま使うには、ネームサーバーを Cloudflare に変える必要がある。**ネームサーバーを変える前に、MX、TXT（SPF、DKIM、DMARC）など、メール用の設定をすべて Cloudflare 側へ先に登録する。** 写し忘れるとメールが届かなくなる。

無料枠の上限と利用条件は変わるため、申し込む直前に公式ページで確認する。

## 置くファイル

採用案は A2-3 の3Dあり（2027年1月2日に確定）。公開するURLには `?no3d` を付けない。`a2-3/` の中身を、公開用フォルダの直下に置く。

| 公開用フォルダ | 元のファイル |
| --- | --- |
| index.html、hero.webp、hero-sp.webp、ogp.jpg、favicon.svg | a2-3/ |
| column/index.html | column/ |
| sitemap.xml、robots.txt | このフォルダ |

- 採用案の中の、コラムへのリンク（上部メニュー、スマホ用メニュー、ページ下部の3か所）は、`../column/index.html?from=a2-3` を `column/` に直す。`?from=` を残さない。
- 採用案の script のうち、「コラムへ、3Dなしの指定を引き継ぐ」の1行を消す。
- column/index.html の `../index.html`（ロゴとホームの2か所）は `../` に、「相談する」の `../index.html#contact` は `../#contact` に直す。公開用フォルダでは、これがトップページになる。
- column/index.html の最後にある「試作用」の script を消す。残すと、`?from=` 付きで開かれたときに、公開していない案のページへ進んでしまう。
- 一覧ページ、採用しなかった案、flat.jpg、form/、concept.md、launch.md は公開しない。
- お問い合わせは、ページの中のフォームで受ける。別の画面へ移すと、そこで離れる人が出るため。受け取りの作り方は下の「相談フォーム」。

## 相談フォーム

入力から送信まで、ページを移らずに終わる。受け取りは、会社のGoogleアカウントで動かす無料の Google Apps Script（`form/receive.gs`）が行い、スプレッドシートに残してメールで知らせる。

1. 会社のGoogleアカウントで script.google.com を開き、新しいプロジェクトに `form/receive.gs` の内容を貼り付けて保存する。
2. 関数に `setup` を選んで、1回だけ実行する。許可を求められたら許可する。準備ができたことを知らせるメールが届く。
3. 「デプロイ」から「新しいデプロイ」を選び、種類を「ウェブアプリ」、実行するユーザーを「自分」、アクセスできるユーザーを「全員」にする。「全員」を選べないときは、Google Workspace の管理者の設定を確かめる。
4. 表示されたウェブアプリのURL（`/exec` で終わる）を控える。
5. a2-3/index.html の `<form id="ask">` の `action` に、そのURLを入れる（2027年1月2日に接続済み）。スクリプトを直したときは「デプロイを管理」から同じデプロイを新しい版に更新する。新しいデプロイを作るとURLが変わるため、`action` も直す。
6. 仮のURLで公開した後、Googleにログインしていないブラウザとスマホから1件ずつ送り、画面の受付表示、メール、スプレッドシートの3つを確かめる。

## 切り替えの順番

1. 未確定の内容を片づける。
   - 代表紹介、進め方の期間、初回相談の条件、よくある質問にある「要確認」は、決まっていれば答えを入れ、決まっていなければ項目ごと外す（一覧は `concept.md` の最後）。同じ内容をJSON-LDの FAQPage にも反映する。
   - 公開後のページから相談フォームを送り、受け取れることを確かめる（下の「相談フォーム」）。
   - 「要確認」の文字がどのページにも残っていないことを確かめる。
2. 仮のURLで新しいHPを公開し、スマホとPCの実機で確認する。この時点では noindex を付けたままにする。
3. メール用の設定（MX、TXT など）を含む今のDNS設定を、すべて新しいDNSへ先に登録する。控えと見比べてからネームサーバーを変え、メールの送受信を確かめる。
4. 採用案の index.html と column/index.html から `<meta name="robots" content="noindex">` を外す。残すと検索結果に出ない。
5. mellow-jp.biz を新しいHPに向ける。http から https、www ありからなしへの転送も設定する。
6. 今のHPのURLのうち、なくなるページは近い内容のページへ転送する（301）。
7. Google Search Console に sitemap.xml を送る。
8. 表示、メール、問い合わせに問題がないことを確かめてから、今のHPを解約する。

## 参考（公式）

- Cloudflare Pages の独自ドメイン：https://developers.cloudflare.com/pages/configuration/custom-domains/
- Vercel の利用規約：https://vercel.com/legal/terms
- GitHub Pages の制限：https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits
