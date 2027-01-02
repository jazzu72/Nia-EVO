"use strict";

const crypto = require("crypto");

const RESERVED_OWNER_TENANTS = new Set([
  "house_of_jazzu_owner",
  "house_of_jazzu_llc",
  "owner"
]);

const ALLOWED_SUB_STATUSES = new Set([
  "incomplete",
  "trialing",
  "active",
  "past_due",
  "unpaid",
  "canceled"
]);

function assertCommercialTenantId(tenantId) {
  const normalized = String(tenantId || "").trim().toLowerCase();
  if (!normalized) {
    const err = new Error("TENANT_ID_REQUIRED: commercial tenantId is required");
    err.code = "TENANT_ID_REQUIRED";
    throw err;
  }
  if (RESERVED_OWNER_TENANTS.has(normalized)) {
    const err = new Error(
      `PRIVATE_OWNER_BOUNDARY: House of Jazzu owner scope '${tenantId}' cannot enter commercial Scout store`
    );
    err.code = "PRIVATE_OWNER_BOUNDARY";
    throw err;
  }
  return String(tenantId).trim();
}

function sha256Hex(raw) {
  const buf = Buffer.isBuffer(raw) ? raw : Buffer.from(String(raw || ""), "utf8");
  return crypto.createHash("sha256").update(buf).digest("hex");
}

function currentPeriodKey(now = new Date()) {
  const d = now instanceof Date ? now : new Date(now);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  return `${y}-${m}`;
}

function mapStripeStatus(eventType, obj = {}) {
  if (eventType === "customer.subscription.deleted") return "canceled";
  if (eventType === "invoice.payment_failed") return "past_due";
  if (eventType === "invoice.paid" || eventType === "invoice.payment_succeeded") return "active";
  if (obj.status && ALLOWED_SUB_STATUSES.has(obj.status)) return obj.status;
  return null;
}

function createPgTenantStore(options = {}) {
  const { pool, defaultQuotaLimit = 100, defaultPriceId = "price_scout_99_test" } = options;
  if (!pool || typeof pool.connect !== "function") {
    throw new Error("PG_POOL_REQUIRED: createPgTenantStore requires a pg.Pool instance");
  }

  async function withTx(tenantId, fn) {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      if (tenantId) {
        await client.query("SELECT set_config('app.current_tenant_id', $1, true)", [tenantId]);
      }
      const result = await fn(client);
      await client.query("COMMIT");
      return result;
    } catch (err) {
      try {
        await client.query("ROLLBACK");
      } catch (_) {}
      throw err;
    } finally {
      client.release();
    }
  }

  async function ensureQuotaPeriod(client, tenantId, periodKey, quotaLimit) {
    await client.query(
      `INSERT INTO scout_monthly_usage_quotas (tenant_id, period_key, quota_limit, units_used)
       VALUES ($1, $2, $3, 0)
       ON CONFLICT (tenant_id, period_key) DO NOTHING`,
      [tenantId, periodKey, quotaLimit]
    );
  }

  async function getTenant(tenantId) {
    const safeTenantId = assertCommercialTenantId(tenantId);
    return withTx(safeTenantId, async (client) => {
      const tenantRes = await client.query(
        `SELECT tenant_id, business_name, plan_code, monthly_price_cents,
                stripe_customer_id, default_quota_limit, last_event_ts
           FROM scout_tenants
          WHERE tenant_id = $1`,
        [safeTenantId]
      );
      if (tenantRes.rowCount === 0) return null;

      const subRes = await client.query(
        `SELECT stripe_subscription_id, stripe_price_id, status,
                current_period_start, current_period_end, cancel_at_period_end, last_event_ts
           FROM scout_subscriptions
          WHERE tenant_id = $1
          ORDER BY updated_at DESC
          LIMIT 1`,
        [safeTenantId]
      );

      const tenant = tenantRes.rows[0];
      const sub = subRes.rows[0] || null;

      return {
        tenantId: tenant.tenant_id,
        businessName: tenant.business_name,
        planCode: tenant.plan_code,
        monthlyPriceCents: tenant.monthly_price_cents,
        stripeCustomerId: tenant.stripe_customer_id || null,
        quotaLimit: tenant.default_quota_limit,
        lastEventTs: Number(tenant.last_event_ts || 0),
        subscriptionStatus: sub ? sub.status : "incomplete",
        subscription: sub
          ? {
              id: sub.stripe_subscription_id,
              priceId: sub.stripe_price_id,
              status: sub.status,
              cancelAtPeriodEnd: Boolean(sub.cancel_at_period_end),
              currentPeriodStart: sub.current_period_start,
              currentPeriodEnd: sub.current_period_end
            }
          : null
      };
    });
  }

  async function upsertTenant(input = {}) {
    const safeTenantId = assertCommercialTenantId(input.tenantId);
    const businessName = String(input.businessName || safeTenantId).trim();
    const quotaLimit = Number.isInteger(input.quotaLimit) && input.quotaLimit > 0
      ? input.quotaLimit
      : defaultQuotaLimit;
    const stripeCustomerId = input.stripeCustomerId || null;

    return withTx(safeTenantId, async (client) => {
      await client.query(
        `INSERT INTO scout_tenants (
           tenant_id, business_name, plan_code, monthly_price_cents,
           stripe_customer_id, default_quota_limit
         )
         VALUES ($1, $2, 'scout_99', 9900, $3, $4)
         ON CONFLICT (tenant_id) DO UPDATE SET
           business_name = EXCLUDED.business_name,
           stripe_customer_id = COALESCE(EXCLUDED.stripe_customer_id, scout_tenants.stripe_customer_id),
           default_quota_limit = COALESCE($5, scout_tenants.default_quota_limit),
           updated_at = now()`,
        [
          safeTenantId,
          businessName,
          stripeCustomerId,
          quotaLimit,
          input.quotaLimit > 0 ? input.quotaLimit : null
        ]
      );

      if (input.subscriptionStatus && ALLOWED_SUB_STATUSES.has(input.subscriptionStatus)) {
        const subId = input.subscriptionId || `sub_manual_${safeTenantId}`;
        const priceId = input.priceId || defaultPriceId;
        await client.query(
          `INSERT INTO scout_subscriptions (
             tenant_id, stripe_subscription_id, stripe_price_id, status
           )
           VALUES ($1, $2, $3, $4)
           ON CONFLICT (stripe_subscription_id) DO UPDATE SET
             status = EXCLUDED.status,
             stripe_price_id = COALESCE(EXCLUDED.stripe_price_id, scout_subscriptions.stripe_price_id),
             updated_at = now()`,
          [safeTenantId, subId, priceId, input.subscriptionStatus]
        );
      }

      const periodKey = input.periodKey || currentPeriodKey();
      await ensureQuotaPeriod(client, safeTenantId, periodKey, quotaLimit);

      return getTenant(safeTenantId);
    });
  }

  async function consumeQuota(tenantId, units = 1, periodKey = currentPeriodKey()) {
    const safeTenantId = assertCommercialTenantId(tenantId);
    const cost = Math.max(1, Number(units) || 1);

    return withTx(safeTenantId, async (client) => {
      const tenantRes = await client.query(
        `SELECT t.default_quota_limit,
                (
                  SELECT s.status
                    FROM scout_subscriptions s
                   WHERE s.tenant_id = t.tenant_id
                   ORDER BY s.updated_at DESC
                   LIMIT 1
                ) AS subscription_status
           FROM scout_tenants t
          WHERE t.tenant_id = $1`,
        [safeTenantId]
      );

      if (tenantRes.rowCount === 0) {
        return { allowed: false, used: 0, remaining: 0, limit: 0, reason: "TENANT_NOT_FOUND" };
      }

      const { default_quota_limit: quotaLimit, subscription_status: status } = tenantRes.rows[0];
      if (status !== "active" && status !== "trialing") {
        return {
          allowed: false,
          used: 0,
          remaining: 0,
          limit: quotaLimit,
          reason: "SUBSCRIPTION_INACTIVE"
        };
      }

      await ensureQuotaPeriod(client, safeTenantId, periodKey, quotaLimit);

      const qRes = await client.query(
        `SELECT allowed, used, remaining, quota_limit
           FROM scout_consume_quota($1, $2, $3)`,
        [safeTenantId, periodKey, cost]
      );
      const row = qRes.rows[0] || { allowed: false, used: 0, remaining: 0, quota_limit: quotaLimit };
      return {
        allowed: Boolean(row.allowed),
        used: Number(row.used || 0),
        remaining: Number(row.remaining || 0),
        limit: Number(row.quota_limit || quotaLimit)
      };
    });
  }

  async function applyStripeEvent(event, rawBody = "") {
    if (!event || !event.id || !event.type) {
      const err = new Error("INVALID_STRIPE_EVENT: event.id and event.type are required");
      err.code = "INVALID_STRIPE_EVENT";
      throw err;
    }

    const obj = (event.data && event.data.object) || {};
    const metadata = obj.metadata || {};
    const rawTenantId = metadata.tenantId || metadata.tenant_id || obj.client_reference_id || null;
    const eventCreated = Number(event.created || 0);
    const payloadHash = sha256Hex(rawBody || JSON.stringify(event));

    let safeTenantId = null;
    if (rawTenantId) {
      safeTenantId = assertCommercialTenantId(rawTenantId);
    }

    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      if (safeTenantId) {
        await client.query("SELECT set_config('app.current_tenant_id', $1, true)", [safeTenantId]);
      }

      const ledgerInsert = await client.query(
        `INSERT INTO scout_webhook_events (
           stripe_event_id, tenant_id, event_type, event_created,
           payload_sha256, processing_state
         )
         VALUES ($1, $2, $3, $4, $5, 'applied')
         ON CONFLICT (stripe_event_id) DO NOTHING
         RETURNING stripe_event_id`,
        [event.id, safeTenantId, event.type, eventCreated, payloadHash]
      );

      if (ledgerInsert.rowCount === 0) {
        await client.query("COMMIT");
        return { duplicate: true, applied: false, eventId: event.id };
      }

      if (!safeTenantId && obj.customer) {
        const lookup = await client.query(
          `SELECT tenant_id FROM scout_tenants WHERE stripe_customer_id = $1`,
          [obj.customer]
        );
        if (lookup.rowCount > 0) {
          safeTenantId = assertCommercialTenantId(lookup.rows[0].tenant_id);
          await client.query("SELECT set_config('app.current_tenant_id', $1, true)", [safeTenantId]);
          await client.query(
            `UPDATE scout_webhook_events SET tenant_id = $1 WHERE stripe_event_id = $2`,
            [safeTenantId, event.id]
          );
        }
      }

      if (!safeTenantId) {
        await client.query(
          `UPDATE scout_webhook_events
              SET processing_state = 'ignored',
                  error_reason = 'TENANT_NOT_RESOLVED',
                  processed_at = now()
            WHERE stripe_event_id = $1`,
          [event.id]
        );
        await client.query("COMMIT");
        return { duplicate: false, applied: false, ignored: true, reason: "TENANT_NOT_RESOLVED" };
      }

      const nextStatus = mapStripeStatus(event.type, obj);
      if (!nextStatus) {
        await client.query(
          `UPDATE scout_webhook_events
              SET processing_state = 'ignored',
                  error_reason = 'UNHANDLED_EVENT_TYPE',
                  processed_at = now()
            WHERE stripe_event_id = $1`,
          [event.id]
        );
        await client.query("COMMIT");
        return { duplicate: false, applied: false, ignored: true, eventType: event.type };
      }

      const tenantCheck = await client.query(
        `SELECT tenant_id, last_event_ts, default_quota_limit
           FROM scout_tenants
          WHERE tenant_id = $1
          FOR UPDATE`,
        [safeTenantId]
      );

      if (tenantCheck.rowCount === 0) {
        await client.query(
          `INSERT INTO scout_tenants (tenant_id, business_name, stripe_customer_id, default_quota_limit, last_event_ts)
           VALUES ($1, $2, $3, $4, $5)`,
          [safeTenantId, safeTenantId, obj.customer || null, defaultQuotaLimit, eventCreated]
        );
      } else if (eventCreated > 0 && eventCreated < Number(tenantCheck.rows[0].last_event_ts || 0)) {
        await client.query(
          `UPDATE scout_webhook_events
              SET processing_state = 'ignored',
                  error_reason = 'STALE_EVENT_TIMESTAMP',
                  processed_at = now()
            WHERE stripe_event_id = $1`,
          [event.id]
        );
        await client.query("COMMIT");
        return { duplicate: false, applied: false, ignored: true, reason: "STALE_EVENT_TIMESTAMP" };
      } else {
        await client.query(
          `UPDATE scout_tenants
              SET stripe_customer_id = COALESCE($2, stripe_customer_id),
                  last_event_ts = GREATEST(last_event_ts, $3),
                  updated_at = now()
            WHERE tenant_id = $1`,
          [safeTenantId, obj.customer || null, eventCreated]
        );
      }

      const subId = obj.subscription || (obj.object === "subscription" ? obj.id : null) || `sub_${safeTenantId}`;
      const priceId =
        (obj.items && obj.items.data && obj.items.data[0] && obj.items.data[0].price && obj.items.data[0].price.id) ||
        defaultPriceId;
      const periodStart = obj.current_period_start ? new Date(obj.current_period_start * 1000) : null;
      const periodEnd = obj.current_period_end ? new Date(obj.current_period_end * 1000) : null;

      await client.query(
        `INSERT INTO scout_subscriptions (
           tenant_id, stripe_subscription_id, stripe_price_id, status,
           current_period_start, current_period_end, cancel_at_period_end, last_event_ts
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (stripe_subscription_id) DO UPDATE SET
           status = EXCLUDED.status,
           stripe_price_id = COALESCE(EXCLUDED.stripe_price_id, scout_subscriptions.stripe_price_id),
           current_period_start = COALESCE(EXCLUDED.current_period_start, scout_subscriptions.current_period_start),
           current_period_end = COALESCE(EXCLUDED.current_period_end, scout_subscriptions.current_period_end),
           cancel_at_period_end = COALESCE(EXCLUDED.cancel_at_period_end, scout_subscriptions.cancel_at_period_end),
           last_event_ts = GREATEST(scout_subscriptions.last_event_ts, EXCLUDED.last_event_ts),
           updated_at = now()`,
        [
          safeTenantId,
          subId,
          priceId,
          nextStatus,
          periodStart,
          periodEnd,
          Boolean(obj.cancel_at_period_end),
          eventCreated
        ]
      );

      await ensureQuotaPeriod(client, safeTenantId, currentPeriodKey(), defaultQuotaLimit);

      await client.query(
        `UPDATE scout_webhook_events
            SET processing_state = 'applied',
                processed_at = now()
          WHERE stripe_event_id = $1`,
        [event.id]
      );

      await client.query("COMMIT");
      return {
        duplicate: false,
        applied: true,
        eventId: event.id,
        tenantId: safeTenantId,
        subscriptionStatus: nextStatus
      };
    } catch (err) {
      try {
        await client.query("ROLLBACK");
      } catch (_) {}
      throw err;
    } finally {
      client.release();
    }
  }

  return {
    getTenant,
    upsertTenant,
    consumeQuota,
    applyStripeEvent
  };
}

module.exports = {
  assertCommercialTenantId,
  createPgTenantStore,
  currentPeriodKey,
  mapStripeStatus
};
