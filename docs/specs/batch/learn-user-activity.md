---
sources:
  - infra/lib/batch-stack.ts
  - batch/src/handlers/learn-user-activity.ts
  - batch/src/usecases/learn-user-activity.usecase.ts
  - core/src/usecases/learn-user-activity.usecase.ts
  - core/src/lifecycle/histogram.ts
  - core/src/lifecycle/adaptation.ts
  - core/src/repositories/dynamodb-lifecycle.repository.ts
sources_hash: 2d12fd15fc299f5533e195b07c423d3e282c8540ecd0c7160d2f0912149ffaa2
---

# 活動時間学習バッチ (learn-user-activity)

利用者がよく話しかける時間帯を過去の発話から求め、[活動時間プロファイル](../term/user-activity-profile.md)として保存し、キャラクターの就寝・起床時刻を少しずつ寄せるバッチ。[lifecycle](../term/lifecycle.md) を作るのも、このバッチだけである。

## 起点

- 週 1 回、日本時間の日曜 03:00 (EventBridge: `cron(0 18 ? * SAT *)`。UTC の土曜 18:00)
- 全利用者 × 全キャラクターを処理する。Lambda は最長 15 分

## 対象から外れる条件

| 条件 | 外れる範囲 |
|---|---|
| [同意](../term/consent.md)が有効でない利用者 | その利用者の全部 |
| 直近 30 日の利用者の発話が 5 件未満 | その組の全部 (lifecycle も作らない) |

キャラクターの発話は数えない。学習に必要な最低発話数は 5 件、見る期間は直近 30 日である。

## 処理

1 組ごとに、次の流れで進める。

```mermaid
flowchart TD
    U([利用者]) --> C{同意が有効}
    C -->|いいえ| X0([その利用者は対象外])
    C -->|はい| S([利用者 × キャラクター])
    S --> A{直近 30 日の発話が<br/>5 件以上}
    A -->|いいえ| X([対象外])
    A -->|はい| H[① 時間帯ごとに発話を数える]
    H --> P[② 朝と夜のピークを選ぶ]
    P --> L[③ lifecycle にプロファイルを保存]
    L --> W[④ 起床・就寝時刻を利用者に寄せる]
    W --> E([終了])
```

- **①**: 直近 30 日の利用者の発話を、日本時間の時 (hour) ごとに数える
- **②**: 同数なら範囲の早い時刻を選ぶ。範囲内に発話がなければ既定値にする

    | ピーク | 見る範囲 (日本時間) | 既定値 |
    |---|---|---|
    | 朝 | 5 時〜12 時 | 08:00 |
    | 夜 | 17 時〜翌 2 時 | 21:00 |

- **③**: プロファイルは朝、夜、発話数、学習日時。lifecycle がなければ、就寝 01:30・起床 09:30 の既定値で作る
- **④**: 目標は、起床 = 朝のピークの 1 時間前、就寝 = 夜のピークの 1.5 時間後
    - 現在の時刻から目標へ 3 割だけ近づける (0 時をまたぐ場合は短い側を回る)
    - 起床は 05:00〜12:00、就寝は 21:00〜翌 04:00 に収める

## 失敗したとき

- キャラクターごとの失敗は、他のキャラクターを続けながらログに残し、その利用者を失敗として数える
- 失敗した利用者がいても Lambda は失敗にしない
- Lambda 全体が例外で終わったときは、Admin にエラーとして届く ([エラー通知の経路](https://github.com/nagiyu/nagiyu-platform/blob/develop/docs/services/admin/specs/flow/error-notification.md))
- キャラクターや利用者ごとの失敗では例外を投げないので、Lambda の再試行が働くのは全体が例外で終わったときだけである。再試行と DLQ は[バッチの実行環境](../resource/batch-runtime.md)、監視は[監視](../resource/monitoring.md)にある

## つながり

```mermaid
flowchart TD
    EB[日曜 03:00 JST] --> L[learn-user-activity]
    M[(会話: 利用者の発話)] --> L
    L --> P[(lifecycle:<br/>活動時間プロファイルと<br/>起床・就寝時刻)]
    P -->|ピーク前後・就寝中の判定| AQ[勉強バッチ]
    P -->|通知する時間帯・就寝中の判定| NT[通知バッチ]
    L -->|Lambda 全体の失敗| A[Admin へエラー通知]
```
