/**
 * @fileoverview What every method that lays a neighbor graph out (`umap`,
 * `draw-graph`) says of where its layout starts, written once: the two
 * options of the start, the inputs it reads, what its recipe records, the
 * numbers its summary answers and the notes they give, the words of its
 * refusal, what it cites, and the lines that put a PAGA where scanpy's start
 * reads one. Its numbers are `../kernels/layout-start.js`.
 *
 * @module app/compute/methods/layout-start
 */

import { formatCountOf } from '../../../utils/format-units.js';
import { pythonLiteral } from './define-method.js';
import { firstCode } from './lines.js';
import { LAYOUT_STARTS } from '../kernels/facts/layout-start.js';

/** Whether a recipe starts from `start` (an option's, a summary number's or a cite's `when`). */
const startsFrom = start => params => params.init_pos === start;

/**
 * The largest residual of a spectral start's eigenvectors it says nothing
 * of: the recipe's fixed work stays under it on every dataset measured
 * (developer doc 40, the trajectory's numerics).
 */
const START_RESIDUAL_NOTED = 1e-3;

/** The key scanpy's layouts read a PAGA start from (`get_init_pos_from_paga`): the one `tl.paga` writes. */
const SCANPY_PAGA_KEY = 'paga';

/** The dimensions of scanpy's PAGA start: `pl.paga`'s layout of the groups. */
const SCANPY_PAGA_DIMENSIONS = 2;

/** The obsm key of a PAGA start of more dimensions than scanpy's. */
const PAGA_START_KEY = 'X_paga_start';

/** Where the layout starts (`init_pos`, scanpy's name); a method says whether it is behind "More options". */
export const START_OPTION = Object.freeze({
  key: 'init_pos', kind: 'select', label: 'Start', default: LAYOUT_STARTS.pca, scanpy: 'init_pos',
  choices: [{ value: LAYOUT_STARTS.pca, label: 'PCA' }, { value: LAYOUT_STARTS.spectral, label: 'Spectral' }, { value: LAYOUT_STARTS.paga, label: 'PAGA' }],
  means: 'Where the layout starts: "pca", the latent space\'s principal components; "spectral", the graph\'s spectral layout; "paga", each cell near its group in a PAGA result (init_paga).',
  help: 'Where the cells are placed before the layout runs. PCA: the principal components of the latent space the graph was made from, one a dimension, so the latent needs as many columns as the layout has dimensions. Spectral: the graph\'s own leading eigenvectors, each connected part at the place and size its principal components give it. PAGA: each cell near its group\'s place in a PAGA result, so the groups keep the arrangement PAGA gives them.',
});

/** The PAGA result a PAGA start reads, shown where the start is. */
export const PAGA_START_OPTION = Object.freeze({
  key: 'init_paga', kind: 'result', label: 'PAGA', default: null, scanpy: null, when: startsFrom(LAYOUT_STARTS.paga),
  defaultText: 'The newest PAGA, else the file\'s own',
  means: 'A PAGA as uns/<key> (null: the newest computed, else the file\'s uns paga), never computed first: compute PAGA by the groups you mean, then start from it.',
  help: 'The PAGA result whose groups the cells start near. Left to Automatic, the newest PAGA computed, else the one the file stores. A PAGA is never computed for it: which groups it is by is a choice of yours.',
});

/** The inputs a start reads beside the graph: the latent the graph was made from, and the PAGA a PAGA start reads. */
export const START_INPUTS = Object.freeze([
  // A principal-component or spectral start is placed by the latent's components.
  Object.freeze({ role: 'rep', kind: 'latent', from: 'graph' }),
  Object.freeze({ role: 'paga', kind: 'result', option: 'init_paga', of: 'paga', reads: () => ({ required: ['paga'], optional: [] }) }),
]);

/**
 * The words of the start's refusals, from `latent-start.js`: a PCA start of
 * more dimensions than the latent the graph was made from has columns
 * (`latent-too-narrow`, through `checkStart`, before anything is read), or
 * than its cells spread along (`latent-rank`, its rank, once the run has
 * solved its covariance), and a start that places fewer than two cells
 * or all of them at one place (`too-few-placed`, `start-at-one-place`, of the
 * layout). Each method that takes a start words its
 * kernel's refusals with these.
 */
export const START_REFUSALS = Object.freeze({
  'latent-too-narrow': ({ columns, dimensions }) => `A PCA start in ${formatCountOf(dimensions, 'dimension')} places the cells at the first ${dimensions} principal components of the latent space the graph was made from, and it has ${formatCountOf(columns, 'column')}: start from the graph's spectral layout or from PAGA, make the graph from a latent space of at least ${formatCountOf(dimensions, 'column')}${columns >= 2 ? `, or lay it out in ${formatCountOf(columns, 'dimension')}` : ''}.`,
  'too-few-placed': ({ cells }) => (cells === 1
    ? 'There is 1 cell here, and a layout holds cells apart from one another: choose more cells (Cells).'
    : `Fewer than two of these ${formatCountOf(cells, 'cell')} have a place to start from, for want of finite values in what the start reads: choose another start, or other cells (Cells).`),
  'start-at-one-place': ({ cells }) => `The start puts these ${formatCountOf(cells, 'cell')} at one place, from which no layout can move them apart: choose another start, or make the graph from a latent space its cells spread in.`,
  'latent-rank': ({ columns, rank, dimensions }) => `A PCA start in ${formatCountOf(dimensions, 'dimension')} places the cells at the first ${dimensions} principal components of the latent space the graph was made from, and its cells spread along ${rank === 0 ? 'none' : formatCountOf(rank, 'direction')} of its ${formatCountOf(columns, 'column')} (its rank): the layout would stay flat. Start from the graph's spectral layout or from PAGA${rank >= 2 ? `, or lay it out in ${formatCountOf(rank, 'dimension')}` : ''}.`,
});

/** What a recipe records of its start that is no option (`kernels/layout-start.js` `startRecipe`). */
export const START_RECORDED = Object.freeze({
  dimensions: 'Columns of the start',
  start_block: 'Columns of the start\'s eigen block',
  start_degree: 'Filter degree of the start',
  start_rounds: 'Rounds of the start',
  start_small_segment: 'Rows of a connected part solved whole',
  paga_iterations: 'Iterations of the groups\' layout',
  paga_threshold: 'Connectivity of the groups\' layout',
});

/** The numbers a summary answers of its start (`kernels/layout-start.js` `startSummary`). */
export const START_SUMMARY = Object.freeze([
  { key: 'start_parts', label: 'Parts laid out spectrally', type: 'integer', when: startsFrom(LAYOUT_STARTS.spectral) },
  { key: 'start_kept', label: 'Cells started at their principal components', type: 'integer', when: startsFrom(LAYOUT_STARTS.spectral) },
  { key: 'start_residual', label: 'Largest residual of the start', type: 'number', when: startsFrom(LAYOUT_STARTS.spectral) },
  { key: 'start_products', label: 'Products of the start', type: 'integer', when: startsFrom(LAYOUT_STARTS.spectral) },
  { key: 'start_groups', label: 'Groups of the start', type: 'integer', when: startsFrom(LAYOUT_STARTS.paga) },
  { key: 'start_ungrouped', label: 'Cells of no group', type: 'integer', when: startsFrom(LAYOUT_STARTS.paga) },
  { key: 'start_laid_out', label: 'Groups laid out by the start', type: 'boolean', when: startsFrom(LAYOUT_STARTS.paga) },
]);

/**
 * What a layout's summary says of its start that the layout should not be
 * relied on for as it is: the cells its start gave no place (`non_finite`,
 * which every layout's summary answers), and the start's own numbers.
 *
 * @param {Record<string, any>} summary
 * @returns {string[]}
 */
export function startNotes(summary) {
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
}

/**
 * The start in a step's sentence (`sentence`): none for the default.
 *
 * @param {{init_pos: string}} params
 * @returns {string}
 */
export function startWords(params) {
  if (params.init_pos === LAYOUT_STARTS.spectral) return ' from a spectral start';
  return params.init_pos === LAYOUT_STARTS.paga ? ' from PAGA' : '';
}

/** What a start cites: the paper of a spectral start's eigenmaps, and PAGA's. */
export const START_CITES = Object.freeze([
  { text: 'Belkin, M. & Niyogi, P. Laplacian eigenmaps for dimensionality reduction and data representation. Neural Comput. 15, 1373-1396 (2003).', doi: '10.1162/089976603321780317', when: startsFrom(LAYOUT_STARTS.spectral) },
  { text: 'Wolf, F. A. et al. PAGA: graph abstraction reconciles clustering with trajectory inference through a topology preserving map of single cells. Genome Biol. 20, 59 (2019).', doi: '10.1186/s13059-019-1663-x', when: startsFrom(LAYOUT_STARTS.paga) },
]);

/**
 * The lines that put the PAGA a start reads where scanpy's start reads it
 * (`uns['paga']`, with each group's place in `pos`, which `pl.paga` writes
 * and a PAGA of `tl.paga` alone does not hold), and the start the layout's
 * call names. scanpy's PAGA start has two dimensions, so a layout call of
 * more starts from an array: each cell about its group's place.
 *
 * @param {{init_paga?: string|null, random_state: number}} params
 * @param {Record<string, import('./lines.js').InputRead>} read
 * @param {string} data - The object the lines run on
 * @param {number} dimensions - The columns the layout's call lays out
 * @returns {{before: string[], start: string}} `start`: the call's `init_pos`
 */
export function pagaCode(params, read, data, dimensions) {
  const named = read.paga?.keys?.paga ?? (typeof params.init_paga === 'string' ? params.init_paga.slice(params.init_paga.indexOf('/') + 1) : SCANPY_PAGA_KEY);
  const before = [
    ...firstCode('sc.tl.paga', `uns[${pythonLiteral(named)}]`, read.paga),
    ...(named === SCANPY_PAGA_KEY ? [] : [`${data}.uns[${pythonLiteral(SCANPY_PAGA_KEY)}] = ${data}.uns[${pythonLiteral(named)}]`]),
    `if "pos" not in ${data}.uns[${pythonLiteral(SCANPY_PAGA_KEY)}]: sc.pl.paga(${data}, plot=False)`,
  ];
  if (dimensions <= SCANPY_PAGA_DIMENSIONS) return { before, start: LAYOUT_STARTS.paga };
  const paga = `${data}.uns[${pythonLiteral(SCANPY_PAGA_KEY)}]`;
  return {
    before: [
      ...before,
      `# scanpy's PAGA start has ${SCANPY_PAGA_DIMENSIONS} dimensions: here each cell starts about its group's place in ${dimensions}`,
      `start = np.random.default_rng(${params.random_state}).normal(size=(${data}.n_obs, ${dimensions}))`,
      `start[:, :${SCANPY_PAGA_DIMENSIONS}] += ${paga}["pos"][${data}.obs[${paga}["groups"]].cat.codes]`,
      `${data}.obsm[${pythonLiteral(PAGA_START_KEY)}] = start`,
    ],
    start: PAGA_START_KEY,
  };
}
