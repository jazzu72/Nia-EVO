"use strict";

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const SEND_URL = "https://gmail.googleapis.com/gmail/v1/users/me/messages/send";

function requiredEnv(name) {
  const value = process.env[name];
  if (typeof value !== "string" || !value.trim()) {
    const error = new Error("GMAIL_OAUTH_NOT_CONFIGURED");
    error.code = "GMAIL_OAUTH_NOT_CONFIGURED";
    throw error;
  }
  return value.trim();
}

async function getAccessToken() {
  const clientId = requiredEnv("GMAIL_OAUTH_CLIENT_ID");
  const clientSecret = requiredEnv("GMAIL_OAUTH_CLIENT_SECRET");
  const refreshToken = requiredEnv("GMAIL_OAUTH_REFRESH_TOKEN");

  const body = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    refresh_token: refreshToken,
    grant_type: "refresh_token"
  });

  let response;

  try {
    response = await fetch(TOKEN_URL, {
      method: "POST",
      redirect: "error",
      headers: {
        "content-type": "application/x-www-form-urlencoded"
      },
      body,
      signal: AbortSignal.timeout(10000)
    });
  } catch (_) {
    const error = new Error("GMAIL_TOKEN_SERVICE_UNAVAILABLE");
    error.code = "GMAIL_TOKEN_SERVICE_UNAVAILABLE";
    throw error;
  }

  if (!response.ok) {
    const error = new Error("GMAIL_TOKEN_REFRESH_REJECTED");
    error.code = "GMAIL_TOKEN_REFRESH_REJECTED";
    error.status = response.status;
    throw error;
  }

  let result;
  try {
    result = await response.json();
  } catch (_) {
    const error = new Error("GMAIL_TOKEN_RESPONSE_INVALID");
    error.code = "GMAIL_TOKEN_RESPONSE_INVALID";
    throw error;
  }

  if (!result || typeof result.access_token !== "string" ||
      !result.access_token.trim()) {
    const error = new Error("GMAIL_ACCESS_TOKEN_MISSING");
    error.code = "GMAIL_ACCESS_TOKEN_MISSING";
    throw error;
  }

  return result.access_token;
}

function rejectHeaderInjection(value, field) {
  if (typeof value !== "string" || /[\r\n]/.test(value)) {
    const error = new Error("GMAIL_INVALID_" + field.toUpperCase());
    error.code = "GMAIL_INVALID_HEADER";
    throw error;
  }
}

function encodeHeader(value) {
  return "=?UTF-8?B?" +
    Buffer.from(value, "utf8").toString("base64") +
    "?=";
}

function buildRawMessage(payload) {
  if (!payload || typeof payload !== "object") {
    throw new Error("GMAIL_INVALID_PAYLOAD");
  }

  const from = payload.from;
  const to = payload.to;
  const subject = payload.subject;
  const text = payload.text;

  if (!from || typeof from !== "object") {
    throw new Error("GMAIL_INVALID_SENDER");
  }

  const fromName = from.name;
  const fromEmail = from.email;

  rejectHeaderInjection(fromName, "sender_name");
  rejectHeaderInjection(fromEmail, "sender_email");
  rejectHeaderInjection(to, "recipient");
  rejectHeaderInjection(subject, "subject");

  const emailPattern = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

  if (!emailPattern.test(fromEmail) || !emailPattern.test(to)) {
    throw new Error("GMAIL_INVALID_EMAIL_ADDRESS");
  }

  if (typeof subject !== "string" || !subject.trim() ||
      subject.length > 200) {
    throw new Error("GMAIL_INVALID_SUBJECT");
  }

  if (typeof text !== "string" || text.length > 50000) {
    throw new Error("GMAIL_INVALID_MESSAGE_BODY");
  }

  const safeName = fromName.trim();
  const safeSubject = subject.trim();

  const encodedBody = Buffer.from(text, "utf8")
    .toString("base64")
    .replace(/.{1,76}/g, "$&\r\n")
    .trim();

  const mime = [
    `From: ${encodeHeader(safeName)} <${fromEmail}>`,
    `To: ${to}`,
    `Subject: ${encodeHeader(safeSubject)}`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    encodedBody
  ].join("\r\n");

  return Buffer.from(mime, "utf8").toString("base64url");
}

async function sendMessage({ accessToken, payload }) {
  if (typeof accessToken !== "string" || !accessToken.trim()) {
    throw new Error("GMAIL_ACCESS_TOKEN_REQUIRED");
  }

  const raw = buildRawMessage(payload);

  let response;

  try {
    response = await fetch(SEND_URL, {
      method: "POST",
      redirect: "error",
      headers: {
        authorization: `Bearer ${accessToken}`,
        "content-type": "application/json"
      },
      body: JSON.stringify({ raw }),
      signal: AbortSignal.timeout(15000)
    });
  } catch (_) {
    const error = new Error("GMAIL_SEND_OUTCOME_UNKNOWN");
    error.code = "GMAIL_SEND_OUTCOME_UNKNOWN";
    throw error;
  }

  if (!response.ok) {
    const error = new Error("GMAIL_PROVIDER_REJECTED");
    error.code = "GMAIL_PROVIDER_REJECTED";
    error.status = response.status;
    throw error;
  }

  let result;

  try {
    result = await response.json();
  } catch (_) {
    const error = new Error("GMAIL_PROVIDER_RESPONSE_INVALID");
    error.code = "GMAIL_PROVIDER_RESPONSE_INVALID";
    throw error;
  }

  if (!result || typeof result.id !== "string" || !result.id) {
    const error = new Error("GMAIL_PROVIDER_ID_MISSING");
    error.code = "GMAIL_PROVIDER_ID_MISSING";
    throw error;
  }

  return {
    ok: true,
    provider: "gmail",
    provider_id: result.id,
    thread_id: typeof result.threadId === "string"
      ? result.threadId
      : null
  };
}

module.exports = {
  getAccessToken,
  buildRawMessage,
  sendMessage
};
