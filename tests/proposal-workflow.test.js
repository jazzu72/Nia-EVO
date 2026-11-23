
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const cli = path.resolve("tools/revenue-pipeline.js");
const engine = path.resolve("revenue/proposals/proposal-engine.js");

function fixture(t) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nia-proposals-"));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const sales = path.join(dir, "sales.json");
    const proposals = path.join(dir, "proposals.json");
    const env = {
        ...process.env,
        NIA_REVENUE_PIPELINE_DB: sales,
        NIA_PROPOSALS_DB: proposals
    };

    fs.writeFileSync(sales, JSON.stringify({
        prospects: [{
            id: "SALE-1",
            name: "Synthetic Business",
            stage: "prospect",
            proposed_price: 99,
            offer_id: "competitor-research-v1",
            offer_snapshot: {
                id: "competitor-research-v1",
                name: "Competitor Research Brief",
                currency: "USD",
                status: "DRAFT_REQUIRES_OWNER_APPROVAL"
            }
        }],
        payments: []
    }));

    return {
        sales, proposals,
        run(args) {
            return spawnSync(process.execPath, [cli, ...args], {
                env, encoding: "utf8", timeout: 10000
            });
        },
        list() {
            return spawnSync(process.execPath, [
                "-e", "console.log(JSON.stringify(require(process.argv[1]).list()))",
                engine
            ], { env, encoding: "utf8", timeout: 10000 });
        }
    };
}

function args(scope = "Compare three agreed competitors") {
    return ["proposal", "SALE-1", "USD", "99", scope, "Two business days after agreed start"];
}

test("CLI links a draft proposal without approving, accepting or recording payment", t => {
    const f = fixture(t);
    const before = fs.readFileSync(f.sales);
    const result = f.run(args());
    assert.equal(result.status, 0, result.stderr);
    const p = JSON.parse(result.stdout);
    assert.equal(p.prospectId, "SALE-1");
    assert.equal(p.revision, 1);
    assert.equal(p.value, 99);
    assert.equal(p.currency, "USD");
    assert.equal(p.ownerApproval, null);
    assert.equal(p.customerAcceptance, null);
    assert.equal(p.executionAuthorized, false);
    assert.equal(p.contentHash.length, 64);
    assert.deepEqual(fs.readFileSync(f.sales), before);
});

test("revision creates a new record and preserves the earlier snapshot", t => {
    const f = fixture(t);
    assert.equal(f.run(args()).status, 0);
    const first = JSON.parse(fs.readFileSync(f.proposals, "utf8"))[0];
    const result = f.run(args("Revised agreed comparison scope"));
    assert.equal(result.status, 0, result.stderr);
    const rows = JSON.parse(fs.readFileSync(f.proposals, "utf8"));
    assert.equal(rows.length, 2);
    assert.deepEqual(rows[0], first);
    assert.equal(rows[1].revision, 2);
    assert.notEqual(rows[1].id, first.id);
});

test("unknown prospect and invalid price cannot create proposal store", t => {
    const f = fixture(t);
    const unknown = args();
    unknown[1] = "MISSING";
    assert.notEqual(f.run(unknown).status, 0);
    const invalid = args();
    invalid[3] = "not-a-price";
    assert.notEqual(f.run(invalid).status, 0);
    assert.equal(fs.existsSync(f.proposals), false);
});

test("list is read-only and malformed proposal history is preserved", t => {
    const f = fixture(t);
    assert.equal(f.list().status, 0);
    assert.equal(fs.existsSync(f.proposals), false);
    fs.writeFileSync(f.proposals, "{INVALID");
    const before = fs.readFileSync(f.proposals);
    assert.notEqual(f.run(args()).status, 0);
    assert.deepEqual(fs.readFileSync(f.proposals), before);
});
