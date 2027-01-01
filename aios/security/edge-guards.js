"use strict";

const { FoundationError } = require("../foundation/errors");

function buildSessionCookie({ name = "nia_session", value, maxAgeSec, isProd = true, sameSite = "Strict" }) {
  const parts = [`${name}=${value}`, "Path=/", "HttpOnly", `SameSite=${sameSite}`];
  if (isProd) parts.push("Secure");
  if (Number.isInteger(maxAgeSec) && maxAgeSec >= 0) parts.push(`Max-Age=${maxAgeSec}`);
  return parts.join("; ");
}

function getSecurityHeaders() {
  return Object.freeze({
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "Cross-Origin-Opener-Policy": "same-origin",
    "Strict-Transport-Security": "max-age=31536000; includeSubDomains"
  });
}

function isOriginAllowed(origin, allowlist = []) {
  if (!origin) return false;
  return allowlist.includes(origin);
}

function enforceBodySize(byteLength, maxBytes = 1024 * 1024) {
  if (!Number.isFinite(byteLength) || byteLength > maxBytes) {
    throw new FoundationError("VALIDATION_ERROR", `Request body exceeds limit of ${maxBytes} bytes`);
  }
  return true;
}

module.exports = {
  buildSessionCookie,
  getSecurityHeaders,
  isOriginAllowed,
  enforceBodySize
};
