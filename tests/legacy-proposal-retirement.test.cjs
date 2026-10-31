"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const engine = path.resolve("proposals/proposal-engine.js");
const router = path.resolve("proposals/proposal-api.js");
const express = require.resolve("express");

test("legacy proposal creation is retired and history is preserved", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nia-legacy-retired-"));
  try {
    const result = spawnSync(process.execPath, ["-e", `
      const assert = require("node:assert/strict");
      const fs = require("node:fs");
      const { once } = require("node:events");
      const engine = require(process.argv[1]);
      const express = require(process.argv[3]);
      const file = "data/proposals.json";

      function blocked() {
        assert.throws(
          () => engine.createProposal({ company: "Synthetic Business" }),
          e => e.message === "LEGACY_PROPOSAL_CREATION_RETIRED" &&
               e.status === 410
        );
      }

      async function main() {
        blocked();
        assert.deepEqual(engine.list(), []);
        assert.equal(fs.existsSync("data"), false);

        const app = express();
        app.use(express.json());
        app.use("/api/proposals", require(process.argv[2]));
        const server = app.listen(0, "127.0.0.1");
        try {
          await once(server, "listening");
          const base = "http://127.0.0.1:" + server.address().port;

          const response = await fetch(base + "/api/proposals/create", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ company: "Synthetic Business" }),
            signal: AbortSignal.timeout(5000)
          });
          assert.equal(response.status, 410);
          assert.equal(
            (await response.json()).error,
            "LEGACY_PROPOSAL_CREATION_RETIRED"
          );
          assert.equal(fs.existsSync("data"), false);

          fs.mkdirSync("data");
          const history = [{ id: "SYNTHETIC-OLD", status: "draft", value: 75 }];
          fs.writeFileSync(file, JSON.stringify(history));
          const before = fs.readFileSync(file);

          blocked();
          assert.deepEqual(engine.list(), history);
          const listed = await fetch(base + "/api/proposals", {
            signal: AbortSignal.timeout(5000)
          });
          assert.equal(listed.status, 200);
          assert.deepEqual(await listed.json(), history);
          assert.deepEqual(fs.readFileSync(file), before);

          for (const invalid of ["{INVALID", "{}"]) {
            fs.writeFileSync(file, invalid);
            const original = fs.readFileSync(file);
            blocked();
            assert.throws(() => engine.list());
            assert.deepEqual(fs.readFileSync(file), original);
          }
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
    `, engine, router, express], {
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
