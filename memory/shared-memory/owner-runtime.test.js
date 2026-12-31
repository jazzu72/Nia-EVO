"use strict";

const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");

const {
  OWNER_ACTOR,
  createOwnerMemoryRuntime,
  resolveOwnerActor
} = require("./owner-runtime");

async function run() {
  const root = await fs.promises.mkdtemp(
    path.join(os.tmpdir(), "nia-owner-memory-runtime-")
  );

  const storageDir = path.join(root, "isolated-store");
  const password = "isolated-test-password-not-for-production";
  const secretContent = "OWNER_RUNTIME_ENCRYPTION_TEST_7319";
  const secretSource = "OWNER_RUNTIME_SOURCE_TEST_8421";

  let runtime;

  try {
    assert.throws(
      () => resolveOwnerActor({ ownerAuthenticated: false }),
      /OWNER_AUTH_REQUIRED/
    );

    assert.equal(
      resolveOwnerActor({ ownerAuthenticated: true }).id,
      OWNER_ACTOR.id
    );

    console.log("PASS: fixed owner actor requires authenticated request");

    runtime = await createOwnerMemoryRuntime({
      request: { ownerAuthenticated: true },
      storageDir,
      password
    });

    const created = await runtime.service.record({
      domain: "conversation",
      stream: "owner-runtime-test",
      content: { message: secretContent },
      source: secretSource,
      classification: "confidential"
    }, runtime.actor);

    assert.equal(created.actorId, OWNER_ACTOR.id);

    const recordPath = path.join(
      storageDir,
      "records",
      "records",
      created.id + ".json"
    );

    const raw = await fs.promises.readFile(recordPath, "utf8");
    const envelope = JSON.parse(raw);

    assert.equal(envelope.storageVersion, 1);
    assert.ok(!raw.includes(secretContent));
    assert.ok(!raw.includes(secretSource));
    assert.equal(
      (await fs.promises.stat(recordPath)).mode & 0o777,
      0o600
    );

    console.log("PASS: owner record encrypted at rest with restricted permissions");

    const recalled = await runtime.service.recall({
      domain: "conversation",
      stream: "owner-runtime-test"
    }, runtime.actor);

    assert.equal(recalled.length, 1);
    assert.equal(recalled[0].content.message, secretContent);

    const searched = await runtime.service.search({
      query: secretContent,
      domains: ["conversation"]
    }, runtime.actor);

    assert.equal(searched.length, 1);

    console.log("PASS: encrypted owner recall and search");

    await assert.rejects(
      () => runtime.service.record({
        domain: "conversation",
        stream: "owner-runtime-test",
        content: { message: "UNAUTHORIZED_WRITE" },
        source: "authorization-test",
        classification: "internal"
      }, { id: "unauthorized-actor" }),
      /MEMORY_ACCESS_DENIED/
    );

    assert.deepEqual(
      await runtime.service.recall({}, { id: "unauthorized-actor" }),
      []
    );

    await assert.rejects(
      () => runtime.service.health({ id: "unauthorized-actor" }),
      /MEMORY_ACCESS_DENIED/
    );

    console.log("PASS: unauthorized actor cannot write, recall, or inspect health");

    const health = await runtime.service.health(runtime.actor);
    assert.equal(health.ok, true);
    assert.equal(health.recordCount, 1);

    console.log("PASS: owner health reports structural record count");

    runtime.close();
    runtime.close();
    runtime = null;

    console.log("PASS: runtime close is safe to call more than once");

    await assert.rejects(
      () => createOwnerMemoryRuntime({
        request: { ownerAuthenticated: true },
        storageDir,
        password: "incorrect-test-password"
      })
    );

    console.log("PASS: incorrect password cannot reopen the key store");

    runtime = await createOwnerMemoryRuntime({
      request: { ownerAuthenticated: true },
      storageDir,
      password
    });

    const afterReopen = await runtime.service.recall({
      stream: "owner-runtime-test"
    }, runtime.actor);

    assert.equal(afterReopen.length, 1);
    assert.equal(afterReopen[0].content.message, secretContent);

    console.log("PASS: encrypted memory survives close and reopen");

    runtime.close();
    runtime = null;

    console.log("OWNER MEMORY RUNTIME TESTS: ALL PASSED");
  } finally {
    if (runtime) runtime.close();
    await fs.promises.rm(root, { recursive: true, force: true });
  }
}

run().catch(error => {
  console.error("OWNER MEMORY RUNTIME TEST FAILURE:", error);
  process.exitCode = 1;
});
