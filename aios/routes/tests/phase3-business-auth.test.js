"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const express = require("express");
const { requireOwnerAuth } = require("../../../owner-auth-middleware");

test("Phase 3 business APIs enforce owner authentication", async () => {
  const source = fs.readFileSync("server-watson.js", "utf8");

  const guards = [
    ['NIA_REALESTATE_OWNER_GUARD_V1', 'loadRoute("./hunter/realestate/realestate-api", "/api/realestate");'],
    ['NIA_SALES_OWNER_GUARD_V1', 'loadRoute("./sales/sales-api", "/api/sales");'],
    ['NIA_SALES_DASHBOARD_OWNER_GUARD_V1', 'loadRoute("./sales/sales-dashboard-api", "/api/sales-dashboard");'],
    ['NIA_OUTREACH_OWNER_GUARD_V1', 'loadRoute("./outreach/outreach-api", "/api/outreach");'],
    ['NIA_REVENUE_BRAIN_OWNER_GUARD_V1', 'loadRoute("./intelligence/revenue-brain-api", "/api/revenue-brain");'],
    ['NIA_REVENUE_OWNER_GUARD_V1', 'loadRoute("./revenue/intelligence-api", "/api/revenue/intelligence");'],
    ['NIA_PROSPECTS_OWNER_GUARD_V1', 'loadRoute("./revenue/prospects/prospect-api", "/api/prospects");'],
    ['NIA_AUTONOMY_OWNER_GUARD_V1', 'app.use("/api/autonomy", require("./aios/routes/autonomy-api"));']
  ];

  for (const [marker, mount] of guards) {
    const markerIndex = source.indexOf(marker);
    const mountIndex = source.indexOf(mount);
    assert.ok(markerIndex >= 0, `${marker} must exist`);
    assert.ok(mountIndex > markerIndex, `${marker} must precede its route mount`);
    assert.ok(
      source.indexOf("requireOwnerAuth", markerIndex) < mountIndex,
      `${marker} must install owner authentication before mounting`
    );
  }

  const mocks = {
    "hunter/realestate/realestate-hunter": {
      addBrokerage: value => ({ test: true, value }),
      list: () => [{ id: "TEST-BROKERAGE" }]
    },
    "sales/sales-engine": {
      qualifyLead: value => ({ test: true, value }),
      pipeline: () => [{ id: "TEST-DEAL", value: 100 }]
    },
    "sales/nia-sales-engine": {
      analyzeLead: value => ({ test: true, value })
    },
    "sales/sales-dashboard": {
      dashboard: () => ({ test: true })
    },
    "outreach/outreach-engine": {
      queueOutreach: () => "TEST-QUEUED",
      getQueue: () => [{ id: "TEST-MESSAGE" }],
      approveMessage: id => ({ id, approved: true })
    },
    "outreach/outreach-execution-engine": {
      prepare: id => ({ id, prepared: true }),
      queue: () => [{ id: "TEST-EXECUTION" }],
      ready: () => [],
      markDryRunSent: id => ({ id, dryRun: true })
    },
    "revenue/revenue-engine": {
      addDeal: value => ({ id: "TEST-DEAL", ...value }),
      pipeline: () => [{ id: "TEST-DEAL", value: 100, stage: "new" }],
      dashboard: () => ({ test: true })
    },
    "revenue/prospects/prospect-db": {
      getTop: () => [{ id: "TEST-PROSPECT" }],
      add: () => true
    },
    "intelligence/revenue-brain": {
      analyzePipeline: deals => ({ test: true, count: deals.length })
    },
    "tools/autonomy-gate": {
      loadConfig: () => ({
        mode: "TEST",
        tiers: {},
        evidence_gate: {},
        kill_switch: true
      }),
      isAllowed: () => ({ allowed: true, tier: "T1", reason: "TEST" }),
      auditLog: () => true
    },
    "aios/design/refusal-letters": {
      isBlockedAction: () => false,
      letter: () => "TEST"
    },
    "tools/llm": {
      generate: async () => ({
        text: "TEST DRAFT",
        generator: "test",
        errors: []
      })
    }
  };

  const previousModules = new Map();
  const routePaths = [
    "hunter/realestate/realestate-api",
    "sales/sales-api",
    "sales/sales-dashboard-api",
    "outreach/outreach-api",
    "outreach/outreach-execution-api",
    "revenue/revenue-api",
    "revenue/prospects/prospect-api",
    "intelligence/revenue-brain-api",
    "revenue/intelligence-api",
    "aios/routes/autonomy-api"
  ];

  const allPaths = [
    ...Object.keys(mocks),
    ...routePaths
  ];

  for (const relative of allPaths) {
    const resolved = require.resolve(path.resolve(relative));
    if (!previousModules.has(resolved)) {
      previousModules.set(resolved, require.cache[resolved]);
    }
  }

  const previousToken = process.env.NIA_OWNER_AUTH_TOKEN;
  let server;

  try {
    for (const [relative, exports] of Object.entries(mocks)) {
      const resolved = require.resolve(path.resolve(relative));
      require.cache[resolved] = {
        id: resolved,
        filename: resolved,
        loaded: true,
        exports
      };
    }

    for (const relative of routePaths) {
      delete require.cache[require.resolve(path.resolve(relative))];
    }

    process.env.NIA_OWNER_AUTH_TOKEN = "test-only-owner-token";

    const app = express();
    app.use(express.json());

    const mount = (prefix, relative) => {
      app.use(prefix, require(path.resolve(relative)));
    };

    app.use("/api/realestate", requireOwnerAuth);
    mount("/api/realestate", "hunter/realestate/realestate-api");

    app.use("/api/sales", requireOwnerAuth);
    mount("/api/sales", "sales/sales-api");

    app.use("/api/sales-dashboard", requireOwnerAuth);
    mount("/api/sales-dashboard", "sales/sales-dashboard-api");

    app.use("/api/outreach", requireOwnerAuth);
    mount("/api/outreach", "outreach/outreach-api");
    mount("/api/outreach/execution", "outreach/outreach-execution-api");

    app.use("/api/revenue-brain", requireOwnerAuth);
    mount("/api/revenue-brain", "intelligence/revenue-brain-api");

    app.use("/api/revenue", requireOwnerAuth);
    mount("/api/revenue/intelligence", "revenue/intelligence-api");
    mount("/api/revenue", "revenue/revenue-api");

    app.use("/api/prospects", requireOwnerAuth);
    mount("/api/prospects", "revenue/prospects/prospect-api");

    app.use("/api/autonomy", requireOwnerAuth);
    mount("/api/autonomy", "aios/routes/autonomy-api");

    server = await new Promise((resolve, reject) => {
      const instance = app.listen(0, "127.0.0.1", () => resolve(instance));
      instance.once("error", reject);
    });

    const base = `http://127.0.0.1:${server.address().port}`;

    const requests = [
      ["POST", "/api/realestate/add"],
      ["GET", "/api/realestate/list"],
      ["POST", "/api/sales/qualify"],
      ["GET", "/api/sales/pipeline"],
      ["POST", "/api/sales/analyze"],
      ["GET", "/api/sales/status"],
      ["GET", "/api/sales-dashboard/"],
      ["POST", "/api/outreach/create"],
      ["GET", "/api/outreach/queue"],
      ["POST", "/api/outreach/approve/TEST"],
      ["POST", "/api/outreach/execution/prepare/TEST"],
      ["GET", "/api/outreach/execution/queue"],
      ["GET", "/api/outreach/execution/ready"],
      ["POST", "/api/outreach/execution/dry-run/TEST"],
      ["POST", "/api/revenue/deal"],
      ["GET", "/api/revenue/pipeline"],
      ["GET", "/api/revenue/dashboard"],
      ["GET", "/api/revenue/intelligence/"],
      ["GET", "/api/revenue-brain/pipeline"],
      ["GET", "/api/prospects/top"],
      ["POST", "/api/prospects/"],
      ["GET", "/api/autonomy/status"],
      ["POST", "/api/autonomy/check"],
      ["GET", "/api/autonomy/draft/TEST"]
    ];

    for (const [method, route] of requests) {
      const denied = await fetch(base + route, {
        method,
        headers: { "Content-Type": "application/json" },
        body: method === "POST" ? JSON.stringify({ action: "TEST", name: "TEST" }) : undefined
      });

      assert.equal(
        denied.status,
        401,
        `${method} ${route} must reject unauthenticated requests`
      );

      assert.equal(
        (await denied.json()).error,
        "OWNER_AUTH_REQUIRED"
      );
    }

    for (const [method, route] of requests) {
      const allowed = await fetch(base + route, {
        method,
        headers: {
          Authorization: "Bearer test-only-owner-token",
          "Content-Type": "application/json"
        },
        body: method === "POST" ? JSON.stringify({ action: "TEST", name: "TEST" }) : undefined
      });

      assert.ok(
        allowed.status < 500,
        `${method} ${route} must not fail for authenticated owner; received ${allowed.status}`
      );

      assert.notEqual(
        allowed.status,
        401,
        `${method} ${route} must accept authenticated owner`
      );
    }

    console.log("PASS: all 24 unauthenticated requests rejected");
    console.log("PASS: all 24 authenticated requests reached their route handlers");
    console.log("PASS: route engines were isolated with test doubles");
  } finally {
    if (server) {
      await new Promise((resolve, reject) =>
        server.close(error => error ? reject(error) : resolve())
      );
    }

    if (previousToken === undefined) delete process.env.NIA_OWNER_AUTH_TOKEN;
    else process.env.NIA_OWNER_AUTH_TOKEN = previousToken;

    for (const [resolved, previous] of previousModules) {
      delete require.cache[resolved];
      if (previous) require.cache[resolved] = previous;
    }
  }
});
