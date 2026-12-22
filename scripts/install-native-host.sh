#!/usr/bin/env bash
set -euo pipefail

HOST_NAME="io.github.wmdanor.keepasswm"
EXT_ID="keepasswm@wmdanor.dev"
PROXY_PATH=""
UNINSTALL=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    --proxy)
      PROXY_PATH="${2:?--proxy needs a path}"
      shift 2
      ;;
    --uninstall)
      UNINSTALL=1
      shift
      ;;
    -h|--help)
      echo "Usage: $0 [--proxy /path/to/keepassxc-proxy] [--uninstall]"
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      exit 1
      ;;
  esac
done

OS="$(uname -s)"
if [[ "$OS" == "Darwin" ]]; then
  TARGET_DIR="$HOME/Library/Application Support/Mozilla/NativeMessagingHosts"
else
  TARGET_DIR="$HOME/.mozilla/native-messaging-hosts"
fi

MANIFEST_FILE="$TARGET_DIR/$HOST_NAME.json"

if [[ "$UNINSTALL" -eq 1 ]]; then
  rm -f "$MANIFEST_FILE"
  echo "Removed $MANIFEST_FILE"
  exit 0
fi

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

# Firefox needs an absolute path, and it is written into JSON below
PROXY_PATH="$(cd "$(dirname "$PROXY_PATH")" && pwd)/$(basename "$PROXY_PATH")"
if [[ "$PROXY_PATH" == *[\"\\[:cntrl:]]* ]]; then
  echo "Error: the path to keepassxc-proxy must not contain quotes, backslashes or control characters." >&2
  exit 1
fi

mkdir -p "$TARGET_DIR"

cat > "$MANIFEST_FILE" <<EOF
{
  "name": "$HOST_NAME",
  "description": "KeePassWM integration with native messaging support",
  "path": "$PROXY_PATH",
  "type": "stdio",
  "allowed_extensions": [
    "$EXT_ID"
  ]
}
EOF

echo "Installed Firefox native messaging host:"
echo "  Manifest: $MANIFEST_FILE"
echo "  Proxy:    $PROXY_PATH"
echo "  Ext ID:   $EXT_ID"
echo ""
echo "Make sure 'Enable browser integration' is turned on in KeePassWM settings."
