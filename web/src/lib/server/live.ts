import { createLiveSessionClient } from '@nagiyu/livetalk-core';
import type { ILiveSessionClient } from '@nagiyu/livetalk-core';

/**
 * GPT-Live のセッション作成クライアントのシングルトン。
 * OPENAI_API_KEY は ECS タスク起動時に Secrets Manager から注入される。
 */
let cachedClient: ILiveSessionClient | null = null;

export function getLiveSessionClient(): ILiveSessionClient {
  if (!cachedClient) {
    cachedClient = createLiveSessionClient();
  }
  return cachedClient;
}

export function setLiveSessionClientForTesting(client: ILiveSessionClient | null): void {
  cachedClient = client;
}
