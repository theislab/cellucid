/**
 * @fileoverview The method `hashtags` ("Hashtag samples"): which sample
 * each cell is of, where the samples were stained with a hashtag each and
 * run together, and which cells are two read as one, as `HTODemux` of the R
 * package Seurat (Stoeckius et al. 2018). Its words; its numbers are
 * `../kernels/hashtags.js`.
 *
 * @module app/compute/methods/hashtags
 */

import { PLAIN_QUOTE, listNames, quoteName } from '../../actions/targets/names.js';
import { COUNTER_TALLIES, HASHTAGS, modalityRole } from '../../../data/modality-roles.js';
import { countNoun, formatCount, formatCountOf } from '../../../utils/format-units.js';
import { namesTyped } from '../kernels/facts/panel-names.js';
import { cellsWords, defineMethod, matrixWords } from './define-method.js';
import { matrixCode, rString } from './lines.js';
import { ESTIMATED_RECORDED, MATRIX_OPTION } from './shared.js';

/** Seurat's `positive.quantile`. */
const USUAL_QUANTILE = 0.99;

/** The calls of a run in one line, or null before it: "15,640 singlets · 3,164 doublets · 1,924 negative". */
const callsOf = outcome => (typeof outcome?.singlets === 'number'
  ? [formatCountOf(outcome.singlets, 'singlet'), formatCountOf(outcome.doublets, 'doublet'), `${formatCount(outcome.negatives)} negative`] : null);

/** The features read as hashtags, as an expression of `cells`, a row a feature. */
function hashtagsCode(asked, modality) {
  if (typeof asked === 'string') return `c(${namesTyped(asked).map(rString).join(', ')})`;
  const named = (pattern, inverted) => `grep(${rString(pattern.source)}, rownames(cells), value = TRUE, ignore.case = TRUE, perl = TRUE${inverted ? ', invert = TRUE' : ''})`;
  return modalityRole(modality) === 'hashtags' ? named(COUNTER_TALLIES, true) : named(HASHTAGS.pattern, false);
}

export const HASHTAG_SAMPLES = defineMethod({
  id: 'hashtags',
  family: 'quality',
  scanpy: null,
  reference: () => ({ package: 'Seurat', function: 'HTODemux' }),
  title: 'hashtag samples',
  does: 'which sample each cell is of by the hashtag antibody it was stained with (cell hashing, demultiplexing), and which cells carry two hashtags or none',
  writes: 'of the hashtags\' modality: obs hash.ID, HTO_classification, HTO_classification.global and HTO_margin, uns hashtags',
  tip: 'Tells which sample each cell is of, where each sample was stained with a hashtag of its own and all were run together. Each hashtag\'s cutoff is found from the cells that do not carry it: a cell above one cutoff is of that sample, above two or more a doublet, above none negative. Two cells of one sample carry one hashtag, so run Doublets too.',
  options: [
    {
      key: 'tags', kind: 'text', nullable: true, label: 'Hashtags', default: null, scanpy: null, defaultText: 'Found by name',
      means: 'The names of the hashtags used, apart by commas (null: every one of a hashtag modality, else the proteins named so, Hashtag_1 or HTO_A0251).',
      help: 'The hashtags the samples were stained with. Left blank, every feature of a modality of hashtags (hto), or the antibodies of a panel that are named as one (Hashtag_1, HTO_A0251, CMO301). Name them here, apart by commas, where they are called otherwise, or where the file holds hashtags that were not used: the cutoff of one no cell carries is too low, and makes doublets.',
    },
    {
      key: 'positive_quantile', kind: 'number', above: 0, max: 1, label: 'Cutoff quantile', default: USUAL_QUANTILE, advanced: true, scanpy: null,
      means: 'The quantile of a hashtag\'s background counts that its cutoff is (Seurat\'s positive.quantile).',
      help: 'A hashtag\'s cutoff is this quantile of the counts expected in cells that do not carry it. At 0.99, one in a hundred of those is above it. Higher calls fewer doublets and more cells negative.',
    },
    {
      ...MATRIX_OPTION, scanpy: null, defaultText: 'The hashtags\' counts', means: 'X or layer:<name> of the modality that holds the hashtags, behind its name (null: its counts).',
      help: 'The hashtag counts it reads. Left to Automatic, the counts of the modality of hashtags, else of the surface proteins, whichever modality the data mapping shows.',
    },
  ],
  inputs: [{ role: 'matrix', kind: 'expression', option: 'matrix', measures: 'hashtags' }],
  outputs: [
    { role: 'labels', structure: 'obs.labels', final: true, groups: 'names' },
    { role: 'classification', structure: 'obs.labels', final: true, groups: 'names' },
    { role: 'calls', structure: 'obs.labels', final: true, groups: 'names' },
    { role: 'margin', structure: 'obs.numbers', final: true },
    { role: 'record', structure: 'uns.record', final: true },
  ],
  name: { form: 'set', keys: { labels: 'hash.ID', classification: 'HTO_classification', calls: 'HTO_classification.global', margin: 'HTO_margin', record: 'hashtags' } },
  mostWhy: 'how many rounds its grouping needs',
  refusals: {
    quantile: ({ asked }) => `The cutoff quantile is a share below 1, not ${asked}: at 1 no cell is above its cutoff.`,
    'needs-counts': () => 'Hashtags are told apart by their counts, and this matrix holds values that are not counts: choose the hashtags\' counts in Matrix.',
    'no-hashtags': ({ features, names }) => `None of the ${formatCountOf(features, 'feature')} read is named as a hashtag (${names.map(quoteName).join(', ')}${features > names.length ? ', …' : ''}): name the hashtags in Hashtags, apart by commas.`,
    'one-hashtag': ({ names }) => `Samples are told apart by two hashtags or more, and this reads ${names.length === 0 ? 'none' : `${listNames(names)} alone`}: name every hashtag used in Hashtags, apart by commas.`,
    'hashtags-unknown': ({ names }) => `${listNames(names)} ${countNoun(names.length, 'is no feature', 'are no features')} of this matrix: write the hashtags as the file names them, apart by commas, or leave Hashtags blank.`,
    'hashtag-names': () => 'Two of the hashtags have one name, or one is called Doublet or Negative as the calls are: give each a name of its own in the file.',
    'hashtags-no-counts': ({ cells }) => `None of these ${formatCountOf(cells, 'cell')} has a count of a hashtag: choose the matrix that holds the hashtags' counts in Matrix, or other cells (Cells).`,
  },
  refusalLines: {
    'needs-counts': () => 'Needs counts', 'no-hashtags': () => 'No hashtags by name', 'one-hashtag': () => 'One hashtag only', 'hashtags-unknown': () => 'Hashtag not found',
    'hashtag-names': () => 'Hashtags of one name', 'hashtags-no-counts': () => 'No hashtag counts',
  },
  recorded: ESTIMATED_RECORDED,
  summary: [
    { key: 'cells', label: 'Cells', type: 'integer' },
    { key: 'hashtags', label: 'Hashtags', type: 'integer' },
    { key: 'singlets', label: 'Singlets', type: 'integer' },
    { key: 'doublets', label: 'Doublets', type: 'integer' },
    { key: 'negatives', label: 'Negative', type: 'integer' },
    { key: 'no_counts', label: 'Cells with no count', type: 'integer' },
    { key: 'cutoffs', label: 'Cutoff of each hashtag', type: 'numbers', length: (params, numbers) => numbers.hashtags },
    { key: 'hashtag_cells', label: 'Singlets of each hashtag', type: 'numbers', length: (params, numbers) => numbers.hashtags },
    { key: 'hardly_used', label: 'Hashtags hardly used', type: 'integer' },
    { key: 'rounds', label: 'Grouping rounds', type: 'integer' },
    { key: 'converged', label: 'Grouping settled', type: 'boolean' },
    { key: 'estimated', label: 'Estimated counts', type: 'boolean', when: params => params.estimated === true },
  ],
  notes: summary => [
    summary.hardly_used > 0
      ? `${formatCountOf(summary.hardly_used, 'hashtag')} ${countNoun(summary.hardly_used, 'marks', 'mark')} hardly any cell: where ${countNoun(summary.hardly_used, 'it was', 'they were')} not used, name the others in Hashtags, for the cutoff of an unused one is too low and makes doublets.` : null,
    summary.singlets * 2 < summary.cells
      ? 'Fewer than half of the cells carry one hashtag: look at two hashtags against each other (Two values as axes) before you rely on it.' : null,
    summary.no_counts > 0 ? `${formatCountOf(summary.no_counts, 'cell')} ${countNoun(summary.no_counts, 'has', 'have')} no hashtag count and ${countNoun(summary.no_counts, 'is', 'are')} negative.` : null,
    summary.converged === false ? 'The grouping of the cells had not settled when it ended.' : null,
    summary.estimated === true ? 'The matrix holds estimated counts: the background\'s distribution, one of whole numbers, is fitted to their fractions as they stand.' : null,
  ].filter(sentence => sentence !== null),
  diagnostics: [
    { id: 'cells-by-hashtag', title: 'Singlets of each hashtag', plot: 'barplot', reads: { elements: ['record'], summary: ['cutoffs', 'hashtag_cells'] } },
    { id: 'distributions', title: 'Highest hashtag above the second', plot: 'histogram', reads: { elements: ['margin'] } },
  ],
  describe: () => 'Told samples by hashtag',
  answer: (params, outcome) => callsOf(outcome)?.join(' · ') ?? null,
  sentence: (params, outcome, quote = PLAIN_QUOTE) => {
    const calls = callsOf(outcome);
    const chosen = typeof params.tags === 'string' ? ` (${namesTyped(params.tags).map(quote.bare).join(', ')})` : '';
    const by = `${calls === null ? 'their hashtags' : formatCountOf(outcome.hashtags, 'hashtag')}${chosen}`;
    return `Told the samples of the cells by ${by}${matrixWords(params.matrix, quote)}${cellsWords(params.cells, quote)}${calls === null ? '' : `: ${calls[0]}, ${calls[1]} and ${calls[2]}`}`;
  },
  code: (params, read = {}) => {
    const { rows, layer } = matrixCode(params, read);
    return [
      `# R (Seurat): cells, the hashtag counts of ${rows}${layer.length === 0 ? '' : ` (${layer[0]})`}, a column each`,
      `hashtags <- ${hashtagsCode(params.tags, read.matrix?.modality ?? null)}`,
      'hashed <- Seurat::CreateSeuratObject(cells[hashtags, colSums(cells[hashtags, ]) > 0], assay = "HTO")',
      'hashed <- Seurat::NormalizeData(hashed, normalization.method = "CLR")',
      `hashed <- Seurat::HTODemux(hashed, positive.quantile = ${params.positive_quantile ?? USUAL_QUANTILE}, kfunc = "kmeans")`,
    ].join('\n');
  },
  cite: [
    { text: 'Stoeckius, M. et al. Cell Hashing with barcoded antibodies enables multiplexing and doublet detection for single cell genomics. Genome Biol. 19, 224 (2018).', doi: '10.1186/s13059-018-1603-1' },
  ],
  differsFromReference: [
    'The cells are grouped by k-means that starts from each cell\'s highest hashtag, where Seurat groups a sample of the cells (kfunc = "clara", its default) or starts a hundred times at random (kfunc = "kmeans"): the calls agree with the second but for a few cells in a thousand, and with the first about as far as the two agree with each other.',
    'The negative binomial of a hashtag\'s background is fitted to its maximum, where fitdistrplus stops near it.',
    'A cell with no count of a hashtag is negative and is left out of the grouping and the fits, and a hashtag with no count is carried by no cell, where Seurat stops.',
    'HTO_maxID and HTO_secondID are not written: hash.ID and HTO_classification name the hashtags of every cell that has one. The two of a doublet are named in the order of the panel.',
    'The result is the same in every browser and on any number of cores.',
  ],
});
