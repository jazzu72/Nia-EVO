"use strict";

const express = require("express");
const proposal = require("./proposal-engine");
const router = express.Router();

router.post("/create", (req, res) => {
  return res.status(410).json({
    error: "LEGACY_PROPOSAL_CREATION_RETIRED",
    nextAction: "USE_LINKED_PROPOSAL_WORKFLOW"
  });
});

router.get("/", (req, res, next) => {
  try {
    return res.json(proposal.list());
  } catch (error) {
    return next(error);
  }
});

module.exports = router;
