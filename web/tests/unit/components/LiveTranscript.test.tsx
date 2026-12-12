import { render, screen } from '@testing-library/react';
import LiveTranscript from '@/components/LiveTranscript';

describe('LiveTranscript', () => {
  it('状態と、利用者とキャラの文字起こしを出す', () => {
    render(
      <LiveTranscript
        characterId="ageha"
        statusLabel="通話中"
        segments={[
          { speaker: 'user', text: 'こんにちは' },
          { speaker: 'character', text: 'やあ' },
        ]}
      />
    );
    expect(screen.getByTestId('live-call-status')).toHaveTextContent('通話中');
    expect(screen.getByTestId('live-transcript-user')).toHaveTextContent('あなた');
    expect(screen.getByTestId('live-transcript-user')).toHaveTextContent('こんにちは');
    expect(screen.getByTestId('live-transcript-character')).toHaveTextContent('アゲハ');
    expect(screen.getByTestId('live-transcript-character')).toHaveTextContent('やあ');
  });

  it('文字起こしがまだなければ、案内を出す', () => {
    render(<LiveTranscript segments={[]} statusLabel="つないでいる" />);
    expect(screen.getByText('話しかけると、ここに文字で出ます。')).toBeInTheDocument();
  });
});
