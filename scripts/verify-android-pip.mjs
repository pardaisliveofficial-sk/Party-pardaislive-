import fs from 'node:fs';
import path from 'node:path';

const manifestPath = path.resolve('android/app/src/main/AndroidManifest.xml');
const mainActivityRoot = path.resolve('android/app/src/main/java');
const gradleSettings = path.resolve('android/settings.gradle');
const manifest = fs.readFileSync(manifestPath, 'utf8');

if (!manifest.includes('android:supportsPictureInPicture="true"')) {
  throw new Error('AndroidManifest is missing supportsPictureInPicture=true.');
}
if (!fs.existsSync(gradleSettings)) {
  throw new Error('android/settings.gradle is missing after Capacitor sync.');
}

const javaFiles = [];
function walk(dir) {
  for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, item.name);
    if (item.isDirectory()) walk(full);
    else if (item.name === 'MainActivity.java') javaFiles.push(full);
  }
}
walk(mainActivityRoot);
if (!javaFiles.length) throw new Error('MainActivity.java not found.');
const activity = fs.readFileSync(javaFiles[0], 'utf8');
if (!activity.includes('PardaisPipPlugin.isPipEnabled()')) {
  throw new Error('MainActivity automatic PiP callback is not installed.');
}
const settings = fs.readFileSync(gradleSettings, 'utf8');
const appGradleCandidates = [
  path.resolve('android/app/capacitor.build.gradle'),
  path.resolve('android/app/build.gradle'),
  path.resolve('android/app/build.gradle.kts'),
].filter((file) => fs.existsSync(file));
const appGradleText = appGradleCandidates.map((file) => fs.readFileSync(file, 'utf8')).join('\\n');
const pipPluginRegistered =
  settings.includes('capacitor-pip') ||
  settings.includes('@pardaisparty/capacitor-pip') ||
  appGradleText.includes('capacitor-pip') ||
  appGradleText.includes('@pardaisparty/capacitor-pip');
if (!pipPluginRegistered) {
  throw new Error(
    'Local @pardaisparty/capacitor-pip dependency was not registered by Capacitor. ' +
    'Confirm npm installed the file dependency and rerun npx cap sync android.'
  );
}
console.log('Verified Android PiP manifest, MainActivity callback, and native plugin registration.');
