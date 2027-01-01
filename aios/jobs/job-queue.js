"use strict";

const crypto = require("crypto");
const { FoundationError } = require("../foundation/errors");

function hashPayload(payload) {
  return crypto.createHash("sha256").update(JSON.stringify(payload ?? {})).digest("hex");
}

function createMemoryJobQueue({ leaseMs = 30000, maxAttempts = 3 } = {}) {
  const byIdempotencyKey = new Map();
  const byId = new Map();

  function enqueue({ idempotencyKey, moduleName, jobType, payload = {}, runAfter = 0 }) {
    if (!idempotencyKey || String(idempotencyKey).trim().length < 4) {
      throw new FoundationError("VALIDATION_ERROR", "idempotencyKey must be at least 4 characters");
    }
    if (!moduleName || !jobType) {
      throw new FoundationError("VALIDATION_ERROR", "moduleName and jobType are required");
    }

    const existingId = byIdempotencyKey.get(idempotencyKey);
    if (existingId && byId.has(existingId)) {
      const existing = byId.get(existingId);
      return { created: false, job: { ...existing } };
    }

    const now = Date.now();
    const job = {
      jobId: crypto.randomUUID(),
      idempotencyKey,
      moduleName,
      jobType,
      status: "queued",
      attempts: 0,
      maxAttempts,
      lockedBy: null,
      lockedUntil: 0,
      payloadHash: hashPayload(payload),
      payload,
      runAfter: now + Math.max(0, runAfter),
      lastError: null
    };

    byId.set(job.jobId, job);
    byIdempotencyKey.set(idempotencyKey, job.jobId);
    return { created: true, job: { ...job } };
  }

  function lease(workerId, now = Date.now()) {
    for (const job of byId.values()) {
      const expiredLease = job.status === "leased" && job.lockedUntil <= now;
      const runnable = (job.status === "queued" && job.runAfter <= now) || expiredLease;
      if (runnable && job.attempts < job.maxAttempts) {
        job.status = "leased";
        job.lockedBy = workerId;
        job.lockedUntil = now + leaseMs;
        job.attempts += 1;
        return { ...job };
      }
    }
    return null;
  }

  function ack(jobId) {
    const job = byId.get(jobId);
    if (!job) throw new FoundationError("NOT_FOUND", `Job not found: ${jobId}`);
    job.status = "succeeded";
    job.lockedBy = null;
    job.lockedUntil = 0;
    return { ...job };
  }

  function fail(jobId, errorMessage) {
    const job = byId.get(jobId);
    if (!job) throw new FoundationError("NOT_FOUND", `Job not found: ${jobId}`);
    job.lastError = String(errorMessage || "Job failed");
    job.lockedBy = null;
    job.lockedUntil = 0;
    job.status = job.attempts >= job.maxAttempts ? "dead_letter" : "queued";
    return { ...job };
  }

  function get(jobId) {
    const job = byId.get(jobId);
    return job ? { ...job } : null;
  }

  return { enqueue, lease, ack, fail, get, hashPayload };
}

module.exports = { createMemoryJobQueue, hashPayload };
