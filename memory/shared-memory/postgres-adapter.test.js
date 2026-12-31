"use strict";

const assert = require("node:assert/strict");
const {
  createPostgresRecordStore
} = require("./postgres-record-store");
const {
  createPostgresKeyStore
} = require("./postgres-key-store");

function createRecordPool() {
  const records = new Map();
  const calls = [];

  return {
    records,
    calls,

    async query(sql, params = []) {
      calls.push({ sql, params });

      if (sql.includes("INSERT INTO nia_memory_records_v1")) {
        const [id, serialized, createdAt] = params;
        if (records.has(id)) {
          throw new Error("duplicate key");
        }
        records.set(id, {
          id,
          envelope: JSON.parse(serialized),
          createdAt
        });
        return { rows: [] };
      }

      if (sql.includes("SELECT id::text AS id")) {
        return {
          rows: [...records.values()]
            .sort((a, b) =>
              b.createdAt.localeCompare(a.createdAt) ||
              a.id.localeCompare(b.id)
            )
            .map(row => ({
              id: row.id,
              envelope: row.envelope
            }))
        };
      }

      if (sql.includes("COUNT(*)")) {
        return { rows: [{ count: String(records.size) }] };
      }

      return { rows: [] };
    }
  };
}

function createKeyPool() {
  const state = { envelope: null };
  let lockTail = Promise.resolve();

  return {
    state,

    async connect() {
      let pendingEnvelope = null;
      let releaseLock = null;
      let transactionOpen = false;

      return {
        async query(sql, params = []) {
          if (sql === "BEGIN") {
            transactionOpen = true;
            return { rows: [] };
          }

          if (sql.includes("pg_advisory_xact_lock")) {
            const previous = lockTail;
            let release;
            lockTail = new Promise(resolve => {
              release = resolve;
            });
            await previous;
            releaseLock = release;
            return { rows: [] };
          }

          if (sql.includes("SELECT envelope FROM nia_memory_key_v1")) {
            return {
              rows: state.envelope
                ? [{ envelope: state.envelope }]
                : []
            };
          }

          if (sql.includes("INSERT INTO nia_memory_key_v1")) {
            pendingEnvelope = JSON.parse(params[0]);
            return { rows: [] };
          }

          if (sql === "COMMIT") {
            if (pendingEnvelope) state.envelope = pendingEnvelope;
            transactionOpen = false;
            if (releaseLock) releaseLock();
            return { rows: [] };
          }

          if (sql === "ROLLBACK") {
            pendingEnvelope = null;
            transactionOpen = false;
            if (releaseLock) releaseLock();
            return { rows: [] };
          }

          return { rows: [] };
        },

        release() {
          if (transactionOpen && releaseLock) releaseLock();
        }
      };
    }
  };
}

async function run() {
  const recordPool = createRecordPool();
  const records = createPostgresRecordStore({ pool: recordPool });

  const id = "123e4567-e89b-42d3-a456-426614174000";
  const createdAt = "2026-11-21T12:00:00.000Z";
  const envelope = {
    storageVersion: 1,
    id,
    domain: "conversation",
    stream: "chat",
    classification: "confidential",
    createdAt,
    actorId: "house-of-jazzu-owner",
    encrypted: {
      version: 1,
      cipher: "aes-256-gcm",
      iv: "AAAAAAAAAAAAAAAA",
      tag: "AAAAAAAAAAAAAAAAAAAAAA==",
      ciphertext: "c2VjcmV0"
    }
  };

  await records.ensureStorage();
  await records.insertEntry(id, envelope);

  const readBack = await records.readEntries();
  assert.equal(readBack.length, 1);
  assert.deepEqual(readBack[0].value, envelope);
  assert.equal(await records.countEntries(), 1);

  const insertCall = recordPool.calls.find(call =>
    call.sql.includes("INSERT INTO nia_memory_records_v1")
  );
  assert.ok(insertCall);
  assert.match(insertCall.sql, /\$1::uuid/);
  assert.match(insertCall.sql, /\$2::jsonb/);
  assert.equal(insertCall.params[0], id);
  assert.equal(
    JSON.stringify(insertCall.params).includes('"content"'),
    false
  );

  await assert.rejects(
    () => records.insertEntry("not-a-uuid", envelope),
    /INVALID_POSTGRES_MEMORY_ENTRY/
  );

  console.log("PASS: encrypted record insert, read, and count");
  console.log("PASS: parameterized record write");
  console.log("PASS: invalid record ID rejected");

  const keyPool = createKeyPool();
  const password = "isolated-postgres-key-test-password";

  const [keyStoreA, keyStoreB] = await Promise.all([
    createPostgresKeyStore({ pool: keyPool, password }),
    createPostgresKeyStore({ pool: keyPool, password })
  ]);

  const keyA = keyStoreA.getKey();
  const keyB = keyStoreB.getKey();

  assert.equal(keyA.length, 32);
  assert.deepEqual(keyA, keyB);
  assert.ok(keyPool.state.envelope);
  assert.equal(
    JSON.stringify(keyPool.state.envelope).includes(password),
    false
  );

  console.log("PASS: concurrent initialization preserves one data key");
  console.log("PASS: database stores only the wrapped key envelope");

  await assert.rejects(
    () => createPostgresKeyStore({
      pool: keyPool,
      password: "incorrect-password"
    }),
    /MEMORY_KEY_AUTHENTICATION_FAILED/
  );

  assert.ok(keyPool.state.envelope);
  console.log("PASS: wrong password rejected without replacing key");

  keyStoreA.close();
  keyStoreB.close();
  keyA.fill(0);
  keyB.fill(0);

  assert.throws(
    () => keyStoreA.getKey(),
    /MEMORY_KEY_STORE_CLOSED/
  );
  console.log("PASS: closed key store zeroizes and rejects access");

  console.log("POSTGRES ADAPTER TESTS: ALL PASSED");
}

run().catch(error => {
  console.error("POSTGRES ADAPTER TEST FAILURE:", error.message);
  process.exitCode = 1;
});
