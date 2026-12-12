import { estimateLiveCallCostUsd } from '../../../src/live-call/usage.js';

describe('estimateLiveCallCostUsd', () => {
  it('active は 1 分 0.05 ドル、standby は 1 分 0.02 ドルで見積もる', () => {
    expect(estimateLiveCallCostUsd(60_000, 0)).toEqual({
      activeUsd: 0.05,
      standbyUsd: 0,
      totalUsd: 0.05,
    });
    expect(estimateLiveCallCostUsd(0, 120_000)).toEqual({
      activeUsd: 0,
      standbyUsd: 0.04,
      totalUsd: 0.04,
    });
  });

  it('両方を合計する', () => {
    expect(estimateLiveCallCostUsd(90_000, 30_000)).toEqual({
      activeUsd: 0.075,
      standbyUsd: 0.01,
      totalUsd: 0.085,
    });
  });

  it('0 のときは 0', () => {
    expect(estimateLiveCallCostUsd(0, 0).totalUsd).toBe(0);
  });
});
