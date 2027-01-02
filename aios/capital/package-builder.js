"use strict";

const crypto = require("crypto");
const { FoundationError } = require("../foundation/errors");

function buildDocumentChecklist(requiredDocuments = [], providedDocuments = []) {
  const providedSet = new Set(providedDocuments);
  const items = requiredDocuments.map((doc) => ({
    document: doc,
    provided: providedSet.has(doc)
  }));
  return {
    total: items.length,
    completed: items.filter((i) => i.provided).length,
    complete: items.every((i) => i.provided),
    items
  };
}

function buildBudgetWorksheet(lineItems = []) {
  const normalized = lineItems.map((item) => {
    const amount = Number(item.amount) || 0;
    return {
      category: String(item.category || "uncategorized"),
      description: String(item.description || ""),
      amount
    };
  });
  const total = normalized.reduce((sum, i) => sum + i.amount, 0);
  return { lineItems: normalized, total };
}

function buildSubmissionPackage({
  opportunity,
  narrativeDraft = "",
  budgetLineItems = [],
  providedDocuments = [],
  applicationCalendar = [],
  reportingCalendar = [],
  now = Date.now()
}) {
  if (!opportunity || !opportunity.opportunityId) {
    throw new FoundationError("VALIDATION_ERROR", "Valid opportunity record is required");
  }

  const checklist = buildDocumentChecklist(opportunity.requiredDocuments, providedDocuments);
  const budget = buildBudgetWorksheet(budgetLineItems);
  const missing = [];

  if (!narrativeDraft || narrativeDraft.trim().length === 0) missing.push("narrative_draft");
  if (budget.total <= 0) missing.push("budget_worksheet");
  if (!checklist.complete) missing.push("required_documents");

  const completenessPassed = missing.length === 0;
  const manifestPayload = {
    opportunityId: opportunity.opportunityId,
    title: opportunity.title,
    fundingAmount: opportunity.fundingAmount,
    narrativeDraft: narrativeDraft.trim(),
    budget,
    checklist,
    applicationCalendar: [...applicationCalendar],
    reportingCalendar: [...reportingCalendar],
    generatedAt: now
  };

  const packageHash = crypto
    .createHash("sha256")
    .update(JSON.stringify(manifestPayload))
    .digest("hex");

  return {
    packageId: `pkg_${crypto.randomUUID()}`,
    opportunityId: opportunity.opportunityId,
    completenessPassed,
    missingItems: missing,
    packageHash,
    readyForOwnerReview: completenessPassed,
    autonomousSubmissionAllowed: false,
    manifest: manifestPayload
  };
}

module.exports = {
  buildDocumentChecklist,
  buildBudgetWorksheet,
  buildSubmissionPackage
};
