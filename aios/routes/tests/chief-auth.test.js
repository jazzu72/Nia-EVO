"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const express = require("express");
const { requireOwnerAuth } = require("../../../owner-auth-middleware");

test("Chief API requires owner authentication", async () => {
  const serverFile = path.resolve("server-watson.js");
  const serverSource = fs.readFileSync(serverFile, "utf8");
  const guard = 'app.use("/api/chief", requireOwnerAuth);';
  const mount = 'loadRoute("./chief-of-staff/chief-api", "/api/chief");';

  assert.ok(serverSource.includes(guard), "Chief auth guard must exist");
  assert.ok(
    serverSource.indexOf(guard) < serverSource.indexOf(mount),
    "Chief auth guard must precede the router mount"
  );

  const enginePath = require.resolve("../../../chief-of-staff/chief-engine");
  const apiPath = require.resolve("../../../chief-of-staff/chief-api");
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
        generateBriefing: () => ({ status: "TEST_BRIEFING" })
      }
    };

    process.env.NIA_OWNER_AUTH_TOKEN = "test-only-owner-token";

    const chiefRouter = require(apiPath);
    const app = express();

    app.use("/api/chief", requireOwnerAuth);
    app.use("/api/chief", chiefRouter);

    server = await new Promise((resolve, reject) => {
      const instance = app.listen(0, "127.0.0.1", () => resolve(instance));
      instance.once("error", reject);
    });

    const url = `http://127.0.0.1:${server.address().port}/api/chief/briefing`;

    const denied = await fetch(url);
    assert.equal(denied.status, 401);
    assert.equal((await denied.json()).error, "OWNER_AUTH_REQUIRED");

    const allowed = await fetch(url, {
      headers: { Authorization: "Bearer test-only-owner-token" }
    });

    assert.equal(allowed.status, 200);
    assert.deepEqual(await allowed.json(), { status: "TEST_BRIEFING" });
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
