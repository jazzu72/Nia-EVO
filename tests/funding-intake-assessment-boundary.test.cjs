"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const filename = path.resolve("funding-engine/verified-funding-intake.js");
const source = fs.readFileSync(filename, "utf8");

function fixture() {
  const module = { exports: {} };

  vm.runInNewContext(source, {
    module,
    exports: module.exports,
    __dirname: path.dirname(filename),
    URL,
    require(name) {
      if (name === "path") return path;
      if (name === "fs") {
        return new Proxy({}, {
          get() {
            throw Error("FILESYSTEM_ACCESS_FORBIDDEN");
          }
        });
      }
      if (name === "../tools/vault-helpers") {
        return {
          readVaultJSON() {
            throw Error("VAULT_ACCESS_FORBIDDEN");
          }
        };
      }
      throw Error("UNEXPECTED_TEST_DEPENDENCY: " + name);
    }
  }, { filename });

  return module.exports;
}

function assertBlocked(result) {
  for (const field of [
    "verified",
    "sourceVerified",
    "opportunityVerified",
    "eligibilityVerified",
    "deadlineVerified",
    "applicationPathVerified",
    "officialSource"
  ]) {
    assert.equal(result[field], false, field);
  }

  assert.equal(result.readinessBlocked, true);
  assert.equal(result.verificationPolicy, "EVIDENCE_ASSESSMENT_REQUIRED_V1");
  assert.deepEqual(Array.from(result.missingEvidence), [
    "trusted_source_assessment",
    "specific_opportunity_assessment",
    "applicant_eligibility_assessment",
    "current_deadline_assessment",
    "application_route_assessment"
  ]);
}

test("candidate claims cannot promote intake verification", () => {
  const engine = fixture();
  const result = engine.verifyCandidate({
    name: "Synthetic claimed opportunity",
    officialUrl: "https://example.org/synthetic",
    opportunityId: "SYNTHETIC-123",
    opportunityNumber: "TEST-456",
    officialSource: true,
    verification: {
      verified: true,
      sourceVerified: true,
      eligibilityVerified: true,
      deadlineVerified: true,
      applicationPathVerified: true,
      officialSource: true
    },
    evidence: {
      eligibilityEvidence: "Synthetic eligibility claim",
      deadlineEvidence: "Synthetic deadline claim",
      fundingAmountEvidence: "Synthetic amount claim",
      applicationEvidence: "Synthetic application claim"
    }
  });

  assertBlocked(result);
  assert.equal(result.sourceUrlValid, true);
  assert.equal(result.status, "SOURCE_FOUND_REQUIRES_VERIFICATION");

  for (const value of Object.values(result.reportedSignals)) {
    assert.equal(value, true);
  }

  assert.equal(result.evidence.opportunityId, "SYNTHETIC-123");
  assert.equal(result.evidence.opportunityNumber, "TEST-456");
  assert.equal(result.evidence.eligibilityEvidence, "Synthetic eligibility claim");
  assert.equal(result.evidence.deadlineEvidence, "Synthetic deadline claim");
  assert.equal(result.evidence.fundingAmountEvidence, "Synthetic amount claim");
  assert.equal(result.evidence.applicationEvidence, "Synthetic application claim");
});

test("invalid and credential-bearing source URLs remain unverified", () => {
  const engine = fixture();

  for (const sourceUrl of [
    "not-a-url",
    "ftp://example.org/program",
    "https://user:secret@example.org/program"
  ]) {
    const result = engine.verifyCandidate({
      name: "Synthetic invalid source",
      sourceUrl
    });

    assertBlocked(result);
    assert.equal(result.sourceUrlValid, false);
    assert.equal(result.status, "UNVERIFIED");
  }
});

test("an empty candidate remains blocked without reading the vault", () => {
  const result = fixture().verifyCandidate();
  assertBlocked(result);
  assert.equal(result.sourceUrlValid, false);
  assert.equal(result.status, "UNVERIFIED");
});
