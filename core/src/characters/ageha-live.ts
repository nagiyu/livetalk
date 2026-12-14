import { ageha } from './ageha.js';
import type { CharacterDefinition } from './types.js';

/**
 * 通話で話す試作のキャラクター (ageha-live) の CharacterDefinition。
 *
 * 性格・声・ライセンスはアゲハと同じ値を参照する。ID を分けるのは、記憶・ノート・
 * 生活サイクルをアゲハと混ぜないため。テキストで話したときの声もアゲハと同じ。
 * 通話の声は女性の `harema`。正式に出すかを決める前の試作なので、web 側で管理者にだけ見せる。
 */
export const agehaLive: CharacterDefinition = {
  id: 'ageha-live',
  displayName: '早瀬アゲハ (通話の試作)',
  notificationName: 'アゲハ',
  personality: ageha.personality,
  voiceConfig: ageha.voiceConfig,
  license: ageha.license,
  liveCall: { voice: 'harema' },
};
