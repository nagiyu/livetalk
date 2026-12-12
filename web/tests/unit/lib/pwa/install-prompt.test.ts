import {
  listenForInstallPrompt,
  resetInstallPromptForTest,
  takeInstallPrompt,
} from '@/lib/pwa/install-prompt';

function fire() {
  const event = new Event('beforeinstallprompt', { cancelable: true });
  window.dispatchEvent(event);
  return event;
}

describe('install-prompt', () => {
  beforeEach(() => {
    resetInstallPromptForTest();
  });

  it('聞き始める前のイベントは保持しない', () => {
    fire();
    listenForInstallPrompt();
    expect(takeInstallPrompt()).toBeNull();
  });

  it('イベントを preventDefault して保持する', () => {
    listenForInstallPrompt();
    const event = fire();
    expect(event.defaultPrevented).toBe(true);
    expect(takeInstallPrompt()).toBe(event);
  });

  it('取り出したら手放す', () => {
    listenForInstallPrompt();
    fire();
    takeInstallPrompt();
    expect(takeInstallPrompt()).toBeNull();
  });

  it('何度呼んでも登録は 1 回', () => {
    const spy = jest.spyOn(window, 'addEventListener');
    listenForInstallPrompt();
    listenForInstallPrompt();
    const calls = spy.mock.calls.filter(([type]) => type === 'beforeinstallprompt');
    expect(calls).toHaveLength(1);
    spy.mockRestore();
  });

  it('window が無ければ何もしない', () => {
    const original = Object.getOwnPropertyDescriptor(globalThis, 'window');
    // @ts-expect-error サーバー側の実行を模す
    delete globalThis.window;
    try {
      expect(() => listenForInstallPrompt()).not.toThrow();
    } finally {
      Object.defineProperty(globalThis, 'window', original!);
    }
  });
});
