/**
 * A large dataset opens with a first view and grows to the cells asked for;
 * the person sees it grow. An agent or a notebook's script sees an answer
 * like any other: a dataset of 219,731 cells was told as "a part was opened",
 * and what it computed on the first view was out of date a moment later.
 * So what is still to come has one home (`data/opening-rest.js`):
 *
 * - what a notebook or an agent computes, analyzes or writes begins once the
 *   opening has come to rest, by its event; the person's own begins at once,
 *   and what waits holds up nothing else;
 * - the dataset's summary says what is still to come, and answers at rest
 *   when asked to;
 * - any other read an agent makes meanwhile says that it is half way.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { createActionCatalog, defineAction } from '../assets/js/app/actions/catalog.js';
import { createActionDispatcher } from '../assets/js/app/actions/dispatcher.js';
import { getActionCatalog } from '../assets/js/app/actions/index.js';
import { createAgentCalls } from '../assets/js/app/agent/bridge/agent-calls.js';
import { toolIndexOf } from '../assets/js/app/agent/bridge/mcp-tools.js';
import { runToolCall } from '../assets/js/app/agent/bridge/tool-call.js';
import { GROWING_NOTE, REPLACED_NOTE } from '../assets/js/app/agent/while-opening.js';
import { createDatasetReads } from '../assets/js/app/reads/dataset.js';
import { schemaProblem } from '../assets/js/app/actions/schema.js';
import { beginOpening } from '../assets/js/data/opening-progress.js';
import { firstViewStands, openingAtRest, openingBegins, openingOf, setOpeningGrowth } from '../assets/js/data/opening-rest.js';
import { isCancellation } from '../assets/js/utils/abort.js';
import { toolNamesIn } from './helpers/tool-names.mjs';
import { settle } from './helpers/virtual-time.mjs';

const NONE = Object.freeze({ type: 'object', additionalProperties: false, properties: {} });
const AGENT = Object.freeze({ origin: 'agent', agent: 'Claude', turn: 'turn-1' });
const NOTEBOOK = Object.freeze({ origin: 'host', host: 'python', turn: 'cell-1' });

test.afterEach(() => setOpeningGrowth(null));

/** A page of four actions, recording what began: one that needs every cell, a cheap change, a read, a read that may wait. */
function page() {
  const action = (type, effect, more = {}) => defineAction({
    type, title: type, summary: 'x', group: 'T', params: NONE, reads: [], effect, describe: () => type, code: () => 'x()',
    ...(effect === 'read' ? { result: NONE } : effect === 'state' ? { touches: ['filters'] } : {}), ...more,
  });
  const catalog = createActionCatalog([
    action('file.write', 'outside', { awaitsOpening: true, result: NONE }),
    action('cheap.set', 'state'), action('some.read', 'read'),
    action('some.summary', 'read', {
      params: { ...NONE, properties: { when_open: { type: 'boolean', default: false } } }, awaitsOpening: params => params.when_open === true,
    }),
  ]);
  const actions = createActionDispatcher({ catalog });
  const began = [];
  for (const { type } of catalog.list()) actions.provide(type, () => { began.push(type); return {}; });
  return { actions, catalog, began };
}

test('what an agent or a notebook makes of every cell begins once the cells asked for are open; the person\'s, a cheap change and a read begin at once', async () => {
  const { actions, began } = page();
  setOpeningGrowth({ to: 219_731, stopped: null });
  const heard = [];
  actions.subscribe(event => { if (event.kind.startsWith('wait')) heard.push([event.kind, event.opening === true]); });
  const written = [actions.dispatch('file.write', {}, AGENT), actions.dispatch('file.write', {}, NOTEBOOK)];
  await settle();
  assert.deepEqual(began, []);
  assert.deepEqual(heard, [['waiting', true], ['waiting', true]], 'whoever asked is told what it waits for');
  // It holds up nothing: the person's own, a change, a read, what waits for the page to be idle.
  await actions.dispatch('file.write', {});
  await actions.dispatch('cheap.set', {});
  await actions.dispatch('some.read', {}, AGENT);
  await actions.dispatch('some.summary', {}, AGENT);
  await actions.idle();
  await actions.whenLanded();
  assert.deepEqual(began, ['file.write', 'cheap.set', 'some.read', 'some.summary']);
  const summary = actions.dispatch('some.summary', { when_open: true }, AGENT);
  // A step of the growth is not its end.
  setOpeningGrowth({ to: 219_731, stopped: null });
  await settle();
  assert.equal(began.length, 4);
  setOpeningGrowth(null);
  await Promise.all([...written, summary]);
  assert.deepEqual(began.slice(4).sort(), ['file.write', 'file.write', 'some.summary']);
  assert.deepEqual(heard.filter(([kind]) => kind === 'waited').length, 3);
});

test('a growth that stopped is at rest, and so is an opening that ended; one begun meanwhile is waited for too', async () => {
  let rested = false;
  setOpeningGrowth({ to: 10, stopped: null });
  const rest = openingAtRest().then(() => { rested = true; });
  const opening = beginOpening({ title: 'Pancreas' });
  setOpeningGrowth({ to: 10, stopped: 'The host closed the connection.' });
  await settle();
  assert.equal(rested, false, 'another dataset is on its way');
  // The first view is drawn and the rest of its cells follow, in that order: no moment between is at rest.
  setOpeningGrowth({ to: 500, stopped: null });
  opening.end();
  await settle();
  assert.equal(rested, false);
  setOpeningGrowth(null);
  await rest;
  // An opening that failed or was canceled leaves what was there: nothing more is to come.
  const failed = beginOpening({ title: 'Nowhere' });
  const after = openingAtRest();
  failed.dismiss({ failed: true });
  await after;
});

test('one stopped while it waits has done nothing', async () => {
  const { actions, began } = page();
  setOpeningGrowth({ to: 10, stopped: null });
  const controller = new AbortController();
  const waiting = actions.dispatch('file.write', {}, { ...AGENT, signal: controller.signal }).catch(error => error);
  await settle();
  actions.stop({ turn: AGENT.turn });
  assert.ok(isCancellation(await waiting));
  setOpeningGrowth(null);
  await settle();
  assert.deepEqual(began, []);
});

test('every computation, analysis and file of the catalog waits for the cells asked for; no change of what is shown does', () => {
  const waits = getActionCatalog().list().filter(each => each.awaitsOpening({})).map(each => each.type);
  for (const { type, prepares, group } of getActionCatalog().list()) {
    if (prepares || group === 'Exports' || type === 'analysis.run') assert.ok(waits.includes(type), type);
  }
  for (const type of ['color.by', 'filter.enable', 'dataset.open', 'cells.open', 'analysis.cancel', 'dataset.summary']) assert.ok(!waits.includes(type), type);
  assert.equal(getActionCatalog().get('dataset.summary').awaitsOpening({ when_open: true }), true);
  const whole = { type: 'x.whole', title: 'Whole', summary: 'x', group: 'T', params: NONE, reads: [], effect: 'outside', result: NONE, describe: () => 'x', code: () => 'x()' };
  assert.throws(() => defineAction({ ...whole, awaitsOpening: 'yes' }), { code: 'action-awaits-opening' });
});

test('the summary says how many cells are still to come, from the first view on, and why reading them stopped', async () => {
  const state = {
    pointCount: 96_540, cellIdentity: { n: 96_540, nOriginal: 219_731, isSubset: true, digest: 'abc' }, obsData: { fields: [] },
    getVarAxisGeneCount: () => 0,
  };
  const opening = async () => {
    const out = await createDatasetReads({ state, viewer: {}, dataSourceManager: null }).summary();
    assert.equal(schemaProblem(getActionCatalog().get('dataset.summary').result, out), null);
    return out.cells.opening;
  };
  assert.equal(await opening(), null);
  setOpeningGrowth({ to: 219_731, stopped: null });
  assert.deepEqual(await opening(), { to: 219_731, stopped: null });
  setOpeningGrowth({ to: 219_731, stopped: 'The host closed the connection.' });
  assert.deepEqual(await opening(), { to: 219_731, stopped: 'The host closed the connection.' });
  setOpeningGrowth(null);
  // Its first view drawn, its growth not begun: its reader's plan says it.
  const first = beginOpening({ title: 'Lung' });
  assert.deepEqual(openingOf({ growth: { target: 219_731 } }), { to: 219_731, stopped: null });
  first.end();
  assert.equal(openingOf({ growth: { target: 219_731 } }), null);
});

test('an agent\'s read meanwhile says that it is half way, unless it waited for the end', async () => {
  const { actions, catalog } = page();
  const said = async (name, args = {}) => (await runToolCall({ actions, tools: toolIndexOf(catalog), name, args, agent: 'Claude', turn: 't', signal: null })).result.content[0].text;
  setOpeningGrowth({ to: 10, stopped: null });
  assert.ok((await said('some_read')).endsWith(GROWING_NOTE));
  assert.ok(!(await said('cheap_set')).includes(GROWING_NOTE));
  const summary = said('some_summary', { when_open: true });
  await settle();
  setOpeningGrowth(null);
  assert.ok(!(await summary).includes('[Cellucid'));
  assert.ok(!(await said('some_read')).includes('[Cellucid'));
  const other = beginOpening({ title: 'Lung' });
  assert.ok((await said('some_read')).endsWith(REPLACED_NOTE));
  other.end();
  const tools = toolIndexOf(getActionCatalog());
  assert.deepEqual([...toolNamesIn(GROWING_NOTE), ...toolNamesIn(REPLACED_NOTE)].filter(name => !tools.has(name)), []);
});

test('a call whose time runs out while it waits for the cells ends, saying that the opening goes on and what tells how far it is', async () => {
  const { actions, began } = page();
  const answers = [];
  const timers = [];
  const calls = createAgentCalls({
    actions, kind: 'connector', callLimitMs: 50, history: { current: () => null }, seenStore: null,
    timers: { setTimeout: run => timers.push(run), clearTimeout() {} },
    onAsking() {}, onAnswered() {}, onResult: (id, result) => answers.push([id, result]),
  });
  setOpeningGrowth({ to: 219_731, stopped: null });
  calls.run({ id: 'c1', tool: 'file_write', args: {}, agent: 'Claude', connection: { id: 'k' } });
  await settle();
  timers[0]();
  await settle();
  assert.equal(answers[0][1].isError, true);
  assert.match(answers[0][1].content[0].text, /did not run.*219,731 cells.*dataset_summary/s);
  assert.deepEqual(began, []);
  calls.destroy();
});

test('an opening, its first view and its growth are each told as they come', async () => {
  const heard = [];
  const ending = new AbortController();
  const tell = (name, promise) => promise.then(() => heard.push(name), () => heard.push(`${name}: ended`));
  void tell('first view', firstViewStands());
  await settle();
  assert.deepEqual(heard.splice(0), ['first view'], 'nothing is being opened');
  void tell('begins', openingBegins());
  void tell('another begins', openingBegins(ending.signal));
  ending.abort();
  await settle();
  assert.deepEqual(heard.splice(0), ['another begins: ended']);
  const opening = beginOpening({ title: 'Suo' });
  void tell('first view', firstViewStands());
  void tell('at rest', openingAtRest());
  await settle();
  assert.deepEqual(heard.splice(0), ['begins']);
  // The rest of its cells is on its way before the first view is drawn.
  setOpeningGrowth({ to: 560_646, stopped: null });
  opening.end();
  await settle();
  assert.deepEqual(heard.splice(0), ['first view']);
  void tell('begins', openingBegins());
  await settle();
  assert.deepEqual(heard.splice(0), ['begins'], 'a growth is an opening under way');
  setOpeningGrowth(null);
  await settle();
  assert.deepEqual(heard, ['at rest']);
});
