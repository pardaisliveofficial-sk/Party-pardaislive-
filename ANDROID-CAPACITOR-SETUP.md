# Pardais Party — Android / Capacitor setup

## Confirmed release identity
- App name: Pardais Party
- Existing Play Store application ID: `com.pardaisparty.app`
- Frontend URL: `https://pardaisparty.soulverseapps.com`
- Next release version: `1.0.8`
- Android versionCode: `10`

The installed Play Store version shown in the supplied screenshot is 1.0.5. This source is prepared for version name 1.0.8 and versionCode 10.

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

The `android:prepare` script sets `versionName "1.0.8"`, `versionCode 10`, and ensures the Internet, Camera, Microphone and audio-settings permissions exist in the Android manifest.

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

## Google sign-in on Play Store builds

The website popup and Android native Google sign-in are separate flows. A successful website login does not prove the Android OAuth configuration is complete.

Before building/releasing:
1. In the same Firebase project `gen-lang-client-0468444352`, confirm Android app package `com.pardaisparty.app` is registered.
2. Firebase Authentication → Sign-in method → Google must be enabled.
3. Add the **Play Console App signing key** SHA-1 and SHA-256 fingerprints to that Firebase Android app (also add upload/debug fingerprints if those builds are used).
4. Download the refreshed `google-services.json` after adding fingerprints.
5. Put it at `android/app/google-services.json` after `npx cap add android` and before `npx cap sync android` / Gradle build. Do not replace `firebase-applet-config.json`.
6. Rebuild and install the newly signed AAB from an internal/closed test track. Existing Play-installed APKs will not gain the fix until updated.

This repository ZIP does not include `google-services.json` or the generated `android/` project. Those must be supplied/generated in the build environment; the source change alone cannot manufacture Firebase OAuth credentials.
