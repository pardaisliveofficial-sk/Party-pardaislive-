import fs from 'node:fs';
import path from 'node:path';

const manifestPath = path.resolve('android/app/src/main/AndroidManifest.xml');
const gradleGroovy = path.resolve('android/app/build.gradle');
const gradleKts = path.resolve('android/app/build.gradle.kts');

if (!fs.existsSync(manifestPath)) {
  throw new Error(`Android manifest not found: ${manifestPath}. Run npx cap add android and npx cap sync android first.`);
}

let manifest = fs.readFileSync(manifestPath, 'utf8');
const permissions = [
  'android.permission.INTERNET',
  'android.permission.CAMERA',
  'android.permission.RECORD_AUDIO',
  'android.permission.MODIFY_AUDIO_SETTINGS',
  'android.permission.BLUETOOTH_CONNECT',
];
for (const permission of permissions) {
  const tag = `<uses-permission android:name="${permission}" />`;
  if (!manifest.includes(`android:name="${permission}"`)) {
    manifest = manifest.replace(/<manifest\b[^>]*>/, (match) => `${match}\n    ${tag}`);
  }
}
fs.writeFileSync(manifestPath, manifest);

const gradlePath = fs.existsSync(gradleGroovy) ? gradleGroovy : gradleKts;
if (!fs.existsSync(gradlePath)) {
  throw new Error('Android app Gradle file not found after Capacitor sync.');
}
let gradle = fs.readFileSync(gradlePath, 'utf8');
if (gradlePath.endsWith('.kts')) {
  gradle = gradle.replace(/versionCode\s*=\s*\d+/, 'versionCode = 9');
  gradle = gradle.replace(/versionName\s*=\s*["'][^"']*["']/, 'versionName = "1.0.7"');
} else {
  gradle = gradle.replace(/versionCode\s+\d+/, 'versionCode 9');
  gradle = gradle.replace(/versionName\s+["'][^"']*["']/, "versionName '1.0.7'");
}
if (!/versionCode\s*(?:=)?\s*9\b/.test(gradle) || !/versionName\s*(?:=)?\s*["']1\.0\.7["']/.test(gradle)) {
  throw new Error('Could not set Android versionCode 9 / versionName 1.0.7 in Gradle file.');
}
fs.writeFileSync(gradlePath, gradle);
console.log('Android version set to 1.0.7 (versionCode 9); permissions added.');

// Enable the Google Credential Manager dependencies required by the
// Capacitor Firebase Authentication Google provider.
const variablesGradle = path.resolve('android/variables.gradle');
if (fs.existsSync(variablesGradle)) {
  let variables = fs.readFileSync(variablesGradle, 'utf8');
  if (!variables.includes('rgcfaIncludeGoogle')) {
    variables = variables.replace(/ext\s*\{/, (match) => `${match}\n    rgcfaIncludeGoogle = true\n    androidxCredentialsVersion = '1.3.0'`);
  } else {
    variables = variables.replace(/rgcfaIncludeGoogle\s*=\s*\w+/, 'rgcfaIncludeGoogle = true');
    if (!variables.includes('androidxCredentialsVersion')) {
      variables = variables.replace(/ext\s*\{/, (match) => `${match}\n    androidxCredentialsVersion = '1.3.0'`);
    }
  }
  fs.writeFileSync(variablesGradle, variables);
}

// Apply Google's Services Gradle plugin so google-services.json is processed.
const rootGradle = path.resolve('android/build.gradle');
const appGradle = path.resolve('android/app/build.gradle');
if (fs.existsSync(rootGradle) && fs.existsSync(appGradle)) {
  let rootBuild = fs.readFileSync(rootGradle, 'utf8');
  if (!rootBuild.includes('com.google.gms:google-services')) {
    rootBuild = rootBuild.replace(/dependencies\\s*\\{/, (match) => `${match}\\n        classpath 'com.google.gms:google-services:4.4.2'`);
  }
  fs.writeFileSync(rootGradle, rootBuild);
  let appBuild = fs.readFileSync(appGradle, 'utf8');
  if (!appBuild.includes("com.google.gms.google-services")) {
    appBuild = appBuild.replace(/apply plugin: ['"]com.android.application['"]/, (match) => `${match}\\napply plugin: 'com.google.gms.google-services'`);
  }
  fs.writeFileSync(appGradle, appBuild);
}
