'use strict';

const axios = require('axios');

function providerName() {
  return String(process.env.NIA_SEARCH_PROVIDER || '').trim().toLowerCase();
}

function getProvider() {
  if (providerName() === 'serper' && process.env.SERPER_API_KEY) {
    return 'serper';
  }

  if (process.env.SERPER_API_KEY) {
    return 'serper';
  }

  return null;
}

async function searchSerper(query, limit) {
  const key = process.env.SERPER_API_KEY;

  if (!key) {
    throw new Error('SERPER_API_KEY_NOT_CONFIGURED');
  }

  const response = await axios.post(
    'https://google.serper.dev/search',
    {
      q: query,
      num: Math.min(Math.max(Number(limit) || 5, 1), 10)
    },
    {
      timeout: 15000,
      headers: {
        'X-API-KEY': key,
        'Content-Type': 'application/json'
      }
    }
  );

  const organic = Array.isArray(response.data && response.data.organic)
    ? response.data.organic
    : [];

  return organic.map(function (item) {
    return {
      title: item.title || '',
      url: item.link || '',
      snippet: item.snippet || '',
      position: item.position || null,
      source: 'serper',
      query: query
    };
  });
}

async function searchOne(query, options) {
  options = options || {};

  const provider = getProvider();

  if (!provider) {
    throw new Error(
      'NO_SEARCH_PROVIDER_CONFIGURED: set SERPER_API_KEY'
    );
  }

  if (provider === 'serper') {
    return searchSerper(query, options.limit || 5);
  }

  throw new Error('SEARCH_PROVIDER_NOT_IMPLEMENTED:' + provider);
}

async function searchMany(queries, options) {
  options = options || {};

  const uniqueQueries = Array.from(
    new Set(
      (Array.isArray(queries) ? queries : [])
        .map(function (q) {
          return String(q || '').trim();
        })
        .filter(Boolean)
    )
  );

  const results = [];
  const errors = [];

  for (const query of uniqueQueries) {
    try {
      const items = await searchOne(query, options);

      results.push({
        query: query,
        ok: true,
        results: items
      });
    } catch (error) {
      errors.push({
        query: query,
        error: error.message
      });

      results.push({
        query: query,
        ok: false,
        results: [],
        error: error.message
      });
    }

    const delay = Number(
      options.delayMs === undefined ? 150 : options.delayMs
    );

    if (delay > 0) {
      await new Promise(function (resolve) {
        setTimeout(resolve, delay);
      });
    }
  }

  return {
    provider: getProvider(),
    queryCount: uniqueQueries.length,
    successfulQueries: results.filter(function (x) {
      return x.ok;
    }).length,
    failedQueries: results.filter(function (x) {
      return !x.ok;
    }).length,
    errors: errors,
    results: results
  };
}

module.exports = {
  providerName: getProvider,
  getProvider: getProvider,
  searchOne: searchOne,
  searchMany: searchMany
};
