# Pardais Party — Android / Capacitor setup

## Confirmed release identity
- App name: Pardais Party
- Existing Play Store application ID: `com.pardaisparty.app`
- Frontend URL: `https://pardaisparty.soulverseapps.com`
- Next release version: `1.0.7`
- Android versionCode: `8`

The supplied Play Console screenshot showed version 1.0.6 / versionCode 7 being rejected because target API 35 is below the required API 36. This source is prepared for version 1.0.7 / versionCode 8 and target API 36.

## Android project generation
Requires Node.js 20+, Java 21, Android Studio and Android SDK. From this project directory:

```bash
npm install
npm run build
npx cap add android
npx cap sync android
npm run android:prepare
npx cap open android
```

Run `npx cap add android` only once. If the `android/` folder already exists, use:

```bash
npm run build
npx cap sync android
npm run android:prepare
```

The `android:prepare` script sets `versionName "1.0.7"`, `versionCode 8`, `minSdkVersion 24`, `compileSdkVersion 36`, and `targetSdkVersion 36`, and ensures the Internet, Camera, Microphone and audio-settings permissions exist in the Android manifest.

## Build
In Android Studio, use Build > Build Bundle(s) / APK(s) > Build APK(s) for a test APK. For Google Play, use Build > Generate Signed Bundle / APK > Android App Bundle (AAB), and sign with the same upload/release key used for the existing Play Store app.

## Hosted frontend
`capacitor.config.ts` points to `https://pardaisparty.soulverseapps.com`. The Android app loads this hosted frontend and needs internet access. Ensure the domain has a valid HTTPS certificate and is reachable before release.

## Release checks still required
- Confirm production domain opens and serves the correct Pardais Party frontend.
- Confirm Firebase production config and any API base URL are correct.
- Test login, Firebase reads/writes, reels, gift playback, microphone, camera, speaker, Bluetooth and Agora rooms on a physical Android device.
- Use the existing Play Store signing key. Never commit keystore files or server secrets.

## Source integrity warning
The supplied ZIP contains several zero-byte source files, including `src/App.tsx`, `vite.config.ts`, `tsconfig.json`, `server.ts`, the app icon and splash artwork. A Vite production build and a working APK cannot be verified from this archive until those missing source files/assets are restored from the complete original project. Capacitor and version metadata alone cannot reconstruct the missing app implementation.
