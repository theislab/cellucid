/**
 * Staleness follows the inputs that actually changed, each named with its own
 * cause: a test must not read "stale since step 4 ("Showed
 * UMAP · 2D in View 1"): Filters changed … Hidden cells changed … Views
 * changed" when step 4 only kept a view (every reason citing the first change
 * of any input: keeping a view changes the per-view domains' values
 * (`filters`, `visibility`, `views` gain an entry) though no cell the test
 * used changed). A per-view input is compared at the view the step acted
 * in (its owner's `partRead` and `part`), and each reason names its own
 * input's step.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { createActionCatalog, defineAction } from '../assets/js/app/actions/catalog.js';
import { createActionDispatcher } from '../assets/js/app/actions/dispatcher.js';
import { createDomainRegistry } from '../assets/js/app/actions/domains.js';
import { historyActions } from '../assets/js/app/actions/definitions/history.js';
import { createHistoryController } from '../assets/js/app/history/history.js';
import { staleReasons } from '../assets/js/app/history/provenance.js';
import { viewPart, viewPartRead } from '../assets/js/app/state/domains/view-list.js';
import { createFiltersDomain } from '../assets/js/app/state/domains/filters.js';
import { createVisibilityDomain } from '../assets/js/app/state/domains/visibility.js';
import { createActiveFieldDomain } from '../assets/js/app/state/domains/active-field.js';
import { createViewsDomain } from '../assets/js/app/state/domains/views.js';
import { createColorsDomain } from '../assets/js/app/state/domains/colors.js';
import { createCameraDomain } from '../assets/js/app/state/domains/camera.js';
import { createHighlightsDomain } from '../assets/js/app/state/domains/highlights.js';

/** A state or viewer every method of which answers null: the owners' parts read neither. */
const STUB = new Proxy({}, { get: () => () => null });
const object = (required, properties) => ({ type: 'object', additionalProperties: false, required, properties });
const INT = object(['v'], { v: { type: 'integer' } });
const VIEW = object(['view', 'v'], { view: { type: 'integer' }, v: { type: 'integer' } });

/** @param {{defs?: object[], provide?: (dispatcher: object, state: object) => void, highlights?: unknown, parts?: object}} [more] - More actions, and highlights in their own shape with their owner's parts */
async function page({ defs: more = [], provide = () => {}, highlights = 0, parts = {} } = {}) {
  // Per-view values shaped as the real ones: one entry per view, live first.
  const state = {
    views: { layout: 'grid', focus: 0, views: [{ embedding: { key: 'X_umap', columns: [0, 1] } }] },
    filters: { views: [[]] },
    visibility: { views: [Uint32Array.of()] },
    highlights,
    test: 0,
  };
  const perView = id => ({
    capture: () => structuredClone(state[id]),
    restore: value => { state[id] = structuredClone(value); },
    partRead: viewPartRead,
    part: viewPart,
  });
  const domains = createDomainRegistry();
  // The views owner's own parts: a step reads that the view it ran in is there, not what the view shows.
  const viewsOwner = createViewsDomain({ state: STUB, viewer: STUB, refreshUi: () => {} });
  domains.provide('views', { ...perView('views'), partRead: viewsOwner.partRead, part: viewsOwner.part });
  domains.provide('filters', perView('filters'));
  domains.provide('visibility', perView('visibility'));
  domains.provide('highlights', { capture: () => state.highlights, restore: value => { state.highlights = value; }, ...parts });
  domains.provide('analysis', { capture: () => state.test, restore: value => { state.test = value; } });
  for (const id of domains.missing()) domains.provide(id, { capture: () => state[id] ?? null, restore: value => { state[id] = value; } });
  const defs = [
    // As a differential test: it reads the cells the view in focus shows and the highlights.
    defineAction({ type: 'test.run', title: 't', summary: 'x', group: 'T', params: object([], {}), touches: ['analysis'], reads: ['filters', 'visibility', 'views', 'highlights'], effect: 'state', describe: () => 'Ran the test', code: () => 't()' }),
    defineAction({ type: 'view.keep', title: 'k', summary: 'x', group: 'T', params: object([], {}), touches: ['views', 'filters', 'visibility'], reads: [], effect: 'view', describe: () => 'Kept a view', code: () => 'k()' }),
    defineAction({ type: 'view.show', title: 's', summary: 'x', group: 'T', params: VIEW, touches: ['views'], reads: [], effect: 'view', describe: p => `Showed embedding ${p.v} in view ${p.view}`, code: () => 's()' }),
    defineAction({ type: 'view.focus', title: 'f', summary: 'x', group: 'T', params: INT, touches: ['views'], reads: [], effect: 'view', describe: p => `Focused view ${p.v}`, code: () => 'f()' }),
    defineAction({ type: 'filter.hide', title: 'h', summary: 'x', group: 'T', params: VIEW, touches: ['filters'], reads: [], effect: 'state', describe: p => `Hid ${p.v}`, code: () => 'h()' }),
    defineAction({ type: 'cells.hide', title: 'c', summary: 'x', group: 'T', params: VIEW, touches: ['visibility'], reads: [], effect: 'state', describe: p => `Hid cell ${p.v}`, code: () => 'c()' }),
    defineAction({ type: 'page.set', title: 'p', summary: 'x', group: 'T', params: INT, touches: ['highlights'], reads: [], effect: 'state', describe: p => `Highlighted ${p.v}`, code: () => 'p()' }),
  ];
  const dispatcher = createActionDispatcher({ catalog: createActionCatalog([...defs, ...more, ...historyActions]) });
  provide(dispatcher, state);
  dispatcher.provide('test.run', () => { state.test += 1; });
  dispatcher.provide('view.keep', () => {
    // Keep view: a new view copies the live one's state, and every per-view value gains its entry.
    state.views = { ...state.views, views: [...state.views.views, { ...state.views.views[0] }] };
    state.filters = { views: [...state.filters.views, structuredClone(state.filters.views[0])] };
    state.visibility = { views: [...state.visibility.views, Uint32Array.from(state.visibility.views[0])] };
  });
  dispatcher.provide('view.show', ({ view, v }) => {
    state.views = { ...state.views, views: state.views.views.map((entry, i) => (i === view ? { ...entry, embedding: { key: `X_${v}`, columns: [0, 1] } } : entry)) };
  });
  dispatcher.provide('view.focus', ({ v }) => { state.views = { ...state.views, focus: v }; });
  dispatcher.provide('filter.hide', ({ view, v }) => {
    state.filters = { views: state.filters.views.map((list, i) => (i === view ? [...list, { field: { source: 'obs', key: 'cell_type' }, hidden: [String(v)] }] : list)) };
  });
  dispatcher.provide('cells.hide', ({ view, v }) => {
    state.visibility = { views: state.visibility.views.map((cells, i) => (i === view ? Uint32Array.from([...cells, v]) : cells)) };
  });
  dispatcher.provide('page.set', ({ v }) => { state.highlights = v; });
  let n = 0;
  const history = createHistoryController({
    dispatcher, domains, dataset: { id: 'd', name: 'D', cellOrder: null },
    newHistoryId: () => `t-00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`,
  });
  await history.startHistory();
  const step = async (type, params = {}) => (await dispatcher.dispatch(type, params)).step;
  const stale = async () => (await dispatcher.dispatch('history.stale', {})).outcome.stale;
  return { history, step, stale, dispatcher };
}

test('keeping a view, or changing another view, makes no result stale: no cell it used changed', async () => {
  const { step, stale } = await page();
  await step('test.run');
  await step('view.keep');
  assert.deepEqual(await stale(), [], 'a view kept');
  await step('filter.hide', { view: 1, v: 3 });
  await step('cells.hide', { view: 1, v: 7 });
  assert.deepEqual(await stale(), [], 'another view\'s filters and hidden cells');
  await step('view.focus', { v: 1 });
  assert.deepEqual(await stale(), [], 'the focus is the name context, never an input');
});

test('the view a result ran in showing another embedding makes it no less current: what a view shows decides none of its cells', async () => {
  const { step, stale } = await page();
  await step('test.run');
  // A computed embedding that becomes the view (Show when done), or one a person chooses.
  await step('view.show', { view: 0, v: 7 });
  assert.deepEqual(await stale(), [], 'the view it ran in shows another embedding');
  await step('view.keep');
  await step('view.show', { view: 1, v: 8 });
  assert.deepEqual(await stale(), [], 'a kept view shows another embedding');
});

test('a result is stale when the view it ran in changes, each input with the step that changed it', async () => {
  const { step, stale } = await page();
  const ran = await step('test.run');
  await step('view.keep');
  const hid = await step('filter.hide', { view: 0, v: 2 });
  const page2 = await step('page.set', { v: 5 });
  const cell = await step('cells.hide', { view: 0, v: 9 });
  const found = await stale();
  assert.equal(found.length, 1);
  assert.equal(found[0].step, ran.id);
  assert.equal(found[0].cause.step, hid.id, 'stale since the first of them');
  assert.deepEqual(found[0].reasons, [
    // Two views open: each step names the view it changed.
    `Filters changed at step ${hid.id.slice(1)} ("Hid 2 in View 1").`,
    `Hidden cells changed at step ${cell.id.slice(1)} ("Hid cell 9 in View 1").`,
    `Highlights changed at step ${page2.id.slice(1)} ("Highlighted 5").`,
  ].sort((a, b) => ['Filters', 'Hidden', 'Highlights'].indexOf(a.split(' ')[0]) - ['Filters', 'Hidden', 'Highlights'].indexOf(b.split(' ')[0])));
});

test('a result run in a kept view follows that view, not the live one', async () => {
  const { step, stale } = await page();
  await step('view.keep');
  await step('view.focus', { v: 1 });
  const ran = await step('test.run');
  await step('view.focus', { v: 0 });
  await step('filter.hide', { view: 0, v: 4 });
  assert.deepEqual(await stale(), [], 'the live view changed, not the one it ran in');
  await step('filter.hide', { view: 1, v: 4 });
  assert.deepEqual((await stale()).map(entry => entry.step), [ran.id]);
});

test('every reason names its own cause; a deleted cause is said as such', () => {
  const entry = {
    inputs: ['filters', 'history', 'highlights'],
    causes: { filters: { id: 's4', label: 'Hid Alpha' }, history: null, highlights: null },
  };
  assert.deepEqual(staleReasons(entry), [
    'Filters changed at step 4 ("Hid Alpha").',
    'The branch it shows has changed since.',
    'Highlights changed since (the step that changed it is no longer in the history).',
  ]);
});

test('a delete applies a result again only when the deleted step changed the view it ran in', async () => {
  const { history, step, dispatcher } = await page();
  await step('view.keep');
  const other = await step('filter.hide', { view: 1, v: 3 });
  const own = await step('filter.hide', { view: 0, v: 2 });
  const ran = await step('test.run');
  let runs = 0;
  dispatcher.subscribe(event => { if (event.kind === 'start' && event.type === 'test.run') runs += 1; });
  // The other view's filter: the step below that hid in this view writes the filters and is applied again; the test is not.
  assert.deepEqual(history.deletePlan(other.id).reapply, [own.id]);
  assert.deepEqual(history.deletePlan(own.id).reapply, [ran.id]);
  const first = (await dispatcher.dispatch('history.step.delete', { step: other.id })).outcome;
  assert.deepEqual([first.reapplied, runs], [[own.id], 0]);
  const second = (await dispatcher.dispatch('history.step.delete', { step: own.id })).outcome;
  assert.deepEqual([second.reapplied, runs], [[ran.id], 1]);
});

test('a step reads the highlight pages it took and no other: a page beside them makes nothing stale and applies nothing again', async () => {
  const owner = createHighlightsDomain({ state: STUB, refreshUi: () => {} });
  const parts = { canonical: owner.canonical, partRead: owner.partRead, part: owner.part, canonicalPart: owner.canonicalPart };
  const NAMES = { type: 'array', items: { type: 'string' } };
  const reading = (type, params, touches) => defineAction({ type, title: 't', summary: 'x', group: 'T', params, touches, reads: ['highlights'], effect: 'state', describe: () => type, code: () => 'x()' });
  const touching = (type, params) => defineAction({ type, title: 't', summary: 'x', group: 'T', params, touches: ['highlights'], reads: [], effect: 'state', describe: () => type, code: () => 'x()' });
  const defs = [
    touching('page.make', object(['name', 'cells'], { name: { type: 'string' }, cells: { type: 'array', items: { type: 'integer' } } })),
    touching('page.rename', object(['name', 'to'], { name: { type: 'string' }, to: { type: 'string' } })),
    touching('page.add', object(['name', 'v'], { name: { type: 'string' }, v: { type: 'integer' } })),
    reading('field.create-from-pages', object(['pages'], { pages: { type: 'array', items: object(['page'], { page: { type: 'string' } }) } }), ['field-overlays']),
    reading('compute.score', object(['cells'], { cells: { type: 'string' } }), ['computed']),
    reading('analysis.run', object(['analysis', 'pages'], { analysis: { type: 'string' }, pages: NAMES }), ['analysis']),
    reading('analysis.differential.set', object([], {}), ['analysis']),
  ];
  let n = 0;
  const made = { 'field-overlays': null, computed: null, 'gene-sets': null };
  const { history, step, stale } = await page({
    defs, parts, highlights: { active: null, pages: [] },
    provide(dispatcher, state) {
      const edit = (name, change) => { state.highlights = { ...state.highlights, pages: state.highlights.pages.map(each => (each.name === name ? change(each) : each)) }; };
      const group = cells => ({ id: `highlight_${++n}`, type: 'lasso', label: 'g', enabled: true, cells: Uint32Array.from(cells) });
      dispatcher.provide('page.make', ({ name, cells }) => { state.highlights = { active: null, pages: [...state.highlights.pages, { id: `page_${++n}`, name, color: '#000000', groups: [group(cells)] }] }; });
      dispatcher.provide('page.rename', ({ name, to }) => { edit(name, each => ({ ...each, name: to })); });
      dispatcher.provide('page.add', ({ name, v }) => { edit(name, each => ({ ...each, groups: [...each.groups, group([v])] })); });
      dispatcher.provide('field.create-from-pages', () => { state['field-overlays'] = { userFields: [] }; });
      dispatcher.provide('compute.score', () => { state.computed = { score: 1 }; });
      const idOf = name => state.highlights.pages.find(each => each.name === name).id;
      dispatcher.provide('analysis.run', ({ pages }) => {
        const result = { kind: 'differential', provenance: { pages: pages.map(name => ({ name, cells: 1, digest: 'd' })) } };
        state.test = { windows: [], docked: { modes: { differential: { settings: { options: {} }, result } } } };
      });
      dispatcher.provide('analysis.differential.set', () => {
        state.test = { windows: [], docked: { modes: { differential: { settings: { options: { pageA: idOf('Alphas'), pageB: `restof__${idOf('Alphas')}` } }, result: null } } } };
      });
    },
  });
  await step('page.make', { name: 'A', cells: [1] });
  await step('page.make', { name: 'B', cells: [2] });
  const beside = await step('page.make', { name: 'Beside', cells: [3] });
  const field = await step('field.create-from-pages', { pages: [{ page: 'A' }, { page: 'B' }] });
  const scored = await step('compute.score', { cells: 'page:A' });
  const ran = await step('analysis.run', { analysis: 'differential', pages: ['A', 'Rest of B'] });
  const staleIds = async () => (await stale()).map(each => each.step);
  await step('page.make', { name: 'Third', cells: [4] });
  await step('page.rename', { name: 'A', to: 'Alphas' });
  await step('page.add', { name: 'Beside', v: 5 });
  assert.deepEqual(await staleIds(), [], 'a page made, renamed, and changed beside those the steps took');
  assert.equal(history.deletePlan(beside.id).reapply.some(id => [field.id, scored.id, ran.id].includes(id)), false, 'nor does a delete of one apply them again');
  await step('page.add', { name: 'B', v: 6 });
  assert.deepEqual(await staleIds(), [field.id, ran.id], 'the cells of a page two of them took');
  await step('page.add', { name: 'Alphas', v: 7 });
  assert.deepEqual(await staleIds(), [field.id, scored.id, ran.id]);
  // Options chosen, nothing computed on them: they follow which pages there are, not what these hold.
  const options = await step('analysis.differential.set');
  await step('page.add', { name: 'Alphas', v: 8 });
  assert.equal((await staleIds()).includes(options.id), false);
});

test('the real per-view owners compare the view a step acted in', () => {
  const owners = {
    filters: createFiltersDomain({ state: STUB, refreshUi: () => {} }),
    visibility: createVisibilityDomain({ state: STUB, refreshUi: () => {} }),
    'active-field': createActiveFieldDomain({ state: STUB, refreshUi: () => {} }),
    colors: createColorsDomain({ state: STUB, refreshUi: () => {} }),
    camera: createCameraDomain({ state: STUB, viewer: STUB, refreshUi: () => {} }),
  };
  for (const [id, owner] of Object.entries(owners)) {
    const which = owner.partRead({ views: { focus: 1 } });
    assert.deepEqual(owner.part({ views: ['a', 'b'] }, which), 'b', `${id} gives the view's part`);
    assert.equal(owner.partMade, undefined, `${id} is left as a whole value by the step that changed it`);
  }
  // The views owner: the part a step read is that the view it acted in is there, whatever it shows.
  const views = createViewsDomain({ state: STUB, viewer: STUB, refreshUi: () => {} });
  const at = views.partRead({ views: { focus: 1 } });
  assert.equal(views.part({ views: [{ embedding: null }, { embedding: { key: 'X_umap', columns: [0, 1] } }] }, at),
    views.part({ views: [{ embedding: null }, { embedding: { key: 'X_pca', columns: [0, 1] } }] }, at), 'another embedding in that view');
  assert.notEqual(views.part({ views: [{ embedding: null }] }, at), views.part({ views: [{ embedding: null }, { embedding: null }] }, at), 'that view gone');
  assert.equal(views.partMade, undefined, 'views is left as a whole value by the step that changed it');
  const which = viewPartRead({ views: { focus: 1 } });
  assert.equal(viewPart({ views: ['a'] }, which), undefined);
  assert.equal(viewPart(null, viewPartRead({ views: { focus: 0 } })), undefined);
  assert.equal(viewPartRead({ views: undefined }), undefined, 'the views it ran with not known: the whole value');
});
