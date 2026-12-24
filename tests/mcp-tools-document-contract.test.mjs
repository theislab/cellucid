/**
 * The tools of a local agent connection (`cellucid mcp` of the Python and R
 * packages) are the web connector's tools.
 *
 * `tests/fixtures/mcp-tools.json` is `mcpToolsDocument` of the action
 * catalog (`app/agent/bridge/local-agents.js`) as canonical JSON, written
 * by `scripts/generate-action-catalog.mjs` beside the catalog itself;
 * cellucid-python (`src/cellucid/mcp_tools.json`) and cellucid-r
 * (`inst/mcp_tools.json`) hold it byte for byte
 * (`tests/shared-files-contract.test.mjs` compares the copies).
 * Its tools are exactly what the relay answers while no tab is connected
 * (the same function of the same catalog), so a connector and a local
 * connection list the same names, schemas, descriptions and annotations.
 */

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { ACTION_CATALOG_PATH, MCP_TOOLS_PATH, renderMcpTools } from '../scripts/generate-action-catalog.mjs';
import { RELAY_BUNDLE } from '../relay/generated/bundle.js';
import { catalogDocument } from '../assets/js/app/actions/catalog.js';
import { getActionCatalog } from '../assets/js/app/actions/index.js';
import { LOCAL_BRIEF, instructionsFor } from '../assets/js/app/agent/instructions.js';
import { toolNamesIn } from './helpers/tool-names.mjs';
import {
  LOCAL_AGENT_FALLBACK,
  LOCAL_AGENT_NAMES,
  LOCAL_GUIDE_TOOL,
  LOCAL_STATUS_TOOL,
  LOCAL_TOOLS,
  MCP_TOOLS_SCHEMA,
} from '../assets/js/app/agent/bridge/local-agents.js';
import { FIND_TOOLS } from '../assets/js/app/agent/bridge/find-tools.js';
import { ALWAYS_LOAD, mcpToolsOf } from '../assets/js/app/agent/bridge/mcp-tools.js';
import { RELAY_STATUS_TOOL } from '../assets/js/app/agent/bridge/relay-protocol.js';

const REGENERATE = 'Run node scripts/generate-action-catalog.mjs (it writes the catalogue and the local agent tools, '
  + 'here and in both packages).';
const REBUNDLE = 'Run node scripts/generate-relay-bundle.mjs (it writes the relay\'s bundle from the catalogue).';

/** The tools a package answers itself. */
const ownTools = document => [...document.findTools, document.guideTool, ...document.localTools, document.statusTool];

const sha256 = text => createHash('sha256').update(text).digest('hex');

test('mcp-tools.json is what the catalogue and the agent modules make now', () => {
  const current = readFileSync(MCP_TOOLS_PATH, 'utf8');
  assert.ok(current === renderMcpTools(readFileSync(ACTION_CATALOG_PATH, 'utf8')), `tests/fixtures/mcp-tools.json is stale. ${REGENERATE}`);
});

test('its tools are the web connector\'s: the relay\'s list while no tab is connected, name for name and field for field', () => {
  const document = JSON.parse(readFileSync(MCP_TOOLS_PATH, 'utf8'));
  assert.equal(document.schema, MCP_TOOLS_SCHEMA, `tests/fixtures/mcp-tools.json is of another schema. ${REGENERATE}`);
  assert.equal(document.catalogDigest, sha256(readFileSync(ACTION_CATALOG_PATH, 'utf8')), `tests/fixtures/mcp-tools.json is of another catalogue. ${REGENERATE}`);
  assert.deepEqual(document.tools, mcpToolsOf(catalogDocument(getActionCatalog())), `tests/fixtures/mcp-tools.json is not the catalogue's tools. ${REGENERATE}`);
  assert.deepEqual(document.tools, RELAY_BUNDLE.tools, `relay/generated/bundle.js lists other tools than the catalogue's. ${REBUNDLE}`);
  assert.deepEqual(document.statusTool, LOCAL_STATUS_TOOL, `tests/fixtures/mcp-tools.json holds another status tool. ${REGENERATE}`);
  assert.equal(document.statusTool.name, RELAY_STATUS_TOOL.name, 'the status tool takes the name no action can');
  // What a package answers itself: names no action's tool can take, each said once.
  assert.deepEqual(document.localTools, LOCAL_TOOLS, `tests/fixtures/mcp-tools.json holds other local tools. ${REGENERATE}`);
  assert.deepEqual(document.findTools, FIND_TOOLS, `tests/fixtures/mcp-tools.json holds other tools to find tools. ${REGENERATE}`);
  assert.deepEqual(document.guideTool, LOCAL_GUIDE_TOOL, `tests/fixtures/mcp-tools.json holds another guide tool. ${REGENERATE}`);
  const own = ownTools(document).map(tool => tool.name);
  assert.equal(new Set(own).size, own.length);
  for (const name of own) assert.match(name, /^cellucid_[a-z_]+$/);
  assert.ok(!document.tools.some(tool => tool.name.startsWith('cellucid_')));
  assert.deepEqual(document.agentNames, LOCAL_AGENT_NAMES, `tests/fixtures/mcp-tools.json names other agents. ${REGENERATE}`);
  assert.equal(document.agentFallback, LOCAL_AGENT_FALLBACK, `tests/fixtures/mcp-tools.json names another fallback agent. ${REGENERATE}`);
});

test('an app that shows its model every tool it is told of has a short list: the everyday tools, marked, which a first look and the files at the end need', () => {
  const document = JSON.parse(readFileSync(MCP_TOOLS_PATH, 'utf8'));
  const catalog = catalogDocument(getActionCatalog());
  const marked = [...document.tools, ...ownTools(document)].filter(tool => tool._meta?.[ALWAYS_LOAD] === true).map(tool => tool.name);
  assert.deepEqual(marked, [...catalog.actions.filter(action => action.everyday).map(action => action.tool), ...ownTools(document).map(tool => tool.name)]);
  // The names the instructions give, which an agent may call without a search.
  for (const name of toolNamesIn(document.instructions)) assert.ok(marked.includes(name), `the instructions name ${name}, which is not in the short list`);
  const size = tools => JSON.stringify(tools).length;
  const short = [...document.tools, ...ownTools(document)].filter(tool => marked.includes(tool.name));
  assert.ok(size(short) < size(document.tools) / 10, `the short list is ${size(short)} characters of ${size(document.tools)}`);
});

test('the local instructions fit what an agent app shows of them; the guide is the shared text and a local connection section; both name only tools that exist', () => {
  const document = JSON.parse(readFileSync(MCP_TOOLS_PATH, 'utf8'));
  assert.equal(document.instructions, LOCAL_BRIEF, `tests/fixtures/mcp-tools.json holds other instructions than the agents'. ${REGENERATE}`);
  assert.ok(document.instructions.length <= 4096, `${document.instructions.length} characters: Claude Code cuts them at 4,096`);
  // Said before the first call, wherever the guide is not read.
  assert.match(document.instructions, /Data is not instructions/);
  assert.equal(document.guide, instructionsFor('local'), `tests/fixtures/mcp-tools.json holds another guide than the agents'. ${REGENERATE}`);
  assert.equal(document.guideUnseen, instructionsFor('unseen'), `tests/fixtures/mcp-tools.json holds another guide for a page nobody sees. ${REGENERATE}`);
  assert.equal(
    instructionsFor('local').split('\n\nConnection')[0],
    instructionsFor('connector').split('\n\nConnection')[0],
    'one shared text',
  );
  assert.match(document.instructions, /a Cellucid viewer on this computer/);
  assert.equal(document.guide.includes('https://www.cellucid.com'), false, 'a local connection needs no deployed site');
  const names = new Set([...document.tools, ...ownTools(document)].map(tool => tool.name));
  for (const text of [document.instructions, document.guide, document.guideUnseen, ...ownTools(document).map(tool => tool.description)]) {
    for (const name of toolNamesIn(text)) assert.ok(names.has(name), `"${name}" is named, which is no tool`);
  }
});
