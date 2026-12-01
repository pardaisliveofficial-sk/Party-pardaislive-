import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.pardaisparty.app',
  appName: 'Pardais Party',
  webDir: 'dist',
  server: {
    url: 'https://pardaisparty.soulverseapps.com',
    cleartext: false,
    allowNavigation: ['pardaisparty.soulverseapps.com', 'api.pardaisparty.soulverseapps.com'],
  },
  android: {
    backgroundColor: '#09090d',
    allowMixedContent: false,
    captureInput: true,
  },
  plugins: {
    FirebaseAuthentication: {
      providers: ['google.com'],
      skipNativeAuth: true,
    },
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
