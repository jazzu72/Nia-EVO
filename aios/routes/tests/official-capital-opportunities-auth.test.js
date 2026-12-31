"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const express = require("express");
const { requireOwnerAuth } = require("../../../owner-auth-middleware");

test("Official capital opportunities remains protected by global owner guard", async () => {
  const serverSource = fs.readFileSync(
    path.resolve("server-watson.js"),
    "utf8"
  );
  const guard = 'app.use("/api/owner", requireOwnerAuth);';
  const registration = `require('./aios/routes/official-capital-opportunities-api')(app);`;

  assert.ok(serverSource.includes(guard), "global owner guard must exist");
  assert.ok(serverSource.includes(registration), "official route registration must exist");
  assert.ok(
    serverSource.indexOf(guard) < serverSource.indexOf(registration),
    "global owner guard must precede official route registration"
  );

  const routePath = require.resolve("../official-capital-opportunities-api");
  const previousRoute = require.cache[routePath];
  const previousToken = process.env.NIA_OWNER_AUTH_TOKEN;
  const originalReadFileSync = fs.readFileSync;
  const fixturePath = path.resolve(
    "data/funding/official-capital-opportunities.json"
  );
  const fixture = {
    mode: "TEST",
    version: "test-v1",
    organization: "Test Organization",
    operatingState: "TEST",
    opportunities: [
      {
        id: "TEST-OPPORTUNITY",
        status: "OPEN",
        fit: "HIGH_POTENTIAL",
        applicationReady: true,
        submissionReady: false
      }
    ],
    ownerControls: {
      ownerApprovalRequired: true,
      automatedSubmission: false
    }
  };
  let server;

  try {
    delete require.cache[routePath];
    process.env.NIA_OWNER_AUTH_TOKEN = "test-only-owner-token";

    fs.readFileSync = function (file, ...args) {
      if (path.resolve(String(file)) === fixturePath) {
        return JSON.stringify(fixture);
      }
      return originalReadFileSync.call(this, file, ...args);
    };

    const register = require(routePath);
    const app = express();

    app.use("/api/owner", requireOwnerAuth);
    register(app);

    server = await new Promise((resolve, reject) => {
      const instance = app.listen(0, "127.0.0.1", () => resolve(instance));
      instance.once("error", reject);
    });

    const url = "http://127.0.0.1:" +
      server.address().port +
      "/api/owner/funding/official-capital-opportunities";

    const denied = await fetch(url);
    assert.equal(denied.status, 401);
    assert.equal((await denied.json()).error, "OWNER_AUTH_REQUIRED");

    const allowed = await fetch(url, {
      headers: {
        Authorization: "Bearer test-only-owner-token"
      }
    });

    assert.equal(allowed.status, 200);
    const body = await allowed.json();
    assert.equal(body.ok, true);
    assert.equal(body.opportunities[0].id, "TEST-OPPORTUNITY");
    assert.equal(body.safety.ownerApprovalRequired, true);
  } finally {
    if (server) {
      await new Promise((resolve, reject) =>
        server.close(error => error ? reject(error) : resolve())
      );
    }

    fs.readFileSync = originalReadFileSync;

    if (previousToken === undefined) {
      delete process.env.NIA_OWNER_AUTH_TOKEN;
    } else {
      process.env.NIA_OWNER_AUTH_TOKEN = previousToken;
    }

    delete require.cache[routePath];
    if (previousRoute) require.cache[routePath] = previousRoute;
  }
});
