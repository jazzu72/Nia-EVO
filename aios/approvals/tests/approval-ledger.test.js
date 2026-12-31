'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const MODULE = path.resolve(__dirname, '..', 'approval-ledger.js');

async function isolatedLedger(run) {
  const root = fs.mkdtempSync(
    path.join(os.tmpdir(), 'nia-approval-ledger-')
  );

  const previousPath = process.env.NIA_APPROVAL_LEDGER;
  const ledgerPath = path.join(root, 'approval-ledger.jsonl');

  try {
    process.env.NIA_APPROVAL_LEDGER = ledgerPath;
    delete require.cache[MODULE];

    const ledger = require(MODULE);
    await run({ ledger, ledgerPath, root });
  } finally {
    delete require.cache[MODULE];

    if (previousPath === undefined) {
      delete process.env.NIA_APPROVAL_LEDGER;
    } else {
      process.env.NIA_APPROVAL_LEDGER = previousPath;
    }

    fs.rmSync(root, { recursive: true, force: true });
  }
}

test('preserves the existing public ledger API', async () => {
  await isolatedLedger(({ ledger }) => {
    for (const name of [
      'LEDGER',
      'append',
      'readAll',
      'createApproval',
      'getApprovalState',
      'decide',
      'authorizeExecution',
      'markExecutionPerformed'
    ]) {
      assert.ok(name in ledger, `Missing public export: ${name}`);
    }

    assert.equal(typeof ledger.append, 'function');
    assert.equal(typeof ledger.readAll, 'function');
  });
});

test('append and readAll preserve the existing event contract', async () => {
  await isolatedLedger(({ ledger }) => {
    const event = ledger.append({
      type: 'TEST_EVENT',
      approval_id: 'APR-ISOLATED-001',
      status: 'PENDING'
    });

    assert.equal(event.type, 'TEST_EVENT');
    assert.equal(event.approval_id, 'APR-ISOLATED-001');
    assert.equal(typeof event.event_id, 'string');
    assert.equal(typeof event.timestamp, 'string');

    const records = ledger.readAll();
    assert.equal(records.length, 1);
    assert.deepEqual(records[0], event);
  });
});

test('approval lifecycle never treats approval as execution authorization', async () => {
  await isolatedLedger(({ ledger }) => {
    const requested = ledger.createApproval({
      objective: 'Isolated lifecycle test'
    });

    assert.equal(requested.status, 'PENDING');
    assert.equal(requested.execution_allowed, false);
    assert.equal(requested.execution_authorized, false);
    assert.equal(requested.execution_performed, false);

    const approved = ledger.decide(
      requested.approval_id,
      'APPROVED',
      'isolated-test-owner'
    );

    assert.equal(approved.status, 'APPROVED');
    assert.equal(approved.execution_allowed, false);
    assert.equal(approved.execution_authorized, false);
    assert.equal(approved.execution_performed, false);

    const state = ledger.getApprovalState(requested.approval_id);
    assert.equal(state.status, 'APPROVED');
    assert.equal(state.execution_authorized, false);
    assert.equal(state.execution_performed, false);
  });
});

test('execution authorization still requires an approved request and reviewer', async () => {
  await isolatedLedger(({ ledger }) => {
    const requested = ledger.createApproval({
      objective: 'Authorization boundary test'
    });

    assert.throws(
      () => ledger.authorizeExecution(
        requested.approval_id,
        'isolated-test-owner'
      ),
      { statusCode: 409 }
    );

    ledger.decide(
      requested.approval_id,
      'APPROVED',
      'isolated-test-owner'
    );

    assert.throws(
      () => ledger.authorizeExecution(requested.approval_id, '  '),
      { statusCode: 400 }
    );

    const authorized = ledger.authorizeExecution(
      requested.approval_id,
      'isolated-test-owner'
    );

    assert.equal(authorized.status, 'AUTHORIZED');
    assert.equal(authorized.execution_authorized, true);
    assert.equal(authorized.execution_allowed, true);
    assert.equal(authorized.execution_performed, false);
    assert.equal(authorized.autonomous_execution, false);
    assert.equal(authorized.human_approval_required, true);
  });
});

test('execution-performed event remains single-use', async () => {
  await isolatedLedger(({ ledger }) => {
    const requested = ledger.createApproval({
      objective: 'Single-use execution record test'
    });

    ledger.decide(
      requested.approval_id,
      'APPROVED',
      'isolated-test-owner'
    );

    ledger.authorizeExecution(
      requested.approval_id,
      'isolated-test-owner'
    );

    const performed = ledger.markExecutionPerformed(
      requested.approval_id,
      'isolated-test-tool',
      { status: 'executed' }
    );

    assert.equal(performed.type, 'EXECUTION_PERFORMED');
    assert.equal(performed.execution_performed, true);

    assert.throws(
      () => ledger.markExecutionPerformed(
        requested.approval_id,
        'isolated-test-tool',
        { status: 'executed' }
      ),
      { statusCode: 409 }
    );
  });
});

test('malformed JSON fails closed instead of silently disappearing', async () => {
  await isolatedLedger(({ ledger, ledgerPath }) => {
    fs.writeFileSync(
      ledgerPath,
      '{"type":"VALID_EVENT"}\n{"type":BROKEN}\n',
      { mode: 0o600 }
    );

    assert.throws(
      () => ledger.readAll(),
      error => error && (
        error.code === 'APPROVAL_LEDGER_CORRUPT' ||
        error.code === 'APPROVAL_LEDGER_INVALID_RECORD'
      )
    );
  });
});

test('new appends establish a separately verifiable v2 checkpoint', async () => {
  await isolatedLedger(({ ledger, ledgerPath }) => {
    const historical = [
      { event_id: 'legacy-001', timestamp: '2026-09-01T00:00:00.000Z', type: 'LEGACY_EVENT' },
      { event_id: 'legacy-002', timestamp: '2026-09-02T00:00:00.000Z', type: 'LEGACY_EVENT' }
    ];

    fs.writeFileSync(
      ledgerPath,
      historical.map(record => JSON.stringify(record)).join('\n') + '\n',
      { mode: 0o600 }
    );

    const originalBytes = fs.readFileSync(ledgerPath);
    ledger.append({ type: 'STAGE_B_TEST_EVENT' });

    assert.deepEqual(
      fs.readFileSync(ledgerPath).subarray(0, originalBytes.length),
      originalBytes,
      'Historical bytes must remain unchanged'
    );

    assert.equal(
      fs.existsSync(ledgerPath.replace(
        /\.jsonl$/,
        '.v2.anchor.json'
      )),
      true,
      'A separate v2 checkpoint must be created'
    );

    assert.equal(typeof ledger.verifyIntegrity, 'function');

    const result = ledger.verifyIntegrity();

    assert.equal(result.v2_status, 'VERIFIED');
    assert.equal(result.legacy_lines, 2);
    assert.equal(result.v2_lines, 1);
    assert.equal(result.legacy_status, 'UNVERIFIED');
  });
});

test('v2 integrity verification detects modification of an appended event', async () => {
  await isolatedLedger(({ ledger, ledgerPath }) => {
    ledger.append({
      type: 'INTEGRITY_TAMPER_TEST',
      approval_id: 'APR-TAMPER-TEST'
    });

    assert.equal(typeof ledger.verifyIntegrity, 'function');

    const before = ledger.verifyIntegrity();
    assert.equal(before.v2_status, 'VERIFIED');

    const records = fs.readFileSync(ledgerPath, 'utf8')
      .trimEnd()
      .split('\n');

    const altered = JSON.parse(records[0]);
    altered.type = 'ALTERED_EVENT';

    records[0] = JSON.stringify(altered);
    fs.writeFileSync(ledgerPath, records.join('\n') + '\n');

    const after = ledger.verifyIntegrity();

    assert.equal(after.valid, false);
    assert.equal(after.v2_status, 'MISMATCH');
  });
});

test('valid durable append beyond checkpoint is recovered without rewriting history', async () => {
  await isolatedLedger(({ ledger, ledgerPath }) => {
    const crypto = require('node:crypto');
    const checkpointPath = ledgerPath.replace(
      /\.jsonl$/,
      '.v2.anchor.json'
    );

    const original = {
      type: 'BEFORE_RECOVERY',
      approval_id: 'APR-RECOVERY-001'
    };

    ledger.append(original);

    const checkpointBefore = JSON.parse(
      fs.readFileSync(checkpointPath, 'utf8')
    );

    const historicalBytes = fs.readFileSync(ledgerPath);

    const interruptedRecord = {
      event_id: 'simulated-durable-event',
      timestamp: '2026-11-20T12:00:00.000Z',
      type: 'SIMULATED_CHECKPOINT_INTERRUPTION',
      approval_id: 'APR-RECOVERY-002'
    };

    const line = JSON.stringify(interruptedRecord);
    const nextHash = crypto.createHash('sha256')
      .update(checkpointBefore.final_chain_hash + line)
      .digest('hex');

    fs.appendFileSync(ledgerPath, line + '\n');

    const interrupted = ledger.verifyIntegrity();

    assert.equal(interrupted.valid, false);
    assert.equal(interrupted.v2_status, 'RECOVERY_REQUIRED');

    assert.throws(
      () => ledger.readAll(),
      { code: 'APPROVAL_LEDGER_RECOVERY_REQUIRED' }
    );

    const recovered = ledger.recoverCheckpoint();

    assert.equal(recovered.valid, true);
    assert.equal(recovered.v2_status, 'VERIFIED');
    assert.equal(recovered.v2_lines, 2);

    assert.deepEqual(
      fs.readFileSync(ledgerPath).subarray(0, historicalBytes.length),
      historicalBytes
    );

    const checkpointAfter = JSON.parse(
      fs.readFileSync(checkpointPath, 'utf8')
    );

    assert.equal(checkpointAfter.final_chain_hash, nextHash);
    assert.equal(checkpointAfter.v2_lines, 2);
    assert.equal(ledger.readAll().length, 2);
  });
});

test('competing writer fails closed while another writer owns the lock', async () => {
  await isolatedLedger(({ ledger, ledgerPath }) => {
    const lockPath = ledgerPath + '.lock';

    fs.mkdirSync(lockPath);

    const before = fs.existsSync(ledgerPath)
      ? fs.readFileSync(ledgerPath)
      : Buffer.alloc(0);

    assert.throws(
      () => ledger.append({ type: 'MUST_NOT_APPEND' }),
      { code: 'APPROVAL_LEDGER_LOCKED' }
    );

    const after = fs.existsSync(ledgerPath)
      ? fs.readFileSync(ledgerPath)
      : Buffer.alloc(0);

    assert.deepEqual(after, before);
  });
});

test('checkpoint failure reports committed event and permits explicit recovery', async () => {
  await isolatedLedger(({ ledger, ledgerPath }) => {
    const checkpointPath = ledgerPath.replace(
      /\.jsonl$/,
      '.v2.anchor.json'
    );

    ledger.append({ type: 'BEFORE_CHECKPOINT_FAILURE' });

    const originalRename = fs.renameSync;
    let injected = false;

    fs.renameSync = function (source, target) {
      if (target === checkpointPath && !injected) {
        injected = true;
        const error = new Error('Simulated checkpoint rename failure');
        error.code = 'EIO';
        throw error;
      }
      return originalRename.call(fs, source, target);
    };

    let failure;

    try {
      ledger.append({ type: 'CHECKPOINT_FAILURE_EVENT' });
    } catch (error) {
      failure = error;
    } finally {
      fs.renameSync = originalRename;
    }

    assert.equal(injected, true);
    assert.ok(failure, 'Append must report checkpoint failure');
    assert.equal(
      failure.code,
      'APPROVAL_LEDGER_CHECKPOINT_UPDATE_FAILED'
    );
    assert.equal(failure.ledger_committed, true);
    assert.equal(typeof failure.event_id, 'string');

    const records = fs.readFileSync(ledgerPath, 'utf8')
      .trimEnd()
      .split('\n')
      .map(JSON.parse);

    assert.equal(records.length, 2);
    assert.equal(records[1].type, 'CHECKPOINT_FAILURE_EVENT');
    assert.equal(records[1].event_id, failure.event_id);

    const recovered = ledger.recoverCheckpoint();

    assert.equal(recovered.valid, true);
    assert.equal(recovered.v2_status, 'VERIFIED');
    assert.equal(recovered.v2_lines, 2);
  });
});

test('lifecycle state reads occur while the cross-process lock is held', async () => {
  await isolatedLedger(({ ledger, ledgerPath }) => {
    const requested = ledger.createApproval({
      objective: 'Verify lifecycle lock boundary'
    });

    ledger.decide(requested.approval_id, 'APPROVED', 'isolated-test-owner');

    const originalRead = fs.readFileSync;
    let authorizationReadLocked = false;

    fs.readFileSync = function (file, ...args) {
      if (path.resolve(String(file)) === path.resolve(ledgerPath)) {
        authorizationReadLocked = fs.existsSync(ledgerPath + '.lock');
      }
      return originalRead.call(fs, file, ...args);
    };

    try {
      ledger.authorizeExecution(requested.approval_id, 'isolated-test-owner');
    } finally {
      fs.readFileSync = originalRead;
    }

    assert.equal(
      authorizationReadLocked,
      true,
      'Authorization state must be read while holding the ledger lock'
    );

    let completionReadLocked = false;

    fs.readFileSync = function (file, ...args) {
      if (path.resolve(String(file)) === path.resolve(ledgerPath)) {
        completionReadLocked = fs.existsSync(ledgerPath + '.lock');
      }
      return originalRead.call(fs, file, ...args);
    };

    try {
      ledger.markExecutionPerformed(
        requested.approval_id,
        'isolated-test-tool',
        { status: 'executed' }
      );
    } finally {
      fs.readFileSync = originalRead;
    }

    assert.equal(
      completionReadLocked,
      true,
      'Completion state must be read while holding the ledger lock'
    );
  });
});

test('competing Node processes cannot consume one authorization twice', async () => {
  await isolatedLedger(async ({ ledger, ledgerPath }) => {
    const { spawn } = require('node:child_process');

    const requested = ledger.createApproval({
      objective: 'Cross-process single-use authorization test'
    });

    ledger.decide(
      requested.approval_id,
      'APPROVED',
      'isolated-test-owner'
    );

    ledger.authorizeExecution(
      requested.approval_id,
      'isolated-test-owner'
    );

    const worker = String.raw`
      const ledger = require(process.env.NIA_TEST_MODULE);
      process.stdout.write('READY\n');
      process.stdin.once('data', () => {
        try {
          const event = ledger.markExecutionPerformed(
            process.env.NIA_TEST_APPROVAL,
            'isolated-concurrent-tool',
            { status: 'executed' }
          );
          process.stdout.write(JSON.stringify({
            outcome: 'success',
            event_id: event.event_id
          }) + '\n');
        } catch (error) {
          process.stdout.write(JSON.stringify({
            outcome: 'error',
            code: error.code || null,
            statusCode: error.statusCode || null
          }) + '\n');
        }
      });
    `;

    function startWorker() {
      const child = spawn(process.execPath, ['-e', worker], {
        env: {
          ...process.env,
          NIA_APPROVAL_LEDGER: ledgerPath,
          NIA_TEST_MODULE: MODULE,
          NIA_TEST_APPROVAL: requested.approval_id
        },
        stdio: ['pipe', 'pipe', 'pipe']
      });

      let output = '';
      let errors = '';

      child.stdout.setEncoding('utf8');
      child.stderr.setEncoding('utf8');
      child.stdout.on('data', chunk => { output += chunk; });
      child.stderr.on('data', chunk => { errors += chunk; });

      const ready = new Promise((resolve, reject) => {
        const timeout = setTimeout(
          () => reject(new Error('Worker readiness timeout: ' + errors)),
          10000
        );

        child.stdout.on('data', () => {
          if (output.includes('READY\n')) {
            clearTimeout(timeout);
            resolve();
          }
        });

        child.once('error', error => {
          clearTimeout(timeout);
          reject(error);
        });
      });

      const closed = new Promise((resolve, reject) => {
        child.once('close', code => {
          if (code !== 0) {
            reject(new Error(
              'Worker exited ' + code + ': ' + errors + '\n' + output
            ));
            return;
          }

          const lines = output.trim().split('\n');
          const resultLine = lines[lines.length - 1];

          try {
            resolve(JSON.parse(resultLine));
          } catch (error) {
            reject(new Error(
              'Invalid worker output: ' + output + '\n' + errors
            ));
          }
        });
      });

      return { child, ready, closed };
    }

    const workers = [startWorker(), startWorker()];

    try {
      await Promise.all(workers.map(item => item.ready));

      for (const item of workers) {
        item.child.stdin.end('GO\n');
      }

      const results = await Promise.all(
        workers.map(item => item.closed)
      );

      assert.equal(
        results.filter(item => item.outcome === 'success').length,
        1,
        'Exactly one process must consume the authorization'
      );

      assert.equal(
        results.filter(
          item =>
            item.outcome === 'error' &&
            (
              item.statusCode === 409 ||
              item.code === 'APPROVAL_LEDGER_LOCKED'
            )
        ).length,
        1,
        'The second process must be rejected by the lock or consumed state'
      );

      const performed = ledger.readAll().filter(
        event =>
          event.type === 'EXECUTION_PERFORMED' &&
          event.approval_id === requested.approval_id
      );

      assert.equal(performed.length, 1);
    } finally {
      for (const item of workers) {
        if (item.child.exitCode === null) item.child.kill();
      }
    }
  });
});
