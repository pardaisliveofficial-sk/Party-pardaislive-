# Pardais Party v1.0.9 (code 11) — Android PiP build + minimize button fix

## Build failure found in GitHub Actions
The workflow failed because the custom local native plugin `@pardaisparty/capacitor-pip` existed in `plugins/pardais-capacitor-pip` but was not declared as a dependency in `package.json`. Capacitor therefore did not discover/register it during `npx cap sync android`.

## Fix
- Added `"@pardaisparty/capacitor-pip": "file:plugins/pardais-capacitor-pip"` to dependencies.
- Updated the PiP verifier to recognize the scoped Capacitor Gradle project naming and check generated app Gradle files as well.
- Kept the Android plugin Java implementation and PiP manifest/MainActivity integration.
- GitHub Actions continues to run npm install, then `npx cap sync android`, then the PiP verification step.

## UI adjustment
- Moved the in-app minimize button from the top-right area to the bottom-right corner.
- Reduced it to a compact 34x34 transparent circular control.
- Kept it separate from the room Exit control.
- Kept the in-app mini-player behavior and existing room components intact.

## Release
Version remains 1.0.9 / versionCode 11 because the previous workflow failed before producing an installable build. Test this on Staging first.
