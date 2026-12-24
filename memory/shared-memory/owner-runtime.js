"use strict";

const path = require("path");
const { createStore } = require("./key-store");
const { createPostgresKeyStore } = require("./postgres-key-store");
const { createPostgresRecordStore } = require("./postgres-record-store");
const { createMemoryService } = require("./index");

const OWNER_ACTOR = Object.freeze({
  id: "house-of-jazzu-owner"
});

const ALLOWED_ACTIONS = new Set([
  "record",
  "read",
  "recall",
  "search",
  "health"
]);

function resolveOwnerActor(request) {
  if (!request || request.ownerAuthenticated !== true) {
    throw new Error("OWNER_AUTH_REQUIRED");
  }

  return OWNER_ACTOR;
}

async function createOwnerMemoryRuntime(options = {}) {
  const actor = resolveOwnerActor(options.request);

  if (
    typeof options.password !== "string" ||
    !options.password
  ) {
    throw new Error("MEMORY_PASSWORD_REQUIRED");
  }

  const backend = options.storageBackend || "file";

  if (backend !== "file" && backend !== "postgres") {
    throw new Error("INVALID_MEMORY_STORAGE_BACKEND");
  }

  let keyStore;
  let recordStore = null;
  let serviceOptions;

  if (backend === "postgres") {
    if (
      !options.pool ||
      typeof options.pool.connect !== "function" ||
      typeof options.pool.query !== "function"
    ) {
      throw new Error("POSTGRES_POOL_REQUIRED");
    }

    keyStore = await createPostgresKeyStore({
      pool: options.pool,
      password: options.password
    });

    try {
      recordStore = createPostgresRecordStore({
        pool: options.pool
      });

      serviceOptions = {
        recordStore,
        encryption: {
          keyProvider: keyStore,
          allowLegacyPlaintext: false
        }
      };
    } catch (error) {
      keyStore.close();
      throw error;
    }
  } else {
    if (
      typeof options.storageDir !== "string" ||
      !options.storageDir.trim()
    ) {
      throw new Error("MEMORY_STORAGE_DIRECTORY_REQUIRED");
    }

    const root = path.resolve(options.storageDir);

    keyStore = await createStore({
      directory: path.join(root, "key-store"),
      password: options.password
    });

    serviceOptions = {
      storageDir: path.join(root, "records"),
      encryption: {
        keyProvider: keyStore,
        allowLegacyPlaintext: false
      }
    };
  }

  try {
    const service = createMemoryService({
      ...serviceOptions,
      authorize: async ({ action, actor: requestedActor }) => {
        return (
          ALLOWED_ACTIONS.has(action) &&
          requestedActor &&
          requestedActor.id === OWNER_ACTOR.id
        );
      }
    });

    let closed = false;

    return Object.freeze({
      actor,
      service,

      close() {
        if (closed) return;
        closed = true;
        keyStore.close();
      }
    });
  } catch (error) {
    keyStore.close();
    throw error;
  }
}

module.exports = Object.freeze({
  OWNER_ACTOR,
  resolveOwnerActor,
  createOwnerMemoryRuntime
});
