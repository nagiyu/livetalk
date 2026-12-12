import {
  CLIENT_LOG_EMPTY_MESSAGE,
  CLIENT_LOG_MAX_MESSAGE_LENGTH,
  reportClientError,
} from '@/lib/client-logger';

const mockFetch = jest.fn();
global.fetch = mockFetch;

beforeEach(() => {
  mockFetch.mockReset();
  mockFetch.mockResolvedValue({ ok: true, status: 204 });

  // matchMedia のデフォルト（standalone でない）
  window.matchMedia = jest.fn().mockReturnValue({ matches: false });

  // navigator.standalone をリセット
  Object.defineProperty(window.navigator, 'standalone', {
    value: undefined,
    configurable: true,
    writable: true,
  });
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('reportClientError', () => {
  it('fetch を POST /api/client-log に対して呼ぶ', () => {
    reportClientError('error', 'テストエラー', 'エラー詳細');

    expect(mockFetch).toHaveBeenCalledTimes(1);
    const [url, init] = mockFetch.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/client-log');
    expect(init.method).toBe('POST');
    expect(init.headers).toEqual({ 'Content-Type': 'application/json' });
  });

  it('正しいペイロードで fetch を呼ぶ', () => {
    reportClientError('warning', '音声エラー', 'decode failed', {
      screen: 'chat',
      audioContextState: 'suspended',
      sentenceReceived: 3,
    });

    const [, init] = mockFetch.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(init.body as string) as Record<string, unknown>;

    expect(body.severity).toBe('warning');
    expect(body.title).toBe('音声エラー');
    expect(body.message).toBe('decode failed');
    expect(typeof body.occurredAt).toBe('string');

    const ctx = body.context as Record<string, unknown>;
    expect(ctx.screen).toBe('chat');
    expect(ctx.audioContextState).toBe('suspended');
    expect(ctx.sentenceReceived).toBe(3);
  });

  it('context を省略しても fetch を呼ぶ', () => {
    reportClientError('critical', 'タイトル', 'メッセージ');

    expect(mockFetch).toHaveBeenCalledTimes(1);
    const [, init] = mockFetch.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(init.body as string) as Record<string, unknown>;
    expect(body.severity).toBe('critical');
  });

  it('fetch 失敗は握りつぶされてアプリを止めない', async () => {
    mockFetch.mockRejectedValueOnce(new Error('network error'));

    expect(() => reportClientError('error', 'タイトル', 'メッセージ')).not.toThrow();
    // Promise 内のエラーが uncaught rejection にならないことを確認するため少し待つ
    await Promise.resolve();
  });

  it('baseContext に userAgent と standalone が含まれる', () => {
    Object.defineProperty(window.navigator, 'userAgent', {
      value: 'TestAgent/1.0',
      configurable: true,
    });
    window.matchMedia = jest.fn().mockReturnValue({ matches: false });

    reportClientError('error', 'タイトル', 'メッセージ');

    const [, init] = mockFetch.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(init.body as string) as Record<string, unknown>;
    const ctx = body.context as Record<string, unknown>;
    expect(ctx.userAgent).toBe('TestAgent/1.0');
    expect(ctx.standalone).toBe(false);
  });

  it('standalone: matchMedia が true のとき standalone: true になる', () => {
    window.matchMedia = jest.fn().mockReturnValue({ matches: true });

    reportClientError('error', 'タイトル', 'メッセージ');

    const [, init] = mockFetch.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(init.body as string) as Record<string, unknown>;
    const ctx = body.context as Record<string, unknown>;
    expect(ctx.standalone).toBe(true);
  });

  it('standalone: navigator.standalone が true のとき standalone: true になる', () => {
    window.matchMedia = jest.fn().mockReturnValue({ matches: false });
    Object.defineProperty(window.navigator, 'standalone', {
      value: true,
      configurable: true,
    });

    reportClientError('error', 'タイトル', 'メッセージ');

    const [, init] = mockFetch.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(init.body as string) as Record<string, unknown>;
    const ctx = body.context as Record<string, unknown>;
    expect(ctx.standalone).toBe(true);
  });

  it('matchMedia が undefined でも例外を投げず standalone: false になる', () => {
    // @ts-expect-error テスト用
    window.matchMedia = undefined;

    expect(() => reportClientError('error', 'タイトル', 'メッセージ')).not.toThrow();
    const [, init] = mockFetch.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(init.body as string) as Record<string, unknown>;
    const ctx = body.context as Record<string, unknown>;
    expect(ctx.standalone).toBe(false);

    // restore
    window.matchMedia = jest.fn().mockReturnValue({ matches: false });
  });

  it('渡した context が baseContext にマージされる', () => {
    reportClientError('warning', 'タイトル', 'メッセージ', {
      screen: 'chat',
      streamDone: true,
    });

    const [, init] = mockFetch.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(init.body as string) as Record<string, unknown>;
    const ctx = body.context as Record<string, unknown>;
    expect(ctx.screen).toBe('chat');
    expect(ctx.streamDone).toBe(true);
    // baseContext のキーも入っている
    expect('userAgent' in ctx).toBe(true);
  });

  it('occurredAt が ISO 8601 形式でペイロードに含まれる', () => {
    const before = Date.now();
    reportClientError('error', 'タイトル', 'メッセージ');
    const after = Date.now();

    const [, init] = mockFetch.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(init.body as string) as Record<string, unknown>;
    const ts = new Date(body.occurredAt as string).getTime();
    expect(ts).toBeGreaterThanOrEqual(before);
    expect(ts).toBeLessThanOrEqual(after);
  });
});

describe('reportClientError: 例外の項目', () => {
  function sentContext(): Record<string, unknown> {
    const [, init] = mockFetch.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(init.body as string) as Record<string, unknown>;
    return body.context as Record<string, unknown>;
  }

  it('Error を渡すと errorName / errorMessage / errorStack が付き、stack は付かない', () => {
    const error = new TypeError('壊れた');

    reportClientError('error', 'タイトル', 'メッセージ', { screen: 'chat' }, { error });

    const ctx = sentContext();
    expect(ctx.errorName).toBe('TypeError');
    expect(ctx.errorMessage).toBe('壊れた');
    expect(ctx.errorStack).toBe(error.stack);
    expect(ctx.screen).toBe('chat');
    expect('stack' in ctx).toBe(false);
  });

  it('Error 以外を渡すと typeof が errorName になり errorStack は付かない', () => {
    reportClientError('error', 'タイトル', 'メッセージ', undefined, { error: '文字列' });

    const ctx = sentContext();
    expect(ctx.errorName).toBe('string');
    expect(ctx.errorMessage).toBe('文字列');
    expect('errorStack' in ctx).toBe(false);
  });

  it('例外を渡さないと 3 項目は付かない', () => {
    reportClientError('error', 'タイトル', 'メッセージ', { screen: 'chat' });

    const ctx = sentContext();
    expect('errorName' in ctx).toBe(false);
    expect('errorMessage' in ctx).toBe(false);
    expect('errorStack' in ctx).toBe(false);
  });

  it('呼び出し元の context では 3 項目を上書きできない', () => {
    const error = new Error('本物');

    reportClientError(
      'error',
      'タイトル',
      'メッセージ',
      { errorName: '偽', errorMessage: '偽', errorStack: '偽' },
      { error }
    );

    const ctx = sentContext();
    expect(ctx.errorName).toBe('Error');
    expect(ctx.errorMessage).toBe('本物');
    expect(ctx.errorStack).toBe(error.stack);
  });
});

describe('reportClientError: message の長さ', () => {
  function sentMessage(): string {
    const [, init] = mockFetch.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(init.body as string) as Record<string, unknown>;
    return body.message as string;
  }

  it('上限ちょうどの message はそのまま送る', () => {
    const message = 'あ'.repeat(CLIENT_LOG_MAX_MESSAGE_LENGTH);

    reportClientError('error', 'タイトル', message);

    expect(sentMessage()).toBe(message);
  });

  it('上限を超える message は、上限の長さに切り詰めて末尾に … を付ける', () => {
    const message = 'あ'.repeat(CLIENT_LOG_MAX_MESSAGE_LENGTH + 1);

    reportClientError('error', 'タイトル', message);

    const sent = sentMessage();
    expect(sent).toHaveLength(CLIENT_LOG_MAX_MESSAGE_LENGTH);
    expect(sent).toBe('あ'.repeat(CLIENT_LOG_MAX_MESSAGE_LENGTH - 1) + '…');
  });

  it('切れ目がサロゲートペアの間に当たるときは、ペアごと落とす', () => {
    // 切れ目 (上限 - 1) の直前に、サロゲートペアの前半が来るように並べる
    const message = 'a'.repeat(CLIENT_LOG_MAX_MESSAGE_LENGTH - 2) + '😀'.repeat(10);

    reportClientError('error', 'タイトル', message);

    expect(sentMessage()).toBe('a'.repeat(CLIENT_LOG_MAX_MESSAGE_LENGTH - 2) + '…');
  });

  it('切り詰めても、例外の文の全体は context の errorMessage に残る', () => {
    const long = 'x'.repeat(CLIENT_LOG_MAX_MESSAGE_LENGTH * 2);

    reportClientError('error', 'タイトル', long, undefined, { error: new Error(long) });

    const [, init] = mockFetch.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(init.body as string) as Record<string, unknown>;
    expect((body.context as Record<string, unknown>).errorMessage).toBe(long);
  });

  it('空の message は代わりの文で送る', () => {
    reportClientError('error', 'タイトル', '');

    expect(sentMessage()).toBe(CLIENT_LOG_EMPTY_MESSAGE);
  });
});
