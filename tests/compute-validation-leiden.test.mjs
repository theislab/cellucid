/**
 * The method `leiden` (`assets/js/app/compute/methods/leiden.js`,
 * `kernels/leiden.js`), held to planted groups, to another implementation's
 * clusters of the same graph (networkx's Louvain) and to numbers computed
 * here independently. The program it runs is held by `numerics-leiden`;
 * this file holds the method: what its recipe records, the column it writes
 * and its `uns` record as scanpy writes it, and its summary.
 *
 * scanpy's own Leiden is not a reference here: it runs igraph or leidenalg,
 * which are GPL. Its record is the one its documentation states:
 * `uns[key]['params']` with `resolution`, `random_state` and `n_iterations`.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { LEIDEN_KERNEL } from '../assets/js/app/compute/kernels/leiden.js';
import { methodOf } from '../assets/js/app/compute/methods/index.js';
import { computeInline } from './helpers/compute-inline.mjs';
import { adjustedRand, graphOfEdges, modularityOf } from './helpers/cluster-quality.mjs';
import { elementOf, resolvedMethod, runOnLatent } from './helpers/compute-run.mjs';
import { graphReference, unpacked } from './helpers/numerics-fixtures.mjs';

const REFERENCE = graphReference().layout;
const METHOD = methodOf('leiden');
const DEFAULTS = METHOD.options.defaults();
const LATENT = unpacked(REFERENCE.latent.values);
const WIDTH = REFERENCE.latent.d;
const CELLS = LATENT.length / WIDTH;
const PLANTED = unpacked(REFERENCE.planted);
/** The keys of the record scanpy's Leiden writes (its documentation: "adata.uns[key_added]['params']"). */
const SCANPY_RECORD_PARAMS = ['n_iterations', 'random_state', 'resolution'];

/** The cells of each category, and of none, counted from a categorical's codes. */
function sizesOf(column) {
  const sizes = new Array(column.categories.length).fill(0);
  let none = 0;
  for (const code of column.codes) {
    if (code === -1) none++;
    else sizes[code]++;
  }
  return { sizes, none };
}

test('leiden is the method whose kernel this file validates', () => {
  assert.equal(METHOD.kernel, LEIDEN_KERNEL);
});

test('leiden: its recipe records the resolution, the iterations, the quality it is the best of, and the seed', () => {
  assert.deepEqual(LEIDEN_KERNEL.resolve({ ...DEFAULTS, resolution: 0.5, n_iterations: 3, random_state: 8 }, { cells: 100 }), {
    params: { resolution: 0.5, n_iterations: 3, quality: 'modularity', randomness: 0.01, weighted: true }, seed: 8, columns: {},
  });
  // What the clustering program cannot compute is refused before anything is read.
  assert.throws(() => LEIDEN_KERNEL.resolve({ ...DEFAULTS, resolution: 0 }, { cells: 100 }), /numbers above 0/);
  assert.throws(() => LEIDEN_KERNEL.resolve({ ...DEFAULTS, n_iterations: 0 }, { cells: 100 }), /iterations is 0/);
});

test('leiden: after neighbors of the same latent it writes a categorical of clusters by falling size and scanpy\'s record, as good as Louvain\'s', () => {
  const resolutions = REFERENCE.louvain.map(run => run.resolution);
  const { made: [neighbors, ...clusterings] } = runOnLatent(LATENT, WIDTH, resolutions.map(resolution => ['leiden', { resolution }]), { n_neighbors: REFERENCE.nNeighbors });
  const graph = elementOf(neighbors, 'obsp', 'connectivities').sparse;
  resolutions.forEach((resolution, at) => {
    const made = clusterings[at];
    // A resolution other than 1 is a column of its own name.
    const key = resolution === 1 ? 'leiden' : `leiden_r${resolution}`;
    assert.deepEqual(made.elements.map(element => [element.slot, element.key, element.role]), [['obs', key, 'final'], ['uns', key, 'final']]);

    const { column } = elementOf(made, 'obs', key);
    assert.equal(column.kind, 'categorical');
    assert.equal(column.ordered, false);
    assert.equal(column.codes.length, CELLS);
    const { sizes, none } = sizesOf(column);
    assert.deepEqual(column.categories, sizes.map((_, cluster) => String(cluster)), 'the categories are 0, 1, … as text, scanpy\'s');
    assert.equal(none, 0, 'every cell of a graph with no lone cell is in a cluster');
    assert.ok(sizes.every((size, cluster) => size > 0 && (cluster === 0 || size <= sizes[cluster - 1])), `the clusters are numbered by falling size (${sizes.join(', ')})`);

    const record = elementOf(made, 'uns', key).value;
    assert.deepEqual(Object.keys(record), ['params']);
    assert.deepEqual(Object.keys(record.params).sort(), SCANPY_RECORD_PARAMS);
    assert.deepEqual(record.params, { resolution, random_state: 0, n_iterations: 2 });

    // The summary, counted here from the column, and its modularity from the definition.
    assert.deepEqual(Object.keys(made.summary), METHOD.summary.map(entry => entry.key));
    assert.deepEqual({ ...made.summary, modularity: null }, { cells: CELLS, clusters: sizes.length, modularity: null, largest: sizes[0], smallest: sizes.at(-1), edgeless: 0 });
    const modularity = modularityOf(graph, column.codes, resolution);
    assert.ok(Math.abs(made.summary.modularity - modularity) < 1e-12, `resolution ${resolution}: the summary says ${made.summary.modularity}, the labels give ${modularity}`);
    assert.deepEqual(METHOD.diagnostics(made.summary), []);

    // Against networkx's Louvain run to convergence on scanpy's graph of the same latent, and against the groups planted.
    const louvain = REFERENCE.louvain[at];
    assert.ok(made.summary.modularity > louvain.modularity - 1e-3, `resolution ${resolution}: modularity ${made.summary.modularity} against Louvain's ${louvain.modularity}`);
    if (resolution === 1) assert.ok(adjustedRand(column.codes, PLANTED) > 0.95, `adjusted Rand index ${adjustedRand(column.codes, PLANTED)} against the planted groups`);
  });
});

test('leiden: on a graph handed over, a cell with no edge is in no cluster, and each cell\'s weight to itself is read apart', () => {
  // Two triangles joined by one edge, two cells with no edge, and a cell joined only to itself.
  const cells = 9;
  const edges = [[0, 1, 1], [0, 2, 1], [1, 2, 1], [3, 4, 1], [3, 5, 1], [4, 5, 1], [2, 3, 0.05]];
  const graph = graphOfEdges(cells, edges);
  const diagonal = new Float32Array(cells);
  diagonal[8] = 2;
  const entry = resolvedMethod('leiden', {}, { cells, entriesMost: graph.indices.length }, {
    arrays: { graph: { indptr: graph.indptr, indices: graph.indices, data: graph.data, diagonal } },
  });
  const [made] = computeInline([entry]);
  assert.deepEqual(made.chain.fills.map(fill => `${fill.role}.${fill.part}`), ['graph.indptr', 'graph.indices', 'graph.data', 'graph.diagonal']);
  const { column } = elementOf(made, 'obs', 'leiden');
  assert.deepEqual(Array.from(column.codes), [0, 0, 0, 1, 1, 1, -1, -1, -1], 'a categorical\'s missing value for a cell in no cluster');
  assert.deepEqual(column.categories, ['0', '1']);
  assert.deepEqual({ ...made.summary, modularity: null }, { cells: 6, clusters: 2, modularity: null, largest: 3, smallest: 3, edgeless: 3 });
  assert.equal(METHOD.diagnostics(made.summary).length, 1);
});
