---
sources:
  - infra/bin/app.ts
  - infra/lib/cloudfront-stack.ts
  - infra/lib/github-actions-stack.ts
  - .github/workflows/deploy.yml
sources_hash: 28c738e9da0cc09d277100f8c428ab56e294487347724791ab37c0ccf48e073a
---

# LiveTalk のデプロイ先

LiveTalk の Web は共有の ECS クラスター上の Fargate サービスとして動き、専用の ALB を経由して CloudFront から公開される。バッチは Lambda + EventBridge で動く。dev と prod の両方にデプロイする。

## ホスト名

| 環境 | ホスト名 |
|---|---|
| dev | `live-talk.dev.nagiyu.com` |
| prod | `live-talk.nagiyu.com` |

サービス名は `livetalk` だが、サブドメインは dev も prod も `live-talk` である。`infra/lib/cloudfront-stack.ts` が `live-talk` を直接書き、CloudFront のカスタムドメインと Route53 の ALIAS の相対名を決める。ホスト名の組み立ては nagiyu-platform の [デプロイ先](https://github.com/nagiyu/nagiyu-platform/blob/develop/docs/platform/specs/deploy.md#ホスト名の決め方) に従う。

DNS レコードは、環境によらず `NagiyuLiveTalkCloudFront{Env}` が自分のスタックで ALIAS を作る。shared の prod 用 CNAME 一覧には入っていない。

## スタック

`infra/bin/app.ts` が作る。環境は CDK の context `env` (既定は `dev`) で決まり、`{Env}` は `Dev` か `Prod`。dev と prod は別の AWS アカウントにある。

| スタック | 役割 | 含むリソース |
|---|---|---|
| `NagiyuLiveTalkEcr{Env}` | Web のイメージの置き場 | ECR リポジトリ |
| `NagiyuLiveTalkBatchEcr{Env}` | バッチのイメージの置き場 | ECR リポジトリ |
| `NagiyuLiveTalkSecrets{Env}` | シークレット | Secrets Manager のシークレット ([シークレット](./resource/secrets.md)) |
| `NagiyuLiveTalkAlb{Env}` | Web の入口 | ALB |
| `NagiyuLiveTalkDynamoDB{Env}` | データの保存先 | DynamoDB テーブル |
| `NagiyuLiveTalkService{Env}` | Web の実行 | 共有クラスター上の ECS サービス (Fargate)。ALB のスタックに依存する |
| `NagiyuLiveTalkCloudFront{Env}` | 公開の入口と DNS | CloudFront、S3 バケット、Route53 の ALIAS。ALB のスタックに依存する |
| `NagiyuLiveTalkBatch{Env}` | 定期バッチ | Lambda、EventBridge ルール |
| `NagiyuLiveTalkAlarms{Env}` | 監視 | CloudWatch アラーム。ALB のスタックに依存する |
| `NagiyuLiveTalkGitHubActions{Env}` | このリポジトリの GitHub Actions が AWS に入るためのロール | IAM ロール (dev のアカウントは `livetalk-github-actions-dev` と `-pr`、prod のアカウントは `-prod`) |

ロールのスタックのリージョンは、環境変数 `CDK_DEFAULT_REGION` で、未設定なら `us-east-1`。ほかのスタックは `us-east-1` に固定する。

### GitHub Actions のロール

ロールは、同じ名前の GitHub Environment (`dev` / `prod`) のジョブか、PR のジョブ (`-pr`) だけが引き受けられる。権限は、デプロイが実際に使う操作を、このサービスの資材に絞っている。どのロールにも同じ権限が付く。

| 権限 | 使うところ |
|---|---|
| CDK の bootstrap のロール (`cdk-hnb659fds-*`) の引き受け | `cdk diff` と `cdk deploy` |
| `nagiyu-livetalk-ecr-{env}` と `nagiyu-livetalk-batch-ecr-{env}` への push (push の最後に確かめるマニフェストの読み取りを含む) と、ECR のログイン | イメージの push |
| `/nagiyu/livetalk/{env}/openai/api-key` と `nagiyu-livetalk-vapid-{env}` の `secretsmanager:GetSecretValue` | バッチのスタックの `cdk diff` と `cdk deploy` に渡す context |
| 共有クラスター `nagiyu-shared-cluster-{env}` の中の、`nagiyu-livetalk-service-{env}` の `ecs:UpdateService` と `ecs:DescribeServices` | ECS のサービスの再デプロイと、安定の待ち |
| `/nagiyu/livetalk/{env}/alb/dns-name` と `/nagiyu/livetalk/{env}/cloudfront/custom-domain` の `ssm:GetParameter` | ヘルスチェックの宛先と、要約に出すドメイン |
| `NagiyuLiveTalk*` のスタックの `cloudformation:DescribeStacks` | スタックの出力の読み取り |
| public ECR のログイン | イメージのビルド (ベースイメージの pull) |

土台の資材に触れるのは、共有クラスターの中の、自分の ECS のサービスの操作だけである。auth のシークレットは読まない。

ロールができるまで CI は AWS に入れないため、スタックを最初に作るときは、合成したテンプレートを人が CloudFormation の画面から上げる。

## デプロイの流れ

`.github/workflows/deploy.yml` が行う。

| 項目 | 内容 |
|---|---|
| トリガー | develop・`integration/**`・master への push (文書と docs のサイト・テスト・検査と docs の公開のワークフローなど、デプロイする資材に関わらないものだけの変更では走らない)。手動実行 (下の「手動実行の入力」) |
| デプロイ先の環境 | 手動実行は選んだ環境。master への push は prod、それ以外の push は dev |
| AWS の認証 | デプロイ先の環境と同じ名前の GitHub Environment の変数 `AWS_ROLE_ARN` のロール |
| 並行実行 | 環境ごとに直列化する。実行中の run は止めず、待機中は最新だけ残す。dev のロックの判定と書き込みも、この直列化の中で行う |
| dev のロック | dev へデプロイするときと、持ち越しへ付け替えるときに使う (下の「dev のロック」) |
| イメージのタグ | コミットの SHA。web と batch で同じ |
| 版 | web の `package.json` の `version`。web のイメージのビルドと、CDK の `APP_VERSION` に渡す |

### 手動実行の入力

| 入力 | 内容 |
|---|---|
| `environment` | `dev` か `prod` |
| `mode` | `diff` (差分を見るだけ) か `deploy` (デプロイまで行う) |
| `pr-number` | dev へデプロイするときと、`hold-only` のときに要る。ロックの持ち主にする PR 番号 |
| `hold` | ロックを持ち越し (`pr-{PR 番号}.hold`) にして、デプロイする |
| `hold-only` | デプロイせずに、`pr-number` の PR のロックを持ち越しに付け替えるだけにする。`mode` によらず、デプロイには進まない |

### dev のロック

dev へのデプロイは、dev のアカウントの S3 バケット `nagiyu-dev-lock` に置くロックで、このリポジトリのほかのブランチのデプロイと排他する。キーの形と、ロックの部品 (nagiyu-workflows の `dev-lock-pr`・`dev-lock`・`dev-lock-current`) の振る舞いは、[nagiyu-workflows の dev のロック](https://github.com/nagiyu/nagiyu-workflows/blob/develop/docs/dev-lock.md) にある。決まりは nagiyu-platform の [ブランチの規約](https://github.com/nagiyu/nagiyu-platform/blob/develop/docs/platform/rules/branching.md) の「dev 環境」にある。

| 場面 | 振る舞い |
|---|---|
| push | 先頭のコミットをマージコミットに持つ PR を引く。引けなければ、デプロイせずに成功で終わる |
| 手動実行 | `pr-number` の PR を使う |
| ほかのブランチのロックがある | 持ち主を警告に出し、差分もデプロイもせずに成功で終わる |
| develop へのマージ | 最初に、マージ元の integration のロックを、持ち越しを含めてすべて消す |
| デプロイが通った | 載せたブランチとコミットを `livetalk/current` に書く (`record-current` ジョブ) |

ロックを置くのはこのワークフローで、消すのは確認を終えた側である。ロールに足す権限は無い。バケットのポリシーが、名前が `-github-actions-dev` で終わるロールに読み書きを許している ([dev のロックの置き場](https://github.com/nagiyu/nagiyu-shared-infra/blob/develop/docs/specs/resource/dev-lock.md))。

```mermaid
flowchart TD
    A[diff<br/>全スタックの差分] --> B[infrastructure-ecr<br/>ロール / Ecr / BatchEcr / Secrets]
    B --> C[build<br/>Web のイメージを push]
    B --> D[build-batch<br/>バッチのイメージを push]
    C --> E[infrastructure-app<br/>DynamoDB / Alb / Service / Alarms]
    E --> F[ECS の再デプロイと安定待ち]
    F --> G[今の CloudFront を通してヘルスチェック]
    G --> H[infrastructure-cloudfront<br/>CloudFront]
    D --> I[infrastructure-batch<br/>Batch]
    H --> J[summary]
    I --> J
    H --> K[record-current<br/>dev に載ったものを書く]
    I --> K
```

| ジョブ | 内容 |
|---|---|
| `diff` | dev ではロックを取る。ロックを取れなかったとき、PR を引けなかったとき、`hold-only` のときは、ここで終わる。そのあと、シークレットを取り出し、全スタックの `cdk diff` をログに残す。手動実行で `diff` を選んだときは、ここで終わる |
| `infrastructure-ecr` | ロール・ECR 2 つ・Secrets のスタックをデプロイする。ロールに足した権限が、同じ実行の後続のジョブから効くよう、ロールのスタックを先に置く |
| `build` | ECR のスタックの出力からリポジトリを取り出し、Web のイメージをビルドして push する |
| `build-batch` | 同じく、バッチのイメージをビルドして push する (`build` と並行) |
| `infrastructure-app` | DynamoDB・ALB・Service・Alarms をデプロイし、ECS のサービスを強制的に再デプロイして安定するまで待つ。そのあと、カスタムドメインの `/api/health` が 200 を返すまで確かめる。ALB は CloudFront からの入りしか受けないので、CloudFront を更新する前の、今の CloudFront を通す。CloudFront のオリジンは ALB の DNS 名で、ALB を作り直さない限り変わらない |
| `infrastructure-batch` | シークレットを取り出し、Batch をデプロイする (`build-batch` の後) |
| `infrastructure-cloudfront` | `infrastructure-app` の後に CloudFront をデプロイする。デプロイの後のヘルスチェックはしない |
| `summary` | 結果を要約に出す。デプロイの途中で落ちても出す |
| `record-current` | dev だけ。Web とバッチのデプロイが通ったら、載せたブランチとコミットを `livetalk/current` に書く |

シークレットは、OpenAI の API キーを `--context openAiApiKey` に、VAPID キーの公開鍵と秘密鍵を `--context vapidPublicKey` と `vapidPrivateKey` に渡す ([シークレット](./resource/secrets.md))。

## 理由

- リージョンを `us-east-1` に固定する。CloudFront の証明書が `us-east-1` にあり ([DNS と証明書](https://github.com/nagiyu/nagiyu-platform/blob/develop/docs/platform/specs/resource/dns-certificate.md))、CloudFront のスタックをそのリージョンに作る必要があるため。サービスのほかのスタックも、同じリージョンにそろえる
- `livetalk/current` を、Web とバッチの両方が通ったときだけ書く。どちらかが落ちた run の資材を、載ったものとして読ませないため
- バッチのスタックは、バッチのイメージを push した後にデプロイする。Lambda は、その実行で push したタグのイメージを指すため、先に更新すると、まだ無いイメージを指す
