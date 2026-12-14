import { NextResponse } from 'next/server';
import { readJsonObjectBody, withAuth } from '@nagiyu/nextjs';
import {
  CHAT_LOCK_TTL_MS,
  CHAT_RATE_LIMIT_PER_HOUR,
  CHAT_RATE_LIMIT_PER_MINUTE,
  DEFAULT_CHARACTER_ID,
  defaultUlidFactory,
  runChatUseCase,
  createCharacterStateRepository,
  createChatGuardRepository,
  createConsolidationCursorRepository,
  createFreshnessCheckRequestRepository,
  createLifecycleRepository,
  createMessageRepository,
  createNoteRepository,
  createSafetyEventRepository,
  createStudyTopicRepository,
} from '@nagiyu/livetalk-core';
import { getCharacterDefinition, hasCharacterFor } from '@/lib/characters/registry';
import { getConsentStatus } from '@/lib/server/consent';
import { getSession } from '@/lib/server/session';
import { errorReporter, withApiErrorReporting } from '@/lib/server/api-error-reporting';
import { getDecisionClient, getLLMClient } from '@/lib/server/llm';
import { getVoiceClient } from '@/lib/server/voice';
import { getModerationClient } from '@/lib/server/safety';
import { getTopicRetriever } from '@/lib/server/topic-retriever';
import { CHAT_ERROR_MESSAGES, CHAT_MAX_TEXT_LENGTH } from './constants';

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

    // ---- 同意の確認 ----
    // 画面のダイアログだけでは API の直接呼び出しを止められないため、サーバーでも確かめる。
    // ロック・レートの枠を同意のない呼び出しに使わせないよう、それらより前に置く。
    // 規約上のゲートなので、ロックやレートリミットと違い障害時に通さない。
    // 取得に失敗したら例外のまま伝播させ、withApiErrorReporting で 500 にする。
    const { consented } = await getConsentStatus(userId);
    if (!consented) {
      return NextResponse.json(
        { error: 'CONSENT_REQUIRED', message: CHAT_ERROR_MESSAGES.CONSENT_REQUIRED },
        { status: 403 }
      );
    }

    const chatGuardRepository = createChatGuardRepository();
    const nowMs = Date.now();

    // ---- ガード 1: in-flight ロック取得 ----
    // 同一ユーザーの並行リクエストを 1 本に制限する。
    // DynamoDB 障害時はフェイルオープン（ロック無しで続行）し、警告ログを残す。
    const ownerToken = defaultUlidFactory(nowMs);
    let lockAcquired = false;

    let lockResult;
    try {
      lockResult = await chatGuardRepository.acquireLock(
        userId,
        ownerToken,
        CHAT_LOCK_TTL_MS,
        nowMs
      );
    } catch (lockErr) {
      // DynamoDB 障害: フェイルオープン（ロック無しで続行する）
      console.warn(
        '[POST /api/chat] ロック取得に失敗したためバイパスしました。障害時フェイルオープン。',
        lockErr
      );
      await errorReporter.report('Web API: チャットのロック取得エラー (バイパス)', lockErr);
      lockResult = null;
    }

    if (lockResult !== null) {
      if (!lockResult.acquired) {
        return NextResponse.json(
          { error: 'CONCURRENT_REQUEST', message: CHAT_ERROR_MESSAGES.CONCURRENT_REQUEST },
          { status: 429 }
        );
      }
      lockAcquired = true;
    }

    // ---- ガード 2: レートリミット ----
    // 1 分 → 1 時間の順に上限付きで数え、どちらかが断れば 429 を返す。
    // 断られた申し込みはどちらの窓も消費しない (上限の判定はリポジトリが条件付き更新で行う)。
    // ロック取得後にチェックすることで、並行リクエスト（ロック競合で 429 拒否）が
    // レートカウンタを消費しないようにする。
    // DynamoDB 障害時はフェイルオープン（レート超過扱いにせず通す）し、警告ログを残す。
    let rateResult;
    try {
      rateResult = await chatGuardRepository.tryConsumeRateLimit(userId, nowMs, {
        perMinute: CHAT_RATE_LIMIT_PER_MINUTE,
        perHour: CHAT_RATE_LIMIT_PER_HOUR,
      });
    } catch (rateErr) {
      // DynamoDB 障害: フェイルオープン（レートリミットをバイパスして通す）
      console.warn(
        '[POST /api/chat] レートリミットのチェックに失敗したためバイパスしました。障害時フェイルオープン。',
        rateErr
      );
      await errorReporter.report('Web API: チャットのレートリミット確認エラー (バイパス)', rateErr);
      rateResult = null;
    }

    if (rateResult !== null && !rateResult.allowed) {
      // レート超過時はロックを解放してから 429 を返す
      if (lockAcquired) {
        try {
          await chatGuardRepository.releaseLock(userId, ownerToken);
        } catch (releaseErr) {
          console.warn('[POST /api/chat] レート超過時のロック解放に失敗しました。', releaseErr);
          await errorReporter.report(
            'Web API: チャットのロック解放エラー (レート超過時)',
            releaseErr
          );
        }
      }
      return NextResponse.json(
        { error: 'RATE_LIMIT_EXCEEDED', message: CHAT_ERROR_MESSAGES.RATE_LIMIT_EXCEEDED },
        {
          status: 429,
          headers: {
            // 1 分窓で断られた場合は次の分までの秒数、1 時間窓で断られた場合は次の時間までの秒数
            'Retry-After':
              rateResult.window === '1m'
                ? String(60 - Math.floor((nowMs % 60_000) / 1000))
                : String(3600 - Math.floor((nowMs % 3_600_000) / 1000)),
          },
        }
      );
    }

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
            llmClient: getLLMClient(),
            voiceClient: getVoiceClient(),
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
          });

          for await (const event of eventGenerator) {
            write(event);
          }
        } catch (err) {
          console.error('[POST /api/chat] ストリーミング中にエラーが発生しました', err);
          await errorReporter.report('Web API: チャットのストリーミングエラー', err);
          write({ type: 'error', message: CHAT_ERROR_MESSAGES.INTERNAL_ERROR });
        } finally {
          // lockAcquired が true のときだけ解放する（DB 障害でバイパスした場合は呼ばない）
          if (lockAcquired) {
            try {
              await chatGuardRepository.releaseLock(userId, ownerToken);
            } catch (releaseErr) {
              // ロック解放失敗は警告のみ（フェイルオープン方針に合わせて握りつぶす）
              console.warn('[POST /api/chat] ロック解放に失敗しました。', releaseErr);
              await errorReporter.report('Web API: チャットのロック解放エラー', releaseErr);
            }
          }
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
