"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function loadRouter(relative) {
  const routes = [];
  const calls = [];
  const router = {};
  for (const method of ["get", "post"]) {
    router[method] = (paths, ...handlers) => {
      for (const route of [].concat(paths)) {
        routes.push({ method, path: route, handlers });
      }
    };
  }
  const dependency = new Proxy({}, {
    get(target, name) {
      return () => {
        calls.push(String(name));
        throw Error("UNEXPECTED_BUSINESS_CALL");
      };
    }
  });
  const module = { exports: {} };
  vm.runInNewContext(
    fs.readFileSync(path.join(__dirname, "..", relative), "utf8"),
    {
      module,
      exports: module.exports,
      require(name) {
        if (name === "express") return { Router: () => router };
        if (name === "../owner-auth-middleware") {
          return {
            requireOwnerAuth(req, res, next) {
              calls.push("ownerAuth");
              if (!req.authorized) {
                return res.status(401).json({ ok: false });
              }
              next();
            }
          };
        }
        return dependency;
      }
    },
    { filename: relative }
  );
  return { routes, calls };
}

function invoke(route, authorized = true) {
  const res = {
    statusCode: 200,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; }
  };
  let index = 0;
  const next = () => {
    const handler = route.handlers[index++];
    if (!handler) throw Error("GUARD_FELL_THROUGH");
    return handler({ authorized, params: { id: "SYNTHETIC" }, body: {} }, res, next);
  };
  next();
  return res;
}

test("legacy signing route blocks without calling application functions", () => {
  const loaded = loadRouter("aios/routes/application-api.js");
  const route = loaded.routes.find(r => r.method === "post" && r.path === "/sign/:id");
  assert.ok(route);
  const res = invoke(route);
  assert.equal(res.statusCode, 409);
  assert.equal(res.body.error, "LEGACY_SIGNING_DISABLED");
  assert.equal(res.body.signingAllowed, false);
  assert.equal(res.body.submissionAllowed, false);
  assert.deepEqual(loaded.calls, []);
});

for (const endpoint of ["/prepare", "/generate", "/submit"]) {
  test("first bulk handler blocks authenticated " + endpoint, () => {
    const loaded = loadRouter("grants-engine/grant-api.js");
    const route = loaded.routes.find(r => r.method === "post" && r.path === endpoint);
    assert.ok(route);
    const res = invoke(route);
    assert.equal(res.statusCode, 409);
    assert.equal(res.body.error, "LEGACY_GRANT_BULK_ACTION_BLOCKED");
    assert.equal(res.body.execution_performed, false);
    assert.equal(res.body.external_submission_performed, false);
    assert.equal(res.body.business_records_modified, false);
    assert.deepEqual(loaded.calls, ["ownerAuth"]);
  });

  test("bulk guard delegates unauthorized " + endpoint + " to owner authentication", () => {
    const loaded = loadRouter("grants-engine/grant-api.js");
    const route = loaded.routes.find(r => r.method === "post" && r.path === endpoint);
    assert.ok(route);
    const res = invoke(route, false);
    assert.equal(res.statusCode, 401);
    assert.deepEqual(loaded.calls, ["ownerAuth"]);
  });
}
