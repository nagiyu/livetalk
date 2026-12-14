import { GetSecretValueCommand } from '@aws-sdk/client-secrets-manager';
import {
  ERROR_MESSAGES,
  getOpenAiApiKey,
  getVapidKeys,
  type SecretsClient,
} from '../../../src/lib/secrets.js';

function makeClient(secretString?: string) {
  const send = jest.fn(async () => ({ SecretString: secretString }));
  return { client: { send } as SecretsClient, send };
}

describe('secrets', () => {
  const original = { ...process.env };

  beforeEach(() => {
    process.env.OPENAI_API_KEY_SECRET_NAME = 'openai-secret';
    process.env.VAPID_SECRET_NAME = 'vapid-secret';
  });

  afterEach(() => {
    process.env = { ...original };
  });

  describe('getOpenAiApiKey', () => {
    it('シークレット名で読み、前後の空白を除いて返す', async () => {
      const { client, send } = makeClient('  sk-test\n');
      await expect(getOpenAiApiKey(client)).resolves.toBe('sk-test');
      const command = send.mock.calls[0][0] as unknown as GetSecretValueCommand;
      expect(command.input.SecretId).toBe('openai-secret');
    });

    it('毎回読み直す (キャッシュしない)', async () => {
      const { client, send } = makeClient('sk-test');
      await getOpenAiApiKey(client);
      await getOpenAiApiKey(client);
      expect(send).toHaveBeenCalledTimes(2);
    });

    it('環境変数が未設定なら例外', async () => {
      delete process.env.OPENAI_API_KEY_SECRET_NAME;
      const { client, send } = makeClient('sk-test');
      await expect(getOpenAiApiKey(client)).rejects.toThrow(
        ERROR_MESSAGES.OPENAI_SECRET_NAME_NOT_SET
      );
      expect(send).not.toHaveBeenCalled();
    });

    it.each([undefined, '', '   '])('SecretString が空 (%j) なら例外', async (value) => {
      const { client } = makeClient(value);
      await expect(getOpenAiApiKey(client)).rejects.toThrow(ERROR_MESSAGES.SECRET_STRING_EMPTY);
    });
  });

  describe('getVapidKeys', () => {
    it('JSON から publicKey と privateKey を返す', async () => {
      const { client, send } = makeClient(JSON.stringify({ publicKey: 'pub', privateKey: 'priv' }));
      await expect(getVapidKeys(client)).resolves.toEqual({ publicKey: 'pub', privateKey: 'priv' });
      const command = send.mock.calls[0][0] as unknown as GetSecretValueCommand;
      expect(command.input.SecretId).toBe('vapid-secret');
    });

    it('環境変数が未設定なら例外', async () => {
      delete process.env.VAPID_SECRET_NAME;
      const { client } = makeClient('{}');
      await expect(getVapidKeys(client)).rejects.toThrow(ERROR_MESSAGES.VAPID_SECRET_NAME_NOT_SET);
    });

    it('SecretString が空なら例外', async () => {
      const { client } = makeClient('');
      await expect(getVapidKeys(client)).rejects.toThrow(ERROR_MESSAGES.SECRET_STRING_EMPTY);
    });

    it('JSON が不正なら、値を含まない固定のメッセージで例外', async () => {
      const { client } = makeClient('not-json-secret-value');
      const error = await getVapidKeys(client).catch((e: Error) => e);
      expect((error as Error).message).toBe(ERROR_MESSAGES.VAPID_SECRET_INVALID_JSON);
      expect((error as Error).message).not.toContain('secret-value');
    });

    it.each([
      ['null', 'null'],
      ['キー欠落', JSON.stringify({ publicKey: 'pub' })],
      ['空文字', JSON.stringify({ publicKey: 'pub', privateKey: ' ' })],
      ['文字列以外', JSON.stringify({ publicKey: 1, privateKey: 'priv' })],
    ])('鍵が不正 (%s) なら例外', async (_name, value) => {
      const { client } = makeClient(value);
      await expect(getVapidKeys(client)).rejects.toThrow(ERROR_MESSAGES.VAPID_SECRET_INVALID_KEYS);
    });
  });
});
