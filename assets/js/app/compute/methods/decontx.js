/**
 * @fileoverview The method `decontx` ("Ambient RNA"): how much of each cell
 * is RNA from the soup around the cells and not the cell's own, sample by
 * sample, as decontX of the R package decontX (Yang et al. 2020). Never
 * across pooled samples: a run names the sample field, or says the cells are
 * one sample. The soup is told from the raw droplets where they are there, by
 * default those of the raw file or the Cell Ranger folder opened, else from the clusters
 * alone. The counts without it are a layer, chosen like any other matrix.
 * Its words; its numbers are `../kernels/decontx.js`.
 *
 * @module app/compute/methods/decontx
 */

import { PLAIN_QUOTE, quoteName } from '../../actions/targets/names.js';
import { countNoun, formatCount, formatCountOf, formatPercent } from '../../../utils/format-units.js';
import { upperFirst } from '../../../utils/text-case.js';
import { isObjectRecord } from '../../../utils/exact-record.js';
import { TOTALS_ENDING } from '../../../data/anndata/corrected-layers.js';
import { HIGH_SHARE } from '../../../numerics/facts/decontx.js';
import { cellsWords, defineMethod, matrixWords } from './define-method.js';
import { matrixCode, rString } from './lines.js';
import { ESTIMATED_RECORDED, MATRIX_OPTION } from './shared.js';

/** decontX's defaults. */
const USUAL_ROUNDS = 500;
const USUAL_CONVERGENCE = 0.001;

/** The contamination above which a cell is counted, as a sentence says it. */
const HIGH_WORDS = `over ${formatPercent(100 * HIGH_SHARE)}`;

/** A share as a percent of one decimal place. */
const percent = share => formatPercent(100 * share, 1);

/** "1 sample is" / "3 samples are", as a sentence says it. */
const samplesAre = count => `${formatCountOf(count, 'sample')} ${count === 1 ? 'is' : 'are'}`;

/** Whether a run reads raw droplets: as its recipe says, or before one as it was asked. */
const readsDroplets = ({ soup_from, droplets }) => (soup_from === undefined ? isObjectRecord(droplets) : soup_from === 'droplets');

/** Whether a run writes the counts without their ambient RNA, and each cell's total of them; and when, in a clause. */
const correctsCounts = params => params.corrected_counts !== false;
const CORRECTED_WHEN = 'the counts read are of X or a layer';

/** What a run found, in a clause, or null before one. */
function foundWords(outcome) {
  if (typeof outcome?.judged !== 'number' || typeof outcome.high !== 'number') return null;
  const high = `${formatCountOf(outcome.high, 'cell')} ${HIGH_WORDS}`;
  return typeof outcome.median === 'number' ? `median ${percent(outcome.median)} of a cell's molecules, ${high}` : high;
}

export const DECONTX = defineMethod({
  id: 'decontx',
  family: 'quality',
  scanpy: null,
  reference: () => ({ package: 'decontX', function: 'decontX' }),
  title: 'ambient RNA',
  does: 'how much of each cell is ambient RNA (soup) and not the cell\'s own, by DecontX, each sample on its own, which genes the soup is made of, and the counts without it',
  writes: 'obs decontX_contamination, decontX_clusters, decontXcounts_total; varm decontX_ratio, decontX_ambient; layers decontXcounts; uns decontX',
  tip: 'Estimates how much of each cell is RNA that leaked from other cells into the soup around it. DecontX takes a cell\'s counts as a mixture of its own cluster\'s profile and the ambient profile of its sample, so a marker of one cell type found a little in every cell is told from one a cell makes. With the raw droplets of the run it reads the ambient profile itself. Run it once the cells have clusters, on counts. Color by the result to see which cells are mostly soup, and look at the genes the soup is made of before trusting a marker that shows everywhere. The counts without the soup are the layer decontXcounts, offered wherever a matrix is chosen and read only when chosen. Removing soup can remove low expression that is real: compare a marker before and after.',
  options: [
    {
      key: 'batch_key', kind: 'labeling', required: true, explicitNone: { label: 'One sample', means: 'the cells are one sample' },
      label: 'Sample field', default: null, scanpy: null, defaultText: 'Not chosen: a sample field is needed',
      means: 'The sample field (a categorical obs key), or false when the cells are one sample; required.',
      help: 'The field that says which sample each cell was captured in. Each capture has a soup of its own, so each sample is judged on its own, never pooled: choose the sample field, or One sample when every cell is of one capture.',
    },
    {
      key: 'groupby', kind: 'labeling', automatic: 'cluster', label: 'Clusters', default: null, scanpy: null,
      defaultText: 'A clustering, else the first categorical field',
      means: 'The categorical obs key whose categories are the cell populations (null: a clustering by its name, else the first categorical field).',
      help: 'The clusters or cell types whose profiles a cell\'s own RNA is told by. The ambient RNA of a cluster is told by what the sample\'s other clusters express, so two clusters of one cell type look like each other\'s soup: a coarse clustering is safer than a fine one.',
    },
    {
      key: 'droplets', kind: 'library', accepts: 'droplets', automatic: 'beside', explicitNone: { label: 'None', means: 'no raw droplets: the ambient RNA is told from the clusters alone' },
      label: 'Raw droplets', default: null, scanpy: null, defaultText: 'The raw matrix opened, or in the folder opened, else none',
      means: 'Raw droplets opened in the form (raw_feature_bc_matrix, .h5 or folder), by full name; false for none; null for the one opened, alone or in its folder, else none.',
      help: 'The matrix of every droplet of the run, raw_feature_bc_matrix (one .h5 file, or a folder of three), beside the one of the cells. The droplets with no cell in them (1 to 100 molecules) hold the soup itself, so with them the estimate is surer, and a sample of one cluster can be judged. One matrix for each capture: each sample finds its own by the barcodes of its cells. From an opened folder that holds it, or raw droplets of which you opened some, it is read by itself.',
    },
    {
      key: 'max_iter', kind: 'number', integer: true, min: 1, label: 'Most rounds', default: USUAL_ROUNDS, advanced: true, scanpy: null,
      help: 'The most rounds of the estimate for a sample. A sample stops before, once no cell changes by more than Stop at.',
    },
    {
      key: 'convergence', kind: 'number', above: 0, max: 1, label: 'Stop at', default: USUAL_CONVERGENCE, advanced: true, scanpy: null,
      help: 'A sample is done once no cell\'s share of its own RNA changes by this much in a round. DecontX\'s default is 0.001.',
    },
    MATRIX_OPTION,
  ],
  inputs: [
    { role: 'matrix', kind: 'expression', option: 'matrix' },
    { role: 'samples', kind: 'labeling', option: 'batch_key' },
    { role: 'groups', kind: 'labeling', option: 'groupby', none: null },
    { role: 'droplets', kind: 'library', option: 'droplets' },
  ],
  outputs: [
    { role: 'contamination', structure: 'obs.numbers', final: true },
    { role: 'clusters', structure: 'obs.labels', final: false, groups: 'names' },
    { role: 'ratio', structure: 'varm.table', final: false },
    { role: 'ambient', structure: 'varm.table', final: true },
    { role: 'corrected', structure: 'layers.corrected', final: true, when: correctsCounts, writtenWhen: CORRECTED_WHEN },
    { role: 'corrected_total', structure: 'obs.numbers', final: false, when: correctsCounts, writtenWhen: CORRECTED_WHEN, cellTotals: 'corrected' },
    { role: 'record', structure: 'uns.record', final: true },
  ],
  name: { form: 'set', keys: { contamination: 'decontX_contamination', clusters: 'decontX_clusters', ratio: 'decontX_ratio', ambient: 'decontX_ambient', corrected: 'decontXcounts', corrected_total: { follows: 'corrected', ending: TOTALS_ENDING }, record: 'decontX' } },
  mostWhy: 'how many rounds each sample needs',
  refusals: {
    'needs-samples': () => 'Ambient RNA is told sample by sample: choose the sample field, or One sample when the cells are of one capture.',
    'needs-clusters': () => 'Ambient RNA is told from the cells\' clusters, and the dataset has none: run Leiden first, or name a field of cell types.',
    'needs-counts': () => 'Ambient RNA is told from counts, and this matrix holds values that are not counts: choose a matrix of counts.',
    'corrected-already': () => 'The counts of this matrix are without their ambient RNA already: choose the counts as they were measured.',
    'one-cluster': ({ groups, samples, sample }) => (samples > 1
      ? `Each sample is of one cluster of ${quoteName(groups)}: nothing to tell soup from cells by. Choose a field with two clusters or more in a sample, or run Leiden first.`
      : `One cluster of ${quoteName(groups)}${sample === null ? '' : ` in sample ${quoteName(sample)}`}: nothing to tell soup from cells by. Choose a field with two clusters or more, or run Leiden first.`),
    'droplets-other': ({ samples, captures, nearest }) => `The raw droplets are not of these cells: ${captures > 1 ? `the nearest of the ${formatCount(captures)} captures has` : 'they have'} the barcodes of ${percent(nearest)} of ${samples > 1 ? 'a sample\'s cells' : 'the cells'}. Open the raw_feature_bc_matrix of the same run, or choose None in Raw droplets.`,
    'droplets-several': ({ sample, captures }) => `The cells${sample === null ? '' : ` of sample ${quoteName(sample)}`} are of several of the ${formatCount(captures)} captures opened, and each has a soup of its own: choose the sample field that tells the captures apart, or None in Raw droplets.`,
    'droplets-unnamed': ({ samples }) => `No barcodes in the names of the cells or of the droplets say which droplets are of ${samples > 1 ? 'which sample' : 'these cells'}: choose None in Raw droplets, or name the cells by their barcodes.`,
  },
  refusalLines: {
    'corrected-already': () => 'Corrected already', 'one-cluster': () => 'One cluster only', 'needs-clusters': () => 'Needs clusters',
    'droplets-other': () => 'Droplets of other cells', 'droplets-several': () => 'Needs a sample field', 'droplets-unnamed': () => 'No barcodes to match',
  },
  recorded: { soup_from: 'Ambient RNA told from', corrected_counts: 'Counts without ambient RNA', ...ESTIMATED_RECORDED },
  summary: [
    { key: 'cells', label: 'Cells', type: 'integer' },
    { key: 'judged', label: 'Cells judged', type: 'integer' },
    { key: 'unjudged', label: 'Cells with no estimate', type: 'integer' },
    { key: 'samples', label: 'Samples judged', type: 'integer' },
    { key: 'samples_left_out', label: 'Samples left out', type: 'integer' },
    { key: 'samples_from_droplets', label: 'Samples by droplets', type: 'integer', when: readsDroplets },
    { key: 'empty_droplets', label: 'Empty droplets read', type: 'integer', when: readsDroplets },
    { key: 'samples_unchecked', label: 'Samples not checked', type: 'integer', when: readsDroplets },
    { key: 'median', label: 'Median contamination', type: 'share', cellValue: true },
    { key: 'high', label: `Cells ${HIGH_WORDS} ambient`, type: 'integer' },
    { key: 'high_share', label: `Share ${HIGH_WORDS} ambient`, type: 'share' },
    { key: 'rounds', label: 'Most rounds of a sample', type: 'integer' },
    { key: 'unsettled', label: 'Samples not settled', type: 'integer' },
    // Said where there are none: the layer itself says that there are.
    { key: 'corrected', label: 'Counts without ambient RNA', type: 'boolean', when: params => params.corrected_counts === false },
  ],
  notes: summary => [
    summary.samples_from_droplets > 0
      ? summary.samples_from_droplets === summary.samples ? null
        : `${formatCountOf(summary.samples - summary.samples_from_droplets, 'sample')} judged from the clusters alone: no raw file read has the barcodes of ${summary.samples - summary.samples_from_droplets === 1 ? 'its cells' : 'their cells'}.`
      : 'Judged from the clusters alone; with the raw droplets it is surer.',
    summary.samples_unchecked > 0
      ? 'The names hold no barcodes, so nothing checks that the droplets are of the same capture as the cells.'
      : null,
    summary.samples_left_out > 0
      ? `${samplesAre(summary.samples_left_out)} of one cluster and left out: nothing tells soup from cells there without its raw droplets.`
      : null,
    summary.unjudged > 0
      ? `${formatCountOf(summary.unjudged, 'cell')} ${countNoun(summary.unjudged, 'has', 'have')} no estimate, and ${countNoun(summary.unjudged, 'its', 'their')} counts stay as they are: in no sample or no cluster, with no count, or of a sample left out.`
      : null,
    summary.unsettled > 0
      ? `${formatCountOf(summary.unsettled, 'sample')} ${countNoun(summary.unsettled, 'was', 'were')} still changing after the most rounds: raise Most rounds.`
      : null,
    summary.corrected === false
      ? 'No layer of counts without ambient RNA: the counts are of raw.X, which has genes of its own. For the layer, run it on counts of X or a layer.'
      : null,
  ].filter(sentence => sentence !== null),
  diagnostics: [
    { id: 'by-group', title: 'Ambient RNA by group', plot: 'boxplot', reads: { elements: ['contamination'], inputs: ['samples', 'groups'] } },
    { id: 'ambient-genes', title: 'Genes of the ambient RNA', plot: 'barplot', reads: { elements: ['ambient'] } },
  ],
  describe: () => 'Estimated ambient RNA',
  answer: (params, outcome) => {
    const found = foundWords(outcome);
    return found === null ? null : upperFirst(found);
  },
  sentence: (params, outcome, quote = PLAIN_QUOTE) => {
    const by = params.batch_key === false || params.batch_key === null || params.batch_key === undefined ? ' as one sample' : ` by ${quote.bare(params.batch_key)}`;
    const clusters = typeof params.groupby === 'string' ? `the clusters of ${quote.bare(params.groupby)}` : null;
    const from = [...(readsDroplets(params) ? ['the raw droplets'] : []), ...(clusters === null ? [] : [clusters])].join(' and ');
    const found = foundWords(outcome);
    return `Estimated ambient RNA${by}${matrixWords(params.matrix, quote)}${from === '' ? '' : `, told by ${from}`}${cellsWords(params.cells, quote)}${found === null ? '' : `: ${found}`}`;
  },
  // decontX's call at the options the recipe holds.
  code: (params, read = {}) => {
    const { rows, layer } = matrixCode(params, read);
    const field = (role, asked) => read[role]?.key ?? asked ?? null;
    const batch = params.batch_key === false ? null : field('samples', params.batch_key);
    const args = [
      'sce', 'assayName = "counts"', `z = as.character(sce[[${rString(field('groups', params.groupby) ?? 'leiden')}]])`,
      ...(batch === null ? [] : [`batch = as.character(sce[[${rString(batch)}]])`]),
      ...(readsDroplets(params) ? ['background = raw', ...(batch === null ? [] : [`bgBatch = as.character(raw[[${rString(batch)}]])`])] : []),
      ...(params.max_iter === undefined || params.max_iter === USUAL_ROUNDS ? [] : [`maxIter = ${formatCount(params.max_iter).replaceAll(',', '')}`]),
      ...(params.convergence === undefined || params.convergence === USUAL_CONVERGENCE ? [] : [`convergence = ${params.convergence}`]),
    ];
    return [
      `# R (Bioconductor decontX): DecontX has no Python version. sce: ${rows}, its counts${layer.length === 0 ? '' : ` (${layer[0]})`} in the assay counts`,
      ...(readsDroplets(params) ? ['# raw: the droplets of the raw matrix with 1 to 100 molecules, on the same genes, their counts in the assay counts'] : []),
      `sce <- decontX::decontX(${args.join(', ')})`,
    ].join('\n');
  },
  cite: [
    { text: 'Yang, S. et al. Decontamination of ambient RNA in single-cell RNA-seq with DecontX. Genome Biol. 21, 57 (2020).', doi: '10.1186/s13059-020-1950-6' },
  ],
  differsFromReference: [
    'Every cell starts at half its molecules its own, where decontX draws each cell\'s start by its seed: the estimate differs from decontX\'s by as much as two of its seeds do, and there is no seed to set.',
    'The two parameters of the prior are brought to their most likely values in every round; decontX stops its own fit of them when it moves by less than 0.1.',
    'A count without its ambient RNA is made from the cell\'s contamination and its cluster\'s ratio of the two profiles, where decontX takes the cell\'s share after the prior: the same corrected counts but for a thousandth of what is taken out.',
    'The soup of raw droplets is the sum of those with 1 to 100 molecules, each sample\'s of the capture that has its cells\' barcodes; decontX takes every droplet of the background it is given that is no cell, by the batch it is named.',
    'A sample of one cluster and no droplets is left out and named, and a cell with no count, no sample or no cluster has no estimate, where decontX stops.',
    'uns decontX holds each sample\'s numbers by name (its cells, molecules, prior and rounds), not decontX\'s UMAPs and estimates; varm decontX_ratio and decontX_ambient are Cellucid\'s own.',
    'The result is the same in every browser and on any number of cores.',
  ],
});
