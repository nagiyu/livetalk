---
sources:
  - web/public/manifest.json
  - web/public/sw.js
  - web/src/app/layout.tsx
  - web/src/middleware.ts
  - web/src/components/InstallGuide.tsx
  - web/src/lib/pwa/standalone.ts
  - web/src/lib/pwa/install-prompt.ts
  - web/src/lib/pwa/messages.ts
  - web/src/lib/home/useOnboarding.ts
  - web/src/components/NotificationPermission.tsx
sources_hash: bcdd7bdc39e835d515fa3ced8b8d6f6cc049e8eb69ba4874ef292a5fda91e9e1
---

# PWA

リブトークを、ホーム画面に追加して単独のアプリのように開き、Web Push を受け取るための仕組み。マニフェスト、Service Worker、その登録、ホーム画面への追加の案内からなる。オフラインでは動かない。

## 説明

### マニフェスト

`web/public/manifest.json` で配信し、`web/src/app/layout.tsx` の `metadata.manifest` が指す。

| 項目 | 値 |
|---|---|
| `name`、`short_name` | リブトーク |
| `start_url` | `/` |
| `display` | `standalone` |
| `background_color` | `#ffffff` |
| `theme_color` | `#1976d2` (`viewport.themeColor` も同じ) |
| `icons` | `/icon-192x192.png` (192 x 192)、`/icon-512x512.png` (512 x 512)。どちらも PNG で、`purpose` は `any maskable` |

- `layout.tsx` は、iOS のホーム画面用に `appleWebApp` (`capable: true`、タイトル「リブトーク」、ステータスバーは `default`) と、`icons.apple` (`/icon-192x192.png`) も出す

### Service Worker

`web/public/sw.js` が、次のイベントだけを扱う。

| イベント | 動き |
|---|---|
| `install` | すぐに有効にする (`skipWaiting`) |
| `activate` | 開いているページをすぐに制御下に置く (`clients.claim`) |
| `push` | 通知を出す。題名・本文・アイコン・バッジ・タグ・`requireInteraction`・`data` は、受け取った JSON の値を使い、無いものは既定 (題名「お知らせ」、本文「お知らせがあるよ」、アイコンとバッジは `/icon-192x192.png`、タグ `livetalk-notify`) にする。JSON でなければ、本文を受け取った文字列にする |
| `notificationclick` | 通知を閉じ、`data.url` (なければ `/`) を開く。開いているこのサービスのウィンドウがあれば、そこで `data.url` へ移して前面に出し、なければ新しいウィンドウで開く ([通知から会話への経路](../flow/notification-open.md)) |
| `notificationclose` | 何もしない |

- `fetch` のハンドラとキャッシュはない。ページや API の応答を保存しないので、オフラインには対応しない

### 登録

`layout.tsx` が、`@nagiyu/react` の `ServiceWorkerRegistration` を `resubscribe` 付きで置く。ページを開くたびに `/sw.js` を登録し、通知を許可済みなら、購読を作り直してサーバーへ送る (nagiyu/nagiyu-react の `docs/push-subscription.md`、nagiyu/nagiyu-browser の `docs/web-push.md`)。購読を受ける API は[Push 購読の API](../api/push.md)にある。

### 認証の対象から外すパス

`web/src/middleware.ts` の `matcher` は、次を認証 (ミドルウェア) の対象から外す。

- `/api` 配下 (各 API が自分で判定する。[権限とロール](./permission.md))
- `_next/static`、`_next/image`
- `favicon.ico`、`manifest.json`、`icon-192x192.png`、`icon-512x512.png`、`sw.js`

### ホーム画面への追加の案内

[ホーム画面](../screen/home.md)が、同意のあとに、案内を 1 つだけ出す。判定は `web/src/lib/home/useOnboarding.ts` が行う。

| 案内 | 出す条件 |
|---|---|
| ホーム画面への追加 | ホーム画面から開いた状態 (スタンドアロン) ではなく、案内を見送ってから 3 日たっている (見送りの記録がない場合も含む) |
| 通知の許可 | スタンドアロンで、Push に対応し、通知が許可されておらず、案内を見送ってから 3 日たっている |

- スタンドアロンかどうかは、`display-mode: standalone` のメディアクエリか、`navigator.standalone` で判定する (`web/src/lib/pwa/standalone.ts`)
- ホーム画面への追加の案内 (`InstallGuide.tsx`) は、端末で出し分ける
    - iOS (iPhone・iPad・iPod): 共有ボタンから「ホーム画面に追加」を選ぶ手順を示す
    - それ以外: 「ホーム画面に追加する」ボタンを出す。ブラウザが `beforeinstallprompt` を発火していればその確認を出し、していなければ、見送りとして記録せず、案内も閉じずに「ブラウザのメニューから「ホーム画面に追加」を選んでね」を添える
    - `beforeinstallprompt` は、案内が出る前 (同意の前) にも発火しうる。案内の部品を読み込んだ時点から `web/src/lib/pwa/install-prompt.ts` が受けて取っておき、ボタンで使う。確認は 1 つのイベントで 1 回しか出せないので、使ったら手放す
- 見送りの時刻は、ブラウザのローカルストレージ (`livetalk-install-snoozed-at`、`livetalk-notification-snoozed-at`) に残す (nagiyu/nagiyu-browser の `docs/local-storage.md`)。「あとでね」を押したとき、またはホーム画面への追加を受け入れたときに記録する

## 理由

- ホーム画面への追加を案内するのは、iOS では、ホーム画面に追加した PWA として開かないと Web Push を受け取れないためである。通知の許可の案内は、スタンドアロンで開いたときにだけ出す
