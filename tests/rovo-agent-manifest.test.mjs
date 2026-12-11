import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const expectedActions = [
  'get-issue-brief',
  'list-related-issues',
  'find-owner',
  'search-confluence-spec',
];

test('the single Rovo agent reuses exactly the four MCP actions', async () => {
  const manifest = await readFile(new URL('../manifest.yml', import.meta.url), 'utf8');
  // Extract the module blocks using the manifest's existing indentation, so
  // this configuration check does not need an additional YAML dependency.
  const moduleBlock = (name) => manifest.match(new RegExp(`^  ${name}:\\s*\\n([\\s\\S]*?)(?=^  [\\w:]+:|^[^ #\\s]|$(?![\\s\\S]))`, 'm'))?.[1];
  const agent = moduleBlock('rovo:agent');
  const mcp = moduleBlock('rovo:mcp');
  assert.ok(agent, 'rovo:agent module must exist');
  assert.ok(mcp, 'rovo:mcp module must exist');
  assert.deepEqual([...agent.matchAll(/^    - key: (.+)$/gm)].map((match) => match[1]), ['context-brief-agent']);
  assert.match(agent, /^      name: Context Brief$/m);
  assert.match(agent, /^      prompt: [>|]/m);
  assert.doesNotMatch(agent, /^      tools:/m);

  const list = (block, property) => {
    const body = block.match(new RegExp(`^      ${property}:\\s*\\n((?:        - [^\\n]+\\n)+)`, 'm'))?.[1];
    assert.ok(body, `${property} list must exist`);
    return [...body.matchAll(/^        - (.+)$/gm)].map((match) => match[1]);
  };
  assert.deepEqual(list(agent, 'actions'), expectedActions);
  assert.deepEqual(list(mcp, 'tools'), expectedActions);
  const declaredActions = [...moduleBlock('action').matchAll(/^    - key: (.+)$/gm)].map((match) => match[1]);
  assert.deepEqual(declaredActions, expectedActions);
});

test('every action declares orgId and contextToken as optional string inputs', async () => {
  const manifest = await readFile(new URL('../manifest.yml', import.meta.url), 'utf8');
  const actionBlock = manifest.match(/^  action:\s*\n([\s\S]*?)(?=^  function:)/m)?.[1];
  assert.ok(actionBlock);
  const actions = [...actionBlock.matchAll(/^    - key: ([^\n]+)\n([\s\S]*?)(?=^    - key: |$(?![\s\S]))/gm)];
  assert.deepEqual(actions.map((match) => match[1]), expectedActions);
  for (const [, name, body] of actions) {
    for (const field of ['orgId', 'contextToken']) {
      const input = body.match(new RegExp(`^        ${field}:\\s*\\n((?:          [^\\n]+\\n)+)`, 'm'))?.[1];
      assert.ok(input, `${name} must declare ${field}`);
      assert.match(input, /^          type: string$/m);
      assert.match(input, /^          required: false$/m);
    }
  }
});