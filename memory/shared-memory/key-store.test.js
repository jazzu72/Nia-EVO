"use strict";

const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { createStore } = require("./key-store");

async function run() {
  const root = await fs.promises.mkdtemp(
    path.join(os.tmpdir(), "nia-memory-key-test-")
  );

  try {
    const directory = path.join(root, "keys");
    const password = "isolated-key-store-test-password";

    const first = await createStore({ directory, password });
    const originalKey = first.getKey();

    assert.equal(originalKey.length, 32);

    const keyFile = path.join(directory, "memory-key.json");
    const fileStat = await fs.promises.stat(keyFile);
    const dirStat = await fs.promises.stat(directory);

    assert.equal(fileStat.mode & 0o777, 0o600);
    assert.equal(dirStat.mode & 0o777, 0o700);

    console.log("PASS: wrapped key persisted with restricted permissions");

    first.close();

    const second = await createStore({ directory, password });
    const restoredKey = second.getKey();

    assert.deepEqual(restoredKey, originalKey);
    console.log("PASS: existing key restored consistently");
    const raceDirectory = path.join(root, "concurrent");
    const [raceA, raceB] = await Promise.all([
      createStore({ directory: raceDirectory, password }),
      createStore({ directory: raceDirectory, password })
    ]);

    const raceKeyA = raceA.getKey();
    const raceKeyB = raceB.getKey();

    assert.deepEqual(raceKeyA, raceKeyB);
    assert.equal(
      (await fs.promises.readdir(raceDirectory)).filter(
        name => name === "memory-key.json"
      ).length,
      1
    );

    console.log("PASS: concurrent initialization preserves one identical key");

    raceA.close();
    raceB.close();
    raceKeyA.fill(0);
    raceKeyB.fill(0);


    await assert.rejects(
      () => createStore({
        directory,
        password: "wrong-password"
      }),
      /MEMORY_KEY_AUTHENTICATION_FAILED/
    );
    console.log("PASS: incorrect password cannot replace existing key");

    await assert.rejects(
      () => createStore({
        directory,
        password: ""
      }),
      /MEMORY_PASSWORD_REQUIRED/
    );
    console.log("PASS: missing password rejected");

    second.close();
    originalKey.fill(0);
    restoredKey.fill(0);

    const corruptDirectory = path.join(root, "corrupt");
    await fs.promises.mkdir(corruptDirectory, { mode: 0o700 });
    await fs.promises.writeFile(
      path.join(corruptDirectory, "memory-key.json"),
      "{invalid",
      { mode: 0o600 }
    );

    await assert.rejects(
      () => createStore({
        directory: corruptDirectory,
        password
      }),
      /INVALID_MEMORY_KEY_FILE/
    );
    console.log("PASS: malformed existing key rejected without replacement");

    const symlinkDirectory = path.join(root, "symlink");
    await fs.promises.mkdir(symlinkDirectory, { mode: 0o700 });
    await fs.promises.symlink(
      keyFile,
      path.join(symlinkDirectory, "memory-key.json")
    );

    await assert.rejects(
      () => createStore({
        directory: symlinkDirectory,
        password
      }),
      /INVALID_MEMORY_KEY_FILE/
    );
    console.log("PASS: symbolic-link key file rejected");


    // A stale lock must fail closed and remain untouched.
    const staleDirectory = path.join(root, "stale-lock");
    await fs.promises.mkdir(staleDirectory, { mode: 0o700 });
    const staleLock = path.join(staleDirectory, "memory-key.json.lock");
    await fs.promises.writeFile(staleLock, "TEST_LOCK_OWNER", { mode: 0o600 });

    await assert.rejects(
      () => createStore({ directory: staleDirectory, password }),
      /MEMORY_KEY_INITIALIZATION_IN_PROGRESS/
    );
    assert.equal(await fs.promises.readFile(staleLock, "utf8"), "TEST_LOCK_OWNER");
    console.log("PASS: stale lock fails closed and remains untouched");

    // A destination appearing immediately before exclusive creation
    // must never be overwritten.
    const publicationDirectory = path.join(root, "publication-race");
    const originalOpen = fs.promises.open;
    let injectedDestination = false;

    try {
      fs.promises.open = async (target, flags, ...args) => {
        if (
          !injectedDestination &&
          path.resolve(String(target)) === path.join(publicationDirectory, "memory-key.json") &&
          flags === "wx"
        ) {
          injectedDestination = true;
          const sentinel = await originalOpen.call(
            fs.promises, target, "wx", 0o600
          );
          await sentinel.writeFile("PREEXISTING_SENTINEL", "utf8");
          await sentinel.close();
        }
        return originalOpen.call(fs.promises, target, flags, ...args);
      };

      await assert.rejects(
        () => createStore({ directory: publicationDirectory, password }),
        error => error.code === "EEXIST"
      );
    } finally {
      fs.promises.open = originalOpen;
    }

    assert.equal(injectedDestination, true);
    assert.equal(
      await fs.promises.readFile(
        path.join(publicationDirectory, "memory-key.json"), "utf8"
      ),
      "PREEXISTING_SENTINEL"
    );
    console.log("PASS: exclusive key creation preserves pre-existing destination");

    // Symlinked ancestors must be rejected.
    const realParent = path.join(root, "real-parent");
    const parentAlias = path.join(root, "parent-alias");
    await fs.promises.mkdir(realParent, { mode: 0o700 });
    await fs.promises.symlink(realParent, parentAlias);

    await assert.rejects(
      () => createStore({
        directory: path.join(parentAlias, "keys"),
        password
      }),
      /INVALID_MEMORY_KEY_DIRECTORY/
    );
    console.log("PASS: symlinked parent directory rejected");

    // The successful initialization above must support directory fsync.
    const syncDirectory = path.join(root, "directory-sync");
    const syncStore = await createStore({ directory: syncDirectory, password });
    syncStore.close();
    console.log("PASS: key publication and directory sync completed");

    console.log("MEMORY KEY STORE TESTS: ALL PASSED");
  } finally {
    await fs.promises.rm(root, {
      recursive: true,
      force: true
    });
  }
}

run().catch(error => {
  console.error("MEMORY KEY STORE TEST FAILURE:", error.message);
  process.exitCode = 1;
});
