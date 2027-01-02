"use strict";

const crypto = require("crypto");
const express = require("express");

const DEFAULT_TOLERANCE_SECONDS = 300;

function parseStripeSignatureHeader(header) {
  if (typeof header !== "string" || !header.trim()) return null;
  let timestamp = null;
  const v1Signatures = [];

  for (const part of header.split(",")) {
    const [rawKey, ...rest] = part.trim().split("=");
    const val = rest.join("=");
    if (rawKey === "t") {
      const parsed = Number(val);
      if (Number.isFinite(parsed)) timestamp = parsed;
    } else if (rawKey === "v1" && val) {
      v1Signatures.push(val);
    }
  }

  if (!timestamp || v1Signatures.length === 0) return null;
  return { timestamp, v1Signatures };
}

function verifyStripeSignature({ rawBody, signatureHeader, webhookSecret, nowSec, toleranceSec }) {
  if (!webhookSecret) {
    return { ok: false, code: "WEBHOOK_SECRET_MISSING", message: "Stripe webhook secret not configured" };
  }
  const parsed = parseStripeSignatureHeader(signatureHeader);
  if (!parsed) {
    return { ok: false, code: "INVALID_SIGNATURE_HEADER", message: "Missing or malformed Stripe-Signature header" };
  }

  const age = Math.abs(nowSec - parsed.timestamp);
  if (age > toleranceSec) {
    return { ok: false, code: "TIMESTAMP_OUT_OF_TOLERANCE", message: "Webhook timestamp outside replay window" };
  }

  const bodyBuf = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(String(rawBody || ""), "utf8");
  const signedPayload = Buffer.concat([
    Buffer.from(`${parsed.timestamp}.`, "utf8"),
    bodyBuf
  ]);
  const expectedHex = crypto
    .createHmac("sha256", webhookSecret)
    .update(signedPayload)
    .digest("hex");
  const expectedBuf = Buffer.from(expectedHex, "hex");

  const matched = parsed.v1Signatures.some((sigHex) => {
    if (!/^[0-9a-f]+$/i.test(sigHex) || sigHex.length !== expectedHex.length) return false;
    const candidateBuf = Buffer.from(sigHex, "hex");
    return crypto.timingSafeEqual(expectedBuf, candidateBuf);
  });

  if (!matched) {
    return { ok: false, code: "INVALID_SIGNATURE", message: "Webhook HMAC verification failed" };
  }

  return { ok: true, timestamp: parsed.timestamp };
}

/**
 * Mounts POST /api/v1/scout/webhooks/stripe (or under /api/v1/webhooks/stripe)
 * using express.raw() BEFORE express.json() so HMAC verifies exact bytes.
 */
function createScoutWebhookRouter({
  tenantStore,
  webhookSecret = process.env.STRIPE_SCOUT_WEBHOOK_SECRET,
  toleranceSeconds = DEFAULT_TOLERANCE_SECONDS,
  nowProvider = () => Math.floor(Date.now() / 1000)
}) {
  if (!tenantStore || typeof tenantStore.applyStripeEvent !== "function") {
    throw new TypeError("tenantStore.applyStripeEvent is required");
  }

  const router = express.Router();

  router.post(
    "/stripe",
    express.raw({ type: "application/json", limit: "256kb" }),
    async (req, res) => {
      const sigHeader = req.headers["stripe-signature"];
      const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.from("", "utf8");
      const verification = verifyStripeSignature({
        rawBody,
        signatureHeader: sigHeader,
        webhookSecret,
        nowSec: nowProvider(),
        toleranceSec: toleranceSeconds
      });

      if (!verification.ok) {
        const status = verification.code === "WEBHOOK_SECRET_MISSING" ? 503 : 400;
        return res.status(status).json({
          error: verification.code,
          message: verification.message
        });
      }

      let event;
      try {
        event = JSON.parse(rawBody.toString("utf8"));
      } catch {
        return res.status(400).json({ error: "INVALID_JSON", message: "Malformed webhook payload" });
      }

      try {
        const result = await tenantStore.applyStripeEvent(event, rawBody.toString("utf8"));
        return res.status(200).json({ received: true, ...result });
      } catch (err) {
        if (err && err.code === "PRIVATE_OWNER_BOUNDARY") {
          return res.status(403).json({ error: err.code, message: err.message });
        }
        return res.status(500).json({ error: "WEBHOOK_APPLY_FAILED", message: "Unable to process webhook event" });
      }
    }
  );

  return router;
}

module.exports = {
  DEFAULT_TOLERANCE_SECONDS,
  parseStripeSignatureHeader,
  verifyStripeSignature,
  createScoutWebhookRouter
};
