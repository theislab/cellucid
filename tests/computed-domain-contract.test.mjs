/**
 * The `computed` state domain (`app/state/domains/computed.js`), its value
 * (`app/compute/computed-value.js`) and the page's side of a mount
 * (`app/compute/computed-data.js`), over real results: each stored in the
 * dataset's computed store through its adapter and presented by its reader
 * (`helpers/computed-page.mjs`).
 *
 * - capture and restore are inverse, with a result that is made, one this
 *   browser does not hold, and one that replaced another under its key;
 * - the cells read again keep the state's results (the reader has another
 *   adapter and the same mount), and another dataset starts with none; a
 *   view carried over such a reading settles what it put back;
 * - a move adds first and drops last: between `restore` and `settle` the
 *   reader presents both states' arrays and `capture()` answers the one put
 *   back; neither computes, and a read of values that are not here is
 *   answered by the one maker;
 * - a column that joins, leaves or is replaced is in every view's lists,
 *   and takes with it what the views held of it;
 * - the part of the value a step made and the part it read, held to an
 *   independent reading of the same values;
 * - the data mapping without the arrays that leave, and the mapping's
 *   roles a step followed;
 * - a result the open file holds (a saved copy's own record) is not
 *   mounted: the state names it, and its arrays are the file's;
 * - a step of any action whose parameters name a computed array reads that
 *   part of the value: every action of the catalog with such a parameter is
 *   walked, by an independent reading of its parameter schema;
 * - under a real history: undo and redo present each state's results, a
 *   step is out of date when what it was computed from is replaced and not
 *   when an unrelated result lands, and the tab and the saved state refer
 *   to the results the history's steps name.
 *
 * Without it a state could name a result the page does not present, or the
 * page present one no state names, and a history move would differ from
 * the state it moved to.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { defineAction } from '../assets/js/app/actions/catalog.js';
import { createDomainRegistry } from '../assets/js/app/actions/domains.js';
import { ACTION_DEFINITIONS } from '../assets/js/app/actions/definitions/index.js';
import { createActionCatalog } from '../assets/js/app/actions/catalog.js';
import { createActionDispatcher } from '../assets/js/app/actions/dispatcher.js';
import { FIELD, VISIBLE_CELLS_READS, visibleCellsFollow } from '../assets/js/app/actions/definitions/params.js';
import { createHistory } from '../assets/js/app/history/history.js';
import { arraysNamed } from '../assets/js/app/actions/param-names.js';
import { createComputedRefs } from '../assets/js/app/compute/refs.js';
import { createViewCarry } from '../assets/js/app/session/view-carry.js';
import { leavingOf, mappingWithout } from '../assets/js/app/compute/computed-data.js';
import { canonicalEmbeddingId } from '../assets/js/data/data-mapping.js';
import {
  EMPTY_COMPUTED, arraysMadeBy, computedHolds, computedPart, computedPartMade, computedPartRead, dependantsOf, describeComputed, elementKey, mountRequestsOf, resultsMadeBy, unionOf,
  withResult, withoutResults,
} from '../assets/js/app/compute/computed-value.js';
import { hashValue } from '../assets/js/app/history/value-pool.js';
import { analysisPart, analysisPartMade } from '../assets/js/app/state/domains/analysis.js';
import { installAnalysisActions } from '../assets/js/app/analysis/actions.js';
import { rowsOf } from '../assets/js/app/analysis/options/analysis-rows.js';
import { ACCORDION_SECTIONS } from '../assets/js/app/compute/rows.js';
import { decodeAnalysisResult } from '../assets/js/app/analysis/shared/analysis-result-codec.js';
import { createResultEnvelope } from '../assets/js/app/analysis/shared/analysis-result-session.js';
import { createComputedDomain } from '../assets/js/app/state/domains/computed.js';
import { captureViewFilters, createFiltersDomain } from '../assets/js/app/state/domains/filters.js';
import { createFieldOverlaysDomain } from '../assets/js/app/state/domains/field-overlays.js';
import { createVisibilityDomain } from '../assets/js/app/state/domains/visibility.js';
import { createExpressionDomain } from '../assets/js/app/state/domains/expression.js';
import { createHighlightsDomain } from '../assets/js/app/state/domains/highlights.js';
import { installFieldActions } from '../assets/js/app/state/actions/field-actions.js';
import { collectRequiredFields } from '../assets/js/app/session/session-context.js';
import { categoryLabel } from '../assets/js/app/actions/targets/names.js';
import { categoricalStorageForDtype } from '../assets/js/data/categorical-storage-contract.js';
import { promiseWithResolvers } from '../assets/js/utils/promise-resolvers.js';
import { MAPPING_ROLES, createMappingDomain, mappingPart, mappingPartRead } from '../assets/js/app/state/domains/mapping.js';
import { RECORDS } from '../assets/js/app/state/domains/records.js';
import { readRecordShape } from '../assets/js/app/state/domains/record-keys.js';
import { AnnDataReaderClient } from '../assets/js/data/anndata-reader-client.js';
import { BaseAnnDataAdapter } from '../assets/js/data/base-anndata-adapter.js';
import { keptCatalog } from '../assets/js/data/kept/catalog.js';
import { removeComputedResults } from '../assets/js/data/kept/computed-results.js';
import { COMPUTED_NOT_MADE } from '../assets/js/data/kept/not-made.js';
import { array, categorical, dense, mapping, minimalAnnData } from './helpers/anndata-store.mjs';
import { clustering, embedding, graph, latent, openComputedPage, score } from './helpers/computed-page.mjs';
import { pickedFolder } from './helpers/mounted-twins.mjs';
import { canonicalJson } from '../assets/js/data/anndata/transcode/kept-format.js';
import { sha256Hex } from '../assets/js/utils/sha256.js';
import { openComputePage } from './helpers/compute-page.mjs';
import { openCountsPage } from './helpers/compute-counts.mjs';
import { makePage } from './history-fake-page.mjs';
import { SAVE_DEFAULTS, writeSharedHistory } from '../assets/js/app/session/share-scope.js';
import { readHistoryFileManifest, staleOf } from '../assets/js/app/session/history-file.js';
import { validateDataMapping } from '../assets/js/data/data-mapping.js';

const viewer = { getSnapshotViews: () => [] };
const ownerOf = page => createComputedDomain({ computed: page.computed, viewer });
const fieldKeys = state => state.obsData.fields.map(field => field.key);
const obsmKeys = state => state.getMappingCandidates().obsm.map(item => item.key);
/** What the reader presents now, by element. */
const presented = async page => (await page.client.mounted()).results.flatMap(result => result.elements.map(element => `${element.slot}/${element.key}`)).sort();

/** Remove a kept result's bytes from this browser, as a person making room does. */
async function forget(page, id) {
  const kept = (await keptCatalog(page.disk.environment).list()).find(record => record.id === id);
  assert.deepEqual(await removeComputedResults([`result:${kept.path}`], page.disk.environment), { removed: 1, held: 0 });
}

test('the value: a result joins last, takes the keys it is made under, and keeps the recipes of what it was computed from', async t => {
  const page = await openComputedPage(t);
  const { n } = page;
  const pca = await page.result(page.recipe('pca'), [latent(n, 'X_pca_new')]);
  const neighbors = await page.result(page.recipe('neighbors', { inputs: [pca.id] }), [graph(n, 'connectivities_new')]);
  const leiden = await page.result(page.recipe('leiden', { inputs: [neighbors.id] }), [clustering(n), score(n, 'leiden_modularity')]);
  const again = await page.result(page.recipe('leiden', { inputs: [neighbors.id], params: { resolution: 2 } }), [clustering(n, 'leiden', { shift: 1 })]);

  let value = EMPTY_COMPUTED;
  for (const result of [pca, neighbors, leiden]) value = withResult(value, result);
  assert.deepEqual(value.results.map(result => result.id), [pca.id, neighbors.id, leiden.id]);
  assert.deepEqual(value.inputs, {});
  assert.equal(withResult(value, leiden).results.length, 3, 'the same result again is the same set');
  assert.deepEqual(readRecordShape(value, RECORDS.computed, 'The computed value'), value, 'the value is the record the domain declares');
  assert.equal(JSON.stringify(value).includes('"made"'), false, 'nothing a machine decides is in the value');
  await hashValue(value);

  // Another result under one key of two: the first leaves whole, its other key too (a result's keys are one set:
  // a modularity of clusters that are no longer there is not kept beside new ones).
  const replaced = withResult(value, again);
  assert.deepEqual(replaced.results.map(result => [result.id, result.elements.map(elementKey)]), [
    [pca.id, ['obsm/X_pca_new']], [neighbors.id, ['obsp/connectivities_new']], [again.id, ['obs/leiden']],
  ]);
  assert.deepEqual(value.results[2].elements.map(elementKey), ['obs/leiden', 'obs/leiden_modularity'], 'a value is never changed');
  // Under its only key: the result it replaced is mounted no more.
  const lone = withResult(withResult(EMPTY_COMPUTED, again), await page.result(page.recipe('leiden', { params: { resolution: 3 } }), [clustering(n, 'leiden', { shift: 2 })]));
  assert.equal(lone.results.length, 1);

  // What the mounted ones were computed from and is mounted no more is kept as a recipe, through another result too.
  const withoutGraph = withoutResults(value, [neighbors.id, pca.id]);
  assert.deepEqual(withoutGraph.results.map(result => result.id), [leiden.id]);
  assert.deepEqual(withoutGraph.inputs, Object.fromEntries([[neighbors.id, { method: 'neighbors', recipe: neighbors.recipe }], [pca.id, { method: 'pca', recipe: pca.recipe }]].sort(([a], [b]) => (a < b ? -1 : 1))));
  assert.deepEqual(withoutResults(withoutGraph, [leiden.id]), EMPTY_COMPUTED, 'a recipe nothing mounted needs goes');
  assert.equal(withoutResults(value, ['no-such-result']), value, 'nothing removed is the same value');
  assert.deepEqual(dependantsOf(value, [pca.id]), [neighbors.id, leiden.id]);
  assert.deepEqual(dependantsOf(value, [leiden.id]), []);

  // What two values mount between them: the second, then what the first presents under no key of it.
  assert.deepEqual(unionOf(value, replaced).results.map(result => [result.id, result.elements.map(elementKey)]), [
    ...replaced.results.map(result => [result.id, result.elements.map(elementKey)]),
  ], 'the key both hold is the target\'s');
  assert.deepEqual(unionOf(replaced, EMPTY_COMPUTED).results.map(result => result.id), replaced.results.map(result => result.id));
  assert.equal(unionOf(EMPTY_COMPUTED, value), value);
  // Each element with the form its structure is written in: the reader knows no structure.
  assert.deepEqual(mountRequestsOf(replaced).map(request => [request.id, request.scope, request.elements.map(({ form, ...rest }) => [form, Object.keys(rest).sort()])]), replaced.results.map(result => [
    result.id, { digest: null }, result.elements.map(element => [{ obs: 'column', obsm: 'array', obsp: 'sparse' }[element.slot], ['about', 'key', 'modality', 'slot']]),
  ]));
  assert.throws(() => mountRequestsOf(withResult(EMPTY_COMPUTED, { ...again, elements: [{ ...again.elements[0], structure: 'no-such-structure' }] })), /a structure the table holds, not 'no-such-structure'/);

  // In words, an element a line.
  assert.deepEqual(describeComputed(EMPTY_COMPUTED, value, (count, noun) => `${count} ${noun}s`), [
    'Computed: obsm/X_pca_new added (pca, 120 cells)', 'Computed: obsp/connectivities_new added (neighbors, 120 cells)',
    'Computed: obs/leiden added (leiden, 120 cells)', 'Computed: obs/leiden_modularity added (leiden, 120 cells)',
  ]);
  assert.deepEqual(describeComputed(value, replaced, (count, noun) => `${count} ${noun}s`), ['Computed: obs/leiden replaced (leiden, 120 cells)', 'Computed: obs/leiden_modularity removed']);
  assert.deepEqual(describeComputed(value, withoutGraph, (count, noun) => `${count} ${noun}s`), ['Computed: obsm/X_pca_new removed', 'Computed: obsp/connectivities_new removed']);
});

test('capture and restore are inverse: a move adds what the state it goes to names, and drops what the one it left named only once it is settled', async t => {
  const page = await openComputedPage(t);
  const { computed, state, n } = page;
  const owner = ownerOf(page);
  assert.equal(owner.capture(), EMPTY_COMPUTED);
  assert.deepEqual(owner.absent(), { results: [], inputs: {} });
  const opening = { fields: fieldKeys(state), obsm: obsmKeys(state) };

  const umap = await page.result(page.recipe('umap'), [embedding(n, 'X_new')]);
  const leiden = await page.result(page.recipe('leiden'), [clustering(n)]);
  await computed.land({ results: [umap] });
  const first = owner.capture();
  assert.equal(owner.capture(), first, 'the same object while nothing changed');
  await computed.land({ results: [leiden] });
  const second = owner.capture();
  assert.deepEqual(second.results.map(result => result.id), [umap.id, leiden.id]);
  // The columns of the embedding are fields too, in the order the results were mounted.
  const withBoth = [...opening.fields, 'X_new[0]', 'X_new[1]', 'leiden'];
  const withUmap = [...opening.fields, 'X_new[0]', 'X_new[1]'];
  assert.deepEqual(fieldKeys(state), withBoth);
  assert.deepEqual(obsmKeys(state), [...opening.obsm, 'X_new']);
  assert.deepEqual(await presented(page), ['obs/leiden', 'obsm/X_new']);
  assert.ok(state.isComputedArray('obsm', 'X_new') && !state.isComputedArray('obsm', opening.obsm[0]));

  // Back to the first state: what it does not name stays until the move is settled.
  await owner.restore(first);
  assert.equal(owner.capture(), first, 'between the two, capture answers the value put back');
  assert.deepEqual(await presented(page), ['obs/leiden', 'obsm/X_new'], 'the clustering is still there for whatever is put back next');
  assert.deepEqual(fieldKeys(state), withBoth);
  await owner.settle();
  assert.deepEqual(await presented(page), ['obsm/X_new']);
  assert.deepEqual(fieldKeys(state), withUmap);
  assert.equal(owner.capture(), first);

  // To the state before anything was computed, and forward again.
  await owner.restore(EMPTY_COMPUTED);
  await owner.settle();
  assert.deepEqual([await presented(page), fieldKeys(state), obsmKeys(state)], [[], opening.fields, opening.obsm]);
  assert.equal(state.isComputedArray('obsm', 'X_new'), false);
  await owner.restore(second);
  assert.deepEqual(await presented(page), ['obs/leiden', 'obsm/X_new'], 'what it names is there at once');
  await owner.settle();
  assert.deepEqual([owner.capture(), fieldKeys(state), obsmKeys(state)], [second, withBoth, [...opening.obsm, 'X_new']]);
  assert.deepEqual([computed.statusOf(umap.id), computed.statusOf(leiden.id)].map(status => status.made), [true, true]);

  // A value read from a file is another object of the same content.
  const copy = structuredClone(first);
  await owner.restore(copy);
  await owner.settle();
  assert.equal(owner.capture(), copy);
  assert.deepEqual(await presented(page), ['obsm/X_new']);

  // Another dataset (or none) holds nothing computed.
  page.show(null);
  assert.equal(owner.capture(), EMPTY_COMPUTED);
  await owner.restore({ results: [], inputs: {} });
  await owner.settle();
  await assert.rejects(owner.restore(first), /belongs to a dataset, and none is open/);
});

test('the cells read again: the reader has another adapter and the same results, the state\'s set stays, and another dataset starts with none', async t => {
  const page = await openComputedPage(t);
  const { computed, client, n } = page;
  const owner = ownerOf(page);
  const leiden = await page.result(page.recipe('leiden'), [clustering(n)]);
  const umap = await page.result(page.recipe('umap'), [embedding(n, 'X_new')]);
  await computed.land({ results: [leiden] });
  await computed.land({ results: [umap] });
  const named = owner.capture();
  const before = computed.statusOf(leiden.id);

  // A share of the cells, then every cell: each reading has an adapter of its own over the reader the dataset has.
  for (const cellSubset of [{ mode: 'subsample', method: 'uniform', k: 60, seed: 3 }, { mode: 'all' }]) {
    await client.reopenCells({ cellSubset });
    const adapter = new BaseAnnDataAdapter(client);
    await adapter.initialize();
    page.show(adapter);
    assert.equal(owner.capture(), named, 'the state names the results it named');
    assert.equal(computed.mounted(), named, 'and the reader presents them, as it kept them through the reading');
    assert.deepEqual(computed.statusOf(leiden.id), before);
    assert.deepEqual(await presented(page), ['obs/leiden', 'obsm/X_new']);
    assert.ok(adapter.getObsFields().fields.some(field => field.key === 'leiden'), 'the new adapter lists the computed column');
    // The page's next mount goes through the new adapter: nothing of the same set changes.
    await owner.restore(named);
    await owner.settle();
    assert.equal(owner.capture(), named);
    assert.equal((await adapter.getObsFieldData('leiden')).categories.length, 4);
  }
  // A result that is not here is still made by the one maker, asked through the new adapter's reader.
  await owner.restore(EMPTY_COMPUTED);
  await owner.settle();
  await forget(page, leiden.id);
  let made = 0;
  computed.provide({ make: async () => { made++; await page.make(page.recipe('leiden'), [clustering(n)]); } });
  await owner.restore(named);
  await owner.settle();
  const again = new BaseAnnDataAdapter(client);
  await again.initialize();
  page.show(again);
  await again.getObsFieldData('leiden');
  assert.equal(made, 1);

  // Another dataset (another reader) starts with nothing computed.
  const other = new AnnDataReaderClient();
  t.after(() => other.close());
  await other.open({ file: new File([readFileSync(new URL('./browser/fixtures/current-ui-smoke.h5ad', import.meta.url))], 'other.h5ad', { lastModified: 1_700_000_000_001 }) });
  const otherAdapter = new BaseAnnDataAdapter(other);
  await otherAdapter.initialize();
  assert.equal(otherAdapter.sharesReaderWith(again), false);
  page.show(otherAdapter);
  assert.deepEqual([owner.capture(), computed.mounted(), computed.statusOf(leiden.id)], [EMPTY_COMPUTED, EMPTY_COMPUTED, null]);
});

test('a view carried over a reading of other cells settles what it put back: the reader presents the carried results alone, and the carry\'s heavy work is asked about nothing made later', async t => {
  const page = await openComputedPage(t);
  const { computed, adapter, n } = page;
  const owner = ownerOf(page);
  const domains = createDomainRegistry();
  domains.provide('computed', owner);
  const carry = createViewCarry({ domains });
  const of = page.recipe('leiden');
  const leiden = await page.result(of, [clustering(n)]);
  const umap = await page.result(page.recipe('umap'), [embedding(n, 'X_new')]);
  await computed.land({ results: [leiden] });
  // What the carry holds of the computed data: the state's set as it is now (the other domains are their owners').
  const carried = { computed: owner.capture() };
  await computed.land({ results: [umap] });
  assert.deepEqual(await presented(page), ['obs/leiden', 'obsm/X_new']);

  // The carry names the clusters alone: put back, the reader presents them alone, as after a move of the history.
  assert.deepEqual(await carry.restore(carried), []);
  assert.equal(owner.capture(), carried.computed);
  assert.equal(computed.mounted(), carried.computed);
  assert.deepEqual(await presented(page), ['obs/leiden']);

  // Its values gone from this browser, the carry is put back by an action that asks about its heavy work: the
  // restore makes nothing, and a read of the values later has them made with nothing of that action left to ask.
  await carry.restore({ computed: EMPTY_COMPUTED });
  await forget(page, leiden.id);
  const asked = [];
  computed.provide({ make: async (result, options) => { asked.push(options.heavy); await page.make(of, [clustering(n)]); } });
  const heavy = async () => {};
  assert.deepEqual(await carry.restore(carried, { heavy }), []);
  assert.deepEqual(asked, []);
  assert.equal((await adapter.getObsFieldData('leiden')).categories.length, 4);
  assert.deepEqual(asked, [null]);

  // An owner that cannot settle is named among what was not kept, and the others are settled all the same.
  const failing = createDomainRegistry();
  const settled = [];
  failing.provide('computed', { capture: () => null, restore: () => {}, settle: () => { throw new Error('The reader is gone.'); } });
  failing.provide('views', { capture: () => null, restore: () => {}, settle: () => { settled.push('views'); } });
  assert.deepEqual(await createViewCarry({ domains: failing }).restore({ computed: null, views: null }), ['The reader is gone.']);
  assert.deepEqual(settled, ['views']);
});

test('a landing says its result is shown, unasked, when the view in focus shows an embedding the result wrote', async t => {
  const page = await openComputedPage(t);
  const { computed, state, n } = page;
  const umap = await page.result(page.recipe('umap'), [embedding(n, 'X_new')]);
  const leiden = await page.result(page.recipe('leiden'), [clustering(n)]);
  let shows = () => null;
  state.getViewLayoutKey = () => shows();
  const shown = async result => (await computed.land({ results: [result] })).shown;
  assert.equal(await shown(umap), false, 'the view shows no embedding');
  shows = () => canonicalEmbeddingId('X_new', [0, 1], { width: 2 });
  assert.equal(await shown(umap), true);
  assert.equal(await shown(leiden), false, 'a result that wrote no embedding the view shows');
  shows = () => { throw new RangeError('Layout state is not published for view "live".'); };
  assert.equal(await shown(umap), false, 'a view with no layout published shows nothing');
  shows = () => { throw new Error('Published layout state is invalid.'); };
  await assert.rejects(computed.land({ results: [umap] }), /invalid/);
});

test('a key another result is under: the move to each state shows that state\'s column, and the column is another field', async t => {
  const page = await openComputedPage(t);
  const { computed, state, adapter, n } = page;
  const owner = ownerOf(page);
  const coarse = await page.result(page.recipe('leiden', { params: { resolution: 1 } }), [clustering(n, 'leiden', { categories: ['a', 'b'] })]);
  const fine = await page.result(page.recipe('leiden', { params: { resolution: 2 } }), [clustering(n, 'leiden', { categories: ['p', 'q', 'r', 's', 't'] })]);
  await computed.land({ results: [coarse] });
  const before = owner.capture();
  const coarseField = state.obsData.fields.find(field => field.key === 'leiden');
  assert.deepEqual((await page.client.getObsFieldInfo('leiden')).categories, ['a', 'b']);

  assert.deepEqual(await computed.land({ results: [fine] }), { results: [{ result: fine.id, replaced: ['obs/leiden'] }], notes: [], shown: false });
  const after = owner.capture();
  assert.deepEqual(after.results.map(result => result.id), [fine.id]);
  const fineField = state.obsData.fields.find(field => field.key === 'leiden');
  assert.notEqual(fineField, coarseField, 'another column under the key is another field');
  assert.deepEqual((await adapter.getObsFieldData('leiden')).categories, ['p', 'q', 'r', 's', 't']);

  await owner.restore(before);
  assert.deepEqual((await page.client.getObsFieldInfo('leiden')).categories, ['a', 'b'], 'the key is the target\'s as soon as it arrives');
  assert.notEqual(state.obsData.fields.find(field => field.key === 'leiden'), fineField);
  await owner.settle();
  assert.equal(owner.capture(), before);
  assert.deepEqual((await adapter.getObsFieldData('leiden')).categories, ['a', 'b']);
  await owner.restore(after);
  await owner.settle();
  assert.deepEqual((await adapter.getObsFieldData('leiden')).categories, ['p', 'q', 'r', 's', 't']);
  assert.equal(state.obsData.fields.filter(field => field.key === 'leiden').length, 1);
});

test('a step that lands several results (a ladder\'s rungs): one mount, each under its own keys, one shown, and the part it made is every one', async t => {
  const page = await openComputedPage(t);
  const { computed, adapter, n } = page;
  const usual = await page.result(page.recipe('leiden', { params: { resolution: 1 } }), [clustering(n, 'leiden', { categories: ['a', 'b'] })]);
  const coarse = await page.result(page.recipe('leiden', { params: { resolution: 0.5 } }), [clustering(n, 'leiden_r0.5', { categories: ['p', 'q'] })]);
  const fine = await page.result(page.recipe('leiden', { params: { resolution: 2 } }), [clustering(n, 'leiden_r2', { categories: ['x', 'y', 'z'] })]);
  const other = await page.result(page.recipe('leiden', { params: { resolution: 2, n_iterations: 4 } }), [clustering(n, 'leiden_r2', { categories: ['old'] })]);
  await computed.land({ results: [other] });
  let mounts = 0;
  const mount = adapter.mount.bind(adapter);
  adapter.mount = (...args) => { mounts++; return mount(...args); };
  // What each landing is asked: only the result shown is asked to show; each says the keys it took.
  const asked = [];
  computed.provide({ lands: async (result, { show, replaced }) => {
    asked.push([result.id, show, replaced]);
    return { notes: show ? ['shown'] : [], shown: show };
  } });
  await assert.rejects(computed.land({ results: [coarse, fine] }, { showResult: usual.id }), /none of those that land/);
  assert.deepEqual(await computed.land({ results: [coarse, usual, fine] }, { show: true, showResult: usual.id }), {
    results: [{ result: coarse.id, replaced: [] }, { result: usual.id, replaced: [] }, { result: fine.id, replaced: ['obs/leiden_r2'] }],
    notes: ['shown'], shown: true,
  });
  assert.equal(mounts, 1, 'the results land in one mount');
  assert.deepEqual(asked, [[coarse.id, false, []], [usual.id, true, []], [fine.id, false, ['obs/leiden_r2']]]);
  assert.deepEqual(computed.value().results.map(result => result.id), [coarse.id, usual.id, fine.id], 'in order, the one under a key of theirs gone');
  assert.deepEqual((await adapter.getObsFieldData('leiden_r2')).categories, ['x', 'y', 'z']);
  await assert.rejects(computed.land({ results: [] }), /Results land each with its id/);

  // What a ladder's step made: every rung, in order, read through one pair of functions; one run's alike.
  const rungOf = (result, resolution) => ({ resolution, result: result.id, name: result.elements[0].key, arrays: [{ slot: 'obs', key: result.elements[0].key }], clusters: 2 });
  const ladder = { rungs: [rungOf(coarse, 0.5), rungOf(usual, 1), rungOf(fine, 2)], notes: [], resolved: {}, cite: '' };
  assert.deepEqual(resultsMadeBy(ladder), [coarse.id, usual.id, fine.id]);
  assert.deepEqual(arraysMadeBy(ladder), [{ slot: 'obs', key: 'leiden_r0.5' }, { slot: 'obs', key: 'leiden' }, { slot: 'obs', key: 'leiden_r2' }]);
  assert.deepEqual(resultsMadeBy(ladder.rungs[1]), [usual.id]);
  assert.deepEqual(arraysMadeBy(ladder.rungs[1]), [{ slot: 'obs', key: 'leiden' }]);
  for (const none of [null, undefined, { removed: 1 }, { rungs: [] }]) assert.deepEqual(resultsMadeBy(none), [], 'no result made');
  assert.equal(arraysMadeBy({ removed: 1 }), undefined);
  const value = computed.value();
  const step = { type: 'compute.leiden', params: {}, outcome: ladder, before: EMPTY_COMPUTED, after: value };
  assert.deepEqual(computedPartMade(step), { made: [coarse.id, usual.id, fine.id] });
  assert.deepEqual(computedPartRead(step), { results: [], keys: ['obs/leiden_r0.5', 'obs/leiden', 'obs/leiden_r2'] });
  assert.equal(computedPartRead({ ...step, after: withoutResults(value, [usual.id]) }), undefined, 'a rung its value does not hold: the whole value');
  assert.deepEqual(computedPart(withoutResults(value, [usual.id]), computedPartMade(step)).map(part => part?.id ?? null), [coarse.id, null, fine.id]);
});

test('a result this browser does not hold is presented all the same; a move never computes, and a read of its values is answered by the one maker', async t => {
  const page = await openComputedPage(t);
  const { computed, state, adapter, n } = page;
  const owner = ownerOf(page);
  const of = page.recipe('leiden');
  const leiden = await page.result(of, [clustering(n)]);
  await computed.land({ results: [leiden] });
  const named = owner.capture();
  const values = await adapter.getObsFieldData('leiden');
  await owner.restore(EMPTY_COMPUTED);
  await owner.settle();
  await forget(page, leiden.id);

  const asked = [];
  computed.provide({
    make: async (result, options) => {
      asked.push([result.id, result.method, result.recipe, result.asked, Object.keys(options).sort()]);
      await page.make(of, [clustering(n)]);
    },
  });
  await owner.restore(named);
  await owner.settle();
  assert.equal(owner.capture(), named);
  assert.deepEqual(computed.statusOf(leiden.id), { made: false, reason: 'evicted', bytes: 0, digests: { 'obs/leiden': null } });
  assert.ok(fieldKeys(state).includes('leiden'), 'it is listed as any other column');
  assert.deepEqual((await page.client.getObsFieldInfo('leiden')).categories, ['a', 'b', 'c', 'd'], 'with its categories, from what the value says of it');
  assert.deepEqual(asked, [], 'neither the restore nor the settle had anything made');

  // The first read of its values has it made, once, whoever asks; the read is then answered.
  const listed = state.obsData.fields.find(field => field.key === 'leiden');
  const announced = [];
  state.on('field:changed', event => announced.push(event.detail));
  const [one, two] = await Promise.all([adapter.getObsFieldData('leiden'), adapter.getObsFieldData('leiden')]);
  assert.deepEqual([one.categories, two.categories], [values.categories, values.categories]);
  assert.equal(state.obsData.fields.find(field => field.key === 'leiden'), listed, 'made, it is the column it was: a load of it under way goes on');
  assert.deepEqual(announced, []);
  assert.deepEqual(new Uint8Array(one.data), new Uint8Array(values.data));
  assert.deepEqual(asked, [[leiden.id, 'leiden', of, leiden.asked, ['confirmLink', 'confirmWhole', 'heavy']]]);
  assert.deepEqual(computed.statusOf(leiden.id).made, true);
  assert.deepEqual(computed.statusOf(leiden.id).digests, { 'obs/leiden': leiden.elements[0].digest }, 'made again, its values are the ones the state names');
  await adapter.getObsFieldData('leiden');
  assert.equal(asked.length, 1, 'made once: later reads find it');

  // Nobody to make it: the refusal reaches the caller by its code.
  await owner.restore(EMPTY_COMPUTED);
  await owner.settle();
  await forget(page, leiden.id);
  computed.provide({});
  await owner.restore(named);
  await owner.settle();
  const refused = await adapter.getObsFieldData('leiden').then(() => null, error => error);
  assert.equal(refused?.code, COMPUTED_NOT_MADE);
});

test('a result made from another names it in its recipe: the maker is given the recipes of what is mounted no more', async t => {
  const page = await openComputedPage(t);
  const { computed, adapter, n } = page;
  const owner = ownerOf(page);
  const pcaOf = page.recipe('pca');
  const pca = await page.result(pcaOf, [latent(n, 'X_pca_new')]);
  const leidenOf = page.recipe('leiden', { inputs: [pca.id] });
  const leiden = await page.result(leidenOf, [clustering(n)]);
  await computed.land({ results: [pca] });
  await computed.land({ results: [leiden] });
  await computed.remove([pca.id]);
  const named = owner.capture();
  assert.deepEqual(named.inputs, { [pca.id]: { method: 'pca', recipe: pcaOf } });
  await owner.restore(EMPTY_COMPUTED);
  await owner.settle();
  await forget(page, leiden.id);
  await forget(page, pca.id);

  const seen = [];
  computed.provide({
    make: async result => {
      seen.push([result.id, result.recipeOf(pca.id), result.recipeOf('no-such-result')]);
      await page.make(leidenOf, [clustering(n)]);
    },
  });
  await owner.restore(named);
  await owner.settle();
  await adapter.getObsFieldData('leiden');
  assert.deepEqual(seen, [[leiden.id, pcaOf, null]]);
});

test('a column that joins is in every view\'s lists after the file\'s and before a person\'s own; one that leaves takes what the views held of it', async t => {
  const page = await openComputedPage(t);
  const { computed, state, n } = page;
  const owner = ownerOf(page);
  // A second view with a field list of its own, and a field a person made.
  state.viewContexts.set('view-1', state._buildContextFromCurrent('view-1'));
  page.manager.setViewLayout('view-1', 'opening');
  const fileFields = [...state.obsData.fields];
  // The file's columns of obsm are fields after its columns of obs (`X_pca[0]`, …), and before what is computed.
  const columns = fileFields.filter(field => field.obsm !== null).map(field => field.key);
  const c = columns.length;
  assert.ok(c > 0 && fileFields.slice(0, 2).every(field => field.obsm === null));
  const made = { key: 'mine', kind: 'category', categories: ['x'], codes: new Uint8Array(n), loaded: true, _isUserDefined: true, _userDefinedId: 'u1', _fieldSource: 'obs', centroidsByLayout: new Map() };
  state.obsData.fields.push(made);
  state.viewContexts.get('view-1').obsData.fields.push({ ...made });
  const listsOf = () => [state.obsData.fields, state.viewContexts.get('view-1').obsData.fields];

  const leiden = await page.result(page.recipe('leiden'), [clustering(n)]);
  const time = await page.result(page.recipe('dpt'), [score(n)]);
  const events = [];
  state.on('field:changed', event => events.push([event.source, event.detail]));
  await computed.land({ results: [leiden] });
  await computed.land({ results: [time] });
  for (const fields of listsOf()) assert.deepEqual(fields.map(field => field.key), ['score', 'cell_type', ...columns, 'leiden', 'pseudotime', 'mine']);
  assert.deepEqual(state.obsData.fields.slice(0, 2 + c), fileFields, 'a field of the file is the record it was, where it was');
  assert.notEqual(listsOf()[0][2 + c], listsOf()[1][2 + c], 'each view holds its own copy of a field');
  assert.equal(listsOf()[0][2 + c].centroidsByLayout, listsOf()[1][2 + c].centroidsByLayout, 'which share what a field keeps for its life');
  assert.deepEqual(state._obsFieldDescriptors.map(descriptor => descriptor.key), ['score', 'cell_type', ...columns, 'leiden', 'pseudotime'], 'one descriptor a dataset field, in the list\'s order');
  assert.deepEqual(events, [
    ['obs', { operation: 'dataset-fields', added: ['leiden'], removed: [], replaced: [] }],
    ['obs', { operation: 'dataset-fields', added: ['pseudotime'], removed: [], replaced: [] }],
  ]);

  // The cells read again: the reader lists the columns of obs by kind (a computed score among the file's), then
  // those of obsm, and every view's list starts in that order. The mount that follows puts the computed columns
  // after the file's again, in the order they were mounted, each field the record it was, and says how many
  // clusters the clustering has.
  const byKind = fields => [fields[0], fields[3 + c], fields[1], fields[2 + c], ...fields.slice(2, 2 + c), ...fields.slice(4 + c)];
  const records = [...state.obsData.fields];
  for (const fields of listsOf()) fields.splice(0, fields.length, ...byKind(fields));
  state._obsFieldDescriptors = Object.freeze(byKind([...state._obsFieldDescriptors]));
  await computed.arrive(computed.value());
  await computed.settle();
  for (const fields of listsOf()) assert.deepEqual(fields.map(field => field.key), ['score', 'cell_type', ...columns, 'leiden', 'pseudotime', 'mine']);
  assert.deepEqual(state.obsData.fields, records, 'each field is the record it was');
  assert.deepEqual(state._obsFieldDescriptors.map(descriptor => descriptor.key), ['score', 'cell_type', ...columns, 'leiden', 'pseudotime']);
  for (const fields of listsOf()) assert.equal(fields[2 + c].categoryCount, leiden.elements[0].about.categories.length);
  events.length = 0;

  // The second view is colored by the clustering, the focused one by a column of the file; a highlight names a cluster.
  const other = state.viewContexts.get('view-1');
  other.activeFieldIndex = 2 + c;
  other.activeFieldSource = 'obs';
  state.activeFieldIndex = 1;
  state.activeFieldSource = 'obs';
  state._syncActiveContext();
  const page1 = state.highlightPages[0];
  page1.highlightedGroups.push(
    { id: 'highlight_1', type: 'category', label: 'leiden: b', enabled: true, fieldKey: 'leiden', fieldIndex: 2 + c, fieldSource: 'obs', categoryIndex: 1, categoryName: 'b', cellIndices: Uint32Array.of(1, 5), cellCount: 2 },
    { id: 'highlight_2', type: 'range', label: 'pseudotime: 0 – 0.5', enabled: true, fieldKey: 'pseudotime', fieldIndex: 3 + c, fieldSource: 'obs', rangeMin: 0, rangeMax: 0.5, cellIndices: Uint32Array.of(2), cellCount: 1 },
  );

  events.length = 0;
  assert.deepEqual(await computed.remove([leiden.id]), { removed: [leiden.id] });
  for (const fields of listsOf()) assert.deepEqual(fields.map(field => field.key), ['score', 'cell_type', ...columns, 'pseudotime', 'mine']);
  assert.deepEqual([other.activeFieldIndex, other.activeFieldSource], [-1, null], 'the view colored by it is colored by nothing');
  assert.deepEqual([state.activeFieldIndex, state.activeFieldSource, state.getActiveViewId()], [1, 'obs', 'live'], 'the focused view keeps its coloring and the focus');
  assert.deepEqual(page1.highlightedGroups.map(group => [group.id, group.type, group.label, group.fieldKey ?? null, group.fieldIndex ?? null, [...group.cellIndices]]), [
    ['highlight_1', 'combined', 'leiden: b', null, null, [1, 5]],
    ['highlight_2', 'range', 'pseudotime: 0 – 0.5', 'pseudotime', 2 + c, [2]],
  ], 'a group made from it keeps its cells and its name; one of a field that moved follows it');
  assert.deepEqual(state._obsFieldDescriptors.map(descriptor => [descriptor.key, descriptor.fieldIndex]), [['score', 1], ['cell_type', 0], ...columns.map((key, at) => [key, 2 + at]), ['pseudotime', 2 + c]], 'the reader lists the column that stays one place earlier now');
  assert.deepEqual(events, [['obs', { operation: 'dataset-fields', added: [], removed: ['leiden'], replaced: [] }]]);
  assert.deepEqual(owner.capture().results.map(result => result.id), [time.id]);

  // Nothing joined or left: the lists are the arrays they were, and nothing is announced.
  events.length = 0;
  const [focusedList, otherList] = listsOf();
  await owner.restore(owner.capture());
  await owner.settle();
  assert.deepEqual([listsOf()[0] === focusedList, listsOf()[1] === otherList, events], [true, true, []]);
});

test('the columns of an obsm element are fields of every view: they join, leave and are another one\'s with their element, a narrower one under its key takes its last columns with it, and a person\'s field of a column\'s name holds the name', async t => {
  const page = await openComputedPage(t);
  const { computed, state, n } = page;
  const owner = ownerOf(page);
  state.viewContexts.set('view-1', state._buildContextFromCurrent('view-1'));
  page.manager.setViewLayout('view-1', 'opening');
  const listsOf = () => [state.obsData.fields, state.viewContexts.get('view-1').obsData.fields];
  const keysOf = fields => fields.map(field => field.key);
  const opening = keysOf(state.obsData.fields);
  // A column is loaded as the page's loader loads one (`data-loaders.js` `loadObsFieldData`).
  state.setFieldLoader(async descriptor => {
    const read = await page.adapter.getObsFieldData(descriptor.key);
    return { values: new Float32Array(read.data), min: read.min, max: read.max };
  });
  /** A diffusion map of `width` components under `X_diffmap`: component `j` of cell `i` is `i + j / 100`. */
  const diffmap = width => ({
    slot: 'obsm', key: 'X_diffmap', role: 'final', structure: 'obsm.components',
    array: { values: Float32Array.from({ length: n * width }, (_, at) => Math.floor(at / width) + (at % width) / 100), shape: [n, width] },
  });
  const columns = width => Array.from({ length: width }, (_, j) => `X_diffmap[${j}]`);
  const fifteen = await page.result(page.recipe('diffmap', { params: { n_comps: 15 } }), [diffmap(15)]);
  const ten = await page.result(page.recipe('diffmap', { params: { n_comps: 10 } }), [diffmap(10)]);

  // Fifteen components land: fifteen fields in every view, after the file's, each the column it names.
  const events = [];
  state.on('field:changed', event => events.push(event.detail));
  await computed.land({ results: [fifteen] });
  for (const fields of listsOf()) assert.deepEqual(keysOf(fields), [...opening, ...columns(15)]);
  assert.deepEqual(events.at(-1), { operation: 'dataset-fields', added: columns(15), removed: [], replaced: [] });
  const twelve = state.obsData.fields.find(field => field.key === 'X_diffmap[12]');
  assert.deepEqual([twelve.kind, twelve.obsm], ['continuous', { key: 'X_diffmap', column: 12 }]);
  const read = await page.adapter.getObsFieldData('X_diffmap[12]');
  assert.deepEqual(Array.from(new Float32Array(read.data)).slice(0, 3), [0.12, 1.12, 2.12].map(Math.fround));
  // The dataset's identity lists the columns of obs alone.
  assert.deepEqual(page.adapter.getMetadata().obs_fields.map(field => field.key).sort(), opening.filter(key => !key.includes('[')).sort());

  // A column of obs lands while a column of a stored element and one of the computed element are read: the reader
  // finds both where it found them, so each read ends as it started.
  const underWay = [opening.find(key => key.includes('[')), 'X_diffmap[7]'];
  const placesOf = () => state._obsFieldDescriptors.slice(0, opening.length + 15);
  const places = placesOf();
  const held = underWay.map(() => Promise.withResolvers());
  const loadField = state.fieldLoader;
  state.setFieldLoader(async descriptor => {
    await held[underWay.indexOf(descriptor.key)]?.promise;
    return loadField(descriptor);
  });
  const reading = underWay.map(key => state.ensureFieldLoaded(state.obsData.fields.findIndex(field => field.key === key), { silent: true }));
  const clusters = await page.result(page.recipe('leiden'), [clustering(n)]);
  await computed.land({ results: [clusters] });
  for (const read of held) read.resolve();
  assert.deepEqual((await Promise.all(reading)).map(field => [field.key, field.loaded]), underWay.map(key => [key, true]));
  assert.ok(placesOf().every((descriptor, at) => descriptor === places[at]), 'every field listed keeps its descriptor');
  await computed.remove([clusters.id]);
  assert.deepEqual(keysOf(state.obsData.fields), [...opening, ...columns(15)]);

  // The second view is colored by component 12, the focused one by component 3.
  const other = state.viewContexts.get('view-1');
  other.activeFieldIndex = state.obsData.fields.indexOf(twelve);
  other.activeFieldSource = 'obs';
  state.activeFieldIndex = state.obsData.fields.findIndex(field => field.key === 'X_diffmap[3]');
  state.activeFieldSource = 'obs';
  state._syncActiveContext();
  // A session leaves a column of a computed element to the session (it carries the element) and asks the
  // dataset for a column of a stored one.
  const stored = opening.find(key => key.includes('['));
  other.activeFieldIndex = state.obsData.fields.findIndex(field => field.key === stored);
  assert.deepEqual(collectRequiredFields(state, owner.capture()).obs, [stored]);
  assert.deepEqual(collectRequiredFields(state, null).obs.sort(), ['X_diffmap[3]', stored].sort(), 'without the session\'s results, both are the dataset\'s');
  other.activeFieldIndex = state.obsData.fields.indexOf(twelve);

  // Ten components under the key: the ten are another array's, the last five leave, and the view colored by one
  // of them is colored by nothing; the focused one keeps its coloring by the column of the same name.
  await computed.land({ results: [ten] });
  for (const fields of listsOf()) assert.deepEqual(keysOf(fields), [...opening, ...columns(10)]);
  assert.deepEqual(events.at(-1), { operation: 'dataset-fields', added: [], removed: columns(15).slice(10), replaced: columns(10) });
  assert.deepEqual([other.activeFieldIndex, other.activeFieldSource], [-1, null]);
  assert.equal(state.obsData.fields[state.activeFieldIndex].key, 'X_diffmap[3]');
  const again = await page.adapter.getObsFieldData('X_diffmap[3]');
  assert.equal(new Float32Array(again.data)[1], Math.fround(1.03), 'read from the array under the key now');

  // A field the person names X_diffmap[2] holds the name: the column is not listed while it does, and joins again
  // once the field is gone.
  const mine = { key: 'X_diffmap[2]', kind: 'continuous', values: new Float32Array(n), loaded: true, _isUserDefined: true, _userDefinedId: 'u1', _fieldSource: 'obs' };
  state.obsData.fields.push(mine);
  // The change mounts what is mounted again, with the person's keys: no other mount is asked for here.
  const listed = () => state.obsData.fields.filter(field => field.key === 'X_diffmap[2]');
  // The next mount, told to whoever subscribed (`computed.subscribe`).
  const nextMount = () => new Promise(resolve => {
    const off = computed.subscribe(() => {
      off();
      resolve();
    });
  });
  let mounting = nextMount();
  state.emit('field:changed', { source: 'obs', fieldIndex: state.obsData.fields.length - 1, changeType: 'create', detail: null });
  await mounting;
  assert.deepEqual(listed(), [mine]);
  assert.ok(page.client.obsmFields.unlisted.some(item => item.key === 'X_diffmap[2]'), 'the reader says why it is not listed');
  state.obsData.fields.splice(state.obsData.fields.indexOf(mine), 1);
  mounting = nextMount();
  state.emit('field:changed', { source: 'obs', fieldIndex: -1, changeType: 'delete', detail: null });
  await mounting;
  assert.deepEqual(keysOf(state.obsData.fields), [...opening, ...columns(10)]);

  // The diffusion map leaves: its columns with it.
  await computed.remove([ten.id]);
  for (const fields of listsOf()) assert.deepEqual(keysOf(fields), opening);
});

test('the part of the value a step made and the part it read, against an independent reading of the values', async t => {
  const page = await openComputedPage(t);
  const { n } = page;
  const pca = await page.result(page.recipe('pca'), [latent(n, 'X_pca_new')]);
  const pcaAgain = await page.result(page.recipe('pca', { params: { n_comps: 3 } }), [latent(n, 'X_pca_new', 3)]);
  const neighbors = await page.result(page.recipe('neighbors', { inputs: [pca.id] }), [graph(n, 'connectivities_new')]);
  const leiden = await page.result(page.recipe('leiden', { inputs: [neighbors.id, pca.id] }), [clustering(n), score(n, 'leiden_modularity')]);
  const leidenAgain = await page.result(page.recipe('leiden', { inputs: [neighbors.id, pca.id], params: { resolution: 2 } }), [clustering(n, 'leiden', { shift: 1 })]);
  const umap = await page.result(page.recipe('umap'), [embedding(n, 'X_new')]);
  const states = [EMPTY_COMPUTED];
  for (const result of [pca, neighbors, leiden, umap, leidenAgain, pcaAgain]) states.push(withResult(states.at(-1), result));
  const [empty, , withNeighbors, withLeiden, withUmap, withLeidenAgain, withPcaAgain] = states;

  // Which part: said from the step's own facts.
  const step = (result, before, after) => ({ type: `compute.${result.method}`, params: {}, outcome: { result: result.id, cells: n }, views: undefined, before, after });
  assert.deepEqual(computedPartMade(step(leiden, withNeighbors, withLeiden)), { made: [leiden.id] });
  assert.deepEqual(computedPartRead(step(leiden, withNeighbors, withLeiden)), { results: [neighbors.id, pca.id], keys: ['obs/leiden', 'obs/leiden_modularity'] });
  assert.deepEqual(computedPartRead(step(umap, withLeiden, withUmap)), { results: [], keys: ['obsm/X_new'] });
  for (const other of [{ ...step(leiden, withNeighbors, withLeiden), outcome: { removed: 1 } }, { ...step(leiden, withNeighbors, withLeiden), outcome: null }]) {
    assert.deepEqual([computedPartMade(other), computedPartRead(other)], [undefined, undefined], 'a step that made no result names no part');
  }
  assert.equal(computedPartRead(step(leiden, withNeighbors, undefined)), undefined, 'the whole value when the step\'s own value is not at hand');
  assert.equal(computedPartRead(step(leiden, withNeighbors, withNeighbors)), undefined, 'and when it does not hold the result');
  for (const which of [computedPartMade(step(leiden, withNeighbors, withLeiden)), computedPartRead(step(leiden, withNeighbors, withLeiden))]) {
    assert.deepEqual(JSON.parse(JSON.stringify(which)), which, 'which part is small plain JSON: its text is the key a comparison is kept by');
  }

  // That part of a value: every value, read once by scanning it.
  const scanned = (value, id) => {
    const result = value.results.find(each => each.id === id);
    return result === undefined ? undefined : { id, elements: result.elements.map(element => ({ at: `${element.slot}/${element.key}`, digest: element.digest })) };
  };
  const under = (value, key) => {
    for (const result of value.results) {
      const element = result.elements.find(each => `${each.slot}/${each.key}` === key);
      if (element !== undefined) return { id: result.id, digest: element.digest };
    }
    return null;
  };
  const read = computedPartRead(step(leiden, withNeighbors, withLeiden));
  for (const value of states) {
    for (const result of [pca, neighbors, leiden, umap, leidenAgain, pcaAgain]) {
      assert.deepEqual(computedPart(value, { made: [result.id] }), [scanned(value, result.id) ?? null]);
    }
    assert.deepEqual(computedPart(value, read), {
      results: read.results.map(id => scanned(value, id) ?? null),
      under: read.keys.map(key => under(value, key)),
    });
  }
  assert.equal(computedPart(undefined, { made: [leiden.id] }), undefined);
  assert.equal(computedPart(null, read), undefined);

  // What follows for a step that made the clustering from the graph and the latent space.
  const made = { made: [leiden.id] };
  const same = (a, b, which) => JSON.stringify(computedPart(a, which)) === JSON.stringify(computedPart(b, which));
  assert.ok(same(withLeiden, withUmap, made) && same(withLeiden, withUmap, read), 'an unrelated result landing changes neither part');
  assert.ok(!same(withLeiden, withLeidenAgain, made), 'another result under one of its keys: it presents less');
  assert.ok(same(withLeiden, withLeidenAgain, { results: read.results, keys: [] }), 'what it was computed from is as it was');
  assert.ok(!same(withLeiden, withLeidenAgain, read), 'its own key was taken');
  assert.ok(!same(withLeidenAgain, withPcaAgain, read), 'a result it was computed from was replaced');
  assert.ok(!same(withLeiden, empty, made) && !same(withLeiden, empty, read));

  // The owner gives the three, and the registry takes it: `part` exactly when one of the other two.
  const owner = ownerOf(page);
  assert.deepEqual([owner.partMade, owner.partRead, owner.part], [computedPartMade, computedPartRead, computedPart]);
  createDomainRegistry().provide('computed', owner);
});

test('the mapping is compared by the roles a step followed, in one order however the step said them; a step that says none follows what the visible cells it took and the genes it names are read through', () => {
  const mapping = {
    kind: 'anndata', embeddings: { enabled: [{ key: 'X_umap', columns: [0, 1] }], defaults: { '1d': null, '2d': { key: 'X_umap', columns: [0, 1] }, '3d': null } },
    knn: 'connectivities', geneNames: 'index', expression: 'X', log1p: {}, highlyVariable: null, latent: 'X_pca', vectorFields: [],
  };
  const of = followed => ({
    type: 'compute.leiden', params: {}, outcome: followed === undefined ? { result: 'r' } : { result: 'r', followed }, views: undefined, before: undefined, after: undefined,
    found: () => undefined, genes: [],
  });
  assert.deepEqual(mappingPartRead(of('latent knn')), { roles: ['knn', 'latent'] });
  assert.deepEqual(mappingPartRead(of('knn latent')), mappingPartRead(of('latent  knn')), 'the same part, so one comparison is kept for both');
  assert.equal(mappingPartRead(of(undefined)), undefined, 'a step that names no role is compared by the whole mapping');
  assert.equal(mappingPartRead(of('')), undefined);
  assert.equal(mappingPartRead({ ...of('knn'), outcome: null }), undefined);
  assert.throws(() => mappingPartRead(of('knn graph')), /which a data mapping does not have/);
  for (const role of MAPPING_ROLES) assert.ok(role === 'modality' || Object.hasOwn(mapping, role), `${role} is a key of a data mapping`);

  const read = mappingPartRead(of('latent knn'));
  assert.deepEqual(mappingPart(mapping, read), { knn: 'connectivities', latent: 'X_pca' });
  assert.equal(mappingPart(null, read), undefined);
  const same = (a, b) => JSON.stringify(mappingPart(a, read)) === JSON.stringify(mappingPart(b, read));
  const withEmbedding = { ...mapping, embeddings: { ...mapping.embeddings, enabled: [{ key: 'X_new', columns: [0, 1] }, ...mapping.embeddings.enabled] } };
  assert.ok(same(mapping, withEmbedding), 'an embedding turned on since leaves a step that followed the graph and the latent space as it was');
  assert.ok(!same(mapping, { ...mapping, latent: 'X_scvi' }));
  assert.ok(!same(mapping, { ...mapping, knn: null }));
  assert.deepEqual(mappingPart(mapping, { roles: ['modality', 'expression'] }), { modality: null, expression: 'X' }, 'a role the mapping does not hold is none');

  // A highlight of the visible cells says nothing it followed: it follows what the cells it took are read through
  // (the latent space under an outlier filter, a gene's roles under a gene's range), and a gene it names.
  const visibleUnder = filters => domain => ({ views: { focus: 0 }, filters: { views: [filters] }, visibility: { views: [] }, mapping })[domain];
  const highlight = (filters, genes = []) => ({ ...of(undefined), type: 'highlight.category', outcome: { cells: 3 }, found: visibleUnder(filters), genes });
  const category = { field: { source: 'obs', key: 'cell_type' }, hidden: ['T cells'] };
  assert.deepEqual(mappingPartRead(highlight([category])), { roles: [] }, 'no filter by the mapping: none of it');
  assert.deepEqual(mappingPart(mapping, mappingPartRead(highlight([category]))), {});
  assert.deepEqual(mappingPartRead(highlight([{ ...category, outlier: 0.9 }])), { roles: ['latent'] });
  assert.deepEqual(mappingPartRead(highlight([{ field: { source: 'var', key: 'CD3E' }, range: { min: 1, max: 2 } }])), { roles: ['modality', 'geneNames', 'expression', 'log1p'] });
  assert.deepEqual(mappingPartRead(highlight([], ['CD3E'])), { roles: ['modality', 'geneNames', 'expression', 'log1p'] }, 'a gene it names');
  assert.equal(mappingPartRead({ ...highlight([]), found: () => undefined }), undefined, 'a step that took no visible cells and says none reads the whole mapping');
});

test('the visible cells are read through what the view\'s filters hide cells by, and a field is compared by what decides its cells, never its names', () => {
  const cellType = { source: 'obs', key: 'cell_type' };
  const groups = { source: 'obs', user: 'user_cat_1' };
  const geneCopy = { source: 'var', user: 'user_var_1' };
  const mapping = { latent: 'X_pca' };
  // Nothing hides cells: the visible cells are the open cells less those hidden by hand.
  assert.deepEqual(visibleCellsFollow(mapping, []), { roles: [], arrays: [], fields: [], reads: ['cells', 'filters', 'visibility', 'views'] });
  // A filter switched off hides nothing, but its field's labels name the categories it holds.
  const off = visibleCellsFollow(mapping, [{ field: cellType, off: true, hidden: ['alpha'] }]);
  assert.deepEqual([off.fields, off.roles, off.reads], [[], [], ['cells', 'field-overlays', 'filters', 'visibility', 'views']]);
  // Categories and outliers of fields, and a range on a copy of a gene: each field, the latent space, the gene's roles.
  const on = visibleCellsFollow(mapping, [
    { field: cellType, outlier: 0.9 }, { field: groups, hidden: ['x'] }, { field: geneCopy, range: { min: 1, max: 2 } },
  ]);
  assert.deepEqual(on.fields, [cellType, groups, geneCopy]);
  assert.deepEqual(on.roles, ['latent', 'modality', 'geneNames', 'expression', 'log1p']);
  assert.deepEqual(on.arrays, [{ slot: 'obsm', key: 'X_pca' }]);
  assert.deepEqual(on.reads, [...VISIBLE_CELLS_READS]);

  // A field's part: whether it is deleted, a user field's values, the field a copy reads; never names or colors.
  const codes = digest => ({ cells: null, values: { $array: digest } });
  const value = {
    renamedFields: [], renamedCategories: [], deletedFields: [],
    userFields: [
      { id: 'user_cat_1', source: 'obs', kind: 'category', key: 'groups', deleted: false, purged: false, categories: ['x', 'y'], codes: codes('a'), palette: null },
      { id: 'user_obs_2', source: 'obs', kind: 'continuous', key: 'score', deleted: false, purged: false, values: codes('s') },
      { id: 'user_obs_3', source: 'obs', kind: 'continuous', key: 'score (copy)', deleted: false, purged: false, sourceField: { kind: 'continuous-obs', sourceKey: 'score', sourceIndex: 4 } },
    ],
  };
  const owner = createFieldOverlaysDomain({ state: null, viewer, refreshUi() {} });
  const which = { fields: [cellType, groups, { source: 'obs', user: 'user_obs_3' }] };
  const part = target => JSON.stringify(owner.part(target, which));
  const renamed = {
    ...value,
    renamedFields: [{ source: 'obs', key: 'cell_type', name: 'kind' }],
    renamedCategories: [{ source: 'obs', field: 'cell_type', category: 'alpha', name: 'A' }],
    userFields: value.userFields.map(item => (item.id === 'user_cat_1' ? { ...item, key: 'clusters', categories: ['X', 'y'], palette: ['#e41a1c', '#377eb8'] } : item)),
  };
  assert.equal(part(renamed), part(value), 'renamed and recolored: the same part');
  assert.notEqual(part({ ...value, deletedFields: [{ source: 'obs', key: 'cell_type', purged: false }] }), part(value), 'a field of the file deleted');
  assert.notEqual(part({ ...value, userFields: value.userFields.map(item => (item.id === 'user_cat_1' ? { ...item, codes: codes('b') } : item)) }), part(value), 'a user field\'s codes');
  assert.notEqual(part({ ...value, userFields: value.userFields.map(item => (item.id === 'user_obs_2' ? { ...item, values: codes('t') } : item)) }), part(value), 'the values a copy reads');
  assert.notEqual(part({ ...value, userFields: value.userFields.slice(1) }), part(value), 'a user field gone');
  // What a step read: the columns it names, by the name it found them under, and the fields its visible cells'
  // filters hide cells by; none for a step that took no visible cells.
  const foundIn = (overlays, filters = null) => domain => ({
    'field-overlays': overlays, ...(filters === null ? {} : { views: { focus: 0 }, filters: { views: [filters] }, visibility: { views: [] } }),
  })[domain];
  const arrays = [{ slot: 'obs', key: 'kind' }, { slot: 'obs', key: 'clusters' }, { slot: 'obsm', key: 'X_pca' }];
  assert.deepEqual(owner.partRead({ found: foundIn(renamed), arrays }), { fields: [cellType, groups] });
  assert.deepEqual(owner.partRead({ found: foundIn(value, [{ field: geneCopy, range: { min: 0, max: 1 } }]), arrays: [] }), { fields: [geneCopy] });
  assert.deepEqual(owner.partRead({ found: foundIn(value), arrays: [] }), { fields: [] });
  assert.equal(owner.partRead({ found: () => undefined, arrays }), undefined, 'a step that found no value reads it whole');
});

test('the data mapping without the arrays that leave: each group takes the dataset\'s own choice, or none', () => {
  const ref = (key, columns = [0, 1]) => ({ key, columns });
  const defaults = {
    kind: 'anndata', embeddings: { enabled: [ref('X_umap')], defaults: { '1d': null, '2d': ref('X_umap'), '3d': null } },
    knn: 'connectivities', geneNames: 'index', expression: 'X', log1p: {}, highlyVariable: 'highly_variable', latent: 'X_pca', vectorFields: [],
  };
  const none = { obs: [], obsm: [], obsp: [], var: [] };
  assert.equal(mappingWithout(defaults, defaults, { ...none, obsm: ['X_new'], obsp: ['graph_new'] }), null, 'a mapping that names none of them is left as it is');

  // A computed embedding enabled and the default, a computed graph, latent space and gene column mapped.
  const mapping = {
    ...defaults,
    embeddings: { enabled: [ref('X_new'), ref('X_new3', [0, 1, 2]), ref('X_other'), ref('X_umap')], defaults: { '1d': null, '2d': ref('X_new'), '3d': ref('X_new3', [0, 1, 2]) } },
    knn: 'graph_new', latent: 'X_latent_new', highlyVariable: 'hvg_new',
    vectorFields: [{ key: 'velocity_new', embedding: ref('X_umap') }, { key: 'velocity', embedding: ref('X_new') }, { key: 'velocity', embedding: ref('X_umap') }],
  };
  const leaving = { obs: ['leiden'], obsm: ['X_new', 'X_new3', 'X_latent_new', 'velocity_new'], obsp: ['graph_new'], var: [{ slot: 'var', key: 'hvg_new', modality: null }] };
  assert.deepEqual(mappingWithout(mapping, defaults, leaving), {
    ...defaults,
    embeddings: { enabled: [ref('X_other'), ref('X_umap')], defaults: { '1d': null, '2d': ref('X_umap'), '3d': null } },
    vectorFields: [{ key: 'velocity', embedding: ref('X_umap') }],
  });
  assert.deepEqual(mappingWithout(mapping, defaults, { ...none, obsp: ['graph_new'] }), { ...mapping, knn: 'connectivities' });
  // The dataset's own choice leaves too: none.
  assert.deepEqual(mappingWithout(mapping, { ...defaults, knn: 'graph_new' }, { ...none, obsp: ['graph_new'] }), { ...mapping, knn: null });
  // A column of another modality's genes, or of another gene axis than the matrix mapped, is not this mapping's.
  assert.equal(mappingWithout(mapping, defaults, { ...none, var: [{ slot: 'var', key: 'hvg_new', modality: 'prot' }] }), null);
  assert.equal(mappingWithout(mapping, defaults, { ...none, var: [{ slot: 'raw.var', key: 'hvg_new', modality: null }] }), null);
  const onRaw = { ...mapping, expression: 'raw' };
  assert.equal(mappingWithout(onRaw, defaults, { ...none, var: [{ slot: 'var', key: 'hvg_new', modality: null }] }), null);
  // The dataset's own column is of X's genes, not of raw's: none.
  assert.deepEqual(mappingWithout(onRaw, defaults, { ...none, var: [{ slot: 'raw.var', key: 'hvg_new', modality: null }] }), { ...onRaw, highlyVariable: null });
  assert.deepEqual(mappingWithout(onRaw, { ...defaults, expression: 'raw' }, { ...none, var: [{ slot: 'raw.var', key: 'hvg_new', modality: null }] }), { ...onRaw, highlyVariable: 'highly_variable' });
  // The dataset has no default of the dimension: the first embedding still enabled of it.
  assert.deepEqual(
    mappingWithout({ ...defaults, embeddings: { enabled: [ref('X_a'), ref('X_b'), ref('X_c', [0, 1, 2])], defaults: { '1d': null, '2d': ref('X_a'), '3d': ref('X_c', [0, 1, 2]) } } },
      { ...defaults, embeddings: { enabled: [ref('X_a')], defaults: { '1d': null, '2d': ref('X_a'), '3d': null } } }, { ...none, obsm: ['X_a'] }).embeddings,
    { enabled: [ref('X_b'), ref('X_c', [0, 1, 2])], defaults: { '1d': null, '2d': ref('X_b'), '3d': ref('X_c', [0, 1, 2]) } },
  );
  // Its only embedding was computed: the dataset's own come back; with none of its own, none is shown.
  const only = { ...defaults, embeddings: { enabled: [ref('X_new')], defaults: { '1d': null, '2d': ref('X_new'), '3d': null } } };
  assert.deepEqual(mappingWithout(only, defaults, { ...none, obsm: ['X_new'] }).embeddings, defaults.embeddings);
  const stores = { ...defaults, embeddings: { enabled: [], defaults: { '1d': null, '2d': null, '3d': null } } };
  assert.deepEqual(mappingWithout(only, stores, { ...none, obsm: ['X_new'] }).embeddings, stores.embeddings);

  // What a mount of one value after another drops, by slot: a key another result is under is not dropped.
  // A modality's own per-cell element by the name the cells are shown it under, a gene column with its axis and modality.
  const element = (slot, key, digest, modality = slot === 'obsp' ? null : 'rna') => ({ slot, key, modality, role: 'final', structure: 's', digest, about: {} });
  const result = (id, elements) => ({ id, method: 'm', asked: { type: 't', v: 1, params: {} }, recipe: { inputs: [] }, elements, summary: null });
  const from = { results: [result('a', [element('obs', 'leiden', '1'), element('obsm', 'X_new', '2')]), result('b', [element('obsp', 'g', '3'), element('var', 'hvg', '4'), element('raw.var', 'hvg', '6'), element('uns', 'u', '5')])], inputs: {} };
  const to = { results: [result('c', [element('obs', 'leiden', '9')])], inputs: {} };
  assert.deepEqual(leavingOf(from, to), { obs: [], obsm: ['rna:X_new'], obsp: ['g'], var: [{ slot: 'var', key: 'hvg', modality: 'rna' }, { slot: 'raw.var', key: 'hvg', modality: 'rna' }] });
  assert.deepEqual(leavingOf(to, from), { obs: [], obsm: [], obsp: [], var: [] });
});

/** Toy actions over the real domain: a result lands as a computation's does, and one is removed. */
const WHICH = Object.freeze({ type: 'object', additionalProperties: false, required: ['which'], properties: { which: { type: 'string' } } });
const TOYS = [
  defineAction({ type: 'toy.compute', title: 'Compute', summary: 'A result of a computation lands.', group: 'T', params: WHICH, touches: ['computed'], reads: ['computed'], effect: 'state', describe: params => `computed ${params.which}`, code: params => `compute(${JSON.stringify(params.which)})` }),
  defineAction({ type: 'toy.remove', title: 'Remove', summary: 'A result is removed.', group: 'T', params: WHICH, touches: ['computed'], reads: [], effect: 'state', describe: params => `removed ${params.which}`, code: params => `remove(${JSON.stringify(params.which)})` }),
];

test('under a history: each move presents its state\'s results, staleness follows what a result was computed from, and the holders refer to what the steps name', async t => {
  const page = await openComputedPage(t);
  const { computed, n } = page;
  const pca = await page.result(page.recipe('pca'), [latent(n, 'X_pca_new')]);
  const pcaAgain = await page.result(page.recipe('pca', { params: { n_comps: 3 } }), [latent(n, 'X_pca_new', 3)]);
  const neighbors = await page.result(page.recipe('neighbors', { inputs: [pca.id] }), [graph(n, 'connectivities_new')]);
  const leiden = await page.result(page.recipe('leiden', { inputs: [neighbors.id] }), [clustering(n)]);
  const umap = await page.result(page.recipe('umap'), [embedding(n, 'X_new')]);
  const results = { pca, pcaAgain, neighbors, leiden, umap };
  const { history, step } = await makePage({
    owners: () => ({ computed: ownerOf(page) }),
    extra: TOYS,
    provide: dispatcher => {
      dispatcher.provide('toy.compute', async ({ which }) => ({ result: (await computed.land({ results: [results[which]] })).results[0].result }));
      dispatcher.provide('toy.remove', async ({ which }) => ({ removed: (await computed.remove([results[which].id])).removed.length }));
    },
  });
  const told = [];
  const refs = createComputedRefs({ refer: async (holder, ids) => { told.push([holder.kind === 'tab' ? 'tab' : holder.id, ids]); }, forget: async id => { told.push(['forgot', id]); } });
  let saved = null;
  const following = refs.follow(history, { savedId: () => saved });
  t.after(following.stop);
  const settled = async () => { await following.sync(); return told.splice(0); };
  const sorted = (...ids) => [...ids].sort();
  const staleParts = () => history.stale().map(entry => [entry.step.id, entry.cause?.id ?? null]);
  assert.deepEqual(await settled(), [['tab', []]]);

  await step('toy.compute', { which: 'pca' });
  const madeNeighbors = await step('toy.compute', { which: 'neighbors' });
  const madeLeiden = await step('toy.compute', { which: 'leiden' });
  assert.deepEqual(await settled(), [['tab', [pca.id]], ['tab', sorted(pca.id, neighbors.id)], ['tab', sorted(pca.id, neighbors.id, leiden.id)]]);
  assert.deepEqual(staleParts(), []);
  await step('toy.compute', { which: 'umap' });
  assert.deepEqual(staleParts(), [], 'an unrelated result landing leaves every step up to date');
  assert.deepEqual(await presented(page), ['obs/leiden', 'obsm/X_new', 'obsm/X_pca_new', 'obsp/connectivities_new']);

  // Undo and redo present each state's results; the tab still refers to what a redo needs.
  await history.undo();
  assert.deepEqual(await presented(page), ['obs/leiden', 'obsm/X_pca_new', 'obsp/connectivities_new']);
  await history.undo();
  assert.deepEqual(await presented(page), ['obsm/X_pca_new', 'obsp/connectivities_new']);
  await history.redo();
  await history.redo();
  assert.deepEqual(await presented(page), ['obs/leiden', 'obsm/X_new', 'obsm/X_pca_new', 'obsp/connectivities_new']);
  assert.equal(history.shownShape('computed'), computed.value());
  assert.deepEqual(await settled(), [['tab', sorted(pca.id, neighbors.id, leiden.id, umap.id)]], 'told once: a move names no other result');

  // What the graph was computed from is replaced: the graph's step is out of date from that step, the clustering's is not.
  const replaced = await step('toy.compute', { which: 'pcaAgain' });
  assert.deepEqual(staleParts(), [[madeNeighbors.id, replaced.id]]);
  assert.ok(!staleParts().some(([id]) => id === madeLeiden.id), 'the clustering was computed from the graph, which is as it was');
  await history.undo();
  assert.deepEqual(staleParts(), []);
  await history.redo();

  // Removed in a step: undone, it is presented again without being made again.
  let made = 0;
  computed.provide({ make: async () => { made++; } });
  await step('toy.remove', { which: 'umap' });
  assert.ok(!(await presented(page)).includes('obsm/X_new'));
  await history.undo();
  assert.ok((await presented(page)).includes('obsm/X_new'));
  assert.equal(made, 0);
  await history.redo();
  told.length = 0;

  // A saved state keeps the results a person asked for wherever a step names them, and what was computed on the
  // way to them where work goes on from: the head, and each branch's tip.
  saved = 'saved-1';
  const every = sorted(pca.id, pcaAgain.id, neighbors.id, leiden.id, umap.id);
  assert.deepEqual(await settled(), [['saved-1', sorted(pcaAgain.id, neighbors.id, leiden.id, umap.id)]], 'the first latent space is at no tip: it is made again from its recipe if a move needs it');
  const named = () => { const { tab, kept } = refs.resultsOf(history); return { tab, kept }; };
  assert.deepEqual(named(), { tab: every, kept: sorted(pcaAgain.id, neighbors.id, leiden.id, umap.id) });
  // Back to before the clustering, on another branch: the tip left behind keeps what it mounts.
  await history.jump(madeNeighbors.id);
  await step('toy.compute', { which: 'umap' });
  assert.deepEqual(named(), { tab: every, kept: sorted(pca.id, pcaAgain.id, neighbors.id, leiden.id, umap.id) });
  assert.deepEqual(await settled(), [['saved-1', every]]);
  await step('a.set', { v: 3 });
  assert.deepEqual(await settled(), [], 'a step that names no other result tells nothing');

  // A named save of the state shown alone refers to what that state names; of the steps alone, to nothing.
  await refs.keep('named-state', history, { content: 'state' });
  await refs.keep('named-steps', history, { content: 'steps' });
  await refs.keep('named-history', history);
  assert.deepEqual(told.splice(0), [['named-state', sorted(pca.id, neighbors.id, umap.id)], ['named-history', every]]);
  await refs.drop(['named-state']);
  assert.deepEqual(told.splice(0), [['forgot', 'named-state']]);
});

test('a holder names, with its results, the scopes they are computed on: once each, never every cell, and again when only the scopes differ', async () => {
  const result = (id, cells, role = 'final') => ({ id, recipe: { scope: { cells, n: 5 } }, elements: [{ role }] });
  const values = new Map([
    ['h1', { results: [result('r1', 'scope-a'), result('r2', 'scope-a', 'intermediate'), result('r3', null), result('r4', 'scope-b')] }],
    ['h2', { results: [result('r1', 'scope-c')] }],
  ]);
  let shown = 'h1';
  let hear = () => {};
  const history = {
    destroyed: false, pool: values, allTrackers: () => [], shownHashes: () => ({ computed: shown }),
    subscribe: listener => { hear = listener; return () => {}; },
  };
  const told = [];
  const refs = createComputedRefs({ refer: async (holder, ids, scopes) => { told.push([holder.kind === 'tab' ? 'tab' : holder.id, ids, scopes]); }, forget: async () => {} });
  const following = refs.follow(history, { savedId: () => 'saved-1' });
  await following.sync();
  // The tab names everything the state shown names; a saved state what it keeps of it (no step keeps anything here).
  assert.deepEqual(told.splice(0), [['tab', ['r1', 'r2', 'r3', 'r4'], ['scope-a', 'scope-b']], ['saved-1', [], []]]);
  await refs.keep('named', history, { content: 'state' });
  assert.deepEqual(told.splice(0), [['named', ['r1', 'r2', 'r3', 'r4'], ['scope-a', 'scope-b']]]);
  // The same results on other cells: said again.
  shown = 'h2';
  hear({ kind: 'loaded' });
  await following.sync();
  assert.deepEqual(told.splice(0), [['tab', ['r1'], ['scope-c']]]);
});

test('a history loaded puts the computed data back to its head and the mapping off a graph that left, also when a computation of the history before is still under way', async t => {
  const page = await openComputePage(t);
  const { compute, history, dispatcher } = page;
  const names = () => compute.results().map(row => row.result);
  const savedTree = () => {
    const saved = history.snapshot();
    const values = new Map();
    for (const tracker of saved.trackers) {
      for (const step of tracker.steps) for (const hash of [...Object.values(step.before), ...Object.values(step.after)]) values.set(hash, history.pool.get(hash));
    }
    return { saved, values };
  };
  const home = savedTree();
  const shown = history.shownHashes();

  // Computed, landed, then the tree of before loaded: nothing computed is presented, and the graph is mapped no more.
  await page.act('compute.leiden', {});
  assert.deepEqual([names(), page.state.getDataMapping().knn], [['obsp/connectivities', 'obs/leiden'], 'connectivities']);
  const withResults = savedTree();
  assert.deepEqual(await history.load(home.saved, { values: home.values }), { unrestored: [] });
  assert.deepEqual([names(), page.state.getDataMapping().knn, await presented(page)], [[], null, []]);
  assert.deepEqual(history.shownHashes(), shown);
  // And the tree that holds them loaded again: presented from what is kept, nothing computed.
  const queued = [];
  compute.queue.subscribe(event => { if (event.kind === 'queued') queued.push(event.run.method); });
  await history.load(withResults.saved, { values: withResults.values });
  // (This page's history holds no data mapping of its own: that a load puts the mapping's value back is the browser's walk.)
  assert.deepEqual([names(), await presented(page), queued], [['obsp/connectivities', 'obs/leiden'], ['obs/leiden', 'obsp/connectivities', 'obsp/distances', 'uns/leiden', 'uns/neighbors'], []]);
  await history.load(home.saved, { values: home.values });
  queued.length = 0;

  // A computation under way when the tree is loaded was planned in the history that is gone: it ends, and lands nothing.
  const running = dispatcher.dispatch('compute.umap', { maxiter: 10 }).then(() => 'landed', error => error.kind ?? error.code ?? error.message);
  await dispatcher.idle();
  assert.equal(dispatcher.preparing().length > 0, true, 'its long work runs');
  await history.load(home.saved, { values: home.values });
  assert.equal(await running, 'closed');
  await dispatcher.whenPrepared();
  await compute.queue.whenIdle();
  await history.idle();
  assert.deepEqual([names(), page.state.getDataMapping().knn, await presented(page)], [[], null, []]);
  assert.deepEqual(history.shownHashes(), shown, 'every domain is what the loaded tree\'s head says');
  assert.equal(history.active.steps.size, 1);
  // Asked again in the loaded history, it runs and lands there.
  await page.act('compute.umap', { maxiter: 10 });
  assert.deepEqual(names(), ['obsp/connectivities', 'obsm/X_umap']);
});

/**
 * Where an action's parameter schema names a stored array, read here on its
 * own (not by the product's walk): a string annotated with its slot
 * (`x-array`), a field of the cells (`{source, key}` whose source may be
 * `obs`) and an embedding (`{key, columns}`), under properties, list items
 * and alternatives. Each `{path, form}`: `path` the property names and list
 * positions down to it.
 */
function arrayParameters(schema, path = []) {
  if (schema === null || typeof schema !== 'object') return [];
  if (typeof schema['x-array'] === 'string') return [{ path, form: schema['x-array'] }];
  const properties = schema.properties ?? {};
  if (properties.key?.type === 'string' && properties.source !== undefined) {
    const sources = properties.source.const !== undefined ? [properties.source.const] : properties.source.enum ?? ['obs'];
    return sources.includes('obs') ? [{ path, form: 'field' }] : [];
  }
  if (properties.key?.type === 'string' && properties.columns !== undefined) return [{ path, form: 'embedding' }];
  // A variable of an analysis: a column of the cells or a gene, said by its `type`.
  if (properties.key?.type === 'string' && Array.isArray(properties.type?.enum)) {
    const column = properties.type.enum.find(type => type.endsWith('_obs'));
    return column === undefined ? [] : [{ path, form: `variable:${column}` }];
  }
  return [
    ...Object.entries(properties).flatMap(([name, child]) => arrayParameters(child, [...path, name])),
    ...arrayParameters(schema.items, [...path, 0]),
    ...[...(schema.oneOf ?? []), ...(schema.anyOf ?? [])].flatMap(option => arrayParameters(option, path)),
  ];
}

/** Parameters that name the array `{slot, key}` at `path`, in the form the schema there takes. */
function paramsNaming(path, form, { slot, key }) {
  const value = form === 'field' ? { source: 'obs', key } : form === 'embedding' ? { key, columns: [0, 1] }
    : form.startsWith('variable:') ? { type: form.slice('variable:'.length), key } : form === 'slot/key' ? `${slot}/${key}` : key;
  return path.reduceRight((inner, step) => (typeof step === 'number' ? [inner] : { [step]: inner }), value);
}

/** The slot a form of parameter names an array of; `slot/key` names any. */
const slotOf = form => (form.startsWith('variable:') ? 'obs' : { field: 'obs', embedding: 'obsm' }[form] ?? form);

test('a step that names a computed array reads that part of the computed data: every action of the catalog with such a parameter, found from its schema', async () => {
  // The value shown: one computed array a slot.
  const element = (slot, key) => ({ slot, key, modality: null, role: 'final', structure: 's', digest: `${slot}-${key}`, about: {} });
  const mounted = ['obs', 'obsm', 'obsp', 'var', 'varm', 'uns', 'layers'].map(slot => element(slot, `computed_${slot}`));
  const value = withResult(EMPTY_COMPUTED, { id: 'r1', method: 'm', asked: { type: 't', v: 1, params: {} }, recipe: { inputs: [] }, elements: mounted, summary: null });
  const domains = createDomainRegistry();
  domains.provide('computed', { capture: () => value, restore: () => {}, partMade: computedPartMade, partRead: computedPartRead, part: computedPart, holds: computedHolds });
  for (const id of domains.missing()) domains.provide(id, { capture: () => null, restore: () => {} });
  const catalog = createActionCatalog([...ACTION_DEFINITIONS]);
  const history = createHistory({ dispatcher: createActionDispatcher({ catalog }), domains, dataset: { id: 'd', name: 'D', cellOrder: null }, newTrackerId: () => 't-00000000-0000-4000-8000-000000000001' });
  await history.startTracker();
  const meta = { origin: 'user', turn: null, rewrite: null };

  const walked = [];
  for (const definition of ACTION_DEFINITIONS) {
    for (const { path, form } of arrayParameters(definition.params)) {
      const where = `${definition.type} ${path.join('.')}`;
      const slots = form === 'slot/key' ? ['obs', 'obsm', 'obsp'] : [slotOf(form)];
      for (const slot of slots) {
        const computed = { slot, key: `computed_${slot}` };
        const stored = { slot, key: `stored_${slot}` };
        assert.deepEqual(arraysNamed(definition, paramsNaming(path, form, computed)), [computed], where);
        // What the recorder takes as the step's inputs: the computed data, exactly when a named array is computed.
        for (const [named, reads] of [[computed, true], [stored, false]]) {
          const token = await history.recorder.before({ definition, params: paramsNaming(path, form, named), meta });
          const declared = (definition.reads ?? []).includes('computed');
          assert.equal(Object.hasOwn(token.reads, 'computed'), reads || declared, `${where} naming ${named.slot}/${named.key}`);
          await history.recorder.failed(token);
        }
        // And the part of it the step is compared by: what is under that key.
        const which = computedPartRead({ type: definition.type, params: null, outcome: null, after: undefined, arrays: [computed] });
        assert.deepEqual(which, { results: [], keys: [`${slot}/computed_${slot}`] }, where);
        assert.deepEqual(computedPart(value, which), { results: [], under: [{ id: 'r1', digest: `${slot}-computed_${slot}` }] });
        assert.deepEqual(computedPart(EMPTY_COMPUTED, which), { results: [], under: [null] });
      }
      walked.push(`${definition.type} ${form}`);
    }
  }
  // A coloring, a filter, a view's embedding, the mapping's graph and latent space, a method's input and the
  // cells it runs on (the categories of a column) and a result named by its array are among them.
  for (const [type, form] of [
    ['color.by', 'field'], ['filter.category.visibility', 'field'], ['view.embedding.set', 'embedding'], ['mapping.set', 'obsp'], ['mapping.set', 'obsm'],
    ['compute.leiden', 'obsp'], ['compute.neighbors', 'obsm'], ['compute.leiden', 'obs'], ['compute.remove', 'slot/key'],
    // An analysis grouped by a column of the cells, and one of a variable that is a column.
    ['analysis.markers.set', 'obs'], ['analysis.composition.set', 'obs'], ['analysis.differential.set', 'obs'], ['analysis.correlation.set', 'variable:continuous_obs'],
  ]) {
    assert.ok(walked.includes(`${type} ${form}`), `${type} names ${form}`);
  }
  // A run that keeps only the highly variable genes names the column the data mapping marks them with, on the
  // gene axis and of the modality it reads, from the settings and the mapping it finds.
  const run = ACTION_DEFINITIONS.find(definition => definition.type === 'analysis.run');
  const markers = (onlyGenes, mapping) => domain => (domain === 'analysis'
    ? { windows: [], docked: { openMode: 'genesPanel', modes: { genesPanel: { settings: { options: { groupBy: 'cell_type', onlyGenes } } } } } }
    : domain === 'mapping' ? mapping : undefined);
  assert.deepEqual(arraysNamed(run, { analysis: 'markers' }, markers('hvg', { expression: 'X', modality: null, highlyVariable: 'highly_variable' })),
    [{ slot: 'obs', key: 'cell_type' }, { slot: 'var', key: 'highly_variable' }]);
  assert.deepEqual(arraysNamed(run, { analysis: 'markers' }, markers('hvg', { expression: 'raw', modality: 'rna', highlyVariable: 'hv' })),
    [{ slot: 'obs', key: 'cell_type' }, { slot: 'raw.var', key: 'hv', modality: 'rna' }]);
  assert.deepEqual(arraysNamed(run, { analysis: 'markers' }, markers('all', { expression: 'X', modality: null, highlyVariable: 'highly_variable' })), [{ slot: 'obs', key: 'cell_type' }]);
  assert.deepEqual(arraysNamed(run, { analysis: 'markers' }, markers('hvg', { expression: 'X', modality: null, highlyVariable: null })), [{ slot: 'obs', key: 'cell_type' }]);
  // An action that names none reads nothing of it.
  const none = ACTION_DEFINITIONS.find(definition => arrayParameters(definition.params).length === 0 && definition.type === 'gene-set.save') ?? ACTION_DEFINITIONS.find(definition => arrayParameters(definition.params).length === 0);
  assert.deepEqual(arraysNamed(none, {}), []);
  assert.equal(computedPartRead({ type: none.type, params: {}, outcome: null, after: undefined, arrays: [] }), undefined);
  history.destroy();
});

/** Toy actions whose parameters name an array as the catalog's do: a field of the cells, and a graph by its key. */
const TOY_NAMING = [
  defineAction({ type: 'toy.color', title: 'Color', summary: 'Colored by a field.', group: 'T', params: { type: 'object', additionalProperties: false, required: ['field'], properties: { field: FIELD } }, touches: ['colors'], reads: [], effect: 'view', describe: params => `colored by ${params.field.key}`, code: () => 'color()' }),
  defineAction({ type: 'toy.graph', title: 'Graph', summary: 'A graph chosen.', group: 'T', params: { type: 'object', additionalProperties: false, required: ['knn'], properties: { knn: { type: 'string', 'x-array': 'obsp' } } }, touches: ['filters'], reads: [], effect: 'state', describe: params => `graph ${params.knn}`, code: () => 'graph()' }),
];

test('a coloring by computed clusters and a choice of a computed graph are out of date once another array is under the key, or none; one that names the file\'s own never is', async t => {
  // Each toy action changes a domain of the fake page the history's other domains are held by.
  let fake = null;
  const page = await openComputePage(t, {
    extra: TOY_NAMING,
    provide: dispatcher => {
      dispatcher.provide('toy.color', () => { fake.state.b += 1; });
      dispatcher.provide('toy.graph', () => { fake.state.a += 1; });
    },
  });
  fake = page.fake;
  const { history } = page;
  const stale = () => history.stale().map(entry => [entry.step.id, entry.cause?.id ?? null, entry.inputs]);
  await page.act('compute.leiden', {});
  const onStored = await page.step('toy.color', { field: { source: 'obs', key: 'cell_type' } });
  const onClusters = await page.step('toy.color', { field: { source: 'obs', key: 'leiden' } });
  assert.deepEqual([Object.keys(onStored.reads), Object.keys(onClusters.reads)], [[], ['computed']]);
  const onGraph = await page.step('toy.graph', { knn: 'connectivities' });
  assert.deepEqual(Object.keys(onGraph.reads), ['computed']);
  assert.deepEqual(stale(), []);
  // Another result lands under other keys: neither is out of date.
  await page.act('compute.umap', { maxiter: 10 });
  assert.deepEqual(stale(), []);
  // Other clusters under the key: the coloring is out of date from that step; the graph's choice is not.
  const again = await page.step('compute.leiden', { resolution: 2, key_added: 'leiden' });
  assert.deepEqual(stale(), [[onClusters.id, again.id, ['computed']]]);
  await history.undo();
  assert.deepEqual(stale(), []);
  // The clusters removed: out of date from the removal.
  const removed = await page.step('compute.remove', { result: 'obs/leiden' });
  assert.deepEqual(stale(), [[onClusters.id, removed.id, ['computed']]]);
  await history.undo();
  // The graph made again with other options: its choice is out of date, and so are the clusters computed from it.
  const graphAgain = await page.step('compute.neighbors', { n_neighbors: 10 });
  assert.deepEqual(stale().filter(([id]) => id === onGraph.id), [[onGraph.id, graphAgain.id, ['computed']]]);
  assert.ok(!stale().some(([id]) => id === onClusters.id || id === onStored.id));
});

/** A dataset of `n` cells that stores a column `leiden` and a latent space; `record`: what its `uns['cellucid']['computed']` says. */
function copyWithClusters(n, record) {
  const text = value => array([value], { dtype: '|O', shape: [], attrs: { 'encoding-type': 'string', 'encoding-version': '0.2.0' } });
  return pickedFolder(minimalAnnData({
    nObs: n, genes: ['gene-a', 'gene-b'],
    obs: { leiden: categorical(Int8Array.from({ length: n }, (_, cell) => cell % 2), ['0', '1']) },
    obsm: mapping({ X_umap_2d: dense(Float32Array.from({ length: n * 2 }, (_, i) => i), [n, 2]) }),
    extra: record === null ? {} : { uns: mapping({ cellucid: mapping({ computed: text(JSON.stringify(record)) }) }) },
  }), 'copy.zarr');
}

test('a state that names a result the open file holds finds it in the file: nothing of it is mounted, and it is made', async t => {
  const n = 120;
  // The clusters as the session's state names them, and as the copy of the dataset recorded them when it was saved.
  const recipe = { method: 'leiden', params: {}, inputs: [], scope: { cells: null, n }, seed: 0, keys: {} };
  const id = await sha256Hex(new TextEncoder().encode(canonicalJson(recipe)));
  const record = [{ id, method: 'leiden', recipe, keys: ['obs/leiden'] }];
  const page = await openComputedPage(t, { source: copyWithClusters(n, record) });
  const { computed, state, adapter } = page;
  const owner = ownerOf(page);
  assert.deepEqual(adapter.getFileMetadata().computed, [{ id, keys: ['obs/leiden'] }]);
  const about = { encoding: 'categorical', dtype: '|i1', shape: [n], categories: ['0', '1'], ordered: false, sizes: [n / 2, n / 2], missing: 0 };
  const clusters = await page.result(recipe, [clustering(n)], { store: false, described: [{ slot: 'obs', key: 'leiden', digest: 'as-the-session-names-it', about }] });
  assert.equal(clusters.id, id);
  const umap = await page.result(page.recipe('umap', { inputs: [id] }), [embedding(n, 'X_new')]);
  const named = withResult(withResult(EMPTY_COMPUTED, clusters), umap);
  const fields = fieldKeys(state);
  assert.deepEqual(fields.filter(key => key === 'leiden'), ['leiden'], 'the file lists its column');

  // The session's state is put back: the layout is mounted, the clusters are the file's own column.
  let made = 0;
  computed.provide({ make: async () => { made++; } });
  await owner.restore(named);
  await owner.settle();
  assert.equal(owner.capture(), named, 'the state names both results, as the session does');
  assert.deepEqual(await presented(page), ['obsm/X_new'], 'the reader presents what the file does not hold');
  assert.deepEqual(computed.statusOf(id), { made: true, reason: null, bytes: null, digests: {}, stored: true });
  assert.equal(computed.statusOf(umap.id).made, true);
  assert.deepEqual(fieldKeys(state), [...fields, 'X_new[0]', 'X_new[1]'], 'no second column under the key; the layout\'s columns are fields');
  assert.deepEqual((await adapter.getObsFieldData('leiden')).categories, ['0', '1'], 'its values are the file\'s');
  assert.deepEqual([state.isComputedArray('obsm', 'X_new'), made], [true, 0]);
  // What was computed from it finds it where it was computed from: the same result, by its id.
  assert.deepEqual(computedPart(owner.capture(), computedPartRead({ outcome: { result: umap.id }, after: named })).results.map(result => result?.id), [id]);

  // The cells read again: the reader's new adapter reads the same record, and the page has what it had.
  await page.client.reopenCells({ cellSubset: { mode: 'subsample', method: 'uniform', k: 60, seed: 3 } });
  const again = new BaseAnnDataAdapter(page.client);
  await again.initialize();
  page.show(again);
  assert.deepEqual([owner.capture() === named, computed.mounted() === named, computed.statusOf(id).stored, computed.statusOf(umap.id).made], [true, true, true, true]);
  await owner.restore(named);
  await owner.settle();
  assert.deepEqual(await presented(page), ['obsm/X_new']);

  // The state names it no more (a move to before it was computed): the file's column stays a field of the dataset.
  await owner.restore(withoutResults(named, [id]));
  await owner.settle();
  assert.deepEqual([fieldKeys(state), await presented(page), computed.statusOf(id)], [[...fields, 'X_new[0]', 'X_new[1]'], ['obsm/X_new'], null]);
  await owner.restore(EMPTY_COMPUTED);
  await owner.settle();
  assert.deepEqual([fieldKeys(state), await presented(page)], [fields, []]);
  await owner.restore(named);
  await owner.settle();
  assert.deepEqual(await presented(page), ['obsm/X_new']);

  // A file that stores the key and records no such result: its column is its own, and no computed one takes its key.
  const other = await openComputedPage(t, { source: copyWithClusters(n, null) });
  await assert.rejects(ownerOf(other).restore(withResult(EMPTY_COMPUTED, clusters)), /a computed element never takes a stored one's key/);
});

test('an analysis that follows its settings reads the computed columns they name: when it is set, opened and given pages', async t => {
  // The real definitions, over a page whose analyses are one value a toy handler writes in the shape the panel holds.
  const real = type => ACTION_DEFINITIONS.find(definition => definition.type === type);
  let fake = null;
  const page = await openComputePage(t, {
    extra: ['analysis.quick.set', 'analysis.detailed.set', 'analysis.markers.set', 'analysis.open', 'analysis.pages.set'].map(real),
    provide: dispatcher => {
      // The fake page's analyses start as a number: nothing opened.
      const now = () => (typeof fake.state.c === 'object' ? fake.state.c : { windows: [], docked: { openMode: null, modes: {} } });
      const put = (mode, settings, openMode = now().docked.openMode) => {
        fake.state.c = { windows: [], docked: { openMode, modes: { ...now().docked.modes, [mode]: { settings: { ...now().docked.modes[mode]?.settings, ...settings }, result: null } } } };
      };
      dispatcher.provide('analysis.quick.set', ({ categorical = [], continuous = [] }) => put('simple', { selectedCategoricalObsKeys: categorical, selectedContinuousObsKeys: continuous, selectedPages: [] }));
      dispatcher.provide('analysis.detailed.set', ({ variable }) => put('detailed', { config: { dataSource: { type: variable?.type ?? '', variable: variable?.key ?? '' } }, selectedPages: [] }));
      dispatcher.provide('analysis.markers.set', ({ options }) => put('genesPanel', { options }));
      const ids = { quick: 'simple', detailed: 'detailed', markers: 'genesPanel' };
      dispatcher.provide('analysis.open', ({ analysis }) => put(ids[analysis], {}, ids[analysis]));
      dispatcher.provide('analysis.pages.set', ({ analysis, pages }) => put(ids[analysis], { selectedPages: pages }));
    },
  });
  fake = page.fake;
  const { history } = page;
  await page.act('compute.leiden', {});
  const readsComputed = step => Object.hasOwn(step.reads, 'computed');

  // Set to a column of the file: nothing of the computed data is read, by the set or by what makes it compute.
  assert.equal(readsComputed(await page.step('analysis.quick.set', { categorical: ['cell_type'] })), false);
  assert.equal(readsComputed(await page.step('analysis.open', { analysis: 'quick' })), false);
  // Set to the computed clusters: the set names them in its parameters; opening it and giving it pages name them
  // in the settings they find.
  assert.equal(readsComputed(await page.step('analysis.quick.set', { categorical: ['cell_type', 'leiden'] })), true);
  assert.equal(readsComputed(await page.step('analysis.pages.set', { analysis: 'quick', pages: ['Page 1'] })), true);
  assert.equal(readsComputed(await page.step('analysis.detailed.set', { variable: { type: 'categorical_obs', key: 'leiden' } })), true);
  assert.equal(readsComputed(await page.step('analysis.open', { analysis: 'detailed' })), true);
  assert.equal(readsComputed(await page.step('analysis.open', { analysis: 'quick' })), true);
  // A gene is no stored array, and an analysis with a Run button computes nothing when it is opened.
  assert.equal(readsComputed(await page.step('analysis.detailed.set', { variable: { type: 'gene_expression', key: 'gene-a' } })), false);
  assert.equal(readsComputed(await page.step('analysis.markers.set', { options: { groupBy: 'leiden' } })), true);
  assert.equal(readsComputed(await page.step('analysis.open', { analysis: 'markers' })), false);

  // The step that last made Quick compute on the clusters is out of date once other clusters are under the key,
  // from the step that put them there.
  const opened = await page.step('analysis.pages.set', { analysis: 'quick', pages: [] });
  assert.deepEqual(history.stale().map(entry => entry.step.id), []);
  const again = await page.step('compute.leiden', { resolution: 2, key_added: 'leiden' });
  assert.deepEqual(history.stale().map(entry => [entry.step.id, entry.cause?.id ?? null, entry.inputs]), [[opened.id, again.id, ['computed']]]);
});

test('a run stays compared by the result it made: out of date once other clusters are under the key, whatever other analysis changed since and however its result is drawn', async t => {
  // The real definitions and the analyses' own word of which part a run made, over a page whose analyses are one
  // value a toy handler writes in the shape the panel holds, each result an envelope as an analysis saves it.
  const real = type => ACTION_DEFINITIONS.find(definition => definition.type === type);
  let fake = null;
  let runs = 0;
  const page = await openComputePage(t, {
    extra: ['analysis.markers.set', 'analysis.composition.set', 'analysis.run'].map(real),
    owners: { analysis: { partMade: analysisPartMade, part: analysisPart } },
    provide: dispatcher => {
      const now = () => (typeof fake.state.c === 'object' ? fake.state.c : { windows: [], docked: { openMode: null, modes: {} } });
      const put = (mode, record) => {
        fake.state.c = { windows: [], docked: { openMode: mode, modes: { ...now().docked.modes, [mode]: { ...now().docked.modes[mode], ...record } } } };
      };
      const optionsOf = mode => now().docked.modes[mode]?.settings?.options ?? {};
      // Marker genes keep how the result is drawn beside what it computed: a display option (`topN`) redraws it.
      const markers = (computed, topN) => createResultEnvelope('markers', { stats: { computed, durationMs: runs }, metadata: { display: { topN } } });
      dispatcher.provide('analysis.markers.set', ({ options }) => {
        const result = now().docked.modes.genesPanel?.result ?? null;
        const next = { ...optionsOf('genesPanel'), ...options };
        put('genesPanel', { settings: { options: next }, result: result === null ? null : markers(decodeAnalysisResult(result.payload).stats.computed, next.topN ?? 10) });
      });
      dispatcher.provide('analysis.composition.set', ({ options }) => put('composition', { settings: { options: { ...optionsOf('composition'), ...options } }, result: null }));
      dispatcher.provide('analysis.run', ({ analysis }) => {
        runs += 1;
        if (analysis === 'markers') put('genesPanel', { result: markers(`run ${runs}`, optionsOf('genesPanel').topN ?? 10) });
        else put('composition', { result: createResultEnvelope('composition', { composition: { computed: `run ${runs}` }, data: {} }) });
      });
    },
  });
  fake = page.fake;
  const { history } = page;
  const stale = () => history.stale().map(entry => [entry.step.id, entry.cause?.id ?? null, entry.inputs]);
  await page.act('compute.leiden', {});
  await page.step('analysis.markers.set', { options: { groupBy: 'leiden' } });
  const run = await page.step('analysis.run', { analysis: 'markers' });

  // Since the run: its result drawn another way, another analysis set and run. Its result is still the one shown.
  await page.step('analysis.markers.set', { options: { topN: 7 } });
  await page.step('analysis.composition.set', { options: { cellTypes: 'cell_type' } });
  const other = await page.step('analysis.run', { analysis: 'composition' });
  assert.deepEqual(stale(), []);
  // Other clusters under the key: the run is out of date from that step; the other analysis's run, on a column
  // of the file, is not.
  const again = await page.step('compute.leiden', { resolution: 2, key_added: 'leiden' });
  assert.deepEqual(stale(), [[run.id, again.id, ['computed']]]);
  assert.ok(!stale().some(([id]) => id === other.id));
  // Run again on the clusters there now: the earlier run's result is shown no more, and the new one is up to date.
  const rerun = await page.step('analysis.run', { analysis: 'markers' });
  assert.deepEqual(stale(), []);
  // And that one is out of date once the clusters are removed, whatever was set meanwhile.
  await page.step('analysis.composition.set', { options: { order: 'abundance' } });
  const removed = await page.step('compute.remove', { result: 'obs/leiden' });
  assert.deepEqual(stale(), [[rerun.id, removed.id, ['computed']]]);
});

test('an analysis set and run on computed clusters reads them: its run is out of date once other clusters are under the key, or none, and not when another result lands', async t => {
  // The real definitions of the two actions, over a page whose analyses are one value a toy handler writes.
  const real = type => ACTION_DEFINITIONS.find(definition => definition.type === type);
  let fake = null;
  const page = await openComputePage(t, {
    extra: [real('analysis.markers.set'), real('analysis.run')],
    provide: dispatcher => {
      const settingsOf = () => fake.state.c?.docked?.modes?.genesPanel?.settings?.options ?? {};
      const analyses = (options, result) => ({ windows: [], docked: { openMode: 'genesPanel', modes: { genesPanel: { settings: { options }, result } } } });
      dispatcher.provide('analysis.markers.set', ({ options }) => { fake.state.c = analyses({ ...settingsOf(), ...options }, null); });
      dispatcher.provide('analysis.run', () => { fake.state.c = analyses(settingsOf(), { ran: (fake.state.c?.docked?.modes?.genesPanel?.result?.ran ?? 0) + 1 }); });
    },
  });
  fake = page.fake;
  const { history } = page;
  const stale = () => history.stale().map(entry => [entry.step.id, entry.cause?.id ?? null, entry.inputs]);
  await page.act('compute.leiden', {});

  // On a column of the file: nothing of the computed data is read.
  await page.step('analysis.markers.set', { options: { groupBy: 'cell_type' } });
  const onStored = await page.step('analysis.run', { analysis: 'markers' });
  assert.equal(Object.hasOwn(onStored.reads, 'computed'), false);
  // On the computed clusters: the set names them in its parameters, the run in the settings it finds.
  const set = await page.step('analysis.markers.set', { options: { groupBy: 'leiden' } });
  const run = await page.step('analysis.run', { analysis: 'markers' });
  assert.ok(Object.hasOwn(set.reads, 'computed') && Object.hasOwn(run.reads, 'computed'));
  assert.equal(run.reads.computed, history.shownHashes().computed);
  assert.deepEqual(stale(), []);
  // Another result lands: the run is as up to date as it was.
  await page.act('compute.umap', { maxiter: 10 });
  assert.deepEqual(stale(), []);
  // Other clusters under the key: the run is out of date from that step.
  const again = await page.step('compute.leiden', { resolution: 2, key_added: 'leiden' });
  assert.deepEqual(stale(), [[run.id, again.id, ['computed']]]);
  await history.undo();
  assert.deepEqual(stale(), []);
  // The clusters removed: out of date from the removal.
  const removed = await page.step('compute.remove', { result: 'obs/leiden' });
  assert.deepEqual(stale(), [[run.id, removed.id, ['computed']]]);
});

/**
 * A page of counts (`compute-counts.mjs`) whose history holds the data mapping (its own domain, over the page's
 * state), one view in focus with its filters and highlight pages (toy values), and the real definitions of Marker
 * genes' set and run and of a highlight of categories, each with a handler that writes its result as the page holds it.
 * The run is the product's (`analysis/actions.js`): what it says it followed of the mapping is the analyses' own word,
 * over a panel whose run writes its result as the page holds it. The expression values are a toy value with the real
 * owner's parts. With `fields`, the fields and labels, the filters and the cells hidden by hand are the state's own
 * domains, changed by the real actions on fields, categories and filters (`FIELD_ACTIONS`), and `cell_type` is read.
 */
async function openMarkersOnCounts(t, { fields = false } = {}) {
  const real = type => ACTION_DEFINITIONS.find(definition => definition.type === type);
  let fake = null;
  let counts = null;
  // One view, in focus.
  const toys = {
    views: { focus: 0, views: [{}] }, highlights: { active: null, pages: [] },
    expression: { normalize: false, log1p: false, target: { rule: 'fixed', sum: 10000, cells: null } },
  };
  const held = domain => ({ capture: () => structuredClone(toys[domain]), restore: value => { toys[domain] = structuredClone(value); } });
  // The page's state, which the history's owners are made over before the page has opened it.
  const late = new Proxy({}, {
    get: (_, key) => { const value = counts.state[key]; return typeof value === 'function' ? value.bind(counts.state) : value; },
    set: (_, key, value) => { counts.state[key] = value; return true; },
  });
  // The parts a domain's owner compares by, over a toy value of its shape.
  const partsOf = owner => ({ partRead: owner.partRead, part: owner.part });
  const stateOwners = fields ? {
    'field-overlays': createFieldOverlaysDomain({ state: late, viewer, refreshUi() {} }),
    filters: createFiltersDomain({ state: late, viewer, refreshUi() {} }),
    visibility: createVisibilityDomain({ state: late, viewer, refreshUi() {} }),
  } : {};
  // Its filters are the state's own, as the `filters` domain captures the view in focus (`captureViewFilters`): the
  // outlier filter of `cell_type`, set on its field as the legend sets it, and a gene's range filter.
  const cellType = () => counts.state.obsData.fields.find(field => field.key === 'cell_type');
  const setFilters = entries => {
    const outliers = entries.find(entry => entry.field.key === 'cell_type');
    // A threshold is set on quantiles the field holds, as the legend sets one: a field list that changes resumes no job for it.
    Object.assign(cellType(), {
      _outlierThreshold: outliers?.outlier ?? 1, _outlierFilterEnabled: outliers?.outlierOff !== true,
      outlierQuantiles: cellType().outlierQuantiles ?? new Float32Array(counts.n),
    });
    const range = entries.find(entry => entry.field.source === 'var')?.range;
    counts.state.varData = { fields: range === undefined ? [] : [{ key: TOY_GENE, kind: 'continuous', _continuousFilter: range, _continuousStats: { min: 0, max: 4 }, _filterEnabled: true }] };
    // What they hide: every fourth cell by the outliers, every fifth by the gene's range.
    const byOutliers = outliers !== undefined && outliers.outlierOff !== true;
    counts.state.categoryTransparency = Uint8Array.from({ length: counts.n }, (_, cell) => ((byOutliers && cell % 4 === 0) || (range !== undefined && cell % 5 === 0) ? 0 : 1));
  };
  const filters = { capture: () => ({ views: [captureViewFilters(counts.state)] }), restore: value => setFilters(value.views[0]) };
  const page = await openCountsPage(t, {
    extra: [
      real('analysis.markers.set'), real('analysis.run'), real('analysis.open'), real('highlight.category'), TOY_MAPPED_GENES, TOY_MAPPED_LATENT, TOY_VIEW_FILTERS,
      TOY_EXPRESSION, TOY_PAGE, ...(fields ? FIELD_ACTIONS.map(real) : []),
    ],
    owners: {
      mapping: { ...createMappingDomain({ state: { getDataMapping: () => counts.state.getDataMapping() }, refreshUi: () => {} }), restore: async value => counts.state.applyDataMapping(value, { origin: 'session' }) },
      filters, views: held('views'),
      highlights: { ...held('highlights'), ...partsOf(createHighlightsDomain({ state: late, refreshUi() {} })) },
      expression: { ...held('expression'), ...partsOf(createExpressionDomain({ state: late, refreshUi() {} })) },
      ...stateOwners,
    },
    provide: (dispatcher, computedPage) => {
      // A page of the cells the view shows of each category asked for, as their names alone.
      dispatcher.provide('highlight.category', ({ categories }) => {
        const n = toys.highlights.pages.length + 1;
        toys.highlights = { ...toys.highlights, pages: [...toys.highlights.pages, { id: `page_${n}`, name: `Page ${n}`, color: '#e41a1c', groups: [{ id: `highlight_${n}`, type: 'category', label: categories.join(', '), enabled: true, cells: Uint32Array.of(n) }] }] };
      });
      dispatcher.provide(TOY_EXPRESSION.type, switches => { toys.expression = { ...toys.expression, ...switches }; });
      dispatcher.provide(TOY_PAGE.type, ({ page: at, name, color, cells }) => {
        toys.highlights = { ...toys.highlights, pages: toys.highlights.pages.map((page, index) => (index !== at ? page : {
          ...page, ...(name === undefined ? {} : { name }), ...(color === undefined ? {} : { color }),
          groups: cells === undefined ? page.groups : page.groups.map(group => ({ ...group, cells: Uint32Array.from(cells) })),
        })) };
      });
      if (fields) {
        counts = computedPage;
        // A column is loaded as the page's loader loads it (`data-loaders.js` `loadObsFieldData`).
        computedPage.state.setFieldLoader(async descriptor => {
          const read = await computedPage.adapter.getObsFieldData(descriptor.key);
          const { TypedArrayClass } = categoricalStorageForDtype(read.dtype, descriptor.key);
          return { codes: new TypedArrayClass(read.data), categories: read.categories, palette: read.palette ?? null };
        });
        const wanted = new Set(FIELD_ACTIONS);
        installFieldActions({
          state: computedPage.state,
          actions: { provide: (type, handler) => (wanted.has(type) ? dispatcher.provide(type, handler) : () => {}), provideEstimate: () => () => {} },
        });
      }
      dispatcher.provide(TOY_VIEW_FILTERS.type, ({ outlier, off = false, gene = null }) => {
        setFilters([
          { field: { source: 'obs', key: 'cell_type' }, outlier, ...(off ? { outlierOff: true } : {}) },
          ...(gene === null ? [] : [{ field: { source: 'var', key: TOY_GENE }, range: gene }]),
        ]);
      });
      counts = computedPage;
      const settingsOf = () => fake.state.c?.docked?.modes?.genesPanel?.settings?.options ?? {};
      const analyses = (options, result) => ({ windows: [], docked: { openMode: 'genesPanel', modes: { genesPanel: { settings: { options }, result } } } });
      dispatcher.provide('analysis.markers.set', ({ options }) => { fake.state.c = analyses({ ...settingsOf(), ...options }, null); });
      // Opened: the panel shows it (once more), and computes nothing.
      dispatcher.provide('analysis.open', () => { fake.state.c = { ...fake.state.c, opened: (fake.state.c?.opened ?? 0) + 1 }; });
      const panel = {
        isShown: () => true,
        getOptions: () => structuredClone(settingsOf()),
        runNow: async () => { fake.state.c = analyses(settingsOf(), { ran: (fake.state.c?.docked?.modes?.genesPanel?.result?.ran ?? 0) + 1 }); return true; },
        describeResult: () => ({ columns: [], rows: [], total: 1 }),
      };
      let productRun = null;
      installAnalysisActions({
        actions: { provide: (type, run) => { if (type === 'analysis.run') productRun = run; }, provideEstimate() {} },
        comparisonModule: {
          dataLayer: { state: computedPage.state },
          getAnalysisWindowManager: () => ({ listWindows: () => [] }),
          getPanelUI: () => panel,
          getOpenMode: () => 'genesPanel',
          setChangeRecorder() {},
          setRunRequester() {},
          setComputedResults() {},
          setOpenDatasetDescriber() {},
        },
        dockable: { place() {} },
        section: null,
        describeOpenDataset: () => null,
      });
      dispatcher.provide('analysis.run', (params, context) => productRun(params, context));
      dispatcher.provide(TOY_MAPPED_GENES.type, ({ key }) => counts.state.applyDataMapping({ ...counts.state.getDataMapping(), highlyVariable: key }));
      dispatcher.provide(TOY_MAPPED_LATENT.type, ({ key }) => counts.state.applyDataMapping({ ...counts.state.getDataMapping(), latent: key }, { origin: 'user' }));
    },
  });
  fake = page.fake;
  if (fields) await page.state.ensureFieldLoaded(page.state.obsData.fields.findIndex(field => field.key === 'cell_type'), { silent: true });
  return page;
}

/**
 * The steps a session file of the page's history says are stale at its head
 * (`manifest.stale`), as Share › Steps only writes it (the page's Save,
 * `writeSharedHistory`, over `history.readWhole()` and `history.staleAt`): `[step, cause, inputs]`
 * each.
 */
async function savedStale(page) {
  const whole = await page.history.readWhole();
  try {
    const { blob } = await writeSharedHistory({
      snapshot: whole.snapshot, shown: page.history.shownHashes(), valueOf: whole.valueOf, staleAt: page.history.staleAt,
      choice: { ...SAVE_DEFAULTS, content: 'steps' }, catalog: page.dispatcher.catalog, version: '0.0.0',
      header: {
        createdAt: '2026-11-21T00:00:00.000Z', source: null, requires: { obs: [], var: [] },
        datasetFingerprint: {
          datasetId: 'counts', name: null, cellCount: page.n, varCount: page.state.varData.fields.length,
          cellOrder: { embedding: null, dimension: null, digest: '0123456789abcdef' }, dataMapping: validateDataMapping(page.state.getDataMapping()),
        },
      },
      newTrackerId: () => 't-00000000-0000-4000-8000-0000000000aa', now: 0,
    });
    return staleOf(await readHistoryFileManifest(blob)).map(entry => [entry.step, entry.cause, entry.inputs.map(input => input.input)]);
  } finally {
    whole.release();
  }
}

/** The real actions on fields, categories and filters the page with `fields` takes (`state/actions/field-actions.js`). */
const FIELD_ACTIONS = Object.freeze([
  'field.rename', 'field.delete', 'field.push', 'category.rename', 'category.merge', 'category.delete', 'filter.category.visibility',
]);

/** A toy action that turns the expression values' switches (`expression.transform.set`'s, without its reads). */
const TOY_EXPRESSION = defineAction({
  type: 'toy.expression', title: 'Expression', summary: 'The expression values.', group: 'T',
  params: { type: 'object', additionalProperties: false, properties: { normalize: { type: 'boolean' }, log1p: { type: 'boolean' } } },
  touches: ['expression'], reads: [], effect: 'state', describe: () => 'expression', code: () => 'expression()',
});

/** A toy action that renames, recolors or moves the cells of a highlight page (by its place). */
const TOY_PAGE = defineAction({
  type: 'toy.page', title: 'Page', summary: 'A highlight page changed.', group: 'T',
  params: {
    type: 'object', additionalProperties: false, required: ['page'],
    properties: { page: { type: 'integer' }, name: { type: 'string' }, color: { type: 'string' }, cells: { type: 'array', items: { type: 'integer' } } },
  },
  touches: ['highlights'], reads: [], effect: 'state', describe: () => 'page', code: () => 'page()',
});

/** The gene a toy range filter of the view is on. */
const TOY_GENE = 'g0';

/**
 * A toy action that sets the outlier filter of `cell_type` in the view in focus (its threshold, and whether it is
 * switched off), and with `gene` a range filter of `TOY_GENE`, as the legend and a gene's range set them.
 */
const TOY_VIEW_FILTERS = defineAction({
  type: 'toy.outliers', title: 'Outliers', summary: 'The outlier filter of the view.', group: 'T',
  params: {
    type: 'object', additionalProperties: false, required: ['outlier'],
    properties: {
      outlier: { type: 'number' }, off: { type: 'boolean' },
      gene: { type: 'object', additionalProperties: false, required: ['min', 'max'], properties: { min: { type: 'number' }, max: { type: 'number' } } },
    },
  },
  touches: ['filters'], reads: [], effect: 'state', describe: () => 'filters', code: () => 'filters()',
});

/** A toy action that maps the highly variable genes to a column (`mapping.set`'s, without the page's loaders). */
const TOY_MAPPED_GENES = defineAction({
  type: 'toy.genes', title: 'Genes', summary: 'The highly variable genes mapped.', group: 'T',
  params: { type: 'object', additionalProperties: false, required: ['key'], properties: { key: { type: 'string' } } },
  touches: ['mapping'], reads: [], effect: 'state', describe: params => `genes ${params.key}`, code: () => 'genes()',
});

/** A toy action that maps the latent space to an embedding (`mapping.set`'s, without the page's loaders). */
const TOY_MAPPED_LATENT = defineAction({
  type: 'toy.latent', title: 'Latent', summary: 'The latent space mapped.', group: 'T',
  params: { type: 'object', additionalProperties: false, required: ['key'], properties: { key: { type: 'string' } } },
  touches: ['mapping'], reads: [], effect: 'state', describe: params => `latent ${params.key}`, code: () => 'latent()',
});

test('a run kept to the highly variable genes reads the computed column the data mapping marks them with: out of date once another selection is under its key, up to date when that is undone, and never on the file\'s column', async t => {
  const page = await openMarkersOnCounts(t);
  const { history } = page;
  const stale = () => history.stale().map(entry => [entry.step.id, entry.cause?.id ?? null, entry.inputs]);
  const mapGenes = key => page.step(TOY_MAPPED_GENES.type, { key });
  const selection = { flavor: 'deviance', n_top_genes: 3, min_cells: 0 };
  const made = await page.act('compute.highly-variable-genes', selection);
  assert.ok(made.arrays.some(array => `${array.slot}/${array.key}` === 'var/highly_variable_2'), 'the file stores highly_variable: the selection is numbered');

  // On the computed selection: the run names the column in the mapping it reads, and the step records it.
  await mapGenes('highly_variable_2');
  await page.step('analysis.markers.set', { options: { groupBy: 'cell_type', onlyGenes: 'hvg' } });
  const run = await page.step('analysis.run', { analysis: 'markers' });
  assert.ok(Object.hasOwn(run.reads, 'computed'), 'the run read the computed selection');
  assert.deepEqual(stale(), []);
  // Another result lands: up to date.
  await page.act('compute.qc-metrics', {});
  assert.deepEqual(stale(), []);
  // Another selection under the key: out of date from the step that computed it; up to date again once it is undone.
  const again = await page.step('compute.highly-variable-genes', { ...selection, n_top_genes: 2 });
  assert.ok(again.outcome.arrays.some(array => `${array.slot}/${array.key}` === 'var/highly_variable_2'), 'it is under the key');
  assert.deepEqual(stale(), [[run.id, again.id, ['computed']]]);
  await history.undo();
  assert.deepEqual(stale(), []);
  // The selection removed: out of date from the removal, which also takes the mapping off the column.
  const removed = await page.step('compute.remove', { result: 'var/highly_variable_2' });
  assert.deepEqual(stale(), [[run.id, removed.id, ['mapping', 'computed']]]);
  await history.undo();

  // On the file's own column: nothing of the computed data is read, and another selection makes nothing out of date.
  await mapGenes('highly_variable');
  const onStored = await page.step('analysis.run', { analysis: 'markers' });
  assert.equal(Object.hasOwn(onStored.reads, 'computed'), false);
  await page.step('compute.highly-variable-genes', { ...selection, n_top_genes: 4 });
  assert.ok(!stale().some(([id]) => id === onStored.id));
});

test('a run on the visible cells and a highlight of them read the latent space the data mapping names while an outlier filter of the view hides cells by it: out of date once another is computed under its key or mapped, and never without that filter or on every cell', async t => {
  const page = await openMarkersOnCounts(t);
  const { history } = page;
  const stale = () => history.stale().map(entry => [entry.step.id, entry.cause?.id ?? null, entry.inputs]);
  const latent = { n_comps: 3 };
  await page.act('compute.pca', latent);
  assert.equal(page.state.getDataMapping().latent, 'X_pca', 'PCA is the mapped latent space');
  const outliers = { outlier: 0.9 };
  const readsComputed = step => Object.hasOwn(step.reads, 'computed');

  // The visible cells, no filter by the latent space: nothing of the computed data is read.
  await page.step('analysis.markers.set', { options: { groupBy: 'cell_type', cells: 'visible' } });
  const unfiltered = await page.step('analysis.run', { analysis: 'markers' });
  assert.equal(readsComputed(unfiltered), false);
  // An outlier filter of the view hides cells by their place in it: the run reads it.
  await page.step(TOY_VIEW_FILTERS.type, outliers);
  // A highlight of the cells shown and a run on them (the run last: it reads the pages).
  const highlighted = await page.step('highlight.category', { field: { source: 'obs', key: 'cell_type' }, categories: ['alpha'] });
  assert.ok(readsComputed(highlighted), 'the highlight of the cells shown read the computed latent space');
  const run = await page.step('analysis.run', { analysis: 'markers' });
  assert.ok(readsComputed(run), 'the run read it too');
  const ofThem = () => stale().filter(([id]) => [highlighted.id, run.id].includes(id));
  // Another result lands: up to date.
  await page.act('compute.highly-variable-genes', { flavor: 'deviance', n_top_genes: 3, min_cells: 0 });
  assert.deepEqual(ofThem(), []);
  // Another latent space under the key: out of date from the step that computed it; up to date once it is undone.
  const again = await page.step('compute.pca', { ...latent, n_comps: 2 });
  assert.ok(again.outcome.arrays.some(array => `${array.slot}/${array.key}` === 'obsm/X_pca'), 'it is under the key');
  assert.deepEqual(ofThem(), [highlighted, run].map(step => [step.id, again.id, ['computed']]));
  await history.undo();
  assert.deepEqual(ofThem(), []);

  // Another latent space mapped: the run follows the mapping's latent space while the outlier filter measures cells
  // in it, so it is out of date from the step that mapped it; up to date once that is undone.
  const followed = step => (step.outcome.followed ?? '').split(' ');
  assert.ok(followed(run).includes('latent'), run.outcome.followed);
  await page.act('compute.pca', { ...latent, key_added: 'X_other' });
  const remapped = await page.step(TOY_MAPPED_LATENT.type, { key: 'X_other' });
  assert.deepEqual(stale().filter(([id]) => id === run.id), [[run.id, remapped.id, ['mapping']]]);
  await history.undo();
  assert.deepEqual(stale().filter(([id]) => id === run.id), []);

  // The outlier filter switched off, and every cell: neither reads the latent space, and a run made so does not
  // follow the mapping's: another latent space mapped since leaves it up to date.
  await page.step(TOY_VIEW_FILTERS.type, { ...outliers, off: true });
  const unmeasured = await page.step('analysis.run', { analysis: 'markers' });
  assert.equal(readsComputed(unmeasured), false);
  assert.ok(!followed(unmeasured).includes('latent'), unmeasured.outcome.followed);
  await page.step(TOY_MAPPED_LATENT.type, { key: 'X_other' });
  assert.deepEqual(stale().filter(([id]) => id === unmeasured.id), []);
  await history.undo();
  await page.step(TOY_VIEW_FILTERS.type, outliers);
  await page.step('analysis.markers.set', { options: { cells: 'all' } });
  assert.equal(readsComputed(await page.step('analysis.run', { analysis: 'markers' })), false);
});

test('a computation on the visible cells reads what they are read through: the latent space an outlier filter of the view hides cells by, out of date once another is computed under its key, and a gene\'s values by the mapping\'s roles; on every cell, neither', async t => {
  const page = await openMarkersOnCounts(t);
  const { history } = page;
  const staleOf = step => history.stale().filter(entry => entry.step.id === step.id).map(entry => [entry.cause?.id ?? null, entry.inputs]);
  const roles = step => (step.outcome.followed ?? '').split(' ');
  const readsComputed = step => Object.hasOwn(step.reads, 'computed');
  const geneRoles = ['modality', 'geneNames', 'expression', 'log1p'];
  const latent = { n_comps: 3 };
  await page.act('compute.pca', latent);
  assert.equal(page.state.getDataMapping().latent, 'X_pca', 'PCA is the mapped latent space');
  const qc = { qc_vars: [] };

  // Every cell: what the view shows is not read.
  const all = await page.step('compute.qc-metrics', qc);
  assert.equal(readsComputed(all), false);
  assert.ok(!roles(all).includes('latent'));
  assert.ok(!Object.hasOwn(all.reads, 'filters'));

  // An outlier filter of the view hides cells by their place in the latent space, and a gene's range filter by its
  // values: a run on the visible cells reads what every action that takes them reads, the computed latent space, and
  // follows the mapping's latent space and the roles a gene's values are read through.
  const gene = { min: 1, max: 3 };
  await page.step(TOY_VIEW_FILTERS.type, { outlier: 0.9, gene });
  const visible = await page.step('compute.qc-metrics', { ...qc, cells: 'visible' });
  assert.ok(['filters', 'visibility', 'views', 'expression', 'field-overlays', 'computed'].every(domain => Object.hasOwn(visible.reads, domain)), Object.keys(visible.reads).join(' '));
  assert.deepEqual(['latent', ...geneRoles].filter(role => !roles(visible).includes(role)), []);
  // Another result lands: up to date.
  await page.act('compute.highly-variable-genes', { flavor: 'deviance', n_top_genes: 3, min_cells: 0 });
  assert.deepEqual(staleOf(visible), []);
  // Another latent space under the key: out of date from the step that computed it; up to date once it is undone.
  const again = await page.step('compute.pca', { ...latent, n_comps: 2 });
  assert.ok(again.outcome.arrays.some(array => `${array.slot}/${array.key}` === 'obsm/X_pca'), 'it is under the key');
  assert.deepEqual(staleOf(visible), [[again.id, ['computed']]]);
  await history.undo();
  assert.deepEqual(staleOf(visible), []);
  // The gene's range keeps the cells by the values the gene is shown in: a switch of the expression values turned
  // moves them, so the run is out of date; up to date once it is undone.
  const log1p = await page.step(TOY_EXPRESSION.type, { log1p: true });
  assert.deepEqual(staleOf(visible), [[log1p.id, ['expression']]]);
  await history.undo();
  assert.deepEqual(staleOf(visible), []);

  // The outlier filter switched off: the visible cells follow a gene's values alone, and another latent space under
  // the key leaves the run up to date (it reads the computed data only for the result its keys replaced).
  await page.step(TOY_VIEW_FILTERS.type, { outlier: 0.9, off: true, gene });
  const off = await page.step('compute.qc-metrics', { ...qc, cells: 'visible' });
  assert.ok(!roles(off).includes('latent'));
  assert.deepEqual(geneRoles.filter(role => !roles(off).includes(role)), []);
  await page.step('compute.pca', { ...latent, n_comps: 2 });
  assert.deepEqual(staleOf(off), []);

  // The outlier filter alone: no gene's values decide the cells shown (and QC metrics normalise nothing), so the run
  // does not read the expression values, and a switch turned leaves it up to date.
  await page.step(TOY_VIEW_FILTERS.type, { outlier: 0.9 });
  const byOutliers = await page.step('compute.qc-metrics', { ...qc, cells: 'visible' });
  assert.equal(Object.hasOwn(byOutliers.reads, 'expression'), false);
  await page.step(TOY_EXPRESSION.type, { normalize: true });
  assert.deepEqual(staleOf(byOutliers), []);
});

test('a computation, a highlight and an analysis of the visible cells stay up to date through renames of fields and categories, shown or hidden, and through a field no filter names; each is out of date once the cells a filter hides by a field move: its values, a category merged or deleted in it, the field deleted', async t => {
  const page = await openMarkersOnCounts(t, { fields: true });
  const { history, n } = page;
  // A user field of three groups, its first hidden, and a category of the file's cell_type hidden.
  const groups = (codes, key = 'groups', categories = ['x', 'y', 'z']) => page.step('field.push', { key, kind: 'categorical', categories, n_obs: n, cells: null, values: codes });
  await groups(Array.from({ length: n }, (_, cell) => cell % 3));
  await page.step('filter.category.visibility', { field: { source: 'obs', key: 'groups' }, categories: ['x'], visible: false });
  await page.step('filter.category.visibility', { field: { source: 'obs', key: 'cell_type' }, categories: ['beta'], visible: false });
  // The cells the view shows, as the state computes them from the filters and the fields.
  const shown = () => {
    page.state.computeGlobalVisibility();
    return page.state.categoryTransparency.join('');
  };
  const shownBefore = shown();
  assert.ok(shownBefore.includes('0') && shownBefore.includes('1'));
  const computed = await page.step('compute.qc-metrics', { qc_vars: [], cells: 'visible' });
  assert.ok(Object.hasOwn(computed.reads, 'field-overlays'), 'a computation on the visible cells reads the fields a filter hides cells by');
  const highlighted = await page.step('highlight.category', { field: { source: 'obs', key: 'cell_type' }, categories: ['alpha'] });
  await page.step('analysis.markers.set', { options: { groupBy: 'cell_type', cells: 'visible' } });
  const analysed = await page.step('analysis.run', { analysis: 'markers' });
  const steps = [computed, highlighted, analysed];
  const ofThem = () => history.stale().filter(entry => steps.some(step => step.id === entry.step.id)).map(entry => [entry.step.id, entry.cause?.id ?? null, entry.inputs]);
  assert.deepEqual(ofThem(), []);

  // Renames are names: a field's, and a category's shown and hidden, of each field a filter hides cells by.
  await page.step('field.rename', { field: { source: 'obs', key: 'groups' }, name: 'clusters' });
  await page.step('category.rename', { field: { source: 'obs', key: 'clusters' }, category: 'y', name: 'Y' });
  await page.step('category.rename', { field: { source: 'obs', key: 'clusters' }, category: 'x', name: 'X' });
  await page.step('field.rename', { field: { source: 'obs', key: 'cell_type' }, name: 'kind' });
  await page.step('category.rename', { field: { source: 'obs', key: 'kind' }, category: 'alpha', name: 'A' });
  await page.step('category.rename', { field: { source: 'obs', key: 'kind' }, category: 'beta', name: 'B' });
  assert.equal(shown(), shownBefore);
  assert.deepEqual(ofThem(), [], 'renamed');
  // The session file says so too: a reader that cannot compare by part (Python, R) is told what the history says.
  const savedOfThem = async () => (await savedStale(page)).filter(([id]) => steps.some(step => step.id === id));
  assert.deepEqual(await savedOfThem(), [], 'renamed, as the saved session says');
  // A field no filter of the view names: a column added, and its values changed.
  await groups(Array.from({ length: n }, () => 0), 'other');
  await groups(Array.from({ length: n }, () => 1), 'other');
  assert.deepEqual(ofThem(), [], 'another field');
  // The expression values switched: no gene's values decide the cells the computation and the highlight took, so both
  // stay up to date; the analysis computed on the genes' values shown in them, so it is out of date until it is undone.
  const switched = await page.step(TOY_EXPRESSION.type, { log1p: true });
  assert.deepEqual(ofThem(), [[analysed.id, switched.id, ['expression']]]);
  await history.undo();
  assert.deepEqual(ofThem(), []);

  // What a filter hides cells by moves: each is out of date from the step that moved it, up to date when it is undone.
  const outOfDate = async (act, why, inputs = ['field-overlays'], saved = false) => {
    const step = await act();
    assert.notEqual(shown(), shownBefore, `${why}: the cells shown move`);
    assert.deepEqual(ofThem(), steps.map(each => [each.id, step.id, inputs]), why);
    if (saved) assert.deepEqual(await savedOfThem(), steps.map(each => [each.id, step.id, inputs]), `${why}, as the saved session says`);
    await history.undo();
    assert.deepEqual(ofThem(), [], `${why}, undone`);
  };
  await outOfDate(() => groups(Array.from({ length: n }, (_, cell) => (cell + 1) % 3), 'clusters', ['X', 'Y', 'z']), 'its values', ['field-overlays'], true);
  await outOfDate(() => page.step('category.merge', { field: { source: 'obs', key: 'clusters' }, category: 'X', into: 'z' }), 'a category merged in it', ['field-overlays', 'filters']);
  await outOfDate(() => page.step('category.delete', { field: { source: 'obs', key: 'clusters' }, category: 'X' }), 'a category deleted in it', ['field-overlays', 'filters']);
  // A field of the file a filter hides cells by, deleted: the filters are as they were, and its filter hides no cell.
  const filtersBefore = history.shownHashes().filters;
  await outOfDate(async () => {
    const deleted = await page.step('field.delete', { field: { source: 'obs', key: 'kind' } });
    assert.equal(history.shownHashes().filters, filtersBefore);
    return deleted;
  }, 'the field deleted');
});

test('a delete applies again only the steps whose part of what they read it changed: a run on every cell is kept through a filter taken out, a highlight of the visible cells is made again, also when the values of a field its filter hides cells by go back', async t => {
  // A column pushed twice, its "x" cells hidden, a run of Marker genes on every cell, a highlight of what the view shows.
  const scene = async () => {
    const page = await openMarkersOnCounts(t, { fields: true });
    const groups = codes => page.step('field.push', { key: 'groups', kind: 'categorical', categories: ['x', 'y', 'z'], n_obs: page.n, cells: null, values: codes });
    await groups(Array.from({ length: page.n }, (_, cell) => cell % 3));
    const pushedAgain = await groups(Array.from({ length: page.n }, (_, cell) => (cell + 1) % 3));
    const hid = await page.step('filter.category.visibility', { field: { source: 'obs', key: 'groups' }, categories: ['x'], visible: false });
    await page.step('analysis.markers.set', { options: { groupBy: 'cell_type', cells: 'all' } });
    const run = await page.step('analysis.run', { analysis: 'markers' });
    assert.equal(Object.hasOwn(run.reads, 'filters'), false, 'a run on every cell took no filter');
    const highlighted = await page.step('highlight.category', { field: { source: 'obs', key: 'cell_type' }, categories: ['alpha'] });
    return { history: page.history, pushedAgain, hid, run, highlighted };
  };
  // The filter taken out: the highlight of what the view shows is made again; the run on every cell is kept as it is.
  const one = await scene();
  const ranOn = one.history.shownHashes().analysis;
  assert.deepEqual((await one.history.deleteStep(one.hid.id)).reapplied, [one.highlighted.id]);
  assert.equal(one.history.shownHashes().analysis, ranOn, 'the run computed on every cell is the same result');
  // The column's second values taken out: the cells its filter hides move, so the highlight is made again (the
  // field compared by what decides its cells, under its own id in each state), as the filter is, whose names
  // resolve in the fields; the run on every cell is kept.
  const two = await scene();
  assert.deepEqual((await two.history.deleteStep(two.pushedAgain.id)).reapplied, [two.hid.id, two.highlighted.id]);
});

test('an analysis records what the view in focus shows only when its settings take the visible cells: one on every cell stays up to date through a filter, one on the visible cells does not', async t => {
  const page = await openMarkersOnCounts(t, { fields: true });
  const { history } = page;
  const shownReads = step => ['filters', 'visibility', 'views'].filter(domain => Object.hasOwn(step.reads, domain));
  const staleOf = step => history.stale().filter(entry => entry.step.id === step.id).map(entry => [entry.cause?.id ?? null, entry.inputs]);
  const hide = () => page.step('filter.category.visibility', { field: { source: 'obs', key: 'cell_type' }, categories: ['alpha'], visible: false });
  const opened = await page.step('analysis.open', { analysis: 'markers' });
  assert.deepEqual(shownReads(opened), [], 'opening an analysis computes on no visible cells');
  await page.step('analysis.markers.set', { options: { groupBy: 'cell_type', cells: 'all' } });
  const everyCell = await page.step('analysis.run', { analysis: 'markers' });
  assert.deepEqual(shownReads(everyCell), []);
  await hide();
  assert.deepEqual(staleOf(everyCell), [], 'a filter decides none of the cells of a run on every cell');
  await history.undo();
  await page.step('analysis.markers.set', { options: { cells: 'visible' } });
  const visible = await page.step('analysis.run', { analysis: 'markers' });
  assert.deepEqual(shownReads(visible), ['filters', 'visibility', 'views']);
  const hid = await hide();
  assert.deepEqual(staleOf(visible), [[hid.id, ['filters']]]);
});

test('opening a row of Compute takes no input, so nothing changed later puts it out of date; opening an analysis takes its opening settings', async t => {
  const page = await openMarkersOnCounts(t);
  const { history } = page;
  const staleOf = step => history.stale().filter(entry => entry.step.id === step.id).map(entry => [entry.cause?.id ?? null, entry.inputs]);
  // Every row of Compute the panel draws (a family's form, the list of what was computed), whatever families there are.
  const computeRows = rowsOf(ACCORDION_SECTIONS).filter(row => row.kind !== 'analysis');
  assert.ok(computeRows.some(row => row.kind === 'family') && computeRows.some(row => row.kind === 'computed'));
  const declared = ACTION_DEFINITIONS.find(definition => definition.type === 'analysis.open').reads;
  const opened = [];
  for (const row of computeRows) {
    const step = await page.step('analysis.open', { analysis: row.name });
    assert.deepEqual(declared.filter(input => Object.hasOwn(step.reads, input)), [], `opening ${row.name} records no input`);
    opened.push(step);
  }
  const analysis = await page.step('analysis.open', { analysis: 'markers' });
  // The data mapping and the expression values change, then the pages: the analysis opened follows each.
  const mapped = await page.step(TOY_MAPPED_LATENT.type, { key: 'X_umap_2d' });
  await page.step(TOY_EXPRESSION.type, { log1p: true });
  await page.step('highlight.category', { field: { source: 'obs', key: 'cell_type' }, categories: ['alpha'] });
  for (const step of opened) assert.deepEqual(staleOf(step), [], `${step.label} stays up to date`);
  assert.deepEqual(staleOf(analysis), [[mapped.id, ['mapping', 'expression', 'highlights']]]);
});

test('a filter is compared by the categories it hides, not their labels: one that hides another category under the label it hid is out of date', async t => {
  const page = await openMarkersOnCounts(t, { fields: true });
  const { history } = page;
  const field = { source: 'obs', key: 'cell_type' };
  await page.step('filter.category.visibility', { field, categories: ['gamma'], visible: false });
  const computed = await page.step('compute.qc-metrics', { qc_vars: [], cells: 'visible' });
  const filtersRead = computed.reads.filters;
  // gamma renamed away, delta renamed to gamma, and the filter moved to it: the value holds the label it held.
  await page.step('category.rename', { field, category: 'gamma', name: 'G' });
  await page.step('category.rename', { field, category: 'delta', name: 'gamma' });
  // Out of date since the category it hid was shown again (the first step after which its part differs).
  const shown = await page.step('filter.category.visibility', { field, categories: ['G'], visible: true });
  await page.step('filter.category.visibility', { field, categories: ['gamma'], visible: false });
  assert.equal(history.shownHashes().filters, filtersRead, 'the filters hold what the computation read');
  assert.deepEqual(history.stale().filter(entry => entry.step.id === computed.id).map(entry => [entry.cause?.id ?? null, entry.inputs]), [[shown.id, ['filters']]]);
});

test('a step of the highlight pages\' cells stays up to date when a page is renamed or recolored, and is out of date once a page\'s cells change', async t => {
  const page = await openMarkersOnCounts(t);
  const { history } = page;
  await page.step('highlight.category', { field: { source: 'obs', key: 'cell_type' }, categories: ['alpha'] });
  await page.step('analysis.markers.set', { options: { groupBy: 'cell_type' } });
  const run = await page.step('analysis.run', { analysis: 'markers' });
  assert.ok(Object.hasOwn(run.reads, 'highlights'));
  const staleOf = () => history.stale().filter(entry => entry.step.id === run.id).map(entry => [entry.cause?.id ?? null, entry.inputs]);
  await page.step(TOY_PAGE.type, { page: 0, name: 'Alpha' });
  await page.step(TOY_PAGE.type, { page: 0, color: '#377eb8' });
  assert.deepEqual(staleOf(), []);
  const moved = await page.step(TOY_PAGE.type, { page: 0, cells: [1, 2] });
  assert.deepEqual(staleOf(), [[moved.id, ['highlights']]]);
});

test('a computation on categories of a computed column reads that column: out of date once another is computed under its key', async t => {
  const page = await openMarkersOnCounts(t);
  const { history } = page;
  const stale = () => history.stale().map(entry => [entry.step.id, entry.cause?.id ?? null, entry.inputs]);
  // A column is loaded as the page's loader loads it (`data-loaders.js` `loadObsFieldData`): its codes and categories.
  page.state.setFieldLoader(async descriptor => {
    const read = await page.adapter.getObsFieldData(descriptor.key);
    const { TypedArrayClass } = categoricalStorageForDtype(read.dtype, descriptor.key);
    return { codes: new TypedArrayClass(read.data), categories: read.categories, palette: read.palette ?? null };
  });
  await page.act('compute.qc-flags', {});
  const outlier = page.state.obsData.fields.find(field => field.key === 'outlier');
  assert.equal(outlier?.kind, 'category', 'QC flags write a categorical obs outlier');
  await page.state.ensureFieldLoaded(page.state.obsData.fields.indexOf(outlier), { silent: true });
  const kept = await page.step('compute.pca', { n_comps: 2, cells: { field: 'outlier', categories: [categoryLabel(outlier.categories[0])] } });
  assert.ok(Object.hasOwn(kept.reads, 'computed'), 'the run read the computed column its cells are chosen by');
  // Other flags under the key: out of date from the step that computed them.
  const again = await page.step('compute.qc-flags', { nmads: 4 });
  assert.ok(again.outcome.arrays.some(array => `${array.slot}/${array.key}` === 'obs/outlier'), 'they are under the key');
  assert.deepEqual(stale().filter(([id]) => id === kept.id), [[kept.id, again.id, ['computed']]]);
});

test('a completion of the catalog read before a mount and answered after it lists what was mounted, with the matrices\' counts it read', async t => {
  const page = await openCountsPage(t);
  const { adapter, state } = page;
  // The completion's read of the matrices' values is held until a result is mounted (a slow link's first values).
  const loader = adapter._loader;
  const probe = loader.probeMapping.bind(loader);
  const held = promiseWithResolvers();
  loader.probeMapping = async (...args) => {
    const read = await probe(...args);
    await held.promise;
    return read;
  };
  const completing = adapter.completeMappingCandidates();
  // The matrix named: Automatic would wait for the counts the held completion reads.
  await page.act('compute.pca', { n_comps: 2, matrix: 'X' });
  const latents = catalog => catalog.obsm.map(item => item.key);
  assert.ok(latents(state.getMappingCandidates()).includes('X_pca'), 'the mount lists the computed latent space');
  held.resolve();
  const completed = await completing;
  state.adoptMappingCandidates(completed);
  assert.ok(latents(completed).includes('X_pca'), latents(completed).join(' '));
  assert.deepEqual(latents(state.getMappingCandidates()), latents(completed));
  assert.equal(completed.X.counts, true, 'with what the completion read of the matrix');
});
