#!/usr/bin/env node

const fs = require("fs");
const path = require("path");

const ROOT = process.cwd();

const readJson = (file, fallback = null) => {
  const p = path.join(ROOT, file);
  if (!fs.existsSync(p)) return fallback;
  try { return JSON.parse(fs.readFileSync(p, "utf8")); }
  catch (e) {
    console.error(`ERROR_READING ${file}: ${e.message}`);
    process.exit(1);
  }
};

const writeJson = (file, data) => {
  const p = path.join(ROOT, file);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, JSON.stringify(data, null, 2) + "\n");
};

const policy = readJson("data/funding/funding-discovery-policy.json");
if (!policy) throw new Error("FUNDING_DISCOVERY_POLICY_MISSING");

const sources = [
  ["data/funding/normalized-opportunities.json", "normalized"],
  ["data/funding/official-evidence-review.json", "evidence"],
  ["data/funding/owner-funding-decision-queue.json", "decisionQueue"],
  ["data/funding/business-fit-workbench.json", "businessFit"],
  ["data/funding/geographic-verification-workbench.json", "geographic"]
];

const records = {};

for (const [file, type] of sources) {
  const data = readJson(file);
  if (data) records[type] = data;
}

const opportunities =
  Array.isArray(records.normalized?.opportunities)
    ? records.normalized.opportunities
    : Array.isArray(records.normalized)
      ? records.normalized
      : [];

const evidence =
  Array.isArray(records.evidence?.candidates)
    ? records.evidence.candidates
    : [];

const decisionQueue =
  Array.isArray(records.decisionQueue?.candidates)
    ? records.decisionQueue.candidates
    : [];

const geographic =
  Array.isArray(records.geographic?.candidates)
    ? records.geographic.candidates
    : [];

const byName = new Map();

for (const item of [...opportunities, ...evidence, ...decisionQueue, ...geographic]) {
  const name = String(
    item.title ||
    item.name ||
    item.opportunity ||
    item.programName ||
    ""
  ).trim();

  if (!name) continue;

  const key = name.toLowerCase();

  if (!byName.has(key)) {
    byName.set(key, {
      title: name,
      url: item.url || item.officialUrl || item.sourceUrl || null,
      status: item.status || item.verificationStatus || null,
      determination: item.determination || item.disposition || null,
      source: item.source || item.domain || null
    });
  }
}

const excludedTerms = [
  "mismatch",
  "closed",
  "expired",
  "unavailable",
  "geographic_mismatch",
  "entity_mismatch"
];

const actionable = [...byName.values()]
  .filter(x => {
    const state = `${x.status || ""} ${x.determination || ""}`.toLowerCase();
    return !excludedTerms.some(term => state.includes(term));
  })
  .map((x, i) => ({
    id: `CAP-${String(i + 1).padStart(4, "0")}`,
    title: x.title,
    officialUrl: x.url,
    currentStatus: x.status || "DISCOVERED",
    determination: x.determination || "NEEDS_OWNER_REVIEW",
    source: x.source,
    action: "OWNER_REVIEW",
    ownerApprovalRequired: true,
    submissionAllowed: false,
    financialExecutionAllowed: false,
    moneyMovementAllowed: false
  }));

const cycle = {
  module: "NIA_CAPITAL_REVENUE_CYCLE",
  version: "1.0",
  generatedAt: new Date().toISOString(),
  mode: "OWNER_REVIEW_ONLY",

  objective:
    "Convert verified or potentially relevant capital opportunities into concrete owner actions without inventing eligibility, funding, deadlines, or revenue.",

  policy: {
    organization: policy.organization,
    operatingState: policy.operatingState,
    entityType: policy.policy?.targetProfile?.entityType,
    naics: policy.policy?.targetProfile?.naics || [],
    priorities: policy.policy?.discoveryPriority || [],
    hardExclusions: policy.policy?.hardExclusions || []
  },

  pipeline: {
    discovered: opportunities.length,
    consolidated: byName.size,
    actionable: actionable.length,
    ownerReviewRequired: actionable.length,
    submissionReady: 0,
    submitted: 0,
    awarded: 0,
    revenueRecognized: 0
  },

  opportunities: actionable,

  nextActions: actionable.slice(0, 10).map(x => ({
    opportunityId: x.id,
    title: x.title,
    action: "OWNER_REVIEW",
    requiredNextStep:
      "Open the official source, verify Virginia and for-profit eligibility, confirm current deadline/funding, then approve or reject.",
    ownerApprovalRequired: true
  })),

  safety: {
    neverInventEligibility: true,
    neverInventFundingAmounts: true,
    neverInventDeadlines: true,
    neverAutoSubmit: true,
    neverAutoSign: true,
    neverMoveMoney: true
  }
};

writeJson("data/funding/capital-revenue-cycle.json", cycle);

console.log("");
console.log("===== NIA CAPITAL → REVENUE CYCLE ACTIVATED =====");
console.log("MODE:", cycle.mode);
console.log("ORGANIZATION:", cycle.policy.organization);
console.log("STATE:", cycle.policy.operatingState);
console.log("DISCOVERED:", cycle.pipeline.discovered);
console.log("CONSOLIDATED:", cycle.pipeline.consolidated);
console.log("ACTIONABLE:", cycle.pipeline.actionable);
console.log("OWNER REVIEW:", cycle.pipeline.ownerReviewRequired);
console.log("SUBMISSION READY:", cycle.pipeline.submissionReady);
console.log("");
console.log("NEXT ACTIONS:");

for (const x of cycle.nextActions) {
  console.log(`  ${x.opportunityId} | ${x.title}`);
}

console.log("");
console.log("OUTPUT: data/funding/capital-revenue-cycle.json");
console.log("SAFETY: OWNER APPROVAL REQUIRED");
console.log("===============================================");
