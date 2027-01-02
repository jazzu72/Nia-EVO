"use strict";

const { FoundationError } = require("../foundation/errors");

const ALLOWED_SUBSCRIPTION_STATUSES = new Set(["active", "trialing"]);
const RESERVED_OWNER_TENANTS = new Set(["house_of_jazzu_owner", "house_of_jazzu_llc", "owner"]);

function createEntitlementError(status, code, message, extra = {}) {
  const err = new FoundationError(message || code, { status, code, ...extra });
  err.status = status;
  err.code = code;
  return err;
}

/**
 * Fail-closed tenant entitlement & isolation middleware for /api/v1/scout.
 * Expects `resolveSession(req)` -> { tenantId, userId, role } or null.
 * Expects `tenantStore` -> { getTenant(tenantId), consumeQuota(tenantId, units, periodKey) }.
 */
function createScoutEntitlementMiddleware({ resolveSession, tenantStore, defaultMonthlyQuota = 100 }) {
  if (typeof resolveSession !== "function") {
    throw new TypeError("resolveSession function is required");
  }
  if (!tenantStore || typeof tenantStore.getTenant !== "function") {
    throw new TypeError("tenantStore.getTenant is required");
  }

  function authenticateAndScope(req, res, next) {
    Promise.resolve()
      .then(() => resolveSession(req))
      .then((session) => {
        if (!session || typeof session.tenantId !== "string" || session.role !== "scout_member") {
          return res.status(401).json({ error: "UNAUTHORIZED", message: "Valid Scout tenant session required" });
        }

        const tenantId = session.tenantId.trim();
        if (!tenantId || RESERVED_OWNER_TENANTS.has(tenantId.toLowerCase())) {
          return res.status(403).json({
            error: "PRIVATE_OWNER_BOUNDARY",
            message: "Commercial Scout routes cannot access House of Jazzu owner scopes"
          });
        }

        // Reject caller-supplied tenant overrides in query/body/headers
        const suppliedOverride =
          req.headers["x-tenant-id"] ||
          (req.query && req.query.tenantId) ||
          (req.body && req.body.tenantId);
        if (suppliedOverride && String(suppliedOverride) !== tenantId) {
          return res.status(403).json({
            error: "TENANT_SCOPE_MISMATCH",
            message: "Cross-tenant scope override is forbidden"
          });
        }

        return Promise.resolve(tenantStore.getTenant(tenantId)).then((tenant) => {
          if (!tenant || tenant.tenantId !== tenantId) {
            return res.status(403).json({ error: "UNKNOWN_TENANT", message: "Tenant not provisioned" });
          }

          if (!ALLOWED_SUBSCRIPTION_STATUSES.has(tenant.subscriptionStatus)) {
            return res.status(402).json({
              error: "SUBSCRIPTION_INACTIVE",
              subscriptionStatus: tenant.subscriptionStatus || "none",
              message: "Active $99/month Nia Scout subscription required"
            });
          }

          req.scoutContext = Object.freeze({
            tenantId,
            userId: session.userId || null,
            role: session.role,
            plan: tenant.plan || "scout_99",
            quotaLimit: Number.isFinite(tenant.quotaLimit) ? tenant.quotaLimit : defaultMonthlyQuota,
            subscriptionStatus: tenant.subscriptionStatus
          });

          return next();
        });
      })
      .catch((err) => {
        if (err && err.status && err.code) {
          return res.status(err.status).json({ error: err.code, message: err.message });
        }
        return res.status(503).json({ error: "ENTITLEMENT_UNAVAILABLE", message: "Entitlement check failed" });
      });
  }

  function requireQuota(units = 1) {
    const cost = Math.max(1, Number(units) || 1);
    return function enforceQuota(req, res, next) {
      const ctx = req.scoutContext;
      if (!ctx || !ctx.tenantId) {
        return res.status(401).json({ error: "UNAUTHORIZED", message: "Missing Scout tenant context" });
      }
      if (typeof tenantStore.consumeQuota !== "function") {
        return res.status(503).json({ error: "QUOTA_STORE_UNAVAILABLE", message: "Quota meter not configured" });
      }

      const periodKey = new Date().toISOString().slice(0, 7); // YYYY-MM UTC
      Promise.resolve(tenantStore.consumeQuota(ctx.tenantId, cost, periodKey))
        .then((result) => {
          if (!result || result.allowed !== true) {
            return res.status(429).json({
              error: "QUOTA_EXCEEDED",
              periodKey,
              remaining: Math.max(0, Number(result && result.remaining) || 0)
            });
          }
          req.scoutQuota = Object.freeze({
            periodKey,
            used: result.used,
            remaining: result.remaining,
            limit: result.limit ?? ctx.quotaLimit
          });
          return next();
        })
        .catch(() => res.status(503).json({ error: "QUOTA_CHECK_FAILED", message: "Unable to verify usage quota" }));
    };
  }

  return {
    authenticateAndScope,
    requireQuota,
    createEntitlementError
  };
}

module.exports = {
  ALLOWED_SUBSCRIPTION_STATUSES,
  RESERVED_OWNER_TENANTS,
  createScoutEntitlementMiddleware,
  createEntitlementError
};
