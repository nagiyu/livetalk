/**
 * CharacterDefinition 抽象化レイヤーの型定義（Phase 2c / Issue #3249）。
 *
 * 将来の複数キャラ対応に備えて抽象化する。MVP では桃瀬ひより 1 キャラ固定。
 * キャラクター・LLM・音声合成を抽象の背後に置くことで、実装を差し替えても
 * 呼び出し側を変えずに済む。
 *
 * @see Issue #3249
 */
import type { VoiceConfig } from '../voice/types.js';

export interface PersonalityDefinition {
  /** 基本の system prompt 本文 */
  basePrompt: string;
  /** 口調・一人称の説明 */
  speechStyle: string;
  /** 嗜好（Phase 3 で動的拡張）*/
  preferences: {
    likes: string[];
    dislikes: string[];
  };
}

export interface CharacterDefinition {
  id: string;
  displayName: string;
  /**
   * 通知タイトル等で使うカジュアルな呼び名（例: 'ひより'）。
   * displayName はフルネーム（例: '桃瀬ひより'）のため、通知用途では別に持つ。
   */
  notificationName: string;
  personality: PersonalityDefinition;
  /** キャラが使用する音声設定。プロバイダ非依存の VoiceConfig を参照する。 */
  voiceConfig: VoiceConfig;
  license: {
    displayText: string;
    creditName: string;
  };
  /**
   * 通話 (OpenAI GPT-Live) で話せるキャラの設定。持たないキャラは通話できない。
   * 声はセッションの開始後に変えられないため、キャラの定義として持つ。
   */
  liveCall?: LiveCallConfig;
}

/** 通話で使える声。日本語の声は harema (女性) と shida (男性) */
export type LiveCallVoice = 'harema' | 'shida';

export interface LiveCallConfig {
  voice: LiveCallVoice;
}
