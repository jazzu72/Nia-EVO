"use strict";

const {
  createKeyEnvelope,
  unwrapKeyEnvelope
} = require("./crypto");

const TABLE = "nia_memory_key_v1";
const LOCK_CLASS = 1313420097;
const LOCK_ID = 1;

function requirePool(pool) {
  if (
    !pool ||
    typeof pool.connect !== "function"
  ) {
    throw new Error("POSTGRES_POOL_REQUIRED");
  }
}

async function createPostgresKeyStore(options = {}) {
  const pool = options.pool;
  const password = options.password;

  requirePool(pool);

  if (typeof password !== "string" || !password) {
    throw new Error("MEMORY_PASSWORD_REQUIRED");
  }

  const client = await pool.connect();
  let key = null;
  let transactionOpen = false;

  try {
    await client.query("BEGIN");
    transactionOpen = true;

    await client.query(`
      CREATE TABLE IF NOT EXISTS ${TABLE} (
        singleton SMALLINT PRIMARY KEY CHECK (singleton = 1),
        envelope JSONB NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);

    // Serialize initialization across all Nia instances using this database.
    await client.query(
      "SELECT pg_advisory_xact_lock($1, $2)",
      [LOCK_CLASS, LOCK_ID]
    );

    const result = await client.query(
      `SELECT envelope FROM ${TABLE}
       WHERE singleton = 1
       FOR UPDATE`
    );

    if (!result || !Array.isArray(result.rows)) {
      throw new Error("INVALID_POSTGRES_MEMORY_KEY_RESULT");
    }

    let envelope;

    if (result.rows.length === 0) {
      envelope = createKeyEnvelope(password);

      await client.query(
        `INSERT INTO ${TABLE} (singleton, envelope)
         VALUES (1, $1::jsonb)`,
        [JSON.stringify(envelope)]
      );
    } else if (result.rows.length === 1) {
      envelope = result.rows[0].envelope;
    } else {
      throw new Error("DUPLICATE_POSTGRES_MEMORY_KEY");
    }

    key = unwrapKeyEnvelope(envelope, password);

    await client.query("COMMIT");
    transactionOpen = false;
  } catch (error) {
    if (transactionOpen) {
      await client.query("ROLLBACK").catch(() => {});
    }
    if (key) key.fill(0);
    throw error;
  } finally {
    client.release();
  }

  let closed = false;

  return Object.freeze({
    getKey() {
      if (closed || !key) {
        throw new Error("MEMORY_KEY_STORE_CLOSED");
      }
      return Buffer.from(key);
    },

    close() {
      if (closed) return;
      closed = true;
      key.fill(0);
      key = null;
    }
  });
}

module.exports = Object.freeze({ createPostgresKeyStore });
