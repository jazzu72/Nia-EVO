const fs = require("fs");

const INPUT = "data/grant-drafts-ready-for-owner.json";
const OUTPUT = "data/grant-drafts-filled.json";

if (!fs.existsSync(INPUT)) {
  console.error("❌ Draft file missing");
  process.exit(1);
}

if (fs.existsSync(OUTPUT)) {
  console.error("EXISTING_FILLED_DRAFTS_PROTECTED: refusing to overwrite saved drafts");
  process.exit(1);
}

const data = JSON.parse(fs.readFileSync(INPUT, "utf8"));
const drafts = Array.isArray(data.drafts) ? data.drafts : [];

function evidenceText(opportunity) {
  return Object.entries(opportunity || {})
    .filter(([k, v]) => k !== "source" && v !== null && v !== undefined)
    .map(([k, v]) => `${k}: ${typeof v === "object" ? JSON.stringify(v) : v}`)
    .join("\n");
}

const filled = drafts.map(draft => {
  const evidence = evidenceText(draft.opportunity);

  return {
    ...draft,

    preparationStatus: "DRAFT_REQUIRES_EVIDENCE_REVIEW",

    evidence: {
      source: draft.opportunity.source || null,
      suppliedOpportunityData: evidence,
      evidenceOnly: true,
      unsupportedClaimsGenerated: false
    },

    application: {

      /*
       * Only fields directly supported by supplied opportunity data
       * are populated automatically. Everything else remains blank.
       */
      projectDescription:
        draft.opportunity.description ||
        draft.opportunity.projectDescription ||
        "",

      innovation:
        draft.opportunity.innovation ||
        draft.opportunity.technology ||
        "",

      businessNeed:
        draft.opportunity.businessNeed ||
        draft.opportunity.need ||
        "",

      milestones:
        draft.opportunity.milestones ||
        "",

      commercializationPlan:
        draft.opportunity.commercializationPlan ||
        "",

      budgetNarrative:
        draft.opportunity.budgetNarrative ||
          "",
        ...draft.application
    },

    controls: {
      submissionAllowed: false,
      signingAllowed: false,
      financialExecutionAllowed: false,
      moneyMovementAllowed: false,
      automaticApprovalAllowed: false,
      ownerApprovalRequired: true,
      ownerSignatureRequired: true
    },

    nextAction: "COMPLETE_DRAFT_AND_VERIFY_EVIDENCE"
  };
});

fs.writeFileSync(
  OUTPUT,
  JSON.stringify({
    system: "NIA GRANT EVIDENCE FILLER",
    mode: "PREPARATION_ONLY",
    policy: "EVIDENCE_REQUIRED",
    count: filled.length,
    drafts: filled,
    generatedAt: new Date().toISOString()
  }, null, 2) + "\n"
);

console.log("===== TASK 2 / STEP 7 =====");
console.log("DRAFTS PROCESSED:", filled.length);
console.log("EVIDENCE-ONLY FILLING: ENABLED");
console.log("UNSUPPORTED CLAIM GENERATION: BLOCKED");
console.log("OWNER REVIEW: REQUIRED");
console.log("OWNER SIGNATURE: REQUIRED");
console.log("SUBMISSION: BLOCKED");
console.log("FINANCIAL EXECUTION: BLOCKED");
console.log("MONEY MOVEMENT: BLOCKED");
console.log("OUTPUT:", OUTPUT);
