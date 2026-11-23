
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { once } = require("node:events");
const express = require("express");

test("existing revenue routers serve connected sales over local HTTP", async t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nia-revenue-http-"));
    const sales = path.join(dir, "sales.json");
    const deals = path.join(dir, "deals.json");

    const previousSales = process.env.NIA_REVENUE_PIPELINE_DB;
    const previousDeals = process.env.NIA_REVENUE_DEALS_DB;

    process.env.NIA_REVENUE_PIPELINE_DB = sales;
    process.env.NIA_REVENUE_DEALS_DB = deals;

    const enginePath = require.resolve("../revenue/revenue-engine");
    const revenueRouterPath = require.resolve("../revenue/revenue-api");
    const commandRouterPath = require.resolve("../command-center/revenue-dashboard-api");
    const automationPath = require.resolve("../revenue/automation-engine");

    const paths = [
        enginePath, revenueRouterPath, commandRouterPath, automationPath
    ];
    const previousCache = new Map(paths.map(p => [p, require.cache[p]]));

    let server;

    t.after(async () => {
        try {
            if (server && server.listening) {
                server.closeAllConnections();
                await new Promise((resolve, reject) => {
                    server.close(error => error ? reject(error) : resolve());
                });
            }
        } finally {
            for (const p of paths) {
                if (previousCache.get(p)) {
                    require.cache[p] = previousCache.get(p);
                } else {
                    delete require.cache[p];
                }
            }

            if (previousSales === undefined) {
                delete process.env.NIA_REVENUE_PIPELINE_DB;
            } else {
                process.env.NIA_REVENUE_PIPELINE_DB = previousSales;
            }

            if (previousDeals === undefined) {
                delete process.env.NIA_REVENUE_DEALS_DB;
            } else {
                process.env.NIA_REVENUE_DEALS_DB = previousDeals;
            }

            fs.rmSync(dir, { recursive: true, force: true });
        }
    });

    for (const p of paths) delete require.cache[p];

    require.cache[automationPath] = {
        id: automationPath,
        filename: automationPath,
        loaded: true,
        exports: { queue: () => [] }
    };

    fs.writeFileSync(sales, JSON.stringify({
        prospects: [{
            id: "HTTP-SALE-1",
            name: "Synthetic HTTP Business",
            stage: "prospect",
            proposed_price: 99,
            followup: "2026-11-02",
            next_action: "Review synthetic sample"
        }],
        payments: []
    }));

    fs.writeFileSync(deals, JSON.stringify([
        { id: "HTTP-CAPITAL", type: "grant", value: 25000, stage: "new" }
    ]));

    const beforeSales = fs.readFileSync(sales);
    const beforeDeals = fs.readFileSync(deals);

    const app = express();
    app.use("/api/revenue", require(revenueRouterPath));
    app.use("/api/command", require(commandRouterPath));

    server = app.listen(0, "127.0.0.1");
    await once(server, "listening");

    const base = "http://127.0.0.1:" + server.address().port;

    for (const route of [
        "/api/revenue/dashboard",
        "/api/command/pipeline",
        "/api/command/revenue"
    ]) {
        await t.test(route + " reports separate customer-sales metrics", async () => {
            const response = await fetch(base + route, {
                signal: AbortSignal.timeout(5000)
            });
            assert.equal(response.status, 200);

            const body = await response.json();
            const salesData = body.customerSales;

            assert.ok(salesData);
            assert.equal(salesData.status, "VALID");
            assert.equal(salesData.metrics.prospects, 1);
            assert.equal(salesData.metrics.proposedPipelineValue, 99);
            assert.equal(salesData.metrics.ownerConfirmedPayments, 0);
            assert.equal(salesData.metrics.verifiedCashCollected, null);
            assert.equal(salesData.nextActions[0].prospectId, "HTTP-SALE-1");
            assert.equal(salesData.nextActions[0].due, "2026-11-02");
            assert.equal(salesData.executionAuthorized, false);

            if (body.metrics) {
                assert.equal(body.metrics.pipelineValue, 25000);
            } else {
                assert.equal(body.pipelineValue, 25000);
            }
        });
    }

    assert.deepEqual(fs.readFileSync(sales), beforeSales);
    assert.deepEqual(fs.readFileSync(deals), beforeDeals);

    await t.test("malformed sales data produces HTTP errors without rewriting stores", async () => {
        fs.writeFileSync(sales, "{INVALID");
        const malformed = fs.readFileSync(sales);

        for (const route of [
            "/api/revenue/dashboard",
            "/api/command/pipeline",
            "/api/command/revenue"
        ]) {
            const response = await fetch(base + route, {
                signal: AbortSignal.timeout(5000)
            });
            assert.equal(response.status, 500);
            const body = await response.json();
            assert.ok(body.error);
        }

        assert.deepEqual(fs.readFileSync(sales), malformed);
        assert.deepEqual(fs.readFileSync(deals), beforeDeals);
    });
});
