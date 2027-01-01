"use strict";

const { FoundationError } = require("../foundation/errors");

function createProviderAdapter({ providers = {}, defaultProvider, fallbackProvider, timeoutMs = 15000 } = {}) {
  function resolveOrder(requested) {
    const order = [];
    for (const name of [requested, defaultProvider, fallbackProvider]) {
      if (name && providers[name] && !order.includes(name)) {
        order.push(name);
      }
    }
    return order;
  }

  async function generate({ provider, taskType, prompt, schemaVersion = "v1", timeout = timeoutMs } = {}) {
    if (!taskType || typeof prompt !== "string" || prompt.trim().length === 0) {
      throw new FoundationError("VALIDATION_ERROR", "taskType and non-empty prompt are required");
    }

    const order = resolveOrder(provider);
    if (order.length === 0) {
      throw new FoundationError("DEPENDENCY_UNAVAILABLE", "No AI providers configured");
    }

    const errors = [];
    for (const name of order) {
      const impl = providers[name];
      try {
        const result = await Promise.race([
          impl.generate({ taskType, prompt, schemaVersion }),
          new Promise((_, reject) =>
            setTimeout(() => reject(new Error(`Provider ${name} timed out after ${timeout}ms`)), timeout)
          )
        ]);
        return {
          ok: true,
          provider: name,
          schemaVersion,
          output: result
        };
      } catch (err) {
        errors.push({ provider: name, message: err.message });
      }
    }

    throw new FoundationError("DEPENDENCY_UNAVAILABLE", "All AI providers failed", { errors });
  }

  return { generate };
}

module.exports = { createProviderAdapter };
