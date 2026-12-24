"use strict";

const express = require("express");
const router = express.Router();

const submission = require("../grants-engine/grant-submission-engine");
const bridge = require("../grants-engine/grant-execution-bridge");

// Read-only status: task creation must never occur during GET.
router.get("/grant-status", (req, res) => {
  const submissions = submission.dashboard();

  return res.json({
    system: "NIA GRANT AUTOPILOT",
    status: "ONLINE",
    activeGrant: {
      name: "Virginia Innovation Partnership Corporation",
      amount: 250000,
      priority: "CRITICAL"
    },
    submissions,
    execution: {
      status: "NOT_RUN",
      action: "POST /grant-tasks"
    },
    generated: new Date().toISOString()
  });
});

// Explicit owner-authorized action. Creates internal tasks only;
// it does not submit a grant or authorize external execution.
router.post("/grant-tasks", (req, res) => {
  const result = bridge.executeFundingDecision();

  return res.status(201).json({
    status: "GRANT_TASKS_CREATED",
    execution: result,
    external_submission_performed: false,
    owner_approval_required: true
  });
});

// Creates a local submission record; no portal submission occurs here.
router.post("/grant-create", (req, res) => {
  const application = submission.createSubmission({
    name: "Virginia Innovation Partnership Corporation",
    amount: 250000
  });

  return res.status(201).json({
    status: "APPLICATION_CREATED",
    application
  });
});

module.exports = router;
