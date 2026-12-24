/**
 * @fileoverview The method `umap`: a UMAP of a neighbor graph in 2 or 3
 * dimensions, as scanpy's `tl.umap`. Its words; its numbers are
 * `../kernels/umap.js`.
 *
 * @module app/compute/methods/umap
 */

import { PLAIN_QUOTE } from '../../actions/targets/names.js';
import { basisName } from '../../../data/data-mapping.js';
import { MIN_DIST_SPREADS_MOST } from '../../../numerics/facts/umap-layout.js';
import { formatCountOf, formatSignificant } from '../../../utils/format-units.js';
import { cellsWords, defineMethod, pythonLiteral } from './define-method.js';
import {
  PAGA_START_OPTION, START_CITES, START_INPUTS, START_OPTION, START_RECORDED, START_REFUSALS, START_SUMMARY, pagaCode, startNotes, startWords,
} from './layout-start.js';
import { cellsCode, graphCode } from './lines.js';
import { GRAPH_INPUT, GRAPH_REFUSALS, SEED_OPTION, graphOption, graphWords } from './shared.js';
import { LAYOUT_STARTS } from '../kernels/facts/layout-start.js';

/**
 * The name of a result when none is given, by its dimensions: the data
 * mapping's own names (`data/data-mapping.js`), so a result in three
 * dimensions never takes the place of one in two.
 */
const USUAL_NAMES = Object.freeze({ 2: 'X_umap', 3: 'X_umap_3d' });
const USUAL_MIN_DIST = 0.5;
const USUAL_SPREAD = 1;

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
      key: 'min_dist', kind: 'number', min: 0, label: 'Minimum distance', default: USUAL_MIN_DIST, scanpy: 'min_dist',
      check: (value, record) => (typeof record?.spread === 'number' && value > MIN_DIST_SPREADS_MOST * record.spread ? `Minimum distance must be at most ${MIN_DIST_SPREADS_MOST} times the spread` : null),
      help: `How tightly neighbors are packed. Smaller values draw dense, separate clumps; larger values spread the cells evenly and keep the broad shape. At most ${MIN_DIST_SPREADS_MOST} times the spread.`,
    },
    graphOption('neighbors_key'),
    {
      key: 'spread', kind: 'number', above: 0, label: 'Spread', default: USUAL_SPREAD, advanced: true, scanpy: 'spread',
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
    { ...START_OPTION, advanced: true },
    { ...PAGA_START_OPTION, advanced: true },
    SEED_OPTION,
  ],
  inputs: [GRAPH_INPUT, ...START_INPUTS],
  outputs: [
    { role: 'embedding', structure: 'obsm.embedding', final: true },
    { role: 'umap', structure: 'uns.record', final: true },
  ],
  name: {
    form: 'named',
    base: params => USUAL_NAMES[params.n_components],
    // scanpy's keys: a name the person gave is the key of both; the usual name's record leaves the prefix off.
    keys: (base, given) => ({ embedding: base, umap: given ? base : basisName(base) }),
  },
  refusals: { ...START_REFUSALS, ...GRAPH_REFUSALS },
  recorded: {
    a: 'Curve a',
    b: 'Curve b',
    ...START_RECORDED,
  },
  summary: [
    { key: 'cells', label: 'Cells', type: 'integer' },
    { key: 'epochs', label: 'Epochs', type: 'integer' },
    { key: 'dimensions', label: 'Dimensions', type: 'integer' },
    { key: 'non_finite', label: 'Cells not placed', type: 'integer' },
    ...START_SUMMARY,
  ],
  notes: startNotes,
  diagnostics: [],
  describe: params => `Computed ${params.n_components === 3 ? '3D' : '2D'} UMAP`,
  sentence: (params, outcome, quote = PLAIN_QUOTE) => {
    const name = typeof outcome?.name === 'string' ? `: ${quote.bare(outcome.name)}` : '';
    const made = typeof outcome?.cells === 'number' ? `, ${formatCountOf(outcome.cells, 'cell')}` : '';
    const spread = params.spread === undefined || params.spread === USUAL_SPREAD ? '' : `, spread ${formatSignificant(params.spread)}`;
    const how = ` (minimum distance ${formatSignificant(params.min_dist ?? USUAL_MIN_DIST)}${spread})`;
    return `Computed UMAP in ${params.n_components === 3 ? '3D' : '2D'}${graphWords(params, outcome, quote)}${how}${startWords(params)}${cellsWords(params.cells, quote)}${name}${made}`;
  },
  code: (params, read = {}) => {
    const { before, data } = cellsCode(params.cells);
    const graph = graphCode(params, read, data);
    const args = [
      data, `min_dist=${params.min_dist}`, `spread=${params.spread}`, `n_components=${params.n_components}`,
      `maxiter=${params.maxiter}`, `alpha=${params.alpha}`, `gamma=${params.gamma}`, `negative_sample_rate=${params.negative_sample_rate}`,
      `random_state=${params.random_state}`, ...graph.args,
    ];
    const paga = params.init_pos === LAYOUT_STARTS.paga ? pagaCode(params, read, data, params.n_components) : { before: [], start: params.init_pos };
    if (paga.start !== LAYOUT_STARTS.pca) args.push(`init_pos=${pythonLiteral(paga.start)}`);
    if (params.key_added !== null) args.push(`key_added=${pythonLiteral(params.key_added)}`);
    return [...before, ...graph.before, ...paga.before, `sc.tl.umap(${args.join(', ')})`].join('\n');
  },
  cite: [
    { text: 'McInnes, L., Healy, J. & Melville, J. UMAP: Uniform Manifold Approximation and Projection for Dimension Reduction. Preprint at arXiv (2018).', doi: '10.48550/arXiv.1802.03426' },
    ...START_CITES,
  ],
  differsFromReference: [
    'The layout starts from the principal components of the latent space the graph was made from unless another start is asked, not from a spectral layout of the graph (scanpy\'s default, init_pos="spectral").',
    'A spectral start lays each connected part of the graph out on its own and places it where the latent\'s principal components put its cells, at their size (along an axis the latent has no component for, by its columns or by the directions its cells spread along, about its center and as deep as the part\'s widest axis); umap-learn places the parts by a spectral layout of their centers. Its eigenvectors are computed by Cellucid\'s own block solver with a fixed number of products, not by ARPACK, and no noise is added to them.',
    'A PAGA start in 3 dimensions lays the groups out in 3 dimensions from PAGA\'s connectivities (scanpy\'s PAGA start is 2-dimensional), and one from a PAGA that was never laid out lays its groups out first, where scanpy needs sc.pl.paga to have laid them out; the draws that spread a group\'s cells are Cellucid\'s, and a cell of no group starts at the middle of the groups.',
    'A PCA start in more dimensions than the latent\'s cells spread along (its rank: spatial coordinates stored as x, y and 0) is refused, as one of more dimensions than the latent has columns is; umap-learn adds noise of 0.0001 to its start, which spreads such a layout along the missing axis by chance.',
    'It runs 300 epochs at every size unless told otherwise; umap-learn runs 500 for small datasets and 200 for large ones.',
    'Each epoch moves every cell from the positions the epoch before left, and a cell is pushed by exactly the number of negative samples: the result is the same in every browser and on any number of cores, where umap-learn\'s depends on the order its threads run in.',
    'A layout in 3 dimensions is written as X_umap_3d, so it never replaces the one in 2; scanpy writes both as X_umap.',
    'A cell whose latent row holds a value that is not finite gets no position (a row of NaN).',
  ],
});

/**
 * The records a UMAP placed on the embedding `key` keeps its curve in
 * (`uns[record]['params']`, its `a` and `b`), by the method's keys rule
 * (`name.keys`): the usual name's first (`X_umap` and `umap`, `X_umap_3d`
 * and `umap_3d`), then a given name's (the embedding's own key); one where
 * the two agree.
 *
 * @param {string} key - An obsm key
 * @returns {string[]}
 */
export const umapRecordKeys = key => [...new Set([false, true].map(given => UMAP.name.keys(key, given).umap))];
