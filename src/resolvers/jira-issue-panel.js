import Resolver from '@forge/resolver';
import api, { route } from '@forge/api';
import { loadProjectAssignments } from '../teamwork-graph.mjs';

const resolver = new Resolver();

resolver.define('getText', (req) => {
  console.log(req);
  return 'Hello, world!';
});

resolver.define('getProjectAssignments', async (req) => {
  const issueKey = req.payload?.issueKey;
  if (typeof issueKey !== 'string' || !/^[A-Za-z][A-Za-z0-9_]*-\d+$/.test(issueKey)) {
    throw new Error('A valid Jira issue key is required.');
  }
  // Resolve the project from the issue under the caller's permissions; never
  // trust a project ID or cloud ID supplied by the browser as authorization.
  const user = api.asUser();
  const response = await user.requestJira(route`/rest/api/3/issue/${issueKey}?fields=project`);
  if (!response.ok) throw new Error(`Could not read the Jira issue (HTTP ${response.status}).`);
  const issue = await response.json();
  return loadProjectAssignments(
    // Pass the operation name through to Forge so it reaches the gateway's
    // JSON body, in addition to the name declared in the GraphQL document.
    (query, variables, operationName) => user.requestTeamworkGraph(query, variables, operationName),
    req.context?.cloudId,
    issue.fields?.project?.id,
  );
});

export const handler = resolver.getDefinitions();
