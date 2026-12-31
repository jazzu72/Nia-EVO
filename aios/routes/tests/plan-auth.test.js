"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const express = require("express");
const { requireOwnerAuth } = require("../../../owner-auth-middleware");

test("Capital revenue plan requires owner authentication", async () => {
  const routePath = require.resolve("../plan-api");
  const enginePath = require.resolve("../../design/revenue-plan");
  const previousRoute = require.cache[routePath];
  const previousEngine = require.cache[enginePath];
  const previousToken = process.env.NIA_OWNER_AUTH_TOKEN;
  let server;

  try {
    delete require.cache[routePath];
    process.env.NIA_OWNER_AUTH_TOKEN = "test-only-owner-token";
    require.cache[enginePath] = {
      id: enginePath,
      filename: enginePath,
      loaded: true,
      exports: {
        buildPlan: async () => ({
          ok: true,
          test: true,
          expected_total: 12345
        })
      }
    };

    const router = require(routePath);
    const app = express();
    app.use("/api/capital/plan", requireOwnerAuth);
    app.use("/api/capital/plan", router);

    server = await new Promise((resolve, reject) => {
      const instance = app.listen(0, "127.0.0.1", () => resolve(instance));
      instance.once("error", reject);
    });

    const url = "http://127.0.0.1:" +
      server.address().port + "/api/capital/plan";

    const denied = await fetch(url);
    assert.equal(denied.status, 401);
    assert.equal((await denied.json()).error, "OWNER_AUTH_REQUIRED");

    const allowed = await fetch(url, {
      headers: { Authorization: "Bearer test-only-owner-token" }
    });
    assert.equal(allowed.status, 200);
    assert.equal((await allowed.json()).expected_total, 12345);
  } finally {
    if (server) {
      await new Promise((resolve, reject) =>
        server.close(error => error ? reject(error) : resolve())
      );
    }
    if (previousToken === undefined) delete process.env.NIA_OWNER_AUTH_TOKEN;
    else process.env.NIA_OWNER_AUTH_TOKEN = previousToken;

    delete require.cache[routePath];
    delete require.cache[enginePath];
    if (previousRoute) require.cache[routePath] = previousRoute;
    if (previousEngine) require.cache[enginePath] = previousEngine;
  }
});
