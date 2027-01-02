"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { createGrantWorkflowStore } = require("../grant-workflow");
const { buildSubmissionPackage } = require("../package-builder");
const { computeFundingDashboard } = require("../dashboard-metrics");

test("excludes closed, unverifiable, and ineligible opportunities", () => {
  const store = createGrantWorkflowStore();
  const future = "2027-06-30T23:59:59Z";
  const past = "2025-01-01T00:00:00Z";

  const expired = store.discover({
    title: "Closed Grant",
    category: "federal_grant",
    officialSourceUrl: "https://grants.gov/example",
    fundingAmount: 50000,
    deadline: past
  });
  store.transition({ opportunityId: expired.opportunityId, nextStatus: "UNDER_REVIEW" });
  assert.throws(
    () => store.transition({ opportunityId: expired.opportunityId, nextStatus: "ELIGIBILITY_VERIFIED" }),
    /closed_or_expired_deadline/
  );
  assert.equal(store.get(expired.opportunityId).status, "EXPIRED");

  const unverifiable = store.discover({
    title: "No Source Grant",
    category: "corporate_grant",
    officialSourceUrl: "",
    fundingAmount: 25000,
    deadline: future
  });
  store.transition({ opportunityId: unverifiable.opportunityId, nextStatus: "UNDER_REVIEW" });
  assert.throws(
    () => store.transition({ opportunityId: unverifiable.opportunityId, nextStatus: "ELIGIBILITY_VERIFIED" }),
    /unverifiable_source/
  );
  assert.equal(store.get(unverifiable.opportunityId).status, "DECLINED");
});

test("full workflow from discovery to owner-ready package blocks autonomous submission and separates potential from awarded", () => {
  const store = createGrantWorkflowStore();
  const opp = store.discover({
    title: "VIPC Virginia Innovation Launch Grant",
    category: "virginia_state_grant",
    officialSourceUrl: "https://www.virginiaipc.org/example-launch-grant",
    fundingAmount: 100000,
    deadline: "2027-09-15T23:59:59Z",
    eligibleBusinessTypes: ["for_profit"],
    eligibleStates: ["VA"],
    requiredRegistrations: ["Virginia SCC"],
    requiredDocuments: ["pitch_deck.pdf", "budget.csv"]
  });

  store.transition({ opportunityId: opp.opportunityId, nextStatus: "UNDER_REVIEW" });
  const verified = store.transition({ opportunityId: opp.opportunityId, nextStatus: "ELIGIBILITY_VERIFIED" });
  assert.equal(verified.eligibilityReport.virginiaPriority, true);
  store.transition({ opportunityId: opp.opportunityId, nextStatus: "REQUIREMENTS_VERIFIED" });
  store.transition({ opportunityId: opp.opportunityId, nextStatus: "DRAFT_IN_PROGRESS" });

  const incomplete = buildSubmissionPackage({
    opportunity: store.get(opp.opportunityId),
    narrativeDraft: "",
    budgetLineItems: [],
    providedDocuments: ["pitch_deck.pdf"]
  });
  assert.equal(incomplete.completenessPassed, false);
  assert.deepEqual(incomplete.missingItems, ["narrative_draft", "budget_worksheet", "required_documents"]);

  const complete = buildSubmissionPackage({
    opportunity: store.get(opp.opportunityId),
    narrativeDraft: "House of Jazzu Innovation LLC executive grant narrative.",
    budgetLineItems: [{ category: "R&D", description: "Engineering sprint", amount: 100000 }],
    providedDocuments: ["pitch_deck.pdf", "budget.csv"],
    applicationCalendar: [{ milestone: "Owner Review", date: "2027-09-01" }],
    reportingCalendar: [{ milestone: "Q1 Progress Report", date: "2028-01-15" }]
  });
  assert.equal(complete.completenessPassed, true);
  assert.equal(complete.autonomousSubmissionAllowed, false);

  store.transition({ opportunityId: opp.opportunityId, nextStatus: "READY_FOR_OWNER_REVIEW" });
  store.transition({ opportunityId: opp.opportunityId, nextStatus: "READY_FOR_OWNER_SUBMISSION" });

  // Autonomous submission blocked
  assert.throws(
    () => store.transition({
      opportunityId: opp.opportunityId,
      nextStatus: "SUBMITTED_OWNER_CONFIRMED",
      actorRole: "agent",
      evidence: { submissionReceiptId: "fake" }
    }),
    /Autonomous submission prohibited/
  );

  // Dashboard never counts potential funding as money received
  const dashBeforeAward = computeFundingDashboard(store.list());
  assert.equal(dashBeforeAward.potentialFundingValue, 100000);
  assert.equal(dashBeforeAward.confirmedAwardsTotal, 0);
  assert.equal(dashBeforeAward.moneyReceivedIncludesPotential, false);

  // Owner confirms submission and award
  store.transition({
    opportunityId: opp.opportunityId,
    nextStatus: "SUBMITTED_OWNER_CONFIRMED",
    actorRole: "owner",
    actorId: "founder",
    evidence: { submissionReceiptId: "rcpt_vipc_001" }
  });
  store.transition({
    opportunityId: opp.opportunityId,
    nextStatus: "AWARDED",
    actorRole: "owner",
    actorId: "founder",
    awardedAmount: 100000
  });

  const dashAfterAward = computeFundingDashboard(store.list());
  assert.equal(dashAfterAward.confirmedAwardsTotal, 100000);
  assert.equal(dashAfterAward.awardHistory.length, 1);
});
