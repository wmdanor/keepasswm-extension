#!/usr/bin/env bash
# Signs the Chromium package of a release and adds the result to its checksums. CI runs this too, with a throwaway key.
# Usage: CHROMIUM_SIGNING_KEY=<PEM> scripts/sign-release.sh TAG RELEASE_ASSETS_DIR OUTPUT_DIR
set -euo pipefail

TAG="$1"
ASSETS="$(realpath "$2")"
OUT="$(realpath -m "$3")"
cd "$(dirname "${BASH_SOURCE[0]}")/.."

if [[ -z "${CHROMIUM_SIGNING_KEY:-}" ]]; then
  echo "::error::The release environment has no signing key. Run scripts/generate-signing-key.sh." >&2
  exit 1
fi

(cd "$ASSETS" && sha256sum -c SHA256SUMS.txt)
rm -rf dist/chromium
mkdir -p dist/chromium
unzip -q "$ASSETS/keepasswm-chromium-$TAG.zip" -d dist/chromium

KEY_DIR="$(mktemp -d)"
trap 'rm -rf "$KEY_DIR"' EXIT
(umask 077 && printf '%s\n' "$CHROMIUM_SIGNING_KEY" > "$KEY_DIR/key.pem")
unset CHROMIUM_SIGNING_KEY
node scripts/pack-crx.mjs --key "$KEY_DIR/key.pem" --tag "$TAG" --out "$OUT"
(cd "$OUT" && sha256sum "keepasswm-chromium-$TAG.crx" updates.xml) >> "$ASSETS/SHA256SUMS.txt"
