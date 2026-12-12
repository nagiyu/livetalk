'use client';

import { Button } from '@nagiyu/ui';

export interface LiveCallButtonProps {
  /** つないでいる最中、または通話中 */
  inCall: boolean;
  /** 同意の確認中など、始められない */
  disabled?: boolean;
  onStart: () => void;
  onStop: () => void;
}

/**
 * 通話の「通話する」「切る」ボタン。通話できるキャラクターのときだけ、ホームが出す。
 * 切るボタンは、つないでいる最中でも押せる。
 */
export default function LiveCallButton({ inCall, disabled, onStart, onStop }: LiveCallButtonProps) {
  return inCall ? (
    <Button variant="outline" color="danger" onClick={onStop} data-testid="live-call-stop">
      切る
    </Button>
  ) : (
    <Button variant="solid" disabled={disabled} onClick={onStart} data-testid="live-call-start">
      通話する
    </Button>
  );
}
