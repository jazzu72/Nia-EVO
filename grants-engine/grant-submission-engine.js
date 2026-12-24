'use strict';

const fs = require('fs');
const path = require('path');

const DATA_FILE = path.join(__dirname, 'submissions.json');

const DEFAULT_CHECKLIST = [
  'Executive Summary',
  'Problem Statement',
  'Innovation Description',
  'Milestone Plan',
  'Budget',
  'Founder Information',
  'Financial Documents'
];

function load() {
  if (!fs.existsSync(DATA_FILE)) return [];

  const parsed = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));

  if (!Array.isArray(parsed)) {
    throw new Error('Submission database must contain an array.');
  }

  return parsed;
}

function save(records) {
  const tempFile = `${DATA_FILE}.${process.pid}.tmp`;

  try {
    fs.writeFileSync(
      tempFile,
      JSON.stringify(records, null, 2),
      { mode: 0o600 }
    );

    fs.renameSync(tempFile, DATA_FILE);
  } catch (error) {
    try {
      if (fs.existsSync(tempFile)) fs.unlinkSync(tempFile);
    } catch (_) {}

    throw error;
  }
}

function normalize(record) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) {
    throw new Error('Invalid submission record encountered.');
  }

  const hasChecklist = Array.isArray(record.checklist);

  const checklist = hasChecklist
    ? record.checklist.map(item => ({
        item: String(item.item || 'Unnamed requirement'),
        status: item.status === 'COMPLETE' ? 'COMPLETE' : 'PENDING'
      }))
    : null;

  const completed = checklist
    ? checklist.filter(item => item.status === 'COMPLETE').length
    : null;

  const total = checklist ? checklist.length : null;

  return {
    ...record,
    schemaVersion: record.schemaVersion || 1,
    checklist,
    readiness: checklist && total > 0
      ? {
          score: Math.round((completed / total) * 100),
          completed,
          total,
          evidenceAvailable: false
        }
      : {
          score: null,
          completed: null,
          total: null,
          evidenceAvailable: false,
          assessment: 'INSUFFICIENT_RECORD_DATA'
        },
    legacyRecord: !hasChecklist
  };
}

function createSubmission(grant) {
  if (!grant || typeof grant !== 'object') {
    throw new Error('A grant object is required.');
  }

  const name = String(grant.name || '').trim();
  const amount = Number(grant.amount);

  if (!name) throw new Error('Grant name is required.');

  if (!Number.isFinite(amount) || amount <= 0) {
    throw new Error('A valid positive grant amount is required.');
  }

  const records = load();

  const checklist = DEFAULT_CHECKLIST.map((item, index) => ({
    item,
    status: 'PENDING'
  }));

  const completed = checklist.filter(
    item => item.status === 'COMPLETE'
  ).length;

  const submission = {
    schemaVersion: 2,
    id: `SUB-${Date.now()}`,
    grant: name,
    amount,
    company: 'House of Jazzu',
    status: 'IN_PROGRESS',
    checklist,
    readinessScore: Math.round(
      (completed / checklist.length) * 100
    ),
    nextAction:
      'Complete founder information and financial documentation',
    created: new Date().toISOString(),
    execution: {
      submitted: false,
      executionAuthorized: false,
      ownerApprovalRequired: true
    }
  };

  records.push(submission);
  save(records);

  return normalize(submission);
}

function dashboard() {
  return load().map(normalize);
}

module.exports = {
  createSubmission,
  dashboard
};
