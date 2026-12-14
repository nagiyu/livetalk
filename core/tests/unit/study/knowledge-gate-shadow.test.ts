import { logger } from '@nagiyu/common';
import type { IDecisionClient } from '../../../src/llm-client/types.js';
import {
  buildKnowledgeGatePredicate,
  KNOWLEDGE_GATE_SHADOW_LOG_MESSAGE,
  runKnowledgeGateShadow,
  timed,
  TimedError,
} from '../../../src/study/knowledge-gate-shadow.js';

const context = { userId: 'u1', characterId: 'hiyori', messageId: 'm1' };

/** 呼ぶたびに 0, 100, 200... を返す時計 */
function makeClock(step = 100): () => number {
  let t = 0;
  return () => {
    const v = t;
    t += step;
    return v;
  };
}

function makeDecisionClient(
  impl: IDecisionClient['decidePredicate']
): IDecisionClient & { decidePredicate: jest.Mock } {
  return { decidePredicate: jest.fn(impl) };
}

describe('buildKnowledgeGatePredicate', () => {
  it('キャラクターの名前を問いの文に入れる', () => {
    const predicate = buildKnowledgeGatePredicate('桃瀬ひより');
    expect(predicate).toContain('「桃瀬ひより」が Web で調べて学ぶべき');
    expect(predicate).toContain('桃瀬ひよりがまだ知らない可能性が高い');
  });
});

describe('timed', () => {
  it('成功したら値とかかった時間を返す', async () => {
    await expect(timed(async () => 'ok', makeClock(30))).resolves.toEqual({
      value: 'ok',
      latencyMs: 30,
    });
  });

  it('失敗したら、元のエラーとかかった時間を持つ TimedError を投げる', async () => {
    const original = new Error('boom');
    const promise = timed(async () => {
      throw original;
    }, makeClock(40));

    await expect(promise).rejects.toBeInstanceOf(TimedError);
    await promise.catch((err: TimedError) => {
      expect(err.message).toBe('boom');
      expect(err.latencyMs).toBe(40);
      expect(err.cause).toBe(original);
    });
  });

  it('Error でない値が投げられても、文字列にしてメッセージにする', async () => {
    await expect(
      timed(async () => {
        throw 'string-reason';
      })
    ).rejects.toThrow('string-reason');
  });
});

describe('runKnowledgeGateShadow', () => {
  let infoSpy: jest.SpyInstance;
  let warnSpy: jest.SpyInstance;

  beforeEach(() => {
    infoSpy = jest.spyOn(logger, 'info').mockImplementation(() => undefined);
    warnSpy = jest.spyOn(logger, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    infoSpy.mockRestore();
    warnSpy.mockRestore();
  });

  it('両方の判定・確率・待ち時間を、識別子と一緒にログに出す。本文は出さない', async () => {
    const decisionClient = makeDecisionClient(async () => ({
      probability: 0.73,
      model: 'gpt-6-luna',
    }));

    await runKnowledgeGateShadow({
      classification: Promise.resolve({ value: { needsStudy: true }, latencyMs: 420 }),
      userText: '最近のモンハン新作のニュース',
      characterName: '桃瀬ひより',
      decisionClient,
      context,
      now: makeClock(250),
    });

    expect(decisionClient.decidePredicate).toHaveBeenCalledWith(
      '最近のモンハン新作のニュース',
      buildKnowledgeGatePredicate('桃瀬ひより')
    );
    expect(infoSpy).toHaveBeenCalledWith(KNOWLEDGE_GATE_SHADOW_LOG_MESSAGE, {
      userId: 'u1',
      characterId: 'hiyori',
      messageId: 'm1',
      classifyNeedsStudy: true,
      classifyLatencyMs: 420,
      decisionProbability: 0.73,
      decisionModel: 'gpt-6-luna',
      decisionLatencyMs: 250,
    });
    expect(JSON.stringify(infoSpy.mock.calls)).not.toContain('モンハン');
  });

  it('Decisions が失敗しても、今の方式の結果とエラーをログに出す', async () => {
    const decisionClient = makeDecisionClient(async () => {
      throw new Error('decision failed');
    });

    await runKnowledgeGateShadow({
      classification: Promise.resolve({ value: { needsStudy: false }, latencyMs: 300 }),
      userText: 'おはよう',
      characterName: '桃瀬ひより',
      decisionClient,
      context,
      now: makeClock(90),
    });

    expect(infoSpy).toHaveBeenCalledWith(
      KNOWLEDGE_GATE_SHADOW_LOG_MESSAGE,
      expect.objectContaining({
        classifyNeedsStudy: false,
        classifyLatencyMs: 300,
        decisionError: 'decision failed',
        decisionLatencyMs: 90,
      })
    );
  });

  it('今の方式が失敗しても、Decisions の結果とエラーをログに出す', async () => {
    const decisionClient = makeDecisionClient(async () => ({ probability: 0.1, model: 'm' }));

    await runKnowledgeGateShadow({
      classification: Promise.reject(new TimedError(new Error('classify failed'), 500)),
      userText: 'おはよう',
      characterName: '桃瀬ひより',
      decisionClient,
      context,
    });

    expect(infoSpy).toHaveBeenCalledWith(
      KNOWLEDGE_GATE_SHADOW_LOG_MESSAGE,
      expect.objectContaining({
        classifyError: 'classify failed',
        classifyLatencyMs: 500,
        decisionProbability: 0.1,
      })
    );
  });

  it('時間を持たないエラーでは、待ち時間を undefined にする', async () => {
    const decisionClient = makeDecisionClient(async () => ({ probability: 0.1, model: 'm' }));

    await runKnowledgeGateShadow({
      classification: Promise.reject('unknown'),
      userText: 'おはよう',
      characterName: '桃瀬ひより',
      decisionClient,
      context,
    });

    expect(infoSpy).toHaveBeenCalledWith(
      KNOWLEDGE_GATE_SHADOW_LOG_MESSAGE,
      expect.objectContaining({ classifyError: 'unknown', classifyLatencyMs: undefined })
    );
  });

  it('記録で例外が出ても投げず、警告を残す', async () => {
    infoSpy.mockImplementation(() => {
      throw new Error('log failed');
    });
    const decisionClient = makeDecisionClient(async () => ({ probability: 0.1, model: 'm' }));

    await expect(
      runKnowledgeGateShadow({
        classification: Promise.resolve({ value: { needsStudy: false }, latencyMs: 1 }),
        userText: 'おはよう',
        characterName: '桃瀬ひより',
        decisionClient,
        context,
      })
    ).resolves.toBeUndefined();
    expect(warnSpy).toHaveBeenCalledWith(
      '[knowledge-gate-shadow] 並走の結果の記録に失敗しました',
      expect.anything()
    );
  });
});
