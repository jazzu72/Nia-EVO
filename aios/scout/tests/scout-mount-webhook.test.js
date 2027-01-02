"use strict";

const { describe, it, before, after } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("crypto");
const http = require("http");
const express = require("express");

const { createScoutMount } = require("../mount-scout");

const WEBHOOK_SECRET = "whsec_test_scout_mount_secret_12345";

function signStripePayload(rawBody, secret = WEBHOOK_SECRET, timestampSec) {
  const ts = timestampSec || Math.floor(Date.now() / 1000);
  const signedPayload = `${ts}.${rawBody}`;
  const sig = crypto.createHmac("sha256", secret).update(signedPayload, "utf8").digest("hex");
  return `t=${ts},v1=${sig}`;
}

function createInMemoryScoutPool() {
  const state = {
    tenants: new Map(),
    subscriptions: new Map(),
    quotas: new Map(),
    webhookEvents: new Map()
  };

  function makeClient() {
    let currentTenantId = null;

    async function query(sql, params = []) {
      const q = String(sql).replace(/\s+/g, " ").trim();

      if (q === "BEGIN" || q === "COMMIT" || q === "ROLLBACK") {
        if (q !== "BEGIN") currentTenantId = null;
        return { rowCount: 0, rows: [] };
      }
      if (q.startsWith("SELECT set_config('app.current_tenant_id'")) {
        currentTenantId = params[0] || null;
        return { rowCount: 1, rows: [{ set_config: currentTenantId }] };
      }
      if (q.startsWith("INSERT INTO scout_webhook_events")) {
        const [eventId, tenantId, eventType, eventCreated, payloadHash] = params;
        if (state.webhookEvents.has(eventId)) {
          return { rowCount: 0, rows: [] };
        }
        state.webhookEvents.set(eventId, {
          stripe_event_id: eventId,
          tenant_id: tenantId,
          event_type: eventType,
          event_created: eventCreated,
          payload_sha256: payloadHash,
          processing_state: "applied",
          error_reason: null
        });
        return { rowCount: 1, rows: [{ stripe_event_id: eventId }] };
      }
      if (q.startsWith("SELECT tenant_id FROM scout_tenants WHERE stripe_customer_id")) {
        const match = [...state.tenants.values()].find((t) => t.stripe_customer_id === params[0]);
        return { rowCount: match ? 1 : 0, rows: match ? [{ tenant_id: match.tenant_id }] : [] };
      }
      if (q.startsWith("UPDATE scout_webhook_events SET tenant_id")) {
        const [tenantId, eventId] = params;
        const ev = state.webhookEvents.get(eventId);
        if (ev) ev.tenant_id = tenantId;
        return { rowCount: ev ? 1 : 0, rows: [] };
      }
      if (q.startsWith("UPDATE scout_webhook_events") && q.includes("processing_state")) {
        const match = q.match(/processing_state = '(applied|duplicate|ignored|dead_letter)'/);
        const nextState = match ? match[1] : "applied";
        const eventId = params[0];
        const reason = q.includes("error_reason = $2") ? params[1] : null;
        const ev = state.webhookEvents.get(eventId);
        if (ev) {
          ev.processing_state = nextState;
          ev.error_reason = reason;
        }
        return { rowCount: ev ? 1 : 0, rows: [] };
      }
      if (q.includes("FROM scout_tenants WHERE tenant_id = $1 FOR UPDATE")) {
        const row = state.tenants.get(params[0]);
        return { rowCount: row ? 1 : 0, rows: row ? [{ ...row }] : [] };
      }
      if (q.startsWith("INSERT INTO scout_tenants (tenant_id, business_name, stripe_customer_id")) {
        const [tenantId, businessName, customerId, quotaLimit, eventTs] = params;
        const row = {
          tenant_id: tenantId,
          business_name: businessName,
          plan_code: "scout_99",
          monthly_price_cents: 9900,
          stripe_customer_id: customerId || null,
          default_quota_limit: quotaLimit,
          last_event_ts: Number(eventTs || 0),
          updated_at: Date.now()
        };
        state.tenants.set(tenantId, row);
        return { rowCount: 1, rows: [{ ...row }] };
      }
      if (q.startsWith("UPDATE scout_tenants SET stripe_customer_id")) {
        const [tenantId, customerId, eventTs] = params;
        const row = state.tenants.get(tenantId);
        if (row) {
          row.stripe_customer_id = customerId || row.stripe_customer_id;
          row.last_event_ts = Math.max(Number(row.last_event_ts || 0), Number(eventTs || 0));
          row.updated_at = Date.now();
        }
        return { rowCount: row ? 1 : 0, rows: [] };
      }
      if (q.startsWith("INSERT INTO scout_subscriptions")) {
        const [tenantId, subId, priceId, status, periodStart, periodEnd, cancelAtEnd, eventTs] = params;
        state.subscriptions.set(subId, {
          tenant_id: tenantId,
          stripe_subscription_id: subId,
          stripe_price_id: priceId,
          status,
          current_period_start: periodStart,
          current_period_end: periodEnd,
          cancel_at_period_end: cancelAtEnd,
          last_event_ts: Number(eventTs || 0),
          updated_at: Date.now()
        });
        return { rowCount: 1, rows: [] };
      }
      if (q.startsWith("INSERT INTO scout_monthly_usage_quotas")) {
        const [tenantId, periodKey, quotaLimit] = params;
        const key = `${tenantId}:${periodKey}`;
        if (!state.quotas.has(key)) {
          state.quotas.set(key, { tenant_id: tenantId, period_key: periodKey, quota_limit: quotaLimit, units_used: 0 });
        }
        return { rowCount: 1, rows: [] };
      }
      if (q.startsWith("SELECT tenant_id, business_name") && q.includes("FROM scout_tenants")) {
        const row = state.tenants.get(params[0]);
        return { rowCount: row ? 1 : 0, rows: row ? [{ ...row }] : [] };
      }
      if (q.startsWith("SELECT stripe_subscription_id") && q.includes("FROM scout_subscriptions")) {
        const rows = [...state.subscriptions.values()].filter((s) => s.tenant_id === params[0]);
        return { rowCount: rows.length, rows: rows.slice(0, 1) };
      }

      throw new Error(`UNHANDLED_QUERY: ${q}`);
    }

    return { query, release() {} };
  }

  return {
    state,
    async connect() {
      return makeClient();
    }
  };
}

function postJson(baseUrl, path, rawBody, headers = {}) {
  return new Promise((resolve, reject) => {
    const url = new URL(path, baseUrl);
    const req = http.request(
      {
        hostname: url.hostname,
        port: url.port,
        path: url.pathname,
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(rawBody),
          ...headers
        }
      },
      (res) => {
        let data = "";
        res.on("data", (chunk) => {
          data += chunk;
        });
        res.on("end", () => {
          let parsed = null;
          try {
            parsed = JSON.parse(data);
          } catch (_) {
            parsed = data;
          }
          resolve({ status: res.statusCode, body: parsed });
        });
      }
    );
    req.on("error", reject);
    req.write(rawBody);
    req.end();
  });
}

describe("POST /api/v1/scout/webhooks/stripe & /submissions guard", () => {
  let server;
  let baseUrl;
  let pool;

  before(async () => {
    pool = createInMemoryScoutPool();
    const app = express();

    const { mount } = createScoutMount({
      databaseUrl: "postgres://mock:5432/scout_test",
      webhookSecret: WEBHOOK_SECRET,
      pool,
      liveBillingEnabled: false,
      resolveSession: (req) => {
        const tenantId = req.headers["x-tenant-id"];
        if (!tenantId) return null;
        return { tenantId, role: "tenant_member" };
      },
      scoutService: {
        async createDraftPacket() {
          return { id: "draft_1", draftOnly: true };
        }
      }
    });

    app.use("/api/v1/scout", mount);

    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address();
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it("rejects missing and invalid Stripe HMAC signatures", async () => {
    const payload = JSON.stringify({
      id: "evt_bad_sig_1",
      type: "invoice.paid",
      created: Math.floor(Date.now() / 1000),
      data: { object: { subscription: "sub_1", metadata: { tenantId: "tenant_alpha" } } }
    });

    const missingSig = await postJson(baseUrl, "/api/v1/scout/webhooks/stripe", payload);
    assert.ok([400, 401].includes(missingSig.status), `Expected 400/401, got ${missingSig.status}`);

    const wrongSig = await postJson(baseUrl, "/api/v1/scout/webhooks/stripe", payload, {
      "Stripe-Signature": signStripePayload(payload, "whsec_wrong_secret")
    });
    assert.ok([400, 401].includes(wrongSig.status), `Expected 400/401, got ${wrongSig.status}`);
  });

  it("accepts a valid webhook once and deduplicates replayed event IDs", async () => {
    const event = {
      id: "evt_mount_replay_1",
      type: "invoice.paid",
      created: Math.floor(Date.now() / 1000),
      data: { object: { subscription: "sub_alpha_mount", metadata: { tenantId: "tenant_alpha" } } }
    };
    const rawBody = JSON.stringify(event);
    const sig = signStripePayload(rawBody);

    const first = await postJson(baseUrl, "/api/v1/scout/webhooks/stripe", rawBody, {
      "Stripe-Signature": sig
    });
    assert.ok([200, 202].includes(first.status), `Expected 200/202, got ${first.status}`);
    assert.equal(pool.state.webhookEvents.size, 1);

    const replay = await postJson(baseUrl, "/api/v1/scout/webhooks/stripe", rawBody, {
      "Stripe-Signature": sig
    });
    assert.ok([200, 202].includes(replay.status), `Expected 200/202 on replay, got ${replay.status}`);
    assert.equal(pool.state.webhookEvents.size, 1);
    assert.equal(pool.state.subscriptions.size, 1);
  });

  it("returns 403 on /submissions and /submissions/:id to enforce draft-only mode", async () => {
    const body = JSON.stringify({ grantId: "g_1" });
    const headers = { "x-tenant-id": "tenant_alpha" };

    const resRoot = await postJson(baseUrl, "/api/v1/scout/submissions", body, headers);
    assert.equal(resRoot.status, 403);
    assert.equal(resRoot.body.draftOnly, true);
    assert.equal(resRoot.body.externalSubmissionAllowed, false);

    const resId = await postJson(baseUrl, "/api/v1/scout/submissions/sub_999", body, headers);
    assert.equal(resId.status, 403);
    assert.equal(resId.body.externalSubmissionAllowed, false);
  });
});
