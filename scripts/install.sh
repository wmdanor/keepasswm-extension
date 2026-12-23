#!/usr/bin/env bash
# One command to install or update the extension from a clone of the repository.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
INSTALL_ARGS=()
PULL=1

while [[ $# -gt 0 ]]; do
  case "$1" in
    --proxy)
      INSTALL_ARGS=(--proxy "${2:?--proxy needs a path}")
      shift 2
      ;;
    --no-pull)
      PULL=0
      shift
      ;;
    -h|--help)
      echo "Usage: $0 [--proxy /path/to/keepassxc-proxy] [--no-pull]"
      echo ""
      echo "Pulls the current branch, builds the extension, connects it to"
      echo "KeePassWM and installs it in Firefox. Chromium-based browsers have to load it"
      echo "by hand once. Run it again to update."
      echo ""
      echo "  --proxy PATH   Use this keepassxc-proxy or KeePassWM AppImage"
      echo "  --no-pull      Build the code as it is"
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      exit 1
      ;;
  esac
done

cd "$REPO_ROOT"

for tool in npm zip; do
  if ! command -v "$tool" >/dev/null; then
    echo "Error: '$tool' is needed but not installed." >&2
    exit 1
  fi
done

if [[ "$PULL" -eq 1 ]]; then
  echo "==> Getting the latest version..."
  if ! git pull --ff-only; then
    echo "Error: could not update this clone, so nothing was installed." >&2
    echo "  If this branch was already merged, run: git -C '$REPO_ROOT' switch main" >&2
    echo "  To install the code as it is, add --no-pull." >&2
    exit 1
  fi
  # The pull may have changed this script, so continue with the new one
  exec "$SCRIPT_DIR/install.sh" --no-pull ${INSTALL_ARGS[@]+"${INSTALL_ARGS[@]}"}
fi

echo "==> Building the extension..."
npm ci --ignore-scripts --no-audit --no-fund
npm run package

echo "==> Connecting Chromium-based browsers..."
CHROMIUM_ARGS=(--keep)
[[ ${#INSTALL_ARGS[@]} -eq 0 ]] || CHROMIUM_ARGS=("${INSTALL_ARGS[@]}")
"$SCRIPT_DIR/install-native-host.sh" --browser chromium "${CHROMIUM_ARGS[@]}" \
  || echo "Chromium-based browsers are not connected to KeePassWM." >&2
echo ""
echo "To use the extension in Chrome, Chromium, Brave, Edge or Vivaldi:"
echo "  • First time: open chrome://extensions, turn on Developer mode -> Load unpacked -> $REPO_ROOT/dist/chromium"
echo "  • After an update: open chrome://extensions and press the reload button of KeePassWM"
echo ""

if "$SCRIPT_DIR/install-unsigned.sh" --check 2>/dev/null; then
  echo "==> Installing in Firefox..."
  exec "$SCRIPT_DIR/install-unsigned.sh" --xpi "$REPO_ROOT/keepasswm-firefox.xpi" ${INSTALL_ARGS[@]+"${INSTALL_ARGS[@]}"}
fi

echo "==> Registering Firefox native messaging host..."
"$SCRIPT_DIR/install-native-host.sh" --browser firefox ${INSTALL_ARGS[@]+"${INSTALL_ARGS[@]}"}

echo ""
echo "The extension is built, but this Firefox cannot keep an unsigned one by itself:"
"$SCRIPT_DIR/install-unsigned.sh" --check || true
echo ""
echo "Install it by hand:"
echo "  • Temporary (any Firefox): about:debugging#/runtime/this-firefox -> Load Temporary Add-on -> $REPO_ROOT/dist/firefox/manifest.json"
echo "  • Persistent (Firefox Dev Edition / Nightly / LibreWolf / Waterfox):"
echo "      1. Set xpinstall.signatures.required = false in about:config"
echo "      2. Open about:addons -> gear icon -> Install Add-on From File... -> $REPO_ROOT/keepasswm-firefox.xpi"
