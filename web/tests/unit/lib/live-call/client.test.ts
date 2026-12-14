import { LiveCallClient, type LiveCallDeps } from '@/lib/live-call/client';
import {
  LIVE_CALL_CLOSE_TIMEOUT_MS,
  LIVE_CALL_ERROR_MESSAGES,
  LIVE_CALL_FALLBACK_COMMENTARY,
  LIVE_CALL_ICE_GATHERING_TIMEOUT_MS,
  LIVE_CALL_START_TIMEOUT_MS,
} from '@/lib/live-call/constants';

function jsonResponse(body: unknown, ok = true, status = 200): Response {
  return { ok, status, json: async () => body } as Response;
}

class FakeDataChannel {
  public readyState: RTCDataChannelState = 'open';
  public sent: Array<Record<string, unknown>> = [];
  public onmessage: ((event: { data: unknown }) => void) | null = null;
  public onclose: (() => void) | null = null;
  public send = jest.fn((data: string) => {
    this.sent.push(JSON.parse(data));
  });
  public emit(event: Record<string, unknown> | string) {
    this.onmessage?.({ data: typeof event === 'string' ? event : JSON.stringify(event) });
  }
}

class FakePeerConnection {
  public iceGatheringState: RTCIceGatheringState = 'complete';
  public connectionState: RTCPeerConnectionState = 'new';
  public localDescription: { sdp: string } | null = null;
  public ontrack: ((event: { streams: MediaStream[] }) => void) | null = null;
  public onconnectionstatechange: (() => void) | null = null;
  public order: string[] = [];
  public channel = new FakeDataChannel();
  public listeners = new Map<string, () => void>();
  public addTrack = jest.fn(() => {
    this.order.push('addTrack');
  });
  public createDataChannel = jest.fn((label: string) => {
    this.order.push(`createDataChannel:${label}`);
    return this.channel;
  });
  public createOffer = jest.fn(async () => {
    this.order.push('createOffer');
    return { type: 'offer' as const, sdp: 'offer-sdp' };
  });
  public setLocalDescription = jest.fn(async (offer: { sdp: string }) => {
    this.order.push('setLocalDescription');
    this.localDescription = { sdp: `${offer.sdp}+ice` };
  });
  public setRemoteDescription = jest.fn(async () => {
    this.order.push('setRemoteDescription');
  });
  public addEventListener = jest.fn((type: string, listener: () => void) => {
    this.listeners.set(type, listener);
  });
  public removeEventListener = jest.fn((type: string) => {
    this.listeners.delete(type);
  });
  public close = jest.fn();
}

interface Harness {
  client: LiveCallClient;
  pc: FakePeerConnection;
  track: { stop: jest.Mock };
  fetchMock: jest.Mock;
  sendBeacon: jest.Mock;
  getUserMedia: jest.Mock;
  setNow: (value: number) => void;
}

function createHarness(options: { sessionResponse?: Response | Error } = {}): Harness {
  const pc = new FakePeerConnection();
  const track = { stop: jest.fn() };
  const micStream = {
    getAudioTracks: () => [track],
    getTracks: () => [track],
  } as unknown as MediaStream;
  let now = 1_000_000;
  let idCounter = 0;
  const fetchMock = jest.fn(async (url: string) => {
    if (url === '/api/live/session') {
      const response =
        options.sessionResponse ?? jsonResponse({ sessionId: 'sess-1', sdp: 'answer-sdp' });
      if (response instanceof Error) throw response;
      return response;
    }
    if (url === '/api/live/delegate') return jsonResponse({ text: 'やあ。' });
    return jsonResponse({ recorded: true });
  });
  const sendBeacon = jest.fn(() => true);
  const getUserMedia = jest.fn(async () => micStream);
  const deps: LiveCallDeps = {
    fetch: fetchMock as unknown as typeof fetch,
    getUserMedia,
    createPeerConnection: () => pc as unknown as RTCPeerConnection,
    sendBeacon,
    now: () => now,
    generateId: () => `id-${++idCounter}`,
  };
  return {
    client: new LiveCallClient(deps),
    pc,
    track,
    fetchMock,
    sendBeacon,
    getUserMedia,
    setNow: (value) => {
      now = value;
    },
  };
}

/** start() を呼び、session.started を流して通話中にする */
async function startCall(harness: Harness): Promise<void> {
  const promise = harness.client.start('ageha-live');
  await flush();
  harness.pc.channel.emit({ type: 'session.started' });
  await promise;
}

const flush = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

const usageCalls = (fetchMock: jest.Mock) =>
  fetchMock.mock.calls.filter(([url]) => url === '/api/live/usage');

beforeEach(() => {
  jest.useFakeTimers();
});

afterEach(() => {
  jest.useRealTimers();
});

describe('LiveCallClient: つなぐ', () => {
  it('データチャネルを offer の前に作り、ICE を待った SDP をサーバーへ送り、answer を設定する', async () => {
    const harness = createHarness();
    const states: string[] = [];
    harness.client.subscribe(() => states.push(harness.client.getSnapshot().status));

    const promise = harness.client.start('ageha-live');
    await flush();
    expect(harness.client.getSnapshot().status).toBe('connecting');

    const sessionCall = harness.fetchMock.mock.calls.find(([url]) => url === '/api/live/session');
    expect(JSON.parse(sessionCall![1].body)).toEqual({
      sdp: 'offer-sdp+ice',
      characterId: 'ageha-live',
    });
    expect(harness.pc.order).toEqual([
      'addTrack',
      'createDataChannel:oai-events',
      'createOffer',
      'setLocalDescription',
      'setRemoteDescription',
    ]);
    expect(harness.pc.setRemoteDescription).toHaveBeenCalledWith({
      type: 'answer',
      sdp: 'answer-sdp',
    });
    // session.started が来るまでは、つないでいる
    expect(harness.client.getSnapshot().status).toBe('connecting');

    harness.pc.channel.emit({ type: 'session.started' });
    await promise;
    expect(harness.client.getSnapshot().status).toBe('active');
    // session.start は送らない
    expect(harness.pc.channel.sent).toEqual([]);
  });

  it('ICE の収集が終わっていなければ、終わるのを待つ', async () => {
    const harness = createHarness();
    harness.pc.iceGatheringState = 'gathering';
    const promise = harness.client.start('ageha-live');
    await flush();
    expect(harness.fetchMock).not.toHaveBeenCalled();

    harness.pc.iceGatheringState = 'complete';
    harness.pc.listeners.get('icegatheringstatechange')?.();
    await flush();
    expect(harness.fetchMock).toHaveBeenCalledTimes(1);
    expect(harness.pc.removeEventListener).toHaveBeenCalled();

    harness.pc.channel.emit({ type: 'session.started' });
    await promise;
  });

  it('ICE の収集の途中の通知では進まず、上限に達したら進む', async () => {
    const harness = createHarness();
    harness.pc.iceGatheringState = 'gathering';
    const promise = harness.client.start('ageha-live');
    await flush();
    harness.pc.listeners.get('icegatheringstatechange')?.();
    await flush();
    expect(harness.fetchMock).not.toHaveBeenCalled();

    jest.advanceTimersByTime(LIVE_CALL_ICE_GATHERING_TIMEOUT_MS);
    await flush();
    expect(harness.fetchMock).toHaveBeenCalledTimes(1);
    harness.pc.channel.emit({ type: 'session.started' });
    await promise;
  });

  it('localDescription がなければ offer の SDP を送る', async () => {
    const harness = createHarness();
    harness.pc.setLocalDescription.mockImplementation(async () => undefined);
    const promise = harness.client.start('ageha-live');
    await flush();
    expect(JSON.parse(harness.fetchMock.mock.calls[0][1].body).sdp).toBe('offer-sdp');
    harness.pc.channel.emit({ type: 'session.started' });
    await promise;
  });

  it('マイクを許可されなければ、切れた状態にして理由を出す', async () => {
    const harness = createHarness();
    harness.getUserMedia.mockRejectedValue(new Error('denied'));
    await harness.client.start('ageha-live');
    expect(harness.client.getSnapshot()).toMatchObject({
      status: 'ended',
      errorMessage: LIVE_CALL_ERROR_MESSAGES.MIC_DENIED,
      consentRequired: false,
    });
    expect(harness.fetchMock).not.toHaveBeenCalled();
  });

  it('同意が有効でなければ、同意が要る印を付ける', async () => {
    const harness = createHarness({
      sessionResponse: jsonResponse({ error: 'CONSENT_REQUIRED' }, false, 403),
    });
    await harness.client.start('ageha-live');
    expect(harness.client.getSnapshot()).toMatchObject({
      status: 'ended',
      errorMessage: LIVE_CALL_ERROR_MESSAGES.CONSENT_REQUIRED,
      consentRequired: true,
    });
    expect(harness.track.stop).toHaveBeenCalled();
    expect(harness.pc.close).toHaveBeenCalled();
  });

  it('同意以外の 403・本文が読めない失敗・502 は、つなげなかった旨を出す', async () => {
    for (const response of [
      jsonResponse({ error: 'FORBIDDEN' }, false, 403),
      jsonResponse({ error: 'UPSTREAM_ERROR' }, false, 502),
      {
        ok: false,
        status: 403,
        json: async () => {
          throw new Error('x');
        },
      } as unknown as Response,
    ]) {
      const harness = createHarness({ sessionResponse: response });
      await harness.client.start('ageha-live');
      expect(harness.client.getSnapshot()).toMatchObject({
        status: 'ended',
        errorMessage: LIVE_CALL_ERROR_MESSAGES.CONNECT_FAILED,
        consentRequired: false,
      });
    }
  });

  it('通信の失敗と、形の違う answer は、つなげなかった旨を出す', async () => {
    const failing = createHarness({ sessionResponse: new Error('network') });
    await failing.client.start('ageha-live');
    expect(failing.client.getSnapshot().errorMessage).toBe(LIVE_CALL_ERROR_MESSAGES.CONNECT_FAILED);

    const malformed = createHarness({ sessionResponse: jsonResponse({ sessionId: 1 }) });
    await malformed.client.start('ageha-live');
    expect(malformed.client.getSnapshot().errorMessage).toBe(
      LIVE_CALL_ERROR_MESSAGES.CONNECT_FAILED
    );
  });

  it('session.started が来なければ、上限で諦める。計測は送らない', async () => {
    const harness = createHarness();
    const promise = harness.client.start('ageha-live');
    await flush();
    jest.advanceTimersByTime(LIVE_CALL_START_TIMEOUT_MS);
    await promise;
    expect(harness.client.getSnapshot()).toMatchObject({
      status: 'ended',
      errorMessage: LIVE_CALL_ERROR_MESSAGES.CONNECT_TIMEOUT,
    });
    expect(usageCalls(harness.fetchMock)).toHaveLength(0);
  });

  it('つなぐ途中でデータチャネルが閉じたら、つなげなかった旨を出す', async () => {
    const harness = createHarness();
    const promise = harness.client.start('ageha-live');
    await flush();
    harness.pc.channel.onclose?.();
    await promise;
    expect(harness.client.getSnapshot()).toMatchObject({
      status: 'ended',
      errorMessage: LIVE_CALL_ERROR_MESSAGES.CONNECT_FAILED,
    });
  });

  it('つなぐ途中の切断で、answer を受ける前なら何も起きず、そのまま進む', async () => {
    const harness = createHarness();
    harness.pc.iceGatheringState = 'gathering';
    const promise = harness.client.start('ageha-live');
    await flush();
    harness.pc.channel.onclose?.();
    jest.advanceTimersByTime(LIVE_CALL_ICE_GATHERING_TIMEOUT_MS);
    await flush();
    harness.pc.channel.emit({ type: 'session.started' });
    await promise;
    expect(harness.client.getSnapshot().status).toBe('active');
  });

  it('つなぐ途中で切ると、マイクと接続を閉じて、そのまま切れた状態になる', async () => {
    const harness = createHarness();
    const promise = harness.client.start('ageha-live');
    await flush();
    await harness.client.stop();
    await promise;
    expect(harness.client.getSnapshot().status).toBe('ended');
    expect(harness.client.getSnapshot().errorMessage).toBeNull();
    expect(harness.track.stop).toHaveBeenCalled();
    expect(harness.pc.close).toHaveBeenCalled();
    // 始まっていないので、計測は送らない
    expect(usageCalls(harness.fetchMock)).toHaveLength(0);
  });

  it('許可を待つあいだに切られたら、取ったマイクを手放す', async () => {
    const harness = createHarness();
    let release: (stream: MediaStream) => void = () => undefined;
    const track = { stop: jest.fn() };
    harness.getUserMedia.mockReturnValue(
      new Promise<MediaStream>((resolve) => {
        release = resolve;
      })
    );
    const promise = harness.client.start('ageha-live');
    await flush();
    await harness.client.stop();
    release({ getAudioTracks: () => [track], getTracks: () => [track] } as unknown as MediaStream);
    await promise;
    expect(track.stop).toHaveBeenCalled();
    expect(harness.pc.createOffer).not.toHaveBeenCalled();
  });

  it('つないでいる最中や通話中に start しても、二重にはつながない', async () => {
    const harness = createHarness();
    const promise = harness.client.start('ageha-live');
    await flush();
    await harness.client.start('ageha-live');
    harness.pc.channel.emit({ type: 'session.started' });
    await promise;
    await harness.client.start('ageha-live');
    expect(harness.getUserMedia).toHaveBeenCalledTimes(1);
  });

  it('受けた音声のストリームを覚える。ストリームのないトラックは無視する', async () => {
    const harness = createHarness();
    await startCall(harness);
    const stream = {} as MediaStream;
    harness.pc.ontrack?.({ streams: [] });
    expect(harness.client.getSnapshot().remoteStream).toBeNull();
    harness.pc.ontrack?.({ streams: [stream] });
    expect(harness.client.getSnapshot().remoteStream).toBe(stream);
  });
});

describe('LiveCallClient: 通話中のイベント', () => {
  it('文字起こしを、話し手ごとの区切りで溜める', async () => {
    const harness = createHarness();
    await startCall(harness);
    const { channel } = harness.pc;
    channel.emit({ type: 'session.input_transcript.delta', delta: 'こんにちは' });
    channel.emit({ type: 'session.output_transcript.delta', delta: 'やあ' });
    channel.emit({ type: 'session.output_transcript.delta', delta: '！' });
    channel.emit('壊れたメッセージ');

    expect(harness.client.getSnapshot().segments).toEqual([
      { speaker: 'user', text: 'こんにちは' },
      { speaker: 'character', text: 'やあ！' },
    ]);
  });

  it('paused で待機、resumed で通話中に戻る', async () => {
    const harness = createHarness();
    await startCall(harness);
    harness.pc.channel.emit({ type: 'session.paused' });
    expect(harness.client.getSnapshot().status).toBe('standby');
    harness.pc.channel.emit({ type: 'session.resumed' });
    expect(harness.client.getSnapshot().status).toBe('active');
    harness.pc.channel.emit({ type: 'session.resumed' });
    expect(harness.client.getSnapshot().status).toBe('active');
  });

  it('error のイベントは、通話を続けたまま、エラーの文を出す', async () => {
    const harness = createHarness();
    await startCall(harness);
    harness.pc.channel.emit({ type: 'error', error: { message: 'x' } });
    expect(harness.client.getSnapshot()).toMatchObject({
      status: 'active',
      errorMessage: LIVE_CALL_ERROR_MESSAGES.SESSION_ERROR,
    });
  });

  it('delegation を受けたら、溜めた発話を頭脳に送り、応答を commentary で返す', async () => {
    const harness = createHarness();
    await startCall(harness);
    const { channel } = harness.pc;
    channel.emit({ type: 'session.input_transcript.delta', delta: '今日の予定は?' });
    channel.emit({ type: 'session.delegation.created', delegation: { id: 'd1' } });
    await flush();

    const delegateCall = harness.fetchMock.mock.calls.find(([url]) => url === '/api/live/delegate');
    expect(JSON.parse(delegateCall![1].body)).toEqual({
      characterId: 'ageha-live',
      text: '今日の予定は?',
      sessionId: 'sess-1',
      delegationId: 'd1',
    });
    expect(channel.sent).toEqual([
      {
        type: 'session.commentary.append',
        event_id: 'id-1',
        delegation_id: 'd1',
        content: 'やあ。',
      },
    ]);
  });

  it('セーフティが発動したら、相談先を出し、閉じると消える', async () => {
    const harness = createHarness();
    const resources = [{ name: '窓口', description: '説明', phone: '0120' }];
    harness.fetchMock.mockImplementation(async (url: string) =>
      url === '/api/live/delegate'
        ? jsonResponse({ text: '落ち着いて。', safety: { trigger: 'input_keyword', resources } })
        : url === '/api/live/session'
          ? jsonResponse({ sessionId: 'sess-1', sdp: 'answer-sdp' })
          : jsonResponse({ recorded: true })
    );
    await startCall(harness);
    harness.pc.channel.emit({ type: 'session.input_transcript.delta', delta: 'つらい' });
    harness.pc.channel.emit({ type: 'session.delegation.created', delegation: { id: 'd1' } });
    await flush();

    expect(harness.client.getSnapshot().safetyResources).toEqual(resources);
    expect(harness.pc.channel.sent.map((event) => event.type)).toEqual([
      'session.instructions.append',
      'session.commentary.append',
    ]);
    harness.client.closeSafety();
    expect(harness.client.getSnapshot().safetyResources).toBeNull();
  });

  it('溜めが空の delegation は、定型の commentary で返す', async () => {
    const harness = createHarness();
    await startCall(harness);
    harness.pc.channel.emit({ type: 'session.delegation.created', delegation: { id: 'd1' } });
    await flush();
    expect(harness.pc.channel.sent[0]).toMatchObject({
      type: 'session.commentary.append',
      content: LIVE_CALL_FALLBACK_COMMENTARY.EMPTY_INPUT,
    });
  });
});

describe('LiveCallClient: 終える', () => {
  it('session.close を送り、session.closed を待ってから閉じ、計測を送る', async () => {
    const harness = createHarness();
    await startCall(harness);
    const { channel } = harness.pc;
    channel.emit({ type: 'session.usage.updated', usage: { seconds: 42 } });
    channel.emit({ type: 'session.paused' });
    harness.setNow(1_000_000 + 5000);
    channel.emit({ type: 'session.resumed' });
    harness.setNow(1_000_000 + 8000);

    const stopping = harness.client.stop();
    await flush();
    expect(channel.sent).toEqual([{ type: 'session.close' }]);
    // closed が来るまでは閉じない
    expect(harness.pc.close).not.toHaveBeenCalled();
    expect(harness.client.getSnapshot().status).toBe('active');

    channel.emit({ type: 'session.closed' });
    await stopping;

    expect(harness.pc.close).toHaveBeenCalled();
    expect(harness.track.stop).toHaveBeenCalled();
    expect(harness.client.getSnapshot()).toMatchObject({ status: 'ended', remoteStream: null });

    const calls = usageCalls(harness.fetchMock);
    expect(calls).toHaveLength(1);
    expect(calls[0][1].keepalive).toBe(true);
    expect(JSON.parse(calls[0][1].body)).toEqual({
      sessionId: 'sess-1',
      characterId: 'ageha-live',
      usageSeconds: 42,
      activeMs: 3000,
      standbyMs: 5000,
      startedAt: 1_000_000,
      endedAt: 1_008_000,
      delegationCount: 0,
      delegationLatenciesMs: [],
    });
  });

  it('session.closed が来なくても、上限で閉じる', async () => {
    const harness = createHarness();
    await startCall(harness);
    const stopping = harness.client.stop();
    await flush();
    jest.advanceTimersByTime(LIVE_CALL_CLOSE_TIMEOUT_MS);
    await stopping;
    expect(harness.pc.close).toHaveBeenCalled();
    expect(harness.client.getSnapshot().status).toBe('ended');
  });

  it('データチャネルが閉じていれば、待たずに閉じる', async () => {
    const harness = createHarness();
    await startCall(harness);
    harness.pc.channel.readyState = 'closed';
    await harness.client.stop();
    expect(harness.pc.channel.sent).toEqual([]);
    expect(harness.pc.close).toHaveBeenCalled();
  });

  it('session.close を送れなくても閉じる', async () => {
    const harness = createHarness();
    await startCall(harness);
    harness.pc.channel.send.mockImplementation(() => {
      throw new Error('closed');
    });
    await harness.client.stop();
    expect(harness.client.getSnapshot().status).toBe('ended');
  });

  it('切った後の stop、通話の前の stop は何もしない', async () => {
    const harness = createHarness();
    await harness.client.stop();
    expect(harness.client.getSnapshot().status).toBe('idle');

    await startCall(harness);
    const stopping = harness.client.stop();
    await flush();
    harness.pc.channel.emit({ type: 'session.closed' });
    await stopping;
    await harness.client.stop();
    expect(usageCalls(harness.fetchMock)).toHaveLength(1);
  });

  it('計測の送信が失敗しても、切れた状態になる', async () => {
    const harness = createHarness();
    await startCall(harness);
    harness.fetchMock.mockRejectedValue(new Error('network'));
    const stopping = harness.client.stop();
    await flush();
    harness.pc.channel.emit({ type: 'session.closed' });
    await expect(stopping).resolves.toBeUndefined();
    expect(harness.client.getSnapshot().status).toBe('ended');
  });

  it('相手から切れたら、切れた状態にして、計測を送る。二重には送らない', async () => {
    const harness = createHarness();
    await startCall(harness);
    harness.pc.channel.onclose?.();
    expect(harness.client.getSnapshot().status).toBe('ended');
    expect(usageCalls(harness.fetchMock)).toHaveLength(1);

    harness.pc.onconnectionstatechange?.();
    await harness.client.stop();
    expect(usageCalls(harness.fetchMock)).toHaveLength(1);
  });

  it('接続が failed / closed になったら、切れた状態にする。それ以外では何もしない', async () => {
    const harness = createHarness();
    await startCall(harness);
    harness.pc.connectionState = 'connected';
    harness.pc.onconnectionstatechange?.();
    expect(harness.client.getSnapshot().status).toBe('active');
    harness.pc.connectionState = 'failed';
    harness.pc.onconnectionstatechange?.();
    expect(harness.client.getSnapshot().status).toBe('ended');
  });

  it('切れた状態から、もう一度始められる。reset で通話の前に戻る', async () => {
    const harness = createHarness();
    await startCall(harness);
    harness.pc.channel.emit({ type: 'session.input_transcript.delta', delta: 'a' });
    harness.pc.channel.onclose?.();
    harness.client.reset();
    expect(harness.client.getSnapshot()).toMatchObject({ status: 'idle', segments: [] });

    // idle のときの reset は何もしない
    harness.client.reset();
    expect(harness.client.getSnapshot().status).toBe('idle');
  });

  it('再び始めると、前の通話の文字起こしと計測を引き継がない', async () => {
    const harness = createHarness();
    await startCall(harness);
    harness.pc.channel.emit({ type: 'session.input_transcript.delta', delta: 'a' });
    harness.pc.channel.onclose?.();

    const second = harness.client.start('ageha-live');
    await flush();
    expect(harness.client.getSnapshot().segments).toEqual([]);
    harness.pc.channel.emit({ type: 'session.started' });
    await second;
    expect(harness.client.getSnapshot().status).toBe('active');
  });
});

describe('LiveCallClient: 画面を閉じるとき', () => {
  it('abandon は、待たずに閉じ、計測を sendBeacon で送る', async () => {
    const harness = createHarness();
    await startCall(harness);
    harness.setNow(1_000_000 + 2000);

    harness.client.abandon();

    expect(harness.pc.channel.sent).toEqual([{ type: 'session.close' }]);
    expect(harness.pc.close).toHaveBeenCalled();
    expect(harness.sendBeacon).toHaveBeenCalledTimes(1);
    const [url, blob] = harness.sendBeacon.mock.calls[0];
    expect(url).toBe('/api/live/usage');
    expect((blob as Blob).type).toBe('application/json');
    expect(usageCalls(harness.fetchMock)).toHaveLength(0);
    expect(harness.client.getSnapshot().status).toBe('ended');

    // 二重には送らない
    harness.client.abandon();
    expect(harness.sendBeacon).toHaveBeenCalledTimes(1);
  });

  it('sendBeacon が受け付けなかったら、keepalive の fetch で送る', async () => {
    const harness = createHarness();
    await startCall(harness);
    harness.sendBeacon.mockReturnValue(false);
    harness.client.abandon();
    const calls = usageCalls(harness.fetchMock);
    expect(calls).toHaveLength(1);
    expect(calls[0][1].keepalive).toBe(true);
  });

  it('通話の前は何もしない。つなぐ途中なら、計測なしで閉じる', async () => {
    const harness = createHarness();
    harness.client.abandon();
    expect(harness.client.getSnapshot().status).toBe('idle');

    const promise = harness.client.start('ageha-live');
    await flush();
    harness.client.abandon();
    await promise;
    expect(harness.pc.close).toHaveBeenCalled();
    expect(harness.sendBeacon).not.toHaveBeenCalled();
  });

  it('送れないデータチャネルでも閉じる。相手から切れた後は、送り済みの計測を重ねて送らない', async () => {
    const harness = createHarness();
    await startCall(harness);
    harness.pc.channel.send.mockImplementation(() => {
      throw new Error('closed');
    });
    harness.client.abandon();
    expect(harness.client.getSnapshot().status).toBe('ended');

    const other = createHarness();
    await startCall(other);
    other.pc.channel.onclose?.();
    other.client.abandon();
    expect(other.sendBeacon).not.toHaveBeenCalled();
  });
});
