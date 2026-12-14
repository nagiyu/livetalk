import { logger } from '@nagiyu/common';
import type { IDecisionClient } from '../llm-client/types.js';

/** 並走の結果のログのメッセージ。CloudWatch Logs Insights で拾う検索キーにもなる */
export const KNOWLEDGE_GATE_SHADOW_LOG_MESSAGE = '[knowledge-gate-shadow] 知識ゲートの並走の結果';

/**
 * 知識ゲートの「勉強が要るか」を、Decisions API の predicate として問う文。
 *
 * `classifyTopic` のプロンプトと同じ基準にそろえる。並走で比べるのは方式の違いであり、
 * 基準が違うと、食い違いの原因を方式に帰せなくなるため。
 */
export function buildKnowledgeGatePredicate(characterName: string): string {
  return `ユーザーの発言は、AIコンパニオン「${characterName}」が Web で調べて学ぶべき、未知の外部トピックである。

次の【両方】を満たすときだけ真とする:
1. 公開された外部情報として Web 検索で答えが見つかる（時事・最新ニュース・直近イベント・実在の作品/製品/サービス/人物・専門知識）
2. ${characterName}がまだ知らない可能性が高い

次のときは偽とする:
- ユーザー自身に関すること（好み・経歴・予定・家族や友人・体験・気持ちなど。「私の〜」「俺の〜」「〜って覚えてる?」のような発言は、記憶で答えるべきで Web では調べられない）
- 一般常識（歴史・科学・地理の基本など）
- ${characterName}への質問（性格・好き嫌い）
- 挨拶・雑談・感情表現・相談・依頼`;
}

/** 呼び出しの結果と、かかった時間 */
export interface Timed<T> {
  value: T;
  latencyMs: number;
}

/** 失敗したときは、かかった時間を付けた {@link TimedError} を投げる */
export class TimedError extends Error {
  public readonly latencyMs: number;

  constructor(cause: unknown, latencyMs: number) {
    super(cause instanceof Error ? cause.message : String(cause), { cause });
    this.name = 'TimedError';
    this.latencyMs = latencyMs;
  }
}

/** 呼び出しにかかった時間を測る。成功でも失敗でも時間を返す */
export async function timed<T>(
  fn: () => Promise<T>,
  now: () => number = Date.now
): Promise<Timed<T>> {
  const startedAt = now();
  try {
    const value = await fn();
    return { value, latencyMs: now() - startedAt };
  } catch (err) {
    throw new TimedError(err, now() - startedAt);
  }
}

export interface KnowledgeGateShadowParams {
  /** 今の方式 (`classifyTopic`) の呼び出し。チャットの応答もこれを待つ */
  classification: Promise<Timed<{ needsStudy: boolean }>>;
  userText: string;
  characterName: string;
  decisionClient: IDecisionClient;
  /** ログに付ける識別子。発話の本文はログに入れず、メッセージ ID から引く */
  context: { userId: string; characterId: string; messageId: string };
  now?: () => number;
}

/**
 * 知識ゲートの判定を、今の方式と Decisions API とで並走させ、両方の結果をログに出す。
 *
 * Decisions の呼び出しは、今の方式の呼び出しと同時に始める (待ち時間を同じ条件で比べるため)。
 * 戻り値の Promise は、チャットの応答では待たない。例外は投げない。
 */
export async function runKnowledgeGateShadow(params: KnowledgeGateShadowParams): Promise<void> {
  const { classification, userText, characterName, decisionClient, context, now } = params;
  try {
    const decision = timed(
      () => decisionClient.decidePredicate(userText, buildKnowledgeGatePredicate(characterName)),
      now
    );
    const [classified, decided] = await Promise.allSettled([classification, decision]);

    logger.info(KNOWLEDGE_GATE_SHADOW_LOG_MESSAGE, {
      ...context,
      ...(classified.status === 'fulfilled'
        ? {
            classifyNeedsStudy: classified.value.value.needsStudy,
            classifyLatencyMs: classified.value.latencyMs,
          }
        : toErrorFields('classify', classified.reason)),
      ...(decided.status === 'fulfilled'
        ? {
            decisionProbability: decided.value.value.probability,
            decisionModel: decided.value.value.model,
            decisionLatencyMs: decided.value.latencyMs,
          }
        : toErrorFields('decision', decided.reason)),
    });
  } catch (err) {
    logger.warn('[knowledge-gate-shadow] 並走の結果の記録に失敗しました', { err });
  }
}

function toErrorFields(
  prefix: 'classify' | 'decision',
  reason: unknown
): Record<string, string | number | undefined> {
  const latencyMs = reason instanceof TimedError ? reason.latencyMs : undefined;
  const message = reason instanceof Error ? reason.message : String(reason);
  return { [`${prefix}Error`]: message, [`${prefix}LatencyMs`]: latencyMs };
}
