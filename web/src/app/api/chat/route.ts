import { NextResponse } from 'next/server';
import { readJsonObjectBody, withAuth } from '@nagiyu/nextjs';
import { DEFAULT_CHARACTER_ID, runChatUseCase } from '@nagiyu/livetalk-core';
import { getCharacterDefinition, hasCharacterFor } from '@/lib/characters/registry';
import { getSession } from '@/lib/server/session';
import { errorReporter, withApiErrorReporting } from '@/lib/server/api-error-reporting';
import { buildChatDependencies } from '@/lib/server/chat-dependencies';
import { getVoiceClient } from '@/lib/server/voice';
import { CHAT_ERROR_MESSAGES, CHAT_MAX_TEXT_LENGTH } from './constants';
import { acquireChatGuard, rejectIfNotConsented } from './guard';

interface ChatRequest {
  text: string;
  /**
   * 通知起点の会話の場合、元となった KnowledgeID（任意）。
   * リブトーク知識・記憶再設計 P5 で旧 Knowledge 経路のサーバ処理は撤去済み。
   * フロントが送っても無視する（後方互換のためフィールド自体は許容する）。
   */
  knowledgeId?: string;
  /** キャラクター ID（省略時は DEFAULT_CHARACTER_ID を使用） */
  characterId?: string;
}

function isChatRequest(
  body: Record<string, unknown>
): body is Record<string, unknown> & ChatRequest {
  return (
    typeof body.text === 'string' &&
    (body.knowledgeId === undefined || typeof body.knowledgeId === 'string') &&
    (body.characterId === undefined || typeof body.characterId === 'string')
  );
}

/**
 * POST /api/chat
 *
 * ユーザー発話を受け取り、LLM 応答を NDJSON ストリームで返す（Phase 2c / Issue #3249）。
 *
 * ガード適用順:
 * 1. バリデーション
 * 2. 同意の確認 (無効なら HTTP 403 CONSENT_REQUIRED、取得失敗は通さず 500)
 * 3. in-flight ロック取得 (取得失敗時は HTTP 429、DB 障害時はフェイルオープンで通す)
 * 4. レートリミットチェック (超過時は HTTP 429、DB 障害時はフェイルオープンで通す)
 * 5. ストリーム開始
 * 6. finally でロック解放 (取得できた場合のみ)
 *
 * サーバ側タイムアウトは上流クライアントのタイムアウトに委譲する設計
 * （route 層に決定論的な上限は持たない）。
 * 上流タイムアウトによるエラーも catch で INTERNAL_ERROR として emit される。
 *
 * レスポンス形式（1 行 1 JSON）:
 *   {"type":"text","delta":"こん"}
 *   {"type":"text","delta":"にちは。"}
 *   {"type":"sentence","index":0,"text":"こんにちは。","audio":"<base64 WAV>"}
 *   {"type":"done"}
 *
 * - text events: LLM ストリーミング中に逐次 emit
 * - sentence events: 文単位で VOICEVOX 合成完了後に emit（LLM 完了後、順番通り）
 * - done: ストリーム終了
 * - VOICEVOX エラー時は当該 sentence event をスキップ（テキストは既に表示済み）
 * - ストリーム開始後のエラーは error event で通知
 */
export const POST = withApiErrorReporting(
  'Web API: チャットエラー',
  withAuth(getSession, null, async (session, request: Request) => {
    const bodyResult = await readJsonObjectBody(request);
    if (!bodyResult.ok || !isChatRequest(bodyResult.body)) {
      return NextResponse.json(
        { error: 'INVALID_REQUEST', message: CHAT_ERROR_MESSAGES.INVALID_REQUEST },
        { status: 400 }
      );
    }

    const body = bodyResult.body;

    const text = body.text.trim();
    const characterId = body.characterId ?? DEFAULT_CHARACTER_ID;

    if (!hasCharacterFor(session.user.roles, characterId)) {
      return NextResponse.json(
        { error: 'INVALID_REQUEST', message: CHAT_ERROR_MESSAGES.INVALID_REQUEST },
        { status: 400 }
      );
    }

    if (!text) {
      return NextResponse.json(
        { error: 'EMPTY_TEXT', message: CHAT_ERROR_MESSAGES.EMPTY_TEXT },
        { status: 400 }
      );
    }
    if (text.length > CHAT_MAX_TEXT_LENGTH) {
      return NextResponse.json(
        { error: 'TEXT_TOO_LONG', message: CHAT_ERROR_MESSAGES.TEXT_TOO_LONG },
        { status: 400 }
      );
    }

    const userId = session.user.id;

    // 同意 → ロック → レートリミットの順 (理由は guard.ts)
    const notConsented = await rejectIfNotConsented(userId);
    if (notConsented) return notConsented;

    const guard = await acquireChatGuard(userId, 'POST /api/chat');
    if ('response' in guard) return guard.response;

    const encoder = new TextEncoder();

    const stream = new ReadableStream({
      async start(controller) {
        const write = (event: object) => {
          controller.enqueue(encoder.encode(JSON.stringify(event) + '\n'));
        };

        try {
          const eventGenerator = runChatUseCase({
            userId,
            characterId,
            userText: text,
            character: getCharacterDefinition(characterId),
            voiceClient: getVoiceClient(),
            ...buildChatDependencies(),
          });

          for await (const event of eventGenerator) {
            write(event);
          }
        } catch (err) {
          console.error('[POST /api/chat] ストリーミング中にエラーが発生しました', err);
          await errorReporter.report('Web API: チャットのストリーミングエラー', err);
          write({ type: 'error', message: CHAT_ERROR_MESSAGES.INTERNAL_ERROR });
        } finally {
          await guard.release();
          controller.close();
        }
      },
    });

    return new NextResponse(stream, {
      status: 200,
      headers: {
        'Content-Type': 'application/x-ndjson',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  })
);
