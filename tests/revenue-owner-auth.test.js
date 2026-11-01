
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const { once } = require("node:events");
const express = require("express");

test("real owner guard protects the existing revenue dashboard", async t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nia-owner-revenue-"));
    const sales = path.join(dir, "sales.json");
    const deals = path.join(dir, "deals.json");
    const token = crypto.randomBytes(32).toString("hex");

    const keys = [
        "NIA_REVENUE_PIPELINE_DB",
        "NIA_REVENUE_DEALS_DB",
        "NIA_OWNER_AUTH_TOKEN"
    ];
    const previous = new Map(keys.map(key => [key, process.env[key]]));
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
            for (const key of keys) {
                if (previous.get(key) === undefined) delete process.env[key];
                else process.env[key] = previous.get(key);
            }
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });

    process.env.NIA_REVENUE_PIPELINE_DB = sales;
    process.env.NIA_REVENUE_DEALS_DB = deals;
    delete process.env.NIA_OWNER_AUTH_TOKEN;

    fs.writeFileSync(sales, JSON.stringify({
        prospects: [{
            id: "AUTH-SALE",
            name: "Synthetic Business",
            stage: "prospect",
            proposed_price: 99,
            next_action: "Review sample",
            followup: "2026-11-02"
        }],
        payments: []
    }));
    fs.writeFileSync(deals, "[]");

    const beforeSales = fs.readFileSync(sales);
    const beforeDeals = fs.readFileSync(deals);

    const { requireOwnerAuth } = require("../owner-auth-middleware");
    const router = require("../revenue/revenue-api");

    const app = express();
    app.use("/api/revenue", requireOwnerAuth, router);

    server = app.listen(0, "127.0.0.1");
    await once(server, "listening");

    const url = "http://127.0.0.1:" +
        server.address().port + "/api/revenue/dashboard";

    async function request(presented) {
        const response = await fetch(url, {
            redirect: "error",
            signal: AbortSignal.timeout(5000),
            headers: presented
                ? { Authorization: "Bearer " + presented }
                : {}
        });
        return {
            status: response.status,
            body: await response.json()
        };
    }

    await t.test("missing token configuration blocks access", async () => {
        const result = await request();
        assert.equal(result.status, 503);
        assert.equal(result.body.error, "OWNER_AUTH_NOT_CONFIGURED");
        assert.equal(result.body.customerSales, undefined);
    });

    process.env.NIA_OWNER_AUTH_TOKEN = token;

    await t.test("missing credentials block access", async () => {
        const result = await request();
        assert.equal(result.status, 401);
        assert.equal(result.body.error, "OWNER_AUTH_REQUIRED");
        assert.equal(result.body.customerSales, undefined);
    });

    await t.test("incorrect credentials block access", async () => {
        const result = await request("incorrect-test-token");
        assert.equal(result.status, 401);
        assert.equal(result.body.customerSales, undefined);
    });

    await t.test("correct credentials expose connected sales reporting", async () => {
        const result = await request(token);
        assert.equal(result.status, 200);
        assert.equal(result.body.customerSales.metrics.prospects, 1);
        assert.equal(result.body.customerSales.metrics.proposedPipelineValue, 99);
        assert.equal(result.body.customerSales.metrics.ownerConfirmedPayments, 0);
        assert.equal(result.body.customerSales.metrics.verifiedCashCollected, null);
        assert.equal(result.body.customerSales.executionAuthorized, false);
    });

    assert.deepEqual(fs.readFileSync(sales), beforeSales);
    assert.deepEqual(fs.readFileSync(deals), beforeDeals);
});
