"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const { once } = require("node:events");
const express = require("express");

test("real dashboard HTTP approval requires owner auth and records authorization only", async t => {
  const root = path.resolve(__dirname, "..");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "nia-dashboard-http-"));
  const previous = process.env.NIA_OWNER_AUTH_TOKEN;
  const token = crypto.randomBytes(32).toString("hex");
  let server;

  t.after(async () => {
    try {
      if (server && server.listening) {
        const closed = new Promise((resolve, reject) => {
          server.close(error => error ? reject(error) : resolve());
        });
        server.closeAllConnections();
        await closed;
      }
    } finally {
      if (previous === undefined) delete process.env.NIA_OWNER_AUTH_TOKEN;
      else process.env.NIA_OWNER_AUTH_TOKEN = previous;
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  for (const file of [
    "owner-auth-middleware.js",
    "nia-dashboard/routes/dashboard.js"
  ]) {
    const target = path.join(tmp, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(path.join(root, file), target);
  }
  fs.symlinkSync(path.join(root, "node_modules"),
                 path.join(tmp, "node_modules"), "dir");

  const data = path.join(tmp, "nia-dashboard/data");
  fs.mkdirSync(data, { recursive: true });
  const ticketFile = path.join(data, "tickets.json");
  const pipelineFile = path.join(data, "pipeline.json");
  fs.writeFileSync(ticketFile, JSON.stringify({
    tickets: [{
      id: "HTTP-AUTHZ",
      stage: "approval_required",
      value: 99,
      countsAsRevenue: true,
      createdAt: new Date().toISOString(),
      executedAt: "2000-01-01T00:00:00.000Z"
    }]
  }));
  fs.writeFileSync(pipelineFile, JSON.stringify({ tickets: [] }));
  const ticketsBefore = fs.readFileSync(ticketFile);
  const pipelineBefore = fs.readFileSync(pipelineFile);

  delete process.env.NIA_OWNER_AUTH_TOKEN;
  const app = express();
  app.use("/nia", require(path.join(tmp, "nia-dashboard/routes/dashboard.js")));
  server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = `http://127.0.0.1:${server.address().port}/nia/api`;

  async function request(route, method = "GET", presented) {
    const response = await fetch(base + route, {
      method,
      headers: presented ? { Authorization: "Bearer " + presented } : {},
      redirect: "error",
      signal: AbortSignal.timeout(5000)
    });
    return { status: response.status, body: await response.json() };
  }

  const approval = "/tickets/HTTP-AUTHZ/approve";
  const unconfigured = await request(approval, "POST");
  assert.equal(unconfigured.status, 503);
  assert.equal(unconfigured.body.error, "OWNER_AUTH_NOT_CONFIGURED");
  assert.deepEqual(fs.readFileSync(ticketFile), ticketsBefore);

  process.env.NIA_OWNER_AUTH_TOKEN = token;
  for (const presented of [undefined, "wrong-test-token"]) {
    const denied = await request(approval, "POST", presented);
    assert.equal(denied.status, 401);
    assert.equal(denied.body.error, "OWNER_AUTH_REQUIRED");
    assert.equal(denied.body.ticket, undefined);
    assert.deepEqual(fs.readFileSync(ticketFile), ticketsBefore);
  }

  const approved = await request(approval, "POST", token);
  assert.equal(approved.status, 200);
  assert.equal(approved.body.ticket.stage, "authorized");
  assert.ok(Number.isFinite(Date.parse(approved.body.ticket.authorizedAt)));
  assert.equal(approved.body.ticket.executedAt, undefined);
  assert.equal(approved.body.ticket.history.at(-1).event, "OWNER_AUTHORIZED");
  const persisted = JSON.parse(fs.readFileSync(ticketFile, "utf8"));
  assert.deepEqual(persisted.tickets, [approved.body.ticket]);

  const afterApproval = fs.readFileSync(ticketFile);
  assert.equal((await request(approval, "POST", token)).status, 409);
  assert.deepEqual(fs.readFileSync(ticketFile), afterApproval);

  const summary = await request("/summary", "GET", token);
  assert.equal(summary.status, 200);
  assert.equal(summary.body.counts.authorized, 1);
  assert.equal(summary.body.counts.executed, 0);
  assert.equal(summary.body.pendingApprovalCount, 0);
  assert.equal(summary.body.revenueThisMonth, 0);

  const listed = await request("/tickets?stage=authorized", "GET", token);
  assert.equal(listed.status, 200);
  assert.deepEqual(listed.body.tickets, [approved.body.ticket]);
  assert.deepEqual(fs.readFileSync(ticketFile), afterApproval);
  assert.deepEqual(fs.readFileSync(pipelineFile), pipelineBefore);
});
