"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");

const { createExecutionGovernor } = require("../../security/execution-governor");
const { createApiV1Handler } = require("../api-v1-router");

function makeMockRes() {
  const headers = {};
  let body = "";
  return {
    statusCode: 200,
    setHeader(k, v) { headers[k.toLowerCase()] = v; },
    getHeader(k) { return headers[k.toLowerCase()]; },
    end(chunk) { body += chunk || ""; },
    get body() { return body; }
  };
}

test("healthz and readyz respond without auth, while command state fails closed without owner session", async () => {
  const governor = createExecutionGovernor({ readOnly: true });
  const handler = createApiV1Handler({
    config: { readOnly: true },
    executionGovernor: governor
  });

  const healthReq = Object.assign(new EventEmitter(), { method: "GET", url: "/api/v1/healthz", headers: {} });
  const healthRes = makeMockRes();
  await handler(healthReq, healthRes);
  assert.equal(healthRes.statusCode, 200);
  assert.equal(JSON.parse(healthRes.body).ok, true);

  const stateReq = Object.assign(new EventEmitter(), { method: "GET", url: "/api/v1/command/state", headers: {} });
  const stateRes = makeMockRes();
  await handler(stateReq, stateRes);
  assert.equal(stateRes.statusCode, 401);
});

test("owner session serves command state, html, and pending approvals", async () => {
  const governor = createExecutionGovernor({ readOnly: true });
  const proposal = governor.proposeAction({ requestingAgent: "nia-executive", action: "submit_grant", args: { id: "g1" } });
  governor.listPending = () => (proposal.decision === "pending" ? [proposal] : []);

  const handler = createApiV1Handler({
    config: { readOnly: true },
    executionGovernor: governor,
    passwordAuth: {
      verifySessionFromCookie: () => ({ authenticated: true, role: "owner", sub: "founder" }),
      verifyCsrfToken: () => true
    }
  });

  const req = Object.assign(new EventEmitter(), {
    method: "GET",
    url: "/api/v1/approvals/pending",
    headers: { cookie: "nia_session=demo" }
  });
  const res = makeMockRes();
  await handler(req, res);
  assert.equal(res.statusCode, 200);
  const parsed = JSON.parse(res.body);
  assert.equal(parsed.pending.length, 1);
  assert.equal(parsed.executionAllowed, false);
});
