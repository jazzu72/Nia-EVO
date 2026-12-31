'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const path = require('node:path');

const routePath = require.resolve('../nia-chat');
const dependencyPaths = {
  llm: require.resolve('../../../tools/llm'),
  gate: require.resolve('../../../tools/autonomy-gate'),
  warhol: require.resolve('../../design/warhol-identity-metrics'),
  engine: require.resolve('../../capital/parallel-capital-engine'),
  runtime: require.resolve('../../../memory/shared-memory/owner-runtime'),
  pool: require.resolve('../../../memory/shared-memory/postgres-pool'),
  adapter: require.resolve('../../../memory/shared-memory/conversation-adapter'),
};

const originalEnv = {
  password: process.env.NIA_MEMORY_KEY_PASSWORD,
  backend: process.env.NIA_MEMORY_STORAGE_BACKEND,
};

function setEnv(name, value) {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

async function withIsolatedRoute(config, callback) {
  const previous = new Map(
    Object.values(dependencyPaths).concat(routePath)
      .map(id => [id, require.cache[id]])
  );

  const calls = {
    runtimeOptions: [],
    runtimeClose: 0,
    poolCreate: 0,
    poolEnd: 0,
    adapterCreate: 0,
    records: [],
  };

  const fakePool = {
    end: async () => { calls.poolEnd += 1; },
  };

  const fakeRuntime = {
    close: () => { calls.runtimeClose += 1; },
  };

  const mocks = [
    [dependencyPaths.llm, {
      generate: async () => ({
        text: 'Isolated lifecycle test response',
        generator: 'test',
        fallback: true,
      }),
    }],
    [dependencyPaths.gate, {
      loadConfig: () => ({ mode: 'test' }),
    }],
    [dependencyPaths.warhol, {
      evaluateIdentityArtifact: () => null,
      summarizeForPrompt: () => '',
    }],
    [dependencyPaths.engine, {}],
    [dependencyPaths.runtime, {
      createOwnerMemoryRuntime: async options => {
        calls.runtimeOptions.push(options);
        if (config.runtimeFailure) throw new Error('TEST_RUNTIME_START_FAILURE');
        return fakeRuntime;
      },
    }],
    [dependencyPaths.pool, {
      createPostgresPool: () => {
        calls.poolCreate += 1;
        if (config.poolFailure) throw new Error('TEST_POOL_START_FAILURE');
        return fakePool;
      },
    }],
    [dependencyPaths.adapter, {
      createConversationMemoryAdapter: () => {
        calls.adapterCreate += 1;
        if (config.adapterFailure) throw new Error('TEST_ADAPTER_START_FAILURE');
        return {
          buildMemoryBlock: async () => 'isolated historical memory',
          recordTurn: async (...args) => { calls.records.push(args); },
        };
      },
    }],
  ];

  let server;
  let router;

  try {
    for (const [id, exports] of mocks) {
      require.cache[id] = {
        id,
        filename: id,
        loaded: true,
        exports,
      };
    }

    delete require.cache[routePath];
    router = require('../nia-chat');

    const app = express();
    app.use(express.json());
    app.use((req, res, next) => {
      req.ownerAuthenticated = true;
      next();
    });
    app.use('/api/nia', router);

    server = app.listen(0, '127.0.0.1');
    await new Promise((resolve, reject) => {
      server.once('listening', resolve);
      server.once('error', reject);
    });

    const url = `http://127.0.0.1:${server.address().port}/api/nia/chat`;

    await callback({
      calls,
      router,
      request: body => fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      }),
    });
  } finally {
    if (server) {
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
    }

    if (router && typeof router.closeMemory === 'function') {
      await router.closeMemory().catch(() => {});
    }

    for (const id of Object.keys(dependencyPaths).map(k => dependencyPaths[k]).concat(routePath)) {
      delete require.cache[id];
      if (previous.get(id)) require.cache[id] = previous.get(id);
    }

    setEnv('NIA_MEMORY_KEY_PASSWORD', originalEnv.password);
    setEnv('NIA_MEMORY_STORAGE_BACKEND', originalEnv.backend);
  }
}

test('filesystem backend remains the default and repeated shutdown is safe', async () => {
  setEnv('NIA_MEMORY_KEY_PASSWORD', 'isolated-test-password-0123456789');
  setEnv('NIA_MEMORY_STORAGE_BACKEND', undefined);

  await withIsolatedRoute({}, async ({ calls, router, request }) => {
    const response = await request({ message: 'test file backend default' });
    const body = await response.json();

    assert.equal(response.status, 200);
    assert.equal(body.ok, true);
    assert.equal(calls.runtimeOptions.length, 1);
    assert.equal(calls.runtimeOptions[0].storageBackend, 'file');
    assert.equal(typeof calls.runtimeOptions[0].storageDir, 'string');
    assert.equal(
      calls.runtimeOptions[0].storageDir,
      path.join(__dirname, '..', '..', '..', 'runtime', 'memory', 'shared')
    );
    assert.equal(calls.poolCreate, 0);
    assert.equal(calls.adapterCreate, 1);
    assert.equal(calls.records.length, 2);

    await router.closeMemory();
    await router.closeMemory();

    assert.equal(calls.runtimeClose, 1);
    assert.equal(calls.poolEnd, 0);

    console.log('PASS: filesystem backend remains the default');
    console.log('PASS: default backend does not create a PostgreSQL pool');
    console.log('PASS: repeated memory shutdown closes runtime exactly once');
  });
});

test('PostgreSQL startup failure closes the created pool', async () => {
  setEnv('NIA_MEMORY_KEY_PASSWORD', 'isolated-test-password-0123456789');
  setEnv('NIA_MEMORY_STORAGE_BACKEND', 'postgres');

  await withIsolatedRoute({ runtimeFailure: true }, async ({ calls, request }) => {
    const response = await request({ message: 'test startup failure cleanup' });
    const body = await response.json();

    assert.equal(response.status, 503);
    assert.equal(body.ok, false);
    assert.equal(body.error, 'encrypted_memory_unavailable');
    assert.equal(calls.poolCreate, 1);
    assert.equal(calls.runtimeOptions.length, 1);
    assert.equal(calls.runtimeOptions[0].storageBackend, 'postgres');
    assert.equal(calls.poolEnd, 1);
    assert.equal(calls.runtimeClose, 0);
    assert.equal(calls.adapterCreate, 0);

    console.log('PASS: PostgreSQL runtime startup failure returns HTTP 503');
    console.log('PASS: failed startup closes its newly created pool');
  });
});

test('adapter startup failure closes runtime and PostgreSQL pool', async () => {
  setEnv('NIA_MEMORY_KEY_PASSWORD', 'isolated-test-password-0123456789');
  setEnv('NIA_MEMORY_STORAGE_BACKEND', 'postgres');

  await withIsolatedRoute({ adapterFailure: true }, async ({ calls, request }) => {
    const response = await request({ message: 'test adapter failure cleanup' });
    const body = await response.json();

    assert.equal(response.status, 503);
    assert.equal(body.error, 'encrypted_memory_unavailable');
    assert.equal(calls.runtimeClose, 1);
    assert.equal(calls.poolEnd, 1);
    assert.equal(calls.adapterCreate, 1);

    console.log('PASS: adapter startup failure closes runtime and pool');
  });
});

test('server shutdown stops scheduler, drains HTTP, then closes memory', () => {
  const fs = require('node:fs');
  const serverSource = fs.readFileSync(
    path.join(__dirname, '..', '..', '..', 'server-watson.js'),
    'utf8'
  );

  const schedulerStop = serverSource.indexOf(
    'require("./aios/design/scheduler").stop()'
  );
  const httpClose = serverSource.indexOf('httpServer.close((serverError)');
  const memoryClose = serverSource.indexOf('await niaChatRoute.closeMemory()');

  assert.notEqual(schedulerStop, -1, 'scheduler stop must be present');
  assert.notEqual(httpClose, -1, 'HTTP server close must be present');
  assert.notEqual(memoryClose, -1, 'memory close must be present');
  assert.ok(schedulerStop < httpClose, 'scheduler must stop before HTTP drain');
  assert.ok(httpClose < memoryClose, 'memory must close after HTTP drain');
  assert.match(serverSource, /process\.once\("SIGTERM"/);
  assert.match(serverSource, /process\.once\("SIGINT"/);

  console.log('PASS: scheduler stops before HTTP drain');
  console.log('PASS: encrypted memory closes after HTTP drain');
  console.log('PASS: SIGTERM and SIGINT handlers are registered');
});
