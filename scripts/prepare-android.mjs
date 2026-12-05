import fs from 'node:fs';
import path from 'node:path';

const APP_VERSION = '1.0.7';
const VERSION_CODE = 8;
const MIN_SDK = 24;
const COMPILE_SDK = 36;
const TARGET_SDK = 36;

const manifestPath = path.resolve('android/app/src/main/AndroidManifest.xml');
const groovyPath = path.resolve('android/app/build.gradle');
const ktsPath = path.resolve('android/app/build.gradle.kts');
const variablesPath = path.resolve('android/variables.gradle');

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
fs.writeFileSync(manifestPath, manifest);

// Ensure Android MainActivity proactively requests runtime RECORD_AUDIO / CAMERA permissions
// so Capacitor WebView getUserMedia / Agora microphone never fails silently on Android 12–16 devices.
const mainActivityPath = path.resolve('android/app/src/main/java/com/pardaisparty/app/MainActivity.java');
if (fs.existsSync(mainActivityPath)) {
  const mainActivitySource = `package com.pardaisparty.app;

import android.Manifest;
import android.content.pm.PackageManager;
import android.os.Bundle;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.BridgeActivity;
import java.util.ArrayList;
import java.util.List;

public class MainActivity extends BridgeActivity {
    private static final int MEDIA_PERMISSION_REQ_CODE = 1042;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        ensureRuntimeMediaPermissions();
    }

    private void ensureRuntimeMediaPermissions() {
        List<String> needed = new ArrayList<>();
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            needed.add(Manifest.permission.RECORD_AUDIO);
        }
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
            needed.add(Manifest.permission.CAMERA);
        }
        if (!needed.isEmpty()) {
            ActivityCompat.requestPermissions(this, needed.toArray(new String[0]), MEDIA_PERMISSION_REQ_CODE);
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
  const patterns = [
    new RegExp(`(${key}\\s*=\\s*)\\d+`),
    new RegExp(`(${key}\\s+)\\d+`),
  ];
  for (const pattern of patterns) {
    if (pattern.test(source)) return source.replace(pattern, `$1${value}`);
  }
  if (!/ext\s*\{/.test(source)) throw new Error(`Could not find Gradle ext block to add ${key}.`);
  return source.replace(/ext\s*\{/, match => `${match}\n    ${key} = ${value}`);
}
variables = setGradleExtValue(variables, 'minSdkVersion', MIN_SDK);
variables = setGradleExtValue(variables, 'compileSdkVersion', COMPILE_SDK);
variables = setGradleExtValue(variables, 'targetSdkVersion', TARGET_SDK);

// Capawesome Firebase Authentication Google Sign-In requires Credential Manager.
if (!variables.includes('rgcfaIncludeGoogle')) {
  variables = variables.replace(/ext\s*\{/, "ext {\n    rgcfaIncludeGoogle = true\n    androidxCredentialsVersion = '1.3.0'");
} else if (!variables.includes('androidxCredentialsVersion')) {
  variables = variables.replace(/rgcfaIncludeGoogle\s*=\s*true/, "rgcfaIncludeGoogle = true\n    androidxCredentialsVersion = '1.3.0'");
}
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
  `Android prepared: ${APP_VERSION} (code ${VERSION_CODE}), minSdk ${MIN_SDK}, compileSdk ${COMPILE_SDK}, targetSdk ${TARGET_SDK}, google-services.json synced for com.pardaisparty.app (project ${googleServices?.project_info?.project_id || 'unknown'}).`,
);
