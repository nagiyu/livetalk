import { logger } from '@nagiyu/common';
import { type VapidConfig } from '@nagiyu/common/push';

jest.mock('@nagiyu/common', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
  toErrorMessage: (e: unknown) => (e instanceof Error ? e.message : String(e)),
}));

jest.mock('@nagiyu/common/push', () => ({
  sendWebPushNotification: jest.fn(),
  sendWebPushNotifications: jest.fn(
    async (
      targets: unknown[],
      toSubscription: (target: unknown) => unknown,
      payload: unknown,
      vapidConfig: unknown
    ) => {
      // 共通ライブラリ内部の import はモックできないため、単体送信モックを逐次呼ぶ振る舞いを再現する
      const send = jest.requireMock('@nagiyu/common/push').sendWebPushNotification;
      const result = { sent: [] as unknown[], invalid: [] as unknown[], failed: [] as unknown[] };
      for (const target of targets) {
        try {
          const ok = await send(toSubscription(target), payload, vapidConfig);
          (ok ? result.sent : result.invalid).push(target);
        } catch (error) {
          result.failed.push({ target, error });
        }
      }
      return result;
    }
  ),
  getVapidConfig: jest.fn(
    () =>
      ({
        subject: 'mailto:test@example.com',
        publicKey: 'pub',
        privateKey: 'priv',
      }) satisfies VapidConfig
  ),
}));

/**
 * @nagiyu/livetalk-core モック。
 * リブトーク知識・記憶再設計 P5（PR1）: notify の依存を KnowledgeRepository/InterestRepository/
 * IEmbeddingClient から TopicRepository（listTopicHeadersByCareDesc / listWebFacts）へ差し替え、
 * detectCriticalKnowledge → detectCriticalTopic へリネーム。
 */
jest.mock('@nagiyu/livetalk-core', () => ({
  DEFAULT_CHARACTER_ID: 'hiyori',
  buildNotificationMessage: jest.fn(() => ({ title: 'テスト', body: '本文' })),
  buildCriticalNotificationMessage: jest.fn(() => ({ title: 'テスト（重要）', body: '重要本文' })),
  buildSuggestedReply: jest.fn((topic?: string) =>
    topic ? `${topic}について教えて` : '話したいことってなに？'
  ),
  detectCriticalTopic: jest.fn(),
  canNotifyCritical: jest.fn(() => true),
  shouldNotifyNow: jest.fn(),
  getAllCharacterIds: jest.fn(() => ['hiyori']),
  getCharacterDefinitionById: jest.fn((id: string) => ({
    id,
    displayName: id === 'hiyori' ? '桃瀬ひより' : 'アゲハ',
    notificationName: id === 'hiyori' ? 'ひより' : 'アゲハ',
  })),
  selectNotificationsToSend: jest.fn(),
  // 勉強停止の判定は純粋関数なので実物を使う（判定条件そのものを通知側から確かめるため）
  isStudyPaused: jest.requireActual('../../../../core/src/study/active-window.js').isStudyPaused,
  findLastUserMessageAt: jest.requireActual('../../../../core/src/study/active-window.js')
    .findLastUserMessageAt,
  // 鮮度確認の依頼も純粋関数 + 渡したリポジトリへの記録だけなので実物を使う
  hasStaleWebFact: jest.requireActual('../../../../core/src/study/freshness-check.js')
    .hasStaleWebFact,
  selectCriticalCandidateTopics: jest.requireActual(
    '../../../../core/src/notification/critical-candidates.js'
  ).selectCriticalCandidateTopics,
  partitionCriticalCandidates: jest.requireActual(
    '../../../../core/src/notification/critical-candidates.js'
  ).partitionCriticalCandidates,
  toSentCriticals: jest.requireActual('../../../../core/src/notification/critical-candidates.js')
    .toSentCriticals,
  requestFreshnessChecks: jest.requireActual('../../../../core/src/study/freshness-check.js')
    .requestFreshnessChecks,
  computeIntensityFactor: jest.fn(() => 1),
  computeDailyNormalCap: jest.fn(() => 1),
  extractSessionStartTimes: jest.fn(() => []),
  defaultUlidFactory: jest.fn(() => 'ULID-0001'),
  NOTIFICATION_EVENT_TTL_SECONDS: 2592000,
  NOTIFY_CRITICAL_CARE_THRESHOLD: 3,
  NOTIFY_TOPIC_HEADER_READ_LIMIT: 10,
  // 判定に使う会話の読み始めは純粋関数なので実物を使う
  resolveNotifyMessageSinceMs:
    jest.requireActual('@nagiyu/livetalk-core').resolveNotifyMessageSinceMs,
  NOTIFY_EVENT_READ_LIMIT: jest.requireActual('@nagiyu/livetalk-core').NOTIFY_EVENT_READ_LIMIT,
  NOTIFY_SESSION_GAP_MINUTES: 60,
  // 同意の判定は純粋関数なので実物を使う
  isConsentValid: jest.requireActual('@nagiyu/livetalk-core').isConsentValid,
  LIVETALK_TERMS_VERSION: jest.requireActual('@nagiyu/livetalk-core').LIVETALK_TERMS_VERSION,
  LIVETALK_PRIVACY_VERSION: jest.requireActual('@nagiyu/livetalk-core').LIVETALK_PRIVACY_VERSION,
}));

/** 現行の版に同意済みで有効な同意 */
const validConsents = {
  termsAgreed: {
    version: jest.requireActual('@nagiyu/livetalk-core').LIVETALK_TERMS_VERSION,
    agreedAt: 1,
  },
  privacyAgreed: {
    version: jest.requireActual('@nagiyu/livetalk-core').LIVETALK_PRIVACY_VERSION,
    agreedAt: 1,
  },
  ageVerified: { value: true, verifiedAt: 1 },
};

function makeProfileRepo(userIds: string[] = ['u1']) {
  return {
    listAllUserIds: jest.fn().mockResolvedValue(userIds),
    getById: jest.fn().mockImplementation(async ({ userId }: { userId: string }) => ({
      userId,
      consents: validConsents,
    })),
  };
}

const mockSendWebPush = jest.requireMock('@nagiyu/common/push')
  .sendWebPushNotification as jest.Mock;
const core = jest.requireMock('@nagiyu/livetalk-core');
const mockDetectCriticalTopic = core.detectCriticalTopic as jest.Mock;
const mockShouldNotifyNow = core.shouldNotifyNow as jest.Mock;
const mockCanNotifyCritical = core.canNotifyCritical as jest.Mock;
const mockGetAllCharacterIds = core.getAllCharacterIds as jest.Mock;
const mockSelectNotificationsToSend = core.selectNotificationsToSend as jest.Mock;

function makeLifecycleRepo(
  lifecycle = {
    userId: 'u1',
    characterId: 'hiyori',
    bedtime: '01:30',
    wakeUpTime: '09:30',
    createdAt: 0,
    updatedAt: 0,
  }
) {
  return { get: jest.fn().mockResolvedValue(lifecycle) };
}

function makeMessageRepo(messages = [{ role: 'user', createdAt: Date.now() - 1000 }]) {
  return {
    listSince: jest.fn().mockResolvedValue(messages),
  };
}

/**
 * デフォルトの Topic ヘッダ（care 降順を模擬した 1 件）。
 * 平常通知は WEB fact を持つ Topic だけを話題にするので、既定では各 Topic が
 * 確認の要らない WEB fact を 1 件持つものとする。
 */
function makeTopicRepo(
  topics: Array<{ topicId: string; subject: string; care: number }> = [
    { topicId: 't1', subject: 'TypeScript', care: 5 },
  ]
) {
  return {
    listTopicHeadersByCareDesc: jest.fn().mockResolvedValue(topics),
    listWebFacts: jest.fn().mockResolvedValue([{ factId: 'f0', volatility: 'stable' }]),
  };
}

function makePushSubscriptionRepo(
  subscriptions = [
    {
      subscriptionId: 'sub_1',
      endpoint: 'https://push.example.com/1',
      p256dhKey: 'p',
      authKey: 'a',
    },
  ]
) {
  return {
    listByUser: jest.fn().mockResolvedValue(subscriptions),
    delete: jest.fn().mockResolvedValue(undefined),
  };
}

function makeNotifEventRepo() {
  return {
    listByUser: jest.fn().mockResolvedValue([]),
    put: jest.fn().mockResolvedValue({}),
  };
}

function makeFreshnessRepo() {
  return { put: jest.fn().mockResolvedValue(undefined) };
}

function makeLlmClient() {
  return {};
}

function makeParams(overrides = {}) {
  return {
    profileRepo: makeProfileRepo() as never,
    lifecycleRepo: makeLifecycleRepo() as never,
    messageRepo: makeMessageRepo() as never,
    topicRepo: makeTopicRepo() as never,
    pushSubscriptionRepo: makePushSubscriptionRepo() as never,
    notifEventRepo: makeNotifEventRepo() as never,
    freshnessCheckRequestRepo: makeFreshnessRepo() as never,
    llmClient: makeLlmClient() as never,
    vapidConfig: {
      subject: 'mailto:test@example.com',
      publicKey: 'pub',
      privateKey: 'priv',
    } satisfies VapidConfig,
    ...overrides,
  };
}

describe('notifyAllUsers', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    // デフォルト: 1 キャラ（hiyori）のみ走査
    mockGetAllCharacterIds.mockReturnValue(['hiyori']);
    // デフォルト: hiyori の normal 発火を選抜
    mockSelectNotificationsToSend.mockReturnValue({
      criticalCharacterIds: [],
      normalCharacterId: 'hiyori',
    });
  });

  it('shouldNotifyNow が通知発火 → notifiedUsers が増える', async () => {
    mockDetectCriticalTopic.mockResolvedValue({ isCritical: false, topicId: null, factId: null });
    mockShouldNotifyNow.mockReturnValue({
      notify: true,
      kind: 'normal',
      toneBucket: 'normal',
      elapsedMs: 86400000,
    });
    mockSendWebPush.mockResolvedValue(true);

    const { notifyAllUsers } = await import('../../../src/usecases/notify.usecase.js');
    const result = await notifyAllUsers(makeParams());

    expect(result.notifiedUsers).toBe(1);
    expect(result.skippedUsers).toBe(0);
    expect(result.failedUsers).toBe(0);
  });

  it('shouldNotifyNow が not_due → skippedUsers が増える', async () => {
    mockDetectCriticalTopic.mockResolvedValue({ isCritical: false, topicId: null, factId: null });
    mockShouldNotifyNow.mockReturnValue({ notify: false, reason: 'not_due' });
    // 全キャラが発火しないので normalCharacterId=null にする
    mockSelectNotificationsToSend.mockReturnValue({
      criticalCharacterIds: [],
      normalCharacterId: null,
    });

    const { notifyAllUsers } = await import('../../../src/usecases/notify.usecase.js');
    const result = await notifyAllUsers(makeParams());

    expect(result.notifiedUsers).toBe(0);
    expect(result.skippedUsers).toBe(1);
  });

  it('lifecycle が null のキャラはスキップ', async () => {
    const lifecycleRepo = { get: jest.fn().mockResolvedValue(null) };
    mockDetectCriticalTopic.mockResolvedValue({ isCritical: false, topicId: null, factId: null });
    // 全キャラがスキップされる（候補なし）
    mockSelectNotificationsToSend.mockReturnValue({
      criticalCharacterIds: [],
      normalCharacterId: null,
    });

    const { notifyAllUsers } = await import('../../../src/usecases/notify.usecase.js');
    const result = await notifyAllUsers(makeParams({ lifecycleRepo: lifecycleRepo as never }));

    expect(result.skippedUsers).toBe(1);
    expect(mockShouldNotifyNow).not.toHaveBeenCalled();
  });

  it('サブスクリプションなしのユーザーはスキップ', async () => {
    const pushSubscriptionRepo = makePushSubscriptionRepo([]);
    mockDetectCriticalTopic.mockResolvedValue({ isCritical: false, topicId: null, factId: null });
    mockShouldNotifyNow.mockReturnValue({
      notify: true,
      kind: 'normal',
      toneBucket: 'normal',
      elapsedMs: DAY,
    });

    const { notifyAllUsers } = await import('../../../src/usecases/notify.usecase.js');
    const result = await notifyAllUsers(
      makeParams({ pushSubscriptionRepo: pushSubscriptionRepo as never })
    );

    expect(result.skippedUsers).toBe(1);
    expect(mockSendWebPush).not.toHaveBeenCalled();
  });

  it('critical 判定 → buildCriticalNotificationMessage が呼ばれる', async () => {
    mockDetectCriticalTopic.mockResolvedValue({ isCritical: true, topicId: 't1', factId: 'f1' });
    mockShouldNotifyNow.mockReturnValue({ notify: true, kind: 'critical', topicId: 't1' });
    mockSelectNotificationsToSend.mockReturnValue({
      criticalCharacterIds: ['hiyori'],
      normalCharacterId: null,
    });
    mockSendWebPush.mockResolvedValue(true);

    const { notifyAllUsers } = await import('../../../src/usecases/notify.usecase.js');
    await notifyAllUsers(makeParams());

    expect(core.buildCriticalNotificationMessage).toHaveBeenCalled();
  });

  it('critical 通知は予定の日付を記録に残す', async () => {
    mockDetectCriticalTopic.mockResolvedValue({
      isCritical: true,
      topicId: 't1',
      factId: 'f1',
      eventDate: '2026-06-12',
    });
    mockShouldNotifyNow.mockReturnValue({ notify: true, kind: 'critical', topicId: 't1' });
    mockSelectNotificationsToSend.mockReturnValue({
      criticalCharacterIds: ['hiyori'],
      normalCharacterId: null,
    });
    mockSendWebPush.mockResolvedValue(true);

    const notifEventRepo = makeNotifEventRepo();
    const { notifyAllUsers } = await import('../../../src/usecases/notify.usecase.js');
    await notifyAllUsers(makeParams({ notifEventRepo: notifEventRepo as never }));

    expect(notifEventRepo.put).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'critical', topicId: 't1', eventDate: '2026-06-12' })
    );
  });

  it('送り済みの重要通知だけを、予定の日付つきで判定に渡す', async () => {
    mockDetectCriticalTopic.mockResolvedValue({
      isCritical: false,
      topicId: null,
      factId: null,
      eventDate: null,
    });
    mockShouldNotifyNow.mockReturnValue({ notify: false, reason: 'test' });

    const base = { userId: 'u1', characterId: 'hiyori', title: 't', body: 'b' };
    const notifEventRepo = makeNotifEventRepo();
    notifEventRepo.listByUser.mockResolvedValue([
      { ...base, notifId: 'n1', kind: 'critical', topicId: 't1', eventDate: '2026-06-12' },
      { ...base, notifId: 'n2', kind: 'critical', topicId: 't2' },
      { ...base, notifId: 'n3', kind: 'normal', topicId: 't3' },
      { ...base, notifId: 'n4', kind: 'critical', characterId: 'ageha', topicId: 't4' },
    ]);

    const { notifyAllUsers } = await import('../../../src/usecases/notify.usecase.js');
    await notifyAllUsers(makeParams({ notifEventRepo: notifEventRepo as never }));

    expect(mockDetectCriticalTopic).toHaveBeenCalledWith(
      expect.objectContaining({
        sentCriticals: [
          { topicId: 't1', eventDate: '2026-06-12' },
          { topicId: 't2', eventDate: undefined },
        ],
      })
    );
  });

  it('Push 送信が false を返す（無効サブスクリプション）→ サブスクリプションを削除', async () => {
    mockDetectCriticalTopic.mockResolvedValue({ isCritical: false, topicId: null, factId: null });
    mockShouldNotifyNow.mockReturnValue({
      notify: true,
      kind: 'normal',
      toneBucket: 'normal',
      elapsedMs: DAY,
    });
    mockSendWebPush.mockResolvedValue(false); // 無効

    const pushSubscriptionRepo = makePushSubscriptionRepo();
    const { notifyAllUsers } = await import('../../../src/usecases/notify.usecase.js');
    await notifyAllUsers(makeParams({ pushSubscriptionRepo: pushSubscriptionRepo as never }));

    expect(pushSubscriptionRepo.delete).toHaveBeenCalledWith({
      userId: 'u1',
      subscriptionId: 'sub_1',
    });
  });

  it('無効サブスクリプションの削除に失敗しても、他の送信成功分の notifEvent は保存される', async () => {
    mockDetectCriticalTopic.mockResolvedValue({ isCritical: false, topicId: null, factId: null });
    mockShouldNotifyNow.mockReturnValue({
      notify: true,
      kind: 'normal',
      toneBucket: 'normal',
      elapsedMs: DAY,
    });
    mockSendWebPush.mockResolvedValueOnce(true).mockResolvedValueOnce(false);

    const pushSubscriptionRepo = makePushSubscriptionRepo([
      {
        subscriptionId: 'sub_1',
        endpoint: 'https://push.example.com/1',
        p256dhKey: 'p',
        authKey: 'a',
      },
      {
        subscriptionId: 'sub_2',
        endpoint: 'https://push.example.com/2',
        p256dhKey: 'p',
        authKey: 'a',
      },
    ]);
    pushSubscriptionRepo.delete.mockRejectedValue(new Error('delete failed'));
    const notifEventRepo = makeNotifEventRepo();
    const { notifyAllUsers } = await import('../../../src/usecases/notify.usecase.js');
    const result = await notifyAllUsers(
      makeParams({
        pushSubscriptionRepo: pushSubscriptionRepo as never,
        notifEventRepo: notifEventRepo as never,
      })
    );

    expect(notifEventRepo.put).toHaveBeenCalledTimes(1);
    expect(result.notifiedUsers).toBe(1);
    expect(result.failedUsers).toBe(0);
    expect(logger.warn).toHaveBeenCalledWith(
      '[notifyAllUsers] 無効なサブスクリプションの削除失敗（継続）',
      expect.objectContaining({ userId: 'u1', subscriptionId: 'sub_2', error: 'delete failed' })
    );
  });

  it('全送信が false でも notifEvent は保存されない（sentCount=0）', async () => {
    mockDetectCriticalTopic.mockResolvedValue({ isCritical: false, topicId: null, factId: null });
    mockShouldNotifyNow.mockReturnValue({
      notify: true,
      kind: 'normal',
      toneBucket: 'normal',
      elapsedMs: DAY,
    });
    mockSendWebPush.mockResolvedValue(false);

    const notifEventRepo = makeNotifEventRepo();
    const { notifyAllUsers } = await import('../../../src/usecases/notify.usecase.js');
    const result = await notifyAllUsers(makeParams({ notifEventRepo: notifEventRepo as never }));

    expect(notifEventRepo.put).not.toHaveBeenCalled();
    expect(result.skippedUsers).toBe(1); // sentCount=0 → skipped
  });

  it('ユーザー処理で例外 → failedUsers にカウントしてループ継続', async () => {
    // profileRepo が 2 ユーザーを返す
    const profileRepo = makeProfileRepo(['u1', 'u2']);
    // pushSubscriptionRepo が throw → processUser 全体が例外
    const pushSubscriptionRepo = {
      listByUser: jest.fn().mockRejectedValue(new Error('DynamoDB エラー')),
      delete: jest.fn(),
    };

    const { notifyAllUsers } = await import('../../../src/usecases/notify.usecase.js');
    const result = await notifyAllUsers(
      makeParams({
        profileRepo: profileRepo as never,
        pushSubscriptionRepo: pushSubscriptionRepo as never,
      })
    );

    expect(result.failedUsers).toBe(2);
    expect(result.failedUserIds).toContain('u1');
    expect(result.failedUserIds).toContain('u2');
  });

  it('normal 通知で Topic の topicId が notifEvent に保存される', async () => {
    mockDetectCriticalTopic.mockResolvedValue({ isCritical: false, topicId: null, factId: null });
    mockShouldNotifyNow.mockReturnValue({
      notify: true,
      kind: 'normal',
      toneBucket: 'normal',
      elapsedMs: DAY,
    });
    mockSendWebPush.mockResolvedValue(true);

    const notifEventRepo = makeNotifEventRepo();
    const { notifyAllUsers } = await import('../../../src/usecases/notify.usecase.js');
    await notifyAllUsers(makeParams({ notifEventRepo: notifEventRepo as never }));

    expect(notifEventRepo.put).toHaveBeenCalledWith(expect.objectContaining({ topicId: 't1' }));
  });

  it('notifEvent の expiresAt は通知時刻の 30 日後 (ミリ秒) になる', async () => {
    mockDetectCriticalTopic.mockResolvedValue({ isCritical: false, topicId: null, factId: null });
    mockShouldNotifyNow.mockReturnValue({
      notify: true,
      kind: 'normal',
      toneBucket: 'normal',
      elapsedMs: DAY,
    });
    mockSendWebPush.mockResolvedValue(true);

    const fixedNow = new Date('2026-06-01T05:00:00Z');
    const notifEventRepo = makeNotifEventRepo();
    const { notifyAllUsers } = await import('../../../src/usecases/notify.usecase.js');
    await notifyAllUsers(
      makeParams({ notifEventRepo: notifEventRepo as never, now: () => fixedNow })
    );

    expect(notifEventRepo.put).toHaveBeenCalledWith(
      expect.objectContaining({ expiresAt: fixedNow.getTime() + 30 * DAY })
    );
  });

  describe('Phase B: 全キャラ走査', () => {
    it('複数キャラに lifecycle あり → 各キャラ独立判定が走る', async () => {
      // 2 キャラ（hiyori, ageha）を走査
      mockGetAllCharacterIds.mockReturnValue(['hiyori', 'ageha']);
      mockDetectCriticalTopic.mockResolvedValue({ isCritical: false, topicId: null, factId: null });
      mockShouldNotifyNow.mockReturnValue({
        notify: true,
        kind: 'normal',
        toneBucket: 'normal',
        elapsedMs: DAY,
      });
      // ageha を選抜
      mockSelectNotificationsToSend.mockReturnValue({
        criticalCharacterIds: [],
        normalCharacterId: 'ageha',
      });
      mockSendWebPush.mockResolvedValue(true);

      const { notifyAllUsers } = await import('../../../src/usecases/notify.usecase.js');
      await notifyAllUsers(makeParams());

      // shouldNotifyNow が 2 回（hiyori と ageha それぞれ）呼ばれる
      expect(mockShouldNotifyNow).toHaveBeenCalledTimes(2);
    });

    it('2 キャラとも normal 発火資格 → 調停で 1 体だけ選抜されて put/push される', async () => {
      mockGetAllCharacterIds.mockReturnValue(['hiyori', 'ageha']);
      mockDetectCriticalTopic.mockResolvedValue({ isCritical: false, topicId: null, factId: null });
      mockShouldNotifyNow.mockReturnValue({
        notify: true,
        kind: 'normal',
        toneBucket: 'normal',
        elapsedMs: DAY,
      });
      // 調停結果: ageha のみ選抜
      mockSelectNotificationsToSend.mockReturnValue({
        criticalCharacterIds: [],
        normalCharacterId: 'ageha',
      });
      mockSendWebPush.mockResolvedValue(true);

      const notifEventRepo = makeNotifEventRepo();
      const { notifyAllUsers } = await import('../../../src/usecases/notify.usecase.js');
      await notifyAllUsers(makeParams({ notifEventRepo: notifEventRepo as never }));

      // put は 1 回（ageha 分のみ）
      expect(notifEventRepo.put).toHaveBeenCalledTimes(1);
      expect(notifEventRepo.put).toHaveBeenCalledWith(
        expect.objectContaining({ characterId: 'ageha' })
      );
      // push も 1 回
      expect(mockSendWebPush).toHaveBeenCalledTimes(1);
    });

    it('critical は複数キャラで独立に送られる', async () => {
      mockGetAllCharacterIds.mockReturnValue(['hiyori', 'ageha']);
      mockDetectCriticalTopic.mockResolvedValue({ isCritical: true, topicId: 't1', factId: 'f1' });
      mockShouldNotifyNow.mockReturnValue({
        notify: true,
        kind: 'critical',
        topicId: 't1',
      });
      // hiyori と ageha 両方 critical で送る
      mockSelectNotificationsToSend.mockReturnValue({
        criticalCharacterIds: ['hiyori', 'ageha'],
        normalCharacterId: null,
      });
      mockSendWebPush.mockResolvedValue(true);

      const notifEventRepo = makeNotifEventRepo();
      const { notifyAllUsers } = await import('../../../src/usecases/notify.usecase.js');
      await notifyAllUsers(makeParams({ notifEventRepo: notifEventRepo as never }));

      // 2 キャラ分の put が呼ばれる
      expect(notifEventRepo.put).toHaveBeenCalledTimes(2);
      expect(notifEventRepo.put).toHaveBeenCalledWith(
        expect.objectContaining({ characterId: 'hiyori' })
      );
      expect(notifEventRepo.put).toHaveBeenCalledWith(
        expect.objectContaining({ characterId: 'ageha' })
      );
    });

    it('lifecycle 無しキャラはスキップ', async () => {
      mockGetAllCharacterIds.mockReturnValue(['hiyori', 'ageha']);
      const lifecycleRepo = {
        // hiyori のみ lifecycle あり、ageha はなし
        get: jest.fn().mockImplementation(({ characterId }: { characterId: string }) => {
          if (characterId === 'hiyori') {
            return Promise.resolve({
              userId: 'u1',
              characterId: 'hiyori',
              bedtime: '01:30',
              wakeUpTime: '09:30',
              createdAt: 0,
              updatedAt: 0,
            });
          }
          return Promise.resolve(null);
        }),
      };

      mockDetectCriticalTopic.mockResolvedValue({ isCritical: false, topicId: null, factId: null });
      mockShouldNotifyNow.mockReturnValue({
        notify: true,
        kind: 'normal',
        toneBucket: 'normal',
        elapsedMs: DAY,
      });
      mockSelectNotificationsToSend.mockReturnValue({
        criticalCharacterIds: [],
        normalCharacterId: 'hiyori',
      });
      mockSendWebPush.mockResolvedValue(true);

      const { notifyAllUsers } = await import('../../../src/usecases/notify.usecase.js');
      await notifyAllUsers(makeParams({ lifecycleRepo: lifecycleRepo as never }));

      // shouldNotifyNow は hiyori のみ（1 回）
      expect(mockShouldNotifyNow).toHaveBeenCalledTimes(1);
    });

    it('キャラ単位の履歴フィルタが効く（他キャラの通知が interval/cap に影響しない）', async () => {
      mockGetAllCharacterIds.mockReturnValue(['hiyori', 'ageha']);
      mockDetectCriticalTopic.mockResolvedValue({ isCritical: false, topicId: null, factId: null });

      // shouldNotifyNow に渡される notificationEvents を捕捉
      const capturedEventsByCharacter: Record<string, unknown[]> = {};
      mockShouldNotifyNow.mockImplementation(
        (input: {
          notificationEvents: unknown[];
          lifecycle: { characterId?: string };
          [key: string]: unknown;
        }) => {
          const charId = input.lifecycle?.characterId ?? 'unknown';
          capturedEventsByCharacter[charId] = input.notificationEvents;
          return { notify: false, reason: 'not_due' };
        }
      );
      mockSelectNotificationsToSend.mockReturnValue({
        criticalCharacterIds: [],
        normalCharacterId: null,
      });

      // hiyori と ageha 両方の通知イベントをリポジトリが返す
      const notifEventRepo = {
        listByUser: jest.fn().mockResolvedValue([
          {
            userId: 'u1',
            notifId: 'n1',
            characterId: 'hiyori',
            kind: 'normal',
            title: 'x',
            body: 'x',
            createdAt: Date.now() - DAY,
            updatedAt: 0,
            expiresAt: 0,
          },
          {
            userId: 'u1',
            notifId: 'n2',
            characterId: 'ageha',
            kind: 'normal',
            title: 'x',
            body: 'x',
            createdAt: Date.now() - 2 * DAY,
            updatedAt: 0,
            expiresAt: 0,
          },
        ]),
        put: jest.fn().mockResolvedValue({}),
      };

      const lifecycleRepo = {
        get: jest.fn().mockImplementation(({ characterId }: { characterId: string }) => {
          return Promise.resolve({
            userId: 'u1',
            characterId,
            bedtime: '01:30',
            wakeUpTime: '09:30',
            createdAt: 0,
            updatedAt: 0,
          });
        }),
      };

      const { notifyAllUsers } = await import('../../../src/usecases/notify.usecase.js');
      await notifyAllUsers(
        makeParams({
          notifEventRepo: notifEventRepo as never,
          lifecycleRepo: lifecycleRepo as never,
        })
      );

      // hiyori には hiyori の通知のみ（1 件）が渡される
      const hiyoriEvents = capturedEventsByCharacter['hiyori'];
      expect(hiyoriEvents).toBeDefined();
      if (hiyoriEvents) {
        expect(
          hiyoriEvents.every((e) => (e as { characterId: string }).characterId === 'hiyori')
        ).toBe(true);
        expect(hiyoriEvents).toHaveLength(1);
      }
    });
  });

  describe('Phase B: push payload に characterId', () => {
    it('送信 payload に data.characterId と data.url が含まれる', async () => {
      mockDetectCriticalTopic.mockResolvedValue({ isCritical: false, topicId: null, factId: null });
      mockShouldNotifyNow.mockReturnValue({
        notify: true,
        kind: 'normal',
        toneBucket: 'normal',
        elapsedMs: DAY,
      });
      mockSelectNotificationsToSend.mockReturnValue({
        criticalCharacterIds: [],
        normalCharacterId: 'hiyori',
      });
      mockSendWebPush.mockResolvedValue(true);

      const { notifyAllUsers } = await import('../../../src/usecases/notify.usecase.js');
      await notifyAllUsers(makeParams());

      // sendWebPushNotification の第 2 引数（payload）を確認
      const payloadArg = mockSendWebPush.mock.calls[0][1];
      expect(payloadArg.data).toMatchObject({
        characterId: 'hiyori',
        url: '/?character=hiyori&from=push',
      });
    });

    it('notifEvent の put に characterId が含まれる', async () => {
      mockDetectCriticalTopic.mockResolvedValue({ isCritical: false, topicId: null, factId: null });
      mockShouldNotifyNow.mockReturnValue({
        notify: true,
        kind: 'normal',
        toneBucket: 'normal',
        elapsedMs: DAY,
      });
      mockSelectNotificationsToSend.mockReturnValue({
        criticalCharacterIds: [],
        normalCharacterId: 'hiyori',
      });
      mockSendWebPush.mockResolvedValue(true);

      const notifEventRepo = makeNotifEventRepo();
      const { notifyAllUsers } = await import('../../../src/usecases/notify.usecase.js');
      await notifyAllUsers(makeParams({ notifEventRepo: notifEventRepo as never }));

      expect(notifEventRepo.put).toHaveBeenCalledWith(
        expect.objectContaining({ characterId: 'hiyori' })
      );
    });
  });

  describe('Phase 2: ネタ使い回し抑制（Topic 版）', () => {
    it('直近通知で使用済みの TopicID を避けて未使用の Topic が選ばれる', async () => {
      // t1 は使用済み、t2 は未使用 → t2 が選ばれること
      const topicRepo = makeTopicRepo([
        { topicId: 't1', subject: 'TypeScript', care: 5 },
        { topicId: 't2', subject: 'React', care: 4 },
      ]);
      // 直近 60 件の通知イベントに t1 が含まれる（hiyori の履歴として）
      const notifEventRepo = {
        listByUser: jest.fn().mockResolvedValue([
          {
            topicId: 't1',
            kind: 'normal',
            characterId: 'hiyori',
            createdAt: Date.now() - DAY,
            userId: 'u1',
            notifId: 'n1',
            title: 'x',
            body: 'x',
            updatedAt: 0,
            expiresAt: 0,
          },
        ]),
        put: jest.fn().mockResolvedValue({}),
      };

      mockDetectCriticalTopic.mockResolvedValue({ isCritical: false, topicId: null, factId: null });
      mockShouldNotifyNow.mockReturnValue({
        notify: true,
        kind: 'normal',
        toneBucket: 'normal',
        elapsedMs: DAY,
      });
      mockSendWebPush.mockResolvedValue(true);

      const buildNotificationMessage = core.buildNotificationMessage as jest.Mock;

      const { notifyAllUsers } = await import('../../../src/usecases/notify.usecase.js');
      await notifyAllUsers(
        makeParams({
          topicRepo: topicRepo as never,
          notifEventRepo: notifEventRepo as never,
        })
      );

      // buildNotificationMessage の呼び出し引数を確認（t2 の Subject が渡されること）
      expect(buildNotificationMessage).toHaveBeenCalledWith(
        expect.objectContaining({ knowledgeTopic: 'React' }),
        expect.any(Number)
      );
      // 保存される topicId も t2
      expect(notifEventRepo.put).toHaveBeenCalledWith(expect.objectContaining({ topicId: 't2' }));
    });

    it('全 Topic が使用済みの場合は care 最上位（先頭）にフォールバックする', async () => {
      // t1, t2 どちらも使用済み → t1（先頭 = care 最上位）にフォールバック
      const topicRepo = makeTopicRepo([
        { topicId: 't1', subject: 'TypeScript', care: 5 },
        { topicId: 't2', subject: 'React', care: 4 },
      ]);
      const notifEventRepo = {
        listByUser: jest.fn().mockResolvedValue([
          {
            topicId: 't1',
            kind: 'normal',
            characterId: 'hiyori',
            createdAt: Date.now() - DAY,
            userId: 'u1',
            notifId: 'n1',
            title: 'x',
            body: 'x',
            updatedAt: 0,
            expiresAt: 0,
          },
          {
            topicId: 't2',
            kind: 'normal',
            characterId: 'hiyori',
            createdAt: Date.now() - 2 * DAY,
            userId: 'u1',
            notifId: 'n2',
            title: 'x',
            body: 'x',
            updatedAt: 0,
            expiresAt: 0,
          },
        ]),
        put: jest.fn().mockResolvedValue({}),
      };

      mockDetectCriticalTopic.mockResolvedValue({ isCritical: false, topicId: null, factId: null });
      mockShouldNotifyNow.mockReturnValue({
        notify: true,
        kind: 'normal',
        toneBucket: 'normal',
        elapsedMs: DAY,
      });
      mockSendWebPush.mockResolvedValue(true);

      const buildNotificationMessage = core.buildNotificationMessage as jest.Mock;

      const { notifyAllUsers } = await import('../../../src/usecases/notify.usecase.js');
      await notifyAllUsers(
        makeParams({
          topicRepo: topicRepo as never,
          notifEventRepo: notifEventRepo as never,
        })
      );

      // フォールバック → t1（care 最上位）の Subject が渡される
      expect(buildNotificationMessage).toHaveBeenCalledWith(
        expect.objectContaining({ knowledgeTopic: 'TypeScript' }),
        expect.any(Number)
      );
      expect(notifEventRepo.put).toHaveBeenCalledWith(expect.objectContaining({ topicId: 't1' }));
    });

    it('Topic が皆無の場合は Topic-less（汎用文言）でフォールバックする', async () => {
      const topicRepo = makeTopicRepo([]);
      mockDetectCriticalTopic.mockResolvedValue({ isCritical: false, topicId: null, factId: null });
      mockShouldNotifyNow.mockReturnValue({
        notify: true,
        kind: 'normal',
        toneBucket: 'normal',
        elapsedMs: DAY,
      });
      mockSendWebPush.mockResolvedValue(true);

      const buildNotificationMessage = core.buildNotificationMessage as jest.Mock;
      const notifEventRepo = makeNotifEventRepo();

      const { notifyAllUsers } = await import('../../../src/usecases/notify.usecase.js');
      await notifyAllUsers(
        makeParams({ topicRepo: topicRepo as never, notifEventRepo: notifEventRepo as never })
      );

      // Topic 皆無 → knowledgeTopic は undefined（汎用文言に委ねる）
      expect(buildNotificationMessage).toHaveBeenCalledWith(
        expect.objectContaining({ knowledgeTopic: undefined }),
        expect.any(Number)
      );
      // topicId は保存されない
      expect(notifEventRepo.put).toHaveBeenCalledWith(
        expect.objectContaining({ topicId: undefined })
      );
    });

    describe('WEB fact を持つ Topic だけを話題にする', () => {
      // care を重要通知の閾値未満にし、平常通知の話題選びで WEB fact を読む経路を通す
      const topics = [
        { topicId: 't1', subject: 'TypeScript', care: 2 },
        { topicId: 't2', subject: 'React', care: 2 },
        { topicId: 't3', subject: 'Node.js', care: 1 },
      ];

      function usedEvent(topicId: string) {
        return {
          topicId,
          kind: 'normal',
          characterId: 'hiyori',
          createdAt: Date.now() - DAY,
          userId: 'u1',
          notifId: `n-${topicId}`,
          title: 'x',
          body: 'x',
          updatedAt: 0,
          expiresAt: 0,
        };
      }

      async function runNormal(options: {
        withWebFacts: string[];
        usedTopicIds?: string[];
        failingTopicIds?: string[];
      }) {
        const topicRepo = {
          ...makeTopicRepo(topics),
          listWebFacts: jest.fn(async (_u: string, _c: string, topicId: string) => {
            if (options.failingTopicIds?.includes(topicId)) throw new Error('読み取り失敗');
            return options.withWebFacts.includes(topicId)
              ? [{ factId: `f-${topicId}`, volatility: 'stable' }]
              : [];
          }),
        };
        const notifEventRepo = {
          listByUser: jest.fn().mockResolvedValue((options.usedTopicIds ?? []).map(usedEvent)),
          put: jest.fn().mockResolvedValue({}),
        };
        mockDetectCriticalTopic.mockResolvedValue({
          isCritical: false,
          topicId: null,
          factId: null,
        });
        mockShouldNotifyNow.mockReturnValue({
          notify: true,
          kind: 'normal',
          toneBucket: 'normal',
          elapsedMs: DAY,
        });
        mockSendWebPush.mockResolvedValue(true);

        const { notifyAllUsers } = await import('../../../src/usecases/notify.usecase.js');
        await notifyAllUsers(
          makeParams({ topicRepo: topicRepo as never, notifEventRepo: notifEventRepo as never })
        );
        return { notifEventRepo };
      }

      it('WEB fact の無い Topic は care が高くても飛ばし、WEB fact を持つ Topic を選ぶ', async () => {
        const { notifEventRepo } = await runNormal({ withWebFacts: ['t3'] });

        expect(core.buildNotificationMessage).toHaveBeenCalledWith(
          expect.objectContaining({ knowledgeTopic: 'Node.js' }),
          expect.any(Number)
        );
        expect(core.buildSuggestedReply).toHaveBeenCalledWith('Node.js');
        expect(notifEventRepo.put).toHaveBeenCalledWith(expect.objectContaining({ topicId: 't3' }));
      });

      it('どの Topic も WEB fact を持たなければ、話題名のない文面にする', async () => {
        const { notifEventRepo } = await runNormal({ withWebFacts: [] });

        expect(core.buildNotificationMessage).toHaveBeenCalledWith(
          expect.objectContaining({ knowledgeTopic: undefined }),
          expect.any(Number)
        );
        expect(notifEventRepo.put).toHaveBeenCalledWith(
          expect.objectContaining({ topicId: undefined })
        );
      });

      it('未使用の Topic が WEB fact を持たなければ、使用済みのうち WEB fact を持つ care 上位を選ぶ', async () => {
        const { notifEventRepo } = await runNormal({
          withWebFacts: ['t2', 't3'],
          usedTopicIds: ['t2', 't3'],
        });

        expect(notifEventRepo.put).toHaveBeenCalledWith(expect.objectContaining({ topicId: 't2' }));
      });

      it('WEB fact の読み取りに失敗した Topic は飛ばして次を見る', async () => {
        const { notifEventRepo } = await runNormal({
          withWebFacts: ['t1', 't2'],
          failingTopicIds: ['t1'],
        });

        expect(notifEventRepo.put).toHaveBeenCalledWith(expect.objectContaining({ topicId: 't2' }));
      });
    });

    it('クリティカル通知の content 選択はネタ抑制に影響されない', async () => {
      // critical は Topic が決まっているので topics の中から該当 Topic をそのまま使う
      const topicRepo = makeTopicRepo([
        { topicId: 't1', subject: 'TypeScript', care: 5 },
        { topicId: 't2', subject: 'React', care: 4 },
      ]);
      // t1 は使用済みだが critical は影響を受けない
      const notifEventRepo = {
        listByUser: jest.fn().mockResolvedValue([
          {
            topicId: 't1',
            kind: 'normal',
            characterId: 'hiyori',
            createdAt: Date.now() - DAY,
            userId: 'u1',
            notifId: 'n1',
            title: 'x',
            body: 'x',
            updatedAt: 0,
            expiresAt: 0,
          },
        ]),
        put: jest.fn().mockResolvedValue({}),
      };

      mockDetectCriticalTopic.mockResolvedValue({ isCritical: true, topicId: 't1', factId: 'f1' });
      mockShouldNotifyNow.mockReturnValue({ notify: true, kind: 'critical', topicId: 't1' });
      mockSelectNotificationsToSend.mockReturnValue({
        criticalCharacterIds: ['hiyori'],
        normalCharacterId: null,
      });
      mockSendWebPush.mockResolvedValue(true);

      const buildCriticalNotificationMessage = core.buildCriticalNotificationMessage as jest.Mock;

      const { notifyAllUsers } = await import('../../../src/usecases/notify.usecase.js');
      await notifyAllUsers(
        makeParams({
          topicRepo: topicRepo as never,
          notifEventRepo: notifEventRepo as never,
        })
      );

      // critical は buildCriticalNotificationMessage が呼ばれ、topicId=t1 の Subject（TypeScript）が渡される
      expect(buildCriticalNotificationMessage).toHaveBeenCalledWith(
        'TypeScript',
        expect.any(String)
      );
    });
  });

  describe('重要通知を出せない回の判定省略', () => {
    afterEach(() => {
      mockCanNotifyCritical.mockReturnValue(true);
    });

    it('就寝中・上限到達で重要通知を出せない回は detectCriticalTopic を呼ばない', async () => {
      mockCanNotifyCritical.mockReturnValue(false);
      const topicRepo = makeTopicRepo();
      mockShouldNotifyNow.mockReturnValue({ notify: false, reason: 'sleeping' });
      mockSelectNotificationsToSend.mockReturnValue({
        criticalCharacterIds: [],
        normalCharacterId: null,
      });

      const { notifyAllUsers } = await import('../../../src/usecases/notify.usecase.js');
      await notifyAllUsers(makeParams({ topicRepo: topicRepo as never }));

      expect(mockDetectCriticalTopic).not.toHaveBeenCalled();
      // 候補の読み取りは平常通知の話題選びでも使うため、省略しない
      expect(topicRepo.listWebFacts).toHaveBeenCalledTimes(1);
      // 重要通知の候補なしとして shouldNotifyNow へ渡す
      expect(mockShouldNotifyNow).toHaveBeenCalledWith(
        expect.objectContaining({ criticalTopicId: undefined })
      );
    });

    it('重要通知を出せる回は detectCriticalTopic を呼び、判定結果の保存を WEB fact へ書く', async () => {
      mockCanNotifyCritical.mockReturnValue(true);
      const topicRepo = {
        ...makeTopicRepo(),
        updateWebFactEscalationJudgment: jest.fn().mockResolvedValue(undefined),
      };
      mockDetectCriticalTopic.mockResolvedValue({ isCritical: false, topicId: null, factId: null });
      mockShouldNotifyNow.mockReturnValue({ notify: false, reason: 'not_due' });
      mockSelectNotificationsToSend.mockReturnValue({
        criticalCharacterIds: [],
        normalCharacterId: null,
      });

      const { notifyAllUsers } = await import('../../../src/usecases/notify.usecase.js');
      await notifyAllUsers(makeParams({ topicRepo: topicRepo as never }));

      expect(mockDetectCriticalTopic).toHaveBeenCalledTimes(1);
      const passed = mockDetectCriticalTopic.mock.calls[0][0] as {
        saveJudgment: (
          fact: { userId: string; characterId: string; topicId: string; factId: string },
          judgedOn: string,
          eventDate: string | null
        ) => Promise<void>;
      };
      await passed.saveJudgment(
        { userId: 'u1', characterId: 'hiyori', topicId: 't1', factId: 'f1' },
        '2026-06-07',
        null
      );
      expect(topicRepo.updateWebFactEscalationJudgment).toHaveBeenCalledWith(
        { userId: 'u1', characterId: 'hiyori', topicId: 't1', factId: 'f1' },
        '2026-06-07',
        null
      );
    });
  });

  describe('critical 候補の絞り込み（care 事前フィルタ）', () => {
    it('listWebFacts は care 閾値（NOTIFY_CRITICAL_CARE_THRESHOLD=3）以上の Topic にのみ呼ばれる', async () => {
      const topics = [
        { topicId: 't1', subject: 'High', care: 5 }, // >= 3 → 対象
        { topicId: 't2', subject: 'Low', care: 2 }, // < 3 → 対象外
      ];
      const topicRepo = makeTopicRepo(topics);

      mockDetectCriticalTopic.mockResolvedValue({ isCritical: false, topicId: null, factId: null });
      mockShouldNotifyNow.mockReturnValue({ notify: false, reason: 'not_due' });
      mockSelectNotificationsToSend.mockReturnValue({
        criticalCharacterIds: [],
        normalCharacterId: null,
      });

      const { notifyAllUsers } = await import('../../../src/usecases/notify.usecase.js');
      await notifyAllUsers(makeParams({ topicRepo: topicRepo as never }));

      // care 閾値以上の t1 のみ listWebFacts が呼ばれる（care 未満の t2 は呼ばれない）
      expect(topicRepo.listWebFacts).toHaveBeenCalledTimes(1);
      expect(topicRepo.listWebFacts).toHaveBeenCalledWith('u1', 'hiyori', 't1');
      expect(topicRepo.listWebFacts).not.toHaveBeenCalledWith('u1', 'hiyori', 't2');
    });

    it('detectCriticalTopic に渡る candidates は care 上位から CRITICAL_CANDIDATE_TOPIC_LIMIT(3) 件に絞られる', async () => {
      // 4 件とも care 閾値以上（care 降順で repo から返る想定）
      const topics = [
        { topicId: 't1', subject: 'A', care: 10 },
        { topicId: 't2', subject: 'B', care: 9 },
        { topicId: 't3', subject: 'C', care: 8 },
        { topicId: 't4', subject: 'D', care: 7 },
      ];
      const topicRepo = makeTopicRepo(topics);

      mockDetectCriticalTopic.mockResolvedValue({ isCritical: false, topicId: null, factId: null });
      mockShouldNotifyNow.mockReturnValue({ notify: false, reason: 'not_due' });
      mockSelectNotificationsToSend.mockReturnValue({
        criticalCharacterIds: [],
        normalCharacterId: null,
      });

      const { notifyAllUsers } = await import('../../../src/usecases/notify.usecase.js');
      await notifyAllUsers(makeParams({ topicRepo: topicRepo as never }));

      expect(mockDetectCriticalTopic).toHaveBeenCalledTimes(1);
      const passedInput = mockDetectCriticalTopic.mock.calls[0][0] as {
        candidates: Array<{ topic: { topicId: string }; webFacts: unknown[] }>;
      };
      // 上位 3 件（t4 は絞り落とされる）
      expect(passedInput.candidates).toHaveLength(3);
      expect(passedInput.candidates.map((c) => c.topic.topicId)).toEqual(['t1', 't2', 't3']);
      // 各候補は topic + webFacts の組で構成される
      expect(passedInput.candidates[0]).toHaveProperty('webFacts');
      // t4 分の listWebFacts は呼ばれない
      expect(topicRepo.listWebFacts).not.toHaveBeenCalledWith('u1', 'hiyori', 't4');
    });
  });

  it('profileRepo が複数ユーザーを返す → 全ユーザーを処理する', async () => {
    // profileRepo（GSI1）が u1・u2 の 2 ユーザーを返す
    const profileRepo = makeProfileRepo(['u1', 'u2']);
    mockDetectCriticalTopic.mockResolvedValue({ isCritical: false, topicId: null, factId: null });
    mockShouldNotifyNow.mockReturnValue({ notify: false, reason: 'not_due' });
    mockSelectNotificationsToSend.mockReturnValue({
      criticalCharacterIds: [],
      normalCharacterId: null,
    });

    const { notifyAllUsers } = await import('../../../src/usecases/notify.usecase.js');
    const result = await notifyAllUsers(makeParams({ profileRepo: profileRepo as never }));

    expect(result.skippedUsers + result.failedUsers + result.notifiedUsers).toBe(2);
  });

  describe('SuggestedReply の生成と保存', () => {
    it('normal 通知で SuggestedReply が notifEvent に保存される（topic あり）', async () => {
      mockDetectCriticalTopic.mockResolvedValue({ isCritical: false, topicId: null, factId: null });
      mockShouldNotifyNow.mockReturnValue({
        notify: true,
        kind: 'normal',
        toneBucket: 'normal',
        elapsedMs: DAY,
      });
      mockSendWebPush.mockResolvedValue(true);

      const notifEventRepo = makeNotifEventRepo();
      const { notifyAllUsers } = await import('../../../src/usecases/notify.usecase.js');
      await notifyAllUsers(makeParams({ notifEventRepo: notifEventRepo as never }));

      // Topic の Subject は 'TypeScript'（makeTopicRepo のデフォルト）
      expect(notifEventRepo.put).toHaveBeenCalledWith(
        expect.objectContaining({ suggestedReply: 'TypeScriptについて教えて' })
      );
    });

    it('Topic がない normal 通知で汎用 SuggestedReply が保存される', async () => {
      const topicRepo = makeTopicRepo([]);
      mockDetectCriticalTopic.mockResolvedValue({ isCritical: false, topicId: null, factId: null });
      mockShouldNotifyNow.mockReturnValue({
        notify: true,
        kind: 'normal',
        toneBucket: 'normal',
        elapsedMs: DAY,
      });
      mockSendWebPush.mockResolvedValue(true);

      const notifEventRepo = makeNotifEventRepo();
      const { notifyAllUsers } = await import('../../../src/usecases/notify.usecase.js');
      await notifyAllUsers(
        makeParams({
          notifEventRepo: notifEventRepo as never,
          topicRepo: topicRepo as never,
        })
      );

      expect(notifEventRepo.put).toHaveBeenCalledWith(
        expect.objectContaining({ suggestedReply: '話したいことってなに？' })
      );
    });

    it('critical 通知で SuggestedReply が notifEvent に保存される', async () => {
      mockDetectCriticalTopic.mockResolvedValue({ isCritical: true, topicId: 't1', factId: 'f1' });
      mockShouldNotifyNow.mockReturnValue({ notify: true, kind: 'critical', topicId: 't1' });
      mockSelectNotificationsToSend.mockReturnValue({
        criticalCharacterIds: ['hiyori'],
        normalCharacterId: null,
      });
      mockSendWebPush.mockResolvedValue(true);

      const notifEventRepo = makeNotifEventRepo();
      const { notifyAllUsers } = await import('../../../src/usecases/notify.usecase.js');
      await notifyAllUsers(makeParams({ notifEventRepo: notifEventRepo as never }));

      expect(notifEventRepo.put).toHaveBeenCalledWith(
        expect.objectContaining({ suggestedReply: 'TypeScriptについて教えて' })
      );
    });
  });

  describe('push payload の URL に from=push が含まれる', () => {
    it('normal 通知の payload URL に &from=push が含まれる', async () => {
      mockDetectCriticalTopic.mockResolvedValue({ isCritical: false, topicId: null, factId: null });
      mockShouldNotifyNow.mockReturnValue({
        notify: true,
        kind: 'normal',
        toneBucket: 'normal',
        elapsedMs: DAY,
      });
      mockSelectNotificationsToSend.mockReturnValue({
        criticalCharacterIds: [],
        normalCharacterId: 'hiyori',
      });
      mockSendWebPush.mockResolvedValue(true);

      const { notifyAllUsers } = await import('../../../src/usecases/notify.usecase.js');
      await notifyAllUsers(makeParams());

      const payloadArg = mockSendWebPush.mock.calls[0][1];
      expect(payloadArg.data.url).toBe('/?character=hiyori&from=push');
    });

    it('critical 通知の payload URL にも &from=push が含まれる', async () => {
      mockDetectCriticalTopic.mockResolvedValue({ isCritical: true, topicId: 't1', factId: 'f1' });
      mockShouldNotifyNow.mockReturnValue({ notify: true, kind: 'critical', topicId: 't1' });
      mockSelectNotificationsToSend.mockReturnValue({
        criticalCharacterIds: ['hiyori'],
        normalCharacterId: null,
      });
      mockSendWebPush.mockResolvedValue(true);

      const { notifyAllUsers } = await import('../../../src/usecases/notify.usecase.js');
      await notifyAllUsers(makeParams());

      const payloadArg = mockSendWebPush.mock.calls[0][1];
      expect(payloadArg.data.url).toBe('/?character=hiyori&from=push');
    });
  });

  describe('Phase 2 チューニング: 強度サンプリング時刻範囲ベース切り替え', () => {
    it('listSince が sinceMs ≒ now - 7日 で呼ばれること', async () => {
      // now を固定して sinceMs の計算を検証する
      const fixedNow = new Date('2026-06-07T10:00:00.000Z');
      const expectedWindowMs = 7 * 24 * 60 * 60 * 1000;
      const expectedSinceMs = fixedNow.getTime() - expectedWindowMs;

      mockDetectCriticalTopic.mockResolvedValue({ isCritical: false, topicId: null, factId: null });
      mockShouldNotifyNow.mockReturnValue({ notify: false, reason: 'not_due' });
      mockSelectNotificationsToSend.mockReturnValue({
        criticalCharacterIds: [],
        normalCharacterId: null,
      });

      const messageRepo = makeMessageRepo();

      const { notifyAllUsers } = await import('../../../src/usecases/notify.usecase.js');
      await notifyAllUsers(
        makeParams({
          messageRepo: messageRepo as never,
          now: () => fixedNow,
        })
      );

      // listSince が userId・characterId・期待する sinceMs で呼ばれていること
      // （hiyori 分：発火判定用 + computeUserDailyNormalCap 用の 2 回呼ばれる）
      expect(messageRepo.listSince).toHaveBeenCalledWith('u1', 'hiyori', expectedSinceMs);
    });

    it('長期不在ユーザー: listSince が空配列を返してもクラッシュせずスキップされる', async () => {
      // 直近7日にメッセージなし（長期不在ユーザー）
      const messageRepo = makeMessageRepo([]);

      mockDetectCriticalTopic.mockResolvedValue({ isCritical: false, topicId: null, factId: null });
      // userMessages が空の場合、shouldNotifyNow は not_due か inactive_stopped を返す想定
      mockShouldNotifyNow.mockReturnValue({ notify: false, reason: 'not_due' });
      mockSelectNotificationsToSend.mockReturnValue({
        criticalCharacterIds: [],
        normalCharacterId: null,
      });

      const { notifyAllUsers } = await import('../../../src/usecases/notify.usecase.js');
      let error: unknown;
      let result: { skippedUsers: number } | undefined;
      try {
        result = await notifyAllUsers(makeParams({ messageRepo: messageRepo as never }));
      } catch (e) {
        error = e;
      }

      // 例外なく完了すること
      expect(error).toBeUndefined();
      // スキップ扱いになること
      expect(result?.skippedUsers).toBe(1);
    });

    it('長期不在ユーザー: listSince が空でも failedUsers に計上されない', async () => {
      const messageRepo = makeMessageRepo([]);

      mockDetectCriticalTopic.mockResolvedValue({ isCritical: false, topicId: null, factId: null });
      mockShouldNotifyNow.mockReturnValue({ notify: false, reason: 'inactive_stopped' });
      mockSelectNotificationsToSend.mockReturnValue({
        criticalCharacterIds: [],
        normalCharacterId: null,
      });

      const { notifyAllUsers } = await import('../../../src/usecases/notify.usecase.js');
      const result = await notifyAllUsers(makeParams({ messageRepo: messageRepo as never }));

      expect(result.failedUsers).toBe(0);
      expect(result.skippedUsers).toBe(1);
    });
  });
});

const DAY = 24 * 60 * 60 * 1000;

describe('勉強が止まっている組の通知', () => {
  const NOW = new Date('2026-06-10T05:00:00Z');
  const PAUSE_MS = 72 * 60 * 60 * 1000;

  beforeEach(() => {
    jest.clearAllMocks();
    mockGetAllCharacterIds.mockReturnValue(['hiyori']);
    mockSendWebPush.mockResolvedValue(true);
    mockDetectCriticalTopic.mockResolvedValue({ isCritical: false, topicId: null, factId: null });
  });

  async function run(messages: Array<{ role: string; createdAt: number }>) {
    mockShouldNotifyNow.mockReturnValue({
      notify: true,
      kind: 'normal',
      toneBucket: 'normal',
      elapsedMs: DAY,
    });
    mockSelectNotificationsToSend.mockReturnValue({
      criticalCharacterIds: [],
      normalCharacterId: 'hiyori',
    });
    const topicRepo = makeTopicRepo();
    const notifEventRepo = makeNotifEventRepo();
    const { notifyAllUsers } = await import('../../../src/usecases/notify.usecase.js');
    await notifyAllUsers(
      makeParams({
        messageRepo: makeMessageRepo(messages) as never,
        topicRepo: topicRepo as never,
        notifEventRepo: notifEventRepo as never,
        now: () => NOW,
      })
    );
    return { topicRepo, notifEventRepo };
  }

  it('最後の発話からちょうど 3 日: 話題を選ばず、重要通知の候補も作らない', async () => {
    const { topicRepo, notifEventRepo } = await run([
      { role: 'user', createdAt: NOW.getTime() - PAUSE_MS },
    ]);

    expect(topicRepo.listTopicHeadersByCareDesc).not.toHaveBeenCalled();
    expect(mockDetectCriticalTopic).toHaveBeenCalledWith(
      expect.objectContaining({ candidates: [] })
    );
    expect(core.buildNotificationMessage).toHaveBeenCalledWith(
      expect.objectContaining({ knowledgeTopic: undefined }),
      expect.any(Number)
    );
    expect(notifEventRepo.put).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'normal', topicId: undefined })
    );
    expect(core.buildSuggestedReply).toHaveBeenCalledWith(undefined);
  });

  it('発話が一度もない組も止まっている', async () => {
    const { topicRepo } = await run([]);
    expect(topicRepo.listTopicHeadersByCareDesc).not.toHaveBeenCalled();
  });

  it('アシスタントの発話だけが最近にある組は止まっている', async () => {
    const { topicRepo } = await run([
      { role: 'user', createdAt: NOW.getTime() - 5 * DAY },
      { role: 'assistant', createdAt: NOW.getTime() - 1000 },
    ]);
    expect(topicRepo.listTopicHeadersByCareDesc).not.toHaveBeenCalled();
  });

  it('3 日に 1 ミリ秒足りないうちは止まらず、話題を使う', async () => {
    const { topicRepo, notifEventRepo } = await run([
      { role: 'user', createdAt: NOW.getTime() - PAUSE_MS + 1 },
    ]);

    expect(topicRepo.listTopicHeadersByCareDesc).toHaveBeenCalled();
    expect(core.buildNotificationMessage).toHaveBeenCalledWith(
      expect.objectContaining({ knowledgeTopic: 'TypeScript' }),
      expect.any(Number)
    );
    expect(notifEventRepo.put).toHaveBeenCalledWith(expect.objectContaining({ topicId: 't1' }));
  });

  it('止まっていた組が話しかけると、重要通知の候補が再び作られる', async () => {
    mockDetectCriticalTopic.mockResolvedValue({ isCritical: true, topicId: 't1', factId: 'f1' });
    mockShouldNotifyNow.mockReturnValue({ notify: true, kind: 'critical', topicId: 't1' });
    mockSelectNotificationsToSend.mockReturnValue({
      criticalCharacterIds: ['hiyori'],
      normalCharacterId: null,
    });
    const topicRepo = makeTopicRepo([{ topicId: 't1', subject: '大会', care: 5 }]);
    const { notifyAllUsers } = await import('../../../src/usecases/notify.usecase.js');
    await notifyAllUsers(
      makeParams({
        messageRepo: makeMessageRepo([{ role: 'user', createdAt: NOW.getTime() - 1000 }]) as never,
        topicRepo: topicRepo as never,
        now: () => NOW,
      })
    );

    const input = mockDetectCriticalTopic.mock.calls[0][0] as { candidates: unknown[] };
    expect(input.candidates).toHaveLength(1);
    expect(core.buildCriticalNotificationMessage).toHaveBeenCalledWith('大会', 'ひより');
  });
});

describe('通知で使われた Topic の鮮度確認', () => {
  const NOW = new Date('2026-06-10T05:00:00Z');
  const nowMs = NOW.getTime();
  const staleFact = {
    factId: 'f1',
    volatility: 'medium',
    nextReview: nowMs - 1000,
  };
  const freshFact = { factId: 'f2', volatility: 'medium', nextReview: nowMs + DAY };

  beforeEach(() => {
    jest.clearAllMocks();
    mockGetAllCharacterIds.mockReturnValue(['hiyori']);
    mockSendWebPush.mockResolvedValue(true);
    mockDetectCriticalTopic.mockResolvedValue({ isCritical: false, topicId: null, factId: null });
  });

  async function run(options: {
    kind: 'normal' | 'critical';
    topics?: Array<{ topicId: string; subject: string; care: number }>;
    listWebFacts?: jest.Mock;
    freshnessRepo?: { put: jest.Mock };
    messages?: Array<{ role: string; createdAt: number }>;
  }) {
    const topicRepo = {
      ...makeTopicRepo(options.topics ?? [{ topicId: 't1', subject: '大会', care: 5 }]),
      ...(options.listWebFacts && { listWebFacts: options.listWebFacts }),
    };
    const freshnessRepo = options.freshnessRepo ?? makeFreshnessRepo();
    mockShouldNotifyNow.mockReturnValue(
      options.kind === 'critical'
        ? { notify: true, kind: 'critical', topicId: 't1' }
        : { notify: true, kind: 'normal', toneBucket: 'normal', elapsedMs: DAY }
    );
    mockSelectNotificationsToSend.mockReturnValue({
      criticalCharacterIds: options.kind === 'critical' ? ['hiyori'] : [],
      normalCharacterId: options.kind === 'normal' ? 'hiyori' : null,
    });
    const { notifyAllUsers } = await import('../../../src/usecases/notify.usecase.js');
    const result = await notifyAllUsers(
      makeParams({
        topicRepo: topicRepo as never,
        freshnessCheckRequestRepo: freshnessRepo as never,
        messageRepo: makeMessageRepo(
          options.messages ?? [{ role: 'user', createdAt: nowMs - 1000 }]
        ) as never,
        now: () => NOW,
      })
    );
    return { topicRepo, freshnessRepo, result };
  }

  it('重要通知の候補に期限切れの WEB fact があると、確認を依頼して判定の候補から外す', async () => {
    const { freshnessRepo } = await run({
      kind: 'normal',
      listWebFacts: jest.fn().mockResolvedValue([staleFact]),
    });

    expect(freshnessRepo.put).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'u1', characterId: 'hiyori', topicId: 't1' })
    );
    expect(mockDetectCriticalTopic).toHaveBeenCalledWith(
      expect.objectContaining({ candidates: [] })
    );
  });

  it('期限切れの Topic だけが候補から外れ、期限内の Topic は判定に渡る', async () => {
    const listWebFacts = jest.fn(async (_u: string, _c: string, topicId: string) =>
      topicId === 't1' ? [staleFact] : [freshFact]
    );
    const { freshnessRepo } = await run({
      kind: 'normal',
      topics: [
        { topicId: 't1', subject: 'A', care: 5 },
        { topicId: 't2', subject: 'B', care: 4 },
      ],
      listWebFacts,
    });

    const input = mockDetectCriticalTopic.mock.calls[0][0] as {
      candidates: Array<{ topic: { topicId: string } }>;
    };
    expect(input.candidates.map((c) => c.topic.topicId)).toEqual(['t2']);
    expect(freshnessRepo.put).toHaveBeenCalledTimes(1);
  });

  it('期限内なら依頼せず、今どおり判定の候補に渡して重要通知を出す', async () => {
    mockDetectCriticalTopic.mockResolvedValue({ isCritical: true, topicId: 't1', factId: 'f2' });
    const { freshnessRepo, result } = await run({
      kind: 'critical',
      listWebFacts: jest.fn().mockResolvedValue([freshFact]),
    });

    expect(freshnessRepo.put).not.toHaveBeenCalled();
    const input = mockDetectCriticalTopic.mock.calls[0][0] as { candidates: unknown[] };
    expect(input.candidates).toHaveLength(1);
    expect(result.notifiedUsers).toBe(1);
  });

  it('stable な fact は期限切れ扱いにならない', async () => {
    const { freshnessRepo } = await run({
      kind: 'normal',
      listWebFacts: jest.fn().mockResolvedValue([{ factId: 'f3', volatility: 'stable' }]),
    });
    expect(freshnessRepo.put).not.toHaveBeenCalled();
  });

  it('平常通知のネタが期限切れなら、確認を依頼したうえで通知は送る', async () => {
    // care 閾値未満なので重要通知の候補にはならず、ネタとして読まれる
    const listWebFacts = jest.fn().mockResolvedValue([staleFact]);
    const { freshnessRepo, result } = await run({
      kind: 'normal',
      topics: [{ topicId: 't9', subject: '低 care', care: 1 }],
      listWebFacts,
    });

    expect(listWebFacts).toHaveBeenCalledWith('u1', 'hiyori', 't9');
    expect(freshnessRepo.put).toHaveBeenCalledWith(expect.objectContaining({ topicId: 't9' }));
    expect(result.notifiedUsers).toBe(1);
  });

  it('重要通知の候補だったネタは、WEB fact を読み直さず依頼も重ねない', async () => {
    const listWebFacts = jest.fn().mockResolvedValue([staleFact]);
    const { freshnessRepo } = await run({ kind: 'normal', listWebFacts });

    expect(listWebFacts).toHaveBeenCalledTimes(1);
    expect(freshnessRepo.put).toHaveBeenCalledTimes(1);
  });

  it('依頼の記録に失敗しても通知は止まらない', async () => {
    const freshnessRepo = { put: jest.fn().mockRejectedValue(new Error('DynamoDB 障害')) };
    const { result } = await run({
      kind: 'normal',
      topics: [{ topicId: 't9', subject: '低 care', care: 1 }],
      listWebFacts: jest.fn().mockResolvedValue([staleFact]),
      freshnessRepo,
    });

    expect(freshnessRepo.put).toHaveBeenCalled();
    expect(result.notifiedUsers).toBe(1);
    expect(result.failedUsers).toBe(0);
  });

  it('平常通知のネタの WEB fact 読み取りに失敗しても通知は止まらず、依頼もしない', async () => {
    const { freshnessRepo, result } = await run({
      kind: 'normal',
      topics: [{ topicId: 't9', subject: '低 care', care: 1 }],
      listWebFacts: jest.fn().mockRejectedValue(new Error('読み取り失敗')),
    });

    expect(freshnessRepo.put).not.toHaveBeenCalled();
    expect(result.notifiedUsers).toBe(1);
    expect(logger.warn).toHaveBeenCalled();
  });

  it('止まっている間は Topic を使わないので、何も依頼しない', async () => {
    const listWebFacts = jest.fn().mockResolvedValue([staleFact]);
    const { freshnessRepo, topicRepo } = await run({
      kind: 'normal',
      listWebFacts,
      messages: [{ role: 'user', createdAt: nowMs - 4 * DAY }],
    });

    expect(topicRepo.listTopicHeadersByCareDesc).not.toHaveBeenCalled();
    expect(listWebFacts).not.toHaveBeenCalled();
    expect(freshnessRepo.put).not.toHaveBeenCalled();
  });
});

describe('同意の確認', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockGetAllCharacterIds.mockReturnValue(['hiyori']);
  });

  it.each([
    ['同意が無い', { userId: 'u1' }],
    [
      '版が古い',
      {
        userId: 'u1',
        consents: { ...validConsents, termsAgreed: { version: 'old', agreedAt: 1 } },
      },
    ],
    ['プロフィールが無い', null],
  ])('%s利用者はスキップし、Push 購読の取得以降を呼ばない', async (_label, profile) => {
    const profileRepo = makeProfileRepo();
    profileRepo.getById.mockResolvedValue(profile);
    const pushSubscriptionRepo = makePushSubscriptionRepo();
    const notifEventRepo = makeNotifEventRepo();
    const lifecycleRepo = makeLifecycleRepo();

    const { notifyAllUsers } = await import('../../../src/usecases/notify.usecase.js');
    const result = await notifyAllUsers(
      makeParams({
        profileRepo: profileRepo as never,
        pushSubscriptionRepo: pushSubscriptionRepo as never,
        notifEventRepo: notifEventRepo as never,
        lifecycleRepo: lifecycleRepo as never,
      })
    );

    expect(result.skippedUsers).toBe(1);
    expect(result.notifiedUsers).toBe(0);
    expect(result.failedUsers).toBe(0);
    expect(pushSubscriptionRepo.listByUser).not.toHaveBeenCalled();
    expect(notifEventRepo.listByUser).not.toHaveBeenCalled();
    expect(lifecycleRepo.get).not.toHaveBeenCalled();
    expect(mockSendWebPush).not.toHaveBeenCalled();
  });

  it('プロフィールの読み取りに失敗した利用者は処理せず failed に数える', async () => {
    const profileRepo = makeProfileRepo();
    profileRepo.getById.mockRejectedValue(new Error('読み取り失敗'));
    const pushSubscriptionRepo = makePushSubscriptionRepo();

    const { notifyAllUsers } = await import('../../../src/usecases/notify.usecase.js');
    const result = await notifyAllUsers(
      makeParams({
        profileRepo: profileRepo as never,
        pushSubscriptionRepo: pushSubscriptionRepo as never,
      })
    );

    expect(result.failedUsers).toBe(1);
    expect(result.failedUserIds).toEqual(['u1']);
    expect(pushSubscriptionRepo.listByUser).not.toHaveBeenCalled();
  });
});
