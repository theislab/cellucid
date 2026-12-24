/**
 * @fileoverview What every method that computes principal components
 * declares the same way, each written once: how many, of which genes, of
 * which values, the refusals, the numbers and notes of a decomposition, and
 * the plot of its variance. PCA (`pca.js`) and ComBat, whose components are
 * of the corrected values (`combat.js`), read it; the numbers are
 * `../kernels/pca.js`'s (`componentNumbers`).
 *
 * @module app/compute/methods/components
 */

import { formatCountOf } from '../../../utils/format-units.js';
import { selectionCode } from './lines.js';
import { ESTIMATED_RECORDED, loggedValuesCode, loggedWords, ruledOutWithoutCounts } from './shared.js';

/**
 * The components scanpy computes when told none. Fewer or more find cell
 * types worse on some data (measured: developer doc 40, the first
 * analysis's defaults).
 */
const USUAL_COMPONENTS = 50;

/** How many components to compute. */
export const COMPONENTS_OPTION = Object.freeze({
  key: 'n_comps', kind: 'number', integer: true, min: 1, label: 'Components', default: USUAL_COMPONENTS, scanpy: 'n_comps',
  help: 'How many principal components to compute. They are capped at one fewer than the cells and than the genes the selection marks, where scanpy would refuse; the result says how many it holds.',
});

/** The genes the components are of: a gene selection, or every gene of the matrix. */
export const GENES_OPTIONS = Object.freeze([
  {
    key: 'use_mask', kind: 'boolean', label: 'Only the selected genes', default: true, scanpy: null,
    help: 'Compute the components of the genes a gene selection marks (highly variable genes), as Single-cell Best Practices advises. Off, every gene of the matrix is used, which is slower and lets genes that only add noise in.',
  },
  {
    key: 'mask_var', kind: 'genes', label: 'Gene selection', default: null, scanpy: 'mask_var', when: params => params.use_mask === true,
    defaultText: 'The newest gene selection, else the mapped one',
    means: 'A boolean var column of the matrix\'s gene axis (null: the newest computed gene selection, else the data mapping\'s highly variable genes).',
    help: 'The true/false column of genes the components are computed from. Left to Automatic, it is the gene selection computed last on this matrix\'s genes, else the highly variable genes the data mapping names; where it was made on other cells, genes are selected again first on these, as it was made. Of a panel of proteins with neither, it is every protein but the isotype controls and hashtags, found by their names.',
  },
].map(option => Object.freeze(option)));

/** What the genes are read from, and what makes a selection when the dataset has none. */
export const GENES_INPUT = Object.freeze({ role: 'mask', kind: 'genes', option: 'mask_var', makes: { method: 'highly-variable-genes', output: 'highly_variable', pass: ['cells', 'matrix'] } });

/** The choices of the values the components are computed from that every such method offers, in form order. */
export const VALUE_CHOICES = Object.freeze({
  auto: Object.freeze({ value: 'auto', label: 'Automatic' }),
  log1p: Object.freeze({ value: 'log1p', label: 'Log-normalized', unusable: ruledOutWithoutCounts }),
  stored: Object.freeze({ value: 'stored', label: 'As stored' }),
});

/** What Automatic values are, a sentence of the option's help. */
export const AUTOMATIC_VALUES = 'Automatic: on counts, each cell normalized to the Expression values target and log1p taken (log-normalized), whatever is shown, and the counts of proteins as their CLR; on a matrix that holds no counts, the values as stored.';

/**
 * What a recipe's components are of, inside its sentence, by the values it
 * resolved (Automatic before a run says nothing yet): log-normalised values
 * (`loggedWords`), or the values as stored.
 */
export const VALUES_SAID = Object.freeze({
  log1p: loggedWords,
  stored: () => ' of the values as stored',
});

/** The refusals of cells or genes with no component to compute. */
export const COMPONENT_REFUSALS = Object.freeze({
  'too-few-totals': ({ cells, known }) => `${known === 0 ? 'None' : 'Only 1'} of the cells here (${formatCountOf(cells, 'cell')}) has a total to normalize by, and components need two: choose cells that have counts (Cells), or another matrix.`,
  'no-variance': ({ cells, genes }) => `None of the ${formatCountOf(genes, 'gene')} read varies between these ${formatCountOf(cells, 'cell')}, so there is no direction to take a component along: choose other cells (Cells), another gene selection or another matrix.`,
  'no-genes': () => 'The gene selection marks no gene, so there is nothing to take components of: choose another, or turn Only the selected genes off.',
  'too-small': ({ cells, genes }) => `PCA needs at least two cells and two genes: these are ${formatCountOf(cells, 'cell')} and ${formatCountOf(genes, 'gene')}.`,
});

/** The values a recipe of components holds that are no option. */
export const COMPONENT_RECORDED = Object.freeze({
  target_sum: 'Normalized to',
  totals: 'Cell totals',
  krylov: 'Krylov products after the start',
  block: 'Block width',
  ...ESTIMATED_RECORDED,
});

/** The numbers of a decomposition (`../kernels/pca.js` `componentNumbers`). */
export const COMPONENT_SUMMARY = Object.freeze([
  { key: 'cells', label: 'Cells', type: 'integer' },
  { key: 'genes', label: 'Genes', type: 'integer' },
  { key: 'components', label: 'Components', type: 'integer' },
  { key: 'rank', label: 'Components that vary', type: 'integer' },
  { key: 'explained', label: 'Variance explained', type: 'number' },
  { key: 'first', label: 'Variance of the first', type: 'number' },
  { key: 'elbow', label: 'Elbow', type: 'integer' },
  { key: 'left_out', label: 'Cells left out', type: 'integer' },
  { key: 'variance_ratio', label: 'Variance ratio by component', type: 'numbers', length: params => params.n_comps },
].map(entry => Object.freeze(entry)));

/**
 * What a decomposition's numbers say of relying on it: components of no
 * variance, what the elbow is not (neighbors of its components alone lose
 * cell types: developer doc 40, the first analysis's defaults), cells left
 * out.
 */
export const componentNotes = summary => [
  summary.rank < summary.components ? `Only ${formatCountOf(summary.rank, 'component')} of the ${summary.components} ${summary.rank === 1 ? 'carries' : 'carry'} any variance: the cells hold no more, and the others are 0.` : null,
  summary.elbow < summary.components ? `The elbow, component ${summary.elbow}, is not how many to use: smaller cell types often need the later ones, so neighbors read all ${summary.components} by default.` : null,
  summary.left_out > 0 ? `${formatCountOf(summary.left_out, 'cell')} with no total ${summary.left_out === 1 ? 'is' : 'are'} left out: ${summary.left_out === 1 ? 'its components are' : 'their components are'} missing.` : null,
].filter(sentence => sentence !== null);

/**
 * The plot of the variance by component. The elbow is the summary's; the
 * record's variances draw the same plot of a file's own record, without it.
 * The results computed from the components mark the columns they read.
 */
export const VARIANCE_DIAGNOSTIC = Object.freeze({ id: 'variance', title: 'Variance by component', plot: 'barplot', reads: { elements: ['record'], summary: ['elbow'], dependants: true } });

/**
 * The genes a run's lines read (`selectionCode`), of the options every such method offers.
 *
 * @param {{use_mask: boolean, mask_var?: string|null}} params
 * @param {Record<string, import('./lines.js').InputRead>} read
 * @param {string} data - The object the lines run on
 */
export const genesCode = (params, read, data) => selectionCode(params.use_mask ? params.mask_var ?? 'highly_variable' : null, read.mask, data);

/**
 * The lines that log-normalise the matrix a line reads, in place, before
 * its components (a recipe names the values it resolved, never Automatic).
 *
 * @param {{values?: string, target_sum?: number, totals?: {source: string, key?: string}}} params
 * @param {string} data - The variable the lines read
 * @param {string[]} [layer] - The layer argument, where the matrix is a layer
 */
export const log1pCode = (params, data, layer = []) => (params.values === 'log1p' ? loggedValuesCode(params, data, layer) : []);

/** The papers of the iteration the components are found by. */
export const COMPONENT_CITE = Object.freeze([
  { text: 'Halko, N., Martinsson, P. G. & Tropp, J. A. Finding structure with randomness: probabilistic algorithms for constructing approximate matrix decompositions. SIAM Rev. 53, 217-288 (2011).', doi: '10.1137/090771806' },
  { text: 'Musco, C. & Musco, C. Randomized block Krylov methods for stronger and faster approximate singular value decomposition. Preprint at arXiv (2015).', doi: '10.48550/arXiv.1504.05477' },
].map(entry => Object.freeze(entry)));
