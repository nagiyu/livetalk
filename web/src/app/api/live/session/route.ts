import { NextResponse } from 'next/server';
import { readJsonObjectBody, withAuth } from '@nagiyu/nextjs';
import { logger } from '@nagiyu/common';
import { buildLiveCallInstructions, buildSafetyIdentifier } from '@nagiyu/livetalk-core';
import { getLiveCallCharacter } from '@/lib/characters/registry';
import { getSession } from '@/lib/server/session';
import { getLiveSessionClient } from '@/lib/server/live';
import { errorReporter, withApiErrorReporting } from '@/lib/server/api-error-reporting';
import { rejectIfNotConsented } from '../../chat/guard';
import { LIVE_ERROR_MESSAGES, LIVE_FAILURE_BODY } from '../constants';

/**
 * POST /api/live/session
 *
 * ブラウザの SDP offer を、サーバーのプロジェクトの API キーで GPT-Live へ中継し、
 * 通話のセッションを作る。応答は SDP answer。ブラウザに一時的な認証情報は渡さない。
 * 音声はブラウザと OpenAI のあいだを WebRTC で直接流れ、このサーバーは通らない。
 */
export const POST = withApiErrorReporting(
  'Web API: 通話セッションの作成エラー',
  withAuth(getSession, 'livetalk:admin', async (session, request: Request) => {
    const bodyResult = await readJsonObjectBody(request);
    if (
      !bodyResult.ok ||
      typeof bodyResult.body.sdp !== 'string' ||
      bodyResult.body.sdp.trim() === '' ||
      typeof bodyResult.body.characterId !== 'string'
    ) {
      return NextResponse.json(
        { error: 'INVALID_REQUEST', message: LIVE_ERROR_MESSAGES.INVALID_REQUEST },
        { status: 400 }
      );
    }

    const { sdp, characterId } = bodyResult.body;
    const character = getLiveCallCharacter(session.user.roles, characterId);
    if (!character) {
      return NextResponse.json(
        { error: 'INVALID_REQUEST', message: LIVE_ERROR_MESSAGES.INVALID_REQUEST },
        { status: 400 }
      );
    }

    const userId = session.user.id;
    const notConsented = await rejectIfNotConsented(userId);
    if (notConsented) return notConsented;

    let created;
    try {
      created = await getLiveSessionClient().createSession({
        instructions: buildLiveCallInstructions(character),
        voice: character.liveCall.voice,
        safetyIdentifier: buildSafetyIdentifier(userId),
        sdpOffer: sdp,
      });
    } catch (err) {
      console.error('[POST /api/live/session] GPT-Live のセッション作成に失敗しました', err);
      await errorReporter.report('Web API: GPT-Live のセッション作成エラー', err);
      return NextResponse.json(
        { error: 'UPSTREAM_ERROR', message: LIVE_ERROR_MESSAGES.UPSTREAM_ERROR },
        { status: 502 }
      );
    }

    logger.info('[live-session] 通話のセッションを作成しました', {
      sessionId: created.sessionId,
      userId,
      characterId,
    });

    return NextResponse.json({ sessionId: created.sessionId, sdp: created.sdpAnswer });
  }),
  LIVE_FAILURE_BODY
);
