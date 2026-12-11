import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildPeople, buildSummary, loadDecisions, loadIssue, loadRelated, loadSpecs,
} from '../src/frontend/main-ui-kit/brief-data.mjs';

const response = (data, status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => data,
});

const issue = {
  key: 'DEMO-1',
  fields: {
    project: { key: 'DEMO' },
    parent: { key: 'DEMO-100' },
    status: { name: 'In Progress', statusCategory: { key: 'indeterminate' } },
    priority: { name: 'High' },
    duedate: '2026-12-10',
    updated: '2026-12-01T10:00:00.000+0000',
    assignee: { accountId: 'alice', displayName: 'Alice' },
    subtasks: [
      { fields: { status: { statusCategory: { key: 'done' } } } },
      { fields: { status: { statusCategory: { key: 'new' } } } },
    ],
    issuelinks: [{ outwardIssue: { key: 'DEMO-2', fields: {
      summary: 'Linked', status: { name: 'Done', statusCategory: { key: 'done' } },
      assignee: { accountId: 'bob', displayName: 'Bob' },
    } } }],
  },
};

test('issue loading reports HTTP errors instead of fabricating data', async () => {
  await assert.rejects(loadIssue(async () => response({}, 403), 'DEMO-1'), /403/);
});

test('status paragraph describes real fields, missing values and subtask progress', () => {
  const summary = buildSummary(issue);
  for (const value of ['In Progress', 'High', '2026-12-10', '1 of 2', '2026-12-01']) {
    assert.ok(summary.includes(value), `missing ${value}: ${summary}`);
  }
  const empty = buildSummary({ fields: {} });
  assert.match(empty, /not set|unknown|unavailable/i);
  assert.doesNotMatch(empty, /NaN|undefined/);
});

test('related issues prioritize links, remove duplicates and the current issue, and stop at ten', async () => {
  const found = Array.from({ length: 14 }, (_, i) => ({
    key: `DEMO-${i + 1}`,
    fields: { summary: `Issue ${i + 1}`, status: { name: 'Open' }, assignee: null },
  }));
  const result = await loadRelated(async () => response({ issues: found }), issue, 'https://example.atlassian.net');
  assert.equal(result.items.length, 10);
  assert.equal(result.items[0].key, 'DEMO-2');
  assert.equal(result.items[0].summary, 'Linked');
  assert.equal(new Set(result.items.map((row) => row.key)).size, 10);
  assert.ok(result.items.every((row) => row.key !== 'DEMO-1'));
  assert.equal(buildPeople(issue, result.items)[0].assignee.displayName, 'Alice');
});

test('related issue limit bounds linked detail requests and search fetches', async () => {
  const manyLinks = Array.from({ length: 20 }, (_, i) => ({ outwardIssue: { key: `DEMO-${i + 2}` } }));
  const calls = [];
  const result = await loadRelated(async (path, options) => {
    calls.push({ path, options });
    return response({ key: path.match(/issue\/(DEMO-\d+)/)?.[1], fields: { assignee: null } });
  }, { key: 'DEMO-1', fields: { issuelinks: manyLinks, project: { key: 'DEMO' } } }, 'https://example.atlassian.net', 3);
  assert.equal(result.items.length, 3);
  assert.equal(calls.length, 3);

  const searchCalls = [];
  await loadRelated(async (path, options) => {
    searchCalls.push(JSON.parse(options.body));
    return response({ issues: [] });
  }, { key: 'DEMO-1', fields: { project: { key: 'DEMO' } } }, 'https://example.atlassian.net', 3);
  assert.equal(searchCalls[0].maxResults, 4);
  const panelCalls = [];
  await loadRelated(async (path, options) => {
    panelCalls.push(JSON.parse(options.body));
    return response({ issues: [] });
  }, { key: 'DEMO-1', fields: { project: { key: 'DEMO' } } }, 'https://example.atlassian.net');
  assert.equal(panelCalls[0].maxResults, 50);
});

test('related issue search follows enhanced-search pages to fill the limit', async () => {
  const calls = [];
  const result = await loadRelated(async (path, options) => {
    const body = JSON.parse(options.body);
    calls.push(body);
    return response(calls.length === 1
      ? { issues: [{ key: 'DEMO-1' }, { key: 'DEMO-2' }], nextPageToken: 'next' }
      : { issues: [{ key: 'DEMO-3' }] });
  }, { key: 'DEMO-1', fields: { project: { key: 'DEMO' } } }, 'https://example.atlassian.net', 2);
  assert.deepEqual(result.items.map((row) => row.key), ['DEMO-2', 'DEMO-3']);
  assert.equal(calls[1].nextPageToken, 'next');
});

test('linked issues remain visible with a warning if related search fails', async () => {
  const result = await loadRelated(async () => response({}, 403), issue, 'https://example.atlassian.net');
  assert.equal(result.items[0].key, 'DEMO-2');
  assert.match(result.warning, /403/);
});

test('comments select the latest three decision comments and extract ADF text', async () => {
  const comments = [
    { created: '2026-12-04T00:00:00Z', author: { displayName: 'A' }, body: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Agreed to ship.' }] }] } },
    { created: '2026-12-03T00:00:00Z', author: { displayName: 'B' }, body: 'Just an update' },
    { created: '2026-12-02T00:00:00Z', author: { displayName: 'C' }, body: 'Decision: use blue.' },
    { created: '2026-12-01T00:00:00Z', author: { displayName: 'D' }, body: 'Approved by team.' },
    { created: '2026-11-30T00:00:00Z', author: { displayName: 'E' }, body: 'We decided earlier.' },
  ];
  const result = await loadDecisions(async () => response({ comments, total: comments.length }), 'DEMO-1');
  assert.deepEqual(result.items.map((item) => item.author), ['A', 'C', 'D']);
  assert.equal(result.items[0].excerpt, 'Agreed to ship.');
});

test('decision excerpts link to the original comment and explain missing IDs via null URLs', async () => {
  const comments = [
    { id: '12345', body: 'Decision: proceed' },
    { id: 'bad&id', body: 'Agreed to review' },
    { body: 'Approved by team' },
  ];
  const result = await loadDecisions(async () => response({ comments, total: comments.length }), 'DEMO-1', {
    siteUrl: 'https://example.atlassian.net/',
  });
  assert.equal(result.items[0].id, '12345');
  assert.equal(result.items[0].url, 'https://example.atlassian.net/browse/DEMO-1?focusedCommentId=12345');
  assert.equal(result.items[1].url, null);
  assert.equal(result.items[2].url, null);
  const noSite = await loadDecisions(async () => response({ comments: [comments[0]], total: 1 }), 'DEMO-1');
  assert.equal(noSite.items[0].url, null);
});

test('Jira assignment fallback links the current issue when the site is known', () => {
  assert.equal(buildPeople(issue, [], 'https://example.atlassian.net/')[0].url, 'https://example.atlassian.net/browse/DEMO-1');
  assert.equal(buildPeople(issue, [])[0].url, null);
});

test('comments continue to older pages when newer comments contain no decisions', async () => {
  const paths = [];
  const result = await loadDecisions(async (path) => {
    paths.push(path);
    return paths.length === 1
      ? response({ comments: [{ body: 'A regular update' }], total: 2 })
      : response({ comments: [{ body: 'Decision: proceed', author: { displayName: 'A' } }], total: 2 });
  }, 'DEMO-1');
  assert.equal(result.items.length, 1);
  assert.match(paths[1], /startAt=1/);
});

test('partial comment paging is opt-in and reports the failure', async () => {
  const request = async (path) => path.includes('startAt=0')
    ? response({ comments: [{ body: 'Decision: proceed' }], total: 2 })
    : response({}, 403);
  await assert.rejects(loadDecisions(request, 'DEMO-1'), /403/);
  const result = await loadDecisions(request, 'DEMO-1', { allowPartial: true });
  assert.equal(result.items.length, 1);
  assert.match(result.warning, /403/);
  await assert.rejects(loadDecisions(async () => response({}, 403), 'DEMO-1', { allowPartial: true }), /403/);
});

test('related results warn when Jira omits assignees and pagination cannot advance', async () => {
  const result = await loadRelated(async () => response({ issues: [{ key: 'DEMO-2', fields: {} }], nextPageToken: 'repeat' }),
    { key: 'DEMO-1', fields: { project: { key: 'DEMO' } } }, 'https://example.atlassian.net', 5);
  assert.deepEqual(result.items.map((row) => row.key), ['DEMO-2']);
  assert.match(result.warning, /assignees/i);
  assert.match(result.warning, /pagination/i);
});

test('Confluence search returns an excerpt and does not turn permission errors into empty data', async () => {
  const jira = async () => response([]);
  const confluence = async () => response({ results: [{ title: 'Specification', excerpt: '<b>DEMO-1</b> scope', url: '/spaces/ABC/pages/123/spec', content: { id: '123', title: 'Specification', _links: { webui: '/spaces/ABC/pages/123/spec' } } }], _links: { base: 'https://example.atlassian.net/wiki' } });
  const result = await loadSpecs(jira, confluence, 'DEMO-1', 'https://example.atlassian.net');
  assert.equal(result.items[0].title, 'Specification');
  assert.match(result.items[0].excerpt, /DEMO-1 scope/);
  assert.match(result.items[0].url, /^https:\/\/example\.atlassian\.net\/wiki\//);
  await assert.rejects(loadSpecs(jira, async () => response({}, 403), 'DEMO-1', 'https://example.atlassian.net'), /403/);
});

test('Confluence remote page IDs are searched first and untrusted links are ignored', async () => {
  const queries = [];
  const jira = async () => response([
    { object: { url: 'https://example.atlassian.net/wiki/spaces/T/pages/123/spec' } },
    { object: { url: 'https://attacker.example/wiki/spaces/T/pages/456/spec' } },
  ]);
  const confluence = async (path) => {
    queries.push(decodeURIComponent(path));
    return response({ results: [{ title: 'Linked spec', excerpt: 'A real excerpt', url: '/spaces/T/pages/123/spec' }] });
  };
  const result = await loadSpecs(jira, confluence, 'DEMO-1', 'https://example.atlassian.net');
  assert.match(queries[0], /id in \(123\)/);
  assert.doesNotMatch(queries[0], /456/);
  assert.equal(result.items[0].excerpt, 'A real excerpt');
});

test('a remote link failure is reported when fallback search succeeds', async () => {
  const result = await loadSpecs(async () => response({}, 403), async () => response({ results: [] }), 'DEMO-1', 'https://example.atlassian.net');
  assert.deepEqual(result.items, []);
  assert.match(result.warning, /403/);
});