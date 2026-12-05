import { useState } from 'react';
import { Check, Compass, Copy, ExternalLink, PlusSquare, X } from 'lucide-react';

type Props = {
  open: boolean;
  onClose: () => void;
  isIosSafari: boolean;
  isIosChrome: boolean;
};

/** Authentic iOS Safari Share Icon (rounded square with upward arrow) */
function AppleShareGlyph({ size = 20 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.1"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12 3v12" />
      <path d="M8 7l4-4 4 4" />
      <path d="M5 11v8a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-8" />
    </svg>
  );
}

export function IOSInstallModal({ open, onClose, isIosSafari, isIosChrome }: Props) {
  const [copied, setCopied] = useState(false);

  if (!open) return null;

  const currentUrl =
    typeof window !== 'undefined' ? window.location.origin + '/' : 'https://pardaisparty.com/';
  const displayHost =
    typeof window !== 'undefined' ? window.location.host : 'pardaisparty.com';

  const handleCopyLink = async () => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(currentUrl);
      } else {
        const area = document.createElement('textarea');
        area.value = currentUrl;
        area.style.position = 'fixed';
        area.style.opacity = '0';
        document.body.appendChild(area);
        area.focus();
        area.select();
        document.execCommand('copy');
        document.body.removeChild(area);
      }
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2600);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div
      className="pp-ios-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="pp-ios-install-title"
      onClick={onClose}
    >
      <div className="pp-ios-modal" onClick={(e) => e.stopPropagation()}>
        <div className="pp-ios-modal-handle" aria-hidden="true" />

        <header className="pp-ios-modal-head">
          <div className="pp-ios-modal-brand">
            <img
              src="/apple-touch-icon.png"
              alt="Pardais Party"
              className="pp-ios-modal-icon"
            />
            <div>
              <h3 id="pp-ios-install-title">Install on iPhone</h3>
              <span>Pardais Party · iOS Home Screen App</span>
            </div>
          </div>
          <button
            type="button"
            className="pp-ios-modal-close"
            onClick={onClose}
            aria-label="Close installation guide"
          >
            <X size={18} />
          </button>
        </header>

        {!isIosSafari && (
          <div className="pp-ios-browser-alert" role="status">
            <div className="pp-ios-browser-alert-copy">
              <strong>
                {isIosChrome
                  ? 'Open in Safari from Chrome'
                  : 'Open this website in Safari'}
              </strong>
              <p>
                {isIosChrome
                  ? 'iPhone Chrome cannot add apps directly to the Home Screen. Copy the link below and open it in Safari to install Pardais Party.'
                  : 'Apple only supports Home Screen installation through Safari. Copy the link below and open it in Safari to complete installation.'}
              </p>
            </div>
            <button
              type="button"
              className="pp-ios-copy-btn"
              onClick={() => void handleCopyLink()}
            >
              {copied ? <Check size={15} /> : <Copy size={15} />}
              <span>{copied ? 'Link Copied — Open in Safari' : 'Copy Link for Safari'}</span>
              {!copied && <ExternalLink size={13} />}
            </button>
          </div>
        )}

        <ol className="pp-ios-steps">
          {/* STEP 1 */}
          <li className="pp-ios-step">
            <div className="pp-ios-step-head">
              <span className="pp-ios-step-num">STEP 1</span>
              <b>Open this website in Safari.</b>
            </div>
            <div className="pp-ios-visual pp-ios-safari-bar" aria-hidden="true">
              <span className="pp-ios-safari-compass">
                <Compass size={17} />
              </span>
              <div className="pp-ios-url-pill">
                <span className="pp-ios-lock-dot">AA</span>
                <em>{displayHost}</em>
              </div>
              <span className="pp-ios-safari-badge">Safari</span>
            </div>
          </li>

          {/* STEP 2 */}
          <li className="pp-ios-step">
            <div className="pp-ios-step-head">
              <span className="pp-ios-step-num">STEP 2</span>
              <b>Tap the Safari Share button (square with upward arrow).</b>
            </div>
            <div className="pp-ios-visual pp-ios-toolbar-mock" aria-hidden="true">
              <span className="pp-ios-tb-dim">‹</span>
              <span className="pp-ios-tb-dim">›</span>
              <span className="pp-ios-share-highlight">
                <AppleShareGlyph size={19} />
              </span>
              <span className="pp-ios-tb-dim">▤</span>
              <span className="pp-ios-tb-dim">❐</span>
            </div>
          </li>

          {/* STEP 3 */}
          <li className="pp-ios-step">
            <div className="pp-ios-step-head">
              <span className="pp-ios-step-num">STEP 3</span>
              <b>Select &ldquo;Add to Home Screen&rdquo; and then tap &ldquo;Add&rdquo;.</b>
            </div>
            <div className="pp-ios-visual pp-ios-a2hs-mock" aria-hidden="true">
              <div className="pp-ios-a2hs-row">
                <span>Add to Home Screen</span>
                <PlusSquare size={18} />
              </div>
              <div className="pp-ios-a2hs-confirm">
                <img src="/apple-touch-icon.png" alt="" />
                <div>
                  <strong>Pardais</strong>
                  <small>{displayHost}</small>
                </div>
                <em className="pp-ios-add-pill">Add</em>
              </div>
            </div>
          </li>
        </ol>

        <p className="pp-ios-modal-note">
          Install Pardais Party on your iPhone Home Screen for a full-screen app experience.
        </p>

        <button type="button" className="pp-ios-modal-gotit" onClick={onClose}>
          Got It
        </button>
      </div>
    </div>
  );
}
