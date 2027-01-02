"use strict";

const express = require("express");
const { createScoutEntitlementMiddleware } = require("../scout/entitlement-middleware");

/**
 * Mounts /api/v1/scout routes with fail-closed tenant isolation,
 * subscription gating, per-tenant quota checks, and draft-only guardrails.
 */
function createScoutRouter({ resolveSession, tenantStore, scoutService }) {
  const router = express.Router();
  const entitlement = createScoutEntitlementMiddleware({ resolveSession, tenantStore });

  // Fail closed on all Scout routes
  router.use(entitlement.authenticateAndScope);

  // Read-only subscription & quota status
  router.get("/subscription", (req, res) => {
    const ctx = req.scoutContext;
    return res.status(200).json({
      tenantId: ctx.tenantId,
      plan: ctx.plan,
      priceUsdMonthly: 99,
      subscriptionStatus: ctx.subscriptionStatus,
      quotaLimit: ctx.quotaLimit,
      externalSubmissionAllowed: false
    });
  });

  // Tenant-scoped funding discovery
  router.get("/opportunities", entitlement.requireQuota(1), async (req, res) => {
    const { tenantId } = req.scoutContext;
    const items = await scoutService.listOpportunities({
      tenantId,
      region: req.query.region ? String(req.query.region) : undefined,
      excludePrivateOwnerRecords: true
    });
    return res.status(200).json({ tenantId, items, quota: req.scoutQuota });
  });

  // Tenant-scoped opportunity detail (404 on foreign or House of Jazzu private IDs)
  router.get("/opportunities/:id", async (req, res) => {
    const { tenantId } = req.scoutContext;
    const item = await scoutService.getOpportunityById({ tenantId, opportunityId: String(req.params.id) });
    if (!item) {
      return res.status(404).json({ error: "NOT_FOUND", message: "Opportunity not found" });
    }
    return res.status(200).json({ tenantId, opportunity: item });
  });

  // Grant qualification, deadlines, checklist, and draft preparation (strictly draftOnly)
  router.post("/opportunities/:id/qualify", entitlement.requireQuota(1), async (req, res) => {
    const { tenantId } = req.scoutContext;
    const result = await scoutService.qualifyOpportunity({
      tenantId,
      opportunityId: String(req.params.id),
      profile: req.body && typeof req.body.profile === "object" ? req.body.profile : {}
    });
    if (!result) {
      return res.status(404).json({ error: "NOT_FOUND", message: "Opportunity not found" });
    }
    return res.status(200).json({
      tenantId,
      qualification: result,
      draftOnly: true,
      externalSubmissionAllowed: false,
      quota: req.scoutQuota
    });
  });

  router.post("/opportunities/:id/draft", entitlement.requireQuota(2), async (req, res) => {
    const { tenantId } = req.scoutContext;
    const draft = await scoutService.prepareDraftPacket({
      tenantId,
      opportunityId: String(req.params.id),
      checklistConfirmed: Boolean(req.body && req.body.checklistConfirmed)
    });
    if (!draft) {
      return res.status(404).json({ error: "NOT_FOUND", message: "Opportunity not found" });
    }
    return res.status(201).json({
      tenantId,
      draft,
      draftOnly: true,
      requiresHumanReview: true,
      externalSubmissionAllowed: false,
      quota: req.scoutQuota
    });
  });

  // Tenant-scoped intelligence report summary
  router.get("/reports/latest", async (req, res) => {
    const { tenantId } = req.scoutContext;
    const report = await scoutService.getLatestReport({ tenantId });
    return res.status(200).json({
      tenantId,
      report: report || null,
      draftOnly: true,
      externalSubmissionAllowed: false
    });
  });

  // Explicit fail-closed guard against autonomous external filing inside Scout
  router.all(/^\/submissions(?:\/.*)?$/, (_req, res) => {
    return res.status(403).json({
      error: "EXTERNAL_SUBMISSION_DISABLED",
      message: "Nia Scout prepares drafts only; external submissions are blocked"
    });
  });

  return router;
}

module.exports = { createScoutRouter };
