import {
  NOTE_API_ERROR_MESSAGES,
  NoteNotFoundError,
  fetchNote,
  fetchNotes,
} from '@/lib/notes/api-client';

const mockFetch = jest.fn();
global.fetch = mockFetch as unknown as typeof fetch;

const okJson = (data: unknown) => ({ ok: true, json: async () => data });
const fail = (status = 500) => ({ ok: false, status, json: async () => ({}) });

beforeEach(() => jest.clearAllMocks());

describe('fetchNotes', () => {
  it('一覧を取得する', async () => {
    mockFetch.mockResolvedValueOnce(okJson({ notes: [{ id: 'x', title: 't' }] }));
    const result = await fetchNotes();
    expect(mockFetch).toHaveBeenCalledWith('/api/notes', expect.any(Object));
    expect(result).toEqual([{ id: 'x', title: 't' }]);
  });

  it('characterId を指定するとクエリに付与される', async () => {
    mockFetch.mockResolvedValueOnce(okJson({ notes: [{ id: 'y', title: 'u' }] }));
    const result = await fetchNotes('ageha');
    expect(mockFetch).toHaveBeenCalledWith('/api/notes?characterId=ageha', expect.any(Object));
    expect(result).toEqual([{ id: 'y', title: 'u' }]);
  });

  it('notes 欠落時は空配列', async () => {
    mockFetch.mockResolvedValueOnce(okJson({}));
    expect(await fetchNotes()).toEqual([]);
  });

  it('失敗時は LIST_FAILED を投げる', async () => {
    mockFetch.mockResolvedValueOnce(fail());
    await expect(fetchNotes()).rejects.toThrow(NOTE_API_ERROR_MESSAGES.LIST_FAILED);
  });
});

describe('fetchNote', () => {
  it('id をエンコードして詳細を取得する', async () => {
    mockFetch.mockResolvedValueOnce(okJson({ note: { id: 'abc', title: 't', body: 'b' } }));
    const result = await fetchNote('a/b');
    expect(mockFetch).toHaveBeenCalledWith('/api/notes/a%2Fb', expect.any(Object));
    expect(result).toEqual({ id: 'abc', title: 't', body: 'b' });
  });

  it('失敗時は DETAIL_FAILED を投げる', async () => {
    mockFetch.mockResolvedValueOnce(fail());
    const error = await fetchNote('abc').catch((e) => e);
    expect(error.message).toBe(NOTE_API_ERROR_MESSAGES.DETAIL_FAILED);
    expect(error).not.toBeInstanceOf(NoteNotFoundError);
  });

  it.each([404, 400])('%i のときは NoteNotFoundError を投げる', async (status) => {
    mockFetch.mockResolvedValueOnce(fail(status));
    const error = await fetchNote('abc').catch((e) => e);
    expect(error).toBeInstanceOf(NoteNotFoundError);
    expect(error.message).toBe(NOTE_API_ERROR_MESSAGES.NOT_FOUND);
  });
});
