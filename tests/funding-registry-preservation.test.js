'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nia-registry-test-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const moduleDir = path.join(dir, "funding-engine");
  const dataDir = path.join(dir, "data", "funding");
  fs.mkdirSync(moduleDir);
  fs.mkdirSync(dataDir, { recursive: true });
  const source = process.env.NIA_REGISTRY_SOURCE ||
    path.resolve(__dirname, "../funding-engine/funding-opportunity-registry.js");
  const target = path.join(moduleDir, "registry.js");
  fs.copyFileSync(source, target);
  const registry = require(target);
  const registryPath = path.join(dataDir, "opportunity-registry.json");
  const item = { name: "Synthetic opportunity", officialUrl: "https://example.org/program" };
  function seed(status) {
    fs.writeFileSync(registryPath, JSON.stringify({
      organization: "House of Jazzu",
      opportunities: [{
        ...item,
        id: registry.opportunityId(item),
        verificationStatus: status,
        assessmentHistory: ["SYNTHETIC-HISTORY"]
      }]
    }));
  }
  return { registry, registryPath, item, seed };
}

test("discovery update cannot erase rejection", t => {
  const f = fixture(t);
  f.seed("REJECTED");
  const result = f.registry.upsertQueue([{ ...f.item, verificationStatus: "VERIFIED" }]);
  assert.equal(result.opportunities[0].verificationStatus, "REJECTED");
  assert.deepEqual(result.opportunities[0].assessmentHistory, ["SYNTHETIC-HISTORY"]);
});

test("discovery update cannot replace an existing assessment status", t => {
  const f = fixture(t);
  f.seed("ASSESSED_OWNER_REVIEW_REQUIRED");
  const result = f.registry.upsertQueue([{ ...f.item, verificationStatus: "UNKNOWN" }]);
  assert.equal(result.opportunities[0].verificationStatus, "ASSESSED_OWNER_REVIEW_REQUIRED");
});

test("new discovery cannot self-declare VERIFIED", t => {
  const f = fixture(t);
  const result = f.registry.upsertQueue([{ ...f.item, verificationStatus: "VERIFIED" }]);
  assert.equal(result.opportunities[0].verificationStatus, "NEEDS_REVIEW");
  assert.equal(result.opportunities[0].submissionAllowed, false);
});

test("new evidence-found status remains a review status", t => {
  const f = fixture(t);
  const result = f.registry.upsertQueue([{
    ...f.item, verificationStatus: "EVIDENCE_FOUND_REQUIRES_REVIEW"
  }]);
  assert.equal(result.opportunities[0].verificationStatus, "EVIDENCE_FOUND_REQUIRES_REVIEW");
});


test("discovery preserves owner and assessment fields while enforcing safety locks", t => {
  const f = fixture(t);
  const assessment = {
    status: "ASSESSED_OWNER_REVIEW_REQUIRED",
    rationale: "Synthetic assessment to preserve"
  };
  const ownerAnswers = {
    projectDescription: "Synthetic owner-authored description"
  };

  fs.writeFileSync(f.registryPath, JSON.stringify({
    organization: "House of Jazzu",
    opportunities: [{
      ...f.item,
      id: f.registry.opportunityId(f.item),
      verificationStatus: "ASSESSED_OWNER_REVIEW_REQUIRED",
      assessment,
      ownerAnswers,
      assessmentHistory: ["SYNTHETIC-EXISTING-HISTORY"]
    }]
  }));

  f.registry.upsertQueue([{
    ...f.item,
    verificationStatus: "VERIFIED",
    assessment: { rationale: "Incoming replacement" },
    ownerAnswers: { projectDescription: "Incoming replacement" },
    assessmentHistory: [],
    discoveryEvidence: {
      eligibilityEvidence: "Synthetic new research excerpt",
      assessed: false
    },
    ownerReviewOnly: false,
    submissionAllowed: true,
    signingAllowed: true,
    financialExecutionAllowed: true,
    moneyMovementAllowed: true,
    automaticApprovalAllowed: true,
    ownerApprovalRequired: false,
    ownerSignatureRequired: false
  }]);

  const saved = JSON.parse(fs.readFileSync(f.registryPath, "utf8"));
  assert.equal(saved.opportunities.length, 1);
  const record = saved.opportunities[0];

  assert.equal(record.verificationStatus, "ASSESSED_OWNER_REVIEW_REQUIRED");
  assert.deepEqual(record.assessment, assessment);
  assert.deepEqual(record.ownerAnswers, ownerAnswers);
  assert.deepEqual(record.assessmentHistory, ["SYNTHETIC-EXISTING-HISTORY"]);
  assert.equal(
    record.discoveryEvidence.eligibilityEvidence,
    "Synthetic new research excerpt"
  );

  for (const field of [
    "submissionAllowed",
    "signingAllowed",
    "financialExecutionAllowed",
    "moneyMovementAllowed",
    "automaticApprovalAllowed"
  ]) {
    assert.equal(record[field], false, field);
  }

  for (const field of [
    "ownerReviewOnly",
    "ownerApprovalRequired",
    "ownerSignatureRequired"
  ]) {
    assert.equal(record[field], true, field);
  }
});
