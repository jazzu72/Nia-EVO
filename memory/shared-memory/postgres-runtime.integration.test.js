"use strict";

const assert = require("node:assert/strict");
const { createOwnerMemoryRuntime } = require("./owner-runtime");

function createFakePool() {
  const state = { keyEnvelope: null, records: new Map(), connections: 0 };
  return {
    state,
    async query(sql, params = []) {
      if (sql.includes("INSERT INTO nia_memory_records_v1")) {
        const [id, serialized, createdAt] = params;
        state.records.set(id, { id, envelope: JSON.parse(serialized), createdAt });
        return { rows: [] };
      }
      if (sql.includes("SELECT id::text AS id")) {
        return {
          rows: [...state.records.values()]
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
            .map(row => ({ id: row.id, envelope: row.envelope }))
        };
      }
      if (sql.includes("COUNT(*)")) {
        return { rows: [{ count: String(state.records.size) }] };
      }
      return { rows: [] };
    },
    async connect() {
      state.connections++;
      let pending = null;
      return {
        async query(sql, params = []) {
          if (sql.includes("SELECT envelope FROM nia_memory_key_v1")) {
            return { rows: state.keyEnvelope ? [{ envelope: state.keyEnvelope }] : [] };
          }
          if (sql.includes("INSERT INTO nia_memory_key_v1")) {
            pending = JSON.parse(params[0]);
          }
          if (sql === "COMMIT" && pending) state.keyEnvelope = pending;
          if (sql === "ROLLBACK") pending = null;
          return { rows: [] };
        },
        release() {}
      };
    }
  };
}

async function run() {
  const pool = createFakePool();
  const password = "isolated-postgres-runtime-test-password";
  const sentinel = "NIA_PRIVATE_MEMORY_SENTINEL_7f31c9";

  await assert.rejects(() => createOwnerMemoryRuntime({
    request: { ownerAuthenticated: false },
    storageBackend: "postgres", pool, password
  }), /OWNER_AUTH_REQUIRED/);
  assert.equal(pool.state.connections, 0);
  console.log("PASS: unauthenticated request rejected before database access");

  const runtime = await createOwnerMemoryRuntime({
    request: { ownerAuthenticated: true },
    storageBackend: "postgres", pool, password
  });

  const record = await runtime.service.record({
    domain: "conversation",
    stream: "chat",
    content: { text: sentinel, purpose: "encrypted memory integration test" },
    source: "postgres-runtime-integration-test",
    classification: "confidential"
  }, runtime.actor);

  assert.equal(record.content.text, sentinel);
  assert.equal(pool.state.records.size, 1);
  const stored = JSON.stringify([...pool.state.records.values()]);
  assert.equal(stored.includes(sentinel), false);
  assert.equal(stored.includes('"content"'), false);
  console.log("PASS: record persisted as encrypted envelope, not plaintext");

  const recalled = await runtime.service.recall({
    domain: "conversation", stream: "chat", limit: 10
  }, runtime.actor);
  assert.equal(recalled.length, 1);
  assert.equal(recalled[0].content.text, sentinel);
  console.log("PASS: encrypted record decrypted and recalled");

  const searched = await runtime.service.search({ query: sentinel }, runtime.actor);
  assert.equal(searched.length, 1);
  console.log("PASS: decrypted memory is searchable");

  const health = await runtime.service.health(runtime.actor);
  assert.equal(health.ok, true);
  assert.equal(health.recordCount, 1);
  console.log("PASS: memory health reports one record");

  assert.deepEqual(
    await runtime.service.recall({}, { id: "unauthorized-actor" }),
    []
  );
  console.log("PASS: unauthorized actor receives no owner memory");

  const originalKeyEnvelope = JSON.stringify(pool.state.keyEnvelope);
  await assert.rejects(() => createOwnerMemoryRuntime({
    request: { ownerAuthenticated: true },
    storageBackend: "postgres",
    pool,
    password: "incorrect-isolated-runtime-password"
  }), /MEMORY_KEY_AUTHENTICATION_FAILED/);
  assert.equal(JSON.stringify(pool.state.keyEnvelope), originalKeyEnvelope);
  console.log("PASS: wrong password cannot unlock or replace key envelope");

  runtime.close();
  await assert.rejects(
    () => runtime.service.recall({}, runtime.actor),
    /MEMORY_KEY_STORE_CLOSED/
  );
  console.log("PASS: closed runtime blocks further key access");

  assert.equal(pool.state.records.size, 1);
  console.log("POSTGRES OWNER-RUNTIME INTEGRATION: ALL CHECKS PASSED");
}

run().catch(error => {
  console.error("POSTGRES OWNER-RUNTIME INTEGRATION FAILURE:", error.message);
  process.exitCode = 1;
});
