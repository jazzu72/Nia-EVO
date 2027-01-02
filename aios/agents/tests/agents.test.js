"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { createExecutionGovernor } = require("../../security/execution-governor");
const { AGENT_ROLES, assertAgentCanUseTool } = require("../agent-registry");
const { createAgentOrchestrator } = require("../agent-orchestrator");

test("agent registry defines all 10 Nia agents and blocks permission escalation and self-approval", () => {
  assert.equal(AGENT_ROLES.length, 10);
  assert.equal(assertAgentCanUseTool("scout", "capital.discover"), true);

  assert.throws(
    () => assertAgentCanUseTool("scout", "governor.propose"),
    /not permitted to use tool/
  );
  assert.throws(
    () => assertAgentCanUseTool("scout", "capital.discover", { canProposeExternalAction: true }),
    /cannot escalate permission/
  );
  assert.throws(
    () => assertAgentCanUseTool("executive", "governor.propose", { canApproveOwnExternalAction: true }),
    /cannot approve its own external action/
  );
});

test("orchestrator enforces recursion/budget limits, deduplicates tasks, resolves conflicts, and escalates external actions", async () => {
  const governor = createExecutionGovernor({ readOnly: true });
  const orchestrator = createAgentOrchestrator({
    executionGovernor: governor,
    budget: { maxSteps: 10, maxDepth: 3, maxDurationMs: 5000, defaultStepTimeoutMs: 500 }
  });

  const result = await orchestrator.runWorkflow({
    workflowId: "wf_va_grant_01",
    steps: [
      {
        taskId: "t1",
        depth: 1,
        role: "scout",
        tool: "capital.discover",
        input: { query: "VIPC" },
        handler: () => ({
          summary: "Discovered Virginia grant lead",
          confidenceScore: 0.85,
          findings: [{ topic: "match_rule", stance: "no_match_required" }]
        })
      },
      {
        taskId: "t1_dup",
        depth: 1,
        role: "scout",
        tool: "capital.discover",
        input: { query: "VIPC" },
        handler: () => ({ summary: "Duplicate should be skipped", confidenceScore: 0.5 })
      },
      {
        taskId: "t2",
        parentTaskId: "t1",
        depth: 2,
        role: "compliance",
        tool: "capital.checklist",
        input: { opp: "VIPC" },
        handler: () => ({
          summary: "Flagged match conflict for review",
          confidenceScore: 0.75,
          findings: [{ topic: "match_rule", stance: "match_unclear" }]
        })
      },
      {
        taskId: "t3",
        parentTaskId: "t2",
        depth: 3,
        role: "executive",
        tool: "governor.propose",
        input: { action: "submit_application" },
        handler: () => ({
          summary: "Escalating submission package for owner approval",
          confidenceScore: 0.9,
          externalActionRequest: {
            action: "submit_application",
            args: { program: "VIPC", amount: 100000 }
          }
        })
      }
    ]
  });

  assert.equal(result.completedSteps, 3);
  assert.equal(result.deduplicatedCount, 1);
  assert.equal(result.requiresOwnerApproval, true);
  assert.ok(result.ownerEscalations.some((e) => e.type === "conflict"));
  assert.ok(result.ownerEscalations.some((e) => e.type === "external_action_approval" && e.executionAllowed === false));
  assert.equal(orchestrator.getAuditTrail().length, 4);

  // Depth cap check
  await assert.rejects(
    () =>
      orchestrator.runWorkflow({
        steps: [
          {
            taskId: "deep",
            depth: 4,
            role: "research",
            tool: "memory.query",
            handler: () => ({ summary: "too deep", confidenceScore: 0.5 })
          }
        ]
      }),
    /maxDepth recursion limit/
  );
});
