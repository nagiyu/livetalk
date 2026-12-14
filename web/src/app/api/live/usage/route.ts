import { NextResponse } from 'next/server';
import { readJsonObjectBody, withAuth } from '@nagiyu/nextjs';
import { logger } from '@nagiyu/common';
import { estimateLiveCallCostUsd } from '@nagiyu/livetalk-core';
import { getLiveCallCharacter } from '@/lib/characters/registry';
import { getSession } from '@/lib/server/session';
import { withApiErrorReporting } from '@/lib/server/api-error-reporting';
import { LIVE_ERROR_MESSAGES, LIVE_FAILURE_BODY, LIVE_USAGE_MAX_LATENCIES } from '../constants';

const isNonEmptyString = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() !== '';

const isNonNegativeNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

/**
 * POST /api/live/usage
 *
 * 通話の終わりに、画面が数えた計測をログへ残す。PoC のため保存はせず、
 * 構造化ログ `[live-usage]` を集計の元にする。
 */
export const POST = withApiErrorReporting(
  'Web API: 通話の計測エラー',
  withAuth(getSession, 'livetalk:admin', async (session, request: Request) => {
    const bodyResult = await readJsonObjectBody(request);
    const invalid = () =>
      NextResponse.json(
        { error: 'INVALID_REQUEST', message: LIVE_ERROR_MESSAGES.INVALID_REQUEST },
        { status: 400 }
      );
    if (!bodyResult.ok) return invalid();

    const {
      sessionId,
      characterId,
      usageSeconds,
      activeMs,
      standbyMs,
      startedAt,
      endedAt,
      delegationCount,
      delegationLatenciesMs,
    } = bodyResult.body;

    if (
      !isNonEmptyString(sessionId) ||
      !isNonEmptyString(characterId) ||
      !isNonNegativeNumber(usageSeconds) ||
      !isNonNegativeNumber(activeMs) ||
      !isNonNegativeNumber(standbyMs) ||
      !isNonNegativeNumber(startedAt) ||
      !isNonNegativeNumber(endedAt) ||
      endedAt < startedAt ||
      !isNonNegativeNumber(delegationCount) ||
      !Number.isInteger(delegationCount) ||
      !Array.isArray(delegationLatenciesMs) ||
      delegationLatenciesMs.length > LIVE_USAGE_MAX_LATENCIES ||
      !delegationLatenciesMs.every(isNonNegativeNumber)
    ) {
      return invalid();
    }
    if (!getLiveCallCharacter(session.user.roles, characterId)) return invalid();

    const cost = estimateLiveCallCostUsd(activeMs, standbyMs);
    const latencies = delegationLatenciesMs as number[];

    logger.info('[live-usage] 通話の計測', {
      sessionId,
      userId: session.user.id,
      characterId,
      usageSeconds,
      activeMs,
      standbyMs,
      startedAt,
      endedAt,
      delegationCount,
      delegationLatenciesMs: latencies,
      delegationLatencyMaxMs: latencies.length > 0 ? Math.max(...latencies) : 0,
      estimatedActiveUsd: cost.activeUsd,
      estimatedStandbyUsd: cost.standbyUsd,
      estimatedTotalUsd: cost.totalUsd,
    });

    return NextResponse.json({ recorded: true });
  }),
  LIVE_FAILURE_BODY
);
