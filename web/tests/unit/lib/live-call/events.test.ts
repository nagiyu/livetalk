import {
  buildCommentaryEvent,
  buildInstructionsEvent,
  buildThinkingEvent,
  parseServerEvent,
  SESSION_CLOSE_EVENT,
  splitForCommentary,
} from '@/lib/live-call/events';
import {
  LIVE_CALL_COMMENTARY_CHUNK_CHARS,
  LIVE_CALL_MAX_COMMENTARY_TOKENS,
} from '@/lib/live-call/constants';

describe('parseServerEvent', () => {
  it.each(['session.started', 'session.closed', 'session.paused', 'session.resumed'])(
    '%s を読む',
    (type) => {
      expect(parseServerEvent(JSON.stringify({ type }))).toEqual({ type });
    }
  );

  it('文字起こしの delta を読む', () => {
    expect(
      parseServerEvent(
        JSON.stringify({
          type: 'session.input_transcript.delta',
          delta: 'こん',
          start_ms: 0,
          end_ms: 100,
        })
      )
    ).toEqual({ type: 'session.input_transcript.delta', delta: 'こん' });
    expect(
      parseServerEvent(JSON.stringify({ type: 'session.output_transcript.delta', delta: 'やあ' }))
    ).toEqual({ type: 'session.output_transcript.delta', delta: 'やあ' });
  });

  it('delta が文字列でなければ null', () => {
    expect(
      parseServerEvent(JSON.stringify({ type: 'session.input_transcript.delta', delta: 1 }))
    ).toBeNull();
  });

  it('delegation の ID を読む', () => {
    expect(
      parseServerEvent(
        JSON.stringify({ type: 'session.delegation.created', delegation: { id: 'd1' } })
      )
    ).toEqual({ type: 'session.delegation.created', delegationId: 'd1' });
  });

  it.each([
    { type: 'session.delegation.created' },
    { type: 'session.delegation.created', delegation: {} },
    { type: 'session.delegation.created', delegation: { id: '' } },
  ])('ID のない delegation は null (%j)', (event) => {
    expect(parseServerEvent(JSON.stringify(event))).toBeNull();
  });

  it('usage の累計を読む', () => {
    expect(
      parseServerEvent(JSON.stringify({ type: 'session.usage.updated', usage: { seconds: 12.5 } }))
    ).toEqual({ type: 'session.usage.updated', seconds: 12.5 });
  });

  it.each([
    { type: 'session.usage.updated' },
    { type: 'session.usage.updated', usage: { seconds: 'x' } },
  ])('秒数のない usage は null (%j)', (event) => {
    expect(parseServerEvent(JSON.stringify(event))).toBeNull();
  });

  it('error のメッセージを読む。なくても error として返す', () => {
    expect(parseServerEvent(JSON.stringify({ type: 'error', error: { message: 'x' } }))).toEqual({
      type: 'error',
      message: 'x',
    });
    expect(parseServerEvent(JSON.stringify({ type: 'error' }))).toEqual({
      type: 'error',
      message: '',
    });
  });

  it.each([
    ['文字列でない', 1],
    ['JSON でない', 'not json'],
    ['オブジェクトでない', '[1]'],
    ['type がない', '{}'],
    ['扱わない種類', JSON.stringify({ type: 'session.commentary.appended' })],
  ])('%s は null', (_name, raw) => {
    expect(parseServerEvent(raw)).toBeNull();
  });
});

describe('送るイベントの組み立て', () => {
  it('commentary・instructions・thinking は同じ形で、type だけが違う', () => {
    expect(buildCommentaryEvent('e1', 'd1', '本文')).toEqual({
      type: 'session.commentary.append',
      event_id: 'e1',
      delegation_id: 'd1',
      content: '本文',
    });
    expect(buildInstructionsEvent('e2', 'd1', '指示').type).toBe('session.instructions.append');
    expect(buildThinkingEvent('e3', 'd1', '考え中').type).toBe('session.thinking.append');
  });

  it('終わりのイベント', () => {
    expect(SESSION_CLOSE_EVENT).toEqual({ type: 'session.close' });
  });
});

describe('splitForCommentary', () => {
  it('上限の見積もりは 500 トークンを超えない', () => {
    expect(LIVE_CALL_COMMENTARY_CHUNK_CHARS).toBeLessThan(LIVE_CALL_MAX_COMMENTARY_TOKENS);
  });

  it('空・空白だけなら空の配列', () => {
    expect(splitForCommentary('')).toEqual([]);
    expect(splitForCommentary('  \n ')).toEqual([]);
  });

  it('短い文は 1 つのまま返す', () => {
    expect(splitForCommentary('こんにちは。元気？')).toEqual(['こんにちは。元気？']);
  });

  it('文の終わりで区切り、上限を超えない', () => {
    const sentence = 'あ'.repeat(40) + '。';
    const text = sentence.repeat(10);
    const chunks = splitForCommentary(text, 100);
    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) {
      expect(chunk.length).toBeLessThanOrEqual(100);
      expect(chunk.endsWith('。')).toBe(true);
    }
    expect(chunks.join('')).toBe(text);
  });

  it('1 文が上限より長いときは途中で切る', () => {
    const chunks = splitForCommentary('あ'.repeat(250), 100);
    expect(chunks.map((chunk) => chunk.length)).toEqual([100, 100, 50]);
  });

  it('長い文の前に溜まっていた分は、先に出す', () => {
    const chunks = splitForCommentary('はい。' + 'あ'.repeat(150), 100);
    expect(chunks).toEqual(['はい。', 'あ'.repeat(100), 'あ'.repeat(50)]);
  });

  it('終わりの記号がない文も落とさない', () => {
    expect(splitForCommentary('はい。そうだね')).toEqual(['はい。そうだね']);
  });

  it('改行で区切る', () => {
    expect(splitForCommentary('一行目\n二行目', 4)).toEqual(['一行目', '二行目']);
  });

  it('分割の結果が空白だけの片は捨てる', () => {
    expect(splitForCommentary(' '.repeat(5) + 'あ', 2)).toEqual(['あ']);
  });
});
