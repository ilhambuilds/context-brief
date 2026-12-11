// This module contains no Forge-specific imports. The UI passes in bridge functions,
// which makes each API request run with the current user's product permissions and
// also lets us exercise the data transformations with Node's built-in test runner.
async function getJson(request, path, options) {
  const response = await request(path, options);
  if (!response.ok) {
    throw new Error(`Request failed (HTTP ${response.status}). Check product access and permissions.`);
  }
  return response.json();
}

function safeKey(key) {
  if (typeof key !== 'string' || !/^[A-Za-z][A-Za-z0-9_]*-\d+$/.test(key)) {
    throw new Error('The Jira issue key is unavailable or invalid.');
  }
  return key;
}

function cleanText(value) {
  // Confluence search returns an HTML-highlighted excerpt. Render it as plain
  // text, never as HTML supplied by another user or by a remote link.
  return String(value || '').replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"').replace(/&#39;/gi, "'")
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ').trim();
}

function excerpt(value) {
  const text = cleanText(value);
  return text.length > 200 ? `${text.slice(0, 197).trimEnd()}...` : text;
}

function adfText(node) {
  if (typeof node === 'string') return node;
  if (!node || typeof node !== 'object') return '';
  if (node.type === 'text') return node.text || '';
  if (node.type === 'hardBreak') return ' ';
  return (node.content || []).map(adfText).join(' ');
}

function normalizeIssue(issue, siteUrl) {
  const fields = issue.fields || {};
  return {
    key: issue.key,
    summary: fields.summary || 'Summary unavailable',
    status: fields.status?.name || 'Unknown',
    category: fields.status?.statusCategory?.key || '',
    assignee: fields.assignee || null,
    url: `${siteUrl.replace(/\/$/, '')}/browse/${encodeURIComponent(issue.key)}`,
  };
}

// Only create a navigable source link when the host product supplied an HTTPS
// site URL. A missing or malformed source is represented as null in the UI.
function issueUrl(siteUrl, issueKey) {
  try {
    const url = new URL(siteUrl);
    if (url.protocol !== 'https:' || url.username || url.password) return null;
    return `${url.origin}/browse/${encodeURIComponent(safeKey(issueKey))}`;
  } catch {
    return null;
  }
}

export async function loadIssue(requestJira, issueKey) {
  const key = safeKey(issueKey);
  const fields = 'summary,status,priority,duedate,updated,subtasks,assignee,issuelinks,project,parent,issuetype';
  return getJson(requestJira, `/rest/api/3/issue/${encodeURIComponent(key)}?fields=${fields}`);
}

export async function loadRelated(requestJira, issue, siteUrl, limit = 10) {
  // The existing panel calls this with three arguments and historically asks
  // Jira for pages of 50. Keep that request size for the panel; callers that
  // supply a limit can use smaller pages without fetching unnecessary rows.
  const panelDefault = arguments.length < 4;
  if (!Number.isInteger(limit) || limit < 1 || limit > 50) {
    throw new Error('Related issue limit must be an integer from 1 to 50.');
  }
  const key = safeKey(issue.key);
  const linkedKeys = new Set([key]);
  const linked = (issue.fields?.issuelinks || [])
    .map((link) => link.inwardIssue || link.outwardIssue)
    .filter((item) => {
      if (!item?.key || linkedKeys.has(item.key) || linkedKeys.size > limit) return false;
      linkedKeys.add(item.key);
      return true;
    });
  const warnings = [];

  // Jira's embedded issue links can omit assignees. Fetch only incomplete
  // linked issues, keeping their original order and retaining partial data if
  // the user cannot read a linked issue in full.
  const completed = await Promise.all(linked.map(async (item) => {
    if (item.fields && Object.hasOwn(item.fields, 'assignee')) return item;
    try {
      const linkedKey = safeKey(item.key);
      return await getJson(requestJira, `/rest/api/3/issue/${encodeURIComponent(linkedKey)}?fields=summary,status,assignee`);
    } catch (error) {
      warnings.push(`Some linked issue details are unavailable: ${error.message}`);
      return item;
    }
  }));

  const rows = [];
  const seen = new Set([key]);
  const add = (item) => {
    if (!item?.key || seen.has(item.key) || rows.length >= limit) return;
    seen.add(item.key);
    if (!item.fields || !Object.hasOwn(item.fields, 'assignee')) {
      warnings.push('Some related issue assignees were not returned by Jira.');
    }
    rows.push(normalizeIssue(item, siteUrl));
  };
  completed.forEach(add);

  // Search siblings within the same parent first, then fill remaining slots
  // with recently updated project issues. Enhanced search is eventually
  // consistent, so directly linked issues above always take precedence.
  const parent = issue.fields?.parent?.key;
  const project = issue.fields?.project?.key;
  const searches = [];
  if (parent) searches.push(`parent = "${safeKey(parent)}" ORDER BY updated DESC`);
  if (project && /^[A-Za-z][A-Za-z0-9_]*$/.test(project)) {
    searches.push(`project = "${project}" ORDER BY updated DESC`);
  }
  if (searches.length === 0 && rows.length < limit) warnings.push('Project or parent information is unavailable.');
  for (const jql of searches) {
    if (rows.length >= limit) break;
    try {
      // Include room for already-seen issues, but never request more than Jira's
      // normal 50-result page. Follow cursors only while more rows are needed.
      let nextPageToken;
      const tokens = new Set();
      do {
        const body = { jql, maxResults: panelDefault ? 50 : Math.min(50, limit + seen.size), fields: ['summary', 'status', 'assignee'] };
        if (nextPageToken) body.nextPageToken = nextPageToken;
        const result = await getJson(requestJira, '/rest/api/3/search/jql', {
          method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        (result.issues || []).forEach(add);
        nextPageToken = result.nextPageToken;
        if (!nextPageToken) break;
        if (tokens.has(nextPageToken) || tokens.size >= 49) {
          if (rows.length < limit) warnings.push('Related issue search pagination was incomplete.');
          break;
        }
        tokens.add(nextPageToken);
      } while (rows.length < limit);
    } catch (error) {
      warnings.push(`Related issue search is unavailable: ${error.message}`);
    }
  }
  return { items: rows, warning: warnings.length ? [...new Set(warnings)].join(' ') : null };
}

export async function loadDecisions(requestJira, issueKey, { allowPartial = false, siteUrl } = {}) {
  const key = safeKey(issueKey);
  const items = [];
  let startAt = 0;
  let pagesRead = 0;
  let warning = null;
  // Jira sorts comments on the server, so paging until three matches are found
  // returns the latest matching decisions even on long discussion threads.
  while (items.length < 3) {
    let data;
    try {
      data = await getJson(requestJira, `/rest/api/3/issue/${encodeURIComponent(key)}/comment?orderBy=-created&startAt=${startAt}&maxResults=100`);
      pagesRead += 1;
    } catch (error) {
      if (!pagesRead || !allowPartial) throw error;
      warning = `Some older comments could not be checked: ${error.message}`;
      break;
    }
    const comments = data.comments || [];
    for (const comment of comments) {
      const text = cleanText(adfText(comment.body));
      // This is a deliberately transparent keyword heuristic, not AI or a
      // guarantee that every matching comment represents a real decision.
      if (/\b(decision|decided|agree(?:d|ment)?|approv(?:e|ed|al)|resolved|resolution)\b/i.test(text)) {
        // Jira comment IDs are numeric. Never construct a misleading deep link
        // when an ID or a trustworthy site URL was not returned.
        const id = /^\d+$/.test(String(comment.id ?? '')) ? String(comment.id) : null;
        const issueLink = issueUrl(siteUrl, key);
        items.push({
          id,
          url: id && issueLink ? `${issueLink}?focusedCommentId=${encodeURIComponent(id)}` : null,
          author: comment.author?.displayName || 'Unknown author',
          date: comment.created || '',
          excerpt: excerpt(text),
        });
        if (items.length === 3) break;
      }
    }
    startAt += comments.length;
    if (!comments.length || startAt >= data.total) break;
  }
  return warning ? { items, warning } : { items };
}

function confluenceUrl(value, siteUrl) {
  if (!value) return null;
  try {
    const origin = new URL(siteUrl).origin;
    // Search result paths can omit /wiki; absolute paths must not discard the
    // Confluence context. Only permit HTTPS URLs on this customer's site.
    const path = value.startsWith('/') && !value.startsWith('/wiki/') ? `/wiki${value}` : value;
    const url = new URL(path, `${origin}/wiki/`);
    return url.protocol === 'https:' && url.origin === origin && !url.username && !url.password && url.pathname.startsWith('/wiki/') ? url.href : null;
  } catch {
    return null;
  }
}

function linkedPageId(value, siteUrl) {
  const url = confluenceUrl(value, siteUrl);
  if (!url) return null;
  const parsed = new URL(url);
  return parsed.pathname.match(/\/pages\/(\d+)(?:\/|$)/)?.[1]
    || (/\/pages\/viewpage\.action$/.test(parsed.pathname) && /^\d+$/.test(parsed.searchParams.get('pageId') || '') ? parsed.searchParams.get('pageId') : null);
}

export async function loadSpecs(requestJira, requestConfluence, issueKey, siteUrl) {
  const key = safeKey(issueKey);
  const warnings = [];
  let links = [];
  try {
    links = await getJson(requestJira, `/rest/api/3/issue/${encodeURIComponent(key)}/remotelink`);
  } catch (error) {
    warnings.push(`Remote links are unavailable: ${error.message}`);
  }
  const pageIds = [...new Set(links.map((link) => linkedPageId(link.object?.url, siteUrl)).filter(Boolean))];
  const search = async (cql) => {
    try {
      return await getJson(requestConfluence, `/wiki/rest/api/search?cql=${encodeURIComponent(cql)}&limit=50&excerpt=highlight`);
    } catch (error) {
      // Preserve a preceding remote-link failure even when search also fails;
      // callers otherwise cannot explain why neither source was available.
      throw new Error([...warnings, `Confluence search is unavailable: ${error.message}`].join(' '));
    }
  };
  let results = [];
  // Resolve recognized remote page IDs with Confluence search rather than
  // displaying Jira's stored remote-link title as if it were authorized page
  // content. Search respects the current user's Confluence permissions.
  if (pageIds.length) {
    const linked = await search(`type = page AND id in (${pageIds.join(',')})`);
    results = linked.results || [];
    if (results.length < pageIds.length) warnings.push('Some linked pages were not found in the Confluence search index or are not accessible.');
  }
  if (!results.length) {
    const found = await search(`type = page AND text ~ "${key}"`);
    results = found.results || [];
  }
  const items = [];
  const seen = new Set();
  for (const result of results) {
    const url = confluenceUrl(result.url || result.content?._links?.webui, siteUrl);
    if (!url || seen.has(url)) continue;
    seen.add(url);
    items.push({ title: result.title || result.content?.title || 'Untitled page', url, excerpt: excerpt(result.excerpt) || 'No excerpt available.' });
  }
  return { items, warning: warnings.length ? warnings.join(' ') : null };
}

export async function searchConfluencePages(requestConfluence, query, issueKey, siteUrl) {
  // CQL has its own string syntax, separate from URL encoding. Escape the
  // backslash first so quotes in user text cannot terminate the CQL literal.
  const quote = (value) => `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
  const keyFilter = issueKey ? ` AND text ~ ${quote(safeKey(issueKey))}` : '';
  const cql = `type = page AND text ~ ${quote(query)}${keyFilter}`;
  const result = await getJson(requestConfluence, `/wiki/rest/api/search?cql=${encodeURIComponent(cql)}&limit=50&excerpt=highlight`);
  const items = [];
  const seen = new Set();
  let discarded = false;
  for (const page of result.results || []) {
    const url = confluenceUrl(page.url || page.content?._links?.webui, siteUrl);
    if (!url) {
      discarded = true;
      continue;
    }
    if (seen.has(url)) continue;
    seen.add(url);
    items.push({ title: page.title || page.content?.title || 'Untitled page', url, excerpt: excerpt(page.excerpt) || 'No excerpt available.' });
    if (items.length === 50) break;
  }
  return { items, warning: discarded ? 'Some search results had unsafe or unavailable URLs and were omitted.' : null };
}

export function buildPeople(issue, relatedItems, siteUrl) {
  const fields = issue.fields || {};
  return [{
    key: issue.key, summary: fields.summary || 'Summary unavailable',
    status: fields.status?.name || 'Unknown', category: fields.status?.statusCategory?.key || '',
    assignee: fields.assignee || null, url: issueUrl(siteUrl, issue.key),
  }, ...relatedItems];
}

export function buildSummary(issue) {
  const fields = issue.fields || {};
  const subtasks = fields.subtasks;
  let progress = 'Subtask progress is unavailable';
  if (Array.isArray(subtasks)) {
    if (!subtasks.length) progress = 'There are no subtasks';
    else if (subtasks.every((task) => task.fields?.status?.statusCategory?.key)) {
      const done = subtasks.filter((task) => task.fields.status.statusCategory.key === 'done').length;
      progress = `${done} of ${subtasks.length} subtasks are complete`;
    } else progress = `Completion status is unavailable for some of ${subtasks.length} subtasks`;
  }
  const updated = fields.updated ? String(fields.updated).slice(0, 10) : 'unavailable';
  return `Status: ${fields.status?.name || 'unknown'}. Priority: ${fields.priority?.name || 'not set'}. Due date: ${fields.duedate || 'not set'}. ${progress}. Last issue update: ${updated}.`;
}