"use strict";

const REDACTED_KEYS = new Set([
  "authorization",
  "cookie",
  "token",
  "secret",
  "password",
  "apiKey",
  "api_key",
  "x-owner-token"
]);

const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 };

function sanitize(value, depth = 0) {
  if (value === null || value === undefined) return value;
  if (typeof value === "string") {
    return value.length > 2000 ? `${value.slice(0, 2000)}...[truncated]` : value;
  }
  if (typeof value !== "object") return value;
  if (depth >= 4) return "[max-depth]";
  if (Array.isArray(value)) return value.slice(0, 50).map((item) => sanitize(item, depth + 1));

  const out = {};
  for (const [key, val] of Object.entries(value)) {
    if (REDACTED_KEYS.has(key.toLowerCase())) {
      out[key] = "[REDACTED]";
    } else {
      out[key] = sanitize(val, depth + 1);
    }
  }
  return out;
}

function createLogger({ moduleName = "core", level = "info", sink = process.stdout } = {}) {
  const threshold = LEVELS[level] ?? LEVELS.info;

  function write(sev, message, meta = {}) {
    if ((LEVELS[sev] ?? LEVELS.info) < threshold) return;
    const record = {
      ts: new Date().toISOString(),
      level: sev,
      module: moduleName,
      msg: message,
      ...sanitize(meta)
    };
    sink.write(`${JSON.stringify(record)}\n`);
  }

  return {
    debug: (msg, meta) => write("debug", msg, meta),
    info: (msg, meta) => write("info", msg, meta),
    warn: (msg, meta) => write("warn", msg, meta),
    error: (msg, meta) => write("error", msg, meta),
    child: (childModule) => createLogger({ moduleName: `${moduleName}:${childModule}`, level, sink })
  };
}

module.exports = { createLogger, sanitize };
