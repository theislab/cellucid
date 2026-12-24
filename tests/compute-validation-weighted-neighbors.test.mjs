/**
 * The method `weighted-neighbors`
 * (`assets/js/app/compute/methods/weighted-neighbors.js`,
 * `kernels/weighted-neighbors.js`), held to Seurat's
 * `FindMultiModalNeighbors`: each cell's weight of the genes, its neighbors
 * in the two spaces together and their distances, and to what a weight must
 * be whatever the reference: one half where both spaces are the same, and
 * the same for a cell wherever it stands.
 *
 * Reference: `tests/fixtures/analysis/seurat-proteins.json`
 * (`scripts/generate-protein-reference.R`), on cells whose neighbors
 * Seurat's search all finds.
 *
 * On a page: RNA and proteins with no latent space yet, both made first; its
 * graph is what the next layout reads.
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { WEIGHTED_NEIGHBORS_KERNEL } from '../assets/js/app/compute/kernels/weighted-neighbors.js';
import { inputsRead } from '../assets/js/app/compute/methods/lines.js';
import { keysAt } from '../assets/js/app/compute/methods/define-method.js';
import { latentSaid } from '../assets/js/app/compute/candidates.js';
import { methodOf } from '../assets/js/app/compute/methods/index.js';
import { exampleLatent } from '../assets/js/numerics/programs/neighbor-exact.js';
import { EXACT_BELOW_CELLS } from '../assets/js/numerics/programs/neighbor-search.js';
import { makeStream } from '../assets/js/numerics/rng.js';
import { openGenesOf } from './helpers/cite-state.mjs';
import { computeInline } from './helpers/compute-inline.mjs';
import { elementOf } from './helpers/compute-run.mjs';
import { openComputePage, readElement, stepsOf } from './helpers/compute-page.mjs';
import { dense, strings } from './helpers/anndata-store.mjs';

const { weightedNeighbors: REFERENCE } = JSON.parse(readFileSync(new URL('./fixtures/analysis/seurat-proteins.json', import.meta.url), 'utf8'));
const METHOD = methodOf('weighted-neighbors');

/** The method on two latent spaces, `[key, rows, columns]` each. */
function weightedOf(rna, protein, options = {}) {
  const latents = { rna, protein };
  const cells = rna[1].length / rna[2];
  const shape = { cells, latents: Object.fromEntries(Object.entries(latents).map(([space, [key, , width]]) => [space, { key, width }])) };
  const params = { ...METHOD.options.defaults(), ...options };
  const resolved = METHOD.kernel.resolve(params, shape);
  const arrays = {};
  const inputs = {};
  for (const [space, [key, values, width]] of Object.entries(latents)) {
    const [from, to] = resolved.columns[space] ?? [0, width];
    inputs[space] = { key, columns: resolved.columns[space] ?? null };
    arrays[space] = { values: Float32Array.from({ length: cells * (to - from) }, (_, at) => values[Math.floor(at / (to - from)) * width + from + (at % (to - from))]) };
  }
  const [made] = computeInline([{ method: METHOD, resolved, shape, inputs, keys: keysAt(METHOD, { params: { ...params, ...resolved.params } }).written, arrays }]);
  return { ...made, resolved };
}

/** Rows of whole numbers over 256, as the reference is written. */
const scaled = rows => ({ values: Float32Array.from(rows.flat(), value => value / 256), width: rows[0].length });
const weightsOf = (made, key = 'RNA.weight') => elementOf(made, 'obs', key).column.values;

/** Each cell's neighbors and their distances, by cell. */
function listsOf(made, key = 'wnn_distances') {
  const { indptr, indices, data } = elementOf(made, 'obsp', key).sparse;
  return Array.from({ length: indptr.length - 1 }, (_, cell) => new Map(Array.from(indices.subarray(indptr[cell], indptr[cell + 1]), (other, at) => [other, data[indptr[cell] + at]])));
}

test('weighted-neighbors is the method whose kernel this file validates', () => {
  assert.equal(METHOD.kernel, WEIGHTED_NEIGHBORS_KERNEL);
});

test('weighted-neighbors: every cell\'s weight, its neighbors and their distances are Seurat\'s, at its defaults and at fewer neighbors, candidates and columns', () => {
  const rna = scaled(REFERENCE.rna);
  const protein = scaled(REFERENCE.protein);
  for (const run of REFERENCE.runs) {
    const made = weightedOf(['X_pca', rna.values, rna.width], ['prot:X_pca', protein.values, protein.width], {
      n_neighbors: run.neighbors, n_multineighbors: run.candidates, rna_pcs: run.columns[0], protein_pcs: run.columns[1],
    });
    const words = `${run.neighbors} neighbors of ${run.candidates}`;
    // Seurat's search holds the distance to a cell's nearest as a 32-bit float, so a weight of its is that near.
    weightsOf(made).forEach((weight, cell) => assert.ok(Math.abs(weight - run.weight[cell]) <= 2e-7, `${words}, cell ${cell}: ${weight} against Seurat's ${run.weight[cell]}`));
    const lists = listsOf(made);
    lists.forEach((neighbors, cell) => {
      assert.deepEqual([...neighbors.keys()].sort((a, b) => a - b), [...run.indices[cell]].sort((a, b) => a - b), `${words}: the neighbors of cell ${cell}`);
      // Squared, as they are held: that 32-bit distance is the first thing the root of a likeness of nearly 1 shows.
      run.indices[cell].forEach((other, at) => assert.ok(Math.abs(neighbors.get(other) ** 2 - run.distances[cell][at] ** 2) <= 2e-7, `${words}, cell ${cell} to ${other}: ${neighbors.get(other)} against Seurat's ${run.distances[cell][at]}`));
    });
    // Its record names the genes' space as the one array scanpy's layouts read of it.
    const said = elementOf(made, 'uns', 'wnn').value;
    assert.deepEqual([said.connectivities_key, said.distances_key, said.params], ['wnn_connectivities', 'wnn_distances', {
      n_neighbors: run.neighbors, n_multineighbors: run.candidates, method: 'umap', metric: 'cosine', use_rep: 'X_pca', n_pcs: run.columns[0],
      protein_rep: 'prot:X_pca', protein_pcs: run.columns[1], modality_weight: 'RNA.weight',
    }], words);
    const leads = run.weight.filter(weight => weight > 0.5).length;
    assert.deepEqual([made.summary.rna_leads, made.summary.protein_leads], [leads, run.weight.length - leads]);
  }
});

test('weighted-neighbors: one space given as both weighs one half in every cell, and its neighbors are that space\'s own', () => {
  const rng = makeStream(5);
  const [cells, width] = [400, 6];
  const values = exampleLatent(rng, cells, width);
  const made = weightedOf(['X_pca', values, width], ['X_copy', values.slice(), width], { n_neighbors: 10, n_multineighbors: 60 });
  assert.ok(weightsOf(made).every(weight => weight === 0.5));
  const unit = Array.from({ length: cells }, (_, cell) => {
    const row = Array.from(values.subarray(cell * width, (cell + 1) * width));
    const length = Math.hypot(...row);
    return row.map(value => value / length);
  });
  listsOf(made).forEach((neighbors, cell) => {
    const nearest = unit.map((row, other) => [other, Math.hypot(...row.map((value, at) => value - unit[cell][at]))]).filter(([other]) => other !== cell)
      .sort((a, b) => a[1] - b[1]).slice(0, 10).map(([other]) => other);
    assert.deepEqual([...neighbors.keys()].sort((a, b) => a - b), nearest.sort((a, b) => a - b), `cell ${cell}`);
  });
});

test('weighted-neighbors: a cell without a value in one space has no weight and no neighbor, is nobody\'s, and is counted; the others are as without it', () => {
  const rng = makeStream(9);
  const [cells, wide, narrow] = [260, 5, 3];
  const rna = exampleLatent(rng, cells, wide);
  const protein = exampleLatent(rng, cells, narrow);
  const options = { n_neighbors: 8, n_multineighbors: 40, key_added: 'joined' };
  const missing = [4, 200];
  const holed = protein.slice();
  holed[missing[0] * narrow + 1] = NaN;
  holed.fill(0, missing[1] * narrow, (missing[1] + 1) * narrow);
  const made = weightedOf(['X_pca', rna, wide], ['prot:X_pca', holed, narrow], options);
  assert.equal(made.summary.left_out, 2);
  assert.match(METHOD.notes(made.summary, made.resolved.params).join('\n'), /2 cells without a value in both spaces/);
  const weights = weightsOf(made, 'joined_RNA.weight');
  assert.deepEqual(missing.map(cell => weights[cell]), [NaN, NaN]);
  const lists = listsOf(made, 'joined_distances');
  assert.ok(missing.every(cell => lists[cell].size === 0 && lists.every(list => !list.has(cell))));
  const kept = Array.from({ length: cells }, (_, cell) => cell).filter(cell => !missing.includes(cell));
  const only = (values, width) => Float32Array.from(kept.flatMap(cell => Array.from(values.subarray(cell * width, (cell + 1) * width))));
  const alone = weightedOf(['X_pca', only(rna, wide), wide], ['prot:X_pca', only(protein, narrow), narrow], options);
  assert.deepEqual(kept.map(cell => weights[cell]), Array.from(weightsOf(alone, 'joined_RNA.weight')));
});

test('weighted-neighbors: its recipe records both searches, and a seed only where one draws; what cannot be joined is refused', () => {
  const shape = (cells, rna = 30, protein = 18, keys = ['X_pca', 'prot:X_pca']) => ({ cells, latents: { rna: { key: keys[0], width: rna }, protein: { key: keys[1], width: protein } } });
  const resolve = (options, at) => WEIGHTED_NEIGHBORS_KERNEL.resolve({ ...METHOD.options.defaults(), ...options }, at);
  const small = resolve({ random_state: 4 }, shape(120));
  assert.deepEqual(small, {
    params: { n_neighbors: 20, candidates: 120, metric: 'cosine', method: 'umap', rna_dimensions: 30, protein_dimensions: 18, exact: true }, seed: null, columns: {},
  });
  const large = resolve({ random_state: 4, protein_pcs: 10 }, shape(EXACT_BELOW_CELLS));
  assert.equal(large.seed, 4);
  assert.deepEqual(large.columns, { protein: [0, 10] });
  assert.equal(large.params.exact, false);
  assert.ok(['rna', 'protein'].every(space => ['trees', 'columns_searched', 'columns_joined'].every(key => Number.isInteger(large.params[`${space}_${key}`]))));
  assert.throws(() => resolve({}, shape(900, 30, 30, ['X_pca', 'X_pca'])), { code: 'same-space' });
  assert.throws(() => resolve({ n_neighbors: 30, n_multineighbors: 20 }, shape(900)), { code: 'too-few-candidates' });
  assert.throws(() => resolve({ protein_pcs: 19 }, shape(900)), { code: 'too-few-columns' });
  for (const [code, facts] of [['same-space', { key: 'X_pca' }], ['too-few-candidates', { candidates: 20, neighbors: 30 }], ['too-few-columns', { space: 'protein', columns: 18, asked: 19 }]]) {
    assert.equal(typeof METHOD.refusals[code](facts), 'string');
  }
});

/** A page of `n` cells in three groups, each with proteins and genes of its own counted far more than the others; no latent space. */
async function openCite(t, n) {
  const panel = ['CD3', 'CD4', 'CD8a', 'CD19', 'CD14', 'IgG1_control'];
  const rng = makeStream(2);
  const planted = (width, most) => dense(Float32Array.from({ length: n * width }, (_, at) => Math.floor((Math.floor(at / width) % 3 === (at % width) % 3 ? most : 3) * rng.unit())), [n, width]);
  const genes = Array.from({ length: 60 }, (_, gene) => `g${gene}`);
  const page = await openComputePage(t, { dataset: { n, latent: false, X: planted(genes.length, 12), genes, obsm: { protein_expression: planted(panel.length, 60) }, uns: { protein_names: strings(panel) } } });
  await openGenesOf(t, page);
  return page;
}

test('weighted-neighbors on a page: no latent space yet, so PCA of the RNA and of the proteins come first in one step; the joined graph is what the next layout reads', async t => {
  const n = 420;
  const page = await openCite(t, n);
  const { act, compute, computed, state } = page;
  const outcome = await act('compute.weighted-neighbors', { n_neighbors: 10 });
  await compute.queue.whenIdle();
  const held = computed.value().results;
  assert.deepEqual(held.map(each => each.method), ['highly-variable-genes', 'pca', 'pca', 'weighted-neighbors']);
  const joined = held.at(-1);
  assert.deepEqual(joined.recipe.inputs.map(({ role, key, from }) => [role, key, from.result]), [['rna', 'rna:X_pca', held[1].id], ['protein', 'prot:X_pca', held[2].id]]);
  // The proteins' components are of their centered log ratios, without the isotype control; the mapping stays the genes'.
  assert.equal(held[2].recipe.params.totals.source, 'clr');
  assert.deepEqual(held[2].recipe.inputs.find(({ role }) => role === 'mask').without.patterns.map(({ family }) => family), ['isotype', 'hashtag']);
  assert.match(stepsOf(page.history).at(-2).at(-1), /^Computed PCA of the proteins' CLR from X of prot: 4 components of 5 proteins/);
  const { modality, knn, latent } = state.getDataMapping();
  assert.deepEqual([modality, knn, latent], ['rna', 'wnn_connectivities', 'rna:X_pca']);
  // The form calls each space by its own key where its modality goes without saying: the mapped one's, or the option's.
  assert.deepEqual([latentSaid(state, 'rna:X_pca', null), latentSaid(state, 'prot:X_pca', 'proteins'), latentSaid(state, 'prot:X_pca', null)], ['X_pca', 'X_pca', 'prot:X_pca']);
  assert.match(stepsOf(page.history).at(-1).at(-1), /^Computed weighted neighbors of rna:X_pca and prot:X_pca \(10 neighbors\): RNA leads in \d+ cells?, protein in \d+;/);
  const weights = (await readElement(page, outcome.result, 'obs', 'RNA.weight')).parts.values;
  assert.equal(weights.length, n);
  assert.ok(weights.every(weight => weight >= 0 && weight <= 1));
  assert.match(METHOD.code(joined.recipe.params, inputsRead(joined.recipe, () => undefined)), /FindMultiModalNeighbors\(object, reduction\.list = list\("pca", "apca"\)/);

  const layout = await act('compute.umap', {});
  await compute.queue.whenIdle();
  const umap = computed.value().results.find(each => each.id === layout.result);
  assert.deepEqual(umap.recipe.inputs.find(({ slot }) => slot === 'obsp')?.key, 'wnn_connectivities');
});

test('a matrix of the proteins named while the genes are mapped gives what it gives as the mapped one: the same result, by the same recipe', async t => {
  const { act, compute, computed, state } = await openCite(t, 420);
  const methods = [['compute.pca', { n_comps: 3 }], ['compute.qc-metrics', {}], ['compute.normalize-total', {}], ['compute.score-genes', { gene_list: { name: 'T cells', genes: ['CD3', 'CD4'] }, ctrl_size: 2 }]];
  const run = async (type, params) => {
    const { result } = await act(type, params);
    await compute.queue.whenIdle();
    return computed.value().results.find(each => each.id === result);
  };
  const named = [];
  for (const [type, params] of methods) named.push(await run(type, { ...params, matrix: 'prot:X' }));
  await state.applyDataMapping({ ...state.getDataMapping(), modality: 'prot', expression: 'X' }, { origin: 'user' });
  for (const [at, [type, params]] of methods.entries()) {
    const mapped = await run(type, params);
    assert.deepEqual(mapped.elements, named[at].elements, type);
    assert.equal(mapped.id, named[at].id, `${type} is made once`);
  }
});

test('weighted-neighbors where the data hold no proteins: said before anything is computed, with what to do; another space of the cells named, it runs', async t => {
  const { act, compute } = await openComputePage(t, { dataset: { n: 480 } });
  const refused = error => error.code === 'compute-not-measured' && /reads genes and surface proteins, and this dataset holds no surface proteins: open one that holds both, or name another latent space of these cells in Protein space\./.test(error.message);
  await assert.rejects(compute.priceRun('compute.weighted-neighbors', {}), refused);
  await assert.rejects(act('compute.weighted-neighbors', {}), refused);
  const outcome = await act('compute.weighted-neighbors', { protein_rep: 'X_umap_2d', n_multineighbors: 60 });
  await compute.queue.whenIdle();
  assert.equal(outcome.left_out, 0);
  assert.equal(outcome.rna_leads + outcome.protein_leads <= 480, true);
});
