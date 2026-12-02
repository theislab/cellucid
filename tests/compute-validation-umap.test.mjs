/**
 * The method `umap` (`assets/js/app/compute/methods/umap.js`,
 * `kernels/umap.js`), held to what scanpy's `tl.umap` writes, to umap-learn's
 * layout of the same data and to numbers computed here independently. The
 * programs it runs are held by `numerics-umap`; this file holds the method:
 * what its recipe records, the elements it writes with their keys and their
 * `uns` record as scanpy writes it, its summary, and each of its starts:
 *
 * - spectral: on Pancreas (its stored graph, read as the app reads it;
 *   skipped where `cellucid-datasets` is not checked out) and the PBMC, the
 *   two non-trivial eigenvectors of the recipe's solve span umap-learn's
 *   `spectral_layout` vectors (the sine of the largest principal angle at
 *   most 10⁻³), and on Pancreas the layout keeps the latent's neighbours
 *   within 0.005 of umap-learn's own layout from its spectral start
 *   (trustworthiness at 15; the PBMC's, which compares every pair of 11,769
 *   cells, is the decision record's);
 * - PAGA: in 2 and 3 dimensions, from a record's places or one never laid
 *   out, each cell in its group's box.
 *
 * References: `tests/fixtures/numerics/graph-reference.json` (a latent space
 * of planted groups, umap-learn's curve and the trustworthiness of its
 * layout), `tests/fixtures/compute/scanpy-records.json` (scanpy's records;
 * `scripts/generate-compute-fixtures.py`) and
 * `tests/fixtures/compute/trajectory-reference/` (umap-learn's spectral
 * layouts and the trustworthiness of its layouts from them;
 * `scripts/generate-trajectory-reference.py`).
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { UMAP_KERNEL } from '../assets/js/app/compute/kernels/umap.js';
import { methodOf } from '../assets/js/app/compute/methods/index.js';
import { upgradeParams } from '../assets/js/app/actions/catalog.js';
import { runInline } from '../assets/js/numerics/engine/inline.js';
import { GRAPH_EIGEN } from '../assets/js/numerics/programs/graph-eigen.js';
import { GRAPH_ORDER } from '../assets/js/numerics/programs/graph-order.js';
import { exampleGraph } from '../assets/js/numerics/programs/graph-input.js';
import { draw, key3, makeStream, unit } from '../assets/js/numerics/rng.js';
import { computeInline } from './helpers/compute-inline.mjs';
import { elementOf, resolvedMethod, runOnLatent } from './helpers/compute-run.mjs';
import { datasetReader, readGraph, readRows } from './helpers/dataset-folder.mjs';
import { trustworthiness } from './helpers/layout-quality.mjs';
import { graphReference, unpacked } from './helpers/numerics-fixtures.mjs';

const REFERENCE = graphReference().layout;
const RECORDS = JSON.parse(readFileSync(new URL('./fixtures/compute/scanpy-records.json', import.meta.url), 'utf8'));
const METHOD = methodOf('umap');
const DEFAULTS = METHOD.options.defaults();
const resolve = (options, shape = { cells: 1000, width: 8 }) => UMAP_KERNEL.resolve({ ...DEFAULTS, ...options }, shape);
const LATENT = unpacked(REFERENCE.latent.values);
const WIDTH = REFERENCE.latent.d;
const CELLS = LATENT.length / WIDTH;
/** The neighbors a layout is judged at, as the reference judged umap-learn's. */
const JUDGED_AT = 15;

test('umap is the method whose kernel this file validates', () => {
  assert.equal(METHOD.kernel, UMAP_KERNEL);
});

test('umap: its recipe records umap-learn\'s curve for the distances asked, the start, the epochs and the seed', () => {
  for (const { spread, minDist, a, b } of REFERENCE.curves) {
    const { params } = resolve({ spread, min_dist: minDist });
    assert.ok(Math.abs(params.a - a) < 1e-5 * a && Math.abs(params.b - b) < 1e-5 * b, `spread ${spread}, min_dist ${minDist}: a ${params.a}, b ${params.b} against umap-learn's ${a}, ${b}`);
  }
  const { params, seed, columns } = resolve({ random_state: 4, n_components: 3 });
  assert.deepEqual(
    { ...params, a: null, b: null },
    { n_components: 3, min_dist: 0.5, spread: 1, a: null, b: null, init_pos: 'pca', maxiter: 300, alpha: 1, gamma: 1, negative_sample_rate: 5, dimensions: 8 },
  );
  // A spectral start records its solve's fixed work; a PAGA start the layout of the groups it may make, and no latent.
  const spectral = resolve({ init_pos: 'spectral' }).params;
  assert.deepEqual([spectral.start_block, spectral.start_degree, spectral.start_rounds, spectral.start_small_segment], [8, 20, 10, 160]);
  const paga = resolve({ init_pos: 'paga', n_components: 3 }).params;
  assert.deepEqual([paga.paga_iterations, paga.paga_threshold, paga.dimensions], [500, 0.01, undefined]);
  assert.throws(() => resolve({ init_pos: 'random' }), /starts from pca, spectral, paga/);
  assert.equal(seed, 4);
  assert.deepEqual(columns, {});
  // The learning rate is scanpy's `alpha`, 1 unless asked: a value the numbers depend on, so the recipe holds it.
  assert.equal(METHOD.options.entry('alpha').scanpy, 'alpha');
  assert.equal(resolve({ alpha: 0.5 }).params.alpha, 0.5);
  assert.throws(() => resolve({ alpha: 0 }), /alpha is 0/);
  // What the layout program cannot compute is refused before anything is read.
  assert.throws(() => resolve({ min_dist: 3, spread: 1 }), /min_dist from 0 to under three times/);
  assert.throws(() => resolve({ n_components: 4 }), /2 or 3 dimensions/);
  assert.throws(() => resolve({ maxiter: 0 }), /epochs is 0/);
});

test('umap: after neighbors of the same latent it writes scanpy\'s keys and record, and a layout as true to the latent as umap-learn\'s', () => {
  const { made: [, flat, deep, named, slow] } = runOnLatent(LATENT, WIDTH, [
    ['umap', {}],
    ['umap', { n_components: 3 }],
    ['umap', { key_added: 'X_mine', random_state: 4, maxiter: 20 }],
    ['umap', { key_added: 'X_slow', random_state: 4, maxiter: 20, alpha: 0.25 }],
  ], { n_neighbors: REFERENCE.nNeighbors });

  // Two dimensions, the usual name: scanpy's keys and scanpy's record.
  assert.deepEqual(flat.elements.map(element => [element.slot, element.key, element.role]), [['obsm', 'X_umap', 'final'], ['uns', 'umap', 'final']]);
  assert.deepEqual(flat.elements.filter(element => element.slot === 'obsm').map(element => element.key), RECORDS.written.umap.usual.obsm);
  const record = elementOf(flat, 'uns', 'umap').value;
  const scanpyRecord = RECORDS.written.umap.usual.uns.umap;
  assert.deepEqual(Object.keys(record.params), Object.keys(scanpyRecord.params), 'a seed of 0 is not recorded, as scanpy does not');
  for (const part of ['a', 'b']) assert.ok(Math.abs(record.params[part] - scanpyRecord.params[part]) < 1e-5, `${part}: ${record.params[part]} against scanpy's ${scanpyRecord.params[part]}`);

  const layout = elementOf(flat, 'obsm', 'X_umap').array;
  assert.deepEqual(layout.shape, [CELLS, 2]);
  assert.ok(layout.values instanceof Float32Array && layout.values.length === CELLS * 2 && layout.values.every(Number.isFinite));
  const umapLearn = REFERENCE.umapLearn.runs.find(run => run.dim === 2 && run.minDist === 0.5);
  const trust = trustworthiness(LATENT, WIDTH, layout.values, 2, JUDGED_AT);
  assert.ok(trust > umapLearn.trustworthinessDefaultEpochs - 0.005, `trustworthiness ${trust} against umap-learn's ${umapLearn.trustworthinessDefaultEpochs}`);
  assert.ok(trust > umapLearn.trustworthinessOfStart, 'and above its own start\'s');

  // Three dimensions: a result of its own name, which never takes the place of the one in two.
  assert.deepEqual(deep.elements.map(element => [element.slot, element.key]), [['obsm', 'X_umap_3d'], ['uns', 'umap_3d']]);
  const solid = elementOf(deep, 'obsm', 'X_umap_3d').array;
  assert.deepEqual(solid.shape, [CELLS, 3]);
  const umapLearn3 = REFERENCE.umapLearn.runs.find(run => run.dim === 3);
  const trust3 = trustworthiness(LATENT, WIDTH, solid.values, 3, JUDGED_AT);
  assert.ok(trust3 > umapLearn3.trustworthinessDefaultEpochs - 0.005, `trustworthiness ${trust3} against umap-learn's ${umapLearn3.trustworthinessDefaultEpochs}`);

  // A name of the person's is the key of the embedding and of its record, and a seed other than 0 is recorded: scanpy's.
  assert.deepEqual(named.elements.map(element => [element.slot, element.key]), [['obsm', 'X_mine'], ['uns', 'X_mine']]);
  assert.deepEqual(named.elements.filter(element => element.slot === 'obsm').map(element => element.key), RECORDS.written.umap.named.obsm);
  assert.deepEqual(Object.keys(elementOf(named, 'uns', 'X_mine').value.params), Object.keys(RECORDS.written.umap.named.uns.X_mine.params));
  assert.equal(elementOf(named, 'uns', 'X_mine').value.params.random_state, RECORDS.written.umap.named.uns.X_mine.params.random_state);

  // Another learning rate is another layout of the same cells, and scanpy's record does not hold it.
  assert.notDeepEqual([...elementOf(slow, 'obsm', 'X_slow').array.values], [...elementOf(named, 'obsm', 'X_mine').array.values]);
  assert.deepEqual(elementOf(slow, 'uns', 'X_slow').value.params, elementOf(named, 'uns', 'X_mine').value.params);
  assert.ok(METHOD.code({ ...DEFAULTS, alpha: 0.25 }).includes('alpha=0.25'), 'the scanpy line asks for the same');

  // Its summary, counted here: a start from the principal components says nothing of a start's own numbers.
  assert.deepEqual(Object.keys(flat.summary), METHOD.summary.filter(entry => entry.when === null).map(entry => entry.key));
  assert.deepEqual(flat.summary, { cells: CELLS, epochs: 300, dimensions: 2, non_finite: 0 });
  assert.deepEqual(deep.summary, { cells: CELLS, epochs: 300, dimensions: 3, non_finite: 0 });
  assert.deepEqual(named.summary, { cells: CELLS, epochs: 20, dimensions: 2, non_finite: 0 });
  assert.deepEqual(METHOD.notes(flat.summary), []);
});

test('umap: a cell whose latent row is not finite has no position, and the summary counts it', () => {
  const latent = LATENT.slice(0, 400 * WIDTH);
  const unplaced = [3, 250];
  latent[unplaced[0] * WIDTH] = NaN;
  latent[unplaced[1] * WIDTH + 2] = Infinity;
  const { made: [, made] } = runOnLatent(latent, WIDTH, [['umap', { maxiter: 10 }]]);
  const { values } = elementOf(made, 'obsm', 'X_umap').array;
  let placed = 0;
  for (let cell = 0; cell < 400; cell++) {
    const finite = Number.isFinite(values[2 * cell]) && Number.isFinite(values[2 * cell + 1]);
    assert.equal(finite, !unplaced.includes(cell), `cell ${cell}`);
    if (finite) placed++;
    else assert.ok(Number.isNaN(values[2 * cell]) && Number.isNaN(values[2 * cell + 1]), `cell ${cell} is a row of NaN`);
  }
  assert.deepEqual(made.summary, { cells: placed, epochs: 10, dimensions: 2, non_finite: unplaced.length });
  assert.equal(METHOD.notes(made.summary).length, 1);
});

test('umap: a step recorded at version 1 starts from the principal components, as every layout of version 1 did', () => {
  const definition = { type: METHOD.action, version: METHOD.version, upgrade: METHOD.upgrade };
  const recorded = { ...DEFAULTS, init_pos: undefined, init_paga: undefined };
  delete recorded.init_pos;
  delete recorded.init_paga;
  assert.equal(METHOD.version, 2);
  assert.deepEqual(upgradeParams(definition, 1, recorded), { ...recorded, init_pos: 'pca', init_paga: null });
});

/** A fixture array of the trajectory references, by its entry in the index. */
const TRAJECTORY = new URL('./fixtures/compute/trajectory-reference/', import.meta.url);
const TRAJECTORY_INDEX = JSON.parse(readFileSync(new URL('trajectory.json', TRAJECTORY), 'utf8'));
function typed({ file, type }) {
  const bytes = readFileSync(new URL(file, TRAJECTORY));
  const Type = { f32: Float32Array, i32: Int32Array, u16: Uint16Array }[type];
  return new Type(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
}
/** The bar of a spectral start's eigenvectors against umap-learn's (developer doc 40, the trajectory's numerics). */
const SPECTRAL_SUBSPACE_BAR = 1e-3;

/**
 * The eigenvectors a spectral start of `graph` is made of, solved with the
 * work the method's recipe records, in its connected parts: the largest's
 * non-trivial pairs 1 … dim, each vertex's row, NaN off the part.
 */
function spectralVectors(graph, dim) {
  const n = graph.indptr.length - 1;
  const { params, seed } = UMAP_KERNEL.resolve({ ...DEFAULTS, init_pos: 'spectral', n_components: dim }, { cells: n, width: 2 });
  const selfWeight = graph.diagonal ?? new Float32Array(0);
  const order = runInline(GRAPH_ORDER, { params: {}, inputs: { indptr: graph.indptr, indices: graph.indices, selfWeight } }).outputs;
  const segStart = new Int32Array(n + 1);
  segStart.set(order.segStart);
  const k = dim + 1;
  const run = runInline(GRAPH_EIGEN, {
    params: { normalise: 'symmetric', answer: 'segments', k, block: params.start_block, degree: params.start_degree, rounds: params.start_rounds, smallSegment: params.start_small_segment, seed },
    inputs: { indptr: graph.indptr, indices: graph.indices, data: graph.data, selfWeight, perm: order.perm, inv: order.inv, label: order.label, segStart },
  });
  return { vectors: run.outputs.vectors, label: order.label, k, summary: run.summary };
}

/** The sine of the largest principal angle between two subspaces of `rows`, each spanned by the columns given. */
function subspaceSine(rows, mine, theirs, columns) {
  const basis = columnsOf => {
    // Gram-Schmidt, twice, in float64.
    const vectors = columnsOf.map(column => Float64Array.from(rows, row => column(row)));
    for (let pass = 0; pass < 2; pass++) {
      for (let j = 0; j < vectors.length; j++) {
        for (let i = 0; i < j; i++) {
          let dot = 0;
          for (let r = 0; r < rows.length; r++) dot += vectors[i][r] * vectors[j][r];
          for (let r = 0; r < rows.length; r++) vectors[j][r] -= dot * vectors[i][r];
        }
        let norm = 0;
        for (let r = 0; r < rows.length; r++) norm += vectors[j][r] ** 2;
        for (let r = 0; r < rows.length; r++) vectors[j][r] /= Math.sqrt(norm);
      }
    }
    return vectors;
  };
  const Q = basis(mine);
  const U = basis(theirs);
  // The residual of each of U's columns off Q's span: its largest is the sine of the largest angle, for equal dimensions.
  let largest = 0;
  for (let j = 0; j < columns; j++) {
    const residual = Float64Array.from(U[j]);
    for (let i = 0; i < columns; i++) {
      let dot = 0;
      for (let r = 0; r < rows.length; r++) dot += Q[i][r] * U[j][r];
      for (let r = 0; r < rows.length; r++) residual[r] -= dot * Q[i][r];
    }
    let norm = 0;
    for (let r = 0; r < rows.length; r++) norm += residual[r] ** 2;
    largest = Math.max(largest, Math.sqrt(norm));
  }
  return largest;
}

/** Each column's subspace sine of a spectral start's eigenvectors against umap-learn's, in 2 and 3 dimensions. */
function assertSpectralAgainstUmapLearn(graph, dataset, what) {
  const reference = dataset.spectral;
  const left = new Set(reference.leftOut);
  for (const dim of [2, 3]) {
    const { vectors, label, k, summary } = spectralVectors(graph, dim);
    const n = graph.indptr.length - 1;
    const rows = [];
    for (let cell = 0; cell < n; cell++) if (!left.has(cell)) rows.push(cell);
    assert.equal(rows.length, reference.cells);
    // umap-learn's rows are the largest part's cells in order; Cellucid's part 0 is that part.
    const at = new Map(rows.map((cell, row) => [cell, row]));
    for (const cell of rows) assert.equal(label[cell], 0, `${what}: cell ${cell} is of the largest part`);
    const theirs = typed(reference[`dim${dim}`]);
    const sine = subspaceSine(
      rows,
      Array.from({ length: dim }, (_, j) => cell => vectors[cell * k + j + 1]),
      Array.from({ length: dim }, (_, j) => cell => theirs[at.get(cell) * dim + j]),
      dim,
    );
    assert.ok(sine <= SPECTRAL_SUBSPACE_BAR, `${what}, ${dim}D: the sine of the largest angle to umap-learn's is ${sine}`);
    assert.ok(summary.residual < 1e-3, `${what}, ${dim}D: residual ${summary.residual}`);
  }
}

/** The PBMC's graph (`generate-trajectory-reference.py`): scanpy's chain, one connected part. */
function pbmcGraph() {
  const { connectivities } = TRAJECTORY_INDEX.datasets.pbmc.graph;
  return { indptr: typed(connectivities.indptr), indices: Int32Array.from(typed(connectivities.indices)), data: typed(connectivities.data) };
}

test('umap: a spectral start of the PBMC is umap-learn\'s spectral layout, to the bar', () => {
  assertSpectralAgainstUmapLearn(pbmcGraph(), TRAJECTORY_INDEX.datasets.pbmc, 'PBMC');
});

test('umap: on Pancreas\'s stored graph, a spectral start is umap-learn\'s, and its layout keeps the latent\'s neighbours as well as umap-learn\'s from its own', async t => {
  const reader = await datasetReader(t, 'pancreas.zarr');
  if (reader === null) {
    t.skip('cellucid-datasets is not checked out beside this repository');
    return;
  }
  const dataset = TRAJECTORY_INDEX.datasets.pancreas;
  const graph = await readGraph(reader, dataset.graph.key);
  assertSpectralAgainstUmapLearn(graph, dataset, 'Pancreas');
  const cells = dataset.cells;
  // The principal components Pancreas stores, the latent umap-learn's layout was judged in.
  const width = 50;
  const latent = await readRows(reader, 'X_pca', cells, width);
  const entry = resolvedMethod('umap', { init_pos: 'spectral' }, { cells, width, entriesMost: graph.indices.length });
  const [made] = computeInline([{ ...entry, arrays: { graph, rep: { values: latent } } }]);
  const layout = elementOf(made, 'obsm', 'X_umap').array.values;
  const trust = trustworthiness(latent, width, layout, 2, dataset.umap.trustworthinessAt);
  const umapLearn = dataset.umap.trustworthinessSpread.mean;
  assert.ok(Math.abs(trust - umapLearn) <= 0.005 || trust > umapLearn, `trustworthiness ${trust} against umap-learn's ${umapLearn}`);
  // Its two cells with no edge keep their principal-component start, and the summary says so.
  assert.equal(made.summary.start_parts, 1);
  assert.equal(made.summary.start_kept, 2);
  assert.ok(made.summary.start_residual < 1e-3);
  assert.ok(made.summary.start_products <= 201);
  assert.equal(made.summary.non_finite, 0);
  assert.ok(METHOD.notes(made.summary).some(note => note.includes('2 cells of parts of the graph too small for a spectral layout, or with no edge, start at their principal components')));
  assert.ok(METHOD.code({ ...DEFAULTS, init_pos: 'spectral' }).includes('init_pos="spectral"'));
});

/**
 * A PAGA start of a graph of planted groups: cells of group `v mod groups`,
 * a record joining each group to the next, its places `pos` (null: never
 * laid out), handed as a plan hands the record's parts.
 */
function pagaStarted(options, { groups = 5, dim = 2, pos = null } = {}) {
  const cells = 300;
  const graph = exampleGraph(makeStream(2), { n: cells, groups, degree: 5 });
  const codes = Int32Array.from({ length: cells }, (_, cell) => (cell === 7 ? -1 : cell % groups));
  const record = {
    codes,
    edgeA: Uint32Array.from({ length: groups - 1 }, (_, at) => at),
    edgeB: Uint32Array.from({ length: groups - 1 }, (_, at) => at + 1),
    edgeW: Float32Array.from({ length: groups - 1 }, (_, at) => 0.2 + 0.1 * at),
    ...(pos === null ? {} : { pos }),
  };
  const shape = { cells, entriesMost: graph.indices.length, result: { roles: ['paga'], abstractions: { paga: { groups, edges: groups - 1, dimensions: pos === null ? null : dim } } } };
  const entry = resolvedMethod('umap', { init_pos: 'paga', ...options }, shape);
  const [made] = computeInline([{ ...entry, arrays: { graph, paga: record } }]);
  return { made, codes, entry };
}

test('umap: a PAGA start in 2 and 3 dimensions, from the record\'s places or a record never laid out, writes a layout of every cell and says how it started', () => {
  const pos = Float64Array.of(0, 0, 3, 0, 6, 1, 9, 3, 12, 6);
  const placed = pagaStarted({ maxiter: 1 }, { pos });
  // One epoch is the start itself, stretched to [0, 10]: each cell in its group's box, half the way to its nearest
  // group (of equal connectivities the smaller), a cell of no group at the middle of the places.
  const values = elementOf(placed.made, 'obsm', 'X_umap').array.values;
  const nearest = [1, 2, 3, 4, 3];
  const start = new Float32Array(600);
  for (let cell = 0; cell < 300; cell++) {
    const group = placed.codes[cell];
    for (let axis = 0; axis < 2; axis++) {
      if (group < 0) {
        start[2 * cell + axis] = [0, 1, 2, 3, 4].reduce((sum, g) => sum + pos[2 * g + axis], 0) / 5;
        continue;
      }
      const delta = pos[2 * group + axis] - pos[2 * nearest[group] + axis];
      start[2 * cell + axis] = pos[2 * group + axis] - 0.5 * delta + unit(draw(key3(0, cell, axis), 0)) * delta;
    }
  }
  for (let axis = 0; axis < 2; axis++) {
    const along = Array.from({ length: 300 }, (_, cell) => start[2 * cell + axis]);
    const low = Math.min(...along);
    const factor = 10 / (Math.max(...along) - low);
    for (let cell = 0; cell < 300; cell++) assert.equal(values[2 * cell + axis], Math.fround((start[2 * cell + axis] - low) * factor), `cell ${cell}, axis ${axis}`);
  }
  assert.deepEqual(
    { groups: placed.made.summary.start_groups, ungrouped: placed.made.summary.start_ungrouped, laid: placed.made.summary.start_laid_out },
    { groups: 5, ungrouped: 1, laid: false },
  );
  assert.ok(METHOD.notes(placed.made.summary).some(note => note.includes('1 cell in no group of the PAGA starts at the middle of the groups')));
  for (const [options, given] of [[{ maxiter: 30 }, {}], [{ maxiter: 30, n_components: 3 }, { pos }], [{ maxiter: 30, n_components: 3 }, {}]]) {
    const { made } = pagaStarted(options, given);
    const dim = options.n_components ?? 2;
    const layout = elementOf(made, 'obsm', dim === 3 ? 'X_umap_3d' : 'X_umap').array;
    assert.deepEqual(layout.shape, [300, dim]);
    assert.ok(layout.values.every(Number.isFinite));
    assert.equal(made.summary.start_laid_out, true, 'the groups are laid out where the record\'s places are not of the layout\'s dimensions');
  }
  // scanpy's line reads uns['paga']: a PAGA of another name is put there first.
  const named = METHOD.code({ ...DEFAULTS, init_pos: 'paga', init_paga: 'uns/paga_2' });
  assert.ok(named.includes('adata.uns["paga"] = adata.uns["paga_2"]\n') && named.includes('init_pos="paga"'), named);
  assert.ok(!METHOD.code({ ...DEFAULTS, init_pos: 'paga' }).includes('adata.uns["paga"] = '));
});
