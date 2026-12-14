import { getEffectiveRoles, logger, toErrorMessage } from '@nagiyu/common';
import type { AuthUserRoleSourceReader } from '@nagiyu/aws';
import {
  getAllCharacterIds,
  getCharacterDefinitionById,
  acquireForUser,
  computePerCharacterResearchLimit,
  createDailyResearchAllowance,
  isStudyPaused,
  isStudyTrialActive,
  resolveStudyDailyLimit,
  resolveStudyTier,
  resolveLastUserMessageAt,
  type CharacterDefinition,
  type IResearchClient,
  type IWebFactChangeDetector,
  type IExplorationAngleGenerator,
  type ExplorationRepository,
  type LifecycleEntity,
  type FreshnessCheckRequestRepository,
  type LifecycleRepository,
  type MessageRepository,
  type ProfileEntity,
  type ProfileRepository,
  type StudyTopicRepository,
  type StudyUsageRepository,
  type TopicRepository,
  type UlidFactory,
  type WebRawRepository,
} from '@nagiyu/livetalk-core';
import { hasValidConsent } from './consent.js';

/** 利用者の区分ごとの人数。お試しの判定は無料の利用者だけに行う */
export interface StudyTierUserCounts {
  operator: number;
  standard: number;
  /** 無料でお試し中 */
  freeTrial: number;
  /** 無料でお試しを過ぎた */
  freeExpired: number;
}

export interface AcquireAllUsersParams {
  profileRepo: ProfileRepository;
  /** auth のユーザーの手動ロールと課金の権利を読む。勉強の区分と 1 日の上限を決めるのに使う */
  authUserRoleSourceReader: AuthUserRoleSourceReader;
  lifecycleRepo: LifecycleRepository;
  messageRepo: MessageRepository;
  topicRepo: TopicRepository;
  webRawRepo: WebRawRepository;
  studyTopicRepo: StudyTopicRepository;
  /** 鮮度確認の依頼 (Topic が使われたときに記録される) */
  freshnessCheckRequestRepo: FreshnessCheckRequestRepository;
  /** 勉強の 1 日あたりの回数 (利用者 × 日) の記録 */
  studyUsageRepo: StudyUsageRepository;
  researchClient: IResearchClient;
  changeDetector: IWebFactChangeDetector;
  /** care 自発リサーチの探索の角度を作る */
  angleGenerator: IExplorationAngleGenerator;
  /** 起点の Topic ごとの探索の記録 */
  explorationRepo: ExplorationRepository;
  ulidFactory?: UlidFactory;
  now?: () => Date;
}

export interface AcquireAllUsersResult {
  processedUsers: number;
  /**
   * 勉強しなかった利用者の数。同意が有効でない利用者、お試しを過ぎた無料の利用者、勉強するキャラクターがいなかった利用者に加え、
   * 全体の上限で打ち切った回の、まだ処理していなかった利用者も含む (勉強を始められなかったという点で同じため)。
   * 打ち切った利用者本人は、打ち切るまでの結果で processed / failed を数える。
   */
  skippedUsers: number;
  failedUsers: number;
  failedUserIds: string[];
  /** 依頼（StudyTopic pending）を処理した総件数 */
  requestsProcessed: number;
  /**
   * 鮮度確認の依頼の処理で実行した research の総回数 (トピック単位。変化の有無を問わない)。
   * 期限切れ WEB fact の件数とは一致しない（fact 件数は `staleFactsReviewed` を参照）。
   */
  staleRefreshed: number;
  /** 鮮度確認のうち変化ありと判定された総回数 */
  staleChanged: number;
  /** 鮮度確認の依頼の処理で NextReview を前方更新した WEB fact の総数 */
  staleFactsReviewed: number;
  /** care 自発リサーチを行った総件数 */
  selfStudied: number;
  /** WEBRAW を書き込んだ総件数 */
  webRawWritten: number;
  /** 1 日の上限に達して勉強を止めた利用者 × キャラクターの組の数 */
  dailyLimitReachedCharacters: number;
  /** 回数の記録に失敗して勉強を止めた利用者 × キャラクターの組の数 */
  counterFailedCharacters: number;
  /**
   * 全利用者の合計の上限に達して、この回の残りの勉強を打ち切ったか。
   * 打ち切った後は、残りの利用者・キャラクターのカウンタも触らない。
   * 区分ごとの人数 (`tierUsers`) には、打ち切りで処理しなかった利用者は含まない。
   */
  globalLimitReached: boolean;
  /** research が実行した Web 検索 tool call の総回数（action の種別を問わない） */
  webSearchCalls: number;
  /** 区分ごとの利用者数。区分を判定できなかった (失敗した) 利用者は含まない。お試しを過ぎた無料の利用者 (freeExpired) は勉強せず、skippedUsers にも含む */
  tierUsers: StudyTierUserCounts;
}

/** 勉強中 (lifecycle があり、3 日ルールで止まっていない) のキャラクター */
interface StudyingCharacter {
  characterId: string;
  characterDef: CharacterDefinition;
  lifecycle: LifecycleEntity;
}

/**
 * 同意が有効な全アクティブユーザーの全キャラクターについて acquire（Web「取得だけ」）を実行する
 * （リブトーク知識再設計 P3 / #3699）。
 *
 * ProfileRepository（GSI1）でユーザーを列挙し、利用規約・プライバシーポリシーへの同意が現行の版で
 * 有効な各ユーザーについて全キャラクターを走査し、lifecycle 未登録キャラはスキップする。
 * 同意が有効でないユーザーは skippedUsers に数え、区分ごとの人数にも含めない。
 * 同意の確認（プロフィールの読み取り）に失敗したユーザーは、通さずに失敗として数える。あるキャラクターで失敗しても他キャラクターの
 * 処理は継続する（`studyAllUsers` / `consolidateAllConversations` と同じ fail-warn 方針）。
 */
export async function acquireAllUsers(
  params: AcquireAllUsersParams
): Promise<AcquireAllUsersResult> {
  const {
    profileRepo,
    authUserRoleSourceReader,
    lifecycleRepo,
    messageRepo,
    topicRepo,
    webRawRepo,
    studyTopicRepo,
    freshnessCheckRequestRepo,
    studyUsageRepo,
    researchClient,
    changeDetector,
    angleGenerator,
    explorationRepo,
    ulidFactory,
    now = () => new Date(),
  } = params;

  const userIds = await profileRepo.listAllUserIds();

  logger.info('[acquireAllUsers] ユーザー一覧取得完了', { userCount: userIds.length });

  const result: AcquireAllUsersResult = {
    processedUsers: 0,
    skippedUsers: 0,
    failedUsers: 0,
    failedUserIds: [],
    requestsProcessed: 0,
    staleRefreshed: 0,
    staleChanged: 0,
    staleFactsReviewed: 0,
    selfStudied: 0,
    webRawWritten: 0,
    dailyLimitReachedCharacters: 0,
    counterFailedCharacters: 0,
    globalLimitReached: false,
    webSearchCalls: 0,
    tierUsers: { operator: 0, standard: 0, freeTrial: 0, freeExpired: 0 },
  };

  const allCharacterIds = getAllCharacterIds();

  for (const [userIndex, userId] of userIds.entries()) {
    let hasCharacterError = false;
    let hasAcquired = false;

    try {
      // 同意は規約上のゲートなので、区分と 1 日の上限の判定より前に確かめる。読み取りに失敗したら外側の catch で失敗として数える
      const profile = await profileRepo.getById({ userId });
      if (!hasValidConsent(profile)) {
        logger.info('[acquireAllUsers] 同意が有効でない利用者をスキップ', { userId });
        result.skippedUsers++;
        continue;
      }

      // 区分と 1 日の上限を先に決める。読み取りの失敗は外側の catch で失敗として数え、勉強しない:
      // 区分がわからないまま勉強すると、原価の上限を守れないため
      const dailyLimit = await resolveUserDailyLimit(
        userId,
        profile,
        authUserRoleSourceReader,
        now().getTime(),
        result.tierUsers
      );
      if (dailyLimit === 0) {
        // お試しを過ぎた無料の利用者は、キャラクターの走査もカウンタも触らない
        result.skippedUsers++;
        continue;
      }

      // 勉強中のキャラクターの人数で 1 日の枠を等分するため、先に全キャラクターの
      // lifecycle と停止判定を済ませる。就寝中のキャラクターも枠の配分には含める:
      // 勉強中かどうかは 3 日ルールで決まり、就寝は一日の中で入れ替わる一時的な状態のため、
      // 就寝で人数を数え直すと同じ日の中で枠の大きさが揺れる。
      const studying: StudyingCharacter[] = [];
      for (const characterId of allCharacterIds) {
        const characterDef = getCharacterDefinitionById(characterId);
        if (!characterDef) {
          logger.warn('[acquireAllUsers] キャラクター定義が見つかりません（スキップ）', {
            characterId,
          });
          continue;
        }

        try {
          const lifecycle = await lifecycleRepo.get({ userId, characterId });
          if (!lifecycle) {
            // lifecycle 未登録のキャラクターはスキップ（計上しない）
            continue;
          }

          const checkedAt = now();
          const lastUserMessageAt = await resolveLastUserMessageAt(
            messageRepo,
            userId,
            characterId,
            checkedAt
          );
          if (isStudyPaused(lastUserMessageAt, checkedAt)) continue;

          studying.push({ characterId, characterDef, lifecycle });
        } catch (error) {
          logger.warn('[acquireAllUsers] キャラクター処理失敗（他キャラは継続）', {
            userId,
            characterId,
            error: toErrorMessage(error),
          });
          hasCharacterError = true;
        }
      }

      const limitPerCharacter = computePerCharacterResearchLimit(studying.length, dailyLimit);

      for (const { characterId, characterDef, lifecycle } of studying) {
        try {
          const outcome = await acquireForUser(userId, characterId, {
            topicRepo,
            webRawRepo,
            studyTopicRepo,
            freshnessCheckRequestRepo,
            researchClient,
            changeDetector,
            angleGenerator,
            explorationRepo,
            character: characterDef,
            lifecycle,
            researchAllowance: createDailyResearchAllowance({
              studyUsageRepo,
              userId,
              characterId,
              limit: limitPerCharacter,
              totalLimit: dailyLimit,
              now,
            }),
            ulidFactory,
            now,
          });

          if (outcome.dailyLimitReached) result.dailyLimitReachedCharacters++;
          if (outcome.globalLimitReached) result.globalLimitReached = true;
          if (outcome.counterFailed) {
            result.counterFailedCharacters++;
            // 勉強が黙って止まらないよう、バッチの失敗として上げる
            hasCharacterError = true;
          }

          if (outcome.outcome === 'acquired') {
            hasAcquired = true;
            result.requestsProcessed += outcome.requestsProcessed;
            result.staleRefreshed += outcome.staleRefreshed;
            result.staleChanged += outcome.staleChanged;
            result.staleFactsReviewed += outcome.staleFactsReviewed;
            result.selfStudied += outcome.selfStudied;
            result.webRawWritten += outcome.webRawWritten;
            result.webSearchCalls += outcome.webSearchCalls;
          }

          // 全体の上限は他の利用者・キャラクターにも効くため、これ以上カウンタを触らない
          if (result.globalLimitReached) break;
        } catch (error) {
          logger.warn('[acquireAllUsers] キャラクター処理失敗（他キャラは継続）', {
            userId,
            characterId,
            error: toErrorMessage(error),
          });
          hasCharacterError = true;
        }
      }

      // failed 計上が最優先。次に processed/skipped を判定する。
      if (hasCharacterError) {
        result.failedUsers++;
        result.failedUserIds.push(userId);
      } else if (hasAcquired) {
        result.processedUsers++;
      } else {
        result.skippedUsers++;
      }

      if (result.globalLimitReached) {
        result.skippedUsers += userIds.length - userIndex - 1;
        logger.warn(
          '[acquireAllUsers] 全体の勉強の上限に達したため、この回の勉強を打ち切りました',
          {
            userId,
            unprocessedUsers: userIds.length - userIndex - 1,
          }
        );
        break;
      }
    } catch (error) {
      logger.error('[acquireAllUsers] ユーザー処理失敗', {
        userId,
        error: toErrorMessage(error),
      });
      result.failedUsers++;
      result.failedUserIds.push(userId);
    }
  }

  logger.info('[acquireAllUsers] 全ユーザー処理完了', { ...result });
  return result;
}

/**
 * 利用者の勉強の 1 日の上限を決める。区分ごとの人数も数える。
 *
 * auth にユーザーがいなければロールなし (無料) として扱う。
 * 無料の利用者は Profile の作成時刻からお試しの期限を判定する。
 * Profile は呼び出し側が同意の判定のために読み済みのものを受け取る (同意が有効なら Profile は必ずある)。
 *
 * @throws auth の読み取りに失敗したとき
 */
async function resolveUserDailyLimit(
  userId: string,
  profile: ProfileEntity,
  authUserRoleSourceReader: AuthUserRoleSourceReader,
  nowMs: number,
  tierUsers: StudyTierUserCounts
): Promise<number> {
  const sources = await authUserRoleSourceReader.getRoleSources(userId);
  const effectiveRoles = getEffectiveRoles(sources?.roles ?? [], sources?.roleGrants ?? [], nowMs);
  const tier = resolveStudyTier(effectiveRoles);

  if (tier !== 'free') {
    tierUsers[tier]++;
    return resolveStudyDailyLimit(tier, false);
  }
  const trialActive = isStudyTrialActive(profile.createdAt, nowMs);
  if (trialActive) {
    tierUsers.freeTrial++;
  } else {
    tierUsers.freeExpired++;
  }
  return resolveStudyDailyLimit(tier, trialActive);
}
