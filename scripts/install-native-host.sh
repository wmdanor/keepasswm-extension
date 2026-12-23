#!/usr/bin/env bash
set -euo pipefail

HOST_NAME="io.github.wmdanor.keepasswm"
EXT_ID="keepasswm@wmdanor.dev"
CHROMIUM_EXT_ID="mmcienfgemainnfncakgjkfbjjnihbnh"
BROWSER="all"
KEEP=0
EXTENSION=0
# Same as update_url in the extension's manifest
UPDATE_URL="https://github.com/wmdanor/keepasswm-extension/releases/latest/download/updates.xml"
PROXY_PATH=""
UNINSTALL=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    --proxy)
      PROXY_PATH="${2:?--proxy needs a path}"
      shift 2
      ;;
    --browser)
      BROWSER="${2:?--browser needs firefox, chromium or all}"
      shift 2
      ;;
    --keep)
      KEEP=1
      shift
      ;;
    --extension)
      EXTENSION=1
      shift
      ;;
    --uninstall)
      UNINSTALL=1
      shift
      ;;
    -h|--help)
      echo "Usage: $0 [options]"
      echo ""
      echo "Lets the KeePassWM extension connect to the desktop app."
      echo ""
      echo "  --proxy PATH     Use this keepassxc-proxy or KeePassWM AppImage"
      echo "  --browser NAME   firefox, chromium (Chrome, Chromium, Brave, Edge and Vivaldi,"
      echo "                   if they have been started before) or all (default)"
      echo "  --keep           Leave connections alone whose program still exists"
      echo "  --extension      Also install the extension in Chromium-based browsers on Linux."
      echo "                   The browser downloads it from GitHub and keeps it up to date"
      echo "  --uninstall      Remove the connection, and the extension that --extension installed"
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      exit 1
      ;;
  esac
done

case "$BROWSER" in
  firefox | chromium | all) ;;
  *)
    echo "Error: --browser must be firefox, chromium or all." >&2
    exit 1
    ;;
esac

if [[ "$(uname -s)" == "Darwin" ]]; then
  FIREFOX_DIR="$HOME/Library/Application Support/Mozilla/NativeMessagingHosts"
  CHROMIUM_BASE="$HOME/Library/Application Support"
  CHROMIUM_PROFILES=("Google/Chrome" "Chromium" "BraveSoftware/Brave-Browser" "Microsoft Edge" "Vivaldi")
else
  FIREFOX_DIR="$HOME/.mozilla/native-messaging-hosts"
  CHROMIUM_BASE="${XDG_CONFIG_HOME:-$HOME/.config}"
  CHROMIUM_PROFILES=("google-chrome" "chromium" "BraveSoftware/Brave-Browser" "BraveSoftware/Brave-Origin" "microsoft-edge" "vivaldi")
fi

FIREFOX_FILES=()
CHROMIUM_FILES=()
if [[ "$BROWSER" != "chromium" ]]; then
  FIREFOX_FILES=("$FIREFOX_DIR/$HOST_NAME.json")
fi
if [[ "$BROWSER" != "firefox" ]]; then
  for profile in "${CHROMIUM_PROFILES[@]}"; do
    if [[ -d "$CHROMIUM_BASE/$profile" ]]; then
      CHROMIUM_FILES+=("$CHROMIUM_BASE/$profile/NativeMessagingHosts/$HOST_NAME.json")
    fi
  done
fi

# Browsers look here for extensions to install. Removing the file removes the extension.
EXTENSION_FILES=()
for file in ${CHROMIUM_FILES[@]+"${CHROMIUM_FILES[@]}"}; do
  EXTENSION_FILES+=("${file%/NativeMessagingHosts/*}/External Extensions/$CHROMIUM_EXT_ID.json")
done

if [[ "$UNINSTALL" -eq 1 ]]; then
  for file in ${EXTENSION_FILES[@]+"${EXTENSION_FILES[@]}"} ${FIREFOX_FILES[@]+"${FIREFOX_FILES[@]}"} ${CHROMIUM_FILES[@]+"${CHROMIUM_FILES[@]}"}; do
    rm -f -- "$file"
    echo "Removed $file"
  done
  exit 0
fi

if [[ "$BROWSER" == "chromium" && ${#CHROMIUM_FILES[@]} -eq 0 ]]; then
  echo "No Chromium-based browser found in $CHROMIUM_BASE."
  exit 0
fi

if [[ "$EXTENSION" -eq 1 ]]; then
  if [[ "$(uname -s)" != "Linux" ]]; then
    echo "Error: --extension only works on Linux. Other systems block extensions from outside the stores." >&2
    exit 1
  fi
  for file in ${EXTENSION_FILES[@]+"${EXTENSION_FILES[@]}"}; do
    # On Linux, Google's own build only reads this folder from system directories
    if [[ "$file" == "$CHROMIUM_BASE/google-chrome/"* ]]; then
      echo "Google Chrome cannot install the extension this way. Drag keepasswm-chromium-*.crx from the release onto"
      echo "chrome://extensions with Developer mode turned on. It updates itself after that."
      continue
    fi
    mkdir -p "$(dirname "$file")"
    printf '{\n  "external_update_url": "%s"\n}\n' "$UPDATE_URL" > "$file"
    echo "The extension will be installed when this browser starts: ${file%/External Extensions/*}"
  done
  echo "If you loaded an unpacked copy of the extension before, remove it first. It takes the place of this one."
fi

# True if --keep was given and the file already points to a program that exists
keeps_connection() {
  local program
  [[ "$KEEP" -eq 1 && -f "$1" ]] || return 1
  program="$(python3 -I -c 'import json, sys; print(json.load(open(sys.argv[1]))["path"])' "$1" 2>/dev/null)" || return 1
  [[ -x "$program" ]] || return 1
  echo "Keeping the current connection to KeePassWM: $program"
  echo "  Manifest: $1"
}

PENDING=()
for file in ${FIREFOX_FILES[@]+"${FIREFOX_FILES[@]}"} ${CHROMIUM_FILES[@]+"${CHROMIUM_FILES[@]}"}; do
  keeps_connection "$file" || PENDING+=("$file")
done
[[ ${#PENDING[@]} -gt 0 ]] || exit 0

# The newest KeePassWM AppImage in the usual folders. The AppImage also acts as the proxy.
newest_appimage() {
  local file newest=""
  shopt -s nullglob nocaseglob
  for file in "$HOME"/{Programs/AppImages,Programs,Applications,AppImages,Downloads}/keepasswm*.appimage; do
    if [[ -x "$file" && ( -z "$newest" || "$file" -nt "$newest" ) ]]; then
      newest="$file"
    fi
  done
  shopt -u nullglob nocaseglob
  printf '%s' "$newest"
}

if [[ -z "$PROXY_PATH" ]]; then
  for candidate in \
    "$HOME/.local/opt/keepasswm/bin/keepassxc-proxy" \
    "$(newest_appimage)" \
    "$HOME/.local/opt/keepassxc-modern/bin/keepassxc-proxy" \
    "$(command -v keepassxc-proxy 2>/dev/null || true)" \
    "/usr/bin/keepassxc-proxy" \
    "/usr/local/bin/keepassxc-proxy" \
    "$HOME/.local/bin/keepassxc-proxy" \
    "/Applications/KeePassXC.app/Contents/MacOS/keepassxc-proxy"
  do
    if [[ -n "$candidate" && -x "$candidate" ]]; then
      PROXY_PATH="$candidate"
      break
    fi
  done
fi

if [[ -z "$PROXY_PATH" || ! -x "$PROXY_PATH" ]]; then
  echo "Error: Could not find executable 'keepassxc-proxy'." >&2
  echo "Pass it explicitly with: $0 --proxy /path/to/keepassxc-proxy" >&2
  exit 1
fi

# Browsers need an absolute path, and it is written into JSON below
PROXY_PATH="$(cd "$(dirname "$PROXY_PATH")" && pwd)/$(basename "$PROXY_PATH")"
if [[ "$PROXY_PATH" == *[\"\\[:cntrl:]]* ]]; then
  echo "Error: the path to keepassxc-proxy must not contain quotes, backslashes or control characters." >&2
  exit 1
fi

for file in "${PENDING[@]}"; do
  if [[ "$file" == "$FIREFOX_DIR/"* ]]; then
    ALLOWED="\"allowed_extensions\": [\"$EXT_ID\"]"
  else
    ALLOWED="\"allowed_origins\": [\"chrome-extension://$CHROMIUM_EXT_ID/\"]"
  fi
  mkdir -p "$(dirname "$file")"
  cat > "$file" <<EOF
{
  "name": "$HOST_NAME",
  "description": "KeePassWM integration with native messaging support",
  "path": "$PROXY_PATH",
  "type": "stdio",
  $ALLOWED
}
EOF
  echo "Connected the extension to KeePassWM:"
  echo "  Manifest: $file"
  echo "  Proxy:    $PROXY_PATH"
done
echo ""
echo "Make sure 'Enable browser integration' is turned on in KeePassWM settings."
