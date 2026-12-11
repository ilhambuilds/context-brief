import {
  loadDecisions, loadIssue, loadRelated, loadSpecs, searchConfluencePages,
} from './frontend/main-ui-kit/brief-data.mjs';

// Rovo injects platform fields that are not documented in action schemas, and
// may add more over time. Rejecting those fields can break production calls.
// Tools only read and validate their declared inputs (issueKey, limit, query),
// so all other fields are inert. Site identity and authorized request functions
// come from the handler, never from untrusted metadata in the tool payload.
function validatePayload(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)
      || ![Object.prototype, null].includes(Object.getPrototypeOf(payload))) {
    throw new Error('Payload must be an object.');
  }
}

function validateIssueKey(key) {
  if (typeof key !== 'string' || key.length > 255 || !/^[A-Za-z][A-Za-z0-9_]*-\d+$/.test(key)) {
    throw new Error('A valid Jira issueKey is required.');
  }
  return key;
}

function validateLimit(limit) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 50) {
    throw new Error('limit must be an integer from 1 to 50.');
  }
  return limit;
}

function identity(assignee) {
  if (!assignee) return null;
  // Return only the identity needed by the tools, not unrelated profile data
  // that Jira may include in a user object, such as an email address.
  return { accountId: assignee.accountId || null, displayName: assignee.displayName || null };
}

function relatedRows(items) {
  return items.map((item) => ({ ...item, assignee: identity(item.assignee) }));
}

export function createTools({ requestJira, requestConfluence, siteUrl } = {}) {
  if (typeof requestJira !== 'function' || typeof requestConfluence !== 'function') {
    throw new Error('Both Jira and Confluence request adapters are required.');
  }
  let origin;
  try {
    if (typeof siteUrl !== 'string') throw new Error('Invalid site URL');
    const url = new URL(siteUrl);
    if (url.protocol !== 'https:' || url.username || url.password) throw new Error('Invalid site URL');
    origin = url.origin;
  } catch {
    throw new Error('A valid HTTPS siteUrl is required.');
  }

  return {
    async getIssueBrief(payload) {
      validatePayload(payload);
      const key = validateIssueKey(payload.issueKey);
      // The issue is essential; if Jira denies it, throw rather than returning
      // an apparently successful brief for an issue the caller cannot read.
      const issue = await loadIssue(requestJira, key);
      const fields = issue.fields || {};
      const warnings = [];
      if (!Object.hasOwn(fields, 'assignee')) warnings.push('Issue assignee was not returned by Jira.');

      // These sources are independent. Retain the issue and the successful
      // section if either API is unavailable, and use null for unavailable
      // sections so an error is not confused with an empty result.
      const [specs, decisions] = await Promise.allSettled([
        loadSpecs(requestJira, requestConfluence, key, origin),
        loadDecisions(requestJira, key, { allowPartial: true }),
      ]);
      if (specs.status === 'rejected') warnings.push(`Specs unavailable: ${specs.reason?.message || String(specs.reason)}`);
      else if (specs.value.warning) warnings.push(specs.value.warning);
      if (decisions.status === 'rejected') warnings.push(`Decisions unavailable: ${decisions.reason?.message || String(decisions.reason)}`);
      else if (decisions.value.warning) warnings.push(decisions.value.warning);

      return {
        issue: {
          key: issue.key, summary: fields.summary ?? null, status: fields.status?.name ?? null,
          priority: fields.priority?.name ?? null, dueDate: fields.duedate ?? null,
          assignee: identity(fields.assignee), url: `${origin}/browse/${encodeURIComponent(issue.key)}`,
        },
        specs: specs.status === 'fulfilled' ? specs.value.items : null,
        specsDescription: 'Confluence pages can be explicit remote links or issue-key mentions; mentions are not necessarily linked.',
        decisions: decisions.status === 'fulfilled' ? decisions.value.items : null,
        decisionsDescription: 'Recent comments matched by a decision-keyword heuristic; they are not verified decisions.',
        warnings,
      };
    },

    async listRelatedIssues(payload) {
      validatePayload(payload);
      const key = validateIssueKey(payload.issueKey);
      const limit = Object.hasOwn(payload, 'limit') ? validateLimit(payload.limit) : 10;
      const issue = await loadIssue(requestJira, key);
      const result = await loadRelated(requestJira, issue, origin, limit);
      return {
        issueKey: key, items: relatedRows(result.items), limit,
        description: 'Linked issues first, then siblings and recently updated project issues; project results are not necessarily explicitly linked.',
        warnings: result.warning ? [result.warning] : [],
      };
    },

    async findOwner(payload) {
      validatePayload(payload);
      const key = validateIssueKey(payload.issueKey);
      const issue = await loadIssue(requestJira, key);
      const fields = issue.fields || {};
      const assignee = identity(fields.assignee);
      const warnings = [];
      if (!Object.hasOwn(fields, 'assignee')) warnings.push('Issue assignee was not returned by Jira.');
      if (assignee && !assignee.accountId) warnings.push('Assignee accountId is unavailable; related assignments cannot be matched reliably.');
      let relatedIssues = !Object.hasOwn(fields, 'assignee') || (assignee && !assignee.accountId) ? null : [];
      if (assignee?.accountId) {
        const result = await loadRelated(requestJira, issue, origin, 50);
        relatedIssues = relatedRows(result.items.filter((item) => item.assignee?.accountId === assignee.accountId));
        if (result.warning) warnings.push(result.warning);
      }
      return {
        issueKey: key, assignee, relatedIssues,
        description: 'Matches accountId among up to 50 linked, sibling and recent project issues; this is not a complete list of the person’s work.',
        warnings,
      };
    },

    async searchConfluenceSpec(payload) {
      validatePayload(payload);
      if (typeof payload.query !== 'string' || !payload.query.trim() || payload.query.length > 500
          || /[\u0000-\u001f\u007f-\u009f]/.test(payload.query) || !payload.query.isWellFormed()) {
        throw new Error('query must be well-formed non-empty text of at most 500 characters without control characters.');
      }
      const issueKey = Object.hasOwn(payload, 'issueKey') ? validateIssueKey(payload.issueKey) : null;
      // Both conditions are text searches, not proof of an explicit Jira link.
      // The user's query is always present; an issue key only narrows it.
      const result = await searchConfluencePages(requestConfluence, payload.query.trim(), issueKey, origin);
      return {
        query: payload.query.trim(), issueKey, items: result.items,
        searchDescription: 'Searches page text for the query; an optional issue key narrows the search by requiring a mention, not an explicit link. Up to 50 results.',
        warnings: result.warning ? [result.warning] : [],
      };
    },
  };
}