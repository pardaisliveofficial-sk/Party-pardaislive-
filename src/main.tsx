import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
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

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ThemeProvider>
      <App />
    </ThemeProvider>
  </StrictMode>
);
