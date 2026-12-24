'use strict';

const express = require('express');
const router = express.Router();

const ledger = require('./approval-ledger');
const { requireOwnerAuth } = require('../../owner-auth-middleware');

router.use(express.json());


/*
 * Shared read-only approval-ledger integrity assessment.
 * Verifies the anchored prefix and identifies later unanchored records.
 * Does not write to the ledger or anchor.
 */
function assessLedgerIntegrity() {
  const fs = require('fs');
  const crypto = require('crypto');
  const ledgerPath = ledger.LEDGER;
  const anchorPath = ledgerPath.replace(/\.jsonl$/i, '.anchor.json');

  const result = {
    ok: false,
    integrity: 'UNAVAILABLE',
    ledger_lines: 0,
    anchored_lines: null,
    computed_hash: null,
    anchored_hash: null,
    structural_issues: [],
    records: []
  };

  if (!fs.existsSync(ledgerPath)) {
    result.error = 'Approval ledger is missing';
    return result;
  }

  let lines;
  try {
    lines = fs.readFileSync(ledgerPath, 'utf8')
      .split(/\r?\n/)
      .filter(line => line.trim().length > 0);
    result.ledger_lines = lines.length;
  } catch (error) {
    result.integrity = 'ERROR';
    result.error = 'Unable to read approval ledger: ' + error.message;
    return result;
  }

  for (let i = 0; i < lines.length; i++) {
    try {
      result.records.push(JSON.parse(lines[i]));
    } catch (error) {
      result.integrity = 'ERROR';
      result.error = 'Malformed JSON at ledger line ' + (i + 1);
      result.error_detail = error.message;
      return result;
    }
  }

  for (let i = 0; i < result.records.length; i++) {
    const record = result.records[i];
    const line = i + 1;

    if (!record || typeof record !== 'object' || Array.isArray(record)) {
      result.structural_issues.push({
        line,
        issue: 'Record must be a JSON object'
      });
      continue;
    }

    if (typeof record.type !== 'string' || !record.type.trim()) {
      result.structural_issues.push({
        line,
        issue: 'Missing or invalid event type'
      });
    }

    if (
      ['APPROVAL_REQUESTED', 'APPROVAL_DECISION',
       'EXECUTION_AUTHORIZATION', 'EXECUTION_PERFORMED'].includes(record.type) &&
      (typeof record.approval_id !== 'string' || !record.approval_id.trim())
    ) {
      result.structural_issues.push({
        line,
        issue: 'Approval lifecycle event is missing approval_id'
      });
    }
  }

  if (!fs.existsSync(anchorPath)) {
    result.integrity = 'UNAVAILABLE';
    result.error = 'Approval ledger anchor is missing';
    return result;
  }

  let anchor;
  try {
    anchor = JSON.parse(fs.readFileSync(anchorPath, 'utf8'));
  } catch (error) {
    result.integrity = 'ERROR';
    result.error = 'Unable to parse approval ledger anchor: ' + error.message;
    return result;
  }

  if (
    !anchor ||
    anchor.algorithm !== 'SHA-256' ||
    !Number.isInteger(anchor.ledger_lines) ||
    anchor.ledger_lines < 1 ||
    typeof anchor.final_chain_hash !== 'string' ||
    !/^[a-f0-9]{64}$/i.test(anchor.final_chain_hash)
  ) {
    result.integrity = 'ERROR';
    result.error = 'Approval ledger anchor has an invalid structure';
    return result;
  }

  result.anchored_lines = anchor.ledger_lines;
  result.anchored_hash = anchor.final_chain_hash;

  if (result.ledger_lines < anchor.ledger_lines) {
    result.integrity = 'MISMATCH';
    result.error = 'Ledger contains fewer records than the anchored checkpoint';
    return result;
  }

  let previous = 'GENESIS';
  for (let i = 0; i < anchor.ledger_lines; i++) {
    previous = crypto.createHash('sha256')
      .update(previous + JSON.stringify(result.records[i]))
      .digest('hex');
  }

  result.computed_hash = previous;

  if (previous !== anchor.final_chain_hash) {
    result.integrity = 'MISMATCH';
    result.error = 'Anchored ledger prefix does not match its checkpoint';
    return result;
  }

  result.integrity =
    result.ledger_lines > anchor.ledger_lines ? 'UNANCHORED' : 'VERIFIED';

  result.ok =
    result.integrity === 'VERIFIED' &&
    result.structural_issues.length === 0;

  return result;
}

/*
 * GET /api/aios/approvals
 * Read-only view of approval history.
 */
router.get('/', (req, res) => {
  try {
    const events = ledger.readAll();

    return res.json({
      ok: true,
      mode: 'APPROVAL_LEDGER',
      execution_allowed: false,
      autonomous_execution: false,
      count: events.length,
      events
    });
  } catch (err) {
    return res.status(500).json({
      ok: false,
      execution_allowed: false,
      autonomous_execution: false,
      error: err.message
    });
  }
});

/*
 * POST /api/aios/approvals/request
 *
 * Creates a pending approval.
 * Does NOT execute anything.
 */
router.post('/request', (req, res) => {
  try {
    const record = ledger.createApproval(req.body || {});

    return res.status(201).json({
      ok: true,
      mode: 'APPROVAL_PENDING',
      approval: record,
      execution_allowed: false,
      autonomous_execution: false,
      human_approval_required: true
    });
  } catch (err) {
    return res.status(500).json({
      ok: false,
      execution_allowed: false,
      autonomous_execution: false,
      error: err.message
    });
  }
});

/*
 * GET /api/aios/approvals/:id
 */

/*
 * COMMAND CENTER APPROVAL QUEUE
 * READ ONLY — NEVER EXECUTES.
 */

/*
 * APPROVAL GOVERNANCE STATUS
 * Canonical read-only governance state.
 * NEVER authorizes or performs execution.
 */
router.get('/status', async (req, res) => {
  try {
    const assessment = assessLedgerIntegrity();
    const latest = new Map();

    for (const record of assessment.records || []) {
      if (record && typeof record === 'object' && record.approval_id) {
        latest.set(record.approval_id, record);
      }
    }

    const approvals = Array.from(latest.values());
    const pending = approvals.filter(x => x.status === 'PENDING').length;
    const approved = approvals.filter(x => x.status === 'APPROVED').length;
    const rejected = approvals.filter(x => x.status === 'REJECTED').length;
    const integrityOk = assessment.ok === true;

    return res.json({
      ok: integrityOk,
      system: 'NIA_APPROVAL_GOVERNANCE',
      status: integrityOk ? 'ONLINE' : 'DEGRADED',
      mode: 'HUMAN_GOVERNED_READ_ONLY',
      approvals: {
        total: approvals.length,
        pending,
        approved,
        rejected
      },
      execution: {
        allowed: false,
        authorized: false,
        performed: false,
        autonomous: false
      },
      governance: {
        human_approval_required: true,
        approval_recording_only: true,
        ledger_integrity: assessment.integrity,
        explicit_execution_authorizations:
          (assessment.records || []).filter(
            x => x && x.type === 'EXECUTION_AUTHORIZATION'
          ).length
      },
      integrity_details: {
        ledger_lines: assessment.ledger_lines,
        anchored_lines: assessment.anchored_lines,
        computed_hash: assessment.computed_hash,
        anchored_hash: assessment.anchored_hash,
        structural_issues: assessment.structural_issues,
        error: assessment.error || null
      },
      safety: {
        mode: 'READ_ONLY',
        execution_allowed: false,
        execution_authorized: false,
        execution_performed: false,
        autonomous_execution: false,
        human_approval_required: true
      }
    });
  } catch (error) {
    return res.status(500).json({
      ok: false,
      system: 'NIA_APPROVAL_GOVERNANCE',
      status: 'ERROR',
      error: error.message,
      safety: {
        mode: 'READ_ONLY',
        execution_allowed: false,
        execution_authorized: false,
        execution_performed: false,
        autonomous_execution: false,
        human_approval_required: true
      }
    });
  }
});
router.get('/health', (req, res) => {
  return res.json({
    ok: true,
    service: 'approval-governance',
    mode: 'READ_ONLY',
    execution_allowed: false,
    execution_authorized: false,
    execution_performed: false,
    autonomous_execution: false,
    human_approval_required: true,
    approval_recording_only: true
  });
});


/*
 * LEDGER INTEGRITY CHECK
 * READ ONLY — verifies the persisted ledger anchor.
 */
router.get('/integrity', (req, res) => {
  try {
    const assessment = assessLedgerIntegrity();
    const statusCode =
      assessment.integrity === 'ERROR' ? 500 :
      assessment.integrity === 'UNAVAILABLE' ? 503 :
      assessment.integrity === 'MISMATCH' ? 409 : 200;

    return res.status(statusCode).json({
      ok: assessment.ok,
      integrity: assessment.integrity,
      ledger_lines: assessment.ledger_lines,
      anchored_lines: assessment.anchored_lines,
      computed_hash: assessment.computed_hash,
      anchored_hash: assessment.anchored_hash,
      structural_issues: assessment.structural_issues,
      error: assessment.error || null,
      execution_allowed: false,
      execution_authorized: false,
      execution_performed: false,
      autonomous_execution: false,
      human_approval_required: true,
      approval_recording_only: true
    });
  } catch (error) {
    return res.status(500).json({
      ok: false,
      integrity: 'ERROR',
      error: error.message,
      execution_allowed: false,
      execution_authorized: false,
      execution_performed: false,
      autonomous_execution: false,
      human_approval_required: true
    });
  }
});
router.get('/command-center', async (req, res) => {
  try {
    const fs = require('fs');
    const path = require('path');
    const ledgerPath = path.resolve(
      process.cwd(),
      'data/aios/approval-ledger.jsonl'
    );

    const latest = new Map();

    if (fs.existsSync(ledgerPath)) {
      for (const line of fs.readFileSync(ledgerPath, 'utf8').split('\n').filter(Boolean)) {
        try {
          const r = JSON.parse(line);
          if (!r.approval_id) continue;

          latest.set(r.approval_id, {
            approval_id: r.approval_id,
            timestamp: r.timestamp,
            type: r.type,
            objective: r.objective || '',
            action: r.action || '',
            action_type: r.action_type || 'review',
            status: r.status || 'UNKNOWN',
            reviewer: r.reviewer || null,

            execution_allowed: false,
            execution_authorized: false,
            execution_performed: false,
            autonomous_execution: false,
            human_approval_required: true
          });
        } catch (_) {}
      }
    }

    const approvals = Array.from(latest.values());

    return res.json({
      ok: true,
      mode: 'COMMAND_CENTER_APPROVAL_READ_ONLY',
      count: approvals.length,
      pending: approvals.filter(x => x.status === 'PENDING').length,
      approved: approvals.filter(x => x.status === 'APPROVED').length,
      rejected: approvals.filter(x => x.status === 'REJECTED').length,
      approvals,
      safety: {
        mode: 'READ_ONLY',
        execution_allowed: false,
        execution_authorized: false,
        execution_performed: false,
        autonomous_execution: false,
        human_approval_required: true,
        approval_recording_only: true
      }
    });
  } catch (error) {
    return res.status(500).json({
      ok: false,
      error: error.message,
      safety: {
        mode: 'READ_ONLY',
        execution_allowed: false,
        execution_authorized: false,
        execution_performed: false,
        autonomous_execution: false,
        human_approval_required: true,
        approval_recording_only: true
      }
    });
  }
});

router.get('/queue', async (req, res) => {
  try {
    const fs = require('fs');
    const path = require('path');

    const ledgerPath = path.resolve(
      process.cwd(),
      'data/aios/approval-ledger.jsonl'
    );

    const records = [];

    if (fs.existsSync(ledgerPath)) {
      const lines = fs.readFileSync(ledgerPath, 'utf8')
        .split('\n')
        .filter(Boolean);

      for (const line of lines) {
        try {
          const record = JSON.parse(line);

          if (record.approval_id) {
            records.push({
              approval_id: record.approval_id,
              timestamp: record.timestamp,
              type: record.type,
              objective: record.objective,
              action: record.action,
              action_type: record.action_type,
              status: record.status,
              reviewer: record.reviewer || null,

              /* HARD SAFETY INVARIANTS */
              execution_allowed: false,
              execution_authorized: false,
              execution_performed: false,
              autonomous_execution: false,
              human_approval_required: true
            });
          }
        } catch (_) {}
      }
    }

    const latest = new Map();

    for (const record of records) {
      latest.set(record.approval_id, record);
    }

    const approvals = Array.from(latest.values());

    return res.json({
      ok: true,
      mode: 'APPROVAL_QUEUE_READ_ONLY',
      count: approvals.length,
      approvals,

      safety: {
        mode: 'READ_ONLY',
        execution_allowed: false,
        execution_authorized: false,
        execution_performed: false,
        autonomous_execution: false,
        human_approval_required: true,
        approval_recording_only: true
      }
    });
  } catch (error) {
    return res.status(500).json({
      ok: false,
      error: error.message,
      safety: {
        mode: 'READ_ONLY',
        execution_allowed: false,
        execution_authorized: false,
        execution_performed: false,
        autonomous_execution: false,
        human_approval_required: true,
        approval_recording_only: true
      }
    });
  }
});

router.get('/:id', (req, res) => {
  try {
    const approval = ledger.getApprovalState(req.params.id);

    if (!approval) {
      return res.status(404).json({
        ok: false,
        error: 'Approval not found',
        execution_allowed: false
      });
    }

    return res.json({
      ok: true,
      approval,
      execution_allowed: false,
      autonomous_execution: false
    });
  } catch (err) {
    return res.status(500).json({
      ok: false,
      execution_allowed: false,
      autonomous_execution: false,
      error: err.message
    });
  }
});

/*
 * POST /api/aios/approvals/:id/approve
 *
 * Records approval ONLY.
 * It does not invoke any executor.
 */
router.post('/:id/approve', requireOwnerAuth, (req, res) => {
  try {
    const current = ledger.getApprovalState(req.params.id);
    if (current?.action_type === 'resend_email' || current?.action_type === 'gmail_email') {
      return res.status(403).json({
        ok: false,
        error: 'Use the dedicated provider-specific email approval route',
        execution_allowed: false,
        execution_authorized: false,
        execution_performed: false,
        autonomous_execution: false,
        human_approval_required: true
      });
    }

    const record = ledger.decide(
      req.params.id,
      'APPROVED',
      req.body?.reviewer || 'human'
    );

    return res.json({
      ok: true,
      message: 'Approval recorded. No execution occurred.',
      approval: record,
      execution_allowed: false,
      execution_authorized: false,
      execution_performed: false,
      autonomous_execution: false
    });
  } catch (err) {
    return res.status(err.statusCode || 500).json({
      ok: false,
      execution_allowed: false,
      autonomous_execution: false,
      error: err.message
    });
  }
});

/*
 * POST /api/aios/approvals/:id/reject
 */
router.post('/:id/reject', requireOwnerAuth, (req, res) => {
  try {
    const current = ledger.getApprovalState(req.params.id);
    if (current?.action_type === 'resend_email' || current?.action_type === 'gmail_email') {
      return res.status(403).json({
        ok: false,
        error: 'Use the dedicated provider-specific email decision route',
        execution_allowed: false,
        execution_authorized: false,
        execution_performed: false,
        autonomous_execution: false,
        human_approval_required: true
      });
    }

    const record = ledger.decide(
      req.params.id,
      'REJECTED',
      req.body?.reviewer || 'human'
    );

    return res.json({
      ok: true,
      message: 'Rejection recorded. No execution occurred.',
      approval: record,
      execution_allowed: false,
      execution_authorized: false,
      execution_performed: false,
      autonomous_execution: false
    });
  } catch (err) {
    return res.status(err.statusCode || 500).json({
      ok: false,
      execution_allowed: false,
      autonomous_execution: false,
      error: err.message
    });
  }
});


/*
 * HARD APPROVAL INVARIANTS
 * Approval changes ledger state only.
 * It NEVER authorizes or performs execution.
 */
router.use((req, res, next) => {
  const originalJson = res.json.bind(res);

  res.json = (body) => {
    if (body && typeof body === 'object') {
      const explicitAuthorization =
        req.path.endsWith('/authorize-execution') &&
        body.mode === 'EXPLICIT_HUMAN_EXECUTION_AUTHORIZATION' &&
        body.status === 'AUTHORIZED' &&
        body.execution_performed === false &&
        body.autonomous_execution === false &&
        body.human_approval_required === true;

      if (!explicitAuthorization) {
        body.execution_allowed = false;
        body.execution_authorized = false;
        body.execution_performed = false;
        body.autonomous_execution = false;
        body.human_approval_required = true;

        if (body.approval && typeof body.approval === 'object') {
          body.approval.execution_allowed = false;
          body.approval.execution_authorized = false;
          body.approval.execution_performed = false;
          body.approval.autonomous_execution = false;
          body.approval.human_approval_required = true;
        }
      }
    }

    return originalJson(body);
  };

  next();
});


/*
 * READ-ONLY APPROVAL QUEUE
 * -------------------------
 * Lists ledger state only.
 * Never authorizes or performs execution.
 */



/*
 * EXECUTION DENIAL GATE
 * Approval API has no execution endpoint.
 * Any attempted execution request is rejected.
 */
router.all('/execute', (req, res) => {
  return res.status(403).json({
    ok: false,
    error: 'Execution is disabled by approval governance',
    mode: 'READ_ONLY',
    execution_allowed: false,
    execution_authorized: false,
    execution_performed: false,
    autonomous_execution: false,
    human_approval_required: true
  });
});


/*
 * EXPLICIT EXECUTION AUTHORIZATION PATH
 * APPROVED does not execute.
 * A human must explicitly authorize execution.
 * Autonomous execution remains disabled.
 */
router.post('/:id/authorize-execution', requireOwnerAuth, (req, res) => {
  try {
    if (req.ownerAuthenticated !== true) {
      return res.status(401).json({
        ok: false,
        error: 'Authenticated owner authorization required',
        execution_allowed: false,
        execution_authorized: false,
        execution_performed: false,
        autonomous_execution: false,
        human_approval_required: true
      });
    }

    const approval = ledger.getApprovalState(req.params.id);

    if (!approval) {
      return res.status(404).json({
        ok: false,
        error: 'Approval not found',
        execution_allowed: false,
        execution_authorized: false,
        execution_performed: false,
        autonomous_execution: false,
        human_approval_required: true
      });
    }

    if (approval.action_type === 'resend_email' || approval.action_type === 'gmail_email') {
      return res.status(403).json({
        ok: false,
        error: 'Email approvals require dedicated provider-specific authorization',
        execution_allowed: false,
        execution_authorized: false,
        execution_performed: false,
        autonomous_execution: false,
        human_approval_required: true
      });
    }

    if (approval.status !== 'APPROVED') {
      return res.status(409).json({
        ok: false,
        error: 'Execution authorization requires APPROVED status',
        status: approval.status,
        execution_allowed: false,
        execution_authorized: false,
        execution_performed: false,
        autonomous_execution: false,
        human_approval_required: true
      });
    }

    const reviewer = String(req.body?.reviewer || '').trim();

    if (!reviewer) {
      return res.status(400).json({
        ok: false,
        error: 'Explicit human reviewer required',
        execution_allowed: false,
        execution_authorized: false,
        execution_performed: false,
        autonomous_execution: false,
        human_approval_required: true
      });
    }

    const authorization = ledger.authorizeExecution(
      req.params.id,
      reviewer
    );

    return res.json({
      ok: true,
      mode: 'EXPLICIT_HUMAN_EXECUTION_AUTHORIZATION',
      approval_id: req.params.id,
      status: 'AUTHORIZED',
      reviewer,
      authorization_id: authorization.event_id,
      execution_allowed: true,
      execution_authorized: true,
      execution_performed: false,
      autonomous_execution: false,
      human_approval_required: true,
      message: 'Execution authorized by authenticated owner. No execution was performed.'
    });
  } catch (error) {
    return res.status(error.statusCode || 500).json({
      ok: false,
      error: error.message || 'Execution authorization failed',
      execution_allowed: false,
      execution_authorized: false,
      execution_performed: false,
      autonomous_execution: false,
      human_approval_required: true
    });
  }
});
router.post('/sandbox-execute', (req, res) => {
  try {
    const approvalId = req.body && req.body.approval_id;
    if (!approvalId) {
      return res.status(400).json({
        ok:false, error:'approval_id required',
        mode:'SANDBOX_ONLY',
        execution_allowed:false,
        execution_authorized:false,
        execution_performed:false,
        autonomous_execution:false,
        human_approval_required:true
      });
    }

    const approval = ledger.getApprovalState(approvalId);
    if (approval?.action_type === 'resend_email' || approval?.action_type === 'gmail_email') {
      return res.status(403).json({
        ok: false,
        error: 'Email approvals cannot use generic sandbox execution',
        mode: 'SANDBOX_ONLY',
        execution_allowed: false,
        execution_authorized: false,
        execution_performed: false,
        autonomous_execution: false,
        human_approval_required: true
      });
    }

    if (!approval || approval.status !== 'APPROVED') {
      return res.status(403).json({
        ok:false,
        error:'Human-approved approval record required',
        mode:'SANDBOX_ONLY',
        execution_allowed:false,
        execution_authorized:false,
        execution_performed:false,
        autonomous_execution:false,
        human_approval_required:true
      });
    }

    return res.status(200).json({
      ok:true,
      mode:'SANDBOX_ONLY',
      approval_id:approvalId,
      simulated:true,
      external_side_effect:false,
      message:'Sandbox execution simulated. No live execution occurred.',
      execution_allowed:false,
      execution_authorized:false,
      execution_performed:false,
      autonomous_execution:false,
      human_approval_required:true
    });
  } catch (error) {
    return res.status(500).json({
      ok:false,
      error:error.message,
      mode:'SANDBOX_ONLY',
      execution_allowed:false,
      execution_authorized:false,
      execution_performed:false,
      autonomous_execution:false,
      human_approval_required:true
    });
  }
});

module.exports = router;
