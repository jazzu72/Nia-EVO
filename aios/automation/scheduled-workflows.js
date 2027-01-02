"use strict";

const crypto = require("crypto");
const { FoundationError } = require("../foundation/errors");

const WORKFLOW_CATALOG = Object.freeze({
  daily_executive_summary: Object.freeze({
    id: "daily_executive_summary",
    name: "Daily Executive Summary",
    schedule: "0 8 * * *",
    permissions: Object.freeze({ internalRead: true, externalAction: false }),
    maxDurationMs: 5000,
    maxRetries: 2
  }),
  funding_opportunity_discovery: Object.freeze({
    id: "funding_opportunity_discovery",
    name: "Funding Opportunity Discovery",
    schedule: "0 */6 * * *",
    permissions: Object.freeze({ internalRead: true, externalAction: false }),
    maxDurationMs: 5000,
    maxRetries: 2
  }),
  grant_deadline_monitoring: Object.freeze({
    id: "grant_deadline_monitoring",
    name: "Grant Deadline Monitoring",
    schedule: "0 9 * * *",
    permissions: Object.freeze({ internalRead: true, externalAction: false }),
    maxDurationMs: 5000,
    maxRetries: 2
  }),
  revenue_pipeline_review: Object.freeze({
    id: "revenue_pipeline_review",
    name: "Revenue Pipeline Review",
    schedule: "0 10 * * 1-5",
    permissions: Object.freeze({ internalRead: true, externalAction: false }),
    maxDurationMs: 5000,
    maxRetries: 2
  }),
  project_progress_reporting: Object.freeze({
    id: "project_progress_reporting",
    name: "Project Progress Reporting",
    schedule: "0 17 * * 1-5",
    permissions: Object.freeze({ internalRead: true, externalAction: false }),
    maxDurationMs: 5000,
    maxRetries: 2
  }),
  document_completeness_check: Object.freeze({
    id: "document_completeness_check",
    name: "Document Completeness Check",
    schedule: "0 11 * * 1",
    permissions: Object.freeze({ internalRead: true, externalAction: false }),
    maxDurationMs: 5000,
    maxRetries: 2
  }),
  agent_health_monitoring: Object.freeze({
    id: "agent_health_monitoring",
    name: "Agent Health Monitoring",
    schedule: "*/30 * * * *",
    permissions: Object.freeze({ internalRead: true, externalAction: false }),
    maxDurationMs: 5000,
    maxRetries: 1
  }),
  internal_notifications: Object.freeze({
    id: "internal_notifications",
    name: "Internal Notifications",
    schedule: "*/15 * * * *",
    permissions: Object.freeze({ internalRead: true, externalAction: false }),
    maxDurationMs: 3000,
    maxRetries: 1
  })
});

function createWorkflowScheduler({ nowFn = () => Date.now() } = {}) {
  const states = new Map();
  const auditLog = [];

  for (const [id, def] of Object.entries(WORKFLOW_CATALOG)) {
    states.set(id, {
      ...def,
      status: "ACTIVE", // ACTIVE | PAUSED | DISABLED
      lastRunAt: null,
      lastStatus: null,
      consecutiveFailures: 0,
      handler: null
    });
  }

  function getWorkflow(id) {
    const wf = states.get(id);
    if (!wf) {
      throw new FoundationError("VALIDATION_ERROR", `Unknown internal workflow: ${id}`);
    }
    return wf;
  }

  function registerHandler(id, handler) {
    if (typeof handler !== "function") {
      throw new FoundationError("VALIDATION_ERROR", "Workflow handler must be a function");
    }
    const wf = getWorkflow(id);
    wf.handler = handler;
  }

  function setStatus(id, status, reason = "owner_control") {
    if (!["ACTIVE", "PAUSED", "DISABLED"].includes(status)) {
      throw new FoundationError("VALIDATION_ERROR", `Invalid workflow status: ${status}`);
    }
    const wf = getWorkflow(id);
    wf.status = status;
    auditLog.push({
      ts: nowFn(),
      workflowId: id,
      event: `STATUS_${status}`,
      reason
    });
  }

  function pause(id, reason) {
    setStatus(id, "PAUSED", reason);
  }

  function disable(id, reason) {
    setStatus(id, "DISABLED", reason);
  }

  function resume(id, reason) {
    setStatus(id, "ACTIVE", reason);
  }

  async function runWorkflow(id, { context = {} } = {}) {
    const wf = getWorkflow(id);
    const runId = `run_${crypto.randomUUID()}`;
    const startedAt = nowFn();

    if (wf.status !== "ACTIVE") {
      const entry = {
        runId,
        ts: startedAt,
        workflowId: id,
        event: "SKIPPED",
        reason: `Workflow is ${wf.status}`,
        externalActionAllowed: false
      };
      auditLog.push(entry);
      return entry;
    }

    if (typeof wf.handler !== "function") {
      throw new FoundationError("CONFLICT", `No handler registered for workflow: ${id}`);
    }

    let attempt = 0;
    let lastError = null;
    while (attempt <= wf.maxRetries) {
      attempt += 1;
      try {
        const result = await Promise.race([
          Promise.resolve(wf.handler({ workflowId: id, runId, context, permissions: wf.permissions })),
          new Promise((_, reject) =>
            setTimeout(() => reject(new FoundationError("CONFLICT", `Workflow ${id} timed out`)), wf.maxDurationMs)
          )
        ]);

        if (result && result.externalActionExecuted === true) {
          throw new FoundationError("UNAUTHORIZED", "Scheduled internal workflows cannot execute external actions");
        }

        wf.lastRunAt = nowFn();
        wf.lastStatus = "COMPLETED";
        wf.consecutiveFailures = 0;

        const entry = {
          runId,
          ts: wf.lastRunAt,
          workflowId: id,
          event: "COMPLETED",
          attempts: attempt,
          durationMs: wf.lastRunAt - startedAt,
          externalActionAllowed: false,
          result: result || null
        };
        auditLog.push(entry);
        return entry;
      } catch (err) {
        lastError = err;
        if (err && err.code === "UNAUTHORIZED") {
          break;
        }
      }
    }

    wf.lastRunAt = nowFn();
    wf.lastStatus = "FAILED";
    wf.consecutiveFailures += 1;

    const failureEntry = {
      runId,
      ts: wf.lastRunAt,
      workflowId: id,
      event: "FAILED",
      attempts: attempt,
      error: lastError ? lastError.message : "Unknown error",
      externalActionAllowed: false
    };
    auditLog.push(failureEntry);
    return failureEntry;
  }

  function listWorkflows() {
    return Array.from(states.values()).map(({ handler, ...rest }) => ({ ...rest }));
  }

  function getAuditLog() {
    return auditLog.map((e) => ({ ...e }));
  }

  return {
    WORKFLOW_CATALOG,
    registerHandler,
    pause,
    disable,
    resume,
    runWorkflow,
    listWorkflows,
    getAuditLog
  };
}

module.exports = {
  WORKFLOW_CATALOG,
  createWorkflowScheduler
};
