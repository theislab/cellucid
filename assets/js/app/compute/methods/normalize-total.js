/**
 * @fileoverview The method `normalize-total`: each cell's size factor, as
 * scanpy's `pp.normalize_total` keeps it under `key_added`, written as a
 * field (never a normalized layer). Its words; its numbers are
 * `../kernels/normalize-total.js`.
 *
 * @module app/compute/methods/normalize-total
 */

import { PLAIN_QUOTE } from '../../actions/targets/names.js';
import { PLACES } from '../../../words/place-names.js';
import { countNoun, formatCount, formatCountOf } from '../../../utils/format-units.js';
import { cellsWords, defineMethod, matrixWords, normalizedWords, pythonLiteral, targetSumArgument } from './define-method.js';
import { matrixCode } from './lines.js';
import { ESTIMATED_RECORDED, MATRIX_OPTION, VALUES_PLACE } from './shared.js';

/** The name a result is written under unless another is given: the obs column a SingleCellExperiment's size factors are read into (`data/anndata/transcode/sce.js`). */
const USUAL_NAME = 'size_factor';

/** The share of a cell's total over which a gene is highly expressed, unless said: scanpy's. */
const USUAL_MAX_FRACTION = 0.05;

export const NORMALIZE_TOTAL = defineMethod({
  id: 'normalize-total',
  version: 2,
  family: 'prepare',
  scanpy: 'pp.normalize_total',
  title: 'size factors',
  does: 'each cell\'s size factor: its total count over the Expression values target',
  writes: 'obs size_factor',
  tip: `Each cell's size factor: its total count divided by the total every cell is normalized to (the ${PLACES.expressionValues.name} target, 10,000 or the median). A cell's counts divided by its factor are its normalized values. Color by it to see which cells were sequenced deeper, or hand it to a model that takes size factors. Highly expressed genes can be left out of the totals, so a few genes do not set a cell's factor.`,
  options: [
    {
      key: 'exclude_highly_expressed', kind: 'boolean', label: 'Leave out highly expressed genes', default: false, scanpy: 'exclude_highly_expressed',
      means: 'Leave out of each cell\'s total the genes that hold more than max_fraction of some cell\'s total.',
      help: 'Leave out of each cell\'s total the genes that hold more than a share of some cell\'s counts, so a few very highly expressed genes do not set the factors (Weinreb et al., 2018). The genes left out are counted in the result.',
    },
    {
      key: 'max_fraction', kind: 'number', min: 0, max: 1, label: 'Share of a cell', default: USUAL_MAX_FRACTION, advanced: true, scanpy: 'max_fraction',
      when: params => params.exclude_highly_expressed === true,
      help: 'A gene is highly expressed, and left out, when its count in at least one cell is more than this share of that cell\'s total over every gene.',
    },
    MATRIX_OPTION,
  ],
  inputs: [{ role: 'matrix', kind: 'expression', option: 'matrix' }],
  outputs: [{ role: 'size_factor', structure: 'obs.numbers', final: true }],
  name: {
    form: 'named',
    base: () => USUAL_NAME,
    keys: base => ({ size_factor: base }),
  },
  refusals: {
    'no-totals': ({ cells }) => `None of the cells here (${formatCountOf(cells, 'cell')}) has a count in the genes it is normalized by: choose another matrix or other cells (Cells), or, where highly expressed genes are left out, raise Share of a cell.`,
    'matrix-not-finite': ({ count }) => `${formatCountOf(count, 'value')} of the matrix ${countNoun(count, 'is', 'are')} missing (not a number), so the genes of ${countNoun(count, 'its cell', 'their cells')} do not add up to a total count: choose another matrix.`,
  },
  recorded: {
    values: 'Values',
    target_sum: 'Normalized to',
    ...ESTIMATED_RECORDED,
  },
  summary: [
    { key: 'cells', label: 'Cells', type: 'integer' },
    { key: 'zero_cells', label: 'Cells with no counts', type: 'integer' },
    { key: 'excluded_genes', label: 'Highly expressed genes left out', type: 'integer', when: params => params.exclude_highly_expressed === true },
    { key: 'counts', label: 'Read counts', type: 'boolean' },
  ],
  notes: summary => [
    summary.zero_cells > 0 ? `${formatCountOf(summary.zero_cells, 'cell')} ${countNoun(summary.zero_cells, 'has', 'have')} no counts${summary.excluded_genes > 0 ? ' outside the genes left out' : ''}: ${summary.zero_cells === 1 ? 'its' : 'their'} factor is 0.` : null,
    summary.counts === false ? `The matrix holds values that are not counts: the factors are of its values as stored, and ${VALUES_PLACE} does not normalize such a matrix.` : null,
  ].filter(sentence => sentence !== null),
  diagnostics: [{ id: 'distributions', title: 'Size factor of each cell', plot: 'histogram', reads: { elements: ['size_factor'] } }],
  describe: params => `Size factors: ${typeof params.target_sum === 'number' ? formatCount(params.target_sum) : 'median'}`,
  sentence: (params, outcome, quote = PLAIN_QUOTE) => {
    const without = params.exclude_highly_expressed === true
      ? ` without the highly expressed genes${typeof outcome?.excluded_genes === 'number' ? ` (${formatCountOf(outcome.excluded_genes, 'gene')})` : ''}`
      : '';
    const made = typeof outcome?.cells === 'number' ? `: ${formatCountOf(outcome.cells, 'cell')}` : '';
    return `Computed size factors${matrixWords(params.matrix, quote)} ${normalizedWords(params.target_sum)}${without}${cellsWords(params.cells, quote)}${made}`;
  },
  code: (params, read = {}) => {
    const { before, data, layer } = matrixCode(params, read);
    const args = [data, ...targetSumArgument(params.target_sum)];
    if (params.exclude_highly_expressed === true) args.push('exclude_highly_expressed=True', `max_fraction=${params.max_fraction}`);
    // scanpy keeps the factors in obs only under a key_added it is given; it also normalizes the matrix read in place,
    // which the method never does (said in differsFromReference).
    args.push(`key_added=${pythonLiteral(params.key_added ?? USUAL_NAME)}`, ...layer);
    return [...before, `sc.pp.normalize_total(${args.join(', ')})`].join('\n');
  },
  cite: [
    { text: 'Wolf, F. A., Angerer, P. & Theis, F. J. SCANPY: large-scale single-cell gene expression data analysis. Genome Biol. 19, 15 (2018).', doi: '10.1186/s13059-017-1382-0' },
    { text: 'Weinreb, C., Wolock, S. & Klein, A. M. SPRING: a kinetic interface for visualizing high dimensional single-cell expression data. Bioinformatics 34, 1246-1248 (2018).', doi: '10.1093/bioinformatics/btx792', when: params => params.exclude_highly_expressed === true },
  ],
  differsFromReference: [
    'The target is the Expression values target (10,000, or the median of the cells\' totals it took), the total every method that normalizes and the values shown share; scanpy\'s target_sum=None is a median of its own, over the totals after the genes left out where it leaves some out, and over the cells with a count on a dense matrix only.',
    'Each cell\'s total is a float64 sum of the matrix read, ascending gene; scanpy sums in the matrix\'s type.',
    'A matrix with a missing value (not a number) is refused; scanpy gives such a cell no factor.',
    'A gene is highly expressed by its count against each cell\'s float64 total; scanpy compares against a float32 total on a sparse matrix.',
    'The factor is written as a field only: the matrix is never rewritten, where scanpy normalizes X in place.',
    'A cell outside the cells it is computed on has no value.',
    'The result is the same in every browser and on any number of cores.',
  ],
});
