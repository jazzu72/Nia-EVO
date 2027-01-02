"use strict";

const crypto = require("crypto");
const { FoundationError } = require("../foundation/errors");

function buildProposalDraft({
  lead,
  executiveSummary = "",
  scopeOfWork = "",
  pricingBreakdown = [],
  availableCapabilities = [],
  now = Date.now()
}) {
  if (!lead || !lead.leadId) {
    throw new FoundationError("VALIDATION_ERROR", "Valid lead record is required");
  }

  const availSet = new Set(availableCapabilities.map((c) => String(c).toLowerCase()));
  const capabilityChecks = (lead.requiredCapabilities || []).map((cap) => ({
    capability: cap,
    available: availSet.has(String(cap).toLowerCase())
  }));
  const missingCapabilities = capabilityChecks.filter((c) => !c.available).map((c) => c.capability);

  const normalizedPricing = pricingBreakdown.map((item) => ({
    item: String(item.item || "line_item"),
    amount: Number(item.amount) || 0
  }));
  const proposedTotal = normalizedPricing.reduce((sum, i) => sum + i.amount, 0);

  const missingSections = [];
  if (!executiveSummary || executiveSummary.trim().length === 0) missingSections.push("executive_summary");
  if (!scopeOfWork || scopeOfWork.trim().length === 0) missingSections.push("scope_of_work");
  if (proposedTotal <= 0) missingSections.push("pricing_breakdown");

  const readyForOwnerReview = missingSections.length === 0;
  const manifest = {
    leadId: lead.leadId,
    organization: lead.organization,
    source: lead.source,
    executiveSummary: executiveSummary.trim(),
    scopeOfWork: scopeOfWork.trim(),
    pricingBreakdown: normalizedPricing,
    proposedTotal,
    capabilityChecks,
    missingCapabilities,
    generatedAt: now
  };

  const proposalHash = crypto
    .createHash("sha256")
    .update(JSON.stringify(manifest))
    .digest("hex");

  return {
    proposalId: `prop_${crypto.randomUUID()}`,
    leadId: lead.leadId,
    readyForOwnerReview,
    missingSections,
    missingCapabilities,
    proposalHash,
    autonomousOutreachAllowed: false,
    manifest
  };
}

module.exports = { buildProposalDraft };
