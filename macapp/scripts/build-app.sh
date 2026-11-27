#!/usr/bin/env bash
#
# Build AppStoreManager.app — the native shell around the web UI + backend.
#
# Pipeline: vite build (UI) -> bun compile (server) -> swift build (shell) ->
# assemble .app -> codesign. Run from anywhere; paths are resolved absolutely.
#
#   ./macapp/scripts/build-app.sh
#
# Signing: set SIGN_IDENTITY to a "Developer ID Application: … (TEAMID)" identity
# to produce a notarizable build. Without it the app is ad-hoc signed — fine for
# running on THIS Mac, but Gatekeeper will warn on other machines. After a signed
# build, run scripts/notarize.sh to notarize + staple + make the .dmg.
set -euo pipefail

MACAPP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
REPO_DIR="$(cd "$MACAPP_DIR/.." && pwd)"
BUILD_DIR="$MACAPP_DIR/.build"
APP="$BUILD_DIR/AppStoreManager.app"
ARCH="$(uname -m)"  # arm64 or x86_64

echo "▸ repo:   $REPO_DIR"
echo "▸ arch:   $ARCH"

# ── 1. Build the web UI ──────────────────────────────────────────────────────
echo "▸ building UI (vite)…"
( cd "$REPO_DIR" && bun install && bun run build )
[ -f "$REPO_DIR/dist/index.html" ] || { echo "✗ dist/index.html missing after build"; exit 1; }

# ── 2. Compile the backend to a single binary ────────────────────────────────
echo "▸ compiling server (bun --compile)…"
mkdir -p "$BUILD_DIR"
( cd "$REPO_DIR" && bun build --compile "./server.ts" --outfile "$BUILD_DIR/asm-server" )

# ── 3. Build the Swift shell ─────────────────────────────────────────────────
echo "▸ building Swift shell…"
( cd "$MACAPP_DIR" && swift build -c release )
SHELL_BIN="$MACAPP_DIR/.build/release/AppStoreManagerApp"
[ -x "$SHELL_BIN" ] || { echo "✗ swift build produced no executable"; exit 1; }

# ── 4. Assemble the .app bundle ──────────────────────────────────────────────
echo "▸ assembling $APP…"
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"

cp "$SHELL_BIN"            "$APP/Contents/MacOS/AppStoreManagerApp"
cp "$BUILD_DIR/asm-server" "$APP/Contents/Resources/asm-server"
cp -R "$REPO_DIR/dist"     "$APP/Contents/Resources/dist"
cp "$MACAPP_DIR/Resources/Info.plist" "$APP/Contents/Info.plist"
[ -f "$MACAPP_DIR/Resources/AppIcon.icns" ] && \
  cp "$MACAPP_DIR/Resources/AppIcon.icns" "$APP/Contents/Resources/AppIcon.icns" && \
  /usr/libexec/PlistBuddy -c "Add :CFBundleIconFile string AppIcon" "$APP/Contents/Info.plist" 2>/dev/null || true

# Stamp the version from package.json so the app and web stay in lock-step.
VERSION="$(sed -n 's/.*"version"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' "$REPO_DIR/package.json" | head -1)"
if [ -n "$VERSION" ]; then
  /usr/libexec/PlistBuddy -c "Set :CFBundleShortVersionString $VERSION" "$APP/Contents/Info.plist"
  echo "▸ version: $VERSION"
fi

# ── 5. Codesign ──────────────────────────────────────────────────────────────
ENTITLEMENTS="$MACAPP_DIR/AppStoreManager.entitlements"
if [ -n "${SIGN_IDENTITY:-}" ]; then
  echo "▸ signing with: $SIGN_IDENTITY"
  # Sign the nested server binary first, then the app bundle (not --deep).
  codesign --force --options runtime --timestamp \
    --entitlements "$ENTITLEMENTS" --sign "$SIGN_IDENTITY" \
    "$APP/Contents/Resources/asm-server"
  codesign --force --options runtime --timestamp \
    --entitlements "$ENTITLEMENTS" --sign "$SIGN_IDENTITY" \
    "$APP"
  codesign --verify --deep --strict --verbose=2 "$APP"
  echo "✓ signed. Next: SIGN_IDENTITY stays set, run scripts/notarize.sh"
else
  echo "▸ no SIGN_IDENTITY — ad-hoc signing (local use only, not notarizable)"
  codesign --force --sign - "$APP/Contents/Resources/asm-server"
  codesign --force --sign - "$APP"
fi

echo "✓ built: $APP"
echo "  open it with:  open \"$APP\""
