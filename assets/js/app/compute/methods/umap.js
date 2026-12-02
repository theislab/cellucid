/**
 * @fileoverview The method `umap`: a UMAP of a neighbor graph in 2 or 3
 * dimensions, as scanpy's `tl.umap`. Its words; its numbers are
 * `../kernels/umap.js`.
 *
 * @module app/compute/methods/umap
 */

import { PLAIN_QUOTE } from '../../actions/targets/names.js';
import { formatCountOf } from '../../../utils/format-units.js';
import { UMAP_KERNEL, UMAP_STARTS } from '../kernels/umap.js';
import { cellsWords, defineMethod, pythonLiteral } from './define-method.js';
import { cellsCode, firstCode, graphCode } from './lines.js';
import { GRAPH_INPUT, SEED_OPTION, graphOption } from './shared.js';

/**
 * The name of a result when none is given, by its dimensions: the data
 * mapping's own names (`data/data-mapping.js`), so a result in three
 * dimensions never takes the place of one in two.
 */
const USUAL_NAMES = Object.freeze({ 2: 'X_umap', 3: 'X_umap_3d' });

/** The prefix scanpy gives the usual embedding's key and leaves off its `uns` record's (`X_umap`, `umap`). */
const EMBEDDING_PREFIX = 'X_';

/** The key scanpy's UMAP reads a PAGA start from (`get_init_pos_from_paga`): the one `tl.paga` writes. */
const SCANPY_PAGA_KEY = 'paga';

/**
 * The largest residual of a spectral start's eigenvectors it says nothing
 * of: the recipe's fixed work stays under it on every dataset measured
 * (developer doc 40, the trajectory's numerics).
 */
const START_RESIDUAL_NOTED = 1e-3;

const startsFrom = start => params => params.init_pos === start;

/** The dimensions of scanpy's PAGA start: `pl.paga`'s layout of the groups. */
const SCANPY_PAGA_DIMENSIONS = 2;

/** The obsm key of a PAGA start of more dimensions than scanpy's. */
const PAGA_START_KEY = 'X_paga_start';

/**
 * The lines that put the PAGA a start reads where scanpy's start reads it
 * (`uns['paga']`, with each group's place in `pos`, which `pl.paga` writes
 * and a PAGA of `tl.paga` alone does not hold), and its argument. scanpy's
 * PAGA start has two dimensions whatever the layout has, so a layout of
 * more starts from an array: each cell about its group's place.
 */
function pagaCode(params, read, data) {
  const named = read.paga?.keys?.paga ?? (typeof params.init_paga === 'string' ? params.init_paga.slice(params.init_paga.indexOf('/') + 1) : SCANPY_PAGA_KEY);
  const before = [
    ...firstCode('sc.tl.paga', `uns[${pythonLiteral(named)}]`, read.paga),
    ...(named === SCANPY_PAGA_KEY ? [] : [`${data}.uns[${pythonLiteral(SCANPY_PAGA_KEY)}] = ${data}.uns[${pythonLiteral(named)}]`]),
    `if "pos" not in ${data}.uns[${pythonLiteral(SCANPY_PAGA_KEY)}]: sc.pl.paga(${data}, plot=False)`,
  ];
  if (params.n_components <= SCANPY_PAGA_DIMENSIONS) return { before, start: UMAP_STARTS.paga };
  const paga = `${data}.uns[${pythonLiteral(SCANPY_PAGA_KEY)}]`;
  return {
    before: [
      ...before,
      `# scanpy's PAGA start has ${SCANPY_PAGA_DIMENSIONS} dimensions: here each cell starts about its group's place in ${params.n_components}`,
      `start = np.random.default_rng(${params.random_state}).normal(size=(${data}.n_obs, ${params.n_components}))`,
      `start[:, :${SCANPY_PAGA_DIMENSIONS}] += ${paga}["pos"][${data}.obs[${paga}["groups"]].cat.codes]`,
      `${data}.obsm[${pythonLiteral(PAGA_START_KEY)}] = start`,
    ],
    start: PAGA_START_KEY,
  };
}

export const UMAP = defineMethod({
  id: 'umap',
  family: 'neighbors',
  scanpy: 'tl.umap',
  title: 'UMAP',
  does: 'a UMAP of a neighbor graph in 2 or 3 dimensions',
  writes: 'obsm X_umap, or X_umap_3d in 3 dimensions',
  tip: 'Lays the cells out in two or three dimensions so that cells joined in the neighbor graph lie near each other: the picture most single-cell work is read on. Distances between far groups mean little; read which cells are together, not how far apart groups are.',
  options: [
    {
      key: 'n_components', kind: 'number', integer: true, values: [2, 3], label: 'Dimensions', default: 2, scanpy: 'n_components',
      help: 'A layout in two or in three dimensions. Each is a result of its own (X_umap, X_umap_3d), so a view can show either.',
    },
    {
      key: 'min_dist', kind: 'number', min: 0, label: 'Minimum distance', default: 0.5, scanpy: 'min_dist',
      check: (value, record) => (typeof record?.spread === 'number' && value >= 3 * record.spread ? 'Minimum distance must be under three times the spread' : null),
      help: 'How tightly neighbors are packed. Smaller values draw dense, separate clumps; larger values spread the cells evenly and keep the broad shape.',
    },
    graphOption('neighbors_key'),
    {
      key: 'spread', kind: 'number', above: 0, label: 'Spread', default: 1, advanced: true, scanpy: 'spread',
      help: 'The scale of the layout. With the minimum distance it sets how clumped the cells are drawn.',
    },
    {
      key: 'maxiter', kind: 'number', integer: true, min: 1, label: 'Epochs', default: 300, advanced: true, scanpy: 'maxiter',
      help: 'How many passes the layout is refined for. More passes take longer in proportion and change a settled layout little.',
    },
    {
      key: 'alpha', kind: 'number', above: 0, label: 'Learning rate', default: 1, advanced: true, scanpy: 'alpha',
      help: 'How far a pull or a push moves a cell in the first pass; it falls to zero over the epochs. Smaller values move the cells less, so the layout stays nearer its start.',
    },
    {
      key: 'gamma', kind: 'number', min: 0, label: 'Repulsion', default: 1, advanced: true, scanpy: 'gamma',
      help: 'How strongly cells that are not neighbors are pushed apart. Larger values separate groups more.',
    },
    {
      key: 'negative_sample_rate', kind: 'number', integer: true, min: 1, label: 'Negative samples', default: 5, advanced: true, scanpy: 'negative_sample_rate',
      help: 'How many cells drawn at random push a cell away each time one of its neighbors pulls it. More takes longer in proportion.',
    },
    {
      key: 'init_pos', kind: 'select', label: 'Start', default: UMAP_STARTS.pca, advanced: true, scanpy: 'init_pos',
      choices: [{ value: UMAP_STARTS.pca, label: 'PCA' }, { value: UMAP_STARTS.spectral, label: 'Spectral' }, { value: UMAP_STARTS.paga, label: 'PAGA' }],
      means: 'Where the layout starts: "pca", the latent space\'s principal components; "spectral", the graph\'s spectral layout; "paga", each cell near its group in a PAGA result (init_paga).',
      help: 'Where the cells are placed before the layout runs. PCA: the principal components of the latent space the graph was made from. Spectral: the graph\'s own leading eigenvectors, each connected part at the place and size its principal components give it. PAGA: each cell near its group\'s place in a PAGA result, so the groups keep the arrangement PAGA gives them.',
    },
    {
      key: 'init_paga', kind: 'result', label: 'PAGA', default: null, advanced: true, scanpy: null, when: startsFrom(UMAP_STARTS.paga),
      defaultText: 'The newest PAGA, else the file\'s own',
      means: 'A PAGA as uns/<key> (null: the newest computed, else the file\'s uns paga), never computed first: compute PAGA by the groups you mean, then start from it.',
      help: 'The PAGA result whose groups the cells start near. Left to Automatic, the newest PAGA computed, else the one the file stores. A PAGA is never computed for it: which groups it is by is a choice of yours.',
    },
    SEED_OPTION,
  ],
  inputs: [
    GRAPH_INPUT,
    // The latent space the graph was made from: a principal-component or spectral start is placed by its components.
    { role: 'rep', kind: 'latent', from: 'graph' },
    { role: 'paga', kind: 'result', option: 'init_paga', of: 'paga', reads: () => ({ required: ['paga'], optional: [] }) },
  ],
  outputs: [
    { role: 'embedding', structure: 'obsm.embedding', final: true },
    { role: 'umap', structure: 'uns.record', final: true },
  ],
  name: {
    form: 'named',
    base: params => USUAL_NAMES[params.n_components],
    // scanpy's keys: a name the person gave is the key of both; the usual name's record leaves the prefix off.
    keys: (base, given) => ({ embedding: base, umap: given || !base.startsWith(EMBEDDING_PREFIX) ? base : base.slice(EMBEDDING_PREFIX.length) }),
  },
  version: 2,
  upgrade: {
    // Version 1 had no choice of start: every layout started from the principal components.
    1: params => ({ ...params, init_pos: UMAP_STARTS.pca, init_paga: null }),
  },
  kernel: UMAP_KERNEL,
  recorded: {
    a: 'Curve a',
    b: 'Curve b',
    dimensions: 'Columns of the start',
    start_block: 'Columns of the start\'s eigen block',
    start_degree: 'Filter degree of the start',
    start_rounds: 'Rounds of the start',
    start_small_segment: 'Rows of a connected part solved whole',
    paga_iterations: 'Iterations of the groups\' layout',
    paga_threshold: 'Connectivity of the groups\' layout',
  },
  summary: [
    { key: 'cells', label: 'Cells', type: 'integer' },
    { key: 'epochs', label: 'Epochs', type: 'integer' },
    { key: 'dimensions', label: 'Dimensions', type: 'integer' },
    { key: 'non_finite', label: 'Cells not placed', type: 'integer' },
    { key: 'start_parts', label: 'Parts laid out spectrally', type: 'integer', when: startsFrom(UMAP_STARTS.spectral) },
    { key: 'start_kept', label: 'Cells started at their principal components', type: 'integer', when: startsFrom(UMAP_STARTS.spectral) },
    { key: 'start_residual', label: 'Largest residual of the start', type: 'number', when: startsFrom(UMAP_STARTS.spectral) },
    { key: 'start_products', label: 'Products of the start', type: 'integer', when: startsFrom(UMAP_STARTS.spectral) },
    { key: 'start_groups', label: 'Groups of the start', type: 'integer', when: startsFrom(UMAP_STARTS.paga) },
    { key: 'start_ungrouped', label: 'Cells of no group', type: 'integer', when: startsFrom(UMAP_STARTS.paga) },
    { key: 'start_laid_out', label: 'Groups laid out by the start', type: 'boolean', when: startsFrom(UMAP_STARTS.paga) },
  ],
  notes: summary => {
    const notes = [];
    if (summary.non_finite > 0) {
      notes.push(`${formatCountOf(summary.non_finite, 'cell')} with a start that is not finite ${summary.non_finite === 1 ? 'has' : 'have'} no position: a latent value that is not finite, or a part of the graph none of whose cells has one.`);
    }
    if (summary.start_kept > 0) {
      notes.push(`${formatCountOf(summary.start_kept, 'cell')} of parts of the graph too small for a spectral layout, or with no edge, ${summary.start_kept === 1 ? 'starts' : 'start'} at ${summary.start_kept === 1 ? 'its' : 'their'} principal components.`);
    }
    if (summary.start_residual > START_RESIDUAL_NOTED) {
      notes.push(`The spectral start's eigenvectors are known only to a residual of ${summary.start_residual.toPrecision(2)}: the graph's leading eigenvalues lie closer together than its fixed work separates.`);
    }
    if (summary.start_ungrouped > 0) {
      notes.push(`${formatCountOf(summary.start_ungrouped, 'cell')} in no group of the PAGA ${summary.start_ungrouped === 1 ? 'starts' : 'start'} at the middle of the groups.`);
    }
    return notes;
  },
  diagnostics: [],
  describe: (params, outcome, quote = PLAIN_QUOTE) => {
    const name = typeof outcome?.name === 'string' ? `: ${quote.bare(outcome.name)}` : '';
    const made = typeof outcome?.cells === 'number' ? `, ${formatCountOf(outcome.cells, 'cell')}` : '';
    const start = params.init_pos === UMAP_STARTS.spectral ? ' from a spectral start' : params.init_pos === UMAP_STARTS.paga ? ' from PAGA' : '';
    return `Computed UMAP in ${params.n_components === 3 ? '3D' : '2D'}${start}${cellsWords(params.cells, quote)}${name}${made}`;
  },
  code: (params, read = {}) => {
    const { before, data } = cellsCode(params.cells);
    const graph = graphCode(params, read, data);
    const args = [
      data, `min_dist=${params.min_dist}`, `spread=${params.spread}`, `n_components=${params.n_components}`,
      `maxiter=${params.maxiter}`, `alpha=${params.alpha}`, `gamma=${params.gamma}`, `negative_sample_rate=${params.negative_sample_rate}`,
      `random_state=${params.random_state}`, ...graph.args,
    ];
    const paga = params.init_pos === UMAP_STARTS.paga ? pagaCode(params, read, data) : { before: [], start: params.init_pos };
    if (paga.start !== UMAP_STARTS.pca) args.push(`init_pos=${pythonLiteral(paga.start)}`);
    if (params.key_added !== null) args.push(`key_added=${pythonLiteral(params.key_added)}`);
    return [...before, ...graph.before, ...paga.before, `sc.tl.umap(${args.join(', ')})`].join('\n');
  },
  cite: [
    { text: 'McInnes, L., Healy, J. & Melville, J. UMAP: Uniform Manifold Approximation and Projection for Dimension Reduction. Preprint at arXiv (2018).', doi: '10.48550/arXiv.1802.03426' },
    { text: 'Belkin, M. & Niyogi, P. Laplacian eigenmaps for dimensionality reduction and data representation. Neural Comput. 15, 1373-1396 (2003).', doi: '10.1162/089976603321780317', when: startsFrom(UMAP_STARTS.spectral) },
    { text: 'Wolf, F. A. et al. PAGA: graph abstraction reconciles clustering with trajectory inference through a topology preserving map of single cells. Genome Biol. 20, 59 (2019).', doi: '10.1186/s13059-019-1663-x', when: startsFrom(UMAP_STARTS.paga) },
  ],
  differsFromScanpy: [
    'The layout starts from the principal components of the latent space the graph was made from unless another start is asked, not from a spectral layout of the graph (scanpy\'s default, init_pos="spectral").',
    'A spectral start lays each connected part of the graph out on its own and places it where the latent\'s principal components put its cells, at their size; umap-learn places the parts by a spectral layout of their centres. Its eigenvectors are computed by Cellucid\'s own block solver with a fixed number of products, not by ARPACK, and no noise is added to them.',
    'A PAGA start in 3 dimensions lays the groups out in 3 dimensions from PAGA\'s connectivities (scanpy\'s PAGA start is 2-dimensional), and one from a PAGA that was never laid out lays its groups out first, where scanpy needs sc.pl.paga to have laid them out; the draws that spread a group\'s cells are Cellucid\'s, and a cell of no group starts at the middle of the groups.',
    'It runs 300 epochs at every size unless told otherwise; umap-learn runs 500 for small datasets and 200 for large ones.',
    'Each epoch moves every cell from the positions the epoch before left, and a cell is pushed by exactly the number of negative samples: the result is the same in every browser and on any number of cores, where umap-learn\'s depends on the order its threads run in.',
    'A layout in 3 dimensions is written as X_umap_3d, so it never replaces the one in 2; scanpy writes both as X_umap.',
    'A cell whose latent row holds a value that is not finite gets no position (a row of NaN).',
  ],
});
