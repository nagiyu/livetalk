import OpenAI from 'openai';
import { logger } from '@nagiyu/common';
import {
  OpenAIDecisionClient,
  OPENAI_DECISION_ERROR_MESSAGES,
  OPENAI_DECISION_MODEL,
} from '../../../src/llm-client/openai-decision-client.js';

const SAMPLE_USAGE = {
  input_tokens: 80,
  input_tokens_details: { cached_tokens: 0, cache_write_tokens: 0 },
  output_tokens: 0,
  output_tokens_details: { reasoning_tokens: 0 },
  total_tokens: 80,
};

function makeMockOpenAI(): { client: OpenAI; create: jest.Mock } {
  const create = jest.fn();
  const client = { decisions: { create } } as unknown as OpenAI;
  return { client, create };
}

describe('OpenAIDecisionClient', () => {
  let infoSpy: jest.SpyInstance;

  beforeEach(() => {
    infoSpy = jest.spyOn(logger, 'info').mockImplementation(() => undefined);
  });

  afterEach(() => {
    infoSpy.mockRestore();
  });

  describe('constructor', () => {
    it('apiKey も client も無ければ EMPTY_API_KEY を投げる', () => {
      expect(() => new OpenAIDecisionClient()).toThrow(
        OPENAI_DECISION_ERROR_MESSAGES.EMPTY_API_KEY
      );
    });

    it('apiKey だけで生成できる', () => {
      expect(new OpenAIDecisionClient({ apiKey: 'sk-test' })).toBeInstanceOf(OpenAIDecisionClient);
    });
  });

  describe('decidePredicate', () => {
    it('predicate の問いを 1 つ投げ、確率とモデルを返す', async () => {
      const { client, create } = makeMockOpenAI();
      create.mockResolvedValue({
        answers: [{ type: 'predicate', name: null, probability: 0.82 }],
        model: 'gpt-6-luna-2026-11-01',
        usage: SAMPLE_USAGE,
      });

      const cli = new OpenAIDecisionClient({ client });
      const result = await cli.decidePredicate('最近の新作ゲームのニュース', '問いの文');

      expect(result).toEqual({ probability: 0.82, model: 'gpt-6-luna-2026-11-01' });
      expect(create).toHaveBeenCalledWith({
        model: OPENAI_DECISION_MODEL,
        input: '最近の新作ゲームのニュース',
        questions: [{ type: 'predicate', instructions: '問いの文' }],
      });
    });

    it('model を指定すると、そのモデルで呼ぶ', async () => {
      const { client, create } = makeMockOpenAI();
      create.mockResolvedValue({
        answers: [{ type: 'predicate', name: null, probability: 0.1 }],
        model: 'gpt-x',
        usage: SAMPLE_USAGE,
      });

      await new OpenAIDecisionClient({ client, model: 'gpt-x' }).decidePredicate('a', 'q');

      expect(create).toHaveBeenCalledWith(expect.objectContaining({ model: 'gpt-x' }));
    });

    it('成功したら usage を purpose=decision でログに出す', async () => {
      const { client, create } = makeMockOpenAI();
      create.mockResolvedValue({
        answers: [{ type: 'predicate', name: null, probability: 0.5 }],
        model: OPENAI_DECISION_MODEL,
        usage: SAMPLE_USAGE,
      });

      await new OpenAIDecisionClient({ client }).decidePredicate('a', 'q');

      expect(infoSpy).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          service: 'livetalk',
          purpose: 'decision',
          model: OPENAI_DECISION_MODEL,
          outcome: 'completed',
          inputTokens: 80,
          totalTokens: 80,
        })
      );
    });

    it('空の入力は API を呼ばずに EMPTY_INPUT を投げる', async () => {
      const { client, create } = makeMockOpenAI();

      await expect(new OpenAIDecisionClient({ client }).decidePredicate('  ', 'q')).rejects.toThrow(
        OPENAI_DECISION_ERROR_MESSAGES.EMPTY_INPUT
      );
      expect(create).not.toHaveBeenCalled();
    });

    it('refusal が返ったら REFUSAL を投げる', async () => {
      const { client, create } = makeMockOpenAI();
      create.mockResolvedValue({
        answers: [{ type: 'refusal', name: null }],
        model: OPENAI_DECISION_MODEL,
        usage: SAMPLE_USAGE,
      });

      await expect(new OpenAIDecisionClient({ client }).decidePredicate('a', 'q')).rejects.toThrow(
        OPENAI_DECISION_ERROR_MESSAGES.REFUSAL
      );
    });

    it('predicate 以外の答えが返ったら UNEXPECTED_ANSWER を投げる', async () => {
      const { client, create } = makeMockOpenAI();
      create.mockResolvedValue({ answers: [], model: OPENAI_DECISION_MODEL, usage: SAMPLE_USAGE });

      await expect(new OpenAIDecisionClient({ client }).decidePredicate('a', 'q')).rejects.toThrow(
        OPENAI_DECISION_ERROR_MESSAGES.UNEXPECTED_ANSWER
      );
    });

    it('API のエラーは再試行せずに伝え、usage を outcome=failed でログに出す', async () => {
      const warnSpy = jest.spyOn(logger, 'warn').mockImplementation(() => undefined);
      const { client, create } = makeMockOpenAI();
      const error = new Error('network');
      create.mockRejectedValue(error);

      await expect(new OpenAIDecisionClient({ client }).decidePredicate('a', 'q')).rejects.toBe(
        error
      );
      expect(create).toHaveBeenCalledTimes(1);
      expect(infoSpy).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ purpose: 'decision', outcome: 'failed' })
      );
      warnSpy.mockRestore();
    });
  });
});
