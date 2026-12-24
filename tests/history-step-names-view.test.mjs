/**
 * With several views, a step that changed one of them says which, so a
 * reader can tell which panel it changed: its views (`Step.views`, which its
 * history row shows beside its label, one line) and its sentence ("Colored
 * by gene Sox9 in View 2 "Early"", which the methods text says). The history
 * names the views a step changed, found from what changed in each per-view
 * domain, as the Compare views list names them (`viewNameInValue`, with a
 * view's label); one view, every view, a text that names a view already,
 * and keeping or removing a view name none. Its label stays its action's.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { createActionCatalog, defineAction } from '../assets/js/app/actions/catalog.js';
import { createActionDispatcher } from '../assets/js/app/actions/dispatcher.js';
import { createDomainRegistry } from '../assets/js/app/actions/domains.js';
import { historyActions } from '../assets/js/app/actions/definitions/history.js';
import { createHistoryController } from '../assets/js/app/history/history.js';
import { methodsParagraph } from '../assets/js/app/history/exports/methods.js';

const object = (required, properties) => ({ type: 'object', additionalProperties: false, required, properties });

async function page() {
  const state = {
    views: { layout: 'grid', focus: 0, liveHidden: false, views: [{ embedding: null }] },
    'active-field': { views: [null] },
  };
  const perView = id => ({ capture: () => structuredClone(state[id]), restore: value => { state[id] = structuredClone(value); } });
  const domains = createDomainRegistry();
  domains.provide('views', perView('views'));
  domains.provide('active-field', perView('active-field'));
  for (const id of domains.missing()) domains.provide(id, { capture: () => null, restore: () => {} });
  const defs = [
    defineAction({ type: 'color.gene', title: 'c', summary: 'x', group: 'T', params: object(['gene'], { gene: { type: 'string' } }), touches: ['active-field'], reads: [], effect: 'state', describe: p => `Colored by gene ${p.gene}`, code: p => `color(${JSON.stringify(p.gene)})` }),
    defineAction({ type: 'color.all', title: 'a', summary: 'x', group: 'T', params: object([], {}), touches: ['active-field'], reads: [], effect: 'view', describe: () => 'Colored every view gray', code: () => 'gray()' }),
    defineAction({ type: 'view.keep', title: 'k', summary: 'x', group: 'T', params: object([], { name: { type: 'string' } }), touches: ['views', 'active-field'], reads: [], effect: 'view', describe: () => 'Kept a view', code: () => 'keep()' }),
    defineAction({ type: 'view.focus', title: 'f', summary: 'x', group: 'T', params: object(['v'], { v: { type: 'integer' } }), touches: ['views'], reads: [], effect: 'view', describe: p => `Focused View ${p.v + 1}`, code: () => 'f()' }),
    defineAction({ type: 'view.color', title: 'v', summary: 'x', group: 'T', params: object(['v'], { v: { type: 'integer' } }), touches: ['active-field'], reads: [], effect: 'view', describe: p => `Colored View ${p.v + 1} red`, code: () => 'v()' }),
    defineAction({ type: 'labels.show', title: 'l', summary: 'x', group: 'T', params: object([], {}), touches: ['settings', 'views'], reads: [], effect: 'view', describe: () => 'Show labels: on', code: () => 'labels()' }),
  ];
  const dispatcher = createActionDispatcher({ catalog: createActionCatalog([...defs, ...historyActions]) });
  const colorView = (index, entry) => { state['active-field'] = { views: state['active-field'].views.map((ref, i) => (i === index ? entry : ref)) }; };
  dispatcher.provide('color.gene', ({ gene }) => colorView(state.views.focus, { source: 'var', key: gene }));
  dispatcher.provide('color.all', () => { state['active-field'] = { views: state['active-field'].views.map(() => ({ source: 'obs', key: 'gray' })) }; });
  dispatcher.provide('view.keep', ({ name }) => {
    state.views = { ...state.views, views: [...state.views.views, { embedding: null, ...(name === undefined ? {} : { name }) }] };
    state['active-field'] = { views: [...state['active-field'].views, structuredClone(state['active-field'].views[0])] };
  });
  dispatcher.provide('view.focus', ({ v }) => { state.views = { ...state.views, focus: v }; });
  dispatcher.provide('view.color', ({ v }) => colorView(v, { source: 'obs', key: 'red' }));
  // The centroid switches are the selected view's own, in the views' value.
  dispatcher.provide('labels.show', () => {
    state.views = { ...state.views, views: state.views.views.map((view, i) => (i === state.views.focus ? { ...view, centroids: { points: false, labels: true } } : view)) };
  });
  let n = 0;
  const history = createHistoryController({
    dispatcher, domains, dataset: { id: 'd', name: 'D', cellOrder: null },
    newHistoryId: () => `t-00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`,
  });
  await history.startHistory();
  const step = async (type, params = {}) => (await dispatcher.dispatch(type, params)).step;
  return { history, step };
}

test('with several views a step names the view it changed, beside its label and in its sentence; with one view it does not', async () => {
  const { history, step } = await page();
  const texts = made => [made.label, made.views, made.sentence];
  assert.deepEqual(texts(await step('color.gene', { gene: 'Pdx1' })), ['Colored by gene Pdx1', [], 'Colored by gene Pdx1'], 'one view: nothing to tell apart');
  assert.deepEqual(texts(await step('view.keep', { name: 'Early' })), ['Kept a view', [], 'Kept a view'], 'keeping a view names itself');
  await step('view.focus', { v: 1 });
  assert.deepEqual(texts(await step('color.gene', { gene: 'Sox9' })), ['Colored by gene Sox9', ['View 2'], 'Colored by gene Sox9 in View 2 "Early"']);
  await step('view.focus', { v: 0 });
  assert.deepEqual(texts(await step('color.gene', { gene: 'Neurog3' })), ['Colored by gene Neurog3', ['View 1'], 'Colored by gene Neurog3 in View 1']);
  assert.deepEqual(texts(await step('labels.show')), ['Show labels: on', ['View 1'], 'Show labels: on in View 1'], 'a switch of the selected view, not of every panel');
  assert.deepEqual(texts(await step('color.all')), ['Colored every view gray', [], 'Colored every view gray'], 'every view changed: none to name');
  assert.deepEqual(texts(await step('view.color', { v: 1 })), ['Colored View 2 red', [], 'Colored View 2 red'], 'a text that names its view already');
  // The methods text says it too: it is written from the steps' sentences.
  const text = methodsParagraph({ history: history.historyRecord(history.active.id), catalog: history.catalog, dataset: { name: 'Pancreas', cells: 10 } });
  assert.match(text, /Sox9 in View 2 "Early"/);
  assert.match(text, /Neurog3 in View 1/);
});
