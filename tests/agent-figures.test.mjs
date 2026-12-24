/**
 * The chat's figures (`app/agent/chat/figures.js`): a picture a tool returns
 * is numbered by the conversation, the model is told its id after the
 * result, and the conversation keeps it as a recipe (the read, its target,
 * the step and the state it showed) that a card compares with the state
 * shown, per domain and a per-view domain at the picture's own view. The
 * images are held in memory and counted; a transcript keeps none.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  FIGURE_KINDS, FIGURE_TOOLS, createFigureStore, drawFigure, figureStanding, figureStateNow, takeFigure,
} from '../assets/js/app/agent/chat/figures.js';
import { createFigurePictures } from '../assets/js/app/agent/chat/figure-image.js';
import { ACTION_DEFINITIONS } from '../assets/js/app/actions/definitions/index.js';
import { appendMessage, conversationFrom, createConversation, modelMessages, transcriptOf } from '../assets/js/app/agent/chat/conversation.js';
import { runAgentTurn } from '../assets/js/app/agent/chat/agent-loop.js';
import { createScriptedProvider } from '../assets/js/app/agent/providers/scripted.js';
import { mcpToolsOf, toolIndexOf } from '../assets/js/app/agent/bridge/mcp-tools.js';
import { catalogDocument, createActionCatalog, defineAction } from '../assets/js/app/actions/catalog.js';
import { createActionDispatcher } from '../assets/js/app/actions/dispatcher.js';
import { historyActions } from '../assets/js/app/actions/definitions/history.js';
import { createHistoryController } from '../assets/js/app/history/history.js';
import { hashShape } from '../assets/js/app/history/value-pool.js';
import { pageKey } from '../assets/js/app/compute/computed-value.js';
import { page as fixturePage } from './helpers/history-fixtures.mjs';

/** A PNG's first bytes, base64: what a picture read returns. */
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]).toString('base64');

/**
 * A page with a view's picture read (its result an image, as `view.picture`
 * declares one), a read of no picture, a change of the colors, and the
 * history's actions, over the history fixture's domains. The fixture holds
 * one value per domain for every view, so its pictures are of every view
 * (`view` null), compared by whole values.
 */
async function picturePage() {
  const { state, domains } = fixturePage();
  const catalog = createActionCatalog([
    ...historyActions,
    defineAction({
      type: 'view.picture', title: 'Take a picture of a view', summary: 'A PNG of a view.', group: 'Views',
      params: {
        type: 'object', additionalProperties: false,
        properties: { view: { type: 'string' }, width: { type: 'integer' }, height: { type: 'integer' } },
      },
      reads: [], effect: 'read',
      result: {
        type: 'object', additionalProperties: false, required: ['png', 'width', 'height', 'view', 'label'],
        properties: {
          png: { type: 'string', contentEncoding: 'base64', contentMediaType: 'image/png' },
          width: { type: 'integer' }, height: { type: 'integer' }, view: { type: ['string', 'null'] }, label: { type: ['string', 'null'] },
        },
      },
      describe: () => 'Took a picture', code: () => 'picture()',
    }),
    defineAction({
      type: 'fields.count', title: 'Count fields', summary: 'How many fields.', group: 'Fields',
      params: { type: 'object', additionalProperties: false, properties: {} },
      reads: [], effect: 'read', result: { type: 'object', additionalProperties: false, properties: { count: { type: 'integer' } } },
      describe: () => 'Counted', code: () => 'count()',
    }),
    defineAction({
      type: 'color.by', title: 'Color by', summary: 'Color by a field.', group: 'Colors',
      params: { type: 'object', additionalProperties: false, required: ['field'], properties: { field: { type: 'string' } } },
      touches: ['colors'], reads: [], effect: 'view', describe: p => `Colored by ${p.field}`, code: p => `color_by(${JSON.stringify(p.field)})`,
    }),
  ]);
  const dispatcher = createActionDispatcher({ catalog });
  const drawn = [];
  dispatcher.provide('view.picture', params => {
    drawn.push(params);
    return { png: PNG, width: params.width ?? 640, height: params.height ?? 480, view: params.view ?? null, label: null };
  });
  dispatcher.provide('fields.count', () => ({ count: 3 }));
  dispatcher.provide('color.by', ({ field }) => { state.colors = { ...state.colors, by: field }; });
  let n = 0;
  let t = 1000;
  const history = createHistoryController({
    dispatcher, domains, dataset: { id: 'demo', name: 'Demo', cellOrder: null },
    newHistoryId: () => `t-00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`, now: () => ++t,
  });
  await history.startHistory({ name: 'Main' });
  return { state, dispatcher, history, drawn };
}

/** An object-URL maker and a byte count, as the page's `URL` and memory budget are. */
function fakeMemory() {
  const urls = new Set();
  let made = 0;
  const counted = [];
  return {
    urls, counted,
    url: { createObjectURL: () => { const url = `blob:figure-${++made}`; urls.add(url); return url; }, revokeObjectURL: url => urls.delete(url) },
    setBytes: bytes => counted.push(bytes),
  };
}

test('a picture a tool returns is numbered by the conversation, in order; its id follows the result, which is as any agent receives it', async () => {
  const page = await picturePage();
  await page.dispatcher.dispatch('color.by', { field: 'leiden' });
  const memory = fakeMemory();
  const store = createFigureStore(memory);
  const calls = [];
  const replies = [
    { calls: [{ name: 'view_picture', args: { width: 320, height: 240 } }, { name: 'fields_count', args: {} }, { name: 'view_picture', args: {} }] },
    { text: '![UMAP by leiden](figure:f1)' },
  ];
  const provider = createScriptedProvider({ agent: 'Claude', reply: messages => { calls.push(messages); return replies.shift(); } });
  const conversation = createConversation({ id: 'chat-1', now: 1 });
  appendMessage(conversation, { role: 'user', text: 'Show me', turn: 't1', at: 2 });
  const ended = await runAgentTurn({
    conversation, provider, key: null, model: { id: 'scripted', contextTokens: null, outputTokens: null }, system: 'Work in Cellucid.',
    tools: mcpToolsOf(catalogDocument(page.dispatcher.catalog)), toolIndex: toolIndexOf(page.dispatcher.catalog),
    actions: page.dispatcher, turn: 't1', signal: new AbortController().signal, onChange: () => {}, win: null, random: () => 0.5,
    figures: {
      before: () => page.history.shownHashes(),
      take: call => takeFigure({ ...call, conversation, history: page.history, store, now: 77 }),
    },
  });
  assert.equal(ended.ended, 'end');

  // Two pictures, two figures; the count read is none.
  assert.deepEqual(conversation.figures.map(figure => figure.id), ['f1', 'f2']);
  const results = conversation.messages.find(message => message.role === 'tool').results;
  assert.deepEqual(results.map(result => result.figure ?? null), ['f1', null, 'f2']);
  // The id is said after the result's own content, never inside its data.
  const [first, count] = results;
  assert.deepEqual(first.content.map(item => item.type), ['text', 'image', 'text']);
  assert.match(first.content[2].text, /figure:f1\)/);
  assert.doesNotMatch(first.content[0].text, /f1/);
  assert.deepEqual(count.content.map(item => item.type), ['text']);
  // The model reads it with the result.
  const sent = calls[1].at(-1).results[0].content;
  assert.match(sent.at(-1).text, /figure:f1\)/);

  // The recipe: the read with its target, its size as drawn, the step shown, and the state of the view's domains
  // (none other).
  const [{ recipe }, { recipe: second }] = conversation.figures;
  const head = page.history.active.headId;
  assert.deepEqual(recipe.params, { width: 320, height: 240 });
  assert.deepEqual({ tool: recipe.tool, kind: recipe.kind, size: recipe.size, at: recipe.at }, { tool: 'view.picture', kind: 'view', size: { width: 320, height: 240 }, at: 77 });
  assert.deepEqual(recipe.step, { id: head, label: page.history.active.steps.get(head).label });
  assert.equal(recipe.history, page.history.active.id);
  assert.ok(Object.keys(recipe.state).length > 0);
  assert.ok(Object.keys(recipe.state).every(domain => FIGURE_KINDS.view.domains.includes(domain)));
  assert.equal(recipe.state.colors, page.history.shownHashes().colors);
  assert.deepEqual(second.size, { width: 640, height: 480 });
  // A recipe is plain data: no pixels.
  assert.deepEqual(structuredClone(conversation.figures), conversation.figures);
  assert.equal(JSON.stringify(conversation.figures).includes(PNG), false);

  // The images are held and counted; letting the conversation go lets them go.
  assert.equal(memory.urls.size, 2);
  assert.ok(memory.counted.at(-1) > 0);
  store.release('chat-1');
  assert.equal(memory.urls.size, 0);
  assert.equal(memory.counted.at(-1), 0);
});

test('a picture taken while the state it shows moved keeps no state to compare; a figure stands against the history shown', async () => {
  const page = await picturePage();
  await page.dispatcher.dispatch('color.by', { field: 'leiden' });
  const conversation = createConversation({ id: 'chat-1' });
  const picture = async before => {
    const { outcome } = await page.dispatcher.dispatch('view.picture', {});
    return takeFigure({
      conversation, definition: page.dispatcher.catalog.get('view.picture'), args: {}, history: page.history, before, store: null,
      result: { isError: false, content: [{ type: 'text', text: `<cellucid-data>${JSON.stringify({ ...outcome, png: { image: 1 } })}</cellucid-data>` }, { type: 'image', data: outcome.png, mimeType: 'image/png' }] },
    });
  };
  await picture(page.history.shownHashes());
  const { recipe } = conversation.figures[0];
  assert.equal(await figureStanding(page.history, recipe), 'live');

  // Recolored: changed since; its step shown again: live.
  await page.dispatcher.dispatch('color.by', { field: 'cell_type' });
  assert.equal(await figureStanding(page.history, recipe), 'changed');
  await page.dispatcher.dispatch('history.jump', { step: recipe.step.id });
  assert.equal(await figureStanding(page.history, recipe), 'live');

  // Taken while the colors moved (the call began at other hashes): no state, nothing to compare.
  const moved = { ...page.history.shownHashes(), colors: 'another' };
  await picture(moved);
  assert.equal(conversation.figures[1].recipe.state, null);
  assert.equal(await figureStanding(page.history, conversation.figures[1].recipe), 'unsettled');

  // Its step gone from the history; another history shown.
  assert.equal(await figureStanding(page.history, { ...recipe, step: { id: 's999', label: 'x' } }), 'gone');
  // A load shows its history while it still puts back its head: what is shown is on its way, so nothing is compared.
  assert.equal(await figureStanding(Object.create(page.history, { loading: { value: true } }), recipe), 'loading');
  await page.history.startHistory({ name: 'Other' });
  assert.equal(await figureStanding(page.history, recipe), 'elsewhere');
  assert.equal(await figureStanding(null, recipe), 'elsewhere');
});

test('a per-view domain is compared at the picture\'s own view: another view\'s change leaves it as it was', async () => {
  const shapes = {
    views: { liveHidden: false },
    colors: { views: [{ by: 'leiden' }, { by: 'cell_type' }] },
  };
  const history = {
    shownHashes: () => ({ views: 'v', colors: `c-${JSON.stringify(shapes.colors)}`, highlights: 'h', analysis: 'a' }),
    shownShape: domain => shapes[domain],
  };
  const atView2 = await figureStateNow(history, 'view', { view: 'View 2' });
  assert.equal(atView2.colors, await hashShape({ by: 'cell_type' }));
  assert.equal(atView2.views, 'v');
  assert.equal(atView2.analysis, undefined, 'a view\'s figure does not depend on the analyses');
  // View 1 recolored: View 2's figure is as it was; a figure of every view is not.
  const everyView = await figureStateNow(history, 'view', {});
  shapes.colors = { views: [{ by: 'louvain' }, { by: 'cell_type' }] };
  assert.deepEqual(await figureStateNow(history, 'view', { view: 'View 2' }), atView2);
  assert.notDeepEqual(await figureStateNow(history, 'view', {}), everyView);
  // The live view hidden: the list numbers the kept views from 1, so View 1 is the second entry.
  shapes.views = { liveHidden: true };
  assert.equal((await figureStateNow(history, 'view', { view: 'View 1' })).colors, await hashShape({ by: 'cell_type' }));
});

test('an analysis\'s figure is compared at its own window, a diagnostic\'s at its own result: another changing leaves it as it was', async () => {
  const markers = (top, scale) => ({ modeId: 'genesPanel', headerTitle: 'Marker genes', settings: { colorScale: scale }, result: { kind: 'markers', version: 1, payload: { top } } });
  const element = (key, digest) => ({ slot: 'obs', key, modality: null, role: 'values', structure: 'column', digest, about: null });
  const result = (id, key, digest) => ({ id, method: 'leiden', asked: { type: 'compute.leiden', v: 1, params: {} }, recipe: { inputs: [] }, elements: [element(key, digest)], summary: null });
  const shapes = {
    analysis: { windows: [markers(['CD3E'], 'viridis'), markers(['MS4A1'], 'viridis')], docked: { modes: { genesPanel: { settings: { colorScale: 'viridis' }, result: null } } } },
    computed: { results: [result('r1', 'leiden', 'd1'), result('r2', 'louvain', 'd2')], inputs: {} },
  };
  const history = {
    shownHashes: () => ({ analysis: `a-${JSON.stringify(shapes.analysis)}`, computed: `c-${JSON.stringify(shapes.computed)}` }),
    shownShape: domain => shapes[domain],
  };
  const window1 = { analysis: 'markers', in: 1 };
  const atWindow1 = await figureStateNow(history, 'analysis', window1);
  const inPanel = await figureStateNow(history, 'analysis', { analysis: 'markers', in: 'panel' });
  // Window 2 runs again, or the panel changes: window 1's figure is as it was.
  shapes.analysis = { ...shapes.analysis, windows: [shapes.analysis.windows[0], markers(['CD79A'], 'magma')] };
  assert.deepEqual(await figureStateNow(history, 'analysis', window1), atWindow1);
  assert.notDeepEqual(await figureStateNow(history, 'analysis', { analysis: 'markers', in: 2 }), atWindow1);
  shapes.analysis = { ...shapes.analysis, docked: { modes: { genesPanel: { settings: { colorScale: 'magma' }, result: null } } } };
  assert.deepEqual(await figureStateNow(history, 'analysis', window1), atWindow1);
  assert.notDeepEqual(await figureStateNow(history, 'analysis', { analysis: 'markers', in: 'panel' }), inPanel);
  // Its own window: a setting it is drawn with, its result, or another analysis shown there.
  for (const own of [markers(['CD3E'], 'magma'), markers(['CD8A'], 'viridis'), { ...markers(['CD3E'], 'viridis'), modeId: 'dotplot' }]) {
    shapes.analysis = { ...shapes.analysis, windows: [own, shapes.analysis.windows[1]] };
    assert.notDeepEqual(await figureStateNow(history, 'analysis', window1), atWindow1, JSON.stringify(own));
  }
  // A window's title is no part of its plot.
  shapes.analysis = { ...shapes.analysis, windows: [{ ...markers(['CD3E'], 'viridis'), headerTitle: 'Renamed' }, shapes.analysis.windows[1]] };
  assert.deepEqual(await figureStateNow(history, 'analysis', window1), atWindow1);

  const leiden = { result: pageKey(element('leiden', 'd1')) };
  const atLeiden = await figureStateNow(history, 'diagnostic', leiden);
  // Another result made again: as it was. Its own result made again (another recipe, or other values): changed.
  shapes.computed = { ...shapes.computed, results: [shapes.computed.results[0], result('r3', 'louvain', 'd3')] };
  assert.deepEqual(await figureStateNow(history, 'diagnostic', leiden), atLeiden);
  for (const own of [result('r4', 'leiden', 'd1'), result('r1', 'leiden', 'd9')]) {
    shapes.computed = { ...shapes.computed, results: [own, shapes.computed.results[1]] };
    assert.notDeepEqual(await figureStateNow(history, 'diagnostic', leiden), atLeiden, JSON.stringify(own));
  }
  // A picture of a plot that names no target compares the domain whole.
  assert.deepEqual(Object.keys(await figureStateNow(history, 'analysis', {})), ['analysis']);
});

test('a figure of a plot is of what its read names: an analysis\'s window, Detailed, a computed result\'s diagnostic', async () => {
  const definition = {
    type: 'analysis.picture',
    params: { properties: { analysis: {}, in: {}, result: {}, diagnostic: {}, pick: {}, width: {}, height: {} } },
    result: { properties: { png: { type: 'string', contentEncoding: 'base64', contentMediaType: 'image/png' } } },
  };
  const take = async (args, of) => {
    const conversation = createConversation({ id: 'c' });
    const content = [{ type: 'text', text: `<cellucid-data>${JSON.stringify({ png: { image: 1 }, width: 800, height: 600, title: 'T', of })}</cellucid-data>` }, { type: 'image', data: PNG, mimeType: 'image/png' }];
    await takeFigure({ conversation, definition, args, result: { isError: false, content }, history: null, before: null, store: null });
    return conversation.figures[0].recipe;
  };
  const markers = await take({ analysis: 'markers' }, { kind: 'analysis', analysis: 'markers', in: 2, shows: null, pages: ['Page 1'], fields: [], label: 'Markers' });
  assert.deepEqual({ kind: markers.kind, params: markers.params, title: markers.title }, { kind: 'analysis', params: { analysis: 'markers', in: 2 }, title: 'T' });
  assert.equal((await take({ analysis: 'detailed' }, { kind: 'analysis', analysis: 'detailed', in: 'panel', label: 'Detailed' })).kind, 'detailed');
  const pick = [{ key: 'metric', value: 'total_counts' }];
  const diagnostic = await take({ result: 'obsm/X_pca' }, { kind: 'diagnostic', result: 'obsm/X_pca', method: 'pca', diagnostic: 'variance', pick, fields: [], pages: [], label: 'PCA' });
  // The picks it was drawn with are kept; what the read only says (the method, the pages, the fields) is not a parameter.
  assert.deepEqual({ kind: diagnostic.kind, params: diagnostic.params }, { kind: 'diagnostic', params: { result: 'obsm/X_pca', diagnostic: 'variance', pick } });
  // With no history it keeps no step and no state.
  assert.deepEqual({ step: diagnostic.step, state: diagnostic.state, history: diagnostic.history }, { step: null, state: null, history: null });
});

test('a picture left out (refused, too large or under the switch) is no figure', async () => {
  const page = await picturePage();
  const definition = page.dispatcher.catalog.get('view.picture');
  const conversation = createConversation({ id: 'c' });
  const text = { type: 'text', text: '<cellucid-data>{}</cellucid-data> The picture is left out.' };
  assert.equal(await takeFigure({ conversation, definition, args: {}, result: { isError: false, content: [text] }, history: null, before: null, store: null }), null);
  assert.equal(await takeFigure({ conversation, definition, args: {}, result: { isError: true, content: [{ type: 'text', text: 'Refused.' }] }, history: null, before: null, store: null }), null);
  assert.equal(await takeFigure({ conversation, definition: page.dispatcher.catalog.get('fields.count'), args: {}, result: { isError: false, content: [text, { type: 'image', data: PNG, mimeType: 'image/png' }] }, history: null, before: null, store: null }), null);
  assert.deepEqual(conversation.figures, []);
});

test('the images held: one per figure, replaced in place, let go by conversation and all at once, the bytes counted', () => {
  const memory = fakeMemory();
  const store = createFigureStore(memory);
  const a = store.put('c1', 'f1', new Blob([new Uint8Array(10)]));
  store.put('c1', 'f2', new Blob([new Uint8Array(5)]));
  store.put('c2', 'f1', new Blob([new Uint8Array(7)]));
  assert.equal(memory.counted.at(-1), 22);
  const b = store.put('c1', 'f1', new Blob([new Uint8Array(3)]));
  assert.notEqual(a, b);
  assert.equal(memory.urls.has(a), false, 'the picture replaced is let go');
  assert.equal(memory.counted.at(-1), 15);
  assert.equal(store.get('c1', 'f1').url, b);
  assert.equal(store.get('c1', 'f9'), null);
  store.release('c1');
  assert.equal(store.get('c1', 'f2'), null);
  assert.equal(memory.counted.at(-1), 7);
  store.clear();
  assert.equal(memory.urls.size, 0);
  assert.equal(memory.counted.at(-1), 0);
});

test('a transcript keeps the figures as recipes, never the pictures; it is refused when its figures and results disagree', () => {
  const conversation = createConversation({ id: 'chat-1', now: 1 });
  appendMessage(conversation, { role: 'user', text: 'Show me', turn: 't1', at: 2 });
  appendMessage(conversation, { role: 'assistant', turn: 't1', parts: [{ type: 'tool-call', id: 'c1', name: 'view_picture', args: {} }], epoch: 0 });
  appendMessage(conversation, {
    role: 'tool', turn: 't1',
    results: [{ id: 'c1', name: 'view_picture', title: 'Picture', isError: false, step: null, figure: 'f1', content: [{ type: 'text', text: '{}' }, { type: 'image', data: PNG, mimeType: 'image/png' }, { type: 'text', text: 'note' }] }],
  });
  conversation.figures.push({ id: 'f1', recipe: { tool: 'view.picture', params: { view: 'View 1' }, of: { kind: 'view' }, kind: 'view', state: null } });
  const transcript = transcriptOf(conversation);
  assert.deepEqual(transcript.figures, conversation.figures);
  assert.notEqual(transcript.figures, conversation.figures, 'a copy');
  assert.equal(JSON.stringify(transcript).includes(PNG), false);
  const saved = transcript.messages[2].results[0].content;
  assert.deepEqual(saved.map(item => item.type), ['text', 'text', 'text']);
  assert.match(saved[1].text, /f1/);

  // Read again: the figures come with it, and the model reads the line kept in the picture's place.
  const again = conversationFrom(transcript);
  assert.deepEqual(again.figures, transcript.figures);
  assert.match(modelMessages(again)[2].results[0].content[1].text, /f1/);

  // Figures out of order, without a recipe, or a result naming one not kept: not a transcript of this version.
  for (const figures of [
    [{ id: 'f2', recipe: {} }], [{ id: 'f1', recipe: null }], [{ id: 'f1', recipe: {} }, { id: 'f3', recipe: {} }], undefined,
  ]) assert.throws(() => conversationFrom({ ...transcript, figures }), TypeError, JSON.stringify(figures));
  assert.throws(() => conversationFrom({ ...transcript, figures: [] }), { code: 'conversation-figure-missing' });
});

/** Whether a schema (an action's result) holds an image's bytes anywhere, as `mcp-content.js` lifts pictures. */
function holdsImage(schema) {
  if (schema === null || typeof schema !== 'object') return false;
  if (schema.contentEncoding === 'base64' && String(schema.contentMediaType).startsWith('image/')) return true;
  return Object.values(schema.properties ?? {}).some(holdsImage) || holdsImage(schema.items) || (schema.oneOf ?? []).some(holdsImage);
}

test('the picture reads a recipe may name are the catalog\'s actions whose result is a picture', () => {
  const pictures = ACTION_DEFINITIONS.filter(definition => holdsImage(definition.result ?? null));
  assert.deepEqual(pictures.map(definition => definition.type).sort(), [...FIGURE_TOOLS].sort());
  for (const definition of pictures) assert.equal(definition.effect, 'read', definition.type);
});

test('a recipe from a file that names anything but its kind\'s picture read is refused when read and never dispatched', async () => {
  const page = await picturePage();
  const dispatched = [];
  const actions = { dispatch: (type, params) => { dispatched.push(type); return page.dispatcher.dispatch(type, params); } };
  // A recipe taken here is one a file may carry.
  const own = createConversation({ id: 'chat-1' });
  const { outcome } = await page.dispatcher.dispatch('view.picture', {});
  await takeFigure({
    conversation: own, definition: page.dispatcher.catalog.get('view.picture'), args: {}, history: page.history,
    before: page.history.shownHashes(), store: null,
    result: { isError: false, content: [{ type: 'text', text: `<cellucid-data>${JSON.stringify({ ...outcome, png: { image: 1 } })}</cellucid-data>` }, { type: 'image', data: outcome.png, mimeType: 'image/png' }] },
  });
  const genuine = own.figures[0].recipe;
  assert.equal(await figureStanding(page.history, genuine), 'live');
  const transcript = transcriptOf(own);
  assert.deepEqual(conversationFrom(transcript).figures, own.figures);

  // The same recipe naming an action that changes the page, a picture read of another kind, or no action: each
  // hashes as the genuine one, so its card would read live and draw.
  const forged = [
    { ...genuine, tool: 'color.by', params: { field: 'leiden' } },
    { ...genuine, kind: 'diagnostic', tool: 'compute.remove', params: { result: 'obsm/X_umap' } },
    { ...genuine, kind: 'diagnostic' },
    { ...genuine, tool: undefined },
    { ...genuine, kind: 'toString' },
    { ...genuine, params: ['View 1'] },
  ];
  for (const recipe of forged) {
    const figures = [{ id: 'f1', recipe }];
    assert.throws(() => conversationFrom({ ...transcript, figures }), { code: 'conversation-figure-recipe' }, JSON.stringify(recipe));
    await assert.rejects(drawFigure(actions, recipe), { code: 'conversation-figure-recipe' }, JSON.stringify(recipe));
    // A share writes the pictures of the conversations the history keeps, as it keeps them.
    const pictures = createFigurePictures({ store: createFigureStore(fakeMemory()), actions, history: () => page.history, shown: () => null });
    assert.deepEqual(await pictures.picturesOf([{ history: page.history.active.id, conversation: 'chat-1', transcript: { ...transcript, figures } }]), []);
  }
  assert.deepEqual(dispatched, []);
  assert.equal(page.state.colors.by, 'cell_type');
});
