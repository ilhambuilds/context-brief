import { randomUUID } from 'node:crypto';

// This is an operator-run Node script, not a Forge function. Basic authentication
// uses the operator's own Atlassian account and therefore its product permissions.
// Never print credentials, response bodies, or network error details: a server or
// proxy could echo sensitive request data in any of them.
const email = process.env.JIRA_EMAIL?.trim();
const token = process.env.JIRA_API_TOKEN;
const projectKey = process.env.JIRA_PROJECT_KEY?.trim();
const spaceKey = process.env.CONFLUENCE_SPACE_KEY?.trim();
const issueType = process.env.JIRA_ISSUE_TYPE?.trim() || 'Task';
const siteInput = process.env.JIRA_SITE_URL?.trim() || 'https://one-atlas-vjxe.atlassian.net';

// Only explicitly constructed errors may be printed. Unexpected exceptions can
// contain request or response data, so they receive a generic message instead.
class SafeError extends Error {}

// Keep the stories coherent across Jira and Confluence so the panel has useful
// relationships, decisions and actual searchable issue keys to display.
const themes = [
  {
    title: 'Customer onboarding',
    spec: 'Help new customers complete setup with clear progress and recovery guidance.',
    decision: 'Decision: keep onboarding steps short and allow customers to resume later.',
    issues: [
      'Map the onboarding journey',
      'Design the setup checklist',
      'Implement the welcome experience',
      'Add progress and recovery guidance',
      'Review onboarding accessibility',
    ],
  },
  {
    title: 'Search and discovery',
    spec: 'Make important project information easy to find and understand.',
    decision: 'Decision: prioritize relevant results and explain empty searches.',
    issues: [
      'Define search relevance criteria',
      'Design search results and filters',
      'Implement keyword search',
      'Add an empty search state',
      'Evaluate search with sample queries',
    ],
  },
  {
    title: 'Notifications',
    spec: 'Notify customers about meaningful changes without overwhelming them.',
    decision: 'Decision: group low-priority updates into a daily digest.',
    issues: [
      'Identify notification events',
      'Design notification preferences',
      'Implement notification delivery',
      'Create the daily digest',
      'Test notification opt-out behavior',
    ],
  },
  {
    title: 'Release readiness',
    spec: 'Prepare a reliable release with clear checks, ownership and rollback guidance.',
    decision: 'Decision: require a documented rollback plan before release.',
    issues: [
      'Define release acceptance criteria',
      'Prepare the release checklist',
      'Document the rollback procedure',
      'Run a release rehearsal',
      'Communicate the release plan',
    ],
  },
];

function configuration() {
  if (!email || !token || !projectKey || !spaceKey) {
    throw new SafeError('Set JIRA_EMAIL, JIRA_API_TOKEN, JIRA_PROJECT_KEY and CONFLUENCE_SPACE_KEY.');
  }
  if (email.includes(':') || /[\r\n]/.test(email) || /[\r\n]/.test(token)) {
    throw new SafeError('Invalid credentials format.');
  }
  if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(projectKey)) {
    throw new SafeError('JIRA_PROJECT_KEY must be a Jira project key.');
  }

  let url;
  try {
    url = new URL(siteInput);
  } catch {
    throw new SafeError('JIRA_SITE_URL must be an HTTPS Atlassian Cloud site origin.');
  }
  // Only send the Basic credential to a Cloud site origin, never to an arbitrary
  // URL, a URL with userinfo, or a redirect. Paths are constructed below.
  if (url.protocol !== 'https:' || !/^[a-z0-9-]+\.atlassian\.net$/i.test(url.hostname) ||
      url.username || url.password || url.port || url.pathname !== '/' || url.search || url.hash) {
    throw new SafeError('JIRA_SITE_URL must be an HTTPS Atlassian Cloud site origin.');
  }
  return { origin: url.origin, authorization: `Basic ${Buffer.from(`${email}:${token}`).toString('base64')}` };
}

// Jira API v3 descriptions and comments use Atlassian Document Format (ADF).
function document(text) {
  return { type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] };
}

// Confluence storage format is XHTML. Escape all text placed in the page body,
// including keys returned by Jira, rather than interpolating untrusted markup.
function escapeHtml(text) {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

async function main() {
  const { origin, authorization } = configuration();
  const runId = `${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID().slice(0, 8)}`;

  // POSTs are deliberately not retried: after a timeout the server may already
  // have created the object, and an automatic retry could create a duplicate.
  async function request(method, path, operation, body) {
    let response;
    try {
      response = await fetch(`${origin}${path}`, {
        method,
        headers: {
          Accept: 'application/json',
          Authorization: authorization,
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        redirect: 'error',
        signal: AbortSignal.timeout(30000),
      });
    } catch {
      throw new SafeError(`${operation}: network error, redirect, or timeout; a write may have succeeded.`);
    }
    if (!response.ok) {
      const hint = response.status === 429 ? ' Rate limited; wait before investigating.' : '';
      throw new SafeError(`${operation}: HTTP ${response.status}.${hint}`);
    }
    if (response.status === 204 || response.headers.get('content-length') === '0') return null;
    const text = await response.text();
    if (!text) return null;
    try {
      return JSON.parse(text);
    } catch {
      throw new SafeError(`${operation}: invalid JSON response; a write may have succeeded.`);
    }
  }

  // Read-only checks happen before the first write. A successful lookup does not
  // guarantee create permissions or that the project has no extra required fields.
  await request('GET', `/rest/api/3/project/${encodeURIComponent(projectKey)}`, 'Check Jira project');
  const spaces = await request('GET', `/wiki/api/v2/spaces?${new URLSearchParams({ keys: spaceKey })}`, 'Check Confluence space');
  const space = spaces?.results?.find((item) => item.key === spaceKey);
  if (!space?.id) throw new SafeError('Confluence space was not found or is not visible to this account.');
  const linkTypes = await request('GET', '/rest/api/3/issueLinkType', 'Check Jira issue link types');
  const relates = linkTypes?.issueLinkTypes?.find((item) =>
    item.name?.toLowerCase() === 'relates' ||
    (item.inward?.toLowerCase() === 'relates to' && item.outward?.toLowerCase() === 'relates to'));
  if (!relates?.id) {
    console.log('No "relates to" link type found; Jira issue links will be omitted.');
  }

  console.log(`Starting demo seed ${runId}. Created items are listed below for review or manual cleanup.`);
  for (const theme of themes) {
    theme.keys = [];
    for (const summary of theme.issues) {
      const issue = await request('POST', '/rest/api/3/issue', 'Create Jira issue', {
        fields: {
          project: { key: projectKey },
          issuetype: { name: issueType },
          summary: `[Context Brief demo] ${summary}`,
          description: document(`${theme.spec} Demo data for ${theme.title}; see the associated Confluence spec.`),
        },
      });
      if (typeof issue?.key !== 'string' || !/^[A-Za-z][A-Za-z0-9_]*-\d+$/.test(issue.key)) {
        throw new SafeError('Create Jira issue: missing or invalid issue key; the issue may have been created.');
      }
      theme.keys.push(issue.key);
      console.log(`Created issue: ${origin}/browse/${issue.key}`);
    }
  }

  for (const theme of themes) {
    const title = `[Context Brief demo] ${theme.title} spec (${runId})`;
    const body = `<p>${escapeHtml(theme.spec)}</p><p>Related Jira issues:</p><ul>${theme.keys
      .map((key) => `<li>${escapeHtml(key)}</li>`).join('')}</ul><p>${escapeHtml(theme.decision)}</p>`;
    const page = await request('POST', '/wiki/api/v2/pages', 'Create Confluence page', {
      spaceId: String(space.id),
      status: 'current',
      title,
      body: { representation: 'storage', value: body },
    });
    if (!/^\d+$/.test(String(page?.id ?? ''))) {
      throw new SafeError('Create Confluence page: missing or invalid page ID; the page may have been created.');
    }
    // This stable Confluence URL does not depend on a returned, potentially
    // untrusted webui URL and works regardless of the page's title or space.
    const pageUrl = `${origin}/wiki/pages/viewpage.action?pageId=${page.id}`;
    console.log(`Created page: ${pageUrl}`);

    for (const [index, key] of theme.keys.entries()) {
      const issuePath = `/rest/api/3/issue/${encodeURIComponent(key)}`;
      await request('POST', `${issuePath}/remotelink`, `Link page to ${key}`, {
        object: { url: pageUrl, title },
      });
      await request('POST', `${issuePath}/comment`, `Add decision to ${key}`, {
        body: document(theme.decision),
      });
      if (index === 0) {
        // The first issue in each group has three decision comments, which makes
        // the panel's recent-decisions limit easy to inspect during the demo.
        for (const decision of [
          'Decision: review the related specification with the team before implementation.',
          'Decision: validate the outcome against the acceptance criteria before release.',
        ]) {
          await request('POST', `${issuePath}/comment`, `Add decision to ${key}`, { body: document(decision) });
        }
      }
      if (relates?.id && index > 0) {
        await request('POST', '/rest/api/3/issueLink', `Link ${theme.keys[0]} and ${key}`, {
          type: { id: String(relates.id) },
          outwardIssue: { key: theme.keys[0] },
          inwardIssue: { key },
        });
      }
    }
  }
  console.log('Seed complete: 20 Jira issues and 4 Confluence pages created.');
}

main().catch((error) => {
  console.error(error instanceof SafeError ? error.message : 'Unexpected error; no further details are printed to protect credentials.');
  console.error('Seed stopped. Some writes may already exist; inspect the listed items and the site before rerunning.');
  process.exitCode = 1;
});