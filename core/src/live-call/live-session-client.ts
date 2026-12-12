import OpenAI from 'openai';
import {
  LIVE_CALL_ERROR_MESSAGES,
  LIVE_CALL_MODEL,
  LIVE_CALL_SESSION_CONFIG,
} from './constants.js';
import type { LiveCallVoice } from '../characters/types.js';

export interface CreateLiveSessionParams {
  /** フロントの指示 */
  instructions: string;
  voice: LiveCallVoice;
  /** OpenAI へ渡す利用者の識別子 (利用者 ID のハッシュ) */
  safetyIdentifier: string;
  /** ブラウザの SDP offer */
  sdpOffer: string;
}

export interface LiveSession {
  sessionId: string;
  /** ブラウザへ返す SDP answer */
  sdpAnswer: string;
}

/**
 * GPT-Live のセッションを作る口。ルートから OpenAI の SDK を切り離し、テストで差し替えられるようにする。
 */
export interface ILiveSessionClient {
  createSession(params: CreateLiveSessionParams): Promise<LiveSession>;
}

export interface OpenAILiveSessionClientOptions {
  apiKey: string;
  /** テスト用に差し替える OpenAI クライアント */
  client?: OpenAI;
}

/**
 * ブラウザの SDP offer を、プロジェクトの API キーで OpenAI へ中継してセッションを作る。
 * 一時的な認証情報はブラウザへ渡さない。SDK の自動の再試行は、セッションが二重に作られ
 * 課金されるのを避けるため切る。
 */
export class OpenAILiveSessionClient implements ILiveSessionClient {
  private readonly client: OpenAI;

  constructor(options: OpenAILiveSessionClientOptions) {
    this.client = options.client ?? new OpenAI({ apiKey: options.apiKey, maxRetries: 0 });
  }

  public async createSession(params: CreateLiveSessionParams): Promise<LiveSession> {
    const response = await this.client.live.create({
      session: {
        model: LIVE_CALL_MODEL,
        instructions: params.instructions,
        audio: { output: { voice: params.voice } },
        delegation: {
          type: 'client',
          acknowledgement_delay_ms: LIVE_CALL_SESSION_CONFIG.acknowledgementDelayMs,
        },
        wake_policy: { type: LIVE_CALL_SESSION_CONFIG.wakePolicy.type },
        idle_timeout_s: LIVE_CALL_SESSION_CONFIG.idleTimeoutSeconds,
        safety_identifier: params.safetyIdentifier,
      },
      transport: { type: 'webrtc', sdp: params.sdpOffer },
    });
    const sessionId = response.session?.id;
    const sdpAnswer = response.transport?.sdp;
    if (!sessionId || !sdpAnswer) {
      throw new Error(LIVE_CALL_ERROR_MESSAGES.EMPTY_RESPONSE);
    }
    return { sessionId, sdpAnswer };
  }
}

/** API キーは環境変数 OPENAI_API_KEY から取る */
export function createLiveSessionClient(): ILiveSessionClient {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    throw new Error(LIVE_CALL_ERROR_MESSAGES.MISSING_API_KEY);
  }
  return new OpenAILiveSessionClient({ apiKey });
}
