import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const gradleGroovy = path.join(root, 'android/app/build.gradle');
const gradleKts = path.join(root, 'android/app/build.gradle.kts');
const manifest = path.join(root, 'android/app/src/main/AndroidManifest.xml');
const versionName = '1.0.6';
const versionCode = 8;

if (!fs.existsSync(path.join(root, 'android'))) {
  console.error('Android project missing. Run: npx cap add android');
  process.exit(1);
}

let gradlePath = fs.existsSync(gradleGroovy) ? gradleGroovy : (fs.existsSync(gradleKts) ? gradleKts : null);
if (!gradlePath) throw new Error('Could not find android/app/build.gradle or build.gradle.kts');
let gradle = fs.readFileSync(gradlePath, 'utf8');
if (gradlePath.endsWith('.kts')) {
  gradle = gradle.replace(/versionCode\s*=\s*\d+/, `versionCode = ${versionCode}`);
  gradle = gradle.replace(/versionName\s*=\s*"[^"]*"/, `versionName = "${versionName}"`);
} else {
  gradle = gradle.replace(/versionCode\s+\d+/, `versionCode ${versionCode}`);
  gradle = gradle.replace(/versionName\s+"[^"]*"/, `versionName "${versionName}"`);
}
if (!/versionCode\s*(?:=\s*)?8\b/.test(gradle) || !/versionName\s*(?:=\s*)?"1\.0\.6"/.test(gradle)) {
  throw new Error('Version fields were not found in Gradle file; update manually before release.');
}
fs.writeFileSync(gradlePath, gradle);

if (fs.existsSync(manifest)) {
  let xml = fs.readFileSync(manifest, 'utf8');
  const permissions = [
    'android.permission.INTERNET',
    'android.permission.CAMERA',
    'android.permission.RECORD_AUDIO',
    'android.permission.MODIFY_AUDIO_SETTINGS',
  ];
  const missing = permissions.filter(p => !xml.includes(`android:name="${p}"`));
  if (missing.length) {
    const tags = missing.map(p => `    <uses-permission android:name="${p}" />`).join('\n') + '\n';
    xml = xml.replace(/<manifest\b[^>]*>\s*/, match => match + tags);
    fs.writeFileSync(manifest, xml);
  }
}
console.log(`Android release metadata set: ${versionName} (versionCode ${versionCode})`);
