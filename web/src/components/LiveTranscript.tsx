'use client';

import { Box, Paper, Typography } from '@mui/material';
import { getCharacterDisplay } from '@/lib/characters/client-profiles';
import type { TranscriptSegment } from '@/lib/live-call/transcript';

export interface LiveTranscriptProps {
  segments: TranscriptSegment[];
  /** 表示中のキャラクター ID。吹き出しのラベルに使う */
  characterId?: string;
  /** 通話の状態の表示 (つないでいる / 通話中 / 待機 / 切れた) */
  statusLabel: string;
}

/**
 * 通話の文字起こしを、会話の欄に出す。
 * 利用者とキャラクターの吹き出しは、チャットの `ResponseDisplay` と同じ見た目にする。
 */
export default function LiveTranscript({
  segments,
  characterId,
  statusLabel,
}: LiveTranscriptProps) {
  const { shortName } = getCharacterDisplay(characterId);

  return (
    <Box
      sx={{ width: '100%', display: 'flex', flexDirection: 'column', gap: 1 }}
      role="log"
      aria-live="polite"
      data-testid="live-transcript"
    >
      <Typography variant="caption" color="text.secondary" data-testid="live-call-status">
        {statusLabel}
      </Typography>
      {segments.length === 0 && (
        <Paper variant="outlined" sx={{ p: 2, backgroundColor: 'background.paper' }}>
          <Typography variant="body2" color="text.secondary">
            話しかけると、ここに文字で出ます。
          </Typography>
        </Paper>
      )}
      {segments.map((segment, index) => (
        <Paper
          key={index}
          variant="outlined"
          sx={{
            p: 1.5,
            backgroundColor: segment.speaker === 'user' ? 'action.hover' : 'background.paper',
          }}
          data-testid={`live-transcript-${segment.speaker}`}
        >
          <Typography variant="caption" color="text.secondary">
            {segment.speaker === 'user' ? 'あなた' : shortName}
          </Typography>
          <Typography variant="body2">{segment.text}</Typography>
        </Paper>
      ))}
    </Box>
  );
}
