"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const router = path.resolve("command-center/revenue-dashboard-api.js");
const revenue = path.resolve("revenue/revenue-engine.js");
const automation = path.resolve("revenue/automation-engine.js");
const express = require.resolve("express");

test("unimplemented task creation reports failure without dependency calls or files", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nia-task-unavailable-"));
  try {
    const result = spawnSync(process.execPath, ["-e", `
      const assert = require("node:assert/strict");
      const fs = require("node:fs");
      const { once } = require("node:events");
      let calls = 0;

      function forbidden() {
        calls++;
        throw new Error("UNEXPECTED_DEPENDENCY_CALL");
      }

      for (const file of [process.argv[2], process.argv[3]]) {
        require.cache[file] = {
          id: file,
          filename: file,
          loaded: true,
          exports: new Proxy({}, { get: () => forbidden })
        };
      }

      async function main() {
        const express = require(process.argv[4]);
        const app = express();
        app.use(express.json());
        app.use("/api/command", require(process.argv[1]));
        const server = app.listen(0, "127.0.0.1");

        try {
          await once(server, "listening");
          const url = "http://127.0.0.1:" + server.address().port +
            "/api/command/revenue/task";

          for (const body of [{}, { instruction: "Synthetic task" }]) {
            const response = await fetch(url, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(body),
              signal: AbortSignal.timeout(5000)
            });
            assert.equal(response.status, 501);
            assert.deepEqual(await response.json(), {
              success: false,
              error: "REVENUE_TASK_CREATION_NOT_IMPLEMENTED",
              persisted: false,
              queued: false,
              executionAuthorized: false,
              nextAction: "OWNER_REVIEW_REQUIRED_NO_TASK_CREATED"
            });
          }

          assert.equal(calls, 0);
          assert.deepEqual(fs.readdirSync("."), []);
        } finally {
          server.closeAllConnections();
          await new Promise((resolve, reject) =>
            server.close(e => e ? reject(e) : resolve())
          );
        }
      }

      main().catch(e => {
        console.error(e);
        process.exitCode = 1;
      });
    `, router, revenue, automation, express], {
      cwd: dir,
      env: {},
      encoding: "utf8",
      timeout: 15000
    });

    assert.equal(result.error, undefined);
    assert.equal(result.status, 0, result.stderr || result.stdout);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
