"use strict";

const fs = require("fs");
const path = require("path");
const http = require("http");
const { execFileSync } = require("child_process");

const HOME = process.env.HOME;
const ROOTS = {
  capitalOS: path.join(HOME, "nia-capital-os"),
  niaEvo: path.join(HOME, "NIA-EVO"),
  integration: path.join(HOME, "NIA-EVO-integration"),
  reconcile: path.join(HOME, "NIA-EVO-RECONCILE"),
  houseOfJazzu: path.join(HOME, "HOUSE-OF-JAZZU-CANONICAL")
};

function readJson(file) {
  try {
    if (!fs.existsSync(file)) return { state: "MISSING" };
    return { state: "READABLE", data: JSON.parse(fs.readFileSync(file, "utf8")) };
  } catch (error) {
    return { state: "ERROR", error: error.message };
  }
}

function gitEvidence(root) {
  if (!fs.existsSync(path.join(root, ".git"))) {
    return { state: "NOT_A_GIT_REPOSITORY" };
  }

  function git(args) {
    try {
      return execFileSync("git", ["-C", root, ...args], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
        timeout: 3000
      }).trim();
    } catch {
      return null;
    }
  }

  return {
    state: "INSPECTED",
    branch: git(["branch", "--show-current"]),
    commit: git(["rev-parse", "HEAD"]),
    workingTree: git(["status", "--porcelain"]) === null
      ? "UNKNOWN"
      : git(["status", "--porcelain"]) ? "DIRTY" : "CLEAN"
  };
}

function countBy(items, selector) {
  const counts = {};
  for (const item of items) {
    const key = selector(item) || "UNSPECIFIED";
    counts[key] = (counts[key] || 0) + 1;
  }
  return counts;
}

function healthProbe() {
  return new Promise(resolve => {
    const request = http.get(
      { hostname: "127.0.0.1", port: 3000, path: "/api/executive/health", timeout: 2500 },
      response => {
        response.resume();
        resolve({
          state: response.statusCode === 200 ? "RESPONDING" : "UNEXPECTED_STATUS",
          httpStatus: response.statusCode,
          endpoint: "127.0.0.1:3000/api/executive/health"
        });
      }
    );

    request.on("timeout", () => {
      request.destroy();
      resolve({ state: "TIMEOUT", endpoint: "127.0.0.1:3000/api/executive/health" });
    });

    request.on("error", error => resolve({
      state: "UNAVAILABLE",
      error: error.code || error.message,
      endpoint: "127.0.0.1:3000/api/executive/health"
    }));
  });
}

function enterpriseIntegrity() {
  const root = ROOTS.houseOfJazzu;
  const governance = readJson(path.join(root, "security/governance-rules.json"));
  const manifestPath = path.join(root, "nia-production-manifest.txt");
  const manifest = fs.existsSync(manifestPath)
    ? fs.readFileSync(manifestPath, "utf8")
    : null;

  const policies = governance.data || {};
  const requiredPolicies = [
    "financial_transactions",
    "contract_signing",
    "grant_submission"
  ];

  const policyReview = requiredPolicies.map(name => ({
    policy: name,
    value: policies[name] || "UNKNOWN",
    expected: "approval_required",
    status: policies[name] === "approval_required" ? "PASS" : "REVIEW_REQUIRED"
  }));

  return {
    status: governance.state === "READABLE" &&
      policyReview.every(item => item.status === "PASS")
      ? "POLICY_EVIDENCE_PRESENT"
      : "REVIEW_REQUIRED",
    repository: gitEvidence(root),
    governancePolicy: {
      state: governance.state,
      controls: policyReview,
      otherPolicies: {
        marketing_messages: policies.marketing_messages || "UNKNOWN",
        internal_reports: policies.internal_reports || "UNKNOWN"
      }
    },
    productionManifest: {
      state: manifest ? "PRESENT" : "MISSING",
      claims: manifest ? manifest.split(/\r?\n/).filter(Boolean) : [],
      interpretation: "Manifest declarations are claims, not independent verification."
    },
    legalEntityAndOwnership: {
      status: "NOT_VERIFIED",
      reason: "Repository artifacts do not independently establish legal formation or ownership."
    },
    canonicalAuthority: {
      status: "OWNER_CONFIRMATION_REQUIRED",
      reason: "Repository name, branch, and manifest do not independently establish the authoritative source of truth."
    }
  };
}

async function infrastructureIntegrity() {
  const health = await healthProbe();
  const manifestPath = path.join(
    HOME,
    "NIA-RECOVERY/grant-data-before-repair-20261029T191145Z-c63698b7/manifest.json"
  );
  const backup = readJson(manifestPath);
  const backupFiles = backup.data && Array.isArray(backup.data.files)
    ? backup.data.files
    : [];

  return {
    status: health.state === "RESPONDING"
      ? "PRIMARY_HEALTH_ENDPOINT_RESPONDING"
      : "SERVICE_HEALTH_UNCONFIRMED",
    primaryService: health,
    productionManifest: {
      declaredPid: 12339,
      interpretation: "The manifest PID is historical evidence, not proof of the current process."
    },
    backupEvidence: {
      state: backup.state,
      inventoriedFileCount: backupFiles.length,
      sourcesUnchangedAtVerification:
        backup.data?.sourcesUnchangedAtVerification === true,
      restoreTest: "NOT_PERFORMED",
      integrityInterpretation: "Backup presence is not proof of successful restoration."
    },
    unverifiedAreas: [
      "Other service availability",
      "External API dependencies",
      "Backup restoration",
      "Disaster recovery",
      "Independent security testing"
    ]
  };
}

function capitalReadiness() {
  const root = path.join(ROOTS.reconcile, "data/funding");
  const registry = readJson(path.join(root, "opportunity-registry.json"));
  const official = readJson(path.join(root, "official-capital-opportunities.json"));
  const reviews = readJson(path.join(root, "official-evidence-review.json"));
  const queue = readJson(path.join(root, "verification-queue.json"));
  const intake = readJson(path.join(root, "verified-opportunity-intake.json"));

  const registryItems = registry.data?.opportunities || [];
  const officialItems = official.data?.opportunities || [];
  const reviewItems = reviews.data?.review || [];
  const queueItems = queue.data?.opportunities || [];
  const intakeItems = intake.data?.results || [];

  const reviewStatuses = countBy(reviewItems, item =>
    item.determination?.status || item.status
  );

  const verifiedIntake = intakeItems.filter(item =>
    item.verification?.verified === true &&
    item.verification?.sourceVerified === true &&
    item.verification?.eligibilityVerified === true &&
    item.verification?.deadlineVerified === true &&
    item.verification?.amountVerified === true
  );

  const registryCounts = countBy(registryItems, item =>
    item.verificationStatus || item.status
  );

  const officialSummary = officialItems.map(item => ({
    id: item.id || "UNIDENTIFIED",
    name: item.name || "Unnamed opportunity",
    localStatus: item.status || "UNKNOWN",
    fit: item.fit || "UNKNOWN",
    applicationReady: item.applicationReady === true,
    submissionReady: item.submissionReady === true,
    interpretation: "Local record only; official eligibility and deadline require evidence review."
  }));

  return {
    status: verifiedIntake.length > 0
      ? "VERIFICATION_RECORDS_REQUIRE_AUDIT"
      : "NO_FULLY_VERIFIED_OPPORTUNITIES_ESTABLISHED",
    sourceFiles: {
      registry: registry.state,
      officialOpportunities: official.state,
      evidenceReviews: reviews.state,
      verificationQueue: queue.state,
      verifiedIntake: intake.state
    },
    registry: {
      total: registryItems.length,
      counts: registryCounts
    },
    officialOpportunityRecords: officialSummary,
    officialEvidenceReview: {
      total: reviewItems.length,
      determinations: reviewStatuses,
      fullyVerifiedIntakeCount: verifiedIntake.length
    },
    verificationQueue: {
      total: queueItems.length,
      statuses: countBy(queueItems, item =>
        item.verificationStatus || item.status
      )
    },
    ownerControls: {
      submissionAllowed: false,
      signingAllowed: false,
      financialExecutionAllowed: false,
      moneyMovementAllowed: false,
      ownerApprovalRequired: true
    },
    criticalRules: [
      "A local OPEN status is not proof of current availability or eligibility.",
      "A discovered opportunity is not a verified opportunity.",
      "An application package is not proof of submission.",
      "An award is not recognized without official award evidence.",
      "Unknown eligibility or deadline remains UNVERIFIED."
    ]
  };
}

async function runAssessmentV2() {
  const [infrastructure] = await Promise.all([infrastructureIntegrity()]);

  const enterprise = enterpriseIntegrity();
  const capital = capitalReadiness();

  return {
    ok: true,
    assessment: "HOUSE_OF_JAZZU_90_DAY_EXECUTIVE_ASSESSMENT",
    version: "2.0.0",
    generatedAt: new Date().toISOString(),
    mode: "READ_ONLY_DIAGNOSTIC",
    priorityDomains: [
      "ENTERPRISE_INTEGRITY",
      "INFRASTRUCTURE",
      "CAPITAL_READINESS"
    ],
    executionAllowed: false,
    autonomousExecution: false,
    externalSubmissionsAllowed: false,
    financialExecutionAllowed: false,
    destructiveActionsAllowed: false,
    ownerApprovalRequired: true,
    enterpriseIntegrity: enterprise,
    infrastructureIntegrity: infrastructure,
    capitalReadiness: capital,
    limitations: [
      "No encrypted funding records, secrets, or private keys were read.",
      "No financial accounts or external grant portals were queried.",
      "No application was submitted and no financial action was performed.",
      "A passing local health endpoint does not establish full production readiness.",
      "Unknown evidence is not treated as proof of completion or failure."
    ]
  };
}

module.exports = { runAssessmentV2 };
