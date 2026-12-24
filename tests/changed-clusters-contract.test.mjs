/**
 * What a saved state says of clusters that come out different here
 * (`app/state/domains/fields.js` `showsGroupsOf`, `left-out.js`), on the
 * compute page: the product's kernels, the computed store on disk, a real
 * history over the state's own domains (names, filters, colors, highlights),
 * and a sender's saved history whose values this browser does not hold.
 *
 * Cluster 3 of one run is not cluster 3 of another, so a filter, a limit,
 * colors, names and order given to numbered clusters are left out where the
 * clusters here are not the ones they were given to, in one sentence, and a
 * highlight keeps its cells and names no cluster. A category with a name of
 * its own ("alpha") keeps what was said of it. The numbered columns of a
 * table (gene programs) are held to its values the same way: a person names
 * one, and the name, its filter and its colors go with the values they were
 * given to. What a person says of the
 * clusters computed here stays through the next save, and a state whose
 * values came out the same is put back whole.
 *
 * What a run names of the clusters (the root of a pseudotime, the clusters
 * split further) is of them too: its recipe is not made again on others, and
 * once another run stands in their place it is made again on them. A
 * result calls the clusters it read what they are called now, and once other
 * clusters stand under their key what they were called last, never what the
 * others are called.
 *
 * Without it a person's "T cell", its color or its filter would be shown on
 * other cells than they gave it to, and nothing would say so.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { defineAction } from '../assets/js/app/actions/catalog.js';
import { coloringActions } from '../assets/js/app/actions/definitions/coloring.js';
import { fieldActions } from '../assets/js/app/actions/definitions/fields.js';
import { filterActions } from '../assets/js/app/actions/definitions/filters.js';
import { mappingActions } from '../assets/js/app/actions/definitions/mapping.js';
import { indexOf } from '../assets/js/app/compute/computed-value.js';
import { methodOf } from '../assets/js/app/compute/methods/index.js';
import { createResolver } from '../assets/js/app/compute/resolve.js';
import { getNotificationCenter } from '../assets/js/app/notification-center.js';
import { describeUnrestored } from '../assets/js/app/session/session-serializer.js';
import { installFieldActions } from '../assets/js/app/state/actions/field-actions.js';
import { createActiveFieldDomain } from '../assets/js/app/state/domains/active-field.js';
import { createColorsDomain } from '../assets/js/app/state/domains/colors.js';
import { createFieldOverlaysDomain } from '../assets/js/app/state/domains/field-overlays.js';
import { createFiltersDomain } from '../assets/js/app/state/domains/filters.js';
import { createHighlightsDomain } from '../assets/js/app/state/domains/highlights.js';
import { leftOutSentences } from '../assets/js/app/state/domains/left-out.js';
import { readRecordShape } from '../assets/js/app/state/domains/record-keys.js';
import { RECORDS } from '../assets/js/app/state/domains/records.js';
import { plantedCounts } from './helpers/compute-counts.mjs';
import { DATASET_KEY, historyOf, idOf, loadFieldsOf, openComputePage, openHistory, readElement } from './helpers/compute-page.mjs';
import { NONE, historyProblem } from './history-fake-page.mjs';

/** What the page told the person in a warning. */
const warned = [];
getNotificationCenter().warning = (text, { duration }) => {
  assert.equal(duration, 0, 'what is left out is said once: it stays until dismissed');
  return `warning-${warned.push(text)}`;
};

/** The cells of one category of a field, as a highlight group. */
const HIGHLIGHT = defineAction({
  type: 'toy.highlight', title: 'Highlight a category', summary: 'Its cells, as a group.', group: 'T',
  params: { type: 'object', additionalProperties: false, required: ['key', 'at'], properties: { key: { type: 'string' }, at: { type: 'integer' } } },
  touches: ['highlights'], reads: [], effect: 'state', describe: params => `Highlighted ${params.key}`, code: () => 'highlight()',
});
/** The view colored by a column of the cells, read when it is first shown. */
const COLOR = defineAction({
  type: 'toy.color', title: 'Color', summary: 'By a column.', group: 'T',
  params: { type: 'object', additionalProperties: false, required: ['key'], properties: { key: { type: 'string' } } },
  touches: ['active-field'], reads: [], effect: 'view', describe: params => `Colored by ${params.key}`, code: () => 'color()',
});
/** Any change that is no field's: the history records what changed before it. */
const NUDGE = defineAction({ type: 'toy.nudge', title: 'Nudge', summary: 'Nothing of the fields.', group: 'T', params: NONE, touches: ['camera'], reads: [], effect: 'view', describe: () => 'Nudged', code: () => 'nudge()' });

/**
 * A compute page whose history holds the fields' own domains. `different`: every labeling it computes gives each
 * category's cells the next one, and every table of the cells each column the next one's values. `dataset`: of
 * `openComputePage`.
 */
async function openClustersPage(t, { different = false, dataset = { graph: true } } = {}) {
  // The owners are made before the page is handed back, over the state it is given.
  const page = await openComputePage(t, {
    dataset,
    extra: [...fieldActions, ...coloringActions, ...filterActions, ...mappingActions, HIGHLIGHT, COLOR, NUDGE],
    owners: ({ state, viewer }) => {
      const options = { state, viewer, refreshUi: () => {} };
      return {
        'field-overlays': createFieldOverlaysDomain(options), 'active-field': createActiveFieldDomain(options),
        filters: createFiltersDomain(options), colors: createColorsDomain(options), highlights: createHighlightsDomain(options),
      };
    },
    provide: (dispatcher, { state }) => {
      installFieldActions({ state, actions: dispatcher });
      dispatcher.provide('toy.highlight', ({ key, at }) => { state.addHighlightFromCategory(state.obsData.fields.findIndex(field => field.key === key), at, 'obs'); });
      dispatcher.provide('toy.color', async ({ key }) => {
        const at = state.obsData.fields.findIndex(field => field.key === key);
        await state.ensureFieldLoaded(at, { silent: true });
        state.setActiveField(at);
      });
      dispatcher.provide('toy.nudge', () => {});
    },
  });
  loadFieldsOf(t, page);
  if (different) {
    const put = page.adapter.computedPut.bind(page.adapter);
    page.adapter.computedPut = (write, element, ...rest) => {
      if (element.slot === 'obsm' && element.frame !== undefined) {
        const [first, ...others] = element.frame.columns;
        return put(write, { ...element, frame: { ...element.frame, columns: [...others, first] } }, ...rest);
      }
      if (element.slot !== 'obs' || element.column.kind !== 'categorical') return put(write, element, ...rest);
      const [first, ...others] = element.column.categories;
      return put(write, { ...element, column: { ...element.column, categories: [...others, first] } }, ...rest);
    };
  }
  return page;
}

const PROGRAM_GENES = Array.from({ length: 16 }, (_, gene) => `g${gene}`);
const LEIDEN = { source: 'obs', key: 'leiden' };
const REFINED = { source: 'obs', key: 'leiden_R' };
const TYPES = { source: 'obs', key: 'cell_type_propagated' };

/** What the state shown says of each field: its filter, its colors, its names, its order, and the highlight groups. */
function saidOf({ state, history }) {
  const shown = domain => history.pool.get(history.shownHashes()[domain]);
  const byField = list => Object.fromEntries(list.map(({ field: { of, ...field }, ...entry }) => [field.key, { ...entry, numbered: of !== undefined }]));
  return {
    filters: byField(shown('filters').views[0]),
    colors: byField(shown('colors').views[0]),
    names: Object.fromEntries(shown('field-overlays').renamedCategories.map(({ field, category, name }) => [`${field}/${category}`, name])),
    orders: Object.fromEntries((shown('field-overlays').categoryOrders ?? []).map(({ field, categories, of }) => [field, { first: categories[0], numbered: of !== undefined }])),
    shownNames: Object.fromEntries(state.obsData.fields.filter(field => field.categories?.includes('Mine')).map(field => [field.key, field.categories.indexOf('Mine')])),
    groups: shown('highlights').pages.flatMap(each => each.groups).map(({ type, label, cells, field, category }) => ({ type, label, cells: [...cells], field: field?.key ?? null, category: category ?? null })),
  };
}

/** Say something of a category of `field`: a filter, a limit, a color, a place, a name and a highlight. */
async function sayOf(page, field, [first, second, third]) {
  await page.act('filter.category.visibility', { field, categories: [first], visible: false });
  await page.act('filter.category.cell-count', { field, category: second, count: 5 });
  await page.act('color.category', { field, category: second, color: '#123456' });
  await page.act('category.order', { field, order: [third] });
  await page.act('category.rename', { field, category: third, name: 'Mine' });
  await page.act('toy.highlight', { key: field.key, at: 1 });
}

test('a session of recipes whose clusters come out different here leaves out what it says of the numbered ones, in one sentence, keeps the highlight\'s cells, and applies what it says of named types', async t => {
  const sender = await openClustersPage(t);
  await sender.act('compute.leiden', { graph: 'connectivities' });
  await sender.act('compute.label-propagation', { labels: 'cell_type', unlabeled: { field: 'cell_type', categories: ['delta'] }, graph: 'connectivities' });
  await sayOf(sender, LEIDEN, ['0', '1', '2']);
  await sayOf(sender, TYPES, ['alpha', 'beta', 'gamma']);
  const there = saidOf(sender);
  assert.deepEqual([Object.keys(there.filters), there.filters.leiden.numbered, there.filters.cell_type_propagated.numbered], [['cell_type_propagated', 'leiden'], true, false]);
  const session = historyOf(sender);

  // Computed here with the sender's values: every part is put back.
  const same = await openClustersPage(t);
  assert.deepEqual(await openHistory(same, session), { unrestored: [], leftOut: [] });
  assert.deepEqual(saidOf(same), there);
  assert.deepEqual(same.history.shownHashes(), sender.history.shownHashes());

  // Computed here, with other values.
  const page = await openClustersPage(t, { different: true });
  warned.length = 0;
  const { unrestored, leftOut } = await openHistory(page, session);
  assert.deepEqual(unrestored, []);
  const sentence = 'The filter, colors, names and order on "leiden" are left out: its clusters came out different here.';
  assert.deepEqual(leftOutSentences(leftOut), [sentence]);
  assert.deepEqual(describeUnrestored(unrestored, { leftOut }), { message: `Session restored. ${sentence}`, details: '' });
  assert.deepEqual(warned, [], 'the load says it in its own notice');
  const here = saidOf(page);
  const { leiden: _filter, ...namedFilters } = there.filters;
  const { leiden: _colors, ...namedColors } = there.colors;
  assert.deepEqual([here.filters, here.colors], [namedFilters, namedColors]);
  assert.deepEqual(here.names, { 'cell_type_propagated/gamma': 'Mine' });
  assert.deepEqual([there.orders.leiden, here.orders], [{ first: '2', numbered: true }, { cell_type_propagated: { first: 'gamma', numbered: false } }]);
  assert.deepEqual(Object.keys(here.shownNames), ['cell_type_propagated']);
  const [ofCluster, ofType] = there.groups;
  assert.deepEqual(here.groups, [{ ...ofCluster, type: 'combined', field: null, category: null }, ofType], 'the group of a cluster keeps its cells and its label');
  assert.equal(page.compute.results().find(row => row.result === 'obs/leiden').state, 'values-changed');

  // The history says it as a step, so what is saved now is what is shown: opened again, nothing is left out again.
  const step = page.history.active.steps.get(page.history.active.headId);
  assert.deepEqual([step.kind, step.label], ['outside', 'Left out on "leiden", whose clusters came out different here: filter, colors, names, order, highlight links']);
  assert.equal(historyProblem(page.history), null);
  const continued = historyOf(page);
  assert.deepEqual(await openHistory(page, continued), { unrestored: [], leftOut: [] });
  assert.deepEqual(saidOf(page), here);

  // What is said of the clusters shown here is of them: it is there when the work is opened again.
  await page.act('filter.category.all', { field: TYPES, visible: true });
  await sayOf(page, LEIDEN, ['0', '1', '2']);
  const mine = saidOf(page);
  assert.equal(mine.filters.leiden.numbered, true);
  const own = historyOf(page);
  assert.deepEqual(await openHistory(page, continued), { unrestored: [], leftOut: [] });
  assert.deepEqual(await openHistory(page, own), { unrestored: [], leftOut: [] });
  assert.deepEqual(saidOf(page), mine);

  // Undone to the state the sender saved, what it says of the clusters is left out again, said once, and nothing is recorded.
  const steps = page.history.active.steps.size;
  await page.history.jump(step.parent);
  assert.deepEqual([saidOf(page).filters, warned], [namedFilters, [sentence]]);
  await page.history.jump(step.id);
  await page.history.jump(step.parent);
  assert.deepEqual([page.history.active.steps.size, warned], [steps, [sentence]]);
});

test('a saved state opened on the same dataset read again keeps what it says of its clusters: the fields listed anew are told which ones they show', async t => {
  const page = await openClustersPage(t);
  await page.act('compute.leiden', { graph: 'connectivities' });
  await sayOf(page, LEIDEN, ['0', '1', '2']);
  const there = saidOf(page);
  const session = historyOf(page);
  await page.act('category.rename', { field: LEIDEN, category: 'Mine', name: 'Other' });

  // A reading lists the dataset's fields anew, as the reader has them: nothing on them says what a computation made.
  for (const field of page.state.obsData.fields) delete field._groupsOf;
  await page.computed.readAgain();
  assert.deepEqual(await openHistory(page, session), { unrestored: [], leftOut: [] });
  assert.deepEqual(saidOf(page), there);
});

test('names given to clusters go when the clusters are first computed, after the session is open, as a step that says so', async t => {
  const sender = await openClustersPage(t);
  // Other clusters than the test above names: what is left out is said once in a page.
  await sender.act('compute.leiden', { graph: 'connectivities', key_added: 'leiden', resolution: 0.3 });
  await sender.act('category.rename', { field: LEIDEN, category: '2', name: 'Mine' });
  const page = await openClustersPage(t, { different: true });
  warned.length = 0;
  assert.deepEqual(await openHistory(page, historyOf(sender)), { unrestored: [], leftOut: [] }, 'the clusters are not computed yet');
  assert.deepEqual(saidOf(page).names, { 'leiden/2': 'Mine' });
  await page.act('toy.color', { key: 'leiden' });
  assert.deepEqual(page.state.getActiveField().categories.includes('Mine'), false);
  assert.deepEqual(warned, ['The names on "leiden" are left out: its clusters came out different here.']);
  await page.history.reconcile();
  assert.deepEqual(saidOf(page).names, {});
  assert.equal(page.history.active.steps.get(page.history.active.headId).label, 'Left out on "leiden", whose clusters came out different here: names');
  assert.equal(historyProblem(page.history), null);
  // Said of the clusters here, a name stays.
  await page.act('category.rename', { field: LEIDEN, category: '2', name: 'Mine' });
  await page.act('toy.nudge', {});
  assert.deepEqual(saidOf(page).names, { 'leiden/2': 'Mine' });
});

test('clusters another run replaced under their key take the names with them, unsaid, in the step that replaced them; Undo brings both back', async t => {
  const page = await openClustersPage(t);
  await page.act('compute.leiden', { graph: 'connectivities', key_added: 'leiden' });
  await page.act('category.rename', { field: LEIDEN, category: '2', name: 'Mine' });
  warned.length = 0;
  const step = await page.step('compute.leiden', { graph: 'connectivities', key_added: 'leiden', resolution: 0.3 });
  assert.ok(step.touches.includes('field-overlays'));
  assert.deepEqual([saidOf(page).names, saidOf(page).shownNames], [{}, {}]);
  await page.history.undo();
  await page.act('toy.color', { key: 'leiden' });
  assert.deepEqual([saidOf(page).names, saidOf(page).shownNames], [{ 'leiden/2': 'Mine' }, { leiden: 2 }]);
  assert.deepEqual(warned, []);
  assert.deepEqual([...page.history.active.steps.values()].filter(each => each.kind === 'outside'), []);
});

test('a run whose root, or the clusters it splits, are those of a labeling is not made again on the clusters another run or other values gave those numbers', async t => {
  const plansOf = async (page, id) => {
    const resolver = createResolver({ state: page.state, computed: page.computed, getAdapter: () => page.adapter, datasetKey: () => DATASET_KEY, stateOf: () => 'ready' });
    const value = page.computed.value();
    const { recipe, clusters } = indexOf(value).byId.get(id);
    return (await resolver.recipePlans({ id, recipe, clusters }, other => value.inputs[other]?.recipe ?? null)).map(plan => plan.id);
  };
  const sender = await openClustersPage(t);
  await sender.act('compute.leiden', { graph: 'connectivities' });
  const { result: ordered } = await sender.act('compute.dpt', { root: { field: 'leiden', category: '1', cell: null } });
  const { result: split } = await sender.act('compute.leiden', { graph: 'connectivities', restrict_to: { field: 'leiden', categories: ['1', '2'] }, key_added: 'leiden_split' });
  const { result: typed } = await sender.act('compute.dpt', { root: { field: 'cell_type', category: 'alpha', cell: null }, key_added: 'by_type' });
  const session = historyOf(sender);

  const same = await openClustersPage(t);
  await openHistory(same, session);
  for (const id of [ordered, split, typed]) assert.deepEqual((await plansOf(same, id)).at(-1), id);

  const page = await openClustersPage(t, { different: true });
  await openHistory(page, session);
  await assert.rejects(plansOf(page, ordered), { code: 'rerun-clusters-changed', message: 'DPT cannot be computed again: cluster "1" of "leiden" is not the cluster it was computed with. Choose again, then run it.' });
  await assert.rejects(plansOf(page, split), { code: 'rerun-clusters-changed', message: /clusters "1" and "2" of "leiden" are not the clusters it was computed with/ });
  assert.deepEqual((await plansOf(page, typed)).at(-1), typed, 'a type keeps its name');

  // Another run took the place of the clusters: those it read are read of the result that holds them, and are asked alike.
  await sender.act('compute.leiden', { graph: 'connectivities', key_added: 'leiden', resolution: 0.3 });
  for (const id of [ordered, split]) assert.deepEqual((await plansOf(sender, id)).at(-1), id);
  const replaced = historyOf(sender);
  const other = await openClustersPage(t, { different: true });
  await openHistory(other, replaced);
  await assert.rejects(other.compute.make(ordered), { code: 'rerun-clusters-changed', message: /^DPT cannot be computed again: cluster "1" of "leiden" is not the cluster it was computed with/ });
  await assert.rejects(other.compute.make(split), { code: 'rerun-clusters-changed' });
});

test('clusters refined again under their own name are there when the state is opened where no values are kept: the ones they were refined from made first, and the names stay', async t => {
  const refine = category => ({ graph: 'connectivities', restrict_to: { field: category.includes(',') ? 'leiden_R' : 'leiden', categories: [category] } });
  const sender = await openClustersPage(t);
  await sender.act('compute.leiden', { graph: 'connectivities' });
  await sender.act('compute.leiden', refine('0'));
  await sender.act('compute.leiden', refine('0,0'));
  await sender.act('compute.leiden', refine('0,1'));
  const id = idOf(sender, 'obs/leiden_R');
  const { parts, literals } = await readElement(sender, id, 'obs', 'leiden_R');
  const last = literals.categories.at(-1);
  await sender.act('category.rename', { field: REFINED, category: last, name: 'Mine' });

  const page = await openClustersPage(t);
  await openHistory(page, historyOf(sender));
  // Colored by them, as a person reads them.
  await page.act('toy.color', { key: 'leiden_R' });
  await page.compute.queue.whenIdle();
  const made = await readElement(page, id, 'obs', 'leiden_R');
  assert.deepEqual([made.parts, made.literals], [parts, literals]);
  const { names, shownNames } = saidOf(page);
  assert.deepEqual([names, shownNames], [{ [`leiden_R/${last}`]: 'Mine' }, { leiden_R: literals.categories.length - 1 }]);
  assert.equal(page.compute.results().find(row => row.result === 'obs/leiden_R').state, 'ready');
  assert.equal(historyProblem(page.history), null);
});

/** What the results of `page` say of the clusters named `last` once: the root and the cells of a pseudotime, and the groups of its plot. */
async function clustersSaid({ compute, history }) {
  const [whole, part] = ['obs/dpt_pseudotime', 'obs/dpt_pseudotime_part'].map(name => compute.results().find(row => row.result === name));
  const { table, notes } = await compute.diagnostic(whole.result, 'by-group');
  const groups = table.rows.map(([name]) => name);
  // Run again of the step that made it, from the history, asks what the list's does.
  const step = [...history.active.steps.values()].find(each => each.outcome?.result === whole.id);
  assert.deepEqual(compute.stepAgain(step, await history.paramsOf(step)), { params: whole.asked.params, notAgain: whole.notAgain });
  return {
    root: whole.asked.params.root.category, cells: part.asked.params.cells.categories, plot: [groups.length, groups.includes('Mine')], notes,
    again: [whole.notAgain, part.notAgain], replaced: whole.staleReasons.filter(reason => reason.includes('were replaced since')),
  };
}

test('a result names its clusters as they are called, and as they were called last once another run\'s stand under their key; it is not run again on those', async t => {
  const page = await openClustersPage(t);
  // Two runs with as many clusters, of other cells.
  await page.act('compute.leiden', { graph: 'connectivities', key_added: 'leiden' });
  await page.act('compute.dpt', { root: { field: 'leiden', category: '2', cell: null } });
  await page.act('compute.dpt', { root: { field: 'leiden', category: '1', cell: null }, cells: { field: 'leiden', categories: ['1', '2'] }, key_added: 'part' });
  await page.act('category.rename', { field: LEIDEN, category: '2', name: 'Mine' });
  const shown = await clustersSaid(page);
  const { plot: [groups] } = shown;
  assert.deepEqual(shown, { root: 'Mine', cells: ['1', 'Mine'], plot: [groups, true], notes: [], again: [null, null], replaced: [] });
  assert.ok(groups > 1);

  await page.act('compute.leiden', { graph: 'connectivities', key_added: 'leiden', random_state: 3 });
  const replaced = {
    root: 'Mine', cells: ['1', 'Mine'], plot: [1, false],
    notes: ['The groups\' field leiden is no longer as it was when this was computed: every cell is drawn together.'],
    again: [
      'Root: new clusters. Cluster "Mine" of "leiden" is not the cluster this was set up with. Choose again.',
      'Cells: new clusters. Clusters "1" and "Mine" of "leiden" are not the clusters this was set up with. Choose again.',
    ],
    replaced: ['The groups of "leiden" it read were replaced since: a group of this result is not the one of that name there now.'],
  };
  assert.deepEqual(await clustersSaid(page), replaced);
  await page.act('category.rename', { field: LEIDEN, category: '2', name: 'Another' });
  assert.deepEqual(await clustersSaid(page), replaced, 'the new cluster\'s name is its own');
  const value = page.computed.value();
  assert.deepEqual(readRecordShape(value, RECORDS.computed, 'The computed value'), value, 'what a result notes of its clusters is of the record a session holds');

  // The clusters it read back, and with them the name.
  await page.history.undo();
  await page.history.undo();
  assert.deepEqual(await clustersSaid(page), shown);

  // Split under its own name, a labeling shows what it wrote: up to date, and it says the cluster split by the name that had.
  await page.act('compute.leiden', { graph: 'connectivities', key_added: 'leiden', restrict_to: { field: 'leiden', categories: ['Mine'] } });
  const split = page.compute.results().find(row => row.result === 'obs/leiden');
  assert.deepEqual([split.asked.params.restrict_to.categories, split.state, split.staleReasons], [['Mine'], 'ready', []]);
  await page.history.undo();

  // Removed, the clusters are what the cells of a result were called by last.
  await page.act('compute.leiden', { graph: 'connectivities', key_added: 'sub', cells: { field: 'leiden', categories: ['1', 'Mine'] } });
  await page.act('category.rename', { field: LEIDEN, category: '1', name: 'First' });
  await page.act('compute.remove', { result: 'obs/leiden', with_dependents: true });
  assert.deepEqual(page.compute.results().find(row => row.result === 'obs/sub').asked.params.cells.categories, ['First', 'Mine']);
});

test('a labeling that carries another\'s categories is of numbers where that one is', async t => {
  const page = await openClustersPage(t);
  assert.deepEqual(['leiden', 'label-propagation'].map(id => methodOf(id).outputs.find(output => output.role === 'labels').groups), ['numbers', 'names']);
  await page.act('compute.leiden', { graph: 'connectivities' });
  await page.act('compute.label-propagation', { labels: 'leiden', unlabeled: { field: 'leiden', categories: ['3'] }, graph: 'connectivities' });
  const spread = { source: 'obs', key: 'leiden_propagated' };
  await page.act('filter.category.visibility', { field: spread, categories: ['0'], visible: false });
  assert.equal(saidOf(page).filters.leiden_propagated.numbered, true);
  // The clusters it was spread from are known by their recipe where others are under their key.
  await page.act('compute.leiden', { graph: 'connectivities', key_added: 'leiden', resolution: 0.3 });
  assert.equal(saidOf(page).filters.leiden_propagated.numbered, true);
});

test('a gene program is named wherever it is shown; the name, its filter and its colors go where another run\'s programs are under the key, and come back with Undo', async t => {
  const dataset = { n: 480, graph: true, X: plantedCounts(480, 'csr', 1, PROGRAM_GENES).X, genes: PROGRAM_GENES };
  const page = await openClustersPage(t, { dataset });
  await page.act('compute.gene-programs', { n_programs: 3, restarts: 6, key_added: 'found' });
  const program = name => ({ source: 'obs', key: `X_found[${name}]` });
  const names = () => page.state.obsData.fields.filter(field => field.obsm?.key === 'X_found').map(field => field.key);
  // Named by what it is, or by the field's name whole; its own name brings it back.
  assert.deepEqual(await page.act('field.rename', { field: program('Program 2'), name: 'Interferon' }), { name: 'X_found[Interferon]' });
  assert.equal(await page.act('field.rename', { field: program('Interferon'), name: 'X_found[Interferon]' }), null);
  assert.deepEqual(names(), ['X_found[Program 1]', 'X_found[Interferon]', 'X_found[Program 3]']);
  await assert.rejects(page.act('field.rename', { field: program('Program 3'), name: 'Interferon' }), { code: 'field-name-taken' });
  await assert.rejects(page.act('field.rename', { field: program('Program 3'), name: ' stress' }), { code: 'field-name-form' });
  await assert.rejects(page.act('field.delete', { field: program('Program 3') }), { code: 'field-obsm-column' });
  // Every read of the result says it so, and what colors by it names it as the page does.
  const read = await page.act('compute.result', { result: 'obsm/X_found', by: 'cell_type' });
  assert.deepEqual([read.by[0].rows, read.tables.find(table => table.id === 'programs').rows].map(rows => rows.map(row => row[0])), [['Program 1', 'Interferon', 'Program 3'], ['Program 1', 'Interferon', 'Program 3']]);
  const colorBy = () => page.compute.showActions(page.compute.results().find(row => row.result === 'obsm/X_found')).find(shows => shows.fields !== undefined);
  assert.deepEqual(colorBy().fields[1], { key: 'X_found[Interferon]', label: 'Interferon' });
  await page.act('toy.color', { key: 'X_found[Interferon]' });
  assert.equal(colorBy().shown, 'X_found[Interferon]');
  await page.act('filter.continuous.range', { field: program('Interferon'), min: 0.2, max: 1 });
  await page.act('color.continuous.colormap', { field: program('Interferon'), colormap: 'magma' });
  const said = () => {
    const shown = domain => page.history.pool.get(page.history.shownHashes()[domain]);
    return { names: shown('field-overlays').renamedFields.map(({ key, name, of }) => [key, name, typeof of]), filters: shown('filters').views[0].length, colors: shown('colors').views[0].length };
  };
  const whole = { names: [['X_found[Program 2]', 'X_found[Interferon]', 'string']], filters: 1, colors: 1 };
  assert.deepEqual(said(), whole);
  const session = historyOf(page);

  // The same programs elsewhere: whole. Others under the key: left out, said once of the table.
  const same = await openClustersPage(t, { dataset });
  assert.deepEqual(await openHistory(same, session), { unrestored: [], leftOut: [] });
  assert.deepEqual(same.history.shownHashes(), page.history.shownHashes());
  const other = await openClustersPage(t, { dataset, different: true });
  const { leftOut } = await openHistory(other, session);
  assert.deepEqual(leftOutSentences(leftOut), ['The filter, colors and names on "X_found" are left out: its columns came out different here.']);
  assert.ok(other.state.obsData.fields.some(field => field.key === 'X_found[Program 2]'));

  // Another run under the same name: the name goes with the programs it was given to, in that step; Undo brings both back.
  warned.length = 0;
  await page.act('compute.gene-programs', { n_programs: 3, restarts: 6, key_added: 'found', random_state: 5, learn_from: 200 });
  assert.deepEqual(names(), ['X_found[Program 1]', 'X_found[Program 2]', 'X_found[Program 3]']);
  await page.history.undo();
  assert.deepEqual([names()[1], said().names, warned], ['X_found[Interferon]', whole.names, []]);
  // A labeling renamed is colored by from its result as well.
  await page.act('compute.leiden', { graph: 'connectivities' });
  await page.act('field.rename', { field: LEIDEN, name: 'groups' });
  const [byGroups] = page.compute.showActions(page.compute.results().find(row => row.result === 'obs/leiden'));
  assert.deepEqual(byGroups.params, { field: { source: 'obs', key: 'groups' } });
  assert.deepEqual(await page.act('field.revert-name', { field: program('Interferon') }), { name: 'X_found[Program 2]' });
});
