"use strict";

const { FoundationError } = require("../foundation/errors");

const AGENT_ROLES = Object.freeze([
  "executive",
  "scout",
  "grant_analyst",
  "revenue",
  "research",
  "finance",
  "operations",
  "compliance",
  "security",
  "legacy"
]);

const AGENT_DEFINITIONS = Object.freeze({
  executive: Object.freeze({
    agentId: "nia-executive",
    name: "Nia Executive",
    role: "executive",
    mission: "Strategic oversight, task assignment, conflict resolution, and consolidated recommendations.",
    allowedTools: Object.freeze(["memory.query", "jobs.enqueue", "governor.propose", "agents.delegate"]),
    permissions: Object.freeze({
      canReadAllMemory: true,
      canWriteMemory: false,
      canQueueJobs: true,
      canProposeExternalAction: true,
      canApproveOwnExternalAction: false,
      canEscalatePermissions: false
    }),
    memoryDomains: Object.freeze(["*"]),
    escalationRules: Object.freeze(["external_action_requires_owner", "conflicting_agent_findings"])
  }),
  scout: Object.freeze({
    agentId: "nia-scout",
    name: "Nia Scout",
    role: "scout",
    mission: "Funding and opportunity discovery.",
    allowedTools: Object.freeze(["capital.discover", "memory.query"]),
    permissions: Object.freeze({
      canReadAllMemory: false,
      canWriteMemory: false,
      canQueueJobs: false,
      canProposeExternalAction: false,
      canApproveOwnExternalAction: false,
      canEscalatePermissions: false
    }),
    memoryDomains: Object.freeze(["active_initiatives", "funding_history"]),
    escalationRules: Object.freeze(["unverified_source", "low_confidence_lead"])
  }),
  grant_analyst: Object.freeze({
    agentId: "nia-grant-analyst",
    name: "Nia Grant Analyst",
    role: "grant_analyst",
    mission: "Grant qualification and eligibility gating.",
    allowedTools: Object.freeze(["capital.evaluate_eligibility", "memory.query"]),
    permissions: Object.freeze({
      canReadAllMemory: false,
      canWriteMemory: false,
      canQueueJobs: false,
      canProposeExternalAction: false,
      canApproveOwnExternalAction: false,
      canEscalatePermissions: false
    }),
    memoryDomains: Object.freeze(["company_objectives", "funding_history"]),
    escalationRules: Object.freeze(["ineligible_or_expired", "match_requirement_conflict"])
  }),
  revenue: Object.freeze({
    agentId: "nia-revenue",
    name: "Nia Revenue",
    role: "revenue",
    mission: "Business development, lead qualification, and draft proposals.",
    allowedTools: Object.freeze(["revenue.discover", "revenue.draft_proposal", "memory.query"]),
    permissions: Object.freeze({
      canReadAllMemory: false,
      canWriteMemory: false,
      canQueueJobs: false,
      canProposeExternalAction: false,
      canApproveOwnExternalAction: false,
      canEscalatePermissions: false
    }),
    memoryDomains: Object.freeze(["revenue_history", "active_initiatives"]),
    escalationRules: Object.freeze(["external_outreach_requires_owner", "contract_commitment"])
  }),
  research: Object.freeze({
    agentId: "nia-research",
    name: "Nia Research",
    role: "research",
    mission: "Research and competitive intelligence.",
    allowedTools: Object.freeze(["memory.query", "ai.complete"]),
    permissions: Object.freeze({
      canReadAllMemory: false,
      canWriteMemory: false,
      canQueueJobs: false,
      canProposeExternalAction: false,
      canApproveOwnExternalAction: false,
      canEscalatePermissions: false
    }),
    memoryDomains: Object.freeze(["business_documents", "active_initiatives"]),
    escalationRules: Object.freeze(["missing_primary_evidence", "conflicting_market_claims"])
  }),
  finance: Object.freeze({
    agentId: "nia-finance",
    name: "Nia Finance",
    role: "finance",
    mission: "Financial analysis and accounting-safe separation.",
    allowedTools: Object.freeze(["capital.dashboard", "revenue.dashboard", "memory.query"]),
    permissions: Object.freeze({
      canReadAllMemory: false,
      canWriteMemory: false,
      canQueueJobs: false,
      canProposeExternalAction: false,
      canApproveOwnExternalAction: false,
      canEscalatePermissions: false
    }),
    memoryDomains: Object.freeze(["funding_history", "revenue_history"]),
    escalationRules: Object.freeze(["potential_vs_actual_discrepancy", "budget_overrun"])
  }),
  operations: Object.freeze({
    agentId: "nia-operations",
    name: "Nia Operations",
    role: "operations",
    mission: "Internal coordination and job queue execution.",
    allowedTools: Object.freeze(["jobs.enqueue", "jobs.status", "memory.query"]),
    permissions: Object.freeze({
      canReadAllMemory: false,
      canWriteMemory: false,
      canQueueJobs: true,
      canProposeExternalAction: false,
      canApproveOwnExternalAction: false,
      canEscalatePermissions: false
    }),
    memoryDomains: Object.freeze(["project_milestones", "approved_procedures"]),
    escalationRules: Object.freeze(["dead_letter_job", "lease_timeout"])
  }),
  compliance: Object.freeze({
    agentId: "nia-compliance",
    name: "Nia Compliance",
    role: "compliance",
    mission: "Requirements, registration, and policy validation.",
    allowedTools: Object.freeze(["capital.checklist", "memory.query"]),
    permissions: Object.freeze({
      canReadAllMemory: false,
      canWriteMemory: false,
      canQueueJobs: false,
      canProposeExternalAction: false,
      canApproveOwnExternalAction: false,
      canEscalatePermissions: false
    }),
    memoryDomains: Object.freeze(["approved_procedures", "business_documents"]),
    escalationRules: Object.freeze(["missing_registration", "policy_violation"])
  }),
  security: Object.freeze({
    agentId: "nia-security",
    name: "Nia Security",
    role: "security",
    mission: "Security monitoring, governor checks, and fail-closed enforcement.",
    allowedTools: Object.freeze(["security.inspect_governor", "memory.query"]),
    permissions: Object.freeze({
      canReadAllMemory: false,
      canWriteMemory: false,
      canQueueJobs: false,
      canProposeExternalAction: false,
      canApproveOwnExternalAction: false,
      canEscalatePermissions: false
    }),
    memoryDomains: Object.freeze(["approved_procedures", "strategic_decisions"]),
    escalationRules: Object.freeze(["tampered_args", "replay_attempt", "unauthorized_escalation"])
  }),
  legacy: Object.freeze({
    agentId: "nia-legacy",
    name: "Nia Legacy",
    role: "legacy",
    mission: "Institutional knowledge preservation and audit records.",
    allowedTools: Object.freeze(["memory.append", "memory.query"]),
    permissions: Object.freeze({
      canReadAllMemory: true,
      canWriteMemory: true,
      canQueueJobs: false,
      canProposeExternalAction: false,
      canApproveOwnExternalAction: false,
      canEscalatePermissions: false
    }),
    memoryDomains: Object.freeze(["strategic_decisions", "approved_procedures", "project_milestones"]),
    escalationRules: Object.freeze(["unverified_archive_entry", "redaction_failure"])
  })
});

function getAgentDefinition(role) {
  const def = AGENT_DEFINITIONS[role];
  if (!def) {
    throw new FoundationError("VALIDATION_ERROR", `Unknown Nia agent role: ${role}`);
  }
  return def;
}

function assertAgentCanUseTool(role, toolName, requestedPermissions = null) {
  const def = getAgentDefinition(role);

  if (requestedPermissions) {
    if (requestedPermissions.canApproveOwnExternalAction === true) {
      throw new FoundationError("UNAUTHORIZED", `Agent ${def.agentId} cannot approve its own external action`);
    }
    for (const [key, val] of Object.entries(requestedPermissions)) {
      if (val === true && def.permissions[key] !== true) {
        throw new FoundationError("UNAUTHORIZED", `Agent ${def.agentId} cannot escalate permission: ${key}`);
      }
    }
  }

  if (!def.allowedTools.includes(toolName)) {
    throw new FoundationError("UNAUTHORIZED", `Agent ${def.agentId} is not permitted to use tool: ${toolName}`);
  }

  return true;
}

module.exports = {
  AGENT_ROLES,
  AGENT_DEFINITIONS,
  getAgentDefinition,
  assertAgentCanUseTool
};
