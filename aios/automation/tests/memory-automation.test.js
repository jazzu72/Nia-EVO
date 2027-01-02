"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { createExecutiveMemoryStore } = require("../../executive/memory-store");
const { createInstitutionalMemory } = require("../../memory/institutional-memory");
const { createWorkflowScheduler } = require("../scheduled-workflows");

test("institutional memory stores, searches, compares history, and detects missing documentation", () => {
  const memoryStore = createExecutiveMemoryStore();
  const institutional = createInstitutionalMemory({ memoryStore });

  institutional.record({
    domain: "company_history",
    title: "House of Jazzu LLC Virginia Registration",
    content: { state: "VA" },
    sourceId: "src_va_scc_001",
    tags: ["legal", "formation"],
    verified: true,
    relatedProjects: ["nia-capital-os"]
  });

  institutional.record({
    domain: "business_decisions",
    title: "Adopted fail-closed execution governor",
    content: { decision: "owner-approval-required" },
    sourceId: "src_dec_001",
    tags: ["governance"],
    verified: true,
    relatedProjects: ["nia-capital-os"]
  });

  institutional.record({
    domain: "revenue_history",
    title: "Q1 Pilot Contract",
    content: { amount: 25000 },
    sourceId: "src_rev_001",
    verified: true
  });

  institutional.record({
    domain: "revenue_history",
    title: "Q2 Expansion Contract",
    content: { amount: 40000 },
    sourceId: "src_rev_002",
    verified: true
  });

  const decisions = institutional.retrievePriorDecisions({ topic: "governor" });
  assert.equal(decisions.length, 1);

  const related = institutional.findRelatedProjects({ projectIdOrTitle: "nia-capital-os" });
  assert.equal(related.length, 2);

  const cmp = institutional.compareHistoricalResults({ domain: "revenue_history", metricKey: "amount" });
  assert.equal(cmp.status, "VERIFIED");
  assert.equal(cmp.total, 65000);
  assert.equal(cmp.delta, 15000);

  const summary = institutional.summarizeKnowledge();
  assert.equal(summary.totalRecords, 4);
  assert.equal(summary.verifiedCount, 4);

  const gaps = institutional.detectMissingDocumentation();
  assert.ok(gaps.some((g) => g.domain === "approved_policies" && g.type === "MISSING_DOMAIN_RECORDS"));
  assert.ok(gaps.some((g) => g.domain === "operational_procedures" && g.type === "MISSING_DOMAIN_RECORDS"));
});

test("scheduled workflow executes internal summary, honors pause/disable controls, and blocks external actions", async () => {
  const memoryStore = createExecutiveMemoryStore();
  const institutional = createInstitutionalMemory({ memoryStore });
  institutional.record({
    domain: "company_history",
    title: "Node 23505 Baseline",
    content: { region: "Norfolk, VA" },
    sourceId: "src_node_23505",
    verified: true
  });

  const scheduler = createWorkflowScheduler();
  assert.equal(scheduler.listWorkflows().length, 8);

  scheduler.registerHandler("daily_executive_summary", () => {
    const sum = institutional.summarizeKnowledge();
    return { totalRecords: sum.totalRecords, summary: "Daily internal digest generated" };
  });

  const run1 = await scheduler.runWorkflow("daily_executive_summary");
  assert.equal(run1.event, "COMPLETED");
  assert.equal(run1.externalActionAllowed, false);
  assert.equal(run1.result.totalRecords, 1);

  scheduler.pause("daily_executive_summary", "maintenance");
  const pausedRun = await scheduler.runWorkflow("daily_executive_summary");
  assert.equal(pausedRun.event, "SKIPPED");

  scheduler.resume("daily_executive_summary", "maintenance_complete");
  scheduler.registerHandler("funding_opportunity_discovery", () => ({
    externalActionExecuted: true
  }));
  const blockedRun = await scheduler.runWorkflow("funding_opportunity_discovery");
  assert.equal(blockedRun.event, "FAILED");
  assert.match(blockedRun.error, /cannot execute external actions/);
});
