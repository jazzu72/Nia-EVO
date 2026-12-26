"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const assert = require("node:assert/strict");

const {
  provisionMemoryPassword,
  decryptVault,
  readSecureVault
} = require("../../tools/atomic-vault-secret");

const root = fs.mkdtempSync(
  path.join(os.tmpdir(), "nia-atomic-vault-test-")
);
const vault = path.join(root, "secrets.enc");
const master = "isolated-test-master-password";
const original = [
  "GEMINI_API_KEY=test-provider-value",
  "NIA_OWNER_AUTH_TOKEN=test-owner-token",
  "EXISTING_SETTING=preserve-me",
  ""
].join("\n");

function writeFixture(contents, mode = 0o600) {
  const encrypted = require("../../tools/atomic-vault-secret")
    .encryptVault(contents, master);
  fs.writeFileSync(vault, encrypted, { mode });
  fs.chmodSync(vault, mode);
}

function report(message) {
  console.log("PASS: " + message);
}

try {
  writeFixture(original);

  const result = provisionMemoryPassword({
    vaultPath: vault,
    masterPassword: master
  });

  assert.equal(result.updated, true);
  assert.equal(result.secretName, "NIA_MEMORY_KEY_PASSWORD");

  const updated = decryptVault(readSecureVault(vault), master);
  assert.match(updated, /^GEMINI_API_KEY=test-provider-value$/m);
  assert.match(updated, /^NIA_OWNER_AUTH_TOKEN=test-owner-token$/m);
  assert.match(updated, /^EXISTING_SETTING=preserve-me$/m);

  const match = updated.match(/^NIA_MEMORY_KEY_PASSWORD=(.+)$/m);
  assert.ok(match);
  assert.match(match[1], /^[A-Za-z0-9_-]{43}$/);
  assert.equal(updated.split("NIA_MEMORY_KEY_PASSWORD=").length - 1, 1);
  report("generated dedicated password and preserved existing entries");

  assert.equal(fs.statSync(vault).mode & 0o777, 0o600);
  report("replacement vault permissions remain 0600");

  const beforeWrongPassword = fs.readFileSync(vault);
  assert.throws(
    () => provisionMemoryPassword({
      vaultPath: vault,
      masterPassword: "incorrect-password"
    }),
    /VAULT_AUTHENTICATION_FAILED/
  );
  assert.deepEqual(fs.readFileSync(vault), beforeWrongPassword);
  report("incorrect master password leaves vault unchanged");

  writeFixture(
    original +
    "NIA_MEMORY_KEY_PASSWORD=first\n" +
    "NIA_MEMORY_KEY_PASSWORD=second\n",
    0o600
  );
  const beforeDuplicate = fs.readFileSync(vault);
  assert.throws(
    () => provisionMemoryPassword({
      vaultPath: vault,
      masterPassword: master
    }),
    /DUPLICATE_SECRET_ENTRY/
  );
  assert.deepEqual(fs.readFileSync(vault), beforeDuplicate);
  report("duplicate target entry rejected without modifying vault");

  writeFixture(original, 0o644);
  assert.throws(
    () => provisionMemoryPassword({
      vaultPath: vault,
      masterPassword: master
    }),
    /VAULT_FILE_UNSAFE/
  );
  report("insecure vault permissions rejected");

  fs.unlinkSync(vault);
  const outside = path.join(root, "outside.enc");
  writeFixtureAt(outside, original);
  fs.symlinkSync(outside, vault);

  assert.throws(
    () => provisionMemoryPassword({
      vaultPath: vault,
      masterPassword: master
    }),
    /VAULT_FILE_UNSAFE/
  );
  report("symbolic-link vault rejected");

  function writeFixtureAt(file, contents) {
    const encrypted = require("../../tools/atomic-vault-secret")
      .encryptVault(contents, master);
    fs.writeFileSync(file, encrypted, { mode: 0o600 });
    fs.chmodSync(file, 0o600);
  }

  console.log("ATOMIC VAULT SECRET TESTS: ALL PASSED");
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
