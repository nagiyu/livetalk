import type { Config } from 'jest';

/**
 * 契約テスト（tests/contract/）専用の Jest 設定
 *
 * DynamoDB Local（サービスコンテナ等）への接続を前提とするため、
 * デフォルトの `npm test`（jest.config.ts）とは分離し、`npm run test:contract` からのみ実行する。
 * カバレッジ閾値は契約テストの対象外のため設定しない。
 */
const config: Config = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  roots: ['<rootDir>/tests/contract'],
  testMatch: ['**/*.test.ts'],
  moduleFileExtensions: ['ts', 'js'],
  // ドリフトガードは infra/ の CDK のスタックを合成する。infra/ は別の npm プロジェクトなので、
  // aws-cdk-lib をそこから解決し、スタックと同じ 1 つの aws-cdk-lib を使う (2 つあると、
  // App と Stack の組み合わせの検査で落ちる)。先に infra/ で `npm ci` が要る
  modulePaths: ['<rootDir>/../infra/node_modules'],
  moduleNameMapper: {
    // `@nagiyu/aws/testing` は exports に載せていないため、パッケージ内の CJS 版を直接指す。
    // npm がルートへ上げるかどうかはロックの中身で変わるため、core の下とルートの順に探す
    '^@nagiyu/aws/testing$': [
      '<rootDir>/node_modules/@nagiyu/aws/dist/cjs/testing/index.js',
      '<rootDir>/../node_modules/@nagiyu/aws/dist/cjs/testing/index.js',
    ],
    '^(\\.{1,2}/.*)\\.js$': '$1', // Remove .js extension for ts-jest
  },
  // ts-jest の型診断: 未解決モジュール(2307)等のみ抑止し、他の型エラーは検出を維持する
  transform: {
    '^.+\\.tsx?$': ['ts-jest', { diagnostics: { ignoreCodes: [2307, 151002] } }],
  },
  modulePathIgnorePatterns: ['<rootDir>/../package.json'],
};

export default config;
