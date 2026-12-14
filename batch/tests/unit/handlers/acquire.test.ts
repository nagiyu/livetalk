import type { InMemoryErrorEventWriter, ScheduledEvent } from '@nagiyu/aws';
import { createErrorEventWriter, resetErrorEventWriter } from '@nagiyu/aws';

// 骨格 (createScheduledHandler) は実物を使い、副作用のある DynamoDB 取得だけを差し替える。
// エラー報告は in-memory の書き込み先に入る
jest.mock('@nagiyu/aws', () => ({
  ...jest.requireActual('@nagiyu/aws'),
  getDynamoDBDocumentClient: jest.fn(() => ({})),
  getTableName: jest.fn(() => 'test-table'),
  createAuthUserRoleSourceReader: jest.fn(() => ({ kind: 'auth-reader' })),
}));

jest.mock('@nagiyu/livetalk-core', () => ({
  createTopicRepository: jest.fn(),
  createWebRawRepository: jest.fn(),
  createStudyTopicRepository: jest.fn(),
  createFreshnessCheckRequestRepository: jest.fn(),
  createExplorationRepository: jest.fn(() => ({ kind: 'exploration-repo' })),
  createLifecycleRepository: jest.fn(),
  createMessageRepository: jest.fn(),
  createStudyUsageRepository: jest.fn(),
  createProfileRepository: jest.fn(),
  OpenAIResearchClient: jest.fn(),
  OpenAIClient: jest.fn(),
  LLMWebFactChangeDetector: jest.fn(),
  LLMExplorationAngleGenerator: jest.fn(() => ({ kind: 'angle-generator' })),
  defaultUlidFactory: jest.fn(),
}));

const mockGetOpenAiApiKey = jest.fn();
jest.mock('../../../src/lib/secrets.js', () => ({
  getOpenAiApiKey: (...args: unknown[]) => mockGetOpenAiApiKey(...args),
}));

const mockAcquireAll = jest.fn();
jest.mock('../../../src/usecases/acquire.usecase.js', () => ({
  acquireAllUsers: (...args: unknown[]) => mockAcquireAll(...args),
}));

const makeEvent = (overrides: Partial<ScheduledEvent> = {}): ScheduledEvent => ({
  version: '0',
  id: 'event-001',
  'detail-type': 'Scheduled Event',
  source: 'aws.events',
  account: '123456789',
  time: '2026-07-08T00:45:00Z',
  region: 'ap-northeast-1',
  resources: [],
  detail: {},
  ...overrides,
});

/** 報告された ErrorEvent を取り出す */
function getReportedEvents() {
  return (createErrorEventWriter() as InMemoryErrorEventWriter).getRecords();
}

describe('acquire handler', () => {
  const originalAuthTable = process.env.AUTH_USERS_TABLE_NAME;

  beforeEach(() => {
    jest.clearAllMocks();
    mockGetOpenAiApiKey.mockResolvedValue('sk-test');
    process.env.USE_IN_MEMORY_DB = 'true';
    process.env.ERROR_EVENTS_TABLE_NAME = 'test-error-events';
    process.env.AUTH_USERS_TABLE_NAME = 'nagiyu-auth-users-dev';
    resetErrorEventWriter();
  });

  afterEach(() => {
    delete process.env.USE_IN_MEMORY_DB;
    delete process.env.ERROR_EVENTS_TABLE_NAME;
    if (originalAuthTable === undefined) {
      delete process.env.AUTH_USERS_TABLE_NAME;
    } else {
      process.env.AUTH_USERS_TABLE_NAME = originalAuthTable;
    }
    resetErrorEventWriter();
  });

  it('auth のユーザーテーブル名から reader を作って acquire に渡す', async () => {
    const { createAuthUserRoleSourceReader } = await import('@nagiyu/aws');
    mockAcquireAll.mockResolvedValue({ failedUsers: 0, failedUserIds: [] });

    const { handler } = await import('../../../src/handlers/acquire.js');
    await handler(makeEvent());

    expect(createAuthUserRoleSourceReader).toHaveBeenCalledWith('nagiyu-auth-users-dev', {});
    expect(mockAcquireAll).toHaveBeenCalledWith(
      expect.objectContaining({ authUserRoleSourceReader: { kind: 'auth-reader' } })
    );
  });

  it('AUTH_USERS_TABLE_NAME が未設定なら、勉強を始めずにエラーにする', async () => {
    delete process.env.AUTH_USERS_TABLE_NAME;

    const { handler, ACQUIRE_HANDLER_ERROR_MESSAGES } =
      await import('../../../src/handlers/acquire.js');
    await expect(handler(makeEvent())).rejects.toThrow(
      ACQUIRE_HANDLER_ERROR_MESSAGES.AUTH_USERS_TABLE_NAME_MISSING
    );
    expect(mockAcquireAll).not.toHaveBeenCalled();
  });

  it('正常処理時に 200 を返す', async () => {
    mockAcquireAll.mockResolvedValue({
      processedUsers: 5,
      skippedUsers: 0,
      failedUsers: 0,
      failedUserIds: [],
      requestsProcessed: 3,
      staleRefreshed: 2,
      staleChanged: 1,
      staleFactsReviewed: 4,
      selfStudied: 1,
      webRawWritten: 5,
      webSearchCalls: 9,
    });

    const { handler } = await import('../../../src/handlers/acquire.js');
    const response = await handler(makeEvent());

    expect(response.statusCode).toBe(200);
    const body = JSON.parse(response.body);
    expect(body.processedUsers).toBe(5);
    expect(body.webRawWritten).toBe(5);
    expect(body.webSearchCalls).toBe(9);
    // 探索の角度の生成器と記録のリポジトリを acquire に渡す
    expect(mockAcquireAll).toHaveBeenCalledWith(
      expect.objectContaining({
        angleGenerator: { kind: 'angle-generator' },
        explorationRepo: { kind: 'exploration-repo' },
      })
    );
  });

  it('例外発生時に throw する', async () => {
    mockAcquireAll.mockRejectedValue(new Error('DynamoDB 接続エラー'));

    const { handler } = await import('../../../src/handlers/acquire.js');
    await expect(handler(makeEvent())).rejects.toThrow('DynamoDB 接続エラー');
  });

  it('例外発生時に エラーを報告する', async () => {
    mockAcquireAll.mockRejectedValue(new Error('fatal'));

    const { handler } = await import('../../../src/handlers/acquire.js');
    await expect(handler(makeEvent({ id: 'ev-999' }))).rejects.toThrow();

    expect(getReportedEvents()).toEqual([
      expect.objectContaining({
        serviceId: 'livetalk',
        severity: 'error',
        title: 'acquire バッチ: 致命的エラー',
      }),
    ]);
  });

  it('部分失敗（failedUsers > 0）時に throw しエラーを報告する', async () => {
    mockAcquireAll.mockResolvedValue({
      processedUsers: 1,
      skippedUsers: 0,
      failedUsers: 1,
      failedUserIds: ['u1'],
      requestsProcessed: 0,
      staleRefreshed: 0,
      staleChanged: 0,
      staleFactsReviewed: 0,
      selfStudied: 0,
      webRawWritten: 0,
    });

    const { handler } = await import('../../../src/handlers/acquire.js');
    await expect(handler(makeEvent())).rejects.toThrow();

    expect(getReportedEvents()).toEqual([
      expect.objectContaining({
        serviceId: 'livetalk',
        severity: 'error',
        title: 'acquire バッチ: 部分失敗',
      }),
    ]);
    expect(JSON.parse(getReportedEvents()[0].context)).toEqual(
      expect.objectContaining({ failedUserIds: ['u1'] })
    );
  });
});
