import {
  isConsentValid,
  LIVETALK_PRIVACY_VERSION,
  LIVETALK_TERMS_VERSION,
  type ProfileEntity,
} from '@nagiyu/livetalk-core';

/**
 * 利用者の同意が現行の版で有効かを判定する。
 *
 * プロフィールが無い場合、同意が未保存の場合、版が古い場合は false を返す。
 * 呼び出し側は false の利用者を処理せずにスキップすること。
 */
export function hasValidConsent(profile: ProfileEntity | null): profile is ProfileEntity {
  return isConsentValid(profile?.consents, {
    termsVersion: LIVETALK_TERMS_VERSION,
    privacyVersion: LIVETALK_PRIVACY_VERSION,
  });
}
