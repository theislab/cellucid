/**
 * @fileoverview The method `umap`: a UMAP of a neighbor graph in 2 or 3
 * dimensions, as scanpy's `tl.umap`. Its words; its numbers are
 * `../kernels/umap.js`.
 *
 * @module app/compute/methods/umap
 */

import { PLAIN_QUOTE } from '../../actions/targets/names.js';
import { formatCountOf } from '../../../utils/format-units.js';
import { UMAP_KERNEL } from '../kernels/umap.js';
import { cellsCode, cellsWords, defineMethod, pythonLiteral } from './define-method.js';
import { GRAPH_INPUT, SEED_OPTION, graphOption, neighborsNameOf } from './shared.js';

/**
 * The name of a result when none is given, by its dimensions: the data
 * mapping's own names (`data/data-mapping.js`), so a result in three
 * dimensions never takes the place of one in two.
 */
const USUAL_NAMES = Object.freeze({ 2: 'X_umap', 3: 'X_umap_3d' });

/** The prefix scanpy gives the usual embedding's key and leaves off its `uns` record's (`X_umap`, `umap`). */
const EMBEDDING_PREFIX = 'X_';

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
    SEED_OPTION,
  ],
  inputs: [
    GRAPH_INPUT,
    // The latent space the graph was made from: the layout starts from its principal components.
    { role: 'rep', kind: 'latent', from: 'graph' },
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
  kernel: UMAP_KERNEL,
  recorded: { a: 'Curve a', b: 'Curve b', init: 'Start', dimensions: 'Columns of the start' },
  summary: [
    { key: 'cells', label: 'Cells', type: 'integer' },
    { key: 'epochs', label: 'Epochs', type: 'integer' },
    { key: 'dimensions', label: 'Dimensions', type: 'integer' },
    { key: 'non_finite', label: 'Cells not placed', type: 'integer' },
  ],
  notes: summary => (summary.non_finite > 0
    ? [`${formatCountOf(summary.non_finite, 'cell')} with a latent value that is not finite ${summary.non_finite === 1 ? 'has' : 'have'} no position.`]
    : []),
  diagnostics: [],
  describe: (params, outcome, quote = PLAIN_QUOTE) => {
    const name = typeof outcome?.name === 'string' ? `: ${quote.bare(outcome.name)}` : '';
    const made = typeof outcome?.cells === 'number' ? `, ${formatCountOf(outcome.cells, 'cell')}` : '';
    return `Computed UMAP in ${params.n_components === 3 ? '3D' : '2D'}${cellsWords(params.cells, quote)}${name}${made}`;
  },
  code: params => {
    const args = [
      cellsCode(params.cells), `min_dist=${params.min_dist}`, `spread=${params.spread}`, `n_components=${params.n_components}`,
      `maxiter=${params.maxiter}`, `alpha=${params.alpha}`, `gamma=${params.gamma}`, `negative_sample_rate=${params.negative_sample_rate}`,
      `random_state=${params.random_state}`,
    ];
    // scanpy's UMAP names a graph by its neighbors record: one whose key does not say its record is given one first.
    let before = '';
    if (params.graph !== null && params.graph !== 'connectivities') {
      const record = neighborsNameOf(params.graph);
      if (record === null) before = `adata.uns[${pythonLiteral(params.graph)}] = {"connectivities_key": ${pythonLiteral(params.graph)}, "distances_key": ${pythonLiteral(params.graph)}, "params": {"method": "umap"}}; `;
      args.push(`neighbors_key=${pythonLiteral(record ?? params.graph)}`);
    }
    if (params.key_added !== null) args.push(`key_added=${pythonLiteral(params.key_added)}`);
    return `${before}sc.tl.umap(${args.join(', ')})`;
  },
  cite: [
    { text: 'McInnes, L., Healy, J. & Melville, J. UMAP: Uniform Manifold Approximation and Projection for Dimension Reduction. Preprint at arXiv (2018).', doi: '10.48550/arXiv.1802.03426' },
  ],
  differsFromScanpy: [
    'The layout starts from the principal components of the latent space the graph was made from, not from a spectral layout of the graph (scanpy\'s init_pos="spectral").',
    'It runs 300 epochs at every size unless told otherwise; umap-learn runs 500 for small datasets and 200 for large ones.',
    'Each epoch moves every cell from the positions the epoch before left, and a cell is pushed by exactly the number of negative samples: the result is the same in every browser and on any number of cores, where umap-learn\'s depends on the order its threads run in.',
    'A layout in 3 dimensions is written as X_umap_3d, so it never replaces the one in 2; scanpy writes both as X_umap.',
    'A cell whose latent row holds a value that is not finite gets no position (a row of NaN).',
  ],
});
