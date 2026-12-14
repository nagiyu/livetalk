/**
 * @jest-environment node
 */
import {
  getDecisionClient,
  getLLMClient,
  setDecisionClientForTesting,
  setLLMClientForTesting,
} from '@/lib/server/llm';
import type { IDecisionClient, ILLMClient } from '@nagiyu/livetalk-core';

jest.mock('@nagiyu/livetalk-core', () => ({
  ...jest.requireActual('@nagiyu/livetalk-core'),
  createLLMClient: jest.fn(() => mockLLMInstance),
  createDecisionClient: jest.fn(() => mockDecisionInstance),
}));

const mockDecisionInstance: IDecisionClient = {
  decidePredicate: jest.fn(),
};

const mockLLMInstance: ILLMClient = {
  chatStream: jest.fn(),
  chatComplete: jest.fn(),
  chatStructured: jest.fn(),
};

describe('getLLMClient', () => {
  afterEach(() => {
    setLLMClientForTesting(null);
  });

  it('呼び出すと ILLMClient インスタンスを返す', () => {
    const client = getLLMClient();
    expect(client).toBeDefined();
    expect(typeof client.chatStream).toBe('function');
  });

  it('複数回呼んでも同一インスタンスを返す（シングルトン）', () => {
    const c1 = getLLMClient();
    const c2 = getLLMClient();
    expect(c1).toBe(c2);
  });
});

describe('setLLMClientForTesting', () => {
  afterEach(() => {
    setLLMClientForTesting(null);
  });

  it('注入したクライアントが getLLMClient から返される', () => {
    const testClient: ILLMClient = {
      chatStream: jest.fn(),
      chatComplete: jest.fn(),
      chatStructured: jest.fn(),
    };
    setLLMClientForTesting(testClient);
    expect(getLLMClient()).toBe(testClient);
  });

  it('null を渡すとキャッシュがリセットされる', () => {
    setLLMClientForTesting(null);
    const client = getLLMClient();
    expect(client).toBeDefined();
  });
});

describe('getDecisionClient', () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
    setDecisionClientForTesting(null);
  });

  it('API キーがあれば、Decisions のクライアントを返す (シングルトン)', () => {
    process.env.OPENAI_API_KEY = 'sk-test';
    delete process.env.USE_IN_MEMORY_DB;

    const c1 = getDecisionClient();
    expect(c1).toBe(mockDecisionInstance);
    expect(getDecisionClient()).toBe(c1);
  });

  it('API キーが無ければ、並走しない (undefined)', () => {
    delete process.env.OPENAI_API_KEY;
    delete process.env.USE_IN_MEMORY_DB;

    expect(getDecisionClient()).toBeUndefined();
  });

  it('インメモリの動作のときは、並走しない (undefined)', () => {
    process.env.OPENAI_API_KEY = 'sk-test';
    process.env.USE_IN_MEMORY_DB = 'true';

    expect(getDecisionClient()).toBeUndefined();
  });

  it('注入したクライアントが返される', () => {
    process.env.OPENAI_API_KEY = 'sk-test';
    delete process.env.USE_IN_MEMORY_DB;
    const testClient: IDecisionClient = { decidePredicate: jest.fn() };
    setDecisionClientForTesting(testClient);

    expect(getDecisionClient()).toBe(testClient);
  });
});
