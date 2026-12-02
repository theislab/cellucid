/**
 * The method `diffmap` (`assets/js/app/compute/methods/diffmap.js`,
 * `kernels/diffmap.js`), held to what scanpy's `tl.diffmap` writes. The
 * programs it runs are held by `numerics-trajectory` (the eigenpairs against
 * the dense eigen problem and closed forms); this file holds the method:
 * what its recipe records, the elements it writes with their keys and
 * structures, its summary and notes, and its numbers against scanpy's ARPACK
 * on real graphs:
 *
 * - the PBMC (11,769 cells, scanpy's chain; the graph and scanpy's
 *   `X_diffmap` and `diffmap_evals` in the fixtures) and Pancreas (3,696
 *   cells, the stored graph of `cellucid-datasets`, read as the app reads
 *   it; skipped where that repository is not checked out): every eigenvalue
 *   within 10⁻⁶ of scanpy's, and the sine of the largest principal angle
 *   between each leading subspace and scanpy's at most 10⁻⁴;
 * - Pancreas's two cells with no edge have no coordinates, and are counted;
 * - a graph that falls apart, and one with fewer cells than components, say
 *   so in the notes.
 *
 * References: `tests/fixtures/compute/trajectory-reference/`
 * (`scripts/generate-trajectory-reference.py`, scanpy 1.11.5).
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import { DIFFMAP_KERNEL } from '../assets/js/app/compute/kernels/diffmap.js';
import { methodOf } from '../assets/js/app/compute/methods/index.js';
import { fillGraph, graphShape } from '../assets/js/data/anndata/reader/compute-reads.js';
import { symmetricEigen, symmetricEigenValuesAt, symmetricEigenWorkLength } from '../assets/js/numerics/linalg/sym-eigen.js';
import { exampleGraph } from '../assets/js/numerics/programs/graph-input.js';
import { patternOfEdges } from '../assets/js/numerics/programs/graph-order.js';
import { makeStream } from '../assets/js/numerics/rng.js';
import { siblingRoot } from '../scripts/shared-files.mjs';
import { computeInline } from './helpers/compute-inline.mjs';
import { elementOf, resolvedMethod } from './helpers/compute-run.mjs';
import { folderReaderOf, graphTargets } from './helpers/compute-reads.mjs';

const METHOD = methodOf('diffmap');
const FIXTURES = new URL('./fixtures/compute/trajectory-reference/', import.meta.url);
const INDEX = JSON.parse(readFileSync(new URL('trajectory.json', FIXTURES), 'utf8'));
const DATASETS_ROOT = siblingRoot('cellucid-datasets');
/** The bars against scanpy's ARPACK (developer doc 40, the trajectory's numerics). */
const EIGENVALUE_BAR = 1e-6;
const SUBSPACE_BAR = 1e-4;

/** A fixture's array, by its entry in the index. */
function typed({ file, type }) {
  const bytes = readFileSync(new URL(file, FIXTURES));
  const Type = { f32: Float32Array, f64: Float64Array, i32: Int32Array, u16: Uint16Array }[type];
  return new Type(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
}

/** A diffusion map of a graph handed over as the reader hands one, with the options not at their default. */
function diffmapOf(graph, options = {}) {
  const cells = graph.indptr.length - 1;
  const entry = resolvedMethod('diffmap', options, { cells, entriesMost: graph.indices.length });
  const [made] = computeInline([{ ...entry, arrays: { graph: { diagonal: new Float32Array(cells), ...graph } } }]);
  return { ...made, resolved: entry.resolved };
}

/**
 * How a diffusion map measures against scanpy's: the largest eigenvalue error, and the sine of the largest
 * principal angle between each leading subspace (columns 0 … m − 1) and scanpy's, over the cells both give
 * coordinates.
 */
function measured(vectors, values, reference, evals, k) {
  const n = vectors.length / k;
  const rows = [];
  for (let cell = 0; cell < n; cell++) if (!Number.isNaN(vectors[cell * k])) rows.push(cell);
  const cosine = new Float64Array(k * k);
  for (let i = 0; i < k; i++) {
    for (let j = 0; j < k; j++) {
      let both = 0;
      let mine = 0;
      let theirs = 0;
      for (const cell of rows) {
        both += reference[cell * k + i] * vectors[cell * k + j];
        theirs += reference[cell * k + i] ** 2;
        mine += vectors[cell * k + j] ** 2;
      }
      cosine[i * k + j] = both / Math.sqrt(mine * theirs);
    }
  }
  const sines = [];
  for (let m = 1; m <= k; m++) {
    const gram = new Float64Array(m * m);
    for (let i = 0; i < m; i++) for (let j = 0; j < m; j++) for (let x = 0; x < m; x++) gram[i * m + j] += cosine[x * k + i] * cosine[x * k + j];
    const work = new Float64Array(symmetricEigenWorkLength(m));
    symmetricEigen(gram, m, work);
    sines.push(Math.sqrt(Math.max(0, 1 - work[symmetricEigenValuesAt(m) + m - 1])));
  }
  const eigenvalueError = Math.max(...Array.from({ length: k }, (_, j) => Math.abs(values[j] - evals[j])));
  return { eigenvalueError, sines, rows: rows.length };
}

/** The elements and numbers of a diffusion map against scanpy's on one dataset. */
function assertAgainstScanpy(made, dataset, what) {
  const k = 15;
  const embedding = elementOf(made, 'obsm', 'X_diffmap').array;
  const evals = elementOf(made, 'uns', 'diffmap_evals').value;
  assert.deepEqual(embedding.shape, [dataset.cells, k]);
  assert.equal(evals.length, k, 'the eigenvalues an array, one a component');
  const reference = typed(dataset.diffmap.X_diffmap);
  const { eigenvalueError, sines, rows } = measured(embedding.values, evals, reference, dataset.diffmap.evals, k);
  assert.ok(eigenvalueError < EIGENVALUE_BAR, `${what}: eigenvalues within ${eigenvalueError} of scanpy's`);
  sines.forEach((sine, at) => assert.ok(sine <= SUBSPACE_BAR, `${what}: the leading ${at + 1} components' subspace: sine ${sine}`));
  assert.equal(rows, dataset.graph.componentSizes[0], `${what}: every cell of the connected part has coordinates`);
  assert.ok(made.summary.residual < SUBSPACE_BAR, `${what}: residual ${made.summary.residual}`);
}

test('diffmap is the method whose kernel this file validates', () => {
  assert.equal(METHOD.kernel, DIFFMAP_KERNEL);
});

test('diffmap: its recipe records the operator, the block, the filter, the rounds and the seed', () => {
  const { params, seed, columns } = DIFFMAP_KERNEL.resolve({ ...METHOD.options.defaults(), n_comps: 10, random_state: 4 }, { cells: 1000 });
  assert.deepEqual(params, { n_comps: 10, normalise: 'density', block: 19, degree: 20, rounds: 8, small_segment: 160 });
  assert.equal(seed, 4);
  assert.deepEqual(columns, {});
  // scanpy refuses two components or fewer: so does the option.
  assert.equal(METHOD.options.entry('n_comps').min, 3);
  assert.equal(METHOD.options.entry('n_comps').default, 15);
});

test('diffmap: on the PBMC, scanpy\'s keys and every eigenvalue and leading subspace within the bars of its ARPACK', () => {
  const dataset = INDEX.datasets.pbmc;
  const { connectivities } = dataset.graph;
  const graph = { indptr: typed(connectivities.indptr), indices: Int32Array.from(typed(connectivities.indices)), data: typed(connectivities.data) };
  const made = diffmapOf(graph);
  assert.deepEqual(made.elements.map(element => [element.slot, element.key, element.role]), [['obsm', 'X_diffmap', 'intermediate'], ['uns', 'diffmap_evals', 'intermediate']]);
  assertAgainstScanpy(made, dataset, 'PBMC');
  assert.deepEqual({ ...made.summary, eigenvalue_2: null, gap: null, residual: null }, {
    cells: dataset.cells, components: 15, unmade: 0, segments: 1, isolated: 0, eigenvalue_2: null, gap: null, residual: null, products: made.summary.products,
  });
  assert.ok(Math.abs(made.summary.eigenvalue_2 - dataset.diffmap.evals[1]) < EIGENVALUE_BAR);
  assert.ok(made.summary.products <= 161);
  assert.deepEqual(METHOD.notes(made.summary), []);
});

test('diffmap: on Pancreas\'s stored graph as the app reads it, within the bars; its two cells with no edge have no coordinates', async t => {
  if (DATASETS_ROOT === null) {
    t.skip('cellucid-datasets is not checked out beside this repository');
    return;
  }
  const dataset = INDEX.datasets.pancreas;
  const reader = await folderReaderOf(t, path.join(DATASETS_ROOT, 'anndata', 'pancreas.zarr'));
  const shape = await graphShape(reader, dataset.graph.key);
  const given = graphTargets(shape.n, shape.nnzBound, { diagonal: true });
  await fillGraph(reader, dataset.graph.key, { targets: given.targets, signal: new AbortController().signal });
  const graph = await given.taken();
  assert.equal(graph.indices.length, dataset.graph.entries);
  const made = diffmapOf(graph);
  assertAgainstScanpy(made, dataset, 'Pancreas');
  assert.equal(made.summary.isolated, 2);
  assert.equal(made.summary.cells, dataset.cells - 2);
  const embedding = elementOf(made, 'obsm', 'X_diffmap').array.values;
  // The cells with no edge: those scanpy's spectral reference leaves out for the same reason.
  for (const cell of dataset.spectral.leftOut) for (let j = 0; j < 15; j++) assert.ok(Number.isNaN(embedding[cell * 15 + j]), `cell ${cell} has no coordinates`);
  assert.deepEqual(METHOD.notes(made.summary), ['2 cells with no edge have no coordinates.']);
});

test('diffmap: a graph that falls apart says so; one whose parts hold fewer cells than components leaves the rest NaN', () => {
  const parts = diffmapOf(exampleGraph(makeStream(5), { n: 400, groups: 4, degree: 1 }), { n_comps: 6 });
  assert.ok(parts.summary.segments > 3, `${parts.summary.segments} parts`);
  assert.ok(METHOD.notes(parts.summary).some(note => note.includes('connected parts')));
  // Every part's own eigenvalue 1 comes first; the first diffusion eigenvalue is the first below it.
  const evals = elementOf(parts, 'uns', 'diffmap_evals').value;
  assert.ok(evals.subarray(0, Math.min(6, parts.summary.segments)).every(value => value === 1));
  assert.equal(parts.summary.eigenvalue_2, evals.find(value => value < 1) ?? 0);

  const tiny = { ...patternOfEdges(5, [[0, 1], [1, 2], [3, 4]]) };
  const few = diffmapOf({ ...tiny, data: new Float32Array(tiny.indices.length).fill(1) }, { n_comps: 7 });
  assert.equal(few.summary.components, 5);
  assert.equal(few.summary.unmade, 2);
  const values = elementOf(few, 'uns', 'diffmap_evals').value;
  assert.ok(Number.isNaN(values[5]) && Number.isNaN(values[6]));
  const embedding = elementOf(few, 'obsm', 'X_diffmap').array.values;
  for (let cell = 0; cell < 5; cell++) assert.ok(Number.isNaN(embedding[cell * 7 + 6]));
  assert.ok(METHOD.notes(few.summary).some(note => note.includes('5 eigenvectors of the 7 asked for')));
});
