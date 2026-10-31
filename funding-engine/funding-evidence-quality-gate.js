function normalize(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

function validHttpsUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" &&
      Boolean(url.hostname) && !url.username && !url.password;
  } catch {
    return false;
  }
}

function evaluate(item = {}) {
  if (!item || typeof item !== "object" || Array.isArray(item)) {
    item = {};
  }
  const eligibility = normalize(item.eligibilityEvidence);
  const deadline = normalize(item.deadlineEvidence);
  const amount = normalize(item.fundingAmountEvidence);
  const url = normalize(item.officialUrl);

  const checks = {
    officialUrl: validHttpsUrl(url),
    eligibilityEvidence: eligibility.length >= 30,
    deadlineEvidence: deadline.length >= 20,
    fundingAmountEvidence: amount.length >= 10
  };

  const passed = Object.values(checks).filter(Boolean).length;

  let status = "REJECTED";

  if (passed === 4) {
    status = "EVIDENCE_FOUND_REQUIRES_REVIEW";
  } else if (passed >= 2) {
    status = "NEEDS_REVIEW";
  }

  return {
    status,
    checks,
    passedChecks: passed,
    totalChecks: 4,
    assessmentRequired: true,
    applicantEligibilityVerified: false,
    opportunityVerified: false,
    ownerReviewOnly: true,
    submissionAllowed: false,
    signingAllowed: false,
    financialExecutionAllowed: false,
    moneyMovementAllowed: false,
    automaticApprovalAllowed: false,
    ownerApprovalRequired: true,
    ownerSignatureRequired: true
  };
}


function evaluateQueue(items) {
  const researchPolicy = "NIA_QUALITY_RESEARCH_FIELDS_V1";

  const researchFields = [
    "id", "candidateId", "discoveryUrl", "httpStatus", "contentType",
    "opportunityId", "opportunityNumber", "opportunityIdentifiers",
    "solicitationIdentifiers", "opportunityIdentityType",
    "eligibilityEvidence", "deadlineEvidence", "fundingAmountEvidence",
    "applicationEvidence", "applicationPath", "officialSourceEvidence",
    "verificationStatus", "error"
  ];

  const results = (Array.isArray(items) ? items : []).map(value => {
    const item = value && typeof value === "object" &&
      !Array.isArray(value) ? value : {};

    const research = {};
    for (const key of researchFields) {
      if (Object.prototype.hasOwnProperty.call(item, key)) {
        research[key] = item[key];
      }
    }

    return {
      ...research,
      name: item.name || null,
      officialUrl: item.officialUrl || null,
      quality: evaluate(item)
    };
  });

  return {
    organization: "House of Jazzu",
    researchPolicy,
    candidateCount: results.length,
    verifiedCount: 0,
    evidenceFoundCount: results.filter(
      item => item.quality.status === "EVIDENCE_FOUND_REQUIRES_REVIEW"
    ).length,
    needsReviewCount: results.filter(
      item => item.quality.status === "NEEDS_REVIEW"
    ).length,
    rejectedCount: results.filter(
      item => item.quality.status === "REJECTED"
    ).length,
    results,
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
  evaluate,
  evaluateQueue
};
