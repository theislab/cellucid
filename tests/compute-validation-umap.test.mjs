/**
 * The method `umap` (`assets/js/app/compute/methods/umap.js`,
 * `kernels/umap.js`), held to what scanpy's `tl.umap` writes, to umap-learn's
 * layout of the same data and to numbers computed here independently. The
 * program it runs is held by `numerics-umap`; this file holds the method:
 * what its recipe records, the elements it writes with their keys and their
 * `uns` record as scanpy writes it, and its summary.
 *
 * References: `tests/fixtures/numerics/graph-reference.json` (a latent space
 * of planted groups, umap-learn's curve and the trustworthiness of its
 * layout) and `tests/fixtures/compute/scanpy-records.json` (scanpy's
 * records; `scripts/generate-compute-fixtures.py`).
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { UMAP_KERNEL } from '../assets/js/app/compute/kernels/umap.js';
import { methodOf } from '../assets/js/app/compute/methods/index.js';
import { elementOf, runOnLatent } from './helpers/compute-run.mjs';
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
    { n_components: 3, min_dist: 0.5, spread: 1, a: null, b: null, init: 'pca', maxiter: 300, alpha: 1, gamma: 1, negative_sample_rate: 5, dimensions: 8 },
  );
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

  // Its summary, counted here.
  assert.deepEqual(Object.keys(flat.summary), METHOD.summary.map(entry => entry.key));
  assert.deepEqual(flat.summary, { cells: CELLS, epochs: 300, dimensions: 2, non_finite: 0 });
  assert.deepEqual(deep.summary, { cells: CELLS, epochs: 300, dimensions: 3, non_finite: 0 });
  assert.deepEqual(named.summary, { cells: CELLS, epochs: 20, dimensions: 2, non_finite: 0 });
  assert.deepEqual(METHOD.diagnostics(flat.summary), []);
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
  assert.equal(METHOD.diagnostics(made.summary).length, 1);
});

test('umap: the scanpy line gives a graph with no record of its own the record scanpy\'s UMAP ran on', () => {
  const { record, readBy } = RECORDS.read.graphOfItsOwn;
  assert.deepEqual(readBy, { 'tl.umap': true });
  const line = METHOD.code({ ...DEFAULTS, graph: record.connectivities_key });
  assert.ok(line.startsWith(`adata.uns["${record.connectivities_key}"] = ${JSON.stringify(record).replaceAll('":', '": ').replaceAll(',"', ', "')}; sc.tl.umap(`), line);
  assert.ok(line.includes(`neighbors_key="${record.connectivities_key}"`), line);
  // A graph named as a neighbors result's is named by that result, as scanpy names it.
  assert.ok(METHOD.code({ ...DEFAULTS, graph: 'near_connectivities' }).includes('neighbors_key="near"'));
  assert.ok(!METHOD.code(DEFAULTS).includes('neighbors_key'));
});
