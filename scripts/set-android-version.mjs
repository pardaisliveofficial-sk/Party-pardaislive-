import fs from 'node:fs';
const file = 'android/app/build.gradle';
if (!fs.existsSync(file)) throw new Error(`Missing ${file}; run npx cap add android first.`);
let s = fs.readFileSync(file, 'utf8');
if (!/versionCode\s+\d+/.test(s) || !/versionName\s+["'][^"']+["']/.test(s)) throw new Error('Could not locate versionCode/versionName.');
s = s.replace(/versionCode\s+\d+/, 'versionCode 9').replace(/versionName\s+["'][^"']+["']/, 'versionName "1.0.7"');
fs.writeFileSync(file, s);
console.log('Android version set to 1.0.7 (versionCode 9)');
