/**
 * @fileoverview The method `score-genes`: each cell's score for a gene
 * list, as scanpy's `tl.score_genes` (the module score) or as the Gene
 * signature analysis's other flavours. Its words; its numbers are
 * `../kernels/score-genes.js`.
 *
 * @module app/compute/methods/score-genes
 */

import { PLAIN_QUOTE, quoteName } from '../../actions/targets/names.js';
import { formatCountOf } from '../../../utils/format-units.js';
import { portableNames } from '../../../data/anndata/write/names.js';
import { cellsWords, defineMethod, matrixWords, pythonLiteral } from './define-method.js';
import { matrixCode } from './lines.js';
import { MAPPED_MATRIX_OPTION, SCORE_VALUES_OPTION, SEED_OPTION, TOTALS_REFUSALS, scoreValuesCode, scoreValuesSaid, sharedNamesCode, CLR_CITE, PROTEIN_REFUSALS, featureNoun } from './shared.js';

/** scanpy's name of a score when told none: the result's name when the list has none to give. */
const USUAL_NAME = 'score';
/** scanpy's control genes a bin and bins, and UCell's rank cutoff. */
const USUAL_CONTROLS = 50;
const USUAL_BINS = 25;
const USUAL_RANK_CUTOFF = 1500;

/**
 * The flavours, each with its label, its name in a step's label where that is shorter (`stepLabel`), and the words of
 * its reference.
 * @type {Readonly<Record<string, Readonly<{label: string, stepLabel?: string, words: string}>>>}
 */
const FLAVORS = Object.freeze({
  module: Object.freeze({ label: 'Module score (scanpy)', stepLabel: 'Module', words: 'module score' }),
  mean: Object.freeze({ label: 'Mean', words: 'mean' }),
  median: Object.freeze({ label: 'Median', words: 'median' }),
  mean_z: Object.freeze({ label: 'Mean z-score', stepLabel: 'Mean z', words: 'mean z-score' }),
  ucell: Object.freeze({ label: 'Rank-based (UCell)', stepLabel: 'UCell', words: 'UCell score' }),
});

/** UCell: its paper, and the function its lines define and call (a transcription of its rank score in NumPy). */
const UCELL_PAPER = Object.freeze({ paper: '10.1016/j.csbj.2021.06.043', words: 'UCell', call: 'ucell_score' });

/** The usual name of a score: the list's, as a store can hold it; scanpy's when there is none. */
function usualName(list) {
  if (list === null || list === undefined || typeof list.name !== 'string') return USUAL_NAME;
  return portableNames([list.name], new Set())[0];
}

/** What a flavour of the recipe stands for: scanpy's module score, UCell's paper, NumPy's means and median. */
function referenceOf(params) {
  if (params.flavor === 'ucell') return { ...UCELL_PAPER };
  if (params.flavor === 'median') return { package: 'numpy', function: 'nanmedian' };
  if (params.flavor === 'module' || params.flavor === undefined) return { package: 'scanpy', function: 'tl.score_genes' };
  return { package: 'numpy', function: 'nanmean' };
}

export const SCORE_GENES = defineMethod({
  id: 'score-genes',
  version: 2,
  family: 'scores',
  scanpy: 'tl.score_genes',
  reference: referenceOf,
  title: 'gene score',
  does: 'each cell\'s score for a gene list: scanpy\'s module score, or the mean, median, mean z-score or UCell score of its genes',
  writes: 'obs <score_name> (the list\'s name), uns <score_name>',
  tip: 'Scores each cell for a list of genes, a new numeric field to color and filter by: how much of a program, a cell type\'s markers or a pathway a cell expresses. The module score (scanpy\'s score_genes) is the list\'s mean less that of control genes of the same expression; the mean, median and mean z-score are of the list\'s genes alone; UCell ranks them among every gene of the cell.',
  options: [
    {
      key: 'gene_list', kind: 'gene-sets', single: true, required: true, label: 'Gene list', default: null, defaultText: 'None chosen yet', scanpy: 'gene_list',
      means: '{name, genes}, or {name, library} for a published set (a pathway, a process): never its genes from memory. Matched to the matrix\'s genes by name, ignoring case; its name is the result\'s.',
      help: 'The genes scored, as one named set: typed, pasted, imported from a file, taken from the library (Hallmark, Reactome, GO and others), a marker genes result or a notebook, or a built-in list. Genes are matched to the matrix\'s gene names, ignoring case; those it does not hold are left out and listed. The set\'s name is the field\'s name unless you give another.',
    },
    {
      key: 'flavor', kind: 'select', label: 'Score', default: 'module', scanpy: null,
      choices: Object.entries(FLAVORS).map(([value, { label, stepLabel }]) => ({ value, label, ...(stepLabel === undefined ? {} : { stepLabel }) })),
      help: 'How a cell\'s score is made. Module score: the mean of the list\'s genes less the mean of control genes drawn from the same expression bins, as scanpy\'s score_genes. Mean, Median: of the list\'s genes. Mean z-score: each gene z-scored over the cells first, so a highly expressed gene does not outweigh the rest. Rank-based (UCell): from where the list\'s genes rank among every gene of the cell, between 0 and 1.',
    },
    {
      key: 'ctrl_size', kind: 'number', integer: true, min: 1, label: 'Control genes', default: USUAL_CONTROLS, advanced: true, scanpy: 'ctrl_size',
      when: params => params.flavor === 'module',
      help: 'How many control genes are drawn from each expression bin the list\'s genes fall in. A bin with fewer genes gives all of them.',
    },
    {
      key: 'n_bins', kind: 'number', integer: true, min: 2, label: 'Expression bins', default: USUAL_BINS, advanced: true, scanpy: 'n_bins',
      when: params => params.flavor === 'module',
      help: 'How many bins the genes are cut into by their mean expression; the controls of a gene are drawn from its bin.',
    },
    {
      key: 'max_rank', kind: 'number', integer: true, min: 1, label: 'Max rank', default: USUAL_RANK_CUTOFF, advanced: true, scanpy: null,
      when: params => params.flavor === 'ucell',
      help: 'The rank past which a gene counts as unexpressed (UCell\'s maxRank), at most the genes of the matrix. It must be more than half of one more than the list\'s genes.',
    },
    { ...SCORE_VALUES_OPTION, when: params => params.flavor !== 'ucell' },
    MAPPED_MATRIX_OPTION,
    { ...SEED_OPTION, when: params => params.flavor === 'module' },
  ],
  inputs: [
    { role: 'matrix', kind: 'expression', option: 'matrix' },
    { role: 'genes', kind: 'geneList', option: 'gene_list' },
  ],
  outputs: [
    // Less the control genes, or in standard deviations from the cells' mean: 0 says something. A mean, a median and UCell's rank have no such 0.
    { role: 'score', structure: 'obs.numbers', final: true, signed: params => params.flavor === 'module' || params.flavor === 'mean_z' },
    { role: 'record', structure: 'uns.record', final: true },
  ],
  name: {
    form: 'named',
    base: params => usualName(params.gene_list),
    keys: base => ({ score: base, record: base }),
    argument: 'score_name',
  },
  refusals: {
    ...TOTALS_REFUSALS,
    'no-genes': ({ set, asked }) => (asked === 0
      ? `${set === null ? 'The gene list' : `The gene set ${quoteName(set)}`} names no gene: add the genes to score.`
      : `None of the ${formatCountOf(asked, 'gene')} of ${set === null ? 'the gene list' : `the gene set ${quoteName(set)}`} is a gene of the matrix it reads.`),
    ...PROTEIN_REFUSALS,
    'needs-counts': () => 'Normalized values are made from counts, and this matrix holds values that are not counts: score them as stored, or choose a matrix of counts.',
    'max-rank': ({ maxRank, genes }) => `UCell's rank cutoff (${maxRank}, at most the genes of the matrix) must be more than half of one more than the list's ${formatCountOf(genes, 'gene')}: raise Max rank, or score fewer genes.`,
    'no-cell-scored': ({ genes, constant }) => (constant === genes
      ? `No gene of the list varies over the cells, so none has a z-score: score its ${FLAVORS.mean.words} instead, or another list.`
      : 'No cell has a finite value of a gene of the list, so none has a score: choose another matrix, or another list.'),
  },
  recorded: {
    gene_list_missing: 'Genes not in the matrix',
    gene_list_shared: 'Names of several genes (first scored)',
    target_sum: 'Normalized to',
    totals: 'Cell totals',
  },
  summary: [
    { key: 'cells', label: 'Cells', type: 'integer' },
    { key: 'genes', label: 'Genes scored', type: 'integer' },
    { key: 'missing', label: 'Genes not in the matrix', type: 'integer' },
    { key: 'controls', label: 'Control genes', type: 'integer', when: params => params.flavor === 'module' },
    { key: 'constant', label: 'Constant genes left out', type: 'integer', when: params => params.flavor === 'mean_z' },
    { key: 'unscored', label: 'Cells with no score', type: 'integer' },
  ],
  notes: summary => [
    summary.missing > 0 ? `${formatCountOf(summary.missing, 'gene')} of the list ${summary.missing === 1 ? 'is' : 'are'} not in the matrix and left out (the record lists them).` : null,
    // A module score with no control keeps the list's mean, where scanpy refuses.
    summary.controls === 0 ? 'No control gene was found in the bins of the list\'s genes: the score is the list\'s mean, with nothing subtracted.' : null,
    summary.constant > 0 ? `${formatCountOf(summary.constant, 'gene')} of the list ${summary.constant === 1 ? 'is' : 'are'} the same in every cell and ${summary.constant === 1 ? 'has' : 'have'} no z-score: left out.` : null,
    summary.unscored > 0 ? `${formatCountOf(summary.unscored, 'cell')} ${summary.unscored === 1 ? 'has' : 'have'} no finite value of a gene ${summary.unscored === 1 ? 'it is' : 'they are'} scored by: no score.` : null,
  ].filter(sentence => sentence !== null),
  diagnostics: [{ id: 'distributions', title: 'Score of each cell', plot: 'histogram', reads: { elements: ['score'] } }],
  describe: (params, outcome, quote = PLAIN_QUOTE) => (params.gene_list === null || params.gene_list === undefined ? 'Scored a gene list' : `Scored ${quote.bare(params.gene_list.name)}`),
  sentence: (params, outcome, quote = PLAIN_QUOTE) => {
    const list = params.gene_list;
    const what = list === null || list === undefined ? 'a gene list' : quote.bare(list.name);
    const how = params.flavor === 'module' || params.flavor === undefined ? '' : ` (${FLAVORS[params.flavor].words})`;
    const made = typeof outcome?.genes === 'number' ? `: ${formatCountOf(outcome.genes, featureNoun(params))}` : '';
    const name = typeof outcome?.name === 'string' ? ` as ${quote.bare(outcome.name)}` : '';
    return `Scored ${what}${how}${scoreValuesSaid(params)}${matrixWords(params.matrix, quote)}${cellsWords(params.cells, quote)}${name}${made}`;
  },
  code: (params, read = {}) => {
    const { before, data, layer, layerName } = matrixCode(params, read);
    const genes = params.gene_list?.genes ?? [];
    const name = params.key_added ?? usualName(params.gene_list);
    const lines = [...before, ...sharedNamesCode(params.gene_list_shared ?? [], data), ...scoreValuesCode(params, data, layer)];
    if (params.flavor === 'module' || params.flavor === undefined) {
      const args = [data, `gene_list=${pythonLiteral(genes)}`, `ctrl_size=${params.ctrl_size ?? USUAL_CONTROLS}`, `n_bins=${params.n_bins ?? USUAL_BINS}`,
        `score_name=${pythonLiteral(name)}`, `random_state=${params.random_state ?? 0}`, 'use_raw=False', ...layer];
      return [...lines, `sc.tl.score_genes(${args.join(', ')})`].join('\n');
    }
    // The other flavours are of the list's genes' values, dense, a cell a row (a missing value is left out).
    const values = `${data}[:, ${pythonLiteral(genes)}].to_df(${layerName === null ? '' : `layer=${pythonLiteral(layerName)}`}).to_numpy(dtype=float)`;
    const obs = `${data}.obs[${pythonLiteral(name)}]`;
    if (params.flavor === 'mean') return [...lines, `${obs} = np.nanmean(${values}, axis=1)`].join('\n');
    if (params.flavor === 'median') return [...lines, `${obs} = np.nanmedian(${values}, axis=1)`].join('\n');
    if (params.flavor === 'mean_z') {
      // Each gene z-scored over the cells (ddof 1); a gene the same in every cell has none and is left out.
      return [...lines, `values = ${values}`, 'spread = np.nanstd(values, axis=0, ddof=1)', 'kept = spread > 0',
        `${obs} = np.nanmean((values[:, kept] - np.nanmean(values[:, kept], axis=0)) / spread[kept], axis=1)`].join('\n');
    }
    // UCell (Andreatta & Carmona 2021): each cell's genes ranked highest first, ties averaged, a rank past max_rank
    // counted as max_rank, the list's ranks summed into a Mann-Whitney U and scaled to [0, 1]; a cell at a time.
    const matrix = layerName === null ? `${data}.X` : `${data}.layers[${pythonLiteral(layerName)}]`;
    return [
      ...lines,
      'import scipy.sparse',
      'import scipy.stats',
      'def ucell_score(matrix, columns, max_rank):',
      '    matrix = scipy.sparse.csr_matrix(matrix); cap = min(max_rank, matrix.shape[1]); size = len(columns); least = size * (size + 1) / 2',
      '    ranks = np.array([np.minimum(scipy.stats.rankdata(-matrix[row].toarray().ravel(), method="average")[columns], cap).sum() for row in range(matrix.shape[0])])',
      '    return 1 - (ranks - least) / (size * cap - least)',
      `${obs} = ucell_score(${matrix}, ${data}.var_names.get_indexer(${pythonLiteral(genes)}), ${params.max_rank ?? USUAL_RANK_CUTOFF})`,
    ].join('\n');
  },
  cite: [
    { text: 'Satija, R., Farrell, J. A., Gennert, D., Schier, A. F. & Regev, A. Spatial reconstruction of single-cell gene expression data. Nat. Biotechnol. 33, 495-502 (2015).', doi: '10.1038/nbt.3192', when: params => params.flavor === 'module' },
    { text: 'Andreatta, M. & Carmona, S. J. UCell: robust and scalable single-cell gene signature scoring. Comput. Struct. Biotechnol. J. 19, 3796-3798 (2021).', doi: '10.1016/j.csbj.2021.06.043', when: params => params.flavor === 'ucell' },
    { text: 'Wolf, F. A., Angerer, P. & Theis, F. J. SCANPY: large-scale single-cell gene expression data analysis. Genome Biol. 19, 15 (2018).', doi: '10.1186/s13059-017-1382-0' },
    CLR_CITE,
  ],
  differsFromReference: [
    'The module score\'s controls are drawn by Cellucid\'s own seeded stream, not numpy\'s: they are scanpy\'s where every bin a gene of the list falls in holds at most the control size, and within scanpy\'s spread across seeds where a bin holds more.',
    'A module score that finds no control gene is the list\'s mean, with a note; scanpy refuses it.',
    'The score is written in single precision (float32); scanpy writes float64.',
    'Genes are matched to the matrix\'s names ignoring case, and a symbol renamed since a list Cellucid ships was written (MLF1IP) finds its current name (CENPU); scanpy matches names exactly. A name the file gives to several genes is the first of them, as after scanpy\'s `var_names_make_unique`, and the result says so.',
    'Automatic values of a matrix of counts are normalized and log1p taken; scanpy reads the matrix as stored, whatever it holds.',
    'The mean, the median, the mean z-score and UCell are the Gene signature analysis\'s flavors, which scanpy has not.',
    'The result is the same in every browser and on any number of cores.',
  ],
});
