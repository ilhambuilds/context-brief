import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { run } from '../scripts/seed-demo-60s.mjs';

const env = { JIRA_EMAIL: 'operator@example.com', JIRA_API_TOKEN: 'secret-token',
  JIRA_SITE_URL: 'https://example.atlassian.net', JIRA_PROJECT_KEY: 'DEMO60', CONFLUENCE_SPACE_KEY: 'DEMO60' };
const response = (data, status = 200) => ({ ok: status >= 200 && status < 300, status,
  text: async () => data === null ? '' : JSON.stringify(data) });

// Every test uses a private, disposable journal and an in-memory server. No
// request is ever delegated to Node's real fetch or to an Atlassian site.
async function fixture(t, target = env) {
  const dir = await mkdtemp(fileURLToPath(new URL('./seed-60s-test-', import.meta.url)));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const manifestPath = join(dir, 'manifest.json');
  const calls = [];
  const issues = new Map();
  let page = null;
  let override = () => undefined;
  const fetchImpl = async (url, options) => {
    const path = new URL(url).pathname;
    const body = options.body ? JSON.parse(options.body) : undefined;
    const call = { url, path, method: options.method, body, options };
    calls.push(call);
    const result = await override(call);
    if (result !== undefined) return result;
    if (options.method === 'GET' && path.startsWith('/rest/api/3/project/')) return response({ key: target.JIRA_PROJECT_KEY.toUpperCase() });
    if (options.method === 'GET' && path === '/wiki/api/v2/spaces') return response({ results: [{ key: target.CONFLUENCE_SPACE_KEY.toUpperCase(), id: '90' }] });
    if (options.method === 'GET' && path === '/rest/api/3/search/jql') return response({ issues: [...issues.values()], isLast: true });
    if (options.method === 'GET' && path === '/wiki/rest/api/content/search') return response({ results: page ? [{ id: page.id, title: page.title }] : [], _links: {} });
    if (options.method === 'GET' && path === '/rest/api/3/issueLinkType') return response({ issueLinkTypes: [{ id: '1', name: 'Relates' }] });
    if (options.method === 'POST' && path === '/rest/api/3/issue') {
      const id = String(100 + issues.size);
      const item = { id, key: `${target.JIRA_PROJECT_KEY.toUpperCase()}-${issues.size + 1}`, fields: { project: { key: target.JIRA_PROJECT_KEY.toUpperCase() }, summary: body.fields.summary } };
      issues.set(id, item);
      return response({ id, key: item.key }, 201);
    }
    if (options.method === 'POST' && path === '/wiki/api/v2/pages') {
      page = { id: '200', spaceId: '90', title: body.title };
      return response(page, 201);
    }
    if (options.method === 'GET' && path === '/wiki/api/v2/pages/200') return response(page);
    if (options.method === 'GET' && /^\/rest\/api\/3\/issue\/\d+$/.test(path)) return response(issues.get(path.split('/').pop()));
    if (options.method === 'DELETE' && path === '/wiki/api/v2/pages/200') { page = null; return response(null, 204); }
    if (options.method === 'DELETE' && /^\/rest\/api\/3\/issue\/\d+$/.test(path)) {
      issues.delete(path.split('/').pop());
      return response(null, 204);
    }
    if (options.method === 'POST' && (path.endsWith('/comment') || path.endsWith('/remotelink') || path === '/rest/api/3/issueLink')) return response(null, 204);
    throw new Error('Unexpected mocked route');
  };
  const execute = (options = {}) => run({ env: target, fetchImpl, manifestPath, ...options });
  return { calls, issues, manifestPath, execute, override: (fn) => { override = fn; } };
}

test('seed builds one connected set, records identities, and is idempotent', async (t) => {
  const f = await fixture(t);
  assert.match(await f.execute(), /DEMO60-1/);
  const posts = f.calls.filter((call) => call.method === 'POST');
  assert.equal(posts.filter((call) => call.path === '/rest/api/3/issue').length, 3);
  assert.equal(posts.filter((call) => call.path === '/wiki/api/v2/pages').length, 1);
  const page = posts.find((call) => call.path === '/wiki/api/v2/pages');
  for (const key of ['DEMO60-1', 'DEMO60-2', 'DEMO60-3']) assert.match(page.body.body.value, new RegExp(key));
  const comments = posts.filter((call) => call.path.endsWith('/comment'));
  assert.equal(comments.length, 3);
  assert.ok(comments.every((call) => call.body.body.content[0].content[0].text.startsWith('Decision:')));
  const links = posts.filter((call) => call.path.endsWith('/remotelink'));
  assert.equal(links.length, 3);
  assert.ok(links.every((call) => call.body.object.url === 'https://example.atlassian.net/wiki/pages/viewpage.action?pageId=200'));
  const issueLinks = posts.filter((call) => call.path === '/rest/api/3/issueLink');
  assert.equal(issueLinks.length, 2);
  assert.deepEqual(issueLinks.map((call) => [call.body.outwardIssue.key, call.body.inwardIssue.key]), [['DEMO60-1', 'DEMO60-2'], ['DEMO60-1', 'DEMO60-3']]);
  assert.ok(f.calls.every((call) => call.options.redirect === 'error'));
  const manifest = JSON.parse(await readFile(f.manifestPath, 'utf8'));
  assert.equal(manifest.complete, true);
  assert.doesNotMatch(JSON.stringify(manifest), /secret-token|operator@example/);
  const count = f.calls.length;
  assert.match(await f.execute(), /already seeded/);
  assert.equal(f.calls.length, count);
});

test('reset verifies all recorded identities before deleting only its objects', async (t) => {
  const f = await fixture(t);
  await f.execute();
  f.issues.set('999', { id: '999', key: 'DEMO60-99', fields: { project: { key: 'DEMO60' }, summary: 'unrelated' } });
  const before = f.calls.length;
  assert.match(await f.execute({ reset: true }), /reset/);
  const resetCalls = f.calls.slice(before);
  assert.deepEqual(resetCalls.filter((call) => call.method === 'DELETE').map((call) => call.path),
    ['/wiki/api/v2/pages/200', '/rest/api/3/issue/102', '/rest/api/3/issue/101', '/rest/api/3/issue/100']);
  assert.ok(f.issues.has('999'));
  await assert.rejects(readFile(f.manifestPath), { code: 'ENOENT' });
  assert.match(await f.execute({ reset: true }), /nothing to reset/);
});

test('CB and unsafe sites are rejected before any request in seed and reset', async (t) => {
  const f = await fixture(t);
  for (const bad of [
    { JIRA_PROJECT_KEY: ' cB ' }, { CONFLUENCE_SPACE_KEY: 'Cb' },
    { JIRA_SITE_URL: 'https://user:pass@example.atlassian.net' },
    { JIRA_SITE_URL: 'https://example.atlassian.net.evil.example' },
    { JIRA_SITE_URL: 'http://example.atlassian.net' },
  ]) {
    for (const reset of [false, true]) await assert.rejects(f.execute({ env: { ...env, ...bad }, reset }));
  }
  assert.equal(f.calls.length, 0);
});

test('project aliases and CB spaces fail preflight before any writes', async (t) => {
  const f = await fixture(t);
  f.override((call) => call.path.startsWith('/rest/api/3/project/') ? response({ key: 'CB' }) : undefined);
  await assert.rejects(f.execute(), /project/i);
  assert.ok(f.calls.every((call) => call.method === 'GET'));
  f.override((call) => call.path === '/wiki/api/v2/spaces' ? response({ results: [{ key: 'cb', id: '90' }] }) : undefined);
  await assert.rejects(f.execute(), /space/i);
  assert.ok(f.calls.every((call) => call.method === 'GET'));
});

test('reset refuses moved or changed objects and mismatched manifests without deleting', async (t) => {
  const f = await fixture(t);
  await f.execute();
  f.issues.get('101').fields.project.key = 'CB';
  await assert.rejects(f.execute({ reset: true }), /changed/);
  assert.equal(f.calls.filter((call) => call.method === 'DELETE').length, 0);
  f.issues.get('101').fields.project.key = 'DEMO60';
  f.override((call) => call.path === '/wiki/api/v2/pages/200' ? response({ id: '200', spaceId: '999', title: '[Context Brief 60s demo] Customer onboarding spec' }) : undefined);
  await assert.rejects(f.execute({ reset: true }), /changed/);
  assert.equal(f.calls.filter((call) => call.method === 'DELETE').length, 0);
  const data = JSON.parse(await readFile(f.manifestPath, 'utf8'));
  data.issues[0].key = 'CB-1';
  await writeFile(f.manifestPath, JSON.stringify(data));
  const count = f.calls.length;
  await assert.rejects(f.execute({ reset: true }), /manifest/i);
  assert.equal(f.calls.length, count);
});

test('resuming a checkpoint checks for moves into CB and creates only missing links', async (t) => {
  const f = await fixture(t);
  await f.execute();
  const data = JSON.parse(await readFile(f.manifestPath, 'utf8'));
  data.complete = false;
  data.links = [];
  await writeFile(f.manifestPath, JSON.stringify(data));
  f.issues.get('101').fields.project.key = 'CB';
  const start = f.calls.length;
  await assert.rejects(f.execute(), /changed/);
  assert.ok(f.calls.slice(start).every((call) => call.method === 'GET'));
  f.issues.get('101').fields.project.key = 'DEMO60';
  const next = f.calls.length;
  await f.execute();
  const posts = f.calls.slice(next).filter((call) => call.method === 'POST');
  assert.equal(posts.length, 2);
  assert.ok(posts.every((call) => call.path === '/rest/api/3/issueLink'));
});

test('a checkpointed partial reset can be resumed, but not seeded', async (t) => {
  const f = await fixture(t);
  await f.execute();
  const data = JSON.parse(await readFile(f.manifestPath, 'utf8'));
  data.phase = 'reset';
  data.page = null;
  data.issues.pop();
  f.issues.delete('102');
  await writeFile(f.manifestPath, JSON.stringify(data));
  await assert.rejects(f.execute(), /reset is incomplete/i);
  const start = f.calls.length;
  await f.execute({ reset: true });
  assert.deepEqual(f.calls.slice(start).filter((call) => call.method === 'DELETE').map((call) => call.path),
    ['/rest/api/3/issue/101', '/rest/api/3/issue/100']);
});

test('a failed reset stops subsequent deletes and blocks automatic retries', async (t) => {
  const f = await fixture(t);
  await f.execute();
  f.override((call) => call.method === 'DELETE' && call.path === '/rest/api/3/issue/102'
    ? response({ error: 'secret-token' }, 403) : undefined);
  await assert.rejects(f.execute({ reset: true }), /HTTP 403/);
  assert.deepEqual(f.calls.filter((call) => call.method === 'DELETE').map((call) => call.path),
    ['/wiki/api/v2/pages/200', '/rest/api/3/issue/102']);
  const data = JSON.parse(await readFile(f.manifestPath, 'utf8'));
  assert.equal(data.phase, 'reset');
  assert.equal(data.pending, 'delete issue');
  const count = f.calls.length;
  await assert.rejects(f.execute({ reset: true }), /uncertain write/);
  assert.equal(f.calls.length, count);
});

test('ambiguous writes fail closed with no credentials or response body in errors', async (t) => {
  const f = await fixture(t);
  f.override((call) => call.method === 'POST' && call.path === '/rest/api/3/issue'
    ? response({ error: 'secret-token' }, 403) : undefined);
  await assert.rejects(f.execute(), (error) => {
    assert.match(error.message, /HTTP 403/);
    assert.doesNotMatch(error.message, /secret-token/);
    return true;
  });
  assert.equal(JSON.parse(await readFile(f.manifestPath, 'utf8')).pending, 'create issue');
  const count = f.calls.length;
  await assert.rejects(f.execute(), /uncertain write/);
  await assert.rejects(f.execute({ reset: true }), /uncertain write/);
  assert.equal(f.calls.length, count);
});

test('missing link type and network failures never leak secrets or retry writes', async (t) => {
  const f = await fixture(t);
  f.override((call) => call.path === '/rest/api/3/issueLinkType' ? response({ issueLinkTypes: [] }) : undefined);
  await assert.rejects(f.execute(), /relates to/);
  assert.ok(f.calls.every((call) => call.method === 'GET'));
  f.override((call) => {
    if (call.path === '/rest/api/3/issue' && call.method === 'POST') throw new Error('secret-token');
    return undefined;
  });
  await assert.rejects(f.execute(), (error) => /network error/.test(error.message) && !error.message.includes('secret-token'));
  assert.equal(f.calls.filter((call) => call.path === '/rest/api/3/issue' && call.method === 'POST').length, 1);
});

test('invalid JSON after a write is uncertain and cannot be retried', async (t) => {
  const f = await fixture(t);
  f.override((call) => call.method === 'POST' && call.path === '/rest/api/3/issue'
    ? { ok: true, status: 201, text: async () => 'secret-token not JSON' } : undefined);
  await assert.rejects(f.execute(), (error) => /invalid response/.test(error.message) && !error.message.includes('secret-token'));
  await assert.rejects(f.execute(), /uncertain write/);
  assert.equal(f.calls.filter((call) => call.method === 'POST').length, 1);
});

test('a concurrent or stale lock fails closed without any request', async (t) => {
  const f = await fixture(t);
  await writeFile(`${f.manifestPath}.lock`, '');
  await assert.rejects(f.execute(), /locked/);
  assert.equal(f.calls.length, 0);
});

test('missing manifest refuses existing marked issues or pages without creating a journal', async (t) => {
  for (const kind of ['issue', 'page']) {
    const f = await fixture(t);
    f.override((call) => {
      if (kind === 'issue' && call.path === '/rest/api/3/search/jql') {
        return response({ issues: [{ id: '999', key: 'DEMO60-99', fields: { summary: '[Context Brief 60s demo] Other' } }], isLast: true });
      }
      if (kind === 'page' && call.path === '/wiki/rest/api/content/search') {
        return response({ results: [{ id: '999', title: 'Someone else [context brief 60S demo] notes' }], _links: {} });
      }
      return undefined;
    });
    await assert.rejects(f.execute(), /marker/i);
    assert.ok(f.calls.every((call) => call.method === 'GET'));
    await assert.rejects(readFile(f.manifestPath), { code: 'ENOENT' });
  }
});

test('partial manifest never adopts an unrecorded marked issue or page', async (t) => {
  for (const kind of ['issue', 'page']) {
    const f = await fixture(t);
    await f.execute();
    const data = JSON.parse(await readFile(f.manifestPath, 'utf8'));
    data.complete = false;
    data.comments = []; data.remoteLinks = []; data.links = [];
    data.page = null;
    if (kind === 'issue') data.issues.pop();
    await writeFile(f.manifestPath, JSON.stringify(data));
    const start = f.calls.length;
    await assert.rejects(f.execute(), /marker/i);
    assert.ok(f.calls.slice(start).every((call) => call.method === 'GET'));
    assert.deepEqual(JSON.parse(await readFile(f.manifestPath, 'utf8')), data);
  }
});

test('a safe partial manifest resumes only missing objects', async (t) => {
  const f = await fixture(t);
  await f.execute();
  const data = JSON.parse(await readFile(f.manifestPath, 'utf8'));
  data.complete = false; data.page = null;
  data.issues.splice(1); data.comments = []; data.remoteLinks = []; data.links = [];
  f.issues.delete('101'); f.issues.delete('102');
  await writeFile(f.manifestPath, JSON.stringify(data));
  f.override((call) => call.path === '/wiki/rest/api/content/search' ? response({ results: [], _links: {} }) : undefined);
  const start = f.calls.length;
  await f.execute();
  const calls = f.calls.slice(start);
  assert.equal(calls.filter((call) => call.method === 'POST' && call.path === '/rest/api/3/issue').length, 2);
  assert.equal(calls.filter((call) => call.method === 'POST' && call.path === '/wiki/api/v2/pages').length, 1);
});

test('searches use the configured target and inspect every result page', async (t) => {
  const target = { ...env, JIRA_PROJECT_KEY: 'demo_2', CONFLUENCE_SPACE_KEY: 'docs_2' };
  for (const kind of ['issue', 'page']) {
    const f = await fixture(t, target);
    f.override((call) => {
      const params = new URL(call.url).searchParams;
      if (call.path === '/rest/api/3/search/jql') {
        assert.match(params.get('jql'), /project\s*=\s*"DEMO_2"/i);
        if (kind === 'issue') return params.has('nextPageToken')
          ? response({ issues: [{ id: '999', key: 'DEMO_2-99', fields: { summary: '[Context Brief 60s demo] extra' } }], isLast: true })
          : response({ issues: [{ id: '998', key: 'DEMO_2-98', fields: { summary: 'unrelated' } }], nextPageToken: 'next-issue' });
      }
      if (call.path === '/wiki/rest/api/content/search') {
        assert.match(params.get('cql'), /space\s*=\s*"DOCS_2"/i);
        if (kind === 'page') return params.has('cursor')
          ? response({ results: [{ id: '999', title: '[Context Brief 60s demo] extra' }], _links: {} })
          : response({ results: [{ id: '998', title: 'unrelated' }], _links: { next: '/rest/api/content/search?cursor=next-page' } });
      }
      return undefined;
    });
    await assert.rejects(f.execute(), /marker/i);
    assert.ok(f.calls.every((call) => call.method === 'GET'));
    assert.equal(f.calls.filter((call) => call.path === (kind === 'issue' ? '/rest/api/3/search/jql' : '/wiki/rest/api/content/search')).length, 2);
  }
});

test('search failures, malformed responses, and unsafe pagination fail closed without leaking details', async (t) => {
  for (const [path, result] of [
    ['/rest/api/3/search/jql', response({ secret: 'secret-token' }, 403)],
    ['/rest/api/3/search/jql', response({ issues: [], isLast: false })],
    ['/rest/api/3/search/jql', response({ issues: [{ id: '123' }], isLast: true })],
    ['/wiki/rest/api/content/search', response({ results: [], _links: { next: 'https://evil.example/rest/api/content/search?cursor=x' } })],
    ['/wiki/rest/api/content/search', response({ results: [{ id: '123' }], _links: {} })],
    ['/wiki/rest/api/content/search', { ok: true, status: 200, text: async () => 'secret-token' }],
  ]) {
    const f = await fixture(t);
    f.override((call) => call.path === path ? result : undefined);
    await assert.rejects(f.execute(), (error) => !error.message.includes('secret-token'));
    assert.ok(f.calls.every((call) => call.method === 'GET'));
    await assert.rejects(readFile(f.manifestPath), { code: 'ENOENT' });
  }
});

test('pagination can complete with owned and unrelated objects before resuming', async (t) => {
  const f = await fixture(t);
  await f.execute();
  const data = JSON.parse(await readFile(f.manifestPath, 'utf8'));
  data.complete = false; data.links = [];
  await writeFile(f.manifestPath, JSON.stringify(data));
  f.override((call) => {
    const params = new URL(call.url).searchParams;
    if (call.path === '/rest/api/3/search/jql') return params.has('nextPageToken')
      ? response({ issues: [...f.issues.values()].slice(1), isLast: true })
      : response({ issues: [f.issues.get('100'), { id: '999', key: 'DEMO60-99', fields: { summary: 'unrelated' } }], nextPageToken: 'next' });
    if (call.path === '/wiki/rest/api/content/search') return params.has('cursor')
      ? response({ results: [{ id: '200', title: data.page.title }], _links: {} })
      : response({ results: [{ id: '999', title: 'unrelated' }], _links: { next: '/wiki/rest/api/content/search?cursor=next' } });
    return undefined;
  });
  const start = f.calls.length;
  await f.execute();
  const calls = f.calls.slice(start);
  assert.equal(calls.filter((call) => call.path === '/rest/api/3/search/jql').length, 2);
  assert.equal(calls.filter((call) => call.path === '/wiki/rest/api/content/search').length, 2);
  assert.deepEqual(calls.filter((call) => call.method === 'POST').map((call) => call.path), ['/rest/api/3/issueLink', '/rest/api/3/issueLink']);
});

test('a later search page error or repeated token leaves a partial journal untouched', async (t) => {
  for (const kind of ['jira-error', 'jira-repeat', 'confluence-error', 'confluence-repeat']) {
    const f = await fixture(t);
    await f.execute();
    const data = JSON.parse(await readFile(f.manifestPath, 'utf8'));
    data.complete = false; data.links = [];
    await writeFile(f.manifestPath, JSON.stringify(data));
    f.override((call) => {
      const params = new URL(call.url).searchParams;
      if (kind.startsWith('jira') && call.path === '/rest/api/3/search/jql') {
        if (kind === 'jira-error' && params.has('nextPageToken')) return response({ message: 'secret-token' }, 503);
        return response({ issues: [], nextPageToken: 'repeated' });
      }
      if (kind.startsWith('confluence') && call.path === '/wiki/rest/api/content/search') {
        if (kind === 'confluence-error' && params.has('cursor')) throw new Error('secret-token');
        return response({ results: [], _links: { next: '/rest/api/content/search?cursor=repeated' } });
      }
      return undefined;
    });
    const start = f.calls.length;
    await assert.rejects(f.execute(), (error) => !error.message.includes('secret-token'));
    assert.ok(f.calls.slice(start).every((call) => call.method === 'GET'));
    assert.deepEqual(JSON.parse(await readFile(f.manifestPath, 'utf8')), data);
  }
});

test('both script and tests pass node syntax checking', () => {
  for (const file of ['scripts/seed-demo-60s.mjs', 'tests/seed-demo-60s.test.mjs']) {
    const result = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
  }
});