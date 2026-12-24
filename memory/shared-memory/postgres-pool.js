"use strict";

const { Pool } = require("pg");

const BLOCKED_SSL_PARAMS = new Set([
  "ssl",
  "sslmode",
  "sslcert",
  "sslkey",
  "sslrootcert",
]);

function validateConnectionString(connectionString) {
  if (typeof connectionString !== "string" || !connectionString.trim()) {
    throw new Error("DATABASE_URL_REQUIRED");
  }

  let parsed;

  try {
    parsed = new URL(connectionString);
  } catch {
    throw new Error("DATABASE_URL_INVALID");
  }

  if (!["postgres:", "postgresql:"].includes(parsed.protocol)) {
    throw new Error("DATABASE_URL_PROTOCOL_INVALID");
  }

  if (!parsed.hostname || !parsed.username || !parsed.password ||
      !parsed.pathname || parsed.pathname === "/") {
    throw new Error("DATABASE_URL_INCOMPLETE");
  }

  for (const key of parsed.searchParams.keys()) {
    if (BLOCKED_SSL_PARAMS.has(key.toLowerCase())) {
      throw new Error("DATABASE_URL_SSL_PARAMETER_CONFLICT");
    }
  }

  return connectionString;
}

function createPostgresPool(options = {}) {
  const connectionString = validateConnectionString(
    options.connectionString ?? process.env.DATABASE_URL
  );

  const PoolClass = options.PoolClass || Pool;

  if (typeof PoolClass !== "function") {
    throw new Error("POSTGRES_POOL_CLASS_INVALID");
  }

  return new PoolClass({
    connectionString,
    ssl: {
      rejectUnauthorized: true,
    },
    max: 3,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 10000,
    statement_timeout: 15000,
    query_timeout: 20000,
    application_name: "nia-encrypted-memory",
    keepAlive: true,
  });
}

module.exports = {
  createPostgresPool,
  validateConnectionString,
};
