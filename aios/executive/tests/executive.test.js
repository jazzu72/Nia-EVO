"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { createMemoryJobQueue } = require("../../jobs/job-queue");
const { createExecutionGovernor } = require("../../security/execution-governor");
const { createExecutiveMemoryStore } = require("../memory-store");
const {
  createExecutiveEngine,
  validateRecommendation,
  buildEpistemicBrief,
  scoreOpportunity
} = require("../executive-engine");
const { formatBriefAsMarkdown } = require("../report-formatter");

test("executive memory validates domains, redacts secrets, and distinguishes verified records", () => {
  const store = createExecutiveMemoryStore();
  assert.throws(() => store.append({ domain: "invalid_domain", title: "x" }), /Unknown executive memory domain/);

  store.append({
    domain: "funding_history",
    title: "NSF SBIR Pitch",
    content: { status: "submitted", apiKey: "secret-123" },
    sourceId: "src_nsf_001",
    tags: ["grant", "sbir"]
  });
  store.append({
    domain: "active_initiatives",
    title: "Internal Draft Note",
    content: { note: "unverified estimate" },
    sourceId: null,
    tags: ["draft"]
  });

  const verified = store.query({ text: "NSF", verifiedOnly: true });
  assert.equal(verified.length, 1);
  assert.equal(verified[0].verified, true);
  assert.equal(verified[0].content.apiKey, "[REDACTED]");
  assert.equal(store.stats().funding_history, 1);
});

test("recommendation validator enforces all 8 required fields and confidence enum", () => {
  assert.throws(() => validateRecommendation({ objective: "Grow revenue" }), /missing required field/);
  const valid = validateRecommendation({
    objective: "Prioritize Phase 4 Executive Core integration",
    supportingEvidence: ["Phase 2 foundation tests 5/5", "Phase 3 security tests 3/3"],
    expectedImpact: "Centralizes decision-grade briefs with auditability",
    estimatedCost: "Low (internal engineering time)",
    risks: ["Scope creep before Phase 5"],
    confidence: "high",
    recommendedNextAction: "Approve internal workflow test gate",
    requiredOwnerDecision: "Approve merge of executive-phase-4"
  });
  assert.equal(valid.confidence, "high");
  assert.ok(scoreOpportunity({ impact: 9, feasibility: 8, resilience: 9, costRisk: 2 }) > 7);
});

test("end-to-end internal executive workflow recalls memory, queues job, proposes pending action, and formats report", () => {
  const memoryStore = createExecutiveMemoryStore();
  const jobQueue = createMemoryJobQueue({ leaseMs: 1000, maxAttempts: 2 });
  const executionGovernor = createExecutionGovernor({ readOnly: true });
  const engine = createExecutiveEngine({ memoryStore, jobQueue, executionGovernor });

  memoryStore.append({
    domain: "company_objectives",
    title: "Increase grant funding readiness",
    content: { target: "SBIR Phase I" },
    sourceId: "obj_001",
    tags: ["funding", "2027"]
  });

  const askBrief = engine.ask({ question: "grant funding" });
  assert.equal(askBrief.verified_facts.length, 1);
  assert.equal(askBrief.unknowns.length, 0);

  const task = engine.assignInternalTask({
    idempotencyKey: "exec-brief-2027-01",
    jobType: "prepare_grant_readiness_brief",
    payload: { topic: "SBIR Phase I" }
  });
  assert.equal(task.created, true);
  assert.equal(task.external_execution_performed, false);

  const proposal = engine.proposeExternalAction({
    requestingAgent: "nia-executive",
    action: "submit_application",
    args: { program: "NSF SBIR", amount: 275000 }
  });
  assert.equal(proposal.decision, "pending");
  assert.equal(proposal.state.execution_allowed, false);
  assert.equal(proposal.state.human_approval_required, true);

  const statusWithoutEvidence = engine.verifyActionStatus({ approvalId: proposal.approvalId });
  assert.equal(statusWithoutEvidence.execution_performed, false);

  const fullBrief = buildEpistemicBrief({
    topic: "Q1 2027 Grant Readiness",
    verified_facts: askBrief.verified_facts,
    estimates: ["Internal prep estimated at 1-2 working cycles"],
    assumptions: ["Existing v2 ledger checkpoints remain unchanged"],
    forecasts: ["Draft package ready for owner review within current sprint"],
    recommendations: [
      {
        objective: "Complete internal SBIR readiness package",
        supportingEvidence: ["obj_001"],
        expectedImpact: "Advances non-dilutive capital pipeline",
        estimatedCost: "Low (internal only)",
        risks: ["External submission deadlines require manual owner approval"],
        confidence: "high",
        recommendedNextAction: "Run queued internal job exec-brief-2027-01",
        requiredOwnerDecision: "Review and approve submission only when ready"
      }
    ],
    unknowns: ["Final agency submission window confirmation"]
  });

  const md = formatBriefAsMarkdown(fullBrief);
  assert.match(md, /# Executive Brief: Q1 2027 Grant Readiness/);
  assert.match(md, /## Verified Facts/);
  assert.match(md, /## Unknown Information/);
});
