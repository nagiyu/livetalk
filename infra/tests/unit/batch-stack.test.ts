import * as cdk from 'aws-cdk-lib';
import { Template, Match } from 'aws-cdk-lib/assertions';
import type { Environment } from '@nagiyu/infra-common';
import { LiveTalkBatchStack, type LiveTalkBatchStackProps } from '../../lib/batch-stack';

// コンテナイメージを使うスタックは IMAGE_TAG が無いと合成できないため、テストごとにダミーを渡す
const originalImageTag = process.env.IMAGE_TAG;

beforeEach(() => {
  process.env.IMAGE_TAG = 'test-tag';
});

afterEach(() => {
  if (originalImageTag === undefined) {
    delete process.env.IMAGE_TAG;
  } else {
    process.env.IMAGE_TAG = originalImageTag;
  }
});

const STACK_ENV = { account: '000000000000', region: 'us-east-1' };

const synth = (
  environment: Environment = 'dev',
  overrides: Partial<LiveTalkBatchStackProps> = {}
) => {
  const app = new cdk.App();
  const stack = new LiveTalkBatchStack(app, `TestLiveTalkBatch${environment}`, {
    environment,
    env: STACK_ENV,
    ...overrides,
  });
  return { template: Template.fromStack(stack), stack };
};

const getFunctionVariables = (template: Template, nameFragment: string) => {
  const functions = template.findResources('AWS::Lambda::Function', {
    Properties: { FunctionName: Match.stringLikeRegexp(nameFragment) },
  });
  return Object.values(functions)[0].Properties.Environment.Variables as Record<string, unknown>;
};

/** ロールに付いたポリシーのうち、Secrets Manager を読む文の Resource を集める */
const getSecretReadResources = (template: Template, roleNameFragment: string): string[] => {
  const roles = template.findResources('AWS::IAM::Role', {
    Properties: { RoleName: Match.stringLikeRegexp(roleNameFragment) },
  });
  const roleLogicalId = Object.keys(roles)[0];
  const policies = template.findResources('AWS::IAM::Policy', {
    Properties: { Roles: Match.arrayWith([Match.objectLike({ Ref: roleLogicalId })]) },
  });
  return Object.values(policies)
    .flatMap((policy) => policy.Properties.PolicyDocument.Statement)
    .filter((statement) =>
      JSON.stringify(statement.Action).includes('secretsmanager:GetSecretValue')
    )
    .map((statement) => JSON.stringify(statement.Resource));
};

describe('LiveTalkBatchStack', () => {
  it('学習バッチ用 Lambda 関数が存在する', () => {
    const { template } = synth();
    template.hasResourceProperties('AWS::Lambda::Function', {
      FunctionName: Match.stringLikeRegexp('livetalk-batch-learn-user-activity'),
    });
  });

  it('Lambda のタイムアウトは 15 分', () => {
    const { template } = synth();
    template.hasResourceProperties('AWS::Lambda::Function', {
      Timeout: 900,
    });
  });

  it('Lambda のメモリは 512MB', () => {
    const { template } = synth();
    template.hasResourceProperties('AWS::Lambda::Function', {
      MemorySize: 512,
    });
  });

  it('学習バッチ Lambda 環境変数に TZ=Asia/Tokyo が含まれる', () => {
    const { template } = synth();
    template.hasResourceProperties('AWS::Lambda::Function', {
      FunctionName: Match.stringLikeRegexp('livetalk-batch-learn-user-activity'),
      Environment: {
        Variables: Match.objectLike({
          TZ: 'Asia/Tokyo',
        }),
      },
    });
  });

  it('学習バッチ Lambda にはシークレット名を渡さない', () => {
    const { template } = synth();
    const vars = getFunctionVariables(template, 'livetalk-batch-learn-user-activity');
    expect(vars.OPENAI_API_KEY_SECRET_NAME).toBeUndefined();
    expect(vars.VAPID_SECRET_NAME).toBeUndefined();
  });

  it('EventBridge ルールを 4 つ作成する（週次学習 + 毎時通知 + 毎時集約 + 毎時acquire）', () => {
    const { template } = synth();
    template.resourceCountIs('AWS::Events::Rule', 4);
  });

  it('学習バッチの EventBridge スケジュールは週次（土曜 UTC 18:00）', () => {
    const { template } = synth();
    template.hasResourceProperties('AWS::Events::Rule', {
      ScheduleExpression: 'cron(0 18 ? * SAT *)',
    });
  });

  it('SQS DLQ を 4 つ作成する（学習 + 通知 + 集約 + acquire で分離）', () => {
    const { template } = synth();
    template.resourceCountIs('AWS::SQS::Queue', 4);
  });

  it('Lambda 実行ロールを作成する', () => {
    const { template } = synth();
    template.hasResourceProperties('AWS::IAM::Role', {
      AssumeRolePolicyDocument: {
        Statement: Match.arrayWith([
          Match.objectLike({
            Principal: { Service: 'lambda.amazonaws.com' },
          }),
        ]),
      },
    });
  });

  it('LearnActivityFunctionArn を Outputs に出力する', () => {
    const { template } = synth();
    template.hasOutput('LearnActivityFunctionArn', Match.anyValue());
  });

  it('通知バッチ用 Lambda 関数が存在する', () => {
    const { template } = synth();
    template.hasResourceProperties('AWS::Lambda::Function', {
      FunctionName: Match.stringLikeRegexp('livetalk-batch-notify'),
    });
  });

  it('通知バッチ Lambda 環境変数に 2 つのシークレット名が入る', () => {
    const { template } = synth();
    template.hasResourceProperties('AWS::Lambda::Function', {
      FunctionName: Match.stringLikeRegexp('livetalk-batch-notify'),
      Environment: {
        Variables: Match.objectLike({
          OPENAI_API_KEY_SECRET_NAME: '/nagiyu/livetalk/dev/openai/api-key',
          VAPID_SECRET_NAME: 'nagiyu-livetalk-vapid-dev',
        }),
      },
    });
  });

  it('通知バッチの EventBridge スケジュールは毎時 30 分（cron(30 * * * ? *)）', () => {
    const { template } = synth();
    template.hasResourceProperties('AWS::Events::Rule', {
      ScheduleExpression: 'cron(30 * * * ? *)',
    });
  });

  it('NotifyFunctionArn を Outputs に出力する', () => {
    const { template } = synth();
    template.hasOutput('NotifyFunctionArn', Match.anyValue());
  });

  it('集約バッチ用 Lambda 関数が存在する', () => {
    const { template } = synth();
    template.hasResourceProperties('AWS::Lambda::Function', {
      FunctionName: Match.stringLikeRegexp('livetalk-batch-consolidate'),
    });
  });

  it('集約バッチ Lambda 環境変数に TZ=Asia/Tokyo と OpenAI のシークレット名が入り、VAPID は入らない', () => {
    const { template } = synth();
    const vars = getFunctionVariables(template, 'livetalk-batch-consolidate');
    expect(vars).toMatchObject({
      TZ: 'Asia/Tokyo',
      OPENAI_API_KEY_SECRET_NAME: '/nagiyu/livetalk/dev/openai/api-key',
    });
    expect(vars.VAPID_SECRET_NAME).toBeUndefined();
  });

  it('集約バッチの EventBridge スケジュールは毎時 15 分（cron(15 * * * ? *)）', () => {
    const { template } = synth();
    template.hasResourceProperties('AWS::Events::Rule', {
      ScheduleExpression: 'cron(15 * * * ? *)',
    });
  });

  it('ConsolidateFunctionArn を Outputs に出力する', () => {
    const { template } = synth();
    template.hasOutput('ConsolidateFunctionArn', Match.anyValue());
  });

  it('ConsolidateDlqUrl を Outputs に出力する', () => {
    const { template } = synth();
    template.hasOutput('ConsolidateDlqUrl', Match.anyValue());
  });

  it('DynamoDB の grant に GSI1（index/*）への Query 権限が含まれる', () => {
    // batch ロールは GSI1 を Query してユーザーを列挙するため、IAM ポリシーの
    // Resource にテーブル本体に加えて `table/.../index/*` が含まれている必要がある（#3527）。
    const { template } = synth();
    template.hasResourceProperties('AWS::IAM::Policy', {
      PolicyDocument: {
        Statement: Match.arrayWith([
          Match.objectLike({
            Action: Match.arrayWith(['dynamodb:Query']),
            Resource: Match.arrayWith([
              Match.stringLikeRegexp('table/nagiyu-livetalk-dynamodb-dev/index/\\*'),
            ]),
          }),
        ]),
      },
    });
  });

  it('consolidate ロールの DynamoDB grant に GSI3（index/*）への Query 権限が含まれる（ADR-2.22）', () => {
    // dynamoTable の globalIndexes に GSI3 を追加していないと、consolidate ロールが
    // GSI3（GSI-TOPIC）を Query する権限（index/*）が IAM ポリシーに付与されない。
    const { template } = synth();
    const roles = template.findResources('AWS::IAM::Role', {
      Properties: {
        RoleName: Match.stringLikeRegexp('livetalk-consolidate-role'),
      },
    });
    const roleLogicalIds = Object.keys(roles);
    expect(roleLogicalIds.length).toBeGreaterThan(0);

    template.hasResourceProperties('AWS::IAM::Policy', {
      PolicyDocument: {
        Statement: Match.arrayWith([
          Match.objectLike({
            Action: Match.arrayWith(['dynamodb:Query']),
            Resource: Match.arrayWith([
              Match.stringLikeRegexp('table/nagiyu-livetalk-dynamodb-dev/index/\\*'),
            ]),
          }),
        ]),
      },
      Roles: Match.arrayWith([Match.objectLike({ Ref: roleLogicalIds[0] })]),
    });
  });

  it('acquire バッチ用 Lambda 関数が存在する', () => {
    const { template } = synth();
    template.hasResourceProperties('AWS::Lambda::Function', {
      FunctionName: Match.stringLikeRegexp('livetalk-batch-acquire'),
    });
  });

  it('acquire バッチ Lambda 環境変数に TZ=Asia/Tokyo と OpenAI のシークレット名が入り、VAPID は入らない', () => {
    const { template } = synth();
    const vars = getFunctionVariables(template, 'livetalk-batch-acquire');
    expect(vars).toMatchObject({
      TZ: 'Asia/Tokyo',
      OPENAI_API_KEY_SECRET_NAME: '/nagiyu/livetalk/dev/openai/api-key',
    });
    expect(vars.VAPID_SECRET_NAME).toBeUndefined();
  });

  it('acquire バッチの EventBridge スケジュールは毎時 45 分（cron(45 * * * ? *)）', () => {
    const { template } = synth();
    template.hasResourceProperties('AWS::Events::Rule', {
      ScheduleExpression: 'cron(45 * * * ? *)',
    });
  });

  it('AcquireFunctionArn を Outputs に出力する', () => {
    const { template } = synth();
    template.hasOutput('AcquireFunctionArn', Match.anyValue());
  });

  it('AcquireDlqUrl を Outputs に出力する', () => {
    const { template } = synth();
    template.hasOutput('AcquireDlqUrl', Match.anyValue());
  });

  it('acquire ロールの DynamoDB grant に GSI（index/*）への Query 権限が含まれる', () => {
    const { template } = synth();
    const roles = template.findResources('AWS::IAM::Role', {
      Properties: {
        RoleName: Match.stringLikeRegexp('livetalk-acquire-role'),
      },
    });
    const roleLogicalIds = Object.keys(roles);
    expect(roleLogicalIds.length).toBeGreaterThan(0);

    template.hasResourceProperties('AWS::IAM::Policy', {
      PolicyDocument: {
        Statement: Match.arrayWith([
          Match.objectLike({
            Action: Match.arrayWith(['dynamodb:Query']),
            Resource: Match.arrayWith([
              Match.stringLikeRegexp('table/nagiyu-livetalk-dynamodb-dev/index/\\*'),
            ]),
          }),
        ]),
      },
      Roles: Match.arrayWith([Match.objectLike({ Ref: roleLogicalIds[0] })]),
    });
  });

  it('acquire バッチ Lambda 環境変数に auth のユーザーテーブル名が含まれる', () => {
    const { template } = synth('prod');
    template.hasResourceProperties('AWS::Lambda::Function', {
      FunctionName: Match.stringLikeRegexp('livetalk-batch-acquire'),
      Environment: {
        Variables: Match.objectLike({ AUTH_USERS_TABLE_NAME: 'nagiyu-auth-users-prod' }),
      },
    });
  });

  it('acquire ロールは auth のユーザーテーブルの GetItem だけを許す', () => {
    const { template } = synth();
    const roles = template.findResources('AWS::IAM::Role', {
      Properties: { RoleName: Match.stringLikeRegexp('livetalk-acquire-role') },
    });
    const roleLogicalId = Object.keys(roles)[0];
    const policies = template.findResources('AWS::IAM::Policy', {
      Properties: { Roles: Match.arrayWith([Match.objectLike({ Ref: roleLogicalId })]) },
    });
    const statements = Object.values(policies).flatMap(
      (policy) => policy.Properties.PolicyDocument.Statement
    );
    const authStatements = statements.filter((statement) =>
      JSON.stringify(statement.Resource).includes('nagiyu-auth-users-dev')
    );

    expect(authStatements).toEqual([
      {
        Action: 'dynamodb:GetItem',
        Effect: 'Allow',
        Resource: 'arn:aws:dynamodb:us-east-1:000000000000:table/nagiyu-auth-users-dev',
      },
    ]);
  });

  it('テンプレートに鍵の平文や仮の値、鍵の環境変数が残らない', () => {
    const { template } = synth();
    const json = JSON.stringify(template.toJSON());
    expect(json).not.toContain('PLACEHOLDER');
    expect(json).not.toMatch(/"(OPENAI_API_KEY|VAPID_PUBLIC_KEY|VAPID_PRIVATE_KEY)"/);
  });

  it('新しい Secret は作らない', () => {
    const { template } = synth();
    template.resourceCountIs('AWS::SecretsManager::Secret', 0);
  });

  it('notify ロールは OpenAI と VAPID の両方のシークレットを読める', () => {
    const { template } = synth();
    const resources = getSecretReadResources(template, 'livetalk-notify-role');
    expect(resources).toHaveLength(2);
    expect(resources.some((r) => r.includes('/nagiyu/livetalk/dev/openai/api-key'))).toBe(true);
    expect(resources.some((r) => r.includes('nagiyu-livetalk-vapid-dev'))).toBe(true);
  });

  it.each(['livetalk-consolidate-role', 'livetalk-acquire-role'])(
    '%s は OpenAI のシークレットだけを読める',
    (roleName) => {
      const { template } = synth();
      const resources = getSecretReadResources(template, roleName);
      expect(resources).toHaveLength(1);
      expect(resources[0]).toContain('/nagiyu/livetalk/dev/openai/api-key');
    }
  );

  it('learn-activity ロールはシークレットを読めない', () => {
    const { template } = synth();
    expect(getSecretReadResources(template, 'livetalk-learn-activity-role')).toEqual([]);
  });

  it('EventBridge ルールはスケジュール起動の 4 バッチ分のみ', () => {
    const { template } = synth();
    template.resourceCountIs('AWS::Events::Rule', 4);
  });

  it('SQS Queue は DLQ の 4 つのみ', () => {
    const { template } = synth();
    template.resourceCountIs('AWS::SQS::Queue', 4);
  });

  it('prod 環境でも正しく生成する', () => {
    const { template } = synth('prod');
    template.hasResourceProperties('AWS::Lambda::Function', {
      Environment: {
        Variables: Match.objectLike({
          NODE_ENV: 'prod',
        }),
      },
    });
  });
});
