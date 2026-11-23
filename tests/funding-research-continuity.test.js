
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');

const root = path.resolve(__dirname, '..');

function load(relative, dependencies) {
  const module = { exports: {} };

  vm.runInNewContext(
    fs.readFileSync(path.join(root, relative), 'utf8'),
    {
      module,
      exports: module.exports,
      __dirname: path.dirname(path.join(root, relative)),
      URL,
      require(name) {
        if (!Object.prototype.hasOwnProperty.call(dependencies, name)) {
          throw Error('UNEXPECTED_TEST_DEPENDENCY: ' + name);
        }
        return dependencies[name];
      }
    },
    { filename: relative }
  );

  return module.exports;
}

test('pipeline normalizes distinct queue URLs and forwards research', async () => {
  let collected;
  let saved;

  const pipeline = load('funding-engine/funding-pipeline.js', {
    './funding-discovery-engine': {
      discover: async () => ({
        organization: 'House of Jazzu',
        mode: 'OWNER_REVIEW_ONLY',
        searchPlan: []
      })
    },
    './funding-deduplicator': require('../funding-engine/funding-deduplicator'),
    './funding-source-collector': {
      collect: async rows => {
        collected = rows;
        return {
          results: rows.map(row => ({
            candidateId: row.id,
            name: row.name,
            officialUrl: row.url,
            discoveryUrl: row.url,
            httpStatus: 200,
            eligibilityEvidence: 'Synthetic source excerpt',
            verificationStatus: 'SOURCE_FOUND_REQUIRES_VERIFICATION'
          }))
        };
      }
    },
    './funding-evidence-quality-gate': {
      evaluateQueue: rows => ({
        results: rows.map(row => ({
          ...row,
          quality: { status: 'NEEDS_REVIEW', passedChecks: 1 }
        })),
        verifiedCount: 0,
        needsReviewCount: rows.length,
        rejectedCount: 0
      })
    },
    './funding-opportunity-registry': {
      upsertQueue: rows => {
        saved = rows;
        return { opportunities: rows };
      }
    }
  });

  await pipeline.run([
    { id: 'A', name: 'Same title', source: { url: 'https://example.org/a' } },
    { id: 'B', name: 'Same title', source: { url: 'https://example.org/b' } }
  ]);

  assert.equal(collected.length, 2);
  assert.equal(collected[0].url, 'https://example.org/a');
  assert.equal(saved[0].discoveryEvidence.candidateId, 'A');
  assert.equal(
    saved[0].discoveryEvidence.eligibilityEvidence,
    'Synthetic source excerpt'
  );
  assert.equal(saved[0].discoveryEvidence.assessed, false);
  assert.equal(saved[0].submissionAllowed, false);
});

test('registry saves research without replacing rejection or assessment', () => {
  const name = 'Synthetic opportunity';
  const officialUrl = 'https://example.org/program';
  const id = 'opp-' + crypto.createHash('sha256')
    .update(name.toLowerCase() + '|' + officialUrl)
    .digest('hex').slice(0, 24);

  let saved;

  const registry = load('funding-engine/funding-opportunity-registry.js', {
    fs: {
      existsSync: () => true,
      readFileSync: () => JSON.stringify({
        organization: 'House of Jazzu',
        opportunities: [{
          id, name, officialUrl,
          verificationStatus: 'REJECTED',
          assessment: { marker: 'PRESERVE' }
        }]
      }),
      mkdirSync: () => {},
      writeFileSync: (file, text) => { saved = JSON.parse(text); }
    },
    path,
    crypto
  });

  registry.upsertQueue([{
    name,
    officialUrl,
    verificationStatus: 'EVIDENCE_FOUND_REQUIRES_REVIEW',
    discoveryEvidence: {
      eligibilityEvidence: 'Synthetic excerpt',
      assessed: false
    }
  }]);

  const record = saved.opportunities[0];
  assert.equal(record.verificationStatus, 'REJECTED');
  assert.equal(record.assessment.marker, 'PRESERVE');
  assert.equal(record.discoveryEvidence.eligibilityEvidence, 'Synthetic excerpt');
  assert.equal(record.submissionAllowed, false);
});


test('real evidence reaches pipeline handoff with accurate research counts', async () => {
  const collector = require('../funding-engine/funding-source-collector');
  const gate = require('../funding-engine/funding-evidence-quality-gate');
  const deduplicator = require('../funding-engine/funding-deduplicator');

  let saved;
  const pipeline = load('funding-engine/funding-pipeline.js', {
    './funding-discovery-engine': {
      discover: async () => ({
        organization: 'House of Jazzu',
        mode: 'OWNER_REVIEW_ONLY',
        searchPlan: []
      })
    },
    './funding-deduplicator': deduplicator,
    './funding-source-collector': {
      collect: async candidates => ({
        results: candidates.map(candidate =>
          collector.collectCandidate(candidate, {
            statusCode: 200,
            contentType: 'text/html',
            body: [
              '<h1>Synthetic research program</h1>',
              '<p>Opportunity number: TEST-12345</p>',
              '<p>Eligible applicants include for-profit small business organizations.</p>',
              '<p>Application deadline: December 31, 2099.</p>',
              '<p>Maximum award: $10,000.</p>',
              '<p>How to apply: submit an application through the program portal.</p>'
            ].join(' ')
          })
        )
      })
    },
    './funding-evidence-quality-gate': gate,
    './funding-opportunity-registry': {
      upsertQueue(rows) {
        saved = rows;
        return { opportunities: rows };
      }
    }
  });

  const report = await pipeline.run([{
    id: 'SYNTHETIC-PIPELINE-CONTINUITY',
    name: 'Synthetic research program',
    source: { url: 'https://example.org/synthetic-program' }
  }]);

  assert.equal(saved.length, 1);
  assert.equal(
    saved[0].discoveryEvidence.candidateId,
    'SYNTHETIC-PIPELINE-CONTINUITY'
  );
  assert.ok(saved[0].discoveryEvidence.eligibilityEvidence);
  assert.ok(saved[0].discoveryEvidence.deadlineEvidence);
  assert.equal(
    saved[0].verificationStatus,
    'EVIDENCE_FOUND_REQUIRES_REVIEW'
  );
  assert.equal(saved[0].reviewPriority, 'HIGH');
  assert.equal(saved[0].discoveryEvidence.assessed, false);
  assert.equal(saved[0].submissionAllowed, false);
  assert.equal(saved[0].financialExecutionAllowed, false);

  assert.equal(report.evidenceFoundCount, 1);
  assert.equal(report.qualityGate.evidenceFoundCount, 1);
  assert.equal(report.qualityGate.verifiedCount, 0);
});
