Pardais Party Android CI patch
Version: 1.0.8
Version code: 10
Package ID: com.pardaisparty.app

Extract these two files into the ROOT of the existing GitHub repository, preserving folders:
- .github/workflows/android-build.yml
- scripts/set-android-version.mjs

Then commit/push both files. GitHub Actions will appear under the repository's Actions tab.
This patch does not contain or replace your app source. The workflow checks that required app files
exist and are non-empty; it will stop if the repository has missing/empty src/App.tsx or vite.config.ts.
Release APK/AAB additionally require the signing secrets described in your workflow.
