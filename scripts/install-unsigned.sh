#!/usr/bin/env bash
# Installs the unsigned extension so that it stays in a regular Firefox on Linux.
#
# Firefox does not ask for a signature in its system-wide extensions folder, but
# it only looks there if the distribution built it with sideloading. Fedora does.
# Mozilla's own release builds do not.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
EXT_ID="keepasswm@wmdanor.dev"
HOST_FILE="$HOME/.mozilla/native-messaging-hosts/io.github.wmdanor.keepasswm.json"
# The folder name is Firefox's own application ID
TARGET="/usr/share/mozilla/extensions/{ec8030f7-c20a-464f-9b0e-13a3a9e97384}/$EXT_ID.xpi"
XPI=""
FIREFOX_DIR=""
PROXY_ARGS=()
UNINSTALL=0
CHECK=0

usage() {
  cat <<USAGE
Usage: $0 [options]

Installs the unsigned KeePassWM extension permanently in Firefox on Linux.
Run it as your normal user. It asks for your password through sudo.
Run it again with a newer .xpi to update.

  --xpi FILE       Extension to install (default: keepasswm-firefox.xpi next to
                   this script or in the repository root)
  --proxy PATH     Connect the extension to this keepassxc-proxy or AppImage
                   (default: keep the current connection, or find one)
  --firefox DIR    Firefox program folder (default: /usr/lib64/firefox or
                   /usr/lib/firefox)
  --check          Only check whether this Firefox can keep an unsigned extension
  --uninstall      Remove the extension
USAGE
}

die() {
  printf 'Error: %s\n' "$1" >&2
  shift
  [[ $# -eq 0 ]] || printf '  %s\n' "$@" >&2
  exit 1
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --xpi)
      XPI="${2:?--xpi needs a file}"
      shift 2
      ;;
    --proxy)
      PROXY_ARGS=(--proxy "${2:?--proxy needs a path}")
      shift 2
      ;;
    --firefox)
      FIREFOX_DIR="${2:?--firefox needs a folder}"
      shift 2
      ;;
    --uninstall)
      UNINSTALL=1
      shift
      ;;
    --check)
      CHECK=1
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      usage >&2
      exit 1
      ;;
  esac
done

[[ "$(uname -s)" == "Linux" ]] || die "This script only supports Linux."
[[ "$EUID" -ne 0 ]] || die "Run this as your normal user, without sudo. It asks for your password when needed."

if [[ "$UNINSTALL" -eq 1 ]]; then
  if [[ ! -e "$TARGET" ]]; then
    echo "The extension is not installed at $TARGET"
    exit 0
  fi
  sudo rm -f -- "$TARGET"
  echo "Removed $TARGET"
  echo "Restart Firefox to finish. To remove the connection to KeePassWM too, run:"
  echo "  install-native-host.sh --browser firefox --uninstall"
  exit 0
fi

for tool in unzip python3 sudo; do
  command -v "$tool" >/dev/null || die "'$tool' is needed but not installed."
done

# Check that this Firefox can work before changing anything
if [[ -z "$FIREFOX_DIR" ]]; then
  for candidate in /usr/lib64/firefox /usr/lib/firefox; do
    if [[ -f "$candidate/omni.ja" ]]; then
      FIREFOX_DIR="$candidate"
      break
    fi
  done
fi
if [[ -z "$FIREFOX_DIR" ]]; then
  if command -v flatpak >/dev/null && flatpak info org.mozilla.firefox >/dev/null 2>&1; then
    die "Your Firefox is a Flatpak, which cannot see system-wide extensions." \
      "Install your distribution's package instead (Fedora: sudo dnf install firefox)."
  fi
  die "Could not find Firefox in /usr/lib64/firefox or /usr/lib/firefox." \
    "Pass its program folder with --firefox DIR."
fi
[[ -f "$FIREFOX_DIR/omni.ja" ]] || die "$FIREFOX_DIR is not a Firefox program folder (no omni.ja)."

# unzip reports a warning status for Firefox's reordered archive even when it succeeds
CONSTANTS="$(unzip -p "$FIREFOX_DIR/omni.ja" modules/AppConstants.sys.mjs 2>/dev/null || true)"
[[ -n "$CONSTANTS" ]] || die "Could not read the build settings of $FIREFOX_DIR."
if ! grep -Eq 'MOZ_ALLOW_ADDON_SIDELOAD: *true' <<<"$CONSTANTS"; then
  die "The Firefox in $FIREFOX_DIR was built without system-wide extensions, so it cannot keep an unsigned one." \
    "Mozilla's own release builds are like this. Fedora's firefox package works." \
    "Otherwise, load the extension temporarily from about:debugging."
fi

[[ "$CHECK" -eq 0 ]] || exit 0

if [[ -z "$XPI" ]]; then
  for candidate in "$SCRIPT_DIR/keepasswm-firefox.xpi" "$SCRIPT_DIR/../keepasswm-firefox.xpi"; do
    if [[ -f "$candidate" ]]; then
      XPI="$candidate"
      break
    fi
  done
fi
[[ -n "$XPI" ]] || die "Could not find keepasswm-firefox.xpi. Pass it with --xpi FILE."
[[ -f "$XPI" ]] || die "No such file: $XPI"

# Firefox ignores the file without a message if its name does not match the ID inside
VERSION="$(unzip -p "$XPI" manifest.json 2>/dev/null | python3 -I -c '
import json, sys
manifest = json.load(sys.stdin)
if manifest["browser_specific_settings"]["gecko"]["id"] != sys.argv[1]:
    sys.exit(1)
print(manifest["version"])
' "$EXT_ID" 2>/dev/null)" || die "$XPI is not the KeePassWM extension ($EXT_ID)."

# Keep a working connection, but replace one whose program is gone, such as a deleted AppImage
CURRENT_PROXY=""
if [[ -f "$HOST_FILE" ]]; then
  CURRENT_PROXY="$(python3 -I -c 'import json, sys; print(json.load(open(sys.argv[1]))["path"])' "$HOST_FILE" 2>/dev/null || true)"
fi
if [[ ${#PROXY_ARGS[@]} -gt 0 || ! -x "$CURRENT_PROXY" ]]; then
  "$SCRIPT_DIR/install-native-host.sh" --browser firefox ${PROXY_ARGS[@]+"${PROXY_ARGS[@]}"}
  echo ""
else
  echo "Keeping the current connection to KeePassWM: $CURRENT_PROXY"
fi

FIRST_INSTALL=1
[[ ! -e "$TARGET" ]] || FIRST_INSTALL=0

echo "Installing KeePassWM $VERSION for all users of this computer (needs sudo)..."
sudo install -D -m 644 -- "$XPI" "$TARGET" \
  || die "Could not write $TARGET" \
    "On image-based systems such as Fedora Silverblue, /usr is read-only and this cannot work."

echo ""
if [[ "$FIRST_INSTALL" -eq 0 ]]; then
  echo "Updated to KeePassWM $VERSION. Restart Firefox to use it."
  exit 0
fi
cat <<DONE
Installed KeePassWM $VERSION. Restart Firefox, then click the KeePassWM icon and pair it.
If the icon is missing, turn KeePassWM on under about:addons > Extensions.
Before you install a signed version, run: $0 --uninstall
DONE
