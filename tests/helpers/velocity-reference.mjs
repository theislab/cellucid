/**
 * RNA velocity's reference (`tests/fixtures/compute/velocity-reference/`),
 * read: scVelo and CellRank on cells and genes of Pancreas, written by
 * `scripts/generate-velocity-reference.py`; and a run of the methods
 * `velocity` and `velocity-fates` on matrices held here, its chain in one
 * thread, as the page runs it.
 */
import { methodOf } from '../../assets/js/app/compute/methods/index.js';
import { keysAt } from '../../assets/js/app/compute/methods/define-method.js';
import { inMemoryMatrix } from '../../assets/js/numerics/pass/blocks.js';
import { computeInline } from './compute-inline.mjs';
import { referenceFolder } from './trajectory-reference.mjs';

const FOLDER = referenceFolder(new URL('../fixtures/compute/velocity-reference/', import.meta.url));
const INDEX = FOLDER.index('velocity.json');

/** A layer of the reference as the pass reads a matrix. */
const layerOf = name => inMemoryMatrix({
  format: 'csr', shape: [INDEX.cells, INDEX.genes], indptr: FOLDER.array(INDEX[name].indptr), indices: Int32Array.from(FOLDER.array(INDEX[name].indices)),
  data: Float32Array.from(FOLDER.array(INDEX[name].data)),
});

/** What the reference holds: the cells' two layers, their layout and graph, what scVelo makes of them, by model, and CellRank's fates. */
export const velocityReference = () => ({
  cells: INDEX.cells, genes: INDEX.genes,
  spliced: layerOf('spliced'), unspliced: layerOf('unspliced'), umap: FOLDER.array(INDEX.umap), pca: FOLDER.array(INDEX.pca),
  clusters: { categories: INDEX.clusters.categories, codes: FOLDER.array(INDEX.clusters.codes) },
  graph: FOLDER.graph(INDEX.connectivities), distances: FOLDER.graph(INDEX.distances),
  moments: Object.fromEntries(Object.entries(INDEX.moments).map(([name, entry]) => [name, FOLDER.array(entry)])),
  models: Object.fromEntries(['stochastic', 'steady_state'].map(model => [model, Object.fromEntries(Object.entries(INDEX[model]).map(([name, entry]) => [name, FOLDER.array(entry)]))])),
  fates: { ...INDEX.fates, fates: FOLDER.array(INDEX.fates.fates) },
});

/** Every gene of a matrix. */
const everyGene = matrix => Int32Array.from({ length: matrix.genes }, (_, gene) => gene);

/** A run of the method `id` on two matrices, a graph and `positions`' genes held here, with what the method reads besides: the elements it makes, by output, and what it says of the run. */
function madeOf(id, { spliced, unspliced, graph, positions = everyGene(spliced) }, options, { shape: more, arrays: others }) {
  const method = methodOf(id);
  const asked = { ...method.options.defaults(), ...options };
  const facts = matrix => ({ genes: matrix.genes, selected: matrix.genes, entries: matrix.byRows.indices.length, orientation: 'cells', holdsCounts: true, varAxis: 'var' });
  const shape = {
    cells: spliced.rows, entriesMost: graph.indices.length, genesSelected: positions.length, expression: facts(spliced), beside: { unspliced: facts(unspliced) }, ...more,
  };
  const resolved = method.kernel.resolve(asked, shape);
  const keys = keysAt(method, { params: { ...asked, ...resolved.params } }).written;
  const inputs = Object.fromEntries(method.inputs.map(({ role }) => [role, { key: role, columns: null }]));
  const arrays = { matrix: { matrix: spliced }, unspliced: { matrix: unspliced }, graph, genes: { positions }, ...others };
  const [made] = computeInline([{ method, resolved, shape, keys, inputs, arrays }]);
  const role = Object.fromEntries(Object.entries(keys).map(([name, key]) => [key, name]));
  return {
    ended: made.ended, summary: made.summary, params: resolved.params,
    ...Object.fromEntries((made.elements ?? []).map(element => [role[element.key], element.array?.values ?? element.column?.values ?? element.frame ?? element.value])),
  };
}

/**
 * The method `velocity` (`madeOf`), on a layout of two columns
 * (`distances`: null for a graph that stores none).
 */
export const velocityOf = ({ umap, distances = null, ...held }, options = {}) => madeOf('velocity', held, options, {
  shape: {
    entriesMost: Math.max(held.graph.indices.length, distances?.indices.length ?? 0), distances: distances !== null,
    embeddings: { embedding: { key: 'X_umap', dims: 2 }, embedding2: null },
  },
  arrays: { embedding: { values: umap }, distances: distances ?? held.graph },
});

/**
 * The method `velocity-fates` (`madeOf`), to the categories `ends` of
 * `clusters`, their middles in the latent space `pca`.
 */
export function fatesOf({ pca, clusters: { categories, codes }, ends, ...held }, options = {}) {
  const named = { field: 'clusters', categories: [...ends] };
  return madeOf('velocity-fates', held, { terminal_states: named, ...options }, {
    shape: { width: pca.length / codes.length, categories: { ...named, codes: ends.map(end => categories.indexOf(end)) } },
    arrays: { rep: { values: pca }, terminals: { codes } },
  });
}
