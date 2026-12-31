#!/usr/bin/env bash
# Safely extracts a Chromium extension zip and signs it as a side-by-side KeePassWM Preview .crx.
# Usage: CHROMIUM_PREVIEW_SIGNING_KEY=<PEM> scripts/sign-preview.sh --zip <chromium-zip> --build-number <N> --out <out-dir> [--pr <PR#>] [--sha <sha>] [--chrome <bin>]
set -euo pipefail
umask 077

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PACK_SCRIPT="${SCRIPT_DIR}/pack-crx.mjs"

ZIP_PATH=""
BUILD_NUMBER=""
OUT_DIR=""
PR_NUMBER=""
COMMIT_SHA=""
CHROME_BIN=""
UNAUDITED=0

require_value() {
  if [[ $# -lt 2 || -z "$2" ]]; then
    echo "Error: $1 requires a value." >&2
    exit 1
  fi
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --zip)
      require_value "$1" "${2-}"
      ZIP_PATH="$2"
      shift 2
      ;;
    --build-number)
      require_value "$1" "${2-}"
      BUILD_NUMBER="$2"
      shift 2
      ;;
    --out)
      require_value "$1" "${2-}"
      OUT_DIR="$2"
      shift 2
      ;;
    --pr)
      require_value "$1" "${2-}"
      PR_NUMBER="$2"
      shift 2
      ;;
    --sha)
      require_value "$1" "${2-}"
      COMMIT_SHA="$2"
      shift 2
      ;;
    --chrome)
      require_value "$1" "${2-}"
      CHROME_BIN="$2"
      shift 2
      ;;
    --unaudited)
      UNAUDITED=1
      shift
      ;;
    -h | --help)
      echo "Usage: CHROMIUM_PREVIEW_SIGNING_KEY=<PEM> $0 --zip <chromium-zip> --build-number <N> --out <out-dir> [--pr <PR#>] [--sha <sha>] [--unaudited] [--chrome <bin>]"
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      exit 1
      ;;
  esac
done

if [[ -z "${CHROMIUM_PREVIEW_SIGNING_KEY:-}" ]]; then
  echo "::error::Missing CHROMIUM_PREVIEW_SIGNING_KEY. Run scripts/generate-signing-key.sh --preview." >&2
  exit 1
fi

if [[ -z "$ZIP_PATH" || -z "$BUILD_NUMBER" || -z "$OUT_DIR" ]]; then
  echo "Error: --zip, --build-number, and --out are required." >&2
  exit 1
fi

if [[ ! -f "$ZIP_PATH" || -L "$ZIP_PATH" ]]; then
  echo "Error: --zip must be an existing regular file (not a symlink): $ZIP_PATH" >&2
  exit 1
fi

if [[ ! "$BUILD_NUMBER" =~ ^[1-9][0-9]*$ ]] || (( ${#BUILD_NUMBER} > 5 || 10#$BUILD_NUMBER < 1 || 10#$BUILD_NUMBER > 65535 )); then
  echo "Error: --build-number must be an integer between 1 and 65535." >&2
  exit 1
fi

if [[ -n "$PR_NUMBER" && ! "$PR_NUMBER" =~ ^[1-9][0-9]*$ ]]; then
  echo "Error: --pr must be a positive integer." >&2
  exit 1
fi

if [[ -n "$COMMIT_SHA" && ! "$COMMIT_SHA" =~ ^[0-9a-fA-F]{7,40}$ ]]; then
  echo "Error: --sha must be 7 to 40 hexadecimal characters." >&2
  exit 1
fi

WORK_DIR="$(mktemp -d)"
chmod 700 "$WORK_DIR"
trap 'rm -rf "$WORK_DIR"' EXIT

EXT_DIR="${WORK_DIR}/ext"
KEY_DIR="${WORK_DIR}/key"
mkdir -m 700 "$EXT_DIR" "$KEY_DIR"

# Persist the key and scrub it from the process environment before invoking python3 on untrusted zip data.
KEY_FILE="${KEY_DIR}/preview.pem"
(umask 077 && printf '%s\n' "$CHROMIUM_PREVIEW_SIGNING_KEY" > "$KEY_FILE")
unset CHROMIUM_PREVIEW_SIGNING_KEY

BASE_VERSION="$(python3 -I - "$ZIP_PATH" "$EXT_DIR" <<'PY'
import json
import os
import posixpath
import re
import stat
import sys
import unicodedata
import zipfile

MAX_FILES = 500
MAX_BYTES = 25 * 1024 * 1024
MAX_MANIFEST_BYTES = 1 * 1024 * 1024
CHUNK_SIZE = 65536
DRIVE_RE = re.compile(r"^[A-Za-z]:")
BASE_VERSION_RE = re.compile(r"^\d+\.\d+\.\d+$")
MIN_CHROME_VERSION_RE = re.compile(r"^\d+(?:\.\d+)*$")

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

zip_path = sys.argv[1]
extract_dir = os.path.realpath(sys.argv[2])

if os.path.islink(zip_path) or not os.path.isfile(zip_path):
    sys.exit("Archive is not a regular file")
if os.path.getsize(zip_path) > MAX_BYTES:
    sys.exit(f"Compressed archive exceeds {MAX_BYTES} bytes")

files = set()
dirs = set()
seen_folded = set()
parent_dirs_folded = set()
file_folded = set()
total_bytes = 0
manifest_bytes = None

try:
    with zipfile.ZipFile(zip_path, "r") as zf:
        infos = zf.infolist()
        if len(infos) > MAX_FILES:
            raise ValueError(f"Archive has {len(infos)} entries (max {MAX_FILES})")

        # Validate metadata and collisions across the whole archive before extracting.
        plan = []
        for info in infos:
            if info.flag_bits & 0x1:
                raise ValueError(f"Encrypted archive entry rejected: {info.filename!r}")
            mode = (info.external_attr >> 16) & 0xFFFF
            ftype = stat.S_IFMT(mode)
            if ftype != 0 and ftype not in (stat.S_IFREG, stat.S_IFDIR):
                raise ValueError(f"Symlink or special entry rejected: {info.filename!r}")
            is_dir = info.is_dir() or (ftype == stat.S_IFDIR)
            norm = normalize_entry_path(info.filename, is_dir)
            folded = fold_key(norm)
            if folded in seen_folded:
                raise ValueError(f"Duplicate or case-colliding archive entry: {norm!r}")
            seen_folded.add(folded)

            if info.file_size < 0 or info.file_size > MAX_BYTES:
                raise ValueError(f"Entry exceeds size limit: {norm!r}")

            parts = norm.split("/")
            for i in range(1, len(parts)):
                parent_dirs_folded.add(fold_key("/".join(parts[:i])))

            if is_dir:
                dirs.add(norm)
                parent_dirs_folded.add(folded)
            else:
                files.add(norm)
                file_folded.add(folded)
            plan.append((info, norm, is_dir))

        if files & dirs or file_folded & parent_dirs_folded:
            raise ValueError("Path collision between file and directory entries")

        for info, norm, is_dir in plan:
            dest = os.path.join(extract_dir, *norm.split("/"))
            dest_real = os.path.realpath(dest)
            if os.path.commonpath([extract_dir, dest_real]) != extract_dir or dest_real == extract_dir:
                raise ValueError(f"Archive entry escapes extract root: {norm!r}")

            if is_dir:
                os.makedirs(dest, mode=0o700, exist_ok=True)
                continue

            os.makedirs(os.path.dirname(dest), mode=0o700, exist_ok=True)
            chunks = [] if norm == "manifest.json" else None
            entry_bytes = 0
            flags = os.O_WRONLY | os.O_CREAT | os.O_EXCL
            if hasattr(os, "O_NOFOLLOW"):
                flags |= os.O_NOFOLLOW
            fd = os.open(dest, flags, 0o600)
            try:
                with os.fdopen(fd, "wb") as out_fh:
                    with zf.open(info, "r") as stream:
                        while True:
                            chunk = stream.read(CHUNK_SIZE)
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
                            out_fh.write(chunk)
            except Exception:
                raise
            if chunks is not None:
                manifest_bytes = b"".join(chunks)

    if manifest_bytes is None:
        raise ValueError("Missing manifest.json")

    manifest = json.loads(
        manifest_bytes.decode("utf-8"),
        object_pairs_hook=no_dup_pairs_hook,
        parse_constant=reject_constant,
    )
    if not isinstance(manifest, dict):
        raise ValueError("manifest.json root must be an object")
    mv = manifest.get("manifest_version")
    if type(mv) is not int or mv != 3:
        raise ValueError(f"Expected manifest_version 3, got {mv!r}")
    version = manifest.get("version")
    if not isinstance(version, str) or not BASE_VERSION_RE.fullmatch(version):
        raise ValueError(f"Invalid base version in manifest.json: {version!r}")
    min_chrome = manifest.get("minimum_chrome_version")
    if not isinstance(min_chrome, str) or not MIN_CHROME_VERSION_RE.fullmatch(min_chrome):
        raise ValueError(f"Invalid minimum_chrome_version in manifest.json: {min_chrome!r}")
except (OSError, ValueError, UnicodeDecodeError, zipfile.BadZipFile) as exc:
    sys.exit(f"Invalid preview archive: {exc}")

print(version)
PY
)"

LABEL_PARTS=()
if [[ -n "$PR_NUMBER" ]]; then
  LABEL_PARTS+=("PR #${PR_NUMBER}")
fi
if [[ -n "$COMMIT_SHA" ]]; then
  LABEL_PARTS+=("${COMMIT_SHA:0:7}")
fi
if [[ "$UNAUDITED" -eq 1 ]]; then
  if [[ ${#LABEL_PARTS[@]} -eq 0 ]]; then
    LABEL_PARTS+=("preview.${BUILD_NUMBER}")
  fi
  LABEL_PARTS+=("UNAUDITED")
fi

VERSION_NAME=""
if [[ ${#LABEL_PARTS[@]} -gt 0 ]]; then
  JOINED="${LABEL_PARTS[0]}"
  for part in "${LABEL_PARTS[@]:1}"; do
    JOINED="${JOINED} · ${part}"
  done
  VERSION_NAME="${BASE_VERSION} (${JOINED})"
  if [[ "${#VERSION_NAME}" -gt 80 ]]; then
    if [[ "$UNAUDITED" -eq 1 ]]; then
      SUFFIX=" · UNAUDITED)"
      KEEP_LEN=$(( 80 - ${#SUFFIX} ))
      VERSION_NAME="${VERSION_NAME:0:KEEP_LEN}${SUFFIX}"
    else
      VERSION_NAME="${VERSION_NAME:0:80}"
    fi
  fi
fi

PACK_ARGS=(
  "$PACK_SCRIPT"
  --preview
  --dir "$EXT_DIR"
  --key "$KEY_FILE"
  --build-number "$BUILD_NUMBER"
  --out "$OUT_DIR"
)
if [[ -n "$VERSION_NAME" ]]; then
  PACK_ARGS+=(--version-name "$VERSION_NAME")
fi
if [[ -n "$CHROME_BIN" ]]; then
  PACK_ARGS+=(--chrome "$CHROME_BIN")
fi

node "${PACK_ARGS[@]}"
