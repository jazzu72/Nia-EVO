"use strict";

function parseBool(value, fallback = false) {
  if (value === undefined || value === null || value === "") return fallback;
  return String(value).toLowerCase() === "true" || String(value) === "1";
}

function parseIntBounded(value, fallback, min, max) {
  const num = Number.parseInt(String(value ?? ""), 10);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, num));
}

function loadFoundationConfig(env = process.env) {
  const nodeEnv = env.NODE_ENV || "development";
  const isProd = nodeEnv === "production";
  const readOnly = parseBool(env.APP_READ_ONLY, isProd);
  const ownerAuthMode = env.OWNER_AUTH_MODE || (isProd ? "strict" : "local");

  const config = {
    nodeEnv,
    isProd,
    port: parseIntBounded(env.PORT, 3000, 1, 65535),
    readOnly,
    ownerAuthMode,
    logLevel: env.LOG_LEVEL || (isProd ? "info" : "debug"),
    shutdownGraceMs: parseIntBounded(env.SHUTDOWN_GRACE_MS, 10000, 500, 120000),
    databaseUrl: env.DATABASE_URL || "",
    ai: {
      defaultProvider: env.AI_PROVIDER_DEFAULT || "primary",
      fallbackProvider: env.AI_PROVIDER_FALLBACK || "local-stub",
      timeoutMs: parseIntBounded(env.AI_TIMEOUT_MS, 15000, 100, 120000)
    }
  };

  if (isProd && !["strict", "token"].includes(config.ownerAuthMode)) {
    throw new Error(`Invalid OWNER_AUTH_MODE in production: ${config.ownerAuthMode}`);
  }

  return Object.freeze(config);
}

module.exports = { loadFoundationConfig };
