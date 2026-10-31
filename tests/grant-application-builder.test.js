'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const builderSource = fs.readFileSync(
  path.resolve(__dirname, '../nia-grant-application-builder.js')
);

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nia-builder-regression-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const input = path.join(dir, 'selected.json');
  const output = path.join(dir, 'packages.json');
  const write = (file, data) =>
    fs.writeFileSync(file, JSON.stringify(data));

  fs.mkdirSync(path.join(dir, 'tools'));
  fs.writeFileSync(path.join(dir, 'builder.js'), builderSource);
  fs.writeFileSync(
    path.join(dir, 'tools/vault-helpers.js'),
    'module.exports = { readVaultJSON: () => ({ organization: { name: "Synthetic company" } }) };'
  );

  write(input, {
    candidates: [{ id: 'SELECTED', name: 'Synthetic opportunity' }]
  });

  write(path.join(dir, 'nia-grant-execution-queue.json'), {
    queue: [{ grantId: 'LEGACY-BYPASS', name: 'Must not be built' }]
  });

  const archive = {
    applicationId: 'APP-ARCHIVE',
    status: 'ARCHIVED',
    marker: 'PRESERVE'
  };

  write(output, { packages: [archive] });

  function run() {
    return spawnSync(
      process.execPath,
      [path.join(dir, 'builder.js'), input, output],
      {
        cwd: dir,
        env: {},
        encoding: 'utf8',
        timeout: 10000
      }
    );
  }

  function succeeded(result) {
    assert.equal(result.error, undefined);
    assert.equal(result.signal, null);
    assert.equal(result.status, 0, result.stderr);
  }

  return {
    input, output, archive, write, run, succeeded,
    read: () => JSON.parse(fs.readFileSync(output, 'utf8'))
  };
}

test('builder uses selected input and excludes legacy execution records', t => {
  const f = fixture(t);
  f.succeeded(f.run());

  const data = f.read();
  const selected = data.packages.find(
    item => item.applicationId === 'APP-SELECTED'
  );

  assert.ok(selected);
  assert.equal(
    data.packages.some(item => item.applicationId === 'APP-LEGACY-BYPASS'),
    false
  );
  assert.equal(data.legacyExecutionQueueIncluded, false);
  assert.equal(data.inputMode, 'EXPLICIT_SELECTION_ONLY');
  assert.equal(data.inputSources.includes(f.input), true);
  assert.equal(data.safety.autoSubmit, false);
  assert.equal(selected.submission.allowed, false);
});

test('builder preserves unrelated historical packages', t => {
  const f = fixture(t);
  f.succeeded(f.run());

  assert.deepEqual(
    f.read().packages.find(item => item.applicationId === 'APP-ARCHIVE'),
    f.archive
  );
});

test('builder preserves saved answers, completion evidence, and receipts', t => {
  const f = fixture(t);

  const saved = {
    applicationId: 'APP-SELECTED',
    status: 'SUBMITTED',
    sections: {
      innovationSummary: 'SYNTHETIC SAVED ANSWER'
    },
    completionPlan: {
      evidence: ['SYNTHETIC-EVIDENCE']
    },
    submission: {
      allowed: false,
      verifiedSubmitted: true,
      evidence: { receiptId: 'SYNTHETIC-RECEIPT' }
    }
  };

  f.write(f.output, { packages: [saved] });
  f.succeeded(f.run());

  const rebuilt = f.read().packages.find(
    item => item.applicationId === saved.applicationId
  );

  assert.ok(rebuilt);
  assert.equal(rebuilt.status, saved.status);
  assert.equal(
    rebuilt.sections.innovationSummary,
    saved.sections.innovationSummary
  );
  assert.deepEqual(rebuilt.completionPlan, saved.completionPlan);
  assert.deepEqual(rebuilt.submission, saved.submission);
});

for (const scenario of ['missing', 'malformed', 'empty', 'collision']) {
  test('builder leaves output unchanged for ' + scenario + ' input', t => {
    const f = fixture(t);

    if (scenario === 'missing') fs.unlinkSync(f.input);
    if (scenario === 'malformed') fs.writeFileSync(f.input, '{INVALID');
    if (scenario === 'empty') f.write(f.input, { candidates: [] });
    if (scenario === 'collision') {
      f.write(f.input, {
        candidates: [{ id: 'A B' }, { id: 'A?B' }]
      });
    }

    const before = fs.readFileSync(f.output);
    const result = f.run();

    assert.equal(result.error, undefined);
    assert.equal(result.signal, null);
    assert.notEqual(result.status, 0);
    assert.deepEqual(fs.readFileSync(f.output), before);
  });
}


// Submitted snapshot and existing-output regressions.
for (const protection of ['status', 'verifiedSubmitted']) {
  test('builder preserves the entire submitted snapshot via ' + protection, t => {
    const f = fixture(t);
    const saved = {
      applicationId: 'APP-SELECTED',
      grant: 'SELECTED',
      name: 'Original submitted opportunity',
      officialUrl: 'https://example.org/original',
      deadline: '2026-10-01',
      listedAmount: 100,
      status: protection === 'status' ? 'SUBMITTED' : 'PENDING_RECONCILIATION',
      sections: {
        innovationSummary: 'Original submitted answer',
        project: { summary: 'Original project snapshot' }
      },
      submission: {
        allowed: false,
        verifiedSubmitted: protection === 'verifiedSubmitted',
        evidence: { receiptId: 'SYNTHETIC-RECEIPT' }
      },
      completionPlan: { evidence: ['SYNTHETIC-EVIDENCE'] },
      created: '2026-09-01T00:00:00Z',
      updated: '2026-09-02T00:00:00Z',
      customHistoricalField: { preserve: true }
    };

    f.write(f.output, { packages: [saved, f.archive] });
    f.write(f.input, {
      candidates: [{
        id: 'SELECTED',
        name: 'Changed opportunity',
        officialUrl: 'https://example.org/changed',
        deadline: '2026-12-01',
        amount: 999
      }]
    });

    for (let attempt = 0; attempt < 2; attempt++) {
      f.succeeded(f.run());
      const data = f.read();
      assert.deepEqual(
        data.packages.find(item => item.applicationId === saved.applicationId),
        saved
      );
      assert.equal(
        data.packages.filter(item => item.applicationId === saved.applicationId).length,
        1
      );
      assert.deepEqual(
        data.packages.find(item => item.applicationId === f.archive.applicationId),
        f.archive
      );
      assert.equal(data.safety.autoSubmit, false);
    }
  });
}

const invalidExistingOutputs = [
  ['malformed JSON', '{INVALID'],
  ['null root', 'null'],
  ['array root', '[]'],
  ['missing packages', '{}'],
  ['non-array packages', JSON.stringify({ packages: {} })],
  ['null package', JSON.stringify({ packages: [null] })],
  ['missing applicationId', JSON.stringify({ packages: [{}] })],
  ['blank applicationId', JSON.stringify({
    packages: [{ applicationId: '   ' }]
  })],
  ['duplicate applicationId', JSON.stringify({
    packages: [
      { applicationId: 'APP-DUPLICATE', marker: 'FIRST' },
      { applicationId: 'APP-DUPLICATE', marker: 'SECOND' }
    ]
  })]
];

for (const [label, contents] of invalidExistingOutputs) {
  test('builder rejects existing output with ' + label + ' without replacing it', t => {
    const f = fixture(t);
    fs.writeFileSync(f.output, contents);
    const before = fs.readFileSync(f.output);

    const result = f.run();

    assert.equal(result.error, undefined);
    assert.equal(result.signal, null);
    assert.notEqual(result.status, 0);
    assert.deepEqual(fs.readFileSync(f.output), before);
    assert.equal(fs.existsSync(f.output + '.tmp'), false);
  });
}

test('builder can create output when no previous output exists', t => {
  const f = fixture(t);
  fs.unlinkSync(f.output);

  f.succeeded(f.run());

  const data = f.read();
  assert.equal(data.packages.length, 1);
  assert.equal(data.packages[0].applicationId, 'APP-SELECTED');
  assert.equal(data.packages[0].submission.allowed, false);
});
