---
sources:
  - core/src/entities/notification-event.entity.ts
  - core/src/constants.ts
  - web/src/app/api/push/first-word/route.ts
  - web/src/app/api/push/pending/route.ts
sources_hash: 4f34eb1deea6c50840ee265806f5ea6d789dd6585aa482c37040a11c81515874
---

# 通知の記録

キャラクターから利用者へ Web Push を送ったことの記録 (NotificationEvent)。通知バッチと、ステータス画面のテスト送信が書く。

## 説明

- 持ち物は、通知元のキャラクター、種別 (`normal` 平常、`critical` 重要)、題名、本文、元になった話題、返信の下書き (`suggestedReply`)、消化の日時
- 本文は、利用者がホーム画面を開いたときのキャラクターの「第一声」に使う。消化の日時があるものは、第一声にも未読の知らせにも出ない
- 30 日で自動削除する
- 1 日の上限や、反応のない通知を重ねたときの間隔の延長の数えは、この記録が元になる ([通知バッチ](../batch/notify.md))
