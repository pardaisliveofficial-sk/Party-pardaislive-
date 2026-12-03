# Pardais Party Live Mini Player + Android Picture-in-Picture

## Release target\n- App version: 1.0.9\n- Android versionCode: 11\n\n## Implemented in this source
- In-app minimize control is layered over active Solo Live, Live Viewer, and Party Room experiences.
- Minimized live experience remains mounted (not unmounted) so the Agora session/audio lifecycle is not intentionally torn down.
- The app's normal screens and bottom navigation become available while the mini-player tile stays on screen.
- Tap the mini-player tile to restore the live room. The close button exits the live session.
- Android native PiP is enabled while a live experience is active. MainActivity enters PiP on Android's user-leave callback; the whole live screen remains visible in the OS floating PiP window.
- Android manifest PiP capability and MainActivity integration are added by scripts/prepare-android.mjs after Capacitor generates/syncs the native project.

## Platform notes
- In-app minimization is available in the web app and Android wrapper.
- System floating PiP is Android-native only. A normal website cannot force itself into a floating window above WhatsApp or other apps.
- Android 8.0+ and device/launcher PiP support are required. The OS may reject PiP on some devices.
- The app's current Agora room should be tested on a physical Android device while entering PiP and switching apps. This source change does not claim a live device test.
- iOS does not support arbitrary app-window overlays; a separate Apple-supported media PiP/background-audio implementation would be required.

## Build
1. `npm install`
2. `npm run build`
3. `npx cap add android` if the Android project is not present
4. `npx cap sync android`
5. `node scripts/prepare-android.mjs`
6. Build and test the Android APK/AAB on a physical device.
