/**
 * @jest-environment node
 */
import { POST } from '@/app/api/live/session/route';
import { LIVE_ERROR_MESSAGES } from '@/app/api/live/constants';
import { CHAT_ERROR_MESSAGES } from '@/app/api/chat/constants';
import { getSession } from '@/lib/server/session';
import { getLiveSessionClient } from '@/lib/server/live';
import { errorReporter } from '@/lib/server/api-error-reporting';
import { logger } from '@nagiyu/common';

jest.mock('@/lib/server/session', () => ({ getSession: jest.fn() }));
jest.mock('@nagiyu/aws', () => ({
  ...jest.requireActual('@nagiyu/aws'),
  reportErrorEvent: jest.fn().mockResolvedValue(null),
}));
jest.mock('@/lib/server/api-error-reporting', () => ({
  ...jest.requireActual('@/lib/server/api-error-reporting'),
  errorReporter: { report: jest.fn().mockResolvedValue(null), onError: jest.fn(() => jest.fn()) },
}));
jest.mock('@/lib/server/live', () => ({ getLiveSessionClient: jest.fn() }));
jest.mock('@/lib/server/consent', () => ({ getConsentStatus: jest.fn() }));
jest.mock('@nagiyu/common', () => ({
  ...jest.requireActual('@nagiyu/common'),
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

import { getConsentStatus } from '@/lib/server/consent';

const mockGetSession = getSession as jest.MockedFunction<typeof getSession>;
const mockCreateSession = jest.fn();

const sessionOf = (roles: string[]) => ({
  user: { id: 'u1', email: 'u@example.com', name: 'U', roles },
  expires: new Date(Date.now() + 60_000).toISOString(),
});

const buildRequest = (body: unknown): Request =>
  new Request('http://localhost/api/live/session', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });

const validBody = { sdp: 'offer-sdp', characterId: 'ageha-live' };

describe('POST /api/live/session', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, 'error').mockImplementation(() => {});
    mockGetSession.mockResolvedValue(sessionOf(['livetalk-admin']));
    (getConsentStatus as jest.Mock).mockResolvedValue({ consented: true, consents: undefined });
    (getLiveSessionClient as jest.Mock).mockReturnValue({ createSession: mockCreateSession });
    mockCreateSession.mockResolvedValue({ sessionId: 'live_1', sdpAnswer: 'answer-sdp' });
  });

  afterEach(() => jest.restoreAllMocks());

  it('未ログインは 401', async () => {
    mockGetSession.mockResolvedValue(null);
    expect((await POST(buildRequest(validBody))).status).toBe(401);
  });

  it('管理者でなければ 403', async () => {
    mockGetSession.mockResolvedValue(sessionOf([]));
    expect((await POST(buildRequest(validBody))).status).toBe(403);
    expect(mockCreateSession).not.toHaveBeenCalled();
  });

  it.each([
    ['JSON でない', 'not-json'],
    ['sdp がない', { characterId: 'ageha-live' }],
    ['sdp が空', { sdp: '  ', characterId: 'ageha-live' }],
    ['characterId がない', { sdp: 'x' }],
    ['通話できないキャラ', { sdp: 'x', characterId: 'ageha' }],
    ['登録のないキャラ', { sdp: 'x', characterId: 'nobody' }],
  ])('%s は 400 INVALID_REQUEST', async (_name, body) => {
    const res = await POST(buildRequest(body));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      error: 'INVALID_REQUEST',
      message: LIVE_ERROR_MESSAGES.INVALID_REQUEST,
    });
    expect(mockCreateSession).not.toHaveBeenCalled();
  });

  it('未同意は 403 CONSENT_REQUIRED で、セッションを作らない', async () => {
    (getConsentStatus as jest.Mock).mockResolvedValue({ consented: false, consents: undefined });
    const res = await POST(buildRequest(validBody));
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({
      error: 'CONSENT_REQUIRED',
      message: CHAT_ERROR_MESSAGES.CONSENT_REQUIRED,
    });
    expect(mockCreateSession).not.toHaveBeenCalled();
  });

  it('正常: SDP と声と指示と安全識別子を渡し、sessionId と SDP answer を返す', async () => {
    const res = await POST(buildRequest(validBody));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ sessionId: 'live_1', sdp: 'answer-sdp' });

    const arg = mockCreateSession.mock.calls[0][0];
    expect(arg.sdpOffer).toBe('offer-sdp');
    expect(arg.voice).toBe('harema');
    expect(arg.instructions).toContain('delegation');
    // 利用者 ID をそのまま渡さない
    expect(arg.safetyIdentifier).toMatch(/^[0-9a-f]{64}$/);
    expect(arg.safetyIdentifier).not.toContain('u1');
  });

  it('正常: [live-session] に sessionId・利用者 ID・キャラ ID を出し、SDP や本文は出さない', async () => {
    await POST(buildRequest(validBody));
    expect(logger.info).toHaveBeenCalledWith('[live-session] 通話のセッションを作成しました', {
      sessionId: 'live_1',
      userId: 'u1',
      characterId: 'ageha-live',
    });
  });

  it('OpenAI の失敗は 502 UPSTREAM_ERROR にして報告する', async () => {
    const err = new Error('openai down');
    mockCreateSession.mockRejectedValue(err);
    const res = await POST(buildRequest(validBody));
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({
      error: 'UPSTREAM_ERROR',
      message: LIVE_ERROR_MESSAGES.UPSTREAM_ERROR,
    });
    expect(errorReporter.report).toHaveBeenCalledWith(
      'Web API: GPT-Live のセッション作成エラー',
      err
    );
    expect(logger.info).not.toHaveBeenCalled();
  });

  it('同意を読めないときは通さず 500', async () => {
    (getConsentStatus as jest.Mock).mockRejectedValue(new Error('db'));
    const res = await POST(buildRequest(validBody));
    expect(res.status).toBe(500);
    expect(mockCreateSession).not.toHaveBeenCalled();
  });
});
