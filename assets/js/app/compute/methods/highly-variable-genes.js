/**
 * @fileoverview The method `highly-variable-genes` ("Gene selection"): the
 * genes that vary most, by the binomial deviance (Single-cell Best
 * Practices' choice), Pearson residuals or scanpy's dispersion flavours, as
 * scanpy's `pp.highly_variable_genes`. Its words; its numbers are
 * `../kernels/highly-variable-genes.js`. Its flavours are the rows of
 * `numerics/programs/hvg-flavors.js`: the choices, the counts each needs,
 * the options each shows, the statistics each writes, how each ranks and
 * what each adds to the summary follow from them, and here each has its
 * words and what it stands for.
 *
 * @module app/compute/methods/highly-variable-genes
 */

import { PLAIN_QUOTE } from '../../actions/targets/names.js';
import { formatCountOf } from '../../../utils/format-units.js';
import { HIGHLY_VARIABLE_GENES_KERNEL } from '../kernels/highly-variable-genes.js';
import {
  AUTOMATIC_FLAVOR, CUTOFF_OPTIONS, HVG_FLAVORS, HVG_FLAVOR_IDS, USUAL_GENES, flavorOf, flavorRow, orderOf, statisticsWritten,
} from '../../../numerics/programs/hvg-flavors.js';
import { cellsWords, defineMethod, normalizedWords, pythonLiteral, targetSumArgument } from './define-method.js';
import { matrixCode } from './lines.js';
import { MATRIX_OPTION, formReadsCounts, nonFiniteSentence, ruledOutWithoutCounts } from './shared.js';

/** The cells a gene is in before it is a candidate: Best Practices' `filter_genes(min_cells=20)`. */
const USUAL_MIN_CELLS = 20;

/**
 * Each flavour in words, a row of the flavour table each
 * (`numerics/programs/hvg-flavors.js`): its label in the form, its name in
 * a step's label (`words`), its words in a step's sentence (`said`), its
 * name after "by", what it stands for and what to
 * cite for it (its paper; seurat_v3's trend is a loess).
 */
const FLAVOR_SAID = Object.freeze({
  deviance: {
    label: 'Binomial deviance', words: 'deviance', said: 'binomial deviance', by: 'the deviance', reference: { package: 'scry', function: 'devianceFeatureSelection' },
    cite: [{ text: 'Townes, F. W., Hicks, S. C., Aryee, M. J. & Irizarry, R. A. Feature selection and dimension reduction for single-cell RNA-Seq based on a multinomial model. Genome Biol. 20, 295 (2019).', doi: '10.1186/s13059-019-1861-6' }],
  },
  pearson_residuals: {
    label: 'Pearson residuals', words: 'Pearson', said: 'Pearson residual variance', by: 'Pearson residuals', reference: { package: 'scanpy', function: 'experimental.pp.highly_variable_genes' },
    cite: [{ text: 'Lause, J., Berens, P. & Kobak, D. Analytic Pearson residuals for normalization of single-cell RNA-seq UMI data. Genome Biol. 22, 258 (2021).', doi: '10.1186/s13059-021-02451-7' }],
  },
  seurat_v3: {
    label: 'seurat_v3', words: 'seurat_v3', said: 'seurat_v3 normalised variance', by: 'seurat_v3', reference: { package: 'scanpy', function: 'pp.highly_variable_genes' },
    cite: [
      { text: 'Stuart, T. et al. Comprehensive integration of single-cell data. Cell 177, 1888-1902 (2019).', doi: '10.1016/j.cell.2019.05.031' },
      { text: 'Cleveland, W. S. Robust locally weighted regression and smoothing scatterplots. J. Am. Stat. Assoc. 74, 829-836 (1979).', doi: '10.1080/01621459.1979.10481038' },
    ],
  },
  seurat: {
    label: 'seurat', words: 'seurat', said: 'seurat dispersion', by: 'seurat', reference: { package: 'scanpy', function: 'pp.highly_variable_genes' },
    cite: [{ text: 'Satija, R., Farrell, J. A., Gennert, D., Schier, A. F. & Regev, A. Spatial reconstruction of single-cell gene expression data. Nat. Biotechnol. 33, 495-502 (2015).', doi: '10.1038/nbt.3192' }],
  },
  cell_ranger: {
    label: 'cell_ranger', words: 'cell_ranger', said: 'cell_ranger dispersion', by: 'cell_ranger', reference: { package: 'scanpy', function: 'pp.highly_variable_genes' },
    cite: [{ text: 'Zheng, G. X. Y. et al. Massively parallel digital transcriptional profiling of single cells. Nat. Commun. 8, 14049 (2017).', doi: '10.1038/ncomms14049' }],
  },
});
for (const id of HVG_FLAVOR_IDS) if (!Object.hasOwn(FLAVOR_SAID, id)) throw new TypeError(`Gene selection's flavor ${id} has no words (FLAVOR_SAID).`);

/**
 * A flavour's name in a step's label, from its row ("seurat_v3",
 * "deviance"), short enough for one line of the history's narrowest row;
 * an Automatic choice before a run resolves it, as the form names it.
 *
 * @param {string} flavor - A recipe's flavour, or Automatic as asked
 */
export function flavorWords(flavor) {
  return Object.hasOwn(FLAVOR_SAID, flavor) ? FLAVOR_SAID[flavor].words : 'Automatic';
}

/**
 * A flavour's words inside a step's sentence, from its row ("seurat
 * dispersion"); an Automatic choice before a run resolves it, as the form
 * names it.
 *
 * @param {string} flavor - A recipe's flavour, or Automatic as asked
 */
function flavorSentence(flavor) {
  return Object.hasOwn(FLAVOR_SAID, flavor) ? FLAVOR_SAID[flavor].said : 'the Automatic flavor';
}

/** The flavours that read values as stored or normalised: what a matrix of no counts offers. */
const WITHOUT_COUNTS = HVG_FLAVOR_IDS.filter(id => !HVG_FLAVORS[id].needsCounts);

/**
 * The row of the flavour a recipe names, or that a form's record or a
 * step's asked params mean: Automatic as each run resolves it (`flavorOf`),
 * on the matrix the form's context says the record reads, and where nothing
 * says (no context, no data yet) as on a matrix whose values are not known.
 */
const flavorMeant = (params, context) => flavorRow(flavorOf(params.flavor, { holdsCounts: formReadsCounts(context, params), nTop: params.n_top_genes }));

/** Whether the flavour meant reads option `key`. */
const reads = key => (params, context) => flavorMeant(params, context).options.includes(key);

/** A selection by cut-offs: a flavour that selects by them, with no number of genes. */
const byCutoffs = (params, context) => params.n_top_genes === null && flavorMeant(params, context).cutoffs;

/** Whether a recipe writes a statistic (by its role). */
const writes = role => params => statisticsWritten(flavorMeant(params).id, params.batch_key !== null).includes(role);

/** Whether a recipe's flavour requires a statistic (by its role): what its plot is of. */
const statisticIs = role => params => flavorMeant(params).statistic === role;

/** Whether a recipe's flavour adds a number (`key`) to its summary. */
const answers = key => params => flavorMeant(params).summary.includes(key);

/** Words in a list: `a`, `a and b`, `a, b and c`. */
const listed = words => (words.length === 1 ? words[0] : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`);

/** When a statistic is written, in words, from the flavours' rows. */
function writtenWhen(role) {
  const plain = HVG_FLAVOR_IDS.filter(id => HVG_FLAVORS[id].writes.includes(role));
  const batched = HVG_FLAVOR_IDS.filter(id => HVG_FLAVORS[id].batchedWrites.includes(role));
  const by = plain.length > 0 ? plain : batched;
  const others = HVG_FLAVOR_IDS.filter(id => !by.includes(id));
  const words = others.length === 1 ? `by every flavor but ${FLAVOR_SAID[others[0]].by}` : `by ${listed(by.map(id => FLAVOR_SAID[id].by))}`;
  return plain.length > 0 ? words : `with batches, ${words}`;
}

/** A statistic the flavours write: a var column of numbers, written when its flavour's row says. */
const statisticOutput = role => ({ role, structure: 'var.numbers', final: true, when: writes(role), writtenWhen: writtenWhen(role) });


/** seurat's number of bins of the mean: the option of a flavour that bins by width. */
const BINS_ENTRY = {
  key: 'n_bins', kind: 'number', integer: true, min: 1, label: 'Bins of the mean', default: 20, advanced: true, scanpy: 'n_bins', when: reads('n_bins'),
  help: 'seurat normalises a gene\'s dispersion within the genes of a similar mean, in this many bins of equal width; cell_ranger bins by percentiles and does not read it.',
};

/** The options of the flavours that model counts. */
const MODEL_ENTRIES = [
  {
    key: 'span', kind: 'number', above: 0, max: 1, label: 'Loess span', default: 0.3, advanced: true, scanpy: 'span', when: reads('span'),
    help: 'The share of the genes each local fit of the log variance on the log mean takes in, for seurat_v3\'s trend.',
  },
  {
    key: 'theta', kind: 'number', above: 0, label: 'Overdispersion', default: 100, advanced: true, scanpy: 'theta', when: reads('theta'),
    help: 'The overdispersion of the negative binomial the Pearson residuals are of: larger is closer to a Poisson. 100 is scanpy\'s and Lause et al.\'s choice.',
  },
  {
    key: 'clip', kind: 'number', min: 0, nullable: true, label: 'Clip residuals at', default: null, advanced: true, scanpy: 'clip', when: reads('clip'),
    defaultText: 'Square root of the cells',
    help: 'The largest magnitude a Pearson residual keeps. Left blank, the square root of the number of cells, each batch its own.',
  },
];

/** Each option a flavour reads beyond those every flavour reads, with the argument scanpy names it by. */
const FLAVOR_ENTRIES = [BINS_ENTRY, ...MODEL_ENTRIES];

/** The cut-offs of a selection by them, each with the argument scanpy names it by. */
const CUTOFF_ENTRIES = [
  {
    key: 'min_mean', kind: 'number', label: 'Least mean', default: 0.0125, scanpy: 'min_mean', when: byCutoffs,
    help: 'Selecting by cut-offs, a gene\'s mean (seurat: of log1p values) must be above this.',
  },
  {
    key: 'max_mean', kind: 'number', label: 'Most mean', default: 3, scanpy: 'max_mean', when: byCutoffs,
    help: 'Selecting by cut-offs, a gene\'s mean (seurat: of log1p values) must be below this, which leaves out the most highly expressed genes.',
  },
  {
    key: 'min_disp', kind: 'number', label: 'Least dispersion', default: 0.5, scanpy: 'min_disp', when: byCutoffs,
    help: 'Selecting by cut-offs, a gene\'s dispersion normalised among genes of a similar mean must be above this: how far it varies beyond its peers.',
  },
  {
    key: 'max_disp', kind: 'number', nullable: true, label: 'Most dispersion', default: null, scanpy: 'max_disp', when: byCutoffs,
    defaultText: 'None',
    help: 'Selecting by cut-offs, a gene\'s normalised dispersion must be below this. Left blank, there is no upper cut-off.',
  },
];
for (const key of [...HVG_FLAVOR_IDS.flatMap(id => HVG_FLAVORS[id].options), ...CUTOFF_OPTIONS]) {
  if (![...FLAVOR_ENTRIES, ...CUTOFF_ENTRIES].some(entry => entry.key === key)) throw new TypeError(`Gene selection's flavors read the option ${key}, which it does not declare.`);
}

/** The statistics the flavours write, in scanpy's order of its columns; with batches, the two of the batches. */
const STATISTICS = Object.freeze(['means', 'dispersions', 'dispersions_norm', 'variances', 'variances_norm', 'residual_variances', 'highly_variable_rank', 'binomial_deviance']);
for (const role of HVG_FLAVOR_IDS.flatMap(id => [...HVG_FLAVORS[id].writes, ...HVG_FLAVORS[id].batchedWrites])) {
  if (!STATISTICS.includes(role) && !['nbatches', 'intersection'].includes(role)) throw new TypeError(`Gene selection's flavors write ${role}, which it declares no output for.`);
}

/** The arguments of a scanpy line for the options given (`entries`) that a recipe holds a value of. */
const argumentsOf = (entries, params) => entries.filter(entry => params[entry.key] !== null && params[entry.key] !== undefined).map(entry => `${entry.scanpy}=${pythonLiteral(params[entry.key])}`);

export const HIGHLY_VARIABLE_GENES = defineMethod({
  id: 'highly-variable-genes',
  family: 'prepare',
  scanpy: 'pp.highly_variable_genes',
  // A recipe names the flavour it resolved (never Automatic): what it stands for is that flavour's.
  reference: params => FLAVOR_SAID[flavorRow(params.flavor).id].reference,
  title: 'gene selection',
  does: 'the genes that vary most across the cells, by binomial deviance, Pearson residuals or scanpy\'s dispersion flavors',
  writes: 'var highly_variable and the flavor\'s statistics, uns hvg',
  tip: 'Chooses the genes PCA and what follows are computed from. By default the binomial deviance of the counts, as Single-cell Best Practices advises; Pearson residuals, seurat_v3, seurat and cell_ranger are scanpy\'s. A matrix that is not counts offers seurat and cell_ranger only.',
  options: [
    {
      key: 'flavor', kind: 'select', label: 'Flavor', default: AUTOMATIC_FLAVOR, scanpy: 'flavor',
      choices: [
        { value: AUTOMATIC_FLAVOR, label: 'Automatic' },
        ...HVG_FLAVOR_IDS.map(id => ({ value: id, label: FLAVOR_SAID[id].label, ...(HVG_FLAVORS[id].needsCounts ? { unusable: ruledOutWithoutCounts } : {}) })),
      ],
      help: 'How a gene\'s variation is measured. Automatic: the binomial deviance of the counts (Single-cell Best Practices), or seurat\'s dispersion on a matrix that holds no counts or when cut-offs select. Pearson residuals and seurat_v3 model the counts too; seurat and cell_ranger read normalised values.',
    },
    {
      key: 'n_top_genes', kind: 'number', integer: true, min: 1, nullable: true, label: 'Genes', default: USUAL_GENES, scanpy: 'n_top_genes',
      defaultText: '4,000, or by cut-offs',
      means: 'How many genes; null: seurat and cell_ranger by cut-offs, the others 4000.',
      help: 'How many genes are selected: exactly this many, the most variable first. Left blank, seurat and cell_ranger select by the cut-offs of mean and dispersion instead, as scanpy does; the other flavors only rank, and take 4,000.',
    },
    {
      key: 'min_cells', kind: 'number', integer: true, min: 0, label: 'Least cells of a gene', default: USUAL_MIN_CELLS, advanced: true, scanpy: null,
      help: 'A gene with counts in fewer cells is not selected, as Single-cell Best Practices filters genes before it selects; its statistics are still written. 0 lets every gene in.',
    },
    {
      key: 'batch_key', kind: 'labeling', automatic: 'none', label: 'Batches', default: null, advanced: true, scanpy: 'batch_key',
      defaultText: 'Every cell one batch',
      means: 'A categorical obs key whose batches are selected in apart (null: one batch).',
      help: 'A categorical field whose batches are each measured apart and then combined, so genes that differ between batches are not taken for variable ones. Left to None, every cell is one batch.',
    },
    // In the form's order: seurat's bins, the cut-offs, then the options of the flavours that model counts.
    BINS_ENTRY,
    ...CUTOFF_ENTRIES,
    ...MODEL_ENTRIES,
    MATRIX_OPTION,
  ],
  inputs: [
    { role: 'matrix', kind: 'expression', option: 'matrix' },
    { role: 'batches', kind: 'labeling', option: 'batch_key' },
  ],
  outputs: [
    { role: 'highly_variable', structure: 'var.selection', final: true },
    ...STATISTICS.map(statisticOutput),
    { role: 'nbatches', structure: 'var.numbers', final: true, when: writes('nbatches'), writtenWhen: writtenWhen('nbatches') },
    { role: 'intersection', structure: 'var.flags', final: true, when: writes('intersection'), writtenWhen: writtenWhen('intersection') },
    { role: 'record', structure: 'uns.record', final: true },
  ],
  name: {
    form: 'set',
    keys: {
      highly_variable: 'highly_variable',
      means: 'means',
      dispersions: 'dispersions',
      dispersions_norm: 'dispersions_norm',
      variances: 'variances',
      variances_norm: 'variances_norm',
      residual_variances: 'residual_variances',
      highly_variable_rank: 'highly_variable_rank',
      binomial_deviance: 'binomial_deviance',
      nbatches: 'highly_variable_nbatches',
      intersection: 'highly_variable_intersection',
      record: 'hvg',
    },
  },
  kernel: HIGHLY_VARIABLE_GENES_KERNEL,
  refusals: {
    'needs-counts': ({ flavor }) => `The ${flavor} flavor models counts, and this matrix holds values that are not counts: choose ${WITHOUT_COUNTS.join(' or ')}, or a matrix of counts.`,
  },
  recorded: {
    target_sum: 'Normalized to',
    totals: 'Cell totals',
    log_base: 'Base of the stored log1p',
  },
  summary: [
    { key: 'genes', label: 'Genes', type: 'integer' },
    { key: 'candidates', label: 'Candidates', type: 'integer' },
    { key: 'selected', label: 'Selected', type: 'integer' },
    { key: 'asked', label: 'Asked', type: 'integer' },
    { key: 'tied', label: 'Tied at the cut and left out', type: 'integer' },
    { key: 'cells', label: 'Cells', type: 'integer' },
    { key: 'counts', label: 'Read counts', type: 'boolean' },
    { key: 'non_finite', label: 'Values left out', type: 'integer' },
    // With no batch key every cell is one batch: of a single cell it is left out too.
    { key: 'batches', label: 'Batches', type: 'integer' },
    { key: 'batches_left_out', label: 'Batches left out', type: 'integer' },
    { key: 'cells_no_batch', label: 'Cells in no batch', type: 'integer', when: params => params.batch_key !== null },
    { key: 'clipped', label: 'Genes read twice', type: 'integer', when: answers('clipped') },
    { key: 'merged_bins', label: 'Bins merged', type: 'integer', when: answers('merged_bins') },
    { key: 'distinct_totals', label: 'Distinct cell totals', type: 'integer', when: answers('distinct_totals') },
  ],
  ranked: params => {
    const order = orderOf(flavorMeant(params).id, params.batch_key !== null);
    return { flag: 'highly_variable', by: order.map(key => key.by), order: order.map(key => (key.descending ? 'descending' : 'ascending')) };
  },
  notes: summary => [
    summary.batches === 0 ? 'No batch holds two cells, and a variance needs two: no gene is selected.' : null,
    summary.batches > 0 && summary.asked > 0 && summary.selected < summary.asked
      ? `Only ${formatCountOf(summary.candidates, 'gene')} ${summary.candidates === 1 ? 'is a candidate' : 'are candidates'} (in enough cells), fewer than the ${summary.asked} asked: every one is selected.`
      : null,
    summary.tied > 0 ? `${formatCountOf(summary.tied, 'gene')} tied with the last gene selected ${summary.tied === 1 ? 'is' : 'are'} left out: the genes first in the file are taken.` : null,
    summary.batches > 0 && summary.batches_left_out > 0 ? `${formatCountOf(summary.batches_left_out, 'batch', 'batches')} of a single cell ${summary.batches_left_out === 1 ? 'is' : 'are'} left out: a variance needs two cells.` : null,
    summary.cells_no_batch > 0 ? `${formatCountOf(summary.cells_no_batch, 'cell')} with no batch ${summary.cells_no_batch === 1 ? 'is' : 'are'} in no batch's selection.` : null,
    summary.merged_bins > 0 ? `cell_ranger merged ${summary.merged_bins} of its percentile bins: many genes share a mean in these cells.` : null,
    summary.counts === false ? 'The matrix holds values that are not counts: the statistics are of its values as stored.' : null,
    summary.non_finite > 0 ? nonFiniteSentence(summary.non_finite) : null,
  ].filter(sentence => sentence !== null),
  diagnostics: [
    // Each reads its axes, and the selection with the statistics each recipe ranks its genes by (`ranked`).
    {
      id: 'dispersions', title: 'Dispersion against the mean', plot: 'scatterplot', when: statisticIs('dispersions_norm'),
      reads: { elements: ['means', 'dispersions_norm'], ranked: true }, axes: { x: 'means', y: 'dispersions_norm' },
    },
    {
      id: 'variances', title: 'Variance against the mean', plot: 'scatterplot', when: statisticIs('variances_norm'),
      reads: { elements: ['means', 'variances'], ranked: true }, axes: { x: 'means', y: 'variances', log: ['x', 'y'] },
    },
    {
      id: 'residuals', title: 'Residual variance against the mean', plot: 'scatterplot', when: statisticIs('residual_variances'),
      reads: { elements: ['means', 'residual_variances'], ranked: true }, axes: { x: 'means', y: 'residual_variances', log: ['x', 'y'] },
    },
    // The genes by the rank of their deviance (x: null).
    {
      id: 'deviance', title: 'Deviance of each gene', plot: 'scatterplot', when: statisticIs('binomial_deviance'),
      reads: { elements: ['binomial_deviance'], ranked: true }, axes: { x: null, y: 'binomial_deviance', log: ['y'] },
    },
  ],
  describe: params => `Genes by ${flavorWords(params.flavor)}`,
  sentence: (params, outcome, quote = PLAIN_QUOTE) => {
    const made = typeof outcome?.selected === 'number' ? ` ${formatCountOf(outcome.selected, 'gene')}` : ' genes';
    // A flavour that reads normalised values says the total they are normalized to, as its scanpy lines do.
    const values = params.target_sum === undefined ? '' : ` of values ${normalizedWords(params.target_sum)} · log1p`;
    return `Selected${made} by ${flavorSentence(params.flavor)}${values}${cellsWords(params.cells, quote)}`;
  },
  // The lines of the recipe's flavour (a recipe never names Automatic): scry's R call for the deviance, else scanpy's
  // function with the options the flavour reads, the cut-offs when they select, and the normalisation before it.
  code: (params, read = {}) => {
    const row = flavorRow(params.flavor);
    const { reference } = FLAVOR_SAID[row.id];
    const { before, data, rows, layer } = matrixCode(params, read);
    const batch = read.batches?.key ?? params.batch_key;
    if (reference.package === 'scry') {
      return [
        `# R (Bioconductor scry): scanpy has no deviance selection. sce: ${rows}, its counts${layer.length === 0 ? '' : ` (${layer[0]})`} in the assay counts`,
        `scry::${reference.function}(sce, assay = "counts", fam = "binomial", nkeep = ${params.n_top_genes}${batch === null ? '' : `, batch = sce[[${pythonLiteral(batch)}]]`})`,
      ].join('\n');
    }
    const args = [
      data, `flavor=${pythonLiteral(row.id)}`, ...(params.n_top_genes === null ? [] : [`n_top_genes=${params.n_top_genes}`]),
      ...argumentsOf(FLAVOR_ENTRIES.filter(entry => row.options.includes(entry.key)), params),
      ...(params.n_top_genes === null ? argumentsOf(CUTOFF_ENTRIES, params) : []),
      ...(batch === null ? [] : [`batch_key=${pythonLiteral(batch)}`]),
      ...layer,
    ];
    // scanpy's dispersion flavours read log-normalised values (seurat takes them back through expm1), of the matrix read.
    const normalised = params.target_sum === undefined ? []
      : [`sc.pp.normalize_total(${[data, ...targetSumArgument(params.target_sum), ...layer].join(', ')})`, `sc.pp.log1p(${[data, ...layer].join(', ')})`];
    return [...before, ...normalised, `sc.${reference.function}(${args.join(', ')})`].join('\n');
  },
  // What each flavour's row cites, of the recipes of that flavour.
  cite: HVG_FLAVOR_IDS.flatMap(id => FLAVOR_SAID[id].cite.map(entry => ({ ...entry, when: params => params.flavor === id }))),
  differsFromReference: [
    'Exactly the number of genes asked is selected, in every batch too, ties going to the gene first in the file, where scanpy takes every gene tied with the last.',
    'A gene in fewer cells than Least cells of a gene (20) is not selected, as Single-cell Best Practices filters genes first; its statistics are still written.',
    'The default is the binomial deviance of the counts (scry\'s devianceFeatureSelection), which scanpy does not have.',
    'seurat reads the counts normalised to the Expression values target directly, not expm1 of float32 log values.',
    'cell_ranger merges percentile bins that share an edge, where scanpy fails with "Bin edges must be unique".',
    'seurat_v3\'s loess is fitted directly at every gene (dloess\'s direct surface), not interpolated on a k-d tree, which can move genes at the cut.',
    'Pearson residuals clip each batch at the square root of its own cells, where scanpy reuses the first batch\'s, and a cell with no counts has residual 0.',
    'A batch of a single cell is left out, where scanpy\'s variance of it is no number; with no batch of two cells, no gene is selected.',
    'Read as stored, a value of the matrix that is not a number is left out of its gene\'s numbers and counted, where scanpy\'s statistics of the gene become no number.',
    'Where scanpy\'s rank leaves a gene unplaced, the median of its full places orders it.',
    'A file that already stores any key of the set gets the whole set numbered (highly_variable_2).',
    'The result is the same in every browser and on any number of cores.',
  ],
});
