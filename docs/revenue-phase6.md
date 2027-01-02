# Nia Capital OS — Phase 6: Revenue and Enterprise Growth

## Scope
Enterprise opportunity discovery, traceable lead qualification, proposal drafting, sales pipeline tracking, and accounting-safe revenue analytics for **House of Jazzu Innovation LLC**.

## Pipeline Stages
`DISCOVERED` -> `QUALIFIED` -> `PROPOSAL_DRAFTED` -> `READY_FOR_OWNER_REVIEW` -> `SENT_OWNER_CONFIRMED` -> `NEGOTIATION` -> `WON` / `LOST`.

## Core Modules
- `aios/revenue/revenue-pipeline.js`: 8 enterprise categories, deterministic 0-100 lead scorer, required traceable source & evidence checks, and owner-gated outreach (`SENT_OWNER_CONFIRMED`) and commercial commitment (`WON`) transitions.
- `aios/revenue/proposal-builder.js`: Structured proposal drafts, capability-gap checks, SHA-256 manifest hashes, and `autonomousOutreachAllowed: false`.
- `aios/revenue/revenue-dashboard.js`: Separates `pipelineValue` and `expectedRevenue` (`revenueForecast`) from `actualReceivedRevenue` (`actualRevenueIncludesProjected: false`).
