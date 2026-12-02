import { useEffect, useState } from 'react';
import {
  Bell,
  BellOff,
  BellRing,
  CheckCheck,
  Coins,
  Film,
  Gift,
  MessageCircle,
  Radio,
  ShieldAlert,
  Sparkles,
  Users,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { api } from '../lib/apiClient';
import { auth } from '../firebase';
import {
  DEFAULT_NOTIFICATION_PREFS,
  NOTIFICATION_CATEGORY_LIST,
  NotificationCategory,
  NotificationPreferences,
  getBrowserNotificationPermission,
  playNotificationChime,
  subscribeToDevicePush,
  unsubscribeFromDevicePush,
} from '../lib/pushManager';

type Props = {
  preferences: NotificationPreferences;
  onPreferencesChange: (next: NotificationPreferences) => void;
  notify: (message: string) => void;
};

const CATEGORY_ICONS: Record<NotificationCategory, typeof Bell> = {
  messages: MessageCircle,
  gifts: Gift,
  followers: Users,
  liveAndParty: Radio,
  reels: Film,
  walletAndLevel: Coins,
  official: ShieldAlert,
};

export function NotificationPreferencesPanel({
  preferences,
  onPreferencesChange,
  notify,
}: Props) {
  const [savingKey, setSavingKey] = useState<string>('');
  const [pushBusy, setPushBusy] = useState(false);
  const [testing, setTesting] = useState(false);
  const [browserPerm, setBrowserPerm] = useState<NotificationPermission | 'unsupported'>(() =>
    getBrowserNotificationPermission()
  );

  useEffect(() => {
    setBrowserPerm(getBrowserNotificationPermission());
  }, [preferences.pushEnabled]);

  const persistPrefs = async (next: NotificationPreferences, keyLabel: string) => {
    const prev = preferences;
    onPreferencesChange(next);
    setSavingKey(keyLabel);
    try {
      const firebaseToken = await auth.currentUser?.getIdToken();
      if (!firebaseToken) throw new Error('Sign in required.');
      const res = await api.post('/api/notifications/preferences/save', {
        firebaseToken,
        preferences: next,
      });
      if (res.data?.preferences) {
        onPreferencesChange({ ...DEFAULT_NOTIFICATION_PREFS, ...res.data.preferences });
      }
    } catch (e) {
      onPreferencesChange(prev);
      notify(e instanceof Error ? e.message : 'Could not save notification setting.');
    } finally {
      setSavingKey('');
    }
  };

  const handleToggleDevicePush = async () => {
    if (pushBusy) return;
    setPushBusy(true);
    try {
      if (preferences.pushEnabled && browserPerm === 'granted') {
        await unsubscribeFromDevicePush();
        const next: NotificationPreferences = { ...preferences, pushEnabled: false };
        await persistPrefs(next, 'pushEnabled');
        notify('Device push notifications turned off.');
      } else {
        const result = await subscribeToDevicePush();
        setBrowserPerm(result.permission);
        if (result.ok) {
          const next: NotificationPreferences = { ...preferences, pushEnabled: true };
          await persistPrefs(next, 'pushEnabled');
          notify(result.message);
        } else {
          notify(result.message);
        }
      }
    } finally {
      setPushBusy(false);
    }
  };

  const handleToggleCategory = (key: NotificationCategory) => {
    const next: NotificationPreferences = {
      ...preferences,
      [key]: !preferences[key],
    };
    void persistPrefs(next, key);
  };

  const handleToggleSound = () => {
    const nextEnabled = !preferences.soundEnabled;
    if (nextEnabled) playNotificationChime();
    void persistPrefs({ ...preferences, soundEnabled: nextEnabled }, 'soundEnabled');
  };

  const handleSetAllCategories = (allow: boolean) => {
    const next: NotificationPreferences = {
      ...preferences,
      messages: allow,
      gifts: allow,
      followers: allow,
      liveAndParty: allow,
      reels: allow,
      walletAndLevel: allow,
      official: allow,
    };
    void persistPrefs(next, 'all');
    notify(allow ? 'All notification alerts enabled.' : 'All notification categories muted.');
  };

  const handleSendTest = async () => {
    if (testing) return;
    setTesting(true);
    try {
      const firebaseToken = await auth.currentUser?.getIdToken();
      if (!firebaseToken) throw new Error('Please sign in first.');
      const res = await api.post('/api/notifications/test', { firebaseToken });
      if (res.data?.delivered) {
        notify('Test push notification sent!');
      } else {
        notify('Notification could not be delivered right now.');
      }
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Could not send test notification.');
    } finally {
      setTesting(false);
    }
  };

  const enabledCount = NOTIFICATION_CATEGORY_LIST.filter((c) => preferences[c.key]).length;
  const devicePushActive = preferences.pushEnabled && browserPerm === 'granted';

  return (
    <div className="pp-notif-pref-panel">
      {/* Device Push Master Control */}
      <div className="pp-notif-hero-card">
        <div className="pp-notif-hero-top">
          <div className="pp-notif-hero-icon">
            {devicePushActive ? <BellRing size={20} /> : <BellOff size={20} />}
          </div>
          <div className="pp-notif-hero-copy">
            <strong>Real-Time Device Push</strong>
            <small>
              {browserPerm === 'unsupported'
                ? 'Live in-app banners active (browser push unsupported on this device)'
                : browserPerm === 'denied'
                  ? 'Blocked in browser/site settings — allow notifications to get background alerts'
                  : devicePushActive
                    ? 'Active — instant alerts even when app is in background'
                    : 'Tap Enable to receive real-time push alerts on your device'}
            </small>
          </div>
          <button
            type="button"
            className={`pp-notif-push-cta ${devicePushActive ? 'is-on' : ''}`}
            disabled={pushBusy || browserPerm === 'unsupported'}
            onClick={() => void handleToggleDevicePush()}
          >
            {pushBusy ? 'Wait…' : devicePushActive ? 'Enabled' : 'Enable'}
          </button>
        </div>

        <div className="pp-notif-hero-actions">
          <button
            type="button"
            className="pp-notif-chip-btn"
            disabled={savingKey === 'soundEnabled'}
            onClick={handleToggleSound}
          >
            {preferences.soundEnabled ? <Volume2 size={14} /> : <VolumeX size={14} />}
            <span>{preferences.soundEnabled ? 'Sound On' : 'Sound Off'}</span>
          </button>
          <button
            type="button"
            className="pp-notif-chip-btn"
            disabled={testing}
            onClick={() => void handleSendTest()}
          >
            <Sparkles size={14} />
            <span>{testing ? 'Sending…' : 'Send Test Push'}</span>
          </button>
        </div>
      </div>

      {/* Bulk Allow / Mute bar */}
      <div className="pp-notif-section-bar">
        <span>
          Choose Allowed Alerts ({enabledCount}/{NOTIFICATION_CATEGORY_LIST.length})
        </span>
        <div className="pp-notif-bulk-actions">
          <button
            type="button"
            disabled={savingKey === 'all'}
            onClick={() => handleSetAllCategories(true)}
          >
            <CheckCheck size={12} /> Allow All
          </button>
          <button
            type="button"
            disabled={savingKey === 'all'}
            onClick={() => handleSetAllCategories(false)}
          >
            Mute All
          </button>
        </div>
      </div>

      {/* Granular per-category allow/deny switches */}
      <div className="pp-notif-category-list">
        {NOTIFICATION_CATEGORY_LIST.map((item) => {
          const Icon = CATEGORY_ICONS[item.key] || Bell;
          const allowed = Boolean(preferences[item.key]);
          const isSaving = savingKey === item.key || savingKey === 'all';
          return (
            <div className="pp-notif-toggle-row" key={item.key}>
              <span className={`pp-notif-cat-icon ${allowed ? 'is-on' : ''}`}>
                <Icon size={16} />
              </span>
              <div className="pp-notif-cat-copy">
                <strong>{item.label}</strong>
                <small>{item.description}</small>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={allowed}
                aria-label={`${item.label}: ${allowed ? 'Allowed' : 'Blocked'}`}
                className={`pp-switch ${allowed ? 'is-on' : ''}`}
                disabled={isSaving}
                onClick={() => handleToggleCategory(item.key)}
              >
                <span className="pp-switch-thumb" />
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
