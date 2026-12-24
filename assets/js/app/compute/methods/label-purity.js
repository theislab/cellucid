/**
 * @fileoverview The method `label-purity`: how cleanly a labeling's
 * categories keep to themselves in a neighbor graph, each cell's share of
 * its neighbours' weight that holds its own category. Its words; its
 * numbers are `../kernels/label-purity.js`.
 *
 * @module app/compute/methods/label-purity
 */

import { PLAIN_QUOTE } from '../../actions/targets/names.js';
import { portableElementName } from '../../../data/anndata/write/names.js';
import { countNoun, formatCountOf, formatSignificant } from '../../../utils/format-units.js';
import { cellsWords, defineMethod, pythonLiteral } from './define-method.js';
import { cellsCode } from './lines.js';
import { GRAPH_INPUT, LABELING_REFUSALS, graphOption, graphWords } from './shared.js';

/** The name of a labeling a usual name is made of before the labeling is known (an Automatic one not yet read). */
const UNNAMED_LABELS = 'labels';

/** The usual name of a purity (`cell_type_purity`), as a store can hold it. */
const usualName = params => portableElementName(`${typeof params.labels === 'string' ? params.labels : UNNAMED_LABELS}_purity`, new Set());

/** The purity under which a cell is counted on a boundary, unless said. */
const USUAL_BOUNDARY = 0.5;

export const LABEL_PURITY_METHOD = defineMethod({
  id: 'label-purity',
  family: 'quality',
  scanpy: null,
  // No package computes it as one function: its lines sum the graph's weights by category with NumPy.
  reference: () => ({ package: 'numpy', function: 'bincount' }),
  title: 'label purity',
  does: 'each cell\'s share of its neighbors\' weight in the neighbor graph that holds its own category of a labeling',
  writes: 'obs <labels>_purity',
  tip: 'How cleanly a labeling\'s categories keep to themselves in the neighbor graph: for each cell, the weight of its neighbors of its own category over the weight of its neighbors of any category. 1 is a cell among its own kind; a low value is a cell on a boundary, or among cells another category holds, where a label may be wrong or a category not one population. A neighbor with no category counts in neither.',
  options: [
    {
      key: 'labels', kind: 'labeling', automatic: 'cluster', label: 'Labeling', default: null, scanpy: null,
      defaultText: 'A clustering, else the first categorical field',
      means: 'The categorical obs key whose categories are judged (null: a clustering by its name, else the first categorical field).',
      help: 'The categorical field whose categories are judged: cell types, clusters. Left to Automatic, a clustering by its name (leiden, clusters, …), else the first categorical field.',
    },
    {
      key: 'boundary', kind: 'number', min: 0, max: 1, label: 'Boundary under', default: USUAL_BOUNDARY, advanced: true, scanpy: null,
      help: 'The purity under which a cell is counted as on a boundary in the numbers and the table by category. The values written do not depend on it.',
    },
    graphOption(null),
  ],
  inputs: [
    // Purity is of a labeling's categories: a run reads one, found by its name or named.
    { role: 'labels', kind: 'labeling', option: 'labels', none: null },
    GRAPH_INPUT,
  ],
  outputs: [{ role: 'purity', structure: 'obs.numbers', final: true }],
  name: {
    form: 'named',
    base: usualName,
    keys: base => ({ purity: base }),
  },
  refusals: {
    ...LABELING_REFUSALS,
    'no-labels': () => 'Label purity is of the categories of a labeling, and this dataset has no categorical field to read: compute clusters first (Leiden), or name one under Labeling.',
  },
  recorded: {},
  summary: [
    { key: 'cells', label: 'Cells with a purity', type: 'integer' },
    { key: 'labelled', label: 'Cells of a category', type: 'integer' },
    { key: 'alone', label: 'Cells of a category with no neighbor of one', type: 'integer' },
    { key: 'mean', label: 'Mean purity', type: 'number' },
    { key: 'boundary', label: 'Cells on a boundary', type: 'integer' },
  ],
  notes: summary => {
    const notes = [];
    if (summary.alone > 0) {
      notes.push(`${formatCountOf(summary.alone, 'cell')} of a category ${countNoun(summary.alone, 'has', 'have')} no neighbor of any category in the graph, so no purity.`);
    }
    return notes;
  },
  // Each category's purity: which categories are clean, which mixed with others (`compute.result`'s table by category).
  diagnostics: [{ id: 'by-group', title: 'Purity by category', plot: 'boxplot', reads: { elements: ['purity'], inputs: ['labels'] } }],
  describe: (params, outcome, quote = PLAIN_QUOTE) => (typeof params.labels === 'string' ? `Purity of ${quote.bare(params.labels)}` : 'Computed label purity'),
  sentence: (params, outcome, quote = PLAIN_QUOTE) => {
    const labels = typeof params.labels === 'string' ? ` of ${quote.bare(params.labels)}` : '';
    const made = typeof outcome?.mean === 'number' ? `: mean ${formatSignificant(outcome.mean)}, ${formatCountOf(outcome.boundary, 'cell')} under ${formatSignificant(params.boundary)}` : '';
    return `Computed the label purity${labels}${graphWords(params, outcome, quote, { lead: 'among' })}${cellsWords(params.cells, quote)}${made}`;
  },
  // The two sums of each row in the graph's stored order, as the program sums them: the same bits.
  code: (params, read = {}) => {
    const { before, data } = cellsCode(params.cells);
    const labels = read.labels?.key ?? params.labels ?? 'leiden';
    const graph = read.graph?.key ?? params.graph ?? 'connectivities';
    const key = params.key_added ?? usualName({ labels });
    return [
      ...before,
      `graph = ${data}.obsp[${pythonLiteral(graph)}].tocoo()`,
      'off = graph.row != graph.col',
      'row, col, weight = graph.row[off], graph.col[off], graph.data[off].astype(np.float64)',
      `codes = ${data}.obs[${pythonLiteral(labels)}].cat.codes.to_numpy()`,
      'known = codes[col] >= 0',
      `same = np.bincount(row, weights=weight * (known & (codes[col] == codes[row])), minlength=${data}.n_obs)`,
      `total = np.bincount(row, weights=weight * known, minlength=${data}.n_obs)`,
      'with np.errstate(invalid="ignore", divide="ignore"):',
      `    ${data}.obs[${pythonLiteral(key)}] = np.where((codes >= 0) & (total > 0), same / total, np.nan).astype(np.float32)`,
      ...(params.boundary === undefined || params.boundary === USUAL_BOUNDARY ? [] : [`int((${data}.obs[${pythonLiteral(key)}] < ${params.boundary}).sum())  # cells on a boundary`]),
    ].join('\n');
  },
  cite: [
    // How well a labeling's categories keep to themselves among each cell's nearest cells, as data integration is judged.
    { text: 'Luecken, M. D. et al. Benchmarking atlas-level data integration in single-cell genomics. Nat. Methods 19, 41-50 (2022).', doi: '10.1038/s41592-021-01336-8' },
  ],
  differsFromReference: [
    'It is no function of scanpy or another package: its lines in NumPy compute the same numbers, the same bits.',
    'A cell of no category, and one whose neighbors have none, has NaN as its purity; a neighbor of no category counts in neither sum.',
    'The purity is float32, its two sums float64 in the graph\'s stored order.',
    'The result is the same in every browser and on any number of cores.',
  ],
});
