'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { evaluate, evaluateQueue } = require('../funding-engine/funding-evidence-quality-gate');

const evidence = {
  eligibilityEvidence: "x".repeat(40),
  deadlineEvidence: "x".repeat(30),
  fundingAmountEvidence: "x".repeat(20)
};

test("malformed HTTPS URL cannot pass URL check", () => {
  const result = evaluate({ ...evidence, officialUrl: "https://" });
  assert.equal(result.checks.officialUrl, false);
  assert.notEqual(result.status, "VERIFIED");
});

test("complete text fields require review, not verification", () => {
  const result = evaluate({
    ...evidence, officialUrl: "https://example.org/program"
  });
  assert.equal(result.status, "EVIDENCE_FOUND_REQUIRES_REVIEW");
  assert.equal(result.assessmentRequired, true);
  assert.equal(result.applicantEligibilityVerified, false);
  assert.equal(result.opportunityVerified, false);
  assert.equal(result.submissionAllowed, false);
});

test("queue counts evidence without claiming verified opportunities", () => {
  const result = evaluateQueue([{
    ...evidence, officialUrl: "https://example.org/program"
  }]);
  assert.equal(result.verifiedCount, 0);
  assert.equal(result.evidenceFoundCount, 1);
});

test("URL credentials are rejected", () => {
  const result = evaluate({
    ...evidence, officialUrl: "https://user:password@example.org/program"
  });
  assert.equal(result.checks.officialUrl, false);
});


function assertGateSafety(value) {
  for (const field of [
    "submissionAllowed",
    "signingAllowed",
    "financialExecutionAllowed",
    "moneyMovementAllowed",
    "automaticApprovalAllowed"
  ]) {
    assert.equal(value[field], false, field);
  }
  assert.equal(value.ownerApprovalRequired, true);
  assert.equal(value.ownerSignatureRequired, true);
}

test("queue preserves research without accepting quality or permission overrides", () => {
  const research = {
    id: "SYNTHETIC-ID",
    candidateId: "SYNTHETIC-CANDIDATE",
    discoveryUrl: "https://example.org/discovery",
    httpStatus: 200,
    contentType: "text/html",
    opportunityId: "123456",
    opportunityNumber: "SYNTHETIC-123",
    opportunityIdentifiers: ["123456", "SYNTHETIC-123"],
    solicitationIdentifiers: ["NOFO-SYNTHETIC"],
    opportunityIdentityType: "OFFICIAL_SOLICITATION",
    ...evidence,
    applicationEvidence: "Synthetic application instructions",
    applicationPath: "https://example.org/apply",
    officialSourceEvidence: "https://example.org/program",
    verificationStatus: "VERIFIED",
    error: null
  };

  const report = evaluateQueue([{
    ...research,
    name: "Synthetic research",
    officialUrl: "https://example.org/program",
    quality: { status: "VERIFIED", submissionAllowed: true },
    submissionAllowed: true,
    automaticApprovalAllowed: true,
    ownerApprovalRequired: false,
    unapprovedField: "MUST_NOT_COPY"
  }]);

  const row = report.results[0];
  for (const [key, value] of Object.entries(research)) {
    assert.deepEqual(row[key], value, key);
  }

  assert.equal(row.quality.status, "EVIDENCE_FOUND_REQUIRES_REVIEW");
  assert.equal(row.quality.assessmentRequired, true);
  assert.equal(row.quality.applicantEligibilityVerified, false);
  assert.equal(row.quality.opportunityVerified, false);
  assert.equal(row.quality.ownerReviewOnly, true);
  assertGateSafety(row.quality);
  assertGateSafety(report.safety);

  for (const key of [
    "submissionAllowed",
    "automaticApprovalAllowed",
    "ownerApprovalRequired",
    "unapprovedField"
  ]) {
    assert.equal(Object.hasOwn(row, key), false, key);
  }

  assert.equal(report.verifiedCount, 0);
  assert.equal(report.researchPolicy, "NIA_QUALITY_RESEARCH_FIELDS_V1");
});

test("mixed queue counts partition candidates without verified claims", () => {
  const report = evaluateQueue([
    { ...evidence, officialUrl: "https://example.org/program" },
    {
      officialUrl: "https://example.org/partial",
      eligibilityEvidence: "x".repeat(40)
    },
    {}
  ]);

  assert.equal(report.candidateCount, 3);
  assert.equal(report.evidenceFoundCount, 1);
  assert.equal(report.needsReviewCount, 1);
  assert.equal(report.rejectedCount, 1);
  assert.equal(report.verifiedCount, 0);
  assert.equal(
    report.evidenceFoundCount + report.needsReviewCount + report.rejectedCount,
    report.candidateCount
  );

  assertGateSafety(report.safety);
  for (const row of report.results) {
    assertGateSafety(row.quality);
    assert.equal(row.quality.assessmentRequired, true);
  }
});

test("malformed candidates remain rejected and non-array queues remain empty", () => {
  for (const value of [undefined, null, [], "invalid", 42]) {
    const result = evaluate(value);
    assert.equal(result.status, "REJECTED");
    assert.equal(result.passedChecks, 0);
    assertGateSafety(result);
  }

  const report = evaluateQueue([null, [], "invalid", 42]);
  assert.equal(report.candidateCount, 4);
  assert.equal(report.rejectedCount, 4);
  assert.equal(report.verifiedCount, 0);

  for (const value of [undefined, null, {}, "invalid"]) {
    const empty = evaluateQueue(value);
    assert.equal(empty.candidateCount, 0);
    assert.equal(empty.results.length, 0);
    assert.equal(empty.verifiedCount, 0);
    assertGateSafety(empty.safety);
  }
});
