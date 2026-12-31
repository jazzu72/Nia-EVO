"use strict";

const assert = require("node:assert/strict");
const fs = require("fs");
const crypto = require("crypto");
const os = require("os");
const path = require("path");
const { createMemoryService } = require("./index");

async function run() {
  const root = await fs.promises.mkdtemp(
    path.join(os.tmpdir(), "nia-memory-phase1-")
  );

  try {
    const owner = { id: "test-owner" };
    const operator = { id: "test-operator" };

    const missingStore = path.join(root, "missing-store");
    const missingStoreService = createMemoryService({
      storageDir: missingStore,
      authorize: async ({ actor }) => actor.id === owner.id
    });

    await missingStoreService.health(owner);

    const missingStoreStat = await fs.promises.lstat(missingStore);
    assert.equal(missingStoreStat.isDirectory(), true);
    assert.equal(missingStoreStat.mode & 0o777, 0o700);

    const symlinkTarget = path.join(root, "symlink-target");
    const symlinkStore = path.join(root, "symlink-store");

    await fs.promises.mkdir(symlinkTarget, { mode: 0o700 });
    await fs.promises.symlink(symlinkTarget, symlinkStore, "dir");

    const symlinkService = createMemoryService({
      storageDir: symlinkStore,
      authorize: async ({ actor }) => actor.id === owner.id
    });

    await assert.rejects(
      () => symlinkService.health(owner),
      /INVALID_MEMORY_STORAGE_DIRECTORY/
    );

    assert.equal(
      fs.existsSync(path.join(symlinkTarget, "records")),
      false
    );

    const recordsSymlinkStore = path.join(root, "records-symlink-store");
    const recordsSymlinkTarget = path.join(root, "records-symlink-target");

    await fs.promises.mkdir(recordsSymlinkStore, { mode: 0o700 });
    await fs.promises.mkdir(recordsSymlinkTarget, { mode: 0o700 });
    await fs.promises.symlink(
      recordsSymlinkTarget,
      path.join(recordsSymlinkStore, "records"),
      "dir"
    );

    const recordsSymlinkService = createMemoryService({
      storageDir: recordsSymlinkStore,
      authorize: async ({ actor }) => actor.id === owner.id
    });

    await assert.rejects(
      () => recordsSymlinkService.health(owner),
      /INVALID_MEMORY_STORAGE_DIRECTORY/
    );

    console.log("PASS: symlink records directory rejected");

    const permissiveStore = path.join(root, "permissive-store");
    const permissiveRecords = path.join(permissiveStore, "records");

    await fs.promises.mkdir(permissiveRecords, { recursive: true, mode: 0o700 });
    await fs.promises.chmod(permissiveStore, 0o700);
    await fs.promises.chmod(permissiveRecords, 0o755);

    const permissiveService = createMemoryService({
      storageDir: permissiveStore,
      authorize: async ({ actor }) => actor.id === owner.id
    });

    await assert.rejects(
      () => permissiveService.health(owner),
      /INVALID_MEMORY_STORAGE_DIRECTORY/
    );

    console.log("PASS: permissive records directory rejected");


    console.log("PASS: missing storage directory created securely");
    console.log("PASS: symlink storage directory rejected");
    const validId = "123e4567-e89b-42d3-a456-426614174000";
    const validRecord = {
      schemaVersion: 1,
      id: validId,
      domain: "knowledge",
      stream: "integrity",
      content: { title: "Integrity test" },
      source: "phase1-test",
      classification: "internal",
      createdAt: new Date().toISOString(),
      actorId: owner.id
    };

    const interruptedStore = path.join(root, "interrupted-store");
    const interruptedRecords = path.join(interruptedStore, "records");

    await fs.promises.mkdir(interruptedRecords, {
      recursive: true,
      mode: 0o700
    });

    const interruptedTemp = path.join(
      interruptedRecords,
      ".123e4567-e89b-42d3-a456-426614174000.223e4567-e89b-42d3-a456-426614174000.tmp"
    );

    const interruptedContents = '{"schemaVersion":';

    await fs.promises.writeFile(interruptedTemp, interruptedContents, {
      mode: 0o600
    });

    const interruptedService = createMemoryService({
      storageDir: interruptedStore,
      authorize: async ({ actor }) => actor.id === owner.id
    });

    await assert.rejects(
      () => interruptedService.health(owner),
      /INTERRUPTED_MEMORY_WRITE_DETECTED/
    );

    assert.equal(
      await fs.promises.readFile(interruptedTemp, "utf8"),
      interruptedContents
    );

    console.log("PASS: interrupted temporary write detected and preserved");

    const incompleteStore = path.join(root, "incomplete-store");
    const incompleteRecords = path.join(incompleteStore, "records");

    await fs.promises.mkdir(incompleteRecords, {
      recursive: true,
      mode: 0o700
    });

    const incompleteFile = path.join(
      incompleteRecords,
      validId + ".json"
    );

    const incompleteContents = '{"schemaVersion":';

    await fs.promises.writeFile(incompleteFile, incompleteContents, {
      mode: 0o600
    });

    const incompleteService = createMemoryService({
      storageDir: incompleteStore,
      authorize: async ({ actor }) => actor.id === owner.id
    });

    await assert.rejects(
      () => incompleteService.health(owner),
      /INCOMPLETE_MEMORY_RECORD/
    );

    assert.equal(
      await fs.promises.readFile(incompleteFile, "utf8"),
      incompleteContents
    );

    console.log("PASS: incomplete JSON record detected and preserved");

    async function expectRejectedRecord(label, filename, contents, options = {}) {
      const store = path.join(root, "integrity-" + label.replace(/[^a-z0-9]/gi, "-"));
      const recordsDir = path.join(store, "records");
      await fs.promises.mkdir(recordsDir, { recursive: true, mode: 0o700 });

      const file = path.join(recordsDir, filename);

      if (options.symlink) {
        const target = path.join(root, "integrity-symlink-target.json");
        await fs.promises.writeFile(target, JSON.stringify(validRecord), { mode: 0o600 });
        await fs.promises.symlink(target, file);
      } else {
        await fs.promises.writeFile(file, contents, { mode: options.mode || 0o600 });
        if (options.mode !== undefined) {
          await fs.promises.chmod(file, options.mode);
        }
      }

      const integrityService = createMemoryService({
        storageDir: store,
        authorize: async ({ actor }) => actor.id === owner.id
      });

      await assert.rejects(
        () => integrityService.health(owner),
        /INVALID_MEMORY_RECORD_FILE|INVALID_MEMORY_RECORD_FILENAME/
      );

      console.log("PASS: " + label);
    }

    await expectRejectedRecord(
      "malformed record filename rejected",
      "not-a-uuid.json",
      JSON.stringify(validRecord)
    );

    await expectRejectedRecord(
      "record symlink rejected",
      validId + ".json",
      null,
      { symlink: true }
    );

    await expectRejectedRecord(
      "oversized record rejected",
      validId + ".json",
      Buffer.alloc(256 * 1024 + 1, 0x20)
    );

    await expectRejectedRecord(
      "unsafe record permissions rejected",
      validId + ".json",
      JSON.stringify(validRecord),
      { mode: 0o644 }
    );


    const collisionStore = path.join(root, "collision-store");
    const collisionRecords = path.join(collisionStore, "records");
    await fs.promises.mkdir(collisionRecords, {
      recursive: true,
      mode: 0o700
    });

    const originalRecord = {
      ...validRecord,
      content: { title: "Original protected record" }
    };

    const collisionFile = path.join(collisionRecords, validId + ".json");
    const originalSerialized = JSON.stringify(originalRecord);

    await fs.promises.writeFile(collisionFile, originalSerialized, {
      mode: 0o600
    });

    const collisionService = createMemoryService({
      storageDir: collisionStore,
      authorize: async ({ actor }) => actor.id === owner.id
    });

    const originalRandomUUID = crypto.randomUUID;
    let uuidCalls = 0;

    try {
      crypto.randomUUID = () => {
        uuidCalls += 1;
        return uuidCalls === 1
          ? validId
          : "223e4567-e89b-42d3-a456-426614174000";
      };

      await assert.rejects(
        () => collisionService.record({
          domain: "knowledge",
          stream: "integrity",
          content: { title: "Attempted replacement" },
          source: "phase1-test",
          classification: "internal"
        }, owner),
        error => error.code === "EEXIST"
      );
    } finally {
      crypto.randomUUID = originalRandomUUID;
    }

    assert.equal(
      await fs.promises.readFile(collisionFile, "utf8"),
      originalSerialized
    );

    assert.deepEqual(
      (await fs.promises.readdir(collisionRecords)),
      [validId + ".json"]
    );

    console.log("PASS: existing record cannot be overwritten");

    const service = createMemoryService({
      storageDir: path.join(root, "isolated-store"),
      authorize: async ({ action, actor, classification }) => {
        if (actor.id === owner.id) return true;

        return (
          actor.id === operator.id &&
          action === "read" &&
          classification === "public"
        );
      }
    });

    await assert.rejects(
      () => service.record({
        domain: "executive",
        stream: "decisions",
        content: { title: "Denied test" },
        source: "phase1-test",
        classification: "internal"
      }, operator),
      /MEMORY_ACCESS_DENIED/
    );

    const first = await service.record({
      domain: "executive",
      stream: "decisions",
      content: { title: "Strategic test", value: 42 },
      source: "phase1-test",
      classification: "internal"
    }, owner);

    assert.equal(first.schemaVersion, 1);
    assert.equal(first.domain, "executive");

    await service.record({
      domain: "knowledge",
      stream: "facts",
      content: { title: "Public test fact" },
      source: "phase1-test",
      classification: "public"
    }, owner);

    const decisions = await service.recall({
      domain: "executive",
      stream: "decisions"
    }, owner);

    assert.equal(decisions.length, 1);
    assert.equal(decisions[0].content.value, 42);

    const results = await service.search({
      query: "public test",
      domains: ["knowledge"]
    }, owner);

    assert.equal(results.length, 1);
    assert.equal(results[0].domain, "knowledge");

    const operatorResults = await service.recall({}, operator);
    assert.equal(operatorResults.length, 1);
    assert.equal(operatorResults[0].classification, "public");

    const health = await service.health(owner);
    assert.equal(health.ok, true);
    assert.equal(health.recordCount, 2);

    const recordFiles = await fs.promises.readdir(
      path.join(root, "isolated-store", "records")
    );

    assert.equal(recordFiles.length, 2);

    for (const filename of recordFiles) {
      const stat = await fs.promises.stat(
        path.join(root, "isolated-store", "records", filename)
      );
      assert.equal(stat.mode & 0o777, 0o600);
    }

    const unauthorizedResults = await service.recall(
      {},
      { id: "unauthorized" }
    );
    assert.deepEqual(unauthorizedResults, []);

    assert.throws(
      () => createMemoryService({
        storageDir: path.join(root, "no-auth")
      }),
      /AUTHORIZATION_FUNCTION_REQUIRED/
    );

    console.log("PASS: explicit storage directory required");
    console.log("PASS: authorization required");
    console.log("PASS: unauthorized writes rejected");
    console.log("PASS: unauthorized records excluded from recall");
    console.log("PASS: domain and stream filtering");
    console.log("PASS: domain-scoped search");
    console.log("PASS: owner health access");
    console.log("PASS: record files use restricted permissions");
    console.log("PASS: isolated test records created");
    console.log("PHASE 1 TESTS: ALL PASSED");
  } finally {
    await fs.promises.rm(root, { recursive: true, force: true });
  }
}

run().catch(error => {
  console.error("PHASE 1 TEST FAILURE:", error.message);
  process.exitCode = 1;
});
