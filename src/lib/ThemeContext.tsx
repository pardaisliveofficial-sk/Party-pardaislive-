import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';

export type AppThemeMode = 'dark' | 'light';

interface ThemeContextValue {
  theme: AppThemeMode;
  lightTheme: boolean;
  setTheme: (mode: AppThemeMode) => void;
  setLightTheme: (enabled: boolean) => void;
  toggleTheme: () => void;
}

const STORAGE_KEY = 'pardaisPartyTheme';

function readInitialTheme(): AppThemeMode {
  try {
    if (typeof window === 'undefined') return 'dark';
    const stored = window.localStorage.getItem(STORAGE_KEY);
    if (stored === 'light' || stored === 'dark') return stored;
  } catch {
    // Ignore storage read errors in restricted WebViews
  }
  return 'dark';
}

const ThemeContext = createContext<ThemeContextValue>({
  theme: 'dark',
  lightTheme: false,
  setTheme: () => undefined,
  setLightTheme: () => undefined,
  toggleTheme: () => undefined,
});

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, setThemeState] = useState<AppThemeMode>(readInitialTheme);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, theme);
    } catch {
      // Ignore storage quota / privacy mode errors
    }
    if (typeof document !== 'undefined') {
      document.documentElement.dataset.theme = theme;
      document.documentElement.classList.toggle('pp-light-theme', theme === 'light');
      document.documentElement.style.colorScheme = theme;
    }
  }, [theme]);

  const value = useMemo<ThemeContextValue>(
    () => ({
      theme,
      lightTheme: theme === 'light',
      setTheme: (mode: AppThemeMode) => setThemeState(mode === 'light' ? 'light' : 'dark'),
      setLightTheme: (enabled: boolean) => setThemeState(enabled ? 'light' : 'dark'),
      toggleTheme: () => setThemeState((prev) => (prev === 'light' ? 'dark' : 'light')),
    }),
    [theme],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  return useContext(ThemeContext);
}
