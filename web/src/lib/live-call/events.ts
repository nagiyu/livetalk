import { LIVE_CALL_COMMENTARY_CHUNK_CHARS } from './constants';

/** データチャネルで受けるイベントのうち、画面が扱うもの */
export type LiveServerEvent =
  | { type: 'session.started' }
  | { type: 'session.closed' }
  | { type: 'session.input_transcript.delta'; delta: string }
  | { type: 'session.output_transcript.delta'; delta: string }
  | { type: 'session.delegation.created'; delegationId: string }
  | { type: 'session.usage.updated'; seconds: number }
  | { type: 'session.paused' }
  | { type: 'session.resumed' }
  | { type: 'error'; message: string };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * データチャネルのメッセージを、画面が扱うイベントに変換する。
 * JSON でない、画面が扱わない種類、必要な項目が足りないものは null。
 */
export function parseServerEvent(raw: unknown): LiveServerEvent | null {
  if (typeof raw !== 'string') return null;
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isRecord(data) || typeof data.type !== 'string') return null;

  switch (data.type) {
    case 'session.started':
    case 'session.closed':
    case 'session.paused':
    case 'session.resumed':
      return { type: data.type };
    case 'session.input_transcript.delta':
    case 'session.output_transcript.delta':
      return typeof data.delta === 'string' ? { type: data.type, delta: data.delta } : null;
    case 'session.delegation.created': {
      const delegation = data.delegation;
      return isRecord(delegation) && typeof delegation.id === 'string' && delegation.id !== ''
        ? { type: data.type, delegationId: delegation.id }
        : null;
    }
    case 'session.usage.updated': {
      const usage = data.usage;
      return isRecord(usage) && typeof usage.seconds === 'number' && Number.isFinite(usage.seconds)
        ? { type: data.type, seconds: usage.seconds }
        : null;
    }
    case 'error': {
      const error = data.error;
      const message = isRecord(error) && typeof error.message === 'string' ? error.message : '';
      return { type: 'error', message };
    }
    default:
      return null;
  }
}

/** 画面がデータチャネルで送るイベント */
export type LiveClientEvent =
  | { type: 'session.close' }
  | {
      type: 'session.commentary.append' | 'session.instructions.append' | 'session.thinking.append';
      event_id: string;
      delegation_id: string;
      content: string;
    };

/** commentary のイベントを組み立てる */
export function buildCommentaryEvent(
  eventId: string,
  delegationId: string,
  content: string
): LiveClientEvent {
  return {
    type: 'session.commentary.append',
    event_id: eventId,
    delegation_id: delegationId,
    content,
  };
}

/** 以降の話し方の指示を足すイベントを組み立てる */
export function buildInstructionsEvent(
  eventId: string,
  delegationId: string,
  content: string
): LiveClientEvent {
  return {
    type: 'session.instructions.append',
    event_id: eventId,
    delegation_id: delegationId,
    content,
  };
}

/** 頼みの途中経過 (考えていること) を足すイベントを組み立てる */
export function buildThinkingEvent(
  eventId: string,
  delegationId: string,
  content: string
): LiveClientEvent {
  return {
    type: 'session.thinking.append',
    event_id: eventId,
    delegation_id: delegationId,
    content,
  };
}

/** 通話を終えるイベント */
export const SESSION_CLOSE_EVENT: LiveClientEvent = { type: 'session.close' };

/**
 * 長い文を、1 回の commentary の上限 (500 トークン) を超えない長さに分ける。
 *
 * 文の終わり (。！？改行) で区切り、1 文が長すぎるときだけ途中で切る。
 * 空白だけの文は捨てる。
 */
export function splitForCommentary(
  text: string,
  maxChars: number = LIVE_CALL_COMMENTARY_CHUNK_CHARS
): string[] {
  const trimmed = text.trim();
  if (trimmed === '') return [];

  const sentences = trimmed.match(/[^。！？!?\n]*[。！？!?]+|[^。！？!?\n]+/g) ?? [];
  const chunks: string[] = [];
  let current = '';
  const flush = () => {
    if (current.trim() !== '') chunks.push(current.trim());
    current = '';
  };

  for (const sentence of sentences) {
    if (sentence.length > maxChars) {
      flush();
      for (let i = 0; i < sentence.length; i += maxChars) {
        const piece = sentence.slice(i, i + maxChars);
        if (piece.trim() !== '') chunks.push(piece.trim());
      }
      continue;
    }
    if (current.length + sentence.length > maxChars) flush();
    current += sentence;
  }
  flush();
  return chunks;
}
