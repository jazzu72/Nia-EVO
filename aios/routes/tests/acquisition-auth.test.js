"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const express = require("express");
const { requireOwnerAuth } = require("../../../owner-auth-middleware");

test("Acquisition read endpoints require owner authentication", async () => {
  const serverSource = fs.readFileSync(path.resolve("server-watson.js"), "utf8");
  const guard = 'app.use("/api/acquisition", requireOwnerAuth);';
  const mount = 'app.use("/api/acquisition", require("./acquisition/acquisition-api"));';
  const secondMount = 'loadRoute("./acquisition/acquisition-api", "/api/acquisition");';

  assert.ok(serverSource.includes(guard), "Acquisition owner-auth guard must exist");
  assert.ok(
    serverSource.indexOf(guard) < serverSource.indexOf(mount),
    "Acquisition guard must precede the first router mount"
  );
  assert.ok(
    serverSource.indexOf(guard) < serverSource.indexOf(secondMount),
    "Acquisition guard must precede the second router mount"
  );

  const enginePath = require.resolve("../../../revenue/acquisition/acquisition-engine");
  const discoveryPath = require.resolve("../../../acquisition/lead-acquisition-engine");
  const apiPath = require.resolve("../../../acquisition/acquisition-api");

  const previousEngine = require.cache[enginePath];
  const previousDiscovery = require.cache[discoveryPath];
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
        topProspects: () => [{
          id: "TEST-PROSPECT",
          name: "Isolated Test Prospect",
          score: 80,
          priority: "WARM",
          estimatedValue: 1200
        }],
        classifyScore: () => "WARM"
      }
    };

    require.cache[discoveryPath] = {
      id: discoveryPath,
      filename: discoveryPath,
      loaded: true,
      exports: {
        acquire: () => ({ discovered: 0, created: 0 })
      }
    };

    process.env.NIA_OWNER_AUTH_TOKEN = "test-only-owner-token";

    const acquisitionRouter = require(apiPath);
    const app = express();
    app.use(express.json());
    app.use("/api/acquisition", requireOwnerAuth);
    app.use("/api/acquisition", acquisitionRouter);

    server = await new Promise((resolve, reject) => {
      const instance = app.listen(0, "127.0.0.1", () => resolve(instance));
      instance.once("error", reject);
    });

    const base = `http://127.0.0.1:${server.address().port}/api/acquisition`;
    const paths = ["/status", "/stats", "/leads", "/top"];

    for (const route of paths) {
      const denied = await fetch(base + route);
      assert.equal(denied.status, 401, `${route} must reject unauthenticated requests`);
      assert.equal((await denied.json()).error, "OWNER_AUTH_REQUIRED");
    }

    for (const route of paths) {
      const allowed = await fetch(base + route, {
        headers: { Authorization: "Bearer test-only-owner-token" }
      });
      assert.equal(allowed.status, 200, `${route} must remain available to owner`);
      const body = await allowed.json();
      assert.equal(body.ok, true);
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
    delete require.cache[discoveryPath];

    if (previousApi) require.cache[apiPath] = previousApi;
    if (previousEngine) require.cache[enginePath] = previousEngine;
    if (previousDiscovery) require.cache[discoveryPath] = previousDiscovery;
  }
});
