
'use strict';

const { build } = require('../nia-grant-application-builder');

if (require.main === module) {
  try {
    const args = process.argv.slice(2);
    if (args.length !== 4 || args.some(value => !value.trim())) {
      throw Error('FOUR_EXPLICIT_PATHS_REQUIRED');
    }

    build({
      inputPath: args[0],
      profilePath: args[1],
      assessmentPath: args[2],
      outputPath: args[3],
      requireAssessment: true
    });
  } catch {
    console.error(
      'ASSESSED_PREPARATION_BLOCKED: review selected input, profile, assessment, and output configuration'
    );
    process.exitCode = 1;
  }
}
