"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const routerSource = fs.readFileSync(
  path.resolve(__dirname, "../nia-dashboard/routes/dashboard.js"),
  "utf8"
);

function fixture(submissions, tickets) {
  const root = path.resolve("/synthetic-dashboard-save-test");
  const submissionsFile = path.join(root, "grants-engine/submission-db.json");
  const ticketsFile = path.join(root, "nia-dashboard/data/tickets.json");
  const files = new Map([
    [submissionsFile, JSON.stringify(submissions)],
    [ticketsFile, JSON.stringify({ tickets })]
  ]);
  const before = new Map(files);
  const handlers = new Map();
  let writes = 0;

  const router = {
    use() {},
    get() {},
    post(route, handler) { handlers.set(route, handler); }
  };
  const module = { exports: {} };

  vm.runInNewContext(routerSource, {
    module,
    exports: module.exports,
    __dirname: path.join(root, "nia-dashboard/routes"),
    require(name) {
      if (name === "path") return path;
      if (name === "express") return {
        Router: () => router,
        json: () => () => {},
        static: () => () => {}
      };
      if (name === "fs") return {
        existsSync: file => files.has(file),
        readFileSync(file) {
          assert.ok(files.has(file), "Unexpected read: " + file);
          return files.get(file);
        },
        mkdirSync(dir) {
          assert.ok(
            [path.dirname(submissionsFile), path.dirname(ticketsFile)].includes(dir),
            "Unexpected directory: " + dir
          );
        },
        writeFileSync(file) {
          assert.ok(files.has(file), "Unexpected write: " + file);
          writes++;
          throw Object.assign(new Error("Injected write failure"), { code: "EACCES" });
        }
      };
      throw new Error("UNEXPECTED_DEPENDENCY: " + name);
    }
  }, { filename: "dashboard.js", timeout: 1000 });

  return {
    invoke(route, id, body = {}) {
      assert.ok(handlers.has(route), "Missing route: " + route);
      const res = {
        statusCode: 200,
        body: undefined,
        status(code) { this.statusCode = code; return this; },
        json(value) { this.body = value; return this; }
      };
      handlers.get(route)({ params: { id }, body }, res);
      return res;
    },
    assertUnchanged() {
      assert.equal(writes, 1);
      assert.deepEqual([...files], [...before]);
    }
  };
}

const scenarios = [
  {
    name: "grant approval",
    route: "/api/tickets/:id/approve",
    status: "READY_FOR_SUBMISSION"
  },
  {
    name: "grant confirmation",
    route: "/api/tickets/:id/confirm",
    status: "PORTAL_SUBMISSION_REQUIRED",
    body: { confirmationId: "SYNTHETIC-CONFIRMATION" }
  },
  {
    name: "grant decline",
    route: "/api/tickets/:id/decline",
    status: "READY_FOR_SUBMISSION"
  }
];

for (const scenario of scenarios) {
  test(scenario.name + " reports failed persistence without success data", () => {
    const f = fixture([{
      id: "SYNTHETIC",
      grant: "Synthetic grant",
      status: scenario.status,
      timeline: []
    }], []);
    const res = f.invoke(scenario.route, "grant-SYNTHETIC", scenario.body);
    f.assertUnchanged();
    assert.equal(res.statusCode, 500);
    assert.equal(res.body.error, "SUBMISSION_SAVE_FAILED");
    assert.equal(res.body.ticket, undefined);
  });
}

test("ordinary decline reports failed persistence without success data", () => {
  const f = fixture([], [{
    id: "SYNTHETIC",
    stage: "approval_required",
    history: []
  }]);
  const res = f.invoke("/api/tickets/:id/decline", "SYNTHETIC");
  f.assertUnchanged();
  assert.equal(res.statusCode, 500);
  assert.equal(res.body.error, "TICKET_SAVE_FAILED");
  assert.equal(res.body.ticket, undefined);
});
