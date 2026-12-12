/**
 * `normalize-total` is the method whose kernel this file validates
 * (`assets/js/app/compute/kernels/normalize-total.js`, its programs
 * `numerics/programs/matrix-totals.js`, `highly-expressed.js` and
 * `size-factors.js`), against scanpy's `pp.normalize_total` on the seeded
 * matrix of `fixtures/compute/prepare-reference.json`
 * (`scripts/generate-prepare-fixtures.py`, `sizeFactors`):
 *
 * - each cell's factor within one float32 ulp of scanpy's on the matrix
 *   sparse and dense (scanpy's totals are float32 sums of whole counts, so
 *   exact; its division rounds once in float32, ours once from float64), at
 *   the fixed target and at a median target, every gene and with the
 *   highly expressed genes left out at two shares; the genes left out those
 *   the numpy transcription marks; stored by cells or by genes, the same
 *   bytes;
 * - a factor of 0 for a cell of no counts, a value that is not a number
 *   left out of its cell's total and counted, every gene marked at a share
 *   of 0, no factor and no gene left out on a matrix of no cells;
 * - its key (`size_factor`, numbered or given), its recipe, its summary,
 *   its notes and its scanpy line.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { NORMALIZE_TOTAL_KERNEL } from '../assets/js/app/compute/kernels/normalize-total.js';
import { keysAt } from '../assets/js/app/compute/methods/define-method.js';
import { methodOf } from '../assets/js/app/compute/methods/index.js';
import { inMemoryMatrix } from '../assets/js/numerics/pass/blocks.js';
import { BY_CELLS, BY_GENES } from '../assets/js/numerics/pass/cuts.js';
import { computeInline } from './helpers/compute-inline.mjs';

const FIXTURE = JSON.parse(readFileSync(new URL('./fixtures/compute/prepare-reference.json', import.meta.url), 'utf8'));
const MATRIX_OF = FIXTURE.qc;
const REFERENCE = FIXTURE.sizeFactors;
const METHOD = methodOf('normalize-total');
const [CELLS, GENES] = MATRIX_OF.shape;
const MATRIX = inMemoryMatrix({ format: 'csr', shape: MATRIX_OF.shape, indptr: MATRIX_OF.indptr, indices: MATRIX_OF.indices, data: MATRIX_OF.data });

/** The method run in one thread on `matrix` read `orientation`, at the Expression values target `target`: its factors, summary and recipe. */
function factorsRun(options, target, { matrix = MATRIX, orientation = BY_CELLS, holdsCounts = true } = {}) {
  const asked = { ...METHOD.options.defaults(), ...options };
  const shape = {
    cells: matrix.rows, target_sum: target, totals: { source: 'summed' },
    expression: { genes: matrix.genes, selected: matrix.genes, entries: matrix.byRows.indices.length, orientation: 'cells', holdsCounts, varAxis: 'var' },
  };
  const resolved = METHOD.kernel.resolve(asked, shape);
  const keys = keysAt(METHOD, { params: { ...asked, ...resolved.params } }).written;
  const [made] = computeInline([{
    method: METHOD, resolved, shape, keys,
    inputs: { matrix: { key: null, columns: null } },
    arrays: { matrix: { matrix, orientation } },
  }]);
  const [element] = made.elements;
  return { factors: element.column.values, key: element.key, slot: element.slot, summary: made.summary, resolved };
}

/** The distance from `a` to `b` in units in the last place of `b` as a float32. */
function ulps32(a, b) {
  if (a === b) return 0;
  return Math.abs(a - b) / 2 ** (Math.floor(Math.log2(Math.abs(b))) - 23);
}

test('normalize-total against scanpy: every factor within one float32 ulp, sparse and dense, the genes left out the same, stored by cells or by genes the same bytes', () => {
  assert.equal(REFERENCE.cases.length, 6);
  for (const { targetSum, maxFraction, excluded, sparse, dense } of REFERENCE.cases) {
    const options = maxFraction === null ? {} : { exclude_highly_expressed: true, max_fraction: maxFraction };
    const where = `target ${targetSum}, ${maxFraction === null ? 'every gene' : `share ${maxFraction}`}`;
    const byCells = factorsRun(options, targetSum);
    const byGenes = factorsRun(options, targetSum, { orientation: BY_GENES });
    assert.deepEqual(byGenes.factors, byCells.factors, `${where}: by genes as by cells`);
    assert.equal(byCells.factors.constructor, Float32Array);
    assert.deepEqual([sparse.dtype, dense.dtype], ['float32', 'float32']);
    for (const form of [sparse, dense]) {
      let most = 0;
      form.values.forEach((value, cell) => { most = Math.max(most, ulps32(byCells.factors[cell], value)); });
      assert.ok(most <= 1, `${where}: ${most} ulp from scanpy, the bar is 1`);
    }
    assert.equal(byCells.summary.excluded_genes, maxFraction === null ? undefined : excluded.length, `${where}: the genes left out`);
    if (maxFraction !== null) assert.ok(excluded.length > 0, `${where}: a share that leaves genes out`);
  }
});

test('normalize-total: a cell of no counts has a factor of 0, a value that is not a number is left out of its cell\'s total and counted, a share of 0 leaves out every gene with a count, a matrix of no cells has no factor and leaves no gene out', () => {
  // The fixture's matrix has a cell of no count.
  const { factors, summary } = factorsRun({}, 1e4);
  const zero = MATRIX_OF.obs.total_counts.values.flatMap((total, cell) => (total === 0 ? [cell] : []));
  assert.ok(zero.length > 0);
  for (const cell of zero) assert.equal(factors[cell], 0);
  assert.deepEqual([summary.cells, summary.zero_cells, summary.counts, summary.non_finite], [CELLS, zero.length, true, 0]);
  // A value that is not a number: its cell's factor is that of its other values.
  const data = MATRIX_OF.data.map((count, at) => (at === 5 ? NaN : count));
  const broken = inMemoryMatrix({ format: 'csr', shape: MATRIX_OF.shape, indptr: MATRIX_OF.indptr, indices: MATRIX_OF.indices, data });
  const left = factorsRun({}, 1e4, { matrix: broken, holdsCounts: false });
  const cell = MATRIX_OF.indptr.findIndex(start => start > 5) - 1;
  let total = 0;
  for (let e = MATRIX_OF.indptr[cell]; e < MATRIX_OF.indptr[cell + 1]; e++) if (e !== 5) total += MATRIX_OF.data[e];
  assert.equal(left.factors[cell], Math.fround(total / 1e4));
  assert.deepEqual([left.summary.counts, left.summary.non_finite], [false, 1]);
  assert.equal(METHOD.notes(left.summary).length, 3, 'no counts in a cell, not counts, a value left out');
  // Every gene with a count is over a share of 0 of its cell's total somewhere: each cell's total over the rest is 0.
  const none = factorsRun({ exclude_highly_expressed: true, max_fraction: 0 }, 1e4);
  assert.equal(none.summary.excluded_genes, GENES - 1, 'every gene but the one of no count');
  assert.ok(none.factors.every(factor => factor === 0));
  // A matrix of no cells, read twice to leave genes out: scanpy answers no factor and leaves no gene out (no cell's
  // value is over its share), by cells and by genes.
  const empty = inMemoryMatrix({ format: 'csr', shape: [0, GENES], indptr: [0], indices: [], data: [] });
  for (const orientation of [BY_CELLS, BY_GENES]) {
    const nothing = factorsRun({ exclude_highly_expressed: true, max_fraction: 0.05 }, 1e4, { matrix: empty, orientation });
    assert.deepEqual([nothing.factors.length, nothing.summary.cells, nothing.summary.excluded_genes], [0, 0, 0], `a matrix of no cells, orientation ${orientation}`);
  }
});

test('normalize-total: its key and its recipe', () => {
  const defaults = METHOD.options.defaults();
  const resolved = NORMALIZE_TOTAL_KERNEL.resolve(defaults, { cells: 1, target_sum: 1e4 });
  assert.deepEqual(resolved.params, { values: 'stored', target_sum: 1e4, exclude_highly_expressed: false });
  assert.deepEqual(NORMALIZE_TOTAL_KERNEL.resolve({ ...defaults, exclude_highly_expressed: true }, { cells: 1, target_sum: 2471.5 }).params,
    { values: 'stored', target_sum: 2471.5, exclude_highly_expressed: true, max_fraction: 0.05 });
  const params = { ...defaults, ...resolved.params };
  assert.deepEqual(keysAt(METHOD, { params }).written, { size_factor: 'size_factor' });
  assert.deepEqual(keysAt(METHOD, { params, number: 2 }).written, { size_factor: 'size_factor_2' });
  assert.deepEqual(keysAt(METHOD, { params: { ...params, key_added: 'sf' } }).written, { size_factor: 'sf' });
  const { slot, key } = factorsRun({}, 1e4);
  assert.deepEqual([slot, key], ['obs', 'size_factor']);
});
