"use strict";

const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");

const { createMemoryService } = require("./index");
const { createCompatibilityAdapters } = require("./compatibility");

async function run() {
  const root = await fs.promises.mkdtemp(
    path.join(os.tmpdir(), "nia-memory-phase2-")
  );

  try {
    const owner = { id: "phase2-test-owner" };
    const authorizationCalls = [];

    const service = createMemoryService({
      storageDir: path.join(root, "isolated-store"),
      authorize: async request => {
        authorizationCalls.push(request);
        return request.actor.id === owner.id;
      }
    });

    const adapters = createCompatibilityAdapters({
      service,
      resolveActor: async () => owner
    });

    assert.equal(typeof adapters.operational.append, "function");
    assert.equal(typeof adapters.operational.read, "function");
    assert.equal(typeof adapters.memoryEngine.addMemory, "function");
    assert.equal(typeof adapters.memoryEngine.searchMemory, "function");
    assert.equal(typeof adapters.memoryEngine.allMemory, "function");
    assert.equal(typeof adapters.knowledgeEngine.addMemory, "function");
    assert.equal(typeof adapters.knowledgeEngine.search, "function");
    assert.equal(typeof adapters.knowledgeEngine.recent, "function");
    assert.equal(adapters.operational.write, undefined);

    console.log("PASS: compatibility interfaces are exposed without overwrite semantics");

    const operationalEntry = await adapters.operational.append(
      "phase2-test-log",
      { event: "test-event" }
    );

    assert.equal(operationalEntry.event, "test-event");
    assert.equal(typeof operationalEntry.timestamp, "number");

    const operationalHistory = await adapters.operational.read(
      "phase2-test-log"
    );

    assert.equal(operationalHistory.length, 1);
    assert.equal(operationalHistory[0].event, "test-event");

    console.log("PASS: operational append and chronological read");

    const normalEntry = await adapters.memoryEngine.addMemory({
      title: "Normal default",
      content: "shared adapter test"
    });

    assert.equal(normalEntry.importance, "normal");
    assert.equal(normalEntry.category, "general");

    const mediumEntry = await adapters.knowledgeEngine.addMemory({
      title: "Medium default",
      content: "second shared adapter test"
    });

    assert.equal(mediumEntry.importance, "medium");

    console.log("PASS: legacy knowledge defaults preserved");

    const all = await adapters.memoryEngine.allMemory();
    assert.equal(all.length, 2);

    const search = await adapters.memoryEngine.searchMemory(
      "shared adapter"
    );

    assert.equal(search.length, 2);

    const recent = await adapters.knowledgeEngine.recent();
    assert.equal(recent.length, 2);
    assert.equal(recent[0].title, "Normal default");

    console.log("PASS: knowledge recall, search, and recent");

    assert.ok(authorizationCalls.length >= 7);
    assert.ok(
      authorizationCalls.every(call => call.actor.id === owner.id)
    );

    console.log("PASS: actor propagated to shared-service authorization");

    const deniedAdapters = createCompatibilityAdapters({
      service,
      resolveActor: async () => ({ id: "unauthorized-test-actor" })
    });

    await assert.rejects(
      () => deniedAdapters.operational.append(
        "denied-test-log",
        { event: "must-not-write" }
      ),
      /MEMORY_ACCESS_DENIED/
    );

    console.log("PASS: unauthorized writes rejected");

    const afterDeniedWrite = await adapters.operational.read(
      "denied-test-log"
    );

    assert.deepEqual(afterDeniedWrite, []);

    console.log("PASS: rejected writes leave no record");

    assert.throws(
      () => createCompatibilityAdapters({ service }),
      /MEMORY_ACTOR_RESOLVER_REQUIRED/
    );

    await assert.rejects(
      () => adapters.operational.append("invalid", "not-an-object"),
      /INVALID_OPERATIONAL_MEMORY_ENTRY/
    );

    console.log("PASS: missing actor resolver and invalid entries rejected");

    const recordsDir = path.join(
      root,
      "isolated-store",
      "records"
    );

    const files = await fs.promises.readdir(recordsDir);
    assert.equal(files.length, 3);

    console.log("PASS: isolated test store contains expected records");
    console.log("PHASE 2 COMPATIBILITY TESTS: ALL PASSED");
  } finally {
    await fs.promises.rm(root, {
      recursive: true,
      force: true
    });
  }
}

run().catch(error => {
  console.error("PHASE 2 TEST FAILURE:", error);
  process.exitCode = 1;
});
