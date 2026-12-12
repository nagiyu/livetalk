import React, { Suspense } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import NoteDetailPage from '@/app/notes/[id]/page';
import { NOTE_API_ERROR_MESSAGES, NoteNotFoundError, fetchNote } from '@/lib/notes/api-client';

jest.mock('@/lib/notes/api-client', () => {
  const actual = jest.requireActual('@/lib/notes/api-client');
  return { ...actual, fetchNote: jest.fn() };
});

jest.mock('@/components/NoteMarkdown', () => ({
  __esModule: true,
  default: ({ content }: { content: string }) => <div>{content}</div>,
}));

const mockFetchNote = fetchNote as jest.MockedFunction<typeof fetchNote>;

async function renderPage() {
  await act(async () => {
    render(
      <Suspense fallback={null}>
        <NoteDetailPage params={Promise.resolve({ id: 'abc' })} />
      </Suspense>
    );
  });
}

beforeEach(() => jest.clearAllMocks());

describe('NoteDetailPage', () => {
  it('見つからないときは文言だけを出し、再読み込みは出さない', async () => {
    mockFetchNote.mockRejectedValue(new NoteNotFoundError());
    await renderPage();
    expect(await screen.findByText(NOTE_API_ERROR_MESSAGES.NOT_FOUND)).toBeInTheDocument();
    expect(screen.queryByText('もう一度読み込む')).not.toBeInTheDocument();
  });

  it('それ以外の失敗は文言と再読み込みを出し、押すとやり直す', async () => {
    mockFetchNote.mockRejectedValueOnce(new Error(NOTE_API_ERROR_MESSAGES.DETAIL_FAILED));
    mockFetchNote.mockResolvedValueOnce({
      id: 'abc',
      subject: '主題',
      headline: '本文',
      sharedAt: 0,
    } as never);
    await renderPage();
    expect(await screen.findByText(NOTE_API_ERROR_MESSAGES.DETAIL_FAILED)).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByText('もう一度読み込む'));
    });
    expect(await screen.findByText('主題')).toBeInTheDocument();
    expect(mockFetchNote).toHaveBeenCalledTimes(2);
  });
});
