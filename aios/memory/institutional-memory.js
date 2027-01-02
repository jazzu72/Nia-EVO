"use strict";

const { FoundationError } = require("../foundation/errors");

const INSTITUTIONAL_DOMAINS = Object.freeze([
  "company_history",
  "strategic_objectives",
  "business_decisions",
  "approved_policies",
  "grant_history",
  "revenue_history",
  "product_development",
  "project_documentation",
  "operational_procedures",
  "important_milestones"
]);

// Maps the 10 logical institutional domains onto memory-store.js's 8 allowed domains
const DOMAIN_MAP = Object.freeze({
  company_history: "company_objectives",
  strategic_objectives: "company_objectives",
  business_decisions: "strategic_decisions",
  approved_policies: "approved_procedures",
  grant_history: "funding_history",
  revenue_history: "revenue_history",
  product_development: "active_initiatives",
  project_documentation: "business_documents",
  operational_procedures: "approved_procedures",
  important_milestones: "project_milestones"
});

const STORAGE_DOMAINS = Object.freeze([...new Set(Object.values(DOMAIN_MAP))]);

function normalizeText(value) {
  return String(value ?? "").toLowerCase();
}

function getLogicalDomain(item, fallbackStorageDomain) {
  const meta = (item.content && item.content._meta) || {};
  if (meta.institutionalDomain) return meta.institutionalDomain;
  return item.domain || fallbackStorageDomain;
}

function createInstitutionalMemory({ memoryStore } = {}) {
  if (!memoryStore || typeof memoryStore.query !== "function" || typeof memoryStore.append !== "function") {
    throw new FoundationError("VALIDATION_ERROR", "Valid memoryStore with query() and append() is required");
  }

  function record({ domain, title, content = {}, sourceId = null, tags = [], verified = false, relatedProjects = [] }) {
    if (!INSTITUTIONAL_DOMAINS.includes(domain)) {
      throw new FoundationError("VALIDATION_ERROR", `Unsupported institutional memory domain: ${domain}`);
    }
    const storageDomain = DOMAIN_MAP[domain];
    return memoryStore.append({
      domain: storageDomain,
      title,
      content: {
        ...content,
        _meta: {
          institutionalDomain: domain,
          storageDomain,
          tags: Array.isArray(tags) ? [...tags] : [],
          relatedProjects: Array.isArray(relatedProjects) ? [...relatedProjects] : [],
          verified: Boolean(verified),
          recordedAt: Date.now()
        }
      },
      sourceId
    });
  }

  function getAllRecords(limit = 500) {
    const out = [];
    for (const storageDomain of STORAGE_DOMAINS) {
      const items = memoryStore.query({ domain: storageDomain, limit }) || [];
      for (const item of items) {
        out.push({ ...item, domain: getLogicalDomain(item, storageDomain), storageDomain });
      }
    }
    return out;
  }

  function searchRecords({ text = "", domain = null, tag = null, verifiedOnly = false, limit = 50 } = {}) {
    const q = normalizeText(text).trim();
    const targetTag = tag ? normalizeText(tag).trim() : null;
    const storageDomains = domain ? [DOMAIN_MAP[domain] || domain] : STORAGE_DOMAINS;

    const results = [];
    for (const sd of storageDomains) {
      const items = memoryStore.query({ domain: sd, limit: 500 }) || [];
      for (const item of items) {
        const logicalDomain = getLogicalDomain(item, sd);
        if (domain && logicalDomain !== domain) continue;
        const meta = (item.content && item.content._meta) || {};
        if (verifiedOnly && !meta.verified && !item.verified) continue;
        if (targetTag) {
          const itemTags = (meta.tags || []).map(normalizeText);
          if (!itemTags.includes(targetTag)) continue;
        }
        if (q) {
          const haystack = normalizeText(`${item.title || ""} ${JSON.stringify(item.content || {})}`);
          if (!haystack.includes(q)) continue;
        }
        results.push({ ...item, domain: logicalDomain, storageDomain: sd });
        if (results.length >= limit) return results;
      }
    }
    return results;
  }

  function retrievePriorDecisions({ topic = "", limit = 25 } = {}) {
    return searchRecords({ domain: "business_decisions", text: topic, limit });
  }

  function findRelatedProjects({ projectIdOrTitle = "", limit = 25 } = {}) {
    const needle = normalizeText(projectIdOrTitle).trim();
    if (!needle) return [];
    const all = getAllRecords(500);
    return all
      .filter((item) => {
        const meta = (item.content && item.content._meta) || {};
        const related = (meta.relatedProjects || []).map(normalizeText);
        const title = normalizeText(item.title || "");
        return related.includes(needle) || title.includes(needle);
      })
      .slice(0, limit);
  }

  function compareHistoricalResults({ domain, metricKey = "amount" } = {}) {
    if (!domain) {
      throw new FoundationError("VALIDATION_ERROR", "domain is required for compareHistoricalResults");
    }
    const items = searchRecords({ domain, limit: 500 });
    const numeric = items
      .map((item) => ({
        title: item.title || "Untitled",
        value: Number(item.content && item.content[metricKey]),
        sourceId: item.sourceId || null
      }))
      .filter((x) => Number.isFinite(x.value));

    if (numeric.length === 0) {
      return { domain, metricKey, count: 0, total: 0, latest: null, previous: null, delta: null, status: "UNAVAILABLE" };
    }

    const total = numeric.reduce((acc, x) => acc + x.value, 0);
    const latest = numeric[numeric.length - 1];
    const previous = numeric.length > 1 ? numeric[numeric.length - 2] : null;
    const delta = previous ? latest.value - previous.value : null;

    return {
      domain,
      metricKey,
      count: numeric.length,
      total,
      latest,
      previous,
      delta,
      status: "VERIFIED"
    };
  }

  function summarizeKnowledge() {
    const countsByDomain = Object.fromEntries(INSTITUTIONAL_DOMAINS.map((d) => [d, 0]));
    const all = getAllRecords(500);
    let verifiedCount = 0;

    for (const item of all) {
      if (Object.prototype.hasOwnProperty.call(countsByDomain, item.domain)) {
        countsByDomain[item.domain] += 1;
      }
      const meta = (item.content && item.content._meta) || {};
      if (meta.verified || item.verified) verifiedCount += 1;
    }

    return {
      totalRecords: all.length,
      verifiedCount,
      unverifiedCount: all.length - verifiedCount,
      countsByDomain,
      populatedDomains: Object.entries(countsByDomain).filter(([, c]) => c > 0).map(([d]) => d),
      emptyDomains: Object.entries(countsByDomain).filter(([, c]) => c === 0).map(([d]) => d)
    };
  }

  function detectMissingDocumentation({ requiredDomains = ["company_history", "approved_policies", "operational_procedures"] } = {}) {
    const gaps = [];
    for (const d of requiredDomains) {
      const items = searchRecords({ domain: d, limit: 500 });
      if (items.length === 0) {
        gaps.push({ type: "MISSING_DOMAIN_RECORDS", domain: d, detail: `No records found in ${d}` });
        continue;
      }
      for (const item of items) {
        if (!item.sourceId) {
          gaps.push({
            type: "MISSING_SOURCE_ID",
            domain: d,
            title: item.title || "Untitled",
            detail: "Record lacks traceable sourceId"
          });
        }
      }
    }
    return gaps;
  }

  return {
    INSTITUTIONAL_DOMAINS,
    DOMAIN_MAP,
    record,
    searchRecords,
    retrievePriorDecisions,
    findRelatedProjects,
    compareHistoricalResults,
    summarizeKnowledge,
    detectMissingDocumentation
  };
}

module.exports = {
  INSTITUTIONAL_DOMAINS,
  DOMAIN_MAP,
  createInstitutionalMemory
};
