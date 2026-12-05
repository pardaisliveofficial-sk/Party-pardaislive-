import { useState, useEffect, useCallback } from 'react';
import { Capacitor } from '@capacitor/core';

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform?: string }>;
}

declare global {
  interface Window {
    __pwaInstallPrompt?: BeforeInstallPromptEvent | null;
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e: Event) => {
    e.preventDefault();
    window.__pwaInstallPrompt = e as BeforeInstallPromptEvent;
  });
}

export interface DevicePwaInfo {
  isIos: boolean;
  isIosSafari: boolean;
  isIosChrome: boolean;
  isIosOtherBrowser: boolean;
  isAndroid: boolean;
  isDesktop: boolean;
  isNativeApp: boolean;
  isStandalone: boolean;
}

export function detectDevicePwaInfo(): DevicePwaInfo {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return {
      isIos: false,
      isIosSafari: false,
      isIosChrome: false,
      isIosOtherBrowser: false,
      isAndroid: false,
      isDesktop: true,
      isNativeApp: false,
      isStandalone: false,
    };
  }

  const ua = navigator.userAgent || '';
  const platform = navigator.platform || '';
  const maxTouchPoints = navigator.maxTouchPoints || 0;

  const isNativeApp = Capacitor.isNativePlatform();
  const isStandalone =
    window.matchMedia?.('(display-mode: standalone)')?.matches === true ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true ||
    document.referrer.startsWith('android-app://');

  const isIos =
    /iPhone|iPad|iPod/i.test(ua) ||
    (platform === 'MacIntel' && maxTouchPoints > 1);

  const isAndroid = !isIos && /Android/i.test(ua);
  const isDesktop = !isIos && !isAndroid;

  const isIosChrome = isIos && /CriOS/i.test(ua);
  const isIosKnownNonSafari =
    isIos &&
    /FxiOS|EdgiOS|OPiOS|OPT\/|DuckDuckGo|GSA\/|Instagram|FBAN|FBAV|FB_IAB|Line\/|WhatsApp|Snapchat|TikTok|Bytedance|Twitter|MicroMessenger/i.test(
      ua
    );
  const hasSafariToken = /Safari/i.test(ua) && /AppleWebKit/i.test(ua);
  const isIosOtherBrowser = isIos && !isIosChrome && (isIosKnownNonSafari || !hasSafariToken);
  const isIosSafari = isIos && !isIosChrome && !isIosOtherBrowser;

  return {
    isIos,
    isIosSafari,
    isIosChrome,
    isIosOtherBrowser,
    isAndroid,
    isDesktop,
    isNativeApp,
    isStandalone,
  };
}

export function usePWAInstall() {
  const [device, setDevice] = useState<DevicePwaInfo>(detectDevicePwaInfo);
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(
    () => (typeof window !== 'undefined' ? window.__pwaInstallPrompt ?? null : null)
  );
  const [appInstalledFired, setAppInstalledFired] = useState(false);

  useEffect(() => {
    const refreshDevice = () => setDevice(detectDevicePwaInfo());
    refreshDevice();

    const mql = window.matchMedia?.('(display-mode: standalone)');
    const onDisplayModeChange = () => refreshDevice();
    if (mql) {
      if (typeof mql.addEventListener === 'function') {
        mql.addEventListener('change', onDisplayModeChange);
      } else if (typeof mql.addListener === 'function') {
        mql.addListener(onDisplayModeChange);
      }
    }

    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      window.__pwaInstallPrompt = e as BeforeInstallPromptEvent;
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };

    const onAppInstalled = () => {
      window.__pwaInstallPrompt = null;
      setDeferredPrompt(null);
      setAppInstalledFired(true);
      refreshDevice();
    };

    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onAppInstalled);

    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onAppInstalled);
      if (mql) {
        if (typeof mql.removeEventListener === 'function') {
          mql.removeEventListener('change', onDisplayModeChange);
        } else if (typeof mql.removeListener === 'function') {
          mql.removeListener(onDisplayModeChange);
        }
      }
    };
  }, []);

  const isInstalled = device.isStandalone || device.isNativeApp || appInstalledFired;

  const promptInstall = useCallback(async () => {
    const promptEvent = deferredPrompt || window.__pwaInstallPrompt;
    if (!promptEvent) return 'unavailable' as const;
    await promptEvent.prompt();
    const { outcome } = await promptEvent.userChoice;
    if (outcome === 'accepted') {
      window.__pwaInstallPrompt = null;
      setDeferredPrompt(null);
      setAppInstalledFired(true);
    }
    return outcome;
  }, [deferredPrompt]);

  const isNativePromptReady = !isInstalled && !device.isIos && deferredPrompt !== null;

  return {
    ...device,
    isInstalled,
    isNativePromptReady,
    showIphoneInstall: !isInstalled && device.isIos,
    showAndroidInstall: !isInstalled && device.isAndroid && deferredPrompt !== null,
    canInstall: !isInstalled && (device.isIos || deferredPrompt !== null),
    promptInstall,
  };
}
