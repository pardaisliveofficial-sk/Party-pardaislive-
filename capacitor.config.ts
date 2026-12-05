/// <reference types="@capacitor-firebase/authentication" />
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
    SplashScreen: {
      launchShowDuration: 2000,
      launchFadeOutDuration: 250,
      launchAutoHide: true,
      backgroundColor: '#09090d',
      androidScaleType: 'CENTER_CROP',
      showSpinner: false,
    },
    FirebaseAuthentication: {
      authDomain: 'gen-lang-client-0468444352.firebaseapp.com',
      skipNativeAuth: true,
      providers: ['google.com'],
    },
    StatusBar: {
      style: 'DARK',
      backgroundColor: '#09090d',
      overlaysWebView: false,
    },
  },
};

export default config;
