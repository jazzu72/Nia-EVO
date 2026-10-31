const discovery = require("./funding-discovery-engine");
const deduplicator = require("./funding-deduplicator");
const opportunityRegistry = require("./funding-opportunity-registry");
const collector = require("./funding-source-collector");
const gate = require("./funding-evidence-quality-gate");

async function run(candidates) {
  // NIA_FUNDING_RESEARCH_CONTINUITY_V1
  if (!Array.isArray(candidates)) {
    throw Error("FUNDING_CANDIDATE_ARRAY_REQUIRED");
  }

  const normalized = candidates.map(candidate => {
    if (!candidate || typeof candidate !== "object" ||
        Array.isArray(candidate)) {
      throw Error("FUNDING_CANDIDATE_OBJECT_REQUIRED");
    }

    const url = candidate.url ||
      candidate.officialUrl ||
      candidate.source?.officialUrl ||
      candidate.source?.url;

    if (typeof url !== "string" || !url.trim()) {
      throw Error("FUNDING_SOURCE_URL_REQUIRED");
    }

    const parsed = new URL(url);
    if (parsed.protocol !== "https:" ||
        parsed.username || parsed.password) {
      throw Error("HTTPS_SOURCE_WITHOUT_CREDENTIALS_REQUIRED");
    }

    return {
      ...candidate,
      name: candidate.name || candidate.title || null,
      url: parsed.href,
      officialUrl: parsed.href
    };
  });

  const deduplication = deduplicator.deduplicate(normalized);
  const uniqueCandidates = deduplication.unique;

  const discoveryResult = await discovery.discover();
  const collected = await collector.collect(uniqueCandidates);
  const quality = gate.evaluateQueue(collected.results || []);

  const ownerReviewQueue = quality.results.map(item => {
    let reviewPriority = "REJECTED";

    if (item.quality.status === "EVIDENCE_FOUND_REQUIRES_REVIEW") {
      reviewPriority = "HIGH";
    } else if (item.quality.status === "NEEDS_REVIEW") {
      reviewPriority = "LOW";
    }

    return {
      name: item.name,
      officialUrl: item.officialUrl,
      verificationStatus: item.quality.status,
      passedChecks: item.quality.passedChecks,
      discoveryEvidence: {
        collectedAt: new Date().toISOString(),
        candidateId: item.candidateId || null,
        sourceUrl: item.discoveryUrl || item.officialUrl || null,
        httpStatus: item.httpStatus ?? null,
        contentType: item.contentType || null,
        opportunityId: item.opportunityId || null,
        opportunityNumber: item.opportunityNumber || null,
        solicitationIdentifiers: item.solicitationIdentifiers || [],
        eligibilityEvidence: item.eligibilityEvidence || null,
        deadlineEvidence: item.deadlineEvidence || null,
        fundingAmountEvidence: item.fundingAmountEvidence || null,
        applicationEvidence: item.applicationEvidence || null,
        applicationPath: item.applicationPath || null,
        collectorStatus: item.verificationStatus || null,
        sourceError: item.error || null,
        assessed: false,
        researchAssignedTo: "NIA"
      },
      reviewPriority,
      ownerReviewOnly: true,
      submissionAllowed: false,
      signingAllowed: false,
      financialExecutionAllowed: false,
      moneyMovementAllowed: false,
      automaticApprovalAllowed: false,
      ownerApprovalRequired: true,
      ownerSignatureRequired: true
    };
  });

  const registryResult =
    opportunityRegistry.upsertQueue(ownerReviewQueue);

  return {
    registryOpportunityCount: registryResult.opportunities.length,
    deduplication: {
      inputCount: deduplication.inputCount,
      uniqueCount: deduplication.uniqueCount,
      duplicateCount: deduplication.duplicateCount
    },
    ok: true,
    organization: discoveryResult.organization,
    mode: discoveryResult.mode,
    generatedAt: new Date().toISOString(),
    searchTermCount: discoveryResult.searchPlan.length,
    candidateCount: ownerReviewQueue.length,
    evidenceFoundCount: quality.evidenceFoundCount,
    needsReviewCount: quality.needsReviewCount,
    rejectedCount: quality.rejectedCount,
    ownerReviewQueue,
    qualityGate: {
      verifiedCount: quality.verifiedCount,
      evidenceFoundCount: quality.evidenceFoundCount,
      needsReviewCount: quality.needsReviewCount,
      rejectedCount: quality.rejectedCount
    },
    safety: {
      submissionAllowed: false,
      signingAllowed: false,
      financialExecutionAllowed: false,
      moneyMovementAllowed: false,
      automaticApprovalAllowed: false,
      ownerApprovalRequired: true,
      ownerSignatureRequired: true
    }
  };
}

module.exports = {
  run
};
