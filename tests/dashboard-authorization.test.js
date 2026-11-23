"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const { createRequire } = require("node:module");

function fixture(t, failWrites = false) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "nia-dashboard-test-"));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

  const source = path.resolve(__dirname, "../nia-dashboard/routes/dashboard.js");
  const resolveRequire = createRequire(source);
  const ticketFile = path.join(tmp, "nia-dashboard/data/tickets.json");
  const pipelineFile = path.join(tmp, "nia-dashboard/data/pipeline.json");
  fs.mkdirSync(path.dirname(ticketFile), { recursive: true });

  const seed = {
    id: "AUTHZ-TEST",
    stage: "approval_required",
    value: 99,
    countsAsRevenue: true,
    createdAt: new Date().toISOString(),
    executedAt: "2000-01-01T00:00:00.000Z"
  };
  fs.writeFileSync(ticketFile, JSON.stringify({ tickets: [seed] }));
  fs.writeFileSync(pipelineFile, JSON.stringify({ tickets: [] }));
  const pipelineBefore = fs.readFileSync(pipelineFile);

  let writes = 0;
  const fakeFS = {
    ...fs,
    writeFileSync(file, ...args) {
      if (path.resolve(file) !== ticketFile) {
        throw new Error("Unexpected write target: " + file);
      }
      writes++;
      if (failWrites) {
        const error = new Error("Injected write failure");
        error.code = "EACCES";
        throw error;
      }
      return fs.writeFileSync(file, ...args);
    }
  };

  const handlers = new Map();
  const router = {
    use() {},
    get() {},
    post(route, handler) { handlers.set(route, handler); }
  };
  const moduleObject = { exports: {} };
  vm.runInNewContext(fs.readFileSync(source, "utf8"), {
    module: moduleObject,
    exports: moduleObject.exports,
    __dirname: path.join(tmp, "nia-dashboard/routes"),
    require(name) {
      if (name === "fs") return fakeFS;
      if (name === "express") {
        return {
          Router: () => router,
          json: () => () => {},
          static: () => () => {}
        };
      }
      return resolveRequire(name);
    }
  }, { filename: source });

  return {
    ticketFile,
    writes: () => writes,
    assertPipelineUnchanged() {
      assert.deepEqual(fs.readFileSync(pipelineFile), pipelineBefore);
    },
    approve(id = seed.id) {
      let status = 200;
      let body;
      const res = {
        status(value) { status = value; return this; },
        json(value) { body = value; return this; }
      };
      handlers.get("/api/tickets/:id/approve")({ params: { id } }, res);
      return { status, body };
    }
  };
}

test("ordinary approval persists authorization, not execution", t => {
  const f = fixture(t);
  const result = f.approve();
  assert.equal(result.status, 200);
  const ticket = result.body.ticket;
  assert.equal(ticket.stage, "authorized");
  assert.ok(Number.isFinite(Date.parse(ticket.authorizedAt)));
  assert.equal(ticket.updatedAt, ticket.authorizedAt);
  assert.equal(ticket.executedAt, undefined);
  assert.equal(ticket.history.length, 1);
  assert.equal(ticket.history[0].event, "OWNER_AUTHORIZED");
  assert.equal(ticket.history[0].date, ticket.authorizedAt);

  const stored = JSON.parse(fs.readFileSync(f.ticketFile, "utf8")).tickets[0];
  assert.equal(JSON.stringify(stored), JSON.stringify(ticket));
  assert.equal(f.writes(), 1);
  f.assertPipelineUnchanged();
});

test("repeated approval returns conflict without another write", t => {
  const f = fixture(t);
  assert.equal(f.approve().status, 200);
  const before = fs.readFileSync(f.ticketFile);
  assert.equal(f.approve().status, 409);
  assert.equal(f.writes(), 1);
  assert.deepEqual(fs.readFileSync(f.ticketFile), before);
  f.assertPipelineUnchanged();
});

test("unknown ordinary ticket returns 404 without writing", t => {
  const f = fixture(t);
  const before = fs.readFileSync(f.ticketFile);
  assert.equal(f.approve("UNKNOWN").status, 404);
  assert.equal(f.writes(), 0);
  assert.deepEqual(fs.readFileSync(f.ticketFile), before);
});

test("failed approval save returns an error without success data", t => {
  const f = fixture(t, true);
  const before = fs.readFileSync(f.ticketFile);
  const result = f.approve();
  assert.equal(f.writes(), 1);
  assert.equal(result.status, 500);
  assert.equal(result.body.error, "TICKET_SAVE_FAILED");
  assert.equal(result.body.ticket, undefined);
  assert.deepEqual(fs.readFileSync(f.ticketFile), before);
  f.assertPipelineUnchanged();
});
