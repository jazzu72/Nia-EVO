
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const collector = require('../funding-engine/funding-source-collector');

test('application extractor resolves a relative link from raw HTML', () => {
  const value = collector.extractApplicationPath(
    '<a href="/portal/apply?cycle=1&amp;type=grant">Apply now</a>',
    'https://example.org/program'
  );

  assert.equal(
    value,
    'https://example.org/portal/apply?cycle=1&type=grant'
  );
});

test('extractor uses anchor labels and rejects unsafe or scripted links', () => {
  const html = [
    '<script><a href="https://example.org/fake-apply">Apply</a></script>',
    '<a href="javascript:submit()">Apply</a>',
    '<a href="http://example.org/apply">Apply</a>',
    '<a href="https://user:password@example.org/apply">Apply</a>',
    '<a href="#apply">Apply</a>',
    '<a href="https://portal.example.org/forms/123">',
    '<strong>Community Impact Grant Application</strong></a>'
  ].join(' ');

  assert.equal(
    collector.extractApplicationPath(html, 'https://example.org/program'),
    'https://portal.example.org/forms/123'
  );
});

test('real collection retains the application link without authorizing submission', () => {
  const row = collector.collectCandidate({
    id: 'SYNTHETIC-LINK-CHECK',
    name: 'Synthetic program',
    url: 'https://example.org/program'
  }, {
    statusCode: 200,
    contentType: 'text/html',
    body: '<p>Program information.</p><a href="/forms/123">Apply now</a>'
  });

  assert.equal(row.candidateId, 'SYNTHETIC-LINK-CHECK');
  assert.equal(row.applicationPath, 'https://example.org/forms/123');
  assert.equal(row.submissionAllowed, false);
  assert.equal(row.financialExecutionAllowed, false);

  assert.equal(
    collector.extractApplicationPath(
      '<p>Applications are closed. No application link is provided.</p>',
      'https://example.org/program'
    ),
    null
  );
});
