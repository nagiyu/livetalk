---
sources:
  - web/src/app/HomePageClient.tsx
  - web/src/components/LiveCallButton.tsx
  - web/src/components/LiveCallAudio.tsx
  - web/src/components/LiveTranscript.tsx
  - web/src/components/SpriteCharacterCanvas.tsx
  - web/src/lib/characters/client-profiles.ts
  - web/src/lib/live-call/constants.ts
  - web/src/lib/live-call/client.ts
  - web/src/lib/live-call/delegation.ts
  - web/src/lib/live-call/events.ts
  - web/src/lib/live-call/metrics.ts
  - web/src/lib/live-call/transcript.ts
  - web/src/lib/live-call/useLiveCall.ts
sources_hash: 6161a6d03119fece73b45380bcc0c98af37318ab8f01554b2962723f4948f6f7
---

# 通話

通話で話せる[キャラクター](../term/character.md) (今は `ageha-live`) と、声で話す機能。専用の画面はなく、[ホーム画面](./home.md)の上で動く。ブラウザが GPT-Live と WebRTC でつながり、音声は OpenAI とのあいだを直接流れる。会話の中身は、[通話 API](../api/live.md)の頭脳が作る。

## 入口と表示の条件

- 選んでいるキャラクターが通話できるとき (クライアントのプロファイルの `liveCall` が真) だけ、ホーム画面の固定領域の入力欄の上に、ボタンが出る。通話できないキャラクターでは、ボタン・音声・文字起こし・エラーのどれも出ず、ホーム画面は変わらない
- 通話できるのは、`livetalk:admin` を持つ利用者と、同意が済んでいる利用者 ([同意](../term/consent.md))。同意の確認中は「通話する」を押せない。応答待ちのときも押せない
- クライアントのプロファイルの `liveCall` は、`core` の定義の `liveCall` と一致する (レジストリのテストで確かめる)

## 表示するもの

| 部分 | 通話の前 | 通話のあいだ | 切れたあと |
|---|---|---|---|
| ボタン | 「通話する」 | 「切る」(つないでいる最中も押せる) | 「通話する」 |
| 状態の文字 (キャラクターの描画の下と、会話の領域の先頭) | 待機中 | つないでいる / 通話中 / 待機 (standby) | 切れた |
| 会話の領域 | チャットの吹き出し | 通話の文字起こし | 通話の文字起こし (次に始めるまで残す) |
| 入力欄 | 使える | 使えない | 使える |
| キャラクター選択 | 使える | 使えない | 使える |
| キャラクターの描画 | 通常 | 受けた音声の音量で口が動く | 通常 |

- 文字起こしは、話し手ごとの吹き出しで並ぶ。利用者は「あなた」、キャラクターは短縮名。ターンの終わりのイベントは来ないため、話し手が変わったところで吹き出しを分け、同じ話し手のあいだは `delta` をそのままつなぐ。まだ何もないときは「話しかけると、ここに文字で出ます。」を出す
- 通話のエラーは、会話の領域に赤い文字で出す。つなげなかったときの文は次のとおり

| 失敗 | 文 |
|---|---|
| マイクを使えない (許可しない、マイクがない) | マイクを使えませんでした。ブラウザの設定でマイクを許可してください |
| 同意が有効でない (`CONSENT_REQUIRED`) | 通話の前に、利用規約への同意が必要です。あわせて同意のダイアログを開き直す |
| セッションを作れない (4xx、5xx、通信の失敗、形の違う応答) | 通話をつなげませんでした。しばらく待ってからもう一度お試しください |
| `session.started` が 15 秒来ない | 通話がつながりませんでした。しばらく待ってからもう一度お試しください |
| 通話中の `error` イベント | 通話でエラーが起きました (通話は続ける) |

- セーフティが発動したときは、ホーム画面と同じ「相談できる場所があるよ」のダイアログを、頭脳が返した相談先つきで出す ([セーフティ](../term/safety.md))

## 通話の始まりと終わり

```mermaid
sequenceDiagram
    participant U as 利用者
    participant P as 画面
    participant S as LiveTalk のサーバー
    participant O as GPT-Live
    U->>P: 「通話する」
    P->>P: AudioContext を resume、マイクを許可させる
    P->>P: 音声トラックとデータチャネル oai-events を付けて offer を作る
    P->>P: ICE の収集を待つ (3 秒まで)
    P->>S: POST /api/live/session
    S-->>P: sessionId と SDP answer
    P->>O: WebRTC (setRemoteDescription)
    O-->>P: session.started
    Note over P: 通話中
    U->>P: 「切る」
    P->>O: session.close
    O-->>P: session.closed (3 秒まで待つ)
    P->>P: トラックと接続を閉じる
    P->>S: POST /api/live/usage
```

- マイクの許可は、利用者の操作から取る。`session.start` は送らない。音声はデータチャネルではなく、音声トラックで流れる
- offer を作る前にデータチャネルを作る。後だと SDP にデータチャネルが入らない
- ICE の収集は、終わるまで待つ。3 秒で終わらなければ、集まった候補だけで offer を送る
- `session.started` が来るまでは「つないでいる」。来たときに通話の計測を始め、「通話中」にする。15 秒来なければ諦めて切れた状態にする
- 受けた音声 (`ontrack` の `MediaStream`) は、ホーム画面の `<audio autoplay>` の `srcObject` に付けて鳴らす
- 切るときは `session.close` を送り、`session.closed` を最大 3 秒待ってから、トラックと接続を閉じる。待ちの途中で閉じるのは、相手が応えないと通話を終えられなくなるのを避けるため
- 相手から切れたとき (接続が `failed` / `closed`、データチャネルが閉じる) は、待たずに閉じて切れた状態にし、計測を送る
- キャラクターが変わったときは、通話中なら切り、切れた状態なら通話の前に戻す
- 画面を離れるとき (`pagehide`) とアンマウントでは、`session.closed` を待たずに閉じる

## データチャネルの扱い

| 受けるイベント | 画面がすること |
|---|---|
| `session.started` | 通話中にする。計測を始める |
| `session.closed` | 切るときの待ちを終える |
| `session.input_transcript.delta` | 会話の領域に出す。頭脳に頼むために溜める |
| `session.output_transcript.delta` | 会話の領域に出す |
| `session.delegation.created` | 頼みを処理する (下の「頭脳に頼む」)。イベントに利用者の言葉は入っていない |
| `session.usage.updated` | 累計の `usage.seconds` を覚える (減る値は無視する) |
| `session.paused` | 「待機 (standby)」にする。standby の時間を数える |
| `session.resumed` | 「通話中」に戻す。active の時間を数える |
| `error` | エラーの文を出す。通話は続ける |

- JSON でないメッセージと、上にない種類 (`session.commentary.appended` など) は無視する

| 送るイベント | 内容 |
|---|---|
| `session.commentary.append` | `event_id` (呼ぶたびに別の UUID)、`delegation_id`、`content` (500 トークンまで) |
| `session.instructions.append` | 同じ形。セーフティのときだけ |
| `session.close` | 通話を終えるとき |

`session.thinking.append` を組み立てる関数も持つが、今の画面は送らない。

## 頭脳に頼む

`session.delegation.created` を受けるたびに、次を行う。

1. 溜めた利用者の発話を取り出し、溜めを空にする。前後の空白を除く。1,000 文字を超えるときは、末尾の 1,000 文字だけにする
2. 発話が空のときは、頭脳に頼まず、定型の文を commentary で返す ([通話 API](../api/live.md)は空の `text` を断るため)
3. 発話があれば、`POST /api/live/delegate` に `characterId`・`text`・`sessionId`・`delegationId` を送る
4. 応答を commentary で返す。長い `text` は、文の終わり (。！？改行) で区切り、1 回 400 文字以内に分けて、順に送る。日本語は 1 文字を最大 1 トークンと見積もり、上限 500 トークンの 8 割で区切る

| 頭脳の結果 | 画面が送るイベントと表示 |
|---|---|
| `safety` がない | `text` を commentary で返す |
| `safety` がある | 先に `session.instructions.append` で「以降は、返ってきた案内だけを、そのまま落ち着いて伝えてください。自分の言葉で内容を足したり、話題を広げたり、励ましの言葉を作ったりしないでください。」を足す。続けて `text` (安全の案内文) を commentary で返し、相談先をダイアログで出す |
| 失敗 (4xx、5xx、通信の失敗、形の違う応答、空の `text`) | 定型の文を commentary で返す。通話は続ける |

| 定型の文 | 使う場面 |
|---|---|
| ごめんね、うまく答えられなかった。もう一度話しかけてくれる? | 頭脳の失敗 |
| ごめんね、よく聞き取れなかった。もう一度言ってくれる? | 溜めが空 |

- 定型の文は、GPT-Live がキャラクターの口調で話す
- データチャネルが閉じていて送れないときは、何も送らない

## 計測

通話が始まってから終わるまでを、次のように数え、終わりに `POST /api/live/usage` へ送る。

| 項目 | 数え方 |
|---|---|
| `activeMs` / `standbyMs` | `session.started` から終わりまでを、`session.paused` と `session.resumed` で分ける。始まりは active |
| `usageSeconds` | 最後の `session.usage.updated` の累計。一度も来なければ 0 |
| `delegationCount` | `session.delegation.created` を受けた回数 (溜めが空で定型の文を返した分も数える) |
| `delegationLatenciesMs` | 頼み始めてから、最後の commentary を送るまで。失敗の定型の文を送るまでも数える。終わっていない頼みは入れない。1,000 件まで |
| `startedAt` / `endedAt` | `session.started` を受けた時刻と、終わりの時刻 (エポックのミリ秒) |

- `session.started` を受けなかった通話 (つなげなかった) は、送らない。1 回の通話で 1 回だけ送る
- 切るとき・相手から切れたときは、`fetch` (`keepalive: true`) で送る。送れなくても通話の終わりには影響しない
- 画面を離れるとき (`pagehide`) とアンマウントでは、閉じる最中の `fetch` を待てないため、`navigator.sendBeacon` で送る。受け付けなかったときは `keepalive` の `fetch` で送る

## 口パク

通話できるキャラクターは一枚絵 (sprite) で、受けた音声の音量から口を動かす。AudioBuffer の再生と同じ作りで、`AnalyserNode` の全周波数ビンの平均を 0〜1 に正規化し、開く 0.1、閉じる 0.05 のしきい値 (ヒステリシス) で口を開閉する。

- 受けた `MediaStream` は、`createMediaStreamSource` で analyser にだけつなぐ。出力 (destination) にはつながない。音は `<audio>` が鳴らすので、つなぐと二重に鳴る
- 受けた音声を `<audio>` で鳴らすのは、WebRTC の受信音声をメディア要素に付けないと流れないブラウザがあるため
- `AudioContext` は、「通話する」を押したときに、チャットと同じ仕組みで作って resume しておく
- 通話が終わると、analyser を外し、口を閉じる

## 理由

- **画面を専用にせず、ホーム画面の上に置く**。会話の領域・入力欄・相談先のダイアログ・キャラクターの描画を、チャットと同じ部品で使える。通話中だけ入力欄を止めるので、文字と声が同時に頭脳へ入ることはない
- **ボタンは入力欄の上に置く**。通話はテキストの入力を置き換える操作で、入力欄の近くにあると探しやすい。上の段は、キャラクター選択と勉強の札で埋まる
- **溜めが空の頼みは、頭脳に頼まず、定型の聞き返しで返す**。サーバーは空の `text` を断る (400)。頼みを無視すると、GPT-Live が結果を待ち続けるため、何かを返す。頭脳に頼んでも聞き取れていない発話に答えようがない
- **失敗は定型の文で返す**。通話は音声のやり取りで、無言が続くとすぐ不自然になる。通話を続けられる短い文を返せば、利用者がもう一度話しかけられる。エラーの内容は声で読み上げない
- **セーフティでは、先に指示を足してから案内を返す**。GPT-Live が案内を言い直すとき、自分の言葉を足すと、固定の案内文や相談先の言い方が変わる。案内だけを伝えるよう指示してから、案内を渡す
- **commentary を分けるのは、1 回 500 トークンの上限のため**。トークン数は、画面では数えず、文字数で見積もる。日本語は 1 文字が 1 トークン以下なので、見積もりが上限を超えない。8 割で区切るのは、見積もりのずれの余裕
- **計測は終わりに 1 回だけ送る**。通話中の送信は、通話の邪魔になる。画面を閉じても残るよう、閉じる最中は `sendBeacon` を使う
- **CSP と Permissions-Policy は足していない**。web のコード (`next.config.ts` とミドルウェア) は、CSP も `Permissions-Policy` も設定していないので、マイクと WebRTC の接続を止めるものがない。あとから足すときは、マイクと、WebRTC の接続・受信音声の再生を許す
