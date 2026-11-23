'use strict';

const { createHash } = require('node:crypto');

const REQUIRED = [
  'sourceAuthority',
  'opportunityIdentity',
  'applicantEligibility',
  'deadline',
  'applicationRoute'
];

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);

  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value).sort().map(key => [key, canonical(value[key])])
    );
  }

  return value;
}

function fingerprint(value) {
  return createHash('sha256')
    .update(JSON.stringify(canonical(value)))
    .digest('hex');
}

function nonempty(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function timestamp(value) {
  if (!nonempty(value)) return NaN;
  return Date.parse(value);
}

function evaluate({ candidate, profile, assessment, now = Date.now() }) {
  const blockers = [];
  const clock = now instanceof Date ? now.getTime() : now;

  if (!Number.isFinite(clock)) throw new TypeError('INVALID_CLOCK');

  if (!candidate || !profile || !assessment) {
    return result('RESEARCH_REQUIRED', ['MISSING_INPUT']);
  }

  if (!nonempty(candidate.id)) blockers.push('MISSING_CANDIDATE_ID');

  const candidateStatus = [candidate.verificationStatus, candidate.status]
    .filter(value => typeof value === 'string')
    .map(value => value.trim().toUpperCase());

  const candidateRejected = candidateStatus.some(status =>
    ['REJECTED', 'INELIGIBLE', 'BLOCKED'].includes(status)
  );

  if (candidateRejected) blockers.push('CANDIDATE_EXPLICITLY_REJECTED');

  if (assessment.candidateFingerprint !== fingerprint(candidate)) {
    blockers.push('CANDIDATE_CHANGED_OR_UNBOUND');
  }

  if (assessment.profileFingerprint !== fingerprint(profile)) {
    blockers.push('PROFILE_CHANGED_OR_UNBOUND');
  }

  if (!nonempty(assessment.id) || !nonempty(assessment.assessor)) {
    blockers.push('ASSESSMENT_ID_OR_ASSESSOR_MISSING');
  }

  const assessedAt = timestamp(assessment.assessedAt);
  const expiresAt = timestamp(assessment.expiresAt);

  if (
    !Number.isFinite(assessedAt) ||
    !Number.isFinite(expiresAt) ||
    assessedAt > clock ||
    expiresAt <= clock ||
    expiresAt <= assessedAt
  ) {
    blockers.push('ASSESSMENT_NOT_CURRENT');
  }

  let failedRequirement = false;

  for (const name of REQUIRED) {
    const check = assessment.checks && assessment.checks[name];

    if (
      !check ||
      !nonempty(check.rationale) ||
      !Array.isArray(check.evidenceRefs) ||
      check.evidenceRefs.length === 0 ||
      !check.evidenceRefs.every(nonempty)
    ) {
      blockers.push(name + ':EVIDENCE_REQUIRED');
      continue;
    }

    if (check.status === 'FAIL') {
      failedRequirement = true;
      blockers.push(name + ':FAILED');
    } else if (check.status !== 'PASS') {
      blockers.push(name + ':UNRESOLVED');
    }
  }

  const deadline = assessment.checks && assessment.checks.deadline;

  if (deadline && deadline.status === 'PASS') {
    if (deadline.mode === 'FIXED') {
      const closesAt = timestamp(deadline.closesAt);

      if (!Number.isFinite(closesAt) || closesAt <= clock) {
        blockers.push('DEADLINE_CLOSED_OR_INVALID');
      }
    } else if (deadline.mode !== 'ROLLING') {
      blockers.push('DEADLINE_MODE_REQUIRED');
    }
  }

  if (blockers.length) {
    return result(
      (failedRequirement || candidateRejected) ? 'INELIGIBLE' : 'RESEARCH_REQUIRED',
      blockers
    );
  }

  return result('ELIGIBLE_FOR_PREPARATION', []);
}

function result(status, blockers) {
  return {
    status,
    preparationAllowed: status === 'ELIGIBLE_FOR_PREPARATION',
    blockers,
    submissionAllowed: false,
    signingAllowed: false,
    financialExecutionAllowed: false,
    ownerApprovalRequired: true
  };
}

module.exports = { REQUIRED, fingerprint, evaluate };
