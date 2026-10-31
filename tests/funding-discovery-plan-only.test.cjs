"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const source = path.resolve("funding-engine/run-funding-discovery.js");

test("discovery planning preserves intake and blocks invalid inputs", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nia-plan-only-"));

  try {
    const engineDir = path.join(dir, "funding-engine");
    const dataDir = path.join(dir, "data", "funding");
    fs.mkdirSync(engineDir, { recursive: true });
    fs.mkdirSync(dataDir, { recursive: true });

    const runner = path.join(engineDir, "run-funding-discovery.js");
    const discovery = path.join(engineDir, "funding-discovery-engine.js");
    const intake = path.join(dataDir, "verified-funding-intake.json");
    const marker = path.join(dir, "INTAKE_WRITER_LOADED");

    fs.copyFileSync(source, runner);
    fs.writeFileSync(
      path.join(engineDir, "verified-funding-intake.js"),
      'require("node:fs").writeFileSync("INTAKE_WRITER_LOADED","yes");' +
      'throw new Error("INTAKE_WRITER_MUST_NOT_LOAD");'
    );

    const preserved = Buffer.from(JSON.stringify({
      organization: "House of Jazzu",
      results: [{ id: "SYNTHETIC-EXISTING", ownerAnswer: "Preserve me" }]
    }));
    fs.writeFileSync(intake, preserved);

    function setPlan(plan) {
      fs.writeFileSync(
        discovery,
        "exports.discover = async () => (" + JSON.stringify(plan) + ");"
      );
    }

    function run(args = []) {
      const result = spawnSync(process.execPath, [runner, ...args], {
        cwd: dir,
        env: {},
        encoding: "utf8",
        timeout: 10000
      });
      assert.equal(result.error, undefined);
      assert.equal(fs.existsSync(marker), false);
      assert.deepEqual(fs.readFileSync(intake), preserved);
      return result;
    }

    const valid = {
      organization: "House of Jazzu",
      mode: "OWNER_REVIEW_ONLY",
      searchPlan: [{ query: "Synthetic Virginia funding research" }]
    };

    setPlan(valid);
    const success = run();
    assert.equal(success.status, 0, success.stderr);
    const report = JSON.parse(success.stdout);
    assert.equal(report.operation, "SEARCH_PLAN_ONLY");
    assert.equal(report.searchTermCount, 1);
    assert.equal(report.discoveryPerformed, false);
    assert.equal(report.candidatesCreated, 0);
    assert.equal(report.intakeWritten, false);
    assert.deepEqual(report.safety, {
      submissionAllowed: false,
      signingAllowed: false,
      financialExecutionAllowed: false,
      moneyMovementAllowed: false,
      automaticApprovalAllowed: false,
      ownerApprovalRequired: true,
      ownerSignatureRequired: true
    });

    for (const plan of [
      { ...valid, organization: "Another organization" },
      { ...valid, mode: "AUTOMATIC" },
      { ...valid, searchPlan: null },
      { ...valid, searchPlan: [{ query: " " }] }
    ]) {
      setPlan(plan);
      const result = run();
      assert.equal(result.status, 1);
      assert.equal(result.stdout, "");
      assert.match(result.stderr, /DISCOVERY_PLAN_BLOCKED/);
    }

    setPlan(valid);
    assert.equal(run(["--unsupported"]).status, 1);

    fs.unlinkSync(intake);
    const missing = spawnSync(process.execPath, [runner], {
      cwd: dir,
      env: {},
      encoding: "utf8",
      timeout: 10000
    });
    assert.equal(missing.error, undefined);
    assert.equal(missing.status, 0, missing.stderr);
    assert.equal(fs.existsSync(intake), false);
    assert.equal(fs.existsSync(marker), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
