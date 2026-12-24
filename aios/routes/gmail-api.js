"use strict";

const express = require("express");
const crypto = require("crypto");
const ledger = require("../approvals/approval-ledger");
const governor = require("../governor/execution-governor");
const transport = require("../providers/gmail-transport");

const router = express.Router();
const SENDER_EMAIL = "lesane1972@gmail.com";
const SENDER_NAME = "House of Jazzu";

const GOVERNANCE = Object.freeze({
  execution_allowed: false,
  execution_authorized: false,
  execution_performed: false,
  autonomous_execution: false,
  human_approval_required: true
});

function reply(res, status, data = {}) {
  return res.status(status).json({ ...data, ...GOVERNANCE });
}

function fail(res, status, reason) {
  return reply(res, status, { ok: false, reason });
}

function ownerRequired(req, res) {
  if (req.ownerAuthenticated === true) return true;
  fail(res, 401, "OWNER_AUTH_REQUIRED");
  return false;
}

function workflowError(message, statusCode = 400) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

function configuredSender() {
  if (
    typeof process.env.GMAIL_SENDER_EMAIL !== "string" ||
    process.env.GMAIL_SENDER_EMAIL.trim().toLowerCase() !== SENDER_EMAIL ||
    typeof process.env.GMAIL_SENDER_NAME !== "string" ||
    process.env.GMAIL_SENDER_NAME.trim() !== SENDER_NAME
  ) {
    throw workflowError("GMAIL_SENDER_IDENTITY_NOT_CONFIGURED", 503);
  }

  return { name: SENDER_NAME, email: SENDER_EMAIL };
}

function validEmail(value) {
  return typeof value === "string" &&
    value.length <= 254 &&
    /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(value);
}

function buildPayload(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw workflowError("JSON object required");
  }

  const allowed = new Set(["to", "subject", "text"]);
  if (Object.keys(body).some(key => !allowed.has(key))) {
    throw workflowError("Unsupported Gmail payload field");
  }

  const payload = {
    from: configuredSender(),
    to: body.to,
    subject: body.subject,
    text: body.text
  };

  if (!validEmail(payload.to)) {
    throw workflowError("Valid recipient email required");
  }

  if (
    typeof payload.subject !== "string" ||
    !payload.subject.trim() ||
    payload.subject.length > 200 ||
    /[\r\n]/.test(payload.subject)
  ) {
    throw workflowError("Invalid email subject");
  }

  if (
    typeof payload.text !== "string" ||
    !payload.text.trim() ||
    payload.text.length > 50000
  ) {
    throw workflowError("Invalid email text body");
  }

  return payload;
}

function digestPayload(payload) {
  return crypto.createHash("sha256")
    .update(JSON.stringify(payload), "utf8")
    .digest("hex");
}

function getMatchingApproval(id, digest) {
  const approval = ledger.getApprovalState(id);

  if (
    !approval ||
    approval.action_type !== "gmail_email" ||
    approval.provider !== "gmail" ||
    approval.payload_sha256 !== digest
  ) {
    throw workflowError("Approval or exact payload digest mismatch", 409);
  }

  return approval;
}

function errorStatus(error) {
  const status = Number(error && error.statusCode);
  return Number.isInteger(status) && status >= 400 && status <= 599
    ? status
    : 500;
}

function errorReason(error) {
  return String(error && error.message || "GMAIL_WORKFLOW_ERROR").slice(0, 180);
}

function recordUnknown(id, digest, claimId, providerStatus = null, providerId = null) {
  return ledger.markGmailOutcome(
    id,
    digest,
    claimId,
    "OUTCOME_UNKNOWN",
    providerStatus,
    providerId
  );
}

router.post("/draft", (req, res) => {
  if (!ownerRequired(req, res)) return;

  try {
    const payload = buildPayload(req.body);
    const digest = digestPayload(payload);

    const event = ledger.createGmailApproval({
      payload_sha256: digest,
      objective: "Owner-reviewed Gmail email",
      source: "gmail-owner-workflow"
    });

    if (!event || !event.approval_id) {
      return fail(res, 500, "APPROVAL_CREATION_FAILED");
    }

    return reply(res, 201, {
      ok: true,
      approval_id: event.approval_id,
      status: "PENDING",
      payload_sha256: digest,
      payload,
      message: "Draft created. No email was sent."
    });
  } catch (error) {
    return fail(res, errorStatus(error), errorReason(error));
  }
});

router.post("/:id/approve", (req, res) => {
  if (!ownerRequired(req, res)) return;

  try {
    const payload = buildPayload(req.body);
    const digest = digestPayload(payload);
    const approval = getMatchingApproval(req.params.id, digest);

    if (approval.status !== "PENDING") {
      return fail(res, 409, "APPROVAL_NOT_PENDING");
    }

    const event = ledger.decideGmailApproval(
      req.params.id,
      "APPROVED",
      "authenticated-owner"
    );

    return reply(res, 200, {
      ok: true,
      approval_id: req.params.id,
      status: event.status || "APPROVED",
      payload_sha256: digest,
      message: "Exact Gmail payload approved. No email was sent."
    });
  } catch (error) {
    return fail(res, errorStatus(error), errorReason(error));
  }
});

router.post("/:id/authorize", (req, res) => {
  if (!ownerRequired(req, res)) return;

  try {
    const payload = buildPayload(req.body);
    const digest = digestPayload(payload);
    getMatchingApproval(req.params.id, digest);

    const event = ledger.authorizeGmailExecution(
      req.params.id,
      digest,
      "authenticated-owner"
    );

    return res.status(200).json({
      ok: true,
      approval_id: req.params.id,
      status: event.status || "AUTHORIZED",
      payload_sha256: digest,
      execution_allowed: true,
      execution_authorized: true,
      execution_performed: false,
      autonomous_execution: false,
      human_approval_required: true,
      message: "Single-use Gmail authorization recorded. No email was sent."
    });
  } catch (error) {
    return fail(res, errorStatus(error), errorReason(error));
  }
});

router.post("/:id/send", async (req, res) => {
  if (!ownerRequired(req, res)) return;

  const approvalId = req.params.id;
  let digest;
  let claimId;

  try {
    const payload = buildPayload(req.body);
    digest = digestPayload(payload);

    const approval = getMatchingApproval(approvalId, digest);
    if (approval.status !== "AUTHORIZED") {
      return fail(res, 409, "APPROVAL_NOT_AUTHORIZED");
    }

    // Validate MIME and acquire OAuth access before consuming the send claim.
    transport.buildRawMessage(payload);
    const accessToken = await transport.getAccessToken();

    const claim = ledger.claimGmailExecution(approvalId, digest);
    claimId = claim && claim.claim_id;

    if (!claimId) {
      return fail(res, 500, "EXECUTION_CLAIM_FAILED");
    }

    const claimedApproval = getMatchingApproval(approvalId, digest);
    const gate = governor.authorizeGmail({
      approval: claimedApproval,
      ownerAuthenticated: req.ownerAuthenticated === true,
      payload_sha256: digest,
      claim_id: claimId
    });

    if (!gate || gate.execute !== true) {
      recordUnknown(approvalId, digest, claimId);

      return reply(res, 403, {
        ok: false,
        status: "OUTCOME_UNKNOWN",
        execution_outcome_unknown: true,
        reason: "GMAIL_GOVERNOR_DENIED_CLAIM_CONSUMED",
        approval_id: approvalId,
        claim_consumed: true
      });
    }

    let result;

    try {
      result = await transport.sendMessage({ accessToken, payload });

      if (
        !result ||
        result.ok !== true ||
        typeof result.provider_id !== "string" ||
        !result.provider_id
      ) {
        throw new Error("GMAIL_PROVIDER_ACCEPTANCE_UNCONFIRMED");
      }
    } catch (error) {
      const providerStatus = Number.isInteger(error && error.status)
        ? error.status
        : null;

      recordUnknown(
        approvalId,
        digest,
        claimId,
        providerStatus,
        null
      );

      return reply(res, 502, {
        ok: false,
        status: "OUTCOME_UNKNOWN",
        execution_outcome_unknown: true,
        reason: "GMAIL_PROVIDER_OUTCOME_NOT_CONFIRMED",
        approval_id: approvalId,
        provider_status: providerStatus,
        claim_consumed: true
      });
    }

    const providerId = result.provider_id.slice(0, 160);

    try {
      ledger.markGmailOutcome(
        approvalId,
        digest,
        claimId,
        "SENT",
        null,
        providerId
      );
    } catch (_) {
      return reply(res, 202, {
        ok: false,
        status: "OUTCOME_UNKNOWN",
        execution_outcome_unknown: true,
        reason: "PROVIDER_ACCEPTED_LEDGER_RECORDING_UNCONFIRMED",
        approval_id: approvalId,
        provider_id: providerId,
        claim_consumed: true,
        manual_reconciliation_required: true
      });
    }

    return res.status(200).json({
      ok: true,
      status: "SENT",
      approval_id: approvalId,
      provider_id: providerId,
      claim_consumed: true,
      execution_allowed: true,
      execution_authorized: true,
      execution_performed: true,
      autonomous_execution: false,
      human_approval_required: true
    });
  } catch (error) {
    if (claimId && digest) {
      try {
        recordUnknown(approvalId, digest, claimId);
      } catch (_) {
        // Claim remains consumed; never retry an uncertain send.
      }

      return reply(res, 500, {
        ok: false,
        status: "OUTCOME_UNKNOWN",
        execution_outcome_unknown: true,
        reason: "POST_CLAIM_WORKFLOW_ERROR",
        approval_id: approvalId,
        claim_consumed: true,
        manual_reconciliation_required: true
      });
    }

    return fail(res, errorStatus(error), errorReason(error));
  }
});

module.exports = router;
