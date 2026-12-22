#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
PROXY_ARGS=()

while [[ $# -gt 0 ]]; do
  case "$1" in
    --proxy)
      PROXY_ARGS=(--proxy "${2:?--proxy needs a path}")
      shift 2
      ;;
    -h|--help)
      echo "Usage: $0 [--proxy /path/to/keepassxc-proxy]"
      echo ""
      echo "Builds the Firefox extension, packages keepassxc-modern-firefox.xpi,"
      echo "and registers the Firefox native messaging host for KeePassXC."
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      exit 1
      ;;
  esac
done

cd "$REPO_ROOT"

echo "==> Installing dependencies..."
if [[ -f package-lock.json ]]; then
  npm ci --ignore-scripts
else
  npm install
fi

echo "==> Building & packaging Firefox extension..."
npm run package

echo "==> Registering Firefox native messaging host..."
"$SCRIPT_DIR/install-native-host.sh" ${PROXY_ARGS[@]+"${PROXY_ARGS[@]}"}

echo ""
echo "Build & native host registration complete!"
echo "  Unpacked manifest: $REPO_ROOT/dist/manifest.json"
echo "  Packaged XPI:      $REPO_ROOT/keepassxc-modern-firefox.xpi"
echo ""
echo "Next step — install in Firefox:"
echo "  • Temporary (any Firefox): about:debugging#/runtime/this-firefox -> Load Temporary Add-on -> dist/manifest.json"
echo "  • Persistent (Firefox Dev Edition / Nightly / LibreWolf / Waterfox):"
echo "      1. Set xpinstall.signatures.required = false in about:config"
echo "      2. Open about:addons -> gear icon -> Install Add-on From File... -> keepassxc-modern-firefox.xpi"
