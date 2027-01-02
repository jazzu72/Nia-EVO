"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("crypto");

const {
  createPgTenantStore,
  assertCommercialTenantId,
  currentPeriodKey
} = require("../pg-tenant-store");

const RESERVED_OWNERS = new Set([
  "house_of_jazzu_owner",
  "house_of_jazzu_llc",
  "owner"
]);

function createMockPgPool() {
  const state = {
    tenants: new Map(),
    subscriptions: new Map(),
    quotas: new Map(),
    webhookEvents: new Map(),
    rlsSessionLog: []
  };

  function makeClient() {
    let txActive = false;
    let currentTenantId = null;

    function checkRls(tenantId) {
      if (!currentTenantId) return;
      if (tenantId && tenantId !== currentTenantId) {
        const err = new Error(`RLS_VIOLATION: tenant ${tenantId} != ${currentTenantId}`);
        err.code = "42501";
        throw err;
      }
    }

    async function query(sql, params = []) {
      const q = String(sql).replace(/\s+/g, " ").trim();

      if (q === "BEGIN") {
        txActive = true;
        return { rowCount: 0, rows: [] };
      }
      if (q === "COMMIT") {
        txActive = false;
        currentTenantId = null;
        return { rowCount: 0, rows: [] };
      }
      if (q === "ROLLBACK") {
        txActive = false;
        currentTenantId = null;
        return { rowCount: 0, rows: [] };
      }
      if (q.startsWith("SELECT set_config('app.current_tenant_id'")) {
        currentTenantId = params[0] || null;
        state.rlsSessionLog.push({ txActive, currentTenantId });
        return { rowCount: 1, rows: [{ set_config: currentTenantId }] };
      }

      if (q.startsWith("SELECT tenant_id, business_name") && q.includes("FROM scout_tenants")) {
        const id = params[0];
        checkRls(id);
        const row = state.tenants.get(id);
        return { rowCount: row ? 1 : 0, rows: row ? [{ ...row }] : [] };
      }

      if (q.startsWith("SELECT stripe_subscription_id") && q.includes("FROM scout_subscriptions")) {
        const id = params[0];
        checkRls(id);
        const rows = [...state.subscriptions.values()]
          .filter((s) => s.tenant_id === id)
          .sort((a, b) => b.updated_at - a.updated_at);
        return { rowCount: rows.length, rows: rows.slice(0, 1).map((r) => ({ ...r })) };
      }

      if (q.startsWith("INSERT INTO scout_tenants") && q.includes("ON CONFLICT (tenant_id) DO UPDATE")) {
        const [tenantId, businessName, stripeCustomerId, quotaLimit, overrideLimit] = params;
        if (RESERVED_OWNERS.has(String(tenantId).toLowerCase())) {
          const err = new Error("PRIVATE_OWNER_BOUNDARY");
          err.code = "23514";
          throw err;
        }
        const existing = state.tenants.get(tenantId);
        const nextRow = existing
          ? {
              ...existing,
              business_name: businessName,
              stripe_customer_id: stripeCustomerId || existing.stripe_customer_id,
              default_quota_limit: overrideLimit || existing.default_quota_limit,
              updated_at: Date.now()
            }
          : {
              tenant_id: tenantId,
              business_name: businessName,
              plan_code: "scout_99",
              monthly_price_cents: 9900,
              stripe_customer_id: stripeCustomerId || null,
              default_quota_limit: quotaLimit,
              last_event_ts: 0,
              updated_at: Date.now()
            };
        state.tenants.set(tenantId, nextRow);
        return { rowCount: 1, rows: [{ ...nextRow }] };
      }

      if (q.startsWith("INSERT INTO scout_subscriptions") && q.includes("ON CONFLICT (stripe_subscription_id) DO UPDATE")) {
        const [tenantId, subId, priceId, status, periodStart, periodEnd, cancelAtEnd, eventTs] = params;
        const existing = state.subscriptions.get(subId);
        const nextRow = {
          tenant_id: tenantId,
          stripe_subscription_id: subId,
          stripe_price_id: priceId || (existing && existing.stripe_price_id) || "price_scout_99_test",
          status,
          current_period_start: periodStart || (existing && existing.current_period_start) || null,
          current_period_end: periodEnd || (existing && existing.current_period_end) || null,
          cancel_at_period_end: cancelAtEnd ?? false,
          last_event_ts: Math.max((existing && existing.last_event_ts) || 0, Number(eventTs || 0)),
          updated_at: Date.now()
        };
        state.subscriptions.set(subId, nextRow);
        return { rowCount: 1, rows: [{ ...nextRow }] };
      }

      if (q.startsWith("INSERT INTO scout_monthly_usage_quotas")) {
        const [tenantId, periodKey, quotaLimit] = params;
        const key = `${tenantId}:${periodKey}`;
        if (!state.quotas.has(key)) {
          state.quotas.set(key, {
            tenant_id: tenantId,
            period_key: periodKey,
            quota_limit: quotaLimit,
            units_used: 0
          });
        }
        return { rowCount: 1, rows: [] };
      }

      if (q.includes("FROM scout_tenants t") && q.includes("subscription_status")) {
        const id = params[0];
        checkRls(id);
        const tenant = state.tenants.get(id);
        if (!tenant) return { rowCount: 0, rows: [] };
        const sub = [...state.subscriptions.values()]
          .filter((s) => s.tenant_id === id)
          .sort((a, b) => b.updated_at - a.updated_at)[0];
        return {
          rowCount: 1,
          rows: [{
            default_quota_limit: tenant.default_quota_limit,
            subscription_status: sub ? sub.status : "incomplete"
          }]
        };
      }

      if (q.includes("FROM scout_consume_quota($1, $2, $3)")) {
        const [tenantId, periodKey, cost] = params;
        checkRls(tenantId);
        const key = `${tenantId}:${periodKey}`;
        const row = state.quotas.get(key);
        if (!row) return { rowCount: 1, rows: [{ allowed: false, used: 0, remaining: 0, quota_limit: 0 }] };
        if (row.units_used + cost > row.quota_limit) {
          return {
            rowCount: 1,
            rows: [{
              allowed: false,
              used: row.units_used,
              remaining: Math.max(0, row.quota_limit - row.units_used),
              quota_limit: row.quota_limit
            }]
          };
        }
        row.units_used += cost;
        return {
          rowCount: 1,
          rows: [{
            allowed: true,
            used: row.units_used,
            remaining: row.quota_limit - row.units_used,
            quota_limit: row.quota_limit
          }]
        };
      }

      if (q.startsWith("INSERT INTO scout_webhook_events")) {
        const [eventId, tenantId, eventType, eventCreated, payloadHash] = params;
        if (state.webhookEvents.has(eventId)) {
          return { rowCount: 0, rows: [] };
        }
        const ev = {
          stripe_event_id: eventId,
          tenant_id: tenantId,
          event_type: eventType,
          event_created: eventCreated,
          payload_sha256: payloadHash,
          processing_state: "applied",
          error_reason: null
        };
        state.webhookEvents.set(eventId, ev);
        return { rowCount: 1, rows: [{ stripe_event_id: eventId }] };
      }

      if (q.startsWith("SELECT tenant_id FROM scout_tenants WHERE stripe_customer_id")) {
        const customerId = params[0];
        const match = [...state.tenants.values()].find((t) => t.stripe_customer_id === customerId);
        return { rowCount: match ? 1 : 0, rows: match ? [{ tenant_id: match.tenant_id }] : [] };
      }

      if (q.startsWith("UPDATE scout_webhook_events SET tenant_id")) {
        const [tenantId, eventId] = params;
        const ev = state.webhookEvents.get(eventId);
        if (ev) ev.tenant_id = tenantId;
        return { rowCount: ev ? 1 : 0, rows: [] };
      }

      if (q.startsWith("UPDATE scout_webhook_events") && q.includes("processing_state")) {
        const stateMatch = q.match(/processing_state = '(applied|duplicate|ignored|dead_letter)'/);
        const nextState = stateMatch ? stateMatch[1] : "applied";
        const hasReason = q.includes("error_reason = $2");
        const eventId = params[0];
        const reason = hasReason ? params[1] : null;
        const ev = state.webhookEvents.get(eventId);
        if (ev) {
          ev.processing_state = nextState;
          ev.error_reason = reason;
        }
        return { rowCount: ev ? 1 : 0, rows: [] };
      }

      if (q.includes("FROM scout_tenants WHERE tenant_id = $1 FOR UPDATE")) {
        const id = params[0];
        checkRls(id);
        const row = state.tenants.get(id);
        return { rowCount: row ? 1 : 0, rows: row ? [{ ...row }] : [] };
      }

      if (q.startsWith("INSERT INTO scout_tenants (tenant_id, business_name, stripe_customer_id")) {
        const [tenantId, businessName, customerId, quotaLimit, eventTs] = params;
        if (RESERVED_OWNERS.has(String(tenantId).toLowerCase())) {
          const err = new Error("PRIVATE_OWNER_BOUNDARY");
          err.code = "23514";
          throw err;
        }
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
        checkRls(tenantId);
        const row = state.tenants.get(tenantId);
        if (row) {
          row.stripe_customer_id = customerId || row.stripe_customer_id;
          row.last_event_ts = Math.max(Number(row.last_event_ts || 0), Number(eventTs || 0));
          row.updated_at = Date.now();
        }
        return { rowCount: row ? 1 : 0, rows: [] };
      }

      throw new Error(`UNHANDLED_MOCK_QUERY: ${q}`);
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

describe("pg-tenant-store integration (mock pg.Pool + RLS scoping)", () => {
  it("blocks House of Jazzu owner scopes fail-closed", async () => {
    const pool = createMockPgPool();
    const store = createPgTenantStore({ pool });

    assert.throws(() => assertCommercialTenantId("house_of_jazzu_owner"), /PRIVATE_OWNER_BOUNDARY/);
    await assert.rejects(() => store.getTenant("house_of_jazzu_llc"), /PRIVATE_OWNER_BOUNDARY/);
    await assert.rejects(
      () => store.applyStripeEvent({
        id: "evt_owner_1",
        type: "invoice.paid",
        created: 1767350000,
        data: { object: { metadata: { tenantId: "owner" } } }
      }),
      /PRIVATE_OWNER_BOUNDARY/
    );
  });

  it("scopes app.current_tenant_id per transaction and isolates quotas", async () => {
    const pool = createMockPgPool();
    const store = createPgTenantStore({ pool, defaultQuotaLimit: 3 });
    const period = currentPeriodKey();

    await store.upsertTenant({
      tenantId: "tenant_alpha",
      businessName: "Alpha Grants",
      quotaLimit: 3,
      subscriptionStatus: "active"
    });
    await store.upsertTenant({
      tenantId: "tenant_beta",
      businessName: "Beta Labs",
      quotaLimit: 3,
      subscriptionStatus: "active"
    });

    const a1 = await store.consumeQuota("tenant_alpha", 2, period);
    assert.deepEqual(a1, { allowed: true, used: 2, remaining: 1, limit: 3 });

    const a2 = await store.consumeQuota("tenant_alpha", 2, period);
    assert.equal(a2.allowed, false);
    assert.equal(a2.remaining, 1);

    const b1 = await store.consumeQuota("tenant_beta", 3, period);
    assert.deepEqual(b1, { allowed: true, used: 3, remaining: 0, limit: 3 });

    const scopedTenants = pool.state.rlsSessionLog.map((x) => x.currentTenantId);
    assert.ok(scopedTenants.includes("tenant_alpha"));
    assert.ok(scopedTenants.includes("tenant_beta"));
  });

  it("deduplicates replayed Stripe events and rejects stale out-of-order events", async () => {
    const pool = createMockPgPool();
    const store = createPgTenantStore({ pool, defaultQuotaLimit: 100 });
    const baseTs = 1767350000;

    const paidEvent = {
      id: "evt_pg_paid_1",
      type: "invoice.paid",
      created: baseTs,
      data: { object: { subscription: "sub_alpha_1", metadata: { tenantId: "tenant_alpha" } } }
    };
    const rawPaid = JSON.stringify(paidEvent);
    const hashPaid = crypto.createHash("sha256").update(rawPaid).digest("hex");
    assert.equal(hashPaid.length, 64);

    const first = await store.applyStripeEvent(paidEvent, rawPaid);
    assert.equal(first.applied, true);
    assert.equal(first.subscriptionStatus, "active");

    const replay = await store.applyStripeEvent(paidEvent, rawPaid);
    assert.equal(replay.duplicate, true);
    assert.equal(replay.applied, false);

    const staleCancel = {
      id: "evt_pg_stale_cancel",
      type: "customer.subscription.deleted",
      created: baseTs - 60,
      data: { object: { subscription: "sub_alpha_1", metadata: { tenantId: "tenant_alpha" } } }
    };
    const staleRes = await store.applyStripeEvent(staleCancel, JSON.stringify(staleCancel));
    assert.equal(staleRes.ignored, true);
    assert.equal(staleRes.reason, "STALE_EVENT_TIMESTAMP");

    const tenant = await store.getTenant("tenant_alpha");
    assert.equal(tenant.subscriptionStatus, "active");
  });
});

describe("optional live PostgreSQL RLS & migration verification", {
  skip: !(process.env.SCOUT_PG_INTEGRATION === "1" && process.env.DATABASE_URL)
}, () => {
  it("verifies scout_* tables and reserved owner CHECK constraint on live DB", async () => {
    const { Pool } = require("pg");
    const pool = new Pool({ connectionString: process.env.DATABASE_URL });
    try {
      const res = await pool.query(
        `SELECT table_name FROM information_schema.tables
          WHERE table_schema = 'public' AND table_name LIKE 'scout_%'
          ORDER BY table_name`
      );
      const names = res.rows.map((r) => r.table_name);
      for (const expected of [
        "scout_tenants",
        "scout_subscriptions",
        "scout_monthly_usage_quotas",
        "scout_webhook_events"
      ]) {
        assert.ok(names.includes(expected), `Missing table ${expected}`);
      }

      await assert.rejects(
        () => pool.query(
          `INSERT INTO scout_tenants (tenant_id, business_name) VALUES ('house_of_jazzu_owner', 'Owner')`
        ),
        /23514|PRIVATE_OWNER_BOUNDARY/
      );
    } finally {
      await pool.end();
    }
  });
});
