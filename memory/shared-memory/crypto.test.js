"use strict";

const assert = require("node:assert/strict");
const crypto = require("crypto");
const {
  createKeyEnvelope,
  unwrapKeyEnvelope,
  encrypt,
  decrypt
} = require("./crypto");

function run() {
  const password = "isolated-test-password";
  const wrongPassword = "incorrect-test-password";
  const aad = "conversation:test-record-001";
  const original = JSON.stringify({
    message: "Nia memory encryption verification",
    classification: "confidential"
  });

  const envelope = createKeyEnvelope(password);
  const key = unwrapKeyEnvelope(envelope, password);

  assert.equal(key.length, 32);
  assert.notEqual(envelope.ciphertext, key.toString("base64"));
  console.log("PASS: random data key securely wrapped");

  assert.throws(
    () => unwrapKeyEnvelope(envelope, wrongPassword),
    /MEMORY_KEY_AUTHENTICATION_FAILED/
  );
  console.log("PASS: incorrect password rejected");

  const encrypted = encrypt(original, key, aad);
  assert.notEqual(encrypted.ciphertext, Buffer.from(original).toString("base64"));
  assert.equal(decrypt(encrypted, key, aad), original);
  console.log("PASS: AES-256-GCM encryption and decryption");

  assert.throws(
    () => decrypt(encrypted, key, "different-record"),
    /MEMORY_RECORD_AUTHENTICATION_FAILED/
  );
  console.log("PASS: authenticated metadata tampering rejected");

  const altered = { ...encrypted, tag: crypto.randomBytes(16).toString("base64") };
  assert.throws(
    () => decrypt(altered, key, aad),
    /MEMORY_RECORD_AUTHENTICATION_FAILED/
  );
  console.log("PASS: ciphertext authentication failure rejected");

  const second = encrypt(original, key, aad);
  assert.notEqual(encrypted.iv, second.iv);
  console.log("PASS: fresh IV generated for each encryption");

  key.fill(0);
  console.log("MEMORY CRYPTO TESTS: ALL PASSED");
}

try {
  run();
} catch (error) {
  console.error("MEMORY CRYPTO TEST FAILURE:", error.message);
  process.exitCode = 1;
}
