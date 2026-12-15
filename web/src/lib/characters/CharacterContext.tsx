'use client';

import React, { createContext, useContext, useEffect, useState } from 'react';
import { getItem, setItem } from '@nagiyu/browser';
import {
  DEFAULT_CLIENT_CHARACTER_ID,
  canUseCharacter,
  getAvailableProfileIds,
} from './client-profiles';

/**
 * CharacterContext 関連のエラーメッセージ定数。
 */
export const CHARACTER_CONTEXT_ERROR_MESSAGES = {
  OUTSIDE_PROVIDER: 'useCharacter は CharacterProvider の配下でのみ使用できます。',
} as const;

/**
 * localStorage に選択キャラクター ID を保存するキー定数。
 */
export const CHARACTER_STORAGE_KEY = 'livetalk:selectedCharacterId';

/**
 * キャラクター選択状態のコンテキスト型。
 */
interface CharacterContextValue {
  /** 現在選択中のキャラクター ID */
  characterId: string;
  /** この利用者が選べるキャラクター ID の一覧 */
  availableCharacterIds: string[];
  /**
   * localStorage に保存した選択キャラの復元を終えたか。
   * false の間の characterId は、保存したキャラではなく既定のキャラなので、
   * キャラごとの取得はこれが true になってから行う。
   */
  isCharacterRestored: boolean;
  /**
   * キャラクター ID を更新する。
   * 未登録の id、またはこの利用者が使えない id を渡した場合は状態を変更しない（無視する）。
   */
  setCharacterId: (id: string) => void;
}

const CharacterContext = createContext<CharacterContextValue | null>(null);

/**
 * キャラクター選択状態を提供する Provider。
 * アプリ全体をラップして useCharacter() フックを使えるようにする。
 *
 * - 初期値は DEFAULT_CLIENT_CHARACTER_ID（SSR・初回クライアント描画を一致させ
 *   ハイドレーション不一致を避けるため、useState 初期化子では localStorage を読まない）。
 * - マウント後に useEffect で localStorage から保存値を復元し、isCharacterRestored を true にする。
 * - setCharacterId で有効な id を選択すると localStorage に保存する。
 * - `roles` で使えないキャラ (管理者だけのキャラなど) は、保存値や URL で指定されても
 *   選ばれず、既定のキャラのままになる。
 *
 * localStorage アクセスは共通部品 `@nagiyu/browser` の getItem/setItem 経由で行う
 * （SSR ガード・例外処理を共通化するため。素の localStorage を直接触らない）。
 */
export function CharacterProvider({
  children,
  roles = [],
}: {
  children: React.ReactNode;
  /** 利用者のロール。サーバーのセッションから渡す。未ログインは空 */
  roles?: string[];
}) {
  const [characterId, setCharacterIdState] = useState<string>(DEFAULT_CLIENT_CHARACTER_ID);
  const [isCharacterRestored, setIsCharacterRestored] = useState(false);

  // マウント後（クライアントのみ）に localStorage から保存値を復元する。
  // getItem は SSR/未対応環境・例外時に null を返すため、ここでの追加ガードは不要。
  useEffect(() => {
    const stored = getItem<string>(CHARACTER_STORAGE_KEY);
    if (stored !== null && canUseCharacter(roles, stored)) {
      setCharacterIdState(stored);
    }
    // 復元した値と同じ描画で true にし、既定のキャラのまま true になる瞬間を作らない
    setIsCharacterRestored(true);
    // roles は表示中に変わらない（セッションごとにサーバーから渡される）ため、マウント時だけ見る
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const setCharacterId = (id: string) => {
    // 未登録の id、使えない id は無視する（状態を変えない）
    if (!canUseCharacter(roles, id)) return;
    setCharacterIdState(id);
    // 選択した id を localStorage に保存する。
    // setItem は容量超過等で例外を投げ得るが、選択自体は維持したいので握りつぶす。
    try {
      setItem(CHARACTER_STORAGE_KEY, id);
    } catch {
      // 保存失敗時も選択状態は維持する
    }
  };

  return (
    <CharacterContext.Provider
      value={{
        characterId,
        isCharacterRestored,
        setCharacterId,
        availableCharacterIds: getAvailableProfileIds(roles),
      }}
    >
      {children}
    </CharacterContext.Provider>
  );
}

/**
 * 現在選択中のキャラクター ID と更新関数を返すフック。
 * CharacterProvider の配下でのみ使用可能。
 */
export function useCharacter(): CharacterContextValue {
  const ctx = useContext(CharacterContext);
  if (!ctx) {
    throw new Error(CHARACTER_CONTEXT_ERROR_MESSAGES.OUTSIDE_PROVIDER);
  }
  return ctx;
}
