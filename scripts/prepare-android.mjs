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
if (!fs.existsSync(gradlePath)) throw new Error('Android app Gradle file missing after Capacitor sync.');
let gradle = fs.readFileSync(gradlePath, 'utf8');
if (gradlePath.endsWith('.kts')) {
  gradle = gradle.replace(/versionCode\s*=\s*\d+/, 'versionCode = 9').replace(/versionName\s*=\s*["'][^"']*["']/, 'versionName = "1.0.7"');
} else {
  gradle = gradle.replace(/versionCode\s+\d+/, 'versionCode 9').replace(/versionName\s+["'][^"']*["']/, "versionName '1.0.7'");
}
if (!/versionCode\s*(?:=)?\s*9\b/.test(gradle) || !/versionName\s*(?:=)?\s*["']1\.0\.7["']/.test(gradle)) throw new Error('Could not set Android version 1.0.7 / code 9.');
fs.writeFileSync(gradlePath, gradle);

// Capawesome Firebase Authentication Google Sign-In requires Credential Manager.
const variablesPath = path.resolve('android/variables.gradle');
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
console.log('Android prepared: package com.pardaisparty.app, version 1.0.7 (code 9), permissions and Google Credential Manager settings.');
