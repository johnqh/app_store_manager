#!/usr/bin/env bash
#
# Notarize AppStoreManager.app and package it as a distributable .dmg.
#
# Prereqgs:
#   - A signed build already produced by build-app.sh (SIGN_IDENTITY was set).
#   - A notarytool keychain profile with your Apple ID + app-specific password:
#       xcrun notarytool store-credentials "asm-notary" \
#         --apple-id "you@example.com" --team-id "TEAMID" --password "app-specific-pw"
#
# Usage:
#   NOTARY_PROFILE=asm-notary ./macapp/scripts/notarize.sh
set -euo pipefail

MACAPP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BUILD_DIR="$MACAPP_DIR/.build"
APP="$BUILD_DIR/AppStoreManager.app"
DMG="$BUILD_DIR/AppStoreManager.dmg"
PROFILE="${NOTARY_PROFILE:?set NOTARY_PROFILE to your notarytool keychain profile}"

[ -d "$APP" ] || { echo "✗ $APP not found — run build-app.sh first"; exit 1; }

# ── 1. Package into a DMG (notarize the container we actually ship) ──────────
echo "▸ building $DMG…"
rm -f "$DMG"
STAGE="$(mktemp -d)"
cp -R "$APP" "$STAGE/"
ln -s /Applications "$STAGE/Applications"   # drag-to-install affordance
hdiutil create -volname "App Store Manager" -srcfolder "$STAGE" -ov -format UDZO "$DMG"
rm -rf "$STAGE"

# ── 2. Submit to Apple and wait ──────────────────────────────────────────────
echo "▸ submitting to notary service…"
xcrun notarytool submit "$DMG" --keychain-profile "$PROFILE" --wait

# ── 3. Staple the ticket so it verifies offline ──────────────────────────────
echo "▸ stapling…"
xcrun stapler staple "$DMG"
xcrun stapler staple "$APP"

echo "✓ notarized + stapled: $DMG"
echo "  verify with:  spctl -a -t open --context context:primary-signature -v \"$DMG\""
