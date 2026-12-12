import { LIVETALK_PRIVACY_VERSION, LIVETALK_TERMS_VERSION } from '@nagiyu/livetalk-core';
import type { ProfileEntity } from '@nagiyu/livetalk-core';
import { hasValidConsent } from '../../../src/usecases/consent.js';

const makeProfile = (consents: ProfileEntity['consents']): ProfileEntity =>
  ({ userId: 'u1', createdAt: 1, lastActiveAt: 1, consents }) as ProfileEntity;

const valid = {
  termsAgreed: { version: LIVETALK_TERMS_VERSION, agreedAt: 1 },
  privacyAgreed: { version: LIVETALK_PRIVACY_VERSION, agreedAt: 1 },
  ageVerified: { value: true, verifiedAt: 1 },
};

describe('hasValidConsent', () => {
  it('現行の版にすべて同意していれば true', () => {
    expect(hasValidConsent(makeProfile(valid))).toBe(true);
  });

  it('プロフィールが無ければ false', () => {
    expect(hasValidConsent(null)).toBe(false);
  });

  it('同意が未保存なら false', () => {
    expect(hasValidConsent(makeProfile(undefined))).toBe(false);
  });

  it('利用規約の版が古ければ false', () => {
    expect(
      hasValidConsent(makeProfile({ ...valid, termsAgreed: { version: 'old', agreedAt: 1 } }))
    ).toBe(false);
  });

  it('プライバシーポリシーの版が古ければ false', () => {
    expect(
      hasValidConsent(makeProfile({ ...valid, privacyAgreed: { version: 'old', agreedAt: 1 } }))
    ).toBe(false);
  });

  it('年齢確認が無ければ false', () => {
    expect(
      hasValidConsent(makeProfile({ ...valid, ageVerified: { value: false, verifiedAt: 1 } }))
    ).toBe(false);
  });
});
