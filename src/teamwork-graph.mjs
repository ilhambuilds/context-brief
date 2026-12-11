// Curated TWG queries do not need a registered Cypher query. The public schema
// documents JiraWorkItem.assignee as User, but does not guarantee which User
// implementations expose accountId. Inspect the site's schema rather than
// guessing an inline fragment that could make every request fail validation.
const inspectUser = `query contextbrief_inspectUserTypes {
  user: __type(name: "User") {
    kind
    fields { name }
    possibleTypes { name }
  }
}`;

function identitySelection(type) {
  if (type?.fields?.some((field) => field.name === 'accountId')) return 'accountId';
  if (type?.kind === 'INTERFACE' && type.possibleTypes?.some((item) => item.name === 'AtlassianUser')) {
    return '... on AtlassianUser { accountId }';
  }
  throw new Error('The Teamwork Graph User schema does not expose a documented Atlassian account ID.');
}

async function graphJson(requestGraph, query, variables, operationName) {
  // Forge forwards its third argument as the GraphQL operationName field.
  // Keep it identical to the named operation in the query sent to TWG.
  const response = await requestGraph(query, variables, operationName);
  if (!response.ok) throw new Error(`Teamwork Graph request failed (HTTP ${response.status}).`);
  const result = await response.json();
  if (result.errors?.length) {
    throw new Error(`Teamwork Graph error: ${result.errors.map((error) => error.message || 'Unknown GraphQL error').join('; ')}`);
  }
  if (!result.data) throw new Error('Teamwork Graph returned no data.');
  return result.data;
}

export async function loadProjectAssignments(requestGraph, cloudId, projectId) {
  // Both IDs come from Forge context/Jira rather than the browser payload.
  // Reject invalid identifiers before constructing a JiraSpace ARI.
  if (typeof cloudId !== 'string' || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(cloudId)
      || typeof projectId !== 'string' || !/^\d+$/.test(projectId)) {
    throw new Error('The project ID or Forge cloud ID is unavailable.');
  }
  const schema = await graphJson(requestGraph, inspectUser, {}, 'contextbrief_inspectUserTypes');
  const identity = identitySelection(schema.user);
  const query = `query contextbrief_projectWorkItems($spaceAri: ID!, $after: String) {
    jiraSpaceWorkItems(spaceAri: $spaceAri, first: 25, after: $after) {
      edges { node { __typename ... on JiraWorkItem {
        key summary status { name } assignee { name ${identity} }
      } } }
      pageInfo { hasNextPage endCursor }
    }
  }`;
  const spaceAri = `ari:cloud:jira:${cloudId}:project/${projectId}`;
  const items = [];
  const cursors = new Set();
  let after = null;
  for (let page = 0; page < 20; page += 1) {
    const data = await graphJson(requestGraph, query, { spaceAri, after }, 'contextbrief_projectWorkItems');
    const connection = data.jiraSpaceWorkItems;
    if (!connection || !Array.isArray(connection.edges) || !connection.pageInfo) {
      throw new Error('Teamwork Graph returned an incomplete project work item connection.');
    }
    for (const edge of connection.edges) {
      const item = edge?.node;
      if (!item || item.__typename !== 'JiraWorkItem' || !item.key) {
        throw new Error('Teamwork Graph returned an unsupported project work item.');
      }
      if (!item.assignee) continue;
      if (!item.assignee.accountId) throw new Error('Teamwork Graph did not return an account ID for an assigned user.');
      items.push({
        key: item.key, summary: item.summary || 'Summary unavailable',
        status: item.status?.name || 'Unknown', category: '',
        assignee: { accountId: item.assignee.accountId, displayName: item.assignee.name || null },
      });
    }
    if (!connection.pageInfo.hasNextPage) return { items, truncated: false };
    after = connection.pageInfo.endCursor;
    if (!after || cursors.has(after)) throw new Error('Teamwork Graph pagination returned an invalid cursor.');
    cursors.add(after);
  }
  // Bound execution time and response size for unusually large projects.
  return { items, truncated: true };
}