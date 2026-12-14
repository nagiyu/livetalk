/**
 * @jest-environment node
 */
import { listenForInstallPrompt } from '@/lib/pwa/install-prompt';

// サーバー側の描画では window が無い。jsdom では window を消せないため、node の環境で確かめる
describe('install-prompt (window が無い環境)', () => {
  it('window が無ければ何もしない', () => {
    expect(typeof window).toBe('undefined');
    expect(() => listenForInstallPrompt()).not.toThrow();
  });
});
