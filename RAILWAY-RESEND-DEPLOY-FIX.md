# Pardais Party Railway + Resend deployment fix

## Build fix
- Removed the incompatible `bun.lock` (the Railway build log showed Bun 1.3.0 rejecting its lockfile format, then failing dependency resolution).
- Pinned the repository package manager to npm 10.9.2 in `package.json`.
- Added `.npmrc` with `legacy-peer-deps=true`, `audit=false`, and `fund=false`.
- `railway.json` already runs `npm install --no-audit --no-fund --legacy-peer-deps && npm run build`.

Railway should now select npm for dependency installation instead of Bun.

## Resend sender configuration
The supplied Resend domain is `pardaisparty.soulverseapps.com`. Set this Railway variable exactly:

`RESEND_FROM_EMAIL=Pardais Party <noreply@pardaisparty.soulverseapps.com>`

Keep `RESEND_API_KEY` set to the API key from the same Resend account where this exact domain is Verified. If the Railway variable currently uses `noreply@mail.pardaisparty.soulverseapps.com`, replace it with the sender above: the supplied verified domain is the parent domain, not the `mail.` subdomain.

After changing variables, redeploy the Railway backend. No APK rebuild is needed for this server-side email sender change.

## Release version
- App version: 1.0.8
- Android versionCode: 10

## Validation note
The archive was source-inspected and configuration-aligned. A live Railway build, npm registry install, Resend delivery, and Play Store sign-in were not run from this local archive. After deployment, test OTP delivery to an address other than the Resend account owner's address.
