import OpenAI from 'openai';
import { zodTextFormat } from 'openai/helpers/zod';
import type { ReasoningEffort } from 'openai/resources/shared';
import { z } from 'zod';
import {
  extractOpenAIResponsesUsage,
  logLLMUsage,
  resolveOpenAIResponsesOutcome,
} from '@nagiyu/common';
import type { CharacterDefinition } from '../characters/types.js';
import type { IResearchClient, ResearchResult } from './types.js';
import { LLMTimeoutError, withLLMRetry, withLLMTimeout } from '../lib/llm-retry.js';
import { LLM_MODELS, LLM_REASONING_EFFORT } from '../llm-client/models.js';
import { buildResearchPrompt } from './research.prompt.js';
import { countWebSearchCalls, logWebSearchUsage } from './web-search-usage.js';

const RESEARCH_MODEL = LLM_MODELS.research;
/**
 * リサーチ用の既定 reasoning.effort。値は {@link LLM_REASONING_EFFORT.research} から導出する。
 *
 * @see Issue #3780 "reasoning.effort の用途別チューニング"（Step 2: 実測にもとづく effort 設定）
 */
const RESEARCH_REASONING_EFFORT: ReasoningEffort = LLM_REASONING_EFFORT.research;
const REQUEST_TIMEOUT_MS = 120_000;
/**
 * 1 回のリクエストの出力 (推論を含む) の上限。ふつうのリサーチの出力の数倍を見込み、
 * 生成が長引いたときに 1 回で課金される量を抑える。上限で止まった応答は
 * `incomplete` として使用量をログに残し、不正な応答として扱う (再試行しない)。
 */
const RESEARCH_MAX_OUTPUT_TOKENS = 16_000;
const LLM_USAGE_SERVICE = 'livetalk';
const LLM_USAGE_PURPOSE = 'research';

export const RESEARCH_ERROR_MESSAGES = {
  EMPTY_API_KEY: 'OpenAI API キーが指定されていません',
  INVALID_RESPONSE: 'Web リサーチの応答が不正です',
  TIMEOUT: 'OpenAI Web リサーチ API がタイムアウトしました',
} as const;

const researchResultSchema = z.object({
  topic: z.string(),
  summary: z.string(),
  sourceUrls: z.array(z.string()),
  rawComment: z.string(),
});

export interface OpenAIResearchClientOptions {
  apiKey?: string;
  client?: OpenAI;
  model?: string;
  /** reasoning.effort の上書き。指定が無ければ {@link RESEARCH_REASONING_EFFORT} を使用 */
  effort?: ReasoningEffort;
}

export class OpenAIResearchClient implements IResearchClient {
  private readonly client: OpenAI;
  private readonly model: string;
  private readonly effort: ReasoningEffort;

  constructor(options: OpenAIResearchClientOptions = {}) {
    if (options.client) {
      this.client = options.client;
    } else {
      if (!options.apiKey) {
        throw new Error(RESEARCH_ERROR_MESSAGES.EMPTY_API_KEY);
      }
      this.client = new OpenAI({ apiKey: options.apiKey, maxRetries: 0 });
    }
    this.model = options.model ?? RESEARCH_MODEL;
    this.effort = options.effort ?? RESEARCH_REASONING_EFFORT;
  }

  public async research(query: string, character: CharacterDefinition): Promise<ResearchResult> {
    const response = await withLLMRetry(() => this.requestOnce(query, character));

    const outcome = resolveOpenAIResponsesOutcome(response.status);
    logLLMUsage({
      service: LLM_USAGE_SERVICE,
      purpose: LLM_USAGE_PURPOSE,
      model: this.model,
      reasoningEffort: this.effort ?? undefined,
      outcome,
      ...extractOpenAIResponsesUsage(response.usage),
    });

    // 応答が不正でも検索は課金済みのため、throw より前に数えて記録する。
    const webSearchCalls = countWebSearchCalls(response.output);
    logWebSearchUsage({
      service: LLM_USAGE_SERVICE,
      purpose: LLM_USAGE_PURPOSE,
      model: this.model,
      reasoningEffort: this.effort ?? undefined,
      outcome,
      counts: webSearchCalls,
    });

    if (!response.output_parsed) {
      throw new Error(RESEARCH_ERROR_MESSAGES.INVALID_RESPONSE);
    }

    return { ...response.output_parsed, webSearchCalls };
  }

  /**
   * リサーチのリクエストを 1 回送る。タイムアウトしたらリクエストを取り消す。
   *
   * 取り消したリクエストは応答が無く、使用量が分からないため、
   * 呼び出したことだけを `aborted` としてログに残す。
   */
  private async requestOnce(query: string, character: CharacterDefinition) {
    try {
      return await withLLMTimeout(
        (signal) =>
          this.client.responses.parse(
            {
              model: this.model,
              stream: false,
              reasoning: { effort: this.effort },
              max_output_tokens: RESEARCH_MAX_OUTPUT_TOKENS,
              tools: [{ type: 'web_search' }],
              tool_choice: 'required',
              text: { format: zodTextFormat(researchResultSchema, 'livetalk_research') },
              input: [
                {
                  role: 'user',
                  content: [
                    {
                      type: 'input_text',
                      // リサーチは呼んだ時に実行されるため、今日は呼び出し時点の日付を渡す
                      text: buildResearchPrompt(query, character, new Date()),
                    },
                  ],
                },
              ],
            },
            { signal }
          ),
        REQUEST_TIMEOUT_MS,
        RESEARCH_ERROR_MESSAGES.TIMEOUT
      );
    } catch (error) {
      if (error instanceof LLMTimeoutError) {
        logLLMUsage({
          service: LLM_USAGE_SERVICE,
          purpose: LLM_USAGE_PURPOSE,
          model: this.model,
          reasoningEffort: this.effort ?? undefined,
          outcome: 'aborted',
          ...extractOpenAIResponsesUsage(undefined),
        });
      }
      throw error;
    }
  }
}
