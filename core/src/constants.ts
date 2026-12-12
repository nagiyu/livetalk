/**
 * リブトーク全体で参照するドメイン定数。
 *
 * MVP では桃瀬ひより 1 キャラのみを扱うため characterId は固定値とする。
 */
export const DEFAULT_CHARACTER_ID = 'hiyori';

/**
 * Message に付与する DynamoDB TTL（秒）。
 * Phase 3 で圧縮要約に置き換わるまでの保持期間。
 */
export const MESSAGE_TTL_SECONDS = 90 * 24 * 60 * 60;

/**
 * SafetyEvent に付与する DynamoDB TTL（秒）。検出（作成）から 3 年後に自動削除。
 * 退会時の匿名化でも期限は引き継ぐため、利用者への案内（検出から 3 年間保持）と一致する。
 * 暫定値で、法務レビューで確定する。
 */
export const SAFETY_EVENT_TTL_SECONDS = 3 * 365 * 24 * 60 * 60;

/**
 * LLM プロンプトに渡せるコンテキストのトークン上限の既定値。
 * 環境変数 `LLM_CONTEXT_TOKEN_LIMIT` で上書きできる。
 */
export const DEFAULT_LLM_CONTEXT_TOKEN_LIMIT = 40_000;

/**
 * トークン上限ベースのスキャンで 1 ページに読み込むメッセージ件数。
 * 上限到達時に余分な RCU を消費しないよう小さめに設定する。
 */
export const TOKEN_BUDGETED_QUERY_PAGE_SIZE = 50;

/**
 * 利用規約・プライバシーポリシーのバージョン。
 * 改定時にインクリメントし、ユーザーの再同意を促す。
 */
export const LIVETALK_TERMS_VERSION = '1.2.0';
export const LIVETALK_PRIVACY_VERSION = '1.2.0';

/**
 * 親密度: 1 件の C→B 昇格（情報開示）に対する加算量（Phase 3f）。
 */
export const AFFECTION_INFO_DISCLOSURE_WEIGHT = 0.5;

/**
 * 親密度: 新規接触日に対する加算量（Phase 3f）。
 */
export const AFFECTION_TIME_CONTINUITY_BONUS = 1.0;

/**
 * 親密度: 双方向性スコア（0〜1）に乗算する係数（Phase 3f）。
 * bidirectionalityScore * AFFECTION_BIDIRECTIONALITY_WEIGHT が 1 日分の加算量。
 */
export const AFFECTION_BIDIRECTIONALITY_WEIGHT = 1.0;

/**
 * 生活サイクルのデフォルト就寝時刻（"HH:mm" 形式、Asia/Tokyo 基準）。
 * ユーザーが設定を持たない場合にフォールバックする値（Phase 4b）。
 */
export const LIFECYCLE_DEFAULT_BEDTIME = '01:30';

/**
 * 生活サイクルのデフォルト起床時刻（"HH:mm" 形式、Asia/Tokyo 基準）。
 * ユーザーが設定を持たない場合にフォールバックする値（Phase 4b）。
 */
export const LIFECYCLE_DEFAULT_WAKE_UP_TIME = '09:30';

/**
 * 勉強バッチ: ユーザーのピーク活動時間帯を避けるウィンドウ（時間）。
 * morningPeak / eveningPeak の前後この時間内はユーザーが活動中とみなしてスキップ。
 * acquire バッチ（care 自発リサーチ）が引き続き使用する。
 */
export const STUDY_INACTIVE_WINDOW_HOURS = 2;

/**
 * 最後にユーザーが話してから、キャラクターの勉強 (Web リサーチ) と重要通知を止めるまでの時間 (時間)。
 * 3 日 = 72 時間。話しかけると次のバッチから再開する。
 * 離れている利用者のためにリサーチ費用をかけず、情報が更新されないまま重要通知を出さないための値。
 */
export const STUDY_PAUSE_AFTER_HOURS = 72;

/**
 * 勉強 (Web リサーチ) の 1 日あたりの上限回数。利用者 1 人あたり、日本時間の暦日で数える。
 * 会話からの依頼・鮮度切れの再取得・自発リサーチを同じ枠で数え、勉強中のキャラクターで等分する。
 * 本番での使用感を見て調整する仮の値。
 */
export const STUDY_DAILY_RESEARCH_LIMIT_PER_USER = 20;

/**
 * 無料の利用者が勉強できるお試しの長さ (日)。利用者の Profile の作成時刻 (最初に同意した時刻。Profile は同意のときに作る) から数える。
 * お試しは新しい登録ごとに原価がかかるため、期限を設けて原価を有限にする。
 */
export const STUDY_FREE_TRIAL_DAYS = 7;

/**
 * 全利用者の勉強 (Web リサーチ) の合計の 1 日あたりの上限回数。日本時間の暦日で数える。
 * 勉強 1 回の原価は約 2 円で、200 回/日は月最大で約 1.2 万円。ふだんの使い方の 15 人分ほどにあたる。
 * 登録が急に増えたときに、利用者ごとの上限では原価を止められないため、全体にも上限を置く。
 */
export const STUDY_DAILY_RESEARCH_LIMIT_GLOBAL = 200;

/**
 * StudyTopic に付与する DynamoDB TTL（秒）。30 日後に自動削除。
 */
export const STUDY_TOPIC_TTL_SECONDS = 30 * 24 * 60 * 60;

/**
 * 知識ゲート経由で登録された StudyTopic の優先度。
 * 通常の勉強バッチ（Priority=1）より高くして先に処理させる。
 */
export const STUDY_TOPIC_GATE_PRIORITY = 10;

/**
 * ノート生成（リブトーク知識・記憶再設計 P4「ノート（ギフト化）」）: Topic をノート化する
 * 際の care 閾値。care は consolidation で SELF fact を伴う集約（利用者が会話で触れた集約）の
 * ときだけ上がり、新規 Topic は 1、既存 Topic の更新（名寄せ）は +1 になる。キャラの自発
 * リサーチだけの集約では、新規 Topic は 0、既存 Topic はそのまま。そのため、この値は
 * 「利用者が数回会話で触れた Topic」を目安にした値（乱発防止のための品質ゲート）。
 */
export const NOTE_CARE_THRESHOLD = 3;

/**
 * ノート生成: 1 実行・1 ユーザーあたりに生成するノートの最大数（乱発防止）。
 */
export const NOTE_MAX_PER_RUN = 2;

/**
 * ノート生成: care 降順でノート化候補としてスキャンする Topic の最大件数。
 */
export const NOTE_CANDIDATE_LOOKBACK = 20;

/**
 * 感想連携: チャットの context に注入する「直近に提示したノート」の対象日数。
 * この日数内に作成されたノートを LLM に渡し、ユーザーの感想にキャラが反応できるようにする。
 */
export const NOTE_RECENT_DAYS = 7;

/**
 * 感想連携: チャットの context に注入するノートの最大件数（プロンプト肥大の抑制）。
 */
export const NOTE_RECENT_LIMIT = 3;

// ---- プッシュ通知（Phase 5d / #3346）----

/**
 * 適応的間隔の中央値算出に使う直近セッション数の上限。
 * サンプルが少ない場合はある分だけで中央値を取る。
 */
export const NOTIFY_RECENT_SESSION_SAMPLE_N = 10;

/**
 * 通知の判定で読む、利用者単位の通知の記録の件数。
 * 件数が違うと、1 日の上限や無視回数の数え方が、バッチと画面でずれる。
 */
export const NOTIFY_EVENT_READ_LIMIT = 60;

/**
 * セッション分割の閾値（分）。
 * 連続メッセージ間の間隔がこれ以上なら新セッション開始とみなす。
 */
export const NOTIFY_SESSION_GAP_MINUTES = 60;

/**
 * 間隔サンプルが 0 個（事実上初回）のときのデフォルト基準間隔（時間）。
 */
export const NOTIFY_DEFAULT_BASE_HOURS = 24;

/**
 * 適応的間隔の下限（時間）。
 * 活動的ユーザーの間隔下限。casual はセッション中央値≒24h のため
 * この floor は事実上効かない。連投防止は動的 cap と backoff で担保。
 * Phase 2 で 12 → 4 に引き下げ（活発ユーザー向け）。
 */
export const NOTIFY_BASE_MIN_HOURS = 4;

/**
 * 適応的間隔の上限（日）。この値を超えたら通知停止。
 */
export const NOTIFY_MAX_INTERVAL_DAYS = 14;

/**
 * 指数バックオフの底。反応なしのたびに基準間隔をこの倍率で拡大する。
 */
export const NOTIFY_BACKOFF_BASE = 1.5;

/**
 * 1日に送る平常通知の上限件数（動的 cap の下限）。
 * casual ユーザー（intensityFactor=1）はこの値が使われる。
 */
export const NOTIFY_DAILY_NORMAL_CAP = 1;

/**
 * 動的 1 日上限（平常通知）の上限値。
 * 活発ユーザーでも 1 日 3 件を超えて送らない。
 * intensityFactor が 3 を超えても cap はこの値で打ち止め。
 */
export const NOTIFY_DAILY_NORMAL_CAP_MAX = 3;

/**
 * 強度信号の算出に使う直近期間（日）。
 * この期間内のセッション数から session/日 を計算する。
 */
export const NOTIFY_INTENSITY_WINDOW_DAYS = 7;

/**
 * intensityFactor=1（頻度を上げない境界）となる session/日 の閾値。
 * これ未満のユーザーは factor=1 に固定され、従来通り cap=1・interval は縮まらない。
 * dev 実測で活発ユーザー≒4.4 session/日 を踏まえた暫定値。
 * 実運用データを踏まえてチューニングすること。
 */
export const NOTIFY_INTENSITY_BASELINE_SESSIONS_PER_DAY = 1.5;

/**
 * intensityFactor の上限。
 * 超活発なユーザーでも interval の短縮・cap の増加を 3 倍までに抑える。
 * cap は clamp(round(factor), 1, NOTIFY_DAILY_NORMAL_CAP_MAX) なので最大 3。
 */
export const NOTIFY_INTENSITY_MAX_FACTOR = 3;

/**
 * 1日に送るクリティカル通知の上限件数。
 */
export const NOTIFY_DAILY_CRITICAL_CAP = 1;

/**
 * 活動時間帯の判定ウィンドウ（分）。
 * morningPeak / eveningPeak の前後この分以内を「活動時間帯」とみなす。
 */
export const NOTIFY_ACTIVE_WINDOW_MINUTES = 90;

/**
 * NotificationEvent に付与する DynamoDB TTL（秒）。30日後に自動削除。
 */
export const NOTIFICATION_EVENT_TTL_SECONDS = 30 * 24 * 60 * 60;

/**
 * critical 通知に必要な Topic.care の下限。
 *
 * care は「ユーザー起点の fold」（SELF fact を伴う集約）でのみ上昇する（新規 Topic は 1、既存
 * Topic 更新・名寄せは +1）。キャラの自発リサーチ（WEB only の fold）では上がらず、その fold で
 * 作られた新規 Topic は 0 から始まるため、値が積み上がるのは集約バッチ稼働後かつユーザーが
 * 会話で触れた話題のみ。稼働直後は高 care Topic が存在せず critical 通知が発火しない
 * （＝当面静穏）ことを許容する設計判断。要観測・要調整。
 */
export const NOTIFY_CRITICAL_CARE_THRESHOLD = 3;

/**
 * critical 判定の候補にする Topic の最大件数 (care 上位から)。
 * 候補ごとに WEB fact の読み取りと LLM 判定が走るため、コストを抑えるために絞る。
 */
export const CRITICAL_CANDIDATE_TOPIC_LIMIT = 3;

/**
 * 通知の判定で読む Topic ヘッダの件数 (care 上位から)。平常通知の話題と、重要通知の候補の母集団になる。
 * 通知バッチとステータス画面が同じ母集団から候補を選ぶよう、1 か所に置く。
 */
export const NOTIFY_TOPIC_HEADER_READ_LIMIT = 10;

/**
 * クリティカル判定の「時限性あり」とみなすイベント日程の最大日数（今日から何日以内か）。
 *
 * LLM が抽出した eventDate が今日から NOTIFY_CRITICAL_EVENT_HORIZON_DAYS 日以内の未来である場合のみ
 * isUrgent=true とみなす。14 日を超える将来イベントや過去日は時限性なしとして除外する。
 */
export const NOTIFY_CRITICAL_EVENT_HORIZON_DAYS = 14;

// ---- セーフティ横断レビュー（ADR-2.22 / Issue #3580）----

/**
 * admin ステータス画面のセーフティ横断レビューで取得するデフォルト件数。
 * 最近の検出から降順で最大この件数を一覧表示する。
 */
export const SAFETY_REVIEW_DEFAULT_LIMIT = 50;

// ---- チャット API 保護ガード（Issue #3528）----

/**
 * レートリミット: 1 分ウィンドウの上限リクエスト数。
 */
export const CHAT_RATE_LIMIT_PER_MINUTE = 10;

/**
 * レートリミット: 1 時間ウィンドウの上限リクエスト数。
 */
export const CHAT_RATE_LIMIT_PER_HOUR = 100;

/**
 * in-flight ロックのデフォルト有効期間（ミリ秒）。
 *
 * これはクラッシュ/ハング時にロックを解放するための粗いフェイルセーフであり、
 * 上流の最大ストリーム時間（OpenAI SDK 既定の約 10 分）を上回る値にすることで
 * 進行中の正常ロックが並行リクエストに奪取されないようにする。
 * 正常時は finally の releaseLock で即時解放される。
 */
export const CHAT_LOCK_TTL_MS = 600_000;

// ---- Topic 中心モデル（リブトーク知識再設計 P1 / #3697、shadow build）----

/**
 * WEBRAW（Web 取得生データ）に付与する DynamoDB TTL（秒）。90 日後に自動削除。
 * 既存 Message の TTL（`MESSAGE_TTL_SECONDS`）と同じ値。
 */
export const WEBRAW_TTL_SECONDS = 90 * 24 * 60 * 60;

// ---- 集約（consolidation）バッチ（リブトーク知識再設計 P1 / #3697）----

/**
 * Topic 振り分けの近傍候補とみなす cosine similarity 下限閾値。
 * 粗いプレフィルタであり、最終的な merge（名寄せ）/ 新規作成の判断は LLM に委ねる。
 */
export const TOPIC_ROUTING_SIMILARITY_THRESHOLD = 0.4;

/**
 * Topic 振り分けでプロンプトに渡す候補 Topic の最大件数（プロンプト肥大の抑制）。
 */
export const TOPIC_ROUTING_MAX_CANDIDATES = 8;

/**
 * ルーティング用埋め込み（近傍候補算出）に使うテキストの最大文字数。
 * 直近の話題ほど関連性が高いため、末尾側を優先して切り詰める。
 */
export const CONSOLIDATION_ROUTING_TEXT_MAX_CHARS = 2000;

/**
 * WEB fact の揮発性区分ごとの再検証間隔（ミリ秒）（acquire バッチの鮮度確認で使用）。
 * `stable` は再検証不要のため対象外（NextReview は常に undefined）。
 */
export const WEBFACT_REVIEW_INTERVAL_MS: Record<'low' | 'medium' | 'high', number> = {
  /** 低揮発性: 変化が乏しい情報のため月次程度の再検証で十分 */
  low: 30 * 24 * 60 * 60 * 1000,
  /** 中揮発性: 週次で再検証 */
  medium: 7 * 24 * 60 * 60 * 1000,
  /** 高揮発性: 変化が速い情報のため日次で再検証 */
  high: 1 * 24 * 60 * 60 * 1000,
};

// ---- acquire バッチ（リブトーク知識再設計 P3 / #3699）----

/**
 * acquire バッチ: 1 実行あたりに発行する Web 取得クエリの最大数（暴走防止）。
 * 依頼 (StudyTopic)・鮮度確認の依頼・care 自発リサーチの合算で消費する。
 */
export const ACQUIRE_MAX_QUERIES_PER_RUN = 3;

/**
 * 鮮度確認の依頼に付与する DynamoDB TTL (秒)。7 日後に自動削除。
 * 枠・予算で処理が後回しになり続けた依頼が溜まり続けないようにする。
 * 消えても、その Topic が次に使われたとき再び依頼される。
 */
export const FRESHNESS_CHECK_REQUEST_TTL_SECONDS = 7 * 24 * 60 * 60;

/**
 * acquire バッチ: care 自発リサーチのトピック単位クールダウン（ミリ秒）。
 *
 * care 上位 Topic を毎時・無条件に再取得すると、consolidation が WEB fact を
 * 重複除去しないため同一話題の冗長な WEB fact が線形増加する（本再設計が止めたい
 * 「同一話題 ×N」の再来）。直近この期間内に取得済み（最新 WEB fact の ObservedAt が
 * 新しい）Topic は自発リサーチをスキップし、未研究・古い Topic に集中させる。
 * 揮発 fact の鮮度追随は、Topic が使われたときの鮮度確認の依頼が担うため、ここは「未取得ギャップの穴埋め」
 * に限定する。既定は 24 時間（要調整・要観測）。
 */
export const ACQUIRE_SELF_STUDY_COOLDOWN_MS = 24 * 60 * 60 * 1000;

/**
 * acquire バッチ: care 自発リサーチの候補として care 降順で読み込む Topic 数の上限。
 * クールダウン中の Topic を読み飛ばしても `ACQUIRE_MAX_QUERIES_PER_RUN` 分の
 * 研究対象を確保できるよう、budget より広めに候補を取る。
 */
export const ACQUIRE_SELF_STUDY_CANDIDATE_LIMIT = 20;

/**
 * acquire バッチ: care 自発リサーチの起点にする Topic の care 下限。
 * care は利用者起点 (SELF fact が出たとき) でしか上がらないため、1 以上は利用者が会話で触れた Topic を表す。
 * 探索の結果として集約された care 0 の Topic まで起点にすると、利用者の興味から離れた探索が連鎖する。
 */
export const ACQUIRE_SELF_STUDY_MIN_CARE = 1;

/**
 * 自発リサーチの起点ごとに覚える「最近の角度」の件数。
 * 角度の生成に渡して重複を避けさせる。多いほどプロンプトが膨らむため直近数件にとどめる。
 */
export const EXPLORATION_RECENT_ANGLES_LIMIT = 5;

/**
 * 角度の生成に渡す、ほかの起点で最近探索した角度の件数。
 * 自発リサーチの候補の上限 (`ACQUIRE_SELF_STUDY_CANDIDATE_LIMIT`) と同じにし、候補になる起点の
 * 直近の角度が 1 件ずつ入るようにする。似た話題が別の起点に分かれていても同じ検索を重ねないためである。
 */
export const EXPLORATION_OTHER_RECENT_ANGLES_LIMIT = 20;

/** 角度の生成に渡す、すでに知っている WEB fact の件数 (新しい側から)。プロンプトの肥大を避けるため数件にする */
export const EXPLORATION_KNOWN_WEB_FACT_LIMIT = 5;

/** 角度の生成に渡す、利用者の発言由来の SELF fact の件数。プロンプトの肥大を避けるため数件にする */
export const EXPLORATION_SELF_FACT_LIMIT = 5;

// ---- Topic 想起（関連度 only）（リブトーク知識再設計 P2 / #3698）----

/** 発話埋め込みと Topic 座標の cosine がこの値以上を想起候補とする（要調整・要観測）。 */
export const TOPIC_RECALL_SIMILARITY_THRESHOLD = 0.4;

/** 想起で注入する Topic の最大件数（閾値通過分の上位 K、要調整・要観測）。 */
export const TOPIC_RECALL_TOP_K = 5;

/** 1ホップ関連展開: 選抜 Topic の座標近傍とみなす Topic-Topic cosine 下限（direct より厳しめ、要調整・要観測）。 */
export const TOPIC_RECALL_RELATED_THRESHOLD = 0.8;

/** 1ホップ関連展開で追加する Topic の最大件数（暴発防止、要調整・要観測）。 */
export const TOPIC_RECALL_RELATED_MAX = 2;

// ---- WEB fact の読み出し件数 ----

/**
 * WEB fact の「新しい順に使う最大件数」と「集約が保持する stable 以外の上限」を兼ねる件数。
 * 読む側 (会話・ノート生成・鮮度確認・要約の作り直し・集約の見比べ) は、全区分から
 * 観測日時の新しい順にこの件数までを使う。集約は stable 以外 (low / medium / high) をこの件数まで
 * 保持する。stable は別の上限 (`WEB_FACT_STABLE_LIMIT`) を持つ。
 */
export const WEB_FACT_TOPIC_LIMIT = 20;

/**
 * 集約が 1 Topic に保持する stable の WEB fact の上限件数 (仮の値)。
 * stable は再検証されず溜まり続ける。また stable は LLM が付ける区分で付け間違えがありうるため、
 * stable にも上限を置く。stable 以外と別枠にして、stable で埋まった Topic でも
 * 新しく足した stable 以外の事実が消えないようにする。
 */
export const WEB_FACT_STABLE_LIMIT = 10;

/** 会話のプロンプトに渡す WEB fact の 1 Topic あたりの件数（新しい順）。 */
export const WEB_FACT_CHAT_LIMIT = 5;

/** ノート生成のプロンプトに渡す WEB fact の件数（新しい順）。 */
export const WEB_FACT_NOTE_LIMIT = 10;
