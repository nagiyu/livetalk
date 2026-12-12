'use client';

import { useEffect, useRef } from 'react';

export interface LiveCallAudioProps {
  /** 通話で受けている音声。null のときは何も鳴らさない */
  stream: MediaStream | null;
}

/**
 * 通話で受けた音声を鳴らす `<audio>`。
 *
 * WebRTC の受信音声は、メディア要素に付けないと流れないブラウザがある。口パクが読む
 * Web Audio 側の音も、要素に付けないと無音になることがある。
 */
export default function LiveCallAudio({ stream }: LiveCallAudioProps) {
  const ref = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    element.srcObject = stream;
    return () => {
      element.srcObject = null;
    };
  }, [stream]);

  return <audio ref={ref} autoPlay data-testid="live-call-audio" />;
}
