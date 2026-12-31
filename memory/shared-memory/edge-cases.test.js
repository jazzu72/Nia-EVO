"use strict";

const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { createMemoryService } = require("./index");

async function run() {
  const root = await fs.promises.mkdtemp(
    path.join(os.tmpdir(), "nia-memory-edge-")
  );

  const sharedKey = crypto.randomBytes(32);
  const originalKey = Buffer.from(sharedKey);

  try {
    const sharedService = createMemoryService({
      storageDir: path.join(root, "shared-key-store"),
      authorize: async () => true,
      encryption: {
        keyProvider: {
          getKey: () => sharedKey
        }
      }
    });

    await sharedService.record({
      domain: "knowledge",
      stream: "buffer-ownership",
      content: { result: "PROVIDER_BUFFER_PRESERVED" },
      source: "isolated-test",
      classification: "confidential"
    }, { id: "owner" });

    assert.deepEqual(sharedKey, originalKey);
    console.log("PASS: provider-owned key buffer remains unchanged");

    const recordsDir = path.join(root, "health-store");
    let keyRequests = 0;

    const healthService = createMemoryService({
      storageDir: recordsDir,
      authorize: async ({ action, actor }) => {
        if (action === "record") return actor.id === "writer";
        if (action === "health") return actor.id === "health-only";
        return false;
      },
      encryption: {
        keyProvider: {
          getKey() {
            keyRequests++;
            return Buffer.from(originalKey);
          }
        }
      }
    });

    await healthService.record({
      domain: "knowledge",
      stream: "health-count",
      content: { value: "PRIVATE_RECORD" },
      source: "isolated-test",
      classification: "restricted"
    }, { id: "writer" });

    keyRequests = 0;

    const health = await healthService.health({ id: "health-only" });

    assert.equal(health.ok, true);
    assert.equal(health.recordCount, 1);
    assert.equal(keyRequests, 0);

    console.log("PASS: health-only actor counts encrypted records");
    console.log("PASS: health check does not retrieve encryption key");

    const deniedRecords = await healthService.recall(
      {},
      { id: "health-only" }
    );
    assert.deepEqual(deniedRecords, []);

    console.log("PASS: health permission does not grant record access");
    console.log("MEMORY EDGE-CASE TESTS: ALL PASSED");
  } finally {
    sharedKey.fill(0);
    originalKey.fill(0);
    await fs.promises.rm(root, { recursive: true, force: true });
  }
}

run().catch(error => {
  console.error("MEMORY EDGE-CASE TEST FAILURE:", error);
  process.exitCode = 1;
});
