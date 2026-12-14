import type {
  CharacterAttribute,
  CharacterClientProfile,
  CharacterDisplay,
  CharacterRenderProfile,
} from './types';
import { hasPermission } from '@nagiyu/common';
import { LIVETALK_LICENSE_TEXT } from '../legal/terms-data';

export type {
  CharacterAttribute,
  CharacterClientProfile,
  CharacterDisplay,
  CharacterRenderProfile,
} from './types';

/**
 * クライアント側の既定キャラクター ID。
 *
 * core の `DEFAULT_CHARACTER_ID` と一致させる。ただしこのモジュールは
 * `'use client'` のコンポーネントから参照されるため、core のバレル
 * （server 専用の repositories / observability を芋づるで引き込む）を import しない。
 * core の値と一致していることは registry のテストで担保する。
 */
export const DEFAULT_CLIENT_CHARACTER_ID = 'hiyori';

/**
 * 早瀬アゲハ のライセンス・クレジット文字列。
 * 音声は OpenAI の音声生成モデル (Realtime API) を使用するため、AI 生成音声であることの明示が OpenAI 利用規約上必須。
 * イラストは OpenAI gpt-image による AI 生成。規約上の必須表記ではないが、AI 生成物を
 * 人間作と誤認させない（OpenAI 利用ポリシー）ため、音声開示と足並みを揃えて明示する。
 */
export const AGEHA_LICENSE_TEXT =
  'イラスト：OpenAI gpt-image による AI 生成 / 音声：OpenAI の音声生成モデルによる AI 生成音声（人間の音声ではありません）';

/**
 * 通話で話す試作のキャラクター ID。
 * core の `agehaLive.id` と一致させる（registry のテストで担保する）。
 */
export const AGEHA_LIVE_CHARACTER_ID = 'ageha-live';

/**
 * クライアントプロファイルのエラーメッセージ定数。
 */
export const CHARACTER_PROFILE_ERROR_MESSAGES = {
  UNKNOWN_PROFILE: '指定されたキャラクターのプロファイルが見つかりません。',
} as const;

/**
 * キャラクタープロファイルの静的レジストリ（id をキーに CharacterClientProfile を保持）。
 * core 非依存なのでクライアントバンドルに含めても server コードを引き込まない。
 */
const PROFILES: Record<string, CharacterClientProfile> = {
  [DEFAULT_CLIENT_CHARACTER_ID]: {
    display: {
      displayName: '桃瀬ひより',
      shortName: 'ひより',
    },
    render: {
      renderer: 'live2d',
      modelPath: '/assets/characters/hiyori/runtime/hiyori_free_t08.model3.json',
      cubismParams: {
        mouthOpenY: 'ParamMouthOpenY',
        eyeLOpen: 'ParamEyeLOpen',
        eyeROpen: 'ParamEyeROpen',
      },
    },
    licenseText: LIVETALK_LICENSE_TEXT,
    description: '甘いものと猫が大好きな癒し系。のんびりおしゃべりして、ほっと一息つける女の子。',
    model: { engine: 'Live2D', name: '桃瀬ひより' },
    voice: { engine: 'VOICEVOX', name: '冥鳴ひまり' },
  },
  ageha: {
    display: {
      displayName: '早瀬アゲハ',
      shortName: 'アゲハ',
    },
    render: {
      renderer: 'sprite',
      sprite: {
        base: '/assets/characters/ageha/sprite/base.png',
        eyeOpen: '/assets/characters/ageha/sprite/eye-open.png',
        eyeClosed: '/assets/characters/ageha/sprite/eye-closed.png',
        mouthOpen: '/assets/characters/ageha/sprite/mouth-open.png',
        mouthClosed: '/assets/characters/ageha/sprite/mouth-closed.png',
      },
    },
    licenseText: AGEHA_LICENSE_TEXT,
    description:
      'テンション高めで背中を押してくれる相棒ギャル。落ち込んでも隣でアゲてくれる、ノリのいい女の子。',
    model: { engine: '一枚絵', name: '早瀬アゲハ' },
    voice: { engine: 'OpenAI', name: 'marin' },
  },
  [AGEHA_LIVE_CHARACTER_ID]: {
    display: {
      displayName: '早瀬アゲハ (通話の試作)',
      shortName: 'アゲハ (通話)',
    },
    // 見た目はアゲハのパーツ画像をそのまま使う
    render: {
      renderer: 'sprite',
      sprite: {
        base: '/assets/characters/ageha/sprite/base.png',
        eyeOpen: '/assets/characters/ageha/sprite/eye-open.png',
        eyeClosed: '/assets/characters/ageha/sprite/eye-closed.png',
        mouthOpen: '/assets/characters/ageha/sprite/mouth-open.png',
        mouthClosed: '/assets/characters/ageha/sprite/mouth-closed.png',
      },
    },
    licenseText: AGEHA_LICENSE_TEXT,
    description: '通話で話す試作のキャラ。管理者だけに見える。',
    model: { engine: '一枚絵', name: '早瀬アゲハ' },
    voice: { engine: 'OpenAI GPT-Live', name: 'harema' },
    adminOnly: true,
    liveCall: true,
  },
};

/**
 * 指定 id のキャラクターが通話で話せるかを返す。ホームの「通話する」ボタンの出し分けに使う。
 * 未登録の id は false。使えるかどうか（`canUseCharacter`）は見ない。
 */
export function canLiveCall(id: string): boolean {
  return hasCharacterProfile(id) && PROFILES[id].liveCall === true;
}

/**
 * 指定 id にプロファイルが登録されているか判定する。
 * プロトタイプ継承プロパティ（'toString' 等）は false を返す。
 */
export function hasCharacterProfile(id: string): boolean {
  return Object.prototype.hasOwnProperty.call(PROFILES, id);
}

/**
 * 利用者がそのキャラクターを使えるかを返す。キャラクターの出し分けはすべてこの関数で決める。
 *
 * 未登録の id は false。`adminOnly` のキャラは `livetalk:admin` を持つ利用者だけが使える。
 * 画面（一覧・選択・URL / 保存値の復元）と API の両方がこれを通る。
 */
export function canUseCharacter(roles: string[], id: string): boolean {
  if (!hasCharacterProfile(id)) return false;
  return PROFILES[id].adminOnly !== true || hasPermission(roles, 'livetalk:admin');
}

/**
 * 利用者が使えるキャラクター ID の一覧を返す。
 */
export function getAvailableProfileIds(roles: string[]): string[] {
  return getRegisteredProfileIds().filter((id) => canUseCharacter(roles, id));
}

/**
 * 指定 id に対応する CharacterClientProfile を返す。
 * id を省略した場合は DEFAULT_CLIENT_CHARACTER_ID を使用する。
 * 未登録の id を指定した場合はエラーをスローする。
 */
export function getCharacterClientProfile(
  id: string = DEFAULT_CLIENT_CHARACTER_ID
): CharacterClientProfile {
  if (!hasCharacterProfile(id)) {
    throw new Error(CHARACTER_PROFILE_ERROR_MESSAGES.UNKNOWN_PROFILE);
  }
  return PROFILES[id];
}

/**
 * 指定 id に対応する CharacterRenderProfile を返す。
 * id を省略した場合は DEFAULT_CLIENT_CHARACTER_ID を使用する。
 * Live2DCanvas との互換性のために維持する。
 */
export function getCharacterRenderProfile(id?: string): CharacterRenderProfile {
  return getCharacterClientProfile(id).render;
}

/**
 * 指定 id に対応する CharacterDisplay を返す。
 * id を省略した場合は DEFAULT_CLIENT_CHARACTER_ID を使用する。
 */
export function getCharacterDisplay(id?: string): CharacterDisplay {
  return getCharacterClientProfile(id).display;
}

/**
 * 登録済みのプロファイル ID の一覧を返す（テスト・同期検証用）。
 */
export function getRegisteredProfileIds(): string[] {
  return Object.keys(PROFILES);
}

/**
 * 指定 id に対応するライセンス・クレジット文字列を返す。
 * id を省略した場合は DEFAULT_CLIENT_CHARACTER_ID を使用する。
 * 未登録の id を指定した場合はエラーをスローする。
 */
export function getCharacterLicenseText(id?: string): string {
  return getCharacterClientProfile(id).licenseText;
}

/**
 * 指定 id に対応するユーザー向け特徴・性格説明を返す。
 * id を省略した場合は DEFAULT_CLIENT_CHARACTER_ID を使用する。
 * 未登録の id を指定した場合はエラーをスローする。
 */
export function getCharacterDescription(id?: string): string {
  return getCharacterClientProfile(id).description;
}

/**
 * 指定 id に対応する見た目モデルの技術属性を返す。
 * id を省略した場合は DEFAULT_CLIENT_CHARACTER_ID を使用する。
 * 未登録の id を指定した場合はエラーをスローする。
 */
export function getCharacterModel(id?: string): CharacterAttribute {
  return getCharacterClientProfile(id).model;
}

/**
 * 指定 id に対応する音声の技術属性を返す。
 * id を省略した場合は DEFAULT_CLIENT_CHARACTER_ID を使用する。
 * 未登録の id を指定した場合はエラーをスローする。
 */
export function getCharacterVoice(id?: string): CharacterAttribute {
  return getCharacterClientProfile(id).voice;
}
