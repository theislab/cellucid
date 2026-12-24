/**
 * The tools of the chat bar's model (`app/agent/chat/tools.js`): the everyday
 * ones whole, the others found by words and called by name
 * (`app/agent/bridge/find-tools.js`).
 *
 * The list does not grow with the catalog; every tool out of it is found, by
 * the ranking the packages share (`tests/fixtures/find-tools.json`); and a
 * call made by way of the search is the call of the tool it names in all that
 * follows it: what is asked of the person, what the dataset's switch
 * withholds, the step and its record in the history, the chat's row, its
 * figure, its export and what is said to have left the browser.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { FIND_TOOL, callMade, callSent, findTools, foundAnswer, namedTools } from '../assets/js/app/agent/bridge/find-tools.js';
import { ALWAYS_LOAD, mcpToolsOf, toolIndexOf } from '../assets/js/app/agent/bridge/mcp-tools.js';
import { chatToolsOf, toolTitle } from '../assets/js/app/agent/chat/tools.js';
import { summaryInputOf } from '../assets/js/app/agent/chat/context.js';
import { appendMessage, conversationFrom, createConversation, modelMessages, sentOf, transcriptOf } from '../assets/js/app/agent/chat/conversation.js';
import { conversationMarkdown } from '../assets/js/app/agent/chat/export.js';
import { createFigureStore, takeFigure } from '../assets/js/app/agent/chat/figures.js';
import { namedCall, toolRowText } from '../assets/js/app/agent/chat/work.js';
import { runAgentTurn } from '../assets/js/app/agent/chat/agent-loop.js';
import { instructionsFor } from '../assets/js/app/agent/instructions.js';
import { anthropicMessagesOf } from '../assets/js/app/agent/providers/anthropic.js';
import { openaiToolsOf } from '../assets/js/app/agent/providers/openai.js';
import { createScriptedProvider } from '../assets/js/app/agent/providers/scripted.js';
import { catalogDocument, createActionCatalog, defineAction } from '../assets/js/app/actions/catalog.js';
import { createActionDispatcher } from '../assets/js/app/actions/dispatcher.js';
import { getActionCatalog } from '../assets/js/app/actions/index.js';
import { createHistoryController } from '../assets/js/app/history/history.js';
import { page as fixturePage } from './helpers/history-fixtures.mjs';
import { toolNamesIn } from './helpers/tool-names.mjs';

const SHARED = JSON.parse(readFileSync(new URL('./fixtures/find-tools.json', import.meta.url), 'utf8'));
const DOCUMENT = catalogDocument(getActionCatalog());

/** Characters the list may take: about a third of a token each, and every request of every chat carries them. */
const CEILING = 98_500;

test('the chat\'s model is given the everyday tools whole and finds the rest: a new method adds nothing to the list', () => {
  const every = mcpToolsOf(DOCUMENT);
  const listed = chatToolsOf(every);
  const names = listed.map(tool => tool.name);
  assert.equal(new Set(names).size, names.length);
  assert.equal(every.length, DOCUMENT.actions.length);
  // Whole: a tool of the list is the catalog's own, no shorter form of it.
  for (const tool of every.filter(each => names.includes(each.name))) assert.equal(listed.find(each => each.name === tool.name), tool);
  // What every agent app shows from the start, this one does too; its own tools close the list.
  for (const tool of every.filter(each => each._meta?.[ALWAYS_LOAD] === true)) assert.ok(names.includes(tool.name), tool.name);
  assert.deepEqual(names.slice(-3), ['cellucid_find_tools', 'cellucid_call', 'ask_person']);
  const size = JSON.stringify(listed.map(({ name, description, inputSchema }) => ({ name, description, inputSchema }))).length;
  assert.ok(size <= CEILING, `the chat's list is ${size} characters, over ${CEILING}: every request of every chat carries it`);

  const added = { ...DOCUMENT.actions.find(action => action.tool === 'compute_leiden'), type: 'compute.louvain', tool: 'compute_louvain', title: 'Louvain clusters', summary: 'Communities of the neighbor graph by modularity.' };
  const grown = mcpToolsOf({ ...DOCUMENT, actions: [...DOCUMENT.actions, added] });
  assert.deepEqual(chatToolsOf(grown), listed);
  assert.equal(findTools(grown, 'louvain communities')[0].name, 'compute_louvain');
  // A tool of the list that the catalog lost is said, not left out in silence.
  assert.throws(() => chatToolsOf(every.filter(tool => tool.name !== 'compute_leiden')), RangeError);
});

test('every tool out of the list is answered whole by its name, and found by what it does as the packages find it', () => {
  const every = mcpToolsOf(DOCUMENT);
  const listed = chatToolsOf(every);
  for (const { words, first, more = [] } of SHARED.searches) {
    const found = findTools(SHARED.tools, words);
    assert.equal(found[0]?.name ?? null, first, words);
    assert.ok(found.length <= 5, words);
    assert.deepEqual(Object.keys(JSON.parse(foundAnswer(SHARED.tools, { words }).text).more ?? {}), more, words);
  }
  for (const { names, found, near } of SHARED.named) {
    const named = namedTools(SHARED.tools, names);
    assert.deepEqual([named.found.map(tool => tool.name), named.near], [found, near], names.join());
  }
  const unlisted = every.filter(tool => !listed.includes(tool));
  for (const { name, description, inputSchema } of unlisted) {
    const { text, isError } = foundAnswer(every, { names: [name] });
    assert.equal(isError, false);
    assert.deepEqual(JSON.parse(text), { run_with: 'cellucid_call', tools: [{ name, description, inputSchema }] });
    // Its own title finds it, among the few answered.
    const { title } = every.find(tool => tool.name === name);
    assert.ok(findTools(every, `${title} ${name.replaceAll('_', ' ')}`).some(tool => tool.name === name), name);
  }
  // What a person asks for in words no tool is named by: two maps beside each other (named by the read of the
  // views too, which the list holds), and a plot by its name.
  for (const [name, asked] of Object.entries({
    view_keep: ['add a view beside the current one', 'add a view side by side, compare views', 'two maps side by side'],
    analysis_composition_set: ['box plot of values per group, one dot per sample', 'box plot of cell type shares per donor', 'stacked bar chart of cell types'],
    analysis_detailed_set: ['violin plot of a gene by cluster', 'histogram of counts', 'pie chart', 'bar plot'],
    analysis_differential_set: ['volcano plot'],
    analysis_correlation_set: ['scatter plot of two genes'],
  })) {
    for (const words of asked) assert.ok(findTools(every, words).some(tool => tool.name === name), `${name}: ${words}`);
  }
  // A tool that stands below the best is named with its title: its definition is asked for by name.
  const below = JSON.parse(foundAnswer(every, { words: 'close the first panel' }).text);
  assert.equal(below.tools.length, 5);
  assert.deepEqual(below.more, Object.fromEntries(findTools(every, 'close the first panel', 20).slice(5).map(tool => [tool.name, tool.title])));
  assert.deepEqual(['view_keep', 'view_split'].filter(name => !listed.find(tool => tool.name === 'views_state').description.includes(name)), []);
  // Each tool the chat's instructions name is in the list, or is told to be looked for.
  const told = toolNamesIn(instructionsFor('chat')).filter(name => !listed.some(tool => tool.name === name));
  for (const name of told) assert.ok(unlisted.some(tool => tool.name === name), name);
  assert.ok(instructionsFor('chat').includes('`cellucid_find_tools`'));

  assert.deepEqual(JSON.parse(foundAnswer(every, {}).text).names, every.map(tool => tool.name));
  assert.deepEqual(foundAnswer(every, { words: ['a'] }), { text: 'cellucid_find_tools takes a text as words.', isError: true });
  assert.deepEqual(foundAnswer(every, { names: [1] }), { text: 'cellucid_find_tools takes a list of tool names as names.', isError: true });
  // A name there is not is told the nearest, beside the tools of the others.
  const guessed = JSON.parse(foundAnswer(every, { names: ['compute_leiden', 'view_select'] }).text);
  assert.deepEqual([guessed.tools.map(tool => tool.name), guessed.no_such_tool.view_select[0]], [['compute_leiden'], 'view_focus']);
  const refused = foundAnswer(every, { names: ['highlight_page_show'] });
  assert.equal(refused.isError, true);
  assert.match(refused.text, /^No tool is named .*highlight_page_show.* \(nearest: highlight_page_switch, /);
  // A strict provider writes both optional members, null for the one it leaves out.
  const [find, call] = openaiToolsOf(listed.slice(-3));
  assert.equal(find.strict, true);
  assert.equal(call.strict, false, 'the arguments of any tool have no one form');
  assert.equal(JSON.parse(foundAnswer(every, { words: 'leiden clusters', names: null }).text).tools[0].name, 'compute_leiden');
});

test('a call is read as the packages read it, and sent back to the model as the model made it', () => {
  for (const { args, tool, arguments: given, problem } of SHARED.calls) {
    const made = callMade('cellucid_call', args);
    if (problem !== undefined) assert.deepEqual(made, { name: 'cellucid_call', args, problem }, JSON.stringify(args));
    else {
      assert.deepEqual(made, { name: tool, args: given, through: 'cellucid_call' }, JSON.stringify(args));
      assert.deepEqual(callSent(made), { name: 'cellucid_call', args: { name: tool, arguments: given } });
    }
  }
  const own = callMade('color_by', { field: 'x' });
  assert.deepEqual(own, { name: 'color_by', args: { field: 'x' } });
  assert.deepEqual(callSent(own), own);
});

// ------------------------------------------------- A turn, called both ways

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]).toString('base64');
const object = (properties, required = []) => ({ type: 'object', additionalProperties: false, ...(required.length > 0 ? { required } : {}), properties });

/** A page with a change, a file to write (asked of the person first), a picture and a read of cells' values. */
async function turnPage() {
  const { state, domains } = fixturePage();
  const dispatcher = createActionDispatcher({ catalog: createActionCatalog([
    defineAction({
      type: 'color.by', title: 'Color by', summary: 'Color by a field.', group: 'Colors', params: object({ field: { type: 'string' } }, ['field']),
      touches: ['colors'], reads: [], effect: 'view', outcome: { by: 'name' }, describe: p => `Colored by ${p.field}`, code: p => `color_by(${JSON.stringify(p.field)})`,
    }),
    defineAction({
      type: 'figure.export', title: 'Export the figure', summary: 'Write the figure as a file.', group: 'Files', params: object({ name: { type: 'string' } }, ['name']),
      reads: [], touches: [], effect: 'outside', acts: { one: 'file written', other: 'files written' }, confirm: 'writes-file', describe: p => `Wrote ${p.name}`, code: () => 'export()',
    }),
    defineAction({
      type: 'view.picture', title: 'Take a picture of a view', summary: 'A PNG of a view.', group: 'Views', params: object({}), reads: [], effect: 'read',
      result: object({ png: { type: 'string', contentEncoding: 'base64', contentMediaType: 'image/png' }, width: { type: 'integer' }, height: { type: 'integer' }, view: { type: ['string', 'null'] }, label: { type: ['string', 'null'] } }),
      describe: () => 'Took a picture', code: () => 'picture()',
    }),
    defineAction({
      type: 'cells.values', title: 'Read values of cells', summary: 'The values of a field for some cells.', group: 'Dataset', params: object({}), reads: [], effect: 'read',
      result: object({ values: { type: 'array', items: { type: 'number' } } }), describe: () => 'Read values', code: () => 'values()',
    }),
  ]) });
  const asked = [];
  dispatcher.setConfirmer(({ definition, params, meta }) => { asked.push([definition.type, params, meta.agent, meta.turn, meta.connection]); return params.name !== 'no.svg'; });
  dispatcher.provide('color.by', ({ field }) => { state.colors = { ...state.colors, by: field }; return { by: field }; });
  dispatcher.provide('figure.export', ({ name }) => ({ written: name }));
  dispatcher.provide('view.picture', () => ({ png: PNG, width: 64, height: 48, view: null, label: null }));
  dispatcher.provide('cells.values', () => ({ values: [1.5, 2.5] }));
  let n = 0;
  let t = 1000;
  const history = createHistoryController({
    dispatcher, domains, dataset: { id: 'demo', name: 'Demo', cellOrder: null },
    newHistoryId: () => `t-00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`, now: () => ++t,
  });
  await history.startHistory({ name: 'Main' });
  return { state, dispatcher, history, asked };
}

const CALLS = [
  ['color_by', { field: 'leiden' }],
  ['color_by', { field: 3 }],
  ['figure_export', { name: 'umap.svg' }],
  ['figure_export', { name: 'no.svg' }],
  ['view_picture', {}],
  ['cells_values', {}],
  ['no_such_tool', {}],
];

/** One turn of the calls above, made as `as` writes each; everything it left behind. */
async function turnOf(as, { summariesOnly = false } = {}) {
  const page = await turnPage();
  const sent = [];
  const conversation = createConversation({ id: 'chat-1', now: 1 });
  appendMessage(conversation, { role: 'user', text: 'Color it, and save it', turn: 't1', at: 2 });
  const store = createFigureStore({ url: { createObjectURL: () => 'blob:1', revokeObjectURL: () => {} }, setBytes: () => {} });
  const toolIndex = toolIndexOf(page.dispatcher.catalog);
  const statuses = [];
  const { ended } = await runAgentTurn({
    conversation, key: null, model: { id: 'scripted', contextTokens: null, outputTokens: null }, system: 'Work in Cellucid.',
    provider: createScriptedProvider({ agent: 'Claude', reply: messages => { sent.push(messages); return sent.length === 1 ? { calls: CALLS.map(as) } : { text: 'Here: \n\n![UMAP](figure:f1)' }; } }),
    tools: [], toolIndex, actions: page.dispatcher, turn: 't1', signal: new AbortController().signal, win: null, random: () => 0.5,
    onChange: change => { if (change.kind === 'status') statuses.push(change.status); }, scopeOf: () => ({ summariesOnly }),
    figures: { before: () => page.history.shownHashes(), take: call => takeFigure({ ...call, conversation, history: page.history, store, now: 77 }) },
  });
  const reply = conversation.messages.find(message => message.role === 'assistant');
  const { results } = conversation.messages.find(message => message.role === 'tool');
  return {
    sent, conversation, reply,
    left: {
      ended, statuses, color: page.state.colors.by, asked: page.asked,
      results, figures: conversation.figures,
      calls: reply.parts.map(({ through: _through, ...part }) => part),
      rows: results.map((result, at) => {
        const part = reply.parts[at];
        const definition = toolIndex.get(part.name);
        return toolRowText(namedCall(part, definition, toolTitle(part.name, definition)), result);
      }),
      steps: [...page.history.active.steps.values()].map(({ type, params, label, sentence, by }) => ({ type, params, label, sentence, by })),
      turns: structuredClone(page.history.active.turns ?? null),
      // The scripted model counts the characters of the calls it wrote.
      markdown: conversationMarkdown(conversation, { now: 0, toolIndex }).replace(/\d+ prompt tokens/, 'the prompt tokens'),
      left: sentOf(conversation, 't1'),
    },
  };
}

const direct = ([name, args]) => ({ name, args });
const bySearch = ([tool, args]) => ({ name: 'cellucid_call', args: { name: tool, arguments: args } });

for (const summariesOnly of [false, true]) {
  test(`a call made by way of the search is that tool's own in all that follows it${summariesOnly ? ', under names and summaries only too' : ''}`, async () => {
    const [one, other] = [await turnOf(direct, { summariesOnly }), await turnOf(bySearch, { summariesOnly })];
    assert.deepEqual(other.left, one.left);
    const { left } = other;
    assert.equal(left.color, 'leiden');
    // Asked of the person's permissions before each change, and no file written when they say no.
    assert.deepEqual(left.asked.map(([type, params, agent, turn, connection]) => [type, params.name ?? params.field, agent, turn, connection.kind]), [
      ['color.by', 'leiden', 'Claude', 't1', 'chat'], ['figure.export', 'umap.svg', 'Claude', 't1', 'chat'], ['figure.export', 'no.svg', 'Claude', 't1', 'chat'],
    ]);
    assert.deepEqual(left.results.map(result => [result.title, result.isError]), [
      ['Color by', false], ['Color by', true], ['Export the figure', false], ['Export the figure', true],
      ['Take a picture of a view', summariesOnly], ['Read values of cells', summariesOnly], ['no_such_tool', true],
    ]);
    // The step is the agent's, of this turn and this chat, and the row is the step.
    const step = left.steps.at(-1);
    assert.deepEqual([step.type, step.label, step.by.agent, step.by.turn], ['color.by', 'Colored by leiden', 'Claude', 't1']);
    assert.deepEqual(left.rows[0], { state: 'step', label: 'Colored by leiden' });
    assert.equal(left.figures.length, summariesOnly ? 0 : 1);
    assert.doesNotMatch(left.markdown, /cellucid_call/);
    assert.match(left.results.at(-1).content[0].text, /no_such_tool/);

    // The model alone reads its calls as it made them, in the chat and in one kept and opened again.
    const wire = conversation => anthropicMessagesOf(modelMessages(conversation)).flatMap(message => message.content)
      .filter(block => block.type === 'tool_use').map(({ name, input }) => ({ name, args: input }));
    assert.deepEqual(wire(one.conversation), CALLS.map(direct));
    assert.deepEqual(wire(other.conversation), CALLS.map(bySearch));
    assert.deepEqual(wire(conversationFrom(structuredClone(transcriptOf(other.conversation)))), CALLS.map(bySearch));
    assert.deepEqual(other.sent[1].find(message => message.role === 'assistant').parts.map(({ name }) => name), CALLS.map(() => 'cellucid_call'));
  });
}

test('a tool looked for: answered in the chat from every tool there is; no step, nothing of the data, its names alone in a summary', async () => {
  const page = await turnPage();
  const every = mcpToolsOf(DOCUMENT);
  const listed = chatToolsOf(every);
  const conversation = createConversation({ id: 'chat-1', now: 1 });
  appendMessage(conversation, { role: 'user', text: 'Undo it', turn: 't1', at: 2 });
  const replies = [
    { calls: [{ name: FIND_TOOL.name, args: { words: 'split a view by a field' } }, { name: 'cellucid_call', args: { field: 'x' } }, { name: FIND_TOOL.name, args: { names: ['nope'] } }] },
    { text: 'Found.' },
  ];
  await runAgentTurn({
    conversation, key: null, model: { id: 'scripted', contextTokens: null, outputTokens: null }, system: 'x',
    provider: createScriptedProvider({ agent: 'Claude', reply: () => replies.shift() }),
    tools: listed, everyTool: every, toolIndex: toolIndexOf(page.dispatcher.catalog), actions: page.dispatcher, turn: 't1',
    signal: new AbortController().signal, win: null, random: () => 0.5, onChange: () => {}, scopeOf: () => ({ summariesOnly: true }),
  });
  const [found, malformed, unknown] = conversation.messages.find(message => message.role === 'tool').results;
  assert.deepEqual([found.title, found.isError, found.step], ['Find a Cellucid tool', false, null]);
  const tools = JSON.parse(found.content[0].text).tools;
  assert.equal(tools[0].name, 'view_split');
  assert.deepEqual(tools[0].inputSchema, every.find(tool => tool.name === 'view_split').inputSchema);
  assert.deepEqual([malformed.title, malformed.isError, malformed.content[0].text], ['Call a Cellucid tool', true, 'cellucid_call takes the tool\'s name as name, as cellucid_find_tools lists it.']);
  assert.equal(unknown.isError, true);
  assert.deepEqual(modelMessages(conversation)[1].parts[1], { type: 'tool-call', id: 'call-2', name: 'cellucid_call', args: { field: 'x' } });
  // Looking for a tool sends nothing of the dataset: a turn of such calls stays one of names and summaries.
  assert.equal(sentOf(conversation, 't1').summariesOnly, true);
  assert.match(conversationMarkdown(conversation, { now: 0 }), /`cellucid_find_tools` — read: Find a Cellucid tool: split a view by a field/);
  const summary = summaryInputOf(conversation, conversation.messages.length);
  assert.match(summary, new RegExp(`Tools found: ${tools.map(tool => tool.name).join(', ')}`));
  assert.doesNotMatch(summary, /inputSchema/);
});
