/**
 * ホーム画面追加のプロンプトイベント (`beforeinstallprompt`)。
 */
export interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

let listening = false;
let deferredPrompt: BeforeInstallPromptEvent | null = null;

/**
 * `beforeinstallprompt` を聞き始め、最新のイベントを保持する。何度呼んでも登録は 1 回。
 *
 * このイベントは案内の表示より前 (同意の前) に発火しうるため、案内の表示後に聞き始めると取りこぼす。
 * そのため案内の表示より前から呼んでおく。preventDefault しないとブラウザ標準のバナーが出て、
 * 自前のボタンから prompt() できなくなる。
 */
export function listenForInstallPrompt(): void {
  if (typeof window === 'undefined' || listening) {
    return;
  }
  listening = true;
  window.addEventListener('beforeinstallprompt', (e: Event) => {
    e.preventDefault();
    deferredPrompt = e as BeforeInstallPromptEvent;
  });
}

/**
 * 保持しているイベントを取り出して手放す。prompt() は 1 回しか使えないため、取り出したら保持しない。
 */
export function takeInstallPrompt(): BeforeInstallPromptEvent | null {
  const event = deferredPrompt;
  deferredPrompt = null;
  return event;
}

/** テスト用。モジュールの状態 (登録済みか・保持中のイベント) を初期化する。 */
export function resetInstallPromptForTest(): void {
  listening = false;
  deferredPrompt = null;
}
