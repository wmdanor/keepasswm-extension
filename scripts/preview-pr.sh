#!/usr/bin/env bash
set -euo pipefail

REPO="wmdanor/keepasswm-extension"
HOST_NAME="io.github.wmdanor.keepasswm"
CHROMIUM_EXT_ID="mmcienfgemainnfncakgjkfbjjnihbnh"
EXPECTED_CHROMIUM_KEY="MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAlaEsYGXI0gycCKDWkW+AUuyLl9C9Uwd08Tj1Yxwwks0EEYSw+yFI/UHLA8maazrmd1a3gDPCItsoFjjQAYP4oX0nZgzopcWJ/gXPn75KUEx/RoEq2CwHjpk53GDaHtb+l4hHd4yUquduic3FM0vIhe6GFJ6m1wN1zrpL0RwZOtpOUrXEVsu/+rbIJ+iPd1y7u4AHbd2vDEkvJhmWW4c93moL1dDOONrmYCiGGPsjHVe0stGAvbD8RDXUN3xWIChqlgR80zFDyKJ3eB/C9J0TGaD1ULAucLD6uRukG8n3S8QGb3DbjvvtdSVwAyHXNxdTIZXtplM2hZ4D28cJg5cOGQIDAQAB"

if command -v python3 >/dev/null 2>&1; then
  SCRIPT_PATH="$(python3 -I -c 'import os, sys; print(os.path.realpath(sys.argv[1]))' "${BASH_SOURCE[0]}")"
else
  SCRIPT_PATH="${BASH_SOURCE[0]}"
fi
SCRIPT_DIR="$(cd "$(dirname "$SCRIPT_PATH")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"

CACHE_BASE="${XDG_CACHE_HOME:-$HOME/.cache}"
CACHE_ROOT="${CACHE_BASE%/}/keepasswm-extension-preview"
WORKTREE_DIR="${CACHE_ROOT}/worktree"
UNPACKED_DIR="${CACHE_ROOT}/unpacked"

if [[ "$(uname -s)" == "Darwin" ]]; then
  DATA_ROOT="$HOME/Library/Application Support/KeePassWM-Extension-Preview"
else
  DATA_BASE="${XDG_DATA_HOME:-$HOME/.local/share}"
  DATA_ROOT="${DATA_BASE%/}/keepasswm-extension-preview"
fi
PROFILE_DIR="${DATA_ROOT}/profile"

MODE=""
PR_NUMBER=""
ARCHIVE_PATH=""
BROWSER_BIN=""
PROXY_PATH=""
PROXY_EXPLICIT=0
NO_LAUNCH=0
CLEAN=0
CLEAN_ALL=0

usage() {
  cat <<'EOF'
Usage: scripts/preview-pr.sh [PR_NUMBER] [options]

Download (or build in an isolated git worktree) a KeePassWM Chromium/Brave PR
preview and launch it in a dedicated persistent dev profile that never touches
your main browser profile or installed release extension.

Modes:
  <PR_NUMBER>            Download and verify the pr-<N> prerelease (default;
                         exits with an error if no pr-<N> release exists)
  <PR_NUMBER> --local    Fetch refs/pull/<N>/head into a temporary git worktree
                         and build locally (WARNING: runs the PR's build scripts
                         on this computer with your user account's permissions)
  <PR_NUMBER> --from-release
                         Require the pr-<N> prerelease (same as default)
  --head                 Build the current local working tree and stage it
  --archive PATH         Verify and stage a local Chromium preview zip file

Options:
  --browser BIN          Browser executable to launch (default: auto-detect)
  --proxy PATH           Use this keepassxc-proxy or KeePassWM AppImage
  --no-launch            Stage extension and native messaging host without launching
  --clean                Remove cached worktree and unpacked extension files
  --clean-all            Also remove the persistent KeePassWM Dev browser profile
  -h, --help             Show this help message
EOF
}

require_value() {
  if [[ $# -lt 2 || -z "$2" ]]; then
    echo "Error: $1 requires a value." >&2
    exit 1
  fi
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --local)
      [[ -z "$MODE" || "$MODE" == "local" ]] || { echo "Error: conflicting mode flags." >&2; exit 1; }
      MODE="local"
      shift
      ;;
    --from-release)
      [[ -z "$MODE" || "$MODE" == "release" ]] || { echo "Error: conflicting mode flags." >&2; exit 1; }
      MODE="release"
      shift
      ;;
    --head)
      [[ -z "$MODE" || "$MODE" == "head" ]] || { echo "Error: conflicting mode flags." >&2; exit 1; }
      MODE="head"
      shift
      ;;
    --archive)
      require_value "$1" "${2-}"
      [[ -z "$MODE" || "$MODE" == "archive" ]] || { echo "Error: conflicting mode flags." >&2; exit 1; }
      MODE="archive"
      ARCHIVE_PATH="$2"
      shift 2
      ;;
    --browser)
      require_value "$1" "${2-}"
      BROWSER_BIN="$2"
      shift 2
      ;;
    --proxy)
      require_value "$1" "${2-}"
      PROXY_PATH="$2"
      PROXY_EXPLICIT=1
      shift 2
      ;;
    --no-launch)
      NO_LAUNCH=1
      shift
      ;;
    --clean)
      CLEAN=1
      shift
      ;;
    --clean-all)
      CLEAN=1
      CLEAN_ALL=1
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    --)
      shift
      break
      ;;
    -*)
      echo "Error: unknown option: $1" >&2
      exit 1
      ;;
    *)
      if [[ -n "$PR_NUMBER" ]]; then
        echo "Error: unexpected extra argument: $1" >&2
        exit 1
      fi
      PR_NUMBER="$1"
      shift
      ;;
  esac
done

while [[ $# -gt 0 ]]; do
  if [[ -n "$PR_NUMBER" ]]; then
    echo "Error: unexpected extra argument: $1" >&2
    exit 1
  fi
  PR_NUMBER="$1"
  shift
done

ensure_safe_managed_path() {
  local target="$1"
  local expected_suffix="$2"
  if [[ -z "$target" || "$target" != /* || "$target" != *"$expected_suffix" ]]; then
    echo "Error: refusing to operate on unexpected path: $target" >&2
    exit 1
  fi
}

cleanup_git_worktree() {
  if [[ -d "$REPO_ROOT/.git" || -f "$REPO_ROOT/.git" ]]; then
    ensure_safe_managed_path "$WORKTREE_DIR" "/keepasswm-extension-preview/worktree"
    git -C "$REPO_ROOT" worktree remove --force "$WORKTREE_DIR" >/dev/null 2>&1 || true
    if [[ -e "$WORKTREE_DIR" || -L "$WORKTREE_DIR" ]]; then
      rm -rf -- "$WORKTREE_DIR"
    fi
  fi
}

if [[ "$CLEAN" -eq 1 ]]; then
  if [[ -n "$MODE" || -n "$PR_NUMBER" ]]; then
    echo "Error: --clean / --clean-all cannot be combined with preview mode arguments." >&2
    exit 1
  fi
  ensure_safe_managed_path "$CACHE_ROOT" "/keepasswm-extension-preview"
  if [[ -L "$CACHE_ROOT" ]]; then
    echo "Error: refusing to clean symlinked cache directory: $CACHE_ROOT" >&2
    exit 1
  fi
  cleanup_git_worktree
  if [[ -e "$CACHE_ROOT" ]]; then
    rm -rf -- "$CACHE_ROOT"
    echo "Removed preview cache: $CACHE_ROOT"
  else
    echo "Preview cache already absent: $CACHE_ROOT"
  fi
  if [[ "$CLEAN_ALL" -eq 1 ]]; then
    ensure_safe_managed_path "$PROFILE_DIR" "/profile"
    if [[ -L "$DATA_ROOT" ]]; then
      echo "Error: refusing to clean inside symlinked data directory: $DATA_ROOT" >&2
      exit 1
    fi
    if [[ -e "$PROFILE_DIR" || -L "$PROFILE_DIR" ]]; then
      rm -rf -- "$PROFILE_DIR"
      echo "Removed dev profile: $PROFILE_DIR"
    else
      echo "Dev profile already absent: $PROFILE_DIR"
    fi
    if [[ -d "$DATA_ROOT" && ! -L "$DATA_ROOT" ]]; then
      rmdir "$DATA_ROOT" 2>/dev/null || true
    fi
  fi
  exit 0
fi

if [[ -z "$MODE" ]]; then
  if [[ -z "$PR_NUMBER" ]]; then
    usage >&2
    exit 1
  fi
  MODE="auto"
fi

case "$MODE" in
  auto|release|local)
    if [[ -z "$PR_NUMBER" ]]; then
      echo "Error: missing PR number." >&2
      exit 1
    fi
    if [[ ! "$PR_NUMBER" =~ ^[1-9][0-9]*$ ]]; then
      echo "Error: invalid PR number '$PR_NUMBER' (expected a positive integer without leading zeros)." >&2
      exit 1
    fi
    ;;
  head|archive)
    if [[ -n "$PR_NUMBER" ]]; then
      echo "Error: --${MODE} cannot be combined with a PR number." >&2
      exit 1
    fi
    ;;
esac

if ! command -v python3 >/dev/null 2>&1; then
  echo "Error: python3 is required." >&2
  exit 1
fi

ensure_safe_managed_path "$CACHE_ROOT" "/keepasswm-extension-preview"
if [[ "$(uname -s)" == "Darwin" ]]; then
  ensure_safe_managed_path "$DATA_ROOT" "/KeePassWM-Extension-Preview"
else
  ensure_safe_managed_path "$DATA_ROOT" "/keepasswm-extension-preview"
fi
ensure_safe_managed_path "$PROFILE_DIR" "/profile"

if [[ -L "$CACHE_ROOT" ]]; then
  echo "Error: refusing to use symlinked cache directory: $CACHE_ROOT" >&2
  exit 1
fi
if [[ -L "$UNPACKED_DIR" ]]; then
  echo "Error: refusing to use symlinked unpacked directory: $UNPACKED_DIR" >&2
  exit 1
fi
if [[ -L "$DATA_ROOT" || -L "$PROFILE_DIR" ]]; then
  echo "Error: refusing to use symlinked profile directory: $PROFILE_DIR" >&2
  exit 1
fi

mkdir -p "$CACHE_ROOT"
chmod 700 "$CACHE_ROOT"

WORK_TEMP=""
STAGING_DIR=""
WORKTREE_CREATED=0

cleanup() {
  if [[ -n "$WORK_TEMP" && -d "$WORK_TEMP" ]]; then
    rm -rf -- "$WORK_TEMP"
  fi
  if [[ -n "$STAGING_DIR" && -d "$STAGING_DIR" ]]; then
    rm -rf -- "$STAGING_DIR"
  fi
  if [[ "$WORKTREE_CREATED" -eq 1 ]]; then
    cleanup_git_worktree
    if [[ -e "$WORKTREE_DIR" || -L "$WORKTREE_DIR" ]]; then
      rm -rf -- "$WORKTREE_DIR"
    fi
  fi
}
trap cleanup EXIT

atomic_swap_unpacked() {
  local new_dir="$1"
  local backup_dir=""
  if [[ -e "$UNPACKED_DIR" ]]; then
    backup_dir="$(mktemp -d "${CACHE_ROOT}/.unpacked-old.XXXXXX")"
    rmdir "$backup_dir"
    mv -- "$UNPACKED_DIR" "$backup_dir"
  fi
  if ! mv -- "$new_dir" "$UNPACKED_DIR"; then
    if [[ -n "$backup_dir" && -e "$backup_dir" ]]; then
      mv -- "$backup_dir" "$UNPACKED_DIR" || true
    fi
    echo "Error: failed to stage unpacked extension at $UNPACKED_DIR" >&2
    exit 1
  fi
  STAGING_DIR=""
  if [[ -n "$backup_dir" && -e "$backup_dir" ]]; then
    rm -rf -- "$backup_dir"
  fi
}

verify_sha256sums() {
  local sums_file="$1"
  local target_name="$2"
  local target_path="$3"
  python3 -I - "$sums_file" "$target_name" "$target_path" <<'PY'
import hashlib, hmac, os, re, sys

sums_file, target_name, target_path = sys.argv[1:4]
if os.path.islink(sums_file) or not os.path.isfile(sums_file):
    sys.exit("Checksum file is not a regular file.")
if os.path.islink(target_path) or not os.path.isfile(target_path):
    sys.exit("Downloaded archive is not a regular file.")

MAX_SUMS_BYTES = 65536
if os.path.getsize(sums_file) > MAX_SUMS_BYTES:
    sys.exit(f"Checksum file exceeds {MAX_SUMS_BYTES} bytes.")

line_re = re.compile(r"^([0-9a-fA-F]{64}) [ \*]([^\r\n/\\]+)$")
expected = None
with open(sums_file, "rb") as fh:
    raw_sums = fh.read(MAX_SUMS_BYTES + 1)
if len(raw_sums) > MAX_SUMS_BYTES:
    sys.exit(f"Checksum file exceeds {MAX_SUMS_BYTES} bytes.")

for line in raw_sums.decode("utf-8").splitlines():
    if not line:
        continue
    m = line_re.fullmatch(line)
    if not m:
        sys.exit(f"Invalid SHA256SUMS.txt line: {line!r}")
    digest, name = m.group(1), m.group(2)
    if name == target_name:
        if expected is not None:
            sys.exit(f"Duplicate SHA256SUMS.txt entry for {target_name}")
        expected = digest.lower()

if expected is None:
    sys.exit(f"Missing SHA256SUMS.txt entry for {target_name}")

h = hashlib.sha256()
with open(target_path, "rb") as fh:
    while True:
        chunk = fh.read(65536)
        if not chunk:
            break
        h.update(chunk)
actual = h.hexdigest().lower()
if not hmac.compare_digest(actual, expected):
    sys.exit(f"SHA-256 mismatch for {target_name}: expected {expected}, got {actual}")
print(f"Verified SHA-256 for {target_name}: {actual}")
PY
}

safe_extract_zip() {
  local zip_path="$1"
  local dest_dir="$2"
  python3 -I - "$zip_path" "$dest_dir" "$EXPECTED_CHROMIUM_KEY" "$CHROMIUM_EXT_ID" <<'PY'
import base64, hashlib, json, os, pathlib, posixpath, re, stat, sys, unicodedata, zipfile

zip_path, dest_dir, expected_key, expected_id = sys.argv[1:5]
MAX_FILES = 500
MAX_BYTES = 25 * 1024 * 1024
MAX_MANIFEST_BYTES = 1 * 1024 * 1024
CHUNK_SIZE = 65536
DRIVE_RE = re.compile(r"^[A-Za-z]:")

def no_dup_pairs_hook(pairs):
    obj = {}
    for k, v in pairs:
        if k in obj:
            raise ValueError(f"Duplicate JSON key: {k!r}")
        obj[k] = v
    return obj

def reject_constant(val):
    raise ValueError(f"Invalid JSON constant: {val!r}")

def normalize_entry_path(raw_name, is_dir):
    if not raw_name or "\x00" in raw_name or "\\" in raw_name:
        raise ValueError(f"Unsafe archive entry name: {raw_name!r}")
    if raw_name.startswith("/") or DRIVE_RE.match(raw_name):
        raise ValueError(f"Absolute archive entry path: {raw_name!r}")
    stripped = raw_name[:-1] if is_dir and raw_name.endswith("/") else raw_name
    if not stripped:
        raise ValueError(f"Empty archive entry name: {raw_name!r}")
    parts = stripped.split("/")
    for part in parts:
        if part in ("", ".", ".."):
            raise ValueError(f"Invalid path segment in archive entry: {raw_name!r}")
    norm = posixpath.normpath("/".join(parts))
    if norm in ("", ".", "..") or norm.startswith("../") or norm.startswith("/"):
        raise ValueError(f"Normalized archive entry escapes root: {raw_name!r}")
    return norm

def fold_key(norm):
    return unicodedata.normalize("NFC", norm).casefold()

def derive_chromium_id(key_b64):
    der = base64.b64decode(key_b64, validate=True)
    digest = hashlib.sha256(der).digest()[:16]
    return "".join(chr(97 + (b >> 4)) + chr(97 + (b & 15)) for b in digest)

def validate_manifest(raw_bytes, files_set):
    manifest = json.loads(
        raw_bytes.decode("utf-8"),
        object_pairs_hook=no_dup_pairs_hook,
        parse_constant=reject_constant,
    )
    if not isinstance(manifest, dict):
        raise ValueError("manifest.json root must be an object")
    mv = manifest.get("manifest_version")
    if type(mv) is not int or mv != 3:
        raise ValueError(f"Expected manifest_version 3, got {mv!r}")
    icons = manifest.get("icons")
    if not isinstance(icons, dict) or not icons:
        raise ValueError("manifest.json icons must be a non-empty object")
    icon_paths = []
    for size, icon_path in icons.items():
        if not isinstance(icon_path, str):
            raise ValueError(f"Invalid icon path for size {size!r}")
        icon_paths.append(normalize_entry_path(icon_path, False))
    required = [
        "background.js",
        "content.js",
        "passkeys-page.js",
        "popup/index.html",
        "options/index.html",
        "offscreen/index.html",
        *icon_paths,
    ]
    missing = [req for req in required if req not in files_set]
    if missing:
        raise ValueError(f"Missing required extension files: {missing}")
    key = manifest.get("key")
    if not isinstance(key, str) or key != expected_key:
        raise ValueError("manifest.json key does not match pinned KeePassWM public key")
    if derive_chromium_id(key) != expected_id:
        raise ValueError("Derived Chromium extension ID mismatch")
    return manifest

if os.path.islink(zip_path) or not os.path.isfile(zip_path):
    sys.exit("Archive path is not a regular file.")
if os.path.getsize(zip_path) > MAX_BYTES:
    sys.exit(f"Compressed archive exceeds {MAX_BYTES} bytes.")

dest_root = pathlib.Path(dest_dir).resolve()
files_set = set()
dirs_set = set()
seen_folded = set()
total_bytes = 0
manifest_bytes = None

try:
    with zipfile.ZipFile(zip_path, "r") as zf:
        infos = zf.infolist()
        if len(infos) > MAX_FILES:
            raise ValueError(f"Archive contains {len(infos)} entries (max {MAX_FILES})")
        for info in infos:
            if info.flag_bits & 0x1:
                raise ValueError(f"Encrypted archive entry rejected: {info.filename!r}")
            mode = (info.external_attr >> 16) & 0xFFFF
            ftype = stat.S_IFMT(mode)
            if ftype != 0 and ftype not in (stat.S_IFREG, stat.S_IFDIR):
                raise ValueError(f"Symlink or special archive entry rejected: {info.filename!r}")
            is_dir = info.is_dir() or (ftype == stat.S_IFDIR)
            norm = normalize_entry_path(info.filename, is_dir)
            folded = fold_key(norm)
            if folded in seen_folded:
                raise ValueError(f"Duplicate or case-colliding archive entry: {norm!r}")
            seen_folded.add(folded)
            if info.file_size < 0 or info.file_size > MAX_BYTES:
                raise ValueError(f"Entry exceeds size limit: {norm!r}")

            target = (dest_root / norm).resolve()
            if not target.is_relative_to(dest_root) or target == dest_root:
                raise ValueError(f"Archive entry escapes destination directory: {norm!r}")

            if is_dir:
                dirs_set.add(norm)
                target.mkdir(parents=True, exist_ok=True)
                os.chmod(target, 0o755)
                continue

            if norm in dirs_set:
                raise ValueError(f"File collides with directory entry: {norm!r}")
            target.parent.mkdir(parents=True, exist_ok=True)
            chunks = [] if norm == "manifest.json" else None
            entry_bytes = 0
            with zf.open(info, "r") as src, open(target, "xb") as dst:
                while True:
                    chunk = src.read(CHUNK_SIZE)
                    if not chunk:
                        break
                    entry_bytes += len(chunk)
                    total_bytes += len(chunk)
                    if total_bytes > MAX_BYTES or entry_bytes > MAX_BYTES:
                        raise ValueError(f"Decompressed payload exceeds {MAX_BYTES} bytes")
                    if chunks is not None:
                        if entry_bytes > MAX_MANIFEST_BYTES:
                            raise ValueError(f"manifest.json exceeds {MAX_MANIFEST_BYTES} bytes")
                        chunks.append(chunk)
                    dst.write(chunk)
            os.chmod(target, 0o644)
            files_set.add(norm)
            if chunks is not None:
                manifest_bytes = b"".join(chunks)

    if files_set & dirs_set:
        raise ValueError("Path collision between file and directory entries")
    if manifest_bytes is None:
        raise ValueError("Archive is missing manifest.json")
    manifest = validate_manifest(manifest_bytes, files_set)
    print(f"Verified and extracted {len(files_set)} files (v{manifest.get('version')!r}, {total_bytes} bytes).")
except Exception as exc:
    sys.exit(f"Error: invalid extension archive: {exc}")
PY
}

stage_built_dir() {
  local src_dir="$1"
  local dest_dir="$2"
  python3 -I - "$src_dir" "$dest_dir" "$EXPECTED_CHROMIUM_KEY" "$CHROMIUM_EXT_ID" <<'PY'
import base64, hashlib, json, os, pathlib, posixpath, re, stat, sys

src_dir, dest_dir, expected_key, expected_id = sys.argv[1:5]
MAX_FILES = 500
MAX_BYTES = 25 * 1024 * 1024
MAX_MANIFEST_BYTES = 1 * 1024 * 1024
DRIVE_RE = re.compile(r"^[A-Za-z]:")

def no_dup_pairs_hook(pairs):
    obj = {}
    for k, v in pairs:
        if k in obj:
            raise ValueError(f"Duplicate JSON key: {k!r}")
        obj[k] = v
    return obj

def reject_constant(val):
    raise ValueError(f"Invalid JSON constant: {val!r}")

def normalize_entry_path(raw_name):
    if not raw_name or "\x00" in raw_name or "\\" in raw_name:
        raise ValueError(f"Unsafe path name: {raw_name!r}")
    if raw_name.startswith("/") or DRIVE_RE.match(raw_name):
        raise ValueError(f"Absolute path name: {raw_name!r}")
    parts = raw_name.split("/")
    for part in parts:
        if part in ("", ".", ".."):
            raise ValueError(f"Invalid path segment: {raw_name!r}")
    return posixpath.normpath("/".join(parts))

def derive_chromium_id(key_b64):
    der = base64.b64decode(key_b64, validate=True)
    digest = hashlib.sha256(der).digest()[:16]
    return "".join(chr(97 + (b >> 4)) + chr(97 + (b & 15)) for b in digest)

src_root = pathlib.Path(src_dir)
if src_root.is_symlink() or not src_root.is_dir():
    sys.exit(f"Error: built extension directory not found: {src_dir}")
src_root = src_root.resolve()
dest_root = pathlib.Path(dest_dir).resolve()

files_set = set()
total_bytes = 0
entry_count = 0

try:
    for dirpath, dirnames, filenames in os.walk(src_root, followlinks=False):
        dp = pathlib.Path(dirpath)
        for dname in dirnames:
            entry_count += 1
            if entry_count > MAX_FILES:
                raise ValueError(f"Too many entries in built directory (max {MAX_FILES})")
            child = dp / dname
            if child.is_symlink():
                raise ValueError(f"Symlink directory rejected: {child}")
            rel = normalize_entry_path(child.relative_to(src_root).as_posix())
            target = (dest_root / rel).resolve()
            if not target.is_relative_to(dest_root):
                raise ValueError(f"Directory escapes destination: {rel}")
            target.mkdir(parents=True, exist_ok=True)
            os.chmod(target, 0o755)
        for fname in filenames:
            entry_count += 1
            if entry_count > MAX_FILES:
                raise ValueError(f"Too many entries in built directory (max {MAX_FILES})")
            child = dp / fname
            st = os.lstat(child)
            if not stat.S_ISREG(st.st_mode):
                raise ValueError(f"Non-regular file rejected: {child}")
            rel = normalize_entry_path(child.relative_to(src_root).as_posix())
            target = (dest_root / rel).resolve()
            if not target.is_relative_to(dest_root):
                raise ValueError(f"File escapes destination: {rel}")
            target.parent.mkdir(parents=True, exist_ok=True)
            entry_bytes = 0
            with open(child, "rb") as src, open(target, "wb") as dst:
                while True:
                    chunk = src.read(65536)
                    if not chunk:
                        break
                    entry_bytes += len(chunk)
                    total_bytes += len(chunk)
                    if total_bytes > MAX_BYTES:
                        raise ValueError(f"Built extension exceeds {MAX_BYTES} bytes")
                    dst.write(chunk)
            os.chmod(target, 0o644)
            files_set.add(rel)

    manifest_path = dest_root / "manifest.json"
    if "manifest.json" not in files_set or manifest_path.stat().st_size > MAX_MANIFEST_BYTES:
        raise ValueError("Missing or oversized manifest.json")
    manifest = json.loads(
        manifest_path.read_text(encoding="utf-8"),
        object_pairs_hook=no_dup_pairs_hook,
        parse_constant=reject_constant,
    )
    if not isinstance(manifest, dict):
        raise ValueError("manifest.json root must be an object")
    mv = manifest.get("manifest_version")
    if type(mv) is not int or mv != 3:
        raise ValueError(f"Expected manifest_version 3, got {mv!r}")
    icons = manifest.get("icons")
    if not isinstance(icons, dict) or not icons:
        raise ValueError("manifest.json icons must be a non-empty object")
    required = [
        "background.js",
        "content.js",
        "passkeys-page.js",
        "popup/index.html",
        "options/index.html",
        "offscreen/index.html",
        *(normalize_entry_path(p) for p in icons.values() if isinstance(p, str)),
    ]
    missing = [req for req in required if req not in files_set]
    if missing:
        raise ValueError(f"Missing required extension files: {missing}")
    if len(icons) != sum(1 for p in icons.values() if isinstance(p, str)):
        raise ValueError("Invalid icon path entry in manifest.json")
    key = manifest.get("key")
    if not isinstance(key, str) or key != expected_key:
        raise ValueError("manifest.json key does not match pinned KeePassWM public key")
    if derive_chromium_id(key) != expected_id:
        raise ValueError("Derived Chromium extension ID mismatch")
    print(f"Staged {len(files_set)} files (v{manifest.get('version')!r}, {total_bytes} bytes).")
except Exception as exc:
    sys.exit(f"Error: invalid built extension: {exc}")
PY
}

download_release_preview() {
  local pr="$1"
  local dl_dir="$2"
  local tag="pr-${pr}"
  local zip_name="keepasswm-chromium-pr${pr}.zip"
  local sums_name="SHA256SUMS.txt"
  local stderr_file="${dl_dir}/download.stderr"

  if command -v gh >/dev/null 2>&1 && gh auth status >/dev/null 2>&1; then
    echo "==> Downloading ${zip_name} and ${sums_name} from release ${tag} via gh..."
    if gh release download "$tag" -R "$REPO" -D "$dl_dir" -p "$zip_name" -p "$sums_name" 2>"$stderr_file"; then
      rm -f -- "$stderr_file"
      return 0
    fi
    if grep -qiE "release not found|HTTP 404" "$stderr_file"; then
      rm -f -- "$stderr_file"
      return 44
    fi
    cat "$stderr_file" >&2
    rm -f -- "$stderr_file"
    return 1
  fi

  if ! command -v curl >/dev/null 2>&1; then
    echo "Error: neither authenticated 'gh' nor 'curl' is available to download release ${tag}." >&2
    return 1
  fi

  echo "==> Downloading ${zip_name} and ${sums_name} from release ${tag}..."
  local base_url="https://github.com/${REPO}/releases/download/${tag}"
  local fname max_bytes code
  for fname in "$sums_name" "$zip_name"; do
    if [[ "$fname" == "$sums_name" ]]; then
      max_bytes=65536
    else
      max_bytes=26214400
    fi
    code="$(curl --proto '=https' --proto-redir '=https' --tlsv1.2 \
      --connect-timeout 15 --max-time 120 --max-filesize "$max_bytes" -sSL \
      -o "${dl_dir}/${fname}" -w '%{http_code}' \
      "${base_url}/${fname}")" || {
      echo "Error: failed to download ${base_url}/${fname}." >&2
      return 1
    }
    if [[ "$code" == "404" && "$fname" == "$sums_name" ]]; then
      return 44
    fi
    if [[ ! "$code" =~ ^2[0-9][0-9]$ ]]; then
      echo "Error: unexpected HTTP ${code} downloading ${base_url}/${fname}." >&2
      return 1
    fi
  done
  return 0
}

build_local_worktree() {
  local pr="$1"
  if [[ ! -d "$REPO_ROOT/.git" && ! -f "$REPO_ROOT/.git" ]]; then
    echo "Error: --local requires running from a git clone of ${REPO}." >&2
    exit 1
  fi
  if ! command -v npm >/dev/null 2>&1; then
    echo "Error: 'npm' is required for --local builds." >&2
    exit 1
  fi
  cleanup_git_worktree
  echo "==> Fetching refs/pull/${pr}/head from https://github.com/${REPO}.git into isolated worktree..."
  git -C "$REPO_ROOT" fetch --no-tags "https://github.com/${REPO}.git" "refs/pull/${pr}/head"
  local wt_sha
  wt_sha="$(git -C "$REPO_ROOT" rev-parse --verify FETCH_HEAD)"
  git -C "$REPO_ROOT" worktree add --detach "$WORKTREE_DIR" "$wt_sha"
  WORKTREE_CREATED=1
  echo "==> WARNING: --local runs PR #${pr}'s build scripts on this computer with your user account's permissions."
  echo "==> Building PR #${pr} (${wt_sha:0:7}) in isolated worktree..."
  (
    cd "$WORKTREE_DIR"
    npm ci --ignore-scripts --no-audit --no-fund
    npm run build
  )
  STAGING_DIR="$(mktemp -d "${CACHE_ROOT}/.staging.XXXXXX")"
  stage_built_dir "${WORKTREE_DIR}/dist/chromium" "$STAGING_DIR"
  atomic_swap_unpacked "$STAGING_DIR"
}

build_head_working_tree() {
  if [[ ! -f "$REPO_ROOT/package.json" || ! -f "$REPO_ROOT/scripts/build.mjs" ]]; then
    echo "Error: --head requires running from a checkout of ${REPO}." >&2
    exit 1
  fi
  if ! command -v npm >/dev/null 2>&1; then
    echo "Error: 'npm' is required for --head builds." >&2
    exit 1
  fi
  echo "==> Building current local working tree..."
  (
    cd "$REPO_ROOT"
    npm run build
  )
  STAGING_DIR="$(mktemp -d "${CACHE_ROOT}/.staging.XXXXXX")"
  stage_built_dir "${REPO_ROOT}/dist/chromium" "$STAGING_DIR"
  atomic_swap_unpacked "$STAGING_DIR"
}

# Stage extension according to selected mode.
case "$MODE" in
  auto|release)
    WORK_TEMP="$(mktemp -d "${CACHE_ROOT}/.download.XXXXXX")"
    dl_status=0
    download_release_preview "$PR_NUMBER" "$WORK_TEMP" || dl_status=$?
    if [[ "$dl_status" -eq 0 ]]; then
      ZIP_NAME="keepasswm-chromium-pr${PR_NUMBER}.zip"
      verify_sha256sums "${WORK_TEMP}/SHA256SUMS.txt" "$ZIP_NAME" "${WORK_TEMP}/${ZIP_NAME}"
      STAGING_DIR="$(mktemp -d "${CACHE_ROOT}/.staging.XXXXXX")"
      safe_extract_zip "${WORK_TEMP}/${ZIP_NAME}" "$STAGING_DIR"
      atomic_swap_unpacked "$STAGING_DIR"
    elif [[ "$dl_status" -eq 44 ]]; then
      echo "Error: preview prerelease pr-${PR_NUMBER} does not exist (fork PRs and dependabot[bot] PRs do not publish CI previews)." >&2
      echo "To build from source instead, run: ./scripts/preview-pr.sh ${PR_NUMBER} --local" >&2
      echo "WARNING: --local runs the PR's build scripts on this computer with your user account's permissions." >&2
      exit 1
    else
      exit 1
    fi
    ;;
  local)
    build_local_worktree "$PR_NUMBER"
    ;;
  head)
    build_head_working_tree
    ;;
  archive)
    if [[ ! -f "$ARCHIVE_PATH" || -L "$ARCHIVE_PATH" ]]; then
      echo "Error: --archive path is not a regular file: $ARCHIVE_PATH" >&2
      exit 1
    fi
    STAGING_DIR="$(mktemp -d "${CACHE_ROOT}/.staging.XXXXXX")"
    safe_extract_zip "$ARCHIVE_PATH" "$STAGING_DIR"
    atomic_swap_unpacked "$STAGING_DIR"
    ;;
esac

# Create isolated persistent dev browser profile (0700).
if [[ -L "$PROFILE_DIR/NativeMessagingHosts" ]]; then
  echo "Error: refusing to use symlinked NativeMessagingHosts directory: $PROFILE_DIR/NativeMessagingHosts" >&2
  exit 1
fi
mkdir -p "$PROFILE_DIR/NativeMessagingHosts"
chmod 700 "$DATA_ROOT" "$PROFILE_DIR"

# Discover keepassxc-proxy / KeePassWM AppImage (same order as install-native-host.sh).
newest_appimage() {
  local file newest=""
  shopt -s nullglob nocaseglob
  for file in "$HOME"/{Programs/AppImages,Programs,Applications,AppImages,Downloads}/keepasswm*.appimage; do
    if [[ -f "$file" && -x "$file" && ( -z "$newest" || "$file" -nt "$newest" ) ]]; then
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

HOST_MANIFEST="${PROFILE_DIR}/NativeMessagingHosts/${HOST_NAME}.json"
NATIVE_HOST_CONFIGURED=0
if [[ -n "$PROXY_PATH" ]]; then
  if [[ ! -x "$PROXY_PATH" ]]; then
    echo "Error: keepassxc-proxy is not executable: $PROXY_PATH" >&2
    exit 1
  fi
  python3 -I - "$HOST_MANIFEST" "$HOST_NAME" "$PROXY_PATH" "$CHROMIUM_EXT_ID" <<'PY'
import json, os, sys, tempfile

manifest_path, host_name, proxy_raw, ext_id = sys.argv[1:5]
abs_proxy = os.path.abspath(proxy_raw)
if any(ord(ch) < 32 or ord(ch) == 127 for ch in abs_proxy):
    sys.exit("Error: proxy path must not contain control characters.")
if not os.path.isfile(abs_proxy) or not os.access(abs_proxy, os.X_OK):
    sys.exit(f"Error: proxy path is not an executable file: {abs_proxy}")

data = {
    "name": host_name,
    "description": "KeePassWM integration with native messaging support",
    "path": abs_proxy,
    "type": "stdio",
    "allowed_origins": [f"chrome-extension://{ext_id}/"],
}
parent = os.path.dirname(manifest_path)
fd, tmp_path = tempfile.mkstemp(prefix=".host-", suffix=".json", dir=parent)
try:
    with os.fdopen(fd, "w", encoding="utf-8") as fh:
        json.dump(data, fh, indent=2)
        fh.write("\n")
    os.chmod(tmp_path, 0o600)
    os.replace(tmp_path, manifest_path)
except Exception:
    try:
        os.unlink(tmp_path)
    except OSError:
        pass
    raise
print(f"Native host configured: {manifest_path} -> {abs_proxy}")
PY
  NATIVE_HOST_CONFIGURED=1
elif [[ "$PROXY_EXPLICIT" -eq 1 ]]; then
  echo "Error: specified --proxy path is empty." >&2
  exit 1
else
  echo "Warning: could not find executable 'keepassxc-proxy'. Pass --proxy /path/to/keepassxc-proxy to connect native messaging." >&2
fi

echo ""
echo "Unpacked extension: $UNPACKED_DIR"
echo "Dev browser profile: $PROFILE_DIR"
if [[ "$NATIVE_HOST_CONFIGURED" -eq 1 ]]; then
  echo "Make sure 'Enable browser integration' is turned on in KeePassWM settings."
fi
echo "Tip: if your browser ignores --load-extension or a dev window is already open, close & re-run or load '$UNPACKED_DIR' via brave://extensions / chrome://extensions -> Load unpacked."

if [[ "$NO_LAUNCH" -eq 1 ]]; then
  exit 0
fi

# Resolve browser binary.
RESOLVED_BROWSER=""
if [[ -n "$BROWSER_BIN" ]]; then
  if [[ "$BROWSER_BIN" == */* ]]; then
    if [[ -x "$BROWSER_BIN" ]]; then
      RESOLVED_BROWSER="$BROWSER_BIN"
    fi
  else
    RESOLVED_BROWSER="$(command -v -- "$BROWSER_BIN" 2>/dev/null || true)"
  fi
  if [[ -z "$RESOLVED_BROWSER" ]]; then
    echo "Error: browser executable not found or not executable: $BROWSER_BIN" >&2
    exit 1
  fi
else
  for candidate in brave-browser brave brave-browser-stable chromium chromium-browser google-chrome; do
    if found="$(command -v "$candidate" 2>/dev/null || true)"; then
      if [[ -n "$found" ]]; then
        RESOLVED_BROWSER="$found"
        break
      fi
    fi
  done
  if [[ -z "$RESOLVED_BROWSER" && "$(uname -s)" == "Darwin" ]]; then
    for candidate in \
      "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser" \
      "/Applications/Chromium.app/Contents/MacOS/Chromium" \
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
    do
      if [[ -x "$candidate" ]]; then
        RESOLVED_BROWSER="$candidate"
        break
      fi
    done
  fi
fi

if [[ -z "$RESOLVED_BROWSER" ]]; then
  echo "Error: no Brave/Chromium browser found. Pass --browser /path/to/browser or --no-launch." >&2
  exit 1
fi

echo "==> Launching ${RESOLVED_BROWSER} with isolated KeePassWM Dev profile..."
nohup "$RESOLVED_BROWSER" \
  --user-data-dir="$PROFILE_DIR" \
  --disable-extensions-except="$UNPACKED_DIR" \
  --load-extension="$UNPACKED_DIR" \
  --no-first-run \
  >/dev/null 2>&1 </dev/null &
disown || true
