import { NextResponse } from 'next/server';
import {
  CHAT_LOCK_TTL_MS,
  CHAT_RATE_LIMIT_PER_HOUR,
  CHAT_RATE_LIMIT_PER_MINUTE,
  defaultUlidFactory,
  createChatGuardRepository,
} from '@nagiyu/livetalk-core';
import { getConsentStatus } from '@/lib/server/consent';
import { errorReporter } from '@/lib/server/api-error-reporting';
import { CHAT_ERROR_MESSAGES } from './constants';

/**
 * 同意が有効かを確かめ、無効なら 403 CONSENT_REQUIRED の応答を返す。有効なら null。
 *
 * 画面のダイアログだけでは API の直接呼び出しを止められないため、サーバーでも確かめる。
 * ロック・レートの枠を同意のない呼び出しに使わせないよう、それらより前に呼ぶ。
 * 規約上のゲートなので、ロックやレートリミットと違い障害時に通さない。
 * 取得に失敗したら例外のまま伝播させ、withApiErrorReporting で 500 にする。
 */
export async function rejectIfNotConsented(userId: string): Promise<NextResponse | null> {
  const { consented } = await getConsentStatus(userId);
  if (consented) return null;
  return NextResponse.json(
    { error: 'CONSENT_REQUIRED', message: CHAT_ERROR_MESSAGES.CONSENT_REQUIRED },
    { status: 403 }
  );
}

/** ガードを通ったとき。release は取得したロックを解放する (取得していなければ何もしない) */
export interface ChatGuardPass {
  release: () => Promise<void>;
}

/** ガードに断られたとき。そのまま返す 429 の応答 */
export interface ChatGuardRejection {
  response: NextResponse;
}

/**
 * 同じ利用者の同時の呼び出しを 1 本に絞るロックと、1 分・1 時間のレートリミットを通す。
 * 会話の頭脳を呼ぶ API (チャット・通話の頭脳) が共通で使う。
 *
 * 順序:
 * 1. in-flight ロック取得 (取得失敗時は 429、DB 障害時はフェイルオープンで通す)
 * 2. レートリミット (超過時はロックを解放して 429、DB 障害時はフェイルオープンで通す)
 *
 * ロックを先にするのは、並行リクエスト (ロック競合で 429 拒否) がレートの枠を消費しないため。
 *
 * @param logLabel 警告ログの先頭に付ける呼び出し元の名前 (例: `POST /api/chat`)
 */
export async function acquireChatGuard(
  userId: string,
  logLabel: string
): Promise<ChatGuardPass | ChatGuardRejection> {
  const chatGuardRepository = createChatGuardRepository();
  const nowMs = Date.now();

  // ---- ガード 1: in-flight ロック取得 ----
  // DynamoDB 障害時はフェイルオープン（ロック無しで続行）し、警告ログを残す。
  const ownerToken = defaultUlidFactory(nowMs);
  let lockAcquired = false;

  let lockResult;
  try {
    lockResult = await chatGuardRepository.acquireLock(userId, ownerToken, CHAT_LOCK_TTL_MS, nowMs);
  } catch (lockErr) {
    console.warn(
      `[${logLabel}] ロック取得に失敗したためバイパスしました。障害時フェイルオープン。`,
      lockErr
    );
    await errorReporter.report('Web API: チャットのロック取得エラー (バイパス)', lockErr);
    lockResult = null;
  }

  if (lockResult !== null) {
    if (!lockResult.acquired) {
      return {
        response: NextResponse.json(
          { error: 'CONCURRENT_REQUEST', message: CHAT_ERROR_MESSAGES.CONCURRENT_REQUEST },
          { status: 429 }
        ),
      };
    }
    lockAcquired = true;
  }

  const release = async (): Promise<void> => {
    // lockAcquired が true のときだけ解放する（DB 障害でバイパスした場合は呼ばない）
    if (!lockAcquired) return;
    try {
      await chatGuardRepository.releaseLock(userId, ownerToken);
    } catch (releaseErr) {
      // ロック解放失敗は警告のみ（フェイルオープン方針に合わせて握りつぶす）
      console.warn(`[${logLabel}] ロック解放に失敗しました。`, releaseErr);
      await errorReporter.report('Web API: チャットのロック解放エラー', releaseErr);
    }
  };

  // ---- ガード 2: レートリミット ----
  // 1 分 → 1 時間の順に上限付きで数え、どちらかが断れば 429 を返す。
  // 断られた申し込みはどちらの窓も消費しない (上限の判定はリポジトリが条件付き更新で行う)。
  let rateResult;
  try {
    rateResult = await chatGuardRepository.tryConsumeRateLimit(userId, nowMs, {
      perMinute: CHAT_RATE_LIMIT_PER_MINUTE,
      perHour: CHAT_RATE_LIMIT_PER_HOUR,
    });
  } catch (rateErr) {
    console.warn(
      `[${logLabel}] レートリミットのチェックに失敗したためバイパスしました。障害時フェイルオープン。`,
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
        console.warn(`[${logLabel}] レート超過時のロック解放に失敗しました。`, releaseErr);
        await errorReporter.report(
          'Web API: チャットのロック解放エラー (レート超過時)',
          releaseErr
        );
      }
    }
    return {
      response: NextResponse.json(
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
      ),
    };
  }

  return { release };
}
