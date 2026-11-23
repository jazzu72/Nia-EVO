
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nia-company-context-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  for (const relative of ['funding-engine', 'tools', 'data/funding']) {
    fs.mkdirSync(path.join(dir, relative), { recursive: true });
  }

  const moduleFile = path.join(dir, 'funding-engine/verified-funding-intake.js');
  fs.copyFileSync(
    path.resolve(__dirname, '../funding-engine/verified-funding-intake.js'),
    moduleFile
  );

  fs.writeFileSync(
    path.join(dir, 'tools/vault-helpers.js'),
    'module.exports = { readVaultJSON: file => JSON.parse(require("node:fs").readFileSync(file, "utf8")) };'
  );

  fs.writeFileSync(
    path.join(dir, 'funding-engine/funding-profile.json'),
    JSON.stringify({
      organization: { name: 'Legacy profile must not be selected' }
    })
  );

  const profileFile = path.join(
    dir, 'data/funding/house-of-jazzu-profile.json'
  );

  return {
    profileFile,
    write(value) {
      fs.writeFileSync(profileFile, JSON.stringify(value));
    },
    run() {
      return spawnSync(process.execPath, [
        '-e',
        'console.log(JSON.stringify(require(process.argv[1]).loadProfile()))',
        moduleFile
      ], { cwd: dir, env: {}, encoding: 'utf8', timeout: 10000 });
    }
  };
}

test('intake loads full canonical company context, not the legacy profile', t => {
  const f = fixture(t);
  const profile = {
    organization: {
      name: 'House of Jazzu',
      location: 'Synthetic test location'
    },
    syntheticEvidence: { marker: 'PRESERVE_COMPLETE_CONTEXT' }
  };

  f.write(profile);
  const result = f.run();

  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), profile);
});

test('missing canonical profile cannot fall back to a company name', t => {
  const f = fixture(t);
  const result = f.run();

  assert.equal(result.error, undefined);
  assert.equal(result.signal, null);
  assert.notEqual(result.status, 0);
  assert.equal(fs.existsSync(f.profileFile), false);
});

test('another organization cannot become House of Jazzu context', t => {
  const f = fixture(t);
  f.write({ organization: { name: 'Different synthetic company' } });

  const result = f.run();

  assert.equal(result.error, undefined);
  assert.equal(result.signal, null);
  assert.notEqual(result.status, 0);
});
