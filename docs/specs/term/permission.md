---
sources:
  - web/src/middleware.ts
sources_hash: d6a41f8dc6963fc7bbe2988f285eb318ba9425093e44f3cc1096806c4556e310
---

# 権限とロール

リブトークは、ログインしていれば誰でも使える。管理者向けの機能だけを、ログインした利用者のロールが持つ権限 `livetalk:admin` で分ける。ロールの定義は nagiyu/nagiyu-common の `docs/roles-and-permissions.md` にある。

## 説明

| 条件 | できること |
|---|---|
| ログインしていること | 会話、記憶・ノートの閲覧、同意、通知の受け取り、退会など、利用者向けの機能すべて |
| `livetalk:admin` (ロール `livetalk-admin` が持つ) | ステータス画面、ステータス API、テスト通知の送信、管理者だけのキャラクター ([キャラクター](./character.md))、通話 API ([通話 API](../api/live.md)) |

- ページはミドルウェアがログインだけを確かめ、権限は見ない
    - 未ログインは、Auth サービスのサインインへ移す
    - `/legal/` 配下は、ログインしていなくても開ける
- `/api` 配下はミドルウェアを通らず、各 API が自分で判定する。未ログインは 401 (`UNAUTHORIZED`)、`livetalk:admin` を求める API で権限がなければ 403 (`FORBIDDEN`)。本文の形は [API のエラー応答](./api-error.md)
- ステータス画面は、ミドルウェアが通したあと、画面自身が `livetalk:admin` を確かめる。持たなければ「アクセス権限がありません」を出す
- 勉強の 1 日の回数は、`livetalk:operator` (運営者) と `livetalk:standard` (スタンダード) で区分を決める。使える機能は変わらない。区分と回数は[勉強バッチ](../batch/acquire.md)にある
