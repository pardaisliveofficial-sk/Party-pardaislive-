# Pardais Party Android Google Login Fix — v1.0.8 (code 10)

- Kept the existing website Google sign-in flow (`signInWithPopup`) unchanged.
- Kept the Android native Firebase Authentication sign-in implementation unchanged.
- Added a CI verification step after `npx cap sync android` to ensure the Firebase Authentication Android plugin is installed and registered in the generated Gradle project.
- CI now fails early with a clear message instead of producing an APK that reports `FirebaseAuthentication plugin is not implemented on android`.
- Existing app version remains 1.0.8 / versionCode 10.
- Existing email OTP / Resend configuration and Railway build configuration are preserved.

## Required deployment
Push this source to GitHub `main`, then wait for the Android GitHub Actions workflow. Install the newly built APK or upload the signed AAB to Closed Testing. The currently installed APK cannot gain native plugin code from a web-only deployment.

This change adds a build-time guard; actual device sign-in still requires a successful native build and correct Firebase Android OAuth setup (package `com.pardaisparty.app`, Play App Signing SHA-1/SHA-256, Google provider enabled, and the matching `google-services.json` secret).
