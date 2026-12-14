/**
 * @jest-environment node
 */
import { getLiveSessionClient, setLiveSessionClientForTesting } from '@/lib/server/live';
import type { ILiveSessionClient } from '@nagiyu/livetalk-core';

const mockInstance: ILiveSessionClient = { createSession: jest.fn() };

jest.mock('@nagiyu/livetalk-core', () => ({
  ...jest.requireActual('@nagiyu/livetalk-core'),
  createLiveSessionClient: jest.fn(() => mockInstance),
}));

describe('getLiveSessionClient', () => {
  afterEach(() => setLiveSessionClientForTesting(null));

  it('クライアントを作り、複数回呼んでも同じものを返す', () => {
    expect(getLiveSessionClient()).toBe(mockInstance);
    expect(getLiveSessionClient()).toBe(getLiveSessionClient());
  });

  it('テスト用に差し替えられる', () => {
    const other: ILiveSessionClient = { createSession: jest.fn() };
    setLiveSessionClientForTesting(other);
    expect(getLiveSessionClient()).toBe(other);
  });
});
