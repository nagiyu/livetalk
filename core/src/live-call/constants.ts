/**
 * 通話 (OpenAI GPT-Live) の設定値。LLM_MODELS と同じく、用途の値をここに集める。
 */
export const LIVE_CALL_MODEL = 'gpt-live-1.1';

/**
 * セッションの設定。
 *
 * - wakePolicy: 無音が続いたら推論を止め (standby)、話し始めたら再開する。standby は active より安い
 * - idleTimeoutSeconds: 推論を止めるまでの無音の秒数。接続と会話の履歴は残る
 * - acknowledgementDelayMs: 頭脳の結果を待つあいだ、GPT-Live が自動で相槌を打つまでの待ち時間
 */
export const LIVE_CALL_SESSION_CONFIG = {
  wakePolicy: { type: 'speech' },
  idleTimeoutSeconds: 20,
  acknowledgementDelayMs: 600,
} as const;

/**
 * 通話の料金の単価 (ドル / 分)。standby は wake_policy で推論を止めているあいだ。
 */
export const LIVE_CALL_PRICE_USD_PER_MINUTE = {
  active: 0.05,
  standby: 0.02,
} as const;

/** 頭脳 (/api/live/delegate) へ送れる利用者の発話の長さの上限。通話の 1 回の頼みは、チャットより長い */
export const LIVE_CALL_MAX_DELEGATE_TEXT_LENGTH = 1000;

export const LIVE_CALL_ERROR_MESSAGES = {
  MISSING_API_KEY: 'OpenAI API キーが指定されていません',
  EMPTY_RESPONSE: 'GPT-Live の応答に session.id または SDP answer がありません',
} as const;
