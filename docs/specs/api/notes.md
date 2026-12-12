---
sources:
  - web/src/app/api/notes/route.ts
  - web/src/app/api/notes/[id]/route.ts
  - web/src/app/api/notes/constants.ts
  - web/src/lib/notes/serializer.ts
  - web/src/lib/notes/note-id.ts
sources_hash: 36356e7f80bbe8e546a2230a53470836accebd1209c1f8cd12cd62bdf0ac4273
---

# ノート API

[ノート](../term/note.md)の一覧と、1 件の詳細。閲覧だけで、作る・変える・消す API はない。

## エンドポイント

| メソッド | パス | 権限 |
|---|---|---|
| GET | `/api/notes` | ログインしていること |
| GET | `/api/notes/{id}` | ログインしていること |

## 入力と出力

- 一覧の問い合わせ `characterId` は任意で、省略すると `hiyori`。出力は `{ notes: [{ id, subject, sharedAt }] }` を、贈った日時 (`sharedAt`) の新しい順で返す。本文は含めない
- 詳細は `{ note: { id, subject, sharedAt, headline, webFacts, sources } }`
    - `headline` は贈った時点の手紙の文面で、変わらない
    - `webFacts` と `sources` は、参照先の[話題](../term/topic.md)の今の [WEB fact](../term/web-fact.md)から、開くたびに作る。`webFacts` は観測日時の新しい順に 10 件までで、`sources` はその 10 件の出典だけから作る。`sources` は重複を除き、`http` か `https` の URL だけを残す
    - 参照先の話題を読めなかったときは、`headline` だけを返す (失敗は Admin へ報告する)
- `id` は、ノートの保存位置を URL に載せられる形 (base64url) にしたもの。利用者の部分はセッションで決まる

## エラー

| 条件 | 状態 | `error` |
|---|---|---|
| `characterId` が登録外、または使えない (一覧) | 400 | `INVALID_CHARACTER` |
| `id` の形が違う (詳細) | 400 | `INVALID_ID` |
| ノートがない (詳細) | 404 | `NOT_FOUND` |
| 読み取りの失敗 | 500 | `FETCH_FAILED` |

- 未ログインは 401。形は [API のエラー応答](../term/api-error.md)

## つながり

```mermaid
flowchart TD
    S1[ノート一覧画面] --> A[ノート API]
    S2[ノート詳細画面] --> A
    A --> N[(ノート)]
    A -->|詳細だけ| T[(話題と WEB fact)]
    B[集約バッチ] --> N
```
