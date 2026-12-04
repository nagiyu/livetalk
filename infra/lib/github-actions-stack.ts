import * as cdk from 'aws-cdk-lib';
import * as iam from 'aws-cdk-lib/aws-iam';
import { Construct } from 'constructs';
import {
  GitHubActionsRoles,
  SECRET_NAMES,
  SSM_PARAMETERS,
  createCdkBootstrapAssumeRoleStatement,
  getEcrRepositoryArn,
  getEcrRepositoryName,
} from '@nagiyu/infra-common';
import { service } from './service';

/**
 * GitHub Actions 用ロールのスタックのプロパティ
 */
export interface GitHubActionsStackProps extends cdk.StackProps {
  /**
   * このスタックを置くアカウントの環境。dev のアカウントは dev と pr、prod のアカウントは prod のロールができる
   */
  environment: 'dev' | 'prod';
}

/**
 * このリポジトリの GitHub Actions が AWS に入るための IAM ロールのスタック
 *
 * ロールができるまで CI は AWS に入れないため、最初の 1 回は合成したテンプレートを
 * 人が CloudFormation の画面から上げて作る。そのため Lambda・アセットを持たない。
 *
 * 権限は、デプロイが実際に使う操作を、このサービスの資材に絞って付ける。
 * CDK のデプロイは bootstrap のロールを引き受けて行い、そのほかに
 * イメージの push・シークレットとパラメータの読み取り・ECS のサービスの再デプロイ・
 * スタックの出力の読み取り・public ECR へのログインを、ロールで直接行う。
 */
export class GitHubActionsStack extends cdk.Stack {
  public readonly roles: GitHubActionsRoles;

  constructor(scope: Construct, id: string, props: GitHubActionsStackProps) {
    super(scope, id, props);

    const { environment } = props;

    // 画面から上げるテンプレートが、合成したときの認証のアカウントに縛られないよう、ARN はトークンのまま組み立てる

    this.roles = new GitHubActionsRoles(this, 'GitHubActionsRoles', {
      repository: service.repository,
      ownerId: service.ownerId,
      repositoryId: service.repositoryId,
      environment,
      policyStatements: [
        createCdkBootstrapAssumeRoleStatement(),
        // ECR のログインのトークンは、リポジトリを絞れない
        new iam.PolicyStatement({
          actions: ['ecr:GetAuthorizationToken'],
          resources: ['*'],
        }),
        new iam.PolicyStatement({
          // docker push は、層を上げたあとにマニフェストを HEAD で確かめるため、BatchGetImage も要る
          actions: [
            'ecr:BatchCheckLayerAvailability',
            'ecr:BatchGetImage',
            'ecr:InitiateLayerUpload',
            'ecr:UploadLayerPart',
            'ecr:CompleteLayerUpload',
            'ecr:PutImage',
          ],
          // web と batch のイメージを、それぞれのリポジトリに push する
          resources: ['livetalk', 'livetalk-batch'].map((name) =>
            getEcrRepositoryArn(
              cdk.Aws.REGION,
              cdk.Aws.ACCOUNT_ID,
              getEcrRepositoryName(name, environment)
            )
          ),
        }),
        // デプロイは、OpenAI の API キーと VAPID キーを読んで、バッチのスタックの CDK の context に渡す
        new iam.PolicyStatement({
          actions: ['secretsmanager:GetSecretValue'],
          // シークレットの ARN は、名前の後ろに - と 6 文字の乱数が付く
          resources: [
            SECRET_NAMES.LIVETALK_OPENAI_API_KEY(environment),
            SECRET_NAMES.LIVETALK_VAPID(environment),
          ].map(
            (name) =>
              `arn:${cdk.Aws.PARTITION}:secretsmanager:${cdk.Aws.REGION}:${cdk.Aws.ACCOUNT_ID}:secret:${name}-??????`
          ),
        }),
        // 新しいイメージを ECS のサービスに載せるため、共通のクラスターの中の、このサービスだけを再デプロイし、安定を待つ
        new iam.PolicyStatement({
          actions: ['ecs:UpdateService', 'ecs:DescribeServices'],
          resources: [
            `arn:${cdk.Aws.PARTITION}:ecs:${cdk.Aws.REGION}:${cdk.Aws.ACCOUNT_ID}:service/nagiyu-shared-cluster-${environment}/nagiyu-livetalk-service-${environment}`,
          ],
        }),
        // ヘルスチェックに使う ALB の DNS 名と、要約に出すカスタムドメインを読む。名前は / で始まる
        new iam.PolicyStatement({
          actions: ['ssm:GetParameter'],
          resources: [
            SSM_PARAMETERS.LIVETALK_ALB_DNS_NAME(environment),
            SSM_PARAMETERS.LIVETALK_CLOUDFRONT_CUSTOM_DOMAIN(environment),
          ].map(
            (name) =>
              `arn:${cdk.Aws.PARTITION}:ssm:${cdk.Aws.REGION}:${cdk.Aws.ACCOUNT_ID}:parameter${name}`
          ),
        }),
        new iam.PolicyStatement({
          actions: ['cloudformation:DescribeStacks'],
          resources: [
            `arn:${cdk.Aws.PARTITION}:cloudformation:${cdk.Aws.REGION}:${cdk.Aws.ACCOUNT_ID}:stack/${service.stackPrefix}*/*`,
          ],
        }),
        // public ECR の認証は、資材を持たない (匿名の pull の枠をアカウントの枠に替えるだけ)
        new iam.PolicyStatement({
          actions: ['ecr-public:GetAuthorizationToken', 'sts:GetServiceBearerToken'],
          resources: ['*'],
        }),
      ],
    });

    cdk.Tags.of(this).add('Application', 'nagiyu');
    cdk.Tags.of(this).add('Service', `${service.serviceName}-github-actions`);
    cdk.Tags.of(this).add('Environment', environment);
    cdk.Tags.of(this).add('ManagedBy', 'CDK');
  }
}
