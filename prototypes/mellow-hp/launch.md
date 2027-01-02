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

mellow-jp.biz をそのまま使うには、ネームサーバーを Cloudflare に変える必要がある。このとき、メール用の設定を写し忘れるとメールが届かなくなる。

無料枠の上限と利用条件は変わるため、申し込む直前に公式ページで確認する。

## 置くファイル

採用した案のフォルダを、公開用フォルダの直下に置く。

| 公開用フォルダ | 元のファイル |
| --- | --- |
| index.html、hero.webp、hero-sp.webp、ogp.jpg | 採用した案のフォルダ |
| column/index.html | column/ |
| sitemap.xml、robots.txt | このフォルダ |

- 採用案の中の `../column/index.html` は `column/` に直す。
- 一覧ページ、concept.md、launch.md は公開しない。
- お問い合わせは、サーバーがなくても受けられる方法にする（メールのリンク、または外部の無料フォーム）。

## 切り替えの順番

1. 仮のURLで新しいHPを公開し、スマホとPCの実機で確認する。
2. DNS設定を移し、メールの送受信を確かめる。
3. mellow-jp.biz を新しいHPに向ける。http から https、www ありからなしへの転送も設定する。
4. 今のHPのURLのうち、なくなるページは近い内容のページへ転送する（301）。
5. Google Search Console に sitemap.xml を送る。
6. 表示、メール、問い合わせに問題がないことを確かめてから、今のHPを解約する。

## 参考（公式）

- Cloudflare Pages の独自ドメイン：https://developers.cloudflare.com/pages/configuration/custom-domains/
- Vercel の利用規約：https://vercel.com/legal/terms
- GitHub Pages の制限：https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits
