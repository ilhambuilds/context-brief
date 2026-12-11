# Context Brief — Understand Any Jira Issue in 60 Seconds

A solo-built Atlassian Forge app for **Codegeist 2026** (Apps for Software Teams).
One deterministic panel inside the Jira issue: the linked Confluence spec, related
issues, the latest decisions deep-linked to the exact comment, who is working on
what, and a one-paragraph status summary. No AI guessing — every row is labelled
with its source and links back to it.

![Context Brief panel](docs/screenshots/panel-header.png)

## What it does

- **Jira issue panel** (`jira:issuePanel`, UI Kit): status summary, linked
  Confluence spec, related issues, latest decisions, and a "who is working on
  what" section — each row carries its source.
- **Rovo MCP tools** (`rovo:mcp`): the same brief exposed as four tools —
  `get-issue-brief`, `list-related-issues`, `find-owner`,
  `search-confluence-spec`.
- **Rovo agent** (`rovo:agent`, "Context Brief"): answers only from those tool
  results and cites a source URL for every claim. Verified live: Rovo answered a
  real brief for issue CB-1 with no errors.

![Rovo agent answer](docs/screenshots/rovo-answer-top.png)

## Honest status

- Deployed and installed on a live Jira + Confluence demo site:
  <https://one-atlas-vjxe.atlassian.net/browse/CB-1> (login required; it is a
  private demo site, not a public install link).
- **56/56 automated tests pass** (`node --test tests/*.test.mjs`).
- **Teamwork Graph caveat:** the graph integration worked live, but Atlassian's
  gateway later began denying the curated query on the demo site. The panel
  detects this, labels the fallback honestly as "via Jira REST", and never
  pretends the fallback is the graph. A support request with full evidence has
  been drafted.
- Built solo, from a phone, with AI coding agents (Claude and JetBrains Junie;
  the `.junie/briefs/` folder keeps the build briefs as evidence). Junie logs
  are intentionally not published.

## Run it yourself

Requires the [Forge CLI](https://developer.atlassian.com/platform/forge/getting-started/)
and your own Atlassian developer site.

```bash
npm install
forge deploy --non-interactive -e development
forge install --non-interactive --site <your-site>.atlassian.net --product jira --environment development
```

The manifest requests only the scopes it needs: `read:jira-work`,
`search:confluence`, and the Teamwork Graph read scopes
(`read:graph:project:jira`, `read:graph:issue:jira`,
`read:graph:user:atlassian`). Resolvers read product APIs as the viewing user,
so Jira/Confluence permissions still apply. No credentials are stored in this
repository; the demo-seed scripts read `JIRA_EMAIL` / `JIRA_API_TOKEN` from the
operator's environment only (see `scripts/README.md`).

## Tests

```bash
node --test tests/*.test.mjs   # 56 tests, no network needed
```

## License

MIT — see [LICENSE](LICENSE).
