# CLAUDE.md

## 運用ルール

運用ルール・skill・agent・docs は [nagiyu-platform](https://github.com/nagiyu/nagiyu-platform) にある。
このリポジトリだけでセッションが始まったら、nagiyu-platform を add_repo で足して、その CLAUDE.md を読むこと。

## このリポジトリ固有のこと

- LiveTalk (リブトーク) のサービスを持つ。中身は nagiyu-platform の `services/livetalk`・`infra/livetalk`・`docs/services/livetalk` から移したもの
- core・web・batch は、ルートの直下に npm workspaces で並べる。core は publish しない
- `infra/` のアプリのスタックは、スタック名と資材の名前を各ファイルに直に持つ。`infra/lib/service.ts` から組み立てるのは、GitHub Actions 用のロールのスタックだけ
- `docs/` の文書は frontmatter の `sources` と `sources_hash` で出典を持ち、PR で `.github/workflows/docs-sources.yml` が検査する。`sources` のコードを変えたら、文書の本文が今のコードと合っているかを見直し、push の前に手元でハッシュを計算して `sources_hash` に書く (nagiyu-platform の docs-write スキル)。PR のコメントに出るハッシュは、検査が落ちたときの確かめに使い、写すために push しない
- `infra/` は CDK のアプリで、ルートとは別の npm プロジェクト。`npm ci` と各 script は `infra/` で行う
- `capture/` (画面の撮影の仕組み) も、ルートとは別の npm プロジェクト。`npm ci` と各 script は `capture/` で行う。`docs/images/screen/` の画像はこれで撮り、撮り方は README の「画面の撮影」にある
- `docs-site/` (docs の公開サイト) も、ルートとは別の npm プロジェクト。`npm ci` と各 script は `docs-site/` で行う
