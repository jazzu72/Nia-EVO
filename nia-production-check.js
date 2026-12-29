"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { execFile } = require("node:child_process");

const HEALTH_URL =
  process.env.NIA_HEALTH_URL || "http://127.0.0.1:3000/health";

function probeHealth() {
  return (async () => {
    try {
      const response = await fetch(HEALTH_URL, {
        signal: AbortSignal.timeout(4000)
      });
      const body = await response.json();

      return {
        healthy: response.ok && body.status === "healthy",
        statusCode: response.status
      };
    } catch {
      return {
        healthy: false,
        statusCode: null,
        error: "Health endpoint unavailable or invalid"
      };
    }
  })();
}

function probePm2() {
  return new Promise(resolve => {
    execFile(
      "pm2",
      ["jlist"],
      { timeout: 3000, maxBuffer: 1024 * 1024 },
      (error, stdout) => {
        if (error) {
          return resolve({
            available: false,
            total: null,
            online: null,
            failedServices: [],
            error: "PM2 inventory unavailable"
          });
        }

        try {
          const services = JSON.parse(stdout);
          if (!Array.isArray(services)) throw new Error("Invalid inventory");

          resolve({
            available: true,
            total: services.length,
            online: services.filter(
              s => s.pm2_env?.status === "online"
            ).length,
            failedServices: services
              .filter(s => s.pm2_env?.status !== "online")
              .map(s => String(s.name || "unnamed").slice(0, 100))
          });
        } catch {
          resolve({
            available: false,
            total: null,
            online: null,
            failedServices: [],
            error: "PM2 inventory could not be parsed"
          });
        }
      }
    );
  });
}

async function buildReport({
  healthProbe = probeHealth,
  pm2Probe = probePm2,
  rootDir = __dirname,
  now = () => new Date()
} = {}) {
  const [runtime, pm2] = await Promise.all([
    healthProbe(),
    pm2Probe()
  ]);

  const files = {
    mission: fs.existsSync(path.join(rootDir, "nia-mission-dashboard-api.js")),
    audit: fs.existsSync(path.join(rootDir, "nia-audit-ledger.json")),
    pipeline: fs.existsSync(path.join(rootDir, "nia-deal-pipeline.json")),
    investors: fs.existsSync(path.join(rootDir, "nia-investor-packages.json"))
  };

  const missionIntegrated = false;
  const requiredFilesPresent =
    files.audit && files.pipeline && files.investors;

  const report = {
    system: "NIA-CAPITAL-OS",
    mode: "PRODUCTION_READINESS",
    runtime: {
      healthy: runtime.healthy === true,
      endpoint: HEALTH_URL,
      statusCode: runtime.statusCode ?? null,
      architecture: "single Node application launched through npm start"
    },
    servicesOnline: runtime.healthy === true ? 1 : 0,
    servicesOnlineBasis: "Nia HTTP health endpoint; single application instance",
    failedServices: runtime.healthy === true ? [] : ["nia-capital-os"],
    pm2Inventory: {
      available: pm2.available,
      total: pm2.total,
      servicesOnline: pm2.online,
      failedServices: pm2.failedServices,
      error: pm2.error || null
    },
    mission: {
      integrated: missionIntegrated,
      status: "NOT_INTEGRATED",
      explanation: "No owner-governed mission API is currently integrated"
    },
    files,
    requiredFilesPresent,
    overallReadiness:
      runtime.healthy === true &&
      requiredFilesPresent &&
      missionIntegrated
        ? "READY"
        : "REVIEW_REQUIRED",
    timestamp: now().toISOString()
  };

  return report;
}

async function main() {
  const report = await buildReport();
  const reportPath = path.join(__dirname, "nia-production-readiness.json");
  const temporaryPath = `${reportPath}.${process.pid}.tmp`;

  let fd;
  let temporaryFileCreated = false;

  try {
    fd = fs.openSync(temporaryPath, "wx", 0o600);
    temporaryFileCreated = true;
    fs.writeFileSync(fd, JSON.stringify(report, null, 2));
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = undefined;
    fs.renameSync(temporaryPath, reportPath);
    temporaryFileCreated = false;
  } catch (error) {
    if (fd !== undefined) {
      try { fs.closeSync(fd); } catch {}
    }
    if (temporaryFileCreated) {
      try { fs.unlinkSync(temporaryPath); } catch {}
    }
    throw error;
  }

  console.log("NIA PRODUCTION READINESS CHECK");
  console.log(JSON.stringify(report, null, 2));
}

if (require.main === module) {
  main().catch(() => {
    console.error("READINESS_CHECK_FAILED");
    process.exitCode = 1;
  });
}

module.exports = { buildReport };
