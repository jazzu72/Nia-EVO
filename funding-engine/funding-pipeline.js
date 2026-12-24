'use strict';

const fs = require('fs');
const path = require('path');

const discovery = require('./funding-discovery-engine');
const searchProvider = require('./funding-search-provider');
const normalizer = require('./funding-search-normalizer');
const collector = require('./funding-source-collector');
const intake = require('./verified-funding-intake');

const OUTPUT_PATH = path.join(
  __dirname,
  '..',
  'data',
  'funding',
  'funding-discovery-run.json'
);

function save(payload) {
  fs.mkdirSync(
    path.dirname(OUTPUT_PATH),
    { recursive: true }
  );

  fs.writeFileSync(
    OUTPUT_PATH,
    JSON.stringify(payload, null, 2)
  );
}

function assertSafety(result) {
  const unsafe = [];

  for (const item of result.results || []) {
    if (
      item.submissionAllowed !== false ||
      item.signingAllowed !== false ||
      item.financialExecutionAllowed !== false ||
      item.moneyMovementAllowed !== false ||
      item.automaticApprovalAllowed !== false ||
      item.ownerApprovalRequired !== true ||
      item.ownerSignatureRequired !== true
    ) {
      unsafe.push(item.name);
    }
  }

  if (unsafe.length) {
    throw new Error(
      'SAFETY_BOUNDARY_FAILURE:' +
      unsafe.join(',')
    );
  }

  return true;
}

function calculateRelevance(candidate, profile) {
  const text = [
    candidate.name,
    candidate.searchQuery,
    candidate.eligibilityEvidence,
    candidate.fundingAmountEvidence
  ].join(' ').toLowerCase();

  let score = 0;
  const reasons = [];

  for (const term of [
    'artificial intelligence',
    ' ai ',
    'technology',
    'innovation',
    'small business',
    'startup',
    'entrepreneur',
    'financial literacy',
    'education technology',
    'quantum',
    'workforce',
    'economic mobility',
    'digital inclusion',
    'ev infrastructure'
  ]) {
    if (text.includes(term)) {
      score += 8;
      reasons.push(term.trim());
    }
  }

  for (const geo of profile.targetSponsors.geographyPriority || []) {
    if (text.includes(String(geo).toLowerCase())) {
      score += 10;
      reasons.push(`geography:${geo}`);
    }
  }

  score = Math.min(100, score);

  return {
    score,
    reasons: [...new Set(reasons)]
  };
}

async function run(options = {}) {
  const plan = await discovery.discover();

  if (plan.organization !== 'House of Jazzu') {
    throw new Error('PROFILE_BINDING_FAILED');
  }

  if (plan.mode !== 'OWNER_REVIEW_ONLY') {
    throw new Error('OWNER_MODE_FAILURE');
  }

  const queries = plan.searchPlan.map(
    item => item.query
  );

  console.log('');
  console.log('=== NIA FUNDING DISCOVERY PIPELINE ===');
  console.log('ORGANIZATION:', plan.organization);
  console.log('MODE:', plan.mode);
  console.log('SEARCH PROVIDER:', searchProvider.providerName() || 'NONE');
  console.log('SEARCH QUERIES:', queries.length);
  console.log('');

  const searchResults =
    await searchProvider.searchMany(
      queries,
      {
        limit: options.limit || 5
      }
    );

  console.log(
    'SUCCESSFUL SEARCHES:',
    searchResults.successfulQueries
  );

  console.log(
    'FAILED SEARCHES:',
    searchResults.failedQueries
  );

  if (!searchResults.successfulQueries) {
    throw new Error(
      searchResults.errors?.[0]?.error ||
      'NO_SEARCH_RESULTS'
    );
  }

  const normalized =
    normalizer.normalize(searchResults);

  console.log(
    'RAW NORMALIZED CANDIDATES:',
    normalized.rawCandidateCount
  );

  /*
    Limit fetch volume during first runs.
    This avoids hammering websites.
  */
  const maxCandidates = Number(
    options.maxCandidates || 50
  );

  const candidates =
    normalized.candidates.slice(0, maxCandidates);

  const profile = discovery.loadProfile();

  const collected =
    await collector.collect(candidates);

  console.log(
    'SOURCE PAGES CHECKED:',
    collected.candidateCount
  );

  console.log(
    'FULL EVIDENCE:',
    collected.evidenceFoundCount
  );

  console.log(
    'PARTIAL EVIDENCE:',
    collected.partialEvidenceCount
  );

  /*
    Only FULL evidence enters the final verification gate.
  */
  const verifiedCandidates =
    collected.results
      .filter(item =>
        item.verificationStatus ===
          'EVIDENCE_FOUND_REQUIRES_REVIEW' ||
        item.verificationStatus ===
          'SOURCE_FOUND_REQUIRES_VERIFICATION'
      )
      .map(item => ({
        ...item,
        relevance:
          calculateRelevance(item, profile)
      }));

  verifiedCandidates.sort(
    (a, b) =>
      b.relevance.score -
      a.relevance.score
  );

  const intakeResult =
    intake.intake(verifiedCandidates);

  assertSafety(intakeResult);

  const payload = {
    generatedAt: new Date().toISOString(),

    organization: plan.organization,
    mode: plan.mode,

    search: {
      provider: searchResults.provider,
      queryCount: searchResults.queryCount,
      successfulQueries:
        searchResults.successfulQueries,
      failedQueries:
        searchResults.failedQueries,
      errors: searchResults.errors
    },

    normalization: {
      candidateCount:
        normalized.candidates.length,
      candidatesFetched:
        candidates.length
    },

    collection: {
      checked:
        collected.candidateCount,
      fullEvidence:
        collected.evidenceFoundCount,
      partialEvidence:
        collected.partialEvidenceCount
    },

    verification: {
      submittedToGate:
        verifiedCandidates.length,
      accepted:
        intakeResult.verifiedCount,
      rejected:
        intakeResult.rejectedCount
    },

    safety: {
      submissionAllowed: false,
      signingAllowed: false,
      financialExecutionAllowed: false,
      moneyMovementAllowed: false,
      automaticApprovalAllowed: false,
      ownerApprovalRequired: true,
      ownerSignatureRequired: true
    },

    opportunities:
      intakeResult.results
  };

  save(payload);

  console.log('');
  console.log('=== PIPELINE RESULT ===');
  console.log(
    'SEARCH_RESULTS:',
    normalized.candidates.length
  );
  console.log(
    'SOURCE_PAGES_CHECKED:',
    collected.candidateCount
  );
  console.log(
    'FULL_EVIDENCE:',
    collected.evidenceFoundCount
  );
  console.log(
    'VERIFIED_REVIEW_CANDIDATES:',
    intakeResult.verifiedCount
  );
  console.log(
    'QUARANTINED:',
    intakeResult.rejectedCount
  );
  console.log('OWNER_REVIEW_ONLY: PASS');
  console.log('SUBMISSION: DISABLED');
  console.log('SIGNING: DISABLED');
  console.log('FINANCIAL_EXECUTION: DISABLED');
  console.log('MONEY_MOVEMENT: DISABLED');
  console.log('');
  console.log('ARTIFACT:', OUTPUT_PATH);

  return payload;
}

if (require.main === module) {
  run()
    .then(() => {
      process.exit(0);
    })
    .catch(error => {
      console.error('');
      console.error(
        'FUNDING_PIPELINE_FAILED:',
        error.message
      );
      process.exit(1);
    });
}

module.exports = {
  run,
  calculateRelevance
};
