"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { createOwnerMemoryRuntime } = require("./owner-runtime");
const { createConversationMemoryAdapter } = require("./conversation-adapter");

async function main() {
  const temp = fs.mkdtempSync(
    path.join(os.tmpdir(), "nia-conversation-adapter-")
  );

  let runtime;

  try {
    runtime = await createOwnerMemoryRuntime({
      request: { ownerAuthenticated: true },
      storageDir: path.join(temp, "store"),
      password: "isolated-test-password-only"
    });

    const memory = createConversationMemoryAdapter({ runtime });

    assert.equal(typeof memory.recordTurn, "function");
    assert.equal(typeof memory.recordDecision, "function");
    assert.equal(typeof memory.readRecent, "function");
    assert.equal(typeof memory.buildMemoryBlock, "function");
    console.log("PASS: legacy memory interface exposed asynchronously");

    await memory.recordTurn("user", "First test message");
    await memory.recordTurn("assistant", "Second test response", {
      test: true
    });
    await memory.recordDecision(
      "TEST_DECISION",
      "Preserve existing memory",
      { approved: false }
    );
    console.log("PASS: conversation and decision records written");

    const conversations = await memory.readRecent(
      "runtime/memory/conversations.jsonl",
      30
    );
    const decisions = await memory.readRecent(
      "runtime/memory/decisions.jsonl",
      30
    );

    assert.equal(conversations.length, 2);
    assert.equal(conversations[0].role, "user");
    assert.equal(conversations[1].role, "assistant");
    assert.deepEqual(conversations[1].meta, { test: true });
    assert.equal(decisions.length, 1);
    assert.equal(decisions[0].kind, "TEST_DECISION");
    console.log("PASS: stream separation and chronological recall");

    const block = await memory.buildMemoryBlock(30);
    assert.ok(block.includes("First test message"));
    assert.ok(block.includes("Second test response"));
    assert.ok(block.includes("Preserve existing memory"));
    assert.ok(block.includes("RECENT CONVERSATION"));
    assert.ok(block.includes("RECENT DECISIONS"));
    console.log("PASS: legacy memory-block formatting preserved");

    const empty = await memory.buildMemoryBlock(0);
    assert.ok(empty.includes("RECENT CONVERSATION"));
    console.log("PASS: default memory window preserved");

    await assert.rejects(
      memory.readRecent("runtime/memory/unknown.jsonl", 30),
      /UNSUPPORTED_LEGACY_MEMORY_STREAM/
    );
    console.log("PASS: unsupported legacy paths rejected");

    const recordsDirectory = path.join(
      temp, "store", "records", "records"
    );
    const files = fs.readdirSync(recordsDirectory);
    assert.equal(files.length, 3);

    for (const file of files) {
      const raw = fs.readFileSync(
        path.join(recordsDirectory, file), "utf8"
      );
      assert.ok(!raw.includes("First test message"));
      assert.ok(!raw.includes("Preserve existing memory"));
    }
    console.log("PASS: conversation content encrypted at rest");

    runtime.close();
    runtime = null;
    console.log("PASS: isolated runtime closed");

    console.log("CONVERSATION ADAPTER TESTS: ALL PASSED");
  } finally {
    if (runtime) runtime.close();
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

main().catch(error => {
  console.error("CONVERSATION ADAPTER TEST FAILURE:", error.message);
  process.exitCode = 1;
});
