"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("crypto");

/**
 * Reference in-memory acceptance harness mirroring Nia Scout Phase 10 contracts.
 * Replace `createScoutHarness` imports with `aios/scout/*` once those modules land.
 */
function signStripePayload(rawBody, secret, timestampSec) {
  const signedPayload = `${timestampSec}.${rawBody}`;
  const sig = crypto
    .createHmac("sha256", secret)
    .update(signedPayload, "utf8")
    .digest("hex");
  return `t=${timestampSec},v1=${sig}`;
}

function createScoutHarness({ webhookSecret = "whsec_test_secret", monthlyQuota = 100 } = {}) {
  const privateHouseOfJazzuRecords = new Map([
    ["grant_private_1", { id: "grant_private_1", owner: "house_of_jazzu_llc", classification: "private_sbir_draft", title: "Internal SBIR Strategy" }]
  ]);

  const tenants = new Map([
    ["tenant_alpha", { tenantId: "tenant_alpha", plan: "scout_99", status: "active", quotaLimit: monthlyQuota, used: 0 }],
    ["tenant_beta", { tenantId: "tenant_beta", plan: "scout_99", status: "active", quotaLimit: monthlyQuota, used: 0 }],
    ["tenant_past_due", { tenantId: "tenant_past_due", plan: "scout_99", status: "past_due", quotaLimit: monthlyQuota, used: 0 }],
    ["tenant_canceled", { tenantId: "tenant_canceled", plan: "scout_99", status: "canceled", quotaLimit: monthlyQuota, used: 0 }]
  ]);

  const opportunities = new Map([
    ["opp_a1", { id: "opp_a1", tenantId: "tenant_alpha", title: "Virginia SBDC Micro-Grant", draftOnly: true }],
    ["opp_b1", { id: "opp_b1", tenantId: "tenant_beta", title: "Hampton Roads Small Biz Voucher", draftOnly: true }]
  ]);

  const seenWebhookEvents = new Set();

  function authorizeScoutRequest(session) {
    if (!session || !session.tenantId || session.role !== "scout_member") {
      return { ok: false, status: 401, error: "UNAUTHORIZED" };
    }
    if (session.tenantId === "house_of_jazzu_owner") {
      return { ok: false, status: 403, error: "PRIVATE_OWNER_BOUNDARY" };
    }
    const tenant = tenants.get(session.tenantId);
    if (!tenant) {
      return { ok: false, status: 403, error: "UNKNOWN_TENANT" };
    }
    if (!["active", "trialing"].includes(tenant.status)) {
      return { ok: false, status: 402, error: "SUBSCRIPTION_INACTIVE", statusCode: tenant.status };
    }
    return { ok: true, tenant };
  }

  function getOpportunity(session, oppId) {
    const auth = authorizeScoutRequest(session);
    if (!auth.ok) return auth;

    if (privateHouseOfJazzuRecords.has(oppId)) {
      return { ok: false, status: 404, error: "NOT_FOUND" };
    }

    const record = opportunities.get(oppId);
    if (!record || record.tenantId !== session.tenantId) {
      return { ok: false, status: 404, error: "NOT_FOUND" };
    }
    return { ok: true, status: 200, data: { ...record } };
  }

  function runScoutAction(session, units = 1) {
    const auth = authorizeScoutRequest(session);
    if (!auth.ok) return auth;

    const tenant = auth.tenant;
    if (tenant.used + units > tenant.quotaLimit) {
      return {
        ok: false,
        status: 429,
        error: "QUOTA_EXCEEDED",
        remaining: Math.max(0, tenant.quotaLimit - tenant.used)
      };
    }
    tenant.used += units;
    return { ok: true, status: 200, used: tenant.used, remaining: tenant.quotaLimit - tenant.used };
  }

  function handleStripeWebhook({ rawBody, signatureHeader, nowSec = Math.floor(Date.now() / 1000) }) {
    if (!signatureHeader) {
      return { ok: false, status: 400, error: "MISSING_SIGNATURE" };
    }
    const parts = Object.fromEntries(
      signatureHeader.split(",").map((kv) => {
        const [k, v] = kv.split("=");
        return [k, v];
      })
    );
    const ts = Number(parts.t);
    const v1 = parts.v1;
    if (!Number.isFinite(ts) || !v1) {
      return { ok: false, status: 400, error: "MALFORMED_SIGNATURE" };
    }
    if (Math.abs(nowSec - ts) > 300) {
      return { ok: false, status: 400, error: "TIMESTAMP_OUT_OF_TOLERANCE" };
    }

    const expected = crypto
      .createHmac("sha256", webhookSecret)
      .update(`${ts}.${rawBody}`, "utf8")
      .digest("hex");

    const sigBuf = Buffer.from(v1, "hex");
    const expBuf = Buffer.from(expected, "hex");
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return { ok: false, status: 401, error: "INVALID_SIGNATURE" };
    }

    const event = JSON.parse(rawBody);
    if (seenWebhookEvents.has(event.id)) {
      return { ok: true, status: 200, duplicate: true, applied: false };
    }
    seenWebhookEvents.add(event.id);

    if (event.type === "customer.subscription.updated" || event.type === "customer.subscription.deleted") {
      const tenant = tenants.get(event.data.tenantId);
      if (tenant) {
        tenant.status = event.data.status;
      }
    }
    return { ok: true, status: 200, duplicate: false, applied: true };
  }

  function getTenantState(tenantId) {
    return tenants.get(tenantId);
  }

  return { getOpportunity, runScoutAction, handleStripeWebhook, getTenantState };
}

describe("Nia Scout Phase 10 Acceptance Suite", () => {
  it("enforces cross-tenant isolation and blocks House of Jazzu private records", () => {
    const app = createScoutHarness();
    const alphaSession = { tenantId: "tenant_alpha", role: "scout_member" };

    const own = app.getOpportunity(alphaSession, "opp_a1");
    assert.equal(own.status, 200);
    assert.equal(own.data.tenantId, "tenant_alpha");

    const crossTenant = app.getOpportunity(alphaSession, "opp_b1");
    assert.equal(crossTenant.status, 404);
    assert.equal(crossTenant.error, "NOT_FOUND");

    const privateLeak = app.getOpportunity(alphaSession, "grant_private_1");
    assert.equal(privateLeak.status, 404);
    assert.equal(privateLeak.error, "NOT_FOUND");
  });

  it("gates access on subscription status and updates via webhook transitions", () => {
    const secret = "whsec_acceptance_key";
    const app = createScoutHarness({ webhookSecret: secret });
    const nowSec = 1798896000;

    const pastDueRes = app.runScoutAction({ tenantId: "tenant_past_due", role: "scout_member" }, 1);
    assert.equal(pastDueRes.status, 402);
    assert.equal(pastDueRes.error, "SUBSCRIPTION_INACTIVE");

    const canceledRes = app.runScoutAction({ tenantId: "tenant_canceled", role: "scout_member" }, 1);
    assert.equal(canceledRes.status, 402);

    const payload = JSON.stringify({
      id: "evt_sub_reactivated_1",
      type: "customer.subscription.updated",
      data: { tenantId: "tenant_past_due", status: "active" }
    });
    const sig = signStripePayload(payload, secret, nowSec);
    const hookRes = app.handleStripeWebhook({ rawBody: payload, signatureHeader: sig, nowSec });
    assert.equal(hookRes.status, 200);
    assert.equal(hookRes.applied, true);

    const afterReactivate = app.runScoutAction({ tenantId: "tenant_past_due", role: "scout_member" }, 1);
    assert.equal(afterReactivate.status, 200);
    assert.equal(afterReactivate.used, 1);
  });

  it("enforces per-tenant monthly usage limits without bleeding across tenants", () => {
    const app = createScoutHarness({ monthlyQuota: 3 });
    const alpha = { tenantId: "tenant_alpha", role: "scout_member" };
    const beta = { tenantId: "tenant_beta", role: "scout_member" };

    assert.equal(app.runScoutAction(alpha, 2).status, 200);
    assert.equal(app.runScoutAction(alpha, 1).status, 200);

    const overLimit = app.runScoutAction(alpha, 1);
    assert.equal(overLimit.status, 429);
    assert.equal(overLimit.error, "QUOTA_EXCEEDED");
    assert.equal(overLimit.remaining, 0);

    // Beta quota remains untouched
    const betaRes = app.runScoutAction(beta, 1);
    assert.equal(betaRes.status, 200);
    assert.equal(betaRes.remaining, 2);
  });

  it("rejects invalid signatures, stale timestamps, and replayed webhook events", () => {
    const secret = "whsec_replay_guard";
    const app = createScoutHarness({ webhookSecret: secret });
    const nowSec = 1798896000;

    const payload = JSON.stringify({
      id: "evt_cancel_1",
      type: "customer.subscription.deleted",
      data: { tenantId: "tenant_alpha", status: "canceled" }
    });

    // 1. Bad signature
    const badSig = app.handleStripeWebhook({
      rawBody: payload,
      signatureHeader: signStripePayload(payload, "whsec_wrong", nowSec),
      nowSec
    });
    assert.equal(badSig.status, 401);
    assert.equal(app.getTenantState("tenant_alpha").status, "active");

    // 2. Stale timestamp (> 300s)
    const staleSig = app.handleStripeWebhook({
      rawBody: payload,
      signatureHeader: signStripePayload(payload, secret, nowSec - 600),
      nowSec
    });
    assert.equal(staleSig.status, 400);
    assert.equal(staleSig.error, "TIMESTAMP_OUT_OF_TOLERANCE");

    // 3. Valid first delivery
    const validSig = signStripePayload(payload, secret, nowSec);
    const first = app.handleStripeWebhook({ rawBody: payload, signatureHeader: validSig, nowSec });
    assert.equal(first.status, 200);
    assert.equal(first.applied, true);
    assert.equal(app.getTenantState("tenant_alpha").status, "canceled");

    // 4. Replay of same event.id is deduplicated and does not re-apply
    const replay = app.handleStripeWebhook({ rawBody: payload, signatureHeader: validSig, nowSec });
    assert.equal(replay.status, 200);
    assert.equal(replay.duplicate, true);
    assert.equal(replay.applied, false);
  });
});
