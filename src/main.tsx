import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Capacitor } from '@capacitor/core';
import { registerSW } from 'virtual:pwa-register';
import App from './App';
import { ThemeProvider } from './lib/ThemeContext';
import './index.css';
import './mobile.css';
import './reels-fullscreen.css';
import './onboarding.css';
import './screen-normalization.css';
import './rooms-cards.css';
import './party-seat-frames.css';
import './mobile-app-shell.css';
import './native-scroll-fix.css';

if (typeof window !== 'undefined' && !Capacitor.isNativePlatform() && 'serviceWorker' in navigator) {
  if (import.meta.env.DEV) {
    void navigator.serviceWorker
      .getRegistrations()
      .then((regs) => Promise.all(regs.map((r) => r.unregister())))
      .catch(() => undefined);
  } else {
    let activeRegistration: ServiceWorkerRegistration | undefined;
    registerSW({
      immediate: true,
      onRegisteredSW(_swUrl, registration) {
        activeRegistration = registration;
        if (registration) {
          // Periodically check for updated deployments so standalone iOS PWAs never run stale builds
          window.setInterval(() => {
            if (navigator.onLine) {
              void registration.update().catch(() => undefined);
            }
          }, 30 * 60 * 1000);
        }
      },
      onRegisterError(err) {
        console.warn('Pardais Party SW registration warning:', err);
      },
    });

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && navigator.onLine && activeRegistration) {
        void activeRegistration.update().catch(() => undefined);
      }
    });
  }
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ThemeProvider>
      <App />
    </ThemeProvider>
  </StrictMode>
);
