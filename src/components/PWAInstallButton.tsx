import { useState } from 'react';
import { Download, Share, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

type Props = {
  compact?: boolean;
  onInstalledNotice?: (msg: string) => void;
};

export function PWAInstallButton({ compact = false, onInstalledNotice }: Props) {
  const { canInstall, isNativePromptReady, isInstalled, isIos, promptInstall } = usePWAInstall();
  const [showIosGuide, setShowIosGuide] = useState(false);

  if (isInstalled || !canInstall) return null;

  const handleClick = async () => {
    if (isNativePromptReady) {
      const outcome = await promptInstall();
      if (outcome === 'accepted') {
        onInstalledNotice?.('Pardais Party is installing to your home screen!');
      }
      return;
    }
    if (isIos) {
      setShowIosGuide(true);
    }
  };

  return (
    <>
      <button
        type="button"
        className={compact ? 'pp-pwa-install-btn is-compact' : 'pp-pwa-install-btn'}
        onClick={() => void handleClick()}
        aria-label="Install Pardais Party App"
      >
        <Download size={compact ? 15 : 17} />
        <span>{compact ? 'Install App' : 'Install Pardais Party App'}</span>
      </button>

      {showIosGuide && (
        <div className="pp-ios-guide-backdrop" onClick={() => setShowIosGuide(false)}>
          <div className="pp-ios-guide-sheet" onClick={(e) => e.stopPropagation()}>
            <header>
              <b>Install on iPhone / iPad</b>
              <button type="button" onClick={() => setShowIosGuide(false)} aria-label="Close">
                <X size={16} />
              </button>
            </header>
            <p>
              Tap the <Share size={14} style={{ display: 'inline', verticalAlign: '-2px' }} /> <strong>Share</strong> icon in Safari, then choose <strong>Add to Home Screen</strong> to launch Pardais Party as a full-screen mobile app.
            </p>
            <button type="button" className="pp-ios-guide-done" onClick={() => setShowIosGuide(false)}>
              Got it
            </button>
          </div>
        </div>
      )}
    </>
  );
}
