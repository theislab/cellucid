/**
 * @fileoverview The method `tsne`: a t-SNE of a latent space in two
 * dimensions, as scanpy's `tl.tsne`, by FIt-SNE with openTSNE's defaults.
 * Its words; its numbers are `../kernels/tsne.js`.
 *
 * Its affinities are read from neighbors of its own (`tsne_neighbors`, of
 * ⌊3 × perplexity⌋ + 1 neighbors), a neighbors step the run makes first
 * where there are none of that size and reads again where there are: a
 * layout's options changed keep them.
 *
 * @module app/compute/methods/tsne
 */

import { PLAIN_QUOTE } from '../../actions/targets/names.js';
import { basisName } from '../../../data/data-mapping.js';
import { countNoun, formatCountOf, formatSignificant } from '../../../utils/format-units.js';
import { cellsWords, defineMethod, pythonLiteral } from './define-method.js';
import { cellsCode } from './lines.js';
import { GRAPH_REFUSALS, SEED_OPTION, askedWords, graphWords } from './shared.js';
import { KEPT_NEIGHBORS, divergenceIterations, perplexityNeighbors } from '../kernels/facts/tsne.js';

/** The name of a result when none is given: scanpy's, which the data mapping ranks as an embedding. */
const USUAL_NAME = 'X_tsne';

/**
 * The name of the neighbors a t-SNE makes first and reads: not `tsne`,
 * which scanpy's t-SNE writes its record under.
 */
const NEIGHBORS_NAME = 'tsne_neighbors';

/** The iterations scikit-learn's t-SNE runs in scanpy, which scanpy's `tl.tsne` does not take. */
const SCANPY_ITERATIONS = 1000;

export const TSNE = defineMethod({
  id: 'tsne',
  family: 'neighbors',
  scanpy: 'tl.tsne',
  title: 't-SNE',
  does: 'a t-SNE of a latent space in 2 dimensions',
  writes: 'obsm X_tsne, uns tsne',
  tip: 'Lays the cells out in two dimensions so that each cell\'s nearest cells in the latent space stay near it: local groups come out sharp and apart. The sizes of groups and the distances between them mean little. It reads neighbors of its own, three times the perplexity, which it computes first and reuses while the perplexity stays.',
  options: [
    {
      key: 'perplexity', kind: 'number', above: 0, label: 'Perplexity', default: 30, scanpy: 'perplexity',
      means: 'About how many neighbors each cell is held near (its neighbors computed first: three times as many).',
      help: 'About how many neighbors each cell is held near. Larger values keep more of the broad structure and draw groups less apart; each cell reads three times as many neighbors, computed first. Where it is more than the other cells, it is lowered to a third of them, as openTSNE lowers it.',
    },
    {
      key: 'early_exaggeration', kind: 'number', above: 0, label: 'Early exaggeration', default: 12, advanced: true, scanpy: 'early_exaggeration',
      help: 'How much more strongly neighbors pull during the first iterations, so groups form before they settle. Larger values pull groups tighter and further apart.',
    },
    {
      key: 'early_exaggeration_iter', kind: 'number', integer: true, min: 0, label: 'Early iterations', default: 250, advanced: true, scanpy: null,
      help: 'How many first iterations run with the early exaggeration (openTSNE\'s early_exaggeration_iter).',
    },
    {
      key: 'n_iter', kind: 'number', integer: true, min: 0, label: 'Iterations', default: 500, advanced: true, scanpy: null,
      help: 'How many iterations run after the early ones (openTSNE\'s n_iter). More take longer in proportion; the divergence by iteration shows whether the layout still moved.',
    },
    {
      key: 'exaggeration', kind: 'number', above: 0, label: 'Exaggeration', default: 1, advanced: true, scanpy: null,
      help: 'How much more strongly neighbors pull after the early iterations. 1 is t-SNE; values over 1 draw broader, more connected structure, nearer a UMAP.',
    },
    {
      key: 'learning_rate', kind: 'number', above: 0, nullable: true, label: 'Learning rate', default: null, advanced: true, scanpy: 'learning_rate',
      defaultText: 'Cells ÷ exaggeration',
      help: 'How far each iteration moves the cells. Left to Automatic, the number of cells over the exaggeration in force: the cells over 12 in the early iterations, then the cells, so a large dataset converges in the same iterations as a small one.',
    },
    {
      key: 'graph', kind: 'graph', label: 'Neighbors', default: null, advanced: true, scanpy: null,
      defaultText: 'Its own neighbors, computed first',
      means: 'The obsp graph with distances (null: its own, tsne_neighbors, computed first).',
      help: 'The neighbors whose distances the affinities are computed from. Left to Automatic, its own (tsne_neighbors, three times the perplexity, of the latent space below), computed first and reused while they fit. A graph named here is read as it is: one of fewer neighbors than three times the perplexity holds the cells less far.',
    },
    {
      key: 'use_rep', kind: 'latent', label: 'Latent space', default: null, advanced: true, scanpy: 'use_rep',
      defaultText: 'The mapped latent space, else the best ranked',
      means: 'The obsm latent space (null: the mapped one, else the best ranked).',
      help: 'The obsm array its own neighbors are computed in, and whose principal components the layout starts from. Left to Automatic, the latent space the data mapping names, else the best one by name.',
    },
    {
      key: 'n_pcs', kind: 'number', integer: true, min: 1, nullable: true, label: 'Columns used', default: null, advanced: true, scanpy: 'n_pcs',
      defaultText: 'All columns',
      means: 'The latent\'s first columns (null: all).',
      help: 'Compare cells in the first columns of the latent space only, where its own neighbors are computed. Left blank, every column is used.',
    },
    {
      ...SEED_OPTION,
      help: 'The seed of the search of its own neighbors, computed first. The layout and its kept share draw nothing.',
    },
  ],
  inputs: [
    {
      role: 'graph', kind: 'graph', option: 'graph', distances: true,
      makes: {
        method: 'neighbors', output: 'connectivities', pass: ['cells', 'use_rep', 'n_pcs', 'random_state'],
        // Three times the perplexity, under a name of their own: neighbors of another size are another result.
        sets: (params, cells) => ({ n_neighbors: Math.max(2, perplexityNeighbors(params.perplexity, cells)), key_added: NEIGHBORS_NAME }),
      },
    },
    // The latent space the neighbors were made from: the layout starts from its principal components.
    { role: 'rep', kind: 'latent', from: 'graph' },
  ],
  outputs: [
    { role: 'embedding', structure: 'obsm.embedding', final: true },
    { role: 'tsne', structure: 'uns.record', final: true },
  ],
  name: {
    form: 'named',
    base: () => USUAL_NAME,
    // scanpy's keys: a name the person gave is the key of both; the usual name's record leaves the prefix off.
    keys: (base, given) => ({ embedding: base, tsne: given ? base : basisName(base) }),
  },
  refusals: {
    'no-distances': () => 't-SNE computes its affinities from the neighbors\' distances, and the graph named holds none beside it: leave Neighbors to Automatic, or name a neighbors result\'s graph.',
    'no-neighbors-read': ({ perplexity }) => `t-SNE reads three times the perplexity in neighbors, rounded down, and at ${formatSignificant(Number(perplexity))} that is none: give a perplexity of a third or more.`,
    ...GRAPH_REFUSALS,
    'too-few-placed': ({ cells }) => `Fewer than two of these ${formatCountOf(cells, 'cell')} have finite values in the latent space the neighbors are made from, and t-SNE starts from its principal components: choose another latent space, or other cells (Cells).`,
    'too-few-cells': ({ cells }) => `t-SNE needs at least two cells to hold apart, and there ${countNoun(cells, 'is', 'are')} ${formatCountOf(cells, 'cell')}.`,
    'latent-too-narrow': ({ columns, dimensions }) => `t-SNE starts from the first ${dimensions} principal components of the latent space its neighbors are made from, and it has ${formatCountOf(columns, 'column')}: read a latent space of at least ${formatCountOf(dimensions, 'column')} (Latent space, Columns used).`,
    'latent-rank': ({ columns, rank, dimensions }) => `t-SNE starts from the first ${dimensions} principal components of the latent space its neighbors are made from, and its cells spread along ${rank === 0 ? 'none' : formatCountOf(rank, 'direction')} of its ${formatCountOf(columns, 'column')} (its rank): the layout would stay flat. Read a latent space its cells spread along at least ${formatCountOf(dimensions, 'direction')} of (Latent space).`,
    'tsne-grid': ({ boxes, boxesMost }) => `The layout grew past the grid laid out for it (${boxes} boxes an axis, room for ${boxesMost}) even when made again with more room: run it again.`,
  },
  recorded: {
    perplexity_used: 'Perplexity used',
    momentum: 'Momentum',
    start_std: 'Spread of the start',
    boxes_least: 'Fewest boxes of the grid an axis',
    box_width: 'Widest box of the grid',
    kl_every: 'Iterations between divergence estimates',
    perplexity_steps: 'Steps of the perplexity search, at most',
    perplexity_tolerance: 'Tolerance of the perplexity search',
    dimensions: 'Columns of the start',
    kept_neighbors: 'Neighbors the kept share counts',
  },
  summary: [
    { key: 'cells', label: 'Cells', type: 'integer' },
    { key: 'iterations', label: 'Iterations', type: 'integer' },
    { key: 'perplexity', label: 'Perplexity', type: 'number' },
    { key: 'kl', label: 'KL divergence', type: 'number' },
    { key: 'kept_share', label: `Share of the ${KEPT_NEIGHBORS} nearest cells kept`, type: 'number' },
    { key: 'non_finite', label: 'Cells not placed', type: 'integer' },
    { key: 'perplexity_lowered', label: 'Perplexity lowered for the cells', type: 'boolean' },
    { key: 'cells_few_neighbors', label: 'Cells with fewer neighbors than the perplexity', type: 'integer' },
    { key: 'cells_tied_nearest', label: 'Cells held off the perplexity by ties at their nearest', type: 'integer' },
    { key: 'grid_boxes', label: 'Grid boxes on its widest axis', type: 'integer' },
    { key: 'grid_remade', label: 'Times made again for a larger grid', type: 'integer' },
    { key: 'kl_iterations', label: 'Iterations of the divergence estimates', type: 'numbers', length: params => divergenceIterations(params).length },
    { key: 'kl_by_iteration', label: 'KL divergence', type: 'numbers', length: params => divergenceIterations(params).length },
  ],
  notes: summary => {
    const notes = [];
    if (summary.non_finite > 0) {
      notes.push(`${formatCountOf(summary.non_finite, 'cell')} with a latent value that is not finite ${summary.non_finite === 1 ? 'has' : 'have'} no position.`);
    }
    if (summary.perplexity_lowered) {
      notes.push(`The perplexity asked is more than the other cells: it is lowered to ${formatSignificant(summary.perplexity)}, a third of them, as openTSNE lowers it.`);
    }
    if (summary.cells_few_neighbors > 0) {
      notes.push(`${formatCountOf(summary.cells_few_neighbors, 'cell')} ${summary.cells_few_neighbors === 1 ? 'has' : 'have'} fewer neighbors than a perplexity of ${formatSignificant(summary.perplexity)} asks: the affinities of each are as near even as its neighbors allow.`);
    }
    if (summary.cells_tied_nearest > 0) {
      notes.push(`${formatCountOf(summary.cells_tied_nearest, 'cell')} cannot be held to a perplexity of ${formatSignificant(summary.perplexity)}: ${summary.perplexity < 1 ? 'a perplexity under 1 asks for less than one neighbor' : 'more of the neighbors of each lie at its nearest distance than the perplexity (copies of one cell)'}, so the affinities of each are as concentrated on its nearest as they can be.`);
    }
    if (summary.grid_remade > 0) {
      notes.push(`The layout outgrew the grid first laid out for it and was made again with more room ${summary.grid_remade === 1 ? 'once' : formatCountOf(summary.grid_remade, 'time')}: the same result, in more time.`);
    }
    return notes;
  },
  diagnostics: [{ id: 'by-iteration', title: 'KL divergence by iteration', plot: 'barplot', reads: { summary: ['kl_by_iteration', 'kl_iterations'] } }],
  describe: params => `t-SNE: perplexity ${formatSignificant(typeof params.perplexity_used === 'number' ? params.perplexity_used : params.perplexity)}`,
  sentence: (params, outcome, quote = PLAIN_QUOTE) => {
    const name = typeof outcome?.name === 'string' ? `: ${quote.bare(outcome.name)}` : '';
    const made = typeof outcome?.cells === 'number' ? `, ${formatCountOf(outcome.cells, 'cell')}` : '';
    const perplexity = typeof params.perplexity_used === 'number' ? params.perplexity_used : params.perplexity;
    return `Computed t-SNE${graphWords(params, outcome, quote)} at perplexity ${formatSignificant(perplexity)}${askedWords(perplexity, params.perplexity)}${cellsWords(params.cells, quote)}${name}${made}`;
  },
  code: (params, read = {}) => {
    const { before, data } = cellsCode(params.cells);
    const rep = read.rep?.key ?? params.use_rep;
    const columns = read.rep?.columns?.[1] ?? params.n_pcs;
    const args = [data];
    if (rep !== null && rep !== undefined) args.push(`use_rep=${pythonLiteral(rep)}`);
    if (columns !== null && columns !== undefined) args.push(`n_pcs=${columns}`);
    args.push(
      `perplexity=${params.perplexity}`, `early_exaggeration=${params.early_exaggeration}`,
      `learning_rate=${params.learning_rate === null ? pythonLiteral('auto') : params.learning_rate}`, `random_state=${params.random_state}`,
    );
    if (params.key_added !== null) args.push(`key_added=${pythonLiteral(params.key_added)}`);
    const iterations = params.early_exaggeration_iter + params.n_iter;
    const said = `# scanpy runs scikit-learn's Barnes-Hut t-SNE for ${SCANPY_ITERATIONS} iterations; this one ran FIt-SNE for ${params.early_exaggeration_iter} exaggerated + ${params.n_iter} (${iterations})`
      + `${params.exaggeration === 1 ? '' : ` with an exaggeration of ${params.exaggeration} after`}, from its own ${NEIGHBORS_NAME}`;
    return [...before, said, `sc.tl.tsne(${args.join(', ')})`].join('\n');
  },
  cite: [
    { text: 'Linderman, G. C., Rachh, M., Hoskins, J. G., Steinerberger, S. & Kluger, Y. Fast interpolation-based t-SNE for improved visualization of single-cell RNA-seq data. Nat. Methods 16, 243-245 (2019).', doi: '10.1038/s41592-018-0308-4' },
    { text: 'Kobak, D. & Berens, P. The art of using t-SNE for single-cell transcriptomics. Nat. Commun. 10, 5416 (2019).', doi: '10.1038/s41467-019-13056-x' },
    { text: 'Poličar, P. G., Stražar, M. & Zupan, B. openTSNE: A Modular Python Library for t-SNE Dimensionality Reduction and Embedding. J. Stat. Softw. 109, 1-30 (2024).', doi: '10.18637/jss.v109.i03' },
    // The learning rate of each phase from the cells: Belkina et al.'s rule.
    { text: 'Belkina, A. C. et al. Automated optimized parameters for T-distributed stochastic neighbor embedding improve visualization and analysis of large datasets. Nat. Commun. 10, 5415 (2019).', doi: '10.1038/s41467-019-13055-y', when: params => params.learning_rate === null },
  ],
  differsFromReference: [
    'The layout is FIt-SNE\'s (the repulsion interpolated on a grid and convolved by FFT) with openTSNE\'s optimizer, not scikit-learn\'s Barnes-Hut t-SNE.',
    'Its defaults are openTSNE\'s and Kobak & Berens\': a start from the latent\'s principal components scaled to a spread of 0.0001, 250 iterations exaggerated by 12 then 500, momentum 0.8, and a learning rate of the cells over the exaggeration in each phase. scanpy runs 1,000 iterations at a learning rate of 1000, which leaves a large dataset unconverged.',
    'Its affinities are read from neighbors of its own (tsne_neighbors, three times the perplexity) computed first and kept; scanpy\'s t-SNE searches its neighbors inside the call and keeps none. Where the perplexity is more than the other cells, it is lowered to a third of them, as openTSNE lowers it.',
    'It is in two dimensions only.',
    'The result is the same in every browser and on any number of cores.',
    'A cell whose latent row holds a value that is not finite gets no position (a row of NaN).',
  ],
});
