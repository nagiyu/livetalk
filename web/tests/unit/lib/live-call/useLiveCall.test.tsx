import { act, renderHook } from '@testing-library/react';
import { useLiveCall, createBrowserDeps } from '@/lib/live-call/useLiveCall';
import type { LiveCallDeps } from '@/lib/live-call/client';

class FakeChannel {
  public readyState = 'open';
  public onmessage: ((event: { data: unknown }) => void) | null = null;
  public onclose: (() => void) | null = null;
  public send = jest.fn();
  public emit(event: Record<string, unknown>) {
    this.onmessage?.({ data: JSON.stringify(event) });
  }
}

function setup(sessionResponse?: Partial<Response>) {
  const channel = new FakeChannel();
  const track = { stop: jest.fn() };
  const pc = {
    iceGatheringState: 'complete',
    connectionState: 'new',
    localDescription: { sdp: 'sdp' },
    ontrack: null,
    onconnectionstatechange: null,
    addTrack: jest.fn(),
    createDataChannel: jest.fn(() => channel),
    createOffer: jest.fn(async () => ({ type: 'offer', sdp: 'offer' })),
    setLocalDescription: jest.fn(async () => undefined),
    setRemoteDescription: jest.fn(async () => undefined),
    addEventListener: jest.fn(),
    removeEventListener: jest.fn(),
    close: jest.fn(),
  };
  const fetchMock = jest.fn(async (url: string) =>
    url === '/api/live/session'
      ? ({
          ok: true,
          status: 200,
          json: async () => ({ sessionId: 's', sdp: 'answer' }),
          ...sessionResponse,
        } as Response)
      : ({ ok: true, json: async () => ({}) } as Response)
  );
  const sendBeacon = jest.fn(() => true);
  const deps: LiveCallDeps = {
    fetch: fetchMock as unknown as typeof fetch,
    getUserMedia: async () =>
      ({ getAudioTracks: () => [track], getTracks: () => [track] }) as unknown as MediaStream,
    createPeerConnection: () => pc as unknown as RTCPeerConnection,
    sendBeacon,
    now: () => 1000,
    generateId: () => 'id',
  };
  return { channel, pc, fetchMock, sendBeacon, createDeps: () => deps };
}

async function startAndConnect(
  result: { current: ReturnType<typeof useLiveCall> },
  channel: FakeChannel
) {
  let promise: Promise<void> = Promise.resolve();
  await act(async () => {
    promise = result.current.start();
    await new Promise((resolve) => setTimeout(resolve, 0));
    channel.emit({ type: 'session.started' });
    await promise;
  });
}

describe('useLiveCall', () => {
  it('はじめは通話の前で、通話中ではない', () => {
    const { createDeps } = setup();
    const { result } = renderHook(() => useLiveCall({ characterId: 'ageha-live', createDeps }));
    expect(result.current.status).toBe('idle');
    expect(result.current.inCall).toBe(false);
    expect(result.current.segments).toEqual([]);
  });

  it('start で通話中になり、文字起こしと待機の状態が画面に届く。stop で切れる', async () => {
    const { channel, createDeps, fetchMock } = setup();
    const { result } = renderHook(() => useLiveCall({ characterId: 'ageha-live', createDeps }));

    await startAndConnect(result, channel);
    expect(result.current.status).toBe('active');
    expect(result.current.inCall).toBe(true);

    act(() => {
      channel.emit({ type: 'session.input_transcript.delta', delta: 'こんにちは' });
      channel.emit({ type: 'session.paused' });
    });
    expect(result.current.segments).toEqual([{ speaker: 'user', text: 'こんにちは' }]);
    expect(result.current.status).toBe('standby');
    expect(result.current.inCall).toBe(true);

    let stopping: Promise<void> = Promise.resolve();
    await act(async () => {
      stopping = result.current.stop();
      await Promise.resolve();
      channel.emit({ type: 'session.closed' });
      await stopping;
    });
    expect(result.current.status).toBe('ended');
    expect(result.current.inCall).toBe(false);
    expect(fetchMock.mock.calls.some(([url]) => url === '/api/live/usage')).toBe(true);
  });

  it('つながらなければエラーを出す。同意が要るときは onConsentRequired を呼ぶ', async () => {
    const { createDeps } = setup({
      ok: false,
      status: 403,
      json: async () => ({ error: 'CONSENT_REQUIRED' }),
    });
    const onConsentRequired = jest.fn();
    const { result } = renderHook(() =>
      useLiveCall({ characterId: 'ageha-live', onConsentRequired, createDeps })
    );
    await act(async () => {
      await result.current.start();
    });
    expect(result.current.status).toBe('ended');
    expect(result.current.errorMessage).not.toBeNull();
    expect(onConsentRequired).toHaveBeenCalledTimes(1);
  });

  it('セーフティの相談先を出し、closeSafety で閉じる', async () => {
    const { channel, createDeps, fetchMock } = setup();
    const resources = [{ name: '窓口', description: '説明', phone: '0120' }];
    const original = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (url: string) =>
      url === '/api/live/delegate'
        ? ({ ok: true, json: async () => ({ text: 'x', safety: { resources } }) } as Response)
        : original(url)
    );
    const { result } = renderHook(() => useLiveCall({ characterId: 'ageha-live', createDeps }));
    await startAndConnect(result, channel);

    await act(async () => {
      channel.emit({ type: 'session.input_transcript.delta', delta: 'つらい' });
      channel.emit({ type: 'session.delegation.created', delegation: { id: 'd1' } });
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(result.current.safetyResources).toEqual(resources);

    act(() => result.current.closeSafety());
    expect(result.current.safetyResources).toBeNull();
  });

  it('キャラクターが変わったら、通話中なら切る', async () => {
    const { channel, createDeps, pc } = setup();
    const { result, rerender } = renderHook(
      ({ characterId }) => useLiveCall({ characterId, createDeps }),
      { initialProps: { characterId: 'ageha-live' } }
    );
    await startAndConnect(result, channel);

    act(() => {
      rerender({ characterId: 'hiyori' });
    });
    await act(async () => {
      channel.emit({ type: 'session.closed' });
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(pc.close).toHaveBeenCalled();
    expect(result.current.status).toBe('ended');
  });

  it('キャラクターが変わったとき、切れた状態なら通話の前に戻す', async () => {
    const { channel, createDeps } = setup();
    const { result, rerender } = renderHook(
      ({ characterId }) => useLiveCall({ characterId, createDeps }),
      { initialProps: { characterId: 'ageha-live' } }
    );
    await startAndConnect(result, channel);
    act(() => channel.onclose?.());
    expect(result.current.status).toBe('ended');

    rerender({ characterId: 'hiyori' });
    expect(result.current.status).toBe('idle');
  });

  it('pagehide とアンマウントで、待たずに閉じて計測を sendBeacon で送る', async () => {
    const first = setup();
    const { result, unmount } = renderHook(() =>
      useLiveCall({ characterId: 'ageha-live', createDeps: first.createDeps })
    );
    await startAndConnect(result, first.channel);

    act(() => {
      window.dispatchEvent(new Event('pagehide'));
    });
    expect(first.sendBeacon).toHaveBeenCalledTimes(1);
    unmount();
    expect(first.sendBeacon).toHaveBeenCalledTimes(1);

    const second = setup();
    const other = renderHook(() =>
      useLiveCall({ characterId: 'ageha-live', createDeps: second.createDeps })
    );
    await startAndConnect(other.result, second.channel);
    other.unmount();
    expect(second.sendBeacon).toHaveBeenCalledTimes(1);
    expect(second.pc.close).toHaveBeenCalled();
  });
});

describe('createBrowserDeps', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('ブラウザの API に委ねる', async () => {
    const getUserMedia = jest.fn().mockResolvedValue('stream');
    Object.defineProperty(navigator, 'mediaDevices', {
      value: { getUserMedia },
      configurable: true,
    });
    const sendBeacon = jest.fn().mockReturnValue(true);
    Object.defineProperty(navigator, 'sendBeacon', { value: sendBeacon, configurable: true });
    const peerConnection = jest.fn();
    Object.defineProperty(global, 'RTCPeerConnection', {
      value: peerConnection,
      configurable: true,
    });
    global.fetch = jest.fn().mockResolvedValue('response');
    Object.defineProperty(global.crypto, 'randomUUID', {
      value: () => 'uuid',
      configurable: true,
    });

    const deps = createBrowserDeps();
    await expect(deps.getUserMedia()).resolves.toBe('stream');
    expect(getUserMedia).toHaveBeenCalledWith({ audio: true });
    expect(deps.createPeerConnection()).toBeInstanceOf(peerConnection);
    const blob = new Blob(['x']);
    expect(deps.sendBeacon('/u', blob)).toBe(true);
    expect(sendBeacon).toHaveBeenCalledWith('/u', blob);
    await expect(deps.fetch('/x')).resolves.toBe('response');
    expect(deps.now()).toBeGreaterThan(0);
    expect(deps.generateId()).toBe('uuid');
  });
});
