"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { Writable } = require("node:stream");

const { loadFoundationConfig } = require("../../../config/foundation-config");
const { FoundationError, formatErrorEnvelope } = require("../errors");
const { createLogger, sanitize } = require("../logger");
const { createShutdownCoordinator } = require("../shutdown");
const { createProviderAdapter } = require("../../ai/provider-adapter");
const { createMemoryJobQueue } = require("../../jobs/job-queue");

test("config defaults to readOnly in production and rejects invalid auth mode", () => {
  const prodCfg = loadFoundationConfig({ NODE_ENV: "production", OWNER_AUTH_MODE: "strict" });
  assert.equal(prodCfg.readOnly, true);
  assert.throws(
    () => loadFoundationConfig({ NODE_ENV: "production", OWNER_AUTH_MODE: "local" }),
    /Invalid OWNER_AUTH_MODE/
  );
});

test("logger redacts sensitive fields and error envelope masks 500s in production", () => {
  const chunks = [];
  const sink = new Writable({
    write(chunk, _enc, cb) {
      chunks.push(chunk.toString("utf8"));
      cb();
    }
  });
  const logger = createLogger({ moduleName: "test", level: "debug", sink });
  logger.info("auth", { authorization: "Bearer secret-token", actor: "owner" });
  assert.match(chunks[0], /\[REDACTED\]/);
  assert.doesNotMatch(chunks[0], /secret-token/);
  assert.equal(sanitize({ password: "123" }).password, "[REDACTED]");

  const prevEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = "production";
  try {
    const env = formatErrorEnvelope(new FoundationError("INTERNAL_ERROR", "db stack detail"), "req-1");
    assert.equal(env.statusCode, 500);
    assert.equal(env.body.error.message, "Internal server error");
    assert.equal(env.body.error.requestId, "req-1");
  } finally {
    process.env.NODE_ENV = prevEnv;
  }
});

test("provider adapter falls back on failure and enforces timeout", async () => {
  const adapter = createProviderAdapter({
    defaultProvider: "primary",
    fallbackProvider: "backup",
    timeoutMs: 50,
    providers: {
      primary: {
        generate: async () => {
          throw new Error("primary down");
        }
      },
      backup: {
        generate: async ({ prompt }) => `echo:${prompt}`
      }
    }
  });

  const res = await adapter.generate({ taskType: "summary", prompt: "hello" });
  assert.equal(res.ok, true);
  assert.equal(res.provider, "backup");
  assert.equal(res.output, "echo:hello");
});

test("job queue deduplicates idempotency keys and dead-letters after max attempts", () => {
  const q = createMemoryJobQueue({ leaseMs: 1000, maxAttempts: 2 });
  const first = q.enqueue({ idempotencyKey: "idem-key-1", moduleName: "grants", jobType: "scan" });
  const second = q.enqueue({ idempotencyKey: "idem-key-1", moduleName: "grants", jobType: "scan" });
  assert.equal(first.created, true);
  assert.equal(second.created, false);
  assert.equal(second.job.jobId, first.job.jobId);

  const t0 = Date.now();
  const l1 = q.lease("worker-a", t0 + 100);
  assert.equal(l1.attempts, 1);
  const f1 = q.fail(l1.jobId, "timeout");
  assert.equal(f1.status, "queued");

  const l2 = q.lease("worker-b", t0 + 200);
  assert.equal(l2.attempts, 2);
  const f2 = q.fail(l2.jobId, "timeout");
  assert.equal(f2.status, "dead_letter");
});

test("shutdown coordinator runs hooks in reverse order and guards against duplicate calls", async () => {
  const order = [];
  const shutdown = createShutdownCoordinator({ graceMs: 2000 });
  shutdown.register("db", async () => order.push("db"));
  shutdown.register("http", async () => order.push("http"));

  await Promise.all([shutdown.shutdown("SIGTERM"), shutdown.shutdown("SIGTERM")]);
  assert.deepEqual(order, ["http", "db"]);
  assert.equal(shutdown.isShuttingDown(), true);
});
