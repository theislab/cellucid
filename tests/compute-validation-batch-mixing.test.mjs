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
 * - **Its rules**: a labeling's categories read of its codes; cell types of
 *   missing values renormalised over the neighbours that have one; the
 *   refusals, in the method's words.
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
import { computeInline } from './helpers/compute-inline.mjs';
import { GROUPS, openComputePage, readElement, stepsOf } from './helpers/compute-page.mjs';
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
 * batch field's codes and the cell types' (null: none) handed over.
 */
function batchMixingOn(latent, cells, width, { batch, labels = null }, options = {}) {
  const params = { ...DEFAULTS, batch_key: 'batch', label_key: labels === null ? null : 'cell_type', ...options };
  const sets = METHOD.inputs.find(input => input.role === 'graph').makes.sets(params, cells);
  const neighbors = resolvedMethod('neighbors', sets, { cells, width });
  const shape = { cells, entriesMost: null, distances: true };
  const sized = { ...shape, sized: finished(BATCH_MIXING_KERNEL.sizedBy.sizes(shape, { batch, labels })) };
  const entry = resolvedMethod('batch-mixing', params, sized, { feeds: { graph: { method: 0, output: 'distances' } }, graph: neighbors.keys.distances });
  const arrays = { rep: { values: latent } };
  const [, made] = computeInline([{ ...neighbors, arrays }, { ...entry, arrays: { batch: { codes: batch }, ...(labels === null ? {} : { labels: { codes: labels } }) } }]);
  return { made };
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
  assert.match(refusedWith(() => BATCH_MIXING_KERNEL.resolve(asked, { ...shape, cells: 1 }), 'too-few-cells'), /there is 1 cell\./);
  assert.match(refusedWith(() => BATCH_MIXING_KERNEL.resolve({ ...asked, label_key: 'batch' }, shape), 'same-field'), /the batch field itself \("batch"\)/);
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
    Object.assign(field, { categories, codes: Int8Array.from({ length: n }, (_, cell) => codeOf(cell)), loaded: true });
  }
  const outcome = await page.act('compute.batch-mixing', { batch_key: 'leiden', label_key: 'cell_type', perplexity: 10 });
  await page.compute.queue.whenIdle();
  assert.deepEqual(stepsOf(page.history).map(([label]) => label.split(' ').slice(0, 2).join(' ')), ['Computed neighbors', 'Computed batch']);
  assert.deepEqual(outcome.arrays, [{ slot: 'obs', key: 'leiden_lisi' }, { slot: 'obs', key: 'cell_type_lisi' }]);
  assert.deepEqual([outcome.batches, outcome.labels], [2, GROUPS.length]);
  const ilisi = (await readElement(page, outcome.result, 'obs', 'leiden_lisi')).parts.values;
  assert.equal(outcome.median_ilisi, nanmedian(ilisi));
  // The same neighbors read again by a run of the batch field alone: one more step.
  await page.act('compute.batch-mixing', { batch_key: 'leiden', perplexity: 10, key_added: 'alone' });
  await page.compute.queue.whenIdle();
  assert.equal(stepsOf(page.history).length, 3);
  // One field as both is refused in its words.
  await assert.rejects(page.act('compute.batch-mixing', { batch_key: 'leiden', label_key: 'leiden' }), error => error.message === plainSentence(METHOD.refusals['same-field']({ field: 'leiden' })));
});
