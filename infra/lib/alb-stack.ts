import * as cdk from 'aws-cdk-lib';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import * as elbv2 from 'aws-cdk-lib/aws-elasticloadbalancingv2';
import * as ssm from 'aws-cdk-lib/aws-ssm';
import { Construct } from 'constructs';
import { Environment, SSM_PARAMETERS, importSharedVpc } from '@nagiyu/infra-common';

/**
 * AWS が管理する CloudFront のオリジン向けのプレフィックスリスト (`com.amazonaws.global.cloudfront.origin-facing`) の、us-east-1 での ID。
 * ID はリージョンごとに決まっている。CDK の lookup は合成のときに AWS へ問い合わせる権限が要るため、値を直に持つ
 */
const CLOUDFRONT_ORIGIN_FACING_PREFIX_LIST_ID = 'pl-3b927c52';

export interface LiveTalkAlbStackProps extends cdk.StackProps {
  environment: Environment;
}

/**
 * LiveTalk 専用 ALB スタック
 *
 * - 命名規則: `nagiyu-livetalk-alb-{env}`
 * - HTTP リスナー（port 80）→ Target Group へフォワード。HTTPS は CloudFront で終端する
 * - 入りは CloudFront のオリジン向けの IP からの 80 だけを許す
 * - アイドルタイムアウト 120 秒（将来の LLM ストリーミング向け）
 * - Health Check: `/api/health`
 * - Component: livetalk タグを付与
 *
 * 月額固定費（NLB と異なり ALB は最低 ~$22/月 が発生する）に留意。
 */
export class LiveTalkAlbStack extends cdk.Stack {
  public readonly loadBalancer: elbv2.ApplicationLoadBalancer;
  public readonly targetGroup: elbv2.ApplicationTargetGroup;
  public readonly listener: elbv2.ApplicationListener;
  public readonly albSecurityGroup: ec2.SecurityGroup;

  constructor(scope: Construct, id: string, props: LiveTalkAlbStackProps) {
    super(scope, id, props);

    const { environment } = props;

    const { vpc } = importSharedVpc(this, 'ImportedVpc', environment);

    this.albSecurityGroup = new ec2.SecurityGroup(this, 'AlbSecurityGroup', {
      vpc,
      securityGroupName: `nagiyu-livetalk-alb-sg-${environment}`,
      description: 'Security group for LiveTalk ALB',
      allowAllOutbound: true,
    });

    // 入りを CloudFront のオリジン向けの IP に絞り、CloudFront を迂回した直接のアクセスを ALB の手前で落とす。
    // CloudFront → ALB は HTTP だけなので、開けるのは 80 だけにする。
    // このプレフィックスリストはセキュリティグループのルールの数え方で 55 件に数えられ、既定の上限 (入り 60 件) の中で 1 本しか置けない
    this.albSecurityGroup.addIngressRule(
      ec2.Peer.prefixList(CLOUDFRONT_ORIGIN_FACING_PREFIX_LIST_ID),
      ec2.Port.tcp(80),
      'Allow HTTP from CloudFront origin-facing servers only'
    );

    this.loadBalancer = new elbv2.ApplicationLoadBalancer(this, 'LiveTalkAlb', {
      vpc,
      internetFacing: true,
      loadBalancerName: `nagiyu-livetalk-alb-${environment}`,
      securityGroup: this.albSecurityGroup,
      vpcSubnets: {
        subnets: vpc.publicSubnets,
      },
      idleTimeout: cdk.Duration.seconds(120),
    });

    this.targetGroup = new elbv2.ApplicationTargetGroup(this, 'LiveTalkTargetGroup', {
      vpc,
      port: 3000,
      protocol: elbv2.ApplicationProtocol.HTTP,
      targetType: elbv2.TargetType.IP,
      targetGroupName: `nagiyu-livetalk-tg-${environment}`,
      healthCheck: {
        path: '/api/health',
        interval: cdk.Duration.seconds(30),
        timeout: cdk.Duration.seconds(5),
        healthyThresholdCount: 2,
        unhealthyThresholdCount: 2,
        protocol: elbv2.Protocol.HTTP,
      },
      deregistrationDelay: cdk.Duration.seconds(30),
    });

    this.listener = this.loadBalancer.addListener('HttpListener', {
      port: 80,
      protocol: elbv2.ApplicationProtocol.HTTP,
      // 既定の open: true は、セキュリティグループに任意の IP からの入りを足し、上の絞り込みを無効にする
      open: false,
      defaultAction: elbv2.ListenerAction.forward([this.targetGroup]),
    });

    cdk.Tags.of(this).add('Application', 'nagiyu');
    cdk.Tags.of(this).add('Environment', environment);
    cdk.Tags.of(this).add('ManagedBy', 'CDK');
    cdk.Tags.of(this).add('Component', 'livetalk');

    new cdk.CfnOutput(this, 'AlbDnsName', {
      value: this.loadBalancer.loadBalancerDnsName,
      description: 'LiveTalk ALB DNS name',
    });

    new cdk.CfnOutput(this, 'AlbArn', {
      value: this.loadBalancer.loadBalancerArn,
      description: 'LiveTalk ALB ARN',
    });

    new cdk.CfnOutput(this, 'AlbListenerArn', {
      value: this.listener.listenerArn,
      description: 'LiveTalk ALB Listener ARN',
    });

    new cdk.CfnOutput(this, 'TargetGroupArn', {
      value: this.targetGroup.targetGroupArn,
      description: 'LiveTalk Target Group ARN',
    });

    new cdk.CfnOutput(this, 'AlbSecurityGroupId', {
      value: this.albSecurityGroup.securityGroupId,
      description: 'LiveTalk ALB Security Group ID',
    });

    new ssm.StringParameter(this, 'AlbDnsNameParam', {
      parameterName: SSM_PARAMETERS.LIVETALK_ALB_DNS_NAME(environment),
      stringValue: this.loadBalancer.loadBalancerDnsName,
      description: 'LiveTalk ALB DNS name',
      tier: ssm.ParameterTier.STANDARD,
    });

    new ssm.StringParameter(this, 'AlbArnParam', {
      parameterName: SSM_PARAMETERS.LIVETALK_ALB_ARN(environment),
      stringValue: this.loadBalancer.loadBalancerArn,
      description: 'LiveTalk ALB ARN',
      tier: ssm.ParameterTier.STANDARD,
    });

    new ssm.StringParameter(this, 'AlbListenerArnParam', {
      parameterName: SSM_PARAMETERS.LIVETALK_ALB_LISTENER_ARN(environment),
      stringValue: this.listener.listenerArn,
      description: 'LiveTalk ALB Listener ARN',
      tier: ssm.ParameterTier.STANDARD,
    });

    new ssm.StringParameter(this, 'TargetGroupArnParam', {
      parameterName: SSM_PARAMETERS.LIVETALK_ALB_TARGET_GROUP_ARN(environment),
      stringValue: this.targetGroup.targetGroupArn,
      description: 'LiveTalk Target Group ARN',
      tier: ssm.ParameterTier.STANDARD,
    });

    new ssm.StringParameter(this, 'AlbSecurityGroupIdParam', {
      parameterName: SSM_PARAMETERS.LIVETALK_ALB_SECURITY_GROUP_ID(environment),
      stringValue: this.albSecurityGroup.securityGroupId,
      description: 'LiveTalk ALB Security Group ID',
      tier: ssm.ParameterTier.STANDARD,
    });
  }
}
