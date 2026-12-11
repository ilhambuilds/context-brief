import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { loadProjectAssignments } from '../src/teamwork-graph.mjs';

const cloud = '00000000-0000-0000-0000-000000000001';
const response = (data, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => data });
const userType = { kind: 'INTERFACE', fields: [{ name: 'name' }], possibleTypes: [{ name: 'AtlassianUser' }] };
const node = (key, assignee) => ({ __typename: 'JiraWorkItem', key, summary: 'Work', status: { name: 'Open' }, assignee });
const connection = (nodes, hasNextPage = false, endCursor = null) => ({
  data: { jiraSpaceWorkItems: { edges: nodes.map((item) => ({ node: item })), pageInfo: { hasNextPage, endCursor } } },
});

test('every GraphQL query declares a gateway-compatible operation name', async () => {
  // Inspect the query templates as well as exercising them below, so a newly
  // added query cannot silently omit the gateway's required naming convention.
  const source = await readFile(new URL('../src/teamwork-graph.mjs', import.meta.url), 'utf8');
  const queries = [...source.matchAll(/`\s*query\b([^`]*)`/g)];
  assert.ok(queries.length >= 2);
  for (const [, query] of queries) {
    const name = query.match(/^\s+([A-Za-z][A-Za-z0-9]{2,}_[A-Za-z][A-Za-z0-9]{3,})\s*(?:\(|\{)/)?.[1];
    assert.ok(name, `Invalid or missing operation name: query${query}`);
    assert.ok(name.length <= 100);
  }
});

test('the Forge resolver forwards the operation name to the SDK', async () => {
  // The graph helper receives an adapter, so check the resolver boundary too:
  // dropping this argument there would omit operationName from the HTTP body.
  const source = await readFile(new URL('../src/resolvers/jira-issue-panel.js', import.meta.url), 'utf8');
  assert.match(source, /requestTeamworkGraph\(query,\s*variables,\s*operationName\)/);
});

test('curated query uses trusted project ARI, pages results and preserves account IDs', async () => {
  const calls = [];
  const result = await loadProjectAssignments(async (query, variables, operationName) => {
    calls.push({ query, variables, operationName });
    if (calls.length === 1) return response({ data: { user: userType } });
    if (calls.length === 2) return response(connection([node('A-1', { accountId: 'alice', name: 'Alice' }), node('A-2', null)], true, 'cursor'));
    return response(connection([node('A-3', { accountId: 'bob', name: 'Bob' })]));
  }, cloud, '10001');
  for (const call of calls) {
    // The Forge SDK sends its third argument as JSON operationName; it must
    // select the operation actually declared in the corresponding query.
    assert.equal(call.operationName, call.query.match(/^query\s+(\w+)/)?.[1]);
    assert.match(call.operationName, /^[A-Za-z][A-Za-z0-9]{2,}_[A-Za-z][A-Za-z0-9]{3,}$/);
  }
  assert.equal(calls[1].variables.spaceAri, `ari:cloud:jira:${cloud}:project/10001`);
  assert.equal(calls[2].variables.after, 'cursor');
  assert.match(calls[1].query, /\.\.\. on AtlassianUser \{ accountId \}/);
  assert.deepEqual(result.items.map((item) => [item.key, item.assignee.accountId, item.status]), [['A-1', 'alice', 'Open'], ['A-3', 'bob', 'Open']]);
  assert.equal(result.truncated, false);
});

test('direct accountId field and a truly empty graph produce an empty result', async () => {
  let calls = 0;
  const result = await loadProjectAssignments(async (query) => {
    if (++calls === 1) return response({ data: { user: { kind: 'OBJECT', fields: [{ name: 'accountId' }] } } });
    assert.match(query, /assignee \{ name accountId \}/);
    return response(connection([]));
  }, cloud, '123');
  assert.deepEqual(result, { items: [], truncated: false });
});

test('invalid input, restricted schema, HTTP and GraphQL errors never fabricate assignments', async () => {
  let calls = 0;
  await assert.rejects(loadProjectAssignments(async () => { calls++; }, 'bad', '1'), /cloud ID/);
  assert.equal(calls, 0);
  await assert.rejects(loadProjectAssignments(async () => response({ data: { user: { fields: [] } } }), cloud, '1'), /account ID/);
  await assert.rejects(loadProjectAssignments(async () => response({}, 403), cloud, '1'), /403/);
  await assert.rejects(loadProjectAssignments(async () => response({ errors: [{ message: 'scope denied' }] }), cloud, '1'), /scope denied/);
});

test('missing user IDs, malformed pages and repeated cursors are errors', async () => {
  const run = (page) => {
    let calls = 0;
    return loadProjectAssignments(async () => response(++calls === 1 ? { data: { user: userType } } : page), cloud, '1');
  };
  await assert.rejects(run(connection([node('A-1', { name: 'Alice' })])), /account ID/);
  await assert.rejects(run({ data: { jiraSpaceWorkItems: {} } }), /incomplete/);
  await assert.rejects(run(connection([], true, 'same')), /cursor/);
});

test('large projects are explicitly marked as truncated after 500 items', async () => {
  let page = 0;
  const result = await loadProjectAssignments(async () => {
    if (!page++) return response({ data: { user: userType } });
    return response(connection([], true, `cursor-${page}`));
  }, cloud, '1');
  assert.equal(result.truncated, true);
  assert.equal(page, 21);
});