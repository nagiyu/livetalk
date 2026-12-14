'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * useAudioContext の戻り値型。
 */
export interface UseAudioContextResult {
  /**
   * AudioContext インスタンス（子コンポーネントへ prop として渡す用）。
   * user gesture 前は null。
   */
  audioContext: AudioContext | null;
  /**
   * user gesture の同期スタックで呼ぶことで、iOS Safari の autoplay 制約を解除する。
   *
   * iOS Safari の Web Audio autoplay 制約対策。
   * user gesture（handleSubmit 等）の同期スタックで AudioContext を作成・resume することで、
   * 以降の AudioBufferSourceNode.start() が transient activation token を消費せず
   * いつでも再生可能になる。HTMLAudioElement の per-element 制約は別系統で、
   * この対策では効かないため、再生は Web Audio API のみで完結させる（CharacterCanvas 参照）。
   */
  ensureUnlocked: () => Promise<void>;
  /**
   * ref の最新値を同期で読む。
   * reportClientError 等で audioContext の状態を参照する際に使用する
   * （callback 内で最新値を読むため state ではなく ref を使う）。
   */
  getContext: () => AudioContext | null;
}

/**
 * AudioContext を管理するカスタム hook。
 *
 * iOS Safari の Web Audio autoplay 制約対策として、user gesture で
 * AudioContext を作成・resume する仕組みをカプセル化する。
 *
 * - audioContext: 子コンポーネント（CharacterCanvas）に prop で渡す state
 * - ensureUnlocked: handleSubmit 等の user gesture 同期スタックで呼ぶ
 * - getContext: callback 内で ref の最新値を同期参照する
 * - 作成後に AudioContext が止まったら、ユーザーの操作と画面の再表示で再開する
 */
export function useAudioContext(): UseAudioContextResult {
  // 子コンポーネント（CharacterCanvas）に prop で渡すため state で持つ
  const [audioContext, setAudioContext] = useState<AudioContext | null>(null);
  // callback 内で最新値を同期参照するための ref
  const audioCtxRef = useRef<AudioContext | null>(null);

  const ensureUnlocked = useCallback(async () => {
    if (typeof window === 'undefined') return;
    // window.AudioContext ?? webkitAudioContext のフォールバック（iOS Safari 対応）
    const AudioContextClass =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioContextClass) return;
    if (!audioCtxRef.current) {
      const ctx = new AudioContextClass();
      audioCtxRef.current = ctx;
      // 子コンポーネント（CharacterCanvas）に prop で渡すため state も更新
      setAudioContext(ctx);
    }
    if (audioCtxRef.current.state === 'suspended') {
      await audioCtxRef.current.resume();
    }
  }, []);

  // iOS のバックグラウンド化や着信などで AudioContext が止まると、再生中のバッファの
  // onended が来ず、音声キューが「話している」のまま進まなくなる。送信中は入力が
  // 無効なので ensureUnlocked の経路では再開できないため、送信によらない経路で再開する。
  // resume はユーザーの操作の中で呼ぶ必要がある (iOS Safari) ので、操作のイベントで呼ぶ。
  // 画面の再表示では操作が無いため再開できないことがあるが、そのときは次の操作で再開する。
  // 子の要素が伝播を止めても拾えるように、キャプチャで受ける。
  useEffect(() => {
    if (!audioContext) return;

    const resumeIfStopped = () => {
      // 'interrupted' は iOS Safari が着信などで止めたときの状態 (標準の型には無い)
      const state = audioContext.state as AudioContextState | 'interrupted';
      if (state !== 'suspended' && state !== 'interrupted') return;
      audioContext.resume().catch(() => {
        // ユーザーの操作の外などで再開できなかった。次の操作で再び試す。
      });
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') resumeIfStopped();
    };

    const gestureEvents = ['click', 'touchend', 'keydown'] as const;
    for (const type of gestureEvents) {
      document.addEventListener(type, resumeIfStopped, true);
    }
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      for (const type of gestureEvents) {
        document.removeEventListener(type, resumeIfStopped, true);
      }
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [audioContext]);

  const getContext = useCallback((): AudioContext | null => {
    return audioCtxRef.current;
  }, []);

  return { audioContext, ensureUnlocked, getContext };
}
