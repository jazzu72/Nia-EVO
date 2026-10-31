"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const cli = path.resolve("tools/revenue-pipeline.js");

function withTempDb(fn) {
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nia-revenue-test-"));
const db = path.join(dir, "ledger.json");

function run(args) {
return spawnSync(process.execPath, [cli, ...args], {
encoding: "utf8",
env: { ...process.env, NIA_REVENUE_PIPELINE_DB: db }
});
}

try {
fn({ run, db });
} finally {
fs.rmSync(dir, { recursive: true, force: true });
}
}

function addProspect(run) {
const result = run([
"add", "Regression Test School", "school",
"Norfolk, VA", "Test Contact", "https://example.org"
]);
assert.equal(result.status, 0, result.stderr || result.stdout);
const match = result.stdout.match(/Saved prospect:\s+([a-f0-9]+)/i);
assert.ok(match, "Expected the CLI to return the new prospect ID");
return match[1];
}

function summary(run) {
const result = run(["summary"]);
assert.equal(result.status, 0, result.stderr || result.stdout);
return JSON.parse(result.stdout);
}

test("prospect value is reported separately from recorded payments", () => {
withTempDb(({ run, db }) => {
const id = addProspect(run);
const data = summary(run);

assert.equal(data.prospects, 1);
assert.equal(data.proposed_pipeline_value, 99);
assert.equal(data.owner_confirmed_payments, 0);
assert.equal(data.payment_records, 0);

const ledger = JSON.parse(fs.readFileSync(db, "utf8"));
assert.equal(ledger.prospects[0].id, id);
assert.equal(ledger.payments.length, 0);

});
});

test("recorded receipt preserves prospect stage and remains owner-entered", () => {
  withTempDb(({ run, db }) => {
    const id = addProspect(run);
    const before = JSON.parse(fs.readFileSync(db, "utf8")).prospects[0];

    const result = run(["payment", id, "12.50", "Receipt-ABC"]);
    assert.equal(result.status, 0, result.stderr || result.stdout);
    assert.match(result.stdout, /after verifying receipt/i);

    const ledger = JSON.parse(fs.readFileSync(db, "utf8"));
    assert.deepEqual(ledger.prospects[0], before);
    assert.equal(ledger.payments.length, 1);
    assert.equal(ledger.payments[0].prospect_id, id);
    assert.equal(ledger.payments[0].amount, 12.5);
    assert.equal(ledger.payments[0].reference, "Receipt-ABC");
    assert.equal(ledger.payments[0].status, "owner_confirmed");

    const data = summary(run);
    assert.equal(data.stages.prospect, 1);
    assert.equal(data.stages.won, undefined);
    assert.equal(data.proposed_pipeline_value, 99);
    assert.equal(data.owner_confirmed_payments, 12.5);
    assert.equal(data.payment_records, 1);
    assert.match(data.note, /not revenue/i);
    assert.equal("independently_verified_revenue" in data, false);
  });
});

test("payment reference deduplication ignores letter case", () => {
withTempDb(({ run }) => {
const id = addProspect(run);
assert.equal(run(["payment", id, "12.50", "Receipt-ABC"]).status, 0);

const duplicate = run(["payment", id, "12.50", "receipt-abc"]);
assert.notEqual(duplicate.status, 0);
assert.match(duplicate.stderr, /already recorded/i);

const data = summary(run);
assert.equal(data.payment_records, 1);
assert.equal(data.owner_confirmed_payments, 12.5);

});
});


// NIA_RESEARCH_OFFER_BATCH1
test("offer inspection leaves the database absent", () => {
  withTempDb(({ run, db }) => {
    const result = run(["offer"]);
    assert.equal(result.status, 0, result.stderr);
    const offer = JSON.parse(result.stdout);
    assert.equal(offer.status, "DRAFT_REQUIRES_OWNER_APPROVAL");
    assert.equal(offer.proposed_price, 99);
    assert.equal(offer.sampleCompleted, false);
    assert.equal(offer.externalExecutionAllowed, false);
    assert.equal(fs.existsSync(db), false);
  });
});

test("service workflow saves a draft and dated action without payment or sending", () => {
  withTempDb(({ run, db }) => {
    const result = run([
      "service-add", "Synthetic Business", "service-business",
      "Synthetic location", "Synthetic Contact", "https://example.org"
    ]);
    assert.equal(result.status, 0, result.stderr);

    const initial = JSON.parse(fs.readFileSync(db, "utf8"));
    const id = initial.prospects[0].id;

    const draft = run(["draft", id]);
    assert.equal(draft.status, 0, draft.stderr);
    assert.match(draft.stdout, /nothing sent/i);
    assert.doesNotMatch(draft.stdout, /Money Munchkins/);

    const followup = run([
      "followup", id, "2026-11-02", "Review synthetic draft"
    ]);
    assert.equal(followup.status, 0, followup.stderr);

    const ledger = JSON.parse(fs.readFileSync(db, "utf8"));
    const p = ledger.prospects[0];
    assert.equal(p.offer_id, "competitor-research-v1");
    assert.equal(p.offer_snapshot.status, "DRAFT_REQUIRES_OWNER_APPROVAL");
    assert.equal(p.stage, "prospect");
    assert.equal(p.followup, "2026-11-02");
    assert.equal(p.next_action, "Review synthetic draft");
    assert.equal(p.outreach_drafts.length, 1);
    assert.equal(p.outreach_drafts[0].prospect_id, id);
    assert.equal(p.outreach_drafts[0].recipient, "Synthetic Contact");
    assert.equal(p.outreach_drafts[0].sent, false);
    assert.ok(p.outreach_drafts[0].body.includes(
      String.fromCharCode(10) + "Organization:"
    ));
    assert.equal(ledger.payments.length, 0);

    const totals = summary(run);
    assert.equal(totals.research_offer_prospects, 1);
    assert.equal(totals.saved_outreach_drafts, 1);
    assert.equal(totals.proposed_pipeline_value, 99);
    assert.equal(totals.owner_confirmed_payments, 0);
  });
});

test("invalid service website leaves existing ledger unchanged", () => {
  withTempDb(({ run, db }) => {
    addProspect(run);
    const before = fs.readFileSync(db);
    const result = run([
      "service-add", "Synthetic Business", "service-business",
      "Synthetic location", "Contact", "javascript:alert(1)"
    ]);
    assert.notEqual(result.status, 0);
    assert.deepEqual(fs.readFileSync(db), before);
  });
});
