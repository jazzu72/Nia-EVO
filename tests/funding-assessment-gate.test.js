'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  REQUIRED, fingerprint, evaluate
} = require('../tools/funding-assessment-gate');

function fixture() {
  const candidate = { id: 'SYNTHETIC-001', name: 'Test only' };
  const profile = { organization: { name: 'Synthetic company' } };

  const assessment = {
    id: 'SYNTHETIC-ASSESSMENT',
    assessor: 'synthetic-test-reviewer',
    assessedAt: '2026-10-01T00:00:00Z',
    expiresAt: '2026-11-01T00:00:00Z',
    candidateFingerprint: fingerprint(candidate),
    profileFingerprint: fingerprint(profile),
    checks: Object.fromEntries(REQUIRED.map(name => [
      name,
      {
        status: 'PASS',
        rationale: 'Synthetic reviewed evidence for ' + name,
        evidenceRefs: ['synthetic-evidence:' + name]
      }
    ]))
  };

  assessment.checks.deadline.mode = 'FIXED';
  assessment.checks.deadline.closesAt = '2026-12-01T00:00:00Z';

  return {
    candidate, profile, assessment,
    now: Date.parse('2026-10-28T12:00:00Z')
  };
}

test('supported assessment permits preparation but not execution', () => {
  const output = evaluate(fixture());
  assert.equal(output.preparationAllowed, true);
  assert.equal(output.submissionAllowed, false);
  assert.equal(output.signingAllowed, false);
  assert.equal(output.financialExecutionAllowed, false);
});

test('missing evidence blocks preparation', () => {
  const input = fixture();
  input.assessment.checks.applicantEligibility.evidenceRefs = [];
  assert.equal(evaluate(input).preparationAllowed, false);
});

test('unknown mandatory requirement blocks preparation', () => {
  const input = fixture();
  input.assessment.checks.applicantEligibility.status = 'UNKNOWN';
  assert.equal(evaluate(input).status, 'RESEARCH_REQUIRED');
});

test('documented failed requirement produces ineligible result', () => {
  const input = fixture();
  input.assessment.checks.applicantEligibility.status = 'FAIL';
  assert.equal(evaluate(input).status, 'INELIGIBLE');
});

test('closed deadline blocks preparation', () => {
  const input = fixture();
  input.assessment.checks.deadline.closesAt = '2026-10-27T00:00:00Z';
  assert.equal(evaluate(input).preparationAllowed, false);
});

test('changed candidate invalidates assessment', () => {
  const input = fixture();
  input.candidate.name = 'Changed';
  assert.equal(evaluate(input).preparationAllowed, false);
});

test('changed company profile invalidates assessment', () => {
  const input = fixture();
  input.profile.organization.name = 'Changed';
  assert.equal(evaluate(input).preparationAllowed, false);
});

test('expired assessment blocks preparation', () => {
  const input = fixture();
  input.assessment.expiresAt = '2026-10-27T00:00:00Z';
  assert.equal(evaluate(input).preparationAllowed, false);
});

test('verified flag alone cannot bypass assessment', () => {
  const input = fixture();
  input.candidate.verified = true;
  delete input.assessment;
  assert.equal(evaluate(input).preparationAllowed, false);
});

test('fingerprint ignores object key order', () => {
  assert.equal(
    fingerprint({ a: 1, b: 2 }),
    fingerprint({ b: 2, a: 1 })
  );
});
