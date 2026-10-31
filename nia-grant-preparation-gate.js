'use strict';

const fs = require('node:fs');
const { evaluate } = require('./tools/funding-assessment-gate');

function readObject(file) {
  const data = JSON.parse(fs.readFileSync(file, "utf8"));
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new Error("OBJECT_REQUIRED");
  }
  return data;
}

function inspect({ candidatePath, profilePath, assessmentPath, now } = {}) {
  if (![candidatePath, profilePath, assessmentPath].every(
    value => typeof value === "string" && value.trim().length > 0
  )) {
    throw new Error("THREE_EXPLICIT_INPUT_PATHS_REQUIRED");
  }

  const decision = evaluate({
    candidate: readObject(candidatePath),
    profile: readObject(profilePath),
    assessment: readObject(assessmentPath),
    ...(now === undefined ? {} : { now })
  });

  return {
    system: "NIA GRANT PREPARATION ASSESSMENT PREVIEW",
    mode: "READ_ONLY_LOCAL_REVIEW",
    generatedAt: new Date().toISOString(),
    decision,
    assessorAuthorizationVerified: false,
    evidenceReferencesResolved: false,
    applicationCompletenessVerified: false,
    builderExecuted: false,
    submissionPerformed: false,
    financialExecutionPerformed: false,
    executionAuthorized: false
  };
}

if (require.main === module) {
  try {
    const report = inspect({
      candidatePath: process.argv[2],
      profilePath: process.argv[3],
      assessmentPath: process.argv[4]
    });
    console.log(JSON.stringify(report, null, 2));
    process.exitCode = report.decision.preparationAllowed ? 0 : 1;
  } catch {
    console.error("PREPARATION_BLOCKED: three readable JSON object files are required");
    process.exitCode = 1;
  }
}

module.exports = { inspect };
