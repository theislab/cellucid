/**
 * What a computation reads that was made on other cells than it is of
 * (`app/compute/input-cells.js`), on a page with real kernels:
 *
 * - a neighbor graph is of the cells it was made on: a run left to Automatic
 *   on a part of them first makes one of those with the same options, beside
 *   the mapped one, and the next run on the same cells reads it;
 * - a value of each cell (labels, a latent space) is read by a run on any of
 *   the cells it was made on, and made again first for a run that has others;
 * - what the file stores was made on every cell of it: on a part of them its
 *   graph and its genes are made first as its own record says they were, and
 *   read as they are, and said so, where the record cannot be followed;
 * - one chosen by hand is read as chosen, and the price before the run and the
 *   result after it say what that leaves of it;
 * - an array computed beside the mapped one says which runs read which, by the
 *   cells of each, and is offered as the mapped one only where it serves every
 *   cell that one does;
 * - what was made from the mapped graph stays up to date all along.
 *
 * Without it a clustering of a tenth of the cells reads a graph with nine in
 * ten of its edges gone, and finds hundreds of clusters of a few cells.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { holdsEvery } from '../assets/js/app/compute/input-cells.js';
import { indexOf } from '../assets/js/app/compute/computed-value.js';
import { priceLine } from '../assets/js/app/compute/ui/family-row.js';
import { array, mapping, sparse } from './helpers/anndata-store.mjs';
import { plantedCounts } from './helpers/components.mjs';
import { LATENT, openFieldsPage } from './helpers/compute-page.mjs';

test('whether a set of cells holds every one of another', () => {
  const of = (...cells) => Uint32Array.from(cells);
  assert.deepEqual([[of(1, 4, 9), of(4)], [of(1, 4, 9), of(1, 9)], [of(1, 4, 9), of()], [of(), of()]].map(([cells, some]) => holdsEvery(cells, some)), [true, true, true, true]);
  assert.deepEqual([[of(1, 4, 9), of(5)], [of(1, 4), of(4, 9)], [of(), of(0)], [of(4), of(1, 4)]].map(([cells, some]) => holdsEvery(cells, some)), [false, false, false, false]);
});

const CELL_TYPE = Object.freeze({ source: 'obs', key: 'cell_type' });

/** A page of 480 cells in four groups, `hide` and `show` a group, with what a run said and read. */
async function openGroups(t, dataset = {}) {
  const page = await openFieldsPage(t, { dataset });
  const { compute, computed } = page;
  const turn = visible => (...categories) => page.act('filter.category.visibility', { field: CELL_TYPE, categories, visible });
  const resultOf = id => indexOf(computed.value()).byId.get(id);
  return {
    ...page,
    hide: turn(false),
    show: turn(true),
    resultOf,
    /** The computed result a run read as its `role`. */
    readBy: (ran, role) => resultOf(resultOf(ran.result).recipe.inputs.find(input => input.role === role).from.result),
    /** What a run asked now would make first, each with why. */
    first: async (type, params) => (await compute.priceRun(type, params)).steps.slice(0, -1).filter(step => !step.reuse).map(step => [step.method, step.why]),
    methods: () => compute.results().map(row => row.method).sort(),
  };
}

test('on a part of the cells a graph is made first of those, as the mapped one was, beside it; the next run on them reads it, and every open cell reads the mapped one', async t => {
  const page = await openGroups(t);
  const { n, history, compute } = page;
  const mapped = await page.act('compute.neighbors', { n_neighbors: 7 });
  const everyCell = await page.act('compute.leiden', { key_added: 'every' });
  assert.equal(page.readBy(everyCell, 'graph').id, mapped.result);

  await page.hide('alpha');
  assert.deepEqual(await page.first('compute.leiden', {}), [['neighbors', 'other cells']]);
  assert.match((await compute.priceRun('compute.leiden', {})).words, /^First neighbors of these cells · /);
  const some = await page.act('compute.leiden', {});
  const graph = page.readBy(some, 'graph');
  assert.notEqual(graph.id, mapped.result);
  assert.deepEqual([some.cells, graph.recipe.scope.n, graph.asked.params.n_neighbors], [n * 3 / 4, n * 3 / 4, 7]);
  assert.equal(page.state.getDataMapping().knn, 'connectivities', 'the mapped graph is the one a person mapped');

  // The same cells again: what was made for them is read.
  assert.deepEqual(await page.first('compute.leiden', { resolution: 0.5 }), []);
  assert.equal(page.readBy(await page.act('compute.leiden', { resolution: 0.5, key_added: 'coarse' }), 'graph').id, graph.id);
  // Others: a graph of those. Every open one: the mapped one.
  await page.hide('beta');
  assert.deepEqual(await page.first('compute.leiden', {}), [['neighbors', 'other cells']]);
  await page.show('alpha', 'beta');
  assert.deepEqual(await page.first('compute.leiden', { resolution: 2 }), []);
  assert.equal(page.readBy(await page.act('compute.leiden', { resolution: 2, key_added: 'fine' }), 'graph').id, mapped.result);
  assert.deepEqual(history.stale(), [], 'nothing is out of date for the cells hidden and shown since');
});

test('a value of each cell is read for any of the cells it was made on, and made again first for a run that has others', async t => {
  const page = await openGroups(t);
  await page.act('compute.neighbors', {});
  await page.hide('alpha');
  await page.act('compute.leiden', {});
  // Fewer of them: the labels are those cells' own, the graph is not theirs.
  await page.hide('beta');
  const params = { groups: 'leiden' };
  assert.deepEqual(await page.first('compute.paga', params), [['neighbors', 'other cells']]);
  assert.deepEqual((await page.compute.priceRun('compute.paga', params)).inputsApart, []);
  // Every cell: the labels chosen by hand say nothing of a quarter of them.
  await page.show('alpha', 'beta');
  const price = await page.compute.priceRun('compute.paga', params);
  assert.deepEqual(price.steps.slice(0, -1), []);
  assert.deepEqual(price.inputsApart.map(({ role, made, line }) => [role, made, line]), [['groups', page.n * 3 / 4, 'Input of other cells']]);
});

test('an array computed beside the mapped one on other cells says what the next steps read on its cells, which is what they read', async t => {
  const page = await openGroups(t);
  const { n } = page;
  const part = n * 3 / 4;
  const mapped = await page.act('compute.neighbors', { n_neighbors: 7 });
  const same = await page.act('compute.neighbors', { n_neighbors: 9, key_added: 'nine' });
  assert.deepEqual(same.notes, ['The next UMAP and clusters read connectivities, not nine_connectivities: name nine_connectivities in them to read it, or press Use as graph on its row.']);
  await page.hide('alpha');
  // Asked otherwise than the mapped one: they make one as that was asked.
  const other = await page.act('compute.neighbors', { n_neighbors: 5, key_added: 'five' });
  assert.deepEqual(other.notes, [`The next UMAP and clusters read connectivities, and on these ${part} cells one made like it, not five_connectivities: name five_connectivities in them to read it.`]);
  assert.deepEqual(await page.first('compute.leiden', {}), [['neighbors', 'other cells']]);
  const alike = await page.act('compute.neighbors', { n_neighbors: 7, key_added: 'part' });
  assert.deepEqual(alike.notes, [`The next UMAP and clusters read part_connectivities on its ${part} cells, connectivities on its ${n}.`]);
  assert.equal(page.readBy(await page.act('compute.leiden', { key_added: 'of_part' }), 'graph').id, alike.result);
  const again = await page.act('compute.neighbors', { n_neighbors: 6, key_added: 'six' });
  assert.deepEqual(again.notes, [`The next UMAP and clusters read connectivities, and on these ${part} cells part_connectivities, not six_connectivities: name six_connectivities in them to read it.`]);
  await page.show('alpha');
  assert.equal(page.readBy(await page.act('compute.leiden', { key_added: 'of_every' }), 'graph').id, mapped.result);
});

test('a latent space computed beside the mapped one says what the next neighbors read on its cells, and is offered as the mapped one only where it holds every cell of that one', async t => {
  const n = 480;
  const genes = Array.from({ length: 40 }, (_, gene) => `gene-${gene}`);
  const { byRows } = plantedCounts(7, { rows: n, genes: genes.length });
  const page = await openGroups(t, {
    n, genes, latent: false, X: sparse({ indptr: Int32Array.from(byRows.indptr), indices: Int32Array.from(byRows.indices), data: Float32Array.from(byRows.values), shape: [n, genes.length] }),
  });
  const { state } = page;
  const pca = { n_comps: 3, use_mask: false };
  /** What a run's landing says of the next steps, beside what the components say of themselves. */
  const saidOfNext = async params => (await page.act('compute.pca', { ...pca, ...params })).notes.filter(note => note.startsWith('The next'));
  await page.act('compute.pca', pca);
  assert.equal(state.getDataMapping().latent, 'X_pca');
  assert.deepEqual(await saidOfNext({ n_comps: 4, key_added: 'X_four' }),
    ['The next neighbors read X_pca, not X_four: name X_four in them to read it, or press Use as latent space on its row.']);
  await page.hide('alpha');
  assert.deepEqual(await saidOfNext({ key_added: 'X_part' }), ['The next neighbors read X_pca, not X_part: name X_part in them to read it.']);
  assert.equal(page.readBy(await page.act('compute.neighbors', { key_added: 'of_part' }), 'rep').recipe.scope.n, n);
  // The one of a part mapped by hand: a run on every cell does not read it.
  await state.applyDataMapping({ ...state.getDataMapping(), latent: 'X_part' }, { origin: 'user' });
  await page.show('alpha');
  assert.deepEqual(await saidOfNext({ key_added: 'X_whole' }), [`The next neighbors read X_whole on its ${n} cells, X_part on its ${n * 3 / 4}.`]);
  assert.equal(page.readBy(await page.act('compute.neighbors', { key_added: 'of_every' }), 'rep').recipe.keys.latent, 'X_whole');
});

test('a graph chosen by hand is read as chosen: the line before the run, the step and the result say it is of other cells', async t => {
  const page = await openGroups(t);
  const { n, compute } = page;
  await page.act('compute.neighbors', {});
  await page.hide('alpha');
  const asked = { graph: 'connectivities' };
  const price = await compute.priceRun('compute.leiden', asked);
  assert.deepEqual(price.steps.map(step => step.method), ['leiden']);
  const sentence = `connectivities was made on ${n} cells, not on the ${n * 3 / 4} of this run: only its edges among these are read.`;
  assert.deepEqual(price.inputsApart.map(apart => apart.sentence), [sentence]);
  assert.match(priceLine(price), /^Graph of other cells/);
  const told = await page.act('compute.price', { method: 'leiden', options: [{ option: 'graph', value: asked.graph }] });
  assert.deepEqual(told.inputs_of_other_cells, [sentence]);
  const ran = await page.act('compute.leiden', asked);
  assert.ok(ran.notes.includes(sentence), ran.notes.join(' '));
  assert.ok((await page.act('compute.result', { result: 'obs/leiden' })).notes.includes(sentence), 'and its row says it from then on');
  // Of the cells it was made on, nothing is said.
  await page.show('alpha');
  assert.deepEqual((await compute.priceRun('compute.leiden', { ...asked, resolution: 2 })).inputsApart, []);
});

const text = value => array([value], { dtype: '|O', shape: [], attrs: { 'encoding-type': 'string', 'encoding-version': '0.2.0' } });
const number = value => array([BigInt(value)], { dtype: '<i8', shape: [], attrs: { 'encoding-type': 'numeric-scalar', 'encoding-version': '0.2.0' } });

test('on a part of the cells the graph the file stores is made again as its record says, beside it; every cell of the file reads the file\'s', async t => {
  const page = await openGroups(t, { graph: true, record: { use_rep: LATENT.key, n_neighbors: 7, n_pcs: 4 } });
  const { n, state } = page;
  const mapped = state.getDataMapping().knn;
  assert.deepEqual(await page.first('compute.leiden', {}), []);
  const every = page.resultOf((await page.act('compute.leiden', { key_added: 'every' })).result);
  const { key, from } = every.recipe.inputs.find(input => input.role === 'graph');
  assert.deepEqual([key, Object.keys(from)], ['connectivities', ['file']]);

  await page.hide('alpha');
  assert.deepEqual(await page.first('compute.leiden', {}), [['neighbors', 'other cells']]);
  const some = await page.act('compute.leiden', {});
  const graph = page.readBy(some, 'graph');
  const { use_rep, n_neighbors, n_pcs, random_state } = graph.asked.params;
  assert.deepEqual({ use_rep, n_neighbors, n_pcs, random_state }, { use_rep: LATENT.key, n_neighbors: 7, n_pcs: 4, random_state: 0 });
  assert.deepEqual([some.cells, graph.recipe.scope.n], [n * 3 / 4, n * 3 / 4]);
  assert.equal(state.getDataMapping().knn, mapped);
  // One computed beside the file's as its record says is what they read there, and its result says so.
  const alike = await page.act('compute.neighbors', { use_rep: LATENT.key, n_neighbors: 7, n_pcs: 4, key_added: 'part' });
  assert.deepEqual(alike.notes, [`The next UMAP and clusters read part_connectivities on its ${n * 3 / 4} cells, ${mapped} on its ${n}.`]);
  // The same cells again read it; every cell of the file its own graph; one chosen by hand is read cut, and said so.
  assert.deepEqual(await page.first('compute.leiden', { resolution: 0.5 }), []);
  const byHand = await page.compute.priceRun('compute.leiden', { graph: mapped });
  assert.deepEqual([byHand.steps.length, byHand.inputsApart.map(apart => apart.sentence)], [1, [`${mapped} was made on ${n} cells, not on the ${n * 3 / 4} of this run: only its edges among these are read.`]]);
  await page.show('alpha');
  const whole = await page.compute.priceRun('compute.leiden', { resolution: 2 });
  assert.deepEqual([whole.steps.length, whole.inputsApart], [1, []]);
});

test('a graph the file\'s record cannot make again is read on a part of the cells, and the line before the run and the result after it say of which cells it is', async t => {
  const recorded = said => ({ graph: true, record: false, uns: { neighbors: mapping({ connectivities_key: text('connectivities'), params: mapping(said) }) } });
  const usual = { method: text('umap'), metric: text('euclidean'), use_rep: text(LATENT.key), n_neighbors: number(7) };
  const cases = {
    'no record': { graph: true, record: false },
    'corrected for batches': recorded({ ...usual, bbknn: mapping({ batch_key: text('cell_type') }) }),
    'another distance': recorded({ ...usual, metric: text('cosine') }),
    'other weights': recorded({ ...usual, method: text('gauss') }),
    'the matrix itself': recorded({ ...usual, n_pcs: number(0) }),
    'a space the file does not hold': recorded({ ...usual, use_rep: text('X_gone') }),
    'arrays of several modalities': recorded({ ...usual, use_rep: mapping({ rna: text('X_pca'), adt: text('X_pca') }) }),
    'neighbors it does not say': recorded({ ...usual, n_neighbors: text('some') }),
  };
  for (const [why, dataset] of Object.entries(cases)) {
    const page = await openGroups(t, dataset);
    await page.hide('alpha');
    const price = await page.compute.priceRun('compute.leiden', {});
    assert.deepEqual([price.steps.map(step => step.method), price.inputsApart.map(({ made, line }) => [made, line])], [['leiden'], [[page.n, 'Graph of other cells']]], why);
    if (why !== 'no record') continue;
    const ran = await page.act('compute.leiden', {});
    assert.ok(ran.notes.includes(price.inputsApart[0].sentence), ran.notes.join(' '));
    // One computed beside it is not read in its place, and is not offered as the mapped one: it is of a part of the cells.
    const { notes } = await page.act('compute.neighbors', { key_added: 'part' });
    assert.deepEqual(notes, ['The next UMAP and clusters read connectivities, not part_connectivities: name part_connectivities in them to read it.']);
  }
  // The same record without what stands in the way is followed.
  const page = await openGroups(t, recorded(usual));
  await page.hide('alpha');
  assert.deepEqual(await page.first('compute.leiden', {}), [['neighbors', 'other cells']]);
});

test('on a part of the cells the highly variable genes of the file are selected again, as many in the flavor it records; with none recorded, or one the matrix cannot take, they are read and said to be of other cells', async t => {
  const n = 480;
  const genes = Array.from({ length: 40 }, (_, gene) => `gene-${gene}`);
  const { byRows } = plantedCounts(7, { rows: n, genes: genes.length });
  const chosen = Uint8Array.from(genes, (_, gene) => (gene < 12 ? 1 : 0));
  const stored = (marked, uns, value = count => count) => ({
    n, genes, X: sparse({ indptr: Int32Array.from(byRows.indptr), indices: Int32Array.from(byRows.indices), data: Float32Array.from(byRows.values, value), shape: [n, genes.length] }),
    vars: { highly_variable: array(marked, { dtype: '|b1' }) }, uns,
  });
  const flavored = { hvg: mapping({ flavor: text('seurat_v3') }) };
  const params = { n_comps: 3, use_mask: true };
  const page = await openGroups(t, stored(chosen, flavored));
  assert.deepEqual(await page.first('compute.pca', params), [], 'every cell reads the file\'s');
  await page.hide('alpha');
  assert.deepEqual(await page.first('compute.pca', params), [['highly-variable-genes', 'other cells']]);
  const made = page.readBy(await page.act('compute.pca', params), 'mask');
  assert.deepEqual([made.recipe.scope.n, made.asked.params.flavor, made.asked.params.n_top_genes], [n * 3 / 4, 'seurat_v3', 12]);

  // No flavor recorded, or one that models counts over a matrix that holds none.
  for (const dataset of [stored(chosen, {}), stored(chosen, flavored, Math.log1p)]) {
    const unsaid = await openGroups(t, dataset);
    await unsaid.hide('alpha');
    const price = await unsaid.compute.priceRun('compute.pca', params);
    assert.deepEqual([price.steps.length, price.inputsApart.map(({ line }) => line)], [1, ['Genes of other cells']]);
  }
  // A file cut to its selection marks every gene: the same whatever the cells.
  const every = await openGroups(t, stored(new Uint8Array(genes.length).fill(1), flavored));
  await every.hide('alpha');
  const same = await every.compute.priceRun('compute.pca', params);
  assert.deepEqual([same.steps.length, same.inputsApart], [1, []]);
});
