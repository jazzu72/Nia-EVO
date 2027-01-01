"use strict";

function createShutdownCoordinator({ graceMs = 10000, logger = console } = {}) {
  const hooks = [];
  let shuttingDown = false;
  let activePromise = null;

  function register(name, fn) {
    hooks.push({ name, fn });
  }

  async function shutdown(signal = "SIGTERM") {
    if (activePromise) return activePromise;
    shuttingDown = true;

    activePromise = (async () => {
      if (typeof logger.info === "function") {
        logger.info("shutdown.started", { signal, hooks: hooks.length });
      }

      const timeout = new Promise((_, reject) =>
        setTimeout(() => reject(new Error(`Shutdown timed out after ${graceMs}ms`)), graceMs)
      );

      const runner = (async () => {
        for (const hook of [...hooks].reverse()) {
          await hook.fn();
        }
      })();

      await Promise.race([runner, timeout]);
    })();

    return activePromise;
  }

  function isShuttingDown() {
    return shuttingDown;
  }

  return { register, shutdown, isShuttingDown };
}

module.exports = { createShutdownCoordinator };
