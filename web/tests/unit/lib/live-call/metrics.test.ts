import { CallMetrics } from '@/lib/live-call/metrics';

describe('CallMetrics', () => {
  it('始まっていなければ snapshot は null', () => {
    expect(new CallMetrics().snapshot('s', 'c', 1000)).toBeNull();
  });

  it('始まってから終わるまで active なら、全部が active の時間', () => {
    const metrics = new CallMetrics();
    metrics.start(1000);
    expect(metrics.started).toBe(true);
    expect(metrics.snapshot('s', 'c', 4000)).toEqual({
      sessionId: 's',
      characterId: 'c',
      usageSeconds: 0,
      activeMs: 3000,
      standbyMs: 0,
      startedAt: 1000,
      endedAt: 4000,
      delegationCount: 0,
      delegationLatenciesMs: [],
    });
  });

  it('paused と resumed で active と standby の時間を分ける', () => {
    const metrics = new CallMetrics();
    metrics.start(0);
    metrics.pause(1000); // active 1000
    metrics.resume(4000); // standby 3000
    metrics.pause(5000); // active +1000
    const snapshot = metrics.snapshot('s', 'c', 8000); // standby +3000
    expect(snapshot?.activeMs).toBe(2000);
    expect(snapshot?.standbyMs).toBe(6000);
  });

  it('同じ状態への切り替えと、始まる前の切り替えは無視する', () => {
    const metrics = new CallMetrics();
    metrics.pause(500);
    metrics.start(1000);
    metrics.resume(2000);
    metrics.pause(3000);
    metrics.pause(4000);
    const snapshot = metrics.snapshot('s', 'c', 5000);
    expect(snapshot?.activeMs).toBe(2000);
    expect(snapshot?.standbyMs).toBe(2000);
  });

  it('start は 2 回目以降を無視する', () => {
    const metrics = new CallMetrics();
    metrics.start(1000);
    metrics.start(3000);
    expect(metrics.snapshot('s', 'c', 4000)?.startedAt).toBe(1000);
  });

  it('usage.seconds は最後の累計を持ち、減る値は無視する', () => {
    const metrics = new CallMetrics();
    metrics.start(0);
    metrics.updateUsage(10);
    metrics.updateUsage(25.5);
    metrics.updateUsage(5);
    expect(metrics.snapshot('s', 'c', 1)?.usageSeconds).toBe(25.5);
  });

  it('delegation の回数と、頼んでから commentary を送るまでの時間を残す', () => {
    const metrics = new CallMetrics();
    metrics.start(0);
    metrics.startDelegation('a', 100);
    metrics.startDelegation('b', 200);
    metrics.finishDelegation('b', 700);
    metrics.finishDelegation('a', 1100);
    metrics.finishDelegation('a', 2000); // 二重は数えない
    metrics.finishDelegation('unknown', 2000);
    metrics.startDelegation('c', 3000); // 終わっていない頼みは、回数だけ

    const snapshot = metrics.snapshot('s', 'c', 5000);
    expect(snapshot?.delegationCount).toBe(3);
    expect(snapshot?.delegationLatenciesMs).toEqual([500, 1000]);
  });

  it('時刻が戻っても負の値にしない', () => {
    const metrics = new CallMetrics();
    metrics.start(1000);
    metrics.startDelegation('a', 2000);
    metrics.finishDelegation('a', 1500);
    metrics.pause(500);
    const snapshot = metrics.snapshot('s', 'c', 400);
    expect(snapshot?.delegationLatenciesMs).toEqual([0]);
    expect(snapshot?.activeMs).toBe(0);
    expect(snapshot?.standbyMs).toBe(0);
    expect(snapshot?.endedAt).toBe(1000);
  });

  it('遅延の件数は上限に収める', () => {
    const metrics = new CallMetrics();
    metrics.start(0);
    for (let i = 0; i < 1005; i++) {
      metrics.startDelegation(`d${i}`, 0);
      metrics.finishDelegation(`d${i}`, 10);
    }
    expect(metrics.snapshot('s', 'c', 1)?.delegationLatenciesMs).toHaveLength(1000);
  });

  it('ミリ秒は整数に丸める', () => {
    const metrics = new CallMetrics();
    metrics.start(0.4);
    metrics.startDelegation('a', 0);
    metrics.finishDelegation('a', 10.6);
    const snapshot = metrics.snapshot('s', 'c', 1000.2);
    expect(Number.isInteger(snapshot?.activeMs)).toBe(true);
    expect(snapshot?.delegationLatenciesMs).toEqual([11]);
  });
});
