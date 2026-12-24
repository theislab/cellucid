/**
 * @fileoverview The method `label-agreement`: how well two labelings of the
 * same cells agree (scikit-learn's adjusted Rand index and normalised mutual
 * information, and which category of the reference matches which of the
 * labeling), each cell flagged where its reference category is its
 * category's match. Its words; its numbers are
 * `../kernels/label-agreement.js`.
 *
 * @module app/compute/methods/label-agreement
 */

import { PLAIN_QUOTE } from '../../actions/targets/names.js';
import { countNoun, formatCountOf, formatSignificant } from '../../../utils/format-units.js';
import { cellsWords, defineMethod, pythonLiteral } from './define-method.js';
import { cellsCode } from './lines.js';

/** The name of a labeling a usual key is made of before it is chosen. */
const UNNAMED = 'labels';

/** The usual key of an agreement (`leiden_vs_cell_type_agreement`), of the two labelings a recipe names. */
const keyOf = params => `${typeof params.labels === 'string' ? params.labels : UNNAMED}_vs_${typeof params.reference === 'string' ? params.reference : 'reference'}_agreement`;

export const LABEL_AGREEMENT_METHOD = defineMethod({
  id: 'label-agreement',
  family: 'clustering',
  scanpy: null,
  reference: () => ({ package: 'sklearn', function: 'metrics.adjusted_rand_score' }),
  title: 'agreement',
  does: 'how well two labelings of the same cells agree: the adjusted Rand index, the normalized mutual information, each category\'s match and each cell\'s agreement',
  writes: 'obs <labels>_vs_<reference>_agreement, uns <labels>_vs_<reference>_agreement',
  tip: 'Compares two labelings of the same cells, a clustering against cell types, two annotations: the adjusted Rand index and the normalized mutual information say how alike they are (1 the same grouping, about 0 no more than chance), each category of the first is matched to a category of the reference, and each cell is flagged where its reference category is its category\'s match. Color by the flag to see where two annotations disagree.',
  options: [
    {
      key: 'labels', kind: 'labeling', required: true, label: 'Labeling', default: null, scanpy: null,
      defaultText: 'Not chosen: a labeling is needed',
      means: 'The categorical obs key compared and matched (scikit-learn\'s labels_pred); required.',
      help: 'The labeling compared: clusters, an annotation. Each of its categories is matched to a category of the reference.',
    },
    {
      key: 'reference', kind: 'labeling', required: true, label: 'Reference', default: null, scanpy: null,
      defaultText: 'Not chosen: a labeling is needed',
      means: 'The categorical obs key it is compared against (scikit-learn\'s labels_true); required.',
      help: 'The labeling it is compared against: cell types, an earlier annotation. The scores are symmetric; the matching gives each category of Labeling one of the reference\'s.',
    },
    {
      key: 'matching', kind: 'select', label: 'Matching', default: 'one-to-one', scanpy: null,
      choices: [{ value: 'one-to-one', label: 'One to one' }, { value: 'majority', label: 'Majority' }],
      help: 'How the categories are matched. One to one: each category of the reference matches at most one category of Labeling, those that together hold the most cells (Kuhn and Munkres), so splitting a cell type into clusters costs. Majority: each category of Labeling takes the reference\'s category most of its cells hold, so a clustering finer than the reference is not counted against.',
    },
  ],
  inputs: [
    { role: 'labels', kind: 'labeling', option: 'labels' },
    { role: 'reference', kind: 'labeling', option: 'reference' },
  ],
  outputs: [
    { role: 'agreement', structure: 'obs.flags', final: true },
    { role: 'record', structure: 'uns.record', final: true },
  ],
  name: {
    form: 'set',
    keys: { agreement: { from: keyOf }, record: { from: keyOf } },
  },
  refusals: {
    'no-cell-of-both': ({ cells }) => `None of the cells here (${formatCountOf(cells, 'cell')}) has both labels, so there is nothing to compare: choose another labeling, or other cells (Cells).`,
    'one-group': ({ cells }) => `The ${formatCountOf(cells, 'cell')} with both labels ${countNoun(cells, 'is', 'are')} of one category of each, so the scores would be 1 whatever the labels are: choose labelings of two categories or more, or more cells (Cells).`,
  },
  recorded: {},
  summary: [
    { key: 'cells', label: 'Cells with both labels', type: 'integer' },
    { key: 'ari', label: 'ARI', type: 'number' },
    { key: 'nmi', label: 'NMI', type: 'number' },
    { key: 'matched_cells', label: 'Cells that agree', type: 'integer' },
    { key: 'agreeing', label: 'Share of the cells that agree', type: 'number' },
    { key: 'pairs', label: 'Categories matched', type: 'integer' },
    { key: 'labels_alone', label: 'Cells with a label but no reference', type: 'integer' },
    { key: 'reference_alone', label: 'Cells with a reference but no label', type: 'integer' },
  ],
  notes: summary => {
    const alone = summary.labels_alone + summary.reference_alone;
    return [
      alone > 0 ? `${formatCountOf(alone, 'cell')} ${countNoun(alone, 'lacks', 'lack')} one of the two labels: ${countNoun(alone, 'it is', 'they are')} in no score, and ${countNoun(alone, 'its', 'their')} flag is missing.` : null,
    ].filter(note => note !== null);
  },
  // The record holds the matching as a table (each category, its match, the contingency), which `compute.result` answers.
  diagnostics: [],
  describe: () => 'Compared labelings',
  sentence: (params, outcome, quote = PLAIN_QUOTE) => {
    const which = typeof params.labels === 'string' && typeof params.reference === 'string' ? ` of ${quote.bare(params.labels)} with ${quote.bare(params.reference)}` : '';
    const made = typeof outcome?.ari === 'number' ? `: ARI ${formatSignificant(outcome.ari)}, NMI ${formatSignificant(outcome.nmi)}` : '';
    return `Compared the labelings${which}${cellsWords(params.cells, quote)}${made}`;
  },
  // scikit-learn's two scores of the cells with both labels, and scipy's assignment (or each row's largest) on the table.
  code: (params, read = {}) => {
    const { before, data } = cellsCode(params.cells);
    const labels = read.labels?.key ?? params.labels ?? UNNAMED;
    const reference = read.reference?.key ?? params.reference ?? 'reference';
    const key = typeof params.key_added === 'string' ? `${keyOf({ labels, reference })}_${params.key_added}` : keyOf({ labels, reference });
    const match = params.matching === 'majority'
      ? ['rows = np.flatnonzero(table.sum(axis=1) > 0)', 'cols = table[rows].argmax(axis=1)']
      : ['import scipy.optimize', 'rows, cols = scipy.optimize.linear_sum_assignment(table, maximize=True)'];
    return [
      ...before,
      'import sklearn.metrics',
      `labels = ${data}.obs[${pythonLiteral(labels)}].cat`,
      `reference = ${data}.obs[${pythonLiteral(reference)}].cat`,
      'l, r = labels.codes.to_numpy(), reference.codes.to_numpy()',
      'both = (l >= 0) & (r >= 0)',
      'ari = sklearn.metrics.adjusted_rand_score(r[both], l[both])',
      'nmi = sklearn.metrics.normalized_mutual_info_score(r[both], l[both])',
      'table = np.zeros((len(labels.categories), len(reference.categories)), dtype=np.int64)',
      'np.add.at(table, (l[both], r[both]), 1)',
      ...match,
      'match = np.full(len(labels.categories), -1)',
      'held = table[rows, cols] > 0',
      'match[rows[held]] = cols[held]',
      'agree = both & (match[np.maximum(l, 0)] == r)',
      `${data}.obs[${pythonLiteral(key)}] = pd.array(np.where(both, agree, None), dtype="boolean")`,
      `${data}.uns[${pythonLiteral(key)}] = {"ari": ari, "nmi": nmi, "matching": ${pythonLiteral(params.matching ?? 'one-to-one')}, "categories": list(labels.categories.astype(str)), "matched": [str(reference.categories[c]) if c >= 0 else "" for c in match], "matched_cells": int(agree.sum()), "cells": int(both.sum()), "contingency": table}`,
    ].join('\n');
  },
  cite: [
    { text: 'Hubert, L. & Arabie, P. Comparing partitions. J. Classif. 2, 193-218 (1985).', doi: '10.1007/BF01908075' },
    { text: 'Vinh, N. X., Epps, J. & Bailey, J. Information theoretic measures for clusterings comparison: variants, properties, normalization and correction for chance. J. Mach. Learn. Res. 11, 2837-2854 (2010).', doi: '10.5555/1756006.1953024' },
    { text: 'Kuhn, H. W. The Hungarian method for the assignment problem. Nav. Res. Logist. Q. 2, 83-97 (1955).', doi: '10.1002/nav.3800020109', when: params => params.matching !== 'majority' },
  ],
  differsFromReference: [
    'It is no function of scanpy: its lines compute the same with scikit-learn\'s two scores and scipy\'s assignment.',
    'The adjusted Rand index and the normalized mutual information are scikit-learn\'s, the same bits, of the cells with both labels; a cell with one of them only is in neither score and its flag is missing.',
    'Among assignments of the same total of cells, one to one takes the one its fixed order finds, a tie to the smaller category; scipy\'s may pair another of equal total.',
    'A category matched to one it shares no cell with has no match.',
    'The result is the same in every browser and on any number of cores.',
  ],
});
