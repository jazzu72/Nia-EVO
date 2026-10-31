const { readVaultJSON } = require("../tools/vault-helpers");
const https = require("https");
const fs = require("fs");
const path = require("path");

const PROFILE_PATH = path.join(
  __dirname, "..", "data", "funding", "house-of-jazzu-profile.json"
);

function loadProfile() {
  const profile = readVaultJSON(PROFILE_PATH);

  if (!profile || profile.organization?.name !== "House of Jazzu") {
    throw new Error("PROFILE_BINDING_FAILED");
  }
  if (profile.ownerControls?.mode !== "OWNER_REVIEW_ONLY") {
    throw new Error("OWNER_MODE_FAILURE");
  }

  return profile;
}

function fetchJson(url) {
  return new Promise((resolve, reject) => {
    https.get(url, {
      headers: { "User-Agent": "Nia-Capital-OS/1.0" }
    }, res => {
      let body = "";
      res.on("data", chunk => body += chunk);
      res.on("end", () => {
        if (res.statusCode < 200 || res.statusCode >= 300) {
          return reject(new Error(`HTTP_${res.statusCode}`));
        }
        try {
          resolve(JSON.parse(body));
        } catch {
          reject(new Error("INVALID_JSON_RESPONSE"));
        }
      });
    }).on("error", reject);
  });
}

function buildSearchPlanFromProfile(profile) {
  const sponsors = profile.targetSponsors;
  const keywords = sponsors?.corporateProgramKeywords;

  if (!Array.isArray(keywords) ||
      keywords.some(keyword =>
        typeof keyword !== "string" || !keyword.trim()
      )) {
    throw new Error("INVALID_DISCOVERY_SEARCH_PLAN");
  }

  return keywords.map(keyword => ({
    query: keyword,
    geography: sponsors.geographyPriority,
    industries: sponsors.industries,
    impactThemes: profile.impactThemes
  }));
}

function buildSearchPlan() {
  return buildSearchPlanFromProfile(loadProfile());
}

async function discover() {
  const profile = loadProfile();

  return {
    organization: profile.organization.name,
    mode: profile.ownerControls.mode,
    generatedAt: new Date().toISOString(),
    searchPlan: buildSearchPlanFromProfile(profile),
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
  discover,
  fetchJson
};
