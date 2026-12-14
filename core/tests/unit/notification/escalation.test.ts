import { detectCriticalTopic } from '../../../src/notification/escalation.js';
import type {
  DetectCriticalInput,
  DetectCriticalCandidate,
} from '../../../src/notification/escalation.js';
import type { TopicEntity } from '../../../src/entities/topic.entity.js';
import type { WebFactEntity } from '../../../src/entities/web-fact.entity.js';
import type { ILLMClient } from '../../../src/llm-client/types.js';
import { NOTIFY_CRITICAL_EVENT_HORIZON_DAYS } from '../../../src/constants.js';

// ---------------------------------------------------------------------------
// テストフィクスチャ
// ---------------------------------------------------------------------------

/** 今日を 2026-06-07（JST）とする */
const NOW = new Date('2026-06-07T10:00:00+09:00');

/** 近未来日付（今日 + 5 日 → horizon 14 日以内） */
const NEAR_FUTURE_DATE = '2026-06-12';

/** 遠未来日付（今日 + 20 日 → horizon 超過） */
const FAR_FUTURE_DATE = '2026-06-27';

/** 過去日付 */
const PAST_DATE = '2026-06-01';

/** ホライズン境界（今日 + 14 日、当日含む） */
const HORIZON_BOUNDARY = '2026-06-21';

/** ホライズン境界翌日（today + 15 日 → 超過） */
const OVER_HORIZON = '2026-06-22';

/** care 閾値（テスト全体で固定） */
const CARE_THRESHOLD = 3;

function makeTopic(overrides: Partial<TopicEntity> = {}): TopicEntity {
  return {
    userId: 'u1',
    characterId: 'hiyori',
    topicId: 't1',
    subject: 'テストトピック',
    canonicalSummary: 'テスト要約',
    category: 'ゲーム',
    care: CARE_THRESHOLD,
    embedding: [],
    createdAt: 1000,
    updatedAt: 1000,
    ...overrides,
  };
}

function makeWebFact(overrides: Partial<WebFactEntity> = {}): WebFactEntity {
  return {
    userId: 'u1',
    characterId: 'hiyori',
    topicId: 't1',
    factId: 'f1',
    text: 'テスト内容',
    sourceUrls: [],
    volatility: 'medium',
    observedAt: 1000,
    createdAt: 1000,
    ...overrides,
  };
}

function makeCandidate(
  topicOverrides: Partial<TopicEntity> = {},
  webFacts: WebFactEntity[] = [makeWebFact()]
): DetectCriticalCandidate {
  return { topic: makeTopic(topicOverrides), webFacts };
}

function makeLlmClient(eventDate: string | null, reason = '判定理由'): ILLMClient {
  return {
    chatStream: jest.fn() as unknown as ILLMClient['chatStream'],
    chatComplete: jest.fn(),
    chatStructured: jest.fn().mockResolvedValue({ eventDate, reason }),
  };
}

function makeInput(overrides: Partial<DetectCriticalInput> = {}): DetectCriticalInput {
  return {
    candidates: [makeCandidate()],
    careThreshold: CARE_THRESHOLD,
    llmClient: makeLlmClient(NEAR_FUTURE_DATE),
    now: NOW,
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// AND ゲートテスト
// ---------------------------------------------------------------------------

describe('detectCriticalTopic - AND ゲート', () => {
  it('高 care AND 時限性 → critical', async () => {
    const result = await detectCriticalTopic(makeInput());
    expect(result.isCritical).toBe(true);
    expect(result.topicId).toBe('t1');
    expect(result.factId).toBe('f1');
  });

  it('高 care あり AND 時限性なし（eventDate=null）→ 非 critical', async () => {
    const result = await detectCriticalTopic(makeInput({ llmClient: makeLlmClient(null) }));
    expect(result.isCritical).toBe(false);
    expect(result.topicId).toBeNull();
    expect(result.factId).toBeNull();
  });

  it('care が閾値未満 → LLM を呼ばず非 critical', async () => {
    const llmClient = makeLlmClient(NEAR_FUTURE_DATE);
    const result = await detectCriticalTopic(
      makeInput({
        candidates: [makeCandidate({ care: CARE_THRESHOLD - 1 })],
        llmClient,
      })
    );
    expect(result.isCritical).toBe(false);
    expect(llmClient.chatStructured).not.toHaveBeenCalled();
  });

  it('どちらも無し（care 閾値未満＋ eventDate=null）→ 非 critical', async () => {
    const result = await detectCriticalTopic(
      makeInput({
        candidates: [makeCandidate({ care: CARE_THRESHOLD - 1 })],
        llmClient: makeLlmClient(null),
      })
    );
    expect(result.isCritical).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// care 閾値境界テスト
// ---------------------------------------------------------------------------

describe('detectCriticalTopic - care 閾値境界', () => {
  it(`care が閾値（${CARE_THRESHOLD}）以上 → isHighCare=true → critical になりうる`, async () => {
    const result = await detectCriticalTopic(
      makeInput({
        candidates: [makeCandidate({ care: CARE_THRESHOLD })],
        llmClient: makeLlmClient(NEAR_FUTURE_DATE),
      })
    );
    expect(result.isCritical).toBe(true);
  });

  it('care が閾値未満（閾値-1）→ isHighCare=false → 非 critical', async () => {
    const result = await detectCriticalTopic(
      makeInput({
        candidates: [makeCandidate({ care: CARE_THRESHOLD - 1 })],
        llmClient: makeLlmClient(NEAR_FUTURE_DATE),
      })
    );
    expect(result.isCritical).toBe(false);
  });

  it('care が閾値を大きく上回る → critical になりうる', async () => {
    const result = await detectCriticalTopic(
      makeInput({
        candidates: [makeCandidate({ care: CARE_THRESHOLD + 10 })],
        llmClient: makeLlmClient(NEAR_FUTURE_DATE),
      })
    );
    expect(result.isCritical).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// eventDate ホライズン判定テスト
// ---------------------------------------------------------------------------

describe('detectCriticalTopic - eventDate ホライズン', () => {
  it('近未来（今日 + 5 日）→ isUrgent=true → critical', async () => {
    const result = await detectCriticalTopic(
      makeInput({ llmClient: makeLlmClient(NEAR_FUTURE_DATE) })
    );
    expect(result.isCritical).toBe(true);
  });

  it('遠未来（今日 + 20 日 → horizon 超過）→ isUrgent=false → 非 critical', async () => {
    const result = await detectCriticalTopic(
      makeInput({ llmClient: makeLlmClient(FAR_FUTURE_DATE) })
    );
    expect(result.isCritical).toBe(false);
  });

  it('過去日 → isUrgent=false → 非 critical', async () => {
    const result = await detectCriticalTopic(makeInput({ llmClient: makeLlmClient(PAST_DATE) }));
    expect(result.isCritical).toBe(false);
  });

  it('eventDate=null → isUrgent=false → 非 critical', async () => {
    const result = await detectCriticalTopic(makeInput({ llmClient: makeLlmClient(null) }));
    expect(result.isCritical).toBe(false);
  });

  it('解析不能な日付文字列 → isUrgent=false → 非 critical', async () => {
    const result = await detectCriticalTopic(makeInput({ llmClient: makeLlmClient('不明な日付') }));
    expect(result.isCritical).toBe(false);
  });

  it(`ホライズン境界（今日 + ${NOTIFY_CRITICAL_EVENT_HORIZON_DAYS} 日）→ isUrgent=true → critical`, async () => {
    const result = await detectCriticalTopic(
      makeInput({ llmClient: makeLlmClient(HORIZON_BOUNDARY) })
    );
    expect(result.isCritical).toBe(true);
  });

  it('ホライズン境界翌日（超過）→ isUrgent=false → 非 critical', async () => {
    const result = await detectCriticalTopic(makeInput({ llmClient: makeLlmClient(OVER_HORIZON) }));
    expect(result.isCritical).toBe(false);
  });

  it('今日と同じ日付 → isUrgent=true（当日含む）→ critical', async () => {
    const todayStr = '2026-06-07'; // NOW と同じ
    const result = await detectCriticalTopic(makeInput({ llmClient: makeLlmClient(todayStr) }));
    expect(result.isCritical).toBe(true);
  });

  describe('日本時間 0〜9 時（UTC では前日）でも今日がずれない', () => {
    // 日本時間 2026-06-07 00:30 = UTC 2026-06-06 15:30
    const EARLY_MORNING = new Date('2026-06-07T00:30:00+09:00');

    it('今日と同じ日付 → critical', async () => {
      const result = await detectCriticalTopic(
        makeInput({ now: EARLY_MORNING, llmClient: makeLlmClient('2026-06-07') })
      );
      expect(result.isCritical).toBe(true);
    });

    it('前日の日付 → 過去として非 critical', async () => {
      const result = await detectCriticalTopic(
        makeInput({ now: EARLY_MORNING, llmClient: makeLlmClient('2026-06-06') })
      );
      expect(result.isCritical).toBe(false);
    });

    it('ホライズン境界は今日から数えて当日含む', async () => {
      const atBoundary = await detectCriticalTopic(
        makeInput({ now: EARLY_MORNING, llmClient: makeLlmClient(HORIZON_BOUNDARY) })
      );
      const overBoundary = await detectCriticalTopic(
        makeInput({ now: EARLY_MORNING, llmClient: makeLlmClient(OVER_HORIZON) })
      );
      expect(atBoundary.isCritical).toBe(true);
      expect(overBoundary.isCritical).toBe(false);
    });

    it('プロンプトの今日の日付は日本時間の日付になる', async () => {
      const llmClient = makeLlmClient('2026-06-07');
      await detectCriticalTopic(makeInput({ now: EARLY_MORNING, llmClient }));
      const messages = (llmClient.chatStructured as jest.Mock).mock.calls[0][0];
      expect(messages[0].content).toContain('今日の日付: 2026-06-07（JST）');
    });
  });
});

// ---------------------------------------------------------------------------
// エラーハンドリングテスト（best-effort）
// ---------------------------------------------------------------------------

describe('detectCriticalTopic - エラーハンドリング', () => {
  it('LLM が throw しても落ちず次の候補へ進む', async () => {
    const llmClient: ILLMClient = {
      chatStream: jest.fn() as unknown as ILLMClient['chatStream'],
      chatComplete: jest.fn(),
      chatStructured: jest
        .fn()
        .mockRejectedValueOnce(new Error('LLM タイムアウト'))
        .mockResolvedValueOnce({ eventDate: NEAR_FUTURE_DATE, reason: '成功' }),
    };

    const candidates = [
      makeCandidate({ topicId: 't1', care: CARE_THRESHOLD }, [
        makeWebFact({ topicId: 't1', factId: 'f1' }),
      ]),
      makeCandidate({ topicId: 't2', care: CARE_THRESHOLD }, [
        makeWebFact({ topicId: 't2', factId: 'f2' }),
      ]),
    ];

    const result = await detectCriticalTopic(makeInput({ candidates, llmClient }));

    // t1 は LLM エラーだがスキップ、t2 は成功してクリティカルになる
    expect(result.isCritical).toBe(true);
    expect(result.topicId).toBe('t2');
    expect(result.factId).toBe('f2');
  });

  it('全候補が LLM エラーでも { isCritical: false, topicId: null, factId: null } を返す', async () => {
    const llmClient: ILLMClient = {
      chatStream: jest.fn() as unknown as ILLMClient['chatStream'],
      chatComplete: jest.fn(),
      chatStructured: jest.fn().mockRejectedValue(new Error('全部失敗')),
    };

    const result = await detectCriticalTopic(makeInput({ llmClient }));
    expect(result).toEqual({ isCritical: false, topicId: null, factId: null, eventDate: null });
  });
});

// ---------------------------------------------------------------------------
// 複数 Topic: 最初の 1 件のみ返すテスト
// ---------------------------------------------------------------------------

describe('detectCriticalTopic - 複数 Topic', () => {
  it('複数の候補があっても最初の critical を返す', async () => {
    const candidates = [
      makeCandidate({ topicId: 't1', care: CARE_THRESHOLD }, [
        makeWebFact({ topicId: 't1', factId: 'f1' }),
      ]),
      makeCandidate({ topicId: 't2', care: CARE_THRESHOLD }, [
        makeWebFact({ topicId: 't2', factId: 'f2' }),
      ]),
    ];

    const result = await detectCriticalTopic(
      makeInput({ candidates, llmClient: makeLlmClient(NEAR_FUTURE_DATE) })
    );

    expect(result.isCritical).toBe(true);
    expect(result.topicId).toBe('t1'); // 最初の候補
  });

  it('最初の候補が非 critical で次が critical → 次の候補を返す', async () => {
    const llmClient: ILLMClient = {
      chatStream: jest.fn() as unknown as ILLMClient['chatStream'],
      chatComplete: jest.fn(),
      chatStructured: jest
        .fn()
        .mockResolvedValueOnce({ eventDate: null, reason: 't1 は時限性なし' })
        .mockResolvedValueOnce({ eventDate: NEAR_FUTURE_DATE, reason: 't2 は時限性あり' }),
    };

    const candidates = [
      makeCandidate({ topicId: 't1', care: CARE_THRESHOLD }, [
        makeWebFact({ topicId: 't1', factId: 'f1' }),
      ]),
      makeCandidate({ topicId: 't2', care: CARE_THRESHOLD }, [
        makeWebFact({ topicId: 't2', factId: 'f2' }),
      ]),
    ];

    const result = await detectCriticalTopic(makeInput({ candidates, llmClient }));

    expect(result.isCritical).toBe(true);
    expect(result.topicId).toBe('t2');
  });

  it('candidates が空 → 非 critical', async () => {
    const result = await detectCriticalTopic(makeInput({ candidates: [] }));
    expect(result).toEqual({ isCritical: false, topicId: null, factId: null, eventDate: null });
  });

  it('Topic 配下の webFacts が空 → LLM を呼ばず非 critical', async () => {
    const llmClient = makeLlmClient(NEAR_FUTURE_DATE);
    const result = await detectCriticalTopic(
      makeInput({
        candidates: [makeCandidate({ care: CARE_THRESHOLD }, [])],
        llmClient,
      })
    );
    expect(result.isCritical).toBe(false);
    expect(llmClient.chatStructured).not.toHaveBeenCalled();
  });

  it('WEB fact は ObservedAt 降順で最新のものから評価する', async () => {
    const llmClient: ILLMClient = {
      chatStream: jest.fn() as unknown as ILLMClient['chatStream'],
      chatComplete: jest.fn(),
      chatStructured: jest.fn().mockResolvedValue({ eventDate: NEAR_FUTURE_DATE, reason: 'ok' }),
    };

    const olderFact = makeWebFact({ factId: 'f-old', observedAt: 1000 });
    const newerFact = makeWebFact({ factId: 'f-new', observedAt: 5000 });

    const result = await detectCriticalTopic(
      makeInput({
        candidates: [makeCandidate({ care: CARE_THRESHOLD }, [olderFact, newerFact])],
        llmClient,
      })
    );

    // 最初に urgent と判定されるのは ObservedAt 最新の newerFact
    expect(result.isCritical).toBe(true);
    expect(result.factId).toBe('f-new');
  });

  it('WEB fact が ESCALATION_RECENT_WEB_FACTS_LIMIT(3) 件を超える場合、4 件目以降は評価されない', async () => {
    const llmClient = makeLlmClient(null);

    // 4 件の WEB fact。最も古い fact（4 件目 = ObservedAt 最小）にのみ緊急日付を仕込むが、
    // ObservedAt 降順で上位 3 件しか評価対象に入らないため critical にはならないはず
    const facts = [
      makeWebFact({ factId: 'f1', observedAt: 4000 }),
      makeWebFact({ factId: 'f2', observedAt: 3000 }),
      makeWebFact({ factId: 'f3', observedAt: 2000 }),
      makeWebFact({ factId: 'f4-oldest', observedAt: 1000 }),
    ];

    // LLM は基本 eventDate=null を返すが、f4-oldest だけが評価されたら urgent になるよう
    // 個別に呼び出し引数から判定する
    const chatStructured = jest.fn().mockImplementation((messages: Array<{ content: string }>) => {
      const userMessage = messages.find((m) => m.content.includes('内容:'));
      if (userMessage?.content.includes('f4-oldest 用テキスト')) {
        return Promise.resolve({ eventDate: NEAR_FUTURE_DATE, reason: '緊急' });
      }
      return Promise.resolve({ eventDate: null, reason: '緊急でない' });
    });
    llmClient.chatStructured = chatStructured as unknown as ILLMClient['chatStructured'];

    const factsWithMarker = facts.map((f) =>
      f.factId === 'f4-oldest' ? { ...f, text: 'f4-oldest 用テキスト' } : f
    );

    const result = await detectCriticalTopic(
      makeInput({
        candidates: [makeCandidate({ care: CARE_THRESHOLD }, factsWithMarker)],
        llmClient,
      })
    );

    // 4 件目（最古）は評価対象外のため非 critical
    expect(result.isCritical).toBe(false);
    expect(result.factId).toBeNull();
    // LLM 呼び出しは上位 3 件分のみ（ESCALATION_RECENT_WEB_FACTS_LIMIT）
    expect(chatStructured).toHaveBeenCalledTimes(3);
  });
});

// ---------------------------------------------------------------------------
// 送り済みの重要通知の除外
// ---------------------------------------------------------------------------

describe('detectCriticalTopic - 送り済みの除外', () => {
  it('結果に判定した予定の日付が含まれる', async () => {
    const result = await detectCriticalTopic(makeInput());
    expect(result.eventDate).toBe(NEAR_FUTURE_DATE);
  });

  it('翌日に同じ話題・同じ予定は送らない', async () => {
    const result = await detectCriticalTopic(
      makeInput({ sentCriticals: [{ topicId: 't1', eventDate: NEAR_FUTURE_DATE }] })
    );
    expect(result).toEqual({ isCritical: false, topicId: null, factId: null, eventDate: null });
  });

  it('予定の日付が変わったら新しい予定として送る', async () => {
    const result = await detectCriticalTopic(
      makeInput({ sentCriticals: [{ topicId: 't1', eventDate: '2026-06-10' }] })
    );
    expect(result.isCritical).toBe(true);
    expect(result.eventDate).toBe(NEAR_FUTURE_DATE);
  });

  it('送り済みの話題を外して次の候補を送る', async () => {
    const result = await detectCriticalTopic(
      makeInput({
        candidates: [
          makeCandidate({ topicId: 't1' }, [makeWebFact({ topicId: 't1', factId: 'f1' })]),
          makeCandidate({ topicId: 't2' }, [makeWebFact({ topicId: 't2', factId: 'f2' })]),
        ],
        sentCriticals: [{ topicId: 't1', eventDate: NEAR_FUTURE_DATE }],
      })
    );
    expect(result.topicId).toBe('t2');
    expect(result.factId).toBe('f2');
  });

  it('同じ話題の別の予定を持つ fact があればそちらを送る', async () => {
    const llmClient = makeLlmClient(null);
    (llmClient.chatStructured as jest.Mock)
      .mockResolvedValueOnce({ eventDate: NEAR_FUTURE_DATE, reason: '' })
      .mockResolvedValueOnce({ eventDate: '2026-06-15', reason: '' });
    const result = await detectCriticalTopic(
      makeInput({
        candidates: [
          makeCandidate({}, [
            makeWebFact({ factId: 'f1', observedAt: 2000 }),
            makeWebFact({ factId: 'f2', observedAt: 1000 }),
          ]),
        ],
        llmClient,
        sentCriticals: [{ topicId: 't1', eventDate: NEAR_FUTURE_DATE }],
      })
    );
    expect(result.factId).toBe('f2');
    expect(result.eventDate).toBe('2026-06-15');
  });

  it('予定の日付が記録に無い古い通知の話題は、LLM を呼ばずに外す', async () => {
    const llmClient = makeLlmClient(NEAR_FUTURE_DATE);
    const result = await detectCriticalTopic(
      makeInput({ llmClient, sentCriticals: [{ topicId: 't1' }] })
    );
    expect(result.isCritical).toBe(false);
    expect(llmClient.chatStructured).not.toHaveBeenCalled();
  });

  it('古い通知と日付つきの通知が混在しても、話題ごと外す', async () => {
    const mixed = [{ topicId: 't1' }, { topicId: 't1', eventDate: '2026-06-10' }];
    const first = await detectCriticalTopic(makeInput({ sentCriticals: mixed }));
    const second = await detectCriticalTopic(makeInput({ sentCriticals: [...mixed].reverse() }));
    expect(first.isCritical).toBe(false);
    expect(second.isCritical).toBe(false);
  });

  it('別の話題の送り済みは影響しない', async () => {
    const result = await detectCriticalTopic(
      makeInput({ sentCriticals: [{ topicId: 'other', eventDate: NEAR_FUTURE_DATE }] })
    );
    expect(result.isCritical).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// 判定結果の使い回し
// ---------------------------------------------------------------------------

describe('detectCriticalTopic - 判定結果の使い回し', () => {
  const TODAY = '2026-06-07';

  it('同じ日に判定済みなら LLM を呼ばず、保存済みの eventDate を使う', async () => {
    const llmClient = makeLlmClient(null);
    const saveJudgment = jest.fn().mockResolvedValue(undefined);
    const fact = makeWebFact({
      escalationJudgedOn: TODAY,
      escalationEventDate: NEAR_FUTURE_DATE,
    });

    const result = await detectCriticalTopic(
      makeInput({ candidates: [makeCandidate({}, [fact])], llmClient, saveJudgment })
    );

    expect(llmClient.chatStructured).not.toHaveBeenCalled();
    expect(saveJudgment).not.toHaveBeenCalled();
    expect(result).toEqual({
      isCritical: true,
      topicId: 't1',
      factId: 'f1',
      eventDate: NEAR_FUTURE_DATE,
    });
  });

  it('同じ日に日付なし (null) と判定済みなら LLM を呼ばず非 critical', async () => {
    const llmClient = makeLlmClient(NEAR_FUTURE_DATE);
    const fact = makeWebFact({ escalationJudgedOn: TODAY, escalationEventDate: null });

    const result = await detectCriticalTopic(
      makeInput({ candidates: [makeCandidate({}, [fact])], llmClient })
    );

    expect(llmClient.chatStructured).not.toHaveBeenCalled();
    expect(result.isCritical).toBe(false);
  });

  it('保存済みの eventDate も isUrgent と送り済みの判定を受ける', async () => {
    const llmClient = makeLlmClient(null);
    const fact = makeWebFact({ escalationJudgedOn: TODAY, escalationEventDate: FAR_FUTURE_DATE });
    const far = await detectCriticalTopic(
      makeInput({ candidates: [makeCandidate({}, [fact])], llmClient })
    );
    expect(far.isCritical).toBe(false);

    const near = makeWebFact({ escalationJudgedOn: TODAY, escalationEventDate: NEAR_FUTURE_DATE });
    const sent = await detectCriticalTopic(
      makeInput({
        candidates: [makeCandidate({}, [near])],
        llmClient,
        sentCriticals: [{ topicId: 't1', eventDate: NEAR_FUTURE_DATE }],
      })
    );
    expect(sent.isCritical).toBe(false);
    expect(llmClient.chatStructured).not.toHaveBeenCalled();
  });

  it('判定した日が今日でなければ LLM を呼び、結果を保存する', async () => {
    const llmClient = makeLlmClient(NEAR_FUTURE_DATE);
    const saveJudgment = jest.fn().mockResolvedValue(undefined);
    const fact = makeWebFact({
      escalationJudgedOn: '2026-06-06',
      escalationEventDate: null,
    });

    const result = await detectCriticalTopic(
      makeInput({ candidates: [makeCandidate({}, [fact])], llmClient, saveJudgment })
    );

    expect(llmClient.chatStructured).toHaveBeenCalledTimes(1);
    expect(saveJudgment).toHaveBeenCalledWith(fact, TODAY, NEAR_FUTURE_DATE);
    expect(result.isCritical).toBe(true);
  });

  it('未判定の fact は LLM を呼び、日付なしの結果は null で保存する', async () => {
    const saveJudgment = jest.fn().mockResolvedValue(undefined);
    const fact = makeWebFact();

    await detectCriticalTopic(
      makeInput({
        candidates: [makeCandidate({}, [fact])],
        llmClient: makeLlmClient(null),
        saveJudgment,
      })
    );

    expect(saveJudgment).toHaveBeenCalledWith(fact, TODAY, null);
  });

  it('保存に失敗しても判定結果を返す', async () => {
    const saveJudgment = jest.fn().mockRejectedValue(new Error('書き込み失敗'));

    const result = await detectCriticalTopic(makeInput({ saveJudgment }));

    expect(saveJudgment).toHaveBeenCalledTimes(1);
    expect(result.isCritical).toBe(true);
    expect(result.eventDate).toBe(NEAR_FUTURE_DATE);
  });

  it('LLM が失敗したときは保存しない', async () => {
    const saveJudgment = jest.fn().mockResolvedValue(undefined);
    const llmClient = makeLlmClient(null);
    (llmClient.chatStructured as jest.Mock).mockRejectedValue(new Error('LLM 失敗'));

    const result = await detectCriticalTopic(makeInput({ llmClient, saveJudgment }));

    expect(saveJudgment).not.toHaveBeenCalled();
    expect(result.isCritical).toBe(false);
  });

  it('saveJudgment 未指定でも従来どおり判定できる', async () => {
    const result = await detectCriticalTopic(makeInput());
    expect(result.isCritical).toBe(true);
  });
});
