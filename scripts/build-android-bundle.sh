#!/usr/bin/env bash
set -euo pipefail

export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR/.."

TMP_KEYSTORE=""
cleanup() {
  unset BW_PASS BW_SESSION ITEM_JSON
  if [ -n "$TMP_KEYSTORE" ] && [ -f "$TMP_KEYSTORE" ]; then
    rm -fP "$TMP_KEYSTORE" 2>/dev/null || rm -f "$TMP_KEYSTORE"
  fi
  if command -v bw >/dev/null 2>&1; then
    bw lock </dev/null >/dev/null 2>&1 || true
  fi
}
trap cleanup EXIT

# Zero Telemetry / Privacy: strictly disable all metrics, analytics, and phone-home heartbeats
export EXPO_NO_TELEMETRY=1
export EXPO_OFFLINE=1
export DO_NOT_TRACK=1

echo "=== Building Guanaco Android App Bundle (.aab) Locally ==="

# Auto-detect Android SDK if not set
if [ -z "${ANDROID_HOME:-}" ] || [ ! -d "${ANDROID_HOME:-}" ]; then
  if [ -d "/opt/homebrew/share/android-commandlinetools" ]; then
    export ANDROID_HOME="/opt/homebrew/share/android-commandlinetools"
  elif [ -d "$HOME/Library/Android/sdk" ]; then
    export ANDROID_HOME="$HOME/Library/Android/sdk"
  else
    echo "❌ Error: Android SDK not found."
    echo "Install via Homebrew: brew install --cask android-commandlinetools"
    exit 1
  fi
fi

echo "Using Android SDK: $ANDROID_HOME"

if [ "${SKIP_PREBUILD_TESTS:-0}" != "1" ]; then
  echo "Running pre-release typecheck and multi-timezone test gate (UTC, America/Los_Angeles, Asia/Tokyo)..."
  npm run typecheck
  TZ=UTC npx jest --runInBand --silent
  TZ=America/Los_Angeles npx jest --runInBand --silent
  TZ=Asia/Tokyo npx jest --runInBand --silent
fi

# Verify tracked native android project exists
if [ ! -d "android" ] || [ ! -f "android/app/build.gradle" ]; then
  echo "❌ Error: Tracked android/ directory or android/app/build.gradle is missing."
  exit 1
fi

# Materialize release keystore ephemerally from Vaultwarden (authenticated via agent-vault.keychain-db)
KEYCHAIN_PATH="$HOME/Library/Keychains/agent-vault.keychain-db"
VAULT_ITEM_NAME="Guanaco Android Release Keystore Binary"

if [ -z "${GUANACO_KEYSTORE_FILE:-}" ] && [ "$(uname -s)" = "Darwin" ] && [ -f "$KEYCHAIN_PATH" ] && command -v bw >/dev/null 2>&1; then
  IS_UNLOCKED="$(swift -e '
    import Foundation; import Security
    var kc: SecKeychain?
    let p = ("~/Library/Keychains/agent-vault.keychain-db" as NSString).expandingTildeInPath
    if SecKeychainOpen(p, &kc) == errSecSuccess, let kc = kc {
      var s: SecKeychainStatus = 0
      if SecKeychainGetStatus(kc, &s) == errSecSuccess && (s & SecKeychainStatus(kSecUnlockStateStatus)) != 0 { print("true") }
    }
  ' 2>/dev/null || true)"
  if [ "$IS_UNLOCKED" = "true" ]; then
    umask 077
    TMP_KEYSTORE="$(mktemp "${TMPDIR:-/tmp}/guanaco-ks.XXXXXX")"
    export BW_PASS="$(security find-generic-password -s bw_master_password -a dev@geodar.com -w "$KEYCHAIN_PATH")"
    export BW_SESSION="$(bw unlock --passwordenv BW_PASS --raw </dev/null)"
    unset BW_PASS
    ITEM_JSON="$(bw get item "$VAULT_ITEM_NAME" --session "$BW_SESSION" </dev/null)"
    bw lock </dev/null >/dev/null 2>&1 || true
    unset BW_SESSION
    ITEM_JSON="$ITEM_JSON" python3 -c 'import base64,json,os,sys; d=json.loads(os.environ["ITEM_JSON"]); b64=next(f["value"] for f in d.get("fields",[]) if f["name"]=="GUANACO_KEYSTORE_BASE64"); open(sys.argv[1],"wb").write(base64.b64decode(b64))' "$TMP_KEYSTORE"
    export GUANACO_KEYSTORE_FILE="$TMP_KEYSTORE"
    if [ -z "${GUANACO_KEYSTORE_PASSWORD:-}" ]; then
      export GUANACO_KEYSTORE_PASSWORD="$(ITEM_JSON="$ITEM_JSON" python3 -c 'import json,os; d=json.loads(os.environ["ITEM_JSON"]); print(next((f["value"] for f in d.get("fields",[]) if f["name"]=="GUANACO_KEYSTORE_PASSWORD"), ""))')"
    fi
    if [ -z "${GUANACO_KEY_ALIAS:-}" ]; then
      export GUANACO_KEY_ALIAS="$(ITEM_JSON="$ITEM_JSON" python3 -c 'import json,os; d=json.loads(os.environ["ITEM_JSON"]); print(next((f["value"] for f in d.get("fields",[]) if f["name"]=="GUANACO_KEY_ALIAS"), "guanaco"))')"
    fi
    export GUANACO_KEY_PASSWORD="${GUANACO_KEY_PASSWORD:-${GUANACO_KEYSTORE_PASSWORD:-}}"
    unset ITEM_JSON
  fi
fi

# Sync and validate version and versionCode from app.json to android/app/build.gradle
node -e '
const fs = require("fs");
const appJson = JSON.parse(fs.readFileSync("app.json", "utf8"));
const version = appJson?.expo?.version;
const versionCode = appJson?.expo?.android?.versionCode;

if (typeof version !== "string" || !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)) {
  console.error("❌ Invalid expo.version in app.json:", version);
  process.exit(1);
}
if (!Number.isInteger(versionCode) || versionCode < 1) {
  console.error("❌ Invalid expo.android.versionCode in app.json:", versionCode);
  process.exit(1);
}

const gradlePath = "android/app/build.gradle";
const original = fs.readFileSync(gradlePath, "utf8");
if (!/versionCode \d+/.test(original) || !/versionName "[^"]+"/.test(original)) {
  console.error("❌ Could not find versionCode/versionName in android/app/build.gradle");
  process.exit(1);
}

const updated = original
  .replace(/versionCode \d+/, `versionCode ${versionCode}`)
  .replace(/versionName "[^"]+"/, `versionName "${version}"`);

if (updated !== original) {
  fs.writeFileSync(gradlePath, updated);
  console.log(`Synced build.gradle to version ${version} (${versionCode})`);
} else {
  console.log(`Verified build.gradle matches version ${version} (${versionCode})`);
}
'

echo "Building release bundle (.aab)..."
(
  cd android
  ./gradlew bundleRelease
)

cp android/app/build/outputs/bundle/release/app-release.aab guanaco-release.aab

GIT_REV=$(git rev-parse --short HEAD 2>/dev/null || echo "unknown")
GIT_TAG=$(git describe --tags --exact-match 2>/dev/null || git describe --tags --always 2>/dev/null || echo "untagged")
GIT_DIRTY=$(git status --porcelain 2>/dev/null || true)

echo ""
echo "=== Build Complete! ==="
echo "Artifact:       guanaco-release.aab"
echo "Git Checkpoint: ${GIT_REV} (${GIT_TAG})"
if [ -n "$GIT_DIRTY" ]; then
  echo "⚠️  Note: Working tree has uncommitted changes. Make sure to commit and tag your release!"
fi
