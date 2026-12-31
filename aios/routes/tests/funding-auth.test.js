"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const express = require("express");
const { requireOwnerAuth } = require("../../../owner-auth-middleware");

test("Funding decision and radar routes require owner authentication", async () => {
  const serverSource = fs.readFileSync(path.resolve("server-watson.js"), "utf8");
  const guard = 'app.use("/api/funding", requireOwnerAuth);';
  const radarMount = 'app.use("/api/funding", require("./funding-engine/capital-radar-api"));';
  const decisionMount = 'loadRoute("./funding/funding-api", "/api/funding");';

  assert.ok(serverSource.includes(guard), "Funding owner-auth guard must exist");
  assert.ok(
    serverSource.indexOf(guard) < serverSource.indexOf(radarMount),
    "Funding guard must precede the capital radar mount"
  );
  assert.ok(
    serverSource.indexOf(guard) < serverSource.indexOf(decisionMount),
    "Funding guard must precede the funding decision mount"
  );

  const enginePath = require.resolve("../../../funding/funding-decision-engine");
  const apiPath = require.resolve("../../../funding/funding-api");
  const previousEngine = require.cache[enginePath];
  const previousApi = require.cache[apiPath];
  const previousToken = process.env.NIA_OWNER_AUTH_TOKEN;

  let server;

  try {
    delete require.cache[apiPath];

    require.cache[enginePath] = {
      id: enginePath,
      filename: enginePath,
      loaded: true,
      exports: {
        fundingDecision: () => ({
          system: "ISOLATED TEST ENGINE",
          recommendation: { action: "TEST ONLY" },
          grantPipeline: { totalFundingRequested: 123456 }
        })
      }
    };

    process.env.NIA_OWNER_AUTH_TOKEN = "test-only-owner-token";

    const fundingRouter = require(apiPath);
    const app = express();
    app.use("/api/funding", requireOwnerAuth);
    app.use("/api/funding", fundingRouter);

    server = await new Promise((resolve, reject) => {
      const instance = app.listen(0, "127.0.0.1", () => resolve(instance));
      instance.once("error", reject);
    });

    const url = `http://127.0.0.1:${server.address().port}/api/funding/decision`;

    const denied = await fetch(url);
    assert.equal(denied.status, 401);
    assert.equal((await denied.json()).error, "OWNER_AUTH_REQUIRED");

    const allowed = await fetch(url, {
      headers: { Authorization: "Bearer test-only-owner-token" }
    });

    assert.equal(allowed.status, 200);
    const body = await allowed.json();
    assert.equal(body.system, "ISOLATED TEST ENGINE");
    assert.equal(body.grantPipeline.totalFundingRequested, 123456);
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
