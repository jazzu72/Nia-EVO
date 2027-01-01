"use strict";

const { FoundationError } = require("../foundation/errors");

const EPISTEMIC_CATEGORIES = Object.freeze([
  "verified_facts",
  "estimates",
  "assumptions",
  "forecasts",
  "recommendations",
  "unknowns"
]);

const REQUIRED_RECOMMENDATION_FIELDS = Object.freeze([
  "objective",
  "supportingEvidence",
  "expectedImpact",
  "estimatedCost",
  "risks",
  "confidence",
  "recommendedNextAction",
  "requiredOwnerDecision"
]);

const ALLOWED_CONFIDENCE = new Set(["low", "medium", "high"]);

function validateRecommendation(rec) {
  if (!rec || typeof rec !== "object") {
    throw new FoundationError("VALIDATION_ERROR", "Recommendation must be an object");
  }
  for (const field of REQUIRED_RECOMMENDATION_FIELDS) {
    const val = rec[field];
    const missing =
      val === undefined ||
      val === null ||
      (typeof val === "string" && val.trim().length === 0) ||
      (Array.isArray(val) && val.length === 0);
    if (missing) {
      throw new FoundationError("VALIDATION_ERROR", `Recommendation missing required field: ${field}`);
    }
  }
  if (!ALLOWED_CONFIDENCE.has(rec.confidence)) {
    throw new FoundationError("VALIDATION_ERROR", "Recommendation confidence must be low, medium, or high");
  }
  return { ...rec };
}

function buildEpistemicBrief({
  topic,
  verified_facts = [],
  estimates = [],
  assumptions = [],
  forecasts = [],
  recommendations = [],
  unknowns = [],
  now = Date.now()
}) {
  if (!topic || typeof topic !== "string" || topic.trim().length === 0) {
    throw new FoundationError("VALIDATION_ERROR", "Brief topic is required");
  }

  const normalizedRecs = recommendations.map(validateRecommendation);

  return {
    topic: topic.trim(),
    generatedAt: now,
    identity: "Nia — Private Executive AI of House of Jazzu Innovation LLC",
    verified_facts: [...verified_facts],
    estimates: [...estimates],
    assumptions: [...assumptions],
    forecasts: [...forecasts],
    recommendations: normalizedRecs,
    unknowns: [...unknowns]
  };
}

function scoreOpportunity({ impact = 0, feasibility = 0, resilience = 0, costRisk = 0 }) {
  const clamp = (n) => Math.max(0, Math.min(10, Number(n) || 0));
  const raw = clamp(impact) * 0.4 + clamp(feasibility) * 0.3 + clamp(resilience) * 0.2 - clamp(costRisk) * 0.1;
  return Number(Math.max(0, Math.min(10, raw)).toFixed(2));
}

function createExecutiveEngine({ memoryStore, jobQueue, executionGovernor }) {
  if (!memoryStore) throw new FoundationError("VALIDATION_ERROR", "memoryStore is required");
  if (!jobQueue) throw new FoundationError("VALIDATION_ERROR", "jobQueue is required");
  if (!executionGovernor) throw new FoundationError("VALIDATION_ERROR", "executionGovernor is required");

  function ask({ question, domain = null, limit = 10, now = Date.now() }) {
    if (!question || typeof question !== "string" || question.trim().length === 0) {
      throw new FoundationError("VALIDATION_ERROR", "question is required");
    }

    const recalled = memoryStore.query({ domain, text: question, limit });
    const verifiedFacts = recalled
      .filter((r) => r.verified)
      .map((r) => ({ recordId: r.recordId, domain: r.domain, title: r.title, sourceId: r.sourceId }));
    const unknowns = [];

    if (verifiedFacts.length === 0) {
      unknowns.push("No verified source-backed records matched this query in executive memory.");
    }

    return buildEpistemicBrief({
      topic: question,
      verified_facts: verifiedFacts,
      estimates: [],
      assumptions: ["Internal context reflects records appended up to brief generation time."],
      forecasts: [],
      recommendations: [],
      unknowns,
      now
    });
  }

  function assignInternalTask({ idempotencyKey, moduleName = "executive", jobType, payload = {} }) {
    if (!jobType) {
      throw new FoundationError("VALIDATION_ERROR", "jobType is required for internal task assignment");
    }
    const enqueued = jobQueue.enqueue({ idempotencyKey, moduleName, jobType, payload });
    return {
      ok: true,
      created: enqueued.created,
      jobId: enqueued.job.jobId,
      status: enqueued.job.status,
      external_execution_performed: false
    };
  }

  function proposeExternalAction({ requestingAgent = "nia-executive", action, args = {}, now = Date.now() }) {
    const proposal = executionGovernor.proposeAction({ requestingAgent, action, args, now });
    return {
      ok: true,
      approvalId: proposal.approvalId,
      decision: proposal.decision,
      argsHash: proposal.argsHash,
      state: proposal.state
    };
  }

  function verifyActionStatus({ approvalId, claimEvidence = null }) {
    if (!claimEvidence) {
      return {
        approvalId,
        execution_performed: false,
        note: "Unverified: no execution evidence record attached."
      };
    }
    return {
      approvalId,
      execution_performed: true,
      evidence: claimEvidence
    };
  }

  function recordOwnerDecision({ approvalId, actorRole, actorId = "owner", decision, now = Date.now() }) {
    return executionGovernor.decide({ approvalId, actorRole, actorId, decision, now });
  }

  return {
    ask,
    assignInternalTask,
    proposeExternalAction,
    verifyActionStatus,
    recordOwnerDecision,
    buildEpistemicBrief,
    validateRecommendation,
    scoreOpportunity
  };
}

module.exports = {
  EPISTEMIC_CATEGORIES,
  REQUIRED_RECOMMENDATION_FIELDS,
  validateRecommendation,
  buildEpistemicBrief,
  scoreOpportunity,
  createExecutiveEngine
};
