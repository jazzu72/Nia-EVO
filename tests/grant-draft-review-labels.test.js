"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const locked = [
  "submissionAllowed",
  "signingAllowed",
  "financialExecutionAllowed",
  "moneyMovementAllowed",
  "automaticApprovalAllowed"
];

function assertReview(draft) {
  assert.equal(draft.preparationStatus, "DRAFT_REQUIRES_EVIDENCE_REVIEW");
  assert.equal(draft.nextAction, "COMPLETE_DRAFT_AND_VERIFY_EVIDENCE");
  for (const key of locked) assert.equal(draft.controls[key], false);
  assert.equal(draft.controls.ownerApprovalRequired, true);
  assert.equal(draft.controls.ownerSignatureRequired, true);
}

test("draft builder emits evidence-review labels and execution locks", () => {
  const input = "data/grants/opportunities.json";
  const output = "data/grant-drafts-ready-for-owner.json";
  const files = new Map([
    [input, JSON.stringify({ opportunities: [{ id: "SYNTHETIC", title: "Test only" }] })]
  ]);
  const writes = [];
  vm.runInNewContext(
    fs.readFileSync(path.join(__dirname, "../nia-grant-draft-builder.js"), "utf8"),
    {
      require(name) {
        assert.equal(name, "fs");
        return {
          existsSync: file => files.has(file),
          readFileSync: file => {
            assert.ok(files.has(file), "unexpected read: " + file);
            return files.get(file);
          },
          writeFileSync(file, text) {
            writes.push(file);
            files.set(file, text);
          }
        };
      },
      console: { log() {} }
    },
    { filename: "nia-grant-draft-builder.js", timeout: 1000 }
  );
  assert.deepEqual(writes, [output]);
  const result = JSON.parse(files.get(output));
  assert.equal(result.policy, "DRAFT_REQUIRES_EVIDENCE_REVIEW");
  assert.equal(result.count, 1);
  assertReview(result.drafts[0]);
});

test("owner save preserves omitted answers and unrelated drafts while reasserting locks", () => {
  const draftFile = path.join("/synthetic-root", "data/grant-drafts-filled.json");
  let stored = JSON.stringify({
    drafts: [
      {
        draftId: "SELECTED",
        application: { executiveSummary: "Before", innovation: "Keep this answer" },
        controls: Object.fromEntries(locked.map(key => [key, true])),
        customField: "PRESERVE"
      },
      { draftId: "UNRELATED", application: { executiveSummary: "Historical answer" } }
    ]
  });
  const before = JSON.parse(stored);
  const routes = [];
  const writes = [];
  const router = {
    get() {},
    put(route, handler) { routes.push({ route, handler }); }
  };
  const module = { exports: {} };
  vm.runInNewContext(
    fs.readFileSync(path.join(__dirname, "../owner-draft-api.js"), "utf8"),
    {
      module,
      exports: module.exports,
      process: { cwd: () => "/synthetic-root" },
      console: { error() {} },
      require(name) {
        if (name === "express") return { Router: () => router };
        if (name === "path") return path;
        if (name === "fs") return {
          existsSync(file) { assert.equal(file, draftFile); return true; },
          readFileSync(file) { assert.equal(file, draftFile); return stored; },
          mkdirSync(dir) { assert.equal(dir, path.dirname(draftFile)); },
          writeFileSync(file, text) {
            assert.equal(file, draftFile);
            writes.push(file);
            stored = text;
          }
        };
        throw Error("UNEXPECTED_DEPENDENCY: " + name);
      }
    },
    { filename: "owner-draft-api.js", timeout: 1000 }
  );
  const route = routes.find(row => row.route === "/grant-drafts/:draftId");
  assert.ok(route);
  const res = {
    statusCode: 200,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; }
  };
  route.handler({
    params: { draftId: "SELECTED" },
    body: {
      executiveSummary: "Edited",
      preparationStatus: "OWNER_SIGNED",
      controls: { submissionAllowed: true },
      nextAction: "SUBMIT"
    }
  }, res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.saved, true);
  assert.deepEqual(writes, [draftFile]);
  const after = JSON.parse(stored);
  const selected = after.drafts[0];
  assert.equal(selected.application.executiveSummary, "Edited");
  assert.equal(selected.application.innovation, "Keep this answer");
  assert.equal(selected.customField, "PRESERVE");
  assert.deepEqual(after.drafts[1], before.drafts[1]);
  assertReview(selected);
  for (const key of locked) assert.equal(res.body[key], false);
});
