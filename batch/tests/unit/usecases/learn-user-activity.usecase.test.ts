import { InMemorySingleTableStore } from '@nagiyu/aws';
import {
  InMemoryMessageRepository,
  InMemoryLifecycleRepository,
  InMemoryProfileRepository,
  LIVETALK_PRIVACY_VERSION,
  LIVETALK_TERMS_VERSION,
} from '@nagiyu/livetalk-core';
import {
  learnAllUserActivities,
  type LearnAllUserActivitiesParams,
} from '../../../src/usecases/learn-user-activity.usecase.js';

/** 現行の版に同意済みで有効な同意 */
const validConsents = {
  termsAgreed: { version: LIVETALK_TERMS_VERSION, agreedAt: 1 },
  privacyAgreed: { version: LIVETALK_PRIVACY_VERSION, agreedAt: 1 },
  ageVerified: { value: true, verifiedAt: 1 },
};

const fixedNow = 1_750_000_000_000;
let tick = fixedNow;

const makeRepos = (sharedStore?: InMemorySingleTableStore) => {
  const store = sharedStore ?? new InMemorySingleTableStore();
  tick = fixedNow;
  const nowMs = () => tick;
  const ulidFactory = () => `ULID-${tick++}`;
  return {
    store,
    messageRepo: new InMemoryMessageRepository(store, ulidFactory, nowMs),
    lifecycleRepo: new InMemoryLifecycleRepository(store, nowMs),
    profileRepo: new InMemoryProfileRepository(store, nowMs),
  };
};

/**
 * 指定した userIds を持つ InMemoryProfileRepository を作る。
 */
const makeProfileRepoWithUsers = async (userIds: string[]): Promise<InMemoryProfileRepository> => {
  const store = new InMemorySingleTableStore();
  const nowMs = () => fixedNow;
  const profileRepo = new InMemoryProfileRepository(store, nowMs);
  for (const id of userIds) {
    await profileRepo.upsert({ userId: id }, { consents: validConsents });
  }
  return profileRepo;
};

const makeParams = (
  overrides: Partial<LearnAllUserActivitiesParams> = {}
): LearnAllUserActivitiesParams => {
  const { messageRepo, lifecycleRepo, profileRepo } = makeRepos();
  return {
    profileRepo,
    messageRepo,
    lifecycleRepo,
    ...overrides,
  };
};

describe('learnAllUserActivities', () => {
  it('ユーザーが 0 件のとき processedUsers=0 を返す', async () => {
    const result = await learnAllUserActivities(makeParams());
    expect(result.processedUsers).toBe(0);
    expect(result.skippedUsers).toBe(0);
    expect(result.failedUsers).toBe(0);
  });

  it('メッセージのないユーザーは全キャラ skipped にカウントされる', async () => {
    const profileRepo = await makeProfileRepoWithUsers(['u1', 'u2']);
    const result = await learnAllUserActivities(makeParams({ profileRepo }));
    expect(result.skippedUsers).toBe(2);
    expect(result.processedUsers).toBe(0);
    expect(result.failedUsers).toBe(0);
  });

  it('hiyori に 5 件以上メッセージのあるユーザーは processedUsers にカウントされる', async () => {
    const store = new InMemorySingleTableStore();
    tick = fixedNow;
    const nowMs = () => tick;
    const ulidFactory = () => `ULID-${tick++}`;
    const messageRepo = new InMemoryMessageRepository(store, ulidFactory, nowMs);
    const lifecycleRepo = new InMemoryLifecycleRepository(store, nowMs);
    const profileRepo = new InMemoryProfileRepository(store, nowMs);

    // u1 に user ロールのメッセージを 5 件作成（fixedNow の 10 日前 = 30 日ウィンドウ内）
    const recentBase = fixedNow - 10 * 24 * 3600 * 1000;
    for (let i = 0; i < 5; i++) {
      tick = recentBase + i * 3600 * 1000;
      await messageRepo.create({
        userId: 'u1',
        characterId: 'hiyori',
        role: 'user',
        text: `msg ${i}`,
      });
    }
    // u1, u2 を Profile として登録（u2 はメッセージなし）
    await profileRepo.upsert({ userId: 'u1' }, { consents: validConsents });
    await profileRepo.upsert({ userId: 'u2' }, { consents: validConsents });

    const result = await learnAllUserActivities({
      profileRepo,
      messageRepo,
      lifecycleRepo,
      now: () => new Date(fixedNow),
    });

    expect(result.processedUsers).toBe(1);
    expect(result.skippedUsers).toBe(1);
    expect(result.failedUsers).toBe(0);
  });

  it('ageha に 5 件以上メッセージのあるユーザーは processedUsers にカウントされる', async () => {
    const store = new InMemorySingleTableStore();
    tick = fixedNow;
    const nowMs = () => tick;
    const ulidFactory = () => `ULID-${tick++}`;
    const messageRepo = new InMemoryMessageRepository(store, ulidFactory, nowMs);
    const lifecycleRepo = new InMemoryLifecycleRepository(store, nowMs);
    const profileRepo = new InMemoryProfileRepository(store, nowMs);

    const recentBase = fixedNow - 10 * 24 * 3600 * 1000;
    for (let i = 0; i < 5; i++) {
      tick = recentBase + i * 3600 * 1000;
      await messageRepo.create({
        userId: 'u1',
        characterId: 'ageha',
        role: 'user',
        text: `ageha msg ${i}`,
      });
    }
    await profileRepo.upsert({ userId: 'u1' }, { consents: validConsents });

    const result = await learnAllUserActivities({
      profileRepo,
      messageRepo,
      lifecycleRepo,
      now: () => new Date(fixedNow),
    });

    expect(result.processedUsers).toBe(1);
    expect(result.skippedUsers).toBe(0);
    expect(result.failedUsers).toBe(0);
  });

  it('hiyori と ageha 両方に 5 件以上メッセージがある場合は processedUsers に 1 回だけカウントされる', async () => {
    const store = new InMemorySingleTableStore();
    tick = fixedNow;
    const nowMs = () => tick;
    const ulidFactory = () => `ULID-${tick++}`;
    const messageRepo = new InMemoryMessageRepository(store, ulidFactory, nowMs);
    const lifecycleRepo = new InMemoryLifecycleRepository(store, nowMs);
    const profileRepo = new InMemoryProfileRepository(store, nowMs);

    const recentBase = fixedNow - 10 * 24 * 3600 * 1000;
    for (let i = 0; i < 5; i++) {
      tick = recentBase + i * 3600 * 1000;
      await messageRepo.create({
        userId: 'u1',
        characterId: 'hiyori',
        role: 'user',
        text: `hiyori msg ${i}`,
      });
    }
    for (let i = 0; i < 5; i++) {
      tick = recentBase + (i + 5) * 3600 * 1000;
      await messageRepo.create({
        userId: 'u1',
        characterId: 'ageha',
        role: 'user',
        text: `ageha msg ${i}`,
      });
    }
    await profileRepo.upsert({ userId: 'u1' }, { consents: validConsents });

    const result = await learnAllUserActivities({
      profileRepo,
      messageRepo,
      lifecycleRepo,
      now: () => new Date(fixedNow),
    });

    // 1 ユーザーが両キャラで learned されても processedUsers は 1
    expect(result.processedUsers).toBe(1);
    expect(result.skippedUsers).toBe(0);
    expect(result.failedUsers).toBe(0);
  });

  it('ユーザー処理が失敗しても他のユーザーは処理継続する', async () => {
    const { lifecycleRepo } = makeRepos();
    const failingLifecycleRepo = {
      ...lifecycleRepo,
      updateUserActivityProfile: jest.fn().mockRejectedValue(new Error('DB エラー')),
      get: jest.fn().mockResolvedValue(null),
    };

    const store = new InMemorySingleTableStore();
    tick = fixedNow;
    const ulidFactory = () => `ULID-${tick++}`;
    const failingMessageRepo = new InMemoryMessageRepository(store, ulidFactory, () => tick);
    const profileStore = new InMemorySingleTableStore();
    const profileRepo = new InMemoryProfileRepository(profileStore, () => fixedNow);

    // u1 に 5 件（fixedNow の 10 日前 = 30 日ウィンドウ内）
    const recentBase = fixedNow - 10 * 24 * 3600 * 1000;
    for (let i = 0; i < 5; i++) {
      tick = recentBase + i * 3600 * 1000;
      await failingMessageRepo.create({
        userId: 'u1',
        characterId: 'hiyori',
        role: 'user',
        text: `msg ${i}`,
      });
    }
    await profileRepo.upsert({ userId: 'u1' }, { consents: validConsents });
    await profileRepo.upsert({ userId: 'u2' }, { consents: validConsents });

    const result = await learnAllUserActivities({
      profileRepo,
      messageRepo: failingMessageRepo,
      lifecycleRepo: failingLifecycleRepo as never,
      now: () => new Date(fixedNow),
    });

    expect(result.failedUsers).toBeGreaterThanOrEqual(1);
    expect(result.failedUserIds).toContain('u1');
  });

  it('profileRepo が複数ユーザーを返すとき全ユーザーを取得する（ページネーション相当）', async () => {
    const profileRepo = await makeProfileRepoWithUsers(['u1', 'u2', 'u3']);
    const { messageRepo, lifecycleRepo } = makeRepos();

    const result = await learnAllUserActivities({
      profileRepo,
      messageRepo,
      lifecycleRepo,
    });

    expect(result.skippedUsers).toBe(3);
  });

  it('あるキャラクター処理がエラーでも他キャラは処理され、ユーザーは failed に計上される', async () => {
    const { lifecycleRepo } = makeRepos();
    let callCount = 0;
    const failingLifecycleRepo = {
      ...lifecycleRepo,
      updateUserActivityProfile: jest.fn().mockImplementation(async () => {
        callCount++;
        if (callCount === 1) throw new Error('hiyori の学習エラー');
        // 2 回目（ageha）は成功
      }),
    };

    const store = new InMemorySingleTableStore();
    tick = fixedNow;
    const ulidFactory = () => `ULID-${tick++}`;
    const messageRepo = new InMemoryMessageRepository(store, ulidFactory, () => tick);
    const profileStore = new InMemorySingleTableStore();
    const profileRepo = new InMemoryProfileRepository(profileStore, () => fixedNow);

    // u1 の hiyori と ageha に 5 件ずつメッセージを作成
    const recentBase = fixedNow - 10 * 24 * 3600 * 1000;
    for (const characterId of ['hiyori', 'ageha']) {
      for (let i = 0; i < 5; i++) {
        tick = recentBase + i * 3600 * 1000;
        await messageRepo.create({
          userId: 'u1',
          characterId: characterId,
          role: 'user',
          text: `msg ${i}`,
        });
      }
    }
    await profileRepo.upsert({ userId: 'u1' }, { consents: validConsents });

    const result = await learnAllUserActivities({
      profileRepo,
      messageRepo,
      lifecycleRepo: failingLifecycleRepo as never,
      now: () => new Date(fixedNow),
    });

    // u1 はキャラエラーがあるので failed に計上
    expect(result.failedUsers).toBe(1);
    expect(result.failedUserIds).toContain('u1');
  });

  describe('同意の確認', () => {
    it('同意が無い・版が古い利用者はスキップし、メッセージを読まない', async () => {
      const { messageRepo, lifecycleRepo, profileRepo } = makeRepos();
      await profileRepo.upsert({ userId: 'none' });
      await profileRepo.upsert(
        { userId: 'old' },
        { consents: { ...validConsents, termsAgreed: { version: 'old', agreedAt: 1 } } }
      );
      const listSpy = jest.spyOn(messageRepo, 'listSince');

      const result = await learnAllUserActivities(
        makeParams({ profileRepo, messageRepo, lifecycleRepo })
      );

      expect(result.skippedUsers).toBe(2);
      expect(result.processedUsers).toBe(0);
      expect(result.failedUsers).toBe(0);
      expect(listSpy).not.toHaveBeenCalled();
    });

    it('プロフィールの読み取りに失敗した利用者は処理せず failed に数える', async () => {
      const { messageRepo, lifecycleRepo, profileRepo } = makeRepos();
      await profileRepo.upsert({ userId: 'u1' }, { consents: validConsents });
      jest.spyOn(profileRepo, 'getById').mockRejectedValue(new Error('読み取り失敗'));
      const listSpy = jest.spyOn(messageRepo, 'listSince');

      const result = await learnAllUserActivities(
        makeParams({ profileRepo, messageRepo, lifecycleRepo })
      );

      expect(result.failedUsers).toBe(1);
      expect(result.failedUserIds).toEqual(['u1']);
      expect(listSpy).not.toHaveBeenCalled();
    });
  });
});
