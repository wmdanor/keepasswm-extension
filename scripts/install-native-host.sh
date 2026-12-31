#!/usr/bin/env bash
set -euo pipefail

HOST_NAME="io.github.wmdanor.keepasswm"
EXT_ID="keepasswm@wmdanor.dev"
CHROMIUM_EXT_ID="mmcienfgemainnfncakgjkfbjjnihbnh"
CHROMIUM_PREVIEW_EXT_ID="niboalddkefeefggmblpkhnkijcfmmoa"
BROWSER="all"
KEEP=0
EXTENSION=0
PREVIEW_EXTENSION=0
# Same as update_url in the extension's manifest
UPDATE_URL="https://github.com/wmdanor/keepasswm-extension/releases/latest/download/updates.xml"
PREVIEW_UPDATE_URL="https://github.com/wmdanor/keepasswm-extension/releases/download/preview/updates.xml"
PROXY_PATH=""
UNINSTALL=0
UNINSTALL_PREVIEW=0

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
    --preview-extension)
      PREVIEW_EXTENSION=1
      shift
      ;;
    --uninstall)
      UNINSTALL=1
      shift
      ;;
    --uninstall-preview)
      UNINSTALL_PREVIEW=1
      shift
      ;;
    -h|--help)
      echo "Usage: $0 [options]"
      echo ""
      echo "Lets the KeePassWM extension connect to the desktop app."
      echo ""
      echo "  --proxy PATH         Use this keepassxc-proxy or KeePassWM AppImage"
      echo "  --browser NAME       firefox, chromium (Chrome, Chromium, Brave, Edge and Vivaldi,"
      echo "                       if they have been started before) or all (default)"
      echo "  --keep               Leave connections alone whose program still exists and allowed origins match"
      echo "  --extension          Also install the extension in Chromium-based browsers on Linux."
      echo "                       The browser downloads it from GitHub and keeps it up to date"
      echo "  --preview-extension  Also install the side-by-side KeePassWM Preview extension on Linux"
      echo "                       and allow it in the Chromium native messaging host manifest"
      echo "  --uninstall-preview  Remove only the KeePassWM Preview extension and revert native host"
      echo "                       manifests back to stable-only allowed_origins"
      echo "  --uninstall          Remove the connection, and the extensions installed by this script"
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
PREVIEW_EXTENSION_FILES=()
for file in ${CHROMIUM_FILES[@]+"${CHROMIUM_FILES[@]}"}; do
  EXTENSION_FILES+=("${file%/NativeMessagingHosts/*}/External Extensions/$CHROMIUM_EXT_ID.json")
  PREVIEW_EXTENSION_FILES+=("${file%/NativeMessagingHosts/*}/External Extensions/$CHROMIUM_PREVIEW_EXT_ID.json")
done

if [[ "$UNINSTALL" -eq 1 ]]; then
  for file in ${EXTENSION_FILES[@]+"${EXTENSION_FILES[@]}"} ${PREVIEW_EXTENSION_FILES[@]+"${PREVIEW_EXTENSION_FILES[@]}"} ${FIREFOX_FILES[@]+"${FIREFOX_FILES[@]}"} ${CHROMIUM_FILES[@]+"${CHROMIUM_FILES[@]}"}; do
    rm -f -- "$file"
    echo "Removed $file"
  done
  exit 0
fi

if [[ "$UNINSTALL_PREVIEW" -eq 1 ]]; then
  if [[ "$BROWSER" == "chromium" && ${#CHROMIUM_FILES[@]} -eq 0 ]]; then
    echo "No Chromium-based browser found in $CHROMIUM_BASE."
    exit 0
  fi
  for file in ${PREVIEW_EXTENSION_FILES[@]+"${PREVIEW_EXTENSION_FILES[@]}"}; do
    rm -f -- "$file"
    echo "Removed $file"
  done
  for file in ${CHROMIUM_FILES[@]+"${CHROMIUM_FILES[@]}"}; do
    [[ -f "$file" ]] || continue
    python3 -I - "$file" "$CHROMIUM_EXT_ID" <<'PY'
import json, os, stat, sys, tempfile

manifest_path, stable_id = sys.argv[1], sys.argv[2]
try:
    with open(manifest_path, encoding="utf-8") as fh:
        data = json.load(fh)
except (OSError, ValueError) as exc:
    print(f"Warning: could not read {manifest_path}: {exc}", file=sys.stderr)
    sys.exit(0)
if not isinstance(data, dict) or not isinstance(data.get("path"), str) or not data["path"]:
    print(f"Warning: leaving invalid manifest untouched: {manifest_path}", file=sys.stderr)
    sys.exit(0)

data["allowed_origins"] = [f"chrome-extension://{stable_id}/"]
mode = stat.S_IMODE(os.stat(manifest_path).st_mode)
parent = os.path.dirname(manifest_path)
fd, tmp_path = tempfile.mkstemp(prefix=".keepasswm-host-", dir=parent)
try:
    with os.fdopen(fd, "w", encoding="utf-8") as out:
        json.dump(data, out, indent=2)
        out.write("\n")
    os.chmod(tmp_path, mode)
    os.replace(tmp_path, manifest_path)
except Exception:
    try:
        os.unlink(tmp_path)
    except OSError:
        pass
    raise
print(f"Reverted {manifest_path} to stable-only allowed_origins.")
PY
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

if [[ "$PREVIEW_EXTENSION" -eq 1 ]]; then
  if [[ "$(uname -s)" != "Linux" ]]; then
    echo "Error: --preview-extension only works on Linux. Other systems block extensions from outside the stores." >&2
    exit 1
  fi
  for file in ${PREVIEW_EXTENSION_FILES[@]+"${PREVIEW_EXTENSION_FILES[@]}"}; do
    # On Linux, Google's own build only reads this folder from system directories
    if [[ "$file" == "$CHROMIUM_BASE/google-chrome/"* ]]; then
      echo "Google Chrome cannot install the preview extension this way. Drag keepasswm-chromium-preview-*.crx from the"
      echo "preview release onto chrome://extensions with Developer mode turned on. It updates itself after that."
      continue
    fi
    mkdir -p "$(dirname "$file")"
    printf '{\n  "external_update_url": "%s"\n}\n' "$PREVIEW_UPDATE_URL" > "$file"
    echo "The preview extension will be installed when this browser starts: ${file%/External Extensions/*}"
  done
  echo "Note: the companion KeePassWM Desktop update that preserves the preview origin is not yet released."
  echo "Until it ships: first open KeePassWM Desktop -> Settings -> Browser Integration -> Advanced,"
  echo "uncheck 'Update native messaging manifest files at startup' and click OK, then run/re-run"
  echo "--preview-extension (clicking OK in Desktop Browser Integration settings resets the manifest to stable only)."
fi

desired_origins_json() {
  local file="$1"
  if [[ "$file" == "$FIREFOX_DIR/"* ]]; then
    printf ''
    return 0
  fi
  local preview_ext_file="${file%/NativeMessagingHosts/*}/External Extensions/$CHROMIUM_PREVIEW_EXT_ID.json"
  local has_existing_preview=0
  if [[ -f "$file" ]]; then
    if python3 -I - "$file" "chrome-extension://$CHROMIUM_PREVIEW_EXT_ID/" <<'PY' 2>/dev/null
import json, sys
with open(sys.argv[1], encoding="utf-8") as fh:
    data = json.load(fh)
origins = data.get("allowed_origins")
sys.exit(0 if isinstance(origins, list) and sys.argv[2] in origins else 1)
PY
    then
      has_existing_preview=1
    fi
  fi
  if [[ "$PREVIEW_EXTENSION" -eq 1 || -f "$preview_ext_file" || "$has_existing_preview" -eq 1 ]]; then
    printf '["chrome-extension://%s/","chrome-extension://%s/"]' "$CHROMIUM_EXT_ID" "$CHROMIUM_PREVIEW_EXT_ID"
  else
    printf '["chrome-extension://%s/"]' "$CHROMIUM_EXT_ID"
  fi
}

existing_executable_path() {
  local file="$1"
  local program
  [[ -f "$file" ]] || return 1
  program="$(python3 -I - "$file" <<'PY' 2>/dev/null
import json, os, sys
with open(sys.argv[1], encoding="utf-8") as fh:
    data = json.load(fh)
path = data.get("path")
if not isinstance(path, str) or not path or not os.path.isabs(path):
    sys.exit(1)
print(path)
PY
)" || return 1
  [[ -x "$program" ]] || return 1
  printf '%s' "$program"
}

# True if --keep was given, the file already points to an executable absolute path, and required allowed_origins are present
keeps_connection() {
  local file="$1"
  local expected_origins="$2"
  local program
  [[ "$KEEP" -eq 1 && -f "$file" ]] || return 1
  program="$(python3 -I - "$file" "$expected_origins" <<'PY' 2>/dev/null
import json, os, sys
with open(sys.argv[1], encoding="utf-8") as fh:
    data = json.load(fh)
expected = json.loads(sys.argv[2]) if sys.argv[2] else None
if expected is not None:
    actual = data.get("allowed_origins")
    if not isinstance(actual, list) or not all(isinstance(x, str) for x in actual):
        sys.exit(1)
    if not set(expected).issubset(set(actual)):
        sys.exit(1)
path = data.get("path")
if not isinstance(path, str) or not path or not os.path.isabs(path):
    sys.exit(1)
print(path)
PY
)" || return 1
  [[ -x "$program" ]] || return 1
  echo "Keeping the current connection to KeePassWM: $program"
  echo "  Manifest: $file"
}

PENDING=()
for file in ${FIREFOX_FILES[@]+"${FIREFOX_FILES[@]}"} ${CHROMIUM_FILES[@]+"${CHROMIUM_FILES[@]}"}; do
  keeps_connection "$file" "$(desired_origins_json "$file")" || PENDING+=("$file")
done
[[ ${#PENDING[@]} -gt 0 ]] || exit 0

# When --keep is updating allowed_origins without --proxy, reuse existing executable paths if every pending manifest has one.
REUSE_EXISTING_PROXY=0
if [[ -z "$PROXY_PATH" && "$KEEP" -eq 1 ]]; then
  REUSE_EXISTING_PROXY=1
  for file in "${PENDING[@]}"; do
    if ! existing_executable_path "$file" >/dev/null; then
      REUSE_EXISTING_PROXY=0
      break
    fi
  done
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

if [[ -z "$PROXY_PATH" && "$REUSE_EXISTING_PROXY" -eq 0 ]]; then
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

if [[ "$REUSE_EXISTING_PROXY" -eq 0 ]]; then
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
fi

for file in "${PENDING[@]}"; do
  target_proxy="$PROXY_PATH"
  if [[ -z "$target_proxy" && "$REUSE_EXISTING_PROXY" -eq 1 ]]; then
    target_proxy="$(existing_executable_path "$file")"
    if [[ "$target_proxy" == *[\"\\[:cntrl:]]* ]]; then
      echo "Error: the path to keepassxc-proxy must not contain quotes, backslashes or control characters." >&2
      exit 1
    fi
  fi
  if [[ "$file" == "$FIREFOX_DIR/"* ]]; then
    ALLOWED_KEY="allowed_extensions"
    ALLOWED_JSON="[\"$EXT_ID\"]"
  else
    ALLOWED_KEY="allowed_origins"
    ALLOWED_JSON="$(desired_origins_json "$file")"
  fi
  mkdir -p "$(dirname "$file")"
  python3 -I - "$file" "$HOST_NAME" "$target_proxy" "$ALLOWED_KEY" "$ALLOWED_JSON" "$KEEP" <<'PY'
import json, os, re, sys, tempfile

manifest_path, host_name, proxy_path, allowed_key, allowed_json, keep_flag = sys.argv[1:7]
allowed = json.loads(allowed_json)
if allowed_key == "allowed_origins" and keep_flag == "1" and os.path.isfile(manifest_path):
    origin_re = re.compile(r"^chrome-extension://[a-p]{32}/$")
    try:
        with open(manifest_path, encoding="utf-8") as fh:
            existing = json.load(fh)
        existing_origins = existing.get("allowed_origins") if isinstance(existing, dict) else None
        if isinstance(existing_origins, list):
            merged = []
            for origin in existing_origins:
                if isinstance(origin, str) and origin_re.fullmatch(origin) and origin not in merged:
                    merged.append(origin)
            for req in allowed:
                if req not in merged:
                    merged.append(req)
            allowed = merged
    except (OSError, ValueError):
        pass

data = {
    "name": host_name,
    "description": "KeePassWM integration with native messaging support",
    "path": proxy_path,
    "type": "stdio",
    allowed_key: allowed,
}
parent = os.path.dirname(manifest_path)
fd, tmp_path = tempfile.mkstemp(prefix=".keepasswm-host-", dir=parent)
try:
    with os.fdopen(fd, "w", encoding="utf-8") as out:
        json.dump(data, out, indent=2)
        out.write("\n")
    os.chmod(tmp_path, 0o644)
    os.replace(tmp_path, manifest_path)
except Exception:
    try:
        os.unlink(tmp_path)
    except OSError:
        pass
    raise
PY
  echo "Connected the extension to KeePassWM:"
  echo "  Manifest: $file"
  echo "  Proxy:    $target_proxy"
done
echo ""
echo "Make sure 'Enable browser integration' is turned on in KeePassWM settings."
