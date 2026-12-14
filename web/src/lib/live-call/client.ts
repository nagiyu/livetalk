import type { SafetyResource } from '@nagiyu/livetalk-core';
import {
  LIVE_CALL_API_PATHS,
  LIVE_CALL_CLOSE_TIMEOUT_MS,
  LIVE_CALL_DATA_CHANNEL_LABEL,
  LIVE_CALL_ERROR_MESSAGES,
  LIVE_CALL_ICE_GATHERING_TIMEOUT_MS,
  LIVE_CALL_START_TIMEOUT_MS,
} from './constants';
import { handleDelegation, type DelegationContext } from './delegation';
import { parseServerEvent, SESSION_CLOSE_EVENT, type LiveClientEvent } from './events';
import { CallMetrics } from './metrics';
import { TranscriptBuffer, type TranscriptSegment } from './transcript';

/** 通話の状態。`ended` は、切れた (自分で切った・つながらなかった・途中で切れた) 状態 */
export type LiveCallStatus = 'idle' | 'connecting' | 'active' | 'standby' | 'ended';

/** 画面が読む、通話の今の状態 */
export interface LiveCallSnapshot {
  status: LiveCallStatus;
  segments: TranscriptSegment[];
  errorMessage: string | null;
  /** 受けた音声。`<audio>` と口パクに渡す */
  remoteStream: MediaStream | null;
  /** セーフティが発動したときの相談先。ダイアログを閉じると null */
  safetyResources: SafetyResource[] | null;
  /** 同意が有効でなかったためにつながらなかった */
  consentRequired: boolean;
}

/** ブラウザの API。テストで差し替える */
export interface LiveCallDeps {
  fetch: typeof fetch;
  getUserMedia: () => Promise<MediaStream>;
  createPeerConnection: () => RTCPeerConnection;
  /** 通話を閉じるときに、計測を送る。`navigator.sendBeacon` 相当 */
  sendBeacon: (url: string, data: Blob) => boolean;
  /** 現在時刻 (エポックのミリ秒) */
  now: () => number;
  generateId: () => string;
}

/** 通話をつなげなかった理由。画面に出す文を持つ */
class LiveCallError extends Error {
  public readonly consentRequired: boolean;

  constructor(message: string, consentRequired = false) {
    super(message);
    this.consentRequired = consentRequired;
  }
}

/** つなぐ途中で、利用者が切った */
class LiveCallAborted extends Error {}

const INITIAL_SNAPSHOT: LiveCallSnapshot = {
  status: 'idle',
  segments: [],
  errorMessage: null,
  remoteStream: null,
  safetyResources: null,
  consentRequired: false,
};

/** 待っている相手が来る (resolve) か、上限に達する (reject) まで待つ */
function createWaiter(timeoutMs: number, onTimeout: () => Error | null) {
  let resolve: () => void = () => undefined;
  let reject: (error: Error) => void = () => undefined;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  // 待つ前に reject されても、未処理の例外にしない (待った側には届く)
  promise.catch(() => undefined);
  timer = setTimeout(() => {
    const error = onTimeout();
    if (error) reject(error);
    else resolve();
  }, timeoutMs);
  const settle = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };
  return {
    promise,
    resolve: () => {
      settle();
      resolve();
    },
    reject: (error: Error) => {
      settle();
      reject(error);
    },
  };
}

type Waiter = ReturnType<typeof createWaiter>;

/**
 * GPT-Live との通話の制御。WebRTC・API・計測・文字起こしをまとめる。UI には依存しない。
 *
 * 流れ: マイク → `RTCPeerConnection` (音声トラックとデータチャネル `oai-events`) → SDP offer を
 * サーバーへ送って SDP answer を設定 → `session.started` で通話中。終えるときは `session.close` を送り、
 * `session.closed` を (上限つきで) 待ってから閉じる。
 */
export class LiveCallClient {
  private snapshot: LiveCallSnapshot = INITIAL_SNAPSHOT;
  private listeners = new Set<() => void>();

  private pc: RTCPeerConnection | null = null;
  private dataChannel: RTCDataChannel | null = null;
  private micStream: MediaStream | null = null;
  private metrics = new CallMetrics();
  private transcript = new TranscriptBuffer();
  private sessionId: string | null = null;
  private characterId = '';
  private startedWaiter: Waiter | null = null;
  private closedWaiter: Waiter | null = null;
  private finished = false;
  private usageSent = false;

  private readonly deps: LiveCallDeps;

  constructor(deps: LiveCallDeps) {
    this.deps = deps;
  }

  public getSnapshot = (): LiveCallSnapshot => this.snapshot;

  public subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /** 通話を始める。利用者の操作 (クリックなど) の中で呼ぶ。マイクの許可はここで取る */
  public async start(characterId: string): Promise<void> {
    if (this.snapshot.status === 'connecting' || this.isInCall()) return;

    this.metrics = new CallMetrics();
    this.transcript = new TranscriptBuffer();
    this.sessionId = null;
    this.characterId = characterId;
    this.finished = false;
    this.usageSent = false;
    this.update({ ...INITIAL_SNAPSHOT, status: 'connecting' });

    try {
      await this.connect(characterId);
    } catch (error) {
      if (error instanceof LiveCallAborted) return;
      this.releaseConnection();
      this.finished = true;
      this.update({
        status: 'ended',
        errorMessage:
          error instanceof LiveCallError ? error.message : LIVE_CALL_ERROR_MESSAGES.CONNECT_FAILED,
        consentRequired: error instanceof LiveCallError && error.consentRequired,
      });
    }
  }

  /** 通話を切る。`session.closed` を (上限つきで) 待ってから閉じ、計測を送る */
  public async stop(): Promise<void> {
    if (this.finished || this.snapshot.status === 'idle') return;
    const graceful = this.isInCall() && this.dataChannel?.readyState === 'open';
    this.finished = true;
    // つなぐ途中なら、待っている処理を止める
    this.startedWaiter?.reject(new LiveCallAborted());

    if (graceful) {
      const waiter = createWaiter(LIVE_CALL_CLOSE_TIMEOUT_MS, () => null);
      this.closedWaiter = waiter;
      try {
        this.send(SESSION_CLOSE_EVENT);
        await waiter.promise;
      } catch {
        // 送れなくても閉じる
      }
      this.closedWaiter = null;
    }
    this.releaseConnection();
    this.update({ status: 'ended' });
    this.sendUsageByFetch();
  }

  /**
   * 画面を閉じる・ページを離れるとき用。待たずに閉じ、計測を `sendBeacon` で送る。
   * 閉じる最中のページでは `fetch` の完了を待てないため。
   */
  public abandon(): void {
    if (this.snapshot.status === 'idle') return;
    const wasFinished = this.finished;
    this.finished = true;
    this.startedWaiter?.reject(new LiveCallAborted());
    if (!wasFinished && this.dataChannel?.readyState === 'open') {
      try {
        this.send(SESSION_CLOSE_EVENT);
      } catch {
        // 閉じる処理を止めない
      }
    }
    this.releaseConnection();
    if (!wasFinished) this.update({ status: 'ended' });
    this.sendUsageByBeacon();
  }

  /** 相談先のダイアログを閉じた */
  public closeSafety(): void {
    this.update({ safetyResources: null });
  }

  /** `ended` の状態を、通話の前の状態に戻す */
  public reset(): void {
    if (this.snapshot.status === 'ended') this.update(INITIAL_SNAPSHOT);
  }

  private isInCall(): boolean {
    return this.snapshot.status === 'active' || this.snapshot.status === 'standby';
  }

  private update(patch: Partial<LiveCallSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch };
    this.listeners.forEach((listener) => listener());
  }

  private ensureAlive(): void {
    if (this.finished) throw new LiveCallAborted();
  }

  private send(event: LiveClientEvent): void {
    const channel = this.dataChannel;
    if (!channel || channel.readyState !== 'open')
      throw new Error('データチャネルが開いていません');
    channel.send(JSON.stringify(event));
  }

  private async connect(characterId: string): Promise<void> {
    let micStream: MediaStream;
    try {
      micStream = await this.deps.getUserMedia();
    } catch {
      throw new LiveCallError(LIVE_CALL_ERROR_MESSAGES.MIC_DENIED);
    }
    if (this.finished) {
      // 許可を待つあいだに切られた。取ったマイクを手放す
      micStream.getTracks().forEach((track) => track.stop());
      throw new LiveCallAborted();
    }
    this.micStream = micStream;

    const pc = this.deps.createPeerConnection();
    this.pc = pc;
    micStream.getAudioTracks().forEach((track) => pc.addTrack(track, micStream));
    pc.ontrack = (event) => {
      const stream = event.streams[0];
      if (stream) this.update({ remoteStream: stream });
    };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
        this.handleRemoteClose();
      }
    };

    // offer を作る前にデータチャネルを作る。後だと、SDP にデータチャネルが入らない
    const channel = pc.createDataChannel(LIVE_CALL_DATA_CHANNEL_LABEL);
    this.dataChannel = channel;
    channel.onmessage = (event) => this.handleMessage(event.data);
    channel.onclose = () => this.handleRemoteClose();

    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    await this.waitForIceGathering(pc);
    this.ensureAlive();

    const sdp = pc.localDescription?.sdp ?? offer.sdp ?? '';
    const response = await this.deps.fetch(LIVE_CALL_API_PATHS.SESSION, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sdp, characterId }),
    });
    this.ensureAlive();
    if (!response.ok) {
      const consentRequired = await this.isConsentRequired(response);
      throw new LiveCallError(
        consentRequired
          ? LIVE_CALL_ERROR_MESSAGES.CONSENT_REQUIRED
          : LIVE_CALL_ERROR_MESSAGES.CONNECT_FAILED,
        consentRequired
      );
    }
    const answer: { sessionId?: unknown; sdp?: unknown } = await response.json();
    this.ensureAlive();
    if (typeof answer.sessionId !== 'string' || typeof answer.sdp !== 'string') {
      throw new LiveCallError(LIVE_CALL_ERROR_MESSAGES.CONNECT_FAILED);
    }
    this.sessionId = answer.sessionId;

    // answer を設定する前に待ちを作る。つながってすぐに来る `session.started` を取りこぼさない
    const started = createWaiter(
      LIVE_CALL_START_TIMEOUT_MS,
      () => new LiveCallError(LIVE_CALL_ERROR_MESSAGES.CONNECT_TIMEOUT)
    );
    this.startedWaiter = started;
    await pc.setRemoteDescription({ type: 'answer', sdp: answer.sdp });
    await started.promise;
    this.startedWaiter = null;
  }

  private async isConsentRequired(response: Response): Promise<boolean> {
    if (response.status !== 403) return false;
    try {
      const body: { error?: unknown } = await response.json();
      return body.error === 'CONSENT_REQUIRED';
    } catch {
      return false;
    }
  }

  /** ICE の収集が終わるのを待つ。上限に達したら、集まった候補だけで進む */
  private waitForIceGathering(pc: RTCPeerConnection): Promise<void> {
    if (pc.iceGatheringState === 'complete') return Promise.resolve();
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        pc.removeEventListener('icegatheringstatechange', onChange);
        resolve();
      };
      const onChange = () => {
        if (pc.iceGatheringState === 'complete') done();
      };
      const timer = setTimeout(done, LIVE_CALL_ICE_GATHERING_TIMEOUT_MS);
      pc.addEventListener('icegatheringstatechange', onChange);
    });
  }

  private handleMessage(raw: unknown): void {
    const event = parseServerEvent(raw);
    if (!event) return;
    const now = this.deps.now();

    switch (event.type) {
      case 'session.started':
        this.metrics.start(now);
        if (this.snapshot.status === 'connecting') this.update({ status: 'active' });
        this.startedWaiter?.resolve();
        break;
      case 'session.closed':
        this.closedWaiter?.resolve();
        break;
      case 'session.input_transcript.delta':
        this.transcript.appendUser(event.delta);
        this.update({ segments: this.transcript.getSegments() });
        break;
      case 'session.output_transcript.delta':
        this.transcript.appendCharacter(event.delta);
        this.update({ segments: this.transcript.getSegments() });
        break;
      case 'session.delegation.created':
        void handleDelegation(this.delegationContext(), event.delegationId);
        break;
      case 'session.usage.updated':
        this.metrics.updateUsage(event.seconds);
        break;
      case 'session.paused':
        this.metrics.pause(now);
        if (this.snapshot.status === 'active') this.update({ status: 'standby' });
        break;
      case 'session.resumed':
        this.metrics.resume(now);
        if (this.snapshot.status === 'standby') this.update({ status: 'active' });
        break;
      case 'error':
        this.update({ errorMessage: LIVE_CALL_ERROR_MESSAGES.SESSION_ERROR });
        break;
    }
  }

  private delegationContext(): DelegationContext {
    return {
      fetch: this.deps.fetch,
      send: (event) => this.send(event),
      generateId: this.deps.generateId,
      now: this.deps.now,
      metrics: this.metrics,
      transcript: this.transcript,
      sessionId: this.sessionId ?? '',
      characterId: this.characterId,
      onSafety: (resources) => this.update({ safetyResources: resources }),
    };
  }

  /** 相手 (GPT-Live) の側から切れた。自分で切ったときは何もしない */
  private handleRemoteClose(): void {
    if (this.finished) return;
    if (this.snapshot.status === 'connecting') {
      // つなぐ途中の失敗は connect() の側で扱う
      this.startedWaiter?.reject(new LiveCallError(LIVE_CALL_ERROR_MESSAGES.CONNECT_FAILED));
      return;
    }
    this.finished = true;
    this.releaseConnection();
    this.update({ status: 'ended' });
    this.sendUsageByFetch();
  }

  private releaseConnection(): void {
    this.micStream?.getTracks().forEach((track) => track.stop());
    this.micStream = null;
    if (this.dataChannel) {
      this.dataChannel.onmessage = null;
      this.dataChannel.onclose = null;
    }
    this.dataChannel = null;
    if (this.pc) {
      this.pc.ontrack = null;
      this.pc.onconnectionstatechange = null;
      this.pc.close();
    }
    this.pc = null;
    this.startedWaiter = null;
    this.update({ remoteStream: null });
  }

  /** 送る計測の本文。送るものがない (始まっていない・送済み) ときは null */
  private takeUsageBody(): string | null {
    if (this.usageSent || !this.sessionId) return null;
    const payload = this.metrics.snapshot(this.sessionId, this.characterId, this.deps.now());
    if (!payload) return null;
    this.usageSent = true;
    return JSON.stringify(payload);
  }

  private sendUsageByFetch(): void {
    const body = this.takeUsageBody();
    if (body === null) return;
    // 失敗しても通話の終わりには影響しない
    void this.deps
      .fetch(LIVE_CALL_API_PATHS.USAGE, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
        keepalive: true,
      })
      .catch(() => undefined);
  }

  private sendUsageByBeacon(): void {
    const body = this.takeUsageBody();
    if (body === null) return;
    const sent = this.deps.sendBeacon(
      LIVE_CALL_API_PATHS.USAGE,
      new Blob([body], { type: 'application/json' })
    );
    if (sent) return;
    void this.deps
      .fetch(LIVE_CALL_API_PATHS.USAGE, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
        keepalive: true,
      })
      .catch(() => undefined);
  }
}
