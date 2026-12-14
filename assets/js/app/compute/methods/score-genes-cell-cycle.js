/**
 * @fileoverview The method `score-genes-cell-cycle`: each cell's S and G2/M
 * scores and its cell-cycle phase, as scanpy's `tl.score_genes_cell_cycle`,
 * by default from Tirosh et al. 2016's lists (`data/gene-sets/cell-cycle.js`).
 * Its words; its numbers are `../kernels/score-genes-cell-cycle.js`.
 *
 * @module app/compute/methods/score-genes-cell-cycle
 */

import { PLAIN_QUOTE, quoteName } from '../../actions/targets/names.js';
import { formatCount, formatCountOf } from '../../../utils/format-units.js';
import { G2M_PHASE_SET, S_PHASE_SET, TIROSH_2016_CITE } from '../../../data/gene-sets/cell-cycle.js';
import { SCORE_GENES_CELL_CYCLE_KERNEL } from '../kernels/score-genes-cell-cycle.js';
import { cellsWords, defineMethod, pythonLiteral } from './define-method.js';
import { matrixCode } from './lines.js';
import { MAPPED_MATRIX_OPTION, SCORE_VALUES_OPTION, SEED_OPTION, VALUES_PLACE, scoreValuesCode } from './shared.js';

/** scanpy's bins. */
const USUAL_BINS = 25;

/** scanpy's keys; a number or a given name is a suffix every key takes. */
const KEYS = Object.freeze({ s_score: 'S_score', g2m_score: 'G2M_score', phase: 'phase', record: 'cell_cycle' });

/** The genes of a list found, in a sentence: none, or how many with their names (the first few). */
const genesWords = (found, names) => (found === 0 ? 'none' : `${formatCount(found)} (${quoteName(names)})`);

/** A gene list of the cell cycle: left to Automatic (null), Tirosh et al. 2016's list of its phase. */
const listOption = (key, set, label, words) => ({
  key, kind: 'gene-sets', single: true, label, default: null, automatic: set, advanced: true, scanpy: key,
  defaultText: `Tirosh et al. 2016's list of ${words}, ${formatCountOf(set.genes.length, 'gene')}`,
  means: `{name, genes} (null: Tirosh et al. 2016's list of ${words}, ${formatCountOf(set.genes.length, 'gene')}).`,
  help: `The genes of ${words}, as one named set. Left to Automatic, Tirosh et al. 2016's ${set.genes.length}, in human symbols: a dataset of mouse genes finds them by case, and a symbol renamed since finds its current name. Genes the matrix does not hold are left out and listed.`,
});

export const SCORE_GENES_CELL_CYCLE = defineMethod({
  id: 'score-genes-cell-cycle',
  family: 'scores',
  scanpy: 'tl.score_genes_cell_cycle',
  title: 'cell cycle',
  does: 'each cell\'s S and G2/M scores and its cell-cycle phase (G1, S, G2M)',
  writes: 'obs S_score, G2M_score, phase; uns cell_cycle',
  tip: 'Scores each cell for the genes of S phase and of G2/M phase (scanpy\'s module scores, by default of Tirosh et al. 2016\'s lists) and gives it a phase: S, unless its G2/M score is the larger (G2M), and G1 where both are below 0. Color by the phase to see the cycling cells, or regress the scores out later in Python.',
  options: [
    listOption('s_genes', S_PHASE_SET, 'S phase genes', 'S phase'),
    listOption('g2m_genes', G2M_PHASE_SET, 'G2/M phase genes', 'G2/M phase'),
    {
      key: 'n_bins', kind: 'number', integer: true, min: 2, label: 'Expression bins', default: USUAL_BINS, advanced: true, scanpy: 'n_bins',
      help: 'How many bins the genes are cut into by their mean expression; the controls of a gene are drawn from its bin. Each score draws as many controls a bin as the shorter list has genes, as scanpy does.',
    },
    SCORE_VALUES_OPTION,
    MAPPED_MATRIX_OPTION,
    SEED_OPTION,
  ],
  inputs: [
    { role: 'matrix', kind: 'expression', option: 'matrix' },
    { role: 's', kind: 'geneList', option: 's_genes' },
    { role: 'g2m', kind: 'geneList', option: 'g2m_genes' },
  ],
  outputs: [
    { role: 's_score', structure: 'obs.numbers', final: true },
    { role: 'g2m_score', structure: 'obs.numbers', final: true },
    { role: 'phase', structure: 'obs.labels', final: true },
    { role: 'record', structure: 'uns.record', final: true },
  ],
  name: { form: 'set', keys: { ...KEYS } },
  kernel: SCORE_GENES_CELL_CYCLE_KERNEL,
  refusals: {
    'no-cycle-genes': facts => `The cell-cycle phase needs a gene of each list in the matrix it reads: of the ${formatCountOf(facts.s_given, 'S phase gene')} it holds ${genesWords(facts.s_found, facts.s_names)}, of the ${formatCountOf(facts.g2m_given, 'G2/M phase gene')} ${genesWords(facts.g2m_found, facts.g2m_names)}.`,
    'needs-counts': () => 'Normalized values are made from counts, and this matrix holds values that are not counts: score them as stored, or choose a matrix of counts.',
  },
  recorded: {
    s_genes_missing: 'S phase genes not in the matrix',
    g2m_genes_missing: 'G2/M phase genes not in the matrix',
    ctrl_size: 'Control genes',
    target_sum: 'Normalized to',
    totals: 'Cell totals',
  },
  summary: [
    { key: 'cells', label: 'Cells', type: 'integer' },
    { key: 's_genes', label: 'S phase genes scored', type: 'integer' },
    { key: 'g2m_genes', label: 'G2/M phase genes scored', type: 'integer' },
    { key: 'missing', label: 'Genes not in the matrix', type: 'integer' },
    { key: 'ctrl_size', label: 'Control genes a bin', type: 'integer' },
    { key: 's_controls', label: 'S phase controls', type: 'integer' },
    { key: 'g2m_controls', label: 'G2/M phase controls', type: 'integer' },
    { key: 'g1', label: 'Cells in G1', type: 'integer' },
    { key: 's', label: 'Cells in S', type: 'integer' },
    { key: 'g2m', label: 'Cells in G2M', type: 'integer' },
    { key: 'unscored', label: 'Cells with no phase', type: 'integer' },
  ],
  notes: summary => [
    summary.missing > 0 ? `${formatCountOf(summary.missing, 'gene')} of the lists ${summary.missing === 1 ? 'is' : 'are'} not in the matrix and left out (the record lists them).` : null,
    summary.s_controls === 0 || summary.g2m_controls === 0 ? `No control gene was found for the ${summary.s_controls === 0 ? (summary.g2m_controls === 0 ? 'S and G2/M phase lists' : 'S phase list') : 'G2/M phase list'}: its score is the list's mean, with nothing subtracted.` : null,
    summary.unscored > 0 ? `${formatCountOf(summary.unscored, 'cell')} ${summary.unscored === 1 ? 'has' : 'have'} no finite value of a gene ${summary.unscored === 1 ? 'it is' : 'they are'} scored by: no phase.` : null,
  ].filter(sentence => sentence !== null),
  // The cells of each phase are its summary's.
  diagnostics: [{ id: 'distributions', title: 'S and G2/M scores of each cell', plot: 'histogram', reads: { elements: ['s_score', 'g2m_score'] } }],
  describe: () => 'Scored the cell cycle',
  sentence: (params, outcome, quote = PLAIN_QUOTE) => {
    const made = typeof outcome?.cells === 'number' && typeof outcome?.s === 'number'
      ? `: ${formatCountOf(outcome.g1, 'cell')} in G1, ${outcome.s} in S, ${outcome.g2m} in G2M` : '';
    return `Scored the cell cycle${cellsWords(params.cells, quote)}${made}`;
  },
  code: (params, read = {}) => {
    const { before, data, layer } = matrixCode(params, read);
    // The lists as given, the genes no gene of the matrix answers kept: scanpy's control size is the shorter's length.
    const genes = key => pythonLiteral([...(params[key]?.genes ?? []), ...(params[`${key}_missing`] ?? [])]);
    const args = [data, `s_genes=${genes('s_genes')}`, `g2m_genes=${genes('g2m_genes')}`, `n_bins=${params.n_bins ?? USUAL_BINS}`,
      `random_state=${params.random_state ?? 0}`, 'use_raw=False', ...layer];
    return [...before, ...scoreValuesCode(params, data, layer), `sc.tl.score_genes_cell_cycle(${args.join(', ')})`].join('\n');
  },
  cite: [
    { text: TIROSH_2016_CITE.text, doi: TIROSH_2016_CITE.doi },
    { text: 'Satija, R., Farrell, J. A., Gennert, D., Schier, A. F. & Regev, A. Spatial reconstruction of single-cell gene expression data. Nat. Biotechnol. 33, 495-502 (2015).', doi: '10.1038/nbt.3192' },
    { text: 'Wolf, F. A., Angerer, P. & Theis, F. J. SCANPY: large-scale single-cell gene expression data analysis. Genome Biol. 19, 15 (2018).', doi: '10.1186/s13059-017-1382-0' },
  ],
  differsFromReference: [
    'The controls are drawn by Cellucid\'s own seeded stream, not numpy\'s: they are scanpy\'s where every bin a gene of a list falls in holds at most the control size, and within scanpy\'s spread across seeds where a bin holds more; so a phase may differ from scanpy\'s in a cell whose two scores are close.',
    'A list with no gene in the matrix is refused, saying the genes found of each; scanpy fails on an empty list.',
    'A score that finds no control gene is the list\'s mean, with a note; scanpy refuses it.',
    'The scores are written in single precision (float32) and compared so; scanpy writes and compares float64.',
    'A cell with no score has no phase; scanpy calls it S.',
    'Genes are matched to the matrix\'s names ignoring case, and a symbol renamed since the lists were written (MLF1IP, FAM64A, HN1) finds its current name; scanpy matches names exactly.',
    `Automatic values are those ${VALUES_PLACE} shows; scanpy reads the matrix as stored.`,
    'The result is the same in every browser and on any number of cores.',
  ],
});
