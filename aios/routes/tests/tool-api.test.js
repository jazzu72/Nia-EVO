'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');

test('execute-approved preserves critical execution-recording failure semantics', async () => {
  const modulePaths = [
    '../../../owner-auth-middleware',
    '../../tools/register-business-tools',
    '../../core/decision-engine',
    '../../providers/intelligence-hub',
    '../../governor/action-gate',
    '../../core/execution-coordinator',
    '../tool-api'
  ];

  const resolved = modulePaths.map(item => require.resolve(item));
  const previous = new Map(resolved.map(id => [id, require.cache[id]]));

  let coordinatorResult = {
    status: 'execution_recording_failed',
    critical: true,
    execution_performed: true,
    action_may_have_occurred: true,
    automatic_retry_permitted: false,
    manual_reconciliation_required: true,
    ledger_recording_status: 'UNKNOWN',
    recording_error: { code: 'APPROVAL_LEDGER_RECORDING_FAILED' }
  };

  const mocks = [
    { id: resolved[0], exports: { requireOwnerAuth: (req, res, next) => next() } },
    { id: resolved[1], exports: {} },
    { id: resolved[2], exports: {} },
    { id: resolved[3], exports: {} },
    { id: resolved[4], exports: {} },
    { id: resolved[5], exports: { run: async () => coordinatorResult } }
  ];

  let server;

  try {
    for (const mock of mocks) {
      require.cache[mock.id] = {
        id: mock.id,
        filename: mock.id,
        loaded: true,
        exports: mock.exports
      };
    }

    delete require.cache[resolved[6]];
    const router = require('../tool-api');
    const app = express();
    app.use(express.json());
    app.use('/tools', router);

    server = app.listen(0, '127.0.0.1');
    await new Promise((resolve, reject) => {
      server.once('listening', resolve);
      server.once('error', reject);
    });

    const url = `http://127.0.0.1:${server.address().port}/tools/execute-approved`;

    const request = () => fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ tool: 'mock_tool', approval_id: 'isolated-test' })
    });

    const failureResponse = await request();
    const failureBody = await failureResponse.json();

    assert.equal(failureResponse.status, 500);
    assert.equal(failureBody.ok, false);
    assert.equal(failureBody.status, 'execution_recording_failed');
    assert.equal(failureBody.critical, true);
    assert.equal(failureBody.execution_performed, true);
    assert.equal(failureBody.action_may_have_occurred, true);
    assert.equal(failureBody.automatic_retry_permitted, false);
    assert.equal(failureBody.manual_reconciliation_required, true);
    assert.equal(failureBody.ledger_recording_status, 'UNKNOWN');

    coordinatorResult = {
      status: 'executed',
      execution_performed: true,
      autonomous_execution: false
    };

    const successResponse = await request();
    const successBody = await successResponse.json();

    assert.equal(successResponse.status, 200);
    assert.equal(successBody.ok, true);
    assert.equal(successBody.status, 'executed');

    console.log('PASS: critical recording failure returns HTTP 500.');
    console.log('PASS: execution and no-retry fields are preserved.');
    console.log('PASS: normal execution response remains unchanged.');
  } finally {
    if (server) {
      server.closeAllConnections();
      await new Promise(resolve => server.close(() => resolve()));
    }

    for (const id of resolved) {
      delete require.cache[id];
      if (previous.get(id)) require.cache[id] = previous.get(id);
    }
  }
});
