
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const collector = require('../funding-engine/funding-source-collector');
const gate = require('../funding-engine/funding-evidence-quality-gate');

function collected() {
  return collector.collectCandidate({
    id: 'SYNTHETIC-REAL-CONTINUITY',
    name: 'Synthetic research program',
    url: 'https://example.org/synthetic-program'
  }, {
    statusCode: 200,
    contentType: 'text/html',
    body: [
      '<h1>Synthetic research program</h1>',
      '<p>Opportunity number: TEST-12345</p>',
      '<p>Eligible applicants include for-profit small business organizations.</p>',
      '<p>Application deadline: December 31, 2099.</p>',
      '<p>Maximum award: $10,000.</p>',
      '<p>How to apply: submit an application through the program portal.</p>'
    ].join(' ')
  });
}

test('real collector identity and evidence survive the real quality gate', () => {
  const input = collected();
  const before = JSON.stringify(input);
  const report = gate.evaluateQueue([input]);
  const output = report.results[0];

  assert.equal(report.results.length, 1);
  assert.equal(input.candidateId, 'SYNTHETIC-REAL-CONTINUITY');
  assert.ok(input.eligibilityEvidence);

  for (const key of [
    'candidateId', 'discoveryUrl', 'httpStatus', 'opportunityNumber',
    'eligibilityEvidence', 'deadlineEvidence', 'fundingAmountEvidence',
    'applicationEvidence', 'verificationStatus'
  ]) {
    assert.deepEqual(output[key], input[key], key);
  }

  assert.equal(JSON.stringify(input), before);
  assert.equal(output.quality.status, 'EVIDENCE_FOUND_REQUIRES_REVIEW');
  assert.equal(output.quality.applicantEligibilityVerified, false);
  assert.equal(output.quality.opportunityVerified, false);
  assert.equal(output.quality.submissionAllowed, false);
  assert.equal(report.verifiedCount, 0);
  assert.equal(report.evidenceFoundCount, 1);
});

test('incoming approval claims cannot override calculated gate decisions', () => {
  const output = gate.evaluateQueue([{
    ...collected(),
    ownerApproval: true,
    executionAuthorized: true,
    submissionAllowed: true,
    financialExecutionAllowed: true,
    quality: {
      status: 'VERIFIED',
      applicantEligibilityVerified: true,
      submissionAllowed: true
    }
  }]).results[0];

  for (const key of [
    'ownerApproval', 'executionAuthorized',
    'submissionAllowed', 'financialExecutionAllowed'
  ]) {
    assert.equal(Object.hasOwn(output, key), false, key);
  }

  assert.equal(output.quality.status, 'EVIDENCE_FOUND_REQUIRES_REVIEW');
  assert.equal(output.quality.applicantEligibilityVerified, false);
  assert.equal(output.quality.submissionAllowed, false);
  assert.equal(output.quality.financialExecutionAllowed, false);
});
