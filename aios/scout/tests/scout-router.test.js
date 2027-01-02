"use strict";

const { describe, it, after } = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const express = require("express");

const { createScoutRouter } = require("../../routes/scout-router");
const { createScoutEntitlementMiddleware } = require("../entitlement-middleware");

function startTestServer({ resolveSession, tenantStore, scoutService }) {
  const app = express();
  app.use(express.json());
  app.use(
    "/api/v1/scout",
    createScoutRouter({
      resolveSession,
      tenantStore,
      scoutService
    })
  );

  const server = http.createServer(app);
  return new Promise((resolve, reject) => {
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({
        baseUrl: `http://127.0.0.1:${addr.port}`,
        close: () => new Promise((res) => server.close(res))
      });
    });
    server.on("error", reject);
  });
}

async function requestJson(baseUrl, path, { method = "GET", headers = {}, body } = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
      ...headers
    },
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = { raw: text };
  }
  return { status: res.status, json };
}

describe("aios/routes/scout-router.js unit & route-level checks", () => {
  const closers = [];
  after(async () => {
    while (closers.length) {
      await closers.pop()();
    }
  });

  function createFixture({ quotaRemaining = 5, subscriptionStatus = "active" } = {}) {
    let remaining = quotaRemaining;
    let used = 0;
    const limit = quotaRemaining;

    const sessions = {
      alpha: { tenantId: "tenant_alpha", userId: "u_alpha", role: "scout_member" },
      beta: { tenantId: "tenant_beta", userId: "u_beta", role: "scout_member" },
      owner: { tenantId: "house_of_jazzu_owner", userId: "founder", role: "scout_member" }
    };

    const resolveSession = (req) => {
      const key = req.headers["x-test-session"];
      return sessions[key] || null;
    };

    const tenantStore = {
      async getTenant(tenantId) {
        if (tenantId === "tenant_alpha") {
          return { tenantId: "tenant_alpha", plan: "scout_99", subscriptionStatus, quotaLimit: limit };
        }
        if (tenantId === "tenant_beta") {
          return { tenantId: "tenant_beta", plan: "scout_99", subscriptionStatus: "active", quotaLimit: limit };
        }
        return null;
      },
      async consumeQuota(_tenantId, units) {
        if (remaining < units) {
          return { allowed: false, used, remaining, limit };
        }
        remaining -= units;
        used += units;
        return { allowed: true, used, remaining, limit };
      }
    };

    const scoutService = {
      async listOpportunities({ tenantId }) {
        return [{ id: `opp_${tenantId}`, draftOnly: true }];
      },
      async getOpportunityById({ tenantId, opportunityId }) {
        if (opportunityId === "grant_private_1") return null;
        if (opportunityId === "opp_tenant_beta" && tenantId !== "tenant_beta") return null;
        return { id: opportunityId, tenantId, draftOnly: true };
      },
      async qualifyOpportunity({ tenantId, opportunityId }) {
        return { opportunityId, tenantId, eligible: true };
      },
      async prepareDraftPacket({ tenantId, opportunityId }) {
        return { id: `draft_${opportunityId}`, tenantId, draftOnly: true };
      },
      async getLatestReport({ tenantId }) {
        return { tenantId, summary: "Scoped report" };
      }
    };

    return { resolveSession, tenantStore, scoutService };
  }

  it("unit: rejects missing resolveSession or getTenant", () => {
    assert.throws(() => createScoutEntitlementMiddleware({}), /resolveSession/);
    assert.throws(
      () => createScoutEntitlementMiddleware({ resolveSession: () => null, tenantStore: {} }),
      /getTenant/
    );
  });

  it("returns 401 when session is missing or invalid", async () => {
    const srv = await startTestServer(createFixture());
    closers.push(srv.close);

    const res = await requestJson(srv.baseUrl, "/api/v1/scout/subscription");
    assert.equal(res.status, 401);
    assert.equal(res.json.error, "UNAUTHORIZED");
  });

  it("returns 402 when subscription is inactive (past_due / canceled)", async () => {
    const srv = await startTestServer(createFixture({ subscriptionStatus: "past_due" }));
    closers.push(srv.close);

    const res = await requestJson(srv.baseUrl, "/api/v1/scout/subscription", {
      headers: { "x-test-session": "alpha" }
    });
    assert.equal(res.status, 402);
    assert.equal(res.json.error, "SUBSCRIPTION_INACTIVE");
  });

  it("returns 403 on House of Jazzu owner boundary and tenant scope mismatch", async () => {
    const srv = await startTestServer(createFixture());
    closers.push(srv.close);

    const ownerRes = await requestJson(srv.baseUrl, "/api/v1/scout/subscription", {
      headers: { "x-test-session": "owner" }
    });
    assert.equal(ownerRes.status, 403);
    assert.equal(ownerRes.json.error, "PRIVATE_OWNER_BOUNDARY");

    const mismatchHeader = await requestJson(srv.baseUrl, "/api/v1/scout/opportunities", {
      headers: { "x-test-session": "alpha", "x-tenant-id": "tenant_beta" }
    });
    assert.equal(mismatchHeader.status, 403);
    assert.equal(mismatchHeader.json.error, "TENANT_SCOPE_MISMATCH");

    const mismatchQuery = await requestJson(srv.baseUrl, "/api/v1/scout/opportunities?tenantId=tenant_beta", {
      headers: { "x-test-session": "alpha" }
    });
    assert.equal(mismatchQuery.status, 403);
    assert.equal(mismatchQuery.json.error, "TENANT_SCOPE_MISMATCH");
  });

  it("returns 429 when monthly quota is exhausted", async () => {
    const srv = await startTestServer(createFixture({ quotaRemaining: 1 }));
    closers.push(srv.close);

    const first = await requestJson(srv.baseUrl, "/api/v1/scout/opportunities", {
      headers: { "x-test-session": "alpha" }
    });
    assert.equal(first.status, 200);

    const second = await requestJson(srv.baseUrl, "/api/v1/scout/opportunities", {
      headers: { "x-test-session": "alpha" }
    });
    assert.equal(second.status, 429);
    assert.equal(second.json.error, "QUOTA_EXCEEDED");
    assert.equal(second.json.remaining, 0);
  });

  it("returns 403 on /submissions* routes to block external filing", async () => {
    const srv = await startTestServer(createFixture());
    closers.push(srv.close);

    const res = await requestJson(srv.baseUrl, "/api/v1/scout/submissions/submit", {
      method: "POST",
      headers: { "x-test-session": "alpha" },
      body: { opportunityId: "opp_tenant_alpha" }
    });
    assert.equal(res.status, 403);
    assert.equal(res.json.error, "EXTERNAL_SUBMISSION_DISABLED");
  });

  it("returns 404 for House of Jazzu private record IDs and 201 for draft packets", async () => {
    const srv = await startTestServer(createFixture({ quotaRemaining: 5 }));
    closers.push(srv.close);

    const leaked = await requestJson(srv.baseUrl, "/api/v1/scout/opportunities/grant_private_1", {
      headers: { "x-test-session": "alpha" }
    });
    assert.equal(leaked.status, 404);

    const draft = await requestJson(srv.baseUrl, "/api/v1/scout/opportunities/opp_a1/draft", {
      method: "POST",
      headers: { "x-test-session": "alpha" },
      body: { checklistConfirmed: true }
    });
    assert.equal(draft.status, 201);
    assert.equal(draft.json.draftOnly, true);
    assert.equal(draft.json.externalSubmissionAllowed, false);
  });
});
