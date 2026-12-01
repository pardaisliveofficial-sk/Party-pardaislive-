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
  gradle = gradle.replace(/versionCode\s*=\s*\d+/, 'versionCode = 8');
  gradle = gradle.replace(/versionName\s*=\s*["'][^"']*["']/, 'versionName = "1.0.6"');
} else {
  gradle = gradle.replace(/versionCode\s+\d+/, 'versionCode 8');
  gradle = gradle.replace(/versionName\s+["'][^"']*["']/, "versionName '1.0.6'");
}
if (!/versionCode\s*(?:=)?\s*8\b/.test(gradle) || !/versionName\s*(?:=)?\s*["']1\.0\.6["']/.test(gradle)) {
  throw new Error('Could not set Android versionCode 8 / versionName 1.0.6 in Gradle file.');
}
fs.writeFileSync(gradlePath, gradle);
console.log('Android version set to 1.0.6 (versionCode 8); permissions added.');
