"use strict";

const express = require("express");
const { Pool } = require("pg");
const { createPgTenantStore } = require("./pg-tenant-store");
const { createScoutWebhookRouter } = require("../routes/scout-webhook-router");
const { createScoutRouter } = require("../routes/scout-router");

function createScoutMount(options = {}) {
  const databaseUrl = options.databaseUrl || process.env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error("DATABASE_URL_REQUIRED: PostgreSQL connection string is required for Nia Scout");
  }

  const webhookSecret = options.webhookSecret || process.env.STRIPE_SCOUT_WEBHOOK_SECRET;
  if (!webhookSecret) {
    throw new Error("STRIPE_SCOUT_WEBHOOK_SECRET_REQUIRED: raw-body HMAC secret is required");
  }

  const pool =
    options.pool ||
    new Pool({
      connectionString: databaseUrl,
      max: Number(process.env.SCOUT_PG_POOL_MAX || 10),
      idleTimeoutMillis: 30000
    });

  const tenantStore = createPgTenantStore({
    pool,
    defaultQuotaLimit: Number(process.env.SCOUT_DEFAULT_QUOTA_LIMIT || 100),
    defaultPriceId: process.env.STRIPE_SCOUT_PRICE_ID || "price_scout_99_test"
  });

  const liveBillingEnabled = Boolean(options.liveBillingEnabled);
  const webhookRouter = createScoutWebhookRouter({
    tenantStore,
    webhookSecret,
    liveBillingEnabled,
    onEventApplied: options.onEventApplied
  });

  const scoutRouter = createScoutRouter({
    tenantStore,
    resolveSession: options.resolveSession,
    getTenant: tenantStore.getTenant,
    consumeQuota: tenantStore.consumeQuota,
    scoutService: options.scoutService,
    draftOnly: true,
    externalSubmissionAllowed: false
  });

  const mount = express.Router();

  // 1. Fail-closed guard against external submission routes on commercial Scout
  mount.all(/^\/submissions(\/.*)?$/i, (req, res) => {
    return res.status(403).json({
      error: "EXTERNAL_SUBMISSION_DISABLED",
      draftOnly: true,
      externalSubmissionAllowed: false
    });
  });

  // 2. Raw-body Stripe webhook endpoint (HMAC verified; no tenant session cookie required)
  mount.use("/webhooks", webhookRouter);

  // 3. Session-gated tenant-scoped Scout API routes
  mount.use("/", scoutRouter);

  return { mount, pool, tenantStore };
}

module.exports = { createScoutMount };
