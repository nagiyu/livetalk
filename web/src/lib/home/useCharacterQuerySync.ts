'use client';

import { useEffect } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useCharacter } from '../characters/CharacterContext';
import { hasCharacterProfile } from '../characters/client-profiles';

/**
 * URL クエリパラメータ ?character=<id> をカレントキャラクターに反映するカスタム hook。
 *
 * push クリック起動時: URL の ?character=<id> を読み、カレントキャラを切替える。
 * 反映したら ?character= を URL から取り除く。残すと、利用者が別のキャラを選び直しても、
 * リロードで URL のキャラに戻る。ほかのクエリ (from=push など) は残す。
 * searchParams は Next.js の useSearchParams で取得。
 * 依存配列に searchParams を含めることで、SPA 遷移でも正しく動作する。
 *
 * 副作用のみで戻り値なし。
 */
export function useCharacterQuerySync(): void {
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const { setCharacterId } = useCharacter();

  useEffect(() => {
    if (!searchParams.has('character')) return;
    const characterQuery = searchParams.get('character');
    if (characterQuery && hasCharacterProfile(characterQuery)) {
      setCharacterId(characterQuery);
    }
    const rest = new URLSearchParams(searchParams.toString());
    rest.delete('character');
    const query = rest.toString();
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
    // searchParams の変化のみに依存する（setCharacterId・router は安定した関数参照、
    // pathname はこの hook を使うホーム画面では変わらない）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);
}
