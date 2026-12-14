/**
 * @fileoverview The method `neighbors`: the neighbor graph of a latent
 * space, as scanpy's `pp.neighbors`. Its words; its numbers are
 * `../kernels/neighbors.js`.
 *
 * @module app/compute/methods/neighbors
 */

import { PLAIN_QUOTE } from '../../actions/targets/names.js';
import { RECALL_BAR } from '../../../numerics/programs/neighbor-search.js';
import { formatCountOf, formatPercent, formatSignificant } from '../../../utils/format-units.js';
import { NEIGHBORS_KERNEL } from '../kernels/neighbors.js';
import { cellsWords, defineMethod, pythonLiteral } from './define-method.js';
import { cellsCode } from './lines.js';
import { SEED_OPTION } from './shared.js';

/** The name of a result, and of its `uns` record, when none is given: scanpy's. */
const USUAL_NAME = 'neighbors';
/** The neighbors of a cell when none are asked for, the cell itself counted: scanpy's. */
const USUAL_NEIGHBORS = 15;

export const NEIGHBORS = defineMethod({
  id: 'neighbors',
  family: 'neighbors',
  scanpy: 'pp.neighbors',
  title: 'neighbors',
  does: 'the k-nearest-neighbor graph of a latent space, with the recall of its search',
  writes: 'obsp distances and connectivities, uns neighbors',
  tip: 'Finds each cell\'s nearest cells in a latent space (an integrated latent, else PCA) and weighs them into the neighbor graph that UMAP, clustering and the later methods are computed from. Run it yourself to choose the latent space or the number of neighbors; a method that needs a graph computes one with the defaults when the dataset has none.',
  options: [
    {
      key: 'use_rep', kind: 'latent', label: 'Latent space', default: null, scanpy: 'use_rep',
      defaultText: 'The mapped latent space, else the best ranked',
      means: 'The obsm latent space (null: the mapped one, else the best ranked).',
      help: 'The obsm array cells are compared in. Left to Automatic, it is the latent space the data mapping names, else the best one by name: a batch-integrated latent (scVI, Harmony, …) before PCA, PCA before LSI.',
    },
    {
      key: 'n_neighbors', kind: 'number', integer: true, min: 2, label: 'Neighbors', default: USUAL_NEIGHBORS, scanpy: 'n_neighbors',
      means: 'The cell itself counted.',
      help: 'How many neighbors a cell has, the cell itself counted (scanpy\'s meaning: 15 gives each cell 14 others). Fewer keeps fine structure and small groups apart; more gives a smoother graph and broader clusters.',
    },
    {
      key: 'n_pcs', kind: 'number', integer: true, min: 1, nullable: true, label: 'Columns used', default: null, advanced: true, scanpy: 'n_pcs',
      defaultText: 'All columns',
      means: 'The latent\'s first columns (null: all).',
      help: 'Compare cells in the first columns of the latent space only (the first principal components). Left blank, every column is used.',
    },
    SEED_OPTION,
  ],
  // A dataset with no latent space has PCA computed first, on the same cells.
  inputs: [{ role: 'rep', kind: 'latent', option: 'use_rep', makes: { method: 'pca', output: 'latent', pass: ['cells'] } }],
  outputs: [
    { role: 'distances', structure: 'obsp.distances', final: false },
    { role: 'connectivities', structure: 'obsp.connectivities', final: false },
    { role: 'neighbors', structure: 'uns.record', final: false },
  ],
  name: {
    form: 'named',
    base: () => USUAL_NAME,
    // scanpy's keys: with no name given it writes `distances` and `connectivities`; a name prefixes them.
    keys: (base, given) => (!given && base === USUAL_NAME
      ? { distances: 'distances', connectivities: 'connectivities', neighbors: base }
      : { distances: `${base}_distances`, connectivities: `${base}_connectivities`, neighbors: base }),
  },
  kernel: NEIGHBORS_KERNEL,
  refusals: {
    'too-few-columns': ({ columns, asked }) => `The latent space has ${formatCountOf(columns, 'column')}, fewer than the first ${asked} asked for.`,
  },
  recorded: {
    dimensions: 'Columns compared',
    metric: 'Distance',
    method: 'Weights',
    exact: 'Exact search',
    trees: 'Trees',
    columns_searched: 'Neighbors searched',
    columns_joined: 'Neighbors joined a round',
    leaf_size: 'Leaf size',
    rounds: 'Rounds at most',
    delta: 'Stops under this share of entries changed',
  },
  summary: [
    { key: 'cells', label: 'Cells', type: 'integer' },
    { key: 'edges', label: 'Edges', type: 'integer' },
    { key: 'recall_mean', label: 'Recall, mean', type: 'number' },
    { key: 'recall_p01', label: 'Recall, 1st percentile', type: 'number', cellValue: true },
    { key: 'under_bar', label: 'Recall under the bar', type: 'boolean' },
    { key: 'exact', label: 'Exact search', type: 'boolean' },
    { key: 'non_finite', label: 'Cells left out', type: 'integer' },
  ],
  // The 1st percentile is one cell's recall: withheld (null) from an agent under names and summaries only, the note
  // is said without it.
  notes: summary => [
    summary.under_bar ? `The search found ${formatPercent(summary.recall_mean * 100, 1)} of the true neighbors on average${summary.recall_p01 === null ? '' : ` and ${formatPercent(summary.recall_p01 * 100, 1)} for the hardest hundredth of the cells`}, under what it aims for (${formatPercent(RECALL_BAR.mean * 100)} and ${formatPercent(RECALL_BAR.firstPercentile * 100)}): what is computed from this graph may differ from an exact graph's.` : null,
    summary.non_finite > 0 ? `${formatCountOf(summary.non_finite, 'cell')} with a latent value that is not finite ${summary.non_finite === 1 ? 'has' : 'have'} no neighbors.` : null,
  ].filter(sentence => sentence !== null),
  diagnostics: [],
  describe: params => `Neighbors: ${params.n_neighbors ?? USUAL_NEIGHBORS}`,
  sentence: (params, outcome, quote = PLAIN_QUOTE) => {
    const of = params.use_rep === null || params.use_rep === undefined ? '' : ` of ${quote.bare(params.use_rep)}`;
    const made = typeof outcome?.cells === 'number' ? `: ${formatCountOf(outcome.cells, 'cell')}, recall ${formatSignificant(outcome.recall_mean)}` : '';
    return `Computed neighbors${of} (${formatCountOf(params.n_neighbors ?? USUAL_NEIGHBORS, 'neighbor')})${cellsWords(params.cells, quote)}${made}`;
  },
  code: (params, read = {}) => {
    const { before, data } = cellsCode(params.cells);
    const args = [data, `n_neighbors=${params.n_neighbors}`];
    if (params.n_pcs !== null) args.push(`n_pcs=${params.n_pcs}`);
    const rep = read.rep?.key ?? params.use_rep;
    if (rep !== null) args.push(`use_rep=${pythonLiteral(rep)}`);
    args.push(`random_state=${params.random_state}`);
    if (params.key_added !== null) args.push(`key_added=${pythonLiteral(params.key_added)}`);
    return [...before, `sc.pp.neighbors(${args.join(', ')})`].join('\n');
  },
  cite: [
    { text: 'McInnes, L., Healy, J. & Melville, J. UMAP: Uniform Manifold Approximation and Projection for Dimension Reduction. Preprint at arXiv (2018).', doi: '10.48550/arXiv.1802.03426' },
    // NN-descent: the search of a scope too large for the exact one.
    { text: 'Dong, W., Charikar, M. & Li, K. Efficient k-nearest neighbor graph construction for generic similarity measures. In Proc. 20th International Conference on World Wide Web 577-586 (2011).', doi: '10.1145/1963405.1963487', when: params => params.exact === false },
  ],
  differsFromReference: [
    'The neighbors are found by Cellucid\'s own search, not pynndescent: exact under 5,600 cells, approximate from there, searching wider lists than it returns. Every result reports the recall of its search against an exact sample of 2,000 cells.',
    'The result is the same in every browser and on any number of cores; scanpy\'s search depends on the threads it runs on.',
    'The connectivities are exactly symmetric, and a cell with fewer neighbors than asked for is weighed by the ones it has.',
    'A cell whose latent row holds a value that is not finite is left out and counted, where scanpy fails.',
    'Distances are Euclidean and the weights are UMAP\'s; scanpy\'s other metrics and its gauss weights are not offered.',
  ],
});
