# Nia Capital OS — Phase 4: Executive Intelligence

## Identity & Mission
Nia is the private executive AI of **House of Jazzu Innovation LLC**. Its mission is to increase capability, revenue, resilience, funding access, and long-term enterprise value while keeping consequential external actions strictly owner-controlled.

## Core Modules
- `aios/executive/memory-store.js`: Typed 8-domain executive memory (`company_objectives`, `strategic_decisions`, `active_initiatives`, `business_documents`, `funding_history`, `revenue_history`, `approved_procedures`, `project_milestones`) with redaction and source provenance.
- `aios/executive/executive-engine.js`: Epistemic brief builder (`verified_facts`, `estimates`, `assumptions`, `forecasts`, `recommendations`, `unknowns`), 8-field recommendation validator, opportunity scorer, idempotent internal task dispatcher, and execution-governor proposal bridge.
- `aios/executive/report-formatter.js`: Markdown executive status brief formatter.

## Internal Executive Workflow
1. Founder asks a strategic question via `engine.ask()`.
2. Engine queries verified records across the 8 executive memory domains and marks gaps under `unknowns`.
3. Recommendations are validated for all 8 required decision fields (`objective`, `supportingEvidence`, `expectedImpact`, `estimatedCost`, `risks`, `confidence`, `recommendedNextAction`, `requiredOwnerDecision`).
4. Internal work is queued idempotently via `engine.assignInternalTask()` (`jobQueue.enqueue`).
5. External actions are only proposed as pending `apr_*` records via `engine.proposeExternalAction()`, awaiting founder decision in `executionGovernor`.
