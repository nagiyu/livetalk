import { handleDelegation, type DelegationContext } from '@/lib/live-call/delegation';
import { CallMetrics } from '@/lib/live-call/metrics';
import { TranscriptBuffer } from '@/lib/live-call/transcript';
import {
  LIVE_CALL_FALLBACK_COMMENTARY,
  LIVE_CALL_SAFETY_INSTRUCTIONS,
} from '@/lib/live-call/constants';
import type { LiveClientEvent } from '@/lib/live-call/events';

function jsonResponse(body: unknown, ok = true, status = 200): Response {
  return { ok, status, json: async () => body } as Response;
}

function setup(overrides: Partial<DelegationContext> = {}) {
  let clock = 1000;
  const sent: LiveClientEvent[] = [];
  const metrics = new CallMetrics();
  metrics.start(0);
  const transcript = new TranscriptBuffer();
  let idCounter = 0;
  const onSafety = jest.fn();
  const fetchMock = jest.fn();
  const context: DelegationContext = {
    fetch: fetchMock as unknown as typeof fetch,
    send: (event) => {
      sent.push(event);
      clock += 100;
    },
    generateId: () => `e${++idCounter}`,
    now: () => clock,
    metrics,
    transcript,
    sessionId: 'sess',
    characterId: 'ageha-live',
    onSafety,
    ...overrides,
  };
  return { context, sent, metrics, transcript, fetchMock, onSafety };
}

const commentaryContents = (sent: LiveClientEvent[]) =>
  sent.map((event) => ('content' in event ? event.content : ''));

describe('handleDelegation', () => {
  it('溜めた発話を頭脳に送り、溜めを空にして、応答を commentary で返す', async () => {
    const { context, sent, transcript, fetchMock } = setup();
    transcript.appendUser('今日の天気は?');
    fetchMock.mockResolvedValue(jsonResponse({ text: '晴れだよ。' }));

    await handleDelegation(context, 'd1');

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/live/delegate');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body)).toEqual({
      characterId: 'ageha-live',
      text: '今日の天気は?',
      sessionId: 'sess',
      delegationId: 'd1',
    });
    expect(transcript.takePendingUserText()).toBe('');
    expect(sent).toEqual([
      {
        type: 'session.commentary.append',
        event_id: 'e1',
        delegation_id: 'd1',
        content: '晴れだよ。',
      },
    ]);
  });

  it('頭脳へは、サーバーの上限 (1000 文字) に収まる直近の発話を送る', async () => {
    const { context, transcript, fetchMock } = setup();
    transcript.appendUser('a'.repeat(300) + 'b'.repeat(1000));
    fetchMock.mockResolvedValue(jsonResponse({ text: 'うん' }));

    await handleDelegation(context, 'd1');

    expect(JSON.parse(fetchMock.mock.calls[0][1].body).text).toBe('b'.repeat(1000));
  });

  it('長い応答は、500 トークンを超えない commentary に分け、event_id を一意にする', async () => {
    const { context, sent, transcript, fetchMock } = setup();
    transcript.appendUser('長く話して');
    fetchMock.mockResolvedValue(jsonResponse({ text: 'あ'.repeat(30) + '。' + 'い'.repeat(900) }));

    await handleDelegation(context, 'd1');

    expect(sent.length).toBeGreaterThan(2);
    for (const content of commentaryContents(sent)) {
      expect(content.length).toBeLessThanOrEqual(400);
    }
    const ids = sent.map((event) => ('event_id' in event ? event.event_id : ''));
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('溜めが空なら、頭脳に頼まず、定型の commentary で返す', async () => {
    const { context, sent, fetchMock, metrics } = setup();

    await handleDelegation(context, 'd1');

    expect(fetchMock).not.toHaveBeenCalled();
    expect(commentaryContents(sent)).toEqual([LIVE_CALL_FALLBACK_COMMENTARY.EMPTY_INPUT]);
    expect(metrics.snapshot('s', 'c', 5000)?.delegationCount).toBe(1);
  });

  it('同じ溜めで 2 回続けて delegation が来ても、2 回目は頭脳に送らない', async () => {
    const { context, transcript, fetchMock } = setup();
    transcript.appendUser('こんにちは');
    fetchMock.mockResolvedValue(jsonResponse({ text: 'やあ' }));

    await handleDelegation(context, 'd1');
    await handleDelegation(context, 'd2');

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('safety があれば、instructions を足してから commentary で返し、相談先を出す', async () => {
    const { context, sent, transcript, fetchMock, onSafety } = setup();
    transcript.appendUser('つらい');
    const resources = [{ name: '相談窓口', description: '説明', phone: '0120' }];
    fetchMock.mockResolvedValue(
      jsonResponse({
        text: '一人で抱え込まないで。',
        safety: { trigger: 'input_keyword', resources },
      })
    );

    await handleDelegation(context, 'd1');

    expect(sent.map((event) => event.type)).toEqual([
      'session.instructions.append',
      'session.commentary.append',
    ]);
    expect(commentaryContents(sent)).toEqual([
      LIVE_CALL_SAFETY_INSTRUCTIONS,
      '一人で抱え込まないで。',
    ]);
    expect(onSafety).toHaveBeenCalledWith(resources);
  });

  it('safety の相談先がなくても、空の一覧で出す', async () => {
    const { context, transcript, fetchMock, onSafety } = setup();
    transcript.appendUser('つらい');
    fetchMock.mockResolvedValue(jsonResponse({ text: 'x', safety: { trigger: 'x' } }));

    await handleDelegation(context, 'd1');

    expect(onSafety).toHaveBeenCalledWith([]);
  });

  it.each([
    ['4xx', () => jsonResponse({ error: 'X' }, false, 400)],
    ['5xx', () => jsonResponse({ error: 'X' }, false, 500)],
    ['形の違う本文', () => jsonResponse({ foo: 1 })],
    ['空の応答', () => jsonResponse({ text: '  ' })],
  ])('頭脳の失敗 (%s) は、定型の commentary で返す', async (_name, response) => {
    const { context, sent, transcript, fetchMock, onSafety } = setup();
    transcript.appendUser('こんにちは');
    fetchMock.mockResolvedValue(response());

    await handleDelegation(context, 'd1');

    expect(commentaryContents(sent)).toEqual([LIVE_CALL_FALLBACK_COMMENTARY.FAILURE]);
    expect(onSafety).not.toHaveBeenCalled();
  });

  it('通信の失敗と、JSON でない本文も、定型の commentary で返す', async () => {
    const { context, sent, transcript, fetchMock } = setup();
    transcript.appendUser('こんにちは');
    fetchMock.mockRejectedValueOnce(new Error('network'));
    await handleDelegation(context, 'd1');

    transcript.appendUser('もう一度');
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => {
        throw new Error('bad json');
      },
    } as unknown as Response);
    await handleDelegation(context, 'd2');

    expect(commentaryContents(sent)).toEqual([
      LIVE_CALL_FALLBACK_COMMENTARY.FAILURE,
      LIVE_CALL_FALLBACK_COMMENTARY.FAILURE,
    ]);
  });

  it('送ってから commentary を送るまでの時間を、計測に残す', async () => {
    const { context, transcript, fetchMock, metrics } = setup();
    transcript.appendUser('こんにちは');
    fetchMock.mockResolvedValue(jsonResponse({ text: 'やあ' }));

    await handleDelegation(context, 'd1');

    // send が時計を 100 進める。finish は send の後なので 100
    expect(metrics.snapshot('s', 'c', 5000)?.delegationLatenciesMs).toEqual([100]);
  });

  it('データチャネルが閉じていて送れなくても、例外にせず、計測は残す', async () => {
    const { context, transcript, fetchMock, metrics } = setup({
      send: () => {
        throw new Error('closed');
      },
    });
    transcript.appendUser('こんにちは');
    fetchMock.mockResolvedValue(jsonResponse({ text: 'やあ' }));

    await expect(handleDelegation(context, 'd1')).resolves.toBeUndefined();
    expect(metrics.snapshot('s', 'c', 5000)?.delegationLatenciesMs).toHaveLength(1);
  });
});
