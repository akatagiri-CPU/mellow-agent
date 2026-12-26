# AIと壁打ちする（ai-server）

週次面談の「AIと壁打ちする」を動かす小さなサーバーです。課題・解決策と翌週のアクションプランを1回でまとめて見ます。アクションプランが未記入なら深掘りと次の行動を決める問いかけを、記入済みなら書き直し案まで返します。外部のライブラリは使いません。

## 用意すること（Renderの画面）

1. New から Web Service を選び、このリポジトリをつなぐ。名前は `merveille-weekly-mtg-ai` にする（画面側の初期の接続先が `https://merveille-weekly-mtg-ai.onrender.com` のため）
2. Root Directory は `prototypes/merveille-weekly-mtg/ai-server`、Build Command は `npm install`、Start Command は `npm start`、Health Check Path は `/healthz`、Instance Type は Free を選ぶ
3. Environment に下の環境変数を入れる。鍵はコードやチャットに書かない
4. 実際のURLが上の名前と違うときは、画面側で `window.AI_API_URL` にそのURLを入れる

| 環境変数 | 内容 | 初期値 |
|---|---|---|
| `OPENAI_API_KEY` | OpenAIの鍵（必須） | なし |
| `OPENAI_MODEL` | 使うモデル | `gpt-4o-mini` |
| `MONTHLY_LIMIT` | 1か月に使える回数 | `300` |
| `ALLOWED_ORIGIN` | 使ってよいサイト。複数はカンマで区切る | アプリの公開URLと手元の開発用 |

Render側で Content-Security-Policy を登録済みの場合は、`connect-src` に `https://merveille-weekly-mtg-ai.onrender.com` を足します。足さないと、画面からの送信をブラウザが止めます。

## 費用と守りで知っておくこと

- Renderは無料枠で動きますが、OpenAIの利用料は使った分だけかかります。OpenAIの管理画面で、必ず利用額の上限を決めてください
- 回数はサーバーの中で数えています。無料枠のサーバーが止まったり入れ替わったりすると0に戻るため、`MONTHLY_LIMIT` だけでは費用の上限になりません
- ログインの確認はしていません。送信元のサイトだけを確かめるので、URLを知る人が送信元を偽って直接使うことは防げません
- 登録済みの氏名は、画面側で仮IDに置き換えてから送ります。登録していない人（お客様など）の名前は見分けられないため、欄に書かないでください
- OpenAIには `store: false` を付けて送ります。不正利用の確認などのためにOpenAI側で一時的に残るかどうかは、OpenAIの規約を確認してください

## 確認

`node --test server.test.mjs`（OpenAIにはつながず、代わりの返答で確かめます）
