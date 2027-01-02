"use strict";

const { buildCommandCenterState } = require("../command/command-center-state");
const { renderCommandCenterHtml } = require("../command/command-center-renderer");

function sendJson(res, statusCode, payload) {
  res.statusCode = statusCode;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.end(JSON.stringify(payload));
}

function createApiV1Handler({
  config,
  passwordAuth,
  edgeGuards,
  executionGovernor,
  memoryStore,
  jobQueue,
  grantWorkflowStore,
  revenuePipelineStore,
  agentOrchestrator,
  getLedgerAnchorStatus = () => ({ intact: true, source: "data/aios/approval-ledger.v2.anchor.json" })
}) {
  return async function handleApiV1(req, res) {
    const url = new URL(req.url || "/", "http://127.0.0.1");
    const path = url.pathname;

    if (edgeGuards && typeof edgeGuards.applySecurityHeaders === "function") {
      edgeGuards.applySecurityHeaders(res);
    }

    if (path === "/api/v1/healthz" && req.method === "GET") {
      return sendJson(res, 200, { ok: true, service: "nia-capital-os", readOnly: config?.readOnly !== false });
    }

    if (path === "/api/v1/readyz" && req.method === "GET") {
      return sendJson(res, 200, {
        ready: Boolean(executionGovernor),
        ledgerAnchor: getLedgerAnchorStatus()
      });
    }

    // Owner-only authenticated routes
    const cookieHeader = req.headers?.cookie || "";
    const session = passwordAuth && typeof passwordAuth.verifySessionFromCookie === "function"
      ? passwordAuth.verifySessionFromCookie(cookieHeader)
      : null;

    if (!session || session.authenticated !== true || session.role !== "owner") {
      return sendJson(res, 401, { error: "UNAUTHORIZED", message: "Owner session required" });
    }

    if (req.method !== "GET" && req.method !== "HEAD") {
      const csrfToken = req.headers?.["x-csrf-token"] || "";
      if (passwordAuth && typeof passwordAuth.verifyCsrfToken === "function") {
        if (!passwordAuth.verifyCsrfToken(session, csrfToken)) {
          return sendJson(res, 403, { error: "CSRF_INVALID", message: "Valid X-CSRF-Token required" });
        }
      }
    }

    if (path === "/api/v1/command/state" && req.method === "GET") {
      const state = buildCommandCenterState({
        memoryStore,
        jobQueue,
        executionGovernor,
        grantWorkflowStore,
        revenuePipelineStore,
        agentOrchestrator,
        sessionContext: { authenticated: true, role: "owner" }
      });
      return sendJson(res, 200, state);
    }

    if (path === "/api/v1/command" && req.method === "GET") {
      const state = buildCommandCenterState({
        memoryStore,
        jobQueue,
        executionGovernor,
        grantWorkflowStore,
        revenuePipelineStore,
        agentOrchestrator,
        sessionContext: { authenticated: true, role: "owner" }
      });
      const html = renderCommandCenterHtml(state);
      res.statusCode = 200;
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      return res.end(html);
    }

    if (path === "/api/v1/approvals/pending" && req.method === "GET") {
      const pending = executionGovernor
        ? (typeof executionGovernor.listPending === "function"
            ? executionGovernor.listPending()
            : typeof executionGovernor.getPending === "function"
              ? executionGovernor.getPending()
              : typeof executionGovernor.listProposals === "function"
                ? executionGovernor.listProposals()
                : Array.isArray(executionGovernor.pendingApprovals)
                  ? executionGovernor.pendingApprovals
                  : [])
        : [];
      return sendJson(res, 200, { pending, executionAllowed: false });
    }

    return sendJson(res, 404, { error: "NOT_FOUND", path });
  };
}

module.exports = { createApiV1Handler };
