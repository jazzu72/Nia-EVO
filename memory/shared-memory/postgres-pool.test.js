"use strict";

const assert = require("node:assert/strict");
const {
  createPostgresPool,
  validateConnectionString,
} = require("./postgres-pool");

const validUrl =
  "postgresql://test_user:test_password@db.example.test:5432/nia_memory";

let capturedConfig;

class FakePool {
  constructor(config) {
    capturedConfig = config;
  }
}

assert.equal(validateConnectionString(validUrl), validUrl);

assert.throws(
  () => validateConnectionString(""),
  /DATABASE_URL_REQUIRED/
);

assert.throws(
  () => validateConnectionString("https://example.test/database"),
  /DATABASE_URL_PROTOCOL_INVALID/
);

assert.throws(
  () => validateConnectionString("postgresql://localhost"),
  /DATABASE_URL_INCOMPLETE/
);

for (const parameter of [
  "ssl=false",
  "sslmode=disable",
  "sslcert=client.crt",
  "sslkey=client.key",
  "sslrootcert=root.crt",
]) {
  assert.throws(
    () => validateConnectionString(`${validUrl}?${parameter}`),
    /DATABASE_URL_SSL_PARAMETER_CONFLICT/
  );
}

const pool = createPostgresPool({
  connectionString: validUrl,
  PoolClass: FakePool,
});

assert.ok(pool instanceof FakePool);
assert.equal(capturedConfig.connectionString, validUrl);
assert.deepEqual(capturedConfig.ssl, { rejectUnauthorized: true });
assert.equal(capturedConfig.max, 3);
assert.equal(capturedConfig.connectionTimeoutMillis, 10000);
assert.equal(capturedConfig.application_name, "nia-encrypted-memory");

console.log("PASS: PostgreSQL URL validation");
console.log("PASS: conflicting SSL URL parameters rejected");
console.log("PASS: TLS certificate verification enforced");
console.log("PASS: bounded pool configuration");
console.log("POSTGRES POOL FACTORY TESTS: ALL PASSED");
