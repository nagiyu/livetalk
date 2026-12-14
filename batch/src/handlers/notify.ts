import { logger } from '@nagiyu/common';
import { getVapidConfig } from '@nagiyu/common/push';
import {
  createScheduledHandler,
  getDynamoDBDocumentClient,
  getTableName,
  type HandlerResponse,
  type ScheduledEvent,
} from '@nagiyu/aws';
import {
  createFreshnessCheckRequestRepository,
  createLifecycleRepository,
  createMessageRepository,
  createNotificationEventRepository,
  createProfileRepository,
  createPushSubscriptionRepository,
  createTopicRepository,
  createLLMClient,
  defaultUlidFactory,
} from '@nagiyu/livetalk-core';
import { notifyAllUsers } from '../usecases/notify.usecase.js';
import { getOpenAiApiKey, getVapidKeys } from '../lib/secrets.js';

const SERVICE_ID = 'livetalk';

export const handler = createScheduledHandler<ScheduledEvent, HandlerResponse>(
  { serviceId: SERVICE_ID, name: 'notify', errorTitle: '通知バッチ: 致命的エラー' },
  async (event) => {
    const docClient = getDynamoDBDocumentClient();
    const tableName = getTableName();
    const apiKey = await getOpenAiApiKey();
    const { publicKey, privateKey } = await getVapidKeys();

    const profileRepo = createProfileRepository(docClient, tableName);
    const lifecycleRepo = createLifecycleRepository(docClient, tableName);
    const messageRepo = createMessageRepository(docClient, tableName);
    const topicRepo = createTopicRepository(docClient, tableName);
    const pushSubscriptionRepo = createPushSubscriptionRepository(docClient, tableName);
    const notifEventRepo = createNotificationEventRepository(docClient, tableName);
    const freshnessCheckRequestRepo = createFreshnessCheckRequestRepository(docClient, tableName);
    const llmClient = createLLMClient({ openai: { apiKey } });

    const result = await notifyAllUsers({
      profileRepo,
      lifecycleRepo,
      messageRepo,
      topicRepo,
      pushSubscriptionRepo,
      notifEventRepo,
      freshnessCheckRequestRepo,
      llmClient,
      // 鍵は Secrets Manager から読むが、subject は共通ライブラリを正本にするためそちらから取る
      vapidConfig: { publicKey, privateKey, subject: getVapidConfig().subject },
      ulidFactory: defaultUlidFactory,
    });

    logger.info('[notify] バッチ完了', {
      eventId: event.id,
      ...result,
    });

    return {
      statusCode: 200,
      body: JSON.stringify({
        message: '通知バッチが正常に完了しました',
        ...result,
      }),
    };
  }
);
