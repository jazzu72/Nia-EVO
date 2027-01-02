"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { createRevenuePipelineStore } = require("../revenue-pipeline");
const { buildProposalDraft } = require("../proposal-builder");
const { computeRevenueDashboard } = require("../revenue-dashboard");

test("requires traceable source and evidence when discovering enterprise leads", () => {
  const store = createRevenuePipelineStore();
  assert.throws(
    () => store.discover({
      source: "",
      organization: "Example Corp",
      category: "corporate_procurement",
      description: "Pilot",
      estimatedValue: 50000,
      evidence: ["RFP-001"]
    }),
    /Traceable opportunity source/
  );
  assert.throws(
    () => store.discover({
      source: "https://sam.gov/opp/123",
      organization: "Agency",
      category: "government_contracting",
      description: "AI Tooling",
      estimatedValue: 150000,
      evidence: []
    }),
    /traceable evidence item/
  );
});

test("full opportunity workflow blocks autonomous outreach and separates projected from actual received revenue", () => {
  const store = createRevenuePipelineStore();
  const lead = store.discover({
    source: "https://sam.gov/opp/nia-demo-2027",
    organization: "Hampton Roads Innovation Partner",
    contactInfo: "procurement@example.org",
    category: "government_contracting",
    description: "AI Workflow Governance & Executive Intelligence Pilot",
    estimatedValue: 120000,
    evidence: ["Public RFP posting #HR-2027-04"],
    probabilityEstimate: 0.5,
    requiredCapabilities: ["Node.js", "Security Governance"],
    deadline: "2027-10-15T23:59:59Z",
    estimatedAcquisitionCost: 3500
  });

  assert.ok(lead.qualificationScore >= 70);
  store.transition({ leadId: lead.leadId, nextStage: "QUALIFIED" });

  const incompleteDraft = buildProposalDraft({
    lead: store.get(lead.leadId),
    executiveSummary: "",
    scopeOfWork: "",
    pricingBreakdown: [],
    availableCapabilities: ["Node.js"]
  });
  assert.equal(incompleteDraft.readyForOwnerReview, false);
  assert.deepEqual(incompleteDraft.missingCapabilities, ["Security Governance"]);

  const completeDraft = buildProposalDraft({
    lead: store.get(lead.leadId),
    executiveSummary: "House of Jazzu Innovation LLC delivers fail-closed AI governance.",
    scopeOfWork: "90-day pilot with audit-ready executive briefings.",
    pricingBreakdown: [{ item: "Pilot Implementation", amount: 120000 }],
    availableCapabilities: ["Node.js", "Security Governance"]
  });
  assert.equal(completeDraft.readyForOwnerReview, true);
  assert.equal(completeDraft.autonomousOutreachAllowed, false);

  store.transition({ leadId: lead.leadId, nextStage: "PROPOSAL_DRAFTED" });
  store.transition({ leadId: lead.leadId, nextStage: "READY_FOR_OWNER_REVIEW" });

  // Autonomous external outreach blocked
  assert.throws(
    () => store.transition({
      leadId: lead.leadId,
      nextStage: "SENT_OWNER_CONFIRMED",
      actorRole: "agent",
      evidence: { outboundReceiptId: "fake" }
    }),
    /Autonomous external outreach prohibited/
  );

  // Projected vs actual revenue before WON
  const dashOpen = computeRevenueDashboard(store.list());
  assert.equal(dashOpen.pipelineValue, 120000);
  assert.equal(dashOpen.expectedRevenue, 60000);
  assert.equal(dashOpen.actualReceivedRevenue, 0);
  assert.equal(dashOpen.actualRevenueIncludesProjected, false);

  // Owner confirms outreach, contract win, and actual payment received
  store.transition({
    leadId: lead.leadId,
    nextStage: "SENT_OWNER_CONFIRMED",
    actorRole: "owner",
    actorId: "founder",
    evidence: { outboundReceiptId: "msg_2027_001" }
  });
  store.transition({
    leadId: lead.leadId,
    nextStage: "WON",
    actorRole: "owner",
    actorId: "founder",
    evidence: { contractRefId: "ctr_2027_001" }
  });
  store.recordPaymentReceived({
    leadId: lead.leadId,
    actorRole: "owner",
    amount: 40000,
    paymentRefId: "pay_2027_001"
  });

  const dashWon = computeRevenueDashboard(store.list());
  assert.equal(dashWon.conversionRate, 1);
  assert.equal(dashWon.actualReceivedRevenue, 40000);
  assert.equal(dashWon.pipelineValue, 0);
  assert.equal(dashWon.estimatedAcquisitionCost, 3500);
});
