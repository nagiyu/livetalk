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

- 起動時の環境変数に `TZ=Asia/Tokyo` を足す。本番の ECS は `TZ=Asia/Tokyo` で動いていて、ローカルは UTC のままだと、生活サイクルの時間帯が UTC で判定される。
- `.env.test` に足す: `USE_IN_MEMORY_DB=true`、`VOICEVOX_URL=http://127.0.0.1:59999` (実在しない宛先にして外に出ないようにする)。OpenAI のキーは無いので、チャットの実 API は常にエラーになる。

## 勘所

- Live2D と sprite の画像は、本番では CloudFront 経由の S3 なので、ローカルでは 404 になる (ひよりは描画されない)。
- 同意は一度 POST すると保持される。リセットはサーバーの再起動か、`/api/consent` の GET のモック。
- チャットは `page.route('**/api/chat')` で NDJSON を返せば、text / sentence (base64 の WAV) / safety / lifecycle / error / done を再現できる。音声つきはアゲハ (`?character=ageha`) で見る。
- 記憶とノートは `/api/memory` と `/api/notes` の GET / DELETE をモックする。admin は `x-test-user-roles: livetalk-admin` で `/status` が開く。
- 失敗した chat も、レートリミット (1 分 10 回) を消費する。画面の確認はモックで行う。
- `DELETE /api/memory/:id` は、OpenAI のキーが無いと 500 になる。削除の画面は `**/api/memory/*` のモックで確かめる。
- 同意モーダルのチェックボックスは `data-testid` が効かない。`getByRole('checkbox').nth(i)` で取る。

### 勘所の足し方

探索担当が返す「このサービスを探索するときの勘所」のうち、次回の手戻りを減らすものを、この節に足す。コードや既存の E2E を読めば分かることは足さない。足すときは、探索的テストの Issue の対応として、このファイルを変える Draft の PR を出す。
