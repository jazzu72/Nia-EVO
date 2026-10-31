'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { inspect } = require('../nia-grant-preparation-gate');
const {
  REQUIRED, fingerprint
} = require('../tools/funding-assessment-gate');

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nia-preview-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const candidate = { id: 'SYNTHETIC-001', name: 'Synthetic only' };
  const profile = { organization: { name: 'Synthetic company' } };
  const assessment = {
    id: 'SYNTHETIC-ASSESSMENT',
    assessor: 'synthetic-reviewer',
    assessedAt: '2026-10-01T00:00:00Z',
    expiresAt: '2026-11-01T00:00:00Z',
    candidateFingerprint: fingerprint(candidate),
    profileFingerprint: fingerprint(profile),
    checks: Object.fromEntries(REQUIRED.map(name => [
      name,
      {
        status: 'PASS',
        rationale: 'Synthetic rationale',
        evidenceRefs: ['synthetic:' + name]
      }
    ]))
  };

  assessment.checks.deadline.mode = 'FIXED';
  assessment.checks.deadline.closesAt = '2026-12-01T00:00:00Z';

  const options = {
    candidatePath: path.join(dir, 'candidate.json'),
    profilePath: path.join(dir, 'profile.json'),
    assessmentPath: path.join(dir, 'assessment.json'),
    now: Date.parse('2026-10-28T12:00:00Z')
  };

  const write = (file, value) =>
    fs.writeFileSync(file, JSON.stringify(value));

  write(options.candidatePath, candidate);
  write(options.profilePath, profile);
  write(options.assessmentPath, assessment);

  return { options, candidate, profile, assessment, write };
}

test('valid preview changes no inputs and authorizes no execution', t => {
  const f = fixture(t);
  const files = [
    f.options.candidatePath,
    f.options.profilePath,
    f.options.assessmentPath
  ];
  const before = files.map(file => fs.readFileSync(file));
  const report = inspect(f.options);

  assert.equal(report.decision.preparationAllowed, true);
  assert.equal(report.executionAuthorized, false);
  assert.equal(report.assessorAuthorizationVerified, false);
  assert.equal(report.evidenceReferencesResolved, false);
  assert.equal(report.applicationCompletenessVerified, false);
  assert.equal(report.builderExecuted, false);
  assert.equal(report.submissionPerformed, false);
  assert.equal(report.financialExecutionPerformed, false);

  files.forEach((file, index) => {
    assert.deepEqual(fs.readFileSync(file), before[index]);
  });

  assert.equal(JSON.stringify(report).includes('Synthetic company'), false);
});

test('changed profile blocks preparation', t => {
  const f = fixture(t);
  f.profile.organization.name = 'Changed';
  f.write(f.options.profilePath, f.profile);
  assert.equal(inspect(f.options).decision.preparationAllowed, false);
});

test('missing evidence blocks preparation', t => {
  const f = fixture(t);
  f.assessment.checks.applicationRoute.evidenceRefs = [];
  f.write(f.options.assessmentPath, f.assessment);
  assert.equal(inspect(f.options).decision.preparationAllowed, false);
});

test('malformed JSON is rejected', t => {
  const f = fixture(t);
  fs.writeFileSync(f.options.assessmentPath, '{INVALID');
  assert.throws(() => inspect(f.options));
});

test('array input is rejected', t => {
  const f = fixture(t);
  f.write(f.options.candidatePath, []);
  assert.throws(() => inspect(f.options), /OBJECT_REQUIRED/);
});
