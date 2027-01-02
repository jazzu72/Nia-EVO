"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { createExecutionGovernor } = require("../../security/execution-governor");
const { createExecutiveMemoryStore } = require("../../executive/memory-store");
const { createGrantWorkflowStore } = require("../../capital/grant-workflow");
const { createRevenuePipelineStore } = require("../../revenue/revenue-pipeline");
const { createAgentOrchestrator } = require("../../agents/agent-orchestrator");
const { NAV_ITEMS, buildCommandCenterState } = require("../command-center-state");
const { renderCommandCenterHtml } = require("../command-center-renderer");

test("command center requires authenticated owner session and tags unconnected stores UNAVAILABLE", () => {
  assert.throws(
    () => buildCommandCenterState({ sessionContext: { authenticated: false, role: "owner" } }),
    /Authenticated owner session is required/
  );
  assert.throws(
    () => buildCommandCenterState({ sessionContext: { authenticated: true, role: "agent" } }),
    /Authenticated owner session is required/
  );

  const emptyState = buildCommandCenterState({
    sessionContext: { authenticated: true, role: "owner" }
  });
  assert.equal(emptyState.navigation.length, 12);
  assert.equal(emptyState.overview.fundingOpportunities.epistemicStatus, "UNAVAILABLE");
  assert.equal(emptyState.overview.revenuePipelineValue.epistemicStatus, "UNAVAILABLE");
});

test("command center renders real backend metrics with VERIFIED/ESTIMATED tags and responsive identity", () => {
  const memoryStore = createExecutiveMemoryStore();
  memoryStore.append({
    domain: "active_initiatives",
    title: "Nia Capital OS Launch",
    content: { status: "active" },
    sourceId: "src_init_001"
  });

  const grantStore = createGrantWorkflowStore();
  const opp = grantStore.discover({
    title: "Virginia Launch Grant",
    category: "virginia_state_grant",
    officialSourceUrl: "https://www.virginiaipc.org/example",
    fundingAmount: 100000,
    deadline: "2027-09-15T23:59:59Z"
  });
  grantStore.transition({ opportunityId: opp.opportunityId, nextStatus: "UNDER_REVIEW" });
  grantStore.transition({ opportunityId: opp.opportunityId, nextStatus: "ELIGIBILITY_VERIFIED" });

  const revenueStore = createRevenuePipelineStore();
  revenueStore.discover({
    source: "https://sam.gov/opp/demo",
    organization: "Hampton Roads Partner",
    category: "government_contracting",
    description: "AI Governance Pilot",
    estimatedValue: 80000,
    evidence: ["RFP #HR-01"],
    probabilityEstimate: 0.5
  });

  const governor = createExecutionGovernor({ readOnly: true });
  const orchestrator = createAgentOrchestrator({ executionGovernor: governor });

  const state = buildCommandCenterState({
    memoryStore,
    grantWorkflowStore: grantStore,
    revenuePipelineStore: revenueStore,
    executionGovernor: governor,
    agentOrchestrator: orchestrator,
    sessionContext: { authenticated: true, role: "owner" }
  });

  assert.equal(state.overview.fundingOpportunities.value, 1);
  assert.equal(state.overview.fundingOpportunities.epistemicStatus, "VERIFIED");
  assert.equal(state.overview.potentialFundingValue.value, 100000);
  assert.equal(state.overview.potentialFundingValue.epistemicStatus, "ESTIMATED");
  assert.equal(state.overview.revenuePipelineValue.value, 80000);
  assert.equal(state.overview.actualReceivedRevenue.value, 0);
  assert.equal(state.overview.activeStrategicProjects.value, 1);

  const html = renderCommandCenterHtml(state);
  assert.match(html, /NIA \| CEO INTELLIGENCE/);
  assert.match(html, /HOUSE OF JAZZU/);
  assert.match(html, /NODE 23505 ONLINE/);
  assert.match(html, /@media \(min-width: 960px\)/);
  for (const item of NAV_ITEMS) {
    assert.ok(html.includes(item.label), `Missing nav item: ${item.label}`);
  }
});
