"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  hashPassword,
  verifyPassword,
  createLoginRateLimiter,
  createOwnerAuthService
} = require("../password-auth");
const {
  buildSessionCookie,
  getSecurityHeaders,
  isOriginAllowed,
  enforceBodySize
} = require("../edge-guards");
const {
  DEFAULT_EXECUTION_STATE,
  createExecutionGovernor
} = require("../execution-governor");

test("password auth hashes securely, validates sessions/CSRF, revokes on logout, and rate limits", () => {
  const hash = hashPassword("founder-pass-phrase-2027");
  assert.equal(verifyPassword("founder-pass-phrase-2027", hash), true);
  assert.equal(verifyPassword("wrong-password", hash), false);

  const auth = createOwnerAuthService({
    passwordHash: hash,
    sessionTtlMs: 1000,
    rateLimiter: createLoginRateLimiter({ maxAttempts: 2, windowMs: 60000 })
  });

  const t0 = Date.now();
  assert.throws(() => auth.login({ password: "bad", clientId: "ip-1", now: t0 }), /Invalid credentials/);
  assert.throws(() => auth.login({ password: "bad", clientId: "ip-1", now: t0 + 1 }), /Invalid credentials/);
  assert.throws(() => auth.login({ password: "founder-pass-phrase-2027", clientId: "ip-1", now: t0 + 2 }), /Too many login attempts/);

  const session = auth.login({ password: "founder-pass-phrase-2027", clientId: "ip-2", now: t0 });
  assert.equal(auth.validateSession(session.sessionId, { now: t0 + 100 }).role, "owner");
  assert.equal(auth.verifyCsrf(session.sessionId, session.csrfToken, { now: t0 + 100 }), true);
  assert.throws(() => auth.verifyCsrf(session.sessionId, "tampered", { now: t0 + 100 }), /Invalid CSRF/);
  assert.throws(() => auth.validateSession(session.sessionId, { now: t0 + 2000 }), /expired/);

  auth.logout(session.sessionId);
  assert.throws(() => auth.validateSession(session.sessionId, { now: t0 + 100 }), /invalid or expired/);
});

test("edge guards enforce HttpOnly/Secure/SameSite cookies, CORS allowlist, headers, and body limit", () => {
  const cookie = buildSessionCookie({ value: "abc", maxAgeSec: 3600, isProd: true });
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /Secure/);
  assert.match(cookie, /SameSite=Strict/);
  assert.equal(getSecurityHeaders()["X-Frame-Options"], "DENY");
  assert.equal(isOriginAllowed("https://app.houseofjazzu.com", ["https://app.houseofjazzu.com"]), true);
  assert.equal(isOriginAllowed("https://evil.example", ["https://app.houseofjazzu.com"]), false);
  assert.throws(() => enforceBodySize(2048, 1024), /exceeds limit/);
});

test("execution governor defaults to fail-closed and blocks agents, tampered args, and replayed claims", () => {
  const roGov = createExecutionGovernor({ readOnly: true });
  assert.deepEqual(roGov.getDefaultState(), DEFAULT_EXECUTION_STATE);

  const gov = createExecutionGovernor({ readOnly: false, approvalTtlMs: 5000 });
  const t0 = Date.now();
  const proposal = gov.proposeAction({
    requestingAgent: "grant-scout",
    action: "submit_application",
    args: { grantId: "nsf-sbir-2027", amount: 275000 },
    now: t0
  });

  // Agent cannot approve or execute prohibited action autonomously
  assert.throws(
    () => gov.decide({ approvalId: proposal.approvalId, actorRole: "agent", decision: "approved", now: t0 + 10 }),
    /Only the authenticated owner/
  );
  assert.throws(
    () => gov.authorizeAndClaimExecution({
      approvalId: proposal.approvalId,
      actorRole: "agent",
      action: "submit_application",
      args: { grantId: "nsf-sbir-2027", amount: 275000 },
      autonomous: true,
      now: t0 + 10
    }),
    /Autonomous execution prohibited/
  );

  // Owner approves, tampered args are rejected, valid claim succeeds once, replay fails
  gov.decide({ approvalId: proposal.approvalId, actorRole: "owner", decision: "approved", now: t0 + 20 });
  assert.throws(
    () => gov.authorizeAndClaimExecution({
      approvalId: proposal.approvalId,
      actorRole: "owner",
      action: "submit_application",
      args: { grantId: "nsf-sbir-2027", amount: 999999 },
      now: t0 + 30
    }),
    /Argument binding mismatch/
  );

  const claim = gov.authorizeAndClaimExecution({
    approvalId: proposal.approvalId,
    actorRole: "owner",
    action: "submit_application",
    args: { amount: 275000, grantId: "nsf-sbir-2027" },
    now: t0 + 40
  });
  assert.equal(claim.allowed, true);
  assert.throws(
    () => gov.authorizeAndClaimExecution({
      approvalId: proposal.approvalId,
      actorRole: "owner",
      action: "submit_application",
      args: { grantId: "nsf-sbir-2027", amount: 275000 },
      now: t0 + 50
    }),
    /already consumed/
  );

  const ev = gov.recordEvidence({ approvalId: proposal.approvalId, claimToken: claim.claimToken, evidence: { receiptId: "r-1" }, now: t0 + 60 });
  assert.equal(ev.execution_performed, true);
});
