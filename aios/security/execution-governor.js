"use strict";

const crypto = require("crypto");
const { FoundationError } = require("../foundation/errors");

const DEFAULT_EXECUTION_STATE = Object.freeze({
  execution_allowed: false,
  execution_authorized: false,
  execution_performed: false,
  autonomous_execution: false,
  external_execution_allowed: false,
  human_approval_required: true
});

const PROHIBITED_AUTONOMOUS_ACTIONS = Object.freeze(new Set([
  "submit_application",
  "send_external_communication",
  "sign_contract",
  "make_purchase",
  "transfer_funds",
  "change_payment_config",
  "make_legal_filing",
  "publish_announcement",
  "delete_protected_record",
  "deploy_production"
]));

function canonicalize(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalize).join(",")}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalize(value[k])}`).join(",")}}`;
}

function computeArgsHash(action, args = {}) {
  return crypto
    .createHash("sha256")
    .update(canonicalize({ action, args }))
    .digest("hex");
}

function createExecutionGovernor({ readOnly = true, approvalTtlMs = 30 * 60 * 1000 } = {}) {
  const approvals = new Map();

  function getDefaultState() {
    return { ...DEFAULT_EXECUTION_STATE };
  }

  function proposeAction({ requestingAgent, action, args = {}, now = Date.now(), ttlMs = approvalTtlMs }) {
    if (!requestingAgent || !action) {
      throw new FoundationError("VALIDATION_ERROR", "requestingAgent and action are required");
    }

    const approvalId = `apr_${crypto.randomUUID()}`;
    const record = {
      approvalId,
      requestingAgent,
      action,
      args,
      argsHash: computeArgsHash(action, args),
      requestedAt: now,
      expiresAt: now + ttlMs,
      decision: "pending",
      decidedBy: null,
      decidedAt: null,
      executionClaim: null,
      executionEvidence: null,
      state: getDefaultState(),
      auditHistory: [{ ts: now, event: "proposed", actor: requestingAgent }]
    };
    approvals.set(approvalId, record);
    return { ...record, state: { ...record.state }, auditHistory: [...record.auditHistory] };
  }

  function decide({ approvalId, actorRole, actorId = "owner", decision, now = Date.now() }) {
    if (actorRole !== "owner") {
      throw new FoundationError("UNAUTHORIZED", "Only the authenticated owner can approve or reject actions");
    }
    const record = approvals.get(approvalId);
    if (!record) throw new FoundationError("NOT_FOUND", `Approval not found: ${approvalId}`);
    if (record.expiresAt <= now) {
      record.decision = "expired";
      throw new FoundationError("CONFLICT", "Approval has expired");
    }
    if (record.decision !== "pending") {
      throw new FoundationError("CONFLICT", `Approval already finalized: ${record.decision}`);
    }
    if (!["approved", "rejected"].includes(decision)) {
      throw new FoundationError("VALIDATION_ERROR", "decision must be 'approved' or 'rejected'");
    }

    record.decision = decision;
    record.decidedBy = actorId;
    record.decidedAt = now;
    record.state = {
      ...DEFAULT_EXECUTION_STATE,
      execution_authorized: decision === "approved" && !readOnly,
      execution_allowed: decision === "approved" && !readOnly,
      external_execution_allowed: decision === "approved" && !readOnly
    };
    record.auditHistory.push({ ts: now, event: `decision:${decision}`, actor: actorId });
    return { ...record, state: { ...record.state }, auditHistory: [...record.auditHistory] };
  }

  function authorizeAndClaimExecution({
    approvalId,
    actorRole,
    actorId,
    action,
    args = {},
    autonomous = false,
    now = Date.now()
  }) {
    if (autonomous || (actorRole !== "owner" && PROHIBITED_AUTONOMOUS_ACTIONS.has(action))) {
      throw new FoundationError("READ_ONLY_MODE", `Autonomous execution prohibited for action: ${action}`);
    }
    if (actorRole !== "owner") {
      throw new FoundationError("UNAUTHORIZED", "Unauthorized actor cannot execute consequential actions");
    }
    if (readOnly) {
      throw new FoundationError("READ_ONLY_MODE", "Execution blocked while READ_ONLY mode is active");
    }

    const record = approvals.get(approvalId);
    if (!record) throw new FoundationError("NOT_FOUND", `Approval not found: ${approvalId}`);
    if (record.expiresAt <= now) {
      record.decision = "expired";
      throw new FoundationError("CONFLICT", "Approval expired before execution");
    }
    if (record.decision !== "approved") {
      throw new FoundationError("UNAUTHORIZED", `Action not approved (current: ${record.decision})`);
    }
    const providedHash = computeArgsHash(action, args);
    if (providedHash !== record.argsHash) {
      throw new FoundationError("CONFLICT", "Argument binding mismatch; execution denied");
    }
    if (record.executionClaim) {
      throw new FoundationError("CONFLICT", "Approval execution claim already consumed");
    }

    record.executionClaim = {
      claimedBy: actorId || "owner",
      claimedAt: now,
      claimToken: crypto.randomBytes(16).toString("hex")
    };
    record.auditHistory.push({ ts: now, event: "execution_claimed", actor: actorId || "owner" });
    return { allowed: true, approvalId, claimToken: record.executionClaim.claimToken, argsHash: record.argsHash };
  }

  function recordEvidence({ approvalId, claimToken, evidence, now = Date.now() }) {
    const record = approvals.get(approvalId);
    if (!record || !record.executionClaim || record.executionClaim.claimToken !== claimToken) {
      throw new FoundationError("UNAUTHORIZED", "Invalid execution claim token");
    }
    record.executionEvidence = evidence;
    record.state = { ...record.state, execution_performed: true };
    record.auditHistory.push({ ts: now, event: "execution_evidence_recorded", actor: record.executionClaim.claimedBy });
    return { ok: true, approvalId, execution_performed: true };
  }

  return {
    getDefaultState,
    proposeAction,
    decide,
    authorizeAndClaimExecution,
    recordEvidence,
    computeArgsHash
  };
}

module.exports = {
  DEFAULT_EXECUTION_STATE,
  PROHIBITED_AUTONOMOUS_ACTIONS,
  canonicalize,
  computeArgsHash,
  createExecutionGovernor
};
