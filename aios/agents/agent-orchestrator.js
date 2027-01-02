"use strict";

const crypto = require("crypto");
const { FoundationError } = require("../foundation/errors");
const { getAgentDefinition, assertAgentCanUseTool } = require("./agent-registry");

function createAgentOrchestrator({
  executionGovernor,
  budget = { maxSteps: 12, maxDepth: 4, maxDurationMs: 5000, defaultStepTimeoutMs: 1000 },
  nowFn = () => Date.now()
}) {
  if (!executionGovernor) {
    throw new FoundationError("VALIDATION_ERROR", "executionGovernor is required");
  }

  const seenFingerprints = new Set();
  const auditTrail = [];

  function validateOutput(output) {
    if (!output || typeof output !== "object") {
      throw new FoundationError("VALIDATION_ERROR", "Agent output must be an object");
    }
    const conf = Number(output.confidenceScore);
    if (!Number.isFinite(conf) || conf < 0 || conf > 1) {
      throw new FoundationError("VALIDATION_ERROR", "Agent output confidenceScore must be between 0 and 1");
    }
    if (output.selfApprovedExternalAction === true) {
      throw new FoundationError("UNAUTHORIZED", "Self-approval of external action is prohibited");
    }
    return {
      summary: String(output.summary ?? ""),
      confidenceScore: conf,
      findings: Array.isArray(output.findings) ? [...output.findings] : [],
      escalations: Array.isArray(output.escalations) ? [...output.escalations] : [],
      externalActionRequest: output.externalActionRequest || null
    };
  }

  function resolveConflicts(findings = []) {
    const escalations = [];
    const byTopic = new Map();
    for (const f of findings) {
      if (!f || !f.topic) continue;
      const list = byTopic.get(f.topic) || [];
      list.push(f);
      byTopic.set(f.topic, list);
    }
    for (const [topic, entries] of byTopic.entries()) {
      const stances = new Set(entries.map((e) => String(e.stance)));
      if (stances.size > 1) {
        escalations.push({
          type: "conflict",
          topic,
          reason: "Conflicting agent findings require owner review"
        });
      }
    }
    return escalations;
  }

  async function runWorkflow({ workflowId = `wf_${crypto.randomUUID()}`, steps = [], requestingAgent = "nia-executive" }) {
    const startedAt = nowFn();
    const lineage = [];
    const stepResults = [];
    const ownerEscalations = [];
    let deduplicatedCount = 0;

    if (steps.length > budget.maxSteps) {
      throw new FoundationError("CONFLICT", `Workflow exceeds maxSteps budget (${budget.maxSteps})`);
    }

    for (let i = 0; i < steps.length; i += 1) {
      const elapsed = nowFn() - startedAt;
      if (elapsed > budget.maxDurationMs) {
        throw new FoundationError("CONFLICT", `Workflow exceeded maxDurationMs budget (${budget.maxDurationMs})`);
      }

      const step = steps[i];
      const depth = Number(step.depth ?? 1);
      if (depth > budget.maxDepth) {
        throw new FoundationError("CONFLICT", `Step exceeds maxDepth recursion limit (${budget.maxDepth})`);
      }

      const parentTaskId = step.parentTaskId || null;
      const taskId = step.taskId || `task_${i + 1}`;
      if (parentTaskId && lineage.includes(taskId)) {
        throw new FoundationError("CONFLICT", `Cycle detected in task lineage at ${taskId}`);
      }

      const def = getAgentDefinition(step.role);
      assertAgentCanUseTool(step.role, step.tool, step.requestedPermissions);

      const argsHash = crypto
        .createHash("sha256")
        .update(JSON.stringify(step.input || {}))
        .digest("hex");
      const fingerprint = `${def.agentId}:${step.tool}:${parentTaskId || "root"}:${argsHash}`;

      if (seenFingerprints.has(fingerprint)) {
        deduplicatedCount += 1;
        auditTrail.push({
          ts: nowFn(),
          workflowId,
          taskId,
          agentId: def.agentId,
          status: "DEDUPLICATED",
          fingerprint
        });
        continue;
      }
      seenFingerprints.add(fingerprint);

      const stepTimeoutMs = Number(step.timeoutMs ?? budget.defaultStepTimeoutMs);
      const rawOutput = await Promise.race([
        Promise.resolve(step.handler(step.input || {})),
        new Promise((_, reject) =>
          setTimeout(() => reject(new FoundationError("CONFLICT", `Agent ${def.agentId} timed out`)), stepTimeoutMs)
        )
      ]);

      const validated = validateOutput(rawOutput);
      lineage.push(taskId);

      let governorProposal = null;
      if (validated.externalActionRequest) {
        const req = validated.externalActionRequest;
        governorProposal = executionGovernor.proposeAction({
          requestingAgent: def.agentId,
          action: req.action,
          args: req.args || {},
          now: nowFn()
        });
        ownerEscalations.push({
          type: "external_action_approval",
          workflowId,
          taskId,
          agentId: def.agentId,
          approvalId: governorProposal.approvalId,
          decision: governorProposal.decision,
          executionAllowed: false
        });
      }

      for (const esc of validated.escalations) {
        ownerEscalations.push({
          type: "agent_escalation",
          workflowId,
          taskId,
          agentId: def.agentId,
          detail: esc
        });
      }

      const entry = {
        taskId,
        parentTaskId,
        depth,
        agentId: def.agentId,
        role: step.role,
        tool: step.tool,
        argsHash,
        confidenceScore: validated.confidenceScore,
        summary: validated.summary,
        findings: validated.findings,
        governorProposal
      };
      stepResults.push(entry);

      auditTrail.push({
        ts: nowFn(),
        workflowId,
        taskId,
        parentTaskId,
        depth,
        agentId: def.agentId,
        tool: step.tool,
        argsHash,
        confidenceScore: validated.confidenceScore,
        status: "COMPLETED"
      });
    }

    const allFindings = stepResults.flatMap((r) => r.findings);
    const conflicts = resolveConflicts(allFindings);
    for (const c of conflicts) {
      ownerEscalations.push({ workflowId, ...c });
    }

    return {
      workflowId,
      requestingAgent,
      completedSteps: stepResults.length,
      deduplicatedCount,
      lineage,
      stepResults,
      ownerEscalations,
      requiresOwnerApproval: ownerEscalations.length > 0
    };
  }

  function getAuditTrail() {
    return auditTrail.map((a) => ({ ...a }));
  }

  return { runWorkflow, validateOutput, resolveConflicts, getAuditTrail };
}

module.exports = { createAgentOrchestrator };
