import { LIVE_CALL_MAX_USAGE_LATENCIES } from './constants';

/** `POST /api/live/usage` の本文 */
export interface LiveUsagePayload {
  sessionId: string;
  characterId: string;
  usageSeconds: number;
  activeMs: number;
  standbyMs: number;
  startedAt: number;
  endedAt: number;
  delegationCount: number;
  delegationLatenciesMs: number[];
}

/**
 * 通話の計測。active と standby の時間、delegation の回数と所要時間、最後の usage.seconds を数える。
 *
 * 時刻は呼び出し側から渡す (テストで差し替えるため)。通話が始まった時点は active。
 */
export class CallMetrics {
  private startedAt: number | null = null;
  private mode: 'active' | 'standby' = 'active';
  private modeSince = 0;
  private activeMs = 0;
  private standbyMs = 0;
  private usageSeconds = 0;
  private delegationCount = 0;
  private latencies: number[] = [];
  private pending = new Map<string, number>();

  /** 通話が始まった (`session.started`)。2 回目以降は無視する */
  public start(now: number): void {
    if (this.startedAt !== null) return;
    this.startedAt = now;
    this.mode = 'active';
    this.modeSince = now;
  }

  public get started(): boolean {
    return this.startedAt !== null;
  }

  /** 推論が止まった (`session.paused`) */
  public pause(now: number): void {
    this.switchMode('standby', now);
  }

  /** 推論が再開した (`session.resumed`) */
  public resume(now: number): void {
    this.switchMode('active', now);
  }

  /** 累計の usage.seconds を覚える。減る方向の値は無視する */
  public updateUsage(seconds: number): void {
    if (seconds >= this.usageSeconds) this.usageSeconds = seconds;
  }

  /** 頭脳に頼み始めた */
  public startDelegation(id: string, now: number): void {
    this.delegationCount += 1;
    this.pending.set(id, now);
  }

  /** commentary を送った。頼み始めてからの所要時間を残す */
  public finishDelegation(id: string, now: number): void {
    const startedAt = this.pending.get(id);
    if (startedAt === undefined) return;
    this.pending.delete(id);
    this.latencies.push(Math.max(0, now - startedAt));
  }

  /** 計測を締めて、送る本文を作る。通話が始まっていなければ null */
  public snapshot(
    sessionId: string,
    characterId: string,
    endedAt: number
  ): LiveUsagePayload | null {
    if (this.startedAt === null) return null;
    let activeMs = this.activeMs;
    let standbyMs = this.standbyMs;
    const open = Math.max(0, endedAt - this.modeSince);
    if (this.mode === 'active') activeMs += open;
    else standbyMs += open;

    return {
      sessionId,
      characterId,
      usageSeconds: this.usageSeconds,
      activeMs: Math.round(activeMs),
      standbyMs: Math.round(standbyMs),
      startedAt: this.startedAt,
      endedAt: Math.max(endedAt, this.startedAt),
      delegationCount: this.delegationCount,
      delegationLatenciesMs: this.latencies
        .slice(0, LIVE_CALL_MAX_USAGE_LATENCIES)
        .map((ms) => Math.round(ms)),
    };
  }

  private switchMode(next: 'active' | 'standby', now: number): void {
    if (this.startedAt === null || this.mode === next) return;
    const elapsed = Math.max(0, now - this.modeSince);
    if (this.mode === 'active') this.activeMs += elapsed;
    else this.standbyMs += elapsed;
    this.mode = next;
    this.modeSince = now;
  }
}
