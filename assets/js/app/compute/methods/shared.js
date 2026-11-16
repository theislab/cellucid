/**
 * @fileoverview Options and words several methods declare the same way,
 * each written once: the seed of a method that draws random numbers, and the
 * graph a method reads.
 *
 * @module app/compute/methods/shared
 */

/** The largest seed: the kernels mix a seed as 32 bits. */
const SEED_MOST = 0xffffffff;

/** The seed of a method's random draws (scanpy's `random_state`). */
export const SEED_OPTION = Object.freeze({
  key: 'random_state', kind: 'number', integer: true, min: 0, max: SEED_MOST, label: 'Seed', default: 0, advanced: true, scanpy: 'random_state',
  help: 'The seed of its random draws. The same seed gives the same result in every browser and on any number of cores; another seed gives another result of the same kind.',
});

/** The neighbor graph a method is computed from; `scanpy` is the argument that names one in its scanpy function. */
export const graphOption = scanpy => Object.freeze({
  key: 'graph', kind: 'graph', label: 'Neighbor graph', default: null, advanced: true, scanpy,
  defaultText: 'The mapped neighbor graph',
  means: 'The obsp graph (null: the mapped one).',
  help: 'The obsp matrix of connectivities it is computed from. Left to Automatic, it is the neighbor graph the data mapping names; when the dataset has none, neighbors are computed first with their defaults.',
});

/** What makes the graph a method reads when the dataset has none: neighbors of the same cells. */
export const GRAPH_INPUT = Object.freeze({
  role: 'graph', kind: 'graph', option: 'graph', makes: { method: 'neighbors', output: 'connectivities', pass: ['cells'] },
});

/** scanpy's suffix of a neighbor result's connectivities when the result has a name of its own. */
const CONNECTIVITIES_SUFFIX = '_connectivities';

/**
 * The name of the neighbors result a graph is of, when its key says one
 * (`K_connectivities` is the result `K`'s); null for any other key.
 *
 * @param {string} graph - An obsp key
 * @returns {string|null}
 */
export function neighborsNameOf(graph) {
  return graph.endsWith(CONNECTIVITIES_SUFFIX) && graph.length > CONNECTIVITIES_SUFFIX.length ? graph.slice(0, -CONNECTIVITIES_SUFFIX.length) : null;
}
