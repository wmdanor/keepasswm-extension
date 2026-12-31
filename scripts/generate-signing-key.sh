#!/usr/bin/env bash
# Creates the key that signs the extension for Chromium-based browsers.
# Run it once, on your own computer. Whoever has this key can publish updates.
set -euo pipefail
umask 077

REPO="wmdanor/keepasswm-extension"
MODE="release"
ENV_NAME="release"
SECRET_NAME="CHROMIUM_SIGNING_KEY"
KEY_FILE="${XDG_CONFIG_HOME:-$HOME/.config}/keepasswm-signing/chromium-extension.pem"

case "${1:-}" in
  "") ;;
  --preview)
    if [[ $# -gt 1 ]]; then
      echo "Unknown option: $2" >&2
      exit 1
    fi
    MODE="preview"
    ENV_NAME="preview"
    SECRET_NAME="CHROMIUM_PREVIEW_SIGNING_KEY"
    KEY_FILE="${XDG_CONFIG_HOME:-$HOME/.config}/keepasswm-signing/chromium-extension-preview.pem"
    ;;
  -h | --help)
    echo "Usage: $0 [--preview]"
    echo ""
    echo "Creates $KEY_FILE, stores it as a secret"
    echo "in the 'release' environment of $REPO, and prints the public key."
    echo "With --preview, uses chromium-extension-preview.pem and stores"
    echo "CHROMIUM_PREVIEW_SIGNING_KEY in the 'preview' environment instead."
    echo "Both environments only run on the main branch."
    echo "An existing key is kept, so it is safe to run this again."
    exit 0
    ;;
  *)
    echo "Unknown option: $1" >&2
    exit 1
    ;;
esac

for tool in openssl gh sha256sum cut tr; do
  if ! command -v "$tool" >/dev/null; then
    echo "Error: '$tool' is needed but not installed." >&2
    exit 1
  fi
done

if [[ "$(gh api "repos/$REPO" --jq .visibility)" != "public" ]]; then
  echo "Error: $REPO must be public first. Browsers cannot download updates from a private one." >&2
  exit 1
fi

if [[ ! -f "$KEY_FILE" ]]; then
  mkdir -p "$(dirname "$KEY_FILE")"
  openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 -out "$KEY_FILE.new" 2>/dev/null
  mv "$KEY_FILE.new" "$KEY_FILE"
fi

echo "Setting up the '$ENV_NAME' environment of $REPO..."
gh api -X PUT "repos/$REPO/environments/$ENV_NAME" --silent \
  -F "reviewers=null" \
  -F "deployment_branch_policy[protected_branches]=false" \
  -F "deployment_branch_policy[custom_branch_policies]=true"
POLICIES="repos/$REPO/environments/$ENV_NAME/deployment-branch-policies"
# Only main may use the key. Its rules require a pull request, and merging a pull request is the approval
gh api "$POLICIES" --jq '.branch_policies[] | select(.type != "branch" or .name != "main") | .id' |
  while read -r id; do
    gh api -X DELETE "$POLICIES/$id" --silent
  done
if [[ "$(gh api "$POLICIES" --jq '[.branch_policies[] | select(.type == "branch" and .name == "main")] | length')" -eq 0 ]]; then
  gh api -X POST "$POLICIES" --silent -f "name=main" -f "type=branch"
fi
gh secret set "$SECRET_NAME" --env "$ENV_NAME" --repo "$REPO" <"$KEY_FILE"

echo ""
echo "Private key: $KEY_FILE"
echo "Back it up somewhere safe and never share it. Without it, installed copies cannot be updated."
echo ""
PUBLIC_KEY="$(openssl pkey -in "$KEY_FILE" -pubout -outform DER | base64 | tr -d '\n')"
if [[ "$MODE" == "preview" ]]; then
  PREVIEW_EXTENSION_ID="$(openssl pkey -in "$KEY_FILE" -pubout -outform DER | sha256sum | cut -c1-32 | tr '0-9a-f' 'a-p')"
  echo "PREVIEW_PUBLIC_KEY=$PUBLIC_KEY"
  echo "PREVIEW_EXTENSION_ID=$PREVIEW_EXTENSION_ID"
else
  echo "Public key, for scripts/manifest.mjs:"
  echo "$PUBLIC_KEY"
fi
