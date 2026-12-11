import test from 'node:test';
import assert from 'node:assert/strict';
import { createTools } from '../src/mcp-core.mjs';

const siteUrl = 'https://example.atlassian.net';
const response = (data, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => data });
const issue = {
  key: 'ABC-1',
  fields: {
    summary: 'Ship feature', status: { name: 'In progress' }, priority: { name: 'High' },
    duedate: '2026-12-10', assignee: { accountId: 'alice', displayName: 'Alex' },
    project: { key: 'ABC' }, issuelinks: [],
  },
};

function makeTools({ jira, confluence } = {}) {
  return createTools({
    siteUrl,
    requestJira: jira || (async () => response(issue)),
    requestConfluence: confluence || (async () => response({ results: [] })),
  });
}

test('brief contains actual fields, decisions and pages without calling mentions explicit links', async () => {
  const tools = makeTools({
    jira: async (path) => {
      if (path.includes('/comment?')) return response({ comments: [{ body: 'Decision: ship', author: { displayName: 'A' } }], total: 1 });
      if (path.endsWith('/remotelink')) return response([]);
      return response(issue);
    },
    confluence: async () => response({ results: [{ title: 'Scope', url: '/spaces/S/pages/123/spec', excerpt: '<b>ABC-1</b>' }] }),
  });
  const result = await tools.getIssueBrief({ issueKey: 'ABC-1', context: { cloudId: 'ignored' } });
  assert.equal(result.issue.key, 'ABC-1');
  assert.equal(result.issue.status, 'In progress');
  assert.equal(result.issue.priority, 'High');
  assert.equal(result.issue.dueDate, '2026-12-10');
  assert.equal(result.issue.assignee.accountId, 'alice');
  assert.equal(result.decisions[0].excerpt, 'Decision: ship');
  assert.equal(result.specs[0].url, `${siteUrl}/wiki/spaces/S/pages/123/spec`);
  assert.match(result.specsDescription, /mention/i);
  assert.match(result.decisionsDescription, /heuristic/i);
  assert.deepEqual(result.warnings, []);
});

test('brief preserves issue and reports unavailable sources, but issue errors throw', async () => {
  const tools = makeTools({ jira: async (path) => path.includes('/comment?') ? response({}, 403) : path.endsWith('/remotelink') ? response({}, 401) : response(issue), confluence: async () => response({}, 503) });
  const result = await tools.getIssueBrief({ issueKey: 'ABC-1' });
  assert.equal(result.issue.key, 'ABC-1');
  assert.equal(result.specs, null);
  assert.equal(result.decisions, null);
  assert.match(result.warnings.join(' '), /503/);
  assert.match(result.warnings.join(' '), /403/);
  assert.match(result.warnings.join(' '), /401/);
  await assert.rejects(makeTools({ jira: async () => response({}, 404) }).getIssueBrief({ issueKey: 'ABC-1' }), /404/);
});

test('brief preserves partial decisions and remote-link warnings', async () => {
  const tools = makeTools({ jira: async (path) => {
    if (path.includes('/comment?')) return path.includes('startAt=0')
      ? response({ comments: [{ body: 'Decision: ship' }], total: 2 }) : response({}, 403);
    if (path.endsWith('/remotelink')) return response({}, 401);
    return response(issue);
  } });
  const result = await tools.getIssueBrief({ issueKey: 'ABC-1' });
  assert.equal(result.decisions.length, 1);
  assert.deepEqual(result.specs, []);
  assert.match(result.warnings.join(' '), /403/);
  assert.match(result.warnings.join(' '), /401/);
});

test('related issues default to ten, honor limit and retain partial warnings', async () => {
  const linked = Array.from({ length: 15 }, (_, i) => ({ outwardIssue: { key: `ABC-${i + 2}`, fields: { summary: `Issue ${i}`, assignee: null } } }));
  const calls = [];
  const tools = makeTools({ jira: async (path) => {
    calls.push(path);
    return path.includes('/search/') ? response({}, 403) : response({ ...issue, fields: { ...issue.fields, issuelinks: linked } });
  } });
  assert.equal((await tools.listRelatedIssues({ issueKey: 'ABC-1' })).items.length, 10);
  assert.equal((await tools.listRelatedIssues({ issueKey: 'ABC-1', limit: 3 })).items.length, 3);
  const partial = await tools.listRelatedIssues({ issueKey: 'ABC-1', limit: 20 });
  assert.equal(partial.items.length, 15);
  assert.match(partial.warnings.join(' '), /403/);
});

test('owner compares stable account IDs, not names, and handles unassigned honestly', async () => {
  const linked = [
    { outwardIssue: { key: 'ABC-2', fields: { assignee: { accountId: 'alice', displayName: 'Another name' } } } },
    { outwardIssue: { key: 'ABC-3', fields: { assignee: { accountId: 'bob', displayName: 'Alex' } } } },
  ];
  const tools = makeTools({ jira: async (path) => path.includes('/search/') ? response({ issues: [] }) : response({ ...issue, fields: { ...issue.fields, issuelinks: linked } }) });
  const result = await tools.findOwner({ issueKey: 'ABC-1' });
  assert.equal(result.assignee.accountId, 'alice');
  assert.deepEqual(result.relatedIssues.map((row) => row.key), ['ABC-2']);
  const unassigned = makeTools({ jira: async () => response({ ...issue, fields: { ...issue.fields, assignee: null } }) });
  const empty = await unassigned.findOwner({ issueKey: 'ABC-1' });
  assert.equal(empty.assignee, null);
  assert.deepEqual(empty.relatedIssues, []);
});

test('owner does not guess when an assignee or account ID is missing', async () => {
  const absent = makeTools({ jira: async () => response({ key: 'ABC-1', fields: {} }) });
  const missing = await absent.findOwner({ issueKey: 'ABC-1' });
  assert.equal(missing.assignee, null);
  assert.equal(missing.relatedIssues, null);
  assert.match(missing.warnings.join(' '), /not returned/i);
  const noId = makeTools({ jira: async () => response({ key: 'ABC-1', fields: { assignee: { displayName: 'Alex' } } }) });
  const unknown = await noId.findOwner({ issueKey: 'ABC-1' });
  assert.equal(unknown.relatedIssues, null);
  assert.match(unknown.warnings.join(' '), /accountId/);
});

test('limit 50 works and linked-detail failures remain visible', async () => {
  const links = Array.from({ length: 60 }, (_, i) => ({ outwardIssue: { key: `ABC-${i + 2}` } }));
  let detailCalls = 0;
  const tools = makeTools({ jira: async (path) => {
    if (path.includes('?fields=summary,status,assignee')) { detailCalls++; return response({}, 403); }
    return response({ ...issue, fields: { ...issue.fields, issuelinks: links } });
  } });
  const result = await tools.listRelatedIssues({ issueKey: 'ABC-1', limit: 50 });
  assert.equal(result.items.length, 50);
  assert.equal(detailCalls, 50);
  assert.match(result.warnings.join(' '), /403/);
});

test('search always uses free text, safely escapes CQL, narrows with issue key and filters unsafe URLs', async () => {
  const paths = [];
  const tools = makeTools({ confluence: async (path) => {
    paths.push(path);
    return response({ results: [
      { title: 'OK', url: '/spaces/S/pages/123/spec', excerpt: '<script>evil()</script> <b>safe</b> &lt;img src=x&gt;' },
      { title: 'Off-site', url: 'https://evil.example/wiki/spaces/S/pages/4' },
      { title: 'Credentials', url: 'https://evil@example.atlassian.net/wiki/spaces/S/pages/5' },
      { title: 'Escape', url: '/wiki/../other' },
    ] });
  } });
  const query = 'ship " OR type = blogpost \\x';
  const result = await tools.searchConfluenceSpec({ query, issueKey: 'ABC-1' });
  const cql = new URL(paths[0], siteUrl).searchParams.get('cql');
  assert.equal(cql, 'type = page AND text ~ "ship \\" OR type = blogpost \\\\x" AND text ~ "ABC-1"');
  assert.equal(result.items.length, 1);
  assert.doesNotMatch(result.items[0].excerpt, /<[^>]+>/);
  assert.match(result.items[0].url, /^https:\/\/example\.atlassian\.net\/wiki\//);
  assert.match(result.searchDescription, /narrow/i);
  await tools.searchConfluenceSpec({ query: 'security' });
  assert.match(new URL(paths[1], siteUrl).searchParams.get('cql'), /security/);
  await assert.rejects(makeTools({ confluence: async () => response({}, 403) }).searchConfluenceSpec({ query: 'x' }), /403/);
});

test('strict validation rejects malformed payloads and declared arguments before requests', async () => {
  let requests = 0;
  const tools = makeTools({ jira: async () => { requests++; return response(issue); }, confluence: async () => { requests++; return response({ results: [] }); } });
  for (const payload of [null, [], 'ABC-1', {}, { issueKey: 'ABC-1 OR x' }, { issueKey: 123 }]) {
    await assert.rejects(tools.getIssueBrief(payload));
  }
  for (const limit of [0, 51, -1, 1.5, '2', null, NaN]) await assert.rejects(tools.listRelatedIssues({ issueKey: 'ABC-1', limit }));
  for (const payload of [{}, { query: '' }, { query: '  ' }, { query: 3 }, { query: 'x'.repeat(501) }, { query: 'x\nfoo' }, { query: '\ud800' }, { query: 'ok', issueKey: null }]) {
    await assert.rejects(tools.searchConfluenceSpec(payload));
  }
  await assert.rejects(tools.findOwner({ issueKey: 'not-an-issue', extra: 1 }));
  assert.equal(requests, 0);
});

test('factory validates adapters and customer origin, and ignores a forged context site URL', async () => {
  assert.throws(() => createTools({}), /adapters/);
  assert.throws(() => createTools({ requestJira() {}, requestConfluence() {}, siteUrl: 'http://example.atlassian.net' }), /siteUrl/);
  assert.throws(() => createTools({ requestJira() {}, requestConfluence() {}, siteUrl: 'https://evil@example.atlassian.net' }), /siteUrl/);
  const tools = makeTools({ confluence: async () => response({ results: [{ title: 'Safe', url: '/spaces/S/pages/123' }] }) });
  const result = await tools.searchConfluenceSpec({ query: 'hello', context: { siteUrl: 'https://evil.example' } });
  assert.match(result.items[0].url, /^https:\/\/example\.atlassian\.net\//);
});

test('all tools ignore Rovo metadata and unknown fields without trusting them for routing or authorization', async () => {
  const tools = makeTools({
    jira: async (path) => {
      if (path.includes('/comment?')) return response({ comments: [], total: 0 });
      if (path.endsWith('/remotelink')) return response([]);
      if (path.includes('/search/')) return response({ issues: [] });
      return response(issue);
    },
    confluence: async () => response({ results: [{ title: 'Safe', url: '/spaces/S/pages/123' }] }),
  });
  const cases = [
    ['getIssueBrief', { issueKey: 'ABC-1' }],
    ['listRelatedIssues', { issueKey: 'ABC-1', limit: 3 }],
    ['findOwner', { issueKey: 'ABC-1' }],
    ['searchConfluenceSpec', { query: 'hello', issueKey: 'ABC-1' }],
  ];
  for (const [name, payload] of cases) {
    const expected = await tools[name](payload);
    const result = await tools[name]({
      ...payload, context: { siteUrl: 'https://evil.example' }, orgId: 'untrusted-org',
      contextToken: 'untrusted-metadata', unexpected: { siteUrl: 'https://evil.example' },
    });
    assert.deepEqual(result, expected, `${name} must ignore platform metadata and unknown fields`);
  }
});

test('Rovo metadata does not bypass declared input validation', async () => {
  let requests = 0;
  const tools = makeTools({ jira: async () => { requests++; return response(issue); }, confluence: async () => { requests++; return response({ results: [] }); } });
  const metadata = { context: {}, orgId: 'ignored', contextToken: 'ignored', futureField: true };
  for (const name of ['getIssueBrief', 'listRelatedIssues', 'findOwner']) {
    await assert.rejects(tools[name]({ ...metadata, issueKey: 'invalid' }), /issueKey/);
  }
  for (const limit of [0, 51, 1.5]) await assert.rejects(tools.listRelatedIssues({ ...metadata, issueKey: 'ABC-1', limit }), /limit/);
  for (const query of ['', ' ', 'x\n', 'x'.repeat(501)]) await assert.rejects(tools.searchConfluenceSpec({ ...metadata, issueKey: 'ABC-1', query }), /query/);
  assert.equal(requests, 0);
});