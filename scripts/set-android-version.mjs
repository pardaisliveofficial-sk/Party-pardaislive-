import fs from 'node:fs';
const file = 'android/app/build.gradle';
if (!fs.existsSync(file)) throw new Error(`Missing ${file}; Android project was not generated.`);
let source = fs.readFileSync(file, 'utf8');
if (!/versionCode\s+\d+/.test(source) || !/versionName\s+["'][^"']+["']/.test(source)) {
  throw new Error('Could not locate versionCode/versionName in android/app/build.gradle');
}
source = source.replace(/versionCode\s+\d+/, 'versionCode 11');
source = source.replace(/versionName\s+["'][^"']+["']/, 'versionName "1.1.0"');
fs.writeFileSync(file, source);
console.log('Android version set to 1.1.0 (versionCode 11). Run prepare-android.mjs to enforce SDK 36, minSdk 24, and Play Billing 8.0.0.');
