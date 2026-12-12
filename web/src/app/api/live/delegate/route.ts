import { NextResponse } from 'next/server';
import { performance } from 'node:perf_hooks';
import { readJsonObjectBody, withAuth } from '@nagiyu/nextjs';
import { logger } from '@nagiyu/common';
import {
  LIVE_CALL_MAX_DELEGATE_TEXT_LENGTH,
  runChatUseCase,
  type ChatEvent,
} from '@nagiyu/livetalk-core';
import { getLiveCallCharacter } from '@/lib/characters/registry';
import { getSession } from '@/lib/server/session';
import { buildChatDependencies } from '@/lib/server/chat-dependencies';
import { withApiErrorReporting } from '@/lib/server/api-error-reporting';
import { acquireChatGuard, rejectIfNotConsented } from '../../chat/guard';
import { LIVE_ERROR_MESSAGES, LIVE_FAILURE_BODY } from '../constants';

type SafetyEvent = Extract<ChatEvent, { type: 'safety' }>;
type LifecycleEvent = Extract<ChatEvent, { type: 'lifecycle' }>;

interface DelegateResponse {
  text: string;
  safety?: Pick<SafetyEvent, 'trigger' | 'resources' | 'replacementText'>;
  lifecycle?: { state: LifecycleEvent['state'] };
}

const isNonEmptyString = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() !== '';

/**
 * POST /api/live/delegate
 *
 * 通話の頭脳。GPT-Live が頼んだ内容 (利用者の発話の文字起こし) を、チャットと同じ
 * runChatUseCase (想起・知識ゲート・ペルソナ・セーフティ・会話の保存) に通し、
 * 応答の文を JSON 1 つで返す。音声は作らない (声は GPT-Live が出す)。
 */
export const POST = withApiErrorReporting(
  'Web API: 通話の頭脳エラー',
  withAuth(getSession, 'livetalk:admin', async (session, request: Request) => {
    const bodyResult = await readJsonObjectBody(request);
    if (
      !bodyResult.ok ||
      typeof bodyResult.body.text !== 'string' ||
      !isNonEmptyString(bodyResult.body.characterId) ||
      !isNonEmptyString(bodyResult.body.sessionId) ||
      !isNonEmptyString(bodyResult.body.delegationId)
    ) {
      return NextResponse.json(
        { error: 'INVALID_REQUEST', message: LIVE_ERROR_MESSAGES.INVALID_REQUEST },
        { status: 400 }
      );
    }

    const { characterId, sessionId, delegationId } = bodyResult.body;
    const character = getLiveCallCharacter(session.user.roles, characterId);
    if (!character) {
      return NextResponse.json(
        { error: 'INVALID_REQUEST', message: LIVE_ERROR_MESSAGES.INVALID_REQUEST },
        { status: 400 }
      );
    }

    const text = bodyResult.body.text.trim();
    if (!text) {
      return NextResponse.json(
        { error: 'EMPTY_TEXT', message: LIVE_ERROR_MESSAGES.EMPTY_TEXT },
        { status: 400 }
      );
    }
    if (text.length > LIVE_CALL_MAX_DELEGATE_TEXT_LENGTH) {
      return NextResponse.json(
        { error: 'TEXT_TOO_LONG', message: LIVE_ERROR_MESSAGES.TEXT_TOO_LONG },
        { status: 400 }
      );
    }

    const userId = session.user.id;
    const notConsented = await rejectIfNotConsented(userId);
    if (notConsented) return notConsented;

    const guard = await acquireChatGuard(userId, 'POST /api/live/delegate');
    if ('response' in guard) return guard.response;

    try {
      const startedAt = performance.now();
      let responseText = '';
      let safety: DelegateResponse['safety'];
      let lifecycle: DelegateResponse['lifecycle'];

      // voiceClient は渡さない。合成は不要で、渡すと合成の失敗が error として記録される
      for await (const event of runChatUseCase({
        userId,
        characterId,
        userText: text,
        character,
        ...buildChatDependencies(),
      })) {
        if (event.type === 'text') {
          responseText += event.delta;
        } else if (event.type === 'safety') {
          safety = {
            trigger: event.trigger,
            resources: event.resources,
            ...(event.replacementText !== undefined
              ? { replacementText: event.replacementText }
              : {}),
          };
        } else if (event.type === 'lifecycle') {
          lifecycle = { state: event.state };
        }
      }

      // 出力の検査で止められたとき、読み上げるのは元の応答ではなく差し替えの文
      if (safety?.replacementText !== undefined) {
        responseText = safety.replacementText;
      }

      logger.info('[live-delegate] 頭脳の応答を返します', {
        sessionId,
        delegationId,
        userId,
        characterId,
        brainMs: Math.round(performance.now() - startedAt),
        safety: safety !== undefined,
      });

      const body: DelegateResponse = {
        text: responseText,
        ...(safety ? { safety } : {}),
        ...(lifecycle ? { lifecycle } : {}),
      };
      return NextResponse.json(body, { headers: { 'Cache-Control': 'no-store' } });
    } finally {
      await guard.release();
    }
  }),
  LIVE_FAILURE_BODY
);
