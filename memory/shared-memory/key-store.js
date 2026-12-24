"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const {
  createKeyEnvelope,
  unwrapKeyEnvelope
} = require("./crypto");

const FILE_NAME = "memory-key.json";
const MAX_FILE_BYTES = 8192;

async function validateDirectory(dir) {
  const resolved = path.resolve(dir);
  const root = path.parse(resolved).root;
  const parts = resolved.slice(root.length).split(path.sep).filter(Boolean);
  let current = root;

  for (let i = 0; i < parts.length; i++) {
    current = path.join(current, parts[i]);

    try {
      await fs.promises.lstat(current);
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      try {
        await fs.promises.mkdir(current, { mode: 0o700 });
      } catch (mkdirError) {
        if (mkdirError.code !== "EEXIST") throw mkdirError;
      }
    }

    const stat = await fs.promises.lstat(current);

    if (!stat.isDirectory() || stat.isSymbolicLink()) {
      throw new Error("INVALID_MEMORY_KEY_DIRECTORY");
    }

    if (
      i === parts.length - 1 &&
      (stat.mode & 0o777) !== 0o700
    ) {
      throw new Error("INVALID_MEMORY_KEY_DIRECTORY");
    }
  }
}

async function readEnvelope(file, password) {
  let handle;

  try {
    if (typeof fs.constants.O_NOFOLLOW !== "number") {
      throw new Error("MEMORY_NOFOLLOW_UNSUPPORTED");
    }

    handle = await fs.promises.open(
      file,
      fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW
    );

    const stat = await handle.stat();

    if (
      !stat.isFile() ||
      stat.size < 1 ||
      stat.size > MAX_FILE_BYTES ||
      (stat.mode & 0o777) !== 0o600
    ) {
      throw new Error("INVALID_MEMORY_KEY_FILE");
    }

    const raw = await handle.readFile("utf8");
    let envelope;

    try {
      envelope = JSON.parse(raw);
    } catch {
      throw new Error("INVALID_MEMORY_KEY_FILE");
    }

    return unwrapKeyEnvelope(envelope, password);
  } catch (error) {
    if (error.code === "ELOOP") {
      throw new Error("INVALID_MEMORY_KEY_FILE");
    }
    throw error;
  } finally {
    if (handle) await handle.close();
  }
}

async function syncDirectory(directory) {
  let handle;

  try {
    handle = await fs.promises.open(directory, fs.constants.O_RDONLY);
    await handle.sync();
  } finally {
    if (handle) await handle.close();
  }
}

async function createStore(options = {}) {
  if (typeof options.directory !== "string" || !options.directory) {
    throw new Error("MEMORY_KEY_DIRECTORY_REQUIRED");
  }

  if (typeof options.password !== "string" || !options.password) {
    throw new Error("MEMORY_PASSWORD_REQUIRED");
  }

  const directory = path.resolve(options.directory);
  const file = path.join(directory, FILE_NAME);
  const lockFile = file + ".lock";

  await validateDirectory(directory);

  let lockHandle;
  let key;

  // Serialize both initialization and reads so no caller can observe
  // a partially written key file from a cooperating initializer.
  for (let attempt = 0; attempt < 50; attempt++) {
    try {
      lockHandle = await fs.promises.open(lockFile, "wx", 0o600);
      break;
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
  }

  if (!lockHandle) {
    throw new Error("MEMORY_KEY_INITIALIZATION_IN_PROGRESS");
  }

  try {
    try {
      await fs.promises.lstat(file);
      key = await readEnvelope(file, options.password);
    } catch (error) {
      if (error.code !== "ENOENT") throw error;

      const envelope = createKeyEnvelope(options.password);
      const serialized = JSON.stringify(envelope);
      let handle;

      // Exclusive creation prevents replacing a destination that
      // appears after the existence check.
      try {
        handle = await fs.promises.open(file, "wx", 0o600);
        await handle.writeFile(serialized, "utf8");
        await handle.sync();
      } finally {
        if (handle) await handle.close();
      }

      await syncDirectory(directory);
      key = await readEnvelope(file, options.password);
    }
  } finally {
    await lockHandle.close();
    await fs.promises.unlink(lockFile).catch(() => {});
  }

  return Object.freeze({
    getKey() {
      return Buffer.from(key);
    },
    close() {
      key.fill(0);
    }
  });
}

module.exports = Object.freeze({ createStore });
