import { createDecisionClient, createLLMClient } from '@nagiyu/livetalk-core';
import type { IDecisionClient, ILLMClient } from '@nagiyu/livetalk-core';

/**
 * LLM クライアントのシングルトン。
 * OPENAI_API_KEY は ECS タスク起動時に Secrets Manager から注入される。
 */
let cachedClient: ILLMClient | null = null;

export function getLLMClient(): ILLMClient {
  if (!cachedClient) {
    cachedClient = createLLMClient();
  }
  return cachedClient;
}

export function setLLMClientForTesting(client: ILLMClient | null): void {
  cachedClient = client;
}

let cachedDecisionClient: IDecisionClient | null = null;

/**
 * 知識ゲートの並走に使う Decisions API のクライアント。
 *
 * インメモリの動作のときと、API キーが無いとき (開発) は、並走しない (`undefined` を返す)。
 * 並走は計測のためのもので、会話の応答には要らないため。
 */
export function getDecisionClient(): IDecisionClient | undefined {
  if (process.env.USE_IN_MEMORY_DB === 'true' || !process.env.OPENAI_API_KEY) {
    return undefined;
  }
  if (!cachedDecisionClient) {
    cachedDecisionClient = createDecisionClient();
  }
  return cachedDecisionClient;
}

export function setDecisionClientForTesting(client: IDecisionClient | null): void {
  cachedDecisionClient = client;
}
