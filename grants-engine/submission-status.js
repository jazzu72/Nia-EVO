'use strict';

const submission = require('./grant-submission-engine');

function getStatus() {
  const records = submission.dashboard();

  if (!records.length) {
    return {
      system: 'NIA GRANT SUBMISSION INTELLIGENCE',
      status: 'NO_SUBMISSIONS',
      recordCount: 0,
      readiness: {
        score: null,
        verified: false
      },
      nextAction: 'PREPARE_GRANT_PACKAGE',
      executionAuthorized: false
    };
  }

  const latest = records[records.length - 1];
  const checklist = latest.checklist;

  if (!Array.isArray(checklist) || checklist.length === 0) {
    return {
      system: 'NIA GRANT SUBMISSION INTELLIGENCE',
      status: 'INSUFFICIENT_RECORD_DATA',
      recordCount: records.length,
      grant: {
        name: latest.grant || null,
        amount: latest.amount ?? null
      },
      historicalStatus: latest.status || null,
      legacyRecord: true,
      readiness: {
        score: null,
        completed: null,
        total: null,
        verified: false,
        assessment: 'INSUFFICIENT_RECORD_DATA'
      },
      checklist: null,
      nextAction: 'REVIEW_SOURCE_DOCUMENTATION',
      executionAuthorized: false,
      ownerApprovalRequired: true
    };
  }

  const completed = checklist.filter(
    item => item.status === 'COMPLETE'
  ).length;

  const total = checklist.length;
  const pending = total - completed;
  const score = Math.round((completed / total) * 100);

  return {
    system: 'NIA GRANT SUBMISSION INTELLIGENCE',
    status: 'ASSESSMENT_AVAILABLE',
    recordCount: records.length,
    grant: {
      name: latest.grant || null,
      amount: latest.amount ?? null
    },
    historicalStatus: latest.status || null,
    legacyRecord: Boolean(latest.legacyRecord),
    readiness: {
      score,
      completed,
      pending,
      total,
      verified: false,
      assessment: 'CHECKLIST_PROGRESS_ONLY'
    },
    checklist,
    nextAction: pending > 0
      ? 'COMPLETE_PENDING_REQUIREMENTS'
      : 'REQUEST_INDEPENDENT_VERIFICATION',
    executionAuthorized: false,
    ownerApprovalRequired: true,
    updated: new Date().toISOString()
  };
}

module.exports = { getStatus };
