
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const { fingerprint, REQUIRED } =
  require('../tools/funding-assessment-gate');

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nia-assessed-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, 'tools'));

  for (const relative of [
    'nia-grant-application-builder.js',
    'tools/prepare-assessed-grant.js',
    'tools/funding-assessment-gate.js'
  ]) {
    fs.copyFileSync(path.join(root, relative), path.join(dir, relative));
  }

  fs.writeFileSync(
    path.join(dir, 'tools/vault-helpers.js'),
    'module.exports = { readVaultJSON: file => JSON.parse(require("node:fs").readFileSync(file, "utf8")) };'
  );

  const input = path.join(dir, 'selected.json');
  const profileFile = path.join(dir, 'profile.json');
  const assessmentFile = path.join(dir, 'assessment.json');
  const output = path.join(dir, 'packages.json');

  const candidate = { id: 'SYNTHETIC-1', name: 'Synthetic opportunity' };
  const profile = { organization: { name: 'Synthetic assessed company' } };
  const now = Date.now();

  const assessment = {
    id: 'SYNTHETIC-ASSESSMENT',
    assessor: 'Synthetic test assessor',
    candidateFingerprint: fingerprint(candidate),
    profileFingerprint: fingerprint(profile),
    assessedAt: new Date(now - 60000).toISOString(),
    expiresAt: new Date(now + 3600000).toISOString(),
    checks: Object.fromEntries(REQUIRED.map(name => [
      name, {
        status: 'PASS',
        rationale: 'Synthetic test evidence only',
        evidenceRefs: ['synthetic:test'],
        ...(name === 'deadline' ? { mode: 'ROLLING' } : {})
      }
    ]))
  };

  const write = (file, value) =>
    fs.writeFileSync(file, JSON.stringify(value));

  write(input, { candidates: [candidate] });
  write(profileFile, profile);
  write(assessmentFile, assessment);

  const archive = { applicationId: 'APP-ARCHIVE', status: 'ARCHIVED' };
  write(output, { packages: [archive] });

  return {
    candidate, profile, assessment, archive,
    input, profileFile, assessmentFile, output, write,
    run() {
      return spawnSync(process.execPath, [
        path.join(dir, 'tools/prepare-assessed-grant.js'),
        input, profileFile, assessmentFile, output
      ], { cwd: dir, env: {}, encoding: 'utf8', timeout: 10000 });
    }
  };
}

test('assessed preparation uses the bound profile and preserves history', t => {
  const f = fixture(t);
  const result = f.run();
  assert.equal(result.status, 0, result.stderr);

  const data = JSON.parse(fs.readFileSync(f.output, 'utf8'));
  const selected = data.packages.find(
    p => p.applicationId === 'APP-SYNTHETIC-1'
  );

  assert.equal(
    selected.sections.companyProfile.name,
    f.profile.organization.name
  );
  assert.equal(selected.submission.allowed, false);
  assert.equal(data.safety.autoSubmit, false);
  assert.equal(data.preparationAssessment.decision.preparationAllowed, true);
  assert.equal(data.preparationAssessment.executionAuthorized, false);
  assert.equal(data.preparationAssessment.evidenceReferencesResolved, false);
  assert.deepEqual(
    data.packages.find(p => p.applicationId === 'APP-ARCHIVE'),
    f.archive
  );
});

for (const scenario of [
  'changed-profile', 'changed-candidate', 'rejected',
  'expired', 'missing-evidence', 'multiple-candidates', 'ambiguous-id'
]) {
  test('blocks ' + scenario + ' without changing output', t => {
    const f = fixture(t);

    if (scenario === 'changed-profile') {
      f.write(f.profileFile, { organization: { name: 'Different' } });
    }
    if (scenario === 'changed-candidate') {
      f.candidate.name = 'Changed after assessment';
      f.write(f.input, { candidates: [f.candidate] });
    }
    if (scenario === 'rejected') {
      f.candidate.status = 'REJECTED';
      f.assessment.candidateFingerprint = fingerprint(f.candidate);
      f.write(f.input, { candidates: [f.candidate] });
      f.write(f.assessmentFile, f.assessment);
    }
    if (scenario === 'expired') {
      f.assessment.expiresAt = new Date(Date.now() - 1000).toISOString();
      f.write(f.assessmentFile, f.assessment);
    }
    if (scenario === 'missing-evidence') {
      f.assessment.checks.sourceAuthority.evidenceRefs = [];
      f.write(f.assessmentFile, f.assessment);
    }
    if (scenario === 'multiple-candidates') {
      f.write(f.input, {
        candidates: [f.candidate, { id: 'SYNTHETIC-2' }]
      });
    }
    if (scenario === 'ambiguous-id') {
      f.candidate.grantId = 'DIFFERENT-ID';
      f.assessment.candidateFingerprint = fingerprint(f.candidate);
      f.write(f.input, { candidates: [f.candidate] });
      f.write(f.assessmentFile, f.assessment);
    }

    const before = fs.readFileSync(f.output);
    const result = f.run();

    assert.equal(result.error, undefined);
    assert.equal(result.signal, null);
    assert.notEqual(result.status, 0);
    assert.deepEqual(fs.readFileSync(f.output), before);
  });
}
