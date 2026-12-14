/**
 * HomePageClient の通話まわりのユニットテスト。
 * 通話できるキャラのときだけ「通話する」「切る」が出て、できないキャラでは画面が変わらないことを確かめる。
 */

import { TextEncoder, TextDecoder } from 'util';
import { ReadableStream } from 'stream/web';
Object.assign(global, { TextEncoder, TextDecoder, ReadableStream });

import React from 'react';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { HomePageClient } from '@/app/HomePageClient';
import type { UseLiveCallResult } from '@/lib/live-call/useLiveCall';

jest.mock('@/components/CharacterCanvas', () => ({
  __esModule: true,
  default: jest.fn(
    ({ mediaStream, statusText }: { mediaStream?: unknown; statusText?: string }) => (
      <div
        data-testid="character-canvas"
        data-has-stream={mediaStream ? 'yes' : 'no'}
        data-status={statusText}
      />
    )
  ),
}));
jest.mock('@/components/ConsentModal', () => ({ __esModule: true, default: jest.fn(() => null) }));
jest.mock('@/components/SafetyModal', () => ({
  __esModule: true,
  default: jest.fn(({ open }: { open: boolean }) =>
    open ? <div data-testid="safety-open" /> : null
  ),
}));
jest.mock('@/components/InstallGuide', () => ({ __esModule: true, default: jest.fn(() => null) }));
jest.mock('@/components/NotificationPermission', () => ({
  __esModule: true,
  default: jest.fn(() => null),
}));
jest.mock('@/components/CharacterSelectButton', () => ({
  __esModule: true,
  default: jest.fn(({ disabled }: { disabled?: boolean }) => (
    <button data-testid="character-select" disabled={disabled} />
  )),
}));

jest.mock('next-auth/react', () => ({
  useSession: jest.fn(() => ({ data: null, status: 'unauthenticated' })),
  SessionProvider: ({ children }: { children: React.ReactNode }) => children,
}));
jest.mock('next/navigation', () => ({
  useSearchParams: jest.fn(() => ({
    get: jest.fn().mockReturnValue(null),
    has: jest.fn().mockReturnValue(false),
    toString: () => '',
  })),
  useRouter: jest.fn(() => ({ replace: jest.fn() })),
  usePathname: jest.fn(() => '/'),
}));
jest.mock('@/lib/pwa/standalone', () => ({
  isStandalone: jest.fn().mockReturnValue(false),
  shouldShowInstallGuide: jest.fn().mockReturnValue(false),
  shouldShowNotificationPermission: jest.fn().mockReturnValue(false),
  snoozeInstallGuide: jest.fn(),
  snoozeNotificationPermission: jest.fn(),
}));

let mockCharacterId = 'ageha-live';
jest.mock('@/lib/characters/CharacterContext', () => ({
  useCharacter: jest.fn(() => ({ characterId: mockCharacterId, setCharacterId: jest.fn() })),
  CharacterProvider: ({ children }: { children: React.ReactNode }) => children,
}));

const mockStart = jest.fn();
const mockStop = jest.fn();
const mockCloseSafety = jest.fn();
let mockLiveCall: UseLiveCallResult;
let capturedOptions: { onConsentRequired?: () => void } | undefined;
jest.mock('@/lib/live-call/useLiveCall', () => ({
  useLiveCall: jest.fn((options: { onConsentRequired?: () => void }) => {
    capturedOptions = options;
    return mockLiveCall;
  }),
}));

function liveCallState(overrides: Partial<UseLiveCallResult> = {}): UseLiveCallResult {
  return {
    status: 'idle',
    segments: [],
    errorMessage: null,
    remoteStream: null,
    safetyResources: null,
    consentRequired: false,
    inCall: false,
    start: mockStart,
    stop: mockStop,
    closeSafety: mockCloseSafety,
    ...overrides,
  };
}

function setupFetchMocks() {
  global.fetch = jest.fn().mockImplementation((url: string) => {
    if (url === '/api/consent') {
      return Promise.resolve({ ok: true, json: () => Promise.resolve({ consented: true }) });
    }
    if (url.startsWith('/api/lifecycle')) {
      return Promise.resolve({ ok: true, json: () => Promise.resolve({ state: 'awake' }) });
    }
    if (url === '/api/push/pending') {
      return Promise.resolve({ ok: true, json: () => Promise.resolve([]) });
    }
    if (url === '/api/study-status') {
      return Promise.resolve({ ok: true, json: () => Promise.resolve({ state: 'hidden' }) });
    }
    return Promise.resolve({ ok: false });
  });
}

beforeEach(() => {
  mockCharacterId = 'ageha-live';
  mockLiveCall = liveCallState();
  mockStart.mockResolvedValue(undefined);
  mockStop.mockResolvedValue(undefined);
  setupFetchMocks();
});

afterEach(() => {
  jest.clearAllMocks();
});

async function renderHome() {
  render(<HomePageClient authUrl="http://auth.test" />);
  await waitFor(() => expect(screen.getByRole('textbox')).toBeInTheDocument());
}

describe('通話できるキャラ', () => {
  it('「通話する」を出し、押すと通話を始める', async () => {
    await renderHome();
    const button = await screen.findByTestId('live-call-start');
    await waitFor(() => expect(button).toBeEnabled());
    await userEvent.click(button);
    await waitFor(() => expect(mockStart).toHaveBeenCalledTimes(1));
    expect(screen.getByTestId('live-call-audio')).toBeInTheDocument();
  });

  it('同意の確認が終わるまでは、「通話する」を押せない', async () => {
    global.fetch = jest.fn().mockImplementation(() => new Promise(() => undefined));
    render(<HomePageClient authUrl="http://auth.test" />);
    expect(await screen.findByTestId('live-call-start')).toBeDisabled();
  });

  it('通話のあいだは「切る」を出し、押すと切る。文字起こしを出し、テキストの入力を止める', async () => {
    mockLiveCall = liveCallState({
      status: 'active',
      inCall: true,
      segments: [
        { speaker: 'user', text: 'こんにちは' },
        { speaker: 'character', text: 'やあ' },
      ],
    });
    await renderHome();

    await userEvent.click(screen.getByTestId('live-call-stop'));
    expect(mockStop).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('live-call-start')).not.toBeInTheDocument();
    expect(screen.getByTestId('live-transcript')).toBeInTheDocument();
    expect(screen.getByTestId('live-transcript-user')).toHaveTextContent('こんにちは');
    expect(screen.getByTestId('live-call-status')).toHaveTextContent('通話中');
    expect(screen.queryByTestId('response-display')).not.toBeInTheDocument();
    expect(screen.getByTestId('character-select')).toBeDisabled();
    expect(screen.getByRole('textbox')).toBeDisabled();
    expect(screen.getByTestId('character-canvas')).toHaveAttribute('data-status', '通話中');
  });

  it('受けている音声を、キャラの描画へ渡す', async () => {
    mockLiveCall = liveCallState({
      status: 'active',
      inCall: true,
      remoteStream: {} as MediaStream,
    });
    await renderHome();
    expect(screen.getByTestId('character-canvas')).toHaveAttribute('data-has-stream', 'yes');
  });

  it('待機のときは待機と表示する', async () => {
    mockLiveCall = liveCallState({ status: 'standby', inCall: true });
    await renderHome();
    expect(screen.getByTestId('live-call-status')).toHaveTextContent('待機 (standby)');
  });

  it('切れたあとは、文字起こしと状態を残し、また「通話する」を出す。エラーも出す', async () => {
    mockLiveCall = liveCallState({
      status: 'ended',
      errorMessage: 'マイクを使えませんでした',
      segments: [{ speaker: 'user', text: 'こんにちは' }],
    });
    await renderHome();
    expect(screen.getByTestId('live-call-status')).toHaveTextContent('切れた');
    expect(screen.getByTestId('live-transcript-user')).toBeInTheDocument();
    expect(screen.getByTestId('live-call-start')).toBeInTheDocument();
    expect(screen.getByTestId('live-call-error')).toHaveTextContent('マイクを使えませんでした');
  });

  it('セーフティの相談先があれば、ダイアログを出す', async () => {
    mockLiveCall = liveCallState({
      status: 'active',
      inCall: true,
      safetyResources: [
        { name: '窓口', description: '説明', phone: '0120', url: 'https://example.com' },
      ],
    });
    await renderHome();
    expect(screen.getByTestId('safety-open')).toBeInTheDocument();
  });

  it('同意が要るときの通知を、同意の確認につなぐ', async () => {
    await renderHome();
    expect(capturedOptions?.onConsentRequired).toEqual(expect.any(Function));
    await act(async () => {
      capturedOptions?.onConsentRequired?.();
    });
    await waitFor(() => expect(global.fetch).toHaveBeenCalledWith('/api/consent'));
  });
});

describe('通話できないキャラ', () => {
  it('通話のボタン・音声・文字起こし・エラーを出さない。入力は通話の影響を受けない', async () => {
    mockCharacterId = 'hiyori';
    mockLiveCall = liveCallState({ status: 'ended', errorMessage: '残り', inCall: false });
    await renderHome();
    expect(screen.queryByTestId('live-call-start')).not.toBeInTheDocument();
    expect(screen.queryByTestId('live-call-stop')).not.toBeInTheDocument();
    expect(screen.queryByTestId('live-call-audio')).not.toBeInTheDocument();
    expect(screen.queryByTestId('live-transcript')).not.toBeInTheDocument();
    expect(screen.queryByTestId('live-call-error')).not.toBeInTheDocument();
    expect(screen.getByTestId('response-display')).toBeInTheDocument();
    expect(screen.getByTestId('character-canvas')).toHaveAttribute('data-status', '待機中');
  });
});
