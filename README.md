<p align="center">
  <a href="https://gozaru.fans">
    <picture>
      <img src="https://gozaru.fans/logo128.png">
    </picture>
  </a>
  <h1 align="center">gozaru.fans</h1>
</p>

**Unofficial** fan site for Hololive 6th generation, Iroha Kazama.

[![MIT License](https://img.shields.io/badge/License-MIT-green.svg)](https://choosealicense.com/licenses/mit/)

## Run Locally

1. Install supabase cli. https://supabase.com/docs/guides/cli.
1. Clone this repository.
1. `$ supabase login`
1. `$ supabase init`
1. `$ supabase start`
1. Write the output environment variables to .env.local copied from .env.sample.
1. `$ npm run db:migrate`
1. If you need sample data, run: `$ npm run db:seed`
1. `$ npm run dev`

## テスト

依存関係のインストール後、次を実行します。ローカル E2E には `.env.local` の `NEXT_PUBLIC_SUPABASE_URL` と `NEXT_PUBLIC_SUPABASE_ANON_KEY` が必要です。

```sh
# 型チェック
npm run type-check
# 静的解析
npm run lint
# 単体テスト
npm test
# 結合テスト用 Supabase を起動
npm run integration:start
# 認証・DB・ポリシーの結合テスト
npm run integration:test
# 結合テスト用 Supabase を停止
npm run integration:stop
# ブラウザでの E2E・画像差分テスト
npx playwright install --with-deps chromium webkit
npm run test:e2e
```

単体テストは外部サービスをモックします。結合テストは専用のローカル Supabase と一時データを使い、終了時に後片付けします。E2E は固定データを使い、外部通信への依存を抑えます。

結合テスト用 SQL はローカル専用です。本番設定を確認した時点のスナップショットに、テスト対象の変更を加えて使用します。本番へ適用しません。

画像差分は CI と同じ Playwright Docker イメージで確認し、基準画像を更新する際は意図した表示変更を確認します。

## Sentry の設定

Sentry を使う場合は、デプロイ先またはローカルの環境変数に以下を設定してください。未設定の場合、Sentry は初期化されません。

```env
NEXT_PUBLIC_SENTRY_DSN=
NEXT_PUBLIC_SENTRY_TRACES_SAMPLE_RATE=
NEXT_PUBLIC_SENTRY_ENABLE_LOGS=
NEXT_PUBLIC_SENTRY_SEND_DEFAULT_PII=
SENTRY_ORG=
SENTRY_PROJECT=
SENTRY_AUTH_TOKEN=
```

- `NEXT_PUBLIC_SENTRY_DSN`: Sentry の DSN
- `NEXT_PUBLIC_SENTRY_TRACES_SAMPLE_RATE`: Performance tracing の送信率。未設定時は `0`
- `NEXT_PUBLIC_SENTRY_ENABLE_LOGS`: Sentry logs を有効にするか。未設定時は有効、`false` で無効
- `NEXT_PUBLIC_SENTRY_SEND_DEFAULT_PII`: デフォルト PII を送信するか。未設定時は無効、`true` で有効
- `SENTRY_ORG`: Source Map をアップロードする Sentry organization slug
- `SENTRY_PROJECT`: Source Map をアップロードする Sentry project slug
- `SENTRY_AUTH_TOKEN`: Source Map アップロード用の認証トークン

`NEXT_PUBLIC_SENTRY_DSN` が設定されている場合のみ Sentry を初期化します。開発環境で送信したくない場合は、ローカルの環境変数から `NEXT_PUBLIC_SENTRY_DSN` を外してください。

## Features

- 歌枠検索

## License

[MIT](https://github.com/qisarazu/iroha-fansite/blob/main/LICENSE)
