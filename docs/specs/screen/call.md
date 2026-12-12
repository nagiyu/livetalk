---
sources: []
unimplemented: true
---

# 通話画面

通話で話せる[キャラクター](../term/character.md) (今は `ageha-live`) と、声で話す画面。ブラウザが GPT-Live と WebRTC でつながり、音声は OpenAI とのあいだを直接流れる。会話の中身は、[通話 API](../api/live.md)の頭脳が作る。

## 通話の始まりと終わり

1. 利用者が通話を始める。マイクの許可を得て、`RTCPeerConnection` を作る。音声のトラックとデータチャネル `oai-events` を付けた SDP offer を作る
2. `POST /api/live/session` に SDP offer と `characterId` を送り、返った SDP answer を設定してつなぐ。`sessionId` を覚える
3. 通話中は、下の「データチャネルの扱い」に従う
4. 終わるとき (利用者が切る、接続が切れる、画面を閉じる) に、`POST /api/live/usage` へ計測を送る

## データチャネルの扱い

| 受けるイベント | 画面がすること |
|---|---|
| `session.input_transcript.delta` | 利用者の発話の文字起こしを、次の頼みのために溜める |
| `session.delegation.created` | イベントに利用者の言葉は入っていない。溜めた文字起こしを、`delegation.id` とともに `POST /api/live/delegate` へ送る。送ったら、溜めを空にする |
| `session.usage.updated` | 累計の `usage.seconds` を覚える |

| 頭脳の応答 | 画面が送るイベント |
|---|---|
| `safety` がない | `text` を `session.commentary.append` (`delegation_id` つき) で返す。1 回 500 トークンまで |
| `safety` がある | 定型の案内に切り替えるため、`session.instructions.append` で案内を足す。相談先 (`resources`) をダイアログで出す |
| 失敗 (4xx、5xx) | 通話を続けられる短い定型の文を `session.commentary.append` で返す |

- 口パクは、受けた音声の音量から動かす ([キャラクター](../term/character.md)の一枚絵と同じ方式)
- 計測は、通話中に次を数える: active と standby の時間、頼んだ回数、頼みごとごとの所要時間 (頼んでから commentary を返すまで)
