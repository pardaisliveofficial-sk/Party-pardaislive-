import fs from 'node:fs';
const file = 'android/app/build.gradle';
if (!fs.existsSync(file)) throw new Error(`Missing ${file}; Android project was not generated.`);
let s = fs.readFileSync(file, 'utf8');
if (!/versionCode\s+\d+/.test(s) || !/versionName\s+[\"'][^\"']+[\"']/.test(s)) {
  throw new Error('Could not locate versionCode/versionName in android/app/build.gradle');
}
s = s.replace(/versionCode\s+\d+/, 'versionCode 7');
s = s.replace(/versionName\s+[\"'][^\"']+[\"']/, 'versionName "1.0.6"');
fs.writeFileSync(file, s);
console.log('Android version set to 1.0.6 (versionCode 7). Run prepare-android.mjs to enforce minSdkVersion 24.');
