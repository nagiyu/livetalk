import { NextResponse } from 'next/server';
import { withAuth } from '@nagiyu/nextjs';
import { DEFAULT_CHARACTER_ID, createTopicRepository } from '@nagiyu/livetalk-core';
import { getSession } from '@/lib/server/session';
import { withApiErrorReporting } from '@/lib/server/api-error-reporting';
import { sortSelfFacts, toSelfFactListItem } from '@/lib/memory/serializer';
import { hasCharacterFor } from '@/lib/characters/registry';
import { MEMORY_ERROR_MESSAGES } from './constants';
import type { SelfFactListItem } from '@/lib/memory/types';

/**
 * GET /api/memory
 *
 * 認証ユーザーの SELF fact（私について覚えていること）を一覧で返す
 * （リブトーク知識再設計 P2 / #3698、Tier memory から Topic 中心モデルへ移行）。
 *
 * Query パラメータ：
 * - `characterId`（任意、未指定なら DEFAULT_CHARACTER_ID）。選択中のキャラクター ID。
 *
 * データ源: `listTopicHeaders`（GSI-TOPIC 経由）で Topic を列挙し、各 Topic の
 * `listSelfFacts` を集約して SELF fact 一覧を構築する（GSI-SELF は追加しない、D1）。
 */
export const GET = withApiErrorReporting(
  'Web API: SELF fact 一覧取得エラー',
  withAuth(getSession, null, async (session, request: Request) => {
    const url = new URL(request.url);
    const characterId = url.searchParams.get('characterId') || DEFAULT_CHARACTER_ID;
    if (!hasCharacterFor(session.user.roles, characterId)) {
      return NextResponse.json(
        { error: 'INVALID_CHARACTER', message: MEMORY_ERROR_MESSAGES.INVALID_CHARACTER },
        { status: 400 }
      );
    }

    const userId = session.user.id;
    const topicRepository = createTopicRepository();

    const topicHeaders = await topicRepository.listTopicHeaders(userId, characterId);

    const perTopicItems = await Promise.all(
      topicHeaders.map(async (topic) => {
        const selfFacts = await topicRepository.listSelfFacts(userId, characterId, topic.topicId);
        return selfFacts.map((fact) => toSelfFactListItem(fact, topic.subject));
      })
    );

    const collected: SelfFactListItem[] = perTopicItems.flat();
    const selfFacts = sortSelfFacts(collected);
    return NextResponse.json({ selfFacts });
  }),
  { error: 'FETCH_FAILED', message: MEMORY_ERROR_MESSAGES.FETCH_FAILED }
);
