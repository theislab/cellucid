/**
 * `batch-mixing` is the method whose kernel this file validates
 * (`assets/js/app/compute/kernels/batch-mixing.js`: the `lisi` program on
 * the distances of neighbors of its own), run whole through its chain:
 *
 * - **Against harmony's LISI** on Pancreas's `X_pca` (skipped where
 *   `cellucid-datasets` is not checked out): its own neighbors made first
 *   (⌊3 × 30⌋ + 1, an exact search at Pancreas's size), then each cell's
 *   index of a planted batch field and of the two cluster fields, against
 *   harmonypy's `compute_lisi` run as a black box on the same latent
 *   (`fixtures/compute/lisi-reference.json`, `scripts/generate-lisi-reference.py`).
 *   Bar: each cell within the spread scib's tolerance lets its index have
 *   (the fixture's, at float64 and float32 distances) and half a float32
 *   step beside it, every cell; the two searches stop the precision at
 *   different places inside that window.
 * - **What it answers**: the medians are numpy's `nanmedian` of the cells'
 *   indices, the scaled indices scib's; the keys are the fields'.
 * - **Before and after**: compared with a second latent space, the indices
 *   of both are those of a run on each alone, bit for bit, under the exact
 *   search and the approximate one.
 * - **Its rules**: a labeling's categories read of its codes, cells of none
 *   no category; cell types of missing values renormalised over the
 *   neighbours that have one; the refusals, in the method's words.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { BATCH_MIXING_KERNEL } from '../assets/js/app/compute/kernels/batch-mixing.js';
import { refusalSentence } from '../assets/js/app/compute/methods/define-method.js';
import { plainSentence } from '../assets/js/app/actions/targets/names.js';
import { methodOf } from '../assets/js/app/compute/methods/index.js';
import { KernelRefusal } from '../assets/js/numerics/refusal.js';
import { exampleGraph } from '../assets/js/numerics/programs/neighbor-weights.js';
import { makeStream } from '../assets/js/numerics/rng.js';
import { categorical } from './helpers/anndata-store.mjs';
import { computeInline } from './helpers/compute-inline.mjs';
import { GROUPS, loadFieldsOf, openComputePage, readElement, stepsOf } from './helpers/compute-page.mjs';
import { elementOf, resolvedMethod } from './helpers/compute-run.mjs';
import { datasetReader, readRows } from './helpers/dataset-folder.mjs';
import { exampleEntry } from './helpers/kernel-examples.mjs';

const METHOD = methodOf('batch-mixing');
const DEFAULTS = METHOD.options.defaults();
/** What float32 distances move a cell's index by, relative, beside harmony's float64 ones: the bar's last term. */
const DISTANCES_FLOAT32 = 2 ** -21;
const REFERENCE = JSON.parse(readFileSync(new URL('./fixtures/compute/lisi-reference.json', import.meta.url), 'utf8'));

/** A generator's value once every step of it ran. */
function finished(steps) {
  let step;
  do step = steps.next(); while (step.done !== true);
  return step.value;
}

/** numpy's `nanmedian`: of the values that are numbers, the middle one or the mean of the middle two. */
function nanmedian(values) {
  const held = Float64Array.from(Array.from(values).filter(value => value === value)).sort();
  const half = held.length >> 1;
  return held.length % 2 === 1 ? held[half] : (held[half - 1] + held[half]) / 2;
}

/**
 * The method run whole on `latent` as a run makes it: its own neighbors
 * first (the options it sets them with), their distances linked to it, the
 * batch field's codes and the cell types' (null: none) handed over; and,
 * with `before`, the latent space compared with (`{values, width}`).
 */
function batchMixingOn(latent, cells, width, { batch, labels = null, before = null }, options = {}) {
  const params = { ...DEFAULTS, batch_key: 'batch', label_key: labels === null ? null : 'cell_type', ...options };
  const { makes } = METHOD.inputs.find(input => input.role === 'graph');
  const passed = Object.fromEntries(['n_pcs', 'random_state'].map(key => [key, params[key]]));
  const neighbors = resolvedMethod('neighbors', { ...passed, ...makes.sets(params, cells) }, { cells, width });
  const shape = {
    cells, entriesMost: null, distances: true,
    ...(before === null ? {} : { width: before.width, compared: { key: 'X_before', against: 'X_after' } }),
  };
  const sized = { ...shape, sized: finished(BATCH_MIXING_KERNEL.sizedBy.sizes(shape, { batch, labels })) };
  const entry = resolvedMethod('batch-mixing', params, sized, { feeds: { graph: { method: 0, output: 'distances' } }, graph: neighbors.keys.distances });
  /** A latent space as the reader hands it over: the columns searched. */
  const read = ({ values, width: stored }) => ({ values: Float32Array.from({ length: cells * (params.n_pcs ?? stored) }, (_, at) => values[Math.floor(at / (params.n_pcs ?? stored)) * stored + (at % (params.n_pcs ?? stored))]) });
  const [found, made] = computeInline([
    { ...neighbors, arrays: { rep: read({ values: latent, width }) } },
    { ...entry, arrays: { batch: { codes: batch }, ...(labels === null ? {} : { labels: { codes: labels } }), ...(before === null ? {} : { compared: read(before) }) } },
  ]);
  return { made, neighbors: found, recipe: entry.resolved };
}

test('batch-mixing is the method whose kernel this file validates', () => {
  assert.equal(METHOD.kernel, BATCH_MIXING_KERNEL);
});

test('batch mixing: on Pancreas\'s X_pca through its own neighbors, each cell\'s index of a planted batch field and of two cluster fields is harmony\'s within its search\'s tolerance; the medians are numpy\'s, the scaled indices scib\'s', async t => {
  const reader = await datasetReader(t, 'pancreas.zarr');
  if (reader === null) return;
  const { cells } = REFERENCE;
  const width = 50;
  const latent = await readRows(reader, REFERENCE.latent, cells, width);
  const [batch, clusters, coarse] = REFERENCE.labelings;
  const runs = [
    { ...batchMixingOn(latent, cells, width, { batch: Int32Array.from(batch.codes), labels: Int32Array.from(clusters.codes) }), of: [batch, clusters] },
    { ...batchMixingOn(latent, cells, width, { batch: Int32Array.from(coarse.codes) }), of: [coarse] },
  ];
  let compared = 0;
  let largest = 0;
  let outsideHarmony = 0;
  for (const { made, of } of runs) {
    of.forEach((labeling, at) => {
      const ours = elementOf(made, 'obs', `${at === 0 ? 'batch' : 'cell_type'}_lisi`).column.values;
      for (let cell = 0; cell < cells; cell++) {
        const theirs = labeling.lisi[cell];
        const step = Math.abs(theirs) * 2 ** -24;
        let bar = (labeling.bar[cell] ?? 0) + step;
        const apart = Math.abs(ours[cell] - theirs);
        largest = Math.max(largest, apart / Math.abs(theirs));
        compared++;
        if (apart > bar) {
          // Harmony weighs the float64 distances, this run the float32 ones its neighbors computed (sums of 50 squared
          // differences, each within a few float32 steps of the exact, under 2^-21 relative): a cell's stop can move
          // past harmony's window by as much.
          outsideHarmony++;
          bar += Math.abs(theirs) * DISTANCES_FLOAT32;
        }
        assert.ok(apart <= bar, `${labeling.key}, cell ${cell}: ${ours[cell]} against harmony's ${theirs}, apart by more than its bar ${bar}`);
      }
    });
    // The summary: numpy's nanmedian of the cells' indices, scib's scaling by the categories the cells hold.
    const { summary } = made;
    const ilisi = elementOf(made, 'obs', 'batch_lisi').column.values;
    assert.equal(summary.cells, cells);
    assert.equal(summary.cells_lisi, cells);
    assert.equal(summary.median_ilisi, nanmedian(ilisi));
    const batches = new Set(of[0].codes).size;
    assert.equal(summary.batches, batches);
    assert.equal(summary.scaled_ilisi, (summary.median_ilisi - 1) / (batches - 1));
    if (of.length === 2) {
      const clisi = elementOf(made, 'obs', 'cell_type_lisi').column.values;
      const types = new Set(of[1].codes).size;
      assert.equal(summary.median_clisi, nanmedian(clisi));
      assert.equal(summary.scaled_clisi, (types - summary.median_clisi) / (types - 1));
    } else {
      assert.equal(summary.median_clisi, undefined, 'no cell types: no cLISI');
      assert.deepEqual(made.elements.map(element => element.key), ['batch_lisi']);
    }
    assert.deepEqual([summary.cells_few_neighbors, summary.cells_no_entropy], [0, 0]);
  }
  assert.equal(compared, 3 * cells);
  // The float32 distances move a few cells' stop past harmony's window, never far: a bar of their count.
  assert.ok(outsideHarmony <= compared / 1000, `${outsideHarmony} of ${compared} cell values outside harmony's own window`);
  t.diagnostic(`largest relative difference from harmony: ${largest.toExponential(2)} over ${compared} cell values; ${outsideHarmony} past harmony's window, within 2^-21 of it`);
});

test('batch mixing: a labeling\'s categories are read of its codes, those the cells hold counted; cell types of missing values weigh in none and the others are renormalised', () => {
  const rng = makeStream(13);
  const n = 400;
  const graph = exampleGraph(rng, { n, d: 4, k: 16 });
  const batch = Int32Array.from({ length: n }, (_, cell) => (cell % 5 === 0 ? -1 : cell % 3));
  // Cell types of which every fourth cell has none, and a category (9) held by no cell.
  const labels = Int32Array.from({ length: n }, (_, cell) => (cell % 4 === 0 ? -1 : cell % 9 === 8 ? 7 : cell % 2));
  const sized = finished(BATCH_MIXING_KERNEL.sizedBy.sizes({ cells: n }, { batch, labels }));
  assert.deepEqual(sized, { batch: { classes: 3, present: 3 }, labels: { classes: 8, present: 3 } });
  const run = () => ({
    shape: { cells: n, distances: true, entriesMost: graph.neighborsIndices.length, sized },
    inputs: {
      graph: { key: 'g', parts: { indptr: graph.neighborsIndptr, indices: graph.neighborsIndices, data: graph.neighborsDistances } },
      batch: { key: 'batch', parts: { codes: batch } },
      labels: { key: 'cell_type', parts: { codes: labels } },
    },
  });
  const [made] = computeInline([exampleEntry(METHOD, { name: 'missing', params: { batch_key: 'batch', label_key: 'cell_type', perplexity: 5 }, run })]);
  const clisi = elementOf(made, 'obs', 'cell_type_lisi').column.values;
  // Renormalised over the neighbours that have a type, every index lies between 1 and the types the cells hold.
  assert.ok(Array.from(clisi).every(value => value === -1 || (value >= 1 - 1e-6 && value <= 3 + 1e-6)), 'between 1 and the types held');
  assert.equal(made.summary.labels, 3);
  assert.equal(made.summary.batches, 3);
});

test('batch mixing compared with a second latent space: the indices of both are those of a run on each alone, bit for bit, under the exact search and the approximate one', () => {
  const PCS = 6;
  for (const [cells, exact] of [[500, true], [6000, false]]) {
    const rng = makeStream(29);
    const batch = Int32Array.from({ length: cells }, (_, cell) => cell % 3);
    const labels = Int32Array.from({ length: cells }, (_, cell) => Math.floor(cell / 7) % 4);
    /** Cells of four types on `columns` axes, the batches `apart` along one of them. */
    const planted = (columns, apart) => {
      const values = new Float32Array(cells * columns);
      for (let cell = 0; cell < cells; cell++) {
        for (let at = 0; at < columns; at++) values[cell * columns + at] = rng.unit() + rng.unit() + (at === labels[cell] ? 1.5 : 0) + (at === 4 ? apart * batch[cell] : 0);
      }
      return values;
    };
    const before = { values: planted(9, 1), width: 9 };
    const after = planted(7, 0);
    const options = { perplexity: 8, n_pcs: PCS, random_state: 11 };
    const together = batchMixingOn(after, cells, 7, { batch, labels, before }, options);
    const alone = {
      after: batchMixingOn(after, cells, 7, { batch, labels }, options),
      before: batchMixingOn(before.values, cells, before.width, { batch, labels }, options),
    };
    const valuesOf = ({ made }, key) => elementOf(made, 'obs', key).column.values;
    for (const field of ['batch', 'cell_type']) {
      assert.deepEqual(valuesOf(together, `${field}_lisi`), valuesOf(alone.after, `${field}_lisi`));
      assert.deepEqual(valuesOf(together, `${field}_lisi_before`), valuesOf(alone.before, `${field}_lisi`));
      assert.notDeepEqual(valuesOf(together, `${field}_lisi`), valuesOf(together, `${field}_lisi_before`));
    }
    const { summary } = together.made;
    for (const number of ['median_ilisi', 'scaled_ilisi', 'median_clisi', 'scaled_clisi', 'cells_lisi']) {
      assert.equal(summary[number], alone.after.made.summary[number], number);
      assert.equal(summary[`${number}_before`], alone.before.made.summary[number], `${number} before`);
    }
    assert.ok(summary.median_ilisi > summary.median_ilisi_before + 0.5, `the batches mix more after: ${summary.median_ilisi_before} to ${summary.median_ilisi}`);
    // The search in the space compared with is recorded and answered as the neighbors' own is.
    assert.deepEqual([summary.recall_before, summary.under_bar_before], [alone.before.neighbors.summary.recall_mean, alone.before.neighbors.summary.under_bar]);
    const { params, seed, columns } = together.recipe;
    assert.deepEqual([params.compare_to, params.use_rep, params.exact, params.dimensions, params.n_neighbors, seed], ['X_before', 'X_after', exact, PCS, 25, exact ? null : 11]);
    assert.deepEqual(columns, { compared: [0, PCS] });
    assert.deepEqual([alone.after.recipe.params.compare_to, alone.after.recipe.seed], [false, null]);
  }
});

test('the space measured is in view, before the one it is compared with', () => {
  const shown = METHOD.options.entries.filter(option => option.group === 'essentials').map(option => option.key);
  assert.deepEqual(shown.slice(0, 5), ['batch_key', 'label_key', 'use_rep', 'compare_to', 'perplexity']);
});

test('batch mixing says what it found in one line, and in its sentence of which spaces', () => {
  const params = { ...DEFAULTS, batch_key: 'donor', label_key: 'cell_type', compare_to: 'X_pca', use_rep: 'X_pca_harmony' };
  const outcome = { batches: 4, median_ilisi: 1.61, median_ilisi_before: 1.23, median_clisi: 1.53, median_clisi_before: 1.45 };
  assert.equal(METHOD.answer(params, outcome), 'Batches 1.23 → 1.61 of 4 · cell types 1.45 → 1.53', 'the batches beside how many there are');
  assert.equal(METHOD.answer(params, { ...outcome, median_clisi: 1.004, median_clisi_before: 1 }), 'Batches 1.23 → 1.61 of 4 · cell types 1.00 → 1.00', 'to two decimals, a whole number too');
  assert.equal(METHOD.sentence(params, outcome), 'Computed batch mixing of donor and cell_type in X_pca_harmony against X_pca (perplexity 30): median LISI, batches 1.23 → 1.61 of 4 · cell types 1.45 → 1.53');
  assert.equal(METHOD.answer(params, { batches: 2, median_ilisi: 1 }), 'Batches 1.00 of 2', 'one batch around each cell, of two');
  // Withheld from who asks for no cell's value, or not run yet.
  assert.equal(METHOD.answer(params, { cells: 3 }), null);
  assert.equal(METHOD.sentence({ ...DEFAULTS, batch_key: 'donor' }, null), 'Computed batch mixing of donor (perplexity 30)');
  assert.deepEqual(METHOD.code(params).split('\n').filter(line => line.includes('ilisi')), [
    'ilisi = scib.metrics.ilisi_graph(adata, batch_key="donor", type_="embed", use_rep="X_pca_harmony", k0=90, scale=True)',
    'ilisi_before = scib.metrics.ilisi_graph(adata, batch_key="donor", type_="embed", use_rep="X_pca", k0=90, scale=True)',
  ]);
});

test('batch mixing: refused in its method\'s words, before anything is read and once its fields\' codes are', () => {
  const shape = { cells: 100, distances: true };
  const asked = { ...DEFAULTS, batch_key: 'batch' };
  const refusedWith = (run, code) => {
    let refusal = null;
    try {
      run();
    } catch (error) {
      refusal = error;
    }
    assert.ok(refusal instanceof KernelRefusal, `refused, not ${String(refusal)}`);
    assert.equal(refusal.code, code);
    // As the person reads it: a name the sentence marks for an agent, quoted.
    return plainSentence(refusalSentence(METHOD, refusal));
  };
  assert.match(refusedWith(() => BATCH_MIXING_KERNEL.resolve(asked, { ...shape, distances: false }), 'no-distances'), /holds none beside it/);
  assert.match(refusedWith(() => BATCH_MIXING_KERNEL.resolve(asked, { ...shape, cells: 1 }), 'too-few-cells'), /1 cell/);
  assert.match(refusedWith(() => BATCH_MIXING_KERNEL.resolve({ ...asked, label_key: 'batch' }, shape), 'same-field'), /the batch field itself \("batch"\)/);
  // Each cell's neighbors hold every batch by the making of such a graph: said before its distances are looked for.
  assert.match(refusedWith(() => BATCH_MIXING_KERNEL.resolve(asked, { ...shape, distances: false, balanced: true }), 'balanced-graph'), /neighbors from every batch.*compare the pictures instead/);
  assert.match(refusedWith(() => BATCH_MIXING_KERNEL.resolve(asked, { ...shape, width: 5, compared: { key: 'X_pca', against: 'X_pca' } }), 'same-space'), /measured itself \("X_pca"\)/);
  assert.match(refusedWith(() => BATCH_MIXING_KERNEL.resolve({ ...asked, n_pcs: 9 }, { ...shape, width: 5, compared: { key: 'X_pca', against: 'X_new' } }), 'too-few-columns'), /has 5 columns, and 9 are used/);
  const resolved = BATCH_MIXING_KERNEL.resolve({ ...asked, label_key: 'cell_type' }, shape);
  const sizedAt = (batch, labels) => ({ ...shape, sized: { batch, labels } });
  assert.match(refusedWith(() => BATCH_MIXING_KERNEL.chain(resolved, sizedAt({ classes: 4, present: 1 }, { classes: 3, present: 3 })), 'one-batch'), /holds 1 category among these cells/);
  assert.match(refusedWith(() => BATCH_MIXING_KERNEL.chain(resolved, sizedAt({ classes: 2, present: 2 }, { classes: 3, present: 0 })), 'one-label'), /hold 0 categories among these cells/);
  // No cell has a neighbour of a batch: the program refuses once it ran, by the labeling's role.
  const graph = { neighborsIndptr: Int32Array.of(0, 2, 4, 6), neighborsIndices: Int32Array.of(1, 2, 0, 2, 0, 1), neighborsDistances: Float32Array.of(1, 2, 1, 3, 2, 3) };
  const run = () => ({
    shape: { cells: 3, distances: true, entriesMost: 6, sized: { batch: { classes: 2, present: 2 }, labels: null } },
    inputs: { graph: { key: 'g', parts: { indptr: graph.neighborsIndptr, indices: graph.neighborsIndices, data: graph.neighborsDistances } }, batch: { key: 'batch', parts: { codes: Int32Array.of(-1, -1, -1) } }, labels: { key: null, parts: {} } },
  });
  assert.match(refusedWith(() => computeInline([exampleEntry(METHOD, { name: 'none', params: { batch_key: 'batch', perplexity: 1.5 }, run })]), 'lisi-none'), /No cell has a neighbor of any category of the batch field/);
});

test('batch mixing on a page: its own neighbors made first and read again, both fields\' categories sized from their codes, the indices landed under their fields\' names', async t => {
  const page = await openComputePage(t, { dataset: { labels: true } });
  const { n } = page;
  for (const [key, categories, codeOf] of [['cell_type', [...GROUPS], cell => cell % GROUPS.length], ['leiden', ['0', '1'], cell => cell % 2]]) {
    const field = page.state.obsData.fields.find(each => (each._originalKey ?? each.key) === key);
    Object.assign(field, { categories, codes: Uint8Array.from({ length: n }, (_, cell) => codeOf(cell)), loaded: true });
  }
  const outcome = await page.act('compute.batch-mixing', { batch_key: 'leiden', label_key: 'cell_type', perplexity: 10 });
  await page.compute.queue.whenIdle();
  assert.deepEqual(stepsOf(page.history).map(([, , type]) => type), ['compute.neighbors', 'compute.batch-mixing']);
  assert.deepEqual(outcome.arrays, [{ slot: 'obs', key: 'leiden_lisi' }, { slot: 'obs', key: 'cell_type_lisi' }]);
  assert.deepEqual([outcome.batches, outcome.labels], [2, GROUPS.length]);
  const ilisi = (await readElement(page, outcome.result, 'obs', 'leiden_lisi')).parts.values;
  assert.equal(outcome.median_ilisi, nanmedian(ilisi));
  // The same neighbors read again by a run of the batch field alone: one more step.
  await page.act('compute.batch-mixing', { batch_key: 'leiden', perplexity: 10, key_added: 'alone' });
  await page.compute.queue.whenIdle();
  assert.equal(stepsOf(page.history).length, 3);
  // One field as both is refused in its words.
  await assert.rejects(page.act('compute.batch-mixing', { batch_key: 'leiden', label_key: 'leiden' }), { code: 'kernel-refused', message: plainSentence(METHOD.refusals['same-field']({ field: 'leiden' })) });
});

test('batch mixing on a page: cells of no batch and cells of no type are of no category, and the scaled indices divide by the categories there are', async t => {
  const n = 480;
  const page = await openComputePage(t, { dataset: {
    n, categorical: false,
    obs: {
      batch: categorical(Int8Array.from({ length: n }, (_, cell) => (cell % 10 === 1 ? -1 : cell % 3)), ['b0', 'b1', 'b2']),
      type: categorical(Int8Array.from({ length: n }, (_, cell) => (cell % 7 === 2 ? -1 : cell % 2)), ['t0', 't1']),
    },
  } });
  loadFieldsOf(t, page);
  const { batches, labels, median_ilisi, scaled_ilisi, median_clisi, scaled_clisi } = await page.act('compute.batch-mixing', { batch_key: 'batch', label_key: 'type', perplexity: 10 });
  await page.compute.queue.whenIdle();
  assert.deepEqual({ batches, labels, scaled_ilisi, scaled_clisi }, { batches: 3, labels: 2, scaled_ilisi: (median_ilisi - 1) / 2, scaled_clisi: 2 - median_clisi });
});
