"use strict";

const discovery = require("./funding-discovery-engine");

async function main() {
  if (process.argv.slice(2).length !== 0) {
    throw new Error("UNSUPPORTED_DISCOVERY_PLAN_ARGUMENT");
  }

  const plan = await discovery.discover();

  if (plan.organization !== "House of Jazzu") {
    throw new Error("PROFILE_BINDING_FAILED");
  }
  if (plan.mode !== "OWNER_REVIEW_ONLY") {
    throw new Error("OWNER_MODE_FAILURE");
  }
  if (!Array.isArray(plan.searchPlan) ||
      plan.searchPlan.some(item =>
        !item || typeof item.query !== "string" || !item.query.trim()
      )) {
    throw new Error("INVALID_DISCOVERY_SEARCH_PLAN");
  }

  console.log(JSON.stringify({
    organization: plan.organization,
    mode: plan.mode,
    operation: "SEARCH_PLAN_ONLY",
    searchTermCount: plan.searchPlan.length,
    discoveryPerformed: false,
    candidatesCreated: 0,
    intakeWritten: false,
    nextAction: "EXECUTE_APPROVED_RESEARCH_AND_ASSESS_REAL_SOURCES",
    safety: {
      submissionAllowed: false,
      signingAllowed: false,
      financialExecutionAllowed: false,
      moneyMovementAllowed: false,
      automaticApprovalAllowed: false,
      ownerApprovalRequired: true,
      ownerSignatureRequired: true
    }
  }, null, 2));
}

main().catch(() => {
  console.error("DISCOVERY_PLAN_BLOCKED");
  process.exitCode = 1;
});
