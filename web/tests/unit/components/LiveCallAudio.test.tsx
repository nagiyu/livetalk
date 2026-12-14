import { render, screen } from '@testing-library/react';
import LiveCallAudio from '@/components/LiveCallAudio';

describe('LiveCallAudio', () => {
  it('autoplay の audio 要素に、受けた音声を付け、外すと外す', () => {
    const stream = {} as MediaStream;
    const { rerender, unmount } = render(<LiveCallAudio stream={stream} />);
    const audio = screen.getByTestId('live-call-audio') as HTMLAudioElement;
    expect(audio.autoplay).toBe(true);
    expect(audio.srcObject).toBe(stream);

    rerender(<LiveCallAudio stream={null} />);
    expect(audio.srcObject).toBeNull();
    unmount();
  });
});
