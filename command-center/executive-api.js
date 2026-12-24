"use strict";

const express = require("express");
const router = express.Router();
const { runAssessment } = require("./assessment-90-day");

router.get("/", (req, res) => {
  res.json({
    ok: true,
    service: "executive-api",
    mode: "READ_ONLY",
    execution_allowed: false,
    autonomous_execution: false,
    human_approval_required: true,
    links: {
      capital: "/api/capital/hunt",
      owner: "/api/owner/grant-drafts",
      autonomy: "/api/autonomy/status",
      assessment: "/api/executive/assessment"
    },
    timestamp: new Date().toISOString()
  });
});

router.get("/health", (req, res) => {
  res.json({
    ok: true,
    service: "executive-api",
    assessment_engine: "ONLINE",
    status: "ONLINE"
  });
});

// Read-only live assessment. It does not save or modify project files.
router.get("/assessment", (req, res) => {
  try {
    res.json(runAssessment());
  } catch (error) {
    res.status(500).json({
      ok: false,
      service: "executive-assessment",
      error: "ASSESSMENT_FAILED",
      message: error.message
    });
  }
});


router.get("/assessment/v2", async (req, res) => {
  try {
    const { runAssessmentV2 } = require("./assessment-v2");
    res.json(await runAssessmentV2());
  } catch (error) {
    res.status(500).json({
      ok: false,
      service: "executive-assessment-v2",
      error: "ASSESSMENT_V2_FAILED",
      message: error.message
    });
  }
});

module.exports = router;
