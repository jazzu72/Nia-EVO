"use strict";

const ERROR_CODES = Object.freeze({
  VALIDATION_ERROR: 400,
  UNAUTHORIZED: 401,
  READ_ONLY_MODE: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  RATE_LIMITED: 429,
  DEPENDENCY_UNAVAILABLE: 503,
  INTERNAL_ERROR: 500
});

class FoundationError extends Error {
  constructor(code, message, details = undefined) {
    super(message);
    this.name = "FoundationError";
    this.code = ERROR_CODES[code] ? code : "INTERNAL_ERROR";
    this.statusCode = ERROR_CODES[this.code];
    this.details = details;
  }
}

function formatErrorEnvelope(err, requestId = "req-unknown") {
  const code = err && ERROR_CODES[err.code] ? err.code : "INTERNAL_ERROR";
  const statusCode = err && Number.isInteger(err.statusCode) ? err.statusCode : ERROR_CODES[code];
  const message =
    statusCode >= 500 && process.env.NODE_ENV === "production"
      ? "Internal server error"
      : (err && err.message) || "Unexpected error";

  return {
    statusCode,
    body: {
      ok: false,
      error: {
        code,
        message,
        requestId
      }
    }
  };
}

module.exports = { ERROR_CODES, FoundationError, formatErrorEnvelope };
