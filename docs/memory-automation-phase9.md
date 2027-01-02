# Nia Capital OS — Phase 9: Memory and Automation

## Institutional Memory (`aios/memory/institutional-memory.js`)
Preserves and queries 10 company domains:
- `company_history`, `strategic_objectives`, `business_decisions`, `approved_policies`, `grant_history`, `revenue_history`, `product_development`, `project_documentation`, `operational_procedures`, `important_milestones`.

Capabilities:
- Full-text/domain/tag search with `verifiedOnly` filtering.
- Prior-decision lookup and related-project linking.
- Historical metric comparisons (`VERIFIED` vs `UNAVAILABLE`).
- Knowledge summarization and missing-documentation detection.

## Internal Automation (`aios/automation/scheduled-workflows.js`)
8 internal-only scheduled workflows with defined permissions (`externalAction: false`), cron schedules, execution timeouts, retry limits, audit logs, and `pause`/`disable`/`resume` controls:
1. `daily_executive_summary`
2. `funding_opportunity_discovery`
3. `grant_deadline_monitoring`
4. `revenue_pipeline_review`
5. `project_progress_reporting`
6. `document_completeness_check`
7. `agent_health_monitoring`
8. `internal_notifications`
