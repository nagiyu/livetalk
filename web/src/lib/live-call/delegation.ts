import type { SafetyResource } from '@nagiyu/livetalk-core';
import {
  LIVE_CALL_API_PATHS,
  LIVE_CALL_FALLBACK_COMMENTARY,
  LIVE_CALL_MAX_DELEGATE_TEXT_LENGTH,
  LIVE_CALL_SAFETY_INSTRUCTIONS,
} from './constants';
import {
  buildCommentaryEvent,
  buildInstructionsEvent,
  splitForCommentary,
  type LiveClientEvent,
} from './events';
import type { CallMetrics } from './metrics';
import type { TranscriptBuffer } from './transcript';

/** `POST /api/live/delegate` の成功の本文のうち、画面が使う部分 */
interface DelegateResponse {
  text: string;
  safety?: { resources: SafetyResource[] };
}

export interface DelegationContext {
  fetch: typeof fetch;
  /** データチャネルへ送る。送れなかったら例外を投げる */
  send: (event: LiveClientEvent) => void;
  generateId: () => string;
  now: () => number;
  metrics: CallMetrics;
  transcript: TranscriptBuffer;
  sessionId: string;
  characterId: string;
  /** セーフティが発動した。相談先を出す */
  onSafety: (resources: SafetyResource[]) => void;
}

const isDelegateResponse = (value: unknown): value is DelegateResponse =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as { text?: unknown }).text === 'string';

/** 頭脳の応答の本文を取り出す。形が合わなければ null */
async function requestBrain(
  context: DelegationContext,
  delegationId: string,
  text: string
): Promise<DelegateResponse | null> {
  try {
    const response = await context.fetch(LIVE_CALL_API_PATHS.DELEGATE, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        characterId: context.characterId,
        text,
        sessionId: context.sessionId,
        delegationId,
      }),
    });
    if (!response.ok) return null;
    const body: unknown = await response.json();
    return isDelegateResponse(body) ? body : null;
  } catch {
    return null;
  }
}

/** 文を 500 トークン以内に分けて、commentary として順に送る */
function sendCommentary(context: DelegationContext, delegationId: string, text: string): void {
  for (const chunk of splitForCommentary(text)) {
    context.send(buildCommentaryEvent(context.generateId(), delegationId, chunk));
  }
}

/**
 * delegation を 1 件さばく。
 *
 * 1. 溜めた利用者の発話を取り出す (取り出すと溜めは空になる)。空なら頭脳に頼まず、定型の commentary で返す
 * 2. 頭脳 (`/api/live/delegate`) に頼む
 * 3. 応答を commentary で返す。セーフティが発動していれば、先に `session.instructions.append` を送り、
 *    相談先をダイアログで出す。失敗は定型の commentary で返し、通話は続ける
 *
 * 頼み始めてから commentary を送るまでの時間を、計測に残す。
 */
export async function handleDelegation(
  context: DelegationContext,
  delegationId: string
): Promise<void> {
  const { metrics } = context;
  metrics.startDelegation(delegationId, context.now());

  // 長すぎるときは、サーバーが断る上限に収まるよう、直近の発話を残す
  const text = context.transcript.takePendingUserText().slice(-LIVE_CALL_MAX_DELEGATE_TEXT_LENGTH);

  try {
    if (text === '') {
      sendCommentary(context, delegationId, LIVE_CALL_FALLBACK_COMMENTARY.EMPTY_INPUT);
      return;
    }

    const brain = await requestBrain(context, delegationId, text);
    if (!brain || (brain.text.trim() === '' && !brain.safety)) {
      sendCommentary(context, delegationId, LIVE_CALL_FALLBACK_COMMENTARY.FAILURE);
      return;
    }

    if (brain.safety) {
      context.send(
        buildInstructionsEvent(context.generateId(), delegationId, LIVE_CALL_SAFETY_INSTRUCTIONS)
      );
      context.onSafety(brain.safety.resources ?? []);
    }
    sendCommentary(context, delegationId, brain.text);
  } catch {
    // データチャネルが閉じているなど。通話の側が終わっているので、返す先がない
  } finally {
    metrics.finishDelegation(delegationId, context.now());
  }
}
