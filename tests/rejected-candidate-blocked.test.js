'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { REQUIRED, fingerprint, evaluate } =
  require('../tools/funding-assessment-gate');

test('rejected candidate stays blocked even if assessment checks pass', () => {
  const candidate = {
    id: 'SYNTHETIC-REJECTED',
    verificationStatus: 'REJECTED'
  };
  const profile = { organization: { name: 'Synthetic company' } };
  const assessment = {
    id: 'SYNTHETIC-ASSESSMENT',
    assessor: 'synthetic-reviewer',
    assessedAt: '2026-10-01T00:00:00Z',
    expiresAt: '2026-11-01T00:00:00Z',
    candidateFingerprint: fingerprint(candidate),
    profileFingerprint: fingerprint(profile),
    checks: Object.fromEntries(REQUIRED.map(name => [name, {
      status: 'PASS',
      rationale: 'Synthetic test only',
      evidenceRefs: ['synthetic:' + name]
    }]))
  };
  assessment.checks.deadline.mode = 'FIXED';
  assessment.checks.deadline.closesAt = '2026-12-01T00:00:00Z';

  const result = evaluate({
    candidate, profile, assessment,
    now: Date.parse('2026-10-28T12:00:00Z')
  });

  assert.equal(result.status, 'INELIGIBLE');
  assert.equal(result.preparationAllowed, false);
  assert.ok(result.blockers.includes('CANDIDATE_EXPLICITLY_REJECTED'));
  assert.equal(result.submissionAllowed, false);
  assert.equal(result.signingAllowed, false);
  assert.equal(result.financialExecutionAllowed, false);
});
