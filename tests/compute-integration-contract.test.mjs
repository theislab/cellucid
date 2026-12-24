/**
 * What a correction for batches does to the steps after it, held on two
 * examples of the family `integration` (`helpers/compute-example-method.mjs`)
 * that run on a real page (`helpers/compute-page.mjs`): what it starts from
 * when told nothing, what the next steps then read, what its notification
 * says, and what Undo, a run again, a result out of date and another dataset
 * make of it. What a landing does to the data mapping by itself is
 * `compute-run-contract`'s; the vocabulary, `compute-methods-contract`'s.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import './helpers/compute-example-registry.mjs';
import { plainSentence } from '../assets/js/app/actions/targets/names.js';
import { mappingActions } from '../assets/js/app/actions/definitions/mapping.js';
import { array, categorical, dense, mapping } from './helpers/anndata-store.mjs';

const { automaticLatentKey } = await import('../assets/js/app/compute/candidates.js');
const { indexOf } = await import('../assets/js/app/compute/computed-value.js');
const { methodOf, replacesMapped } = await import('../assets/js/app/compute/methods/index.js');
const { replayPlanOf } = await import('../assets/js/app/history/replay.js');
const { createMappingDomain } = await import('../assets/js/app/state/domains/mapping.js');
const { PASS_GENES, plantedCounts } = await import('./helpers/compute-counts.mjs');
const { GROUPS, LATENT, idOf, loadFieldsOf, openComputePage, openFieldsPage, ownCopyOf, plantedLatent, readElement, stepsOf } = await import('./helpers/compute-page.mjs');
const { keptCatalog } = await import('../assets/js/data/kept/catalog.js');
const { removeComputedResults } = await import('../assets/js/data/kept/computed-results.js');

const N = 300;
const CORRECTED = 'X_example_corrected';
const GRAPH = 'example_graph_connectivities';

/**
 * A page whose dataset stores counts, its integrated space (`X_scVI`) and what `dataset` adds, its data mapping kept
 * by the history as the page's is and its latent space mapped as `mapping.set` maps it.
 */
const openPage = async (t, dataset = {}) => {
  const page = await openComputePage(t, {
    dataset: { n: N, X: plantedCounts(N, 'csr').X, genes: [...PASS_GENES], ...dataset },
    extra: [...mappingActions],
    provide: (dispatcher, { state }) => dispatcher.provide('mapping.set', ({ latent }) => state.applyDataMapping({ ...state.getDataMapping(), latent }, { origin: 'user' })),
    // (The fake page's expression values are no transform to restore the mapping in.)
    owners: ({ state }) => {
      const mapping = createMappingDomain({ state, refreshUi: () => {} });
      return { mapping: { ...mapping, restore: value => mapping.restore(value) } };
    },
  });
  // The groups' codes, in memory: what a method sized by a field's categories reads of the page.
  const field = page.state.obsData.fields.find(each => (each._originalKey ?? each.key) === 'cell_type');
  Object.assign(field, { categories: [...GROUPS], codes: Uint8Array.from({ length: N }, (_, cell) => cell % GROUPS.length), loaded: true });
  return page;
};

/** A latent space stored beside the planted one, of the same values. */
const stored = () => dense(plantedLatent({ n: N }), [N, LATENT.width]);

/** What the page maps the next steps to: its latent space and its neighbor graph. */
const mapped = page => {
  const { latent, knn } = page.state.getDataMapping();
  return { latent, knn };
};

/** The key of the array the result that wrote `name` read as `role`. */
const readBy = (page, name, role) => indexOf(page.computed.value()).byKey.get(name).result.recipe.inputs.find(input => input.role === role).key;

/** Each result listed, with its state. */
const states = page => Object.fromEntries(page.compute.results().map(row => [row.result, row.state]));

test('a corrected latent space takes the place of a file\'s own integrated one for the next steps, says so, and Undo brings it back', async t => {
  const page = await openPage(t, { obsm: { X_pca: stored() } });
  await page.act('mapping.set', { latent: LATENT.key });

  // Told no latent space, it passes over the integrated one mapped and corrects PCA's.
  const { result, notes } = await page.act('compute.example-correction', { batch_key: ['cell_type'] });
  assert.equal(readBy(page, `obsm/${CORRECTED}`, 'rep'), 'X_pca');
  assert.deepEqual(mapped(page), { latent: CORRECTED, knn: null });
  const reads = `The next neighbors, UMAP and clusters read ${CORRECTED} in place of ${LATENT.key}, which Undo brings back.`;
  assert.deepEqual(notes, [reads]);
  await page.compute.queue.whenIdle();
  // However short the run was, and though it offered nothing.
  assert.deepEqual(page.told, [`Example correction: 4 batches corrected. ${reads}`]);
  assert.deepEqual(page.toldLines, [`Next steps read ${CORRECTED}`], 'on the one line its card shows');
  assert.deepEqual(page.offers, []);

  // The next clusters are of it, through neighbors made in it first; a correction made first is no news of theirs.
  await page.act('compute.leiden', {});
  assert.equal(readBy(page, 'obsp/connectivities', 'rep'), CORRECTED);
  assert.deepEqual(mapped(page), { latent: CORRECTED, knn: 'connectivities' });
  assert.deepEqual(stepsOf(page.history).map(([, , type]) => type), ['mapping.set', 'compute.example-correction', 'compute.neighbors', 'compute.leiden']);
  await page.compute.queue.whenIdle();
  assert.equal(page.told.length, 1);

  // Its own landing changed the mapping it was planned under: that puts it out of date no more than any later change.
  assert.deepEqual(states(page), { [`obsm/${CORRECTED}`]: 'ready', 'obsp/connectivities': 'ready', 'obs/leiden': 'ready' });
  for (let step = 0; step < 3; step++) await page.history.undo();
  assert.deepEqual(mapped(page), { latent: LATENT.key, knn: null });
  await page.history.redo();
  assert.deepEqual(mapped(page), { latent: CORRECTED, knn: null });
  assert.equal(idOf(page, `obsm/${CORRECTED}`), result);
});

test('run again with another strength, a correction reads the components it read before, and what was computed in its space is made again before the next step reads it', async t => {
  const page = await openPage(t);
  // No components are stored: PCA is made first, and with no latent space mapped, mapped. The file's integrated one,
  // which the next steps would have read, is still said to be passed over.
  await page.act('compute.example-correction', { batch_key: ['cell_type'] });
  await page.compute.queue.whenIdle();
  assert.deepEqual(page.told, [`Example correction: 4 batches corrected. The next neighbors, UMAP and clusters read ${CORRECTED}, not ${LATENT.key}.`]);
  assert.equal(readBy(page, `obsm/${CORRECTED}`, 'rep'), 'X_pca');
  await page.act('compute.leiden', {});
  const first = idOf(page, 'obsp/connectivities');

  await page.act('compute.example-correction', { batch_key: ['cell_type'], strength: 4 });
  assert.equal(readBy(page, `obsm/${CORRECTED}`, 'rep'), 'X_pca', 'never its own result');
  // The mapped graph is of the space of that name: it stays, out of date, and says no other space is read now.
  assert.deepEqual(mapped(page), { latent: CORRECTED, knn: 'connectivities' });
  assert.equal(states(page)['obsp/connectivities'], 'out-of-date');
  await page.compute.queue.whenIdle();
  assert.equal(page.told.at(-1), `Example correction: 4 batches corrected. The next neighbors, UMAP and clusters read ${CORRECTED}.`);

  await page.act('compute.leiden', { resolution: 0.5 });
  assert.notEqual(idOf(page, 'obsp/connectivities'), first, 'its neighbors are made again first');
  assert.equal(states(page)['obs/leiden_r0.5'], 'ready');
});

test('a corrected latent space lets a graph of another space go, the file\'s own or one computed, and a corrected graph takes the mapped one\'s place and keeps the latent space', async t => {
  const page = await openPage(t, { obsm: { X_pca: stored() }, graph: true });
  assert.deepEqual(mapped(page), { latent: null, knn: 'connectivities' });
  // Neighbors asked for beside the file's own graph: what is computed next reads the file's, and the result says so.
  const beside = await page.act('compute.neighbors', { n_neighbors: 8, key_added: 'few' });
  assert.ok(beside.notes.some(note => note.startsWith('The next UMAP and clusters read connectivities, not few_connectivities')), String(beside.notes));
  await page.act('compute.leiden', { key_added: 'of_the_file' });
  assert.equal(readBy(page, 'obs/of_the_file', 'graph'), 'connectivities');
  // The graph first: which latent space neighbors would be made in stays as it is.
  const { notes } = await page.act('compute.example-batch-graph', { batch_key: 'cell_type' });
  assert.deepEqual(mapped(page), { latent: null, knn: GRAPH });
  assert.deepEqual(notes, [`The next UMAP and clusters read ${GRAPH}.`]);
  await page.act('compute.leiden', {});
  assert.equal(readBy(page, 'obs/leiden', 'graph'), GRAPH);

  // With none mapped, the integrated one the next steps read by its name is what the correction takes the place of.
  const corrected = await page.act('compute.example-correction', { batch_key: ['cell_type'] });
  assert.deepEqual(corrected.notes, [`The next neighbors, UMAP and clusters read ${CORRECTED} in place of ${LATENT.key}, which Undo brings back.`]);
  assert.deepEqual(mapped(page), { latent: CORRECTED, knn: null });
  await page.history.undo();
  assert.deepEqual(mapped(page), { latent: null, knn: GRAPH });
});

test('a correction out of date, a graph or a latent space, is made again as it was asked before a step reads it, never replaced by plain neighbors or components', async t => {
  const page = await openPage(t);
  await page.act('compute.pca', { n_comps: 4 });
  await page.act('compute.example-batch-graph', { batch_key: 'cell_type', neighbors_within_batch: 2, use_rep: 'X_pca' });
  await page.act('compute.leiden', {});
  const first = idOf(page, `obsp/${GRAPH}`);
  // The components it read are other ones now.
  await page.act('compute.pca', { n_comps: 3 });
  assert.equal(states(page)[`obsp/${GRAPH}`], 'out-of-date');

  await page.act('compute.umap', { maxiter: 5 });
  assert.notEqual(idOf(page, `obsp/${GRAPH}`), first);
  assert.equal(readBy(page, 'obsm/X_umap', 'graph'), GRAPH);
  assert.equal(states(page)[`obsp/${GRAPH}`], 'ready');
  assert.deepEqual(indexOf(page.computed.value()).byKey.get(`obsp/${GRAPH}`).result.asked.params.neighbors_within_batch, 2, 'as it was asked');
  assert.equal(indexOf(page.computed.value()).byKey.has('obsp/connectivities'), false);

  // A corrected latent space likewise, fed row for row to the neighbors made in it.
  await page.act('compute.example-correction', { batch_key: ['cell_type'], strength: 3 });
  const corrected = idOf(page, `obsm/${CORRECTED}`);
  await page.act('compute.pca', { n_comps: 4 });
  assert.deepEqual([states(page)[`obsm/${CORRECTED}`], mapped(page).latent], ['out-of-date', CORRECTED], 'other components map nothing over a correction');
  await page.act('compute.neighbors', {});
  assert.notEqual(idOf(page, `obsm/${CORRECTED}`), corrected);
  assert.equal(readBy(page, 'obsp/connectivities', 'rep'), CORRECTED);
  assert.equal(indexOf(page.computed.value()).byKey.get(`obsm/${CORRECTED}`).result.asked.params.strength, 3);
  assert.deepEqual([states(page)[`obsm/${CORRECTED}`], states(page)['obsp/connectivities']], ['ready', 'ready']);
});

test('left to Automatic, a correction reads the space mapped by hand it read before; with none uncorrected, PCA is made first', async t => {
  const page = await openPage(t, { obsm: { X_pca: stored(), X_mine: stored() } });
  const uncorrected = () => automaticLatentKey(page.state, { uncorrected: true, computed: page.computed.value() });
  assert.equal(uncorrected(), 'X_pca', 'an integrated space mapped is passed over by its name');
  await page.act('mapping.set', { latent: 'X_mine' });
  assert.equal(uncorrected(), 'X_mine');
  await page.act('compute.example-correction', { batch_key: ['cell_type'] });
  assert.equal(readBy(page, `obsm/${CORRECTED}`, 'rep'), 'X_mine');
  assert.equal(automaticLatentKey(page.state), CORRECTED);
  assert.equal(uncorrected(), 'X_mine', 'back through what the correction read');
  // A correction of a correction, asked for by name: back to the first.
  await page.act('compute.example-correction', { batch_key: ['cell_type'], use_rep: CORRECTED, key_added: 'X_twice' });
  assert.deepEqual([automaticLatentKey(page.state), uncorrected()], ['X_twice', 'X_mine']);
  // The first is no older for it: a second method beside the first, to compare them, puts neither out of date.
  await page.act('mapping.set', { latent: 'X_pca' });
  assert.deepEqual(states(page), { [`obsm/${CORRECTED}`]: 'ready', 'obsm/X_twice': 'ready' });
  assert.ok(replacesMapped(indexOf(page.computed.value()).byKey.get('obsm/X_twice').result, { slot: 'obsm', key: 'X_twice' }));

  // Where the way back ends at no latent space (a correction of the expression values) or at the name the correction
  // took from what it read, the best by its name is read.
  const state = {
    getDataMapping: () => ({ latent: 'X_mixed' }),
    getVectorFieldKeys: () => new Map(),
    getMappingCandidates: () => ({ obsm: ['X_mixed', 'X_lsi', 'X_pca'].map(key => ({ key, usable: true, reason: null, storage: 'dense', shape: [N, 8] })) }),
  };
  for (const inputs of [[], [{ role: 'rep', slot: 'obsm', key: 'X_mixed', modality: null }]]) {
    const result = { id: 'r', method: 'example-correction', elements: [{ slot: 'obsm', key: 'X_mixed', modality: null }], recipe: { keys: { corrected: 'X_mixed' }, inputs } };
    assert.equal(automaticLatentKey(state, { uncorrected: true, computed: { inputs: {}, results: [result] } }), 'X_pca');
  }

  const none = await openPage(t);
  assert.equal(automaticLatentKey(none.state, { uncorrected: true, computed: none.computed.value() }), null);
});

test('batch mixing compares a corrected space with the one it was corrected from, which it follows by itself, and nothing where there is no before', async t => {
  const page = await openPage(t, { obsm: { X_pca: stored(), X_mine: stored() } });
  await page.act('mapping.set', { latent: 'X_mine' });
  const asked = { batch_key: 'cell_type', perplexity: 10 };
  const LISI = 'obs/cell_type_lisi';
  const compared = async (params = {}) => {
    const outcome = await page.act('compute.batch-mixing', { ...asked, ...params });
    await page.compute.queue.whenIdle();
    return { read: readBy(page, LISI, 'compared'), wrote: outcome.arrays.map(({ key }) => key), said: page.told.at(-1), line: page.toldLines.at(-1), outcome };
  };
  // A space no integration made has no before, however it is named.
  assert.deepEqual((({ read, wrote }) => [read, wrote])(await compared()), [null, ['cell_type_lisi']]);

  await page.act('compute.example-correction', { batch_key: ['cell_type'] });
  assert.equal(states(page)[LISI], 'out-of-date', 'the space it measures is another one now');
  const { read, wrote, said, line, outcome } = await compared();
  assert.deepEqual([read, wrote], ['X_mine', ['cell_type_lisi', 'cell_type_lisi_before']]);
  assert.equal(said, `Batch mixing: cell_type. ${methodOf('batch-mixing').answer({}, outcome)}`);
  assert.equal(line, methodOf('batch-mixing').answer({}, outcome), 'its card shows the numbers, not only how long it took');
  // The example's correction is a copy: the same cells are as near, so before is after, bit for bit.
  assert.equal(outcome.median_ilisi_before, outcome.median_ilisi);
  assert.deepEqual([outcome.resolved.compare_to, outcome.resolved.use_rep], ['X_mine', CORRECTED]);
  assert.equal(readBy(page, 'obsp/batch_mixing_neighbors_connectivities', 'rep'), CORRECTED);

  // An integrated space of the file, measured by name, is held against the best uncorrected one; None compares nothing.
  assert.equal((await compared({ use_rep: LATENT.key })).read, 'X_pca');
  assert.equal((await compared({ compare_to: false })).read, null);
  assert.equal((await compared({ compare_to: 'X_pca' })).read, 'X_pca');
  // A graph named is not found as the second space's neighbors would be: nothing is compared with it.
  assert.equal((await compared({ graph: 'batch_mixing_neighbors_connectivities' })).read, null);
  await assert.rejects(page.act('compute.batch-mixing', { ...asked, compare_to: CORRECTED }), { code: 'kernel-refused', message: /Compare with is the latent space measured itself/ });
});

test('batch mixing makes a space it compares with again first when that is out of date, and a result made again from its recipe reads the two it read', async t => {
  const page = await openPage(t);
  await page.act('compute.highly-variable-genes', { n_top_genes: 16 });
  await page.act('compute.pca', { n_comps: 4 });
  const old = idOf(page, 'obsm/X_pca');
  await page.act('compute.highly-variable-genes', { n_top_genes: 20 });
  // The file's own integrated space is measured: only the components it is compared with are of other genes now.
  await page.act('compute.batch-mixing', { batch_key: 'cell_type', perplexity: 10, use_rep: LATENT.key });
  assert.equal(readBy(page, 'obs/cell_type_lisi', 'compared'), 'X_pca');
  assert.deepEqual([idOf(page, 'obsm/X_pca') === old, states(page)['obsm/X_pca']], [false, 'ready']);

  await page.act('compute.example-correction', { batch_key: ['cell_type'] });
  const first = [idOf(page, 'obsm/X_pca'), idOf(page, `obsm/${CORRECTED}`)];
  // Other genes: the components, and what was corrected from them, are of the old ones.
  await page.act('compute.highly-variable-genes', { n_top_genes: 12 });
  assert.deepEqual([states(page)['obsm/X_pca'], states(page)[`obsm/${CORRECTED}`]], ['out-of-date', 'input-changed']);
  // Each says why: what was corrected names the components it was corrected from.
  assert.match((await page.act('compute.result', { result: 'obsm/X_pca' })).stale_reasons.join(), / changed at step \d/);
  assert.deepEqual((await page.act('compute.result', { result: `obsm/${CORRECTED}` })).stale_reasons, ['It was computed from obsm/X_pca, which is out of date.']);
  const outcome = await page.act('compute.batch-mixing', { batch_key: 'cell_type', perplexity: 10 });
  assert.equal(readBy(page, 'obs/cell_type_lisi', 'compared'), 'X_pca');
  // One run makes the components again, corrects them again and reads both, where they lie in it: before is after of a copy.
  const now = [idOf(page, 'obsm/X_pca'), idOf(page, `obsm/${CORRECTED}`)];
  assert.ok(now.every((id, at) => id !== first[at]));
  assert.ok(Object.values(states(page)).every(state => state === 'ready'), JSON.stringify(states(page)));
  assert.equal(outcome.median_ilisi_before, outcome.median_ilisi);

  // Its bytes and those of all it read gone from this browser: made again in one run from its recipe, the same.
  const values = async key => (await readElement(page, outcome.result, 'obs', key)).parts.values;
  const made = [await values('cell_type_lisi'), await values('cell_type_lisi_before')];
  const chain = [...now, idOf(page, 'obsp/batch_mixing_neighbors_connectivities'), outcome.result];
  for (let step = 0; step < chain.length; step++) await page.history.undo();
  const kept = await keptCatalog(page.disk.environment).list();
  const removed = await removeComputedResults(kept.filter(record => chain.includes(record.id)).map(record => `result:${record.path}`), page.disk.environment);
  assert.deepEqual(removed, { removed: chain.length, held: 0 });
  for (let step = 0; step < chain.length; step++) await page.history.redo();
  assert.equal(states(page)['obs/cell_type_lisi'], 'not-made');
  await page.compute.make(outcome.result);
  await page.compute.queue.whenIdle();
  assert.deepEqual([await values('cell_type_lisi'), await values('cell_type_lisi_before')], made);
});

test('a field that splits the cells of a run exactly as its batches do is said before the run and among its notes, and refuses nothing', async t => {
  const four = codeOf => categorical(Int8Array.from({ length: N }, (_, cell) => codeOf(cell % 4, cell)), ['a', 'b', 'c', 'd']);
  const page = await openPage(t, {
    obsm: { X_pca: stored() },
    obs: {
      // The batches under other codes; and as many categories that are none of theirs: a cell apart, a cell of no category.
      condition: four(group => (group + 2) % 4),
      nearly: four((group, cell) => (cell === N - 1 ? 0 : group)),
      partly: four((group, cell) => (cell === N - 1 ? -1 : group)),
      // Two batches a site: what a study of batches is, and nothing to say.
      site: categorical(Int8Array.from({ length: N }, (_, cell) => (cell % 4) >> 1), ['north', 'south']),
      // The batches' own name and its term's ids say nothing the batches do not, nor do the batches' own names made longer.
      sample_id: four(group => group),
      covariates_joined: categorical(Int8Array.from({ length: N }, (_, cell) => cell % 4), GROUPS.map(name => `Study_${name.toUpperCase()}_fresh`)),
      condition_ontology_term_id: four(group => group),
      // Alike on the cells of two batches alone.
      stage: categorical(Int8Array.from({ length: N }, (_, cell) => [0, 1, 2, 2][cell % 4]), ['x', 'y', 'z']),
    },
  });
  const loading = loadFieldsOf(t, page);
  const condition = '"condition" splits these cells exactly as "cell_type" does: what differs between its categories is evened out with the batches, and no method can tell the two apart.';
  const said = async (type, params) => plainSentence((await page.compute.fieldsCaution(type, params))?.sentence ?? '');
  assert.equal(await said('compute.example-correction', { batch_key: ['cell_type'] }), condition);
  assert.deepEqual(loading, [], 'its fields load without a card');
  assert.deepEqual(stepsOf(page.history), [], 'and it runs nothing');
  const { notes } = await page.act('compute.example-correction', { batch_key: ['cell_type'] });
  assert.equal(plainSentence(notes[0]), condition);

  // Fields the page calls otherwise are said as a person reads them, whichever name the run was asked by.
  const rename = (key, name) => page.state.renameField('obs', page.state.obsData.fields.findIndex(field => field.key === key), name);
  rename('condition', 'Treatment');
  rename('cell_type', 'Kit');
  for (const batch of ['cell_type', 'Kit']) assert.match(await said('compute.example-correction', { batch_key: [batch] }), /^"Treatment" splits these cells exactly as "Kit" does: /);
  rename('Treatment', 'condition');
  rename('Kit', 'cell_type');

  // What an option of the run names is not told of itself, and each batch field is compared alone.
  assert.equal(await said('compute.example-correction', { batch_key: ['cell_type', 'condition'] }), '');
  assert.equal(await said('compute.example-batch-graph', { batch_key: 'site' }), '');
  // On a part of the cells: the categories that hold one of them.
  const part = { batch_key: 'cell_type', cells: { field: 'cell_type', categories: ['alpha', 'beta'] } };
  assert.match(await said('compute.example-batch-graph', part), /^"condition", "nearly", "partly" and "stage" split these cells exactly as "cell_type" does: what differs between their categories/);
  // A method that corrects for nothing is asked nothing.
  assert.equal(await said('compute.batch-mixing', { batch_key: 'cell_type' }), '');
});

test('the fields that split the cells as the batches do are the same in whichever order the page holds the cells, the dataset\'s and one\'s own', async t => {
  const turned = by => categorical(Int8Array.from({ length: N }, (_, cell) => (cell + by) % 4), ['a', 'b', 'c', 'd']);
  const dataset = { n: N, X: plantedCounts(N, 'csr').X, genes: [...PASS_GENES], categorical: false, obs: { kit: turned(0), condition: turned(1) } };
  const kept = Uint32Array.from({ length: N }, (_, cell) => cell).filter(cell => cell % 3 !== 1);
  const share = { mode: 'kept', kept, spec: { method: 'uniform', nObs: N, k: kept.length, seed: 7 } };
  for (const [opened, priority, cellSubset] of [['original order', null, null], ['priority order', 11, null], ['priority order, a share of the cells open', 11, share]]) {
    const page = await openFieldsPage(t, { dataset: { ...dataset, priority }, cellSubset });
    await ownCopyOf(page, 'kit', { name: 'my kit' });
    const alike = async batch => plainSentence((await page.compute.fieldsCaution('compute.bbknn', { batch_key: batch }))?.sentence ?? '').split(' these cells ')[0];
    assert.equal(await alike('kit'), '"condition" and "my kit" split', opened);
    assert.equal(await alike('my kit'), '"kit" and "condition" split', opened);
  }
});

test('batch mixing refuses a graph corrected for batches, computed here or known by the file\'s record of it, and says beside its numbers that it does not read a mapped one', async t => {
  const page = await openPage(t, { obsm: { X_pca: stored() } });
  await page.act('compute.example-batch-graph', { batch_key: 'cell_type' });
  await assert.rejects(page.act('compute.batch-mixing', { batch_key: 'cell_type', perplexity: 10, graph: GRAPH }), { code: 'kernel-refused', message: /built with neighbors from every batch/ });
  const { notes } = await page.act('compute.batch-mixing', { batch_key: 'cell_type', perplexity: 10 });
  assert.ok(notes.some(note => note.includes(`does not read ${GRAPH}, the graph corrected for batches`)), notes.join(' | '));

  // The graph a file holds, by what bbknn writes in its record; without it, a graph like any other.
  const text = value => array([value], { dtype: '|O', shape: [], attrs: { 'encoding-type': 'string', 'encoding-version': '0.2.0' } });
  const recordOf = said => ({ neighbors: mapping({ connectivities_key: text('connectivities'), distances_key: text('distances'), params: mapping({ method: text('umap'), ...said }) }) });
  const asked = { batch_key: 'cell_type', perplexity: 2, graph: 'connectivities' };
  const stores = said => openPage(t, { graph: true, distances: true, record: false, uns: recordOf(said) });
  const corrected = await stores({ bbknn: mapping({ computation: text('annoy'), batch_key: text('cell_type') }) });
  await assert.rejects(corrected.act('compute.batch-mixing', asked), { code: 'kernel-refused', message: /built with neighbors from every batch/ });
  await assert.doesNotReject((await stores({})).act('compute.batch-mixing', asked));
});

test('replayed on another dataset, a correction corrects that dataset\'s own components and the steps after it read what it made there', async t => {
  const source = await openPage(t, { obsm: { X_pca: stored() } });
  await source.act('compute.example-correction', { batch_key: ['cell_type'] });
  await source.act('compute.leiden', {});
  const plan = replayPlanOf(source.history.snapshot());
  const page = await openPage(t);
  await page.history.replay({ ...plan, name: 'Elsewhere' });
  await page.compute.queue.whenIdle();
  assert.deepEqual(mapped(page), { latent: CORRECTED, knn: 'connectivities' });
  assert.equal(readBy(page, `obsm/${CORRECTED}`, 'rep'), 'X_pca');
  assert.equal(readBy(page, 'obsp/connectivities', 'rep'), CORRECTED);
  assert.ok(Object.values(states(page)).every(state => state === 'ready'));
  assert.equal(methodOf('example-correction').family, 'integration');
});
