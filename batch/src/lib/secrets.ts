import { GetSecretValueCommand, SecretsManagerClient } from '@aws-sdk/client-secrets-manager';

export const ERROR_MESSAGES = {
  OPENAI_SECRET_NAME_NOT_SET: '環境変数 OPENAI_API_KEY_SECRET_NAME が設定されていません',
  VAPID_SECRET_NAME_NOT_SET: '環境変数 VAPID_SECRET_NAME が設定されていません',
  SECRET_STRING_EMPTY: 'シークレットの値が空です',
  VAPID_SECRET_INVALID_JSON: 'VAPID のシークレットが JSON として読み取れません',
  VAPID_SECRET_INVALID_KEYS:
    'VAPID のシークレットに publicKey と privateKey の両方が空でない文字列として必要です',
} as const;

/** テストで差し替えられるよう、send だけを持つ最小のインターフェースにする */
export interface SecretsClient {
  send(command: GetSecretValueCommand): Promise<{ SecretString?: string }>;
}

export interface VapidKeys {
  publicKey: string;
  privateKey: string;
}

let defaultClient: SecretsClient | undefined;

/** 既定のクライアントは、シークレットを使わない経路で生成コストを払わないよう、初回の利用時に作る */
function getDefaultClient(): SecretsClient {
  defaultClient ??= new SecretsManagerClient({});
  return defaultClient;
}

/**
 * シークレットの文字列を読む。
 *
 * キャッシュはしない。バッチは毎時の実行で 1 回読むだけで、
 * キャッシュしても得るものが無い一方、鍵を差し替えたら次の実行からすぐ効かせたいため。
 */
async function readSecretString(
  client: SecretsClient,
  envName: string,
  notSetMessage: string
): Promise<string> {
  const secretName = process.env[envName];
  if (!secretName) {
    throw new Error(notSetMessage);
  }
  const response = await client.send(new GetSecretValueCommand({ SecretId: secretName }));
  const secretString = response.SecretString?.trim();
  if (!secretString) {
    throw new Error(ERROR_MESSAGES.SECRET_STRING_EMPTY);
  }
  return secretString;
}

/** OpenAI の API キーを Secrets Manager から読む */
export async function getOpenAiApiKey(client: SecretsClient = getDefaultClient()): Promise<string> {
  return readSecretString(
    client,
    'OPENAI_API_KEY_SECRET_NAME',
    ERROR_MESSAGES.OPENAI_SECRET_NAME_NOT_SET
  );
}

/** VAPID の鍵 (JSON の publicKey / privateKey) を Secrets Manager から読む */
export async function getVapidKeys(client: SecretsClient = getDefaultClient()): Promise<VapidKeys> {
  const secretString = await readSecretString(
    client,
    'VAPID_SECRET_NAME',
    ERROR_MESSAGES.VAPID_SECRET_NAME_NOT_SET
  );

  let parsed: unknown;
  try {
    parsed = JSON.parse(secretString);
  } catch {
    // 元の例外のメッセージに値の断片が入りうるので、握りつぶして固定のメッセージにする
    throw new Error(ERROR_MESSAGES.VAPID_SECRET_INVALID_JSON);
  }

  const { publicKey, privateKey } = (parsed ?? {}) as Record<string, unknown>;
  if (
    typeof publicKey !== 'string' ||
    publicKey.trim() === '' ||
    typeof privateKey !== 'string' ||
    privateKey.trim() === ''
  ) {
    throw new Error(ERROR_MESSAGES.VAPID_SECRET_INVALID_KEYS);
  }
  return { publicKey, privateKey };
}
