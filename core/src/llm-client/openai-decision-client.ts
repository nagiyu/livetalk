import OpenAI from 'openai';
import { extractOpenAIResponsesUsage, logLLMUsage } from '@nagiyu/common';
import type { LLMUsageOutcome } from '@nagiyu/common';
import type { IDecisionClient, PredicateDecision } from './types.js';
import { LLM_MODELS } from './models.js';

/** usage ログの service 識別子 */
const LLM_USAGE_SERVICE = 'livetalk';

/** usage ログの purpose。Responses API の用途 (`ChatPurpose`) と分けて集計できるようにする */
const DECISION_USAGE_PURPOSE = 'decision';

/** Decisions API で使うモデル。{@link LLM_MODELS.decision} から導出する */
export const OPENAI_DECISION_MODEL = LLM_MODELS.decision;

export const OPENAI_DECISION_ERROR_MESSAGES = {
  EMPTY_API_KEY: 'OpenAI API キーが指定されていません',
  EMPTY_INPUT: '判定する入力が空です',
  REFUSAL: 'LLM が判定を拒否しました（refusal）',
  UNEXPECTED_ANSWER: 'Decisions API の応答が predicate の形ではありません',
} as const;

export interface OpenAIDecisionClientOptions {
  apiKey?: string;
  model?: string;
  client?: OpenAI;
}

/**
 * OpenAI Decisions API (`decisions.create`) を {@link IDecisionClient} 形にラップする実装。
 *
 * 再試行はしない。今の用途 (知識ゲートの並走) は応答を待たない計測であり、再試行すると
 * 待ち時間の計測に再試行の分が混ざるため。
 */
export class OpenAIDecisionClient implements IDecisionClient {
  private readonly client: OpenAI;
  private readonly model: string;

  constructor(options: OpenAIDecisionClientOptions = {}) {
    if (options.client) {
      this.client = options.client;
    } else {
      if (!options.apiKey) {
        throw new Error(OPENAI_DECISION_ERROR_MESSAGES.EMPTY_API_KEY);
      }
      this.client = new OpenAI({ apiKey: options.apiKey, maxRetries: 0 });
    }
    this.model = options.model ?? OPENAI_DECISION_MODEL;
  }

  public async decidePredicate(input: string, instructions: string): Promise<PredicateDecision> {
    if (input.trim().length === 0) {
      throw new Error(OPENAI_DECISION_ERROR_MESSAGES.EMPTY_INPUT);
    }

    let outcome: LLMUsageOutcome = 'failed';
    let usage: unknown;
    try {
      const decision = await this.client.decisions.create({
        model: this.model,
        input,
        questions: [{ type: 'predicate', instructions }],
      });
      usage = decision.usage;
      outcome = 'completed';

      const answer = decision.answers[0];
      if (answer?.type === 'refusal') {
        throw new Error(OPENAI_DECISION_ERROR_MESSAGES.REFUSAL);
      }
      if (answer?.type !== 'predicate') {
        throw new Error(OPENAI_DECISION_ERROR_MESSAGES.UNEXPECTED_ANSWER);
      }
      return { probability: answer.probability, model: decision.model };
    } finally {
      logLLMUsage({
        service: LLM_USAGE_SERVICE,
        purpose: DECISION_USAGE_PURPOSE,
        model: this.model,
        outcome,
        ...extractOpenAIResponsesUsage(usage),
      });
    }
  }
}
