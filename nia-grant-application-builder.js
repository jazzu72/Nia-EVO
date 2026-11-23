const { readVaultJSON } = require("./tools/vault-helpers");
const fs = require("fs");
const path = require("path");

const EXECUTION_QUEUE = "nia-grant-execution-queue.json";
const FUNDING_QUEUE = "data/funding/owner-funding-action-queue.json";
const PROFILE_FILE = "data/funding/house-of-jazzu-profile.json";
const OUTPUT = "nia-grant-application-packages.json";

function readJson(file, fallback) {
try {
return JSON.parse(fs.readFileSync(file, "utf8"));
} catch (e) {
if (e.code === "ENOENT" && fallback !== undefined) return fallback;
throw new Error("Cannot read valid JSON: " + file + " — " + e.message);
}
}

function listFromQueue(data) {
if (Array.isArray(data)) return data;
if (data && Array.isArray(data.queue)) return data.queue;
if (data && Array.isArray(data.candidates)) return data.candidates;
throw new Error("INVALID_QUEUE_STRUCTURE: expected an array, queue, or candidates");
}

function keyOf(g) {
return String(g.grantId || g.id || g.applicationId || g.name || g.source || "")
.trim();
}

function build(options = {}) {
if (!options || typeof options.inputPath !== "string" || !options.inputPath.trim()) {
  throw new Error("EXPLICIT_INPUT_REQUIRED");
}
if (typeof options.outputPath !== "string" || !options.outputPath.trim()) {
  throw new Error("EXPLICIT_OUTPUT_REQUIRED");
}
const FUNDING_QUEUE = path.resolve(options.inputPath);
const OUTPUT = path.resolve(options.outputPath);
// NIA_ASSESSED_PREPARATION_V1
const assessedMode = options.requireAssessment === true;
if (assessedMode && ![
  options.profilePath,
  options.assessmentPath
].every(value => typeof value === "string" && value.trim())) {
  throw new Error("EXPLICIT_PROFILE_AND_ASSESSMENT_REQUIRED");
}
const resolvedProfile = assessedMode
  ? path.resolve(options.profilePath)
  : path.resolve(__dirname, PROFILE_FILE);
const resolvedAssessment = assessedMode
  ? path.resolve(options.assessmentPath)
  : null;
const protectedPaths = [
  FUNDING_QUEUE,
  resolvedProfile,
  resolvedProfile + ".enc",
  path.resolve(__dirname, EXECUTION_QUEUE),
  ...(resolvedAssessment ? [resolvedAssessment] : [])
];
if (protectedPaths.includes(OUTPUT)) {
  throw new Error("OUTPUT_CANNOT_REPLACE_INPUT_OR_PROFILE");
}
const profile = readVaultJSON(resolvedProfile);
const oldOutput = readJson(OUTPUT, { packages: [] });
if (!oldOutput || typeof oldOutput !== "object" ||
    Array.isArray(oldOutput) || !Array.isArray(oldOutput.packages)) {
  throw new Error("INVALID_EXISTING_OUTPUT: expected an object with packages array");
}
const existingPackages = oldOutput.packages;
const oldById = new Map();
for (const existing of existingPackages) {
  if (!existing || typeof existing !== "object" ||
      Array.isArray(existing) ||
      typeof existing.applicationId !== "string" ||
      !existing.applicationId.trim()) {
    throw new Error("INVALID_EXISTING_PACKAGE: applicationId required");
  }
  if (oldById.has(existing.applicationId)) {
    throw new Error("DUPLICATE_EXISTING_APPLICATION_ID");
  }
  oldById.set(existing.applicationId, existing);
}

const executionData = { queue: [] };
const fundingData = readJson(FUNDING_QUEUE);
let preparationAssessment = null;

if (assessedMode) {
  const selected = listFromQueue(fundingData);
  if (selected.length !== 1 ||
      !selected[0] ||
      typeof selected[0] !== "object" ||
      Array.isArray(selected[0]) ||
      typeof selected[0].id !== "string" ||
      !selected[0].id.trim() ||
      keyOf(selected[0]) !== selected[0].id) {
    throw new Error("ONE_UNAMBIGUOUS_CANDIDATE_REQUIRED");
  }

  const assessment = readJson(resolvedAssessment);
  if (!assessment || typeof assessment !== "object" ||
      Array.isArray(assessment)) {
    throw new Error("ASSESSMENT_OBJECT_REQUIRED");
  }

  if (!profile || typeof profile !== "object" || Array.isArray(profile)) {
    throw new Error("PROFILE_OBJECT_REQUIRED");
  }

  const { evaluate } = require("./tools/funding-assessment-gate");
  const decision = evaluate({
    candidate: selected[0],
    profile,
    assessment
  });

  if (!decision.preparationAllowed) {
    throw new Error("ASSESSED_PREPARATION_BLOCKED");
  }

  preparationAssessment = {
    implementation: "NIA_ASSESSED_PREPARATION_V1",
    assessmentId: assessment.id,
    candidateFingerprint: assessment.candidateFingerprint,
    profileFingerprint: assessment.profileFingerprint,
    assessedAt: assessment.assessedAt,
    expiresAt: assessment.expiresAt,
    evaluatedAt: new Date().toISOString(),
    decision,
    assessorAuthorizationVerified: false,
    evidenceReferencesResolved: false,
    applicationCompletenessVerified: false,
    executionAuthorized: false
  };
}
const merged = new Map();

for (const g of listFromQueue(fundingData)) {
const id = keyOf(g);
if (!id) continue;
const prev = merged.get(id) || {};
merged.set(id, { ...prev, ...g });
}

if (merged.size === 0) {
  throw new Error("NO_FUNDING_CANDIDATES: existing output left unchanged");
}

const seenApplicationIds = new Set();
for (const id of merged.keys()) {
  const applicationId = "APP-" + id.replace(/[^a-z0-9_-]/gi, "_");
  if (seenApplicationIds.has(applicationId)) {
    throw new Error("APPLICATION_ID_COLLISION: existing output left unchanged");
  }
  seenApplicationIds.add(applicationId);
}

const org = profile.organization || {};
const mission = profile.fundingMission || {};
const packages = [];

for (const [id, grant] of merged) {
const applicationId = "APP-" + id.replace(/[^a-z0-9_-]/gi, "_");
const old = oldById.get(applicationId) || {};
if (old.status === "SUBMITTED" ||
    old.submission?.verifiedSubmitted === true) {
  // Historical snapshots are data, not authorization to execute.
  packages.push(old);
  continue;
}
const oldSections = old.sections || {};
const title = grant.name || grant.title || grant.source || id;
const deadline = grant.deadline || null;
const evidence = [
"Verify the official program page, current deadline, award amount and application route",
"Confirm legal entity status, ownership and applicant eligibility",
"Verify current product stage, revenue, traction and pilot evidence",
"Prepare a justified project budget and milestones",
"Collect required registrations, certifications and supporting documents",
"Owner review and signature before any submission"
];

const sections = {
  companyProfile: {
    name: org.name || "House of Jazzu",
    owner: org.owner || "Jason LeSane",
    location: org.location || "Norfolk, Virginia",
    mission: mission.primaryObjective || ""
  },
  project: {
    flagship: "Money Munchkins: Quantum Odyssey",
    summary: "Children's financial-literacy educational game.",
    currentStage: "REQUIRES_OWNER_VERIFICATION",
    technicalInnovation: "",
    targetUsers: "Children ages 8–11; verify intended pilot and customer evidence."
  },
  innovationSummary: "",
  problemStatement: "",
  solution: "",
  commercializationPlan: "",
  milestones: [],
  useOfFunds: [],
  budget: {
    status: "REQUIRES_VERIFIED_COSTS",
    currency: "USD",
    items: []
  },
  eligibility: {
    status: "NOT_VERIFIED",
    checks: evidence.slice(0, 3)
  },
  requiredEvidence: evidence,
  reviewStatus: "PENDING_HUMAN_APPROVAL"
};

const mergedSections = { ...sections, ...oldSections };
mergedSections.project = { ...sections.project, ...(oldSections.project || {}) };
mergedSections.companyProfile = {
  ...sections.companyProfile,
  ...(typeof oldSections.companyProfile === "object" ? oldSections.companyProfile : {})
};
mergedSections.budget = { ...sections.budget, ...(oldSections.budget || {}) };
mergedSections.eligibility = {
  ...sections.eligibility,
  ...(oldSections.eligibility || {}),
  status: oldSections.eligibility?.status || "NOT_VERIFIED"
};
mergedSections.requiredEvidence = Array.isArray(oldSections.requiredEvidence)
  ? [...new Set([...evidence, ...oldSections.requiredEvidence])]
  : evidence;

packages.push({
  ...old,
  applicationId,
  grant: id,
  name: title,
  source: grant.source || grant.funder || grant.url || null,
  officialUrl: grant.officialUrl || grant.url || null,
  deadline,
  listedAmount: grant.amount || grant.awardAmount || null,
  status: old.status || "DRAFT_REQUIRES_OWNER_REVIEW",
  sections: mergedSections,
  submission: {
    verifiedSubmitted: false,
    evidence: null,
    ...(old.submission || {}),
    allowed: false
  },
  completionPlan: old.completionPlan || {
    version: 1,
    status: "INCOMPLETE_REQUIRES_EVIDENCE",
    evidenceChecklist: evidence.map((requirement, index) => ({
      id: "requirement_" + (index + 1),
      requirement,
      status: "MISSING_OR_UNVERIFIED",
      evidence: null
    })),
    ownerReviewRequired: true
  },
  created: old.created || new Date().toISOString(),
  updated: new Date().toISOString()
});

}

const rebuiltIds = new Set(packages.map(p => p.applicationId));
for (const existing of existingPackages) {
  if (!rebuiltIds.has(existing.applicationId)) {
    packages.push(existing);
  }
}

const output = {
system: "NIA GRANT APPLICATION BUILDER",
version: "2.0.0",
mode: "FUNDING_FIRST",
generatedAt: new Date().toISOString(),
safety: {
autoSubmit: false,
ownerApprovalRequired: true,
ownerSignatureRequired: true,
eligibilityMustBeVerified: true,
submissionRequiresPortalEvidence: true
},
inputSources: [
  FUNDING_QUEUE,
  resolvedProfile,
  ...(resolvedAssessment ? [resolvedAssessment] : [])
],
preparationAssessment,
inputMode: "EXPLICIT_SELECTION_ONLY",
legacyExecutionQueueIncluded: false,
packageCount: packages.length,
packages
};

const tmp = OUTPUT + ".tmp";
fs.writeFileSync(tmp, JSON.stringify(output, null, 2) + "\n");
JSON.parse(fs.readFileSync(tmp, "utf8"));
fs.renameSync(tmp, OUTPUT);
console.log(JSON.stringify({
ok: true,
output: OUTPUT,
packages: packages.length,
autoSubmit: false,
ownerReviewRequired: true,
submissionPerformed: false
}, null, 2));
}

if (require.main === module) {
  try {
    build({
      inputPath: process.argv[2],
      outputPath: process.argv[3]
    });
  } catch {
    console.error("BUILD_BLOCKED: validate explicit inputs and configuration");
    process.exitCode = 1;
  }
}
module.exports = { build };
