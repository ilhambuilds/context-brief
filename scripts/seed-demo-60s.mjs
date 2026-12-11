import { open, readFile, unlink, writeFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';

// This operator-run script uses the operator's product permissions, not Forge
// app credentials. The journal is deliberately local and contains no secrets.
const defaultManifest = fileURLToPath(new URL('./demo-60s-manifest.json', import.meta.url));
const marker = '[Context Brief 60s demo]';
const summaries = ['Map the onboarding journey', 'Design the setup checklist', 'Implement the welcome experience']
  .map((text) => `${marker} ${text}`);
const title = `${marker} Customer onboarding spec`;
const decision = 'Decision: keep onboarding steps short and allow customers to resume later.';

class SafeError extends Error {}

function config(env) {
  const email = env.JIRA_EMAIL?.trim();
  const token = env.JIRA_API_TOKEN;
  const projectKey = (env.JIRA_PROJECT_KEY?.trim() || 'DEMO60').toUpperCase();
  const spaceKey = (env.CONFLUENCE_SPACE_KEY?.trim() || 'DEMO60').toUpperCase();
  const issueType = env.JIRA_ISSUE_TYPE?.trim() || 'Task';
  if (!email || !token || !env.JIRA_SITE_URL?.trim()) {
    throw new SafeError('Set JIRA_EMAIL, JIRA_API_TOKEN and JIRA_SITE_URL in the environment.');
  }
  if (email.includes(':') || /[\r\n]/.test(email) || /[\r\n]/.test(token)) {
    throw new SafeError('Invalid credentials format.');
  }
  if (!/^[A-Z][A-Z0-9_]*$/.test(projectKey) || !/^[A-Z0-9][A-Z0-9_]*$/.test(spaceKey)) {
    throw new SafeError('Invalid project or space key.');
  }
  if (projectKey === 'CB' || spaceKey === 'CB') throw new SafeError('Project and space CB are protected.');
  let url;
  try { url = new URL(env.JIRA_SITE_URL.trim()); } catch {
    throw new SafeError('JIRA_SITE_URL must be an HTTPS Atlassian Cloud site origin.');
  }
  if (url.protocol !== 'https:' || !/^[a-z0-9-]+\.atlassian\.net$/i.test(url.hostname) ||
      url.username || url.password || url.port || url.pathname !== '/' || url.search || url.hash) {
    throw new SafeError('JIRA_SITE_URL must be an HTTPS Atlassian Cloud site origin.');
  }
  return { origin: url.origin, projectKey, spaceKey, issueType,
    authorization: `Basic ${Buffer.from(`${email}:${token}`).toString('base64')}` };
}

function document(text) {
  return { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] };
}

function escapeHtml(text) {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function numericId(value) {
  return typeof value === 'string' && /^\d+$/.test(value);
}

// A damaged or edited journal must never become an arbitrary deletion list.
// Validate the whole journal before using any of its IDs in an API path.
function validateJournal(data, cfg) {
  const validIssue = (issue, index) => issue && numericId(issue.id) &&
    typeof issue.key === 'string' && new RegExp(`^${cfg.projectKey}-[0-9]+$`, 'i').test(issue.key) &&
    issue.summary === summaries[index];
  const validSteps = (steps, limit) => Array.isArray(steps) &&
    steps.every((value, index) => Number.isInteger(value) && value === index && value < limit);
  if (!data || data.version !== 1 || data.origin !== cfg.origin || data.projectKey !== cfg.projectKey ||
      data.spaceKey !== cfg.spaceKey || !numericId(data.spaceId) || !Array.isArray(data.issues) ||
      data.issues.length > 3 || !data.issues.every(validIssue) ||
      new Set(data.issues.map((item) => item.key.toUpperCase())).size !== data.issues.length ||
      new Set(data.issues.map((item) => item.id)).size !== data.issues.length ||
      !(data.page === null || (data.page && numericId(data.page.id) && data.page.title === title)) ||
      !validSteps(data.comments, 3) || !validSteps(data.remoteLinks, 3) || !validSteps(data.links, 2) ||
      !(data.pending === null || typeof data.pending === 'string') || typeof data.complete !== 'boolean' ||
      !['seed', 'reset'].includes(data.phase) ||
      (data.page && data.issues.length !== 3) ||
      (data.phase === 'seed' && ((data.comments.length || data.remoteLinks.length || data.links.length) && !data.page)) ||
      (data.phase === 'seed' && data.complete && (!data.page || data.comments.length !== 3 || data.remoteLinks.length !== 3 || data.links.length !== 2))) {
    throw new SafeError('Manifest is invalid or belongs to another target; no changes made.');
  }
}

async function loadJournal(path, cfg) {
  let text;
  try { text = await readFile(path, 'utf8'); } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw new SafeError('Cannot read the manifest; no changes made.');
  }
  let data;
  try { data = JSON.parse(text); } catch { throw new SafeError('Manifest is invalid; no changes made.'); }
  validateJournal(data, cfg);
  return data;
}

function client(cfg, fetchImpl) {
  return async (method, path, operation, body) => {
    const uncertainty = method === 'GET' ? '' : '; a write may have succeeded';
    let response;
    try {
      response = await fetchImpl(`${cfg.origin}${path}`, {
        method, redirect: 'error', signal: AbortSignal.timeout(30000),
        headers: { Accept: 'application/json', Authorization: cfg.authorization,
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch { throw new SafeError(`${operation}: network error, redirect or timeout${uncertainty}.`); }
    if (!response.ok) throw new SafeError(`${operation}: HTTP ${response.status}${uncertainty}.`);
    if (response.status === 204) return null;
    try {
      const text = await response.text();
      return text ? JSON.parse(text) : null;
    } catch { throw new SafeError(`${operation}: invalid response${uncertainty}.`); }
  };
}

async function preflight(request, cfg) {
  const project = await request('GET', `/rest/api/3/project/${encodeURIComponent(cfg.projectKey)}`, 'Check project');
  // Jira can resolve renamed keys. Never accept an alias pointing at CB or a
  // different project, even when the supplied environment key looked safe.
  if (typeof project?.key !== 'string' || project.key.toUpperCase() !== cfg.projectKey || project.key.toUpperCase() === 'CB') {
    throw new SafeError('Project lookup does not match the requested non-CB project.');
  }
  const spaces = await request('GET', `/wiki/api/v2/spaces?${new URLSearchParams({ keys: cfg.spaceKey })}`, 'Check space');
  const space = spaces?.results?.find((item) => typeof item.key === 'string' && item.key.toUpperCase() === cfg.spaceKey);
  if (!space || space.key.toUpperCase() === 'CB' || !numericId(String(space.id ?? ''))) {
    throw new SafeError('Requested non-CB space was not found or is not visible.');
  }
  return String(space.id);
}

// Search the whole target rather than searching for the bracketed marker text:
// Jira and Confluence text indexes can discard punctuation or tokenize phrases.
// Only exact journal identities are trusted; finding a marker is not ownership.
async function checkMarkers(request, cfg, journal) {
  const markerText = marker.toLowerCase();
  const ownedIssues = new Map((journal?.issues || []).map((item) => [item.id, item]));
  const jiraTokens = new Set();
  let token;
  for (let pageNumber = 0; pageNumber < 1000; pageNumber++) {
    const params = new URLSearchParams({ jql: `project = "${cfg.projectKey}"`, fields: 'summary', maxResults: '100' });
    if (token) params.set('nextPageToken', token);
    const result = await request('GET', `/rest/api/3/search/jql?${params}`, 'Search Jira markers');
    if (!Array.isArray(result?.issues) || (result.isLast !== undefined && typeof result.isLast !== 'boolean') ||
        (result.warningMessages !== undefined && (!Array.isArray(result.warningMessages) || result.warningMessages.length))) {
      throw new SafeError('Jira marker search returned an incomplete response; no changes made.');
    }
    for (const issue of result.issues) {
      if (!numericId(String(issue?.id ?? '')) || typeof issue.key !== 'string' || typeof issue.fields?.summary !== 'string') {
        throw new SafeError('Jira marker search returned an invalid issue; no changes made.');
      }
      if (issue.fields.summary.toLowerCase().includes(markerText)) {
        const owned = ownedIssues.get(String(issue.id));
        if (!owned || owned.key.toUpperCase() !== issue.key.toUpperCase() || owned.summary !== issue.fields.summary) {
          throw new SafeError('Unrecorded Jira marker found; inspect manually before continuing.');
        }
      }
    }
    if (result.isLast === true && !result.nextPageToken) break;
    if (result.isLast === true || typeof result.nextPageToken !== 'string' || !result.nextPageToken || jiraTokens.has(result.nextPageToken)) {
      throw new SafeError('Jira marker search pagination is incomplete; no changes made.');
    }
    token = result.nextPageToken;
    jiraTokens.add(token);
    if (pageNumber === 999) throw new SafeError('Jira marker search exceeded its page limit; no changes made.');
  }

  // Follow only the opaque cursor, never a server-provided URL. This preserves
  // the original target query and prevents forwarding credentials to another host.
  const cursors = new Set();
  let cursor;
  for (let pageNumber = 0; pageNumber < 1000; pageNumber++) {
    const params = new URLSearchParams({ cql: `space = "${cfg.spaceKey}" AND type = page`, limit: '100' });
    if (cursor) params.set('cursor', cursor);
    const result = await request('GET', `/wiki/rest/api/content/search?${params}`, 'Search Confluence markers');
    if (!Array.isArray(result?.results) || !result._links || typeof result._links !== 'object' || Array.isArray(result._links)) {
      throw new SafeError('Confluence marker search returned an incomplete response; no changes made.');
    }
    for (const page of result.results) {
      if (!numericId(String(page?.id ?? '')) || typeof page.title !== 'string') {
        throw new SafeError('Confluence marker search returned an invalid page; no changes made.');
      }
      if (page.title.toLowerCase().includes(markerText) &&
          (!journal?.page || journal.page.id !== String(page.id) || journal.page.title !== page.title)) {
        throw new SafeError('Unrecorded Confluence marker found; inspect manually before continuing.');
      }
    }
    if (result._links.next === undefined) break;
    let next;
    try { next = new URL(result._links.next, `${cfg.origin}/wiki`); } catch {
      throw new SafeError('Confluence marker search pagination is invalid; no changes made.');
    }
    const nextCursor = next.searchParams.get('cursor');
    if (typeof result._links.next !== 'string' || next.origin !== cfg.origin || next.username || next.password || next.hash ||
        !['/rest/api/content/search', '/wiki/rest/api/content/search'].includes(next.pathname) ||
        !nextCursor || next.searchParams.getAll('cursor').length !== 1 || cursors.has(nextCursor)) {
      throw new SafeError('Confluence marker search pagination is invalid; no changes made.');
    }
    cursor = nextCursor;
    cursors.add(cursor);
    if (pageNumber === 999) throw new SafeError('Confluence marker search exceeded its page limit; no changes made.');
  }
}

// Exported for offline tests: production CLI always uses the fixed manifest and
// global fetch. Tests inject their own fetch and a temporary journal path.
export async function run({ env = process.env, fetchImpl = globalThis.fetch, manifestPath = defaultManifest, reset = false } = {}) {
  const cfg = config(env);
  const request = client(cfg, fetchImpl);
  const lockPath = `${manifestPath}.lock`;
  let lock;
  try { lock = await open(lockPath, 'wx', 0o600); } catch {
    throw new SafeError('Manifest is locked or cannot be locked; check for another run.');
  }
  try {
    let journal = await loadJournal(manifestPath, cfg);
    if (journal && journal.pending !== null) {
      throw new SafeError('Manifest has an uncertain write; inspect and reconcile it manually before continuing.');
    }
    if (reset && !journal) return 'No manifest; nothing to reset.';
    if (!reset && journal?.phase === 'reset') throw new SafeError('Reset is incomplete; finish reset before seeding.');
    if (!reset && journal?.complete) return `Demo already seeded: ${cfg.origin}/browse/${journal.issues[0].key}`;

    const spaceId = await preflight(request, cfg);
    if (journal && journal.spaceId !== spaceId) throw new SafeError('Space ID changed; no changes made.');
    // Reset remains limited to recorded identities. Seed must also check for
    // foreign or orphaned marked objects before any new manifest or API write.
    if (!reset) await checkMarkers(request, cfg, journal);
    if (!journal) {
      journal = { version: 1, origin: cfg.origin, projectKey: cfg.projectKey, spaceKey: cfg.spaceKey,
        spaceId, issues: [], page: null, comments: [], remoteLinks: [], links: [], pending: null, complete: false, phase: 'seed' };
      // Exclusive creation avoids replacing an existing operator's manifest.
      await writeFile(manifestPath, JSON.stringify(journal, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    }
    const save = () => writeFile(manifestPath, JSON.stringify(journal, null, 2) + '\n', { mode: 0o600 });
    // Record intent BEFORE each write. If the process dies or the result is
    // ambiguous, refuse automatic retries and require human reconciliation.
    const write = async (label, action, record) => {
      journal.pending = label;
      await save();
      const result = await action();
      record(result);
      journal.pending = null;
      await save();
    };

    if (journal.issues.length || journal.page) {
      // Check recorded identities on both reset and seed resumption: an issue
      // may have moved into CB while an earlier seed was interrupted. Verify
      // everything before any more writes, not just before deletion.
      for (const item of journal.issues) {
        const issue = await request('GET', `/rest/api/3/issue/${item.id}?fields=project,summary`, 'Verify issue');
        if (String(issue?.id) !== item.id || issue?.key?.toUpperCase() !== item.key.toUpperCase() ||
            issue?.fields?.project?.key?.toUpperCase() !== cfg.projectKey || issue?.fields?.summary !== item.summary) {
          throw new SafeError('Issue identity, project or marker changed; no changes made.');
        }
      }
      if (journal.page) {
        const page = await request('GET', `/wiki/api/v2/pages/${journal.page.id}`, 'Verify page');
        if (String(page?.id) !== journal.page.id || String(page?.spaceId) !== spaceId || page?.title !== title) {
          throw new SafeError('Page identity, space or marker changed; no changes made.');
        }
      }
    }
    if (reset) {
      journal.phase = 'reset';
      await save();
      // Keep the journal on disk throughout deletion. An interrupted or failed
      // delete is intentionally treated as uncertain rather than blindly retried.
      if (journal.page) {
        await write('delete page', () => request('DELETE', `/wiki/api/v2/pages/${journal.page.id}`, 'Delete page'), () => { journal.page = null; });
      }
      for (const item of [...journal.issues].reverse()) {
        await write('delete issue', () => request('DELETE', `/rest/api/3/issue/${item.id}`, 'Delete issue'), () => { journal.issues.pop(); });
      }
      await unlink(manifestPath);
      return 'Demo reset; recorded page and issues deleted.';
    }

    const linkTypes = await request('GET', '/rest/api/3/issueLinkType', 'Check issue link types');
    const relates = linkTypes?.issueLinkTypes?.find((item) =>
      item.name?.toLowerCase() === 'relates' ||
      (item.inward?.toLowerCase() === 'relates to' && item.outward?.toLowerCase() === 'relates to'));
    if (!numericId(String(relates?.id ?? ''))) throw new SafeError('The relates to issue link type is unavailable.');
    while (journal.issues.length < summaries.length) {
      const summary = summaries[journal.issues.length];
      await write('create issue', () => request('POST', '/rest/api/3/issue', 'Create issue', {
        fields: { project: { key: cfg.projectKey }, issuetype: { name: cfg.issueType }, summary,
          description: document('Help new customers complete setup with clear progress and recovery guidance.') },
      }), (issue) => {
        const id = String(issue?.id ?? '');
        const key = issue?.key;
        if (!numericId(id) || typeof key !== 'string' || !new RegExp(`^${cfg.projectKey}-[0-9]+$`, 'i').test(key)) {
          throw new SafeError('Create issue returned an invalid identity; a write may have succeeded.');
        }
        journal.issues.push({ id, key, summary });
      });
    }
    if (!journal.page) {
      const body = `<p>Help new customers complete setup with clear progress and recovery guidance.</p><p>Related Jira issues:</p><ul>${journal.issues.map((item) => `<li>${escapeHtml(item.key)}</li>`).join('')}</ul><p>${escapeHtml(decision)}</p>`;
      await write('create page', () => request('POST', '/wiki/api/v2/pages', 'Create page', {
        spaceId, status: 'current', title, body: { representation: 'storage', value: body },
      }), (page) => {
        const id = String(page?.id ?? '');
        if (!numericId(id)) throw new SafeError('Create page returned an invalid identity; a write may have succeeded.');
        journal.page = { id, title };
      });
    }
    const pageUrl = `${cfg.origin}/wiki/pages/viewpage.action?pageId=${journal.page.id}`;
    for (let i = 0; i < journal.issues.length; i++) {
      const path = `/rest/api/3/issue/${journal.issues[i].id}`;
      if (!journal.remoteLinks.includes(i)) {
        await write('create remote link', () => request('POST', `${path}/remotelink`, 'Create remote link', {
          object: { url: pageUrl, title },
        }), () => journal.remoteLinks.push(i));
      }
      if (!journal.comments.includes(i)) {
        await write('create decision comment', () => request('POST', `${path}/comment`, 'Create decision comment', {
          body: document(decision),
        }), () => journal.comments.push(i));
      }
      if (i > 0 && !journal.links.includes(i - 1)) {
        await write('create issue link', () => request('POST', '/rest/api/3/issueLink', 'Create issue link', {
          type: { id: String(relates.id) }, outwardIssue: { key: journal.issues[0].key }, inwardIssue: { key: journal.issues[i].key },
        }), () => journal.links.push(i - 1));
      }
    }
    journal.complete = true;
    await save();
    return `Demo ready: ${cfg.origin}/browse/${journal.issues[0].key}`;
  } finally {
    await lock.close();
    await unlink(lockPath);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  if (args.length > 1 || (args.length === 1 && args[0] !== '--reset')) {
    console.error('Usage: node scripts/seed-demo-60s.mjs [--reset]');
    process.exitCode = 1;
  } else {
    run({ reset: args[0] === '--reset' }).then(console.log).catch((error) => {
      console.error(error instanceof SafeError ? error.message : 'Unexpected error; details withheld to protect credentials.');
      console.error('Stopped. Inspect the manifest and site before trying again.');
      process.exitCode = 1;
    });
  }
}