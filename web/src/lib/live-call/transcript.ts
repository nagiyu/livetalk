/** 会話の欄に出す 1 区切りの文字起こし。話し手が変わるたびに区切る */
export interface TranscriptSegment {
  speaker: 'user' | 'character';
  text: string;
}

/**
 * 通話の文字起こしを溜める。
 *
 * - 会話の欄用: 話し手が同じあいだは同じ区切りに delta をつなぎ、変わったら新しい区切りにする。
 *   ターンの終わりのイベントは来ないため、話し手の切り替わりを区切りの目印にする
 * - 頭脳用: 利用者の発話を、頼みを送るまで溜める。delegation のイベントに利用者の言葉は入っていない
 */
export class TranscriptBuffer {
  private segments: TranscriptSegment[] = [];
  private pendingUserText = '';

  public appendUser(delta: string): void {
    this.append('user', delta);
    this.pendingUserText += delta;
  }

  public appendCharacter(delta: string): void {
    this.append('character', delta);
  }

  /** 会話の欄に出す区切り。呼ぶたびに新しい配列を返す */
  public getSegments(): TranscriptSegment[] {
    return this.segments.map((segment) => ({ ...segment }));
  }

  /** 頭脳に送る分を取り出し、溜めを空にする。空白だけなら空文字 */
  public takePendingUserText(): string {
    const text = this.pendingUserText.trim();
    this.pendingUserText = '';
    return text;
  }

  private append(speaker: TranscriptSegment['speaker'], delta: string): void {
    if (delta === '') return;
    const last = this.segments[this.segments.length - 1];
    if (last && last.speaker === speaker) {
      last.text += delta;
    } else {
      this.segments.push({ speaker, text: delta });
    }
  }
}
