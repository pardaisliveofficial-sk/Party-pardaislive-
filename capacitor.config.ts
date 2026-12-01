import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.pardaisparty.app',
  appName: 'Pardais Party',
  webDir: 'dist',
  // Load the hosted Pardais Party frontend when the Android app launches.
  // The device must have an internet connection to use this hosted frontend.
  server: {
    url: 'https://pardaisparty.soulverseapps.com',
    cleartext: false,
    allowNavigation: ['pardaisparty.soulverseapps.com'],
  },
  android: {
    backgroundColor: '#09090d',
    allowMixedContent: false,
    captureInput: true,
  },
  plugins: {
    SplashScreen: {
      launchShowDuration: 0,
      launchAutoHide: true,
      backgroundColor: '#09090d',
      androidScaleType: 'CENTER_CROP',
      showSpinner: false,
    },
    StatusBar: {
      style: 'DARK',
      backgroundColor: '#09090d',
      overlaysWebView: false,
    },
  },
};

export default config;
