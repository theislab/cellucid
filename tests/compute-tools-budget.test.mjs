/**
 * What Compute costs every agent turn: the tools an agent is sent with each
 * request, in characters.
 *
 * A method's tool is lean: the options of its form's essentials, those
 * methods share, and each of More options that tells an agent what it
 * means (what a result is computed from, a start, a count whose null has a
 * rule); the rest of More options (a seed, a solver's tuning) keep their
 * defaults unless a call names one that `compute_options` lists, and the
 * action, the packages and the docs keep every option. Still the list grows with every method. This test measures
 * the Compute tools of the agents' tool list (`tests/fixtures/mcp-tools.json`:
 * the `compute_*` tools, and the tools that push an embedding or a graph)
 * against a ceiling stated here. The ceiling is the measured number: it is
 * raised on purpose, in the change that adds a method or an option, by what
 * that change measured. The options methods share cost their schema
 * alone in each tool: their words are said once, in the agents' instructions.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { INSTRUCTION_SURFACES, instructionsFor } from '../assets/js/app/agent/instructions.js';
import { SHARED_OPTIONS } from '../assets/js/app/compute/methods/define-method.js';
import { METHODS } from '../assets/js/app/compute/methods/index.js';
import { toolNameOf } from '../assets/js/app/actions/catalog.js';
import { getActionCatalog } from '../assets/js/app/actions/index.js';
import { schemaProblem } from '../assets/js/app/actions/schema.js';

/** The most characters the Compute tools take, all together, as compact JSON: what they measure now. */
const CEILING = 122700;

const TOOLS = JSON.parse(readFileSync(new URL('./fixtures/mcp-tools.json', import.meta.url), 'utf8')).tools;
const isComputeTool = name => name.startsWith('compute_') || name === 'embedding_push' || name === 'graph_push';
const sizeOf = tool => JSON.stringify(tool).length;

/** A method's tool in the agents' tool list, or a failure naming the method and the command that writes the list. */
function toolOf(method) {
  const tool = TOOLS.find(candidate => candidate.name === toolNameOf(method.action));
  assert.ok(tool !== undefined, `${method.id}: tests/fixtures/mcp-tools.json has no tool ${toolNameOf(method.action)}; run node scripts/generate-action-catalog.mjs`);
  return tool;
}

test('the Compute tools fit their ceiling', t => {
  const tools = TOOLS.filter(tool => isComputeTool(tool.name));
  for (const method of METHODS) toolOf(method);
  const total = tools.reduce((sum, tool) => sum + sizeOf(tool), 0);
  const whole = TOOLS.reduce((sum, tool) => sum + sizeOf(tool), 0);
  for (const tool of tools) t.diagnostic(`${tool.name}: ${sizeOf(tool)} characters`);
  t.diagnostic(`Compute's tools: ${total} of the list's ${whole} characters (${((100 * total) / (whole - total)).toFixed(2)}% over the other ${TOOLS.length - tools.length} tools)`);
  assert.ok(total <= CEILING, `The Compute tools take ${total} characters, over the ceiling of ${CEILING}: ${tools.map(tool => `${tool.name} ${sizeOf(tool)}`).join(', ')}. Shorten what was added, or raise the ceiling to what this change measured.`);
});

test('a method\'s tool takes its essentials, the options methods share and the options it tells an agent of; the rest keep their defaults and stay in its action', () => {
  const catalog = getActionCatalog();
  let leftOut = 0;
  for (const method of METHODS) {
    const tool = toolOf(method);
    const action = catalog.get(method.action);
    for (const entry of method.options.entries) {
      const offered = entry.group === 'essentials' || entry.means !== undefined || SHARED_OPTIONS.some(option => option.key === entry.key);
      assert.equal(Object.hasOwn(tool.inputSchema.properties, entry.key), offered, `${tool.name}: ${entry.key}`);
      assert.ok(Object.hasOwn(action.params.properties, entry.key), `${method.action} takes ${entry.key}`);
      if (!offered) {
        leftOut += 1;
        // A call without it takes its default: the action fills it as for any parameter left out.
        assert.equal(action.params.properties[entry.key].default, entry.default, `${method.action}: ${entry.key} has its default`);
        assert.equal(schemaProblem(action.params, { [entry.key]: entry.default }), null, `${method.action} still takes ${entry.key} when a call names it`);
      }
    }
    // A tool that leaves options out does not say it takes no others; one that lists them all does.
    const takesOthers = Object.keys(action.params.properties).some(key => !Object.hasOwn(tool.inputSchema.properties, key));
    assert.equal(tool.inputSchema.additionalProperties, takesOthers ? undefined : false, `${tool.name}: whether it takes an option it does not list`);
    assert.deepEqual(Object.keys(tool.inputSchema.properties).filter(key => !Object.hasOwn(action.params.properties, key)), [], `${tool.name} takes nothing its action does not`);
  }
  assert.ok(leftOut > 0, 'some tuning is left to its defaults');
});

test('the options methods share carry no words in a tool: the instructions say them once', () => {
  for (const method of METHODS) {
    const tool = toolOf(method);
    for (const { key } of SHARED_OPTIONS.filter(option => method.options.keys.includes(option.key))) {
      assert.ok(Object.hasOwn(tool.inputSchema.properties, key), `${tool.name} takes ${key}`);
      assert.equal(tool.inputSchema.properties[key].description, undefined, `${tool.name}: ${key} is said in the instructions, not in each tool`);
    }
  }
  for (const surface of INSTRUCTION_SURFACES) {
    const text = instructionsFor(surface);
    for (const { key } of SHARED_OPTIONS) assert.ok(text.includes(key), `the ${surface} instructions say ${key}`);
  }
});
