/**
 * @jest-environment node
 */
import { POST } from '@/app/api/live/usage/route';
import { getSession } from '@/lib/server/session';
import { logger } from '@nagiyu/common';

jest.mock('@/lib/server/session', () => ({ getSession: jest.fn() }));
jest.mock('@nagiyu/aws', () => ({
  ...jest.requireActual('@nagiyu/aws'),
  reportErrorEvent: jest.fn().mockResolvedValue(null),
}));
jest.mock('@nagiyu/common', () => ({
  ...jest.requireActual('@nagiyu/common'),
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

const mockGetSession = getSession as jest.MockedFunction<typeof getSession>;

const sessionOf = (roles: string[]) => ({
  user: { id: 'u1', email: 'u@example.com', name: 'U', roles },
  expires: new Date(Date.now() + 60_000).toISOString(),
});

const buildRequest = (body: unknown): Request =>
  new Request('http://localhost/api/live/usage', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });

const validBody = {
  sessionId: 'live_1',
  characterId: 'ageha-live',
  usageSeconds: 90,
  activeMs: 60_000,
  standbyMs: 30_000,
  startedAt: 1_700_000_000_000,
  endedAt: 1_700_000_090_000,
  delegationCount: 2,
  delegationLatenciesMs: [1200, 800],
};

describe('POST /api/live/usage', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockGetSession.mockResolvedValue(sessionOf(['livetalk-admin']));
  });

  it('未ログインは 401', async () => {
    mockGetSession.mockResolvedValue(null);
    expect((await POST(buildRequest(validBody))).status).toBe(401);
  });

  it('管理者でなければ 403', async () => {
    mockGetSession.mockResolvedValue(sessionOf([]));
    expect((await POST(buildRequest(validBody))).status).toBe(403);
    expect(logger.info).not.toHaveBeenCalled();
  });

  it.each([
    ['JSON でない', 'not-json'],
    ['sessionId がない', { ...validBody, sessionId: undefined }],
    ['characterId が空', { ...validBody, characterId: '' }],
    ['通話できないキャラ', { ...validBody, characterId: 'ageha' }],
    ['usageSeconds が負', { ...validBody, usageSeconds: -1 }],
    ['activeMs が文字列', { ...validBody, activeMs: '1' }],
    ['standbyMs がない', { ...validBody, standbyMs: undefined }],
    ['endedAt が startedAt より前', { ...validBody, endedAt: 1 }],
    ['delegationCount が小数', { ...validBody, delegationCount: 1.5 }],
    ['delegationLatenciesMs が配列でない', { ...validBody, delegationLatenciesMs: 'x' }],
    [
      'delegationLatenciesMs に数でないものがある',
      { ...validBody, delegationLatenciesMs: [1, 'a'] },
    ],
    [
      'delegationLatenciesMs が長すぎる',
      { ...validBody, delegationLatenciesMs: new Array(1001).fill(1) },
    ],
  ])('%s は 400 INVALID_REQUEST', async (_name, body) => {
    const res = await POST(buildRequest(body));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('INVALID_REQUEST');
    expect(logger.info).not.toHaveBeenCalled();
  });

  it('正常: [live-usage] に計測と料金の見積もりを出し、保存せず 200 を返す', async () => {
    const res = await POST(buildRequest(validBody));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ recorded: true });
    expect(logger.info).toHaveBeenCalledWith(
      '[live-usage] 通話の計測',
      expect.objectContaining({
        sessionId: 'live_1',
        userId: 'u1',
        characterId: 'ageha-live',
        usageSeconds: 90,
        delegationCount: 2,
        delegationLatenciesMs: [1200, 800],
        delegationLatencyMaxMs: 1200,
        estimatedActiveUsd: 0.05,
        estimatedStandbyUsd: 0.01,
        estimatedTotalUsd: 0.06,
      })
    );
  });

  it('頼みが 0 件でも受け付ける', async () => {
    const res = await POST(
      buildRequest({ ...validBody, delegationCount: 0, delegationLatenciesMs: [] })
    );
    expect(res.status).toBe(200);
    expect(logger.info).toHaveBeenCalledWith(
      '[live-usage] 通話の計測',
      expect.objectContaining({ delegationLatencyMaxMs: 0 })
    );
  });
});
