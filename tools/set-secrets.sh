#!/usr/bin/env bash
set -e
umask 077
cd "$(dirname "$0")/.."

KEYS="GEMINI_API_KEY OPENAI_API_KEY GH_TOKEN RENDER_API_KEY RESEND_API_KEY YAHOO_PASSWORD GRANTS_GOV_PASSWORD IMAP_USER IMAP_PASSWORD"

TMP="$(mktemp "${TMPDIR:-/tmp}/.nia-newkeys.XXXXXX")"
trap 'rm -f "$TMP"' EXIT
: > "$TMP"

echo "Enter new values. Blank = skip that key. Input is hidden."
echo

for k in $KEYS; do
  printf '  %s: ' "$k"
  read -s v
  echo
  if [ -n "$v" ]; then
    printf '%s=%s\n' "$k" "$v" >> "$TMP"
  fi
  unset v
done

if [ ! -s "$TMP" ]; then
  echo "nothing to store — aborting"
  exit 0
fi

NIA_MASTER_PASSWORD="$(cat "$HOME/.nia-master")" NEWKEYS_FILE="$TMP" node -e '
const fs = require("fs"), crypto = require("crypto");
const SALT = Buffer.from("nia-capital-os-v1");
const raw = fs.readFileSync("secrets.enc");
const isB64 = !raw.includes(0) && /^[A-Za-z0-9+/=\s]+$/.test(raw.toString("ascii"));
const p = isB64 ? Buffer.from(raw.toString("ascii").replace(/\s/g,""), "base64") : raw;
const key = crypto.scryptSync(process.env.NIA_MASTER_PASSWORD, SALT, 32);
const d = crypto.createDecipheriv("aes-256-gcm", key, p.slice(0,12));
d.setAuthTag(p.slice(12,28));
let t = Buffer.concat([d.update(p.slice(28)), d.final()]).toString("utf8");

const lines = fs.readFileSync(process.env.NEWKEYS_FILE, "utf8").split("\n").filter(Boolean);
let n = 0;
for (const line of lines) {
  const i = line.indexOf("=");
  if (i < 0) continue;
  const k = line.slice(0, i), v = line.slice(i + 1);
  const re = new RegExp("^" + k + "=.*$", "m");
  t = re.test(t) ? t.replace(re, () => k + "=" + v) : t.trimEnd() + "\n" + k + "=" + v;
  n++;
}

const iv = crypto.randomBytes(12);
const c = crypto.createCipheriv("aes-256-gcm", key, iv);
const enc = Buffer.concat([c.update(Buffer.from(t)), c.final()]);
fs.writeFileSync("secrets.enc", Buffer.concat([iv, c.getAuthTag(), enc]), { mode: 0o600 });
console.log("STORED", n, "keys");
'
