# Pardais Party Android Google Login + Icon/Splash Setup

This source keeps the existing Firebase web configuration and existing project ID. It does not delete or replace Firebase configuration.

## Google login: required one-time Firebase Console setup

1. In the existing Firebase project `gen-lang-client-0468444352`, register an **Android app** with package name `com.pardaisparty.app`.
2. Download that Android app's `google-services.json` and place it at `android/app/google-services.json` after `npx cap add android`. Do not replace `firebase-applet-config.json`.
3. Enable Google under Firebase Authentication → Sign-in providers.
4. Add the SHA-1 and SHA-256 fingerprints for the debug key, the release/upload key, and (for Play Store installs) the Play App Signing certificate in the Firebase Android app settings.
5. Re-download `google-services.json` after adding fingerprints if Firebase prompts you to.

The Android button now uses native Google Credential Manager via `@capacitor-firebase/authentication`, then signs the returned Google ID token into the existing Firebase JavaScript Auth session. Web login continues to use the existing popup flow.

## Build steps

```bash
npm install
npx cap add android   # only if android/ does not exist
npx cap sync android
npx capacitor-assets generate --android --iconBackgroundColor '#09090d' --iconBackgroundColorDark '#09090d' --splashBackgroundColor '#09090d' --splashBackgroundColorDark '#09090d'
node scripts/prepare-android.mjs
cd android && ./gradlew assembleDebug
```

The workflow performs these steps and builds a debug APK. A signed release APK/AAB additionally requires the existing release keystore secrets in GitHub Actions.

## Scrolling

`src/native-scroll-fix.css` is loaded last. It removes the app-shell vertical overflow trap while preserving horizontal clipping and the intentionally scrollable inner panels (reels, chats, sheets and live-room panels).

## Release

Version: `1.0.7`; versionCode: `8`; package: `com.pardaisparty.app`.

## GitHub Actions: provide google-services.json

The generated Android project is not committed in this repository. For GitHub Actions builds, add the full contents of the refreshed Firebase `google-services.json` as a repository Actions secret named `GOOGLE_SERVICES_JSON` (plain JSON text, not base64). The workflow will write it to `android/app/google-services.json` after generating the Android project and before Capacitor sync. Never paste service-account private keys here; this file is the Android client configuration.

For Play Store-installed builds, the Firebase Android app must include the Play Console **App signing** SHA-1 and SHA-256 fingerprints. The upload-key fingerprints alone are not sufficient for Google sign-in from Play-distributed builds.


## Android plugin registration verification (release 1.0.8 / code 10)

The GitHub Actions workflow now runs `scripts/verify-android-google-auth.mjs` immediately after `npx cap sync android`. It checks that `@capacitor-firebase/authentication` is installed, its Android implementation exists, and Capacitor has registered it in the generated Android Gradle project. The workflow stops before producing an APK if native registration is missing.

A web deployment alone cannot add a native Capacitor plugin to an already-installed APK. After this source is pushed to `main`, wait for the Android GitHub Actions workflow to finish, install the newly built APK for testing (or publish the signed AAB to Closed Testing), and test Google login on the Android app. The existing browser popup flow is intentionally unchanged.
