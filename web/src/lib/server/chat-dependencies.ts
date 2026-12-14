import {
  createCharacterStateRepository,
  createConsolidationCursorRepository,
  createFreshnessCheckRequestRepository,
  createLifecycleRepository,
  createMessageRepository,
  createNoteRepository,
  createSafetyEventRepository,
  createStudyTopicRepository,
  type ChatUseCaseParams,
} from '@nagiyu/livetalk-core';
import { getDecisionClient, getLLMClient } from './llm';
import { getModerationClient } from './safety';
import { getTopicRetriever } from './topic-retriever';

/**
 * runChatUseCase に渡す、呼び出しごとに変わらない依存 (リポジトリと各クライアント) を組み立てる。
 * 音声合成のクライアントは含めない。チャットは音声を足し、通話の頭脳は足さない。
 */
export function buildChatDependencies(): Omit<
  ChatUseCaseParams,
  'userId' | 'characterId' | 'userText' | 'character' | 'voiceClient'
> {
  return {
    llmClient: getLLMClient(),
    messageRepository: createMessageRepository(),
    safetyEventRepository: createSafetyEventRepository(),
    moderationClient: getModerationClient(),
    topicRetriever: getTopicRetriever(),
    characterStateRepository: createCharacterStateRepository(),
    lifecycleRepository: createLifecycleRepository(),
    studyTopicRepository: createStudyTopicRepository(),
    freshnessCheckRequestRepository: createFreshnessCheckRequestRepository(),
    noteRepository: createNoteRepository(),
    consolidationCursorRepository: createConsolidationCursorRepository(),
    decisionClient: getDecisionClient(),
  };
}
