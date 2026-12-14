import { jst } from '../../helpers/jst.js';
import { buildExplorationAnglePrompt } from '../../../src/research/exploration-angle.prompt.js';

describe('buildExplorationAnglePrompt', () => {
  const base = {
    subject: 'ボカロ',
    canonicalSummary: 'ボーカロイド楽曲',
    selfFactTexts: ['ボカロが好き', '最近ライブに行った'],
    knownWebFactTexts: ['新曲が公開された'],
    recentAngles: ['ボカロ 新作'],
    otherRecentAngles: ['n-buna 楽曲提供 2026'],
    today: jst(2026, 0, 5),
  };

  it('system と user のメッセージを返し、user に材料が入る', () => {
    const messages = buildExplorationAnglePrompt(base);

    expect(messages.map((m) => m.role)).toEqual(['system', 'user']);
    const user = messages[1].content;
    expect(user).toContain('2026-01-05');
    expect(user).toContain('ボカロ');
    expect(user).toContain('ボーカロイド楽曲');
    expect(user).toContain('- ボカロが好き');
    expect(user).toContain('- 最近ライブに行った');
    expect(user).toContain('- 新曲が公開された');
    expect(user).toContain('- ボカロ 新作');
    expect(user).toContain('# ほかの話題で最近探索した角度\n- n-buna 楽曲提供 2026');
  });

  it('system に一歩広げる指示と重複回避の指示が入る', () => {
    const system = buildExplorationAnglePrompt(base)[0].content;

    expect(system).toContain('一歩広げた');
    expect(system).toContain('重ならない');
    expect(system).toContain('外れてもかまいません');
    expect(system).toContain('ほかの話題で最近探索した角度');
    expect(system).toContain('年や季節など一部の語だけを替えたもの');
  });

  it('system に気分・体調の話題から気分転換へ広げる指示が入る', () => {
    const system = buildExplorationAnglePrompt(base)[0].content;

    expect(system).toContain('気分・体調・悩み');
    expect(system).toContain('気分転換になる軽い話題');
  });

  it('材料が空のときは (なし) と表示する', () => {
    const user = buildExplorationAnglePrompt({
      ...base,
      canonicalSummary: '',
      selfFactTexts: [],
      knownWebFactTexts: [],
      recentAngles: [],
      otherRecentAngles: [],
    })[1].content;

    expect(user.match(/\(なし\)/g)).toHaveLength(5);
  });
});
