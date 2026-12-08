import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Search, Send, X } from 'lucide-react';
import { useKeyboardOffset } from '../lib/useKeyboardOffset';

type TextEditableEl = HTMLInputElement | HTMLTextAreaElement;

const DEDICATED_FLOATING_BAR_SELECTOR = [
  '.pr-comment-bar',
  '.pp-live-single-bar',
  '.chat-composer',
  '.tt-comment-form',
].join(', ');

const TEXT_INPUT_TYPES = new Set([
  '',
  'text',
  'search',
  'email',
  'url',
  'tel',
  'number',
  'password',
]);

function isTextEditable(el: Element | null): el is TextEditableEl {
  if (!el) return false;
  if (el.tagName === 'TEXTAREA') {
    return !(el as HTMLTextAreaElement).readOnly && !(el as HTMLTextAreaElement).disabled;
  }
  if (el.tagName === 'INPUT') {
    const inp = el as HTMLInputElement;
    if (inp.readOnly || inp.disabled) return false;
    return TEXT_INPUT_TYPES.has((inp.type || 'text').toLowerCase());
  }
  return false;
}

function getFieldLabel(el: TextEditableEl): string {
  const placeholder = (el.getAttribute('placeholder') || '').trim();
  if (placeholder) return placeholder;
  const aria = (el.getAttribute('aria-label') || '').trim();
  if (aria) return aria;
  if (el.id) {
    const lbl = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
    if (lbl?.textContent?.trim()) return lbl.textContent.trim();
  }
  const wrappingLabel = el.closest('label');
  if (wrappingLabel) {
    const span = wrappingLabel.querySelector('span');
    if (span?.textContent?.trim()) return span.textContent.trim();
  }
  return el.tagName === 'TEXTAREA' ? 'Typing…' : 'Write here…';
}

/**
 * App-wide keyboard supervisor mounted once at root:
 * - Continuously keeps `--pp-kb-offset` and `--pp-stable-h` synced across the entire app.
 * - Keeps the page/background screen completely locked (zero full-screen lifting!).
 * - Dedicated bars (Party Room, Solo/PK Live, Chat, Reels Comments) float directly above the keypad.
 * - For ANY other input/search bar/textarea anywhere in the app whose position would sit behind
 *   the soft keypad, shows a crisp floating live typing bar flush above the keypad so the user
 *   can ALWAYS see every character they are typing and tap Send / Search / Done cleanly!
 */
export default function GlobalKeyboardDock() {
  const { keyboardOffset, isKeyboardOpen, visibleBottom } = useKeyboardOffset(true);
  const activeElRef = useRef<TextEditableEl | null>(null);
  const [dockVisible, setDockVisible] = useState(false);
  const [fieldText, setFieldText] = useState('');
  const [fieldLabel, setFieldLabel] = useState('');
  const [isPassword, setIsPassword] = useState(false);
  const [actionKind, setActionKind] = useState<'send' | 'search' | 'done'>('done');

  useEffect(() => {
    if (typeof document === 'undefined') return;

    const evaluateActiveField = () => {
      const el = document.activeElement;
      if (!isTextEditable(el)) {
        activeElRef.current = null;
        setDockVisible(false);
        return;
      }

      // Dedicated bottom composers already float themselves directly above the keypad
      if (el.closest(DEDICATED_FLOATING_BAR_SELECTOR)) {
        activeElRef.current = null;
        setDockVisible(false);
        return;
      }

      activeElRef.current = el;
      const rect = el.getBoundingClientRect();
      const obscuredByKeyboard = isKeyboardOpen && rect.bottom > visibleBottom - 10;

      // Always keep the document root anchored at y=0 so the whole screen never lifts up
      if (isKeyboardOpen && window.scrollY !== 0) {
        window.scrollTo(0, 0);
      }

      if (!obscuredByKeyboard) {
        setDockVisible(false);
        return;
      }

      setFieldText(el.value || '');
      setFieldLabel(getFieldLabel(el));
      setIsPassword(el.tagName === 'INPUT' && (el as HTMLInputElement).type === 'password');

      const inputType = el.tagName === 'INPUT' ? ((el as HTMLInputElement).type || '').toLowerCase() : '';
      const hasForm = Boolean(el.closest('form'));
      if (inputType === 'search' || el.closest('.pp-global-search-bar, .chat-search-wrap')) {
        setActionKind('search');
      } else if (hasForm) {
        setActionKind('send');
      } else {
        setActionKind('done');
      }
      setDockVisible(true);
    };

    const onInput = (ev: Event) => {
      const target = ev.target as Element | null;
      if (target && target === activeElRef.current && isTextEditable(target)) {
        setFieldText(target.value || '');
      }
    };

    const onFocusIn = () => {
      window.setTimeout(evaluateActiveField, 80);
      window.setTimeout(evaluateActiveField, 300);
    };

    const onFocusOut = () => {
      window.setTimeout(() => {
        if (!isTextEditable(document.activeElement)) {
          activeElRef.current = null;
          setDockVisible(false);
        } else {
          evaluateActiveField();
        }
      }, 90);
    };

    evaluateActiveField();
    document.addEventListener('focusin', onFocusIn);
    document.addEventListener('focusout', onFocusOut);
    document.addEventListener('input', onInput, true);

    return () => {
      document.removeEventListener('focusin', onFocusIn);
      document.removeEventListener('focusout', onFocusOut);
      document.removeEventListener('input', onInput, true);
    };
  }, [isKeyboardOpen, keyboardOffset, visibleBottom]);

  if (!dockVisible || typeof document === 'undefined') return null;

  const handleAction = () => {
    const el = activeElRef.current;
    if (!el) {
      setDockVisible(false);
      return;
    }
    const form = el.closest('form');
    if (actionKind === 'send' && form) {
      try {
        if (typeof form.requestSubmit === 'function') {
          form.requestSubmit();
        } else {
          form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        }
      } catch {
        // fallback blur
      }
    }
    el.blur();
    setDockVisible(false);
  };

  const handleClear = () => {
    const el = activeElRef.current;
    if (!el) return;
    const proto = el.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
    if (setter) {
      setter.call(el, '');
    } else {
      el.value = '';
    }
    el.dispatchEvent(new Event('input', { bubbles: true }));
    setFieldText('');
  };

  const displayValue = isPassword ? '•'.repeat(fieldText.length) : fieldText;

  return createPortal(
    <div
      className="pp-global-kb-dock"
      style={{ bottom: `${keyboardOffset}px` }}
      role="region"
      aria-label="Live keyboard typing bar"
    >
      <div className="pp-gkb-preview">
        <span className="pp-gkb-label">{fieldLabel}</span>
        <div className="pp-gkb-text">
          {displayValue ? (
            <>
              <span>{displayValue}</span>
              <i className="pp-gkb-caret" aria-hidden="true" />
            </>
          ) : (
            <span className="pp-gkb-placeholder">Start typing…</span>
          )}
        </div>
      </div>

      {fieldText && (
        <button
          type="button"
          className="pp-gkb-clear"
          aria-label="Clear text"
          onMouseDown={(e) => e.preventDefault()}
          onClick={handleClear}
        >
          <X size={14} />
        </button>
      )}

      <button
        type="button"
        className="pp-gkb-action"
        onMouseDown={(e) => e.preventDefault()}
        onClick={handleAction}
        aria-label={actionKind === 'send' ? 'Send' : actionKind === 'search' ? 'Search' : 'Done'}
      >
        {actionKind === 'send' ? (
          <Send size={15} />
        ) : actionKind === 'search' ? (
          <Search size={15} />
        ) : (
          <Check size={15} />
        )}
        <span>{actionKind === 'send' ? 'Send' : actionKind === 'search' ? 'Search' : 'Done'}</span>
      </button>
    </div>,
    document.body,
  );
}
