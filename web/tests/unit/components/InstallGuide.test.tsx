import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import InstallGuide from '@/components/InstallGuide';
import { snoozeInstallGuide, detectPlatform } from '@/lib/pwa/standalone';
import { resetInstallPromptForTest, listenForInstallPrompt } from '@/lib/pwa/install-prompt';

jest.mock('@/lib/pwa/standalone', () => ({
  detectPlatform: jest.fn().mockReturnValue('ios'),
  snoozeInstallGuide: jest.fn(),
  snoozeNotificationPermission: jest.fn(),
}));

jest.mock('@/lib/pwa/messages', () => ({
  PWA_MESSAGES: {
    ANDROID_INSTALL_BUTTON: 'ホーム画面に追加する',
    SKIP: 'あとでね',
    INSTALL_UNAVAILABLE_HINT: 'ブラウザのメニューから「ホーム画面に追加」を選んでね',
  },
}));

const mockDetectPlatform = detectPlatform as jest.Mock;
const mockSnoozeInstallGuide = snoozeInstallGuide as jest.Mock;

beforeEach(() => {
  resetInstallPromptForTest();
  listenForInstallPrompt();
});

afterEach(() => {
  jest.clearAllMocks();
});

describe('InstallGuide（iOS）', () => {
  beforeEach(() => {
    mockDetectPlatform.mockReturnValue('ios');
  });

  it('iOS の手順案内が表示される', () => {
    render(<InstallGuide onSkip={jest.fn()} />);
    expect(screen.getByText('（共有ボタン）をタップ')).toBeInTheDocument();
    expect(screen.getByText('「ホーム画面に追加」を選んでね')).toBeInTheDocument();
  });

  it('Android のインストールボタンは表示されない', () => {
    render(<InstallGuide onSkip={jest.fn()} />);
    expect(screen.queryByText('ホーム画面に追加する')).not.toBeInTheDocument();
  });

  it('「あとでね」クリックで snoozeInstallGuide が呼ばれ onSkip が呼ばれる', () => {
    const onSkip = jest.fn();
    render(<InstallGuide onSkip={onSkip} />);
    fireEvent.click(screen.getByText('あとでね'));
    expect(mockSnoozeInstallGuide).toHaveBeenCalledTimes(1);
    expect(onSkip).toHaveBeenCalledTimes(1);
  });
});

describe('InstallGuide（Android）', () => {
  beforeEach(() => {
    mockDetectPlatform.mockReturnValue('android');
  });

  it('インストールボタンが表示される', () => {
    render(<InstallGuide onSkip={jest.fn()} />);
    expect(screen.getByText('ホーム画面に追加する')).toBeInTheDocument();
  });

  it('iOS 手順案内は表示されない', () => {
    render(<InstallGuide onSkip={jest.fn()} />);
    expect(screen.queryByText('（共有ボタン）をタップ')).not.toBeInTheDocument();
  });

  it('beforeinstallprompt なしでボタンを押すと手順の文を出し、onSkip も見送りの記録もしない', () => {
    const onSkip = jest.fn();
    render(<InstallGuide onSkip={onSkip} />);
    fireEvent.click(screen.getByText('ホーム画面に追加する'));
    expect(
      screen.getByText('ブラウザのメニューから「ホーム画面に追加」を選んでね')
    ).toBeInTheDocument();
    expect(onSkip).not.toHaveBeenCalled();
    expect(mockSnoozeInstallGuide).not.toHaveBeenCalled();
  });

  it('表示される前に発火したイベントでも prompt できる', async () => {
    const event = new Event('beforeinstallprompt');
    const prompt = jest.fn().mockResolvedValue(undefined);
    Object.assign(event, { prompt, userChoice: Promise.resolve({ outcome: 'dismissed' }) });
    window.dispatchEvent(event);

    render(<InstallGuide onSkip={jest.fn()} />);
    fireEvent.click(screen.getByText('ホーム画面に追加する'));

    await waitFor(() => expect(prompt).toHaveBeenCalledTimes(1));
  });

  it('beforeinstallprompt でインストール承認後に snooze と onSkip が呼ばれる', async () => {
    const onSkip = jest.fn();
    render(<InstallGuide onSkip={onSkip} />);

    const event = new Event('beforeinstallprompt');
    (event as unknown as { prompt: jest.Mock; userChoice: Promise<{ outcome: string }> }).prompt =
      jest.fn().mockResolvedValue(undefined);
    (
      event as unknown as { prompt: jest.Mock; userChoice: Promise<{ outcome: string }> }
    ).userChoice = Promise.resolve({ outcome: 'accepted' });
    window.dispatchEvent(event);

    fireEvent.click(screen.getByText('ホーム画面に追加する'));

    await waitFor(() => {
      expect(mockSnoozeInstallGuide).toHaveBeenCalledTimes(1);
      expect(onSkip).toHaveBeenCalledTimes(1);
    });
  });

  it('インストール拒否では snooze も onSkip も呼ばれない', async () => {
    const onSkip = jest.fn();
    render(<InstallGuide onSkip={onSkip} />);

    const event = new Event('beforeinstallprompt');
    (event as unknown as { prompt: jest.Mock; userChoice: Promise<{ outcome: string }> }).prompt =
      jest.fn().mockResolvedValue(undefined);
    (
      event as unknown as { prompt: jest.Mock; userChoice: Promise<{ outcome: string }> }
    ).userChoice = Promise.resolve({ outcome: 'dismissed' });
    window.dispatchEvent(event);

    fireEvent.click(screen.getByText('ホーム画面に追加する'));

    await waitFor(() => {
      expect(mockSnoozeInstallGuide).not.toHaveBeenCalled();
      expect(onSkip).not.toHaveBeenCalled();
    });
  });
});
