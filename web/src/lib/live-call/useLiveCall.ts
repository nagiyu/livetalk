'use client';

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { LiveCallClient, type LiveCallDeps, type LiveCallSnapshot } from './client';

/** 通話の画面側の入口。ブラウザの API を `LiveCallClient` に渡す */
export function createBrowserDeps(): LiveCallDeps {
  return {
    fetch: (input, init) => fetch(input, init),
    getUserMedia: () => navigator.mediaDevices.getUserMedia({ audio: true }),
    createPeerConnection: () => new RTCPeerConnection(),
    sendBeacon: (url, data) => navigator.sendBeacon(url, data),
    now: () => Date.now(),
    generateId: () => crypto.randomUUID(),
  };
}

export interface UseLiveCallOptions {
  characterId: string;
  /** 同意が有効でなくてつながらなかったとき。同意の確認をやり直す */
  onConsentRequired?: () => void;
  /** ブラウザの API の差し替え (テスト用) */
  createDeps?: () => LiveCallDeps;
}

export interface UseLiveCallResult extends LiveCallSnapshot {
  /** つないでいる最中、または通話中 (待機を含む) */
  inCall: boolean;
  /** 通話を始める。利用者の操作の中で呼ぶ */
  start: () => Promise<void>;
  /** 通話を切る */
  stop: () => Promise<void>;
  closeSafety: () => void;
}

/**
 * GPT-Live との通話の React フック。状態は `LiveCallClient` が持ち、ここは購読と後始末だけを担う。
 *
 * - キャラクターが変わったら、通話中なら切り、切れた状態なら戻す
 * - 画面を離れる (pagehide)・アンマウントでは、待たずに閉じて計測を `sendBeacon` で送る
 */
export function useLiveCall({
  characterId,
  onConsentRequired,
  createDeps = createBrowserDeps,
}: UseLiveCallOptions): UseLiveCallResult {
  const [client] = useState(() => new LiveCallClient(createDeps()));
  const snapshot = useSyncExternalStore(client.subscribe, client.getSnapshot, client.getSnapshot);

  const onConsentRequiredRef = useRef(onConsentRequired);
  useEffect(() => {
    onConsentRequiredRef.current = onConsentRequired;
  }, [onConsentRequired]);

  useEffect(() => {
    if (snapshot.consentRequired) onConsentRequiredRef.current?.();
  }, [snapshot.consentRequired]);

  useEffect(() => {
    const abandon = () => client.abandon();
    window.addEventListener('pagehide', abandon);
    return () => {
      window.removeEventListener('pagehide', abandon);
      abandon();
    };
  }, [client]);

  useEffect(() => {
    const { status } = client.getSnapshot();
    if (status === 'connecting' || status === 'active' || status === 'standby') {
      void client.stop();
    } else {
      client.reset();
    }
  }, [client, characterId]);

  const start = useCallback(() => client.start(characterId), [client, characterId]);
  const stop = useCallback(() => client.stop(), [client]);
  const closeSafety = useCallback(() => client.closeSafety(), [client]);

  const inCall =
    snapshot.status === 'connecting' ||
    snapshot.status === 'active' ||
    snapshot.status === 'standby';

  return { ...snapshot, inCall, start, stop, closeSafety };
}
