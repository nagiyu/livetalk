'use client';

import { Suspense, useLayoutEffect, useState } from 'react';
import { Box, Container, Typography } from '@mui/material';
import ChatInput from '@/components/ChatInput';
import ResponseDisplay from '@/components/ResponseDisplay';
import CharacterCanvas from '@/components/CharacterCanvas';
import ConsentModal from '@/components/ConsentModal';
import SafetyModal from '@/components/SafetyModal';
import NotificationToggle from '@/components/NotificationToggle';
import InstallGuide from '@/components/InstallGuide';
import NotificationPermission from '@/components/NotificationPermission';
import CharacterSelectButton from '@/components/CharacterSelectButton';
import StudyStatusBadge from '@/components/StudyStatusBadge';
import LiveCallAudio from '@/components/LiveCallAudio';
import LiveCallButton from '@/components/LiveCallButton';
import LiveTranscript from '@/components/LiveTranscript';
import { useCharacter } from '@/lib/characters/CharacterContext';
import {
  canLiveCall,
  getCharacterDisplay,
  hasCharacterProfile,
} from '@/lib/characters/client-profiles';
import { useAudioContext } from '@/lib/audio/useAudioContext';
import { useAudioQueue } from '@/lib/audio/useAudioQueue';
import { useConsent } from '@/lib/home/useConsent';
import { useOnboarding } from '@/lib/home/useOnboarding';
import { useFirstWord } from '@/lib/home/useFirstWord';
import { usePendingNotifications } from '@/lib/home/usePendingNotifications';
import { useLifecycle } from '@/lib/home/useLifecycle';
import { useCharacterQuerySync } from '@/lib/home/useCharacterQuerySync';
import { useChatStream } from '@/lib/home/useChatStream';
import { useChatViewportHeight } from '@/lib/home/useChatViewportHeight';
import { useAutoScrollToEnd } from '@/lib/home/useAutoScrollToEnd';
import { useLiveCall } from '@/lib/live-call/useLiveCall';
import { LIVE_CALL_STATUS_LABELS } from '@/lib/live-call/constants';
import type { ChatPhase } from '@/lib/home/types';

/**
 * 会話の領域 (スクロール領域) の最小の高さ (px)。
 * 最新の応答の吹き出しが入る高さを下限にして、短い画面でも潰さない。
 */
const CONVERSATION_MIN_HEIGHT = 140;

export interface HomePageClientProps {
  /**
   * auth サービスのベース URL。勉強の札からプランの画面へ遷移するときに使う。
   * client component 内で process.env.NEXT_PUBLIC_AUTH_URL を参照するとビルド時インライン化で
   * 空文字になるため、サーバーコンポーネント (page.tsx) でランタイム env から解決して渡す。
   */
  authUrl: string;
}

/**
 * Phase 2c のチャット画面（Phase 2f で Web Audio 再生に切替）。
 *
 * - LLM 応答を NDJSON ストリームで受信し、テキストを逐次表示
 * - 文単位の音声（base64 WAV）を AudioBuffer に decode して順番に再生
 * - iOS Safari 対策として AudioContext を user gesture で resume し、
 *   CharacterCanvas に AudioBuffer + AudioContext を渡して Web Audio で再生する
 *   （HTMLAudioElement の autoplay 制約を回避）
 *
 * useSearchParams を使うため、ページ本体は Suspense 境界の内側に置く
 * （App Router の prerender 要件。下部の HomePageClient でラップする）。
 *
 * ナビゲーション（私が覚えていること・ノート・ステータス）・サインアウト・退会の導線は
 * LiveTalkHeader（layout.tsx 経由）へ移設したため、本コンポーネントからは除去済み。
 */
function HomePageInner({ authUrl }: HomePageClientProps) {
  const { characterId, isCharacterRestored } = useCharacter();

  // phase は HomePageInner の state のまま残す。
  // useAudioQueue の onDrained が setPhase('idle') を呼ぶため、
  // useChatStream 内に持たせると循環依存になる。
  const [phase, setPhase] = useState<ChatPhase>('idle');

  // AudioContext 管理 hook（iOS Safari の autoplay 制約対策）
  const { audioContext, ensureUnlocked, getContext } = useAudioContext();

  // 音声キュー管理 hook（再生待ちバッファ列と再生状態の state machine）
  const {
    audioBuffer,
    enqueue,
    markStreamDone,
    reset,
    handlePlaybackEnd,
    handlePlaybackError: advanceOnError,
  } = useAudioQueue({ onDrained: () => setPhase('idle') });

  // URL クエリパラメータ ?character=<id> をカレントキャラクターに反映する
  const isQueryApplied = useCharacterQuerySync();
  // 保存したキャラの復元と ?character= の反映を終え、選択中のキャラが定まったか。
  // 定まる前に取得すると、既定のキャラの分を取ってしまう。
  const isCharacterSettled = isCharacterRestored && isQueryApplied;

  // 同意状態管理 hook
  const { consentPhase, consentNotice, markConsented, requireConsent } = useConsent();

  // オンボーディング管理 hook（consentPhase 依存）
  const {
    onboardingPhase,
    onboardingText,
    clearOnboardingText,
    dismissOnboarding,
    handleInstallSkip,
    handleNotificationGranted,
    handleNotificationSkip,
  } = useOnboarding(consentPhase);

  // カレントキャラの第一声（未消化通知）管理 hook
  const { firstWordText, prefillText, clearFirstWordText } = useFirstWord(
    characterId,
    isCharacterSettled
  );

  // 他キャラクターの未消化通知管理 hook
  const { pendingNotifications } = usePendingNotifications();

  // ライフサイクル状態管理 hook
  const { lifecycleState, setLifecycleState } = useLifecycle(characterId, isCharacterSettled);

  // チャット送信フロー hook（handleSubmit + NDJSON parse + ストリームイベント分岐 + handlePlaybackError）
  const {
    userText,
    responseText,
    errorMessage,
    safetyOpen,
    safetyResources,
    closeSafety,
    handleSubmit,
    handlePlaybackError,
  } = useChatStream({
    characterId,
    setPhase,
    ensureUnlocked,
    getContext,
    enqueue,
    markStreamDone,
    resetAudioQueue: reset,
    advanceOnError,
    clearFirstWordText,
    clearOnboardingText,
    dismissOnboarding,
    onConsentRequired: requireConsent,
    setLifecycleState,
  });

  // 通話（通話できるキャラのときだけ画面に出す。できないキャラでは何も変わらない）
  const liveCall = useLiveCall({ characterId, onConsentRequired: requireConsent });
  const liveCallAvailable = canLiveCall(characterId);

  const handleStartCall = async () => {
    // 通話の音声の口パクに使う AudioContext を、利用者の操作の中で resume しておく
    await ensureUnlocked().catch(() => undefined);
    await liveCall.start();
  };

  // ヘッダー・フッターの実寸を引いた画面の高さ。決め打ちだと、折り返しで高さが変わるフッターや
  // モバイルのアドレスバーとずれて、ページ全体が画面より高くなる。
  const chatHeight = useChatViewportHeight();
  const { ref: scrollAreaRef, stickToEnd, scrollToStart } = useAutoScrollToEnd<HTMLDivElement>();

  // 案内が出ると末尾追従で上の案内の文が画面外へ出て、ボタンだけ見える。案内の間は先頭を見せる。
  // layout effect は MutationObserver のコールバックより先に走るため、追従に上書きされない。
  useLayoutEffect(() => {
    if (onboardingPhase === 'install' || onboardingPhase === 'notification') {
      scrollToStart();
    }
  }, [onboardingPhase, scrollToStart]);

  // 自分が送ったときは、読み返している最中でも新しい発言の位置へ移る
  const handleSend = (text: string) => {
    stickToEnd();
    return handleSubmit(text);
  };

  const showLiveTranscript = liveCallAvailable && liveCall.status !== 'idle';
  const statusText = showLiveTranscript
    ? LIVE_CALL_STATUS_LABELS[liveCall.status]
    : phase === 'loading'
      ? '考え中…'
      : phase === 'streaming'
        ? '話している'
        : '待機中';

  return (
    <>
      <ConsentModal
        open={consentPhase === 'required'}
        onConsented={markConsented}
        notice={consentNotice}
      />
      <SafetyModal open={safetyOpen} resources={safetyResources} onClose={closeSafety} />
      <SafetyModal
        open={liveCall.safetyResources !== null}
        resources={liveCall.safetyResources ?? []}
        onClose={liveCall.closeSafety}
      />
      {liveCallAvailable && <LiveCallAudio stream={liveCall.remoteStream} />}
      <Container
        maxWidth="sm"
        sx={{
          display: 'flex',
          flexDirection: 'column',
          height: chatHeight,
          py: 1,
        }}
      >
        <Box
          sx={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 1,
            mb: 0.5,
          }}
        >
          <CharacterSelectButton disabled={phase !== 'idle' || liveCall.inCall} />
          <StudyStatusBadge authUrl={authUrl} consented={consentPhase === 'done'} />
        </Box>
        {/* 縦の短い画面ではキャラ側を縮めて、会話の領域 (下の minHeight) を優先して確保する。 */}
        <Box sx={{ flex: '0 1 60%', minHeight: 0, mb: 1 }}>
          <CharacterCanvas
            characterId={characterId}
            audioBuffer={audioBuffer}
            audioContext={audioContext}
            mediaStream={liveCall.remoteStream}
            statusText={statusText}
            lifecycleState={lifecycleState}
            onPlaybackEnd={handlePlaybackEnd}
            onPlaybackError={handlePlaybackError}
          />
        </Box>
        <Box
          sx={{
            display: 'flex',
            flexDirection: 'column',
            // 基準を 0 にして、キャラ側の縮み量が会話の領域の中身の量に左右されないようにする。
            // min-content は、下のスクロール領域の minHeight と固定領域の合計になる。
            flex: '1 1 0',
            minHeight: 'min-content',
            width: '100%',
            maxWidth: '100%',
          }}
        >
          {/* スクロール領域：応答・エラー・onboarding・pending 通知はここに収める。
              flex の基準を 0 にして中身の量から切り離すことで、長文応答でもこの Box 内でスクロールし、
              下の固定領域（入力欄・通知トグル）を押し出さない。
              中身が変わるたびに末尾までスクロールし、新しい発言が画面外に残らないようにする。 */}
          <Box
            ref={scrollAreaRef}
            data-testid="chat-scroll-area"
            sx={{
              flex: '1 1 0',
              minHeight: CONVERSATION_MIN_HEIGHT,
              overflowY: 'auto',
              display: 'flex',
              flexDirection: 'column',
              gap: 1,
            }}
          >
            {showLiveTranscript ? (
              <LiveTranscript
                segments={liveCall.segments}
                characterId={characterId}
                statusLabel={LIVE_CALL_STATUS_LABELS[liveCall.status]}
              />
            ) : (
              <ResponseDisplay
                text={onboardingText ?? firstWordText ?? responseText}
                userText={userText}
                characterId={characterId}
              />
            )}
            {liveCallAvailable && liveCall.errorMessage && (
              <Box
                sx={{ color: 'error.main', fontSize: '0.875rem', textAlign: 'center' }}
                role="alert"
                data-testid="live-call-error"
              >
                {liveCall.errorMessage}
              </Box>
            )}
            {errorMessage && (
              <Box
                sx={{
                  color: 'error.main',
                  fontSize: '0.875rem',
                  textAlign: 'center',
                }}
                role="alert"
              >
                {errorMessage}
              </Box>
            )}
            {onboardingPhase === 'install' && <InstallGuide onSkip={handleInstallSkip} />}
            {onboardingPhase === 'notification' && (
              <NotificationPermission
                onGranted={handleNotificationGranted}
                onSkip={handleNotificationSkip}
              />
            )}
            {/* 他キャラクターの未消化通知をヒントとして提示する（consume はしない）。
                ユーザーがそのキャラに切替えると first-word effect が走り第一声が表示・consume される。 */}
            {pendingNotifications
              .filter((n) => n.characterId !== characterId)
              .map((n) => {
                const display = hasCharacterProfile(n.characterId)
                  ? getCharacterDisplay(n.characterId)
                  : null;
                const name = display?.shortName ?? n.characterId;
                return (
                  <Typography
                    key={n.characterId}
                    variant="caption"
                    color="text.secondary"
                    sx={{ textAlign: 'center', display: 'block' }}
                    data-testid={`pending-notification-${n.characterId}`}
                  >
                    {name}から連絡が来てるよ
                  </Typography>
                );
              })}
          </Box>
          {/* 固定領域：入力欄・通知トグルは常に下端に表示する（長文応答でスクロールしても位置が変わらない）。 */}
          <Box sx={{ flex: '0 0 auto', display: 'flex', flexDirection: 'column', gap: 1, pt: 1 }}>
            {liveCallAvailable && (
              <LiveCallButton
                inCall={liveCall.inCall}
                disabled={phase !== 'idle' || consentPhase !== 'done'}
                onStart={handleStartCall}
                onStop={liveCall.stop}
              />
            )}
            <ChatInput
              onSubmit={handleSend}
              disabled={phase !== 'idle' || consentPhase !== 'done' || liveCall.inCall}
              prefillText={prefillText ?? undefined}
            />
            <NotificationToggle />
          </Box>
        </Box>
      </Container>
    </>
  );
}

/**
 * ページのエントリポイント（クライアントコンポーネント）。
 *
 * useSearchParams を含む HomePageInner を Suspense 境界でラップする
 * （App Router の prerender 要件を満たすため）。
 *
 * ナビゲーション・サインアウト・退会の導線は LiveTalkHeader（layout.tsx 経由）が担う。
 * authUrl は勉強の札のプランへのリンクにだけ使う。
 */
export function HomePageClient({ authUrl }: HomePageClientProps) {
  return (
    <Suspense fallback={null}>
      <HomePageInner authUrl={authUrl} />
    </Suspense>
  );
}
