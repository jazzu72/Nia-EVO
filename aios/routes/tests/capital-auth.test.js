"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const express = require("express");
const { requireOwnerAuth } = require("../../../owner-auth-middleware");

test("Capital hunt and summary require owner authentication while health stays public", async () => {
  const apiPath = require.resolve("../capital-api");
  const enginePath = require.resolve("../../capital/parallel-capital-engine");
  const previousApi = require.cache[apiPath];
  const previousEngine = require.cache[enginePath];
  const previousToken = process.env.NIA_OWNER_AUTH_TOKEN;
  let server;

  try {
    delete require.cache[apiPath];
    process.env.NIA_OWNER_AUTH_TOKEN = "test-only-owner-token";

    require.cache[enginePath] = {
      id: enginePath,
      filename: enginePath,
      loaded: true,
      exports: {
        lanes: ["grants"],
        getLiveCapitalSources: async () => ({}),
        discover: async () => ({
          ok: true,
          opportunities: [{ id: "TEST-OPPORTUNITY" }],
          summary: { total_opportunities: 1 },
          timestamp: "2026-11-22T00:00:00.000Z"
        })
      }
    };

    const router = require(apiPath);
    const app = express();
    app.use("/api/capital", router);

    server = await new Promise((resolve, reject) => {
      const instance = app.listen(0, "127.0.0.1", () => resolve(instance));
      instance.once("error", reject);
    });

    const base = "http://127.0.0.1:" + server.address().port + "/api/capital";

    const health = await fetch(base + "/health");
    assert.equal(health.status, 200, "health must remain public");

    for (const route of ["/hunt", "/summary"]) {
      const denied = await fetch(base + route);
      assert.equal(denied.status, 401, route + " must reject unauthenticated requests");
      assert.equal((await denied.json()).error, "OWNER_AUTH_REQUIRED");

      const allowed = await fetch(base + route, {
        headers: { Authorization: "Bearer test-only-owner-token" }
      });
      assert.equal(allowed.status, 200, route + " must remain available to owner");
      assert.equal((await allowed.json()).ok, true);
    }
  } finally {
    if (server) {
      await new Promise((resolve, reject) =>
        server.close(error => error ? reject(error) : resolve())
      );
    }
    if (previousToken === undefined) delete process.env.NIA_OWNER_AUTH_TOKEN;
    else process.env.NIA_OWNER_AUTH_TOKEN = previousToken;

    delete require.cache[apiPath];
    delete require.cache[enginePath];
    if (previousApi) require.cache[apiPath] = previousApi;
    if (previousEngine) require.cache[enginePath] = previousEngine;
  }
});
