---
name: exploratory-test
description: リブトークの探索的テストの、サービスに固有の部分。探索的テストの Issue を進めるとき、リブトークをローカルで起動してブラウザで探索するとき、探索担当のサブエージェントにリブトークの起動の手順と勘所を渡すときに使う。探索担当に渡すパス、起動の手順と勘所を持つ。
---

# 探索的テスト (リブトーク)

進め方の指針 (準備、探索担当の回し方、後片付け、起票の進め方、探索担当への共通の指示) は、nagiyu-platform の [`exploratory-test`](https://github.com/nagiyu/nagiyu-platform/blob/develop/.claude/skills/exploratory-test/SKILL.md) スキルにある。nagiyu-platform を `add_repo` で足し (読み取りだけでよい)、develop ブランチのそのスキルを読んで進める。このスキルは、指針の言う「サービスのスキル」にあたる。

記号の意味は次のとおり。

- `<ROOT>`: リポジトリルート
- `<W>`: web に割り当てたポート

## 探索担当に渡すパス

| 記号 | 値 |
|---|---|
| `<web ディレクトリ>` | `<ROOT>/web` |
| `<docs ディレクトリ>` | `<ROOT>/docs` |
| `<CI ワークフロー>` | `<ROOT>/.github/workflows/check.yml` |

## 起動の手順

起動の形は、指針の共通の指示の「起動手順」の手順 3 を基本にし、ここでは「事前のビルド」と「`.env.test` に足す環境変数」だけを書く。足した環境変数は `.env.test` の値より優先される。

事前のビルド: `npm run build --workspace=@nagiyu/livetalk-core`

偽のサーバーは要らない。DB はインメモリに差し替える。

- 起動時の環境変数に `TZ=Asia/Tokyo` を足し、本番の ECS とそろえる。生活サイクルなどの時刻の判定は、コードが日本時間を明示して求めるので、`TZ` には頼らない。
- `.env.test` に足す: `USE_IN_MEMORY_DB=true`、`VOICEVOX_URL=http://127.0.0.1:59999` (実在しない宛先にして外に出ないようにする)。OpenAI のキーは無いので、チャットの実 API は常にエラーになる。

## 勘所

- Live2D と sprite の画像は、本番では CloudFront 経由の S3 なので、ローカルでは 404 になる (ひよりは描画されない)。
- 同意は一度 POST すると保持される。リセットはサーバーの再起動か、`/api/consent` の GET のモック。利用者が固定なので、ブラウザのコンテキストを作り直しても引き継がれる。`DELETE /api/account` を通すと、同意も消える。
- チャットは `page.route('**/api/chat')` で NDJSON を返せば、text / sentence (base64 の WAV) / safety / lifecycle / error / done を再現できる。音声つきはアゲハ (`?character=ageha`) で見る。
- 記憶とノートは `/api/memory` と `/api/notes` の GET / DELETE をモックする。一覧は正規表現 (`/\/api\/memory(\?.*)?$/` など) で当てる。glob の `'**/api/memory'` は、クエリ付きの URL に当たらない。admin は `x-test-user-roles: livetalk-admin` で `/status` が開く。
- 失敗した chat も、レートリミット (1 分 10 回) を消費する。画面の確認はモックで行う。
- `DELETE /api/memory/:id` は、OpenAI のキーが無いと 500 になる。削除の画面は `**/api/memory/*` のモックで確かめる。
- 同意モーダルのチェックボックスは `data-testid` が効かない。`getByRole('checkbox').nth(i)` で取る。
- 同じ `web/` では、`next dev` は 1 つしか起動できない (Next.js が `.next/dev/lock` を取る)。探索担当を複数体で回すときは、担当ごとに作業ディレクトリへ `core`・`web`・`batch` を複製し (`node_modules` は `cp -al` でハードリンクにする)、そこで起動する。
- `next dev` は StrictMode なので、画面を開いたときの GET が 2 回ずつ飛ぶ。`/api/consent` などのモックを呼ばれた回数で分けると、2 回目で食い違う。送信の有無などの状態で分ける。
- Playwright で `/_next/hmr` の WebSocket を塞ぐと、画面が hydrate せず、API が呼ばれない。HMR は塞がない。
- Live2D の `/assets/cubism-core/live2dcubismcore.min.js` は 404 で、console.error に `Event` が出る。`**/assets/cubism-core/**` を空の JS で返しても、代わりに `[Live2DCanvas] ライブラリのロードに失敗しました Error: Could not find Cubism 4 runtime` が出る。ログを見るときは `Live2D` を含む行を除く。
- キャラは `localStorage['livetalk:selectedCharacterId']` に JSON の文字列 (`'"ageha"'`) で入れると選べる。ホーム画面追加の案内は `localStorage['livetalk-install-snoozed-at']` に `Date.now()` を入れると出ない。
- 第一声は `/api/push/first-word*` (キャラごと)、`/api/push/consumed`、`/api/push/pending` (配列) をモックして作る。
- AudioContext は `addInitScript` でサブクラスに差し替えてインスタンスを集めると、`suspend()` などを操作できる。音声つきの応答は、自作の短い WAV を base64 にして `sentence` で返せば再生できる。
- `OPENAI_API_KEY` にダミーを入れると、LLM を呼ばない経路 (存在しない記憶の削除など) を確かめられる。`ERROR_EVENTS_TABLE_NAME` にダミーを入れると、エラーの報告の保存の失敗がサーバーのログに出る。どちらもインメモリの DB では外へ出ない。
- `/api/push/test` は、購読が 0 件なら外へ送らない。購読を作ると、Push のサービスへ実際に送ってしまうので、購読の登録とテスト通知を組み合わせない。
- `OPENAI_API_KEY` にダミー、`OPENAI_BASE_URL` に届かない宛先 (`http://127.0.0.1:59999/v1`) を入れると、チャットの実際の経路を外へ出さずに通せる。セーフティのキーワード、レートリミット、ロックの 429 はそのまま確かめられる。通常の発言は、リトライのため約 15 秒かかってから error になる。
- `page.route` の fulfill では、NDJSON を一度にしか返せない。少しずつ流すときは、`addInitScript` で `window.fetch` を包み、`/api/chat` だけ `ReadableStream` を返す。
- headless の Chromium では、context に `notifications` の権限を与えても `Notification.permission` が `denied` になる。通知のトグルは、`addInitScript` で `permission` と `requestPermission` を差し替えて見る。
- ヘッダーのボタンは `header button` の中から選ぶ。名前で `getByRole('button')` を引くと、Next の開発用のボタンに当たることがある。
- ブラウザのタイムゾーンは UTC になる。日付を日本時間で見るときは、context に `timezoneId: 'Asia/Tokyo'` を付ける。
- ヘッダーのメニューのリンクは素の `<a>` で、遷移のたびにページを読み直す。キャラなど localStorage の状態は `addInitScript` で入れておく。
- 利用者の Profile は、`POST /api/consent` (`{"termsAgreed":true,"privacyAgreed":true,"ageVerified":true}`) で作れる。`/api/study-status` のお試しの期間などは、これで確かめられる。

### 勘所の足し方

探索担当が返す「このサービスを探索するときの勘所」のうち、次回の手戻りを減らすものを、この節に足す。コードや既存の E2E を読めば分かることは足さない。足すときは、探索的テストの Issue の対応として、このファイルを変える Draft の PR を出す。
