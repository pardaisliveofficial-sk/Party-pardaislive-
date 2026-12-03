import fs from 'node:fs';

const candidates = ['android/app/build.gradle', 'android/app/build.gradle.kts'];
const file = candidates.find((candidate) => fs.existsSync(candidate));
if (!file) throw new Error('Android app Gradle file missing. Generate/sync the Android project first.');

let source = fs.readFileSync(file, 'utf8');
const isKts = file.endsWith('.kts');
const codePattern = isKts ? /versionCode\\s*=\\s*\\d+/ : /versionCode\\s+\\d+/;
const namePattern = isKts ? /versionName\\s*=\\s*["'][^"']+["']/ : /versionName\\s+["'][^"']+["']/;
if (!codePattern.test(source) || !namePattern.test(source)) {
  throw new Error(`Could not locate versionCode/versionName in ${file}`);
}
source = source.replace(codePattern, isKts ? 'versionCode = 10' : 'versionCode 10');
source = source.replace(namePattern, isKts ? 'versionName = "1.0.8"' : 'versionName "1.0.8"');
fs.writeFileSync(file, source);
console.log(`Android version set to 1.0.8 (versionCode 10) in ${file}.`);
