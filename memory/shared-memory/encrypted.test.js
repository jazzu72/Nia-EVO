"use strict";

const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");

const { createMemoryService } = require("./index");

async function run() {
  const root = await fs.promises.mkdtemp(
    path.join(os.tmpdir(), "nia-encrypted-memory-")
  );

  const owner = { id: "encrypted-test-owner" };
  const key = crypto.randomBytes(32);
  let keyRequests = 0;

  const keyProvider = {
    getKey() {
      keyRequests++;
      return Buffer.from(key);
    }
  };

  const service = createMemoryService({
    storageDir: path.join(root, "encrypted-store"),
    authorize: async ({ actor }) => actor.id === owner.id,
    encryption: {
      keyProvider,
      allowLegacyPlaintext: false
    }
  });

  try {
    const secretContent = "PRIVATE_ENCRYPTED_TEST_CONTENT_7319";
    const secretSource = "PRIVATE_ENCRYPTED_TEST_SOURCE_8421";

    const created = await service.record({
      domain: "knowledge",
      stream: "encryption-test",
      content: { secret: secretContent },
      source: secretSource,
      classification: "confidential"
    }, owner);

    const recordsDir = path.join(root, "encrypted-store", "records");
    const filename = created.id + ".json";
    const recordPath = path.join(recordsDir, filename);
    const raw = await fs.promises.readFile(recordPath, "utf8");
    const envelope = JSON.parse(raw);

    assert.equal(envelope.storageVersion, 1);
    assert.equal(envelope.id, created.id);
    assert.ok(!raw.includes(secretContent));
    assert.ok(!raw.includes(secretSource));
    assert.ok(!raw.includes("secret"));
    assert.equal(
      (await fs.promises.stat(recordPath)).mode & 0o777,
      0o600
    );

    console.log("PASS: content and source encrypted at rest");

    const recalled = await service.recall({}, owner);
    assert.equal(recalled.length, 1);
    assert.equal(recalled[0].content.secret, secretContent);

    const searched = await service.search({
      query: secretContent,
      domains: ["knowledge"]
    }, owner);
    assert.equal(searched.length, 1);

    console.log("PASS: authenticated recall and search");

    const beforeUnauthorized = keyRequests;
    const denied = await service.recall({}, { id: "unauthorized-actor" });
    assert.deepEqual(denied, []);
    assert.equal(keyRequests, beforeUnauthorized);

    console.log("PASS: unauthorized actor denied before key retrieval");

    const wrongKeyService = createMemoryService({
      storageDir: path.join(root, "encrypted-store"),
      authorize: async ({ actor }) => actor.id === owner.id,
      encryption: {
        keyProvider: {
          getKey: () => crypto.randomBytes(32)
        }
      }
    });

    await assert.rejects(
      () => wrongKeyService.recall({}, owner),
      /MEMORY_RECORD_AUTHENTICATION_FAILED/
    );

    console.log("PASS: incorrect encryption key rejected");

    const tampered = { ...envelope, classification: "public" };
    await fs.promises.writeFile(
      recordPath,
      JSON.stringify(tampered),
      { mode: 0o600 }
    );

    await assert.rejects(
      () => service.recall({}, owner),
      /MEMORY_RECORD_AUTHENTICATION_FAILED/
    );

    console.log("PASS: metadata tampering rejected");

    const legacyStore = path.join(root, "legacy-store");
    const legacyService = createMemoryService({
      storageDir: legacyStore,
      authorize: async ({ actor }) => actor.id === owner.id
    });

    await legacyService.record({
      domain: "knowledge",
      stream: "legacy-test",
      content: { title: "LEGACY_PLAINTEXT_TEST" },
      source: "test",
      classification: "internal"
    }, owner);

    const encryptedLegacyReader = createMemoryService({
      storageDir: legacyStore,
      authorize: async ({ actor }) => actor.id === owner.id,
      encryption: {
        keyProvider,
        allowLegacyPlaintext: false
      }
    });

    await assert.rejects(
      () => encryptedLegacyReader.recall({}, owner),
      /PLAINTEXT_MEMORY_RECORD_REJECTED/
    );

    console.log("PASS: plaintext legacy records rejected by default");

    console.log("ENCRYPTED MEMORY TESTS: ALL PASSED");
  } finally {
    key.fill(0);
    await fs.promises.rm(root, { recursive: true, force: true });
  }
}

run().catch(error => {
  console.error("ENCRYPTED MEMORY TEST FAILURE:", error);
  process.exitCode = 1;
});
