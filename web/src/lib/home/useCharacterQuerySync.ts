'use client';

import { useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useCharacter } from '../characters/CharacterContext';
import { hasCharacterProfile } from '../characters/client-profiles';

/**
 * URL クエリパラメータ ?character=<id> をカレントキャラクターに反映するカスタム hook。
 *
 * push クリック起動時: URL の ?character=<id> を読み、カレントキャラを切替える。
 * searchParams は Next.js の useSearchParams で取得。
 * 依存配列に searchParams を含めることで、SPA 遷移でも正しく動作する。
 *
 * 戻り値は、初回のクエリの反映を終えたか。false の間の characterId は、
 * クエリで指定したキャラにまだ切り替わっていないことがあるので、
 * キャラごとの取得はこれが true になってから行う。
 */
export function useCharacterQuerySync(): boolean {
  const searchParams = useSearchParams();
  const { setCharacterId } = useCharacter();
  const [isQueryApplied, setIsQueryApplied] = useState(false);

  useEffect(() => {
    const characterQuery = searchParams.get('character');
    if (characterQuery && hasCharacterProfile(characterQuery)) {
      setCharacterId(characterQuery);
    }
    // 切り替えと同じ描画で true にする
    setIsQueryApplied(true);
    // searchParams の変化のみに依存する（setCharacterId は安定した関数参照）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  return isQueryApplied;
}
