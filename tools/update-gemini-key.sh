#!/data/data/com.termux/files/usr/bin/bash
# Rotate GEMINI_API_KEY inside secrets.enc (atomic write; prints no secrets)
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
[ -f secrets.enc ] || { echo "secrets.enc not found in $(pwd)"; exit 1; }

if [ -z "${NIA_MASTER_PASSWORD:-}" ]; then
  read -rsp "Master password for secrets.enc: " NIA_MASTER_PASSWORD; echo
  export NIA_MASTER_PASSWORD
fi
read -rsp "New Gemini key (AIza + 35 chars): " NEW_GEMINI_KEY; echo
if ! [[ "$NEW_GEMINI_KEY" =~ ^AIza[0-9A-Za-z_-]{35}$ ]]; then
  echo "Key must be AIza + 35 characters (39 total). Aborting."; exit 1
fi

backup="secrets.enc.bak-$(date +%Y%m%d-%H%M%S)"
cp -p secrets.enc "$backup"
NEW_KEY="$NEW_GEMINI_KEY" node -e '
const { updateSecret } = require("./tools/atomic-vault-secret");
const r = updateSecret({ vaultPath: "secrets.enc", masterPassword: process.env.NIA_MASTER_PASSWORD, name: "GEMINI_API_KEY", value: process.env.NEW_KEY });
console.log("updated", r.secretName);
'
unset NEW_GEMINI_KEY
echo "Backup kept at $backup (delete once the new key is verified)"
if [ "${1:-}" = "--render" ]; then
  base64 -w0 secrets.enc > secrets.enc.b64
  echo "Render base64 written to secrets.enc.b64 (mode 600). Delete it after upload."
fi
