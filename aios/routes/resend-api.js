'use strict';

const express = require('express');
const crypto = require('crypto');
const ledger = require('../approvals/approval-ledger');
const governor = require('../governor/execution-governor');

const router = express.Router();

const GOVERNANCE = Object.freeze({
  execution_allowed: false,
  execution_authorized: false,
  execution_performed: false,
  autonomous_execution: false,
  human_approval_required: true
});

function reply(res, status, data = {}) {
  return res.status(status).json({
    ...data,
    ...GOVERNANCE
  });
}

function fail(res, status, reason) {
  return reply(res, status, { ok: false, reason });
}

function ownerRequired(req, res) {
  if (req.ownerAuthenticated === true) return true;
  fail(res, 401, 'OWNER_AUTH_REQUIRED');
  return false;
}

function validEmail(value) {
  return typeof value === 'string' &&
    value.length <= 254 &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function buildPayload(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    const error = new Error('JSON object required');
    error.statusCode = 400;
    throw error;
  }

  const allowed = new Set(['to', 'subject', 'text']);
  if (Object.keys(body).some(key => !allowed.has(key))) {
    const error = new Error('Unsupported email payload field');
    error.statusCode = 400;
    throw error;
  }

  const from = process.env.RESEND_FROM_EMAIL;
  const to = body.to;
  const subject = body.subject;
  const text = body.text;

  if (!validEmail(from) || !validEmail(to)) {
    const error = new Error('Valid configured sender and recipient required');
    error.statusCode = 400;
    throw error;
  }

  if (
    typeof subject !== 'string' ||
    !subject.trim() ||
    subject.length > 200 ||
    /[\r\n]/.test(subject)
  ) {
    const error = new Error('Invalid email subject');
    error.statusCode = 400;
    throw error;
  }

  if (
    typeof text !== 'string' ||
    !text.trim() ||
    text.length > 50000
  ) {
    const error = new Error('Invalid email text body');
    error.statusCode = 400;
    throw error;
  }

  return { from, to, subject, text };
}

function digestPayload(payload) {
  return crypto
    .createHash('sha256')
    .update(JSON.stringify(payload), 'utf8')
    .digest('hex');
}

function getMatchingApproval(id, digest) {
  const approval = ledger.getApprovalState(id);

  if (
    !approval ||
    approval.action_type !== 'resend_email' ||
    approval.provider !== 'resend' ||
    approval.payload_sha256 !== digest
  ) {
    const error = new Error('Approval or exact payload digest mismatch');
    error.statusCode = 409;
    throw error;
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
  return String(error && error.message || 'RESEND_WORKFLOW_ERROR')
    .slice(0, 180);
}

async function recordUnknown(id, digest, claimId, providerStatus = null, providerId = null) {
  return ledger.markResendOutcome(
    id,
    digest,
    claimId,
    'OUTCOME_UNKNOWN',
    providerStatus,
    providerId
  );
}

router.post('/draft', async (req, res) => {
  if (!ownerRequired(req, res)) return;

  try {
    const payload = buildPayload(req.body);
    const digest = digestPayload(payload);

    const event = ledger.createResendApproval({
      payload_sha256: digest,
      objective: 'Owner-reviewed Resend email',
      source: 'resend-owner-workflow'
    });

    if (!event || !event.approval_id) {
      return fail(res, 500, 'APPROVAL_CREATION_FAILED');
    }

    return reply(res, 201, {
      ok: true,
      approval_id: event.approval_id,
      status: 'PENDING',
      payload_sha256: digest,
      payload,
      message: 'Draft created. No email was sent.'
    });
  } catch (error) {
    return fail(res, errorStatus(error), errorReason(error));
  }
});

router.post('/:id/approve', async (req, res) => {
  if (!ownerRequired(req, res)) return;

  try {
    const payload = buildPayload(req.body);
    const digest = digestPayload(payload);
    const approval = getMatchingApproval(req.params.id, digest);

    if (approval.status !== 'PENDING') {
      return fail(res, 409, 'APPROVAL_NOT_PENDING');
    }

    const event = ledger.decideResendApproval(
      req.params.id,
      'APPROVED',
      'authenticated-owner'
    );

    return reply(res, 200, {
      ok: true,
      approval_id: req.params.id,
      status: event.status || 'APPROVED',
      payload_sha256: digest,
      message: 'Exact email payload approved. No email was sent.'
    });
  } catch (error) {
    return fail(res, errorStatus(error), errorReason(error));
  }
});

router.post('/:id/authorize', async (req, res) => {
  if (!ownerRequired(req, res)) return;

  try {
    const payload = buildPayload(req.body);
    const digest = digestPayload(payload);
    getMatchingApproval(req.params.id, digest);

    const event = ledger.authorizeResendExecution(
      req.params.id,
      digest,
      'authenticated-owner'
    );

    return res.status(200).json({
      ok: true,
      approval_id: req.params.id,
      status: event.status || 'AUTHORIZED',
      payload_sha256: digest,
      execution_allowed: true,
      execution_authorized: true,
      execution_performed: false,
      autonomous_execution: false,
      human_approval_required: true,
      message: 'Single-use authorization recorded. No email was sent.'
    });
  } catch (error) {
    return fail(res, errorStatus(error), errorReason(error));
  }
});

router.post('/:id/send', async (req, res) => {
  if (!ownerRequired(req, res)) return;

  let digest;
  let claimId;
  let approvalId = req.params.id;
  let providerStatus = null;
  let providerId = null;

  try {
    const payload = buildPayload(req.body);
    digest = digestPayload(payload);

    const apiKey = process.env.RESEND_API_KEY;
    if (typeof apiKey !== 'string' || !apiKey.trim()) {
      return fail(res, 503, 'RESEND_CREDENTIAL_NOT_CONFIGURED');
    }

    const approval = getMatchingApproval(approvalId, digest);
    if (approval.status !== 'AUTHORIZED') {
      return fail(res, 409, 'APPROVAL_NOT_AUTHORIZED');
    }

    const claim = ledger.claimResendExecution(approvalId, digest);
    claimId = claim && claim.claim_id;

    if (!claimId) {
      return fail(res, 500, 'EXECUTION_CLAIM_FAILED');
    }

    const claimedApproval = getMatchingApproval(approvalId, digest);
    const gate = governor.authorizeResend({
      approval: claimedApproval,
      ownerAuthenticated: req.ownerAuthenticated === true,
      payload_sha256: digest,
      claim_id: claimId
    });

    if (!gate || gate.execute !== true) {
      await recordUnknown(approvalId, digest, claimId);
      return fail(res, 403, 'RESEND_GOVERNOR_DENIED_CLAIM_CONSUMED');
    }

    let response;
    let result;

    try {
      response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        redirect: 'error',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(15000)
      });

      providerStatus = Number.isInteger(response.status)
        ? response.status
        : null;

      result = await response.json().catch(() => null);
      providerId = result && typeof result.id === 'string'
        ? result.id.slice(0, 160)
        : null;
    } catch (_) {
      await recordUnknown(approvalId, digest, claimId);
      return reply(res, 502, {
        ok: false,
        status: 'OUTCOME_UNKNOWN',
        execution_outcome_unknown: true,
        reason: 'RESEND_TRANSPORT_OUTCOME_UNKNOWN',
        approval_id: approvalId,
        claim_consumed: true
      });
    }

    if (!response.ok || !providerId) {
      await recordUnknown(
        approvalId,
        digest,
        claimId,
        providerStatus,
        providerId
      );

      return reply(res, 502, {
        ok: false,
        status: 'OUTCOME_UNKNOWN',
        execution_outcome_unknown: true,
        reason: 'RESEND_PROVIDER_OUTCOME_NOT_CONFIRMED',
        approval_id: approvalId,
        provider_status: providerStatus,
        claim_consumed: true
      });
    }

    try {
      ledger.markResendOutcome(
        approvalId,
        digest,
        claimId,
        'SENT',
        providerStatus,
        providerId
      );
    } catch (_) {
      return reply(res, 202, {
        ok: false,
        status: 'OUTCOME_UNKNOWN',
        execution_outcome_unknown: true,
        reason: 'PROVIDER_ACCEPTED_LEDGER_RECORDING_UNCONFIRMED',
        approval_id: approvalId,
        provider_id: providerId,
        provider_status: providerStatus,
        claim_consumed: true,
        manual_reconciliation_required: true
      });
    }

    return res.status(200).json({
      ok: true,
      status: 'SENT',
      approval_id: approvalId,
      provider_id: providerId,
      provider_status: providerStatus,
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
        await recordUnknown(approvalId, digest, claimId);
      } catch (_) {
        // A claimed approval remains consumed if durable outcome recording fails.
      }

      return reply(res, 500, {
        ok: false,
        status: 'OUTCOME_UNKNOWN',
        execution_outcome_unknown: true,
        reason: 'POST_CLAIM_WORKFLOW_ERROR',
        approval_id: approvalId,
        claim_consumed: true,
        manual_reconciliation_required: true
      });
    }

    return fail(res, errorStatus(error), errorReason(error));
  }
});

module.exports = router;
