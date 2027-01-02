# Nia Capital OS — Phase 7: Multi-Agent Intelligence

## Roster (10 Specialized Agents)
1. **Nia Executive** (`executive`) — Strategic oversight & conflict synthesis.
2. **Nia Scout** (`scout`) — Funding and opportunity discovery.
3. **Nia Grant Analyst** (`grant_analyst`) — Eligibility and qualification gating.
4. **Nia Revenue** (`revenue`) — Business development and draft proposals.
5. **Nia Research** (`research`) — Market and competitive intelligence.
6. **Nia Finance** (`finance`) — Financial analysis and accounting separation.
7. **Nia Operations** (`operations`) — Internal coordination and job scheduling.
8. **Nia Compliance** (`compliance`) — Requirements and policy validation.
9. **Nia Security** (`security`) — Security monitoring and fail-closed checks.
10. **Nia Legacy** (`legacy`) — Institutional knowledge preservation.

## Reliability & Owner Controls
- Least-privilege tool allowlists and memory boundaries (`aios/agents/agent-registry.js`).
- Hard rejection of permission escalation and self-approval of external actions.
- Bounded execution (`maxSteps`, `maxDepth`, `maxDurationMs`, per-step timeout), cycle detection, task deduplication, lineage tracking, and governor escalation (`aios/agents/agent-orchestrator.js`).
