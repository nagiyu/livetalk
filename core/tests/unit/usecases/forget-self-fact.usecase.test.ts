import { EntityNotFoundError, InMemorySingleTableStore, OptimisticLockError } from '@nagiyu/aws';
import { forgetSelfFact } from '../../../src/usecases/forget-self-fact.usecase.js';
import { InMemoryTopicRepository } from '../../../src/repositories/in-memory-topic.repository.js';
import type { ILLMClient } from '../../../src/llm-client/types.js';
import type { SelfFactEntity } from '../../../src/entities/self-fact.entity.js';

function makeLLMClient(canonicalSummary = '再生成された要約'): ILLMClient {
  return {
    chatStream: jest.fn(),
    chatComplete: jest.fn(),
    chatStructured: jest.fn(async () => ({
      canonicalSummary,
    })) as unknown as ILLMClient['chatStructured'],
  };
}

describe('forgetSelfFact', () => {
  let store: InMemorySingleTableStore;
  let repo: InMemoryTopicRepository;
  let now: number;
  let ulidCounter: number;

  beforeEach(() => {
    store = new InMemorySingleTableStore();
    now = 1_700_000_000_000;
    ulidCounter = 0;
    repo = new InMemoryTopicRepository(
      store,
      () => `ULID-${ulidCounter++}`,
      () => now
    );
  });

  async function seedTopic() {
    const topic = await repo.putTopic({
      userId: 'u1',
      characterId: 'hiyori',
      topicId: 'TOPIC-1',
      subject: 'コーヒー',
      canonicalSummary: '元の要約',
      category: '飲み物',
      care: 3,
      embedding: [0.1, 0.2, 0.3],
    });
    const fact1 = await repo.putSelfFact({
      userId: 'u1',
      characterId: 'hiyori',
      topicId: 'TOPIC-1',
      text: '朝コーヒーを飲む',
      provenance: 'msg-1',
    });
    const fact2 = await repo.putSelfFact({
      userId: 'u1',
      characterId: 'hiyori',
      topicId: 'TOPIC-1',
      text: 'ブラックが好き',
      provenance: 'msg-2',
    });
    return { topic, fact1, fact2 };
  }

  it('対象 SELF fact が削除される', async () => {
    const { fact1 } = await seedTopic();
    const llmClient = makeLLMClient();

    await forgetSelfFact(
      { userId: 'u1', characterId: 'hiyori', topicId: 'TOPIC-1', factId: fact1.factId },
      { topicRepository: repo, getLLMClient: () => llmClient }
    );

    const remaining = await repo.listSelfFacts('u1', 'hiyori', 'TOPIC-1');
    expect(remaining.map((f: SelfFactEntity) => f.factId)).not.toContain(fact1.factId);
  });

  it('残 fact から要約が再生成され putTopic で更新される', async () => {
    const { fact1 } = await seedTopic();
    const llmClient = makeLLMClient('新しい要約：ブラックが好き');

    await forgetSelfFact(
      { userId: 'u1', characterId: 'hiyori', topicId: 'TOPIC-1', factId: fact1.factId },
      { topicRepository: repo, getLLMClient: () => llmClient }
    );

    const updated = await repo.getTopic({
      userId: 'u1',
      characterId: 'hiyori',
      topicId: 'TOPIC-1',
    });
    expect(updated?.canonicalSummary).toBe('新しい要約：ブラックが好き');
    expect(llmClient.chatStructured).toHaveBeenCalledTimes(1);
    const promptMessages = (llmClient.chatStructured as jest.Mock).mock.calls[0][0];
    const promptText = JSON.stringify(promptMessages);
    expect(promptText).toContain('ブラックが好き');
    expect(promptText).not.toContain('朝コーヒーを飲む');
  });

  it('プロンプトに渡す WEB fact は観測日時の新しい 20 件に絞る', async () => {
    const { fact1 } = await seedTopic();
    for (let i = 0; i < 22; i++) {
      await repo.putWebFact({
        userId: 'u1',
        characterId: 'hiyori',
        topicId: 'TOPIC-1',
        text: `web-${String(i).padStart(2, '0')}`,
        sourceUrls: [],
        volatility: 'stable',
        observedAt: 1000 + i,
      });
    }
    const llmClient = makeLLMClient();

    await forgetSelfFact(
      { userId: 'u1', characterId: 'hiyori', topicId: 'TOPIC-1', factId: fact1.factId },
      { topicRepository: repo, getLLMClient: () => llmClient }
    );

    const promptText = JSON.stringify((llmClient.chatStructured as jest.Mock).mock.calls[0][0]);
    expect(promptText).toContain('web-21');
    expect(promptText).toContain('web-02');
    expect(promptText).not.toContain('web-01');
    expect(promptText).not.toContain('web-00');
  });

  it('SELF fact が残っていなくても WEB fact があれば LLM を呼ぶ（全件で判定）', async () => {
    const { fact1, fact2 } = await seedTopic();
    await repo.deleteSelfFact({
      userId: 'u1',
      characterId: 'hiyori',
      topicId: 'TOPIC-1',
      factId: fact2.factId,
    });
    await repo.putWebFact({
      userId: 'u1',
      characterId: 'hiyori',
      topicId: 'TOPIC-1',
      text: 'web-only',
      sourceUrls: [],
      volatility: 'stable',
      observedAt: 1,
    });
    const llmClient = makeLLMClient();

    await forgetSelfFact(
      { userId: 'u1', characterId: 'hiyori', topicId: 'TOPIC-1', factId: fact1.factId },
      { topicRepository: repo, getLLMClient: () => llmClient }
    );

    expect(llmClient.chatStructured).toHaveBeenCalledTimes(1);
  });

  it('embedding/care/category/subject は不変', async () => {
    const { fact1 } = await seedTopic();
    const llmClient = makeLLMClient();

    await forgetSelfFact(
      { userId: 'u1', characterId: 'hiyori', topicId: 'TOPIC-1', factId: fact1.factId },
      { topicRepository: repo, getLLMClient: () => llmClient }
    );

    const updated = await repo.getTopic({
      userId: 'u1',
      characterId: 'hiyori',
      topicId: 'TOPIC-1',
    });
    expect(updated?.embedding).toEqual([0.1, 0.2, 0.3]);
    expect(updated?.care).toBe(3);
    expect(updated?.category).toBe('飲み物');
    expect(updated?.subject).toBe('コーヒー');
  });

  it('話題に付いた「調べて」の依頼は消えずに残る', async () => {
    const { fact1 } = await seedTopic();
    const current = await repo.getTopic({
      userId: 'u1',
      characterId: 'hiyori',
      topicId: 'TOPIC-1',
    });
    await repo.putTopic(
      {
        userId: 'u1',
        characterId: 'hiyori',
        topicId: 'TOPIC-1',
        subject: 'コーヒー',
        canonicalSummary: '元の要約',
        category: '飲み物',
        care: 3,
        embedding: [0.1, 0.2, 0.3],
        requestText: 'コーヒーの産地を調べて',
        requestedAt: 1_690_000_000_000,
      },
      { expectedUpdatedAt: current!.updatedAt }
    );
    const llmClient = makeLLMClient();

    await forgetSelfFact(
      { userId: 'u1', characterId: 'hiyori', topicId: 'TOPIC-1', factId: fact1.factId },
      { topicRepository: repo, getLLMClient: () => llmClient }
    );

    const updated = await repo.getTopic({
      userId: 'u1',
      characterId: 'hiyori',
      topicId: 'TOPIC-1',
    });
    expect(updated?.canonicalSummary).toBe('再生成された要約');
    expect(updated?.requestText).toBe('コーヒーの産地を調べて');
    expect(updated?.requestedAt).toBe(1_690_000_000_000);
  });

  it('依頼が付いていない話題には、依頼を足さない', async () => {
    const { fact1 } = await seedTopic();
    const llmClient = makeLLMClient();

    await forgetSelfFact(
      { userId: 'u1', characterId: 'hiyori', topicId: 'TOPIC-1', factId: fact1.factId },
      { topicRepository: repo, getLLMClient: () => llmClient }
    );

    const updated = await repo.getTopic({
      userId: 'u1',
      characterId: 'hiyori',
      topicId: 'TOPIC-1',
    });
    expect(updated?.requestText).toBeUndefined();
    expect(updated?.requestedAt).toBeUndefined();
  });

  it('OptimisticLockError で 1 回リトライして成功する', async () => {
    const { fact1 } = await seedTopic();
    const llmClient = makeLLMClient('リトライ後の要約');

    const originalPutTopic = repo.putTopic.bind(repo);
    let putCallCount = 0;
    jest.spyOn(repo, 'putTopic').mockImplementation(async (input, opts) => {
      putCallCount++;
      if (putCallCount === 1) {
        throw new OptimisticLockError('Topic', 'u1#hiyori#TOPIC-1');
      }
      return originalPutTopic(input, opts);
    });

    await forgetSelfFact(
      { userId: 'u1', characterId: 'hiyori', topicId: 'TOPIC-1', factId: fact1.factId },
      { topicRepository: repo, getLLMClient: () => llmClient }
    );

    expect(putCallCount).toBe(2);
    const updated = await repo.getTopic({
      userId: 'u1',
      characterId: 'hiyori',
      topicId: 'TOPIC-1',
    });
    expect(updated?.canonicalSummary).toBe('リトライ後の要約');
  });

  it('リトライが尽きたら最後のエラーを throw する', async () => {
    const { fact1 } = await seedTopic();
    const llmClient = makeLLMClient();

    jest.spyOn(repo, 'putTopic').mockImplementation(async () => {
      throw new OptimisticLockError('Topic', 'u1#hiyori#TOPIC-1');
    });

    await expect(
      forgetSelfFact(
        { userId: 'u1', characterId: 'hiyori', topicId: 'TOPIC-1', factId: fact1.factId },
        { topicRepository: repo, getLLMClient: () => llmClient, maxRetries: 2 }
      )
    ).rejects.toBeInstanceOf(OptimisticLockError);
  });

  it('OptimisticLockError 以外の例外はリトライせずそのまま throw する', async () => {
    const { fact1 } = await seedTopic();
    const llmClient = makeLLMClient();

    jest.spyOn(repo, 'putTopic').mockImplementation(async () => {
      throw new Error('別のエラー');
    });

    await expect(
      forgetSelfFact(
        { userId: 'u1', characterId: 'hiyori', topicId: 'TOPIC-1', factId: fact1.factId },
        { topicRepository: repo, getLLMClient: () => llmClient }
      )
    ).rejects.toThrow('別のエラー');
  });

  it('SELF fact が既に消えていても Topic があれば要約を作り直して成功する', async () => {
    const { fact1 } = await seedTopic();
    const llmClient = makeLLMClient('押し直しで作り直した要約');
    const key = { userId: 'u1', characterId: 'hiyori', topicId: 'TOPIC-1', factId: fact1.factId };
    // 1 回目は要約の保存で失敗し、SELF fact だけが消えた状態を作る
    jest.spyOn(repo, 'putTopic').mockRejectedValueOnce(new Error('LLM 後の保存に失敗'));
    await expect(
      forgetSelfFact(key, { topicRepository: repo, getLLMClient: () => llmClient })
    ).rejects.toThrow('LLM 後の保存に失敗');

    await expect(
      forgetSelfFact(key, { topicRepository: repo, getLLMClient: () => llmClient })
    ).resolves.toBeUndefined();

    const bundle = await repo.getTopicBundle({
      userId: 'u1',
      characterId: 'hiyori',
      topicId: 'TOPIC-1',
    });
    expect(bundle.topic?.canonicalSummary).toBe('押し直しで作り直した要約');
    expect(bundle.selfFacts.map((f) => f.factId)).not.toContain(fact1.factId);
  });

  it('SELF fact も Topic もなければ EntityNotFoundError を投げ、LLM のクライアントを作らない', async () => {
    // LLM の設定が無い環境を模す: クライアントを作ろうとすると失敗する
    const getLLMClient = jest.fn((): ILLMClient => {
      throw new Error('OPENAI_API_KEY が無い');
    });

    await expect(
      forgetSelfFact(
        { userId: 'u1', characterId: 'hiyori', topicId: 'MISSING-TOPIC', factId: 'missing' },
        { topicRepository: repo, getLLMClient }
      )
    ).rejects.toBeInstanceOf(EntityNotFoundError);
    expect(getLLMClient).not.toHaveBeenCalled();
  });

  it('SELF fact の削除で EntityNotFoundError 以外が起きたらそのまま投げる', async () => {
    const { fact1 } = await seedTopic();
    jest.spyOn(repo, 'deleteSelfFact').mockRejectedValueOnce(new Error('DB 障害'));
    const llmClient = makeLLMClient();

    await expect(
      forgetSelfFact(
        { userId: 'u1', characterId: 'hiyori', topicId: 'TOPIC-1', factId: fact1.factId },
        { topicRepository: repo, getLLMClient: () => llmClient }
      )
    ).rejects.toThrow('DB 障害');
    expect(llmClient.chatStructured).not.toHaveBeenCalled();
  });

  it('書き込み時に Topic が消えていたら再読込して、再生成せず成功で終える', async () => {
    const { fact1 } = await seedTopic();
    const llmClient = makeLLMClient();
    const originalGetBundle = repo.getTopicBundle.bind(repo);
    let bundleCallCount = 0;
    jest.spyOn(repo, 'getTopicBundle').mockImplementation(async (key) => {
      bundleCallCount++;
      // 2 回目の読み取りでは Topic が消えている
      return bundleCallCount === 1
        ? originalGetBundle(key)
        : { topic: null, selfFacts: [], webFacts: [] };
    });
    jest.spyOn(repo, 'putTopic').mockImplementation(async () => {
      throw new EntityNotFoundError('Topic', 'u1#hiyori#TOPIC-1');
    });

    await expect(
      forgetSelfFact(
        { userId: 'u1', characterId: 'hiyori', topicId: 'TOPIC-1', factId: fact1.factId },
        { topicRepository: repo, getLLMClient: () => llmClient }
      )
    ).resolves.toBeUndefined();
    expect(bundleCallCount).toBe(2);
    expect(llmClient.chatStructured).toHaveBeenCalledTimes(1);
  });

  it('Topic が既に存在しなければ LLM を呼ばず return する', async () => {
    const { fact1 } = await seedTopic();
    // Topic ごと削除済み（本来ありえないが、念のための防御分岐を確認）のケースを
    // getTopicBundle スタブで再現する。
    jest
      .spyOn(repo, 'getTopicBundle')
      .mockResolvedValue({ topic: null, selfFacts: [], webFacts: [] });
    const llmClient = makeLLMClient();

    await forgetSelfFact(
      { userId: 'u1', characterId: 'hiyori', topicId: 'TOPIC-1', factId: fact1.factId },
      { topicRepository: repo, getLLMClient: () => llmClient }
    );

    expect(llmClient.chatStructured).not.toHaveBeenCalled();
  });

  it('残 fact が 0 件なら LLM を呼ばず空要約で putTopic する', async () => {
    const topic = await repo.putTopic({
      userId: 'u1',
      characterId: 'hiyori',
      topicId: 'TOPIC-EMPTY',
      subject: '空の話題',
      canonicalSummary: '元の要約',
      category: 'その他',
      care: 1,
      embedding: [0.5, 0.5],
    });
    const fact = await repo.putSelfFact({
      userId: 'u1',
      characterId: 'hiyori',
      topicId: topic.topicId,
      text: '唯一の fact',
      provenance: '',
    });
    const llmClient = makeLLMClient();

    await forgetSelfFact(
      { userId: 'u1', characterId: 'hiyori', topicId: topic.topicId, factId: fact.factId },
      { topicRepository: repo, getLLMClient: () => llmClient }
    );

    expect(llmClient.chatStructured).not.toHaveBeenCalled();
    const updated = await repo.getTopic({
      userId: 'u1',
      characterId: 'hiyori',
      topicId: topic.topicId,
    });
    expect(updated?.canonicalSummary).toBe('');
  });
});
