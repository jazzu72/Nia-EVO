
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const startup = fs.readFileSync(path.resolve("start.js"));

function fixture(t, loader) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nia-startup-"));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    fs.mkdirSync(path.join(dir, "tools"));
    fs.writeFileSync(path.join(dir, "start.js"), startup);
    fs.writeFileSync(path.join(dir, "tools/load-secrets.js"), loader);
    fs.writeFileSync(
        path.join(dir, "tools/funding-readiness.js"),
        'exports.inspectFundingReadiness = () => ({ready:false, checks:[{name:"queue",ok:false,code:"ENOENT"}]});'
    );
    fs.writeFileSync(
        path.join(dir, "server-watson.js"),
        'require("node:fs").writeFileSync(require("node:path").join(__dirname,"server-started"),"yes");'
    );

    return {
        dir,
        run(args, includeOwner = true) {
            const env = { ...process.env };
            delete env.NIA_FUNDING_KEY_ENV_FILE;
            delete env.NIA_MASTER_PASSWORD;
            delete env.SECRETS_PATH;
            delete env.NIA_OWNER_AUTH_TOKEN;
            delete env.NIA_MASTER_KEY;

            if (includeOwner) env.NIA_OWNER_AUTH_TOKEN = "synthetic-owner-token";
            env.NIA_MASTER_KEY = "synthetic-test-key-not-for-real-use-123456";

            return spawnSync(process.execPath, [
                path.join(dir, "start.js"), ...args
            ], {
                cwd: dir,
                env,
                encoding: "utf8",
                timeout: 10000
            });
        },
        serverStarted() {
            return fs.existsSync(path.join(dir, "server-started"));
        }
    };
}

test("readiness mode preserves the queue blocker without starting server", t => {
    const f = fixture(t, "exports.loadSecrets = async () => {};");
    const result = f.run(["--funding-readiness"]);
    assert.equal(result.status, 1, result.stderr);
    const output = JSON.parse(result.stdout);
    assert.equal(output.serverStarted, false);
    assert.equal(output.report.checks[0].code, "ENOENT");
    assert.equal(f.serverStarted(), false);
});

test("secret-loader failure blocks startup without leaking its error", t => {
    const f = fixture(t,
        'exports.loadSecrets = async () => { throw Error("SYNTHETIC_PRIVATE_DETAIL"); };'
    );
    const result = f.run([]);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /STARTUP_BLOCKED/);
    assert.doesNotMatch(result.stderr, /SYNTHETIC_PRIVATE_DETAIL/);
    assert.equal(f.serverStarted(), false);
});

test("missing owner token blocks startup", t => {
    const f = fixture(t, "exports.loadSecrets = async () => {};");
    const result = f.run([], false);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /STARTUP_BLOCKED/);
    assert.equal(f.serverStarted(), false);
});
