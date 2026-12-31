"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const express = require("express");
const { requireOwnerAuth } = require("../../../owner-auth-middleware");

test("Approval API and CEO autopilot enforce owner-only actions", async () => {
  const serverSource = fs.readFileSync(
    path.resolve("server-watson.js"),
    "utf8"
  );

  const approvalGuard = 'app.use("/api/aios/approvals", (req, res, next) => {';
  const approvalMount =
    'app.use("/api/aios/approvals", require("./aios/approvals/approval-api"));';
  const ceoGuard = 'app.use("/api/ceo/autopilot", requireOwnerAuth);';
  const ceoMount =
    'loadRoute("./ceo/grant-autopilot-api", "/api/ceo/autopilot");';

  assert.ok(serverSource.includes(approvalGuard));
  assert.ok(serverSource.indexOf(approvalGuard) < serverSource.indexOf(approvalMount));
  assert.ok(serverSource.includes('if (req.path === "/health") return next();'));
  assert.ok(serverSource.indexOf(ceoGuard) < serverSource.indexOf(ceoMount));

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "nia-approval-test-"));
  const previousLedger = process.env.NIA_APPROVAL_LEDGER;
  const previousToken = process.env.NIA_OWNER_AUTH_TOKEN;

  const modulePaths = [
    require.resolve("../../../aios/approvals/approval-ledger"),
    require.resolve("../../../aios/approvals/approval-api"),
    require.resolve("../../../grants-engine/grant-submission-engine"),
    require.resolve("../../../grants-engine/grant-execution-bridge"),
    require.resolve("../../../ceo/grant-autopilot-api")
  ];

  const previousModules = new Map(
    modulePaths.map(file => [file, require.cache[file]])
  );

  let server;
  let bridgeCalls = 0;
  let createSubmissionCalls = 0;

  try {
    process.env.NIA_APPROVAL_LEDGER = path.join(tempDir, "test-ledger.jsonl");
    process.env.NIA_OWNER_AUTH_TOKEN = "test-only-owner-token";

    for (const file of modulePaths) delete require.cache[file];

    const approvalRouter = require("../../../aios/approvals/approval-api");

    const submissionPath =
      require.resolve("../../../grants-engine/grant-submission-engine");
    const bridgePath =
      require.resolve("../../../grants-engine/grant-execution-bridge");

    require.cache[submissionPath] = {
      id: submissionPath,
      filename: submissionPath,
      loaded: true,
      exports: {
        dashboard: () => ({ test_fixture: true }),
        createSubmission: data => {
          createSubmissionCalls++;
          return { id: "test-submission", ...data };
        }
      }
    };

    require.cache[bridgePath] = {
      id: bridgePath,
      filename: bridgePath,
      loaded: true,
      exports: {
        executeFundingDecision: () => {
          bridgeCalls++;
          return { test_fixture: true, tasks_created: 3 };
        }
      }
    };

    const autopilotRouter = require("../../../ceo/grant-autopilot-api");
    const app = express();
    app.use(express.json());

    app.use("/api/aios/approvals", (req, res, next) => {
      if (req.path === "/health") return next();
      return requireOwnerAuth(req, res, next);
    });
    app.use("/api/aios/approvals", approvalRouter);

    app.use("/api/ceo/autopilot", requireOwnerAuth);
    app.use("/api/ceo/autopilot", autopilotRouter);

    server = await new Promise((resolve, reject) => {
      const instance = app.listen(0, "127.0.0.1", () => resolve(instance));
      instance.once("error", reject);
    });

    const base = `http://127.0.0.1:${server.address().port}`;
    const ownerHeaders = {
      Authorization: "Bearer test-only-owner-token"
    };

    // Approval ledger reads and approval creation must reject unauthenticated requests.
    for (const [method, route] of [
      ["GET", "/api/aios/approvals/"],
      ["POST", "/api/aios/approvals/request"],
      ["GET", "/api/aios/approvals/status"],
      ["GET", "/api/aios/approvals/integrity"],
      ["GET", "/api/aios/approvals/command-center"],
      ["GET", "/api/aios/approvals/queue"],
      ["GET", "/api/aios/approvals/test-approval-id"]
    ]) {
      const response = await fetch(base + route, { method });
      assert.equal(response.status, 401, `${method} ${route} must reject`);
    }

    const health = await fetch(base + "/api/aios/approvals/health");
    assert.equal(health.status, 200);
    assert.equal((await health.json()).service, "approval-governance");

    const approvalCreated = await fetch(
      base + "/api/aios/approvals/request",
      {
        method: "POST",
        headers: { ...ownerHeaders, "Content-Type": "application/json" },
        body: JSON.stringify({
          objective: "Isolated authentication regression test",
          action: "TEST_ONLY"
        })
      }
    );

    assert.equal(approvalCreated.status, 201);
    assert.equal((await approvalCreated.json()).status, undefined);
    assert.equal(fs.existsSync(process.env.NIA_APPROVAL_LEDGER), true);

    // CEO autopilot endpoints must all reject unauthenticated requests.
    for (const [method, route] of [
      ["GET", "/api/ceo/autopilot/grant-status"],
      ["POST", "/api/ceo/autopilot/grant-tasks"],
      ["POST", "/api/ceo/autopilot/grant-create"]
    ]) {
      const response = await fetch(base + route, { method });
      assert.equal(response.status, 401, `${method} ${route} must reject`);
    }

    // Authenticated GET must remain read-only.
    const status = await fetch(
      base + "/api/ceo/autopilot/grant-status",
      { headers: ownerHeaders }
    );

    assert.equal(status.status, 200);
    const statusBody = await status.json();
    assert.equal(statusBody.execution.status, "NOT_RUN");
    assert.equal(bridgeCalls, 0, "GET status must not create tasks");

    // Explicit owner-authorized POST may create internal tasks.
    const tasks = await fetch(
      base + "/api/ceo/autopilot/grant-tasks",
      { method: "POST", headers: ownerHeaders }
    );

    assert.equal(tasks.status, 201);
    assert.equal((await tasks.json()).external_submission_performed, false);
    assert.equal(bridgeCalls, 1);

    // Explicit owner-authorized POST may create a local submission record.
    const created = await fetch(
      base + "/api/ceo/autopilot/grant-create",
      { method: "POST", headers: ownerHeaders }
    );

    assert.equal(created.status, 201);
    assert.equal(createSubmissionCalls, 1);

    console.log("PASS: approval reads and creation require owner authentication");
    console.log("PASS: approval health remains public");
    console.log("PASS: CEO autopilot endpoints require owner authentication");
    console.log("PASS: grant status GET creates no tasks");
    console.log("PASS: explicit owner POST creates internal tasks only");
    console.log("PASS: explicit owner POST creates local submission record");
  } finally {
    if (server) {
      await new Promise((resolve, reject) =>
        server.close(error => error ? reject(error) : resolve())
      );
    }

    for (const file of modulePaths) delete require.cache[file];
    for (const [file, cached] of previousModules) {
      if (cached) require.cache[file] = cached;
    }

    if (previousLedger === undefined) delete process.env.NIA_APPROVAL_LEDGER;
    else process.env.NIA_APPROVAL_LEDGER = previousLedger;

    if (previousToken === undefined) delete process.env.NIA_OWNER_AUTH_TOKEN;
    else process.env.NIA_OWNER_AUTH_TOKEN = previousToken;

    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});
