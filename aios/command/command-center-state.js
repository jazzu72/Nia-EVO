"use strict";

const { FoundationError } = require("../foundation/errors");
const { AGENT_ROLES } = require("../agents/agent-registry");
const { computeFundingDashboard } = require("../capital/dashboard-metrics");
const { computeRevenueDashboard } = require("../revenue/revenue-dashboard");

const NAV_ITEMS = Object.freeze([
  { id: "overview", label: "Executive Overview" },
  { id: "capital", label: "Capital Intelligence" },
  { id: "grants", label: "Grant Operations" },
  { id: "revenue", label: "Revenue Pipeline" },
  { id: "enterprise", label: "Enterprise Opportunities" },
  { id: "agents", label: "Agent Command Center" },
  { id: "projects", label: "Strategic Projects" },
  { id: "finance", label: "Financial Intelligence" },
  { id: "memory", label: "Institutional Memory" },
  { id: "approvals", label: "Owner Approval Center" },
  { id: "security", label: "Security and Governance" },
  { id: "health", label: "System Health" }
]);

const DESIGN_IDENTITY = Object.freeze({
  brand: "NIA | CEO INTELLIGENCE",
  organization: "HOUSE OF JAZZU",
  nodeStatus: "NODE 23505 ONLINE"
});

function tagValue(value, status, source = null) {
  return { value, epistemicStatus: status, source };
}

function buildCommandCenterState({
  memoryStore = null,
  jobQueue = null,
  executionGovernor = null,
  grantWorkflowStore = null,
  revenuePipelineStore = null,
  agentOrchestrator = null,
  sessionContext = null,
  now = Date.now()
} = {}) {
  const isOwnerAuthenticated = Boolean(
    sessionContext && sessionContext.authenticated === true && sessionContext.role === "owner"
  );

  if (!isOwnerAuthenticated) {
    throw new FoundationError("UNAUTHORIZED", "Authenticated owner session is required for Command Center state");
  }

  const grants = grantWorkflowStore ? grantWorkflowStore.list() : null;
  const grantDash = grants ? computeFundingDashboard(grants, now) : null;

  const leads = revenuePipelineStore ? revenuePipelineStore.list() : null;
  const revDash = leads ? computeRevenueDashboard(leads) : null;

  const memoryStats = memoryStore ? memoryStore.stats() : null;
  const auditTrail = agentOrchestrator ? agentOrchestrator.getAuditTrail() : null;
  const queueStats = jobQueue && typeof jobQueue.stats === "function" ? jobQueue.stats() : null;

  const pendingApprovals =
    executionGovernor && typeof executionGovernor.listPending === "function"
      ? executionGovernor.listPending()
      : null;

  const activeProjects = memoryStore
    ? memoryStore.query({ domain: "active_initiatives", limit: 50 })
    : null;

  const securityStatus = {
    readOnlyMode: executionGovernor ? executionGovernor.isReadOnly !== false : true,
    ownerAuthenticated: true,
    autonomousSubmissionAllowed: false,
    autonomousOutreachAllowed: false
  };

  return {
    identity: DESIGN_IDENTITY,
    generatedAt: now,
    navigation: NAV_ITEMS,
    overview: {
      fundingOpportunities: grantDash
        ? tagValue(grantDash.opportunitiesDiscovered, "VERIFIED", "grantWorkflowStore")
        : tagValue(null, "UNAVAILABLE"),
      verifiedGrants: grantDash
        ? tagValue(grantDash.verifiedOpportunities, "VERIFIED", "grantWorkflowStore")
        : tagValue(null, "UNAVAILABLE"),
      applicationsAwaitingReview: grantDash
        ? tagValue(grantDash.awaitingOwnerReview, "VERIFIED", "grantWorkflowStore")
        : tagValue(null, "UNAVAILABLE"),
      upcomingDeadlines: grantDash
        ? tagValue(grantDash.upcomingDeadlines, "VERIFIED", "grantWorkflowStore")
        : tagValue([], "UNAVAILABLE"),
      potentialFundingValue: grantDash
        ? tagValue(grantDash.potentialFundingValue, "ESTIMATED", "grantWorkflowStore")
        : tagValue(null, "UNAVAILABLE"),
      confirmedAwardsTotal: grantDash
        ? tagValue(grantDash.confirmedAwardsTotal, "VERIFIED", "grantWorkflowStore")
        : tagValue(null, "UNAVAILABLE"),
      revenuePipelineValue: revDash
        ? tagValue(revDash.pipelineValue, "ESTIMATED", "revenuePipelineStore")
        : tagValue(null, "UNAVAILABLE"),
      expectedRevenue: revDash
        ? tagValue(revDash.expectedRevenue, "ESTIMATED", "revenuePipelineStore")
        : tagValue(null, "UNAVAILABLE"),
      actualReceivedRevenue: revDash
        ? tagValue(revDash.actualReceivedRevenue, "VERIFIED", "revenuePipelineStore")
        : tagValue(null, "UNAVAILABLE"),
      enterpriseOpportunities: revDash
        ? tagValue(revDash.totalLeads, "VERIFIED", "revenuePipelineStore")
        : tagValue(null, "UNAVAILABLE"),
      activeStrategicProjects: activeProjects
        ? tagValue(activeProjects.length, "VERIFIED", "memoryStore.active_initiatives")
        : tagValue(null, "UNAVAILABLE"),
      pendingDecisions: pendingApprovals
        ? tagValue(pendingApprovals.length, "VERIFIED", "executionGovernor")
        : tagValue(null, "UNAVAILABLE"),
      agentHealth: tagValue(
        {
          registeredAgents: AGENT_ROLES.length,
          recordedEvents: auditTrail ? auditTrail.length : 0
        },
        agentOrchestrator ? "VERIFIED" : "UNAVAILABLE",
        agentOrchestrator ? "agentOrchestrator" : null
      ),
      securityStatus: tagValue(securityStatus, "VERIFIED", "executionGovernor")
    },
    modules: {
      grants: grantDash || null,
      revenue: revDash || null,
      memoryStats: memoryStats || null,
      queueStats: queueStats || null,
      pendingApprovals: pendingApprovals || [],
      auditTrail: auditTrail || []
    }
  };
}

module.exports = {
  NAV_ITEMS,
  DESIGN_IDENTITY,
  buildCommandCenterState
};
