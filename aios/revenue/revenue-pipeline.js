"use strict";

const crypto = require("crypto");
const { FoundationError } = require("../foundation/errors");

const ENTERPRISE_CATEGORIES = Object.freeze([
  "government_contracting",
  "corporate_procurement",
  "supplier_opportunity",
  "technology_partnership",
  "strategic_alliance",
  "enterprise_sales",
  "innovation_program",
  "subcontracting"
]);

const PIPELINE_STAGES = Object.freeze([
  "DISCOVERED",
  "QUALIFIED",
  "PROPOSAL_DRAFTED",
  "READY_FOR_OWNER_REVIEW",
  "SENT_OWNER_CONFIRMED",
  "NEGOTIATION",
  "WON",
  "LOST"
]);

const ALLOWED_TRANSITIONS = Object.freeze({
  DISCOVERED: ["QUALIFIED", "LOST"],
  QUALIFIED: ["PROPOSAL_DRAFTED", "LOST"],
  PROPOSAL_DRAFTED: ["READY_FOR_OWNER_REVIEW", "LOST"],
  READY_FOR_OWNER_REVIEW: ["SENT_OWNER_CONFIRMED", "PROPOSAL_DRAFTED", "LOST"],
  SENT_OWNER_CONFIRMED: ["NEGOTIATION", "WON", "LOST"],
  NEGOTIATION: ["WON", "LOST"],
  WON: [],
  LOST: []
});

function isValidSource(source) {
  if (typeof source !== "string" || source.trim().length < 3) return false;
  return true;
}

function scoreLeadQualification({
  estimatedValue = 0,
  probabilityEstimate = 0,
  evidence = [],
  requiredCapabilities = [],
  deadline = null,
  now = Date.now()
}) {
  let score = 0;

  if (Array.isArray(evidence) && evidence.length > 0) score += 25;
  if (Number(estimatedValue) >= 50000) score += 25;
  else if (Number(estimatedValue) >= 10000) score += 15;
  else if (Number(estimatedValue) > 0) score += 5;

  const prob = Math.max(0, Math.min(1, Number(probabilityEstimate) || 0));
  score += Math.round(prob * 25);

  if (Array.isArray(requiredCapabilities) && requiredCapabilities.length > 0) score += 15;

  const deadlineMs = deadline ? Date.parse(deadline) : NaN;
  if (Number.isFinite(deadlineMs) && deadlineMs > now) score += 10;

  return Math.max(0, Math.min(100, score));
}

function createRevenuePipelineStore() {
  const leads = new Map();

  function discover({
    source,
    organization,
    contactInfo = null,
    category,
    description,
    estimatedValue,
    evidence = [],
    probabilityEstimate = 0.2,
    requiredCapabilities = [],
    deadline = null,
    estimatedAcquisitionCost = 0,
    recommendedAction = "Review source evidence and qualify opportunity",
    now = Date.now()
  }) {
    if (!isValidSource(source)) {
      throw new FoundationError("VALIDATION_ERROR", "Traceable opportunity source is required");
    }
    if (!organization || typeof organization !== "string" || organization.trim().length === 0) {
      throw new FoundationError("VALIDATION_ERROR", "Organization name is required");
    }
    if (!ENTERPRISE_CATEGORIES.includes(category)) {
      throw new FoundationError("VALIDATION_ERROR", `Invalid enterprise category: ${category}`);
    }
    if (!description || typeof description !== "string" || description.trim().length === 0) {
      throw new FoundationError("VALIDATION_ERROR", "Opportunity description is required");
    }
    if (!Array.isArray(evidence) || evidence.length === 0) {
      throw new FoundationError("VALIDATION_ERROR", "At least one traceable evidence item is required");
    }

    const valueNum = Number(estimatedValue);
    if (!Number.isFinite(valueNum) || valueNum <= 0) {
      throw new FoundationError("VALIDATION_ERROR", "estimatedValue must be a positive number");
    }

    const probNum = Math.max(0, Math.min(1, Number(probabilityEstimate) || 0));
    const acqCost = Math.max(0, Number(estimatedAcquisitionCost) || 0);
    const qualificationScore = scoreLeadQualification({
      estimatedValue: valueNum,
      probabilityEstimate: probNum,
      evidence,
      requiredCapabilities,
      deadline,
      now
    });

    const leadId = `lead_${crypto.randomUUID()}`;
    const record = {
      leadId,
      source: source.trim(),
      organization: organization.trim(),
      contactInfo: contactInfo ? String(contactInfo).trim() : null,
      category,
      description: description.trim(),
      estimatedValue: valueNum,
      receivedAmount: 0,
      probabilityEstimate: probNum,
      qualificationScore,
      evidence: [...evidence],
      requiredCapabilities: [...requiredCapabilities],
      deadline: deadline || null,
      estimatedAcquisitionCost: acqCost,
      recommendedAction: String(recommendedAction),
      stage: "DISCOVERED",
      history: [{ ts: now, stage: "DISCOVERED", actor: "nia-revenue" }],
      createdAt: now,
      updatedAt: now
    };

    leads.set(leadId, record);
    return structuredClone(record);
  }

  function transition({
    leadId,
    nextStage,
    actorRole = "agent",
    actorId = "nia-revenue",
    evidence = null,
    receivedAmount = null,
    now = Date.now()
  }) {
    const record = leads.get(leadId);
    if (!record) throw new FoundationError("NOT_FOUND", `Lead not found: ${leadId}`);
    if (!PIPELINE_STAGES.includes(nextStage)) {
      throw new FoundationError("VALIDATION_ERROR", `Invalid pipeline stage: ${nextStage}`);
    }

    const allowed = ALLOWED_TRANSITIONS[record.stage] || [];
    if (!allowed.includes(nextStage)) {
      throw new FoundationError("CONFLICT", `Invalid stage transition: ${record.stage} -> ${nextStage}`);
    }

    if (nextStage === "SENT_OWNER_CONFIRMED") {
      if (actorRole !== "owner") {
        throw new FoundationError("READ_ONLY_MODE", "Autonomous external outreach prohibited; owner confirmation required");
      }
      if (!evidence || !evidence.outboundReceiptId) {
        throw new FoundationError("VALIDATION_ERROR", "outboundReceiptId evidence is required for SENT_OWNER_CONFIRMED");
      }
    }

    if (nextStage === "WON") {
      if (actorRole !== "owner") {
        throw new FoundationError("UNAUTHORIZED", "Only owner can confirm WON commercial commitments");
      }
      if (!evidence || !evidence.contractRefId) {
        throw new FoundationError("VALIDATION_ERROR", "contractRefId evidence is required for WON stage");
      }
      if (receivedAmount !== null) {
        const amt = Number(receivedAmount);
        if (!Number.isFinite(amt) || amt < 0) {
          throw new FoundationError("VALIDATION_ERROR", "receivedAmount must be a non-negative number");
        }
        record.receivedAmount = amt;
      }
    }

    record.stage = nextStage;
    record.updatedAt = now;
    record.history.push({ ts: now, stage: nextStage, actor: actorId, evidence: evidence || undefined });
    return structuredClone(record);
  }

  function recordPaymentReceived({ leadId, actorRole, actorId = "owner", amount, paymentRefId, now = Date.now() }) {
    if (actorRole !== "owner") {
      throw new FoundationError("UNAUTHORIZED", "Only owner can record received revenue");
    }
    const record = leads.get(leadId);
    if (!record) throw new FoundationError("NOT_FOUND", `Lead not found: ${leadId}`);
    if (record.stage !== "WON") {
      throw new FoundationError("CONFLICT", "Received revenue can only be recorded for WON deals");
    }
    const amt = Number(amount);
    if (!Number.isFinite(amt) || amt <= 0) {
      throw new FoundationError("VALIDATION_ERROR", "Payment amount must be a positive number");
    }
    if (!paymentRefId) {
      throw new FoundationError("VALIDATION_ERROR", "paymentRefId is required for received revenue");
    }

    record.receivedAmount += amt;
    record.updatedAt = now;
    record.history.push({ ts: now, event: "payment_received", actor: actorId, amount: amt, paymentRefId });
    return structuredClone(record);
  }

  function get(leadId) {
    const rec = leads.get(leadId);
    return rec ? structuredClone(rec) : null;
  }

  function list() {
    return Array.from(leads.values()).map((l) => structuredClone(l));
  }

  return { discover, transition, recordPaymentReceived, get, list };
}

module.exports = {
  ENTERPRISE_CATEGORIES,
  PIPELINE_STAGES,
  ALLOWED_TRANSITIONS,
  scoreLeadQualification,
  createRevenuePipelineStore
};
