import {
  buildLiveCallInstructions,
  buildSafetyIdentifier,
} from '../../../src/live-call/instructions.js';
import { agehaLive } from '../../../src/characters/ageha-live.js';

describe('buildLiveCallInstructions', () => {
  const instructions = buildLiveCallInstructions(agehaLive);

  it('キャラの性格・名前・口調を含む', () => {
    expect(instructions).toContain(agehaLive.personality.basePrompt);
    expect(instructions).toContain(agehaLive.displayName);
    expect(instructions).toContain(agehaLive.personality.speechStyle);
  });

  it('日本語で話すことを指示する', () => {
    expect(instructions).toContain('日本語で話す');
  });

  it('相槌は自分で、内容のある返事は delegation で頼むことを指示する', () => {
    expect(instructions).toContain('相槌');
    expect(instructions).toContain('必ず delegation で頼む');
  });

  it('commentary を口調で話し、無い事実を作らないことを指示する', () => {
    expect(instructions).toContain('commentary');
    expect(instructions).toContain('上の口調で自然に話す');
    expect(instructions).toContain('commentary に無い事実を作らない');
  });
});

describe('buildSafetyIdentifier', () => {
  it('利用者 ID をそのまま含まない 64 桁の 16 進数を返す', () => {
    const id = buildSafetyIdentifier('user-123');
    expect(id).toMatch(/^[0-9a-f]{64}$/);
    expect(id).not.toContain('user-123');
  });

  it('同じ利用者には同じ値、違う利用者には違う値になる', () => {
    expect(buildSafetyIdentifier('a')).toBe(buildSafetyIdentifier('a'));
    expect(buildSafetyIdentifier('a')).not.toBe(buildSafetyIdentifier('b'));
  });
});
