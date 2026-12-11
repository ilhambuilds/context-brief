import api, { assumeTrustedRoute, route } from '@forge/api';
import { createTools } from './mcp-core.mjs';

// The shared data functions construct fixed product REST paths and encode every
// dynamic value. They are also used by the UI bridge, which takes plain strings.
// Forge's backend requires a trusted route, so accept only those exact API path
// families here, never a URL supplied by an MCP caller.
function productPath(path, product) {
  const allowed = product === 'jira'
    ? /^\/rest\/api\/3\/(?:issue\/[A-Za-z][A-Za-z0-9_]*-\d+(?:\/comment|\/remotelink)?\?|issue\/[A-Za-z][A-Za-z0-9_]*-\d+\/remotelink$|search\/jql$)/
    : /^\/wiki\/rest\/api\/search\?/;
  if (typeof path !== 'string' || !allowed.test(path) || /[\r\n#]/.test(path)) {
    throw new Error('Unsupported product API path.');
  }
  return assumeTrustedRoute(path);
}

async function runTool(name, payload) {
  // asUser enforces the invoking user's Jira and Confluence permissions. Do not
  // silently retry asApp: that would expose data the caller may not be allowed
  // to see. Forge can surface a consent error if the user has not granted access.
  const user = api.asUser();
  const server = await user.requestJira(route`/rest/api/3/serverInfo`);
  if (!server.ok) throw new Error(`Jira site information is unavailable (HTTP ${server.status}).`);
  const { baseUrl } = await server.json();
  let siteUrl;
  try {
    const url = new URL(baseUrl);
    if (url.protocol !== 'https:' || url.username || url.password) throw new Error('Invalid site URL');
    siteUrl = url.origin;
  } catch {
    throw new Error('Jira did not return a valid HTTPS site URL.');
  }

  const tools = createTools({
    requestJira: (path, options) => user.requestJira(productPath(path, 'jira'), options),
    requestConfluence: (path, options) => user.requestConfluence(productPath(path, 'confluence'), options),
    siteUrl,
  });
  return tools[name](payload);
}

// An action's payload is passed directly to its function; it is not a UI
// resolver invocation. The shared core validates it before issuing queries.
export const getIssueBrief = (payload) => runTool('getIssueBrief', payload);
export const listRelatedIssues = (payload) => runTool('listRelatedIssues', payload);
export const findOwner = (payload) => runTool('findOwner', payload);
export const searchConfluenceSpec = (payload) => runTool('searchConfluenceSpec', payload);