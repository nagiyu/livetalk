/**
 * @jest-environment node
 */
import { POST } from '@/app/api/chat/route';
import { CHAT_ERROR_MESSAGES, CHAT_MAX_TEXT_LENGTH } from '@/app/api/chat/constants';
import { getSession } from '@/lib/server/session';
import { getLLMClient } from '@/lib/server/llm';
import { getVoiceClient } from '@/lib/server/voice';
import { DatabaseError } from '@nagiyu/aws';
import { errorReporter } from '@/lib/server/api-error-reporting';

jest.mock('@/lib/server/session', () => ({ getSession: jest.fn() }));
jest.mock('@nagiyu/aws', () => ({
  ...jest.requireActual('@nagiyu/aws'),
  reportErrorEvent: jest.fn().mockResolvedValue(null),
}));
jest.mock('@/lib/server/api-error-reporting', () => ({
  ...jest.requireActual('@/lib/server/api-error-reporting'),
  errorReporter: {
    report: jest.fn().mockResolvedValue(null),
    onError: jest.fn(() => jest.fn()),
  },
}));
jest.mock('@/lib/server/llm', () => ({
  getLLMClient: jest.fn(),
  getDecisionClient: jest.fn(),
}));
jest.mock('@/lib/server/voice', () => ({ getVoiceClient: jest.fn() }));
jest.mock('@/lib/server/safety', () => ({
  getModerationClient: jest.fn().mockReturnValue({}),
}));
jest.mock('@/lib/server/topic-retriever', () => ({
  getTopicRetriever: jest.fn().mockReturnValue({}),
}));

// runChatUseCase をモック化して依存 I/O を切り離す
jest.mock('@nagiyu/livetalk-core', () => ({
  ...jest.requireActual('@nagiyu/livetalk-core'),
  runChatUseCase: jest.fn(),
  createMessageRepository: jest.fn(),
  createCharacterStateRepository: jest.fn().mockReturnValue({}),
  createLifecycleRepository: jest.fn().mockReturnValue({}),
  createStudyTopicRepository: jest.fn().mockReturnValue({}),
  createFreshnessCheckRequestRepository: jest.fn().mockReturnValue({}),
  createNoteRepository: jest.fn().mockReturnValue({}),
  createConsolidationCursorRepository: jest.fn().mockReturnValue({}),
  createSafetyEventRepository: jest.fn().mockReturnValue({}),
  createChatGuardRepository: jest.fn(),
  createProfileRepository: jest.fn(),
}));

import {
  runChatUseCase,
  createMessageRepository,
  createChatGuardRepository,
  createProfileRepository,
} from '@nagiyu/livetalk-core';

const mockGetSession = getSession as jest.MockedFunction<typeof getSession>;
const mockRunChatUseCase = runChatUseCase as jest.Mock;
const mockGetChatGuardRepository = createChatGuardRepository as jest.Mock;
const mockGetProfileRepository = createProfileRepository as jest.Mock;

const consentedConsents = {
  termsAgreed: { version: '1.2.0', agreedAt: 0 },
  privacyAgreed: { version: '1.2.0', agreedAt: 0 },
  ageVerified: { value: true, verifiedAt: 0 },
};

/** getById が返すプロフィールを差し替えたプロフィールリポジトリのモックを仕込む */
const mockProfile = (profile: { consents?: unknown } | null) => {
  const getById = jest.fn().mockResolvedValue(profile);
  mockGetProfileRepository.mockReturnValue({ getById });
  return getById;
};

/** デフォルトのガードモック（全て通過させる） */
const makeDefaultGuardMock = () => ({
  tryConsumeRateLimit: jest.fn().mockResolvedValue({ allowed: true }),
  acquireLock: jest.fn().mockResolvedValue({ acquired: true, ownerToken: 'test-token' }),
  releaseLock: jest.fn().mockResolvedValue(undefined),
});

const validSession = {
  user: {
    id: 'u1',
    email: 'u@example.com',
    name: 'U',
    roles: [],
  },
  expires: new Date(Date.now() + 60 * 1000).toISOString(),
};

const buildRequest = (body: unknown): Request =>
  new Request('http://localhost/api/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });

async function readNDJSONStream(response: Response): Promise<unknown[]> {
  const text = await response.text();
  return text
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

describe('POST /api/chat', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockRunChatUseCase.mockImplementation(async function* () {
      yield { type: 'text', delta: 'こんにちは' };
      yield { type: 'done' };
    });
    (getLLMClient as jest.Mock).mockReturnValue({});
    (getVoiceClient as jest.Mock).mockReturnValue({});
    (createMessageRepository as jest.Mock).mockReturnValue({});
    mockGetChatGuardRepository.mockReturnValue(makeDefaultGuardMock());
    mockProfile({ consents: consentedConsents });
  });

  afterEach(() => {
    // 時刻を固定したテストが、後続のテストの時刻に影響しないようにする
    const now = Date.now as Partial<jest.Mock>;
    now.mockRestore?.();
  });

  it('未認証は 401', async () => {
    mockGetSession.mockResolvedValueOnce(null);
    const res = await POST(buildRequest({ text: 'hello' }));
    expect(res.status).toBe(401);
  });

  describe('認証済み', () => {
    beforeEach(() => {
      mockGetSession.mockResolvedValue(validSession);
    });

    it('JSON でない body は 400 INVALID_REQUEST', async () => {
      const res = await POST(buildRequest('not-json'));
      expect(res.status).toBe(400);
      const json = await res.json();
      expect(json.message).toBe(CHAT_ERROR_MESSAGES.INVALID_REQUEST);
    });

    it.each([
      ['null', 'null'],
      ['配列', '[{"text":"hello"}]'],
      ['文字列', '"hello"'],
      ['text が数値', { text: 1 }],
      ['text が配列', { text: ['hello'] }],
    ])('body が %s の場合は 400 INVALID_REQUEST で下流を呼ばない', async (_label, body) => {
      const guard = makeDefaultGuardMock();
      mockGetChatGuardRepository.mockReturnValue(guard);

      const res = await POST(buildRequest(body));
      expect(res.status).toBe(400);
      const json = await res.json();
      expect(json.message).toBe(CHAT_ERROR_MESSAGES.INVALID_REQUEST);
      expect(guard.acquireLock).not.toHaveBeenCalled();
      expect(guard.tryConsumeRateLimit).not.toHaveBeenCalled();
      expect(mockRunChatUseCase).not.toHaveBeenCalled();
    });

    it('text フィールドがない場合は 400 INVALID_REQUEST', async () => {
      const res = await POST(buildRequest({ foo: 'bar' }));
      expect(res.status).toBe(400);
      const json = await res.json();
      expect(json.message).toBe(CHAT_ERROR_MESSAGES.INVALID_REQUEST);
    });

    it('空白のみの text は 400 EMPTY_TEXT', async () => {
      const res = await POST(buildRequest({ text: '   ' }));
      expect(res.status).toBe(400);
      const json = await res.json();
      expect(json.message).toBe(CHAT_ERROR_MESSAGES.EMPTY_TEXT);
    });

    it('上限超過の text は 400 TEXT_TOO_LONG', async () => {
      const longText = 'あ'.repeat(CHAT_MAX_TEXT_LENGTH + 1);
      const res = await POST(buildRequest({ text: longText }));
      expect(res.status).toBe(400);
      const json = await res.json();
      expect(json.message).toBe(CHAT_ERROR_MESSAGES.TEXT_TOO_LONG);
    });

    it('成功時は 200 application/x-ndjson を返す', async () => {
      const res = await POST(buildRequest({ text: 'こんにちは' }));
      expect(res.status).toBe(200);
      expect(res.headers.get('Content-Type')).toBe('application/x-ndjson');
    });

    it('NDJSON ストリームに text/done events が含まれる', async () => {
      mockRunChatUseCase.mockImplementation(async function* () {
        yield { type: 'text', delta: 'お' };
        yield { type: 'text', delta: 'は' };
        yield { type: 'done' };
      });

      const res = await POST(buildRequest({ text: 'こんにちは' }));
      const events = await readNDJSONStream(res);

      expect(events).toEqual([
        { type: 'text', delta: 'お' },
        { type: 'text', delta: 'は' },
        { type: 'done' },
      ]);
    });

    it('sentence event も NDJSON に含まれる', async () => {
      mockRunChatUseCase.mockImplementation(async function* () {
        yield { type: 'text', delta: 'こんにちは。' };
        yield { type: 'sentence', index: 0, text: 'こんにちは。', audio: 'base64abc' };
        yield { type: 'done' };
      });

      const res = await POST(buildRequest({ text: 'hi' }));
      const events = await readNDJSONStream(res);

      expect(events[1]).toEqual({
        type: 'sentence',
        index: 0,
        text: 'こんにちは。',
        audio: 'base64abc',
      });
    });

    it('runChatUseCase がエラーをスローした場合は error event を emit して終了する', async () => {
      jest.spyOn(console, 'error').mockImplementation(() => {});
      mockRunChatUseCase.mockImplementation(async function* () {
        throw new Error('usecase error');
        yield { type: 'done' as const };
      });

      const res = await POST(buildRequest({ text: 'hello' }));
      expect(res.status).toBe(200);
      const events = await readNDJSONStream(res);
      expect(events[0]).toMatchObject({ type: 'error' });
      expect(errorReporter.report).toHaveBeenCalledWith(
        'Web API: チャットのストリーミングエラー',
        expect.objectContaining({ message: 'usecase error' })
      );
    });

    it('runChatUseCase に userId と userText が渡される', async () => {
      mockRunChatUseCase.mockImplementation(async function* () {
        yield { type: 'done' };
      });

      await POST(buildRequest({ text: '  テスト  ' }));

      expect(mockRunChatUseCase).toHaveBeenCalledWith(
        expect.objectContaining({ userId: 'u1', userText: 'テスト' })
      );
    });

    it('knowledgeId を含むリクエストも受理される（サーバ側では無視する。P5 で旧 Knowledge 経路撤去）', async () => {
      mockRunChatUseCase.mockImplementation(async function* () {
        yield { type: 'done' };
      });

      const res = await POST(buildRequest({ text: 'こんにちは', knowledgeId: 'k-abc' }));

      expect(res.status).toBe(200);
      const callArgs = mockRunChatUseCase.mock.calls[0][0];
      expect(callArgs.notificationKnowledgeId).toBeUndefined();
    });

    it('knowledgeId が数値型のリクエストは 400 INVALID_REQUEST', async () => {
      const res = await POST(buildRequest({ text: 'hello', knowledgeId: 123 }));
      expect(res.status).toBe(400);
      const json = await res.json();
      expect(json.message).toBe(CHAT_ERROR_MESSAGES.INVALID_REQUEST);
    });

    it('characterId を省略した場合は DEFAULT_CHARACTER_ID で動作する', async () => {
      mockRunChatUseCase.mockImplementation(async function* () {
        yield { type: 'done' };
      });

      const res = await POST(buildRequest({ text: 'こんにちは' }));
      expect(res.status).toBe(200);

      // runChatUseCase に characterId と character が渡されていることを確認する
      expect(mockRunChatUseCase).toHaveBeenCalledWith(
        expect.objectContaining({
          characterId: 'hiyori',
          character: expect.objectContaining({ id: 'hiyori' }),
        })
      );
    });

    it('characterId に登録済みの "hiyori" を指定した場合は正常に動作する', async () => {
      mockRunChatUseCase.mockImplementation(async function* () {
        yield { type: 'done' };
      });

      const res = await POST(buildRequest({ text: 'こんにちは', characterId: 'hiyori' }));
      expect(res.status).toBe(200);

      expect(mockRunChatUseCase).toHaveBeenCalledWith(
        expect.objectContaining({ characterId: 'hiyori' })
      );
    });

    it('runChatUseCase に topicRetriever / consolidationCursorRepository が渡され、旧 Memory/Knowledge 系は渡されない（P5 旧経路撤去）', async () => {
      mockRunChatUseCase.mockImplementation(async function* () {
        yield { type: 'done' };
      });

      await POST(buildRequest({ text: 'こんにちは' }));

      const callArgs = mockRunChatUseCase.mock.calls[0][0];
      expect(callArgs.topicRetriever).toBeDefined();
      expect(callArgs.consolidationCursorRepository).toBeDefined();
      expect(callArgs.memoryRetriever).toBeUndefined();
      expect(callArgs.memoryRepository).toBeUndefined();
      expect(callArgs.embeddingClient).toBeUndefined();
      expect(callArgs.memorySummaryRepository).toBeUndefined();
      expect(callArgs.knowledgeRepository).toBeUndefined();
      expect(callArgs.knowledgeMatcher).toBeUndefined();
      expect(callArgs.notificationKnowledgeId).toBeUndefined();
    });

    it('未登録の characterId を指定した場合は 400 INVALID_REQUEST を返す', async () => {
      const res = await POST(buildRequest({ text: 'こんにちは', characterId: 'unknown' }));
      expect(res.status).toBe(400);
      const json = await res.json();
      expect(json.message).toBe(CHAT_ERROR_MESSAGES.INVALID_REQUEST);
    });

    it('管理者でない利用者が管理者だけのキャラを指定すると 400 INVALID_REQUEST を返す', async () => {
      const res = await POST(buildRequest({ text: 'こんにちは', characterId: 'ageha-live' }));
      expect(res.status).toBe(400);
      const json = await res.json();
      expect(json.message).toBe(CHAT_ERROR_MESSAGES.INVALID_REQUEST);
      expect(mockRunChatUseCase).not.toHaveBeenCalled();
    });

    it('管理者は管理者だけのキャラで話せる', async () => {
      mockGetSession.mockResolvedValue({
        ...validSession,
        user: { ...validSession.user, roles: ['livetalk-admin'] },
      });
      const res = await POST(buildRequest({ text: 'こんにちは', characterId: 'ageha-live' }));
      expect(res.status).toBe(200);
      await readNDJSONStream(res);
      expect(mockRunChatUseCase).toHaveBeenCalledWith(
        expect.objectContaining({ characterId: 'ageha-live' })
      );
    });

    it('characterId が数値型のリクエストは 400 INVALID_REQUEST', async () => {
      const res = await POST(buildRequest({ text: 'hello', characterId: 123 }));
      expect(res.status).toBe(400);
      const json = await res.json();
      expect(json.message).toBe(CHAT_ERROR_MESSAGES.INVALID_REQUEST);
    });

    // ---- ガード: 同意の確認 ----

    it.each([
      ['プロフィールがない', null],
      [
        '利用規約の版が古い',
        { consents: { ...consentedConsents, termsAgreed: { version: '1.0.0', agreedAt: 0 } } },
      ],
      [
        'プライバシーポリシーの版が古い',
        { consents: { ...consentedConsents, privacyAgreed: { version: '1.0.0', agreedAt: 0 } } },
      ],
      [
        '年齢が未確認',
        { consents: { ...consentedConsents, ageVerified: { value: false, verifiedAt: 0 } } },
      ],
      ['同意が未保存', {}],
    ])(
      '%s場合は 403 CONSENT_REQUIRED で、ロック・レート・ストリームを使わない',
      async (_l, profile) => {
        mockProfile(profile);
        const guard = makeDefaultGuardMock();
        mockGetChatGuardRepository.mockReturnValue(guard);

        const res = await POST(buildRequest({ text: 'こんにちは' }));
        expect(res.status).toBe(403);
        const json = await res.json();
        expect(json).toEqual({
          error: 'CONSENT_REQUIRED',
          message: CHAT_ERROR_MESSAGES.CONSENT_REQUIRED,
        });
        expect(guard.acquireLock).not.toHaveBeenCalled();
        expect(guard.tryConsumeRateLimit).not.toHaveBeenCalled();
        expect(mockRunChatUseCase).not.toHaveBeenCalled();
      }
    );

    it('同意が有効なら従来どおり 200 でストリームする', async () => {
      const getById = mockProfile({ consents: consentedConsents });
      const res = await POST(buildRequest({ text: 'こんにちは' }));
      expect(res.status).toBe(200);
      expect(getById).toHaveBeenCalledWith({ userId: 'u1' });
      expect(mockRunChatUseCase).toHaveBeenCalled();
    });

    it('入力の検証に失敗する場合は同意を確認しない', async () => {
      const getById = mockProfile(null);
      const res = await POST(buildRequest({ text: '   ' }));
      expect(res.status).toBe(400);
      expect(getById).not.toHaveBeenCalled();
    });

    it('プロフィール取得に失敗したら通さず 500 を返し、ロック・レートを使わない', async () => {
      const getById = jest.fn().mockRejectedValue(new Error('DynamoDB down'));
      mockGetProfileRepository.mockReturnValue({ getById });
      const guard = makeDefaultGuardMock();
      mockGetChatGuardRepository.mockReturnValue(guard);

      const res = await POST(buildRequest({ text: 'こんにちは' }));
      expect(res.status).toBe(500);
      expect(guard.acquireLock).not.toHaveBeenCalled();
      expect(guard.tryConsumeRateLimit).not.toHaveBeenCalled();
      expect(mockRunChatUseCase).not.toHaveBeenCalled();
    });

    // ---- ガード適用順: ロック取得 → レートリミット ----

    it('ロック取得失敗（acquired=false）は 429 CONCURRENT_REQUEST を返す', async () => {
      const guardMock = makeDefaultGuardMock();
      guardMock.acquireLock.mockResolvedValue({ acquired: false });
      mockGetChatGuardRepository.mockReturnValue(guardMock);

      const res = await POST(buildRequest({ text: 'こんにちは' }));
      expect(res.status).toBe(429);
      const json = await res.json();
      expect(json.message).toBe(CHAT_ERROR_MESSAGES.CONCURRENT_REQUEST);
    });

    it('ロック取得失敗時は tryConsumeRateLimit が呼ばれない（レート枠を消費しない）', async () => {
      const guardMock = makeDefaultGuardMock();
      guardMock.acquireLock.mockResolvedValue({ acquired: false });
      mockGetChatGuardRepository.mockReturnValue(guardMock);

      await POST(buildRequest({ text: 'こんにちは' }));
      expect(guardMock.tryConsumeRateLimit).not.toHaveBeenCalled();
      expect(mockRunChatUseCase).not.toHaveBeenCalled();
    });

    it('ロック取得失敗時はストリームを開始しない', async () => {
      const guardMock = makeDefaultGuardMock();
      guardMock.acquireLock.mockResolvedValue({ acquired: false });
      mockGetChatGuardRepository.mockReturnValue(guardMock);

      await POST(buildRequest({ text: 'こんにちは' }));
      expect(mockRunChatUseCase).not.toHaveBeenCalled();
    });

    // ---- ガード: レートリミット ----

    it('上限を渡して判定を依頼し、通ればストリームを開始する', async () => {
      const guardMock = makeDefaultGuardMock();
      mockGetChatGuardRepository.mockReturnValue(guardMock);

      const res = await POST(buildRequest({ text: 'こんにちは' }));
      expect(res.status).toBe(200);
      expect(guardMock.tryConsumeRateLimit).toHaveBeenCalledWith('u1', expect.any(Number), {
        perMinute: 10,
        perHour: 100,
      });
    });

    it('1 分の窓で断られたら 429 RATE_LIMIT_EXCEEDED と次の分までの秒数の Retry-After を返す', async () => {
      // 分の開始から 15 秒後
      jest.spyOn(Date, 'now').mockReturnValue(473_696 * 3_600_000 + 15_000);
      const guardMock = makeDefaultGuardMock();
      guardMock.tryConsumeRateLimit.mockResolvedValue({ allowed: false, window: '1m' });
      mockGetChatGuardRepository.mockReturnValue(guardMock);

      const res = await POST(buildRequest({ text: 'こんにちは' }));
      expect(res.status).toBe(429);
      const json = await res.json();
      expect(json.error).toBe('RATE_LIMIT_EXCEEDED');
      expect(json.message).toBe(CHAT_ERROR_MESSAGES.RATE_LIMIT_EXCEEDED);
      expect(res.headers.get('Retry-After')).toBe('45');
    });

    it('1 時間の窓で断られたら 429 RATE_LIMIT_EXCEEDED と次の時間までの秒数の Retry-After を返す', async () => {
      // 時間の開始から 15 秒後
      jest.spyOn(Date, 'now').mockReturnValue(473_696 * 3_600_000 + 15_000);
      const guardMock = makeDefaultGuardMock();
      guardMock.tryConsumeRateLimit.mockResolvedValue({ allowed: false, window: '1h' });
      mockGetChatGuardRepository.mockReturnValue(guardMock);

      const res = await POST(buildRequest({ text: 'こんにちは' }));
      expect(res.status).toBe(429);
      const json = await res.json();
      expect(json.message).toBe(CHAT_ERROR_MESSAGES.RATE_LIMIT_EXCEEDED);
      expect(res.headers.get('Retry-After')).toBe('3585');
    });

    it('レート超過時はロックが解放される', async () => {
      jest.spyOn(console, 'warn').mockImplementation(() => {});
      const guardMock = makeDefaultGuardMock();
      guardMock.tryConsumeRateLimit.mockResolvedValue({ allowed: false, window: '1m' });
      mockGetChatGuardRepository.mockReturnValue(guardMock);

      await POST(buildRequest({ text: 'こんにちは' }));
      expect(guardMock.releaseLock).toHaveBeenCalled();
      expect(mockRunChatUseCase).not.toHaveBeenCalled();
    });

    // ---- フェイルオープン: DynamoDB 障害 ----

    it('ロック取得が DatabaseError を throw した場合はフェイルオープンで通す', async () => {
      jest.spyOn(console, 'warn').mockImplementation(() => {});
      const guardMock = makeDefaultGuardMock();
      guardMock.acquireLock.mockRejectedValue(new DatabaseError('DynamoDB 障害'));
      mockGetChatGuardRepository.mockReturnValue(guardMock);

      const res = await POST(buildRequest({ text: 'こんにちは' }));
      // フェイルオープン: 障害でもリクエストを通す
      expect(res.status).toBe(200);
      expect(mockRunChatUseCase).toHaveBeenCalled();
      expect(errorReporter.report).toHaveBeenCalledWith(
        'Web API: チャットのロック取得エラー (バイパス)',
        expect.any(DatabaseError)
      );
    });

    it('ロック取得が DatabaseError の場合は releaseLock が呼ばれない', async () => {
      jest.spyOn(console, 'warn').mockImplementation(() => {});
      const guardMock = makeDefaultGuardMock();
      guardMock.acquireLock.mockRejectedValue(new DatabaseError('DynamoDB 障害'));
      mockGetChatGuardRepository.mockReturnValue(guardMock);

      const res = await POST(buildRequest({ text: 'こんにちは' }));
      await readNDJSONStream(res);

      // ロックを取得していないため解放は不要
      expect(guardMock.releaseLock).not.toHaveBeenCalled();
    });

    it('tryConsumeRateLimit が DatabaseError を throw した場合はフェイルオープンで通す', async () => {
      jest.spyOn(console, 'warn').mockImplementation(() => {});
      const guardMock = makeDefaultGuardMock();
      guardMock.tryConsumeRateLimit.mockRejectedValue(new DatabaseError('DynamoDB 障害'));
      mockGetChatGuardRepository.mockReturnValue(guardMock);

      const res = await POST(buildRequest({ text: 'こんにちは' }));
      // フェイルオープン: 障害でもリクエストを通す
      expect(res.status).toBe(200);
      expect(mockRunChatUseCase).toHaveBeenCalled();
      expect(errorReporter.report).toHaveBeenCalledWith(
        'Web API: チャットのレートリミット確認エラー (バイパス)',
        expect.any(DatabaseError)
      );
    });

    // ---- ロック解放 ----

    it('ストリーム完了後に releaseLock が呼ばれる（finally で解放）', async () => {
      const guardMock = makeDefaultGuardMock();
      mockGetChatGuardRepository.mockReturnValue(guardMock);

      mockRunChatUseCase.mockImplementation(async function* () {
        yield { type: 'done' };
      });

      const res = await POST(buildRequest({ text: 'こんにちは' }));
      await readNDJSONStream(res);

      expect(guardMock.releaseLock).toHaveBeenCalled();
    });

    it('runChatUseCase がエラーを投げてもストリーム後に releaseLock が呼ばれる', async () => {
      jest.spyOn(console, 'error').mockImplementation(() => {});
      const guardMock = makeDefaultGuardMock();
      mockGetChatGuardRepository.mockReturnValue(guardMock);

      mockRunChatUseCase.mockImplementation(async function* () {
        throw new Error('エラー');
        yield { type: 'done' as const };
      });

      const res = await POST(buildRequest({ text: 'こんにちは' }));
      await readNDJSONStream(res);

      expect(guardMock.releaseLock).toHaveBeenCalled();
    });

    it('releaseLock には acquireLock に渡したのと同じユーザー ID とトークンが渡される', async () => {
      const guardMock = makeDefaultGuardMock();
      let capturedOwnerToken: string | undefined;
      // acquireLock に渡されたトークンをキャプチャし、返却値もそのトークンにする
      guardMock.acquireLock.mockImplementation(async (_userId: string, ownerToken: string) => {
        capturedOwnerToken = ownerToken;
        return { acquired: true, ownerToken };
      });
      mockGetChatGuardRepository.mockReturnValue(guardMock);

      mockRunChatUseCase.mockImplementation(async function* () {
        yield { type: 'done' };
      });

      const res = await POST(buildRequest({ text: 'こんにちは' }));
      await readNDJSONStream(res);

      // acquireLock に渡されたトークンが releaseLock にも渡されることを確認する
      expect(capturedOwnerToken).toBeDefined();
      expect(guardMock.releaseLock).toHaveBeenCalledWith('u1', capturedOwnerToken);
    });
  });
});
