"use strict";

const VERIFIED_STATUSES = new Set([
  "ELIGIBILITY_VERIFIED",
  "REQUIREMENTS_VERIFIED",
  "DRAFT_IN_PROGRESS",
  "READY_FOR_OWNER_REVIEW",
  "READY_FOR_OWNER_SUBMISSION",
  "SUBMITTED_OWNER_CONFIRMED",
  "AWARDED"
]);

const ACTIVE_PIPELINE_STATUSES = new Set([
  "DISCOVERED",
  "UNDER_REVIEW",
  "ELIGIBILITY_VERIFIED",
  "REQUIREMENTS_VERIFIED",
  "DRAFT_IN_PROGRESS",
  "READY_FOR_OWNER_REVIEW",
  "READY_FOR_OWNER_SUBMISSION",
  "SUBMITTED_OWNER_CONFIRMED"
]);

const IN_PREP_STATUSES = new Set(["DRAFT_IN_PROGRESS", "READY_FOR_OWNER_REVIEW"]);
const AWAITING_OWNER_STATUSES = new Set(["READY_FOR_OWNER_REVIEW", "READY_FOR_OWNER_SUBMISSION"]);

function computeFundingDashboard(opportunities = [], now = Date.now()) {
  let verifiedCount = 0;
  let potentialFundingValue = 0;
  let applicationsInPreparation = 0;
  let awaitingOwnerReview = 0;
  let confirmedAwardsTotal = 0;
  const awardHistory = [];
  const upcomingDeadlines = [];

  for (const opp of opportunities) {
    if (VERIFIED_STATUSES.has(opp.status)) verifiedCount += 1;
    if (ACTIVE_PIPELINE_STATUSES.has(opp.status)) {
      potentialFundingValue += Number(opp.fundingAmount) || 0;
      const deadlineMs = opp.deadline ? Date.parse(opp.deadline) : NaN;
      if (Number.isFinite(deadlineMs) && deadlineMs >= now) {
        upcomingDeadlines.push({
          opportunityId: opp.opportunityId,
          title: opp.title,
          deadline: opp.deadline,
          status: opp.status
        });
      }
    }
    if (IN_PREP_STATUSES.has(opp.status)) applicationsInPreparation += 1;
    if (AWAITING_OWNER_STATUSES.has(opp.status)) awaitingOwnerReview += 1;
    if (opp.status === "AWARDED") {
      const amt = Number(opp.awardedAmount) || 0;
      confirmedAwardsTotal += amt;
      awardHistory.push({
        opportunityId: opp.opportunityId,
        title: opp.title,
        awardedAmount: amt
      });
    }
  }

  upcomingDeadlines.sort((a, b) => Date.parse(a.deadline) - Date.parse(b.deadline));

  return {
    opportunitiesDiscovered: opportunities.length,
    verifiedOpportunities: verifiedCount,
    potentialFundingValue,
    upcomingDeadlines,
    applicationsInPreparation,
    awaitingOwnerReview,
    awardHistory,
    confirmedAwardsTotal,
    moneyReceivedIncludesPotential: false
  };
}

module.exports = { computeFundingDashboard };
