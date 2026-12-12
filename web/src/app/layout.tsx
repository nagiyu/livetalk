import type { Metadata, Viewport } from 'next';
import Script from 'next/script';
import { ServiceWorkerRegistration } from '@nagiyu/react';
import { ServiceLayout } from '@nagiyu/ui';
import { SessionProviderWrapper } from '@nagiyu/ui/session-provider';
import ClientErrorReporter from '@/components/ClientErrorReporter';
import CharacterLicenseText from '@/components/CharacterLicenseText';
import LiveTalkHeader from '@/components/LiveTalkHeader';
import { CharacterProvider } from '@/lib/characters/CharacterContext';
import '@nagiyu/ui/tokens.css';
import '@nagiyu/ui/base.css';
import { getSession } from '@/lib/server/session';
import { liveTalkTermsSections } from '@/lib/legal/terms-data';
import { liveTalkPrivacySections } from '@/lib/legal/privacy-data';

export const metadata: Metadata = {
  title: 'LiveTalk',
  description: 'Live2D と AI を組み合わせたコンパニオン PWA',
  manifest: '/manifest.json',
  // iOS PWA（ホーム画面追加）で Web Push を受けるための設定（#5e と連携）
  appleWebApp: {
    capable: true,
    title: 'リブトーク',
    statusBarStyle: 'default',
  },
  icons: {
    icon: '/icon-192x192.png',
    apple: '/icon-192x192.png',
  },
};

export const viewport: Viewport = {
  themeColor: '#1976d2',
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const version = process.env.APP_VERSION || '0.1.0';

  // NEXT_PUBLIC_AUTH_URL はサーバーのランタイム env から解決する。
  // client component 内で参照するとビルド時インライン化で空文字になるため、
  // サーバーで解決して prop として渡す（page.tsx の HomePageClient と同方式）。
  // これにより ECS タスク定義のランタイム env が正しくサインアウト URL に反映される。
  const authUrl = process.env.NEXT_PUBLIC_AUTH_URL ?? '';

  // 管理者だけに見せるキャラの出し分けに使う。未ログインは空のロールとして扱う
  const session = await getSession();
  const roles = session?.user.roles ?? [];

  return (
    <html lang="ja">
      <body>
        {/* Cubism Core は pixi-live2d-display が window.Live2DCubismCore を参照するため
            他のスクリプトより先にロードする必要がある。
            html 直下に置くと React が不正な入れ子として扱うため body の中に置く
            (beforeInteractive は body の中でも先に読み込まれる) */}
        <Script src="/assets/cubism-core/live2dcubismcore.min.js" strategy="beforeInteractive" />
        {/* 許可済みユーザーの購読は、ブラウザ側で失われることがあるため訪問のたびに作り直して送る */}
        <ServiceWorkerRegistration resubscribe />
        {/*
          CharacterProvider で最外をラップする。
          フッターは ServiceLayout 内部でレンダリングされるため、
          CharacterLicenseText（client component）がここで生成されても
          レンダリング位置（Provider 配下）で context が正しく解決される。

          SessionProviderWrapper は ServiceLayout 全体（headerSlot 含む）を包む。
          LiveTalkHeader は useSession を使うため、SessionProvider の内側にある必要がある。
          layout.tsx は server component のまま維持する。
        */}
        <CharacterProvider roles={roles}>
          <SessionProviderWrapper>
            <ServiceLayout
              headerSlot={<LiveTalkHeader authUrl={authUrl} />}
              footerProps={{
                version,
                termsContent: liveTalkTermsSections,
                privacyContent: liveTalkPrivacySections,
                commercialTransactionsHref: '/legal/tokushoho',
                licenseText: <CharacterLicenseText />,
              }}
            >
              <ClientErrorReporter />
              {children}
            </ServiceLayout>
          </SessionProviderWrapper>
        </CharacterProvider>
      </body>
    </html>
  );
}
