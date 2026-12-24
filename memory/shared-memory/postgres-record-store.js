"use strict";

const TABLE = "nia_memory_records_v1";
const MAX_RECORD_BYTES = 256 * 1024;

function requirePool(pool) {
  if (!pool || typeof pool.query !== "function") {
    throw new Error("POSTGRES_POOL_REQUIRED");
  }
}

function createPostgresRecordStore(options = {}) {
  const pool = options.pool;
  requirePool(pool);

  let initialized = false;
  let initialization = null;

  async function ensureStorage() {
    if (initialized) return;
    if (initialization) return initialization;

    initialization = (async () => {
      await pool.query(`
        CREATE TABLE IF NOT EXISTS ${TABLE} (
          id UUID PRIMARY KEY,
          envelope JSONB NOT NULL,
          created_at TIMESTAMPTZ NOT NULL
        )
      `);

      await pool.query(`
        CREATE INDEX IF NOT EXISTS nia_memory_records_created_idx
        ON ${TABLE} (created_at DESC, id)
      `);

      initialized = true;
    })();

    try {
      await initialization;
    } catch (error) {
      initialization = null;
      throw error;
    }
  }

  return Object.freeze({
    async ensureStorage() {
      await ensureStorage();
    },

    async insertEntry(id, envelope) {
      await ensureStorage();

      if (
        typeof id !== "string" ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id) ||
        !envelope ||
        typeof envelope !== "object" ||
        Array.isArray(envelope)
      ) {
        throw new Error("INVALID_POSTGRES_MEMORY_ENTRY");
      }

      const serialized = JSON.stringify(envelope);

      if (
        typeof serialized !== "string" ||
        Buffer.byteLength(serialized, "utf8") > MAX_RECORD_BYTES
      ) {
        throw new Error("MEMORY_RECORD_TOO_LARGE");
      }

      const createdAt = envelope.createdAt;

      if (
        typeof createdAt !== "string" ||
        !Number.isFinite(Date.parse(createdAt))
      ) {
        throw new Error("INVALID_POSTGRES_MEMORY_TIMESTAMP");
      }

      await pool.query(
        `INSERT INTO ${TABLE} (id, envelope, created_at)
         VALUES ($1::uuid, $2::jsonb, $3::timestamptz)`,
        [id, serialized, createdAt]
      );
    },

    async readEntries() {
      await ensureStorage();

      const result = await pool.query(
        `SELECT id::text AS id, envelope
         FROM ${TABLE}
         ORDER BY created_at DESC, id`
      );

      if (!result || !Array.isArray(result.rows)) {
        throw new Error("INVALID_POSTGRES_MEMORY_RESULT");
      }

      return result.rows.map(row => ({
        id: String(row.id),
        value: row.envelope
      }));
    },

    async countEntries() {
      await ensureStorage();

      const result = await pool.query(
        `SELECT COUNT(*)::text AS count FROM ${TABLE}`
      );

      const count = Number(result && result.rows && result.rows[0] &&
        result.rows[0].count);

      if (!Number.isSafeInteger(count) || count < 0) {
        throw new Error("INVALID_POSTGRES_MEMORY_COUNT");
      }

      return count;
    }
  });
}

module.exports = Object.freeze({ createPostgresRecordStore });
