# ベースイメージ
FROM node:26-alpine AS base

# ビルドステージ
FROM base AS builder
WORKDIR /app

# ビルド引数を受け取る
ARG APP_VERSION=1.0.0
ENV APP_VERSION=${APP_VERSION}

# ルートの package.json と、このサービスのワークスペースをコピー
COPY package*.json .npmrc ./
COPY core ./core/
COPY web ./web/
COPY batch ./batch/

# 依存関係をインストール（ソースコード存在下で実行）
RUN npm ci

# core、web の順にビルドする
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build --workspace=@nagiyu/livetalk-core
RUN npm run build --workspace=@nagiyu/livetalk-web

# 本番ステージ（ECS Fargate 上で直接 node server.js を起動する。
# Lambda Web Adapter は ECS では不要なので組み込まない）
FROM base AS runner
WORKDIR /app

# ヘルスチェック用に curl をインストール
RUN apk add --no-cache curl

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3000

# Next.js が生成した standalone ビルドをコピー
# standalone には必要な依存関係と server.js が全て含まれている
COPY --from=builder /app/web/.next/standalone ./

# public と static は別途コピーが必要
COPY --from=builder /app/web/public ./web/public
COPY --from=builder /app/web/.next/static ./web/.next/static

EXPOSE 3000

# アプリケーションを起動
CMD ["node", "web/server.js"]
