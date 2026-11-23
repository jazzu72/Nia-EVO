const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");

const script = path.resolve(__dirname, "../nia-grant-evidence-filler.js");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nia-filler-preserve-"));

try {
  fs.mkdirSync(path.join(dir, "data"));

  const input = path.join(dir, "data/grant-drafts-ready-for-owner.json");
  const output = path.join(dir, "data/grant-drafts-filled.json");
  const saved = {
    executiveSummary: "Saved summary",
    projectDescription: "Saved project",
    innovation: "",
    businessNeed: "Saved need",
    milestones: ["Saved milestone"],
    commercializationPlan: "Saved plan",
    budgetNarrative: "Saved budget",
    supportingDocuments: ["synthetic-document"]
  };
  const opportunity = {
    description: "Replacement project",
    innovation: "Replacement innovation",
    businessNeed: "Replacement need",
    milestones: "Replacement milestones",
    commercializationPlan: "Replacement plan",
    budgetNarrative: "Replacement budget"
  };

  fs.writeFileSync(input, JSON.stringify({
    drafts: [
      { draftId: "SAVED", opportunity, application: saved },
      {
        draftId: "MISSING",
        opportunity: { description: "Supplied description" },
        application: {}
      }
    ]
  }));

  const beforeInput = fs.readFileSync(input);
  const run = () => spawnSync(process.execPath, [script], {
    cwd: dir,
    env: {},
    encoding: "utf8",
    timeout: 10000
  });

  const first = run();
  assert.equal(first.error, undefined);
  assert.equal(first.status, 0, first.stderr);

  const result = JSON.parse(fs.readFileSync(output, "utf8"));
  assert.equal(result.count, 2);
  assert.equal(result.drafts.length, 2);
  assert.deepEqual(result.drafts[0].application, saved);
  assert.equal(
    result.drafts[1].application.projectDescription,
    "Supplied description"
  );

  for (const draft of result.drafts) {
    assert.equal(draft.preparationStatus, "DRAFT_REQUIRES_EVIDENCE_REVIEW");
    assert.equal(draft.nextAction, "COMPLETE_DRAFT_AND_VERIFY_EVIDENCE");

    for (const key of [
      "submissionAllowed",
      "signingAllowed",
      "financialExecutionAllowed",
      "moneyMovementAllowed",
      "automaticApprovalAllowed"
    ]) {
      assert.equal(draft.controls[key], false);
    }

    assert.equal(draft.controls.ownerApprovalRequired, true);
    assert.equal(draft.controls.ownerSignatureRequired, true);
  }

  const beforeOutput = fs.readFileSync(output);
  const second = run();
  assert.equal(second.error, undefined);
  assert.equal(second.status, 1);
  assert.ok(second.stderr.includes("EXISTING_FILLED_DRAFTS_PROTECTED"));
  assert.deepEqual(fs.readFileSync(output), beforeOutput);
  assert.deepEqual(fs.readFileSync(input), beforeInput);

  console.log(
    "PASS: answer preservation, missing-field filling, review labels, " +
    "execution locks, owner requirements, and repeat-run protection."
  );
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
