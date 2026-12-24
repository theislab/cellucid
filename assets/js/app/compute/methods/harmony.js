/**
 * @fileoverview The method `harmony`: a latent space corrected for batches,
 * as the Python package harmonypy computes it. Its words; its numbers are
 * `../kernels/harmony.js`.
 *
 * @module app/compute/methods/harmony
 */

import { PLAIN_QUOTE } from '../../actions/targets/names.js';
import { countNoun, formatCountOf, formatNames, formatSignificant } from '../../../utils/format-units.js';
import { cellsWords, defineMethod, pythonLiteral } from './define-method.js';
import { cellsCode } from './lines.js';
import { BATCH_REFUSALS, BATCH_REFUSAL_LINES, SEED_OPTION } from './shared.js';

/** The keys written when no name is given: scanpy's for the corrected space, and the record's. */
const USUAL_NAME = 'X_pca_harmony';
const USUAL_RECORD = 'harmony';

/** The latent space of a line said without a recipe: scanpy's usual one. */
const USUAL_REP = 'X_pca';

/** The labels of the options a refusal or a note says to change. */
const BATCH_LABEL = 'Batch fields';
const CLUSTERS_LABEL = 'Clusters';
const ITERATIONS_LABEL = 'Iterations, at most';

export const HARMONY = defineMethod({
  id: 'harmony',
  family: 'integration',
  // scanpy's external.pp.harmony_integrate fails with harmonypy 2, whose result is already cells by components.
  scanpy: null,
  reference: () => ({ package: 'harmonypy', function: 'run_harmony' }),
  title: 'Harmony',
  does: 'a latent space corrected for batches: cells of the same kind moved onto each other across them',
  writes: 'obsm X_pca_harmony, uns harmony (or both under the name given)',
  version: 2,
  tip: 'Moves cells of the same kind from different batches onto each other, in the space of the components, which the next neighbors, UMAP and clusters read. Whatever differs between the batches is reduced, a condition too where each batch holds one: judge it with Batch mixing. Expression values stay as they are: colors, tests and plots read them uncorrected.',
  options: [
    {
      key: 'batch_key', kind: 'labelings', required: true, label: BATCH_LABEL, default: null, scanpy: 'vars_use',
      defaultText: 'Not chosen: a batch field is needed',
      means: 'The categorical obs keys of the batches (one or more); required.',
      help: 'The fields that say which batch each cell is of: the donor, the sample, the chemistry. With several, the differences of each are taken out, and a batch is the cells alike in all of them. Leave out a field whose differences you want to keep.',
    },
    {
      key: 'theta', kind: 'number', min: 0, label: 'Mixing strength', default: 2, scanpy: 'theta',
      means: 'harmonypy\'s theta, for every batch field.',
      help: 'How strongly each cluster is pulled to hold every batch in its share of the cells. 0 does not pull at all; more mixes the batches more, and blurs kinds of cells that only some batches hold.',
    },
    {
      key: 'use_rep', kind: 'latent', label: 'Latent space', default: null, advanced: true, scanpy: null,
      defaultText: 'The mapped latent space, uncorrected, else the best ranked',
      means: 'The obsm latent space (null: the mapped one no integration made, else the best ranked such one).',
      help: 'The obsm array that is corrected, every column of it. Left to Automatic, one no integration made: the one the data mapping names, else the best one by name, else PCA computed first.',
    },
    {
      key: 'nclust', kind: 'number', integer: true, min: 1, nullable: true, label: CLUSTERS_LABEL, default: null, advanced: true, scanpy: 'nclust',
      defaultText: 'By the cells, at most 100',
      means: 'The clusters cells are corrected in (null: one for every 30 cells of the run, at most 100).',
      help: 'How many clusters the cells are shared out among, each corrected on its own. More follows finer kinds of cells. Left blank, one for every 30 cells of the run, at most 100.',
    },
    {
      key: 'sigma', kind: 'number', above: 0, label: 'Cluster softness', default: 0.1, advanced: true, scanpy: 'sigma',
      means: 'harmonypy\'s sigma.',
      help: 'How far a cell is shared among clusters. Less gives a cell to its nearest cluster alone; more spreads it over several.',
    },
    {
      key: 'lamb', kind: 'number', above: 0, nullable: true, label: 'Correction penalty', default: null, advanced: true, scanpy: 'lamb',
      defaultText: 'By each batch\'s cells',
      means: 'harmonypy\'s lamb (null: estimated in each cluster, 0.2 of the cells expected of the batch).',
      help: 'How much the correction of a batch is held back. More corrects less, small batches first. Left blank, it is set for each batch in each cluster, to 0.2 of the cells expected of it there.',
    },
    {
      key: 'max_iter_harmony', kind: 'number', integer: true, min: 1, label: ITERATIONS_LABEL, default: 10, advanced: true, scanpy: 'max_iter_harmony',
      help: 'The most times the cells are clustered and corrected. Most runs settle before that; one that does not says so with its result.',
    },
    {
      key: 'epsilon_harmony', kind: 'number', min: 0, label: 'Settled below this improvement', default: 0.01, advanced: true, scanpy: 'epsilon_harmony',
      means: 'As a share of the objective.',
      help: 'The run ends once an iteration improves the fit by less than this share: 0.01 is 1%. The fit counts how near cells are to their clusters and how evenly the clusters hold the batches. Less goes on for longer.',
    },
    SEED_OPTION,
  ],
  inputs: [
    { role: 'rep', kind: 'latent', option: 'use_rep', uncorrected: true, makes: { method: 'pca', output: 'latent', pass: ['cells'] } },
    { role: 'batch', kind: 'labelings', option: 'batch_key', batches: true },
  ],
  outputs: [
    { role: 'latent', structure: 'obsm.latent', final: false, mapped: 'replace' },
    { role: 'record', structure: 'uns.record', final: false },
  ],
  name: {
    form: 'named',
    base: () => USUAL_NAME,
    keys: (base, given) => ({ latent: base, record: !given && base === USUAL_NAME ? USUAL_RECORD : base }),
  },
  mostWhy: 'how many iterations the batches need',
  refusals: {
    'cells-without-batch': BATCH_REFUSALS['cells-without-batch'],
    'one-batch': BATCH_REFUSALS['one-batch'],
    'one-batch-left': ({ cells }) => `Once the cells with a latent value that is not finite are left out, ${countNoun(cells, 'the 1 cell that remains is', `the ${formatCountOf(cells, 'cell')} that remain are`)} of one batch: there is nothing to correct. Choose another latent space, or cells of two batches or more.`,
    'latent-not-finite': ({ cells }) => `None of the ${formatCountOf(cells, 'cell')} has a latent row of finite values, so there is nothing to correct: choose another latent space.`,
    'clusters-past-cells': ({ clusters, cells }) => `${formatCountOf(clusters, 'cluster')} for ${formatCountOf(cells, 'cell')} with a latent row of finite values are more than there are cells: ask for fewer (${CLUSTERS_LABEL}), or choose more cells.`,
  },
  refusalLines: {
    'cells-without-batch': BATCH_REFUSAL_LINES['cells-without-batch'],
    'one-batch': BATCH_REFUSAL_LINES['one-batch'],
    'one-batch-left': () => 'One batch has finite values',
    'latent-not-finite': () => 'No finite latent row',
    'clusters-past-cells': () => 'More clusters than cells',
  },
  recorded: {
    dimensions: 'Columns corrected',
    alpha: 'Penalty, share of the cells expected',
    tau: 'Protection of small batches',
    block_size: 'Share of the cells moved at once',
    max_iter_kmeans: 'Rounds an iteration',
    batch_prop_cutoff: 'Least share of a batch in a cluster',
  },
  summary: [
    { key: 'cells', label: 'Cells', type: 'integer' },
    { key: 'columns', label: 'Columns', type: 'integer' },
    { key: 'batches', label: 'Batches corrected', type: 'integer' },
    { key: 'clusters', label: 'Clusters', type: 'integer' },
    { key: 'iterations', label: 'Iterations', type: 'integer' },
    { key: 'settled', label: 'Settled', type: 'boolean' },
    { key: 'moved', label: 'Moved, share of spread', type: 'number' },
    { key: 'fields_of_one', label: 'Batch fields of one batch', type: 'integer' },
    { key: 'batches_of_one', label: 'Batches of a single cell', type: 'integer' },
    { key: 'non_finite', label: 'Cells left out', type: 'integer' },
    { key: 'improvement_by_iteration', label: 'Improvement of the fit, %', type: 'numbers', length: (params, numbers) => numbers.iterations },
  ],
  notes: summary => [
    summary.settled ? null : `Stopped after ${formatCountOf(summary.iterations, 'iteration')}, the most asked for, before it settled: more (${ITERATIONS_LABEL}) may move the batches further.`,
    summary.fields_of_one > 0 ? `${formatCountOf(summary.fields_of_one, 'batch field')} ${countNoun(summary.fields_of_one, 'holds', 'hold')} a single batch among these cells, so nothing was corrected for ${countNoun(summary.fields_of_one, 'it', 'them')}.` : null,
    summary.batches_of_one > 0 ? `${formatCountOf(summary.batches_of_one, 'batch', 'batches')} ${countNoun(summary.batches_of_one, 'holds', 'hold')} a single cell, which says little about how its batch differs: where ${countNoun(summary.batches_of_one, 'that cell', 'such a cell')} lies now should not be relied on.` : null,
    summary.non_finite > 0 ? `${formatCountOf(summary.non_finite, 'cell')} with a latent value that is not finite ${countNoun(summary.non_finite, 'has', 'have')} no corrected values.` : null,
  ].filter(sentence => sentence !== null),
  diagnostics: [
    { id: 'by-iteration', title: 'Improvement by iteration', plot: 'barplot', reads: { summary: ['improvement_by_iteration'] } },
    { id: 'moved-by-batch', title: 'How far each batch moved', plot: 'barplot', reads: { elements: ['record'] } },
  ],
  describe: (params, outcome) => (typeof outcome?.batches === 'number' ? `Harmony: ${formatCountOf(outcome.batches, 'batch', 'batches')}` : 'Harmony'),
  sentence: (params, outcome, quote = PLAIN_QUOTE) => {
    const fields = Array.isArray(params.batch_key) ? ` of ${formatNames(params.batch_key.map(field => quote.bare(field)))}` : '';
    const rep = params.use_rep === null || params.use_rep === undefined ? '' : ` in ${quote.bare(params.use_rep)}`;
    const made = typeof outcome?.cells === 'number'
      ? `: ${formatCountOf(outcome.cells, 'cell')}, ${formatCountOf(outcome.batches, 'batch', 'batches')}, ${outcome.settled ? 'settled' : 'stopped'} after ${formatCountOf(outcome.iterations, 'iteration')}`
      : '';
    const name = typeof outcome?.name === 'string' ? ` as ${quote.bare(outcome.name)}` : '';
    return `Corrected the batches${fields} with Harmony (theta ${formatSignificant(params.theta)})${rep}${cellsWords(params.cells, quote)}${name}${made}`;
  },
  code: (params, read = {}) => {
    const { before, data } = cellsCode(params.cells);
    const rep = read.rep?.key ?? params.use_rep ?? USUAL_REP;
    const args = [
      `${data}.obsm[${pythonLiteral(rep)}]`, `${data}.obs`, JSON.stringify(params.batch_key ?? []), `theta=${params.theta}`,
      ...(params.lamb === null ? [] : [`lamb=${params.lamb}`]), `sigma=${params.sigma}`, ...(params.nclust === null ? [] : [`nclust=${params.nclust}`]),
      `max_iter_harmony=${params.max_iter_harmony}`, `epsilon_harmony=${params.epsilon_harmony}`, `random_state=${params.random_state}`,
    ];
    return [...before, 'import harmonypy', `corrected = harmonypy.run_harmony(${args.join(', ')})`, `${data}.obsm[${pythonLiteral(params.key_added ?? USUAL_NAME)}] = corrected.Z_corr`].join('\n');
  },
  cite: [
    { text: 'Korsunsky, I. et al. Fast, sensitive and accurate integration of single-cell data with Harmony. Nat. Methods 16, 1289-1296 (2019).', doi: '10.1038/s41592-019-0619-0' },
    { text: 'Patikas, N. et al. Integration of large, complex single-cell datasets with Harmony2. Preprint at bioRxiv (2026).', doi: '10.64898/2026.03.16.711825' },
  ],
  differsFromReference: [
    'The steps are harmonypy 2\'s; its random numbers are Cellucid\'s own. The two results differ as two seeds of harmonypy do: as many iterations, as many of each cell\'s nearest cells kept, the batches as well mixed. From the same shares of the cells among the clusters, the correction is harmonypy\'s to the sixth digit.',
    'The blocks of a round are drawn within runs of cells next to each other in the file, a twentieth of each run to a block, where harmonypy shuffles all cells at once.',
    'Fewer than 15 cells are corrected in one cluster, where harmonypy refuses them; there are never more clusters than cells.',
    'A cell whose latent row holds a value that is not finite is left out and counted, where harmonypy refuses the space.',
    'One mixing strength, softness and penalty holds for every batch field; harmonypy also takes one a field or a batch, and a protection of small batches (tau), which is off in both unless asked for there.',
    'The result is the same in every browser and on any number of cores.',
  ],
});
