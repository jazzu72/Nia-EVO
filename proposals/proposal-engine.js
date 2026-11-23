"use strict";

const fs = require("node:fs");
const DB = "data/proposals.json";

function createProposal() {
  const error = new Error("LEGACY_PROPOSAL_CREATION_RETIRED");
  error.status = 410;
  throw error;
}

function list() {
  let text;
  try {
    text = fs.readFileSync(DB, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }

  const rows = JSON.parse(text);
  if (!Array.isArray(rows)) {
    throw new Error("INVALID_LEGACY_PROPOSAL_STORE");
  }
  return rows;
}

module.exports = { createProposal, list };
