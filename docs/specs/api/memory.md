---
sources:
  - web/src/app/api/memory/route.ts
  - web/src/app/api/memory/[id]/route.ts
  - web/src/app/api/memory/constants.ts
  - web/src/lib/memory/memory-id.ts
  - web/src/lib/memory/serializer.ts
  - core/src/usecases/forget-self-fact.usecase.ts
sources_hash: 6e76107cc14e3250ebb1af42463301e6c600245e68d03a7160071800da75f18b
---

# 記憶 API

利用者についての[SELF fact](../term/self-fact.md)の一覧と、1 件ずつの削除 (忘却)。

## エンドポイント

| メソッド | パス | 権限 |
|---|---|---|
| GET | `/api/memory` | ログインしていること |
| DELETE | `/api/memory/{id}` | ログインしていること |

## 入力と出力

- GET の問い合わせ `characterId` は任意で、省略すると `hiyori`
- GET は `{ selfFacts: [{ id, topicId, subject, text, createdAt }] }` を、作成日時の新しい順で返す。`subject` は所属する[話題](../term/topic.md)の主題。WEB fact は含めない
- `id` は、SELF fact の保存位置 (キャラクター・話題・fact) を URL に載せられる形 (base64url) にしたもの。利用者の部分は、セッションの利用者で決めるので、他の利用者の分は指せない。DELETE のキャラクターは `id` に含まれ、問い合わせの `characterId` は読まない
- DELETE は SELF fact を物理削除し、残った fact から話題の要約を作り直す。成功は `{ deleted: true }`
- SELF fact がすでに消えていても、話題が残っていれば要約だけを作り直して成功にする (要約の作り直しに失敗した後の押し直し)
- 作り直すのは要約だけで、話題のほかの値 (主題・カテゴリ・care・座標・依頼文と依頼日時) は変えない

## エラー

| 条件 | 状態 | `error` |
|---|---|---|
| `characterId` が登録外、または使えない (GET) | 400 | `INVALID_CHARACTER` |
| `id` の形が違う (DELETE) | 400 | `INVALID_ID` |
| SELF fact も話題もない (DELETE) | 404 | `NOT_FOUND` |
| 読み取りの失敗 | 500 | `FETCH_FAILED` |
| 削除・要約の作り直しの失敗 | 500 | `DELETE_FAILED` |

- 未ログインは 401。形は [API のエラー応答](../term/api-error.md)

## つながり

```mermaid
flowchart TD
    S[記憶画面] --> A[記憶 API]
    A --> T[(話題と SELF fact)]
    A -->|削除のあと要約を作り直す| L[LLM]
    B[集約バッチ] --> T
```

## 理由

- **削除したらその場で要約を作り直す (決定的な忘却)**。話題の要約は SELF fact から作られるので、fact だけを消すと、要約に残った内容が以降の応答に出続ける。要約を即時に作り直せば、消した内容は応答にも要約にも残らない。LLM に「言うな」と指示して抑える方式は採らない。畳み終えた会話が復活しないことは、集約バッチのカーソルが前にしか進まないことで保たれる ([集約バッチ](../batch/consolidate-conversations.md))
- **会話の履歴 (Message) は消さない**。履歴を書き換えると、会話を改変された感じが出るため。履歴は 90 日で自動的に消える
- 残った fact が 0 件のときは、LLM を呼ばず、要約を空にする
- 書き込みが競合したら、話題を読み直して要約の作り直しからやり直す (3 回まで)
