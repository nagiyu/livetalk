/**
 * @jest-environment node
 */
import { POST } from '@/app/api/live/delegate/route';
import { LIVE_ERROR_MESSAGES } from '@/app/api/live/constants';
import { CHAT_ERROR_MESSAGES } from '@/app/api/chat/constants';
import { getSession } from '@/lib/server/session';
import { getLLMClient } from '@/lib/server/llm';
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
jest.mock('@/lib/server/llm', () => ({
  getLLMClient: jest.fn(),
  getDecisionClient: jest.fn().mockReturnValue(undefined),
}));
jest.mock('@/lib/server/safety', () => ({ getModerationClient: jest.fn().mockReturnValue({}) }));
jest.mock('@/lib/server/topic-retriever', () => ({
  getTopicRetriever: jest.fn().mockReturnValue({}),
}));
jest.mock('@/lib/server/consent', () => ({ getConsentStatus: jest.fn() }));
jest.mock('@nagiyu/common', () => ({
  ...jest.requireActual('@nagiyu/common'),
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));
jest.mock('@nagiyu/livetalk-core', () => ({
  ...jest.requireActual('@nagiyu/livetalk-core'),
  runChatUseCase: jest.fn(),
  createMessageRepository: jest.fn().mockReturnValue({}),
  createCharacterStateRepository: jest.fn().mockReturnValue({}),
  createLifecycleRepository: jest.fn().mockReturnValue({}),
  createStudyTopicRepository: jest.fn().mockReturnValue({}),
  createFreshnessCheckRequestRepository: jest.fn().mockReturnValue({}),
  createNoteRepository: jest.fn().mockReturnValue({}),
  createConsolidationCursorRepository: jest.fn().mockReturnValue({}),
  createSafetyEventRepository: jest.fn().mockReturnValue({}),
  createChatGuardRepository: jest.fn(),
}));

import { getConsentStatus } from '@/lib/server/consent';
import { runChatUseCase, createChatGuardRepository } from '@nagiyu/livetalk-core';

const mockGetSession = getSession as jest.MockedFunction<typeof getSession>;
const mockRunChatUseCase = runChatUseCase as jest.Mock;
const mockGetChatGuardRepository = createChatGuardRepository as jest.Mock;

const sessionOf = (roles: string[]) => ({
  user: { id: 'u1', email: 'u@example.com', name: 'U', roles },
  expires: new Date(Date.now() + 60_000).toISOString(),
});

const makeGuard = () => ({
  tryConsumeRateLimit: jest.fn().mockResolvedValue({ allowed: true }),
  acquireLock: jest.fn().mockResolvedValue({ acquired: true, ownerToken: 't' }),
  releaseLock: jest.fn().mockResolvedValue(undefined),
});

const buildRequest = (body: unknown): Request =>
  new Request('http://localhost/api/live/delegate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });

const validBody = {
  characterId: 'ageha-live',
  text: '今日の天気は？',
  sessionId: 'live_1',
  delegationId: 'dlg_1',
};

describe('POST /api/live/delegate', () => {
  let guard: ReturnType<typeof makeGuard>;

  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, 'error').mockImplementation(() => {});
    mockGetSession.mockResolvedValue(sessionOf(['livetalk-admin']));
    (getConsentStatus as jest.Mock).mockResolvedValue({ consented: true, consents: undefined });
    (getLLMClient as jest.Mock).mockReturnValue({});
    guard = makeGuard();
    mockGetChatGuardRepository.mockReturnValue(guard);
    mockRunChatUseCase.mockImplementation(async function* () {
      yield { type: 'lifecycle', state: 'awake' };
      yield { type: 'text', delta: 'こんに' };
      yield { type: 'text', delta: 'ちは。' };
      yield { type: 'done' };
    });
  });

  afterEach(() => jest.restoreAllMocks());

  it('未ログインは 401', async () => {
    mockGetSession.mockResolvedValue(null);
    expect((await POST(buildRequest(validBody))).status).toBe(401);
  });

  it('管理者でなければ 403', async () => {
    mockGetSession.mockResolvedValue(sessionOf([]));
    expect((await POST(buildRequest(validBody))).status).toBe(403);
    expect(mockRunChatUseCase).not.toHaveBeenCalled();
  });

  it.each([
    ['JSON でない', 'not-json'],
    ['text が文字列でない', { ...validBody, text: 1 }],
    ['characterId がない', { ...validBody, characterId: undefined }],
    ['sessionId がない', { ...validBody, sessionId: undefined }],
    ['delegationId が空', { ...validBody, delegationId: ' ' }],
    ['通話できないキャラ', { ...validBody, characterId: 'hiyori' }],
  ])('%s は 400 INVALID_REQUEST', async (_name, body) => {
    const res = await POST(buildRequest(body));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('INVALID_REQUEST');
    expect(mockRunChatUseCase).not.toHaveBeenCalled();
  });

  it('text が空白だけなら 400 EMPTY_TEXT', async () => {
    const res = await POST(buildRequest({ ...validBody, text: '   ' }));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      error: 'EMPTY_TEXT',
      message: LIVE_ERROR_MESSAGES.EMPTY_TEXT,
    });
  });

  it('text が長すぎれば 400 TEXT_TOO_LONG', async () => {
    const res = await POST(buildRequest({ ...validBody, text: 'あ'.repeat(1001) }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('TEXT_TOO_LONG');
  });

  it('未同意は 403 CONSENT_REQUIRED で、ロックもレートも使わない', async () => {
    (getConsentStatus as jest.Mock).mockResolvedValue({ consented: false, consents: undefined });
    const res = await POST(buildRequest(validBody));
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({
      error: 'CONSENT_REQUIRED',
      message: CHAT_ERROR_MESSAGES.CONSENT_REQUIRED,
    });
    expect(guard.acquireLock).not.toHaveBeenCalled();
    expect(mockRunChatUseCase).not.toHaveBeenCalled();
  });

  it('別の呼び出しが処理中なら 429 CONCURRENT_REQUEST', async () => {
    guard.acquireLock.mockResolvedValue({ acquired: false });
    const res = await POST(buildRequest(validBody));
    expect(res.status).toBe(429);
    expect((await res.json()).error).toBe('CONCURRENT_REQUEST');
    expect(mockRunChatUseCase).not.toHaveBeenCalled();
  });

  it('レート超過なら 429 RATE_LIMIT_EXCEEDED で、ロックを外す', async () => {
    guard.tryConsumeRateLimit.mockResolvedValue({ allowed: false, window: '1m' });
    const res = await POST(buildRequest(validBody));
    expect(res.status).toBe(429);
    expect((await res.json()).error).toBe('RATE_LIMIT_EXCEEDED');
    expect(res.headers.get('Retry-After')).not.toBeNull();
    expect(guard.releaseLock).toHaveBeenCalled();
  });

  it('正常: 頭脳へ利用者の発話を渡し、text を連結して JSON 1 つで返す (voiceClient は渡さない)', async () => {
    const res = await POST(buildRequest(validBody));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      text: 'こんにちは。',
      lifecycle: { state: 'awake' },
    });

    const params = mockRunChatUseCase.mock.calls[0][0];
    expect(params).toMatchObject({
      userId: 'u1',
      characterId: 'ageha-live',
      userText: '今日の天気は？',
    });
    expect(params.character.id).toBe('ageha-live');
    expect(params.voiceClient).toBeUndefined();
    expect(guard.releaseLock).toHaveBeenCalled();
  });

  it('正常: [live-delegate] に ID・所要時間・safety の有無を出し、本文は出さない', async () => {
    await POST(buildRequest(validBody));
    const [message, fields] = (logger.info as jest.Mock).mock.calls[0];
    expect(message).toBe('[live-delegate] 頭脳の応答を返します');
    expect(fields).toMatchObject({
      sessionId: 'live_1',
      delegationId: 'dlg_1',
      userId: 'u1',
      characterId: 'ageha-live',
      safety: false,
    });
    expect(typeof fields.brainMs).toBe('number');
    expect(JSON.stringify(fields)).not.toContain('こんにちは');
    expect(JSON.stringify(fields)).not.toContain('天気');
  });

  it('入力のキーワード検出: 固定文を text に、safety を相談先つきで返す', async () => {
    mockRunChatUseCase.mockImplementation(async function* () {
      yield { type: 'text', delta: 'つらいね。' };
      yield { type: 'safety', trigger: 'input_keyword', resources: [{ name: '窓口' }] };
      yield { type: 'done' };
    });
    const res = await POST(buildRequest(validBody));
    expect(await res.json()).toEqual({
      text: 'つらいね。',
      safety: { trigger: 'input_keyword', resources: [{ name: '窓口' }] },
    });
    expect((logger.info as jest.Mock).mock.calls[0][1].safety).toBe(true);
  });

  it('出力の検査で止められたら、差し替えの文を text にする', async () => {
    mockRunChatUseCase.mockImplementation(async function* () {
      yield { type: 'text', delta: '止められる元の応答' };
      yield {
        type: 'safety',
        trigger: 'output_moderation',
        resources: [],
        replacementText: '別の話をしよう。',
      };
      yield { type: 'done' };
    });
    const body = await (await POST(buildRequest(validBody))).json();
    expect(body.text).toBe('別の話をしよう。');
    expect(body.safety).toEqual({
      trigger: 'output_moderation',
      resources: [],
      replacementText: '別の話をしよう。',
    });
  });

  it('頭脳が例外を投げたら 500 にして、ロックを外す', async () => {
    mockRunChatUseCase.mockImplementation(async function* () {
      throw new Error('brain error');
      yield { type: 'done' as const };
    });
    const res = await POST(buildRequest(validBody));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({
      error: 'INTERNAL_ERROR',
      message: LIVE_ERROR_MESSAGES.INTERNAL_ERROR,
    });
    expect(guard.releaseLock).toHaveBeenCalled();
    expect(logger.info).not.toHaveBeenCalled();
  });
});
