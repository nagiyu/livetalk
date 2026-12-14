import { TranscriptBuffer } from '@/lib/live-call/transcript';

describe('TranscriptBuffer', () => {
  it('同じ話し手の delta は同じ区切りにつなぎ、話し手が変わると新しい区切りにする', () => {
    const buffer = new TranscriptBuffer();
    buffer.appendUser('こん');
    buffer.appendUser('にちは');
    buffer.appendCharacter('やあ');
    buffer.appendCharacter('！');
    buffer.appendUser('元気?');

    expect(buffer.getSegments()).toEqual([
      { speaker: 'user', text: 'こんにちは' },
      { speaker: 'character', text: 'やあ！' },
      { speaker: 'user', text: '元気?' },
    ]);
  });

  it('空の delta は無視する', () => {
    const buffer = new TranscriptBuffer();
    buffer.appendUser('');
    buffer.appendCharacter('');
    expect(buffer.getSegments()).toEqual([]);
  });

  it('取り出した区切りを書き換えても、溜めた中身は変わらない', () => {
    const buffer = new TranscriptBuffer();
    buffer.appendUser('a');
    buffer.getSegments()[0].text = 'x';
    expect(buffer.getSegments()[0].text).toBe('a');
  });

  it('頭脳へ送る分は、利用者の発話だけを溜め、取り出すと空になる', () => {
    const buffer = new TranscriptBuffer();
    buffer.appendUser(' 今日');
    buffer.appendCharacter('キャラの発話');
    buffer.appendUser('は晴れ ');

    expect(buffer.takePendingUserText()).toBe('今日は晴れ');
    expect(buffer.takePendingUserText()).toBe('');
  });

  it('頭脳へ送る分を取り出しても、会話の欄の区切りは残る', () => {
    const buffer = new TranscriptBuffer();
    buffer.appendUser('こんにちは');
    buffer.takePendingUserText();
    expect(buffer.getSegments()).toEqual([{ speaker: 'user', text: 'こんにちは' }]);
  });

  it('空白だけなら空文字', () => {
    const buffer = new TranscriptBuffer();
    buffer.appendUser('  ');
    expect(buffer.takePendingUserText()).toBe('');
  });
});
