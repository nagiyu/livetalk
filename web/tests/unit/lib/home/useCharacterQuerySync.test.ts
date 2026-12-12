import { renderHook } from '@testing-library/react';
import { useCharacterQuerySync } from '@/lib/home/useCharacterQuerySync';

// useSearchParams・useRouter・usePathname をモック化
let mockSearchParams = new URLSearchParams();
const mockReplace = jest.fn();
jest.mock('next/navigation', () => ({
  useSearchParams: jest.fn(() => mockSearchParams),
  useRouter: jest.fn(() => ({ replace: mockReplace })),
  usePathname: jest.fn(() => '/'),
}));

// CharacterContext の useCharacter をモック化
const mockSetCharacterId = jest.fn();
jest.mock('@/lib/characters/CharacterContext', () => ({
  useCharacter: jest.fn(() => ({
    characterId: 'hiyori',
    setCharacterId: mockSetCharacterId,
  })),
}));

// hasCharacterProfile をモック化（hiyori と ageha は有効、other は無効）
jest.mock('@/lib/characters/client-profiles', () => ({
  hasCharacterProfile: jest.fn((id: string) => ['hiyori', 'ageha'].includes(id)),
}));

afterEach(() => {
  jest.clearAllMocks();
  mockSearchParams = new URLSearchParams();
});

describe('useCharacterQuerySync', () => {
  describe('?character クエリがない場合', () => {
    it('character クエリがないとき setCharacterId も URL の書き換えも行わない', () => {
      renderHook(() => useCharacterQuerySync());
      expect(mockSetCharacterId).not.toHaveBeenCalled();
      expect(mockReplace).not.toHaveBeenCalled();
    });

    it('ほかのクエリだけのときも URL を書き換えない', () => {
      mockSearchParams = new URLSearchParams('from=push');
      renderHook(() => useCharacterQuerySync());
      expect(mockReplace).not.toHaveBeenCalled();
    });
  });

  describe('有効な ?character クエリがある場合', () => {
    it('?character=ageha のとき setCharacterId(ageha) が呼ばれる', () => {
      mockSearchParams = new URLSearchParams('character=ageha');
      renderHook(() => useCharacterQuerySync());
      expect(mockSetCharacterId).toHaveBeenCalledWith('ageha');
    });

    it('?character=hiyori のとき setCharacterId(hiyori) が呼ばれる', () => {
      mockSearchParams = new URLSearchParams('character=hiyori');
      renderHook(() => useCharacterQuerySync());
      expect(mockSetCharacterId).toHaveBeenCalledWith('hiyori');
    });

    it('反映したら ?character= を URL から取り除く (リロードで URL のキャラに戻らない)', () => {
      mockSearchParams = new URLSearchParams('character=ageha');
      renderHook(() => useCharacterQuerySync());
      expect(mockReplace).toHaveBeenCalledWith('/', { scroll: false });
    });

    it('?character= だけを取り除き、from=push は残す', () => {
      mockSearchParams = new URLSearchParams('character=ageha&from=push');
      renderHook(() => useCharacterQuerySync());
      expect(mockSetCharacterId).toHaveBeenCalledWith('ageha');
      expect(mockReplace).toHaveBeenCalledWith('/?from=push', { scroll: false });
    });
  });

  describe('無効な ?character クエリがある場合', () => {
    it('登録されていないキャラクター ID のとき setCharacterId は呼ばれず、URL からは取り除く', () => {
      mockSearchParams = new URLSearchParams('character=unknown-character-xyz');
      renderHook(() => useCharacterQuerySync());
      expect(mockSetCharacterId).not.toHaveBeenCalled();
      expect(mockReplace).toHaveBeenCalledWith('/', { scroll: false });
    });

    it('空文字のとき setCharacterId は呼ばれない', () => {
      mockSearchParams = new URLSearchParams('character=');
      renderHook(() => useCharacterQuerySync());
      expect(mockSetCharacterId).not.toHaveBeenCalled();
    });
  });

  describe('戻り値', () => {
    it('戻り値は void（undefined）', () => {
      const { result } = renderHook(() => useCharacterQuerySync());
      expect(result.current).toBeUndefined();
    });
  });
});
