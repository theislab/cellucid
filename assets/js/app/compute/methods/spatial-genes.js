/**
 * @fileoverview The method `spatial-genes`: which genes follow the tissue,
 * by Moran's I, as squidpy's `gr.spatial_autocorr`. Its words; its numbers
 * are `../kernels/spatial-genes.js`.
 *
 * @module app/compute/methods/spatial-genes
 */

import { PLAIN_QUOTE } from '../../actions/targets/names.js';
import { countNoun, formatCount, formatCountOf } from '../../../utils/format-units.js';
import { cellsWords, defineMethod, matrixWords, pythonLiteral } from './define-method.js';
import { matrixCode, selectionCode } from './lines.js';
import { CLR_CITE, SCORE_VALUES_OPTION, MAPPED_MATRIX_OPTION, PROTEIN_REFUSALS, TOTALS_REFUSALS, featureNoun, graphWords, scoreValuesCode, scoreValuesSaid } from './shared.js';
import { SQUIDPY_CITE, TISSUE_GRAPH_INPUT, TISSUE_GRAPH_OPTION, TISSUE_INPUTS, TISSUE_OPTIONS, TISSUE_REFUSALS, TISSUE_REFUSAL_LINES, sectionCode, sectionsWords, tissueGraphCode } from './tissue.js';

/** The least cells a gene is in to be scored: squidpy's tutorials filter their genes by as many. */
const USUAL_MIN_CELLS = 10;

/** The columns of the genes it writes, each with the column of squidpy's table it is. */
const KEYS = Object.freeze({ score: 'moranI', p_value: 'moranI_pval_norm', adjusted: 'moranI_pval_norm_fdr_bh' });
const SQUIDPY_COLUMNS = Object.freeze({ score: 'I', p_value: 'pval_norm', adjusted: 'pval_norm_fdr_bh' });

/** The layer the lines hold the values in once each section's mean is taken from them. */
const CENTERED = 'centered';

/** The share of the genes past which a p-value tells none of them apart. */
const NEARLY_EVERY = 0.5;

export const SPATIAL_GENES_METHOD = defineMethod({
  id: 'spatial-genes',
  family: 'tissue',
  scanpy: null,
  reference: () => ({ package: 'squidpy', function: 'gr.spatial_autocorr' }),
  title: 'spatially variable genes',
  lineTitle: 'spatial genes',
  does: 'which genes follow the tissue: Moran\'s I of every gene',
  writes: 'var moranI, var moranI_pval_norm, var moranI_pval_norm_fdr_bh',
  tip: 'Scores each gene by how alike neighboring cells are in it (Moran\'s I): near 1 it follows the tissue in layers or patches, near 0 it is scattered, below 0 neighbors differ. Each section is compared with its own mean, so a gene that only differs between sections does not score. A cell type that lies together makes its markers score: they say where it is, not what the place does to a cell.',
  options: [
    { ...TISSUE_OPTIONS[0], scanpy: null },
    TISSUE_OPTIONS[1],
    {
      key: 'use_mask', kind: 'boolean', label: 'Only the selected genes', default: false, scanpy: null,
      help: 'Score only the genes a gene selection marks (highly variable genes). Off, every gene of the matrix is scored: a gene of few cells that lie together is often not among the most variable.',
    },
    {
      key: 'genes', kind: 'genes', label: 'Gene selection', default: null, scanpy: null, when: params => params.use_mask === true,
      defaultText: 'The newest gene selection, else the mapped one',
      means: 'A boolean var column of the matrix\'s gene axis (null: the newest computed gene selection, else the data mapping\'s highly variable genes).',
      help: 'The true/false column of the genes scored. Left to Automatic, the gene selection computed last on this matrix\'s genes, else the highly variable genes the data mapping names; with neither, one is computed first, and of a panel of proteins every one but its isotype controls is scored.',
    },
    SCORE_VALUES_OPTION,
    MAPPED_MATRIX_OPTION,
    {
      key: 'min_cells', kind: 'number', integer: true, min: 0, label: 'Least cells of a gene', default: USUAL_MIN_CELLS, advanced: true, scanpy: null,
      help: 'A gene with a value in fewer of the cells has no score: two or three cells that happen to be neighbors would put it at the top. 0 scores every gene that varies.',
    },
    TISSUE_GRAPH_OPTION,
  ],
  inputs: [
    { role: 'matrix', kind: 'expression', option: 'matrix' },
    { role: 'genes', kind: 'genes', option: 'genes', makes: { method: 'highly-variable-genes', output: 'highly_variable', pass: ['cells'] } },
    ...TISSUE_INPUTS.slice(1),
    TISSUE_GRAPH_INPUT,
  ],
  outputs: [
    { role: 'score', structure: 'var.ranking', final: true },
    { role: 'p_value', structure: 'var.numbers', final: true },
    { role: 'adjusted', structure: 'var.numbers', final: true },
  ],
  name: { form: 'set', keys: KEYS },
  refusals: {
    'needs-section': TISSUE_REFUSALS['needs-section'],
    ...TOTALS_REFUSALS,
    ...PROTEIN_REFUSALS,
    'needs-counts': () => 'Normalized values are made from counts, and this matrix holds values that are not counts: score them as stored, or choose a matrix of counts.',
    'no-genes': () => 'The gene selection marks no gene, so there is none to score: choose another, or turn Only the selected genes off.',
    'no-section-edge': ({ cells, across }) => `None of the cells here (${formatCountOf(cells, 'cell')}) has a neighbor in its own section${across > 0 ? `: ${across === 1 ? 'the 1 edge' : `all ${formatCountOf(across, 'edge')}`} of the graph ${countNoun(across, 'joins', 'join')} two sections` : ''}. Run Tissue neighbors first, with this section field, or choose other cells (Cells).`,
    'no-gene-scored': ({ genes, few, constant, nonFinite }) => `None of the ${formatCountOf(genes, 'gene')} can be scored: ${[
      few > 0 ? `${formatCount(few)} in fewer cells than asked (Least cells of a gene)` : null,
      constant > 0 ? `${formatCount(constant)} with one value in each section` : null,
      nonFinite > 0 ? `${formatCount(nonFinite)} with a value that is not finite` : null,
    ].filter(part => part !== null).join(', ')}. Lower Least cells of a gene, or choose another matrix or other cells (Cells).`,
  },
  refusalLines: {
    'needs-section': TISSUE_REFUSAL_LINES['needs-section'],
    'no-section-edge': () => 'No two cells are neighbors',
    'no-gene-scored': () => 'No gene can be scored',
  },
  recorded: {
    target_sum: 'Normalized to',
    totals: 'Cell totals',
  },
  summary: [
    { key: 'cells', label: 'Cells', type: 'integer' },
    { key: 'genes', label: 'Genes scored', type: 'integer' },
    { key: 'patterned', label: 'Genes that follow the tissue (adjusted p below 0.05)', type: 'integer' },
    { key: 'few', label: 'Genes in too few cells', type: 'integer' },
    { key: 'constant', label: 'Genes of one value in each section', type: 'integer' },
    { key: 'non_finite', label: 'Genes with a value that is not finite', type: 'integer' },
    { key: 'edges', label: 'Edges counted', type: 'integer' },
    { key: 'sections', label: 'Sections', type: 'integer' },
    { key: 'across', label: 'Edges between sections, left out', type: 'integer' },
  ],
  ranked: () => ({ flag: null, by: ['score'], order: ['descending'] }),
  notes: summary => [
    summary.patterned > NEARLY_EVERY * summary.genes ? `${formatCount(summary.patterned)} of the ${formatCountOf(summary.genes, 'gene')} differ from chance: with this many cells nearly every gene does, so read the order, not the p.` : null,
    summary.across > 0 ? `${formatCountOf(summary.across, 'edge')} of the graph ${countNoun(summary.across, 'joins two sections and is', 'join two sections and are')} not counted: the graph was made without these sections.` : null,
  ].filter(sentence => sentence !== null),
  diagnostics: [{ id: 'gene-ranking', title: 'Genes that follow the tissue', plot: 'barplot', reads: { elements: ['score', 'p_value', 'adjusted'], ranked: true } }],
  describe: () => 'Spatially variable genes',
  answer: (_params, outcome) => (typeof outcome.genes !== 'number' ? null : [
    formatCountOf(outcome.genes, 'gene'), ...(outcome.sections > 1 ? [formatCountOf(outcome.sections, 'section')] : []),
  ].join(' · ')),
  sentence: (params, outcome, quote = PLAIN_QUOTE) => {
    const made = typeof outcome?.genes === 'number' ? `: ${formatCountOf(outcome.genes, featureNoun(params))}` : '';
    return `Scored how each gene follows the tissue (Moran's I)${scoreValuesSaid(params)}${matrixWords(params.matrix, quote)}${graphWords(params, outcome, quote, { lead: 'over' })}${sectionsWords(params, quote)}${cellsWords(params.cells, quote)}${made}`;
  },
  code: (params, read = {}) => {
    const { before, data, layer } = matrixCode(params, read);
    const sections = sectionCode(params, read, data);
    const graph = tissueGraphCode(params, read, data);
    const { genes: mask, first, marks } = selectionCode(params.use_mask === true ? params.genes ?? 'highly_variable' : null, read.genes, data);
    const least = params.min_cells ?? USUAL_MIN_CELLS;
    const values = layer.length === 0 ? `${data}.X` : `${data}.layers[${layer[0].slice('layer='.length)}]`;
    const kept = [
      ...(least > 0 ? [`(np.asarray((${values} != 0).sum(axis=0)).ravel() >= ${least})`] : []),
      ...(mask === null ? [] : [`${data}.var[${pythonLiteral(mask)}].to_numpy(bool)`]),
    ];
    const lines = [
      ...first, ...before, ...marks, ...scoreValuesCode(params, data, layer), ...sections.before, ...graph.before,
      `genes = list(${data}.var_names${kept.length === 0 ? '' : `[${kept.join(' & ')}]`})`,
    ];
    let of = layer;
    if (sections.column !== null) {
      // Each section's own mean taken first: squidpy then takes the mean of what is left, 0.
      lines.push(
        `values = sc.get.obs_df(${[data, 'genes', ...layer].join(', ')})`,
        `centered = values - values.groupby(${data}.obs[${pythonLiteral(sections.column)}].to_numpy()).transform("mean")`,
        `${data}.layers[${pythonLiteral(CENTERED)}] = centered.reindex(columns=${data}.var_names, fill_value=0).to_numpy()`,
      );
      of = [`layer=${pythonLiteral(CENTERED)}`];
    }
    lines.push(
      `sq.gr.spatial_autocorr(${[data, 'mode="moran"', 'genes=genes', ...graph.args, ...of].join(', ')})`,
      ...Object.entries(SQUIDPY_COLUMNS).map(([role, column]) => `${data}.var[${pythonLiteral(KEYS[role])}] = ${data}.uns["moranI"][${pythonLiteral(column)}]`),
    );
    return lines.join('\n');
  },
  cite: [
    SQUIDPY_CITE,
    { text: 'Moran, P. A. P. Notes on continuous stochastic phenomena. Biometrika 37, 17-23 (1950).', doi: '10.1093/biomet/37.1-2.17' },
    CLR_CITE,
  ],
  differsFromReference: [
    'Each section is compared with its own mean, and chance is of values drawn about each section\'s own mean: squidpy takes one mean over every section together, so a gene that only differs between them scores there. With one section the two are the same numbers.',
    'The scores are columns of var, in the genes\' order; squidpy writes a table in uns, sorted by the score.',
    'Every gene of the matrix is scored unless a selection is asked for; squidpy scores the highly variable genes where var has them.',
    'A gene with a value in too few cells has no score (Least cells of a gene), nor has one with a value that is not finite.',
    'A cell with no section is left out with its edges, and so is an edge between two sections.',
    'Automatic values of a matrix of counts are normalized and log1p taken; squidpy reads the matrix as stored.',
    'The result is the same in every browser and on any number of cores.',
  ],
});
