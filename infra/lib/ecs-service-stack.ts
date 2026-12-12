import * as cdk from 'aws-cdk-lib';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import * as ecs from 'aws-cdk-lib/aws-ecs';
import * as elbv2 from 'aws-cdk-lib/aws-elasticloadbalancingv2';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as secretsmanager from 'aws-cdk-lib/aws-secretsmanager';
import * as ssm from 'aws-cdk-lib/aws-ssm';
import { Construct } from 'constructs';
import {
  Environment,
  SECRET_NAMES,
  SSM_PARAMETERS,
  getDynamoDBTableArn,
  getDynamoDBTableName,
  getEcrRepositoryName,
  getImageTag,
  getServiceUrl,
  grantErrorEventsWrite,
  importSharedVpc,
} from '@nagiyu/infra-common';

export interface LiveTalkEcsServiceStackProps extends cdk.StackProps {
  environment: Environment;
  /**
   * アプリバージョン（web/package.json の version）。
   * ECS Task の `APP_VERSION` env として container に渡し、ランタイムで
   * `/api/health` の version フィールドに反映する。
   */
  appVersion?: string;
}

/**
 * LiveTalk ECS Service スタック
 *
 * - 共通 ECS Cluster（`nagiyu-shared-cluster-{env}`）に Attach
 * - Task Definition: Next.js 単一コンテナ（port 3000）
 *   Phase 1f で同一 Task 内に VOICEVOX コンテナを追加できる構成にしておく
 * - Service: 1 タスク稼働、health check grace period 60s、ALB Target Group へ登録
 * - SSM Parameter に Service 名を出力
 * - Component: livetalk タグを付与
 *
 * イメージタグは必須の `IMAGE_TAG` 環境変数から取得し、Task Definition のリビジョンが
 * 更新されるたびに force-new-deployment でローリングデプロイされる想定。
 */
export class LiveTalkEcsServiceStack extends cdk.Stack {
  public readonly service: ecs.FargateService;
  public readonly taskDefinition: ecs.FargateTaskDefinition;
  public readonly ecsTaskSecurityGroup: ec2.SecurityGroup;

  constructor(scope: Construct, id: string, props: LiveTalkEcsServiceStackProps) {
    super(scope, id, props);

    const { environment, appVersion = '1.0.0' } = props;

    // 秘密情報（AUTH_SECRET / OPENAI_API_KEY / VAPID_*）は ECS の `secrets:`
    // （valueFrom）機能で Secrets Manager から直接注入する。
    // 以前は CDK context 経由（`--context openAiApiKey=...` 等）で平文を
    // `environment:` に埋め込んでいたが、この方式だと CloudFormation テンプレートと
    // タスク定義に秘密情報がそのまま残り、`aws ecs describe-task-definition` で
    // 読めてしまう上、タスク定義のリビジョンが増えるたびに複製されてしまう。
    // `secrets:` はタスク定義には ARN 参照のみが残り、実値はタスク起動時に
    // Task Execution Role が取得してコンテナへ注入する。
    // シークレット自体は別スタック（secrets-stack.ts / Auth サービス側）で
    // 作成済みのため、ここでは fromSecretNameV2 でインポートするのみで
    // 新規に Secret リソースは作らない（作ると既存の値を上書きしてしまう）。
    const authSecret = secretsmanager.Secret.fromSecretNameV2(
      this,
      'AuthSecret',
      SECRET_NAMES.AUTH_NEXTAUTH(environment)
    );
    const openAiApiKeySecret = secretsmanager.Secret.fromSecretNameV2(
      this,
      'OpenAiApiKeySecret',
      SECRET_NAMES.LIVETALK_OPENAI_API_KEY(environment)
    );
    // VAPID は 1 つの Secret に `{"publicKey":"...","privateKey":"..."}` という
    // JSON で publicKey / privateKey の両方を保持している（secrets-stack.ts 参照）。
    const vapidSecret = secretsmanager.Secret.fromSecretNameV2(
      this,
      'VapidSecret',
      SECRET_NAMES.LIVETALK_VAPID(environment)
    );

    const authUrl = getServiceUrl('auth', environment);

    const appUrl = getServiceUrl('live-talk', environment);

    const { vpc } = importSharedVpc(this, 'ImportedVpc', environment);

    const clusterName = ssm.StringParameter.valueForStringParameter(
      this,
      SSM_PARAMETERS.SHARED_ECS_CLUSTER_NAME(environment)
    );
    const cluster = ecs.Cluster.fromClusterAttributes(this, 'ImportedSharedCluster', {
      clusterName,
      vpc,
      securityGroups: [],
    });

    const albSecurityGroupId = ssm.StringParameter.valueForStringParameter(
      this,
      SSM_PARAMETERS.LIVETALK_ALB_SECURITY_GROUP_ID(environment)
    );
    const albSecurityGroup = ec2.SecurityGroup.fromSecurityGroupId(
      this,
      'ImportedAlbSecurityGroup',
      albSecurityGroupId
    );

    const targetGroupArn = ssm.StringParameter.valueForStringParameter(
      this,
      SSM_PARAMETERS.LIVETALK_ALB_TARGET_GROUP_ARN(environment)
    );
    const targetGroup = elbv2.ApplicationTargetGroup.fromTargetGroupAttributes(
      this,
      'ImportedTargetGroup',
      {
        targetGroupArn,
      }
    );

    // DynamoDB Single Table はヘルパーで決定論的に名前 / ARN を組み立てる。
    // CloudFormation の Export/Import によるクロススタック依存を避けるため、
    // SSM ルックアップやスタック参照は使わず、`getDynamoDBTableName` /
    // `getDynamoDBTableArn` を DynamoDB stack 側と揃えて呼ぶ。
    // これにより ECS Service stack は DynamoDB stack の deploy 順序に縛られない。
    const dynamoTableName = getDynamoDBTableName('livetalk', environment);
    const dynamoTableArn = getDynamoDBTableArn(this.region, this.account, dynamoTableName);
    // GSI への Query 権限を grant に含めるため、インデックス情報付きでインポートする。
    // `fromTableArn` だけだと hasIndex=false となり grantReadWriteData が `table/.../index/*`
    // を付与せず、ECS タスクロールが GSI を Query できず AccessDenied になる。
    // GSI1=Profile 列挙（#3527）/ GSI2=SafetyEvent 横断レビュー（ADR-2.22 / #3580）。
    // status 画面の SafetyEvent 横断 Query（GSI2）で顕在化した（batch-stack と同じ対処）。
    const dynamoTable = dynamodb.Table.fromTableAttributes(this, 'ImportedDynamoTable', {
      tableArn: dynamoTableArn,
      globalIndexes: ['GSI1', 'GSI2'],
    });

    this.ecsTaskSecurityGroup = new ec2.SecurityGroup(this, 'EcsTaskSecurityGroup', {
      vpc,
      securityGroupName: `nagiyu-livetalk-task-sg-${environment}`,
      description: 'Security group for LiveTalk ECS Tasks',
      allowAllOutbound: true,
    });

    this.ecsTaskSecurityGroup.addIngressRule(
      albSecurityGroup,
      ec2.Port.tcp(3000),
      'Allow traffic from LiveTalk ALB'
    );

    const logGroup = new logs.LogGroup(this, 'EcsTaskLogGroup', {
      logGroupName: `/ecs/nagiyu-livetalk-task-${environment}`,
      retention: logs.RetentionDays.ONE_WEEK,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    const taskExecutionRole = new iam.Role(this, 'TaskExecutionRole', {
      assumedBy: new iam.ServicePrincipal('ecs-tasks.amazonaws.com'),
      description: 'ECS Task Execution Role for LiveTalk',
      managedPolicies: [
        iam.ManagedPolicy.fromAwsManagedPolicyName('service-role/AmazonECSTaskExecutionRolePolicy'),
      ],
    });

    const ecrRepoName = getEcrRepositoryName('livetalk', environment);
    const ecrRepositoryArn = `arn:aws:ecr:${this.region}:${this.account}:repository/${ecrRepoName}`;

    taskExecutionRole.addToPolicy(
      new iam.PolicyStatement({
        effect: iam.Effect.ALLOW,
        actions: [
          'ecr:BatchCheckLayerAvailability',
          'ecr:GetDownloadUrlForLayer',
          'ecr:BatchGetImage',
        ],
        resources: [ecrRepositoryArn],
      })
    );

    // ECR GetAuthorizationToken は AWS の仕様上 resource: * を要求する
    taskExecutionRole.addToPolicy(
      new iam.PolicyStatement({
        effect: iam.Effect.ALLOW,
        actions: ['ecr:GetAuthorizationToken'],
        resources: ['*'],
      })
    );

    // `secrets:`（valueFrom）で参照するシークレットの取得は、コンテナを起動する
    // ECS エージェント自身が行うため Task Role ではなく Task Execution Role に
    // `secretsmanager:GetSecretValue` を付与する必要がある。
    authSecret.grantRead(taskExecutionRole);
    openAiApiKeySecret.grantRead(taskExecutionRole);
    vapidSecret.grantRead(taskExecutionRole);

    const taskRole = new iam.Role(this, 'TaskRole', {
      assumedBy: new iam.ServicePrincipal('ecs-tasks.amazonaws.com'),
      description: 'ECS Task Role for LiveTalk',
    });

    const ecrRepositoryUri = `${this.account}.dkr.ecr.${this.region}.amazonaws.com/${ecrRepoName}`;

    const imageTag = getImageTag();

    // Phase 1f で VOICEVOX コンテナを同一 Task に追加。web と VOICEVOX が同居する。
    //
    // タスクサイズは環境ごとに変える（Issue #3761）。
    // - prod: 2048/4096 のまま。実測ピークは CPU 877 units・メモリ 690MB だが、
    //   このピークは「会話 1 回」そのものであり、割当を 1024 に下げると会話中に
    //   ほぼ使い切る。正式展開に向けて同時会話が増える見込みのため据え置く。
    //   （縮小の可否は TTS / LLM のレイテンシ計測がたまってから判断する）
    // - dev: 1024/2048 へ縮小。実測ピークは CPU 289 units（14.1%）・
    //   メモリ 422MB（10.3%）で、縮小後の割当に対しても十分な余裕がある。
    //
    // Fargate の CPU/Memory 組み合わせ制約: cpu=2048 は memory 4096〜16384、
    // cpu=1024 は memory 2048〜8192 を要求する。メモリだけ単独では下げられない。
    const isProd = environment === 'prod';

    this.taskDefinition = new ecs.FargateTaskDefinition(this, 'TaskDefinition', {
      family: `nagiyu-livetalk-task-${environment}`,
      cpu: isProd ? 2048 : 1024,
      memoryLimitMiB: isProd ? 4096 : 2048,
      executionRole: taskExecutionRole,
      taskRole,
    });

    // VOICEVOX エンジン公式 Docker イメージ。
    // - 1 ECS Task 内に web と同居し、web からは localhost:50021 で接続される
    // - 外部公開不要（Service の Security Group 経由でも 50021 は通さない）
    // - startPeriod は 60s。当初「起動時のモデルロードに 30〜60 秒かかる」ことを
    //   理由にしていたが、これは見積もりであって実測ではなかった（Issue #3761）。
    //   実測（prod タスク）の内訳は「イメージ pull 37.5s + ヘルスチェックの
    //   ポーリング待ち + web 起動」で合計 81.6s であり、支配項は pull。
    //   VOICEVOX エンジン自体は既定で全話者モデルをロードしない（遅延ロード）ため
    //   短時間で HTTP 応答可能になる。実測メモリ 690MB もこれと整合する。
    //   → 起動短縮に効くのは startPeriod ではなく pull 時間（下記の ECR ミラー化）。
    //     値そのものの見直しは別途。
    // - 公式イメージは Docker Hub から直接 pull（ECR ミラー化は将来課題）
    // - イメージは digest で固定する。タグは外部で別のイメージに差し替えられることがあり、
    //   そのときデプロイしていなくてもタスクの作り直しで新しいイメージを取得してしまう。
    //   版を上げるときは、ヘルスチェックが通ることを dev で確かめてから digest を差し替える。
    //   タグは版を読み取るためだけに併記している（digest があると pull ではタグを見ない）。
    const voicevoxContainer = this.taskDefinition.addContainer('voicevox', {
      containerName: 'voicevox',
      image: ecs.ContainerImage.fromRegistry(
        'voicevox/voicevox_engine:cpu-0.26.2@sha256:5bab72a79a45f2ad899a531200042800e149670d3b2ad7a5a1d66e5671ddfd3b'
      ),
      // VV_CPU_NUM_THREADS で並列合成リクエストを処理できるようにする（Issue #3356）。
      // 当初は command で --cpu_num_threads を渡したが Docker CMD 上書きの影響で
      // コンテナが exit 2 で起動失敗したため、公式が明示的にサポートする
      // 環境変数経由（VV_CPU_NUM_THREADS）に切り替えている。
      environment: {
        VV_CPU_NUM_THREADS: '2',
      },
      essential: true,
      logging: ecs.LogDriver.awsLogs({
        streamPrefix: 'ecs',
        logGroup,
      }),
      portMappings: [
        {
          containerPort: 50021,
          protocol: ecs.Protocol.TCP,
        },
      ],
      // イメージには curl・wget・Python が無いので、bash の /dev/tcp で /version を GET し、
      // 応答の 1 行目が 200 かで判定する。つながらないときも 200 以外のときも、終了コードは 1 になる。
      healthCheck: {
        command: [
          'CMD',
          'bash',
          '-c',
          "exec 3<>/dev/tcp/127.0.0.1/50021 && printf 'GET /version HTTP/1.0\\r\\n\\r\\n' >&3 && head -n 1 <&3 | grep -q ' 200 '",
        ],
        interval: cdk.Duration.seconds(15),
        timeout: cdk.Duration.seconds(5),
        retries: 5,
        startPeriod: cdk.Duration.seconds(60),
      },
    });

    const webContainer = this.taskDefinition.addContainer('livetalk-web', {
      containerName: 'livetalk-web',
      image: ecs.ContainerImage.fromRegistry(`${ecrRepositoryUri}:${imageTag}`),
      logging: ecs.LogDriver.awsLogs({
        streamPrefix: 'ecs',
        logGroup,
      }),
      environment: {
        // admin 等と同じく environment 値をそのまま渡す。
        // 'development' にすると @nagiyu/nextjs の cookie 名サフィックスと domain スコープが
        // Auth サービスの発行 cookie とずれるため、'dev' / 'prod' を使う。
        NODE_ENV: environment,
        // LIVETALK_ENV: EMF メトリクスの Environment ディメンション専用（Issue #3320）。
        // Next.js は next start で NODE_ENV を 'production' に強制上書きするため、
        // メトリクス用の環境識別子として別変数を用意する。
        LIVETALK_ENV: environment,
        // NAGIYU_ENV: 共通ライブラリ (`@nagiyu/nextjs`) が、NextAuth の Cookie のドメインと名前を
        // dev / prod で切り替えるために読む。LIVETALK_ENV と同じ理由 (NODE_ENV が 'production' に
        // 上書きされる) で別変数が必要で、変数名は共通ライブラリが決めているため、この名前で渡す。
        // 未設定は prod 扱いになる。
        NAGIYU_ENV: environment,
        PORT: '3000',
        APP_VERSION: appVersion,
        // Auth サービスの URL（サインインリダイレクト先）
        NEXT_PUBLIC_AUTH_URL: authUrl,
        // 自サービスのベース URL（callbackUrl 生成用）
        APP_URL: appUrl,
        // NextAuth v5 が内部ホスト名（ip-10-x-x-x.ec2.internal）へフォールバックしないよう
        // 公開 URL を明示する。未設定時は ECS コンテナの内部ホスト名が AUTH_URL に使われ、
        // サインイン・セッション検証のリダイレクトが ERR_NAME_NOT_RESOLVED で失敗する原因となる。
        AUTH_URL: appUrl,
        // VOICEVOX エンジンの接続先（同 Task 内 localhost）
        VOICEVOX_URL: 'http://localhost:50021',
        // DynamoDB Single Table 名（Phase 2a で導入）。
        // `@nagiyu/aws` の `getTableName()` がこの環境変数を参照する。
        DYNAMODB_TABLE_NAME: dynamoTableName,
        // Phase 4a / #3327: Node.js の new Date() を JST 基準にし、getTimeOfDay() の
        // 時間帯判定（朝/昼/夜）を正しく動作させる。ISO8601 タイムスタンプは UTC のまま。
        TZ: 'Asia/Tokyo',
        // エラーイベント登録テーブル（Phase 5f / Issue #3369）
        ERROR_EVENTS_TABLE_NAME: `nagiyu-error-events-${environment}`,
      },
      secrets: {
        // NextAuth v5 が JWT 署名・検証に使用する secret。Auth サービスと同じ値が必要。
        AUTH_SECRET: ecs.Secret.fromSecretsManager(authSecret),
        // OpenAI API キー（Phase 2b）。アプリは process.env.OPENAI_API_KEY で参照する。
        OPENAI_API_KEY: ecs.Secret.fromSecretsManager(openAiApiKeySecret),
        // VAPID キー（Phase 5d / #3346）。Web Push subscribe / vapid-public-key route が参照する。
        // JSON の各フィールドをキー指定で個別に取得する。
        VAPID_PUBLIC_KEY: ecs.Secret.fromSecretsManager(vapidSecret, 'publicKey'),
        VAPID_PRIVATE_KEY: ecs.Secret.fromSecretsManager(vapidSecret, 'privateKey'),
      },
      portMappings: [
        {
          containerPort: 3000,
          protocol: ecs.Protocol.TCP,
        },
      ],
    });

    // VOICEVOX が HEALTHY になるまで web コンテナの起動を遅延させる。
    // これにより /api/echo 初回呼び出しで VOICEVOX 接続不可になる事故を防ぐ。
    webContainer.addContainerDependencies({
      container: voicevoxContainer,
      condition: ecs.ContainerDependencyCondition.HEALTHY,
    });

    // VOICEVOX 起動待ちを含む Service の healthCheckGracePeriod を確保する（VOICEVOX の
    // startPeriod 60s に余裕を持たせる）。
    // dev は Fargate Spot でコスト削減（中断されても Service が自動復旧するため許容）。
    // prod はユーザー利用中の中断を避けるためオンデマンドを維持（Issue #3356）。
    this.service = new ecs.FargateService(this, 'Service', {
      cluster,
      taskDefinition: this.taskDefinition,
      serviceName: `nagiyu-livetalk-service-${environment}`,
      desiredCount: 1,
      assignPublicIp: true,
      securityGroups: [this.ecsTaskSecurityGroup],
      vpcSubnets: {
        subnets: vpc.publicSubnets,
      },
      healthCheckGracePeriod: cdk.Duration.seconds(120),
      capacityProviderStrategies: [
        {
          capacityProvider: environment === 'dev' ? 'FARGATE_SPOT' : 'FARGATE',
          weight: 1,
        },
      ],
    });

    // ECS Task が DynamoDB Single Table を読み書きできるよう IAM 権限を付与する。
    // PITR や Backup 系の操作は不要、Read/Write のみで十分。
    dynamoTable.grantReadWriteData(taskRole);

    // エラーイベント書き込み権限（Phase 5f / Issue #3369）。batch と同じ設定。
    grantErrorEventsWrite(taskRole, environment);

    // ALB ターゲットには明示的に livetalk-web:3000 を指定する。
    // attachToApplicationTargetGroup() の暗黙的なデフォルトは「最初に addContainer された
    // コンテナ」を拾うため、複数コンテナ構成では voicevox:50021 が誤ってターゲットになり
    // ALB health check が voicevox に向かい全タスクが unhealthy で再起動を繰り返す事故が起きた。
    // 順番依存を排除するため、container/port を明示的に渡す。
    targetGroup.addTarget(
      this.service.loadBalancerTarget({
        containerName: 'livetalk-web',
        containerPort: 3000,
      })
    );

    cdk.Tags.of(this).add('Application', 'nagiyu');
    cdk.Tags.of(this).add('Environment', environment);
    cdk.Tags.of(this).add('ManagedBy', 'CDK');
    cdk.Tags.of(this).add('Component', 'livetalk');

    new cdk.CfnOutput(this, 'ServiceName', {
      value: this.service.serviceName,
      description: 'LiveTalk ECS Service name',
    });

    new cdk.CfnOutput(this, 'ServiceArn', {
      value: this.service.serviceArn,
      description: 'LiveTalk ECS Service ARN',
    });

    new cdk.CfnOutput(this, 'TaskDefinitionArn', {
      value: this.taskDefinition.taskDefinitionArn,
      description: 'LiveTalk Task Definition ARN',
    });

    new cdk.CfnOutput(this, 'TaskSecurityGroupId', {
      value: this.ecsTaskSecurityGroup.securityGroupId,
      description: 'LiveTalk ECS Task Security Group ID',
    });

    new ssm.StringParameter(this, 'ServiceNameParam', {
      parameterName: SSM_PARAMETERS.LIVETALK_ECS_SERVICE_NAME(environment),
      stringValue: this.service.serviceName,
      description: 'LiveTalk ECS Service name',
      tier: ssm.ParameterTier.STANDARD,
    });
  }
}
