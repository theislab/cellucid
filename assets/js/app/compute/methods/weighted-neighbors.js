/**
 * @fileoverview The method `weighted-neighbors`: one neighbor graph of the
 * cells from the genes and the surface proteins together (weighted nearest
 * neighbors, Hao et al. 2021), as Seurat's `FindMultiModalNeighbors`. Its
 * words; its numbers are `../kernels/weighted-neighbors.js`.
 *
 * Its graph takes the mapped neighbor graph's place, so the next UMAP and
 * clusters are of the two modalities together; neither latent space changes.
 *
 * @module app/compute/methods/weighted-neighbors
 */

import { PLAIN_QUOTE, quoteName } from '../../actions/targets/names.js';
import { countNoun, formatCount, formatCountOf, formatPercent } from '../../../utils/format-units.js';
import { SPACES } from '../kernels/facts/weighted-neighbors.js';
import { cellsWords, defineMethod } from './define-method.js';
import { NEIGHBOR_REFUSALS, SEED_OPTION } from './shared.js';

/** The name of a result, and of its `uns` record, when none is given. */
const USUAL_NAME = 'wnn';
/** The column of each cell's weight of the genes under the usual name: Seurat's. */
const WEIGHT = 'RNA.weight';
/** The neighbors of a cell when none are asked for, and the cells of each space they are chosen among: Seurat's. */
const USUAL_NEIGHBORS = 20;
const USUAL_CANDIDATES = 200;

/** What a space is called in a sentence. */
const SPACE_WORDS = Object.freeze({ rna: 'RNA', protein: 'protein' });

/** The name a Seurat object gives a latent space (`X_pca` as `pca`, a modality's after its first letter, `apca`: Seurat's own way). */
function reductionName(key, space) {
  const own = key.slice(key.indexOf(':') + 1).replace(/^X_/, '');
  return space === 'protein' && own === 'pca' ? 'apca' : own;
}

/** Which modality leads in how many cells: the run's answer. */
const leadsWords = outcome => (typeof outcome?.rna_leads === 'number'
  ? `RNA leads in ${formatCountOf(outcome.rna_leads, 'cell')}, protein in ${formatCount(outcome.protein_leads)}` : null);

/** The first columns of a space, an option each. */
const columnsOption = (space, seurat) => ({
  key: `${space}_pcs`, kind: 'number', integer: true, min: 1, nullable: true, label: `Columns used, ${SPACE_WORDS[space]}`, default: null, advanced: true, scanpy: null,
  defaultText: 'All columns',
  means: `The ${SPACE_WORDS[space]} space's first columns (null: all).`,
  help: `Compare cells in the first columns of the ${SPACE_WORDS[space]} space only. Left blank, every column is used; Seurat's guide takes the first ${seurat}.`,
});

export const WEIGHTED_NEIGHBORS = defineMethod({
  id: 'weighted-neighbors',
  family: 'neighbors',
  scanpy: null,
  reference: () => ({ package: 'Seurat', function: 'FindMultiModalNeighbors' }),
  title: 'weighted neighbors',
  lineTitle: 'weighted graph',
  does: 'one neighbor graph from RNA and surface proteins together, each weighed in every cell by how well it tells the cell\'s neighbors (weighted nearest neighbors, WNN)',
  writes: 'obsp wnn_distances and wnn_connectivities, uns wnn, obs RNA.weight (or under the name given)',
  tip: 'Joins the RNA and the surface proteins into one neighbor graph. Each cell weighs the two by which of them tells its neighbors better: T cells that differ in CD4 and CD8 lean on the proteins, cells no antibody marks on the RNA. The next UMAP and clusters read the joined graph.',
  options: [
    {
      key: 'rna_rep', kind: 'latent', label: 'RNA space', default: null, scanpy: null,
      defaultText: 'The mapped latent space of the genes, else the best ranked',
      means: 'The obsm latent space of the genes (null: the mapped one, else the best ranked, else PCA of the RNA first).',
      help: 'The latent space of the genes. Left to Automatic, the one the data mapping names where it is of the genes, else the best by its name, else PCA of the RNA\'s counts, computed first.',
    },
    {
      key: 'protein_rep', kind: 'latent', label: 'Protein space', default: null, scanpy: null,
      defaultText: 'The latent space of the proteins',
      means: 'The obsm latent space of the proteins, as prot:X_pca (null: theirs by its name, else PCA of the proteins first).',
      help: 'The latent space of the surface proteins. Left to Automatic, the one of the protein modality, else PCA of its proteins\' centered log ratios without the isotype controls and hashtags, computed first. Any other latent space of the same cells can stand here (the LSI of ATAC peaks): it is then what is called protein below.',
    },
    {
      key: 'n_neighbors', kind: 'number', integer: true, min: 2, label: 'Neighbors', default: USUAL_NEIGHBORS, scanpy: null,
      means: 'The other cells each cell is joined to (Seurat\'s k.nn).',
      help: 'How many neighbors a cell has in the joined graph, and how many of each space its weights are told by. Fewer keeps small groups apart; more gives a smoother graph.',
    },
    {
      key: 'n_multineighbors', kind: 'number', integer: true, min: 2, label: 'Cells considered', default: USUAL_CANDIDATES, advanced: true, scanpy: null,
      means: 'The nearest cells of each space the neighbors are chosen among (Seurat\'s knn.range).',
      help: 'The neighbors are chosen among this many nearest cells in each of the two spaces. Fewer is faster, and can miss a cell that is near in both but nearest in neither.',
    },
    columnsOption('rna', 30),
    columnsOption('protein', 18),
    SEED_OPTION,
  ],
  inputs: [
    { role: 'rna', kind: 'latent', option: 'rna_rep', measures: 'genes', makes: { method: 'pca', output: 'latent', pass: ['cells'] } },
    { role: 'protein', kind: 'latent', option: 'protein_rep', measures: 'proteins', makes: { method: 'pca', output: 'latent', pass: ['cells'] } },
  ],
  outputs: [
    { role: 'distances', structure: 'obsp.distances', final: false },
    { role: 'connectivities', structure: 'obsp.connectivities', final: false, mapped: 'replace' },
    { role: 'neighbors', structure: 'uns.record', final: false },
    { role: 'weight', structure: 'obs.numbers', final: false },
  ],
  name: {
    form: 'named',
    base: () => USUAL_NAME,
    keys: base => ({
      distances: `${base}_distances`, connectivities: `${base}_connectivities`, neighbors: base, weight: base === USUAL_NAME ? WEIGHT : `${base}_${WEIGHT}`,
    }),
  },
  refusals: {
    ...NEIGHBOR_REFUSALS,
    'same-space': ({ key }) => `The RNA space and the protein space are both ${quoteName(key)}, so there is one modality and nothing to weigh: choose a latent space of the other in one of them.`,
    'too-few-candidates': ({ candidates, neighbors }) => `${formatCountOf(candidates, 'cell')} considered in each space ${countNoun(candidates, 'is', 'are')} fewer than the ${formatCountOf(neighbors, 'neighbor')} asked for: raise Cells considered, or ask for fewer neighbors.`,
    'too-few-columns': ({ space, columns, asked }) => `The ${SPACE_WORDS[space]} space has ${formatCountOf(columns, 'column')}, fewer than the first ${asked} asked for.`,
  },
  recorded: {
    candidates: 'Cells considered in each space',
    metric: 'Distance',
    method: 'Weights',
    exact: 'Exact search',
    leaf_size: 'Leaf size',
    rounds: 'Rounds at most',
    delta: 'Stops under this share of entries changed',
    ...Object.fromEntries(SPACES.flatMap(space => [
      [`${space}_dimensions`, `Columns compared, ${SPACE_WORDS[space]}`],
      [`${space}_trees`, `Trees, ${SPACE_WORDS[space]}`],
      [`${space}_columns_searched`, `Neighbors searched, ${SPACE_WORDS[space]}`],
      [`${space}_columns_joined`, `Neighbors joined a round, ${SPACE_WORDS[space]}`],
    ])),
  },
  summary: [
    { key: 'cells', label: 'Cells', type: 'integer' },
    { key: 'edges', label: 'Edges', type: 'integer' },
    { key: 'rna_leads', label: 'Cells RNA leads in', type: 'integer' },
    { key: 'protein_leads', label: 'Cells protein leads in', type: 'integer' },
    { key: 'rna_weight_mean', label: 'RNA weight, mean', type: 'number' },
    { key: 'recall_rna', label: 'Recall, RNA', type: 'number' },
    { key: 'recall_protein', label: 'Recall, protein', type: 'number' },
    { key: 'under_bar', label: 'Recall under the bar', type: 'boolean' },
    { key: 'exact', label: 'Exact search', type: 'boolean' },
    { key: 'left_out', label: 'Cells left out', type: 'integer' },
  ],
  notes: summary => [
    summary.under_bar ? `The searches found ${formatPercent(summary.recall_rna * 100, 1)} of the true neighbors in the RNA space and ${formatPercent(summary.recall_protein * 100, 1)} in the protein space on average: what is computed from this graph may differ from an exact one's.` : null,
    summary.left_out > 0 ? `${formatCountOf(summary.left_out, 'cell')} without a value in both spaces (one modality did not measure ${countNoun(summary.left_out, 'it', 'them')}) ${countNoun(summary.left_out, 'has', 'have')} no neighbors.` : null,
  ].filter(sentence => sentence !== null),
  diagnostics: [],
  answer: (params, outcome) => leadsWords(outcome),
  describe: params => `Weighted neighbors: ${params.n_neighbors ?? USUAL_NEIGHBORS}`,
  sentence: (params, outcome, quote = PLAIN_QUOTE) => {
    const named = SPACES.map(space => params[`${space}_rep`] ?? null);
    const of = named.every(key => key === null) ? ' of RNA and protein' : ` of ${named.map((key, at) => (key === null ? SPACE_WORDS[SPACES[at]] : quote.bare(key))).join(' and ')}`;
    const leads = leadsWords(outcome);
    return `Computed weighted neighbors${of} (${formatCountOf(params.n_neighbors ?? USUAL_NEIGHBORS, 'neighbor')})${cellsWords(params.cells, quote)}${leads === null ? '' : `: ${leads}`}`;
  },
  code: (params, read = {}) => {
    const keys = SPACES.map(space => read[space]?.key ?? params[`${space}_rep`] ?? (space === 'rna' ? 'X_pca' : 'prot:X_pca'));
    const reductions = keys.map((key, at) => reductionName(key, SPACES[at]));
    const columns = SPACES.map((space, at) => {
      const count = params[`${space}_dimensions`] ?? params[`${space}_pcs`] ?? null;
      return count === null ? `seq_len(ncol(object[[${JSON.stringify(reductions[at])}]]))` : `1:${count}`;
    });
    const candidates = params.candidates ?? params.n_multineighbors;
    return [
      `# object: the dataset as a Seurat object, ${keys.join(' and ')} as its reductions ${reductions.join(' and ')}${params.cells === 'all' || params.cells === undefined ? '' : ', of the cells the run read'}`,
      `object <- Seurat::FindMultiModalNeighbors(object, reduction.list = list(${reductions.map(name => JSON.stringify(name)).join(', ')}), dims.list = list(${columns.join(', ')}), k.nn = ${params.n_neighbors}, knn.range = ${candidates})`,
    ].join('\n');
  },
  cite: [
    { text: 'Hao, Y. et al. Integrated analysis of multimodal single-cell data. Cell 184, 3573-3587 (2021).', doi: '10.1016/j.cell.2021.04.048' },
    { text: 'McInnes, L., Healy, J. & Melville, J. UMAP: Uniform Manifold Approximation and Projection for Dimension Reduction. Preprint at arXiv (2018).', doi: '10.48550/arXiv.1802.03426' },
    // NN-descent: the searches of a scope too large for the exact one.
    { text: 'Dong, W., Charikar, M. & Li, K. Efficient k-nearest neighbor graph construction for generic similarity measures. In Proc. 20th International Conference on World Wide Web 577-586 (2011).', doi: '10.1145/1963405.1963487', when: params => params.exact === false },
  ],
  differsFromReference: [
    'The nearest cells of each space are found by Cellucid\'s own search, exact under 5,600 cells. Seurat\'s (annoy) misses 2 to 3% of them, which moves a cell\'s weight by 0.009 at the median and about 5% of its neighbors; given Seurat\'s own nearest cells, every weight and every neighbor is Seurat\'s.',
    'The joined neighbors are weighed into a graph as every neighbor graph here (UMAP\'s weights), which UMAP and clustering read; Seurat clusters on its wsnn graph, of shared neighbors.',
    'A cell without a value in one of the spaces is left out and counted, where Seurat fails.',
    'The result is the same in every browser and on any number of cores.',
    'Two modalities are joined; Seurat takes more.',
  ],
});
