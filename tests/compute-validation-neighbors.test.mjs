/**
 * The method `neighbors` (`assets/js/app/compute/methods/neighbors.js`,
 * `kernels/neighbors.js`), held to what scanpy's `pp.neighbors` writes and to
 * numbers computed here independently. The programs it runs are held by
 * their own tests (`numerics-neighbors`, `numerics-graph`); this file holds
 * the method: what its recipe records, the elements it writes and their
 * `uns` record as scanpy writes and reads it, and its summary.
 *
 * References: `tests/fixtures/numerics/graph-reference.json` (scanpy's
 * matrices of a latent space) and `tests/fixtures/compute/scanpy-records.json`
 * (scanpy's records; `scripts/generate-compute-fixtures.py`).
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { NEIGHBORS_KERNEL } from '../assets/js/app/compute/kernels/neighbors.js';
import { KernelRefusal } from '../assets/js/numerics/refusal.js';
import { methodOf } from '../assets/js/app/compute/methods/index.js';
import { recipeId, recipeOf } from '../assets/js/app/compute/recipe.js';
import { exampleLatent } from '../assets/js/numerics/programs/neighbor-exact.js';
import { EXACT_BELOW_CELLS } from '../assets/js/numerics/programs/neighbor-search.js';
import { makeStream } from '../assets/js/numerics/rng.js';
import { LATENT_KEY, elementOf, runOnLatent } from './helpers/compute-run.mjs';
import { graphReference, unpacked, unpackedMatrix } from './helpers/numerics-fixtures.mjs';
import { RECALL_BAR } from '../assets/js/numerics/facts/neighbor-search.js';

const REFERENCE = graphReference();
const RECORDS = JSON.parse(readFileSync(new URL('./fixtures/compute/scanpy-records.json', import.meta.url), 'utf8'));
const METHOD = methodOf('neighbors');
const DEFAULTS = METHOD.options.defaults();
const resolve = (options, shape) => NEIGHBORS_KERNEL.resolve({ ...DEFAULTS, ...options }, shape);

test('neighbors is the method whose kernel this file validates', () => {
  assert.equal(METHOD.kernel, NEIGHBORS_KERNEL);
});

test('neighbors: its recipe records the search that runs, its rule\'s numbers, the columns compared, and a seed only where one is drawn from', async () => {
  // Under the size where the exact search is cheaper: no forest, no rounds, no seed.
  const exact = resolve({}, { cells: EXACT_BELOW_CELLS - 1, width: 30 });
  assert.deepEqual(exact, { params: { n_neighbors: 15, dimensions: 30, metric: 'euclidean', method: 'umap', exact: true }, seed: null, columns: {} });
  // From there the approximate search, with what its rule gives a latent of this size (measured: developer doc 40, the neighbor search).
  const sizes = [
    [{ cells: EXACT_BELOW_CELLS, width: 24 }, { trees: 16, columns_searched: 20, columns_joined: 20 }],
    [{ cells: 561_947, width: 24 }, { trees: 16, columns_searched: 20, columns_joined: 20 }],
    [{ cells: 561_947, width: 50 }, { trees: 24, columns_searched: 30, columns_joined: 30 }],
    [{ cells: 2_000_000, width: 50 }, { trees: 48, columns_searched: 32, columns_joined: 32 }],
    [{ cells: 4_000_000, width: 50 }, { trees: 96, columns_searched: 34, columns_joined: 34 }],
  ];
  for (const [shape, rule] of sizes) {
    const { params, seed } = resolve({ random_state: 7 }, shape);
    assert.deepEqual(params, { n_neighbors: 15, dimensions: shape.width, metric: 'euclidean', method: 'umap', exact: false, ...rule, leaf_size: 30, rounds: 12, delta: 0.001 }, JSON.stringify(shape));
    assert.equal(seed, 7);
  }
  // More neighbors asked for than the rule searches: it searches that many, and a round joins the geometric mean of
  // those and the rule's own (t-SNE's 90 at perplexity 30: 42 of them).
  const many = resolve({ n_neighbors: 41 }, { cells: 100_000, width: 24 }).params;
  assert.deepEqual([many.columns_searched, many.columns_joined], [40, 28]);
  const tsne = resolve({ n_neighbors: 91 }, { cells: 561_947, width: 24 }).params;
  assert.deepEqual([tsne.columns_searched, tsne.columns_joined], [90, 42]);
  // The first columns of a wider latent are what is read, and what the search is sized for.
  const narrowed = resolve({ n_pcs: 10 }, { cells: 100_000, width: 50 });
  assert.deepEqual(narrowed.columns, { rep: [0, 10] });
  assert.equal(narrowed.params.dimensions, 10);
  assert.deepEqual(resolve({ n_pcs: 50 }, { cells: 100, width: 50 }).columns, {}, 'every column is no narrowing');
  assert.throws(() => resolve({ n_pcs: 51 }, { cells: 100, width: 50 }), error => error instanceof KernelRefusal && error.code === 'too-few-columns' && error.facts.columns === 50 && error.facts.asked === 51);

  // One recipe under any seed where nothing is drawn; another seed is another result where the search draws.
  const idOf = (options, shape) => {
    const resolved = resolve(options, shape);
    return recipeId(recipeOf({
      method: METHOD, resolved, inputs: { rep: { key: LATENT_KEY, from: { file: 'file' } } }, scope: { cells: null, n: shape.cells },
      keys: { distances: 'distances', connectivities: 'connectivities', neighbors: 'neighbors' },
    }));
  };
  const small = { cells: 1000, width: 20 };
  const large = { cells: 100_000, width: 20 };
  assert.equal(await idOf({ random_state: 0 }, small), await idOf({ random_state: 9 }, small));
  assert.notEqual(await idOf({ random_state: 0 }, large), await idOf({ random_state: 9 }, large));
  assert.notEqual(await idOf({}, small), await idOf({ n_neighbors: 16 }, small));
});

test('neighbors: from a latent space it writes scanpy\'s two matrices and scanpy\'s record', () => {
  const { nNeighbors, latent } = REFERENCE.weights.scanpy;
  const values = unpacked(latent.values);
  const cells = values.length / latent.d;
  const { made: [made] } = runOnLatent(values, latent.d, [], { n_neighbors: nNeighbors });
  assert.deepEqual(made.elements.map(element => [element.slot, element.key, element.role]), [
    ['obsp', 'distances', 'intermediate'], ['obsp', 'connectivities', 'intermediate'], ['uns', 'neighbors', 'intermediate'],
  ]);
  assert.deepEqual(made.elements.filter(element => element.slot === 'obsp').map(element => element.key).sort(), RECORDS.written.neighbors.usual.obsp);

  // obsp['distances']: a cell's neighbors nearest first, n_neighbors - 1 of them, distances not squared.
  const scanpyDistances = unpackedMatrix(REFERENCE.weights.scanpy.distances);
  const distances = elementOf(made, 'obsp', 'distances').sparse;
  assert.equal(distances.format, 'csr');
  assert.deepEqual(distances.shape, [cells, cells]);
  assert.deepEqual(Array.from(distances.indptr), Array.from(scanpyDistances.indptr));
  assert.deepEqual(Array.from(distances.indices), Array.from(scanpyDistances.indices));
  for (let entry = 0; entry < distances.data.length; entry++) {
    assert.ok(Math.abs(distances.data[entry] - scanpyDistances.data[entry]) <= 4e-6 * scanpyDistances.data[entry], `distance ${entry}: ${distances.data[entry]} against scanpy's ${scanpyDistances.data[entry]}`);
  }
  assert.equal(distances.indptr[1] - distances.indptr[0], nNeighbors - 1, 'n_neighbors counts the cell itself');

  // obsp['connectivities']: the same cells joined, with the same weights.
  const scanpyGraph = unpackedMatrix(REFERENCE.weights.scanpy.connectivities);
  const graph = elementOf(made, 'obsp', 'connectivities').sparse;
  assert.deepEqual(graph.shape, [cells, cells]);
  assert.deepEqual(Array.from(graph.indptr), Array.from(scanpyGraph.indptr));
  assert.deepEqual(Array.from(graph.indices), Array.from(scanpyGraph.indices));
  for (let entry = 0; entry < graph.data.length; entry++) {
    assert.ok(Math.abs(graph.data[entry] - scanpyGraph.data[entry]) <= 2e-5, `weight ${entry}: ${graph.data[entry]} against scanpy's ${scanpyGraph.data[entry]}`);
  }

  // uns['neighbors']: scanpy's record, less the seed an exact search does not draw from; in a form scanpy's readers ran on.
  const record = elementOf(made, 'uns', 'neighbors').value;
  const scanpyRecord = structuredClone(RECORDS.written.neighbors.usual.uns.neighbors);
  delete scanpyRecord.params.random_state;
  assert.deepEqual(record, scanpyRecord);
  const read = RECORDS.read.neighbors.find(form => JSON.stringify(Object.keys(form.record.params).sort()) === JSON.stringify(Object.keys(record.params).sort()));
  assert.deepEqual(read?.readBy, { 'tl.umap': true, 'tl.diffmap': true }, 'scanpy\'s UMAP and diffusion map read a record of these keys');
});

test('neighbors: a name of the person\'s, the first columns and a seed are written as scanpy writes them', () => {
  const rng = makeStream(11);
  const cells = EXACT_BELOW_CELLS + 400;
  const width = 9;
  const latent = exampleLatent(rng, cells, width);
  const { made: [made], run: [entry] } = runOnLatent(latent, width, [], { n_neighbors: 10, n_pcs: 5, random_state: 3, key_added: 'near' });
  assert.equal(entry.resolved.params.exact, false, 'a latent of this size is searched approximately');
  assert.deepEqual(made.elements.filter(element => element.slot === 'obsp').map(element => element.key).sort(), RECORDS.written.neighbors.named.obsp);
  // scanpy's record of the same call, with this dataset's latent.
  assert.deepEqual(elementOf(made, 'uns', 'near').value, RECORDS.written.neighbors.named.uns.near);
  const read = RECORDS.read.neighbors.find(form => Object.hasOwn(form.record.params, 'n_pcs'));
  assert.deepEqual(Object.keys(read.record.params).sort(), Object.keys(elementOf(made, 'uns', 'near').value.params).sort());
  assert.deepEqual(read.readBy, { 'tl.umap': true, 'tl.diffmap': true });
});

/** Every cell's `k` nearest other cells by squared Euclidean distance, by comparing every pair; ties to the smaller cell. */
function nearest(latent, width, k) {
  const cells = latent.length / width;
  const rows = [];
  const held = new Int32Array(k);
  const heldDistance = new Float64Array(k);
  for (let i = 0; i < cells; i++) {
    let count = 0;
    for (let j = 0; j < cells; j++) {
      if (j === i) continue;
      let sum = 0;
      for (let t = 0; t < width; t++) {
        const difference = latent[i * width + t] - latent[j * width + t];
        sum += difference * difference;
      }
      if (count === k && sum >= heldDistance[k - 1]) continue;
      // Cells come in ascending order, so one as far as a held one goes after it.
      let at = count < k ? count++ : k - 1;
      while (at > 0 && heldDistance[at - 1] > sum) {
        held[at] = held[at - 1];
        heldDistance[at] = heldDistance[at - 1];
        at--;
      }
      held[at] = j;
      heldDistance[at] = sum;
    }
    rows.push(new Set(held.subarray(0, count)));
  }
  return rows;
}

test('neighbors: its summary is what the result holds, counted here from the matrices and from a search of every pair', () => {
  const rng = makeStream(5);
  const cells = EXACT_BELOW_CELLS + 100;
  const width = 6;
  const latent = exampleLatent(rng, cells, width);
  // Three cells have a value that is not finite.
  const unfinite = [17, 2000, cells - 1];
  latent[unfinite[0] * width + 1] = NaN;
  latent[unfinite[1] * width] = Infinity;
  latent[unfinite[2] * width + width - 1] = -Infinity;
  const nNeighbors = 12;
  const { made: [made] } = runOnLatent(latent, width, [], { n_neighbors: nNeighbors });
  const graph = elementOf(made, 'obsp', 'connectivities').sparse;
  const distances = elementOf(made, 'obsp', 'distances').sparse;
  assert.deepEqual(Object.keys(made.summary), METHOD.summary.map(entry => entry.key));
  assert.equal(made.summary.exact, false);
  assert.equal(made.summary.cells, cells - unfinite.length);
  assert.equal(made.summary.non_finite, unfinite.length);
  assert.equal(made.summary.edges, graph.indices.length / 2, 'each edge is an entry of two rows');
  for (const cell of unfinite) {
    assert.equal(graph.indptr[cell + 1] - graph.indptr[cell], 0, `cell ${cell} has no edge`);
    assert.equal(distances.indptr[cell + 1] - distances.indptr[cell], 0, `cell ${cell} has no neighbor`);
  }
  assert.ok(!Array.from(graph.indices).some(column => unfinite.includes(column)), 'and is no cell\'s neighbor');

  // Recall against the true neighbors of every finite cell, where the summary's is of a sample of them.
  const finite = Array.from({ length: cells }, (_, cell) => cell).filter(cell => !unfinite.includes(cell));
  const dense = Float32Array.from({ length: finite.length * width }, (_, at) => latent[finite[Math.floor(at / width)] * width + (at % width)]);
  const truth = nearest(dense, width, nNeighbors - 1);
  const place = new Map(finite.map((cell, at) => [cell, at]));
  let found = 0;
  finite.forEach((cell, at) => {
    for (let entry = distances.indptr[cell]; entry < distances.indptr[cell + 1]; entry++) {
      if (truth[at].has(place.get(distances.indices[entry]))) found++;
    }
  });
  const recall = found / (finite.length * (nNeighbors - 1));
  assert.ok(Math.abs(made.summary.recall_mean - recall) < 0.01, `the summary says a recall of ${made.summary.recall_mean}; every cell's is ${recall}`);
  assert.ok(made.summary.recall_p01 <= made.summary.recall_mean && made.summary.recall_p01 > 0);
  assert.equal(made.summary.under_bar, made.summary.recall_mean < RECALL_BAR.mean || made.summary.recall_p01 < RECALL_BAR.firstPercentile);
  assert.equal(made.summary.under_bar, false, 'the rule\'s search of this latent is over its bar');
  assert.deepEqual(METHOD.notes(made.summary).length, 1, 'and says the cells it left out');
  // A search short of one of its two aims names that one, and the other as met.
  const short = (mean, hardest) => METHOD.notes({ ...made.summary, non_finite: 0, recall_mean: mean, recall_p01: hardest, under_bar: true })[0];
  assert.match(short(0.975, 0.786), /found 97\.5% of the true neighbors on average, as it aims to, but 78\.6% in the hardest hundredth of the cells, where it aims for 80%:/);
  assert.match(short(0.9, 0.85), /found 90\.0% of the true neighbors on average, where it aims for 95%:/);
  assert.match(short(0.9, 0.5), /found 90\.0% .* and 50\.0% in the hardest hundredth of the cells, where it aims for 95% and 80%:/);
  assert.match(short(0.975, null), /as it aims to, but fewer than the 80% it aims for in the hardest hundredth of the cells:/, 'one cell\'s value, withheld');

  // An exact search answers a recall of 1 and counts the same way.
  const few = exampleLatent(makeStream(6), 300, width);
  const { made: [exact] } = runOnLatent(few, width);
  assert.deepEqual(
    { ...exact.summary, edges: null },
    { cells: 300, edges: null, recall_mean: 1, recall_p01: 1, under_bar: false, exact: true, non_finite: 0 },
  );
  assert.equal(exact.summary.edges, elementOf(exact, 'obsp', 'connectivities').sparse.indices.length / 2);
  // Cells the page left out of the scope before the search are counted with the ones the search met.
  assert.equal(NEIGHBORS_KERNEL.summary({ resolved: { params: { exact: true } }, shape: { nonFinite: 4 }, summaries: exact.summaries }).non_finite, 4);
});
