/**
 * LLM クライアント抽象化レイヤー（Phase 2b / Issue #3248）。
 *
 * 利用側は通常 {@link createLLMClient} を呼ぶだけで OpenAI クライアントが返る。
 * 個別 Provider 実装を直接使いたい場合（テスト・特殊な設定）は {@link OpenAIClient} を
 * export しているのでそちらを利用する。
 *
 * Phase 2b 時点では OpenAI のみ実装。Anthropic 等の追加は必要になった時点で
 * `openai-client.ts` と同じパターンで実装を増やし、Factory にも分岐を足す。
 */

export type {
  ChatMessage,
  ChatOptions,
  ChatPurpose,
  IDecisionClient,
  IEmbeddingClient,
  ILLMClient,
  PredicateDecision,
  PurposeModelMap,
} from './types.js';

export {
  OpenAIClient,
  OPENAI_DEFAULT_MODELS,
  OPENAI_DEFAULT_REASONING_EFFORT,
  OPENAI_ERROR_MESSAGES,
  type OpenAIClientOptions,
} from './openai-client.js';

export {
  OpenAIEmbeddingClient,
  OPENAI_EMBEDDING_MODEL,
  OPENAI_EMBEDDING_ERROR_MESSAGES,
  type OpenAIEmbeddingClientOptions,
} from './openai-client.js';

export {
  OpenAIDecisionClient,
  OPENAI_DECISION_MODEL,
  OPENAI_DECISION_ERROR_MESSAGES,
  type OpenAIDecisionClientOptions,
} from './openai-decision-client.js';

export {
  createLLMClient,
  createEmbeddingClient,
  createDecisionClient,
  FACTORY_ERROR_MESSAGES,
  type CreateLLMClientOptions,
  type CreateEmbeddingClientOptions,
  type CreateDecisionClientOptions,
  type ProviderSecretConfig,
} from './factory.js';

export { LLM_MODELS, LLM_REASONING_EFFORT } from './models.js';
