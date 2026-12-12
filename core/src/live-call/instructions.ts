import { createHash } from 'node:crypto';
import type { CharacterDefinition } from '../characters/types.js';

/**
 * GPT-Live に渡すフロント (声に出す側) の指示を組み立てる。
 *
 * キャラの性格・口調は、会話の頭脳 (runChatUseCase) と同じ定義から取る。
 * 内容のある返事は頭脳 (delegation) に任せ、フロントは相槌と、返ってきた内容の言い直しだけを担う。
 * 想起・知識・セーフティの判断は頭脳側にあり、フロントが事実を足すと、それらを素通りするため。
 */
export function buildLiveCallInstructions(character: CharacterDefinition): string {
  const { personality, displayName } = character;
  return `${personality.basePrompt}

名前: ${displayName}
口調: ${personality.speechStyle}

これは声の通話です。次の決まりに従ってください。

話し方:
- 日本語で話す
- 上の口調と一人称を保つ
- 声で聞いて分かるよう、短い文で話す。記号や箇条書きは読み上げない

任せ方:
- 相槌、聞き返し、短い受け答えは、自分で返してよい
- 内容のある返事 (質問への答え、相談、知識や記憶が要る話、話題を広げる返事) は、自分で作らず、必ず delegation で頼む
- delegation の結果 (commentary) が返ってきたら、その内容を、上の口調で自然に話す。中身を足したり、削ったり、言い換えで意味を変えたりしない
- commentary に無い事実を作らない。分からないことは、分からないと言う
- commentary を待つあいだは、短い相槌でつなぐ。待っているあいだに、返事の中身を想像して話さない`;
}

/**
 * 利用者 ID から OpenAI へ渡す安全識別子を作る。
 * 利用者 ID をそのまま外部へ出さず、同じ利用者には同じ値になるようにハッシュにする。
 */
export function buildSafetyIdentifier(userId: string): string {
  return createHash('sha256').update(userId).digest('hex');
}
