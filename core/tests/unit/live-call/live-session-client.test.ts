import type OpenAI from 'openai';
import {
  OpenAILiveSessionClient,
  createLiveSessionClient,
} from '../../../src/live-call/live-session-client.js';
import { LIVE_CALL_ERROR_MESSAGES } from '../../../src/live-call/constants.js';

function makeOpenAI(response: unknown) {
  const create = jest.fn().mockResolvedValue(response);
  return { create, client: { live: { create } } as unknown as OpenAI };
}

const params = {
  instructions: '指示',
  voice: 'harema' as const,
  safetyIdentifier: 'hash',
  sdpOffer: 'offer-sdp',
};

describe('OpenAILiveSessionClient', () => {
  it('設定値とブラウザの SDP offer を渡してセッションを作り、id と SDP answer を返す', async () => {
    const { create, client } = makeOpenAI({
      session: { id: 'live_1' },
      transport: { type: 'webrtc', sdp: 'answer-sdp' },
    });

    const result = await new OpenAILiveSessionClient({ apiKey: 'k', client }).createSession(params);

    expect(result).toEqual({ sessionId: 'live_1', sdpAnswer: 'answer-sdp' });
    expect(create).toHaveBeenCalledWith({
      session: {
        model: 'gpt-live-1.1',
        instructions: '指示',
        audio: { output: { voice: 'harema' } },
        delegation: { type: 'client', acknowledgement_delay_ms: 600 },
        wake_policy: { type: 'speech' },
        idle_timeout_s: 20,
        safety_identifier: 'hash',
      },
      transport: { type: 'webrtc', sdp: 'offer-sdp' },
    });
  });

  it('応答に session.id がなければエラー', async () => {
    const { client } = makeOpenAI({ session: {}, transport: { sdp: 'a' } });
    await expect(
      new OpenAILiveSessionClient({ apiKey: 'k', client }).createSession(params)
    ).rejects.toThrow(LIVE_CALL_ERROR_MESSAGES.EMPTY_RESPONSE);
  });

  it('応答に SDP answer がなければエラー', async () => {
    const { client } = makeOpenAI({ session: { id: 'x' } });
    await expect(
      new OpenAILiveSessionClient({ apiKey: 'k', client }).createSession(params)
    ).rejects.toThrow(LIVE_CALL_ERROR_MESSAGES.EMPTY_RESPONSE);
  });

  it('OpenAI のエラーはそのまま投げる', async () => {
    const create = jest.fn().mockRejectedValue(new Error('boom'));
    const client = { live: { create } } as unknown as OpenAI;
    await expect(
      new OpenAILiveSessionClient({ apiKey: 'k', client }).createSession(params)
    ).rejects.toThrow('boom');
  });

  it('client を渡さなければ API キーから OpenAI クライアントを作る', () => {
    expect(() => new OpenAILiveSessionClient({ apiKey: 'k' })).not.toThrow();
  });
});

describe('createLiveSessionClient', () => {
  const original = process.env.OPENAI_API_KEY;
  afterEach(() => {
    if (original === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = original;
  });

  it('API キーがなければエラー', () => {
    delete process.env.OPENAI_API_KEY;
    expect(() => createLiveSessionClient()).toThrow(LIVE_CALL_ERROR_MESSAGES.MISSING_API_KEY);
  });

  it('API キーがあればクライアントを返す', () => {
    process.env.OPENAI_API_KEY = 'k';
    expect(createLiveSessionClient()).toBeInstanceOf(OpenAILiveSessionClient);
  });
});
