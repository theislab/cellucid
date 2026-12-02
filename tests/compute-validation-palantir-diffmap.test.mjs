/**
 * The method `palantir-diffmap` (`assets/js/app/compute/methods/palantir-diffmap.js`,
 * `kernels/palantir-diffmap.js`), held to what Palantir 1.4.6's
 * `utils.run_diffusion_maps` and `determine_multiscale_space` write, run as
 * a black box (`generate-palantir-reference.py`); and the two programs it adds to the
 * diffusion map's: `graph-eigen`'s right eigenvectors and `multiscale-space`.
 *
 * - On Pancreas's stored `X_pca` (3,696 cells, read as the app reads it;
 *   skipped where `cellucid-datasets` is not checked out), against each of
 *   Palantir's five seeds: the same eigengap and so the same columns of the
 *   multiscale space; every eigenvalue, and the multiscale space's subspace,
 *   within the black box's own spread over its seeds (each seed is at most
 *   twice its largest distance to the first from any other); every
 *   eigenvector of unit length, as Palantir divides each by its norm.
 * - The recipe: Palantir's kernel (`⌊knn/3⌋`, the transitions' right
 *   eigenvectors) and the neighbor search `neighbors` records, by the same
 *   rule.
 * - The right eigenvectors are the transitions' own (`D⁻¹K ψ = λ ψ` against
 *   the dense matrix), of unit length, the stationary one constant on its
 *   part.
 * - The multiscale space's columns by Palantir's eigengap rule, case by
 *   case: the largest fall, the second where the first leaves fewer than 3,
 *   3 at the least, the later of equal falls, a given count, a part's own
 *   stationary column left out, each part's columns chosen by its own
 *   eigenvalues, a column that holds no pair.
 * - A latent of two far groups and a row that is not finite: the parts and
 *   the cells left out are counted and said.
 *
 * References: `tests/fixtures/compute/trajectory-reference/palantir.json`
 * (`scripts/generate-palantir-reference.py`, Palantir 1.4.6).
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import { PALANTIR_DIFFMAP_KERNEL } from '../assets/js/app/compute/kernels/palantir-diffmap.js';
import { methodOf } from '../assets/js/app/compute/methods/index.js';
import { fillObsmRows } from '../assets/js/data/anndata/reader/compute-reads.js';
import { symmetricEigen, symmetricEigenValuesAt, symmetricEigenWorkLength } from '../assets/js/numerics/linalg/sym-eigen.js';
import { runInline } from '../assets/js/numerics/engine/inline.js';
import { GRAPH_EIGEN } from '../assets/js/numerics/programs/graph-eigen.js';
import { GRAPH_ORDER, patternOfEdges } from '../assets/js/numerics/programs/graph-order.js';
import { MULTISCALE_SPACE, eigengapEigs } from '../assets/js/numerics/programs/multiscale-space.js';
import { makeStream } from '../assets/js/numerics/rng.js';
import { siblingRoot } from '../scripts/shared-files.mjs';
import { computeInline } from './helpers/compute-inline.mjs';
import { elementOf, resolvedMethod } from './helpers/compute-run.mjs';
import { folderReaderOf, target } from './helpers/compute-reads.mjs';

const METHOD = methodOf('palantir-diffmap');
const FIXTURES = new URL('./fixtures/compute/trajectory-reference/', import.meta.url);
const PALANTIR = JSON.parse(readFileSync(new URL('palantir.json', FIXTURES), 'utf8')).palantir;
const DATASETS_ROOT = siblingRoot('cellucid-datasets');

/** A fixture's float32 array. */
function float32Of({ file }) {
  const bytes = readFileSync(new URL(file, FIXTURES));
  return new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
}

/** Palantir's diffusion maps of `latent` (`width` columns a row), as a run computes them, the options not at their default. */
function palantirDiffmapOf(latent, width, options = {}) {
  const entry = resolvedMethod('palantir-diffmap', options, { cells: latent.length / width, width });
  const [made] = computeInline([{ ...entry, arrays: { rep: { values: latent } } }]);
  return { ...made, resolved: entry.resolved };
}

/**
 * The columns of `values` (`rows` rows of `width`, row-major) on the rows
 * that hold numbers, made orthonormal (Gram–Schmidt, twice).
 */
function orthonormalColumns(values, width, rows) {
  const kept = [];
  for (let row = 0; row < rows; row++) if (Number.isFinite(values[row * width])) kept.push(row);
  const columns = Array.from({ length: width }, (_, j) => Float64Array.from(kept, row => values[row * width + j]));
  for (let j = 0; j < width; j++) {
    for (let again = 0; again < 2; again++) {
      for (let i = 0; i < j; i++) {
        let dot = 0;
        for (let r = 0; r < kept.length; r++) dot += columns[i][r] * columns[j][r];
        for (let r = 0; r < kept.length; r++) columns[j][r] -= dot * columns[i][r];
      }
    }
    let norm = 0;
    for (let r = 0; r < kept.length; r++) norm += columns[j][r] ** 2;
    for (let r = 0; r < kept.length; r++) columns[j][r] /= Math.sqrt(norm);
  }
  return columns;
}

/** The sine of the largest principal angle between the column spaces of two arrays of the same rows and width. */
function subspaceSine(left, right, width, rows) {
  const a = orthonormalColumns(left, width, rows);
  const b = orthonormalColumns(right, width, rows);
  // The squared cosines are the eigenvalues of CᵀC, C = AᵀB; the smallest is the largest angle's.
  const cross = a.map(column => b.map(other => column.reduce((sum, value, r) => sum + value * other[r], 0)));
  const gram = new Float64Array(width * width);
  for (let i = 0; i < width; i++) for (let j = 0; j < width; j++) for (let x = 0; x < width; x++) gram[i * width + j] += cross[x][i] * cross[x][j];
  const work = new Float64Array(symmetricEigenWorkLength(width));
  symmetricEigen(gram, width, work);
  return Math.sqrt(Math.max(0, 1 - work[symmetricEigenValuesAt(width) + width - 1]));
}

test('palantir-diffmap is the method whose kernel this file validates', () => {
  assert.equal(METHOD.kernel, PALANTIR_DIFFMAP_KERNEL);
});

test('palantir-diffmap: its recipe is Palantir\'s kernel and the transitions\' right eigenvectors, its search the one neighbors records', () => {
  const defaults = METHOD.options.defaults();
  const exact = PALANTIR_DIFFMAP_KERNEL.resolve(defaults, { cells: 1000, width: 50 });
  assert.deepEqual(exact.params, {
    n_components: 10, knn: 30, n_eigs: null, dimensions: 50, metric: 'euclidean', exact: true, kernel: 'adaptive', scale_neighbor: 10,
    normalise: 'symmetric', vectors: 'right', block: 19, degree: 20, eigen_rounds: 8, small_segment: 160,
  });
  assert.equal(exact.seed, 0);
  // Past the exact search's size, the approximate search at the parameters neighbors records for the same lists.
  const approximate = PALANTIR_DIFFMAP_KERNEL.resolve({ ...defaults, knn: 16, random_state: 5 }, { cells: 40_000, width: 30 });
  const neighbors = methodOf('neighbors').kernel.resolve({ ...methodOf('neighbors').options.defaults(), n_neighbors: 16, random_state: 5 }, { cells: 40_000, width: 30 });
  for (const key of ['dimensions', 'exact', 'trees', 'columns_searched', 'leaf_size', 'rounds', 'delta']) assert.equal(approximate.params[key], neighbors.params[key], key);
  assert.equal(approximate.params.scale_neighbor, 5);
  assert.equal(approximate.seed, 5);
  // Palantir's options and their bounds: a scale at the first neighbor at least, the stationary column and one more.
  assert.equal(METHOD.options.entry('knn').min, 3);
  assert.equal(METHOD.options.entry('n_components').min, 3);
  assert.equal(METHOD.options.entry('n_eigs').min, 2);
  assert.deepEqual(METHOD.options.validate({ ...defaults, n_eigs: 11 }).errors, ['Multiscale components must be at most the components']);
  assert.throws(() => PALANTIR_DIFFMAP_KERNEL.resolve({ ...defaults, n_eigs: 11 }, { cells: 1000, width: 50 }), /nEigs is 11/);
});

test('palantir-diffmap: on Pancreas, Palantir\'s columns, and its eigenvalues and multiscale space within the black box\'s spread over its seeds', async t => {
  if (DATASETS_ROOT === null) {
    t.skip('cellucid-datasets is not checked out beside this repository');
    return;
  }
  const cells = 3696;
  const width = 50;
  const reader = await folderReaderOf(t, path.join(DATASETS_ROOT, 'anndata', 'pancreas.zarr'));
  const given = target('f32', cells * width, width);
  await fillObsmRows(reader, PALANTIR.latent, { target: given.handoff, signal: new AbortController().signal });
  const latent = await given.taken();
  const made = palantirDiffmapOf(latent, width, { n_components: PALANTIR.nComponents, knn: PALANTIR.knn });
  assert.deepEqual(made.elements.map(element => [element.slot, element.key, element.role]), [
    ['obsm', 'DM_EigenVectors', 'intermediate'], ['obsm', 'DM_EigenVectors_multiscaled', 'intermediate'], ['uns', 'DM_EigenValues', 'intermediate'],
  ]);
  const k = PALANTIR.nComponents;
  const vectors = elementOf(made, 'obsm', 'DM_EigenVectors').array;
  const space = elementOf(made, 'obsm', 'DM_EigenVectors_multiscaled').array;
  const evals = elementOf(made, 'uns', 'DM_EigenValues').value;
  assert.deepEqual(vectors.shape, [cells, k]);
  // The black box's spread: any two of its seeds are at most twice the farthest any is from the first.
  const spread = PALANTIR.diffusion.againstFirstSeed;
  const eigenvalueBar = 2 * Math.max(...spread.map(each => each.eigenvalueDifference));
  const spaceBar = 2 * Math.max(...spread.map(each => each.multiscaledSine));
  for (const set of PALANTIR.diffusion.sets) {
    const what = `against Palantir's seed ${set.seed}`;
    // The same eigengap, so the same columns.
    assert.deepEqual(space.shape, set.DM_EigenVectors_multiscaled.shape, what);
    const error = Math.max(...set.DM_EigenValues.map((value, j) => Math.abs(value - evals[j])));
    assert.ok(error <= eigenvalueBar, `${what}: eigenvalues within ${error} (the black box's spread ${eigenvalueBar})`);
    const sine = subspaceSine(space.values, float32Of(set.DM_EigenVectors_multiscaled), space.shape[1], cells);
    assert.ok(sine <= spaceBar, `${what}: the multiscale space's subspace at a sine of ${sine} (the black box's spread ${spaceBar})`);
  }
  // Each eigenvector of unit length, as Palantir divides each by its norm; the stationary one constant.
  for (let j = 0; j < k; j++) {
    let norm = 0;
    for (let cell = 0; cell < cells; cell++) norm += vectors.values[cell * k + j] ** 2;
    assert.ok(Math.abs(Math.sqrt(norm) - 1) < 1e-6, `eigenvector ${j}: length ${Math.sqrt(norm)}`);
  }
  for (let cell = 0; cell < cells; cell++) assert.ok(Math.abs(vectors.values[cell * k] * Math.sqrt(cells) - 1) < 1e-6);
  // The multiscale space: the diffusion components scaled by λ / (1 − λ), each value rounded once.
  const columns = space.shape[1];
  for (let cell = 0; cell < cells; cell += 37) {
    for (let j = 0; j < columns; j++) assert.equal(space.values[cell * columns + j], Math.fround(vectors.values[cell * k + j + 1] * (evals[j + 1] / (1 - evals[j + 1]))));
  }
  assert.deepEqual({ ...made.summary, eigenvalue_1: null, residual: null, products: null }, {
    cells, components: k, unmade: 0, multiscale_components: columns, eigenvalue_1: null, segments: 1, isolated: 0, residual: null, products: null,
    recall_mean: 1, recall_p01: 1, non_finite: 0,
  });
  assert.equal(made.summary.eigenvalue_1, evals[1]);
  assert.ok(made.summary.residual < 1e-4, `residual ${made.summary.residual}`);
  assert.deepEqual(METHOD.notes(made.summary), []);
});

test('palantir-diffmap: the right eigenvectors are the transitions\' own, of unit length, the stationary one constant on its part', () => {
  const rng = makeStream(11);
  const n = 260;
  const edges = [];
  // Two parts, 200 and 60 vertices, each a path with more edges drawn inside it.
  for (const [first, size] of [[0, 200], [200, 60]]) {
    for (let v = 1; v < size; v++) edges.push([first + v - 1, first + v]);
    for (let e = 0; e < 3 * size; e++) edges.push([first + rng.below(size), first + rng.below(size)]);
  }
  const pattern = patternOfEdges(n, edges);
  const data = Float32Array.from(pattern.indices, (column, e) => Math.fround(0.3 + ((column * 7 + e) % 5) / 9));
  // Symmetric weights: each entry the mean of the pair's two draws.
  for (let v = 0; v < n; v++) {
    for (let e = pattern.indptr[v]; e < pattern.indptr[v + 1]; e++) {
      const u = pattern.indices[e];
      if (u < v) continue;
      let back = pattern.indptr[u];
      while (pattern.indices[back] !== v) back++;
      data[e] = data[back] = Math.fround((data[e] + data[back]) / 2);
    }
  }
  const graph = { indptr: pattern.indptr, indices: pattern.indices, data, selfWeight: new Float32Array(0) };
  const order = runInline(GRAPH_ORDER, { params: {}, inputs: { indptr: graph.indptr, indices: graph.indices, selfWeight: graph.selfWeight } }).outputs;
  const k = 6;
  const params = { normalise: 'symmetric', vectors: 'right', k, block: 12, degree: 20, rounds: 8, seed: 0, smallSegment: 16 };
  const { outputs } = runInline(GRAPH_EIGEN, { params, inputs: { ...graph, ...order } });
  const degree = new Float64Array(n);
  for (let v = 0; v < n; v++) for (let e = pattern.indptr[v]; e < pattern.indptr[v + 1]; e++) degree[v] += data[e];
  for (let j = 0; j < k; j++) {
    const psi = Float64Array.from({ length: n }, (_, v) => outputs.vectors[v * k + j]);
    let norm = 0;
    let residual = 0;
    for (let v = 0; v < n; v++) {
      norm += psi[v] ** 2;
      let product = 0;
      for (let e = pattern.indptr[v]; e < pattern.indptr[v + 1]; e++) product += data[e] * psi[pattern.indices[e]];
      residual = Math.max(residual, Math.abs(product / degree[v] - outputs.values[j] * psi[v]));
    }
    assert.ok(Math.abs(Math.sqrt(norm) - 1) < 1e-6, `vector ${j}: length ${Math.sqrt(norm)}`);
    assert.ok(residual < 1e-5, `vector ${j}: D⁻¹K ψ − λ ψ at most ${residual}`);
  }
  // The two parts' stationary vectors: constant on their own part, 0 on the other (the larger part is segment 0).
  const part = vertex => (vertex < 200 ? 0 : 1);
  for (const j of [0, 1]) {
    const on = outputs.segmentOf[j];
    const size = on === 0 ? 200 : 60;
    for (let v = 0; v < n; v++) {
      const value = outputs.vectors[v * k + j];
      if (part(v) === on) assert.ok(Math.abs(value * Math.sqrt(size) - 1) < 1e-6);
      else assert.equal(value, 0);
    }
  }
  // The same graph's symmetric vectors are another array: the right ones are `r · φ`, scaled to unit length.
  const symmetric = runInline(GRAPH_EIGEN, { params: { ...params, vectors: 'symmetric' }, inputs: { ...graph, ...order } }).outputs;
  assert.deepEqual(symmetric.values, outputs.values);
  assert.throws(() => runInline(GRAPH_EIGEN, { params: { ...params, vectors: 'left' }, inputs: { ...graph, ...order } }), /vectors is 'left', not one of symmetric, right/);
});

test('the multiscale space: Palantir\'s eigengap rule, case by case', () => {
  // The largest fall; under 3, the second; under 3 again, 3; of equal falls the later.
  assert.equal(eigengapEigs([1, 0.99, 0.97, 0.9, 0.89], 5), 3);
  assert.equal(eigengapEigs([1, 0.95, 0.94, 0.93, 0.7, 0.69], 6), 4);
  assert.equal(eigengapEigs([1, 0.5, 0.45, 0.4, 0.2, 0.19], 6), 4);
  assert.equal(eigengapEigs([1, 0.5, 0.4, 0.39], 4), 3);
  assert.equal(eigengapEigs([1, 0.875, 0.75, 0.5, 0.25, 0.125], 6), 4);
  assert.equal(eigengapEigs([1, 0.2], 2), 3);
  assert.equal(eigengapEigs([1], 1), 3);
  const spaceOf = (values, segmentOf, nEigs = null, n = 3) => {
    const k = values.length;
    const vectors = Float32Array.from({ length: n * k }, (_, at) => (at % k) + 1 + Math.floor(at / k) / 10);
    const { outputs, summary } = runInline(MULTISCALE_SPACE, { params: { nEigs }, inputs: { vectors, values: Float64Array.from(values), segmentOf: Int32Array.from(segmentOf) } });
    return { space: outputs.space, summary, vectors, k };
  };
  // A connected map: columns 1 … nEigs − 1, each scaled by λ / (1 − λ), each value rounded once.
  const connected = spaceOf([1, 0.9, 0.8, 0.5, 0.45], [0, 0, 0, 0, 0]);
  assert.deepEqual(connected.summary, { cells: 3, columns: 2, eigs: 3, stationary: 1 });
  for (let row = 0; row < 3; row++) {
    for (const [column, from, value] of [[0, 1, 0.9], [1, 2, 0.8]]) {
      assert.equal(connected.space[row * 2 + column], Math.fround(connected.vectors[row * 5 + from] * (value / (1 - value))));
    }
  }
  // A count given.
  assert.deepEqual(spaceOf([1, 0.9, 0.8, 0.5, 0.45], [0, 0, 0, 0, 0], 5).summary, { cells: 3, columns: 4, eigs: 5, stationary: 1 });
  // Three parts: their stationary columns (each part's first) left out, each part's rule over its own stationary value
  // and diffusion values (part 0: 0.95, 0.8 of 0.95, 0.8, 0.79; part 2: its one, 0.94; part 1: none), in the map's
  // order; a column that holds no pair left out.
  const parts = spaceOf([1, 1, 1, 0.95, 0.94, 0.8, 0.79, NaN], [0, 2, 1, 0, 2, 0, 0, -1]);
  assert.deepEqual(parts.summary, { cells: 3, columns: 3, eigs: 3, stationary: 3 });
  for (let row = 0; row < 3; row++) {
    for (const [column, from, value] of [[0, 3, 0.95], [1, 4, 0.94], [2, 5, 0.8]]) {
      assert.equal(parts.space[row * 3 + column], Math.fround(parts.vectors[row * 8 + from] * (value / (1 - value))));
    }
  }
  // Two parts whose eigenvalues together fall most after the first part's two: a rule over both at once keeps only
  // those, and the second part would vary on none. Each part's own keeps two of each.
  const apart = spaceOf([1, 1, 0.99, 0.98, 0.6, 0.5], [0, 1, 0, 0, 1, 1]);
  assert.deepEqual(eigengapEigs([1, 0.99, 0.98, 0.6, 0.5], 5), 3, 'over both parts at once: the first part\'s two columns alone');
  assert.deepEqual(apart.summary, { cells: 3, columns: 4, eigs: 3, stationary: 2 });
  for (let row = 0; row < 3; row++) {
    for (const [column, from, value] of [[0, 2, 0.99], [1, 3, 0.98], [2, 4, 0.6], [3, 5, 0.5]]) {
      assert.equal(apart.space[row * 4 + column], Math.fround(apart.vectors[row * 6 + from] * (value / (1 - value))));
    }
  }
  // A count given holds for each part; fewer diffusion columns than asked keeps them all; none keeps none.
  assert.deepEqual(spaceOf([1, 1, 0.99, 0.98, 0.6, 0.5], [0, 1, 0, 0, 1, 1], 2).summary, { cells: 3, columns: 2, eigs: 2, stationary: 2 });
  assert.deepEqual(spaceOf([1, 1, 0.9, 0.7], [0, 1, 0, 1], 4).summary, { cells: 3, columns: 2, eigs: 4, stationary: 2 });
  assert.deepEqual(spaceOf([1, 1, NaN], [0, 1, -1]).summary, { cells: 3, columns: 0, eigs: 3, stationary: 2 });
  assert.throws(() => spaceOf([1, 0.9], [0, 0], 3), /nEigs is 3: null \(the eigengap\) or a whole number from 2 to the 2 eigenvalues/);
});

test('palantir-diffmap: two far groups fall into two parts, and a latent row that is not finite has no coordinates; both are said', () => {
  const rng = makeStream(4);
  const cells = 300;
  const width = 4;
  // Two halves of points spread evenly in a unit cube, the second far away: no cell of one half is among the other's nearest.
  const latent = Float32Array.from({ length: cells * width }, (_, at) => rng.unit() + (at % width === 0 && at >= (cells / 2) * width ? 1000 : 0));
  latent.fill(NaN, 7 * width, 8 * width);
  const made = palantirDiffmapOf(latent, width, { n_components: 6, knn: 12 });
  assert.equal(made.summary.segments, 2);
  assert.equal(made.summary.non_finite, 1);
  assert.equal(made.summary.isolated, 1);
  assert.equal(made.summary.cells, cells - 1);
  const vectors = elementOf(made, 'obsm', 'DM_EigenVectors').array.values;
  const space = elementOf(made, 'obsm', 'DM_EigenVectors_multiscaled').array;
  for (let j = 0; j < 6; j++) assert.ok(Number.isNaN(vectors[7 * 6 + j]));
  for (let j = 0; j < space.shape[1]; j++) assert.ok(Number.isNaN(space.values[7 * space.shape[1] + j]));
  // Every value of the space finite elsewhere: no part's stationary column is scaled by 1 / (1 − 1).
  for (let cell = 0; cell < cells; cell++) if (cell !== 7) for (let j = 0; j < space.shape[1]; j++) assert.ok(Number.isFinite(space.values[cell * space.shape[1] + j]));
  const notes = METHOD.notes(made.summary);
  assert.ok(notes.some(note => note.includes('falls into 2 connected parts')), notes.join(' '));
  assert.ok(notes.some(note => note.includes('1 cell with a latent value that is not finite has no neighbors')), notes.join(' '));
  assert.ok(notes.some(note => note.includes('1 cell with no edge has no coordinates')), notes.join(' '));
});
