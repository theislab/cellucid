/**
 * What Compute costs every agent turn: the tools an agent is sent with each
 * request, in characters.
 *
 * A method's tool carries every option it has (an agent can do what a person
 * can), so the list grows with every method and option. This test measures
 * the Compute tools of the agents' tool list (`tests/fixtures/mcp-tools.json`:
 * the `compute_*` tools, and the tools that push an embedding or a graph)
 * against a ceiling stated here. The ceiling is the measured number: it is
 * raised on purpose, in the change that adds a method or an option, by what
 * that change measured. The four options every method has cost their schema
 * alone in each tool: their words are said once, in the agents' instructions.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { instructionsFor } from '../assets/js/app/agent/instructions.js';
import { SHARED_OPTIONS } from '../assets/js/app/compute/methods/define-method.js';
import { METHODS } from '../assets/js/app/compute/methods/index.js';
import { toolNameOf } from '../assets/js/app/actions/catalog.js';

/** The most characters the Compute tools take, all together, as compact JSON: what they measure now. */
const CEILING = 11016;

const TOOLS = JSON.parse(readFileSync(new URL('./fixtures/mcp-tools.json', import.meta.url), 'utf8')).tools;
const isComputeTool = name => name.startsWith('compute_') || name === 'embedding_push' || name === 'graph_push';
const sizeOf = tool => JSON.stringify(tool).length;

test('the Compute tools fit their ceiling', t => {
  const tools = TOOLS.filter(tool => isComputeTool(tool.name));
  assert.ok(tools.length >= METHODS.length, 'every method has a tool');
  const total = tools.reduce((sum, tool) => sum + sizeOf(tool), 0);
  const whole = TOOLS.reduce((sum, tool) => sum + sizeOf(tool), 0);
  for (const tool of tools) t.diagnostic(`${tool.name}: ${sizeOf(tool)} characters`);
  t.diagnostic(`Compute's tools: ${total} of the list's ${whole} characters (${((100 * total) / (whole - total)).toFixed(2)}% over the other ${TOOLS.length - tools.length} tools)`);
  assert.ok(total <= CEILING, `The Compute tools take ${total} characters, over the ceiling of ${CEILING}: ${tools.map(tool => `${tool.name} ${sizeOf(tool)}`).join(', ')}. Shorten what was added, or raise the ceiling to what this change measured.`);
});

test('the options every method has carry no words in a tool: the instructions say them once', () => {
  for (const method of METHODS) {
    const tool = TOOLS.find(candidate => candidate.name === toolNameOf(method.action));
    assert.ok(tool, `${method.id} has its tool`);
    for (const { key } of SHARED_OPTIONS) {
      assert.ok(Object.hasOwn(tool.inputSchema.properties, key), `${tool.name} takes ${key}`);
      assert.equal(tool.inputSchema.properties[key].description, undefined, `${tool.name}: ${key} is said in the instructions, not in each tool`);
    }
  }
  for (const surface of ['connector', 'local', 'chat']) {
    const text = instructionsFor(surface);
    for (const { key } of SHARED_OPTIONS) assert.ok(text.includes(key), `the ${surface} instructions say ${key}`);
  }
});
