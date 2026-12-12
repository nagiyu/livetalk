'use client';

import { useCallback, useState } from 'react';
import { Box, Paper, Typography } from '@mui/material';
import IosShareIcon from '@mui/icons-material/IosShare';
import AddBoxIcon from '@mui/icons-material/AddBox';
import { Button } from '@nagiyu/ui';
import { detectPlatform, snoozeInstallGuide } from '@/lib/pwa/standalone';
import { PWA_MESSAGES } from '@/lib/pwa/messages';

import { listenForInstallPrompt, takeInstallPrompt } from '@/lib/pwa/install-prompt';

// beforeinstallprompt は案内が表示されるより前に発火しうる。コンポーネントの表示後に聞き始めると
// 取りこぼすため、HomePageClient が import した時点 (同意の前) から聞き始める。
listenForInstallPrompt();

export interface InstallGuideProps {
  onSkip: () => void;
}

export default function InstallGuide({ onSkip }: InstallGuideProps) {
  const platform = detectPlatform();
  const [installing, setInstalling] = useState(false);
  const [unavailable, setUnavailable] = useState(false);

  const handleSkip = useCallback(() => {
    snoozeInstallGuide();
    onSkip();
  }, [onSkip]);

  const handleAndroidInstall = useCallback(async () => {
    const promptEvent = takeInstallPrompt();
    if (!promptEvent) {
      // ブラウザがまだ許していない、または対応していない。見送りにも閉じもせず、手動の手順を示す
      setUnavailable(true);
      return;
    }
    setUnavailable(false);
    setInstalling(true);
    try {
      await promptEvent.prompt();
      const { outcome } = await promptEvent.userChoice;
      if (outcome === 'accepted') {
        snoozeInstallGuide();
        onSkip();
      }
    } finally {
      setInstalling(false);
    }
  }, [onSkip]);

  return (
    <Paper variant="outlined" sx={{ p: 2, display: 'flex', flexDirection: 'column', gap: 1.5 }}>
      {platform === 'ios' ? (
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            <Typography variant="body2">①</Typography>
            <IosShareIcon fontSize="small" color="primary" />
            <Typography variant="body2">（共有ボタン）をタップ</Typography>
          </Box>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            <Typography variant="body2">②</Typography>
            <AddBoxIcon fontSize="small" color="primary" />
            <Typography variant="body2">「ホーム画面に追加」を選んでね</Typography>
          </Box>
        </Box>
      ) : (
        <Button
          variant="outline"
          onClick={handleAndroidInstall}
          loading={installing}
          disabled={installing}
        >
          {PWA_MESSAGES.ANDROID_INSTALL_BUTTON}
        </Button>
      )}
      {unavailable && (
        <Typography variant="body2">{PWA_MESSAGES.INSTALL_UNAVAILABLE_HINT}</Typography>
      )}
      <Box sx={{ textAlign: 'center' }}>
        <Button variant="ghost" size="sm" onClick={handleSkip}>
          {PWA_MESSAGES.SKIP}
        </Button>
      </Box>
    </Paper>
  );
}
