/**
 * The method `harmony` (`assets/js/app/compute/methods/harmony.js`,
 * `kernels/harmony.js`), run whole with its defaults on real cells and held
 * to harmonypy (2.1.0), as far as harmonypy agrees with itself: Harmony
 * draws at random, so five seeds of harmonypy are the reference, and a run
 * of ours must be one more of them: as many of each cell's nearest cells
 * kept, the batches as well mixed and the cell types as far apart (LISI),
 * as many iterations. The draws go by a cell's place, so the same cells in
 * another order are one more seed again, as they are to harmonypy. On the
 * Pancreas, whose cells were moved apart by planted batches, the move must go
 * and the cell types stay. What the program computes is held to its statement
 * cell by cell in `numerics-harmony.test.mjs`, and across executors in
 * `numerics-programs.test.mjs`.
 *
 * Beside it: what a run writes and says, a price's view of the batches
 * before their codes are read, and the refusals in the method's words.
 *
 * References: `tests/fixtures/compute/integration-reference/`
 * (`scripts/generate-integration-reference.py`).
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { plainSentence } from '../assets/js/app/actions/targets/names.js';
import { refusalSentence } from '../assets/js/app/compute/methods/define-method.js';
import { HARMONY } from '../assets/js/app/compute/methods/harmony.js';
import { exampleLatent } from '../assets/js/numerics/programs/neighbor-exact.js';
import { makeStream } from '../assets/js/numerics/rng.js';
import { computeInline } from './helpers/compute-inline.mjs';
import { elementOf, runOnLatent } from './helpers/compute-run.mjs';
import { datasetReader, readRows } from './helpers/dataset-folder.mjs';
import { lisiOf } from './helpers/graph-references.mjs';
import { INTEGRATION_REFERENCE, integrationArray, movedPancreas } from './helpers/integration-reference.mjs';
import { exampleEntry } from './helpers/kernel-examples.mjs';
import { shuffled } from './helpers/properties.mjs';

const { samples, latents } = INTEGRATION_REFERENCE.harmony;

/** What a seed more may add to the spread of harmonypy's five: to the share of nearest cells kept, and to a median LISI. */
const KEPT_BAR = 0.01;
const LISI_BAR = 0.03;
/** The most the cell types of cells moved apart and corrected may mix beyond those of the cells never moved. */
const TYPES_BAR = 0.02;

/** A latent space with its batch fields (`{key, codes, categories}`), sized as a plan sizes it. */
function shapeOf(cells, width, fields) {
  const labelings = Object.fromEntries(fields.map(({ key, categories }, at) => [`batch.${at}`, { key, categories: categories.length }]));
  const shape = { cells, width, labelings };
  const sizes = HARMONY.kernel.sizedBy.sizes(shape, { batch: fields.map(({ codes }) => codes) }, { batch: fields.map(({ categories }) => categories) });
  let step;
  do step = sizes.next(); while (step.done !== true);
  return { ...shape, sized: step.value };
}

/** The method run on a latent space whose cells are of the batches of `fields`. */
function harmonyOf(values, fields, options = {}) {
  const cells = fields[0].codes.length;
  const width = values.length / cells;
  const entry = exampleEntry(HARMONY, {
    params: { batch_key: fields.map(({ key }) => key), ...options },
    run: () => ({
      shape: shapeOf(cells, width, fields),
      inputs: {
        rep: { key: 'X_pca', parts: { values } },
        ...Object.fromEntries(fields.map(({ key, codes, categories }, at) => [`batch.${at}`, { key, parts: { codes }, answers: { codes: { categories } } }])),
      },
    }),
  });
  const [made] = computeInline([entry]);
  return { ...made, params: entry.resolved.params, corrected: elementOf(made, 'obsm', 'X_pca_harmony').array.values, record: elementOf(made, 'uns', 'harmony').value };
}

/** The `count` nearest other cells of every `every`th cell. */
function nearestOf(latent, width, { every, count }) {
  const cells = latent.length / width;
  const distance = new Float64Array(cells);
  return Array.from({ length: Math.ceil(cells / every) }, (_, at) => {
    const cell = at * every;
    for (let other = 0; other < cells; other++) {
      let square = 0;
      for (let j = 0; j < width; j++) square += (latent[cell * width + j] - latent[other * width + j]) ** 2;
      distance[other] = other === cell ? Infinity : square;
    }
    return new Set(Array.from(distance.keys()).sort((a, b) => distance[a] - distance[b]).slice(0, count));
  });
}

/** numpy's `median`. */
function median(values) {
  const held = Float64Array.from(values).sort();
  const half = held.length >> 1;
  return held.length % 2 === 1 ? held[half] : (held[half - 1] + held[half]) / 2;
}

/** The median LISI of the batches and of the cell types over each cell's neighbors in a latent space. */
function lisiIn(latent, width, perplexity, batch, types) {
  const { made: [neighbors] } = runOnLatent(latent, width, [], { n_neighbors: 3 * perplexity + 1 });
  const { indptr, indices, data } = elementOf(neighbors, 'obsp', 'distances').sparse;
  const classes = [batch, types].map(codes => Math.max(...new Set(codes)) + 1);
  const { lisi } = lisiOf({ neighborsIndptr: indptr, neighborsIndices: indices, neighborsDistances: data }, perplexity, classes, Int32Array.of(...batch, ...types));
  return { batch: median(lisi.subarray(0, batch.length)), types: median(lisi.subarray(batch.length)) };
}

/** The method run with the cells in the order given, its corrected rows as the cells are stored. */
function harmonyInOrder(order, latent, width, batch) {
  const rows = order.flatMap(cell => Array.from(latent.subarray(cell * width, (cell + 1) * width)));
  const made = harmonyOf(Float32Array.from(rows), [{ ...batch, codes: Int32Array.from(order, cell => batch.codes[cell]) }]);
  const corrected = new Float32Array(latent.length);
  order.forEach((cell, at) => corrected.set(made.corrected.subarray(at * width, (at + 1) * width), cell * width));
  return { ...made, corrected };
}

/** Hold a run of ours on a sample's cells, as stored or in another `order`, to harmonypy's five; answers its LISI. */
function assertOneMoreSeed(sample, latent, batch, types, order = null) {
  const { components: width, seeds, kept, nearestOf: rows, perplexity } = sample;
  const { corrected, summary, params } = order === null ? harmonyOf(latent, [batch]) : harmonyInOrder(order, latent, width, batch);
  assert.equal(params.nclust, sample.clusters, 'the usual clusters are harmonypy\'s');
  const iterations = seeds.map(run => run.iterations);
  assert.ok(summary.settled && Math.min(...iterations) <= summary.iterations && summary.iterations <= Math.max(...iterations), `${summary.iterations} iterations, harmonypy's took ${iterations.join(', ')}`);

  const ours = nearestOf(corrected, width, rows);
  for (const run of seeds) {
    const theirs = integrationArray(run.nearest);
    let shared = 0;
    ours.forEach((near, at) => {
      for (const other of theirs.subarray(at * rows.count, (at + 1) * rows.count)) if (near.has(other)) shared++;
    });
    const share = shared / theirs.length;
    assert.ok(share >= kept.least - KEPT_BAR, `${share} of the nearest cells are those of harmonypy's seed ${run.seed}; two of its own share ${kept.least} at the least`);
  }

  const mixed = lisiIn(corrected, width, perplexity, batch.codes, types);
  for (const of of ['batch', 'types']) {
    const theirs = seeds.map(run => run.lisi[of]);
    assert.ok(mixed[of] >= Math.min(...theirs) - LISI_BAR && mixed[of] <= Math.max(...theirs) + LISI_BAR, `the median LISI of the ${of} is ${mixed[of]}, harmonypy's ${Math.min(...theirs)} to ${Math.max(...theirs)}`);
  }
  return mixed;
}

/** A sample's latent space, its batches and the codes of its cell types. */
function cellsOf(sample) {
  const { latent, batches, types } = latents[sample.latent];
  const { key, codes, categories } = batches[sample.batch];
  return { latent: integrationArray(latent), batch: { key, codes: integrationArray(codes), categories }, types: integrationArray(types.codes) };
}

for (const [name, sample] of Object.entries(samples).filter(([, { latent }]) => Object.hasOwn(latents, latent))) {
  test(`harmony on the cells of "${name}" is one more seed of harmonypy: iterations, nearest cells kept, batches and cell types mixed`, () => {
    const { latent, batch, types } = cellsOf(sample);
    assertOneMoreSeed(sample, latent, batch, types);
  });
}

test('harmony on the same cells in another order is one more seed of harmonypy too', () => {
  // The sample harmonypy's seeds agree on least.
  const sample = samples['heart-donor'];
  const { latent, batch, types } = cellsOf(sample);
  assertOneMoreSeed(sample, latent, batch, types, Array.from(shuffled(makeStream(1), types.length)));
});

test('harmony on the Pancreas\'s cells moved apart batch by batch: the move goes, as with harmonypy, and the cell types stay as far apart as they were', async t => {
  const reader = await datasetReader(t, 'pancreas.zarr');
  if (reader === null) return;
  const sample = samples['pancreas-moved'];
  const { components, codes, levels, types } = INTEGRATION_REFERENCE.pancreas;
  const batch = integrationArray(codes);
  const latent = movedPancreas(await readRows(reader, 'X_pca', batch.length, components));
  const categories = Array.from({ length: levels }, (_, at) => `batch ${at}`);
  const mixed = assertOneMoreSeed(sample, latent, { key: 'moved', codes: batch, categories }, integrationArray(types.codes));
  assert.ok(mixed.types <= sample.unmoved.types + TYPES_BAR, `the cell types mix at ${mixed.types}, before the move at ${sample.unmoved.types}`);
  assert.ok(mixed.batch >= sample.unmoved.batch - LISI_BAR, `the batches mix at ${mixed.batch}, before the move at ${sample.unmoved.batch}`);
});

/** 900 cells of three donors, each of one condition, a fourth donor of one cell and a category of none; donors lie apart. */
function donorsApart() {
  const width = 5;
  const donor = Int32Array.from({ length: 900 }, (_, cell) => (cell === 0 ? 3 : cell % 3));
  const values = exampleLatent(makeStream(4), donor.length, width).map((value, at) => value + donor[Math.floor(at / width)]);
  return {
    values, width,
    donor: { key: 'donor', codes: donor, categories: ['ann', 'bea', 'cai', 'dee', 'eve'] },
    condition: { key: 'condition', codes: donor.map(code => code % 2), categories: ['control', 'treated'] },
  };
}

test('harmony: a result answers its numbers, its record says each batch and what the run was asked, and its notes what not to rely on', () => {
  const { values, width, donor, condition } = donorsApart();
  const blank = values.slice();
  blank[7 * width] = NaN;
  const { corrected, record, summary, params } = harmonyOf(blank, [donor], { max_iter_harmony: 2, epsilon_harmony: 0 });
  assert.deepEqual(summary, { ...summary, cells: 899, columns: width, batches: 4, clusters: 30, iterations: 2, settled: false, fields_of_one: 0, batches_of_one: 1, non_finite: 1 });
  assert.deepEqual(Object.keys(summary), HARMONY.summary.map(entry => entry.key));
  assert.ok(corrected.subarray(7 * width, 8 * width).every(Number.isNaN), 'a cell left out has no corrected row');
  assert.ok(corrected.every((value, at) => Number.isNaN(value) === (Math.floor(at / width) === 7)), 'every other cell has one');

  // What the stop is decided by, of the objective the record keeps.
  assert.equal(record.objective.length, 3);
  summary.improvement_by_iteration.forEach((value, at) => assert.equal(value, (100 * (record.objective[at] - record.objective[at + 1])) / Math.abs(record.objective[at])));

  // A batch's distance is of the spread: every cell's together, weighed by the cells, are the run's.
  const { batches } = record;
  assert.deepEqual({ name: batches.name, cells: Array.from(batches.cells) }, { name: ['ann', 'bea', 'cai', 'dee'], cells: [299, 299, 300, 1] });
  const weighed = batches.moved.reduce((sum, moved, at) => sum + moved * batches.cells[at], 0) / 899;
  assert.ok(Math.abs(weighed - summary.moved) < 1e-12 && summary.moved > 0);

  // The record holds what harmonypy would be asked, by its names: the penalty as given, or how it is estimated.
  assert.deepEqual(record.params, {
    batch_key: ['donor'], use_rep: 'X_pca', theta: 2, nclust: 30, sigma: 0.1, max_iter_harmony: 2, epsilon_harmony: 0,
    alpha: 0.2, tau: 0, block_size: 0.05, max_iter_kmeans: 4, batch_prop_cutoff: 1e-5, random_state: 0,
  });
  assert.deepEqual(HARMONY.notes(summary), [
    'Stopped after 2 iterations, the most asked for, before it settled: more (Iterations, at most) may move the batches further.',
    '1 batch holds a single cell, which says little about how its batch differs: where that cell lies now should not be relied on.',
    '1 cell with a latent value that is not finite has no corrected values.',
  ]);

  // Cells that are all at one point have nowhere to move, and a fit of nothing cannot improve.
  const still = harmonyOf(new Float32Array(24).fill(1), [{ key: 'donor', codes: Int32Array.from({ length: 12 }, (_, cell) => cell % 2), categories: ['ann', 'bea'] }], { theta: 0 });
  assert.deepEqual([still.summary.moved, still.summary.settled, still.summary.improvement_by_iteration], [0, true, [0]]);
  assert.ok(still.corrected.every(value => value === 1));

  const both = harmonyOf(values, [donor, condition], { lamb: 1, nclust: 4 });
  assert.deepEqual(both.record.batches.field, ['donor', 'donor', 'donor', 'donor', 'condition', 'condition']);
  assert.equal(both.summary.batches, 4, 'each donor is of one condition, so its cells are one batch');
  assert.deepEqual([both.record.params.lamb, both.record.params.alpha, params.nclust, both.params.nclust], [1, undefined, 30, 4]);
  assert.deepEqual(HARMONY.notes(both.summary).length, 1, 'it settled, and every cell has its row');
});

test('harmony: the batches a field holds among the cells decide its tables, a category of no cell or a field nested in another adding none', () => {
  const { values, width, donor, condition } = donorsApart();
  const { sized } = shapeOf(donor.codes.length, width, [donor, condition]);
  assert.equal(sized.combinations, 4, 'each donor is of one condition');
  assert.deepEqual(Array.from(sized.codes.subarray(0, 6)), [3, 1, 1, 1, 2, 0], 'a cell\'s batches side by side');
  const { params: resolved } = harmonyOf(values, [donor, condition], { max_iter_harmony: 1 });
  const stepOf = shape => HARMONY.kernel.chain({ params: resolved, seed: 0 }, shape).steps[0].params;
  const shape = shapeOf(donor.codes.length, width, [donor, condition]);
  assert.deepEqual([stepOf(shape).levels, stepOf(shape).combinations], [[4, 2], 4]);
  // Before the codes are read, a price takes every category.
  assert.deepEqual([stepOf({ ...shape, sized: null }).levels, stepOf({ ...shape, sized: null }).combinations], [[5, 2], 5]);
  // The gap in the field's codes moves no byte.
  const dense = { ...donor, codes: donor.codes, categories: donor.categories.slice(0, 4) };
  const spread = { ...donor, codes: donor.codes.map(code => 2 * code), categories: ['ann', '-', 'bea', '-', 'cai', '-', 'dee'] };
  const [one, other] = [dense, spread].map(field => harmonyOf(values, [field]));
  assert.deepEqual([one.corrected, one.record, one.summary], [other.corrected, other.record, other.summary]);
});

test('harmony refuses what leaves nothing to correct, in words that name the field', () => {
  const { values, width, donor, condition } = donorsApart();
  const refused = (run, sentence) => assert.throws(run, error => {
    assert.equal(error.name, 'KernelRefusal');
    assert.equal(plainSentence(refusalSentence(HARMONY, error)), sentence);
    return true;
  });
  const without = { ...donor, codes: donor.codes.map((code, cell) => (cell < 12 ? -1 : code)) };
  refused(() => harmonyOf(values, [condition, without]), '12 cells have no batch in "donor": leave them out (Cells, the categories of "donor"), or choose a field that names a batch for every cell.');
  const alike = field => ({ ...field, codes: field.codes.map(() => 1) });
  refused(() => harmonyOf(values, [alike(donor), alike(condition)]), 'All of these cells are of one batch, "bea" of "donor", "treated" of "condition": there is nothing to correct. Choose cells of two batches or more, or another batch field.');
  // One field of two batches is enough.
  const { summary } = harmonyOf(values, [alike(donor), condition], { epsilon_harmony: 1 });
  assert.deepEqual({ batches: summary.batches, fields_of_one: summary.fields_of_one }, { batches: 2, fields_of_one: 1 });
  assert.deepEqual(HARMONY.notes(summary), ['1 batch field holds a single batch among these cells, so nothing was corrected for it.']);
  const only = values.map((value, at) => (Math.floor(at / width) === 0 ? NaN : value));
  refused(() => harmonyOf(only, [{ ...donor, codes: donor.codes.map((_, cell) => (cell === 0 ? 0 : 1)) }]), 'Once the cells with a latent value that is not finite are left out, the 899 cells that remain are of one batch: there is nothing to correct. Choose another latent space, or cells of two batches or more.');
  refused(() => harmonyOf(values.map(() => NaN), [donor]), 'None of the 900 cells has a latent row of finite values, so there is nothing to correct: choose another latent space.');
  refused(() => harmonyOf(values, [donor], { nclust: 901 }), '901 clusters for 900 cells with a latent row of finite values are more than there are cells: ask for fewer (Clusters), or choose more cells.');
});
