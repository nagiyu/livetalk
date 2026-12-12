import { logger, parseJstDateString, toJstDateString, toJstDayStartMs } from '@nagiyu/common';
import type { ILLMClient } from '../llm-client/types.js';
import { EscalationSchema } from '../llm-client/schemas/escalation.schema.js';
import type { TopicEntity } from '../entities/topic.entity.js';
import type { WebFactEntity } from '../entities/web-fact.entity.js';
import { NOTIFY_CRITICAL_EVENT_HORIZON_DAYS } from '../constants.js';

/** 日本時間に夏時間はなく、1 日は固定長で足せる */
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * escalation 判定 1 候補分について LLM に渡す WEB fact を絞り込む件数。
 * ObservedAt 降順で直近この件数のみを判定対象にし、LLM コストを抑える。
 */
const ESCALATION_RECENT_WEB_FACTS_LIMIT = 3;

export interface EscalationResult {
  isCritical: boolean;
  topicId: string | null;
  factId: string | null;
  /** 緊急と判定した予定の日付 (YYYY-MM-DD)。送り済みの照合に使うため、通知の記録へ残す */
  eventDate: string | null;
}

/**
 * 送り済みの重要通知 1 件。同じ話題・同じ予定の再通知を止めるために渡す。
 */
export interface SentCritical {
  topicId: string;
  /** 送ったときの予定の日付。記録に無い旧データは undefined */
  eventDate?: string;
}

/**
 * detectCriticalTopic の入力候補 1 件（Topic ヘッダ + その配下の WEB fact 全件）。
 */
export interface DetectCriticalCandidate {
  topic: TopicEntity;
  webFacts: WebFactEntity[];
}

/**
 * detectCriticalTopic の入力インターフェース（リブトーク知識・記憶再設計 P5）。
 */
export interface DetectCriticalInput {
  /** care 降順などで並べた Topic 候補（WEB fact 込み）。先頭から順に評価する。 */
  candidates: DetectCriticalCandidate[];
  /** この値以上の Topic.care を「高 care」とみなす閾値。 */
  careThreshold: number;
  llmClient: ILLMClient;
  /** 判定基準時刻（today 計算・LLM プロンプトの今日日付注入に使用） */
  now: Date;
  /**
   * 送り済みの重要通知。同じ話題・同じ予定は候補から外す。
   * 予定の日付が違う (延期など) ものは新しい予定として扱う。
   */
  sentCriticals?: SentCritical[];
  /**
   * LLM で取り出した予定の日付を、その日のうちは使い回すために WEB fact へ保存する関数。
   * 失敗しても判定は止めない (次の回で再び LLM を呼ぶだけ)。未指定なら保存せず毎回 LLM を呼ぶ。
   */
  saveJudgment?: (fact: WebFactEntity, judgedOn: string, eventDate: string | null) => Promise<void>;
}

/**
 * LLM に今日の日付を含む厳格なプロンプトで eventDate を抽出させる。
 */
function buildEscalationPrompt(todayStr: string): string {
  return `あなたは通知の緊急度を判定するアシスタントです。
今日の日付: ${todayStr}（JST）

以下のトピック情報から、「新作リリース・期間限定イベント・締切のある緊急情報」に関する具体的な日付（発売日・開催日・締切・終了日）を YYYY-MM-DD 形式で1つだけ抽出してください。

抽出ルール:
- 具体的な将来日付が記載されている場合のみ eventDate を返す
- 「最新トレンド」「ランキング」「一般的な雑学」「日付の無い新着情報」「過去の情報」は eventDate=null
- 相対表現（今週末・来月等）は今日の日付（${todayStr}）を基準に YYYY-MM-DD に変換して返す
- 変換できない場合や日付が不明な場合は null
- reason には判定理由を簡潔に記述する`;
}

/**
 * isUrgent を判定する。
 *
 * LLM が抽出した eventDate が今日以降かつ NOTIFY_CRITICAL_EVENT_HORIZON_DAYS 以内であれば true。
 */
function isUrgent(eventDate: string | null, now: Date): boolean {
  if (!eventDate) return false;

  const parsed = parseJstDateString(eventDate);
  if (parsed === null) return false;

  const todayStart = toJstDayStartMs(now.getTime());
  const horizonEnd = todayStart + NOTIFY_CRITICAL_EVENT_HORIZON_DAYS * DAY_MS;

  // 今日以降かつ horizon 以内（当日含む、horizon の当日含む）
  return parsed >= todayStart && parsed <= horizonEnd;
}

/**
 * 判定結果を保存する。保存は次回以降の LLM 呼び出しを省くためだけなので、失敗しても判定は続ける。
 */
async function saveEscalationJudgment(
  save: DetectCriticalInput['saveJudgment'],
  fact: WebFactEntity,
  judgedOn: string,
  eventDate: string | null
): Promise<void> {
  if (!save) return;
  try {
    await save(fact, judgedOn, eventDate);
  } catch (error) {
    logger.warn('[detectCriticalTopic] 判定結果の保存に失敗しました (次の回で再判定します)', {
      factId: fact.factId,
      error,
    });
  }
}

/**
 * Topic 候補リストから時間帯外でも配信すべきクリティカル情報を判定する。
 *
 * 判定ロジック（AND ゲート）:
 *   critical = isHighCare AND isUrgent
 *
 * - isHighCare: `topic.care >= careThreshold` か
 * - isUrgent: LLM で抽出した eventDate が今日以降 NOTIFY_CRITICAL_EVENT_HORIZON_DAYS 以内か
 *
 * LLM 呼び出しは isHighCare=true の Topic の WEB fact のみに行い、コストを節約する。
 * 各 Topic につき ObservedAt 降順で直近 ESCALATION_RECENT_WEB_FACTS_LIMIT 件のみを評価する。
 *
 * - 送り済み (sentCriticals) の扱い:
 *   - 予定の日付つきで送り済みの話題は、LLM で日付を取り出して同じ日付なら外す
 *     (日付が変わっていれば新しい予定として通す。日付は LLM を呼ぶまで分からない)
 *   - 予定の日付が記録に無い旧データは、日付を比べられないため話題ごと外す
 *     (LLM も呼ばない)。記録は 30 日で消えるので、延期の再通知を逃すのはその間だけ
 * - 同じ WEB fact の同じ日の判定は 1 度だけ LLM で行い、結果 (予定の日付) を saveJudgment で保存して使い回す。
 *   LLM が失敗したときは保存しない
 * - 候補が複数あっても最初に urgent と判定した 1 件のみ返す（頻度キャップはバッチ側で担保）
 * - LLM 呼び出し失敗は best-effort（例外を握りつぶして次の候補へ）
 */
export async function detectCriticalTopic(input: DetectCriticalInput): Promise<EscalationResult> {
  const { candidates, careThreshold, llmClient, now, sentCriticals = [], saveJudgment } = input;

  // 話題ごとの送り済み予定日。null は日付不明の旧データで、話題ごと送り済みとして扱う
  const sentDatesByTopic = new Map<string, Set<string> | null>();
  for (const sent of sentCriticals) {
    if (sent.eventDate === undefined) {
      sentDatesByTopic.set(sent.topicId, null);
      continue;
    }
    const dates = sentDatesByTopic.get(sent.topicId);
    if (dates === null) continue;
    if (dates) dates.add(sent.eventDate);
    else sentDatesByTopic.set(sent.topicId, new Set([sent.eventDate]));
  }

  const todayStr = toJstDateString(now.getTime());

  for (const candidate of candidates) {
    const { topic, webFacts } = candidate;

    // isHighCare=false の Topic は LLM を呼ばずスキップ
    if (topic.care < careThreshold) continue;

    // 日付を比べられない送り済みの話題は LLM を呼ばずに外す
    const sentDates = sentDatesByTopic.get(topic.topicId);
    if (sentDates === null) continue;

    const recentWebFacts = [...webFacts]
      .sort((a, b) => b.observedAt - a.observedAt)
      .slice(0, ESCALATION_RECENT_WEB_FACTS_LIMIT);

    for (const webFact of recentWebFacts) {
      try {
        // 結果は fact の本文と今日の日付だけで決まるため、同じ日に判定済みなら LLM を呼ばない
        let eventDate: string | null;
        if (webFact.escalationJudgedOn === todayStr && webFact.escalationEventDate !== undefined) {
          eventDate = webFact.escalationEventDate;
        } else {
          const result = await llmClient.chatStructured(
            [
              { role: 'system', content: buildEscalationPrompt(todayStr) },
              {
                role: 'user',
                content: `トピック: ${topic.subject}\n内容: ${webFact.text}`,
              },
            ],
            EscalationSchema,
            { purpose: 'classify' }
          );
          eventDate = result.eventDate ?? null;
          await saveEscalationJudgment(saveJudgment, webFact, todayStr, eventDate);
        }

        if (eventDate && isUrgent(eventDate, now)) {
          // 同じ予定は送り済み。別の fact・候補に同じ話題の別の予定があれば拾う
          if (sentDates?.has(eventDate)) continue;
          return {
            isCritical: true,
            topicId: topic.topicId,
            factId: webFact.factId,
            eventDate,
          };
        }
      } catch {
        // best-effort: LLM 呼び出し失敗は無視して次の候補へ
      }
    }
  }

  return { isCritical: false, topicId: null, factId: null, eventDate: null };
}
