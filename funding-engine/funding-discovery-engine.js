'use strict';

const fs = require('fs');
const path = require('path');

const PROFILE_PATH = path.join(
  __dirname,
  '..',
  'data',
  'funding',
  'house-of-jazzu-profile.json'
);

function loadProfile() {
  return JSON.parse(fs.readFileSync(PROFILE_PATH, 'utf8'));
}

function unique(items) {
  return [...new Set(items.map(x => String(x).trim()).filter(Boolean))];
}

function buildSearchPlan() {
  const profile = loadProfile();

  const base = profile.targetSponsors.corporateProgramKeywords || [];
  const geography = profile.targetSponsors.geographyPriority || [];
  const industries = profile.targetSponsors.industries || [];
  const portfolio = profile.portfolio || [];
  const themes = profile.impactThemes || [];

  const queries = [];

  /*
    Broad discovery.
  */
  for (const keyword of base) {
    queries.push(keyword);
  }

  /*
    Geography-specific searches.
  */
  for (const geo of geography.slice(0, 5)) {
    for (const keyword of [
      'small business grant',
      'technology grant',
      'startup grant',
      'innovation grant',
      'entrepreneurship program',
      'pitch competition'
    ]) {
      queries.push(`${geo} ${keyword}`);
    }
  }

  /*
    Portfolio-specific searches.
  */
  for (const product of portfolio) {
    queries.push(`"${product.name}" funding`);
    queries.push(`"${product.name}" grant`);
    queries.push(`"${product.name}" accelerator`);
    queries.push(`"${product.name}" innovation challenge`);
  }

  /*
    Impact-specific searches.
  */
  for (const theme of themes) {
    queries.push(`${theme} technology grant`);
    queries.push(`${theme} small business funding`);
    queries.push(`${theme} innovation challenge`);
  }

  /*
    Industry-specific searches.
  */
  for (const industry of industries.slice(0, 10)) {
    queries.push(`${industry} startup grant`);
    queries.push(`${industry} innovation challenge`);
  }

  /*
    High-value combinations.
  */
  queries.push(
    'Virginia AI small business grant',
    'Virginia technology commercialization grant',
    'Virginia startup competition',
    'Virginia innovation challenge',
    'Hampton Roads technology grant',
    'Hampton Roads entrepreneurship funding',
    'Norfolk small business technology grant',
    'financial literacy technology grant youth',
    'financial education innovation challenge',
    'AI economic mobility grant',
    'AI workforce development grant',
    'quantum technology startup funding',
    'quantum computing innovation challenge',
    'edtech financial literacy funding',
    'EV infrastructure small business grant Virginia',
    'corporate technology startup challenge',
    'corporate AI innovation challenge',
    'corporate financial inclusion challenge'
  );

  return unique(queries).map(query => ({
    query,
    geography,
    industries,
    impactThemes: themes
  }));
}

async function discover() {
  const profile = loadProfile();

  return {
    organization: profile.organization.name,
    mode: profile.ownerControls.mode,
    generatedAt: new Date().toISOString(),
    searchPlan: buildSearchPlan(),
    sourcePolicy: {
      requireOfficialUrl: true,
      requireEligibilityEvidence: true,
      requireDeadlineEvidence: true,
      requireFundingAmountEvidence: true,
      neverInventEligibility: true,
      neverInventDeadlines: true,
      neverInventFundingAmounts: true
    },
    safety: {
      submissionAllowed: false,
      signingAllowed: false,
      financialExecutionAllowed: false,
      moneyMovementAllowed: false,
      automaticApprovalAllowed: false,
      ownerApprovalRequired: true,
      ownerSignatureRequired: true
    }
  };
}

module.exports = {
  loadProfile,
  buildSearchPlan,
  discover
};
