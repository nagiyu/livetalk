---
sources:
  - web/src/app/api/live/session/route.ts
  - web/src/app/api/live/delegate/route.ts
  - web/src/app/api/live/usage/route.ts
  - web/src/app/api/live/constants.ts
  - web/src/app/api/chat/guard.ts
  - web/src/app/api/chat/constants.ts
  - web/src/lib/characters/registry.ts
  - web/src/lib/server/chat-dependencies.ts
  - core/src/live-call/constants.ts
  - core/src/live-call/instructions.ts
  - core/src/live-call/usage.ts
  - core/src/live-call/live-session-client.ts
  - core/src/characters/ageha-live.ts
sources_hash: 74f846099d3d03b49729621b44a9b28b2739a39d85362ec0c9665a3da389c058
---

# 通話 API

[キャラクター](../term/character.md)と声で通話するための 3 つの API。OpenAI の GPT-Live ([OpenAI の使い方](../resource/openai.md)) にセッションを作らせ、会話の中身はチャットと同じ頭脳に任せ、終わりに計測を残す。

## エンドポイント

| メソッド | パス | 権限 | 役割 |
|---|---|---|---|
| POST | `/api/live/session` | `livetalk:admin` ([権限とロール](../term/permission.md)) | 通話のセッションを作り、SDP answer を返す |
| POST | `/api/live/delegate` | 同上 | 通話の頭脳。利用者の発話を会話に通し、応答の文を返す |
| POST | `/api/live/usage` | 同上 | 通話の終わりの計測をログに残す |

- 通話できるのは、キャラクターの定義に通話の設定 (`liveCall`) があるものだけ。今は `ageha-live` (声は `harema`)。登録のない ID、使えない ID、通話の設定のない ID は、3 つとも 400 `INVALID_REQUEST`
- 未ログインは 401。形は [API のエラー応答](../term/api-error.md)。想定していない例外は 500 `INTERNAL_ERROR`
- 通話の全体の流れ (音声は画面と OpenAI のあいだを直接流れる) は下の「つながり」にある

## セッションを作る

`POST /api/live/session`

| 項目 | 条件 |
|---|---|
| `sdp` | 必須。ブラウザが作った SDP offer。空でない文字列 |
| `characterId` | 必須。通話できるキャラクター |

- 成功は 200。`{ "sessionId": "<GPT-Live のセッション ID>", "sdp": "<SDP answer>" }`。`sessionId` は、後の 2 つの API に、そのまま渡す
- 入力を確かめたあと、利用者の[同意](../term/consent.md)が有効かを確かめる。有効でなければ 403 `CONSENT_REQUIRED`。同意を読めないときは通さず 500。ロックとレートリミットは使わない
- GPT-Live には、サーバーが API キーで `POST /v1/live/sessions` を呼ぶ。ブラウザに OpenAI の認証情報は渡さない
- OpenAI へ渡す設定

| 項目 | 値 |
|---|---|
| モデル | `gpt-live-1.1` |
| 声 | キャラクターの通話の設定 (`harema`) |
| `delegation` | `client` (頼みの結果は画面が返す)。`acknowledgement_delay_ms` は 600 |
| `wake_policy` | `speech` (無音が続くと推論を止め、話し始めると再開する) |
| `idle_timeout_s` | 20 |
| `safety_identifier` | 利用者 ID の SHA-256 (16 進数 64 桁)。利用者 ID はそのまま渡さない |
| `instructions` | キャラクターの性格・名前・口調に、通話の決まりを足したもの (下の「フロントの指示」) |

- 構造化ログ `[live-session]` に、`sessionId`・`userId`・`characterId` を出す。会話の本文と SDP は出さない
- OpenAI が失敗したときは、報告して 502 `UPSTREAM_ERROR`。SDK の自動の再試行は切り、セッションが二重に作られて課金されないようにする

### フロントの指示

GPT-Live が声に出す側 (フロント) への指示。キャラクターの定義 (チャットのシステムプロンプトと同じ性格・口調) をもとに組み立てる。

- 日本語で話す。口調と一人称を保つ。短い文で話し、記号や箇条書きは読み上げない
- 相槌・聞き返し・短い受け答えは自分で返してよい
- 内容のある返事 (質問への答え、相談、知識や記憶が要る話、話題を広げる返事) は、自分で作らず、必ず delegation で頼む
- delegation の結果 (commentary) が返ってきたら、その内容を、このキャラクターの口調で話す。中身を足したり削ったり、意味を変えたりしない。commentary に無い事実を作らない
- 待つあいだは短い相槌でつなぐ

## 頭脳に頼む

`POST /api/live/delegate`

| 項目 | 条件 |
|---|---|
| `characterId` | 必須。通話できるキャラクター |
| `text` | 必須。利用者の発話の文字起こし (画面が溜めたもの)。前後の空白を除いて 1〜1,000 文字 |
| `sessionId` | 必須。セッションを作ったときの値。ログの突き合わせに使う |
| `delegationId` | 必須。GPT-Live が頼んだときの ID。ログの突き合わせに使う |

- 成功は 200。`Cache-Control: no-store`。本文は JSON 1 つ

| 項目 | 内容 |
|---|---|
| `text` | 返す応答の文。出力の検査で止めたときは、元の応答ではなく差し替えの文 |
| `safety` | セーフティが発動したときだけ。`trigger` (`input_keyword` か `output_moderation`)、`resources` (相談先の一覧)、差し替えたときだけ `replacementText` |
| `lifecycle` | 生活サイクルの状態 `{ "state": "awake" か "sleeping" }`。通常の流れ (セーフティの固定文で終わらないとき) だけ付く |

- 中身は、チャットと同じ会話の処理 (想起・知識ゲート・ペルソナ・セーフティ・会話の保存) で作る ([チャット API](./chat.md))。違いは音声を作らないこと。声は GPT-Live が出す。応答は、流さず、最後まで集めて返す
- `safety.trigger` が `input_keyword` のときの `text` は、固定の案内文。LLM は使われていない
- 入力の検証、同意、ロック、レートリミットは、チャットと同じ関数を通る。順序は、入力 → 同意 → ロック → レートリミット。ロックとレートの枠は、チャットと共通 (同じ利用者の通話の頼みとチャットは、同時に 1 本まで)。上限は[チャット API](./chat.md)にある
- 構造化ログ `[live-delegate]` に、`sessionId`・`delegationId`・`userId`・`characterId`・`brainMs` (頭脳の所要時間、ミリ秒)・`safety` (発動したか) を出す。本文は出さない。頭脳のトークンは、これまでどおり `[llm-usage]` に出る

## 計測を残す

`POST /api/live/usage`

通話の終わりに、画面が数えた値を送る。

| 項目 | 条件 |
|---|---|
| `sessionId` | 必須。空でない文字列 |
| `characterId` | 必須。通話できるキャラクター |
| `usageSeconds` | 必須。GPT-Live の `session.usage.updated` の累計の `usage.seconds`。0 以上の数 |
| `activeMs` | 必須。推論が動いていた時間 (ミリ秒)。0 以上の数 |
| `standbyMs` | 必須。推論を止めていた時間 (ミリ秒)。0 以上の数 |
| `startedAt`, `endedAt` | 必須。通話の開始と終了の時刻 (エポックのミリ秒)。`endedAt` は `startedAt` 以上 |
| `delegationCount` | 必須。頼んだ回数。0 以上の整数 |
| `delegationLatenciesMs` | 必須。頼みごとの、頼んでから commentary を返すまでの時間 (ミリ秒) の配列。0 以上の数、1,000 件まで |

- 成功は 200。`{ "recorded": true }`。保存はしない (PoC のため、ログを集計の元にする)
- 構造化ログ `[live-usage]` に、受け取った値と、`delegationLatencyMaxMs`、料金の見積もり (`estimatedActiveUsd`・`estimatedStandbyUsd`・`estimatedTotalUsd`) を出す。見積もりは、active を 1 分 0.05 ドル、standby を 1 分 0.02 ドルとして、`activeMs` と `standbyMs` から計算する。セッションを作るときに先に課金される 15 秒分は含めない

## エラー

| 条件 | 状態 | `error` | API |
|---|---|---|---|
| 本文が JSON のオブジェクトでない、必須の項目が足りない・型が違う、`characterId` が通話できない、計測の値が範囲外 | 400 | `INVALID_REQUEST` | 3 つとも |
| `text` が空 (空白のみ) | 400 | `EMPTY_TEXT` | 頭脳 |
| `text` が 1,000 文字を超える | 400 | `TEXT_TOO_LONG` | 頭脳 |
| [同意](../term/consent.md)が有効でない | 403 | `CONSENT_REQUIRED` | セッション、頭脳 |
| 同じ利用者の別の呼び出しが処理中 | 429 | `CONCURRENT_REQUEST` | 頭脳 |
| 1 分または 1 時間の上限を超えた (`Retry-After` 付き) | 429 | `RATE_LIMIT_EXCEEDED` | 頭脳 |
| GPT-Live がセッションを作れなかった | 502 | `UPSTREAM_ERROR` | セッション |

- 権限がなければ 403 `FORBIDDEN`

## つながり

```mermaid
sequenceDiagram
    participant B as ブラウザ
    participant S as LiveTalk のサーバー
    participant O as GPT-Live
    B->>S: 1. POST /api/live/session (SDP offer)
    S->>O: POST /v1/live/sessions (API キー)
    O-->>S: セッション ID と SDP answer
    S-->>B: sessionId と SDP answer
    B<<->>O: 2. WebRTC (音声とデータチャネル oai-events)
    O->>B: session.delegation.created
    B->>S: 3. POST /api/live/delegate (溜めた文字起こし)
    S-->>B: 応答の文
    B->>O: session.commentary.append
    B->>S: 4. POST /api/live/usage (終わり)
```

呼び出し側 (画面) がデータチャネルでする手順は、[通話画面](../screen/call.md)にある。

## 理由

- **SDP をサーバーが中継し、ブラウザに鍵を渡さない**。ブラウザへ一時的な認証情報を配ると、ブラウザから好きな設定でセッションを作れてしまう。サーバーが API キーで作れば、モデル・声・指示・安全識別子をサーバーが固定でき、利用者の権限と同意の確認もサーバーで済む。音声そのものは中継しないので、サーバーの帯域や遅延は増えない
- **会話の頭脳はチャットの処理をそのまま使う**。想起・知識ゲート・セーフティ・会話の保存を通話にも効かせ、通話で足りない記憶やセーフティの抜けを作らないため。GPT-Live 側に事実を作らせず、頭脳の応答を言い直すだけにするのは、そのため。音声の合成は GPT-Live が声を出すので不要で、合成のクライアントを渡さない選択にした。何もしないクライアントを渡す案は、合成の失敗として記録・報告される作りと合わないため採らない
- **頭脳の応答は流さず集めて返す**。GPT-Live へ返す commentary は 1 回 500 トークンまでで、まとまった文として渡すほうが言い直しやすい
- **セーフティの発動は `safety` で別に返す**。フロントの GPT-Live が応答を言い直すと、固定の案内文や相談先の言い方が変わってしまう。呼び出し側が発動を見分けて、定型の案内に切り替えられるようにするため
- **ロックとレートの枠をチャットと共通にする**。通話の頼みも、LLM を呼ぶ 1 回の呼び出しで、利用額を膨らませる点がチャットと同じため。同意の確認だけで足りるセッション作成には、枠を使わない
- **`safety_identifier` は利用者 ID のハッシュにする**。OpenAI へは利用者を区別する値だけを渡し、利用者 ID を出さない。同じ利用者には同じ値になり、悪用の検知に使える
- **計測は保存せず、ログに出す**。見極めの期間の費用と待ち時間を集めるだけで、画面や集計の仕組みが要らない
