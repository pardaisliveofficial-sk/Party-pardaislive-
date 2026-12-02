import fs from 'node:fs';
const file = 'android/app/build.gradle';
if (!fs.existsSync(file)) throw new Error(`Missing ${file}; Android project was not generated.`);
let source = fs.readFileSync(file, 'utf8');
if (!/versionCode\s+\d+/.test(source) || !/versionName\s+["'][^"']+["']/.test(source)) {
  throw new Error('Could not locate versionCode/versionName in android/app/build.gradle');
}
source = source.replace(/versionCode\s+\d+/, 'versionCode 8');
source = source.replace(/versionName\s+["'][^"']+["']/, 'versionName "1.0.7"');
fs.writeFileSync(file, source);
console.log('Android version set to 1.0.7 (versionCode 8). Run prepare-android.mjs to enforce SDK 36 and minSdk 24.');
