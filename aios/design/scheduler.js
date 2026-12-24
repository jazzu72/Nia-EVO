/*
 * NIA EXECUTIVE SCHEDULER
 *
 * Coordinates internal intelligence and owner-review preparation.
 * No external communications, inbox operations, submissions,
 * financial transactions, or autonomous execution.
 */

const cron = require("node-cron");
const autoDrafter = require("./auto-drafter");
const weeklyBrief = require("./weekly-brief");

const jobs = [];
const state = {
  started: false,
  startedAt: null,
  jobs: {
    opportunityDrafting: {
      schedule: "0 6 * * *",
      description: "Daily opportunity discovery and internal drafts",
      running: false,
      lastStarted: null,
      lastCompleted: null,
      lastResult: null,
      lastError: null
    },
    weeklyBrief: {
      schedule: "0 8 * * 1",
      description: "Weekly internal executive brief",
      running: false,
      lastStarted: null,
      lastCompleted: null,
      lastResult: null,
      lastError: null
    }
  }
};

async function executeJob(name, operation) {
  const job = state.jobs[name];

  if (!job || job.running) {
    return { ok: false, reason: "JOB_ALREADY_RUNNING_OR_UNKNOWN" };
  }

  job.running = true;
  job.lastStarted = new Date().toISOString();
  job.lastError = null;

  console.log("[NIA scheduler] starting:", name);

  try {
    const result = await operation();
    job.lastResult = result;
    job.lastCompleted = new Date().toISOString();

    console.log("[NIA scheduler] completed:", name);
    return { ok: true, result };
  } catch (error) {
    job.lastError = error.message;
    job.lastCompleted = new Date().toISOString();

    console.error("[NIA scheduler] failed:", name, error.message);
    return { ok: false, error: error.message };
  } finally {
    job.running = false;
  }
}

function start() {
  if (state.started) {
    return getStatus();
  }

  const definitions = [
    {
      name: "opportunityDrafting",
      operation: () => autoDrafter.runAutoDraft({
        daily_cap: 5,
        min_confidence: 0.6
      })
    },
    {
      name: "weeklyBrief",
      operation: () => weeklyBrief.generateBrief()
    }
  ];

  try {
    for (const definition of definitions) {
      const config = state.jobs[definition.name];

      if (!cron.validate(config.schedule)) {
        throw new Error("Invalid schedule for " + definition.name);
      }

      const task = cron.schedule(config.schedule, () => {
        executeJob(definition.name, definition.operation);
      });

      jobs.push(task);
    }

    state.started = true;
    state.startedAt = new Date().toISOString();

    console.log(
      "[NIA scheduler] started — internal drafting daily, executive brief weekly"
    );

    return getStatus();
  } catch (error) {
    for (const task of jobs.splice(0)) {
      try { task.stop(); } catch (_) {}
    }

    state.started = false;
    throw error;
  }
}

function stop() {
  for (const task of jobs.splice(0)) {
    try { task.stop(); } catch (_) {}
  }

  state.started = false;
  return getStatus();
}

function getStatus() {
  return JSON.parse(JSON.stringify(state));
}

module.exports = { start, stop, getStatus };
