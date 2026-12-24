/**
 * @fileoverview The method `neighborhood-enrichment`: which cell types lie
 * beside which in a tissue more, or less, than chance, as squidpy's
 * `gr.nhood_enrichment`. Its words; its numbers are
 * `../kernels/neighborhood-enrichment.js`.
 *
 * @module app/compute/methods/neighborhood-enrichment
 */

import { PLAIN_QUOTE } from '../../actions/targets/names.js';
import { countNoun, formatCountOf } from '../../../utils/format-units.js';
import { cellsWords, defineMethod, pythonLiteral } from './define-method.js';
import { cellsCode } from './lines.js';
import { graphWords } from './shared.js';
import { SQUIDPY_CITE, TISSUE_GRAPH_INPUT, TISSUE_GRAPH_OPTION, TISSUE_INPUTS, TISSUE_OPTIONS, TISSUE_REFUSALS, TISSUE_REFUSAL_LINES, TISSUE_TYPES_OPTION, sectionCode, sectionsWords, tissueGraphCode } from './tissue.js';

/** The shuffles the lines ask squidpy for: enough that its z is within a few percent of the one over all of them. */
const SHUFFLES = 10000;

export const NEIGHBORHOOD_ENRICHMENT_METHOD = defineMethod({
  id: 'neighborhood-enrichment',
  family: 'tissue',
  scanpy: null,
  reference: () => ({ package: 'squidpy', function: 'gr.nhood_enrichment' }),
  title: 'neighborhood enrichment',
  lineTitle: 'neighborhoods',
  does: 'which cell types lie beside which in a tissue more, or less, than chance',
  writes: 'uns <groupby>_nhood_enrichment',
  tip: 'Counts how often a cell of one type lies beside a cell of another, and compares it with the same cells and places with the types dealt out at random within each section. It says who lives beside whom: a niche, a layer, a tumor and its rim. Cells of one section are no replicates, so its z grows with their number: read the log2 ratio for how strong, and compare conditions a section at a time.',
  options: [
    ...TISSUE_OPTIONS.slice(0, 2),
    TISSUE_TYPES_OPTION,
    TISSUE_GRAPH_OPTION,
  ],
  inputs: [
    ...TISSUE_INPUTS.slice(1),
    { role: 'groupby', kind: 'labeling', option: 'groupby', none: null },
    TISSUE_GRAPH_INPUT,
  ],
  outputs: [{ role: 'enrichment', structure: 'uns.pairs', final: true, by: 'groupby' }],
  name: { form: 'set', keys: { enrichment: { from: params => `${params.groupby}_nhood_enrichment` } } },
  refusals: {
    'needs-section': TISSUE_REFUSALS['needs-section'],
    'one-type': ({ cells, types }) => (types === 0
      ? 'None of the cells here is in a category of the cell types and in a section: choose another field (Cell types), another section field (Section), or other cells (Cells).'
      : `${cells === 1 ? 'The 1 cell' : `All ${formatCountOf(cells, 'cell')}`} with a type and a section ${countNoun(cells, 'is', 'are')} of one type, and there is no other to lie beside: choose another field (Cell types), or more cells (Cells).`),
    'no-typed-edge': ({ cells, across }) => `None of the ${formatCountOf(cells, 'cell')} with a type has a neighbor with one in its own section${across > 0 ? `: ${across === 1 ? 'the 1 edge' : `all ${formatCountOf(across, 'edge')}`} of the graph ${countNoun(across, 'joins', 'join')} two sections` : ''}. Run Tissue neighbors first, with this section field, or choose other cells (Cells).`,
  },
  refusalLines: {
    'needs-section': TISSUE_REFUSAL_LINES['needs-section'],
    'one-type': ({ types }) => (types === 0 ? 'No cell has a type' : 'Only one cell type'),
    'no-typed-edge': () => 'No two typed cells are neighbors',
  },
  recorded: {},
  summary: [
    { key: 'cells', label: 'Cells with a type', type: 'integer' },
    { key: 'types', label: 'Cell types', type: 'integer' },
    { key: 'edges', label: 'Edges counted', type: 'integer' },
    { key: 'sections', label: 'Sections', type: 'integer' },
    { key: 'across', label: 'Edges between sections, left out', type: 'integer' },
  ],
  notes: summary => (summary.across > 0
    ? [`${formatCountOf(summary.across, 'edge')} of the graph ${countNoun(summary.across, 'joins two sections and is', 'join two sections and are')} not counted: the graph was made without these sections.`] : []),
  diagnostics: [{ id: 'type-pairs', title: 'Who lies beside whom', plot: 'gene-heatmap', reads: { elements: ['enrichment'], summary: ['sections'] } }],
  describe: () => 'Neighborhood enrichment',
  answer: (_params, outcome) => (typeof outcome.types !== 'number' ? null : [
    formatCountOf(outcome.types, 'type'), ...(outcome.sections > 1 ? [formatCountOf(outcome.sections, 'section')] : []),
  ].join(' · ')),
  sentence: (params, outcome, quote = PLAIN_QUOTE) => {
    const of = typeof params.groupby === 'string' ? `the categories of ${quote.bare(params.groupby)}` : 'the cell types';
    const made = typeof outcome?.edges === 'number' ? `: ${formatCountOf(outcome.edges, 'edge')} between ${formatCountOf(outcome.types, 'type')}` : '';
    return `Compared how often ${of} lie side by side with chance${graphWords(params, outcome, quote, { lead: 'over' })}${sectionsWords(params, quote)}${cellsWords(params.cells, quote)}${made}`;
  },
  code: (params, read = {}) => {
    const { before, data } = cellsCode(params.cells);
    const sections = sectionCode(params, read, data);
    const types = read.groupby?.key ?? params.groupby ?? 'cell_type';
    const graph = tissueGraphCode(params, read, data);
    const args = [data, `cluster_key=${pythonLiteral(types)}`, ...sections.args, ...graph.args, `n_perms=${SHUFFLES}`];
    return [...before, ...sections.before, ...graph.before, `sq.gr.nhood_enrichment(${args.join(', ')})`].join('\n');
  },
  cite: [
    SQUIDPY_CITE,
    { text: 'Moran, P. A. P. The interpretation of statistical maps. J. R. Stat. Soc. B 10, 243-251 (1948).', doi: '10.1111/j.2517-6161.1948.tb00012.x' },
  ],
  differsFromReference: [
    'The mean and the spread of the shuffles are those over every way of dealing the types out, from a formula: squidpy estimates them from its shuffles (n_perms), and its z nears this one as they grow.',
    'The record holds the mean, the spread, the log2 ratio of the count to the mean, the sections that can tell a pair and those in which it lies together more than chance, and the cells of each type besides squidpy\'s zscore and count.',
    'A cell with no type or no section is left out with its edges, and so is an edge between two sections; squidpy refuses the first and counts the last.',
    'The result is the same in every browser and on any number of cores.',
  ],
});
