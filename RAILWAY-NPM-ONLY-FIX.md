# Railway build fix: force npm, disable Bun detection

The failed Railway build log shows:
`RUN bun i --no-save` followed by `/bin/bash: line 1: bun: command not found`.

This release adds `nixpacks.toml` with `providers = ["node"]` and explicit npm install/build/start commands. This prevents Nixpacks from selecting a Bun install phase even if a stale `bun.lock` remains elsewhere in the connected repository/root directory.

It also pins `packageManager` to npm 10.9.2 and keeps `railway.json` build/start commands on npm.

IMPORTANT:
- Commit/push `nixpacks.toml`, `railway.json`, and `package.json` to the exact branch and root directory used by the Railway service.
- If the GitHub repo still contains a stale `bun.lock` at the service root, delete it from GitHub and commit that deletion too.
- In Railway, verify the service Root Directory is the folder containing this `package.json` and `nixpacks.toml`.
- This fixes the build-tool selection error shown in the screenshot. It does not by itself prove the application build or runtime health succeeds; check the next deployment logs.
