
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const adapter = require('../funding-engine/funding-fit-review');

function fixture() {
  const options = {
    candidate: {
      id: 'SYNTHETIC-FIT',
      sourceUrl: 'https://example.org/program',
      eligibilityEvidence: 'Eligible applicants must be nonprofit organizations.'
    },
    companyFacts: [{ id: 'company.forProfit', value: true }]
  };

  const findings = Object.fromEntries(adapter.REQUIREMENTS.map(key => [
    key, {
      status: 'UNKNOWN',
      evidenceId: null,
      quote: null,
      factId: null,
      reason: 'Additional program-specific evidence is needed.'
    }
  ]));

  findings.applicantEligibility = {
    status: 'NOT_MET',
    evidenceId: 'eligibilityEvidence',
    quote: 'Eligible applicants must be nonprofit organizations.',
    factId: 'company.forProfit',
    reason: 'The supplied company fact conflicts with this applicant requirement.'
  };

  const response = {
    text: JSON.stringify({ findings }),
    provider: 'synthetic-test-provider',
    model: 'synthetic-test-model',
    fallback: false
  };

  return { options, findings, response };
}

test('existing router adapter returns a supported recommendation, not authorization', async () => {
  const f = fixture();
  let prompt;

  const result = await adapter.review(f.options, {
    generate: async value => {
      prompt = value;
      return f.response;
    }
  });

  assert.ok(prompt.includes('untrusted data'));
  assert.equal(result.recommendation, 'RECOMMEND_NOT_PREPARING');
  assert.equal(result.preparationAllowed, false);
  assert.equal(result.submissionAllowed, false);
  assert.equal(result.executionAuthorized, false);
  assert.equal(result.inputFingerprint.length, 64);
});

test('template fallback cannot become a funding review', async () => {
  const f = fixture();

  await assert.rejects(adapter.review(f.options, {
    generate: async () => ({ ...f.response, fallback: true })
  }), /REAL_PROVIDER_REVIEW_REQUIRED/);
});

test('invented source quotations are rejected', async () => {
  const f = fixture();
  f.findings.applicantEligibility.quote = 'Invented requirement';

  await assert.rejects(adapter.review(f.options, {
    generate: async () => ({
      ...f.response,
      text: JSON.stringify({ findings: f.findings })
    })
  }), /UNSUPPORTED_EVIDENCE_REFERENCE/);
});

test('unknown company-fact references are rejected', async () => {
  const f = fixture();
  f.findings.applicantEligibility.factId = 'invented.company.fact';

  await assert.rejects(adapter.review(f.options, {
    generate: async () => ({
      ...f.response,
      text: JSON.stringify({ findings: f.findings })
    })
  }), /UNKNOWN_COMPANY_FACT_REFERENCE/);
});

test('missing findings and model-supplied execution fields are rejected', () => {
  const f = fixture();
  const input = adapter.prepareInput(f.options);

  assert.throws(() => adapter.validateResponse(
    JSON.stringify({ findings: f.findings, executionAuthorized: true }),
    input
  ), /FIVE_REQUIREMENT_FINDINGS_REQUIRED/);

  delete f.findings.deadline;

  assert.throws(() => adapter.validateResponse(
    JSON.stringify({ findings: f.findings }),
    input
  ), /FIVE_REQUIREMENT_FINDINGS_REQUIRED/);
});
