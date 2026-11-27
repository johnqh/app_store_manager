# macapp — native macOS shell

Packages App Store Manager as a double-clickable `AppStoreManager.app` so an iOS
developer can run it with **no terminal, no Bun, no git** — download, drag to
Applications, open.

## What it is

A thin Swift/WKWebView wrapper. On launch it:

1. starts the bundled backend (`asm-server`, a `bun build --compile` binary of
   `../server.ts`) on a free `localhost` port,
2. waits for it to come up, and
3. shows the existing web UI in a native window.

All the real work (reading project folders, spawning `app_store/scripts/*.sh`)
still runs **locally on this Mac** — the app just bundles the UI + backend into
one launchable unit. Nothing is hosted remotely.

```
AppStoreManager.app
└── Contents
    ├── MacOS/AppStoreManagerApp     ← Swift shell (this package)
    ├── Resources/asm-server         ← compiled ../server.ts (no Bun needed)
    ├── Resources/dist/              ← built web UI (vite)
    └── Info.plist
```

## Build

```bash
# from the repo root
bun run macapp            # == macapp/scripts/build-app.sh
# or directly:
./macapp/scripts/build-app.sh
```

Output: `macapp/.build/AppStoreManager.app`. With no signing identity it is
ad-hoc signed — runs on **this** Mac, but Gatekeeper warns elsewhere.

## Ship it (signed + notarized)

Requires an Apple Developer account (the one you already use for iOS).

```bash
# 1. Signed build with a Developer ID Application identity:
SIGN_IDENTITY="Developer ID Application: Your Name (TEAMID)" bun run macapp

# 2. One-time: store notarytool credentials in the keychain
xcrun notarytool store-credentials "asm-notary" \
  --apple-id "you@example.com" --team-id "TEAMID" --password "APP-SPECIFIC-PW"

# 3. Notarize + staple + produce the .dmg
NOTARY_PROFILE=asm-notary ./macapp/scripts/notarize.sh
```

Result: `macapp/.build/AppStoreManager.dmg`, ready to hand to any Mac.

## Develop (fast loop, no .app assembly)

Point the Swift shell at a dev server binary + UI via env overrides:

```bash
bun build --compile ./server.ts --outfile macapp/.build/asm-server   # backend
bun run build                                                         # UI -> dist/
ASM_SERVER_BIN="$PWD/macapp/.build/asm-server" ASM_DIST_DIR="$PWD/dist" \
  swift run --package-path macapp
```

## Notes / gotchas

- **Not sandboxed, by design** — the backend must read arbitrary project folders
  and spawn their scripts. See `AppStoreManager.entitlements`; it enables the
  Hardened Runtime (required for notarization) plus the JIT exceptions the
  embedded Bun runtime needs.
- **Free port** — the shell binds `127.0.0.1:0` to grab an unused port, so it
  never clashes with a separately-running `bun run start` (4317).
- **Icon** — drop `macapp/Resources/AppIcon.icns` and the build picks it up
  automatically (it's gitignored; add your own).
- **Universal binary** — `build-app.sh` builds for the host arch only. For a
  universal `asm-server`, compile both `--target=bun-darwin-arm64` and
  `bun-darwin-x64` and `lipo` them; for the Swift shell, add
  `--arch arm64 --arch x86_64`. Left as a follow-up.
