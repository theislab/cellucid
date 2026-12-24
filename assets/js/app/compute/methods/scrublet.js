/**
 * @fileoverview The method `scrublet` ("Doublets"): how likely each cell is
 * two cells read as one, sample by sample, as scanpy's `pp.scrublet` with
 * `batch_key` (Wolock, Lopez & Klein 2019). Never across pooled samples: a
 * run names the sample field, or says the cells are one sample. Its words;
 * its numbers are `../kernels/scrublet.js`.
 *
 * @module app/compute/methods/scrublet
 */

import { PLAIN_QUOTE } from '../../actions/targets/names.js';
import { countNoun, formatCount, formatCountOf, formatPercent, formatSignificant } from '../../../utils/format-units.js';
import { cellsWords, defineMethod, matrixWords, pythonLiteral } from './define-method.js';
import { matrixCode } from './lines.js';
import { ESTIMATED_RECORDED, MATRIX_OPTION, SEED_OPTION, TOTALS_REFUSALS } from './shared.js';

/** scanpy's defaults. */
const USUAL_RATE = 0.05;
const USUAL_RATIO = 2;
const USUAL_COMPONENTS = 30;

/** "1 sample is" / "3 samples are", as a sentence says it. */
const samplesAre = count => `${formatCountOf(count, 'sample')} ${count === 1 ? 'is' : 'are'}`;

export const SCRUBLET = defineMethod({
  id: 'scrublet',
  version: 2,
  family: 'prepare',
  scanpy: 'pp.scrublet',
  title: 'doublets',
  does: 'how likely each cell is two cells read as one (a doublet), by Scrublet, each sample on its own',
  writes: 'obs doublet_score, predicted_doublet; uns scrublet',
  tip: 'Scores each cell by how much it looks like two cells read as one: within each sample, doublets are simulated from pairs of its cells, and a cell whose nearest cells are mostly simulated doublets scores high. Each sample is scored on its own, as Scrublet asks, so name the sample field (or say the cells are one sample). Filter out the cells predicted, or color by the score to see where doublets gather.',
  options: [
    {
      key: 'batch_key', kind: 'labeling', required: true, explicitNone: { label: 'One sample', means: 'the cells are one sample' },
      label: 'Sample field', default: null, scanpy: 'batch_key', defaultText: 'Not chosen: a sample field is needed',
      means: 'The sample field (a categorical obs key), or false when the cells are one sample; required.',
      help: 'The field that says which sample each cell was captured in. Doublets form within a capture, so each sample is scored on its own, never pooled: choose the sample field, or One sample when every cell is of one capture.',
    },
    {
      key: 'expected_doublet_rate', kind: 'number', above: 0, max: 1, label: 'Expected doublet rate', default: USUAL_RATE, scanpy: 'expected_doublet_rate',
      help: 'The share of the cells expected to be doublets, which the scores are scaled by: about 0.008 for each 1,000 cells captured in a 10x channel. scanpy\'s default is 0.05.',
    },
    {
      key: 'threshold', kind: 'number', nullable: true, label: 'Threshold', default: null, scanpy: 'threshold',
      defaultText: 'Found in each sample',
      means: 'The score a cell is called a doublet above, for every sample (null: each sample\'s own, between the two modes of its simulated doublets\' scores).',
      help: 'The score above which a cell is called a doublet. Left blank, each sample finds its own between the two modes of its simulated doublets\' scores (scikit-image\'s threshold_minimum); a sample where none is found calls no cell.',
    },
    {
      key: 'sim_doublet_ratio', kind: 'number', above: 0, label: 'Simulated doublets a cell', default: USUAL_RATIO, advanced: true, scanpy: 'sim_doublet_ratio',
      help: 'How many doublets each sample simulates for each of its cells: 2 simulates twice as many doublets as the sample has cells.',
    },
    {
      key: 'n_neighbors', kind: 'number', integer: true, min: 1, nullable: true, label: 'Neighbors', default: null, advanced: true, scanpy: 'n_neighbors',
      defaultText: 'From each sample\'s size',
      means: 'The neighbors a cell is judged by, before the simulated doublets are added (null: half the square root of its sample\'s cells).',
      help: 'How many nearest cells each cell is judged by, before the simulated doublets are counted in (the list grows with them, as Scrublet\'s does). Left blank, half the square root of the sample\'s cells.',
    },
    {
      key: 'n_prin_comps', kind: 'number', integer: true, min: 1, label: 'Components', default: USUAL_COMPONENTS, advanced: true, scanpy: 'n_prin_comps',
      help: 'The principal components of each sample\'s selected genes the cells and the simulated doublets are compared in; a sample of few cells or genes takes fewer.',
    },
    {
      key: 'mean_center', kind: 'boolean', label: 'Center each gene', default: true, advanced: true, scanpy: 'mean_center',
      help: 'Whether each gene\'s mean is taken out before the components. Off, the components are of the values as they are (scanpy\'s truncated SVD).',
    },
    {
      key: 'normalize_variance', kind: 'boolean', label: 'Scale each gene', default: true, advanced: true, scanpy: 'normalize_variance',
      help: 'Whether each gene is divided by its standard deviation before the components, so every selected gene weighs the same.',
    },
    MATRIX_OPTION,
    SEED_OPTION,
  ],
  inputs: [
    { role: 'matrix', kind: 'expression', option: 'matrix' },
    { role: 'samples', kind: 'labeling', option: 'batch_key' },
  ],
  outputs: [
    { role: 'score', structure: 'obs.numbers', final: true },
    { role: 'predicted', structure: 'obs.flags', final: true, marksOut: 'predicted' },
    { role: 'record', structure: 'uns.record', final: true },
  ],
  name: { form: 'set', keys: { score: 'doublet_score', predicted: 'predicted_doublet', record: 'scrublet' } },
  mostWhy: 'how many genes each sample selects',
  refusals: {
    ...TOTALS_REFUSALS,
    'needs-samples': () => 'Doublets are scored sample by sample: choose the sample field, or One sample when the cells are of one capture.',
    'needs-counts': () => 'Doublets are simulated from counts, and this matrix holds values that are not counts: choose a matrix of counts.',
    rate: ({ rate }) => `The expected doublet rate is a share of the cells below 1, not ${rate}.`,
    'no-samples': ({ samples, leftOut }) => `No sample can be scored: of the ${formatCountOf(samples, 'sample')}, ${leftOut === 0 ? 'none holds a cell with values in 3 genes' : `${samplesAre(leftOut)} left out, each with fewer than 2 cells with values in 3 genes, too few cells for the doublets asked, or fewer than 2 genes selected`}.`,
    'few-genes': ({ genes }) => `The matrix holds ${formatCountOf(genes, 'gene')}: a sample's components take at least 2.`,
  },
  recorded: {
    min_genes: 'Least genes of a cell scored',
    min_cells: 'Least cells of a gene selected',
    min_mean: 'Least mean of a gene selected',
    max_mean: 'Most mean of a gene selected',
    min_disp: 'Least dispersion of a gene selected',
    n_bins: 'Bins of the mean',
    profile_total: 'Profiles normalized to',
    ...ESTIMATED_RECORDED,
  },
  summary: [
    { key: 'cells', label: 'Cells', type: 'integer' },
    { key: 'scored', label: 'Cells scored', type: 'integer' },
    { key: 'unscored', label: 'Cells with no score', type: 'integer' },
    { key: 'samples', label: 'Samples scored', type: 'integer' },
    { key: 'samples_left_out', label: 'Samples left out', type: 'integer' },
    { key: 'no_threshold', label: 'Samples with no threshold', type: 'integer' },
    { key: 'simulated', label: 'Doublets simulated', type: 'integer' },
    { key: 'predicted', label: 'Cells predicted doublets', type: 'integer' },
    { key: 'predicted_share', label: 'Share of the cells scored predicted', type: 'number' },
    { key: 'renamed_samples', label: 'Samples keyed otherwise than their category', type: 'integer' },
  ],
  notes: summary => [
    summary.samples_left_out > 0
      ? `${samplesAre(summary.samples_left_out)} left out, with fewer than 2 cells with values in 3 genes, too few cells for the doublets asked, or fewer than 2 genes selected: their cells have no score (the score distribution's table names them).`
      : null,
    summary.no_threshold > 0
      ? `${formatCountOf(summary.no_threshold, 'sample')} found no threshold between the two modes of its simulated doublets' scores: its cells have no call. Set a threshold to call them.`
      : null,
    summary.unscored > 0 ? `${formatCountOf(summary.unscored, 'cell')} ${summary.unscored === 1 ? 'has' : 'have'} no score: in no sample, with values in fewer than 3 genes, or of a sample left out.` : null,
    summary.renamed_samples > 0
      ? `${formatCount(summary.renamed_samples)} ${countNoun(summary.renamed_samples, 'sample is', 'samples are')} in uns scrublet otherwise than ${summary.renamed_samples === 1 ? 'its category is' : 'their categories are'} called, as a store can name a key: / \\ : * ? " < > | become _ (NK/T is NK_T). scanpy's plot of the scores looks for the category and does not find it: rename the category, and the record follows.`
      : null,
  ].filter(sentence => sentence !== null),
  diagnostics: [
    { id: 'score-distribution', title: 'Doublet scores by sample', plot: 'histogram', reads: { elements: ['score', 'predicted', 'record'], inputs: ['samples'] } },
  ],
  describe: () => 'Scored doublets',
  sentence: (params, outcome, quote = PLAIN_QUOTE) => {
    const by = params.batch_key === false || params.batch_key === null || params.batch_key === undefined ? ' as one sample' : ` by ${quote.bare(params.batch_key)}`;
    const made = typeof outcome?.predicted === 'number' && typeof outcome?.scored === 'number'
      ? `: ${formatCountOf(outcome.predicted, 'cell')} of ${formatCountOf(outcome.scored, 'cell')} predicted` : '';
    const threshold = typeof params.threshold === 'number' ? `, threshold ${formatSignificant(params.threshold)}` : '';
    const rate = ` (expected rate ${formatPercent(100 * (params.expected_doublet_rate ?? USUAL_RATE), { figures: 3 })}${threshold})`;
    return `Scored doublets${by}${rate}${matrixWords(params.matrix, quote)}${cellsWords(params.cells, quote)}${made}`;
  },
  // scanpy's call with the options the recipe holds (its neighbors as scanpy finds them by default: `differsFromReference`).
  code: (params, read = {}) => {
    const { before, data, layer } = matrixCode(params, read);
    const batch = params.batch_key === false ? null : read.samples?.key ?? params.batch_key ?? null;
    const args = [
      data, `batch_key=${pythonLiteral(batch)}`, `sim_doublet_ratio=${pythonLiteral(params.sim_doublet_ratio ?? USUAL_RATIO)}`,
      `expected_doublet_rate=${pythonLiteral(params.expected_doublet_rate ?? USUAL_RATE)}`, `n_neighbors=${pythonLiteral(params.n_neighbors ?? null)}`,
      `threshold=${pythonLiteral(params.threshold ?? null)}`, `n_prin_comps=${params.n_prin_comps ?? USUAL_COMPONENTS}`,
      `mean_center=${pythonLiteral(params.mean_center ?? true)}`, `normalize_variance=${pythonLiteral(params.normalize_variance ?? true)}`,
      `random_state=${params.random_state ?? 0}`, ...layer,
    ];
    return [...before, `sc.pp.scrublet(${args.join(', ')})`].join('\n');
  },
  cite: [
    { text: 'Wolock, S. L., Lopez, R. & Klein, A. M. Scrublet: computational identification of cell doublets in single-cell transcriptomic data. Cell Syst. 8, 281-291 (2019).', doi: '10.1016/j.cels.2018.11.005' },
  ],
  differsFromReference: [
    'The doublets are simulated in each sample\'s principal components, each the mean of its two parents\' components weighted by their totals: the same point as scanpy\'s simulation in the counts followed by the same normalization and projection, every step of which is affine. So log_transform and synthetic_doublet_umi_subsampling, which are not, are not offered.',
    'The pairs of parents are drawn by Cellucid\'s own seeded stream, not numpy\'s: as many pairs, none twice, other pairs, so the scores are within scanpy\'s spread across seeds.',
    'Every sample\'s nearest neighbors are found exactly, each point\'s list the point itself and its nearest others; scanpy takes approximate neighbors from 8,192 points of a sample on, and on its exact path below that its lists hold the nearest others alone whenever one point of the search is listed first by itself (a doublet of a cell with itself lies on that cell), which lowers its scores and its thresholds.',
    'Each sample\'s components are found by randomized block Krylov iteration, where scanpy takes ARPACK: the same subspace to PCA\'s bars, the signs as scikit-learn sets them.',
    'A cell\'s total for its sample\'s median, and its genes for the filter of 3 genes, are over every gene, where scanpy first leaves out the genes in fewer than 3 of the sample\'s cells.',
    'A cell with values in fewer than 3 genes, or of no sample, has no score and no call, where scanpy\'s run by sample fails; a sample of fewer than 2 such cells, of too few cells for the doublets asked, or whose selection keeps fewer than 2 genes is left out and named, where scanpy fails.',
    'A sample with no threshold has no call for its cells (predicted_doublet missing), where scanpy writes False.',
    'uns scrublet holds no doublet_parents, and obs n_genes, which scanpy\'s run by sample overwrites, is not written.',
    'stdev_doublet_rate and knn_dist_metric are not offered: the first sets only the scores\' errors, which scanpy writes nowhere, and the distance is Euclidean, scanpy\'s default.',
    'The result is the same in every browser and on any number of cores.',
  ],
});
