"use strict";

const fs = require("fs");
const path = require("path");

const DB = path.join(__dirname, "../data/grants-ranked.json");

/*
 * NIA FUNDING INTELLIGENCE
 *
 * PURPOSE:
 *   Analytical scoring, ranking, portfolio intelligence and
 *   executive recommendations.
 *
 * SECURITY BOUNDARY:
 *   This module does NOT approve, sign, submit, move money,
 *   or mutate the production funding state machine.
 */

function scoreGrant(grant = {}) {
  let score = 0;

  if (Number(grant.amount) >= 1000000) score += 40;
  else if (Number(grant.amount) >= 250000) score += 30;
  else if (Number(grant.amount) >= 50000) score += 20;

  if (grant.ai) score += 15;
  if (grant.quantum) score += 15;
  if (grant.education) score += 10;
  if (grant.startup) score += 10;
  if (grant.smallBusiness) score += 10;
  if (grant.deadline) score += 5;

  return score;
}

function rankGrants(grants = []) {
  return grants
    .map(g => {
      const score = scoreGrant(g);

      return {
        ...g,
        score,
        priority:
          score >= 80
            ? "EXECUTE NOW"
            : score >= 60
              ? "HIGH"
              : "REVIEW"
      };
    })
    .sort((a, b) => b.score - a.score);
}

function saveRanked(grants = []) {
  fs.writeFileSync(DB, JSON.stringify(grants, null, 2));
}

/*
 * FUNDING URGENCY
 */

function fundingUrgency(record = {}) {
  if (!record.deadline) {
    return {
      daysRemaining: null,
      score: 0,
      level: "NONE"
    };
  }

  const deadline = new Date(record.deadline);
  const now = new Date();

  if (Number.isNaN(deadline.getTime())) {
    return {
      daysRemaining: null,
      score: 0,
      level: "UNKNOWN"
    };
  }

  const days = Math.ceil(
    (deadline - now) / 86400000
  );

  return {
    daysRemaining: days,
    score:
      days <= 0 ? 100 :
      days <= 3 ? 100 :
      days <= 7 ? 80 :
      days <= 14 ? 60 :
      days <= 30 ? 40 :
      20,
    level:
      days <= 0 ? "EXPIRED" :
      days <= 3 ? "CRITICAL" :
      days <= 7 ? "HIGH" :
      days <= 14 ? "MEDIUM" :
      "LOW"
  };
}

/*
 * FUNDING RISK
 *
 * This is operational readiness risk, not financial advice.
 */

function fundingRisk(record = {}) {
  let risk = 100;

  if (record.verified) risk -= 20;
  if (record.eligible) risk -= 20;
  if (record.applicationComplete) risk -= 20;
  if (record.humanApproval) risk -= 20;
  if (record.submitted) risk -= 20;

  return {
    score: risk,
    level:
      risk <= 20 ? "LOW" :
      risk <= 60 ? "MEDIUM" :
      "HIGH"
  };
}

/*
 * OPPORTUNITY SCORE
 */

function opportunityScore(record = {}) {
  const confidence =
    Number(record.confidence?.score) || 0;

  const readiness =
    Number(record.readinessScore) || 0;

  const urgency =
    Number(record.urgency?.score) || 0;

  const riskReduction =
    100 - (Number(record.risk?.score) || 100);

  const score = Math.round(
    confidence * 0.30 +
    readiness * 0.25 +
    urgency * 0.25 +
    riskReduction * 0.20
  );

  return {
    score,
    recommendation:
      score >= 85 ? "PURSUE_NOW" :
      score >= 70 ? "PRIORITIZE" :
      score >= 50 ? "REVIEW" :
      "MONITOR"
  };
}

/*
 * OPPORTUNITY PRIORITY
 */

function fundingPriority(record = {}) {
  const confidence =
    Number(record.confidence?.score) || 0;

  const readiness =
    Number(record.readinessScore) || 0;

  const riskReduction =
    100 - (Number(record.risk?.score) || 100);

  const score = Math.round(
    confidence * 0.40 +
    readiness * 0.40 +
    riskReduction * 0.20
  );

  return {
    score,
    tier:
      score >= 80 ? "P1" :
      score >= 60 ? "P2" :
      score >= 40 ? "P3" :
      "P4"
  };
}

/*
 * CONFIDENCE
 */

function fundingConfidence(record = {}) {
  let score = 0;

  if (record.verified) score += 20;
  if (record.eligible) score += 20;
  if (record.applicationComplete) score += 20;
  if (record.humanApproval) score += 20;
  if (record.submitted) score += 20;

  return {
    score,
    confidence:
      score >= 80 ? "HIGH" :
      score >= 60 ? "MEDIUM" :
      "LOW"
  };
}

/*
 * RECOMMENDATION FLAGS
 */

function fundingRecommendation(record = {}) {
  const notes = [];

  if ((record.confidence?.score || 0) >= 80) {
    notes.push("HIGH_CONFIDENCE");
  }

  if ((record.urgency?.score || 0) >= 80) {
    notes.push("TIME_SENSITIVE");
  }

  if ((record.risk?.score ?? 100) <= 20) {
    notes.push("LOW_RISK");
  }

  if ((record.priority?.tier || "") === "P1") {
    notes.push("TOP_PRIORITY");
  }

  return notes;
}

/*
 * RANKING
 */

function rankOpportunities(records = []) {
  return [...records]
    .sort(
      (a, b) =>
        (b.opportunity?.score || 0) -
        (a.opportunity?.score || 0)
    )
    .map((r, i) => ({
      rank: i + 1,
      state: r.state,
      score: r.opportunity?.score || 0,
      recommendation:
        r.opportunity?.recommendation || "MONITOR"
    }));
}

/*
 * PORTFOLIO METRICS
 */

function portfolioMetrics(records = []) {
  const total = records.length;

  const averageScore = Math.round(
    records.reduce(
      (sum, r) =>
        sum + (r.opportunity?.score || 0),
      0
    ) / Math.max(total, 1)
  );

  const pursueNow = records.filter(
    r =>
      r.opportunity?.recommendation ===
      "PURSUE_NOW"
  ).length;

  const prioritize = records.filter(
    r =>
      r.opportunity?.recommendation ===
      "PRIORITIZE"
  ).length;

  return {
    total,
    averageScore,
    pursueNow,
    prioritize
  };
}

/*
 * COMMAND CENTER
 */

function commandCenter(records = []) {
  const ranked = rankOpportunities(records);
  const top = ranked[0] || null;

  return {
    portfolio: portfolioMetrics(records),
    topOpportunity: top,
    action:
      !top
        ? "DISCOVER_MORE"
        : top.recommendation
  };
}

/*
 * MISSION PLANNER
 *
 * Planning only. It does not execute the mission.
 */

function missionPlanner(records = []) {
  return rankOpportunities(records).map(
    (item, index) => {
      let nextAction;

      if (item.state === "READY_TO_SUBMIT") {
        nextAction = "HUMAN_REVIEW_AND_SUBMIT";
      } else if (item.state === "APPROVED") {
        nextAction = "COMPLETE_APPLICATION";
      } else if (item.state === "ELIGIBLE") {
        nextAction = "REQUEST_HUMAN_APPROVAL";
      } else if (item.state === "VERIFIED") {
        nextAction = "VERIFY_ELIGIBILITY";
      } else if (item.state === "DISCOVERED") {
        nextAction = "VERIFY_OFFICIAL_SOURCE";
      } else {
        nextAction = "REVIEW_NEXT_ACTION";
      }

      return {
        mission: index + 1,
        action: item.recommendation,
        nextAction,
        state: item.state,
        score: item.score,
        status:
          item.score >= 85
            ? "EXECUTE_IMMEDIATELY"
            : item.score >= 70
              ? "PREPARE_SUBMISSION"
              : item.score >= 50
                ? "REVIEW_REQUIREMENTS"
                : "MONITOR"
      };
    }
  );
}

/*
 * EXECUTIVE BRIEF
 */

function executiveBrief(records = []) {
  const cc = commandCenter(records);
  const missions = missionPlanner(records);

  return {
    action: cc.action,
    topOpportunity: cc.topOpportunity,
    portfolio: cc.portfolio,
    nextMission: missions[0] || null
  };
}

module.exports = {
  scoreGrant,
  rankGrants,
  saveRanked,

  fundingUrgency,
  fundingRisk,
  fundingConfidence,
  fundingPriority,
  fundingRecommendation,
  opportunityScore,

  rankOpportunities,
  portfolioMetrics,
  commandCenter,
  missionPlanner,
  executiveBrief
};
