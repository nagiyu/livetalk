/**
 * 通話の画面側で使う定数。
 */

/** 通話の状態ごとの表示 */
export const LIVE_CALL_STATUS_LABELS = {
  idle: '待機中',
  connecting: 'つないでいる',
  active: '通話中',
  standby: '待機 (standby)',
  ended: '切れた',
} as const;

/**
 * 頭脳に頼めないとき、通話を続けるために commentary で返す短い定型の文。
 * GPT-Live はこの内容をキャラクターの口調で話す。
 */
export const LIVE_CALL_FALLBACK_COMMENTARY = {
  /** 頭脳の失敗 (4xx、5xx、通信の失敗、空の応答) */
  FAILURE: 'ごめんね、うまく答えられなかった。もう一度話しかけてくれる?',
  /** 溜めた文字起こしが空で、頭脳に頼めない */
  EMPTY_INPUT: 'ごめんね、よく聞き取れなかった。もう一度言ってくれる?',
} as const;

/**
 * セーフティが発動したとき、`session.instructions.append` で足す案内。
 * 以降の応答を、頭脳が返した案内の言い直しだけにする。
 */
export const LIVE_CALL_SAFETY_INSTRUCTIONS =
  '以降は、返ってきた案内だけを、そのまま落ち着いて伝えてください。自分の言葉で内容を足したり、話題を広げたり、励ましの言葉を作ったりしないでください。';

export const LIVE_CALL_ERROR_MESSAGES = {
  MIC_DENIED: 'マイクを使えませんでした。ブラウザの設定でマイクを許可してください',
  CONSENT_REQUIRED: '通話の前に、利用規約への同意が必要です',
  CONNECT_FAILED: '通話をつなげませんでした。しばらく待ってからもう一度お試しください',
  CONNECT_TIMEOUT: '通話がつながりませんでした。しばらく待ってからもう一度お試しください',
  SESSION_ERROR: '通話でエラーが起きました',
} as const;

/** API のパス */
export const LIVE_CALL_API_PATHS = {
  SESSION: '/api/live/session',
  DELEGATE: '/api/live/delegate',
  USAGE: '/api/live/usage',
} as const;

/** GPT-Live との音声以外のやり取りに使うデータチャネルの名前 */
export const LIVE_CALL_DATA_CHANNEL_LABEL = 'oai-events';

/**
 * commentary 1 回の上限 (トークン)。GPT-Live の `content` の上限。
 */
export const LIVE_CALL_MAX_COMMENTARY_TOKENS = 500;

/**
 * 日本語の 1 文字を 1 トークンと見積もる。実際は 1 文字 1 トークン以下なので、
 * 見積もりが上限を超えないことだけが保証される。余裕のため上限の 8 割で区切る。
 */
export const LIVE_CALL_COMMENTARY_CHUNK_CHARS = Math.floor(LIVE_CALL_MAX_COMMENTARY_TOKENS * 0.8);

/** 頭脳へ送れる利用者の発話の長さの上限 (サーバーと同じ値) */
export const LIVE_CALL_MAX_DELEGATE_TEXT_LENGTH = 1000;

/** 計測の遅延の配列の長さの上限 (サーバーと同じ値) */
export const LIVE_CALL_MAX_USAGE_LATENCIES = 1000;

/** ICE の収集を待つ上限 (ミリ秒)。超えたら集まった候補だけで offer を送る */
export const LIVE_CALL_ICE_GATHERING_TIMEOUT_MS = 3000;

/** `session.started` を待つ上限 (ミリ秒) */
export const LIVE_CALL_START_TIMEOUT_MS = 15000;

/** `session.close` を送ってから `session.closed` を待つ上限 (ミリ秒) */
export const LIVE_CALL_CLOSE_TIMEOUT_MS = 3000;
