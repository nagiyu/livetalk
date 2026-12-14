/**
 * /api/live/* で利用する定数。
 * 同意・ロック・レートリミットの断りは /api/chat と同じ文言を使う。
 */
export const LIVE_ERROR_MESSAGES = {
  INVALID_REQUEST: 'リクエスト形式が不正です',
  EMPTY_TEXT: '発話が空です',
  TEXT_TOO_LONG: '発話が長すぎます',
  /** GPT-Live のセッションを作れなかった */
  UPSTREAM_ERROR: '通話を始められませんでした。しばらく待ってからもう一度お試しください',
  INTERNAL_ERROR: '内部エラーが発生しました',
} as const;

/** 通話の計測 (/api/live/usage) の配列の長さの上限。壊れた送信でログを膨らませない */
export const LIVE_USAGE_MAX_LATENCIES = 1000;

/** 想定外の例外のときに返す 500 の本文 */
export const LIVE_FAILURE_BODY = {
  error: 'INTERNAL_ERROR',
  message: LIVE_ERROR_MESSAGES.INTERNAL_ERROR,
} as const;
