import { useState } from 'react';
import { Download } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { IOSInstallModal } from './IOSInstallModal';

type Props = {
  compact?: boolean;
  variant?: 'default' | 'entry';
  onInstalledNotice?: (msg: string) => void;
};

/** Sleek iPhone silhouette icon with Dynamic Island */
function IPhoneIcon({ size = 18 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="6" y="2" width="12" height="20" rx="3" />
      <line x1="10" y1="5.2" x2="14" y2="5.2" strokeWidth="2.2" />
      <line x1="10.5" y1="19" x2="13.5" y2="19" strokeWidth="1.8" />
    </svg>
  );
}

export function PWAInstallButton({
  compact = false,
  variant = 'default',
  onInstalledNotice,
}: Props) {
  const {
    canInstall,
    isNativePromptReady,
    isInstalled,
    isIos,
    isIosSafari,
    isIosChrome,
    isAndroid,
    isDesktop,
    isNativeApp,
    promptInstall,
  } = usePWAInstall();
  const [showIosGuide, setShowIosGuide] = useState(false);

  // Never show installation UI if already running in standalone PWA mode or native Capacitor app
  if (isInstalled || isNativeApp) return null;

  // On the first welcome/splash/login entry screen:
  // - iPhone/iPad: show premium "Install on iPhone" button
  // - Android (only when native prompt ready): show "Install App"
  // - Desktop: never show an iPhone installation button
  if (variant === 'entry') {
    if (isIos) {
      return (
        <>
          <button
            type="button"
            className="pp-iphone-install-cta"
            onClick={() => setShowIosGuide(true)}
            aria-label="Install Pardais Party on iPhone"
          >
            <span className="pp-iphone-install-icon">
              <IPhoneIcon size={18} />
            </span>
            <span className="pp-iphone-install-copy">
              <strong>Install on iPhone</strong>
              <small>Full-screen Home Screen app</small>
            </span>
            <span className="pp-iphone-install-arrow" aria-hidden="true">›</span>
          </button>

          <IOSInstallModal
            open={showIosGuide}
            onClose={() => setShowIosGuide(false)}
            isIosSafari={isIosSafari}
            isIosChrome={isIosChrome}
          />
        </>
      );
    }

    if (isAndroid && isNativePromptReady) {
      return (
        <button
          type="button"
          className="pp-android-entry-install-cta"
          onClick={async () => {
            const outcome = await promptInstall();
            if (outcome === 'accepted') {
              onInstalledNotice?.('Pardais Party is installing to your home screen!');
            }
          }}
          aria-label="Install Pardais Party App"
        >
          <Download size={17} />
          <span>Install App</span>
        </button>
      );
    }

    return null;
  }

  // Default / Compact placements (Home top bar & Settings -> About App)
  if (!canInstall) return null;

  // Never show an iPhone install button on Desktop
  if (isDesktop && !isNativePromptReady) return null;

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
        className={
          compact
            ? isIos
              ? 'pp-pwa-install-btn is-compact is-ios'
              : 'pp-pwa-install-btn is-compact'
            : isIos
              ? 'pp-pwa-install-btn is-ios'
              : 'pp-pwa-install-btn'
        }
        onClick={() => void handleClick()}
        aria-label={isIos ? 'Install Pardais Party on iPhone' : 'Install Pardais Party App'}
      >
        {isIos ? <IPhoneIcon size={compact ? 15 : 17} /> : <Download size={compact ? 15 : 17} />}
        <span>
          {isIos
            ? 'Install on iPhone'
            : compact
              ? 'Install App'
              : 'Install Pardais Party App'}
        </span>
      </button>

      <IOSInstallModal
        open={showIosGuide}
        onClose={() => setShowIosGuide(false)}
        isIosSafari={isIosSafari}
        isIosChrome={isIosChrome}
      />
    </>
  );
}
