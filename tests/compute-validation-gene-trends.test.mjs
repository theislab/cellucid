/**
 * Gene trends' program (`assets/js/numerics/programs/gene-trends-pass.js`)
 * and the method `gene-trends` that runs it
 * (`assets/js/app/compute/kernels/gene-trends.js`), held to the definition
 * and to what a pancreas development is known to do:
 *
 * - **Planted trends**: genes whose value is a line of the pseudotime's
 *   bin centre are recovered exactly (1e-12) with strength 1, in one
 *   lineage and in several weighed by fates, read by cells and by genes in
 *   the same bytes; a gene with no trend has a strength near 0.
 * - **The definition, computed here**: each bin's weighted mean, the local
 *   regression with the bins' weights as prior weights
 *   (`numerics/loess.js`), the strength as `1 − Σ w·(x − t)² / Σ w·(x − x̄)²`
 *   over the cells, the peak's centre; and the edges: cells of no
 *   pseudotime and of no weight, empty bins, a lineage no cell weighs, a
 *   gene with no entry, values that are not finite or not counts.
 * - **Pancreas** (cellucid-datasets, read by the app's reader): along
 *   Palantir's pseudotime with its four fates (the black box's run,
 *   `tests/fixtures/compute/trajectory-reference/palantir.*`), and along
 *   Cellucid's own Palantir run on the same cells (its diffusion maps of the
 *   stored principal components, from the earliest Ductal cell, the
 *   endocrine types named), Neurog3 peaks before Ins2 in the Beta lineage
 *   and before Gcg in the Alpha lineage, and each endocrine lineage's own
 *   hormone is highest at its end; along scanpy's DPT in one lineage,
 *   Neurog3 peaks before Ins2. The overlap of
 *   each lineage's 20 strongest genes with Palantir's is said, not held
 *   (Palantir smooths MAGIC's values by a Gaussian process).
 * - **The method on a page**: a dataset storing counts, its highly variable
 *   genes and a pseudotime, run as a person runs it (Automatic's pseudotime,
 *   keys, the elements read back equal to one thread's), and what it refuses
 *   (no pseudotime, a field of one value, a field that is not numeric); a
 *   file that stores a lineage's trends already moves the run's keys on.
 *
 * Bytes across gangs, transports and cuts are the determinism comparison's
 * (`numerics-programs.test.mjs`, the program's examples).
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { keysAt, refusalSentence } from '../assets/js/app/compute/methods/define-method.js';
import { methodOf } from '../assets/js/app/compute/methods/index.js';
import { indexOf } from '../assets/js/app/compute/computed-value.js';
import { KernelRefusal } from '../assets/js/numerics/refusal.js';
import { runInline } from '../assets/js/numerics/engine/inline.js';
import { cellFactor, transformValue } from '../assets/js/numerics/expression-values.js';
import { loessFit, loessWindowOf, loessWorkLengthOf } from '../assets/js/numerics/loess.js';
import { blocksOf, exampleCounts, inMemoryMatrix, passOrderOf } from '../assets/js/numerics/pass/blocks.js';
import { BY_CELLS, BY_GENES } from '../assets/js/numerics/pass/cuts.js';
import { GENE_TRENDS_PASS, binCentre } from '../assets/js/numerics/programs/gene-trends-pass.js';
import { totalsOf } from '../assets/js/numerics/programs/hvg-pass.js';
import { MATRIX_TOTALS } from '../assets/js/numerics/programs/matrix-totals.js';
import { makeStream } from '../assets/js/numerics/rng.js';
import { pythonFloatText } from '../assets/js/utils/format-units.js';
import { array, categorical, mapping, minimalAnnData, sparse, stringFrame } from './helpers/anndata-store.mjs';
import { computeInline } from './helpers/compute-inline.mjs';
import { historyOf, loadFieldsOf, openComputePage, openHistory, readElement, stepsOf } from './helpers/compute-page.mjs';
import { openReader, releaseTargets } from './helpers/compute-reads.mjs';
import { elementOf } from './helpers/compute-run.mjs';
import { datasetSource, readCodes, readPass, readRows, skipAbsentDataset } from './helpers/dataset-folder.mjs';
import { pickedFolder } from './helpers/mounted-twins.mjs';
import { diffusionOf, palantirFrom } from './helpers/palantir-inline.mjs';
import { PALANTIR_REFERENCE, TRAJECTORY_REFERENCE, referenceArray } from './helpers/trajectory-reference.mjs';

const GENE_TRENDS = methodOf('gene-trends');
const bitsOf = values => Buffer.from(values.buffer, values.byteOffset, values.byteLength);
const close = (actual, expected, tolerance, what) => {
  assert.ok(Math.abs(actual - expected) <= tolerance * Math.max(1, Math.abs(expected)), `${what}: ${actual} is not ${expected}`);
};

/** A run of the program on a matrix held here, every gene of it the stream's, by cells or by genes. */
function trendsOf(matrix, params, { pseudotime, weights = new Float32Array(0), totals = null, orientation = BY_CELLS, scope = null } = {}) {
  const genes = Int32Array.from({ length: matrix.genes }, (_, gene) => gene);
  const inputs = {
    X: blocksOf(matrix, { orientation, ...(scope === null ? {} : { scope }), slotEntries: 500, unitEntries: 60 }),
    scopeRow: scope === null ? new Uint32Array(0) : passOrderOf(scope).scopeRow,
    totals: totals ?? new Float64Array(0), pseudotime, weights, genes,
  };
  return runInline(GENE_TRENDS_PASS, { params: { axis: matrix.genes, ...params }, inputs });
}

/** A dense matrix of cells by genes, by rows, its zeros not stored. */
function denseMatrix(values, rows, genes) {
  const indptr = [0];
  const indices = [];
  const data = [];
  for (let row = 0; row < rows; row++) {
    for (let gene = 0; gene < genes; gene++) {
      const value = values[row * genes + gene];
      if (value === 0) continue;
      indices.push(gene);
      data.push(value);
    }
    indptr.push(indices.length);
  }
  return inMemoryMatrix({ format: 'csr', shape: [rows, genes], indptr, indices, data });
}

// ---------------------------------------------------------------------------
// Planted trends
// ---------------------------------------------------------------------------

/**
 * Genes whose value in a cell is a line of the centre of the cell's bin:
 * `a + b·c`, with `a` and `b` of the gene, on `n` cells of a pseudotime
 * drawn over `[low, high]` (both taken). The centres are dyadic for a range
 * and a bin count that are powers of two, so each value is a float32
 * exactly and the line is what the program reads.
 */
function plantedLines(rng, { n, bins, low, high, lines }) {
  const pseudotime = Float64Array.from({ length: n }, () => low + (high - low) * rng.unit());
  pseudotime[0] = low;
  pseudotime[1] = high;
  const G = lines.length;
  const values = new Float32Array(n * G);
  for (let cell = 0; cell < n; cell++) {
    const b = Math.min(bins - 1, Math.floor(((pseudotime[cell] - low) / (high - low)) * bins));
    const centre = binCentre(low, high, bins, b);
    for (let g = 0; g < G; g++) {
      values[cell * G + g] = lines[g][0] + lines[g][1] * centre;
      assert.equal(values[cell * G + g], lines[g][0] + lines[g][1] * centre, 'a float32 exactly');
    }
  }
  return { pseudotime, values, matrix: denseMatrix(values, n, G), centres: Array.from({ length: bins }, (_, b) => binCentre(low, high, bins, b)) };
}

test('planted lines of the pseudotime are recovered exactly, with strength 1, in one lineage and in three weighed by fates, by cells and by genes in the same bytes', () => {
  const rng = makeStream(11);
  const lines = [[2, 3], [9, -2], [5, 0.5], [3, 0]];
  const bins = 32;
  const { pseudotime, matrix, centres } = plantedLines(rng, { n: 900, bins, low: 0, high: 4, lines });
  const L = 3;
  // The cells at either end are every lineage's own (a weight above 0.7): every lineage's grid is the whole range.
  const weights = Float32Array.from({ length: 900 * L }, (_, at) => (at < 2 * L ? 1 : rng.unit()));
  for (const lineages of [1, L]) {
    const params = { values: 'stored', bins, span: 0.3, lineages };
    const asked = { pseudotime, ...(lineages === 1 ? {} : { weights }) };
    const run = trendsOf(matrix, params, asked);
    const { trends, strength, peak, grid } = run.outputs;
    for (let l = 0; l < lineages; l++) for (let b = 0; b < bins; b++) assert.equal(grid[l * bins + b], centres[b], `lineage ${l}, centre ${b}`);
    for (let l = 0; l < lineages; l++) {
      lines.forEach(([a, slope], g) => {
        for (let b = 0; b < bins; b++) close(trends[(l * lines.length + g) * bins + b], Math.fround(a + slope * centres[b]), 1e-6, `lineage ${l}, gene ${g}, bin ${b}`);
        // A flat line explains nothing it could not: no variance to explain.
        if (slope === 0) assert.equal(strength[l * lines.length + g], 0, `lineage ${l}, gene ${g}: a flat gene's strength`);
        else close(strength[l * lines.length + g], 1, 1e-6, `lineage ${l}, gene ${g}: strength`);
        if (slope > 0) assert.equal(peak[l * lines.length + g], Math.fround(centres[bins - 1]));
        if (slope < 0) assert.equal(peak[l * lines.length + g], Math.fround(centres[0]));
      });
    }
    // The program's own float64 fit, before the outputs' float32: exact to 1e-12 (`fitGene`, through the definition).
    const exact = definedTrends(matrix, { ...params, axis: lines.length }, asked);
    for (let l = 0; l < lineages; l++) {
      lines.forEach(([a, slope], g) => {
        for (let b = 0; b < bins; b++) close(exact.trend(g, l)[b], a + slope * centres[b], 1e-12, `exact: lineage ${l}, gene ${g}, bin ${b}`);
        if (slope !== 0) close(exact.strength(g, l), 1, 1e-12, `exact strength: lineage ${l}, gene ${g}`);
      });
    }
    const byGenes = trendsOf(matrix, params, { ...asked, orientation: BY_GENES });
    for (const name of Object.keys(run.outputs)) assert.ok(bitsOf(byGenes.outputs[name]).equals(bitsOf(run.outputs[name])), `${lineages} lineages: ${name}, by genes`);
    assert.deepEqual(byGenes.summary, run.summary);
  }
});

test('a gene with no trend along the pseudotime has a strength near 0, one with a trend near 1', () => {
  const rng = makeStream(4);
  const n = 3000;
  const pseudotime = Float64Array.from({ length: n }, () => rng.unit());
  const values = new Float32Array(n * 2);
  for (let cell = 0; cell < n; cell++) {
    values[cell * 2] = 5 + rng.unit();
    values[cell * 2 + 1] = 5 + 4 * Math.sin(3 * pseudotime[cell]) + 0.2 * rng.unit();
  }
  const { strength } = trendsOf(denseMatrix(values, n, 2), { values: 'stored', bins: 100, span: 0.1, lineages: 1 }, { pseudotime }).outputs;
  assert.ok(Math.abs(strength[0]) < 0.05, `noise: ${strength[0]}`);
  assert.ok(strength[1] > 0.99, `a trend: ${strength[1]}`);
});

// ---------------------------------------------------------------------------
// The definition, computed here
// ---------------------------------------------------------------------------

/**
 * Gene trends by the definition (the program's module overview), densely
 * and in float64: each cell's bin, each bin's weight and mean, the local
 * regression over the centres with the bins' weights, the strength over the
 * cells, the peak.
 */
function definedTrends(matrix, { values, targetSum, bins: B, span, lineages: L }, { pseudotime, weights = new Float32Array(0), totals = null }) {
  const n = matrix.rows;
  const G = matrix.genes;
  let low = Infinity;
  let high = -Infinity;
  for (const tau of pseudotime) {
    if (!Number.isFinite(tau)) continue;
    low = Math.min(low, tau);
    high = Math.max(high, tau);
  }
  // Each lineage's end: the largest pseudotime of its own cells (a weight above 0.7), else the pseudotime's.
  const ends = Array.from({ length: L }, (_, l) => {
    let end = -Infinity;
    for (let cell = 0; cell < n; cell++) {
      if (Number.isFinite(pseudotime[cell]) && (weights.length === 0 || weights[cell * L + l] > 0.7)) end = Math.max(end, pseudotime[cell]);
    }
    return end > low ? end : high;
  });
  const centresOf = Array.from({ length: L }, (_, l) => Float64Array.from({ length: B }, (_, b) => binCentre(low, ends[l], B, b)));
  const factor = new Float64Array(n);
  for (let cell = 0; cell < n; cell++) factor[cell] = values === 'lognorm' ? cellFactor(totals[cell], targetSum) : 1;
  const binIn = (cell, l) => {
    const tau = pseudotime[cell];
    if (!Number.isFinite(tau) || !Number.isFinite(factor[cell]) || tau > ends[l]) return -1;
    return ends[l] > low ? Math.min(B - 1, Math.floor(((tau - low) / (ends[l] - low)) * B)) : 0;
  };
  const weightOf = (cell, l) => {
    if (weights.length === 0) return 1;
    const w = weights[cell * L + l];
    return w > 0 && w < Infinity ? w : 0;
  };
  const dense = new Float64Array(n * G);
  const { indptr, indices, values: stored } = matrix.byRows;
  for (let cell = 0; cell < n; cell++) {
    for (let e = indptr[cell]; e < indptr[cell + 1]; e++) {
      const x = values === 'lognorm' ? transformValue(stored[e], factor[cell], true) : stored[e];
      dense[cell * G + indices[e]] = Number.isFinite(x) ? x : NaN;
    }
  }
  const window = loessWindowOf(B, span, 1);
  const scratch = [new Float64Array(window * 2), new Float64Array(window), new Float64Array(loessWorkLengthOf(window, 1))];
  const fits = new Map();
  const fitOf = (g, l) => {
    const at = `${g},${l}`;
    if (fits.has(at)) return fits.get(at);
    const weight = new Float64Array(B);
    const sum = new Float64Array(B);
    const centres = centresOf[l];
    for (let cell = 0; cell < n; cell++) {
      const b = binIn(cell, l);
      const w = weightOf(cell, l);
      if (b < 0 || w === 0) continue;
      weight[b] += w;
      const x = dense[cell * G + g];
      if (!Number.isNaN(x)) sum[b] += w * x;
    }
    const whole = weight.reduce((s, w) => s + w, 0);
    const trend = new Float64Array(B).fill(NaN);
    if (whole > 0) loessFit(centres, Float64Array.from(sum, (s, b) => (weight[b] > 0 ? s / weight[b] : 0)), trend, 0, B, span, 1, ...scratch, 0, B, weight);
    // The strength over the cells themselves, a cell's value against its bin's trend and the weighted mean.
    let mean = 0;
    let weighed = 0;
    for (let cell = 0; cell < n; cell++) {
      const w = weightOf(cell, l);
      if (binIn(cell, l) < 0 || w === 0) continue;
      const x = Number.isNaN(dense[cell * G + g]) ? 0 : dense[cell * G + g];
      mean += w * x;
      weighed += w;
    }
    mean /= weighed;
    let residual = 0;
    let total = 0;
    for (let cell = 0; cell < n; cell++) {
      const w = weightOf(cell, l);
      if (binIn(cell, l) < 0 || w === 0) continue;
      const x = Number.isNaN(dense[cell * G + g]) ? 0 : dense[cell * G + g];
      residual += w * (x - trend[binIn(cell, l)]) ** 2;
      total += w * (x - mean) ** 2;
    }
    let best = -1;
    for (let b = 0; b < B; b++) if (Number.isFinite(trend[b]) && (best < 0 || trend[b] > trend[best])) best = b;
    const made = { trend, strength: whole > 0 ? (total > 0 ? 1 - residual / total : 0) : NaN, peak: best < 0 ? NaN : centres[best] };
    fits.set(at, made);
    return made;
  };
  return {
    centres: centresOf, ends, binIn, weightOf, trend: (g, l) => fitOf(g, l).trend, strength: (g, l) => fitOf(g, l).strength, peak: (g, l) => fitOf(g, l).peak,
  };
}

test('the program is the definition: bins, weights, the local regression, the strength over the cells, the peak; and its edges', () => {
  const rng = makeStream(23);
  const n = 260;
  const matrix = exampleCounts(rng, { rows: n, genes: 14, density: 0.4, dropRows: [5, 6], dropGenes: [3] });
  const totals = totalsOf(matrix);
  const L = 2;
  // Cells of no pseudotime (NaN and infinity), a run of the grid no cell is in, cells that weigh nothing in a lineage,
  // and a second lineage whose own cells (a weight above 0.7) end before the last cells.
  const pseudotime = Float64Array.from({ length: n }, (_, cell) => (cell % 17 === 0 ? NaN : cell % 23 === 0 ? -Infinity : (cell % 2 === 0 ? 0.1 : 0.7) + 0.2 * rng.unit()));
  const weights = Float32Array.from({ length: n * L }, (_, at) => {
    if (at % L === 1 && at % 5 === 0) return 0;
    const w = rng.unit();
    return at % L === 1 && pseudotime[(at - 1) / L] > 0.85 ? 0.6 * w : w;
  });
  const params = { values: 'lognorm', targetSum: 1e4, bins: 30, span: 0.25, lineages: L };
  const run = trendsOf(matrix, params, { pseudotime, weights, totals });
  const defined = definedTrends(matrix, params, { pseudotime, weights, totals });
  const { trends, strength, peak, grid } = run.outputs;
  for (let l = 0; l < L; l++) for (let b = 0; b < 30; b++) assert.equal(grid[l * 30 + b], defined.centres[l][b], `lineage ${l}, centre ${b}`);
  assert.ok(defined.ends[1] < defined.ends[0], `the second lineage's own cells end earlier: ${defined.ends}`);
  let empty = 0;
  for (let l = 0; l < L; l++) {
    for (let g = 0; g < 14; g++) {
      const trend = defined.trend(g, l);
      for (let b = 0; b < 30; b++) {
        const at = (l * 14 + g) * 30 + b;
        if (Number.isNaN(trend[b])) {
          assert.ok(Number.isNaN(trends[at]), `lineage ${l}, gene ${g}, bin ${b}: no weight in its window`);
          empty++;
        } else {
          close(trends[at], Math.fround(trend[b]), 1e-6, `lineage ${l}, gene ${g}, bin ${b}`);
        }
      }
      close(strength[l * 14 + g], defined.strength(g, l), 1e-5, `lineage ${l}, gene ${g}: strength`);
      assert.equal(peak[l * 14 + g], Math.fround(defined.peak(g, l)), `lineage ${l}, gene ${g}: peak`);
    }
  }
  assert.ok(empty > 0, 'the run of the grid with no cell leaves windows of no weight');
  // The gene with no entry: a trend of 0 and no strength to speak of.
  assert.equal(strength[3], 0);
  const cells = Array.from({ length: n }, (_, cell) => cell);
  // A cell whose total is 0 has its zeros to give: it is binned.
  const binned = cells.filter(cell => Number.isFinite(pseudotime[cell]));
  const weighed = binned.filter(cell => [0, 1].some(l => defined.binIn(cell, l) >= 0 && defined.weightOf(cell, l) > 0)).length;
  assert.ok(weighed < binned.length, 'cells past both lineages\' ends weigh in neither');
  assert.deepEqual(run.summary, {
    cells: n, binned: binned.length, weighed, genes: 14, lineages: L, bins: 30,
    entries: matrix.byRows.indices.length, nonFinite: 0, negative: 0, nonInteger: 0, notCounts: 0,
  });
});

test('the program\'s edges: a lineage no cell weighs, values not finite read as stored, values not counts, a pseudotime of one value or none', () => {
  const rng = makeStream(31);
  const matrix = exampleCounts(rng, { rows: 80, genes: 6, density: 0.5, real: true, values: { 2: NaN, 9: -Infinity } });
  const pseudotime = Float64Array.from({ length: 80 }, (_, cell) => cell / 79);
  // Lineage 1 weighs no cell: NaN throughout.
  const weights = Float32Array.from({ length: 160 }, (_, at) => (at % 2 === 1 ? 0 : 1));
  const run = trendsOf(matrix, { values: 'stored', bins: 10, span: 0.5, lineages: 2 }, { pseudotime, weights });
  assert.ok(run.outputs.trends.subarray(60, 120).every(Number.isNaN), 'a lineage no cell weighs has no trend');
  assert.ok(run.outputs.strength.subarray(6, 12).every(Number.isNaN));
  assert.ok(run.outputs.trends.subarray(0, 60).every(Number.isFinite), 'the other has one');
  assert.equal(run.summary.nonFinite, 2, 'values not finite are left out and counted');
  assert.equal(run.summary.notCounts, 0, 'read as stored, nothing ends the run');
  // Read as counts, a value that is not a count ends the run before the fit: nothing is fitted.
  const counts = exampleCounts(rng, { rows: 40, genes: 5, density: 0.6, values: { 3: 1.5 } });
  const ended = trendsOf(counts, { values: 'lognorm', targetSum: 1e4, bins: 4, span: 0.5, lineages: 1 }, { pseudotime: pseudotime.subarray(0, 40), totals: totalsOf(counts) });
  assert.equal(ended.summary.notCounts, 1);
  assert.ok(ended.outputs.trends.every(value => value === 0), 'the fit was not made');
  // A pseudotime of one value, or of none, orders nothing: refused before the traversal, by a code the method words (a
  // grid of one centre would name every column of a lineage's frame alike, which no store holds).
  const refused = (pseudotime, code, facts) => assert.throws(() => trendsOf(matrix, { values: 'stored', bins: 3, span: 1, lineages: 1 }, { pseudotime }),
    error => error instanceof KernelRefusal && error.code === code && assert.deepEqual(error.facts, facts) === undefined && refusalSentence(GENE_TRENDS, error).length > 0);
  refused(Float64Array.from({ length: 80 }, (_, cell) => (cell % 3 === 0 ? 4 : NaN)), 'one-pseudotime', { cells: 27 });
  refused(new Float64Array(80).fill(NaN), 'no-pseudotime', {});
  // A grid narrower than the floats tell apart prints two centres alike: each is still a column of its own.
  const read = { grid: Float64Array.of(1, 1, 1 + 2 ** -52), trends: new Float32Array(6), strength: new Float32Array(2), peak: new Float32Array(2) };
  const [frame] = Object.values(GENE_TRENDS.kernel.elements({ resolved: { params: { lineages: ['all'], n_bins: 3 } }, shape: { expression: { genes: 2 } }, read }));
  assert.deepEqual(frame.frame.columns, ['1.0', '1.0_2', '1.0000000000000002']);
});

test('a scope of some cells, permuted, gives the bytes of those cells read in the scope\'s order', () => {
  const rng = makeStream(8);
  const matrix = exampleCounts(rng, { rows: 200, genes: 12, density: 0.4 });
  const scope = Int32Array.from({ length: 200 }, (_, row) => row).filter(row => row % 3 !== 0).reverse();
  const totals = totalsOf(matrix);
  const pseudotime = Float64Array.from(scope, row => (row * 7) % 200);
  const weights = Float32Array.from({ length: scope.length * 2 }, (_, at) => ((at * 13) % 7) / 7);
  const params = { values: 'lognorm', targetSum: 1e4, bins: 12, span: 0.4, lineages: 2 };
  const scoped = trendsOf(matrix, params, { pseudotime, weights, totals: Float64Array.from(scope, row => totals[row]), scope });
  // The same cells as a matrix of their own, in the scope's order.
  const { indptr, indices, values } = matrix.byRows;
  const own = inMemoryMatrix({
    format: 'csr', shape: [scope.length, 12],
    indptr: [0, ...Array.from(scope).map((row, k, all) => all.slice(0, k + 1).reduce((sum, r) => sum + indptr[r + 1] - indptr[r], 0))],
    indices: Array.from(scope).flatMap(row => Array.from(indices.subarray(indptr[row], indptr[row + 1]))),
    data: Array.from(scope).flatMap(row => Array.from(values.subarray(indptr[row], indptr[row + 1]))),
  });
  const alone = trendsOf(own, params, { pseudotime, weights, totals: Float64Array.from(scope, row => totals[row]) });
  assert.ok(bitsOf(scoped.outputs.grid).equals(bitsOf(alone.outputs.grid)), 'the grid');
  // A sum in another order of the cells rounds otherwise: the numbers agree to rounding.
  for (const name of ['trends', 'strength', 'peak']) {
    for (let at = 0; at < alone.outputs[name].length; at++) close(scoped.outputs[name][at], alone.outputs[name][at], 1e-5, `${name} ${at}`);
  }
});

// ---------------------------------------------------------------------------
// The method
// ---------------------------------------------------------------------------

/** The method on a matrix held here, as the page runs it: resolved on a plan's shape, its chain in one thread. */
function methodRun(options, { matrix, positions = null, pseudotime, holdsCounts = true, lineages = null, weights = null }) {
  const asked = { ...GENE_TRENDS.options.defaults(), ...options };
  const shape = {
    cells: matrix.rows, genesSelected: positions?.length ?? matrix.genes, target_sum: 1e4, totals: { source: 'summed' },
    expression: { genes: matrix.genes, selected: matrix.genes, entries: matrix.byRows.indices.length, orientation: 'cells', holdsCounts, varAxis: 'var' },
    pseudotime: { key: 'dpt_pseudotime', lineages },
  };
  const resolved = GENE_TRENDS.kernel.resolve(asked, shape);
  const keys = keysAt(GENE_TRENDS, { params: { ...asked, ...resolved.params } }).written;
  const inputs = { matrix: { key: null, columns: null }, genes: { key: positions === null ? null : 'highly_variable', columns: null }, pseudotime: { key: 'dpt_pseudotime', columns: null } };
  const arrays = { matrix: { matrix }, genes: positions === null ? {} : { positions }, pseudotime: { values: pseudotime, ...(weights === null ? {} : { weights }) } };
  const [made] = computeInline([{ method: GENE_TRENDS, resolved, shape, keys, inputs, arrays }]);
  return { made, resolved, keys };
}

test('the method: log-normalised counts of the selected genes, each lineage\'s frame, strength and peak at the genes\' var positions, NaN elsewhere', () => {
  const rng = makeStream(17);
  const matrix = exampleCounts(rng, { rows: 220, genes: 25, density: 0.35, dropGenes: [9] });
  const positions = Int32Array.from([0, 2, 3, 7, 9, 11, 12, 18, 24]);
  const pseudotime = Float64Array.from({ length: 220 }, (_, cell) => (cell % 11 === 0 ? NaN : rng.unit()));
  const { made, resolved, keys } = methodRun({}, { matrix, positions, pseudotime });
  assert.deepEqual(resolved.params, { pseudotime: 'dpt_pseudotime', values: 'lognorm', n_bins: 100, span: 0.1, lineages: ['all'], target_sum: 1e4, totals: { source: 'summed' } });
  assert.deepEqual(keys, { 'trends.0': 'gene_trends_all', 'strength.0': 'gene_trend_strength_all', 'peak.0': 'gene_trend_peak_all' });
  const [frame, strength, peak] = made.elements;
  assert.deepEqual([frame.slot, frame.key, strength.slot, strength.key, peak.slot, peak.key], ['varm', 'gene_trends_all', 'var', 'gene_trend_strength_all', 'var', 'gene_trend_peak_all']);
  // The program alone over the selected genes, the totals over every gene first.
  const every = Int32Array.from({ length: 25 }, (_, gene) => gene);
  const totals = runInline(MATRIX_TOTALS, { params: {}, inputs: { X: blocksOf(matrix), scopeRow: new Uint32Array(0), genes: every } }).outputs.total;
  const alone = runInline(GENE_TRENDS_PASS, {
    params: { values: 'lognorm', targetSum: 1e4, bins: 100, span: 0.1, lineages: 1, axis: 25 },
    inputs: { X: blocksOf(matrix, { genes: Array.from(positions) }), scopeRow: new Uint32Array(0), totals, pseudotime, weights: new Float32Array(0), genes: positions },
  }).outputs;
  assert.deepEqual(frame.frame.shape, [25, 100]);
  assert.deepEqual(frame.frame.columns, Array.from(alone.grid, pythonFloatText));
  assert.ok(bitsOf(frame.frame.values).equals(bitsOf(alone.trends)), 'the frame is the program\'s trends');
  assert.ok(bitsOf(strength.column.values).equals(bitsOf(alone.strength)));
  assert.ok(bitsOf(peak.column.values).equals(bitsOf(alone.peak)));
  for (let gene = 0; gene < 25; gene++) {
    const selected = positions.includes(gene);
    assert.equal(Number.isNaN(strength.column.values[gene]), !selected, `gene ${gene}`);
    const row = frame.frame.values.subarray(gene * 100, (gene + 1) * 100);
    assert.ok(selected ? row.some(Number.isFinite) : row.every(Number.isNaN), `gene ${gene}'s row`);
  }
  assert.equal(made.summary.genes, positions.length);
  assert.equal(made.summary.binned, 220 - 20);
  // A matrix of no counts is followed as stored; three lineages each a frame of their own.
  const stored = GENE_TRENDS.kernel.resolve(GENE_TRENDS.options.defaults(), {
    cells: 10, genesSelected: 3, target_sum: 1e4, totals: { source: 'summed' }, expression: { genes: 3, holdsCounts: false }, pseudotime: { key: 'x', lineages: ['Alpha', 'Beta', 'Delta'] },
  });
  assert.deepEqual(stored.params, { pseudotime: 'x', values: 'stored', n_bins: 100, span: 0.1, lineages: ['Alpha', 'Beta', 'Delta'] });
  assert.deepEqual(Object.values(keysAt(GENE_TRENDS, { params: { ...GENE_TRENDS.options.defaults(), ...stored.params } }).written), [
    'gene_trends_Alpha', 'gene_trends_Beta', 'gene_trends_Delta', 'gene_trend_strength_Alpha', 'gene_trend_strength_Beta', 'gene_trend_strength_Delta',
    'gene_trend_peak_Alpha', 'gene_trend_peak_Beta', 'gene_trend_peak_Delta',
  ]);
  assert.throws(() => GENE_TRENDS.kernel.resolve(GENE_TRENDS.options.defaults(), { cells: 10, genesSelected: 0, expression: { genes: 3, holdsCounts: true } }), error => error instanceof KernelRefusal && error.code === 'no-genes');
  // The scanpy-side lines a step says: Palantir's call on the trends of one lineage of every cell.
  const code = GENE_TRENDS.code({ ...GENE_TRENDS.options.defaults(), ...resolved.params, pseudotime: 'dpt_pseudotime' });
  assert.match(code, /palantir\.presults\.compute_gene_trends\(trends_of, pseudo_time_key="dpt_pseudotime"\)/);
  assert.match(code, /branch_masks/);
});

// ---------------------------------------------------------------------------
// Pancreas
// ---------------------------------------------------------------------------

const PALANTIR = PALANTIR_REFERENCE.palantir;
const PANCREAS = TRAJECTORY_REFERENCE.datasets.pancreas;
const PCA_GENES = JSON.parse(readFileSync(new URL('./fixtures/compute/pca-reference/index.json', import.meta.url), 'utf8')).datasets.pancreas.genes;
/** The lineages of the endocrine types, in Palantir's order: each one's hormone. */
const HORMONES = Object.freeze({ Alpha: 'Gcg', Beta: 'Ins2', Delta: 'Sst', Epsilon: 'Ghrl' });

/**
 * Pancreas read once: its genes' names, each cell's total over every gene, the pass over the PCA reference's 2,000
 * genes, its clusters and its stored principal components (Palantir's latent). Null where it is not checked out.
 */
let pancreasRead = null;
function pancreas() {
  pancreasRead ??= (async () => {
    const source = datasetSource('pancreas.zarr');
    if (source === null) return null;
    const reader = await openReader(source);
    try {
      const names = (await reader.readVarNames('X', null)).index;
      const every = await readPass(reader, null);
      const totals = runInline(MATRIX_TOTALS, { params: {}, inputs: { X: every.source, scopeRow: every.scopeRow, genes: new Int32Array(0) } }).outputs.total;
      const genes = Int32Array.from(PCA_GENES);
      const clusters = await readCodes(reader, PANCREAS.groups.key, PANCREAS.cells);
      assert.deepEqual(clusters.categories, PANCREAS.groups.categories);
      return {
        names, totals, genes, pass: await readPass(reader, Array.from(genes)),
        codes: clusters.codes, latent: await readRows(reader, PALANTIR.latent, PANCREAS.cells, 50),
      };
    } finally {
      releaseTargets();
      reader.close();
    }
  })();
  return pancreasRead;
}

/** The trends of Pancreas' selected genes along `pseudotime`, in the lineages `weights` holds (none: one). */
function pancreasTrends(read, pseudotime, weights, lineages) {
  return runInline(GENE_TRENDS_PASS, {
    params: { values: 'lognorm', targetSum: PALANTIR.geneTrends.targetSum, bins: GENE_TRENDS.options.defaults().n_bins, span: GENE_TRENDS.options.defaults().span, lineages, axis: read.names.length },
    inputs: { X: read.pass.source, scopeRow: read.pass.scopeRow, totals: read.totals, pseudotime, weights, genes: read.genes },
  });
}

/**
 * Pancreas' trends along a pseudotime and its fates of the endocrine lineages (`lineages`, Palantir's order),
 * held to what a pancreas development is known to do: each lineage ends where its own cells do, its own hormone
 * leading there; Neurog3 peaks before Ins2 in the Beta lineage and before Gcg in the Alpha lineage. Each
 * lineage's 20 strongest genes beside Palantir's 20 widest trends are said, not held (developer doc 40, the trajectory's numerics: gene
 * trends).
 */
function assertEndocrineTrends(t, read, pseudotime, fates, lineages, what) {
  assert.deepEqual(lineages, Object.keys(HORMONES), `${what}: the lineages`);
  const { outputs, summary } = pancreasTrends(read, Float64Array.from(pseudotime), fates, lineages.length);
  assert.equal(summary.binned, read.totals.length, `${what}: every cell is binned`);
  const A = read.names.length;
  const B = GENE_TRENDS.options.defaults().n_bins;
  const at = gene => read.names.indexOf(gene);
  const peakOf = (lineage, gene) => outputs.peak[lineages.indexOf(lineage) * A + at(gene)];
  const endOf = (lineage, gene) => outputs.trends[(lineages.indexOf(lineage) * A + at(gene)) * B + B - 1];
  t.diagnostic(`${what}: peaks (Neurog3, Ins2, Gcg): ${lineages.map(lineage => `${lineage} ${['Neurog3', 'Ins2', 'Gcg'].map(gene => peakOf(lineage, gene).toFixed(3)).join('/')}`).join('; ')}`);
  for (const [lineage, hormone] of Object.entries(HORMONES)) {
    const ends = lineages.map(other => endOf(other, hormone));
    t.diagnostic(`${what}: ${hormone} at each lineage's end: ${lineages.map((other, l) => `${other} ${ends[l].toFixed(2)}`).join(', ')}; its peak in ${lineage} ${peakOf(lineage, hormone).toFixed(3)} (Palantir's ${PALANTIR.geneTrends.lineages[lineage].peak[hormone].toFixed(3)})`);
    assert.equal(Math.max(...ends), endOf(lineage, hormone), `${what}: ${hormone} leads at the ${lineage} lineage's end`);
  }
  assert.ok(peakOf('Beta', 'Neurog3') < peakOf('Beta', 'Ins2'), `${what}, Beta: Neurog3 before Ins2`);
  assert.ok(peakOf('Alpha', 'Neurog3') < peakOf('Alpha', 'Gcg'), `${what}, Alpha: Neurog3 before Gcg`);
  for (const lineage of lineages) {
    const l = lineages.indexOf(lineage);
    const ranked = Array.from(read.genes).sort((a, b) => outputs.strength[l * A + b] - outputs.strength[l * A + a] || a - b).slice(0, 20).map(gene => read.names[gene]);
    const theirs = PALANTIR.geneTrends.lineages[lineage].top;
    t.diagnostic(`${what}, ${lineage}: ${ranked.filter(gene => theirs.includes(gene)).length} of Palantir's 20 among the 20 strongest (${ranked.slice(0, 8).join(', ')}, …)`);
  }
}

test('Pancreas along Palantir\'s pseudotime and fates: Neurog3 peaks before Ins2 in the Beta lineage and before Gcg in the Alpha lineage, and each lineage ends on its own hormone', async t => {
  if (skipAbsentDataset(t, 'pancreas.zarr')) return;
  const read = await pancreas();
  const [run0] = PALANTIR.runs;
  const lineages = Object.keys(PALANTIR.geneTrends.lineages);
  assert.deepEqual(run0.fates.shape, [read.totals.length, lineages.length]);
  assertEndocrineTrends(t, read, referenceArray(run0.pseudotime), referenceArray(run0.fates), lineages, 'Palantir\'s run');
});

test('Pancreas along Cellucid\'s own Palantir from the earliest Ductal cell, the endocrine types named: the same order of the peaks and the same hormone at each lineage\'s end', async t => {
  if (skipAbsentDataset(t, 'pancreas.zarr')) return;
  const read = await pancreas();
  const field = { codes: read.codes, categories: PANCREAS.groups.categories };
  const root = { field: PANCREAS.groups.key, category: PALANTIR.root.category, cell: null };
  const endocrine = Object.keys(PALANTIR.terminalStates);
  const made = palantirFrom(diffusionOf(read.latent, 50), field, { root, terminal_states: { field: PANCREAS.groups.key, categories: endocrine } });
  assert.equal(made.summary.root_cell, PALANTIR.root.cell);
  const fates = elementOf(made, 'obsm', 'palantir_fate_probabilities').frame;
  assert.deepEqual(fates.columns, endocrine, 'a fate a named category, in its order');
  assertEndocrineTrends(t, read, elementOf(made, 'obs', 'palantir_pseudotime').column.values, fates.values, fates.columns, 'Cellucid\'s Palantir');
});

test('Pancreas along scanpy\'s DPT, one lineage of every cell: Neurog3 peaks before Ins2', async t => {
  if (skipAbsentDataset(t, 'pancreas.zarr')) return;
  const read = await pancreas();
  const { outputs } = pancreasTrends(read, Float64Array.from(referenceArray(PANCREAS.dpt.pseudotime)), new Float32Array(0), 1);
  const peak = gene => outputs.peak[read.names.indexOf(gene)];
  t.diagnostic(`peaks: Neurog3 ${peak('Neurog3').toFixed(3)}, Ins2 ${peak('Ins2').toFixed(3)}, Gcg ${peak('Gcg').toFixed(3)}`);
  assert.ok(peak('Neurog3') < peak('Ins2'));
});

// ---------------------------------------------------------------------------
// The method on a page
// ---------------------------------------------------------------------------

/** The genes of the page's dataset, and those its highly variable genes mark. */
const GENES = Object.freeze(['g0', 'g1', 'g2', 'g3', 'g4', 'g5']);
const MARKED = Object.freeze([0, 2, 3, 5]);

/** The entries of `trendsDataset`'s counts, by cells. */
function plantedEntries(n) {
  const indptr = [0];
  const indices = [];
  const data = [];
  for (let cell = 0; cell < n; cell++) {
    for (let gene = 0; gene < GENES.length; gene++) {
      if (cell % 2 === 0 && gene % 2 === 0) continue;
      indices.push(gene);
      data.push(1 + ((cell * (gene + 1)) % 7));
    }
    indptr.push(indices.length);
  }
  return { indptr, indices, data };
}

/** `trendsDataset`'s counts, held here. */
const plantedCounts = n => inMemoryMatrix({ format: 'csr', shape: [n, GENES.length], ...plantedEntries(n) });

/**
 * A dataset of `n` cells storing counts that follow a pseudotime (gene `g`
 * of cell `c`: `1 + (c·(g + 1)) % 7` where `c` is odd, else none), its
 * highly variable genes, a categorical field, the pseudotime `dpt_pseudotime`
 * (`c / n`), a field of one value, where `trends` is given a frame of
 * a lineage's trends Palantir stored before, where `diffmap` is given
 * a diffusion map of two components whose second is the pseudotime, and
 * where `arms` is given a latent space (`X_scVI`) whose cells lie along a
 * line that parts in two, each cell's field its trunk (`a`) or its arm.
 */
function trendsDataset(n, { trends = false, diffmap = false, arms = false } = {}) {
  const { indptr, indices, data } = plantedEntries(n);
  const X = sparse({ format: 'csr', indptr: Int32Array.from(indptr), indices: Int32Array.from(indices), data: Float32Array.from(data), shape: [n, GENES.length] });
  const obs = {
    cell_type: categorical(Int8Array.from({ length: n }, (_, cell) => cell % 3), ['a', 'b', 'c']),
    dpt_pseudotime: array(Float32Array.from({ length: n }, (_, cell) => cell / n), { dtype: '<f4' }),
    batch_size: array(new Float32Array(n).fill(3), { dtype: '<f4' }),
  };
  const highly = array(GENES.map((_, gene) => MARKED.includes(gene)), { dtype: '|b1' });
  const varm = trends ? { varm: mapping({ gene_trends_all: array(new Float32Array(GENES.length * 4).fill(1), { dtype: '<f4', shape: [GENES.length, 4] }) }) } : {};
  const components = Float32Array.from({ length: n * 2 }, (_, at) => (at % 2 === 1 ? Math.floor(at / 2) / n : 1 - Math.floor(at / 2) / n));
  const held = {
    ...(diffmap ? { X_diffmap: array(components, { dtype: '<f4', shape: [n, 2] }) } : {}),
    ...(arms ? { X_scVI: array(armsLatent(n), { dtype: '<f4', shape: [n, ARMS_WIDTH] }), X_umap_2d: array(components, { dtype: '<f4', shape: [n, 2] }) } : {}),
  };
  const obsm = Object.keys(held).length === 0 ? {} : { obsm: mapping(held) };
  return pickedFolder(minimalAnnData({ nObs: n, genes: [...GENES], X, obs, extra: { var: stringFrame([...GENES], { highly_variable: highly }), ...varm, ...obsm } }), 'trends.zarr');
}

/** The columns of `armsLatent`: enough that Automatic reads it as a latent space, not as a plot. */
const ARMS_WIDTH = 8;

/**
 * The latent of `trendsDataset`'s `arms`: `cell % 3` is the cell's field (0 the trunk, 1 and 2 an arm), and its place
 * along it grows with the cell; a small offset in the third column keeps two cells apart.
 */
function armsLatent(n) {
  const latent = new Float32Array(n * ARMS_WIDTH);
  for (let cell = 0; cell < n; cell++) {
    const along = (10 * Math.floor(cell / 3)) / Math.ceil(n / 3);
    const side = [0, 1, -1][cell % 3];
    latent.set([side === 0 ? along : 10 + along, side * along, 0.01 * ((cell * 37) % 11)], cell * ARMS_WIDTH);
  }
  return latent;
}

/** A page on `trendsDataset`, its numeric columns loaded as the page loads them (`loadFieldsOf`), the notices kept (`loaded`). */
async function openTrendsPage(t, n, options) {
  const page = await openComputePage(t, { source: trendsDataset(n, options) });
  return { ...page, loaded: loadFieldsOf(t, page) };
}

test('on a page: Automatic follows the dataset\'s pseudotime along the highly variable genes, and the elements read back are one thread\'s', async t => {
  const n = 300;
  const page = await openTrendsPage(t, n);
  await page.act('compute.gene-trends', {});
  await page.compute.queue.whenIdle();
  assert.deepEqual(stepsOf(page.history).map(([label, , type]) => [type, label]), [['compute.gene-trends', 'Fitted gene trends']]);
  assert.deepEqual(page.loaded, ['Load field: dpt_pseudotime'], 'the pseudotime is read for the open cells once, as any field');
  const held = indexOf(page.computed.value()).byKey.get('varm/gene_trends_all');
  assert.ok(held !== undefined, 'the trends of the one lineage are mounted');
  const { recipe } = held.result;
  assert.deepEqual(recipe.params.lineages, ['all']);
  assert.deepEqual(recipe.inputs.find(input => input.role === 'pseudotime').key, 'dpt_pseudotime');
  // One thread's run of the same recipe on the same counts.
  const matrix = plantedCounts(n);
  const pseudotime = Float64Array.from({ length: n }, (_, cell) => Math.fround(cell / n));
  const { made } = methodRun({}, { matrix, positions: Int32Array.from(MARKED), pseudotime });
  const frame = await readElement(page, held.result.id, 'varm', 'gene_trends_all');
  assert.ok(bitsOf(frame.parts.values).equals(bitsOf(made.elements[0].frame.values)), 'the frame is one thread\'s');
  const strength = await readElement(page, held.result.id, 'var', 'gene_trend_strength_all');
  assert.ok(bitsOf(strength.parts.values).equals(bitsOf(made.elements[1].column.values)), 'the strength is one thread\'s');
  // An agent reads the strongest genes of each lineage: one table a lineage, by strength.
  const read = await page.act('compute.result', { result: 'varm/gene_trends_all', top: 2 });
  assert.deepEqual(read.tables.map(table => [table.id, table.page, table.rows.length, table.of]), [['trends', 'all', 2, MARKED.length]]);
  assert.ok(read.tables[0].rows.every((row, at) => at === 0 || row[2] <= read.tables[0].rows[at - 1][2]), 'the strongest first');
});

test('on a page: along a Palantir pseudotime with two fates each lineage has trends of its own, weighed by the fates as the result holds them', async t => {
  const n = 300;
  const page = await openTrendsPage(t, n, { arms: true });
  const field = page.state.obsData.fields.find(each => (each._originalKey ?? each.key) === 'cell_type');
  Object.assign(field, { categories: ['a', 'b', 'c'], codes: Uint8Array.from({ length: n }, (_, cell) => cell % 3), loaded: true });
  const palantir = await page.act('compute.palantir', { root: { field: 'cell_type', category: 'a', cell: 0 }, terminal_states: { field: 'cell_type', categories: ['b', 'c'] }, num_waypoints: 60, knn: 15 });
  assert.deepEqual([palantir.terminal_states, palantir.unreached_terminals], [2, 0]);
  const trends = await page.act('compute.gene-trends', { pseudotime: 'palantir_pseudotime' });
  assert.deepEqual(trends.arrays.filter(array => array.slot === 'varm').map(array => array.key), ['gene_trends_b', 'gene_trends_c']);
  // One thread's run on the values the result holds.
  const pseudotime = Float64Array.from((await readElement(page, palantir.result, 'obs', 'palantir_pseudotime')).parts.values);
  const weights = (await readElement(page, palantir.result, 'obsm', 'palantir_fate_probabilities')).parts.values;
  assert.equal(weights.length, n * 2);
  const { made } = methodRun({ pseudotime: 'palantir_pseudotime' }, { matrix: plantedCounts(n), positions: Int32Array.from(MARKED), pseudotime, lineages: ['b', 'c'], weights });
  const frames = made.elements.filter(element => element.slot === 'varm');
  for (const [at, key] of ['gene_trends_b', 'gene_trends_c'].entries()) {
    const frame = await readElement(page, trends.result, 'varm', key);
    assert.ok(bitsOf(frame.parts.values).equals(bitsOf(frames[at].frame.values)), key);
  }
  assert.ok(!bitsOf(frames[0].frame.values).equals(bitsOf(frames[1].frame.values)), 'the lineages are told apart');
  const read = await page.act('compute.result', { result: 'varm/gene_trends_b', top: 2 });
  assert.deepEqual(read.tables.map(table => [table.id, table.page, table.rows.length]), [['trends', 'b', 2], ['trends', 'c', 2]]);
});

test('on a page: a column of an obsm element is a pseudotime, recorded as its element and column and read there, the same trends as the obs column of its values', async t => {
  const n = 300;
  const page = await openTrendsPage(t, n, { diffmap: true });
  await page.act('compute.gene-trends', { pseudotime: 'X_diffmap[1]' });
  await page.compute.queue.whenIdle();
  const along = indexOf(page.computed.value()).byKey.get('varm/gene_trends_all').result;
  assert.deepEqual(along.recipe.inputs.find(input => input.role === 'pseudotime'), { role: 'pseudotime', slot: 'obsm', key: 'X_diffmap', modality: null, from: { file: along.recipe.inputs.find(input => input.role === 'pseudotime').from.file }, columns: [1, 2] });
  assert.equal(stepsOf(page.history)[0][2], 'compute.gene-trends');
  // The same values as an obs column: the same trends, bit for bit.
  await page.act('compute.gene-trends', { pseudotime: 'dpt_pseudotime' });
  await page.compute.queue.whenIdle();
  // The second run's result, under the key it took (the first one's is replaced or numbered on, as the option says).
  const second = page.computed.value().results.at(-1);
  assert.notEqual(second.id, along.id);
  const trends = second.elements.find(element => element.slot === 'varm');
  const byColumn = await readElement(page, along.id, 'varm', 'gene_trends_all');
  const byField = await readElement(page, second.id, 'varm', trends.key);
  assert.ok(bitsOf(byColumn.parts.values).equals(bitsOf(byField.parts.values)));
  // A column past the element's width names no field.
  await assert.rejects(page.act('compute.gene-trends', { pseudotime: 'X_diffmap[2]' }), { code: 'no-such-numeric-field' });
});

test('on a page: along a pseudotime another run took the place of, a lineage\'s fates or a component of its map, the trends are made again alike', async t => {
  const n = 300;
  const root = { field: 'cell_type', category: 'a', cell: 0 };
  const terminal_states = { field: 'cell_type', categories: ['b', 'c'] };
  const sender = await openTrendsPage(t, n, { arms: true });
  const palantir = cell => sender.act('compute.palantir', { root: { ...root, cell }, terminal_states, num_waypoints: 60, knn: 15 });
  await palantir(0);
  const fates = await sender.act('compute.gene-trends', { pseudotime: 'palantir_pseudotime' });
  await sender.act('compute.dpt', { root });
  const component = await sender.act('compute.gene-trends', { pseudotime: 'X_diffmap[1]', key_added: 'component' });
  await palantir(6);
  await sender.act('compute.diffmap', { n_comps: 7 });
  await sender.compute.queue.whenIdle();
  const page = await openTrendsPage(t, n, { arms: true });
  await openHistory(page, historyOf(sender));
  for (const { result, arrays } of [fates, component]) {
    await page.compute.make(result);
    await page.compute.queue.whenIdle();
    for (const { slot, key } of arrays) assert.deepEqual((await readElement(page, result, slot, key)).parts, (await readElement(sender, result, slot, key)).parts, key);
  }
});

test('on a page: a pseudotime that is no number, holds one value or is missing is refused with the option\'s label; a stored lineage\'s trends move the keys on', async t => {
  const page = await openTrendsPage(t, 120, { trends: true });
  await assert.rejects(page.act('compute.gene-trends', { pseudotime: 'cell_type' }), { code: 'field-not-numeric' });
  await assert.rejects(page.act('compute.gene-trends', { pseudotime: 'batch_size' }), { code: 'field-one-value' });
  await assert.rejects(page.act('compute.gene-trends', { pseudotime: 'velocity_pseudotime' }), { code: 'no-such-numeric-field' });
  // The file stores varm['gene_trends_all']: the run's keys are numbered, every one of the set together.
  await page.act('compute.gene-trends', {});
  await page.compute.queue.whenIdle();
  const named = indexOf(page.computed.value()).byKey;
  assert.ok(named.has('varm/gene_trends_all_2') && named.has('var/gene_trend_strength_all_2') && named.has('var/gene_trend_peak_all_2'), [...named.keys()].join(', '));
});
