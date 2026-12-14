/**
 * GET /api/push/pending — 未消化通知をキャラクターごとに集約して返す。
 *
 * 自前起動時に「他キャラクターからの未消化通知」を提示するために使用する。
 * 各キャラクターの最新未消化通知（1 件）を返す。
 *
 * キャラごとの最新未消化をページングで集約するため、消化済み通知が多い場合でも
 * 未消化通知を取りこぼさない。
 *
 * レスポンス例:
 *   [{ characterId: 'ageha', notifId: 'n1', body: 'アゲハより' }]
 *
 * 未消化通知がない場合は空配列を返す。
 */
import { NextResponse } from 'next/server';
import { withAuth } from '@nagiyu/nextjs';
import { getAllCharacterIds, createNotificationEventRepository } from '@nagiyu/livetalk-core';
import { getSession } from '@/lib/server/session';
import { canUseCharacter } from '@/lib/characters/client-profiles';
import { withApiErrorReporting } from '@/lib/server/api-error-reporting';

/**
 * 未消化通知の集約結果の型。
 */
export interface PendingNotification {
  /** 通知元キャラクター ID */
  characterId: string;
  /** 通知 ID */
  notifId: string;
  /** 通知本文 */
  body: string;
}

export const GET = withApiErrorReporting(
  'Web API: 未消化通知取得エラー',
  withAuth(getSession, null, async (session) => {
    const userId = session.user.id;
    const repo = createNotificationEventRepository();
    // 管理者だけのキャラの通知は、ロールを失った利用者にも返さない
    const characterIds = getAllCharacterIds().filter((id) =>
      canUseCharacter(session.user.roles, id)
    );

    const events = await repo.listLatestUnconsumedByCharacter(userId, characterIds);

    const result: PendingNotification[] = events.map((e) => ({
      characterId: e.characterId,
      notifId: e.notifId,
      body: e.body,
    }));

    return NextResponse.json(result, { status: 200 });
  })
);
