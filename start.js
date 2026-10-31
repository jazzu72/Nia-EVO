
"use strict";

const startupVersion = "NIA_CONFIGURED_STARTUP_V1";

async function main() {
    const args = process.argv.slice(2);
    if (args.length > 1 ||
        (args.length === 1 && args[0] !== "--funding-readiness")) {
        throw Error("UNSUPPORTED_STARTUP_ARGUMENT");
    }

    await require("./tools/load-secrets").loadSecrets();

    if (process.env.NIA_FUNDING_KEY_ENV_FILE) {
        const fs = require("node:fs");
        const dotenv = require("dotenv");
        const parsed = dotenv.parse(
            fs.readFileSync(process.env.NIA_FUNDING_KEY_ENV_FILE)
        );
        const key = parsed.NIA_MASTER_KEY;

        if (typeof key !== "string" || key.length < 32) {
            throw Error("FUNDING_KEY_SOURCE_INVALID");
        }

        process.env.NIA_MASTER_KEY = key;
    }

    if (typeof process.env.NIA_OWNER_AUTH_TOKEN !== "string" ||
        !process.env.NIA_OWNER_AUTH_TOKEN.trim()) {
        throw Error("OWNER_AUTH_NOT_CONFIGURED");
    }

    if (typeof process.env.NIA_MASTER_KEY !== "string" ||
        process.env.NIA_MASTER_KEY.length < 32) {
        throw Error("FUNDING_KEY_NOT_CONFIGURED");
    }

    if (args[0] === "--funding-readiness") {
        const report = require("./tools/funding-readiness")
            .inspectFundingReadiness();
        console.log(JSON.stringify({
            startupVersion,
            serverStarted: false,
            report
        }, null, 2));
        process.exitCode = report.ready ? 0 : 1;
        return;
    }

    require("./server-watson.js");
}

main().catch(() => {
    console.error("STARTUP_BLOCKED: configuration loading or validation failed; details withheld.");
    process.exitCode = 1;
});
