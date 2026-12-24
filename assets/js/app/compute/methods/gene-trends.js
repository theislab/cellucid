/**
 * @fileoverview The method `gene-trends`: each gene's trend along a
 * pseudotime, in each lineage, as Palantir's `compute_gene_trends` writes
 * them. Its words; its numbers are `../kernels/gene-trends.js`.
 *
 * @module app/compute/methods/gene-trends
 */

import { PLAIN_QUOTE } from '../../actions/targets/names.js';
import { formatCountOf } from '../../../utils/format-units.js';
import { cellsWords, defineMethod, matrixWords, pythonLiteral } from './define-method.js';
import { matrixCode, selectionCode } from './lines.js';
import { CLR_CITE, ESTIMATED_RECORDED, MATRIX_OPTION, TOTALS_REFUSALS, featureNoun, loggedValuesCode, markedWords, nonFiniteSentence } from './shared.js';
import { ONE_LINEAGE } from '../kernels/facts/gene-trends.js';

/** What it stands for: Palantir's gene trends. */
const REFERENCE = Object.freeze({ package: 'palantir', function: 'presults.compute_gene_trends' });

/** The bins the pseudotime is cut into, and the share of them each local fit spans, when told none (developer doc 40, the trajectory's numerics). */
const USUAL_BINS = 100;
const USUAL_SPAN = 0.1;

/** The lineages of a recipe in a step's sentence: one that weighs every cell says none. */
function lineagesWords(lineages, quote) {
  if (!Array.isArray(lineages) || (lineages.length === 1 && lineages[0] === ONE_LINEAGE)) return '';
  return ` in ${formatCountOf(lineages.length, 'lineage')} (${lineages.map(lineage => quote.bare(lineage)).join(', ')})`;
}

/** Palantir's own keys of its pseudotime and of the fates beside it; a numbered or named result's take one suffix. */
const PALANTIR_KEYS = Object.freeze({ pseudotime: 'palantir_pseudotime', fates: 'palantir_fate_probabilities' });

/** The obs column a line follows: the pseudotime read, a column of an obsm element put in obs first (Palantir reads one of obs). */
function pseudotimeCode(params, read, data) {
  const at = read.pseudotime;
  const key = params.pseudotime ?? PALANTIR_KEYS.pseudotime;
  if (at?.slot !== 'obsm' || at.columns === null) return { before: [], key };
  return { before: [`${data}.obs[${pythonLiteral(key)}] = np.asarray(${data}.obsm[${pythonLiteral(at.key)}])[:, ${at.columns[0]}]`], key };
}

/** The arguments that name Palantir's results of other keys than its own: the fates take the pseudotime's suffix. */
function fatesArguments(key) {
  if (key === PALANTIR_KEYS.pseudotime || !key.startsWith(PALANTIR_KEYS.pseudotime)) return [];
  return [`pseudo_time_key=${pythonLiteral(key)}`, `fate_prob_key=${pythonLiteral(`${PALANTIR_KEYS.fates}${key.slice(PALANTIR_KEYS.pseudotime.length)}`)}`];
}

export const GENE_TRENDS = defineMethod({
  id: 'gene-trends',
  family: 'trajectory',
  scanpy: null,
  reference: () => ({ ...REFERENCE }),
  title: 'gene trends',
  does: 'which genes change along a pseudotime or with any numeric field (depth, dose, age)',
  writes: 'varm gene_trends_<lineage>, var gene_trend_strength_<lineage>, gene_trend_peak_<lineage>',
  version: 3,
  tip: 'Follows each gene along a pseudotime, or any numeric field (a depth, a dose, an age): its expression averaged in bins of it and smoothed, one trend for each lineage of a Palantir pseudotime (each cell weighed by its fate) or one for every cell of any other. Each gene\'s trend strength says how much of its variation the trend explains, and its peak where it is highest: the genes that switch on or off along a process.',
  options: [
    {
      key: 'pseudotime', kind: 'pseudotime', label: 'Pseudotime', default: null, scanpy: 'pseudo_time_key',
      defaultText: 'The newest computed pseudotime, else the best named',
      means: 'A numeric obs key (null: the newest pseudotime, else the best named).',
      help: 'The order of the cells the trends follow: a pseudotime computed here (diffusion or Palantir pseudotime), one the file stores, or any numeric field, your own too. Left to Automatic, the pseudotime computed last, else the best named one. A cell with no value in it is left out.',
    },
    {
      key: 'use_mask', kind: 'boolean', label: 'Only the selected genes', default: true, scanpy: null,
      help: 'Follow the genes a gene selection marks (highly variable genes). Off, every gene of the matrix is followed, which takes longer and writes a trend for each.',
    },
    {
      key: 'genes', kind: 'genes', label: 'Gene selection', default: null, scanpy: null, when: params => params.use_mask === true,
      defaultText: 'The newest gene selection, else the mapped one',
      means: 'A boolean var column of the matrix\'s gene axis (null: the newest gene selection, else the mapped highly variable genes).',
      help: 'The true/false column of the genes followed. Left to Automatic, the gene selection computed last on this matrix\'s genes, else the highly variable genes the data mapping names; with neither, one is computed first, and of a panel of proteins every one but its isotype controls and hashtags is followed.',
    },
    {
      key: 'n_bins', kind: 'number', integer: true, min: 2, label: 'Bins', default: USUAL_BINS, advanced: true, scanpy: null,
      help: 'How many bins of equal width the pseudotime is cut into: each trend holds one value a bin, at its center. More bins follow the pseudotime more finely; the smoothing keeps each trend from following the noise of a bin with few cells.',
    },
    {
      key: 'span', kind: 'number', above: 0, max: 1, label: 'Smoothing', default: USUAL_SPAN, advanced: true, scanpy: null,
      help: 'The share of the bins each point of a trend is smoothed over (the local regression\'s span). Larger is smoother and blurs a short peak; smaller follows a short peak and the noise with it.',
    },
    MATRIX_OPTION,
  ],
  inputs: [
    { role: 'matrix', kind: 'expression', option: 'matrix' },
    { role: 'genes', kind: 'genes', option: 'genes', makes: { method: 'highly-variable-genes', output: 'highly_variable', pass: ['cells', 'matrix'] } },
    { role: 'pseudotime', kind: 'pseudotime', option: 'pseudotime' },
  ],
  outputs: [
    { role: 'trends', structure: 'varm.table', final: true, each: { list: 'lineages' } },
    { role: 'strength', structure: 'var.numbers', final: true, each: { list: 'lineages' } },
    { role: 'peak', structure: 'var.numbers', final: true, each: { list: 'lineages' } },
  ],
  name: {
    form: 'set',
    // Palantir's key of a lineage's trends; the strength and the peak beside it.
    keys: { trends: lineage => `gene_trends_${lineage}`, strength: lineage => `gene_trend_strength_${lineage}`, peak: lineage => `gene_trend_peak_${lineage}` },
  },
  refusals: {
    ...TOTALS_REFUSALS,
    'no-genes': () => 'The gene selection marks no gene, so there is none to follow: choose another, or turn Only the selected genes off.',
    // As the plan says them of a pseudotime whose values it reads (`resolve.js`), for one only the run reads.
    'no-pseudotime': () => 'The pseudotime holds no value on the cells here: choose another (Pseudotime), or other cells (Cells).',
    'one-pseudotime': ({ cells }) => `The pseudotime holds one value throughout the cells here (${formatCountOf(cells, 'cell')} with one), so it orders nothing: choose another (Pseudotime), or more cells (Cells).`,
  },
  recorded: {
    lineages: 'Lineages',
    values: 'Values',
    target_sum: 'Normalized to',
    totals: 'Cell totals',
    ...ESTIMATED_RECORDED,
  },
  summary: [
    { key: 'cells', label: 'Cells', type: 'integer' },
    { key: 'genes', label: 'Genes', type: 'integer' },
    { key: 'lineages', label: 'Lineages', type: 'integer' },
    { key: 'bins', label: 'Bins', type: 'integer' },
    { key: 'binned', label: 'Cells with a pseudotime', type: 'integer' },
    { key: 'weighted', label: 'Cells weighed', type: 'integer' },
    { key: 'non_finite', label: 'Values left out', type: 'integer' },
  ],
  notes: summary => [
    summary.binned < summary.cells ? `${formatCountOf(summary.cells - summary.binned, 'cell')} ${summary.cells - summary.binned === 1 ? 'has' : 'have'} no pseudotime and ${summary.cells - summary.binned === 1 ? 'is' : 'are'} left out.` : null,
    summary.weighted < summary.binned ? `${formatCountOf(summary.binned - summary.weighted, 'cell')} with a pseudotime ${summary.binned - summary.weighted === 1 ? 'weighs' : 'weigh'} nothing in any lineage.` : null,
    summary.non_finite > 0 ? nonFiniteSentence(summary.non_finite) : null,
  ].filter(sentence => sentence !== null),
  diagnostics: [{ id: 'trends', title: 'Gene trends', plot: 'gene-heatmap', reads: { elements: ['trends', 'strength', 'peak'] } }],
  describe: () => 'Fitted gene trends',
  sentence: (params, outcome, quote = PLAIN_QUOTE) => {
    const along = typeof params.pseudotime === 'string' ? ` along ${quote.bare(params.pseudotime)}` : '';
    const made = typeof outcome?.genes === 'number' ? `: ${formatCountOf(outcome.genes, featureNoun(params))}${markedWords(params.genes, quote)}` : '';
    return `Computed gene trends${along}${lineagesWords(params.lineages, quote)}${matrixWords(params.matrix, quote)}${cellsWords(params.cells, quote)}${made}`;
  },
  code: (params, read = {}) => {
    const { before, data, layer, layerName } = matrixCode(params, read);
    const { genes: mask, first, marks } = selectionCode(params.use_mask === false ? null : params.genes ?? 'highly_variable', read.genes, data);
    const lines = [...first, ...before, ...marks];
    // A recipe names the values it resolved: counts are normalised and log1p taken first, of the matrix read.
    if (params.values === 'lognorm') {
      lines.push(...loggedValuesCode(params, data, layer));
    }
    const genes = mask === null ? data : `${data}[:, ${data}.var[${pythonLiteral(mask)}]]`;
    // A cell with no pseudotime (scanpy's is infinite where the root reaches no cell) is on no trend.
    const time = pseudotimeCode(params, read, data);
    lines.push(...time.before, `trends_of = ${genes}[np.isfinite(${data}.obs[${pythonLiteral(time.key)}])].copy()`);
    const lineages = Array.isArray(params.lineages) ? params.lineages : [ONE_LINEAGE];
    if (lineages.length === 1 && lineages[0] === ONE_LINEAGE) {
      // One lineage of every cell: Palantir reads a lineage's cells from a mask.
      lines.push(`trends_of.obsm["branch_masks"] = pd.DataFrame({"${ONE_LINEAGE}": True}, index=trends_of.obs_names)`);
    } else {
      lines.push(`palantir.presults.select_branch_cells(${['trends_of', ...fatesArguments(time.key)].join(', ')})`);
    }
    if (params.n_bins !== undefined && (params.n_bins !== USUAL_BINS || params.span !== USUAL_SPAN)) {
      lines.push(`# Cellucid smooths each trend over ${params.n_bins} bins of the pseudotime with a span of ${params.span}; Palantir's Gaussian process takes neither`);
    }
    const args = ['trends_of', `pseudo_time_key=${pythonLiteral(time.key)}`];
    if (layerName !== null) args.push(`expression_key=${pythonLiteral(layerName)}`);
    lines.push(`palantir.presults.compute_gene_trends(${args.join(', ')})`);
    return lines.join('\n');
  },
  cite: [
    { text: 'Setty, M. et al. Characterization of cell fate probabilities in single-cell data with Palantir. Nat. Biotechnol. 37, 451-460 (2019).', doi: '10.1038/s41587-019-0068-4' },
    { text: 'Cleveland, W. S. Robust locally weighted regression and smoothing scatterplots. J. Am. Stat. Assoc. 74, 829-836 (1979).', doi: '10.1080/01621459.1979.10481038' },
    CLR_CITE,
  ],
  differsFromReference: [
    'A trend is each bin\'s mean expression smoothed by a local linear regression over the bins (weighed by their cells), not a Gaussian process fitted to every cell (Palantir\'s mellon) or a GAM.',
    'It follows the values the analyses test (counts normalized and log1p taken), not MAGIC-imputed values.',
    'A lineage of a Palantir pseudotime weighs every cell by its fate probability, as Palantir\'s GAM trends do, where its Gaussian-process trends keep the cells of a lineage\'s mask; each lineage\'s trend ends where its own cells (a fate above 0.7) end.',
    'Any numeric field may be the pseudotime; one with no fates is one lineage, all, of every cell.',
    'It writes each gene\'s trend strength (the share of its variation the trend explains) and peak, which Palantir does not.',
    'The result is the same in every browser and on any number of cores.',
  ],
});
