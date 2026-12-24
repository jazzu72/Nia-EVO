'use strict';

const readiness = require('./submission-status');

function evaluateFunding() {
  const status = readiness.getStatus();

  let decision;
  let reason;

  if (status.status === 'NO_SUBMISSIONS') {
    decision = 'PREPARE_GRANT_PACKAGE';
    reason = 'No submission record exists.';
  } else {
    const score = Number.parseFloat(
      String(status.readiness?.score ?? '')
    );

    if (!Number.isFinite(score)) {
      decision = 'REVIEW_READINESS_DATA';
      reason = 'Readiness score is missing or invalid.';
    } else if (score < 90) {
      decision = 'COMPLETE_REQUIREMENTS';
      reason = 'Outstanding requirements remain.';
    } else {
      decision = 'READY_FOR_OWNER_REVIEW';
      reason = 'Checklist threshold reached; independent verification and owner approval remain required.';
    }
  }

  return {
    system: 'NIA FUNDING STATE ENGINE',
    status: 'READ_ONLY_ASSESSMENT',
    decision,
    reason,
    grantStatus: status,
    execution: {
      status: 'NOT_EXECUTED',
      execution_performed: false,
      execution_allowed: false,
      execution_authorized: false,
      autonomous_execution: false,
      external_side_effects_allowed: false,
      human_approval_required: true
    },
    timestamp: new Date().toISOString()
  };
}

module.exports = { evaluateFunding };
