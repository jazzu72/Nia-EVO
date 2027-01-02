"use strict";

const crypto = require("crypto");
const { FoundationError } = require("../foundation/errors");

const FUNDING_CATEGORIES = Object.freeze([
  "federal_grant",
  "virginia_state_grant",
  "local_econ_dev",
  "corporate_grant",
  "sbir_sttr_innovation",
  "sponsorship",
  "strategic_partnership",
  "non_dilutive_funding"
]);

const GRANT_STATUSES = Object.freeze([
  "DISCOVERED",
  "UNDER_REVIEW",
  "ELIGIBILITY_VERIFIED",
  "REQUIREMENTS_VERIFIED",
  "DRAFT_IN_PROGRESS",
  "READY_FOR_OWNER_REVIEW",
  "READY_FOR_OWNER_SUBMISSION",
  "SUBMITTED_OWNER_CONFIRMED",
  "AWARDED",
  "DECLINED",
  "EXPIRED"
]);

const ALLOWED_TRANSITIONS = Object.freeze({
  DISCOVERED: ["UNDER_REVIEW", "DECLINED", "EXPIRED"],
  UNDER_REVIEW: ["ELIGIBILITY_VERIFIED", "DECLINED", "EXPIRED"],
  ELIGIBILITY_VERIFIED: ["REQUIREMENTS_VERIFIED", "DECLINED", "EXPIRED"],
  REQUIREMENTS_VERIFIED: ["DRAFT_IN_PROGRESS", "DECLINED", "EXPIRED"],
  DRAFT_IN_PROGRESS: ["READY_FOR_OWNER_REVIEW", "DECLINED", "EXPIRED"],
  READY_FOR_OWNER_REVIEW: ["READY_FOR_OWNER_SUBMISSION", "DRAFT_IN_PROGRESS", "DECLINED", "EXPIRED"],
  READY_FOR_OWNER_SUBMISSION: ["SUBMITTED_OWNER_CONFIRMED", "READY_FOR_OWNER_REVIEW", "DECLINED", "EXPIRED"],
  SUBMITTED_OWNER_CONFIRMED: ["AWARDED", "DECLINED"],
  AWARDED: [],
  DECLINED: [],
  EXPIRED: []
});

const DEFAULT_COMPANY_PROFILE = Object.freeze({
  name: "House of Jazzu Innovation LLC",
  businessType: "for_profit",
  state: "VA",
  city: "Norfolk",
  isSmallBusiness: true,
  employeeCount: 1
});

function isValidOfficialUrl(url) {
  if (typeof url !== "string" || url.trim().length === 0) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

function evaluateEligibility(opportunity, companyProfile = DEFAULT_COMPANY_PROFILE, now = Date.now()) {
  const checks = [];
  const exclusions = [];

  const deadlineMs = opportunity.deadline ? Date.parse(opportunity.deadline) : NaN;
  const isOpen = Number.isFinite(deadlineMs) && deadlineMs > now && opportunity.closed !== true;
  checks.push({ criterion: "open_deadline", passed: isOpen, detail: opportunity.deadline || "missing" });
  if (!isOpen) exclusions.push("closed_or_expired_deadline");

  const hasOfficialSource = isValidOfficialUrl(opportunity.officialSourceUrl);
  checks.push({ criterion: "official_source", passed: hasOfficialSource, detail: opportunity.officialSourceUrl || "missing" });
  if (!hasOfficialSource) exclusions.push("unverifiable_source");

  const allowedTypes = Array.isArray(opportunity.eligibleBusinessTypes) ? opportunity.eligibleBusinessTypes : [];
  const typeMatch = allowedTypes.length === 0 || allowedTypes.includes(companyProfile.businessType);
  checks.push({ criterion: "business_type", passed: typeMatch, detail: companyProfile.businessType });
  if (!typeMatch) exclusions.push("ineligible_business_type");

  const allowedStates = Array.isArray(opportunity.eligibleStates) ? opportunity.eligibleStates : [];
  const geoMatch = allowedStates.length === 0 || allowedStates.includes("US") || allowedStates.includes(companyProfile.state);
  checks.push({ criterion: "geography", passed: geoMatch, detail: companyProfile.state });
  if (!geoMatch) exclusions.push("ineligible_geography");

  const maxEmployees = Number.isFinite(opportunity.maxEmployees) ? opportunity.maxEmployees : Infinity;
  const sizeMatch = companyProfile.employeeCount <= maxEmployees;
  checks.push({ criterion: "company_size", passed: sizeMatch, detail: `${companyProfile.employeeCount} <= ${maxEmployees}` });
  if (!sizeMatch) exclusions.push("ineligible_company_size");

  const fundingAmount = Number(opportunity.fundingAmount);
  const hasFundingAmount = Number.isFinite(fundingAmount) && fundingAmount > 0;
  checks.push({ criterion: "funding_amount", passed: hasFundingAmount, detail: opportunity.fundingAmount ?? "missing" });
  if (!hasFundingAmount) exclusions.push("invalid_funding_amount");

  const qualified = exclusions.length === 0;
  const virginiaPriority = allowedStates.includes("VA") || allowedStates.includes("Norfolk");

  return {
    qualified,
    virginiaPriority,
    checks,
    exclusions
  };
}

function createGrantWorkflowStore({ companyProfile = DEFAULT_COMPANY_PROFILE } = {}) {
  const records = new Map();

  function discover({
    title,
    category,
    officialSourceUrl,
    fundingAmount,
    deadline,
    eligibleBusinessTypes = ["for_profit"],
    eligibleStates = ["VA"],
    maxEmployees = 500,
    industryRestrictions = [],
    matchRequirement = { required: false, percentage: 0 },
    requiredRegistrations = [],
    requiredDocuments = [],
    closed = false,
    now = Date.now()
  }) {
    if (!title || typeof title !== "string" || title.trim().length === 0) {
      throw new FoundationError("VALIDATION_ERROR", "Opportunity title is required");
    }
    if (!FUNDING_CATEGORIES.includes(category)) {
      throw new FoundationError("VALIDATION_ERROR", `Invalid funding category: ${category}`);
    }

    const opportunityId = `opp_${crypto.randomUUID()}`;
    const record = {
      opportunityId,
      title: title.trim(),
      category,
      status: "DISCOVERED",
      officialSourceUrl: officialSourceUrl || "",
      fundingAmount: Number(fundingAmount) || 0,
      awardedAmount: 0,
      deadline: deadline || null,
      eligibleBusinessTypes: [...eligibleBusinessTypes],
      eligibleStates: [...eligibleStates],
      maxEmployees,
      industryRestrictions: [...industryRestrictions],
      matchRequirement: { ...matchRequirement },
      requiredRegistrations: [...requiredRegistrations],
      requiredDocuments: [...requiredDocuments],
      closed: Boolean(closed),
      eligibilityReport: null,
      history: [{ ts: now, status: "DISCOVERED", actor: "nia-capital" }],
      createdAt: now,
      updatedAt: now
    };

    records.set(opportunityId, record);
    return structuredClone(record);
  }

  function transition({
    opportunityId,
    nextStatus,
    actorRole = "agent",
    actorId = "nia-capital",
    evidence = null,
    awardedAmount = null,
    now = Date.now()
  }) {
    const record = records.get(opportunityId);
    if (!record) throw new FoundationError("NOT_FOUND", `Opportunity not found: ${opportunityId}`);
    if (!GRANT_STATUSES.includes(nextStatus)) {
      throw new FoundationError("VALIDATION_ERROR", `Invalid grant status: ${nextStatus}`);
    }

    const allowed = ALLOWED_TRANSITIONS[record.status] || [];
    if (!allowed.includes(nextStatus)) {
      throw new FoundationError("CONFLICT", `Invalid status transition: ${record.status} -> ${nextStatus}`);
    }

    if (nextStatus === "ELIGIBILITY_VERIFIED") {
      const report = evaluateEligibility(record, companyProfile, now);
      record.eligibilityReport = report;
      if (!report.qualified) {
        record.status = report.exclusions.includes("closed_or_expired_deadline") ? "EXPIRED" : "DECLINED";
        record.updatedAt = now;
        record.history.push({ ts: now, status: record.status, actor: actorId, note: report.exclusions.join(",") });
        throw new FoundationError("CONFLICT", `Opportunity excluded: ${report.exclusions.join(", ")}`);
      }
    }

    if (nextStatus === "SUBMITTED_OWNER_CONFIRMED") {
      if (actorRole !== "owner") {
        throw new FoundationError("READ_ONLY_MODE", "Autonomous submission prohibited; owner confirmation required");
      }
      if (!evidence || !evidence.submissionReceiptId) {
        throw new FoundationError("VALIDATION_ERROR", "submissionReceiptId evidence is required for SUBMITTED_OWNER_CONFIRMED");
      }
    }

    if (nextStatus === "AWARDED") {
      if (actorRole !== "owner") {
        throw new FoundationError("UNAUTHORIZED", "Only owner can record confirmed AWARDED status");
      }
      const amt = Number(awardedAmount);
      if (!Number.isFinite(amt) || amt <= 0) {
        throw new FoundationError("VALIDATION_ERROR", "Valid awardedAmount is required for AWARDED status");
      }
      record.awardedAmount = amt;
    }

    record.status = nextStatus;
    record.updatedAt = now;
    record.history.push({ ts: now, status: nextStatus, actor: actorId, evidence: evidence || undefined });
    return structuredClone(record);
  }

  function get(opportunityId) {
    const rec = records.get(opportunityId);
    return rec ? structuredClone(rec) : null;
  }

  function list() {
    return Array.from(records.values()).map((r) => structuredClone(r));
  }

  return { discover, transition, get, list };
}

module.exports = {
  FUNDING_CATEGORIES,
  GRANT_STATUSES,
  ALLOWED_TRANSITIONS,
  DEFAULT_COMPANY_PROFILE,
  evaluateEligibility,
  createGrantWorkflowStore
};
