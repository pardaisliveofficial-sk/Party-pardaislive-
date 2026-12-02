import fs from 'node:fs';
import path from 'node:path';

const APP_VERSION = '1.0.8';
const VERSION_CODE = 10;
const MIN_SDK = 24;
const COMPILE_SDK = 36;
const TARGET_SDK = 36;

const manifestPath = path.resolve('android/app/src/main/AndroidManifest.xml');
const groovyPath = path.resolve('android/app/build.gradle');
const ktsPath = path.resolve('android/app/build.gradle.kts');
const variablesPath = path.resolve('android/variables.gradle');

if (!fs.existsSync(manifestPath)) {
  throw new Error('Android manifest missing. Run npx cap add android and npx cap sync android first.');
}

let manifest = fs.readFileSync(manifestPath, 'utf8');
for (const permission of [
  'android.permission.INTERNET',
  'android.permission.CAMERA',
  'android.permission.RECORD_AUDIO',
  'android.permission.MODIFY_AUDIO_SETTINGS',
  'android.permission.BLUETOOTH_CONNECT',
]) {
  if (!manifest.includes(`android:name="${permission}"`)) {
    manifest = manifest.replace(/<manifest\b[^>]*>/, match => `${match}\n    <uses-permission android:name="${permission}" />`);
  }
}
fs.writeFileSync(manifestPath, manifest);

const gradlePath = fs.existsSync(groovyPath) ? groovyPath : ktsPath;
if (!fs.existsSync(gradlePath)) {
  throw new Error('Android app Gradle file missing after Capacitor sync.');
}
let appGradle = fs.readFileSync(gradlePath, 'utf8');

if (gradlePath.endsWith('.kts')) {
  appGradle = appGradle
    .replace(/versionCode\s*=\s*\d+/, `versionCode = ${VERSION_CODE}`)
    .replace(/versionName\s*=\s*["'][^"']*["']/, `versionName = "${APP_VERSION}"`)
    .replace(/minSdk\s*=\s*\d+/, `minSdk = ${MIN_SDK}`)
    .replace(/compileSdk\s*=\s*\d+/, `compileSdk = ${COMPILE_SDK}`);
} else {
  appGradle = appGradle
    .replace(/versionCode\s+\d+/, `versionCode ${VERSION_CODE}`)
    .replace(/versionName\s+["'][^"']*["']/, `versionName '${APP_VERSION}'`)
    .replace(/minSdkVersion\s+\d+/, `minSdkVersion ${MIN_SDK}`);
}

if (!new RegExp(`versionCode\\s*(?:=)?\\s*${VERSION_CODE}\\b`).test(appGradle) ||
    !new RegExp(`versionName\\s*(?:=)?\\s*["']${APP_VERSION}["']`).test(appGradle)) {
  throw new Error(`Could not set Android version ${APP_VERSION} / code ${VERSION_CODE}.`);
}
fs.writeFileSync(gradlePath, appGradle);

// Capacitor's generated Android project keeps SDK levels in variables.gradle.
// Set compile + target SDK 36 there so the app module and Capacitor plugins use one consistent SDK.
if (!fs.existsSync(variablesPath)) {
  throw new Error('android/variables.gradle is missing after Capacitor sync; cannot safely enforce SDK 36.');
}
let variables = fs.readFileSync(variablesPath, 'utf8');
function setGradleExtValue(source, key, value) {
  const patterns = [
    new RegExp(`(${key}\\s*=\\s*)\\d+`),
    new RegExp(`(${key}\\s+)\\d+`),
  ];
  for (const pattern of patterns) {
    if (pattern.test(source)) return source.replace(pattern, `$1${value}`);
  }
  if (!/ext\s*\{/.test(source)) throw new Error(`Could not find Gradle ext block to add ${key}.`);
  return source.replace(/ext\s*\{/, match => `${match}\n    ${key} = ${value}`);
}
variables = setGradleExtValue(variables, 'minSdkVersion', MIN_SDK);
variables = setGradleExtValue(variables, 'compileSdkVersion', COMPILE_SDK);
variables = setGradleExtValue(variables, 'targetSdkVersion', TARGET_SDK);

// Capawesome Firebase Authentication Google Sign-In requires Credential Manager.
if (!variables.includes('rgcfaIncludeGoogle')) {
  variables = variables.replace(/ext\s*\{/, "ext {\n    rgcfaIncludeGoogle = true\n    androidxCredentialsVersion = '1.3.0'");
} else if (!variables.includes('androidxCredentialsVersion')) {
  variables = variables.replace(/rgcfaIncludeGoogle\s*=\s*true/, "rgcfaIncludeGoogle = true\n    androidxCredentialsVersion = '1.3.0'");
}
fs.writeFileSync(variablesPath, variables);

for (const [key, expected] of [
  ['minSdkVersion', MIN_SDK],
  ['compileSdkVersion', COMPILE_SDK],
  ['targetSdkVersion', TARGET_SDK],
]) {
  const match = variables.match(new RegExp(`${key}\\s*(?:=)?\\s*(\\d+)`));
  if (!match || Number(match[1]) !== expected) {
    throw new Error(`${key} was not set to ${expected} in android/variables.gradle.`);
  }
}
console.log(`Android prepared: ${APP_VERSION} (code ${VERSION_CODE}), minSdk ${MIN_SDK}, compileSdk ${COMPILE_SDK}, targetSdk ${TARGET_SDK}.`);
