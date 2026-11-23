
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const engine = path.resolve("revenue/revenue-engine.js");

function fixture(t) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nia-sales-link-"));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const sales = path.join(dir, "sales.json");
    const deals = path.join(dir, "deals.json");
    fs.writeFileSync(deals, JSON.stringify([
        { id: "CAPITAL-TEST", type: "grant", value: 25000, stage: "new" }
    ]));

    return {
        sales,
        deals,
        write(data) {
            fs.writeFileSync(sales, JSON.stringify(data));
        },
        run() {
            return spawnSync(process.execPath, [
                "-e",
                "console.log(JSON.stringify(require(process.argv[1]).dashboard()))",
                engine
            ], {
                encoding: "utf8",
                timeout: 10000,
                env: {
                    ...process.env,
                    NIA_REVENUE_PIPELINE_DB: sales,
                    NIA_REVENUE_DEALS_DB: deals
                }
            });
        }
    };
}

function ledger() {
    return {
        prospects: [{
            id: "SALE-1",
            name: "Synthetic Business",
            stage: "prospect",
            proposed_price: 99,
            followup: "2026-11-02",
            next_action: "Review synthetic sample"
        }],
        payments: []
    };
}

test("existing dashboard reports sales separately without writing stores", t => {
    const f = fixture(t);
    f.write(ledger());
    const beforeSales = fs.readFileSync(f.sales);
    const beforeDeals = fs.readFileSync(f.deals);
    const result = f.run();
    assert.equal(result.status, 0, result.stderr);
    const data = JSON.parse(result.stdout);
    assert.equal(data.pipelineValue, 25000);
    assert.equal(data.customerSales.metrics.prospects, 1);
    assert.equal(data.customerSales.metrics.proposedPipelineValue, 99);
    assert.equal(data.customerSales.metrics.ownerConfirmedPayments, 0);
    assert.equal(data.customerSales.metrics.verifiedCashCollected, null);
    assert.equal(data.customerSales.nextActions[0].due, "2026-11-02");
    assert.equal(data.customerSales.nextActions[0].action, "Review synthetic sample");
    assert.equal(data.customerSales.executionAuthorized, false);
    assert.deepEqual(fs.readFileSync(f.sales), beforeSales);
    assert.deepEqual(fs.readFileSync(f.deals), beforeDeals);
});

test("owner-confirmed payment remains distinct from verified cash", t => {
    const f = fixture(t);
    const data = ledger();
    data.prospects[0].stage = "won";
    data.payments.push({
        prospect_id: "SALE-1",
        reference: "SYNTHETIC-RECEIPT",
        amount: 99,
        status: "owner_confirmed"
    });
    f.write(data);
    const result = f.run();
    assert.equal(result.status, 0, result.stderr);
    const sales = JSON.parse(result.stdout).customerSales;
    assert.equal(sales.metrics.proposedPipelineValue, 0);
    assert.equal(sales.metrics.ownerConfirmedPayments, 99);
    assert.equal(sales.metrics.verifiedCashCollected, null);
});

test("missing sales ledger is explicit and is not created", t => {
    const f = fixture(t);
    const result = f.run();
    assert.equal(result.status, 0, result.stderr);
    const sales = JSON.parse(result.stdout).customerSales;
    assert.equal(sales.status, "NOT_INITIALIZED");
    assert.equal(sales.metrics, null);
    assert.equal(fs.existsSync(f.sales), false);
});

test("malformed sales ledger fails without being rewritten", t => {
    const f = fixture(t);
    fs.writeFileSync(f.sales, "{INVALID");
    const before = fs.readFileSync(f.sales);
    assert.notEqual(f.run().status, 0);
    assert.deepEqual(fs.readFileSync(f.sales), before);
});
