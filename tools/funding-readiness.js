'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vault = require('./crypto-vault');

const ROOT = path.resolve(__dirname, '..');

function inspectFundingReadiness() {
  const checks = [];

  function fail(code) {
    throw Object.assign(new Error(), { code });
  }

  function check(name, operation) {
    try {
      operation();
      checks.push({ name, ok: true });
    } catch (error) {
      const allowed = new Set([
        'ENOENT',
        'NO_MASTER_KEY',
        'WEAK_KEY',
        'BAD_FORMAT',
        'INVALID_JSON',
        'INVALID_STRUCTURE',
        'OWNER_AUTH_NOT_CONFIGURED'
      ]);

      checks.push({
        name,
        ok: false,
        code: allowed.has(error.code)
          ? error.code
          : 'VALIDATION_FAILED'
      });
    }
  }

  function parseObject(buffer) {
    let value;

    try {
      value = JSON.parse(buffer.toString('utf8'));
    } catch {
      fail('INVALID_JSON');
    }

    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      fail('INVALID_STRUCTURE');
    }

    return value;
  }

  check('owner_authentication_configured', () => {
    if (!process.env.NIA_OWNER_AUTH_TOKEN) {
      fail('OWNER_AUTH_NOT_CONFIGURED');
    }
  });

  for (const relative of [
    'data/funding/house-of-jazzu-profile.json.enc',
    'data/funding/nsf-sbir-phase1-application-package.json.enc'
  ]) {
    check(relative, () => {
      const encrypted = fs.readFileSync(path.join(ROOT, relative));
      parseObject(vault.decrypt(encrypted));
    });
  }

  check('owner_funding_action_queue', () => {
    const queue = parseObject(fs.readFileSync(
      path.join(ROOT, 'data/funding/owner-funding-action-queue.json')
    ));

    if (!Array.isArray(queue.candidates)) {
      fail('INVALID_STRUCTURE');
    }
  });

  return {
    ready: checks.every(item => item.ok),
    scope: 'funding-readiness',
    financialExecutionPerformed: false,
    checks
  };
}

module.exports = { inspectFundingReadiness };

if (require.main === module) {
  const report = inspectFundingReadiness();
  console.log(JSON.stringify(report, null, 2));
  process.exitCode = report.ready ? 0 : 1;
}
