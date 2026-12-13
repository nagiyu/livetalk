import { renderHook, act } from '@testing-library/react';
import { useAudioContext } from '@/lib/audio/useAudioContext';

/** window.AudioContext をモック化し、cleanup 用のリストアを返す */
function setupMockAudioContext(state: 'suspended' | 'running' = 'suspended') {
  const mockResume = jest.fn().mockResolvedValue(undefined);
  const instance = { state, resume: mockResume };
  const MockAudioContext = jest.fn(() => instance);

  Object.defineProperty(window, 'AudioContext', {
    writable: true,
    configurable: true,
    value: MockAudioContext,
  });

  return { MockAudioContext, instance, mockResume };
}

/** window.AudioContext と window.webkitAudioContext を両方 undefined にする */
function removeAudioContext() {
  Object.defineProperty(window, 'AudioContext', {
    writable: true,
    configurable: true,
    value: undefined,
  });
  Object.defineProperty(window, 'webkitAudioContext', {
    writable: true,
    configurable: true,
    value: undefined,
  });
}

afterEach(() => {
  jest.clearAllMocks();
  removeAudioContext();
});

describe('useAudioContext', () => {
  describe('AudioContext 作成と resume', () => {
    it('初期値は audioContext が null', () => {
      const { result } = renderHook(() => useAudioContext());
      expect(result.current.audioContext).toBeNull();
    });

    it('ensureUnlocked 呼び出しで AudioContext が作成される（suspended 状態）', async () => {
      const { MockAudioContext, mockResume } = setupMockAudioContext('suspended');
      const { result } = renderHook(() => useAudioContext());

      await act(async () => {
        await result.current.ensureUnlocked();
      });

      expect(MockAudioContext).toHaveBeenCalledTimes(1);
      expect(result.current.audioContext).not.toBeNull();
      // suspended 状態なので resume が呼ばれる
      expect(mockResume).toHaveBeenCalledTimes(1);
    });

    it('AudioContext が running 状態のとき resume は呼ばれない', async () => {
      const { MockAudioContext, mockResume } = setupMockAudioContext('running');
      const { result } = renderHook(() => useAudioContext());

      await act(async () => {
        await result.current.ensureUnlocked();
      });

      expect(MockAudioContext).toHaveBeenCalledTimes(1);
      expect(mockResume).not.toHaveBeenCalled();
    });

    it('2 回目の ensureUnlocked では AudioContext を再生成しない', async () => {
      const { MockAudioContext, mockResume } = setupMockAudioContext('suspended');
      const { result } = renderHook(() => useAudioContext());

      await act(async () => {
        await result.current.ensureUnlocked();
      });
      await act(async () => {
        await result.current.ensureUnlocked();
      });

      // インスタンスは 1 回だけ作成される
      expect(MockAudioContext).toHaveBeenCalledTimes(1);
      // 2 回とも suspended 状態として mockResume が呼ばれる（インスタンスの state は変化しないモック）
      expect(mockResume).toHaveBeenCalledTimes(2);
    });
  });

  describe('webkitAudioContext フォールバック', () => {
    it('window.AudioContext が undefined のとき webkitAudioContext を使用する', async () => {
      const mockResume = jest.fn().mockResolvedValue(undefined);
      const instance = { state: 'suspended', resume: mockResume };
      const MockWebkitAudioContext = jest.fn(() => instance);

      removeAudioContext();
      Object.defineProperty(window, 'webkitAudioContext', {
        writable: true,
        configurable: true,
        value: MockWebkitAudioContext,
      });

      const { result } = renderHook(() => useAudioContext());

      await act(async () => {
        await result.current.ensureUnlocked();
      });

      expect(MockWebkitAudioContext).toHaveBeenCalledTimes(1);
      expect(mockResume).toHaveBeenCalledTimes(1);
      expect(result.current.audioContext).not.toBeNull();
    });
  });

  describe('AudioContext 不在環境', () => {
    it('AudioContext が利用不可の環境でもクラッシュしない', async () => {
      removeAudioContext();
      const { result } = renderHook(() => useAudioContext());

      await expect(
        act(async () => {
          await result.current.ensureUnlocked();
        })
      ).resolves.toBeUndefined();

      expect(result.current.audioContext).toBeNull();
    });

    it('AudioContext 不在環境では getContext が null を返す', async () => {
      removeAudioContext();
      const { result } = renderHook(() => useAudioContext());

      await act(async () => {
        await result.current.ensureUnlocked();
      });

      expect(result.current.getContext()).toBeNull();
    });
  });

  describe('getContext（同期参照）', () => {
    it('ensureUnlocked 前は getContext が null を返す', () => {
      setupMockAudioContext('suspended');
      const { result } = renderHook(() => useAudioContext());
      expect(result.current.getContext()).toBeNull();
    });

    it('ensureUnlocked 後は getContext が AudioContext インスタンスを返す', async () => {
      setupMockAudioContext('suspended');
      const { result } = renderHook(() => useAudioContext());

      await act(async () => {
        await result.current.ensureUnlocked();
      });

      expect(result.current.getContext()).not.toBeNull();
    });

    it('getContext と audioContext state は同じインスタンスを指す', async () => {
      setupMockAudioContext('running');
      const { result } = renderHook(() => useAudioContext());

      await act(async () => {
        await result.current.ensureUnlocked();
      });

      expect(result.current.getContext()).toBe(result.current.audioContext);
    });
  });

  describe('止まった AudioContext の再開', () => {
    /** ensureUnlocked で AudioContext を作り、state を書き換えられるインスタンスを返す */
    async function setupUnlocked(state: string) {
      const mockResume = jest.fn().mockResolvedValue(undefined);
      const instance = { state: 'running', resume: mockResume };
      Object.defineProperty(window, 'AudioContext', {
        writable: true,
        configurable: true,
        value: jest.fn(() => instance),
      });
      const hook = renderHook(() => useAudioContext());
      await act(async () => {
        await hook.result.current.ensureUnlocked();
      });
      instance.state = state;
      return { hook, mockResume };
    }

    function setVisibility(value: DocumentVisibilityState) {
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        get: () => value,
      });
    }

    afterEach(() => {
      setVisibility('visible');
    });

    it.each(['click', 'touchend', 'keydown'])(
      'suspended のとき %s で resume する',
      async (type) => {
        const { mockResume } = await setupUnlocked('suspended');
        document.body.dispatchEvent(new Event(type, { bubbles: true }));
        expect(mockResume).toHaveBeenCalledTimes(1);
      }
    );

    it('子の要素が伝播を止めても resume する', async () => {
      const { mockResume } = await setupUnlocked('suspended');
      const child = document.createElement('button');
      document.body.appendChild(child);
      child.addEventListener('click', (e) => e.stopPropagation());
      child.dispatchEvent(new Event('click', { bubbles: true }));
      expect(mockResume).toHaveBeenCalledTimes(1);
      child.remove();
    });

    it('interrupted (iOS Safari) のときも resume する', async () => {
      const { mockResume } = await setupUnlocked('interrupted');
      document.dispatchEvent(new Event('click'));
      expect(mockResume).toHaveBeenCalledTimes(1);
    });

    it('running のときは resume しない', async () => {
      const { mockResume } = await setupUnlocked('running');
      document.dispatchEvent(new Event('click'));
      expect(mockResume).not.toHaveBeenCalled();
    });

    it('画面が表示に戻ったとき resume する', async () => {
      const { mockResume } = await setupUnlocked('suspended');
      setVisibility('visible');
      document.dispatchEvent(new Event('visibilitychange'));
      expect(mockResume).toHaveBeenCalledTimes(1);
    });

    it('画面が隠れたときは resume しない', async () => {
      const { mockResume } = await setupUnlocked('suspended');
      setVisibility('hidden');
      document.dispatchEvent(new Event('visibilitychange'));
      expect(mockResume).not.toHaveBeenCalled();
    });

    it('resume が失敗しても例外を投げない', async () => {
      const { mockResume } = await setupUnlocked('suspended');
      mockResume.mockRejectedValueOnce(new Error('not allowed'));
      document.dispatchEvent(new Event('click'));
      await act(async () => {
        await Promise.resolve();
      });
      expect(mockResume).toHaveBeenCalledTimes(1);
    });

    it('AudioContext の作成前は操作で何もしない', () => {
      const { mockResume } = setupMockAudioContext('suspended');
      renderHook(() => useAudioContext());
      document.dispatchEvent(new Event('click'));
      expect(mockResume).not.toHaveBeenCalled();
    });

    it('アンマウント後は操作で resume しない', async () => {
      const { hook, mockResume } = await setupUnlocked('suspended');
      hook.unmount();
      document.dispatchEvent(new Event('click'));
      document.dispatchEvent(new Event('visibilitychange'));
      expect(mockResume).not.toHaveBeenCalled();
    });
  });
});
