import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  DynamicTable,
  EmptyState,
  Heading,
  Inline,
  Link,
  List,
  ListItem,
  Lozenge,
  SectionMessage,
  Spinner,
  Stack,
  Text,
  User,
  useProductContext,
} from '@forge/react';
import { invoke, requestConfluence, requestJira } from '@forge/bridge';
import {
  buildPeople,
  buildSummary,
  loadDecisions,
  loadIssue,
  loadRelated,
  loadSpecs,
} from './brief-data.mjs';

const loading = () => ({ status: 'loading' });
const failed = (message) => ({ status: 'error', error: message });
const ready = (data, warning = null) => ({ status: 'ready', data, warning });

// Every section has its own state so that one inaccessible source does not
// hide results that were successfully retrieved from another source.
const initialSections = (requestKey) => ({
  requestKey,
  specs: loading(),
  related: loading(),
  decisions: loading(),
  people: loading(),
  summary: loading(),
});

const errorDetail = (error) => (
  typeof error?.message === 'string' && error.message.trim()
    ? error.message
    : 'Please try again later.'
);

// Jira status categories are stable even when a site uses custom status names.
const statusAppearance = (category) => {
  const value = typeof category === 'string' ? category.toLowerCase() : '';
  if (value === 'done' || value === 'complete') return 'success';
  if (value === 'indeterminate' || value === 'in progress') return 'inprogress';
  return 'default';
};

const IssueStatus = ({ status, category }) => (
  <Lozenge appearance={statusAppearance(category)}>{status || 'Unknown'}</Lozenge>
);

// User resolves an Atlassian account in the host product. When Jira supplies
// no account ID, keep the available display name instead of inventing a user.
const Assignee = ({ assignee }) => (
  assignee?.accountId
    ? <User accountId={assignee.accountId} />
    : <Text>{assignee?.displayName || 'Unassigned'}</Text>
);

const Section = ({ title, source, description, state, isEmpty, emptyTitle, alwaysEmptyState = false, children }) => (
  <Stack space="space.100">
    <Heading size="small">{title}</Heading>
    <Text size="small">{source}</Text>
    {description && <Text>{description}</Text>}
    {state.status === 'loading' && <Spinner label={`Loading ${title}`} />}
    {state.status === 'error' && (
      <SectionMessage appearance="error" title={`Could not load ${title}`}>
        <Text>{state.error}</Text>
      </SectionMessage>
    )}
    {state.status === 'ready' && state.warning != null && (
      <SectionMessage appearance="warning" title="Some data may be unavailable">
        <Text>{state.warning || 'Some sources could not be checked.'}</Text>
      </SectionMessage>
    )}
    {state.status === 'ready' && isEmpty && (
      state.warning != null && !alwaysEmptyState
        ? <Text>No results are available from the sources that could be checked.</Text>
        : <EmptyState header={emptyTitle} />
    )}
    {state.status === 'ready' && !isEmpty && children}
  </Stack>
);

const relatedHead = {
  cells: [
    { key: 'key', content: 'Key' },
    { key: 'summary', content: 'Summary' },
    { key: 'status', content: 'Status' },
    { key: 'assignee', content: 'Assignee' },
  ],
};

const App = () => {
  const context = useProductContext();
  const issueKey = context?.extension?.issue?.key;
  const siteUrl = context?.siteUrl;
  const requestKey = JSON.stringify([issueKey, siteUrl]);
  const [sections, setSections] = useState(null);

  useEffect(() => {
    // useProductContext is initially undefined while Forge retrieves context.
    // Do not call product APIs until both the issue and the site are known.
    if (!issueKey || !siteUrl) return undefined;

    let active = true;
    const currentKey = JSON.stringify([issueKey, siteUrl]);
    setSections(initialSections(currentKey));

    // StrictMode, unmounts and navigation can all leave requests in flight.
    // Ignore their results after cleanup and never update a different issue.
    const update = (name, value) => {
      if (!active) return;
      setSections((current) => (
        current?.requestKey === currentKey ? { ...current, [name]: value } : current
      ));
    };

    // Start the issue request first. Specs and decisions need only the issue
    // key, so they can complete independently even if the issue request fails.
    Promise.resolve().then(() => loadIssue(requestJira, issueKey)).then((issue) => {
      // Do not start dependent work for a panel that has already navigated away.
      if (!active) return;
      try {
        update('summary', ready(buildSummary(issue)));
      } catch (error) {
        update('summary', failed(errorDetail(error)));
      }

      // The panel keeps related issues independent of TWG. On a TWG failure,
      // use the existing Jira-based assignments and clearly disclose the source
      // and the failure; a successful but empty graph is never replaced by Jira.
      const relatedRequest = Promise.resolve().then(() => loadRelated(requestJira, issue, siteUrl));
      relatedRequest.then(
        (result) => update('related', ready(result.items, result.warning)),
        (error) => update('related', failed(errorDetail(error))),
      );
      Promise.resolve().then(() => invoke('getProjectAssignments', { issueKey })).then((graph) => {
        const warning = graph.truncated
          ? 'Teamwork Graph results are limited to the first 500 project work items.' : null;
        update('people', { ...ready(graph.items, warning), source: 'graph' });
      }, async (error) => {
        let relatedItems = [];
        let relatedWarning;
        try {
          const result = await relatedRequest;
          relatedItems = result.items;
          relatedWarning = result.warning;
        } catch (relatedError) {
          relatedWarning = `Related issue assignments could not be loaded: ${errorDetail(relatedError)}`;
        }
        const warning = `Teamwork Graph unavailable: ${errorDetail(error)}. Showing Jira assignments instead.${relatedWarning ? ` ${relatedWarning}` : ''}`;
        update('people', { ...ready(buildPeople(issue, relatedItems, siteUrl), warning), source: 'jira' });
      });
    }, (error) => {
      const detail = `The current issue could not be loaded: ${errorDetail(error)}`;
      update('related', failed(detail));
      update('people', failed(detail));
      update('summary', failed(detail));
    });

    Promise.resolve().then(() => loadSpecs(requestJira, requestConfluence, issueKey, siteUrl)).then(
      (result) => update('specs', ready(result.items, result.warning)),
      (error) => update('specs', failed(errorDetail(error))),
    );
    Promise.resolve().then(() => loadDecisions(requestJira, issueKey, { siteUrl })).then(
      (result) => update('decisions', ready(result.items)),
      (error) => update('decisions', failed(errorDetail(error))),
    );

    return () => { active = false; };
  }, [issueKey, siteUrl]);

  if (context === undefined) {
    return <Spinner label="Loading issue context" />;
  }

  if (!issueKey || !siteUrl) {
    return (
      <SectionMessage appearance="error" title="Issue context unavailable">
        <Text>The issue key or site URL is missing. Open this panel from a Jira issue and try again.</Text>
      </SectionMessage>
    );
  }

  // Effects run after rendering, so do not briefly show the previous issue's
  // data while the new issue's requests are being started.
  const current = sections?.requestKey === requestKey ? sections : initialSections(requestKey);
  const specs = current.specs.data || [];
  const related = current.related.data || [];
  const decisions = current.decisions.data || [];
  const people = current.people.data || [];
  const summary = current.summary.data;

  const relatedRows = related.slice(0, 10).map((item) => ({
    key: item.key,
    cells: [
      { key: 'key', content: <Text>{item.url ? <Link href={item.url}>{item.key}</Link> : `${item.key} (source link unavailable)`}</Text> },
      { key: 'summary', content: <Text>{item.summary || 'No summary'}</Text> },
      { key: 'status', content: <IssueStatus status={item.status} category={item.category} /> },
      { key: 'assignee', content: <Assignee assignee={item.assignee} /> },
    ],
  }));

  return (
    <Stack space="space.300">
      <Heading size="medium">Context Brief</Heading>
      <Text>Pahami issue apa pun dalam 60 detik — satu panel, tanpa ninggalin issue.</Text>
      <Text size="small">Understand any issue in 60 seconds — one panel, without leaving the issue.</Text>
      <Text size="small">Deterministic, no AI: every row links to its source. Items that could not be verified are labelled.</Text>
      {/* Search can return mentions as well as explicitly linked pages; the
          data interface does not identify which source produced each item. */}
      <Section
        title="Confluence specs and mentions"
        source="Source: Jira remote links + Confluence search (this site only)."
        description="Confluence CQL search results may only mention this issue and are not necessarily linked to it."
        state={current.specs}
        isEmpty={!specs.length}
        emptyTitle="No Confluence pages found"
      >
        <List>
          {specs.map((item, index) => (
            <ListItem key={`${item.url || item.title}-${index}`}>
              <Stack space="space.050">
                <Text>{item.url ? <Link href={item.url}>{item.title}</Link> : `${item.title} (source link unavailable)`}</Text>
                <Text>{item.excerpt || 'No excerpt available.'}</Text>
              </Stack>
            </ListItem>
          ))}
        </List>
      </Section>
      <Section
        title="Related issues"
        source="Source: Jira issue links + JQL (parent/project), most recently updated first."
        description="Directly linked issues appear first; parent and project search results are each ordered by most recently updated."
        state={current.related}
        isEmpty={!related.length}
        emptyTitle="No related issues found"
      >
        <DynamicTable head={relatedHead} rows={relatedRows} rowsPerPage={10} />
      </Section>
      {/* The data module uses a keyword heuristic, not a verified decision log. */}
      <Section
        title="Possible recent decisions"
        source="Source: comments on this issue — keyword match, NOT verified decisions."
        state={current.decisions}
        isEmpty={!decisions.length}
        emptyTitle="No decision-like comments found"
      >
        <List>
          {decisions.slice(0, 3).map((item, index) => (
            <ListItem key={`${item.id || item.date || 'undated'}-${index}`}>
              <Stack space="space.050">
                <Text>{item.author || 'Unknown author'} · {item.date || 'Unknown date'}</Text>
                <Text>{item.url ? <Link href={item.url}>{item.excerpt}</Link> : `${item.excerpt} (source link unavailable: comment ID or site URL missing)`}</Text>
              </Stack>
            </ListItem>
          ))}
        </List>
      </Section>
      <Section
        title="Who is working on what"
        source={current.people.source === 'graph'
          ? 'Source: via Teamwork Graph · Assigned project work visible to you. Restricted graph scopes may yield partial or empty results.'
          : current.people.source === 'jira' ? 'Source: via Jira REST · Current and related issue assignments.' : 'Source: Teamwork Graph; Jira REST fallback if unavailable.'}
        state={current.people}
        isEmpty={!people.length}
        emptyTitle="No assignments available"
        alwaysEmptyState
      >
        <List>
          {people.map((item, index) => (
            <ListItem key={`${item.key}-${index}`}>
              <Stack space="space.050">
                <Assignee assignee={item.assignee} />
                <Text>{item.url ? <Link href={item.url}>{item.key}</Link> : `${item.key} (source link unavailable)`} — {item.summary || 'No summary'}</Text>
                <Inline><IssueStatus status={item.status} category={item.category} /></Inline>
              </Stack>
            </ListItem>
          ))}
        </List>
      </Section>
      <Section
        title="Status summary"
        source="Source: this issue's own fields (status, priority, due date, subtasks, updated) — rule-based, no AI."
        state={current.summary}
        isEmpty={!summary}
        emptyTitle="No status summary available"
      >
        <Text><Link href={`${siteUrl.replace(/\/$/, '')}/browse/${encodeURIComponent(issueKey)}`}>{summary}</Link></Text>
      </Section>
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
