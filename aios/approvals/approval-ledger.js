'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const os = require('os');

const LEDGER = path.resolve(
  process.env.NIA_APPROVAL_LEDGER ||
  path.join(process.cwd(), 'data/aios/approval-ledger.jsonl')
);

const CHECKPOINT = LEDGER.endsWith('.jsonl')
  ? LEDGER.slice(0, -6) + '.v2.anchor.json'
  : LEDGER + '.v2.anchor.json';

const LOCK = LEDGER + '.lock';

function fail(message, code) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function ensureLedger() {
  fs.mkdirSync(path.dirname(LEDGER), { recursive: true });

  try {
    fs.writeFileSync(LEDGER, '', { flag: 'wx', mode: 0o600 });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
}

function parseBuffer(buffer) {
  if (buffer.length === 0) return [];

  if (buffer[buffer.length - 1] !== 10) {
    throw fail(
      'Approval ledger has an incomplete final line',
      'APPROVAL_LEDGER_INCOMPLETE_LINE'
    );
  }

  const text = buffer.toString('utf8');

  if (!Buffer.from(text, 'utf8').equals(buffer)) {
    throw fail(
      'Approval ledger contains invalid UTF-8',
      'APPROVAL_LEDGER_INVALID_ENCODING'
    );
  }

  const lines = text.slice(0, -1).split('\n');

  return lines.map((line, index) => {
    if (!line) {
      throw fail(
        `Approval ledger contains an empty record at line ${index + 1}`,
        'APPROVAL_LEDGER_INVALID_RECORD'
      );
    }

    let record;

    try {
      record = JSON.parse(line);
    } catch (error) {
      throw fail(
        `Approval ledger JSON is invalid at line ${index + 1}: ${error.message}`,
        'APPROVAL_LEDGER_CORRUPT'
      );
    }

    if (!record || typeof record !== 'object' || Array.isArray(record)) {
      throw fail(
        `Approval ledger record ${index + 1} is not an object`,
        'APPROVAL_LEDGER_INVALID_RECORD'
      );
    }

    return record;
  });
}

function baseHash(legacyDigest, legacyLines) {
  return sha256(
    `NIA-APPROVAL-LEDGER-V2-LEGACY-BOUNDARY:${legacyDigest}:${legacyLines}`
  );
}

function prefixForLines(buffer, count) {
  if (count === 0) return Buffer.alloc(0);

  let found = 0;

  for (let i = 0; i < buffer.length; i++) {
    if (buffer[i] === 10 && ++found === count) {
      return buffer.subarray(0, i + 1);
    }
  }

  throw fail(
    'Legacy checkpoint line boundary exceeds ledger length',
    'APPROVAL_LEDGER_CHECKPOINT_MISMATCH'
  );
}

function readCheckpoint() {
  if (!fs.existsSync(CHECKPOINT)) return null;

  let checkpoint;

  try {
    checkpoint = JSON.parse(fs.readFileSync(CHECKPOINT, 'utf8'));
  } catch (error) {
    throw fail(
      `V2 checkpoint cannot be read: ${error.message}`,
      'APPROVAL_LEDGER_CHECKPOINT_CORRUPT'
    );
  }

  if (
    !checkpoint ||
    checkpoint.version !== 2 ||
    checkpoint.algorithm !== 'SHA-256' ||
    !Number.isSafeInteger(checkpoint.legacy_lines) ||
    !Number.isSafeInteger(checkpoint.v2_lines) ||
    !Number.isSafeInteger(checkpoint.ledger_lines) ||
    checkpoint.legacy_lines < 0 ||
    checkpoint.v2_lines < 0 ||
    checkpoint.ledger_lines !== checkpoint.legacy_lines + checkpoint.v2_lines ||
    typeof checkpoint.legacy_digest !== 'string' ||
    typeof checkpoint.base_hash !== 'string' ||
    typeof checkpoint.final_chain_hash !== 'string'
  ) {
    throw fail(
      'V2 checkpoint has an invalid structure',
      'APPROVAL_LEDGER_CHECKPOINT_CORRUPT'
    );
  }

  return checkpoint;
}

function atomicWriteCheckpoint(checkpoint) {
  const directory = path.dirname(CHECKPOINT);
  const temporary = `${CHECKPOINT}.${process.pid}.${crypto.randomUUID()}.tmp`;
  const content = JSON.stringify(checkpoint, null, 2) + '\n';

  let fd;

  try {
    fd = fs.openSync(temporary, 'wx', 0o600);
    fs.writeFileSync(fd, content, 'utf8');
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = undefined;

    fs.renameSync(temporary, CHECKPOINT);

    let dirFd;

    try {
      dirFd = fs.openSync(directory, 'r');
      fs.fsyncSync(dirFd);
    } catch (error) {
      if (!['EINVAL', 'ENOTSUP', 'EISDIR', 'EPERM'].includes(error.code)) {
        throw error;
      }
    } finally {
      if (dirFd !== undefined) fs.closeSync(dirFd);
    }
  } catch (error) {
    if (fd !== undefined) {
      try { fs.closeSync(fd); } catch (_) {}
    }

    try { fs.unlinkSync(temporary); } catch (_) {}
    throw error;
  }
}

function initializeCheckpoint(buffer, records) {
  const legacyLines = records.length;
  const legacyPrefix = prefixForLines(buffer, legacyLines);
  const legacyDigest = sha256(legacyPrefix);
  const initialHash = baseHash(legacyDigest, legacyLines);

  const checkpoint = {
    version: 2,
    algorithm: 'SHA-256',
    legacy_lines: legacyLines,
    legacy_bytes: legacyPrefix.length,
    legacy_digest: legacyDigest,
    legacy_status: 'UNVERIFIED',
    base_hash: initialHash,
    v2_lines: 0,
    ledger_lines: legacyLines,
    final_chain_hash: initialHash,
    updated_at: new Date().toISOString()
  };

  atomicWriteCheckpoint(checkpoint);
  return checkpoint;
}

function assessIntegrity(buffer, records, checkpoint) {
  const result = {
    valid: false,
    v2_status: 'MISMATCH',
    legacy_status: 'UNVERIFIED',
    legacy_lines: checkpoint.legacy_lines,
    v2_lines: checkpoint.v2_lines,
    ledger_lines: records.length,
    computed_hash: null
  };

  try {
    if (records.length < checkpoint.ledger_lines) {
      result.error = 'Ledger is shorter than its checkpoint';
      return result;
    }

    const legacyPrefix = prefixForLines(buffer, checkpoint.legacy_lines);
    const legacyDigest = sha256(legacyPrefix);

    if (
      legacyPrefix.length !== checkpoint.legacy_bytes ||
      legacyDigest !== checkpoint.legacy_digest
    ) {
      result.error = 'Historical legacy bytes do not match the v2 boundary';
      return result;
    }

    const expectedBase = baseHash(legacyDigest, checkpoint.legacy_lines);

    if (expectedBase !== checkpoint.base_hash) {
      result.error = 'V2 legacy boundary hash does not match';
      return result;
    }

    const text = buffer.toString('utf8');
    const lines = text.length ? text.slice(0, -1).split('\n') : [];

    let previous = expectedBase;
    let checkpointHash = expectedBase;

    for (let i = checkpoint.legacy_lines; i < lines.length; i++) {
      previous = sha256(previous + lines[i]);

      if (i + 1 === checkpoint.ledger_lines) {
        checkpointHash = previous;
      }
    }

    if (checkpointHash !== checkpoint.final_chain_hash) {
      result.error = 'V2 chain does not match its checkpoint';
      return result;
    }

    result.computed_hash = previous;

    if (records.length > checkpoint.ledger_lines) {
      result.valid = false;
      result.v2_status = 'RECOVERY_REQUIRED';
      result.recoverable = true;
      result.uncheckpointed_lines = records.length - checkpoint.ledger_lines;
      result.error = 'Valid appended records exist beyond the checkpoint';
      return result;
    }

    result.valid = true;
    result.v2_status = 'VERIFIED';
    result.v2_lines = records.length - checkpoint.legacy_lines;
    return result;
  } catch (error) {
    result.error = error.message;
    return result;
  }
}

function verifyIntegrity() {
  ensureLedger();

  const buffer = fs.readFileSync(LEDGER);
  const records = parseBuffer(buffer);
  const checkpoint = readCheckpoint();

  if (!checkpoint) {
    return {
      valid: false,
      v2_status: 'UNAVAILABLE',
      legacy_status: 'UNVERIFIED',
      legacy_lines: records.length,
      v2_lines: 0,
      ledger_lines: records.length,
      error: 'V2 checkpoint has not been initialized'
    };
  }

  return assessIntegrity(buffer, records, checkpoint);
}

function acquireLock() {
  fs.mkdirSync(path.dirname(LOCK), { recursive: true });

  try {
    fs.mkdirSync(LOCK, { mode: 0o700 });
  } catch (error) {
    if (error.code === 'EEXIST') {
      throw fail(
        'Approval ledger is locked by another writer; no write was attempted',
        'APPROVAL_LEDGER_LOCKED'
      );
    }
    throw error;
  }

  const token = crypto.randomUUID();

  try {
    fs.writeFileSync(
      path.join(LOCK, 'owner.json'),
      JSON.stringify({
        token,
        pid: process.pid,
        hostname: os.hostname(),
        created_at: new Date().toISOString()
      }),
      { flag: 'wx', mode: 0o600 }
    );
  } catch (error) {
    try { fs.rmSync(LOCK, { recursive: true, force: true }); } catch (_) {}
    throw error;
  }

  return () => {
    try {
      const owner = JSON.parse(
        fs.readFileSync(path.join(LOCK, 'owner.json'), 'utf8')
      );

      if (owner.token === token) {
        fs.rmSync(LOCK, { recursive: true, force: true });
      }
    } catch (_) {}
  };
}

function appendDurably(line) {
  const fd = fs.openSync(LEDGER, 'a', 0o600);

  try {
    const buffer = Buffer.from(line + '\n', 'utf8');
    let offset = 0;

    while (offset < buffer.length) {
      offset += fs.writeSync(
        fd,
        buffer,
        offset,
        buffer.length - offset
      );
    }

    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

function appendLocked(event) {
  if (!event || typeof event !== 'object' || Array.isArray(event)) {
    throw fail(
      'Approval ledger append requires an event object',
      'APPROVAL_LEDGER_INVALID_EVENT'
    );
  }

  ensureLedger();

  const buffer = fs.readFileSync(LEDGER);
  const records = parseBuffer(buffer);

  let checkpoint = readCheckpoint();

  if (!checkpoint) {
    checkpoint = initializeCheckpoint(buffer, records);
  } else {
    const assessment = assessIntegrity(buffer, records, checkpoint);

    if (!assessment.valid) {
      throw fail(
        assessment.error || 'Approval ledger integrity check failed',
        assessment.v2_status === 'RECOVERY_REQUIRED'
          ? 'APPROVAL_LEDGER_RECOVERY_REQUIRED'
          : 'APPROVAL_LEDGER_INTEGRITY_FAILURE'
      );
    }
  }

  const record = {
    event_id: crypto.randomUUID(),
    timestamp: new Date().toISOString(),
    ...event
  };

  const line = JSON.stringify(record);
  const nextHash = sha256(checkpoint.final_chain_hash + line);

  appendDurably(line);

  const nextCheckpoint = {
    ...checkpoint,
    v2_lines: checkpoint.v2_lines + 1,
    ledger_lines: checkpoint.ledger_lines + 1,
    final_chain_hash: nextHash,
    updated_at: new Date().toISOString()
  };

  try {
    atomicWriteCheckpoint(nextCheckpoint);
  } catch (error) {
    const committed = fail(
      'Ledger event ' + record.event_id +
      ' was written, but checkpoint update failed: ' + error.message,
      'APPROVAL_LEDGER_CHECKPOINT_UPDATE_FAILED'
    );

    committed.event_id = record.event_id;
    committed.ledger_committed = true;
    throw committed;
  }

  return record;
}

function append(event) {
  const release = acquireLock();

  try {
    return appendLocked(event);
  } finally {
    release();
  }
}

function recoverCheckpoint() {
  const release = acquireLock();

  try {
    ensureLedger();

    const buffer = fs.readFileSync(LEDGER);
    const records = parseBuffer(buffer);
    const checkpoint = readCheckpoint();

    if (!checkpoint) {
      throw fail(
        'Cannot recover without an existing v2 checkpoint',
        'APPROVAL_LEDGER_CHECKPOINT_UNAVAILABLE'
      );
    }

    const assessment = assessIntegrity(buffer, records, checkpoint);

    if (assessment.v2_status === 'VERIFIED') {
      return assessment;
    }

    if (assessment.v2_status !== 'RECOVERY_REQUIRED') {
      throw fail(
        assessment.error || 'Checkpoint recovery validation failed',
        'APPROVAL_LEDGER_INTEGRITY_FAILURE'
      );
    }

    const updated = {
      ...checkpoint,
      v2_lines: records.length - checkpoint.legacy_lines,
      ledger_lines: records.length,
      final_chain_hash: assessment.computed_hash,
      updated_at: new Date().toISOString()
    };

    atomicWriteCheckpoint(updated);

    return verifyIntegrity();
  } finally {
    release();
  }
}

function readAll() {
  ensureLedger();

  const buffer = fs.readFileSync(LEDGER);
  const records = parseBuffer(buffer);
  const checkpoint = readCheckpoint();

  if (checkpoint) {
    const assessment = assessIntegrity(buffer, records, checkpoint);

    if (!assessment.valid) {
      throw fail(
        assessment.error || 'Approval ledger integrity check failed',
        assessment.v2_status === 'RECOVERY_REQUIRED'
          ? 'APPROVAL_LEDGER_RECOVERY_REQUIRED'
          : 'APPROVAL_LEDGER_INTEGRITY_FAILURE'
      );
    }
  }

  return records;
}

function createApproval(input = {}) {
  if (['resend_email', 'gmail_email'].includes(String(input.action_type || '').trim())) {
    throw fail(
      'Email approvals must use their dedicated provider workflow',
      'DEDICATED_EMAIL_PATH_REQUIRED'
    );
  }

  const id = `APR-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;

  return append({
    type: 'APPROVAL_REQUESTED',
    approval_id: id,
    objective: String(input.objective || ''),
    action: input.action || null,
    action_type: input.action_type || 'review',
    source: input.source || 'aios',
    provider: input.provider || null,
    model: input.model || null,
    status: 'PENDING',
    execution_allowed: false,
    execution_authorized: false,
    execution_performed: false,
    autonomous_execution: false,
    human_approval_required: true
  });
}

function getApprovalState(approvalId) {
  const events = readAll().filter(
    event => event.approval_id === approvalId
  );

  if (!events.length) return null;

  return events.reduce((state, event) => ({
    ...state,
    ...event
  }), {});
}

function withLedgerLock(callback) {
  const release = acquireLock();

  try {
    return callback();
  } finally {
    release();
  }
}

function decide(approvalId, decision, reviewer = 'human') {
  return withLedgerLock(() => {
    const current = getApprovalState(approvalId);

    if (!current) {
      const error = new Error('Approval not found: ' + approvalId);
      error.statusCode = 404;
      throw error;
    }

    if (['resend_email', 'gmail_email'].includes(current.action_type)) {
      const error = new Error('Email approvals require their dedicated provider decision path');
      error.statusCode = 403;
      throw error;
    }

    const normalized = String(decision).toUpperCase();

    if (!['APPROVED', 'REJECTED'].includes(normalized)) {
      const error = new Error('Decision must be APPROVED or REJECTED');
      error.statusCode = 400;
      throw error;
    }

    return appendLocked({
      type: 'APPROVAL_DECISION',
      approval_id: approvalId,
      previous_status: current.status,
      status: normalized,
      reviewer: String(reviewer || 'human'),
      execution_allowed: false,
      execution_authorized: false,
      execution_performed: false,
      autonomous_execution: false,
      human_approval_required: true
    });
  });
}

function authorizeExecution(approvalId, reviewer = 'human') {
  return withLedgerLock(() => {
    const current = getApprovalState(approvalId);

    if (!current) {
      const error = new Error('Approval not found: ' + approvalId);
      error.statusCode = 404;
      throw error;
    }

    if (['resend_email', 'gmail_email'].includes(current.action_type)) {
      const error = new Error('Email approvals require dedicated provider authorization');
      error.statusCode = 403;
      throw error;
    }

    if (current.status !== 'APPROVED') {
      const error = new Error(
        'Execution authorization requires APPROVED status'
      );
      error.statusCode = 409;
      throw error;
    }

    const name = String(reviewer || '').trim();

    if (!name) {
      const error = new Error('Explicit human reviewer required');
      error.statusCode = 400;
      throw error;
    }

    return appendLocked({
      type: 'EXECUTION_AUTHORIZATION',
      approval_id: approvalId,
      previous_status: current.status,
      status: 'AUTHORIZED',
      reviewer: name,
      execution_allowed: true,
      execution_authorized: true,
      execution_performed: false,
      autonomous_execution: false,
      human_approval_required: true
    });
  });
}

function markExecutionPerformed(approvalId, tool, result = {}) {
  return withLedgerLock(() => {
    const current = getApprovalState(approvalId);

    if (!current) {
      const error = new Error('Approval not found: ' + approvalId);
      error.statusCode = 404;
      throw error;
    }

    if (['resend_email', 'gmail_email'].includes(current.action_type)) {
      const error = new Error('Email approvals require dedicated provider outcome recording');
      error.statusCode = 403;
      throw error;
    }

    if (current.status !== 'AUTHORIZED') {
      const error = new Error(
        'Execution requires AUTHORIZED approval state'
      );
      error.statusCode = 409;
      throw error;
    }

    if (current.execution_performed === true) {
      const error = new Error('Execution authorization already consumed');
      error.statusCode = 409;
      throw error;
    }

    return appendLocked({
      type: 'EXECUTION_PERFORMED',
      approval_id: approvalId,
      previous_status: current.status,
      status: 'EXECUTED',
      tool: String(tool || ''),
      reviewer: current.reviewer || null,
      execution_allowed: true,
      execution_authorized: true,
      execution_performed: true,
      autonomous_execution: false,
      human_approval_required: true,
      result_status: result?.status || null
    });
  });
}


function validateResendDigest(value) {
  const digest = String(value || '').trim().toLowerCase();

  if (!/^[a-f0-9]{64}$/.test(digest)) {
    const error = new Error('A valid SHA-256 email payload digest is required');
    error.statusCode = 400;
    throw error;
  }

  return digest;
}

function resendApprovalOrThrow(approvalId) {
  const current = getApprovalState(approvalId);

  if (!current) {
    const error = new Error('Approval not found: ' + approvalId);
    error.statusCode = 404;
    throw error;
  }

  if (current.action_type !== 'resend_email') {
    const error = new Error('Approval is not a Resend email approval');
    error.statusCode = 403;
    throw error;
  }

  return current;
}

function createResendApproval({
  payload_sha256,
  objective = 'Owner-reviewed Resend email',
  source = 'resend-workflow'
} = {}) {
  const digest = validateResendDigest(payload_sha256);
  const id = `APR-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;

  return append({
    type: 'APPROVAL_REQUESTED',
    approval_id: id,
    objective: String(objective).slice(0, 240),
    action: 'Send the exact owner-reviewed email payload identified by its SHA-256 digest',
    action_type: 'resend_email',
    source: String(source).slice(0, 80),
    provider: 'resend',
    payload_sha256: digest,
    status: 'PENDING',
    execution_allowed: false,
    execution_authorized: false,
    execution_performed: false,
    execution_claimed: false,
    autonomous_execution: false,
    human_approval_required: true
  });
}

function decideResendApproval(approvalId, decision, reviewer) {
  return withLedgerLock(() => {
    const current = resendApprovalOrThrow(approvalId);
    const normalized = String(decision || '').toUpperCase();
    const name = String(reviewer || '').trim();

    if (!['APPROVED', 'REJECTED'].includes(normalized)) {
      const error = new Error('Decision must be APPROVED or REJECTED');
      error.statusCode = 400;
      throw error;
    }

    if (current.status !== 'PENDING') {
      const error = new Error('Resend decision requires PENDING status');
      error.statusCode = 409;
      throw error;
    }

    if (!name) {
      const error = new Error('Explicit human reviewer required');
      error.statusCode = 400;
      throw error;
    }

    return appendLocked({
      type: 'RESEND_APPROVAL_DECISION',
      approval_id: approvalId,
      action_type: 'resend_email',
      payload_sha256: current.payload_sha256,
      previous_status: current.status,
      status: normalized,
      reviewer: name,
      execution_allowed: false,
      execution_authorized: false,
      execution_performed: false,
      execution_claimed: false,
      autonomous_execution: false,
      human_approval_required: true
    });
  });
}

function authorizeResendExecution(approvalId, payload_sha256, reviewer) {
  return withLedgerLock(() => {
    const current = resendApprovalOrThrow(approvalId);
    const digest = validateResendDigest(payload_sha256);
    const name = String(reviewer || '').trim();

    if (current.status !== 'APPROVED' || current.payload_sha256 !== digest) {
      const error = new Error('Resend authorization requires the approved exact payload');
      error.statusCode = 409;
      throw error;
    }

    if (!name) {
      const error = new Error('Explicit authenticated owner reviewer required');
      error.statusCode = 400;
      throw error;
    }

    return appendLocked({
      type: 'RESEND_EXECUTION_AUTHORIZATION',
      approval_id: approvalId,
      action_type: 'resend_email',
      payload_sha256: digest,
      previous_status: current.status,
      status: 'AUTHORIZED',
      reviewer: name,
      execution_allowed: true,
      execution_authorized: true,
      execution_performed: false,
      execution_claimed: false,
      autonomous_execution: false,
      human_approval_required: true
    });
  });
}

function claimResendExecution(approvalId, payload_sha256) {
  return withLedgerLock(() => {
    const current = resendApprovalOrThrow(approvalId);
    const digest = validateResendDigest(payload_sha256);

    if (
      current.status !== 'AUTHORIZED' ||
      current.payload_sha256 !== digest ||
      current.execution_claimed === true ||
      current.execution_performed === true
    ) {
      const error = new Error('Resend authorization is invalid, mismatched, or already consumed');
      error.statusCode = 409;
      throw error;
    }

    const claimId = crypto.randomUUID();

    const event = appendLocked({
      type: 'RESEND_EXECUTION_CLAIMED',
      approval_id: approvalId,
      action_type: 'resend_email',
      payload_sha256: digest,
      claim_id: claimId,
      previous_status: current.status,
      status: 'CLAIMED',
      reviewer: current.reviewer || null,
      execution_allowed: true,
      execution_authorized: true,
      execution_performed: false,
      execution_claimed: true,
      autonomous_execution: false,
      human_approval_required: true
    });

    return { ...event, claim_id: claimId };
  });
}

function markResendOutcome(
  approvalId,
  payload_sha256,
  claim_id,
  outcome,
  provider_status = null,
  provider_id = null
) {
  return withLedgerLock(() => {
    const current = resendApprovalOrThrow(approvalId);
    const digest = validateResendDigest(payload_sha256);
    const claimId = String(claim_id || '').trim();
    const normalized = String(outcome || '').toUpperCase();

    if (!['SENT', 'OUTCOME_UNKNOWN'].includes(normalized)) {
      const error = new Error('Outcome must be SENT or OUTCOME_UNKNOWN');
      error.statusCode = 400;
      throw error;
    }

    if (
      current.status !== 'CLAIMED' ||
      current.execution_claimed !== true ||
      current.execution_performed === true ||
      current.payload_sha256 !== digest ||
      !claimId ||
      current.claim_id !== claimId
    ) {
      const error = new Error('Matching unconsumed Resend execution claim required');
      error.statusCode = 409;
      throw error;
    }

    return appendLocked({
      type: 'RESEND_EXECUTION_OUTCOME',
      approval_id: approvalId,
      action_type: 'resend_email',
      payload_sha256: digest,
      claim_id: claimId,
      previous_status: current.status,
      status: normalized,
      provider: 'resend',
      provider_status: Number.isInteger(provider_status) ? provider_status : null,
      provider_id: typeof provider_id === 'string' ? provider_id.slice(0, 160) : null,
      execution_allowed: true,
      execution_authorized: true,
      execution_performed: normalized === 'SENT',
      execution_claimed: true,
      autonomous_execution: false,
      human_approval_required: true
    });
  });
}


function validateGmailDigest(value) {
  const digest = String(value || '').trim().toLowerCase();

  if (!/^[a-f0-9]{64}$/.test(digest)) {
    const error = new Error('A valid SHA-256 email payload digest is required');
    error.statusCode = 400;
    throw error;
  }

  return digest;
}

function gmailApprovalOrThrow(approvalId) {
  const current = getApprovalState(approvalId);

  if (!current) {
    const error = new Error('Approval not found: ' + approvalId);
    error.statusCode = 404;
    throw error;
  }

  if (current.action_type !== 'gmail_email') {
    const error = new Error('Approval is not a Gmail email approval');
    error.statusCode = 403;
    throw error;
  }

  return current;
}

function createGmailApproval({
  payload_sha256,
  objective = 'Owner-reviewed Gmail email',
  source = 'gmail-workflow'
} = {}) {
  const digest = validateGmailDigest(payload_sha256);
  const id = `APR-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;

  return append({
    type: 'APPROVAL_REQUESTED',
    approval_id: id,
    objective: String(objective).slice(0, 240),
    action: 'Send the exact owner-reviewed email payload identified by its SHA-256 digest',
    action_type: 'gmail_email',
    source: String(source).slice(0, 80),
    provider: 'gmail',
    payload_sha256: digest,
    status: 'PENDING',
    execution_allowed: false,
    execution_authorized: false,
    execution_performed: false,
    execution_claimed: false,
    autonomous_execution: false,
    human_approval_required: true
  });
}

function decideGmailApproval(approvalId, decision, reviewer) {
  return withLedgerLock(() => {
    const current = gmailApprovalOrThrow(approvalId);
    const normalized = String(decision || '').toUpperCase();
    const name = String(reviewer || '').trim();

    if (!['APPROVED', 'REJECTED'].includes(normalized)) {
      const error = new Error('Decision must be APPROVED or REJECTED');
      error.statusCode = 400;
      throw error;
    }

    if (current.status !== 'PENDING') {
      const error = new Error('Gmail decision requires PENDING status');
      error.statusCode = 409;
      throw error;
    }

    if (!name) {
      const error = new Error('Explicit human reviewer required');
      error.statusCode = 400;
      throw error;
    }

    return appendLocked({
      type: 'GMAIL_APPROVAL_DECISION',
      approval_id: approvalId,
      action_type: 'gmail_email',
      provider: 'gmail',
      payload_sha256: current.payload_sha256,
      previous_status: current.status,
      status: normalized,
      reviewer: name,
      execution_allowed: false,
      execution_authorized: false,
      execution_performed: false,
      execution_claimed: false,
      autonomous_execution: false,
      human_approval_required: true
    });
  });
}

function authorizeGmailExecution(approvalId, payload_sha256, reviewer) {
  return withLedgerLock(() => {
    const current = gmailApprovalOrThrow(approvalId);
    const digest = validateGmailDigest(payload_sha256);
    const name = String(reviewer || '').trim();

    if (current.status !== 'APPROVED' || current.payload_sha256 !== digest) {
      const error = new Error('Gmail authorization requires the approved exact payload');
      error.statusCode = 409;
      throw error;
    }

    if (!name) {
      const error = new Error('Explicit authenticated owner reviewer required');
      error.statusCode = 400;
      throw error;
    }

    return appendLocked({
      type: 'GMAIL_EXECUTION_AUTHORIZATION',
      approval_id: approvalId,
      action_type: 'gmail_email',
      provider: 'gmail',
      payload_sha256: digest,
      previous_status: current.status,
      status: 'AUTHORIZED',
      reviewer: name,
      execution_allowed: true,
      execution_authorized: true,
      execution_performed: false,
      execution_claimed: false,
      autonomous_execution: false,
      human_approval_required: true
    });
  });
}

function claimGmailExecution(approvalId, payload_sha256) {
  return withLedgerLock(() => {
    const current = gmailApprovalOrThrow(approvalId);
    const digest = validateGmailDigest(payload_sha256);

    if (
      current.status !== 'AUTHORIZED' ||
      current.payload_sha256 !== digest ||
      current.execution_claimed === true ||
      current.execution_performed === true
    ) {
      const error = new Error('Gmail authorization is invalid, mismatched, or already consumed');
      error.statusCode = 409;
      throw error;
    }

    const claimId = crypto.randomUUID();

    const event = appendLocked({
      type: 'GMAIL_EXECUTION_CLAIMED',
      approval_id: approvalId,
      action_type: 'gmail_email',
      provider: 'gmail',
      payload_sha256: digest,
      claim_id: claimId,
      previous_status: current.status,
      status: 'CLAIMED',
      reviewer: current.reviewer || null,
      execution_allowed: true,
      execution_authorized: true,
      execution_performed: false,
      execution_claimed: true,
      autonomous_execution: false,
      human_approval_required: true
    });

    return { ...event, claim_id: claimId };
  });
}

function markGmailOutcome(
  approvalId,
  payload_sha256,
  claim_id,
  outcome,
  provider_status = null,
  provider_id = null
) {
  return withLedgerLock(() => {
    const current = gmailApprovalOrThrow(approvalId);
    const digest = validateGmailDigest(payload_sha256);
    const claimId = String(claim_id || '').trim();
    const normalized = String(outcome || '').toUpperCase();

    if (!['SENT', 'OUTCOME_UNKNOWN'].includes(normalized)) {
      const error = new Error('Outcome must be SENT or OUTCOME_UNKNOWN');
      error.statusCode = 400;
      throw error;
    }

    if (
      current.status !== 'CLAIMED' ||
      current.execution_claimed !== true ||
      current.execution_performed === true ||
      current.payload_sha256 !== digest ||
      !claimId ||
      current.claim_id !== claimId
    ) {
      const error = new Error('Matching unconsumed Gmail execution claim required');
      error.statusCode = 409;
      throw error;
    }

    return appendLocked({
      type: 'GMAIL_EXECUTION_OUTCOME',
      approval_id: approvalId,
      action_type: 'gmail_email',
      payload_sha256: digest,
      claim_id: claimId,
      previous_status: current.status,
      status: normalized,
      provider: 'gmail',
      provider_status: Number.isInteger(provider_status) ? provider_status : null,
      provider_id: typeof provider_id === 'string' ? provider_id.slice(0, 160) : null,
      execution_allowed: true,
      execution_authorized: true,
      execution_performed: normalized === 'SENT',
      execution_claimed: true,
      autonomous_execution: false,
      human_approval_required: true
    });
  });
}

module.exports = {
  LEDGER,
  append,
  readAll,
  createApproval,
  getApprovalState,
  decide,
  authorizeExecution,
  markExecutionPerformed,
  createResendApproval,
  createGmailApproval,
  decideGmailApproval,
  authorizeGmailExecution,
  claimGmailExecution,
  markGmailOutcome,
  decideResendApproval,
  authorizeResendExecution,
  claimResendExecution,
  markResendOutcome,
  verifyIntegrity,
  recoverCheckpoint
};
