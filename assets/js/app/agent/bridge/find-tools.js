/**
 * @fileoverview Finding a tool by what it does, and calling it: for an agent
 * whose list holds the everyday tools alone. Every request of a conversation
 * carries the whole list again and every method adds a tool, so a list of
 * them all grows with each method; a search and a call do not.
 *
 * Two tools, one mechanism for every way in that needs it:
 *
 * - `cellucid_find_tools` answers the whole definitions of the tools that fit
 *   some words best and the names of the next ones, or the definitions of the
 *   tools named (`foundAnswer`);
 * - `cellucid_call` calls a tool by its name. Such a call **is** the call of
 *   the tool it names (`callMade`): from there on nothing knows how it came,
 *   so the person's settings, the dataset's switch, the step, the history's
 *   note and the chat's cards are that tool's own.
 *
 * The chat bar answers both itself (`chat/tools.js`, `chat/agent-loop.js`).
 * For an app on the person's computer that cannot search its tools,
 * cellucid-python (`_agent_find.py`) and cellucid-r (`R/mcp.R`) answer them,
 * with these definitions (`local-agents.js` `mcpToolsDocument`) and the same
 * ranking, held to one set of examples (`tests/fixtures/find-tools.json`).
 *
 * @module app/agent/bridge/find-tools
 */

import { quoteName } from '../../actions/targets/names.js';
import { CHANGES, READS, ownTool } from './mcp-tools.js';
import { readArguments } from './tool-arguments.js';

/** How many tools a search answers, whole: a definition is what an agent reads before it calls one. */
const BEST = 5;
/**
 * How many more it names, with their titles: a person's word for a thing is often not the tool's ("close" a view that
 * is removed), so the tool that fits stands below the best, and an agent that does not see it says that there is none.
 */
const MORE = 15;
/** How many a name there is not is answered with: those its own words fit best. */
const NEAR = 3;

export const FIND_TOOL = ownTool({
  name: 'cellucid_find_tools',
  title: 'Find a Cellucid tool',
  description: 'Cellucid has many more tools than your list shows: clustering, embeddings, marker genes, differential expression, enrichment, trajectories, cell types, filters, highlights, views, figures, the history. With words, the tools that fit them best, each with its whole definition, and the next ones by name and title (more: ask for a definition by names); with names, the definitions of those; with neither, every name. Call one with cellucid_call.',
  inputSchema: {
    properties: {
      words: { type: 'string', minLength: 1, description: 'What the tool should do, in a few words.', examples: ['marker genes of each cluster', 'compute leiden clusters', 'save a volcano plot'] },
      names: { type: 'array', minItems: 1, uniqueItems: true, items: { type: 'string', minLength: 1 }, description: 'Tool names, for their definitions.', examples: [['analysis_markers_set', 'analysis_run']] },
    },
  },
  annotations: READS,
});

export const CALL_TOOL = ownTool({
  name: 'cellucid_call',
  title: 'Call a Cellucid tool',
  description: 'Call a tool that cellucid_find_tools found, by its name, with the arguments its definition takes. It runs as if it were in your list, under the same settings of the person.',
  inputSchema: {
    required: ['name'],
    properties: {
      name: { type: 'string', minLength: 1, description: 'The tool\'s name.', examples: ['analysis_markers_set'] },
      arguments: { type: 'object', description: 'Its arguments, as its inputSchema says.', examples: [{ options: { groupBy: 'leiden' } }] },
    },
  },
  // It may call any of them.
  annotations: { ...CHANGES, destructiveHint: true, openWorldHint: true },
});

/** The two, for a list that holds the everyday tools alone. */
export const FIND_TOOLS = Object.freeze([FIND_TOOL, CALL_TOOL]);

// ------------------------------------------------------------- The search

/** The words of a text, in lower case, a plural as its singular. */
function wordsOf(text) {
  return (text.toLowerCase().match(/[a-z0-9]+/g) ?? []).map(word => (word.length > 3 && word.endsWith('s') ? word.slice(0, -1) : word));
}

/** Whether `word` is among `words`, or begins one of them (`normal` of `normalize`). */
const holds = (words, word) => words.has(word) || (word.length > 3 && [...words].some(each => each.startsWith(word)));

/**
 * The tools that fit `request` best, the best first: a word counts by how few
 * tools have it, and by where (a tool's name, its title, its description).
 * @template {{name: string, title: string, description: string}} Tool
 * @param {ReadonlyArray<Tool>} tools
 * @param {string} request
 * @param {number} [most]
 * @returns {Tool[]}
 */
export function findTools(tools, request, most = BEST) {
  const told = tools.map(tool => [tool.name, tool.title, tool.description].map(text => new Set(wordsOf(text))));
  const scores = tools.map(() => 0);
  for (const word of new Set(wordsOf(request))) {
    const found = told.map(([name, title, description]) => (holds(name, word) ? 4 : holds(title, word) ? 2 : holds(description, word) ? 1 : 0));
    const rarity = Math.log((1 + tools.length) / (1 + found.filter(points => points > 0).length));
    found.forEach((points, place) => { scores[place] += points * rarity; });
  }
  // Rounded, so that three languages' sums rank alike; the list's order between equals.
  const rounded = scores.map(score => Math.round(score * 1e6));
  return tools.map((tool, place) => place)
    .filter(place => scores[place] > 0)
    .sort((a, b) => rounded[b] - rounded[a] || a - b)
    .slice(0, most)
    .map(place => tools[place]);
}

/**
 * The tools of these names; for each name there is not, the names nearest to
 * it: an agent that guesses a name is a word away from the tool.
 * @template {{name: string, title: string, description: string}} Tool
 * @param {ReadonlyArray<Tool>} tools
 * @param {ReadonlyArray<string>} names
 * @returns {{found: Tool[], near: Record<string, string[]>}}
 */
export function namedTools(tools, names) {
  const known = new Map(tools.map(tool => [tool.name, tool]));
  return {
    found: names.flatMap(name => known.get(name) ?? []),
    near: Object.fromEntries(names.filter(name => !known.has(name))
      .map(name => [name, findTools(tools, name, NEAR).map(tool => tool.name)])),
  };
}

/** Sentences for the agent, the packages' own word for word (`find-tools.json`). */
const SAID = Object.freeze({
  words: `${FIND_TOOL.name} takes a text as words.`,
  names: `${FIND_TOOL.name} takes a list of tool names as names.`,
  tool: `${CALL_TOOL.name} takes the tool's name as name, as ${FIND_TOOL.name} lists it.`,
  arguments: `${CALL_TOOL.name} takes the tool's arguments as an object: arguments.`,
  unknown: near => `No tool is named ${Object.entries(near)
    .map(([name, nearest]) => `${quoteName(name)}${nearest.length === 0 ? '' : ` (nearest: ${nearest.join(', ')})`}`).join(', ')}. ${FIND_TOOL.name} finds tools by words, and lists every name without any.`,
});

/**
 * What a call of `cellucid_find_tools` is answered: the tools that fit
 * `words` (the best whole, the next by name and title), the definitions of
 * `names` (and what is nearest to one there is not), or every name.
 * @param {ReadonlyArray<{name: string, title: string, description: string, inputSchema: object}>} tools - every one there is
 * @param {unknown} args
 * @returns {{text: string, isError: boolean}}
 */
export function foundAnswer(tools, args) {
  const { words = null, names = null } = /** @type {any} */ (readArguments(FIND_TOOL.inputSchema, args ?? {}));
  const refused = text => ({ text, isError: true });
  if (words !== null && typeof words !== 'string') return refused(SAID.words);
  if (names !== null && !(Array.isArray(names) && names.every(name => typeof name === 'string'))) return refused(SAID.names);
  let found;
  let more = [];
  let near = {};
  if (names?.length > 0) {
    ({ found, near } = namedTools(tools, names));
    if (found.length === 0) return refused(SAID.unknown(near));
  } else if (words) {
    const ranked = findTools(tools, words, BEST + MORE);
    found = ranked.slice(0, BEST);
    more = ranked.slice(BEST);
  } else return { text: JSON.stringify({ names: tools.map(tool => tool.name) }), isError: false };
  return {
    text: JSON.stringify({
      run_with: CALL_TOOL.name,
      tools: found.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })),
      ...(more.length === 0 ? {} : { more: Object.fromEntries(more.map(({ name, title }) => [name, title])) }),
      ...(Object.keys(near).length === 0 ? {} : { no_such_tool: near }),
    }),
    isError: false,
  };
}

/** The names of the tools `foundAnswer` answered with their definitions, from its text. */
export function namesFound(text) {
  const { names, tools } = JSON.parse(text);
  return names ?? tools.map(tool => tool.name);
}

// --------------------------------------------------------------- The call

/**
 * The call an agent made, as what it runs: `cellucid_call` of a tool is that
 * tool's call with those arguments, any other call itself. One that names no
 * tool, or gives its arguments beside `arguments`, says what is wrong with it
 * (run without them, the tool would act on its defaults and not say so).
 * @param {string} name
 * @param {unknown} args
 * @returns {{name: string, args: unknown, through?: string}|{name: string, args: unknown, problem: string}}
 *   `through`: the tool it came by, when it was not called itself
 */
export function callMade(name, args) {
  if (name !== CALL_TOOL.name) return { name, args };
  const { name: tool, arguments: given = null, ...beside } = /** @type {any} */ (readArguments(CALL_TOOL.inputSchema, args ?? {}));
  if (typeof tool !== 'string' || tool === '' || tool === CALL_TOOL.name) return { name, args, problem: SAID.tool };
  if ((given !== null && (typeof given !== 'object' || Array.isArray(given))) || Object.keys(beside).length > 0) return { name, args, problem: SAID.arguments };
  return { name: tool, args: given ?? {}, through: CALL_TOOL.name };
}

/**
 * The call as the model made it, for sending it back to it: a model is shown
 * its own words, never a call it did not write.
 * @param {{name: string, args: unknown, through?: string}} call - as `callMade` read it
 */
export function callSent({ name, args, through }) {
  return through === undefined ? { name, args } : { name: through, args: { name, arguments: args } };
}
