# Nia Capital OS — Phase 5: Capital and Grant Intelligence

## Scope
Funding discovery, qualification, workflow gating, submission package preparation, and accounting-safe dashboard metrics for **House of Jazzu Innovation LLC** (Virginia for-profit small business).

## Workflow States
`DISCOVERED` -> `UNDER_REVIEW` -> `ELIGIBILITY_VERIFIED` -> `REQUIREMENTS_VERIFIED` -> `DRAFT_IN_PROGRESS` -> `READY_FOR_OWNER_REVIEW` -> `READY_FOR_OWNER_SUBMISSION` -> `SUBMITTED_OWNER_CONFIRMED` -> `AWARDED` (with `DECLINED` / `EXPIRED` terminal states).

## Core Modules
- `aios/capital/grant-workflow.js`: Funding categories, Virginia/for-profit eligibility checks, hard exclusions (closed, unverifiable, ineligible), and owner-gated submission/award transitions.
- `aios/capital/package-builder.js`: Document checklists, budget worksheets, calendars, completeness gating, SHA-256 package manifests, and `autonomousSubmissionAllowed: false`.
- `aios/capital/dashboard-metrics.js`: Separates `potentialFundingValue` from `confirmedAwardsTotal` (`moneyReceivedIncludesPotential: false`).
