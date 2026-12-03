import fs from 'node:fs';
import path from 'node:path';

const packagePath = path.resolve('node_modules/@capacitor-firebase/authentication/package.json');
const pluginAndroidPath = path.resolve('node_modules/@capacitor-firebase/authentication/android');
const generatedFiles = [
  path.resolve('android/capacitor.settings.gradle'),
  path.resolve('android/capacitor.build.gradle'),
  path.resolve('android/app/capacitor.build.gradle'),
  path.resolve('android/settings.gradle'),
  path.resolve('android/app/build.gradle'),
  path.resolve('android/app/build.gradle.kts'),
].filter((file) => fs.existsSync(file));

if (!fs.existsSync(packagePath)) {
  throw new Error('@capacitor-firebase/authentication is not installed. Check package.json and npm install output.');
}
if (!fs.existsSync(pluginAndroidPath)) {
  throw new Error('Firebase Authentication Android native implementation is missing from node_modules.');
}
if (!fs.existsSync(path.resolve('android/app/src/main'))) {
  throw new Error('Android platform project is missing. Run npx cap add android before syncing.');
}

const generatedText = generatedFiles.map((file) => fs.readFileSync(file, 'utf8')).join('\n');
const pluginRegistered =
  generatedText.includes('capacitor-firebase-authentication') ||
  generatedText.includes('@capacitor-firebase/authentication') ||
  generatedText.includes('FirebaseAuthenticationPlugin');

if (!pluginRegistered) {
  throw new Error(
    'Capacitor sync did not register @capacitor-firebase/authentication in the generated Android Gradle project. ' +
    'Refusing to build an APK that would show "plugin is not implemented on android".'
  );
}

const pluginPackage = JSON.parse(fs.readFileSync(packagePath, 'utf8'));
console.log(
  `Verified native Firebase Authentication plugin ${pluginPackage.version} is installed and registered for Android.`
);
