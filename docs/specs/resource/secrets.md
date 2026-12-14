---
sources:
  - infra/lib/secrets-stack.ts
  - infra/lib/ecs-service-stack.ts
  - infra/lib/batch-stack.ts
  - infra/bin/app.ts
  - .github/workflows/deploy.yml
  - batch/src/lib/secrets.ts
sources_hash: e7b8424be84652f4bdc33196c052484b62bef9a21a47a1b5d5e20205274545e0
---

# シークレット

OpenAI の API キーと、Web Push の VAPID 鍵を持つ Secrets Manager のシークレット。値は、Web ではタスクの起動のときに ECS が取り出して環境変数に入れ、バッチでは実行のたびに Lambda が Secrets Manager から読む。

## リソース

| 名前 | 種類 | 用途 | スタック |
|---|---|---|---|
| `/nagiyu/livetalk/{env}/openai/api-key` | Secrets Manager のシークレット | OpenAI の API キー ([OpenAI の使い方](./openai.md)) | `NagiyuLiveTalkSecrets{Env}` |
| `nagiyu-livetalk-vapid-{env}` | Secrets Manager のシークレット | Web Push の VAPID 鍵のペア | `NagiyuLiveTalkSecrets{Env}` |

`{env}` は `dev` か `prod`、`{Env}` は `Dev` か `Prod`。名前は `@nagiyu/infra-common` の `SECRET_NAMES` ([参照名](https://github.com/nagiyu/nagiyu-infra-common/blob/develop/docs/references.md)) が持つ。タグは `Application` が `nagiyu`、`Environment` が環境名、`ManagedBy` が `CDK`、`Component` が `livetalk`。

`AUTH_SECRET` は Auth が作るシークレットを読むだけで、LiveTalk では作らない ([Auth のシークレット](https://github.com/nagiyu/nagiyu-platform/blob/develop/docs/services/auth/specs/resource/secrets.md)、[認証の規約](https://github.com/nagiyu/nagiyu-platform/blob/develop/docs/platform/rules/authentication.md))。

## 設定値

| シークレット | 値の形 | 作られたときの値 |
|---|---|---|
| OpenAI API キー | 文字列 (API キーそのもの。JSON ではない) | `PLACEHOLDER`。実際のキーで上書きする (下の「手順」) |
| VAPID | JSON `{"publicKey": "...", "privateKey": "..."}` | 公開鍵・秘密鍵とも `PLACEHOLDER`。実際の鍵で上書きする (下の「手順」) |

- 環境ごとに別の値を使う
- VAPID 鍵は、Web ([Web の実行環境](./web-runtime.md)) とバッチの通知 ([バッチの実行環境](./batch-runtime.md)) が同じ値を使う

## 環境変数

値を読む主体と、反映のされ方は、Web とバッチで違う。どちらも、値は CloudFormation のテンプレートにも、タスク定義や Lambda の設定にも残らない。

| 読み手 | 読み方 | 環境変数 |
|---|---|---|
| Web (ECS のタスク) | コンテナの `secrets` (`valueFrom`)。タスクの起動のときに、タスク実行ロールが取り出す。タスク定義には ARN の参照だけが残る | `AUTH_SECRET`、`OPENAI_API_KEY`、`VAPID_PUBLIC_KEY`、`VAPID_PRIVATE_KEY` ([Web の実行環境](./web-runtime.md)) |
| バッチ (Lambda) | 実行のたびに、実行ロールが Secrets Manager の `GetSecretValue` で読む。Lambda の環境変数には、シークレットの名前だけを入れる | `OPENAI_API_KEY_SECRET_NAME` (通知・集約・取得)、`VAPID_SECRET_NAME` (通知) ([バッチの実行環境](./batch-runtime.md)) |

- デプロイのワークフローは、シークレットの値を読まず、CDK の context でも渡さない ([デプロイ先](../deploy.md))
- 値を変えたとき
    - Web: 動いているタスクには届かない。新しいタスクを起動すると反映される ([値を入れる・変える](#値を入れる変える))
    - バッチ: 次の実行から反映される。読んだ値を実行をまたいで持たないため、再デプロイは要らない

## 理由

- シークレットは、`NagiyuLiveTalkSecrets{Env}` で、仮の値で作り、実際の値は人が上書きする。Web の ECS のスタックとバッチのスタックは、シークレットを名前で取り込むだけで、作らない。作ると、人が入れた値を上書きしてしまう
- Web がシークレットを `secrets` で受けるのは、`environment` に平文を入れると、CloudFormation のテンプレートとタスク定義に値が残るため ([Web の実行環境](./web-runtime.md)の「理由」)
- バッチが実行のときに読むのは、Lambda の環境変数には ECS の `secrets` のように Secrets Manager を参照する仕組みが無く、値を入れると CloudFormation のテンプレートと Lambda の設定に平文で残るため ([バッチの実行環境](./batch-runtime.md)の「理由」)

## 手順

AWS CLI は、環境ごとに `--profile nagiyu-dev` か `--profile nagiyu-prod` を付ける。

### 値を入れる・変える

1. シークレットの値を上書きする

    OpenAI API キー。

    ```bash
    aws secretsmanager put-secret-value \
        --secret-id /nagiyu/livetalk/{env}/openai/api-key \
        --secret-string '<API キー>' \
        --region us-east-1 --profile nagiyu-{env}
    ```

    VAPID 鍵。`{"publicKey":"...","privateKey":"..."}` の形で、鍵のペアは `web-push generate-vapid-keys --json` で作れる。

    ```bash
    aws secretsmanager put-secret-value \
        --secret-id nagiyu-livetalk-vapid-{env} \
        --secret-string '{"publicKey":"<公開鍵>","privateKey":"<秘密鍵>"}' \
        --region us-east-1 --profile nagiyu-{env}
    ```

2. 反映する

    | 読み手 | 反映の方法 |
    |---|---|
    | Web | ECS のサービスを強制的に再デプロイする (下のコマンド)。LiveTalk のデプロイ ([デプロイ先](../deploy.md)) も、ECS のサービスを強制的に再デプロイするので、値を届ける |
    | バッチ | 何もしない。次の実行から新しい値を読む |

    ```bash
    aws ecs update-service \
        --cluster nagiyu-shared-cluster-{env} \
        --service nagiyu-livetalk-service-{env} \
        --force-new-deployment \
        --region us-east-1 --profile nagiyu-{env}
    ```

3. 確かめる。Web は、新しいタスクが安定したあとに、チャットで応答が返ること。バッチは、次の実行が失敗せずに終わること
