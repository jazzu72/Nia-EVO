"use strict";

const crypto = require("crypto");

const RESERVED_OWNER_TENANTS = new Set(["house_of_jazzu_owner", "house_of_jazzu_llc", "owner"]);
const VALID_SUBSCRIPTION_STATUSES = new Set([
  "incomplete",
  "trialing",
  "active",
  "past_due",
  "unpaid",
  "canceled"
]);

function assertCommercialTenantId(tenantId) {
  if (typeof tenantId !== "string" || !tenantId.trim()) {
    throw new TypeError("tenantId must be a non-empty string");
  }
  const normalized = tenantId.trim();
  if (RESERVED_OWNER_TENANTS.has(normalized.toLowerCase())) {
    const err = new Error("Commercial Scout store cannot manage House of Jazzu owner scopes");
    err.code = "PRIVATE_OWNER_BOUNDARY";
    err.status = 403;
    throw err;
  }
  return normalized;
}

/**
 * In-memory reference implementation matching the Phase 10 PostgreSQL schema.
 * Swap internals with `pg.Pool` queries once DATABASE_URL is provisioned.
 */
function createInMemoryTenantStore({ seedTenants = [] } = {}) {
  const tenants = new Map();
  const quotas = new Map(); // `${tenantId}:${periodKey}` -> { used, limit }
  const webhookEvents = new Map(); // stripeEventId -> { eventType, payloadSha256, status, createdAt }

  for (const t of seedTenants) {
    const tenantId = assertCommercialTenantId(t.tenantId);
    tenants.set(tenantId, {
      tenantId,
      businessName: t.businessName || tenantId,
      plan: t.plan || "scout_99",
      monthlyPriceCents: 9900,
      subscriptionStatus: VALID_SUBSCRIPTION_STATUSES.has(t.subscriptionStatus)
        ? t.subscriptionStatus
        : "incomplete",
      stripeCustomerId: t.stripeCustomerId || null,
      stripeSubId: t.stripeSubId || null,
      quotaLimit: Number.isFinite(t.quotaLimit) && t.quotaLimit > 0 ? t.quotaLimit : 100,
      lastEventTs: Number.isFinite(t.lastEventTs) ? t.lastEventTs : 0,
      updatedAt: new Date().toISOString()
    });
  }

  async function getTenant(tenantId) {
    const id = assertCommercialTenantId(tenantId);
    const t = tenants.get(id);
    return t ? { ...t } : null;
  }

  async function upsertTenant(record) {
    const id = assertCommercialTenantId(record.tenantId);
    const existing = tenants.get(id);
    const next = {
      tenantId: id,
      businessName: record.businessName || (existing && existing.businessName) || id,
      plan: "scout_99",
      monthlyPriceCents: 9900,
      subscriptionStatus: VALID_SUBSCRIPTION_STATUSES.has(record.subscriptionStatus)
        ? record.subscriptionStatus
        : (existing && existing.subscriptionStatus) || "incomplete",
      stripeCustomerId: record.stripeCustomerId ?? (existing && existing.stripeCustomerId) ?? null,
      stripeSubId: record.stripeSubId ?? (existing && existing.stripeSubId) ?? null,
      quotaLimit:
        Number.isFinite(record.quotaLimit) && record.quotaLimit > 0
          ? record.quotaLimit
          : (existing && existing.quotaLimit) || 100,
      lastEventTs: (existing && existing.lastEventTs) || 0,
      updatedAt: new Date().toISOString()
    };
    tenants.set(id, next);
    return { ...next };
  }

  async function consumeQuota(tenantId, units = 1, periodKey = new Date().toISOString().slice(0, 7)) {
    const id = assertCommercialTenantId(tenantId);
    const cost = Math.max(1, Number(units) || 1);
    const tenant = tenants.get(id);
    if (!tenant || !["active", "trialing"].includes(tenant.subscriptionStatus)) {
      return { allowed: false, used: 0, remaining: 0, limit: tenant ? tenant.quotaLimit : 0 };
    }

    const key = `${id}:${periodKey}`;
    const current = quotas.get(key) || { used: 0, limit: tenant.quotaLimit };
    if (current.used + cost > current.limit) {
      return {
        allowed: false,
        used: current.used,
        remaining: Math.max(0, current.limit - current.used),
        limit: current.limit
      };
    }

    const updated = { used: current.used + cost, limit: current.limit };
    quotas.set(key, updated);
    return {
      allowed: true,
      used: updated.used,
      remaining: updated.limit - updated.used,
      limit: updated.limit
    };
  }

  /**
   * Idempotent Stripe webhook state transition.
   * Deduplicates by `event.id` and ignores out-of-order subscription updates.
   */
  async function applyStripeEvent(event, rawBody = "") {
    if (!event || !event.id || !event.type) {
      throw new TypeError("Valid Stripe event with id and type is required");
    }

    if (webhookEvents.has(event.id)) {
      return { duplicate: true, applied: false, reason: "DUPLICATE_EVENT" };
    }

    const payloadSha256 = crypto
      .createHash("sha256")
      .update(typeof rawBody === "string" ? rawBody : JSON.stringify(event), "utf8")
      .digest("hex");

    const eventTs = Number(event.created) || Math.floor(Date.now() / 1000);
    const data = (event.data && event.data.object) || event.data || {};
    const tenantId = data.tenantId || (data.metadata && data.metadata.tenantId);

    const recordEvent = (status) => {
      webhookEvents.set(event.id, {
        eventType: event.type,
        payloadSha256,
        status,
        createdAt: new Date(eventTs * 1000).toISOString()
      });
    };

    if (!tenantId) {
      recordEvent("ignored");
      return { duplicate: false, applied: false, reason: "MISSING_TENANT_ID" };
    }

    const safeId = assertCommercialTenantId(tenantId);
    const tenant = tenants.get(safeId);
    if (!tenant) {
      recordEvent("ignored");
      return { duplicate: false, applied: false, reason: "UNKNOWN_TENANT" };
    }

    if (eventTs < tenant.lastEventTs) {
      recordEvent("ignored");
      return { duplicate: false, applied: false, reason: "STALE_EVENT_IGNORED" };
    }

    switch (event.type) {
      case "checkout.session.completed":
      case "invoice.paid": {
        tenant.subscriptionStatus = "active";
        const periodKey = new Date(eventTs * 1000).toISOString().slice(0, 7);
        quotas.set(`${safeId}:${periodKey}`, { used: 0, limit: tenant.quotaLimit });
        break;
      }
      case "invoice.payment_failed": {
        tenant.subscriptionStatus = "past_due";
        break;
      }
      case "customer.subscription.updated": {
        if (VALID_SUBSCRIPTION_STATUSES.has(data.status)) {
          tenant.subscriptionStatus = data.status;
        }
        break;
      }
      case "customer.subscription.deleted": {
        tenant.subscriptionStatus = "canceled";
        break;
      }
      default: {
        recordEvent("ignored");
        return { duplicate: false, applied: false, reason: "UNHANDLED_EVENT_TYPE" };
      }
    }

    tenant.lastEventTs = eventTs;
    tenant.updatedAt = new Date().toISOString();
    recordEvent("applied");
    return {
      duplicate: false,
      applied: true,
      tenantId: safeId,
      subscriptionStatus: tenant.subscriptionStatus
    };
  }

  return {
    getTenant,
    upsertTenant,
    consumeQuota,
    applyStripeEvent
  };
}

module.exports = {
  RESERVED_OWNER_TENANTS,
  VALID_SUBSCRIPTION_STATUSES,
  assertCommercialTenantId,
  createInMemoryTenantStore
};
