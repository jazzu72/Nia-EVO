"use strict";

const fs = require("fs");
const path = require("path");
const os = require("os");

const HOME = os.homedir();

const PROJECTS = {
  capitalOS: path.join(HOME, "nia-capital-os"),
  niaEvo: path.join(HOME, "NIA-EVO"),
  integration: path.join(HOME, "NIA-EVO-integration"),
  reconcile: path.join(HOME, "NIA-EVO-RECONCILE"),
  houseOfJazzu: path.join(HOME, "HOUSE-OF-JAZZU-CANONICAL")
};

const SKIP = new Set([
  ".git", "node_modules", ".next", "dist", "build",
  "coverage", ".cache", "vendor"
]);

function exists(file) {
  try {
    return fs.existsSync(file);
  } catch (_) {
    return false;
  }
}

function safeFiles(root, maxDepth = 3, depth = 0) {
  if (!exists(root) || depth > maxDepth) return [];

  let entries;
  try {
    entries = fs.readdirSync(root, { withFileTypes: true });
  } catch (_) {
    return [];
  }

  const found = [];

  for (const entry of entries) {
    if (SKIP.has(entry.name) || entry.name.startsWith(".")) continue;

    // Never inspect secret, environment, or encrypted files.
    if (/\.(enc|pem|key|p12|pfx)$/i.test(entry.name)) continue;
    if (/^(?:\.env|.*secret.*|.*credential.*)$/i.test(entry.name)) continue;

    const full = path.join(root, entry.name);

    if (entry.isDirectory()) {
      found.push(...safeFiles(full, maxDepth, depth + 1));
    } else if (entry.isFile()) {
      found.push(full);
    }
  }

  return found;
}

function evidenceFor(projectKey, relativePaths) {
  const root = PROJECTS[projectKey];
  const matches = [];

  for (const relative of relativePaths) {
    const full = path.join(root, relative);
    if (exists(full)) {
      matches.push(path.relative(HOME, full));
    }
  }

  return {
    status: matches.length ? "EVIDENCE_FOUND" : "EVIDENCE_NOT_FOUND",
    files: matches
  };
}

function projectStatus(projectKey) {
  const root = PROJECTS[projectKey];

  return {
    directoryPresent: exists(root),
    evidenceFileCount: exists(root) ? safeFiles(root).length : 0
  };
}

function assessDimension(id, title, checks, priority, rationale) {
  const evidence = checks.map(check => ({
    label: check.label,
    ...evidenceFor(check.project, check.paths)
  }));

  const found = evidence.filter(item => item.status === "EVIDENCE_FOUND").length;
  const total = evidence.length;

  return {
    id,
    title,
    status: found === total && total > 0
      ? "EVIDENCE_PRESENT"
      : found > 0
        ? "PARTIAL_EVIDENCE"
        : "NOT_VERIFIED",
    evidenceFound: found,
    evidenceExpected: total,
    score: total ? Math.round((found / total) * 100) : 0,
    priority,
    rationale,
    evidence
  };
}

function runAssessment() {
  const projects = Object.fromEntries(
    Object.entries(PROJECTS).map(([key]) => [key, projectStatus(key)])
  );

  const dimensions = [
    assessDimension(
      "company_foundation",
      "House of Jazzu enterprise foundation",
      [
        { project: "houseOfJazzu", label: "Company package", paths: ["package.json"] },
        { project: "houseOfJazzu", label: "Production manifest", paths: ["nia-production-manifest.txt"] },
        { project: "capitalOS", label: "Executive directive", paths: ["nia_executive_directive.json", "load-executive-directive.js"] }
      ],
      "CRITICAL",
      "Confirm the canonical company structure, operating authority, product ownership, and source of truth."
    ),
    assessDimension(
      "nia_platform",
      "Nia executive platform",
      [
        { project: "capitalOS", label: "Executive API", paths: ["command-center/executive-api.js"] },
        { project: "capitalOS", label: "Production server", paths: ["server-watson.js", "start.js"] },
        { project: "niaEvo", label: "Nia production manifest", paths: ["nia-production-manifest.txt"] },
        { project: "niaEvo", label: "Self-assessment component", paths: ["self-assessment-loop.js"] }
      ],
      "CRITICAL",
      "Validate one authoritative Nia runtime, owner-only authority, monitoring, auditability, and safe failure behavior."
    ),
    assessDimension(
      "quantum_studio",
      "Quantum Studio",
      [
        { project: "niaEvo", label: "Quantum Studio application", paths: ["quantum-studio/package.json", "quantum-studio/adapters/web/app/package.json"] },
        { project: "niaEvo", label: "Quantum Studio source", paths: ["quantum-studio/adapters/web/app"] }
      ],
      "HIGH",
      "Establish a reproducible build, working product demonstration, release criteria, and ownership of reusable IP."
    ),
    assessDimension(
      "money_munchkins",
      "Money Munchkins",
      [
        { project: "niaEvo", label: "Money Munchkins application", paths: ["quantum-studio/adapters/web/app"] },
        { project: "niaEvo", label: "Mission content", paths: ["quantum-studio/adapters/web/app/mission-001.html", "quantum-studio/adapters/web/app/scenes/spark-city.js"] }
      ],
      "HIGH",
      "Verify child safety, parent controls, learning outcomes, mission functionality, and a testable product release."
    ),
    assessDimension(
      "museforge",
      "MuseForge OS",
      [
        { project: "niaEvo", label: "MuseForge project directory", paths: ["museforge", "MuseForge", "products/museforge"] },
        { project: "houseOfJazzu", label: "MuseForge project directory", paths: ["museforge", "MuseForge", "products/museforge"] }
      ],
      "MEDIUM",
      "Confirm whether MuseForge is implemented, in progress, or still a product specification. Do not count a concept as a shipped product."
    ),
    assessDimension(
      "polish",
      "Polish product",
      [
        { project: "houseOfJazzu", label: "Polish project directory", paths: ["polish", "Polish", "products/polish"] },
        { project: "niaEvo", label: "Polish project directory", paths: ["polish", "Polish", "products/polish"] }
      ],
      "MEDIUM",
      "Identify the canonical product repository, current functionality, audience, and commercialization readiness."
    ),
    assessDimension(
      "funding_readiness",
      "Funding and grant readiness",
      [
        { project: "reconcile", label: "Funding assessment gate", paths: ["tools/funding-assessment-gate.js"] },
        { project: "reconcile", label: "Funding gate tests", paths: ["tests/funding-assessment-gate.test.js"] },
        { project: "reconcile", label: "Funding intake boundary tests", paths: ["tests/funding-intake-assessment-boundary.test.cjs"] }
      ],
      "HIGH",
      "Validate eligibility, source authority, opportunity identity, deadlines, application routes, and evidence before any submission."
    ),
    assessDimension(
      "commercialization",
      "Revenue and commercialization",
      [
        { project: "capitalOS", label: "Revenue dashboard API", paths: ["command-center/revenue-dashboard-api.js"] },
        { project: "capitalOS", label: "CRM package", paths: ["crm/package.json"] },
        { project: "houseOfJazzu", label: "Commercial application", paths: ["package.json"] }
      ],
      "CRITICAL",
      "Separate actual collected revenue from pipeline, projections, grant targets, and unverified opportunities."
    ),
    assessDimension(
      "governance_security",
      "Security, records, and governance",
      [
        { project: "reconcile", label: "Funding gate", paths: ["tools/funding-assessment-gate.js"] },
        { project: "capitalOS", label: "Executive command queue", paths: ["data/executive-command-queue.json"] },
        { project: "capitalOS", label: "Executive runtime", paths: ["runtime"] }
      ],
      "CRITICAL",
      "Preserve owner authorization, protect sensitive records, maintain audit trails, and prevent unauthorized external actions."
    ),
    assessDimension(
      "deployment_operations",
      "Deployment and operational reliability",
      [
        { project: "capitalOS", label: "Start script", paths: ["start.js"] },
        { project: "capitalOS", label: "Production health check", paths: ["nia-production-check.js"] },
        { project: "niaEvo", label: "Production manifest", paths: ["nia-production-manifest.txt"] },
        { project: "integration", label: "Integration package", paths: ["package.json"] }
      ],
      "HIGH",
      "Confirm which service is authoritative, which deployment is live, and whether backups, health checks, and rollback are reliable."
    )
  ];

  const average = dimensions.length
    ? Math.round(dimensions.reduce((sum, item) => sum + item.score, 0) / dimensions.length)
    : 0;

  const priorities = dimensions
    .filter(item => item.status !== "EVIDENCE_PRESENT")
    .sort((a, b) => {
      const rank = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3 };
      return rank[a.priority] - rank[b.priority] || a.score - b.score;
    })
    .slice(0, 5)
    .map((item, index) => ({
      rank: index + 1,
      dimension: item.title,
      priority: item.priority,
      currentEvidence: item.status,
      action: item.rationale
    }));

  const roadmap = {
    days_1_to_30: [
      "Establish the canonical repository and production runtime for each active product.",
      "Verify Nia's owner-only authority, access controls, audit trail, and safe operating boundaries.",
      "Create a verified baseline for product status, working demonstrations, defects, and operational risks.",
      "Separate actual revenue, pipeline, grant applications, awards, and projections in executive reporting."
    ],
    days_31_to_60: [
      "Resolve the highest-priority product reliability and security gaps found in the baseline.",
      "Prepare one measurable release milestone for each product confirmed to be active.",
      "Build a documented commercialization plan with pricing, target customers, and measurable validation.",
      "Complete evidence-backed grant and partnership readiness reviews."
    ],
    days_61_to_90: [
      "Demonstrate product milestones with reproducible tests and documented results.",
      "Validate customer demand, pilot opportunities, and revenue conversion using actual evidence.",
      "Review funding, IP ownership, governance, and operating costs with supporting records.",
      "Issue the next 90-day executive plan based on measured progress rather than assumptions."
    ]
  };

  return {
    ok: true,
    assessment: "HOUSE_OF_JAZZU_90_DAY_EXECUTIVE_ASSESSMENT",
    version: "1.0.0",
    generatedAt: new Date().toISOString(),
    mode: "READ_ONLY",
    scope: "LOCAL_PROJECT_EVIDENCE",
    executionAllowed: false,
    autonomousExecution: false,
    ownerApprovalRequired: true,
    limitations: [
      "File presence is evidence of an artifact, not proof that a feature works or is deployed.",
      "No financial accounts, live customer records, or external services were queried.",
      "No secrets, environment files, private keys, or encrypted funding records were read.",
      "Unknown or missing evidence is not treated as proof that a project does not exist."
    ],
    overallEvidenceScore: average,
    projects,
    dimensions,
    topPriorities: priorities,
    roadmap
  };
}

module.exports = { runAssessment };
