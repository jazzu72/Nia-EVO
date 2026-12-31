"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const fs = require("node:fs");
const path = require("node:path");
const { once } = require("node:events");
const { requireOwnerAuth } = require("../../../owner-auth-middleware");

const TEST_TOKEN = "phase3-isolated-test-token";
const previousToken = process.env.NIA_OWNER_AUTH_TOKEN;
process.env.NIA_OWNER_AUTH_TOKEN = TEST_TOKEN;

function installStubs(entries) {
  const saved = [];
  for (const [file, exports] of entries) {
    const id = require.resolve(file);
    saved.push([id, require.cache[id]]);
    require.cache[id] = { id, filename: id, loaded: true, exports };
  }
  return () => {
    for (const [id, previous] of saved.reverse()) {
      delete require.cache[id];
      if (previous) require.cache[id] = previous;
    }
  };
}

async function withRouter(relativePath, stubs, run) {
  const id = require.resolve(relativePath);
  const previous = require.cache[id];
  delete require.cache[id];
  const restoreStubs = installStubs(stubs);
  try {
    const router = require(id);
    await run(router);
  } finally {
    delete require.cache[id];
    if (previous) require.cache[id] = previous;
    restoreStubs();
  }
}

async function withServer(configure, run) {
  const app = express();
  app.use(express.json());
  configure(app);

  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");

  try {
    const address = server.address();
    await run(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}

async function request(base, method, route, authenticated = false, body) {
  const headers = {};
  if (body !== undefined) headers["content-type"] = "application/json";
  if (authenticated) headers.authorization = `Bearer ${TEST_TOKEN}`;

  return fetch(base + route, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body)
  });
}

test("Phase 3 owner guards: AI tools, grants, CEO, RSS and commercial", async t => {
  const serverSource = fs.readFileSync("server-watson.js", "utf8");

  await t.test("server mounts guards before protected routers and direct tool status", () => {
    const checks = [
      ["NIA_AI_TOOLS_OWNER_GUARD_V1", 'app.use("/api/aios/tools", require("./aios/routes/tool-api"));'],
      ["NIA_GRANTS_OWNER_GUARD_V1", 'loadRoute("./grants-engine/grant-api", "/api/grants");'],
      ["NIA_CEO_OWNER_GUARD_V1", 'loadRoute("./ceo/grant-dashboard-api", "/api/ceo/dashboard");']
    ];

    for (const [marker, mount] of checks) {
      const guardIndex = serverSource.indexOf(marker);
      const mountIndex = serverSource.indexOf(mount);
      assert.notEqual(guardIndex, -1, `missing ${marker}`);
      assert.notEqual(mountIndex, -1, `missing ${mount}`);
      assert.ok(guardIndex < mountIndex, `${marker} must precede its router`);
    }

    const aiGuard = serverSource.indexOf('app.use("/api/aios/tools", requireOwnerAuth)');
    const directStatus = serverSource.indexOf('app.get("/api/aios/tools/status"');
    assert.ok(aiGuard !== -1 && directStatus !== -1 && aiGuard < directStatus);
  });

  await t.test("AI tools reject unauthenticated calls and preserve owner access", async () => {
    let decisionCalls = 0;
    let intelligenceCalls = 0;

    const stubs = [
      ["../../../aios/tools/register-business-tools", { list: () => [{ name: "test-tool" }] }],
      ["../../../aios/core/decision-engine", {
        decide: async () => { decisionCalls++; return { decision: "TEST_ONLY" }; }
      }],
      ["../../../aios/providers/intelligence-hub", {
        collect: async () => { intelligenceCalls++; return { source: "TEST_ONLY" }; }
      }],
      ["../../../aios/tools/tool-fabric", { list: () => [{ name: "intelligence_snapshot" }] }],
      ["../../../aios/providers/credential-router", { configured: () => [] }],
      ["../../../aios/governor/action-gate", {}]
    ];

    await withRouter("../tool-api.js", stubs, async router => {
      await withServer(app => {
        app.use("/api/aios/tools", requireOwnerAuth);
        app.use("/api/aios/tools", router);
        app.get("/api/aios/tools/status", (_req, res) => res.json({ ok: true }));
      }, async base => {
        assert.equal((await request(base, "GET", "/api/aios/tools")).status, 401);
        assert.equal((await request(base, "POST", "/api/aios/tools/reason", false, { objective: "test" })).status, 401);
        assert.equal((await request(base, "POST", "/api/aios/tools/intelligence", false, {})).status, 401);
        assert.equal((await request(base, "GET", "/api/aios/tools/status")).status, 401);

        const reason = await request(base, "POST", "/api/aios/tools/reason", true, { objective: "test" });
        assert.equal(reason.status, 200);
        assert.equal((await reason.json()).decision, "TEST_ONLY");

        const intelligence = await request(base, "POST", "/api/aios/tools/intelligence", true, {});
        assert.equal(intelligence.status, 200);
        assert.equal((await intelligence.json()).source, "TEST_ONLY");

        assert.equal((await request(base, "GET", "/api/aios/tools/status", true)).status, 200);
      });
    });

    assert.equal(decisionCalls, 1);
    assert.equal(intelligenceCalls, 1);
  });

  await t.test("grant reads and preparation require owner authentication", async () => {
    const stubs = [
      ["../../../grants-engine/grant-acquisition-engine", { scan: () => [{ id: "fixture-grant" }], createApplications: () => [] }],
      ["../../../grants-engine/grant-document-generator", { generate: () => ({}), dashboard: () => [] }],
      ["../../../grants-engine/submission-tracker", { dashboard: () => [] }],
      ["../../../grants-engine/grant-pdf-export", { exportPDF: async () => "fixture.pdf" }]
    ];

    await withRouter("../../../grants-engine/grant-api.js", stubs, async router => {
      await withServer(app => {
        app.use("/api/grants", requireOwnerAuth);
        app.use("/api/grants", router);
      }, async base => {
        assert.equal((await request(base, "GET", "/api/grants/scan")).status, 401);
        assert.equal((await request(base, "GET", "/api/grants/submissions")).status, 401);
        assert.equal((await request(base, "POST", "/api/grants/prepare", false, {})).status, 401);

        const scan = await request(base, "GET", "/api/grants/scan", true);
        assert.equal(scan.status, 200);
        assert.equal((await scan.json()).grants[0].id, "fixture-grant");

        assert.equal((await request(base, "GET", "/api/grants/submissions", true)).status, 200);
      });
    });
  });

  await t.test("CEO decision is authenticated POST-only and invokes stubbed engines", async () => {
    const calls = { orchestrate: 0, submission: 0, action: 0 };
    const stubs = [
      ["../../../grants-engine/funding-orchestrator", {
        orchestrate: () => { calls.orchestrate++; return { fixture: true }; }
      }],
      ["../../../grants-engine/submission-engine", {
        createSubmission: () => { calls.submission++; return { id: "fixture-submission" }; }
      }],
      ["../../../ceo/action-queue-engine", {
        createAction: () => { calls.action++; return { id: "fixture-action" }; }
      }]
    ];

    await withRouter("../../../ceo/decision-api.js", stubs, async router => {
      await withServer(app => {
        app.use("/api/ceo", requireOwnerAuth);
        app.use("/api/ceo/decision", router);
      }, async base => {
        assert.equal((await request(base, "POST", "/api/ceo/decision/decision", false, {})).status, 401);

        const oldGet = await request(base, "GET", "/api/ceo/decision/decision", true);
        assert.equal(oldGet.status, 404);
        assert.deepEqual(calls, { orchestrate: 0, submission: 0, action: 0 });

        const post = await request(base, "POST", "/api/ceo/decision/decision", true, {});
        assert.equal(post.status, 200);
        assert.equal((await post.json()).submissionPackage.id, "fixture-submission");
      });
    });

    assert.deepEqual(calls, { orchestrate: 1, submission: 1, action: 1 });
  });

  await t.test("RSS private endpoints require auth; health and feeds stay public", async () => {
    let ingests = 0;
    const stubs = [
      ["../../rss/rss-ingestor", {
        configuredSources: () => [],
        ingestAll: async () => { ingests++; return { fixture: true }; }
      }],
      ["../../rss/rss-publisher", { buildFeed: () => "<rss>fixture</rss>" }],
      ["../../rss/rss-store", { list: () => [{ category: "test" }] }]
    ];

    await withRouter("../../rss/rss-api.js", stubs, async router => {
      await withServer(app => {
        app.use("/api/rss", router);
      }, async base => {
        assert.equal((await request(base, "GET", "/api/rss/items")).status, 401);
        assert.equal((await request(base, "POST", "/api/rss/ingest", false, {})).status, 401);
        assert.equal(ingests, 0);

        assert.equal((await request(base, "GET", "/api/rss/health")).status, 200);
        assert.equal((await request(base, "GET", "/api/rss/feed.xml")).status, 200);
        assert.equal((await request(base, "GET", "/api/rss/feed/test.xml")).status, 200);

        assert.equal((await request(base, "GET", "/api/rss/items", true)).status, 200);
        assert.equal((await request(base, "POST", "/api/rss/ingest", true, {})).status, 200);
        assert.equal(ingests, 1);
      });
    });
  });

  await t.test("commercial customer lookup is private; public plans and health remain public", async () => {
    const previousStripeKey = process.env.STRIPE_SECRET_KEY;
    delete process.env.STRIPE_SECRET_KEY;

    const routeId = require.resolve("../../../commercial/index.js");
    const previousRoute = require.cache[routeId];
    delete require.cache[routeId];

    const customerFile = path.resolve("commercial/data/customers.json");
    const originalRead = fs.readFileSync;

    try {
      const router = require(routeId);

      await withServer(app => {
        app.use("/commercial", router);
      }, async base => {
        assert.equal((await request(base, "GET", "/commercial/customer/fixture")).status, 401);
        assert.equal((await request(base, "GET", "/commercial/plans")).status, 200);
        assert.equal((await request(base, "GET", "/commercial/health")).status, 200);

        fs.readFileSync = function(file, ...args) {
          if (path.resolve(String(file)) === customerFile) {
            return JSON.stringify({ fixture: { id: "fixture", label: "TEST_ONLY" } });
          }
          return originalRead.call(this, file, ...args);
        };

        try {
          const customer = await request(base, "GET", "/commercial/customer/fixture", true);
          assert.equal(customer.status, 200);
          assert.equal((await customer.json()).customer.label, "TEST_ONLY");
        } finally {
          fs.readFileSync = originalRead;
        }
      });
    } finally {
      fs.readFileSync = originalRead;
      delete require.cache[routeId];
      if (previousRoute) require.cache[routeId] = previousRoute;
      if (previousStripeKey !== undefined) process.env.STRIPE_SECRET_KEY = previousStripeKey;
      else delete process.env.STRIPE_SECRET_KEY;
    }
  });
});

test.after(() => {
  if (previousToken !== undefined) process.env.NIA_OWNER_AUTH_TOKEN = previousToken;
  else delete process.env.NIA_OWNER_AUTH_TOKEN;
});
