"use strict";

const crypto = require("crypto");
const { FoundationError } = require("../foundation/errors");

const SCRYPT_PARAMS = Object.freeze({ N: 16384, r: 8, p: 1, keyLen: 64 });

function hashPassword(password) {
  if (typeof password !== "string" || password.length < 12) {
    throw new FoundationError("VALIDATION_ERROR", "Password must be at least 12 characters");
  }
  const salt = crypto.randomBytes(16);
  const derived = crypto.scryptSync(password, salt, SCRYPT_PARAMS.keyLen, {
    N: SCRYPT_PARAMS.N,
    r: SCRYPT_PARAMS.r,
    p: SCRYPT_PARAMS.p
  });
  return `scrypt$${SCRYPT_PARAMS.N}$${SCRYPT_PARAMS.r}$${SCRYPT_PARAMS.p}$${salt.toString("hex")}$${derived.toString("hex")}`;
}

function verifyPassword(password, storedHash) {
  if (typeof password !== "string" || typeof storedHash !== "string") return false;
  const parts = storedHash.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;

  const N = Number.parseInt(parts[1], 10);
  const r = Number.parseInt(parts[2], 10);
  const p = Number.parseInt(parts[3], 10);
  const salt = Buffer.from(parts[4], "hex");
  const expected = Buffer.from(parts[5], "hex");
  if (!Number.isFinite(N) || !Number.isFinite(r) || !Number.isFinite(p) || expected.length === 0) {
    return false;
  }

  const derived = crypto.scryptSync(password, salt, expected.length, { N, r, p });
  return crypto.timingSafeEqual(derived, expected);
}

function createLoginRateLimiter({ maxAttempts = 5, windowMs = 15 * 60 * 1000 } = {}) {
  const buckets = new Map();

  function prune(key, now) {
    const list = (buckets.get(key) || []).filter((ts) => now - ts < windowMs);
    if (list.length === 0) {
      buckets.delete(key);
    } else {
      buckets.set(key, list);
    }
    return list;
  }

  function checkAndRecord(key, now = Date.now()) {
    const list = prune(key, now);
    if (list.length >= maxAttempts) {
      throw new FoundationError("RATE_LIMITED", "Too many login attempts; try again later");
    }
    list.push(now);
    buckets.set(key, list);
    return { remaining: Math.max(0, maxAttempts - list.length) };
  }

  function reset(key) {
    buckets.delete(key);
  }

  return { checkAndRecord, reset };
}

function createOwnerAuthService({
  passwordHash,
  sessionTtlMs = 8 * 60 * 60 * 1000,
  rateLimiter = createLoginRateLimiter(),
  auditLogger = null
} = {}) {
  const sessions = new Map();

  function emitAudit(action, outcome, meta = {}) {
    if (auditLogger && typeof auditLogger.info === "function") {
      auditLogger.info(`auth.${action}`, { outcome, ...meta });
    }
  }

  function login({ password, clientId = "unknown", now = Date.now() } = {}) {
    try {
      rateLimiter.checkAndRecord(clientId, now);
    } catch (err) {
      emitAudit("login", "denied", { clientId, reason: "rate_limited" });
      throw err;
    }

    if (!passwordHash || !verifyPassword(password, passwordHash)) {
      emitAudit("login", "denied", { clientId, reason: "invalid_credentials" });
      throw new FoundationError("UNAUTHORIZED", "Invalid credentials");
    }

    rateLimiter.reset(clientId);
    const sessionId = crypto.randomBytes(32).toString("hex");
    const csrfToken = crypto.randomBytes(32).toString("hex");
    const session = {
      sessionId,
      csrfToken,
      role: "owner",
      createdAt: now,
      expiresAt: now + sessionTtlMs,
      revoked: false
    };
    sessions.set(sessionId, session);
    emitAudit("login", "succeeded", { clientId, expiresAt: session.expiresAt });
    return { sessionId, csrfToken, expiresAt: session.expiresAt };
  }

  function validateSession(sessionId, { now = Date.now() } = {}) {
    if (!sessionId || typeof sessionId !== "string") {
      throw new FoundationError("UNAUTHORIZED", "Missing session");
    }
    const session = sessions.get(sessionId);
    if (!session || session.revoked || session.expiresAt <= now) {
      emitAudit("session_validate", "denied", { reason: !session ? "missing" : session.revoked ? "revoked" : "expired" });
      throw new FoundationError("UNAUTHORIZED", "Session invalid or expired");
    }
    return { role: session.role, expiresAt: session.expiresAt, csrfToken: session.csrfToken };
  }

  function verifyCsrf(sessionId, providedToken, { now = Date.now() } = {}) {
    const session = validateSession(sessionId, { now });
    if (typeof providedToken !== "string" || providedToken.length === 0) {
      throw new FoundationError("UNAUTHORIZED", "Missing CSRF token");
    }
    const a = Buffer.from(session.csrfToken, "utf8");
    const b = Buffer.from(providedToken, "utf8");
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      emitAudit("csrf_verify", "denied", { reason: "mismatch" });
      throw new FoundationError("UNAUTHORIZED", "Invalid CSRF token");
    }
    return true;
  }

  function logout(sessionId) {
    const session = sessions.get(sessionId);
    if (session) {
      session.revoked = true;
      emitAudit("logout", "succeeded");
    }
    return { ok: true };
  }

  return { login, validateSession, verifyCsrf, logout };
}

module.exports = {
  hashPassword,
  verifyPassword,
  createLoginRateLimiter,
  createOwnerAuthService
};
