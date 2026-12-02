import fs from 'node:fs';
import path from 'node:path';

const manifestPath = path.resolve('android/app/src/main/AndroidManifest.xml');
const groovyPath = path.resolve('android/app/build.gradle');
const ktsPath = path.resolve('android/app/build.gradle.kts');
if (!fs.existsSync(manifestPath)) throw new Error('Android manifest missing. Run npx cap add android and npx cap sync android first.');
let manifest = fs.readFileSync(manifestPath, 'utf8');
for (const permission of ['android.permission.INTERNET','android.permission.CAMERA','android.permission.RECORD_AUDIO','android.permission.MODIFY_AUDIO_SETTINGS','android.permission.BLUETOOTH_CONNECT']) {
  if (!manifest.includes(`android:name="${permission}"`)) manifest = manifest.replace(/<manifest\b[^>]*>/, m => `${m}\n    <uses-permission android:name="${permission}" />`);
}
fs.writeFileSync(manifestPath, manifest);
const gradlePath = fs.existsSync(groovyPath) ? groovyPath : ktsPath;
const variablesPath = path.resolve('android/variables.gradle');
if (!fs.existsSync(gradlePath)) throw new Error('Android app Gradle file missing after Capacitor sync.');
let gradle = fs.readFileSync(gradlePath, 'utf8');
if (gradlePath.endsWith('.kts')) {
  gradle = gradle.replace(/versionCode\s*=\s*\d+/, 'versionCode = 7').replace(/versionName\s*=\s*["'][^"']*["']/, 'versionName = "1.0.6"');
} else {
  gradle = gradle.replace(/versionCode\s+\d+/, 'versionCode 7').replace(/versionName\s+["'][^"']*["']/, "versionName '1.0.6'");
}
if (!/versionCode\s*(?:=)?\s*7\b/.test(gradle) || !/versionName\s*(?:=)?\s*["']1\.0\.6["']/.test(gradle)) throw new Error('Could not set Android version 1.0.6 / code 7.');
fs.writeFileSync(gradlePath, gradle);

// Play Console automatic app protection requires minSdkVersion 24 or higher.
if (fs.existsSync(variablesPath)) {
  let variables = fs.readFileSync(variablesPath, 'utf8');
  if (/minSdkVersion\s*=\s*\d+/.test(variables)) {
    variables = variables.replace(/minSdkVersion\s*=\s*\d+/, 'minSdkVersion = 24');
  } else if (/minSdkVersion\s+\d+/.test(variables)) {
    variables = variables.replace(/minSdkVersion\s+\d+/, 'minSdkVersion 24');
  } else {
    variables = variables.replace(/ext\s*\{/, 'ext {\n    minSdkVersion = 24');
  }
  fs.writeFileSync(variablesPath, variables);
}
if (gradlePath.endsWith('.kts')) {
  gradle = gradle.replace(/minSdk\s*=\s*\d+/, 'minSdk = 24');
} else {
  gradle = gradle.replace(/minSdkVersion\s+\d+/, 'minSdkVersion 24');
}
fs.writeFileSync(gradlePath, gradle);

// Capawesome Firebase Authentication Google Sign-In requires Credential Manager.
if (fs.existsSync(variablesPath)) {
  let variables = fs.readFileSync(variablesPath, 'utf8');
  if (!variables.includes('rgcfaIncludeGoogle')) variables = variables.replace(/ext\s*\{/, "ext {\n    rgcfaIncludeGoogle = true\n    androidxCredentialsVersion = '1.3.0'");
  else {
    if (!variables.includes('androidxCredentialsVersion')) variables = variables.replace(/rgcfaIncludeGoogle\s*=\s*true/, "rgcfaIncludeGoogle = true\n    androidxCredentialsVersion = '1.3.0'");
  }
  fs.writeFileSync(variablesPath, variables);
} else {
  console.warn('android/variables.gradle not found; confirm Google Credential Manager variables after Android project generation.');
}
console.log('Android prepared: package com.pardaisparty.app, version 1.0.6 (code 7), permissions and Google Credential Manager settings.');
