"use strict";

const { describe, it, after } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("crypto");
const http = require("node:http");
const express = require("express");

const { createInMemoryTenantStore, assertCommercialTenantId } = require("../tenant-store");
const { createScoutWebhookRouter } = require("../../routes/scout-webhook-router");

const TEST_SECRET = "whsec_test_nia_scout_secret";

function signPayload(rawBody, timestampSec, secret = TEST_SECRET) {
  const signedPayload = `${timestampSec}.${rawBody}`;
  const digest = crypto.createHmac("sha256", secret).update(signedPayload, "utf8").digest("hex");
  return `t=${timestampSec},v1=${digest}`;
}

function startWebhookServer({ tenantStore, nowSec, webhookSecret = TEST_SECRET }) {
  const app = express();
  app.use(
    "/api/v1/scout/webhooks",
    createScoutWebhookRouter({
      tenantStore,
      webhookSecret,
      toleranceSeconds: 300,
      nowProvider: () => nowSec
    })
  );

  const server = http.createServer(app);
  return new Promise((resolve, reject) => {
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({
        baseUrl: `http://127.0.0.1:${addr.port}`,
        close: () => new Promise((res) => server.close(res))
      });
    });
    server.on("error", reject);
  });
}

async function postWebhook(baseUrl, rawBody, signatureHeader) {
  const res = await fetch(`${baseUrl}/api/v1/scout/webhooks/stripe`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(signatureHeader ? { "stripe-signature": signatureHeader } : {})
    },
    body: rawBody
  });
  const json = await res.json();
  return { status: res.status, json };
}

describe("Nia Scout tenant-store & Stripe webhook router", () => {
  const closers = [];
  after(async () => {
    while (closers.length) {
      await closers.pop()();
    }
  });

  it("blocks House of Jazzu owner scopes in tenant-store", async () => {
    assert.throws(() => assertCommercialTenantId("house_of_jazzu_owner"), /PRIVATE_OWNER_BOUNDARY|owner/i);
    const store = createInMemoryTenantStore();
    await assert.rejects(() => store.getTenant("house_of_jazzu_llc"), /PRIVATE_OWNER_BOUNDARY|owner/i);
  });

  it("enforces per-tenant monthly quotas and blocks inactive subscriptions", async () => {
    const store = createInMemoryTenantStore({
      seedTenants: [
        { tenantId: "tenant_alpha", subscriptionStatus: "active", quotaLimit: 3 },
        { tenantId: "tenant_paused", subscriptionStatus: "past_due", quotaLimit: 10 }
      ]
    });

    const q1 = await store.consumeQuota("tenant_alpha", 2, "2027-01");
    assert.deepEqual(q1, { allowed: true, used: 2, remaining: 1, limit: 3 });

    const q2 = await store.consumeQuota("tenant_alpha", 2, "2027-01");
    assert.equal(q2.allowed, false);
    assert.equal(q2.remaining, 1);

    const qNextMonth = await store.consumeQuota("tenant_alpha", 1, "2027-02");
    assert.equal(qNextMonth.allowed, true);

    const paused = await store.consumeQuota("tenant_paused", 1, "2027-01");
    assert.equal(paused.allowed, false);
  });

  it("rejects missing, invalid, and stale/replayed Stripe signatures", async () => {
    const nowSec = 1_767_350_000;
    const store = createInMemoryTenantStore({
      seedTenants: [{ tenantId: "tenant_alpha", subscriptionStatus: "incomplete", quotaLimit: 100 }]
    });
    const srv = await startWebhookServer({ tenantStore: store, nowSec });
    closers.push(srv.close);

    const payload = JSON.stringify({
      id: "evt_bad_sig",
      type: "invoice.paid",
      created: nowSec,
      data: { object: { metadata: { tenantId: "tenant_alpha" } } }
    });

    const missing = await postWebhook(srv.baseUrl, payload, null);
    assert.equal(missing.status, 400);
    assert.equal(missing.json.error, "INVALID_SIGNATURE_HEADER");

    const wrongSig = await postWebhook(srv.baseUrl, payload, `t=${nowSec},v1=${"0".repeat(64)}`);
    assert.equal(wrongSig.status, 400);
    assert.equal(wrongSig.json.error, "INVALID_SIGNATURE");

    const staleSig = signPayload(payload, nowSec - 301);
    const stale = await postWebhook(srv.baseUrl, payload, staleSig);
    assert.equal(stale.status, 400);
    assert.equal(stale.json.error, "TIMESTAMP_OUT_OF_TOLERANCE");
  });

  it("applies Stripe events idempotently and deduplicates replayed event IDs", async () => {
    const nowSec = 1_767_350_000;
    const store = createInMemoryTenantStore({
      seedTenants: [{ tenantId: "tenant_alpha", subscriptionStatus: "incomplete", quotaLimit: 100 }]
    });
    const srv = await startWebhookServer({ tenantStore: store, nowSec });
    closers.push(srv.close);

    const paidEvent = {
      id: "evt_paid_1",
      type: "invoice.paid",
      created: nowSec,
      data: { object: { metadata: { tenantId: "tenant_alpha" } } }
    };
    const paidRaw = JSON.stringify(paidEvent);
    const paidSig = signPayload(paidRaw, nowSec);

    const first = await postWebhook(srv.baseUrl, paidRaw, paidSig);
    assert.equal(first.status, 200);
    assert.equal(first.json.applied, true);
    assert.equal(first.json.subscriptionStatus, "active");

    const replay = await postWebhook(srv.baseUrl, paidRaw, paidSig);
    assert.equal(replay.status, 200);
    assert.equal(replay.json.duplicate, true);
    assert.equal(replay.json.applied, false);

    const cancelEvent = {
      id: "evt_cancel_1",
      type: "customer.subscription.deleted",
      created: nowSec + 10,
      data: { object: { status: "canceled", metadata: { tenantId: "tenant_alpha" } } }
    };
    const cancelRaw = JSON.stringify(cancelEvent);
    const cancelSig = signPayload(cancelRaw, nowSec + 10);

    const canceled = await postWebhook(srv.baseUrl, cancelRaw, cancelSig);
    assert.equal(canceled.status, 200);
    assert.equal(canceled.json.subscriptionStatus, "canceled");

    const tenant = await store.getTenant("tenant_alpha");
    assert.equal(tenant.subscriptionStatus, "canceled");
  });
});
