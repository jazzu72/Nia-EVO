"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

function fixture(t, stage = "approval_required") {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "nia-ticket-store-"));
  const moduleFile = path.join(tmp, "lib/ticketStore.js");
  const dataFile = path.join(tmp, "data/pipeline.json");
  t.after(() => {
    delete require.cache[moduleFile];
    fs.rmSync(tmp, { recursive: true, force: true });
  });
  fs.mkdirSync(path.dirname(moduleFile), { recursive: true });
  fs.mkdirSync(path.dirname(dataFile), { recursive: true });
  fs.copyFileSync(
    path.resolve(__dirname, "../nia-dashboard/lib/ticketStore.js"),
    moduleFile
  );
  fs.writeFileSync(dataFile, JSON.stringify({
    tickets: [{
      id: "STORE-TEST",
      stage,
      value: 99,
      countsAsRevenue: true,
      createdAt: new Date().toISOString(),
      executedAt: "2000-01-01T00:00:00.000Z"
    }]
  }));
  return {
    store: require(moduleFile),
    bytes: () => fs.readFileSync(dataFile)
  };
}

test("store rejects execution before authorization without writing", async t => {
  const f = fixture(t);
  const before = f.bytes();
  await assert.rejects(
    f.store.setStage("STORE-TEST", "executed"),
    { code: "INVALID_TRANSITION" }
  );
  assert.deepEqual(f.bytes(), before);
});

test("store protects authorization fields and excludes authorized revenue", async t => {
  const f = fixture(t);
  const ticket = await f.store.setStage("STORE-TEST", "authorized", {
    id: "OVERRIDE",
    stage: "executed",
    updatedAt: "OVERRIDE",
    authorizedAt: "OVERRIDE",
    executedAt: "OVERRIDE"
  });
  assert.equal(ticket.id, "STORE-TEST");
  assert.equal(ticket.stage, "authorized");
  assert.ok(Number.isFinite(Date.parse(ticket.authorizedAt)));
  assert.equal(ticket.updatedAt, ticket.authorizedAt);
  assert.equal(ticket.executedAt, undefined);

  const saved = await f.store.readTickets();
  assert.deepEqual(saved, [ticket]);
  const summary = f.store.summarize(saved);
  assert.equal(summary.counts.authorized, 1);
  assert.equal(summary.counts.executed, 0);
  assert.equal(summary.revenueThisMonth, 0);
});

test("store execution preserves authorization timestamp and becomes terminal", async t => {
  const f = fixture(t);
  const authorized = await f.store.setStage("STORE-TEST", "authorized");
  const executed = await f.store.setStage("STORE-TEST", "executed", {
    authorizedAt: "OVERRIDE",
    executedAt: "OVERRIDE"
  });
  assert.equal(executed.authorizedAt, authorized.authorizedAt);
  assert.ok(Number.isFinite(Date.parse(executed.executedAt)));
  assert.deepEqual(await f.store.readTickets(), [executed]);

  const before = f.bytes();
  for (const stage of f.store.STAGES) {
    await assert.rejects(
      f.store.setStage("STORE-TEST", stage),
      { code: "INVALID_TRANSITION" }
    );
    assert.deepEqual(f.bytes(), before);
  }
});

test("store permits decline after authorization and decline is terminal", async t => {
  const f = fixture(t);
  await f.store.setStage("STORE-TEST", "authorized");
  const declined = await f.store.setStage("STORE-TEST", "declined");
  assert.equal(declined.stage, "declined");
  assert.equal(declined.executedAt, undefined);

  const before = f.bytes();
  for (const stage of f.store.STAGES) {
    await assert.rejects(
      f.store.setStage("STORE-TEST", stage),
      { code: "INVALID_TRANSITION" }
    );
    assert.deepEqual(f.bytes(), before);
  }
});

test("store rejects unknown stages and missing IDs without writing", async t => {
  const f = fixture(t);
  const before = f.bytes();
  await assert.rejects(
    f.store.setStage("STORE-TEST", "UNKNOWN"),
    { code: "INVALID_TRANSITION" }
  );
  await assert.rejects(
    f.store.setStage("MISSING", "authorized"),
    { code: "NOT_FOUND" }
  );
  assert.deepEqual(f.bytes(), before);
});
