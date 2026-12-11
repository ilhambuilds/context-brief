# TWG and Rovo v4.5 repair report

## Summary

- BUG 1: **not resolved**. The project-work-items query reaches Teamwork Graph, but the gateway denies the user permission to query the organization and reports an internal non-null failure. The evidence does not establish whether the underlying cause is consent, organization policy, or an intermittent Atlassian gateway issue. No undocumented permission toggle or speculative code fix is claimed.
- BUG 2: fixed in code and deployed, with automated regression coverage; **live Rovo verification remains necessary**.
- The verified panel tagline and Source rows, TWG query and `asUser()` authorization were not changed. No demo data was seeded, and no new scopes or dependencies were added.

## BUG 1: evidence and investigation

`forge logs -e development --since 2h` returned three TWG failures, all with the following complete error and stack (the timestamp and invocation ID on the first line identify the first occurrence):

```text
ERROR   2026-12-02T07:23:56.275Z 67dd7f90-b761-467b-adf8-15e1db15a095 Error: Teamwork Graph error: User is not permitted to query this organization; The field at path '/graphStore/cypherQueryV2' was declared as a non null type, but the code involved in retrieving data has wrongly returned a null value.  The graphql specification requires that the parent field be set to null, or if that is non nullable that it bubble up null to its parent and so on. The non-nullable type is 'GraphStoreCypherQueryV2Connection' within parent type 'GraphStore'
    at graphJson (webpack:///src/teamwork-graph.mjs:28:1)
    at process.processTicksAndRejections (node:internal/process/task_queues:104:5)
    at async loadProjectAssignments (webpack:///src/teamwork-graph.mjs:56:1)
    at async Object.handler (webpack:///node_modules/@forge/resolver/out/index.js:33:1)
    at async /mnt/wrapper/wrapper_v24_70.cjs:2:1204571
    at async BufferedInvokeProcessor.processInvoke (file:///var/runtime/index.mjs:1150:22)
    at async _Runtime.processSingleConcurrent (file:///var/runtime/index.mjs:1237:7)
    at async _Runtime.start (file:///var/runtime/index.mjs:1224:7)
    at async ignition (file:///var/runtime/index.mjs:1725:5)
```

The other two entries have the **same complete message and stack**: `2026-12-02T07:26:18.269Z`, invocation `ca4bc099-7cea-4acb-bf68-7e614ed36ede`, and `2026-12-02T07:26:54.064Z`, invocation `1ca570ee-9226-46c8-a852-32800f3f5983`. Line 56 calls `graphJson` with `contextbrief_projectWorkItems`; introspection at line 41 had therefore succeeded in each of these invocations. `cypherQueryV2` is the gateway's reported internal field, not a field selected directly in this app's query. A wider `--since 1d -n 50` also showed the older operation-name errors from the previous version, distinct from the present error.

Both before and after deployment, `forge install list` reported development **version 4**, status **Up-to-date**, with connections to `one-atlas-vjxe.atlassian.net: Jira (required)` and `one-atlas-vjxe.atlassian.net: Confluence`. The list reports the major version, not the deployed minor version or individual user consent; it cannot prove the graph grant remained valid. There were no scope changes between the last known successful graph reads and this release. The prior successful reads and these failures are consistent with an intermittent or site-specific issue, but do not prove one. An independently reported [community case](https://community.developer.atlassian.com/t/teamwork-graph-curated-fields-intermittently-return-user-is-not-permitted-to-query-this-organization/103690) describes the same two gateway errors intermittently for curated fields; it is corroborating context, not proof of this site's cause. Atlassian's [TWG guide](https://developer.atlassian.com/platform/forge/call-the-teamwork-graph-api/) says the organization admin must grant the requested scopes and that missing or disabled scopes normally omit unreadable data rather than producing an API error. A broken or revoked grant, a platform authorization defect, and intermittent gateway behavior cannot be distinguished from these logs alone.

### Administrator and coordinator next steps

1. An organization/site admin should go to [Atlassian Administration](https://admin.atlassian.com/), select the organization, then **Apps → Sites → one-atlas-vjxe.atlassian.net → Connected apps → Context Brief → View app details**. On **Connections**, verify Jira and Confluence are connected. If an **UPDATE** is shown, select **Update**, review the requested capabilities, and confirm. These navigation and update steps follow [Manage an installed app](https://support.atlassian.com/organization-administration/docs/managing-an-installed-app/). Check any visible grants or access restrictions for the existing `read:graph:project:jira`, `read:graph:issue:jira`, and `read:graph:user:atlassian` scopes; approve any legitimate pending consent. Do not assume a particular graph-specific switch exists.
2. With the same Jira user, open CB-1, complete any Forge consent prompt, then reload the panel several times and note timestamps and whether **via Teamwork Graph** or **via Jira REST** appears. A site admin should verify that this user can read CB-1 and its project. If possible, compare another authorized user and note whether results vary. Do not revoke grants or uninstall merely as a guess; uninstall can revoke all app grants.
3. If the denial continues after those checks, open [Atlassian Developer Support](https://developer.atlassian.com/support/) → **Ecosystem Support Request**. Supply the site, development app version 4.6.0, operation `contextbrief_projectWorkItems`, the three timestamps and invocation IDs above, the full error/stack, and the outcomes of repeated reloads and consent checks. Ask Atlassian to investigate organization authorization and `graphStore/cypherQueryV2` for those invocations. Share identifiers privately as appropriate, never credentials. There is no verified admin-only remedy in the available evidence.

## BUG 2: evidence and change

The same logs recorded this complete error and stack:

```text
ERROR   2026-12-02T07:25:12.935Z edf136d6-3e6f-475e-933c-835b8668d482 Error: Unknown payload field: orgId.
    at validatePayload (webpack:///src/mcp-core.mjs:15:1)
    at Object.getIssueBrief (webpack:///src/mcp-core.mjs:61:1)
    at runTool (webpack:///src/mcp.js:40:21)
    at process.processTicksAndRejections (node:internal/process/task_queues:104:5)
    at async /mnt/wrapper/wrapper_v24_40.cjs:2:1204571
    at async BufferedInvokeProcessor.processInvoke (file:///var/runtime/index.mjs:1150:22)
    at async _Runtime.processSingleConcurrent (file:///var/runtime/index.mjs:1237:7)
    at async _Runtime.start (file:///var/runtime/index.mjs:1224:7)
    at async ignition (file:///var/runtime/index.mjs:1725:5)
```

The second occurrence, at `2026-12-02T07:26:24.234Z`, invocation `33a575b5-4d2b-48b8-b86f-e83dc03f857e`, has the same complete error and stack. `validatePayload` formerly accepted only each tool's declared arguments plus `context`. It now also accepts and ignores `orgId` for all four tools; unexpected keys remain rejected. The handler still obtains the origin from Jira `serverInfo` using `asUser()` and never routes or authorizes using payload metadata. Each action declares `orgId` as an optional string input.

The official [Rovo action reference](https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-action/#writing-your-action) says, “The payload will include the inputs defined for the action” and that in certain contexts it also includes a context object with relevant identifiers. Examples put `cloudId`, `moduleKey`, Jira and Confluence identifiers **inside** `payload.context`. The [function arguments reference](https://developer.atlassian.com/platform/forge/function-reference/arguments/) separately documents invocation context as a second handler argument. No additional automatic top-level field was found in the official documentation reviewed; `orgId` is accepted because it was observed and explicitly requested, not because the docs establish it as a standard automatic field. The action reference warns not to rely on input values for authorization.

## Changed files and verification

- `src/mcp-core.mjs`: ignore `orgId` alongside `context` without broadening the allowlist otherwise.
- `manifest.yml`: add optional string `orgId` to all four actions; no scope changes.
- `tests/mcp-core.test.mjs`: all four actions execute with ignored metadata, produce the same results, and reject truly unknown fields.
- `tests/rovo-agent-manifest.test.mjs`: assert all four action schemas declare optional string `orgId`.
- `.junie/junie-twg-rovo-fix-v45.log`: running work log; this file is the requested result report.
- Before implementation, targeted tests reproduced both defects: 11 passed, 2 failed (`orgId` rejected and missing manifest input). After implementation, `node --test`: **55 passed, 0 failed**. `forge lint`: **No issues found**.
- Forge CLI 16.0.0: `forge deploy --non-interactive -e development` succeeded, deployed **4.6.0**. Both requested `forge install --non-interactive --upgrade` commands for Jira and Confluence succeeded, reporting **Site is already at the latest version**. The Confluence command's final sentence unexpectedly said “in Jira”; the subsequent installation list independently shows both Jira and Confluence connected and Up-to-date. No new grants were demonstrated by the upgrade output.

## Browser verification still required

1. On CB-1 reload several times and check that **via Teamwork Graph** remains stable without the warning; if not, follow the admin and escalation steps above. This cannot be claimed fixed from the current evidence.
2. In Rovo select the **Context Brief** agent, ask for a brief of CB-1, and verify **Get issue brief** completes without the `orgId` 500 and returns a sourced brief. If it fails, capture the timestamp and inspect new `forge logs -e development` without sharing credentials. Automated tests do not establish end-to-end Rovo behavior.