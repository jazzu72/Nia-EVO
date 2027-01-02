"use strict";

const OPEN_STAGES = new Set([
  "DISCOVERED",
  "QUALIFIED",
  "PROPOSAL_DRAFTED",
  "READY_FOR_OWNER_REVIEW",
  "SENT_OWNER_CONFIRMED",
  "NEGOTIATION"
]);

const QUALIFIED_OR_BEYOND = new Set([
  "QUALIFIED",
  "PROPOSAL_DRAFTED",
  "READY_FOR_OWNER_REVIEW",
  "SENT_OWNER_CONFIRMED",
  "NEGOTIATION",
  "WON"
]);

function computeRevenueDashboard(leads = []) {
  let qualifiedLeads = 0;
  let pipelineValue = 0;
  let expectedRevenue = 0;
  let estimatedAcquisitionCost = 0;
  let actualReceivedRevenue = 0;
  let wonCount = 0;
  let lostCount = 0;
  const opportunitiesByStage = {};

  for (const lead of leads) {
    opportunitiesByStage[lead.stage] = (opportunitiesByStage[lead.stage] || 0) + 1;
    estimatedAcquisitionCost += Number(lead.estimatedAcquisitionCost) || 0;

    if (QUALIFIED_OR_BEYOND.has(lead.stage)) qualifiedLeads += 1;

    if (OPEN_STAGES.has(lead.stage)) {
      const val = Number(lead.estimatedValue) || 0;
      const prob = Math.max(0, Math.min(1, Number(lead.probabilityEstimate) || 0));
      pipelineValue += val;
      expectedRevenue += val * prob;
    }

    if (lead.stage === "WON") {
      wonCount += 1;
      actualReceivedRevenue += Number(lead.receivedAmount) || 0;
    } else if (lead.stage === "LOST") {
      lostCount += 1;
    }
  }

  const closedTotal = wonCount + lostCount;
  const conversionRate = closedTotal === 0 ? 0 : Number((wonCount / closedTotal).toFixed(4));
  const roundedExpected = Number(expectedRevenue.toFixed(2));

  return {
    totalLeads: leads.length,
    qualifiedLeads,
    pipelineValue,
    expectedRevenue: roundedExpected,
    revenueForecast: roundedExpected,
    opportunitiesByStage,
    conversionRate,
    estimatedAcquisitionCost,
    actualReceivedRevenue,
    actualRevenueIncludesProjected: false
  };
}

module.exports = { computeRevenueDashboard };
