import fs from 'node:fs';
import path from 'node:path';

const APP_VERSION = '1.0.8';
const VERSION_CODE = 9;
const MIN_SDK = 24;
const COMPILE_SDK = 36;
const TARGET_SDK = 36;

const manifestPath = path.resolve('android/app/src/main/AndroidManifest.xml');
const groovyPath = path.resolve('android/app/build.gradle');
const ktsPath = path.resolve('android/app/build.gradle.kts');
const variablesPath = path.resolve('android/variables.gradle');
const stringsXmlPath = path.resolve('android/app/src/main/res/values/strings.xml');
const proguardPath = path.resolve('android/app/proguard-rules.pro');
const pluginsJsonPath = path.resolve('android/app/src/main/assets/capacitor.plugins.json');

if (!fs.existsSync(manifestPath)) {
  throw new Error('Android manifest missing. Run npx cap add android and npx cap sync android first.');
}

let manifest = fs.readFileSync(manifestPath, 'utf8');
for (const permission of [
  'android.permission.INTERNET',
  'android.permission.CAMERA',
  'android.permission.RECORD_AUDIO',
  'android.permission.MODIFY_AUDIO_SETTINGS',
  'android.permission.BLUETOOTH_CONNECT',
  'android.permission.BLUETOOTH',
  'android.permission.POST_NOTIFICATIONS',
  'android.permission.VIBRATE',
  'android.permission.WAKE_LOCK',
  'android.permission.FOREGROUND_SERVICE',
  'android.permission.FOREGROUND_SERVICE_MEDIA_PLAYBACK',
]) {
  if (!manifest.includes(`android:name="${permission}"`)) {
    manifest = manifest.replace(/<manifest\b[^>]*>/, match => `${match}\n    <uses-permission android:name="${permission}" />`);
  }
}
for (const feature of [
  'android.hardware.microphone',
  'android.hardware.camera',
]) {
  if (!manifest.includes(`android:name="${feature}"`)) {
    manifest = manifest.replace(/<manifest\b[^>]*>/, match => `${match}\n    <uses-feature android:name="${feature}" android:required="false" />`);
  }
}
// Enable Android Picture-in-Picture (PiP) on MainActivity so broadcasts stay alive in a mini-window when opening another app/notification
manifest = manifest.replace(/<activity\b([^>]*android:name="[^"]*MainActivity"[^>]*)>/, (fullTag, attrs) => {
  let updated = fullTag;
  if (!attrs.includes('android:supportsPictureInPicture')) {
    updated = updated.replace('<activity', '<activity android:supportsPictureInPicture="true"');
  }
  if (!attrs.includes('android:resizeableActivity')) {
    updated = updated.replace('<activity', '<activity android:resizeableActivity="true"');
  }
  if (attrs.includes('android:configChanges=')) {
    updated = updated.replace(/android:configChanges="([^"]*)"/, (_m, existing) => {
      const parts = new Set(String(existing).split('|').map(s => s.trim()).filter(Boolean));
      for (const req of ['orientation', 'keyboardHidden', 'keyboard', 'screenSize', 'smallestScreenSize', 'screenLayout', 'locale']) {
        parts.add(req);
      }
      return `android:configChanges="${Array.from(parts).join('|')}"`;
    });
  } else {
    updated = updated.replace('<activity', '<activity android:configChanges="orientation|keyboardHidden|keyboard|screenSize|smallestScreenSize|screenLayout|locale"');
  }
  if (!attrs.includes('android:windowSoftInputMode')) {
    updated = updated.replace('<activity', '<activity android:windowSoftInputMode="adjustNothing"');
  } else {
    updated = updated.replace(/android:windowSoftInputMode="[^"]*"/, 'android:windowSoftInputMode="adjustNothing"');
  }
  return updated;
});
fs.writeFileSync(manifestPath, manifest);

// Ensure Android MainActivity:
// 1) Registers FirebaseAuthenticationPlugin BEFORE super.onCreate.
// 2) Requests runtime RECORD_AUDIO, CAMERA, and Android 13+ POST_NOTIFICATIONS permissions.
// 3) Exposes window.PardaisAndroidBridge for native OS Device Notifications + Picture-in-Picture mini-window!
const mainActivityPath = path.resolve('android/app/src/main/java/com/pardaisparty/app/MainActivity.java');
if (fs.existsSync(mainActivityPath)) {
  const mainActivitySource = `package com.pardaisparty.app;

import android.Manifest;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.PictureInPictureParams;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.graphics.Rect;
import android.os.Build;
import android.os.Bundle;
import android.util.Rational;
import android.view.View;
import android.webkit.JavascriptInterface;
import androidx.core.app.ActivityCompat;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import com.getcapacitor.BridgeActivity;
import io.capawesome.capacitorjs.plugins.firebase.authentication.FirebaseAuthenticationPlugin;
import java.util.ArrayList;
import java.util.List;

public class MainActivity extends BridgeActivity {
    private static final int MEDIA_PERMISSION_REQ_CODE = 1042;
    private static final String NOTIF_CHANNEL_ID = "pardais_party_alerts";
    private volatile boolean liveSessionActive = false;
    private volatile String liveSessionTitle = "Pardais Party Live";
    private int lastReportedKbDp = -1;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(FirebaseAuthenticationPlugin.class);
        super.onCreate(savedInstanceState);
        createAlertNotificationChannel();
        ensureRuntimeMediaPermissions();
        if (this.bridge != null && this.bridge.getWebView() != null) {
            this.bridge.getWebView().addJavascriptInterface(new PardaisAndroidBridge(), "PardaisAndroidBridge");
        }
        setupKeyboardHeightObserver();
    }

    private void emitKeyboardHeightToWeb(int kbPx) {
        final float density = getResources().getDisplayMetrics().density;
        final int kbDp = kbPx > 0 && density > 0f ? Math.round(kbPx / density) : 0;
        if (kbDp == lastReportedKbDp) return;
        lastReportedKbDp = kbDp;
        if (this.bridge != null && this.bridge.getWebView() != null) {
            final String js = "window.__PP_NATIVE_KB_HEIGHT__=" + kbDp
                + ";document.documentElement.style.setProperty('--pp-kb-offset','" + kbDp + "px');"
                + "window.dispatchEvent(new CustomEvent('pardais:keyboard-height',{detail:{height:" + kbDp + "}}));";
            runOnUiThread(() -> this.bridge.getWebView().evaluateJavascript(js, null));
        }
    }

    private void setupKeyboardHeightObserver() {
        final View decor = getWindow() != null ? getWindow().getDecorView() : null;
        if (decor == null) return;
        ViewCompat.setOnApplyWindowInsetsListener(decor, (v, insets) -> {
            int imeBottom = insets.getInsets(WindowInsetsCompat.Type.ime()).bottom;
            int navBottom = insets.getInsets(WindowInsetsCompat.Type.navigationBars()).bottom;
            int effective = Math.max(0, imeBottom - navBottom);
            emitKeyboardHeightToWeb(effective > 80 ? effective : 0);
            return ViewCompat.onApplyWindowInsets(v, insets);
        });
        decor.getViewTreeObserver().addOnGlobalLayoutListener(() -> {
            Rect r = new Rect();
            decor.getWindowVisibleDisplayFrame(r);
            int totalH = decor.getRootView().getHeight();
            int diff = totalH - r.bottom;
            if (diff > totalH * 0.16) {
                emitKeyboardHeightToWeb(diff);
            } else if (lastReportedKbDp > 0 && diff < totalH * 0.1) {
                emitKeyboardHeightToWeb(0);
            }
        });
    }

    private void createAlertNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(
                NOTIF_CHANNEL_ID,
                "Pardais Party Alerts",
                NotificationManager.IMPORTANCE_HIGH
            );
            channel.setDescription("Live broadcasts, Party rooms, messages, gifts and account alerts.");
            channel.enableVibration(true);
            NotificationManager manager = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (manager != null) {
                manager.createNotificationChannel(channel);
            }
        }
    }

    private void ensureRuntimeMediaPermissions() {
        List<String> needed = new ArrayList<>();
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            needed.add(Manifest.permission.RECORD_AUDIO);
        }
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
            needed.add(Manifest.permission.CAMERA);
        }
        if (Build.VERSION.SDK_INT >= 33 && ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            needed.add(Manifest.permission.POST_NOTIFICATIONS);
        }
        if (!needed.isEmpty()) {
            ActivityCompat.requestPermissions(this, needed.toArray(new String[0]), MEDIA_PERMISSION_REQ_CODE);
        }
    }

    private boolean triggerNativePictureInPicture() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && getPackageManager().hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE)) {
            try {
                PictureInPictureParams.Builder builder = new PictureInPictureParams.Builder()
                    .setAspectRatio(new Rational(9, 16));
                enterPictureInPictureMode(builder.build());
                return true;
            } catch (Exception ignored) {
                return false;
            }
        }
        return false;
    }

    @Override
    protected void onUserLeaveHint() {
        super.onUserLeaveHint();
        if (liveSessionActive) {
            triggerNativePictureInPicture();
        }
    }

    @Override
    public void onPictureInPictureModeChanged(boolean isInPictureInPictureMode, Configuration newConfig) {
        super.onPictureInPictureModeChanged(isInPictureInPictureMode, newConfig);
        if (this.bridge != null && this.bridge.getWebView() != null) {
            final String js = "window.dispatchEvent(new CustomEvent('pardais:pip-change',{detail:{inPip:" + (isInPictureInPictureMode ? "true" : "false") + "}}));";
            runOnUiThread(() -> this.bridge.getWebView().evaluateJavascript(js, null));
        }
    }

    private class PardaisAndroidBridge {
        @JavascriptInterface
        public void setLiveSessionActive(boolean active, String title) {
            liveSessionActive = active;
            if (title != null && !title.trim().isEmpty()) {
                liveSessionTitle = title.trim();
            }
        }

        @JavascriptInterface
        public boolean enterPictureInPicture() {
            final boolean[] ok = new boolean[]{false};
            runOnUiThread(() -> ok[0] = triggerNativePictureInPicture());
            return true;
        }

        @JavascriptInterface
        public boolean showSystemNotification(String title, String body, String tag, String actionType, String actionTarget) {
            try {
                if (Build.VERSION.SDK_INT >= 33 && ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                    return false;
                }
                Intent intent = new Intent(MainActivity.this, MainActivity.class);
                intent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
                PendingIntent pi = PendingIntent.getActivity(
                    MainActivity.this,
                    (int) (System.currentTimeMillis() & 0xffff),
                    intent,
                    Build.VERSION.SDK_INT >= Build.VERSION_CODES.M ? PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE : PendingIntent.FLAG_UPDATE_CURRENT
                );
                NotificationCompat.Builder builder = new NotificationCompat.Builder(MainActivity.this, NOTIF_CHANNEL_ID)
                    .setSmallIcon(getApplicationInfo().icon)
                    .setContentTitle(title != null && !title.isEmpty() ? title : "Pardais Party")
                    .setContentText(body != null ? body : "")
                    .setPriority(NotificationCompat.PRIORITY_HIGH)
                    .setAutoCancel(true)
                    .setDefaults(NotificationCompat.DEFAULT_ALL)
                    .setContentIntent(pi);
                NotificationManager manager = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
                if (manager != null) {
                    manager.notify((tag != null ? tag.hashCode() : (int) System.currentTimeMillis()), builder.build());
                    return true;
                }
            } catch (Exception ignored) {
                return false;
            }
            return false;
        }
    }
}
`;
  fs.writeFileSync(mainActivityPath, mainActivitySource);
}

const gradlePath = fs.existsSync(groovyPath) ? groovyPath : ktsPath;
if (!fs.existsSync(gradlePath)) {
  throw new Error('Android app Gradle file missing after Capacitor sync.');
}
let appGradle = fs.readFileSync(gradlePath, 'utf8');

if (gradlePath.endsWith('.kts')) {
  appGradle = appGradle
    .replace(/versionCode\s*=\s*\d+/, `versionCode = ${VERSION_CODE}`)
    .replace(/versionName\s*=\s*["'][^"']*["']/, `versionName = "${APP_VERSION}"`)
    .replace(/minSdk\s*=\s*\d+/, `minSdk = ${MIN_SDK}`)
    .replace(/compileSdk\s*=\s*\d+/, `compileSdk = ${COMPILE_SDK}`);
} else {
  appGradle = appGradle
    .replace(/versionCode\s+\d+/, `versionCode ${VERSION_CODE}`)
    .replace(/versionName\s+["'][^"']*["']/, `versionName '${APP_VERSION}'`)
    .replace(/minSdkVersion\s+\d+/, `minSdkVersion ${MIN_SDK}`);
  if (!appGradle.includes('signingConfigs') && /buildTypes\s*\{/.test(appGradle)) {
    const signingBlock = `signingConfigs {
        release {
            if (System.getenv("RELEASE_STORE_FILE")) {
                storeFile file(System.getenv("RELEASE_STORE_FILE"))
                storePassword System.getenv("RELEASE_STORE_PASSWORD")
                keyAlias System.getenv("RELEASE_KEY_ALIAS")
                keyPassword System.getenv("RELEASE_KEY_PASSWORD")
                enableV1Signing true
                enableV2Signing true
            }
        }
    }
    buildTypes {`;
    appGradle = appGradle.replace(/buildTypes\s*\{/, signingBlock);
  }
  if (!appGradle.includes('signingConfig signingConfigs.release') && /release\s*\{/.test(appGradle)) {
    appGradle = appGradle.replace(
      /(buildTypes\s*\{[\s\S]*?release\s*\{)/,
      `$1\n            if (System.getenv("RELEASE_STORE_FILE")) {\n                signingConfig signingConfigs.release\n            }`,
    );
  }
  if (!appGradle.includes('com.google.gms.google-services')) {
    appGradle += `\napply plugin: 'com.google.gms.google-services'\n`;
  }
}

if (!new RegExp(`versionCode\\s*(?:=)?\\s*${VERSION_CODE}\\b`).test(appGradle) ||
    !new RegExp(`versionName\\s*(?:=)?\\s*["']${APP_VERSION}["']`).test(appGradle)) {
  throw new Error(`Could not set Android version ${APP_VERSION} / code ${VERSION_CODE}.`);
}
fs.writeFileSync(gradlePath, appGradle);

// Capacitor's generated Android project keeps SDK levels in variables.gradle.
// Set compile + target SDK 36 there so the app module and Capacitor plugins use one consistent SDK.
if (!fs.existsSync(variablesPath)) {
  throw new Error('android/variables.gradle is missing after Capacitor sync; cannot safely enforce SDK 36.');
}
let variables = fs.readFileSync(variablesPath, 'utf8');
function setGradleExtValue(source, key, value) {
  const isString = typeof value === 'string' && !/^(true|false|\d+)$/.test(value);
  const formatted = isString ? `'${value}'` : String(value);
  const patterns = [
    new RegExp(`(${key}\\s*=\\s*)[^\\n]+`),
    new RegExp(`(${key}\\s+)(?:true|false|\\d+|'[^']*'|"[^"]*")`),
  ];
  for (const pattern of patterns) {
    if (pattern.test(source)) return source.replace(pattern, `$1${formatted}`);
  }
  if (!/ext\s*\{/.test(source)) throw new Error(`Could not find Gradle ext block to add ${key}.`);
  return source.replace(/ext\s*\{/, match => `${match}\n    ${key} = ${formatted}`);
}
variables = setGradleExtValue(variables, 'minSdkVersion', MIN_SDK);
variables = setGradleExtValue(variables, 'compileSdkVersion', COMPILE_SDK);
variables = setGradleExtValue(variables, 'targetSdkVersion', TARGET_SDK);

// Capawesome Firebase Authentication Google Sign-In: align Credential Manager + Play Services Auth versions
variables = setGradleExtValue(variables, 'rgcfaIncludeGoogle', 'true');
variables = setGradleExtValue(variables, 'androidxCredentialsVersion', '1.3.0');
variables = setGradleExtValue(variables, 'androidxCredentialsPlayServicesAuthVersion', '1.3.0');
variables = setGradleExtValue(variables, 'librariesIdentityGoogleidVersion', '1.1.1');
fs.writeFileSync(variablesPath, variables);

const rootGoogleServicesPath = path.resolve('google-services.json');
const androidGoogleServicesPath = path.resolve('android/app/google-services.json');
const rootGradlePath = path.resolve('android/build.gradle');

if (!fs.existsSync(rootGoogleServicesPath)) {
  throw new Error('Root google-services.json is missing. Place Firebase Android google-services.json in repository root.');
}
const googleServices = JSON.parse(fs.readFileSync(rootGoogleServicesPath, 'utf8'));
const pardaisClient = Array.isArray(googleServices?.client)
  ? googleServices.client.find((entry) => entry?.client_info?.android_client_info?.package_name === 'com.pardaisparty.app')
  : null;
if (!pardaisClient) {
  throw new Error('google-services.json does not contain an Android client entry for com.pardaisparty.app.');
}
const webOAuthClient = Array.isArray(pardaisClient?.oauth_client)
  ? pardaisClient.oauth_client.find((entry) => Number(entry?.client_type) === 3 && entry?.client_id)
  : null;
if (!webOAuthClient?.client_id) {
  throw new Error('google-services.json is missing the Web OAuth client (client_type: 3) needed for Android Google Sign-In.');
}
fs.copyFileSync(rootGoogleServicesPath, androidGoogleServicesPath);

// Ensure R.string.default_web_client_id is always defined even before/alongside google-services plugin processing
if (fs.existsSync(stringsXmlPath)) {
  let stringsXml = fs.readFileSync(stringsXmlPath, 'utf8');
  const webClientId = String(webOAuthClient.client_id).trim();
  if (stringsXml.includes('name="default_web_client_id"')) {
    stringsXml = stringsXml.replace(
      /<string name="default_web_client_id"[^>]*>[^<]*<\/string>/,
      `<string name="default_web_client_id" translatable="false">${webClientId}</string>`,
    );
  } else {
    stringsXml = stringsXml.replace(
      /<\/resources>/,
      `    <string name="default_web_client_id" translatable="false">${webClientId}</string>\n</resources>`,
    );
  }
  fs.writeFileSync(stringsXmlPath, stringsXml);
}

// Keep Capacitor + FirebaseAuthenticationPlugin classes intact in Release APK / Play Store AAB (R8/ProGuard)
const keepRules = `
# Pardais Party: Keep Capacitor plugins & Google Sign-In classes for Release APK and Play Store AAB
-keep class io.capawesome.capacitorjs.plugins.firebase.authentication.** { *; }
-keep class com.getcapacitor.** { *; }
-keep class com.google.android.libraries.identity.googleid.** { *; }
-keep class androidx.credentials.** { *; }
`;
if (fs.existsSync(proguardPath)) {
  const existingProguard = fs.readFileSync(proguardPath, 'utf8');
  if (!existingProguard.includes('io.capawesome.capacitorjs.plugins.firebase.authentication')) {
    fs.writeFileSync(proguardPath, existingProguard + '\n' + keepRules);
  }
} else {
  fs.writeFileSync(proguardPath, keepRules.trimStart());
}

if (fs.existsSync(rootGradlePath)) {
  let rootGradle = fs.readFileSync(rootGradlePath, 'utf8');
  if (!rootGradle.includes('com.google.gms:google-services')) {
    rootGradle = rootGradle.replace(
      /(dependencies\s*\{)/,
      "$1\n        classpath 'com.google.gms:google-services:4.4.2'",
    );
    fs.writeFileSync(rootGradlePath, rootGradle);
  }
}

// Verify Capacitor actually registered FirebaseAuthenticationPlugin in capacitor.plugins.json
if (fs.existsSync(pluginsJsonPath)) {
  const pluginsJson = JSON.parse(fs.readFileSync(pluginsJsonPath, 'utf8'));
  const hasFirebaseAuthPlugin = Array.isArray(pluginsJson) && pluginsJson.some(
    (entry) => String(entry?.classpath || '').includes('FirebaseAuthenticationPlugin'),
  );
  if (!hasFirebaseAuthPlugin) {
    throw new Error('FirebaseAuthenticationPlugin is missing from android/app/src/main/assets/capacitor.plugins.json. Ensure @capacitor-firebase/authentication is installed and run npx cap sync android.');
  }
}

for (const [key, expected] of [
  ['minSdkVersion', MIN_SDK],
  ['compileSdkVersion', COMPILE_SDK],
  ['targetSdkVersion', TARGET_SDK],
]) {
  const match = variables.match(new RegExp(`${key}\\s*(?:=)?\\s*(\\d+)`));
  if (!match || Number(match[1]) !== expected) {
    throw new Error(`${key} was not set to ${expected} in android/variables.gradle.`);
  }
}
console.log(
  `Android prepared: ${APP_VERSION} (code ${VERSION_CODE}), minSdk ${MIN_SDK}, compileSdk ${COMPILE_SDK}, targetSdk ${TARGET_SDK}, FirebaseAuthenticationPlugin registered, google-services.json synced for com.pardaisparty.app (project ${googleServices?.project_info?.project_id || 'unknown'}).`,
);
