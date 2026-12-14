import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import LiveCallButton from '@/components/LiveCallButton';

describe('LiveCallButton', () => {
  it('通話の前は「通話する」を出し、押すと onStart を呼ぶ', async () => {
    const onStart = jest.fn();
    render(<LiveCallButton inCall={false} onStart={onStart} onStop={jest.fn()} />);
    await userEvent.click(screen.getByTestId('live-call-start'));
    expect(onStart).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('live-call-stop')).not.toBeInTheDocument();
  });

  it('始められないときは「通話する」を押せない', () => {
    render(<LiveCallButton inCall={false} disabled onStart={jest.fn()} onStop={jest.fn()} />);
    expect(screen.getByTestId('live-call-start')).toBeDisabled();
  });

  it('通話のあいだは「切る」を出し、押すと onStop を呼ぶ', async () => {
    const onStop = jest.fn();
    render(<LiveCallButton inCall onStart={jest.fn()} onStop={onStop} />);
    await userEvent.click(screen.getByTestId('live-call-stop'));
    expect(onStop).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('live-call-start')).not.toBeInTheDocument();
  });
});
