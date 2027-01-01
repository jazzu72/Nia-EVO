"use strict";

const crypto = require("crypto");
const { FoundationError } = require("../foundation/errors");
const { sanitize } = require("../foundation/logger");

const EXECUTIVE_DOMAINS = Object.freeze([
  "company_objectives",
  "strategic_decisions",
  "active_initiatives",
  "business_documents",
  "funding_history",
  "revenue_history",
  "approved_procedures",
  "project_milestones"
]);

function createExecutiveMemoryStore() {
  const buckets = new Map(EXECUTIVE_DOMAINS.map((domain) => [domain, []]));

  function assertDomain(domain) {
    if (!buckets.has(domain)) {
      throw new FoundationError(
        "VALIDATION_ERROR",
        `Unknown executive memory domain: ${domain}. Allowed: ${EXECUTIVE_DOMAINS.join(", ")}`
      );
    }
  }

  function append({ domain, title, content, sourceId = null, tags = [], now = Date.now() }) {
    assertDomain(domain);
    if (!title || typeof title !== "string" || title.trim().length === 0) {
      throw new FoundationError("VALIDATION_ERROR", "Memory record title is required");
    }

    const record = {
      recordId: `mem_${crypto.randomUUID()}`,
      domain,
      title: title.trim(),
      content: sanitize(content ?? {}),
      sourceId,
      verified: Boolean(sourceId),
      tags: Array.isArray(tags) ? tags.map(String) : [],
      createdAt: now
    };

    buckets.get(domain).push(record);
    return { ...record, tags: [...record.tags] };
  }

  function query({ domain = null, text = "", tag = null, verifiedOnly = false, limit = 20 } = {}) {
    const domains = domain ? [domain] : EXECUTIVE_DOMAINS;
    domains.forEach(assertDomain);

    const needle = String(text || "").trim().toLowerCase();
    const results = [];

    for (const d of domains) {
      for (const rec of buckets.get(d)) {
        if (verifiedOnly && !rec.verified) continue;
        if (tag && !rec.tags.includes(tag)) continue;
        if (needle) {
          const hay = `${rec.title} ${JSON.stringify(rec.content)} ${rec.tags.join(" ")}`.toLowerCase();
          if (!hay.includes(needle)) continue;
        }
        results.push({ ...rec, tags: [...rec.tags] });
      }
    }

    return results
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, Math.max(1, Math.min(100, limit)));
  }

  function stats() {
    const counts = {};
    for (const domain of EXECUTIVE_DOMAINS) {
      counts[domain] = buckets.get(domain).length;
    }
    return counts;
  }

  return { append, query, stats, domains: EXECUTIVE_DOMAINS };
}

module.exports = { EXECUTIVE_DOMAINS, createExecutiveMemoryStore };
