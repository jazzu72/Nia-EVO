'use strict';

/*
  Converts provider-specific search output into one deterministic
  candidate structure.
*/

const { URL } = require('url');

function clean(value) {
  return String(value || '').replace(/\s+/g, ' ').trim();
}

function canonicalUrl(raw) {
  try {
    const url = new URL(raw);

    url.hash = '';

    for (const key of [
      'utm_source',
      'utm_medium',
      'utm_campaign',
      'utm_term',
      'utm_content',
      'gclid',
      'fbclid'
    ]) {
      url.searchParams.delete(key);
    }

    return url.toString().replace(/\/$/, '');
  } catch {
    return null;
  }
}

function hostname(url) {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
}

function isHttpUrl(url) {
  return /^https?:\/\//i.test(url || '');
}

function normalizeItem(item, query) {
  const url = canonicalUrl(item.url || item.link);

  if (!url || !isHttpUrl(url)) return null;

  return {
    title: clean(item.title || item.name),
    url,
    hostname: hostname(url),
    snippet: clean(item.snippet || item.description || item.content),
    query: clean(query),
    sourceProvider: clean(item.sourceProvider || item.provider || 'unknown'),
    discoveredAt: new Date().toISOString()
  };
}

function normalize(searchResponse) {
  const candidates = [];
  const seen = new Set();

  for (const batch of searchResponse?.results || []) {
    const query = batch.query || '';

    for (const item of batch.results || []) {
      const normalized = normalizeItem(item, query);

      if (!normalized) continue;

      const key = normalized.url.toLowerCase();

      if (seen.has(key)) continue;

      seen.add(key);
      candidates.push(normalized);
    }
  }

  return {
    provider: searchResponse?.provider || null,
    queryCount: searchResponse?.queryCount || 0,
    rawCandidateCount: candidates.length,
    candidates
  };
}

module.exports = {
  normalize,
  normalizeItem,
  canonicalUrl
};
