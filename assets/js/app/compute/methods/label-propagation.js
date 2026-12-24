/**
 * @fileoverview The method `label-propagation`: a labeling carried over the
 * neighbor graph to the cells that have no label, by label spreading as
 * scikit-learn's `LabelSpreading` runs it on a graph (Zhou et al. 2004),
 * with each cell's confidence. Its words; its numbers are
 * `../kernels/label-propagation.js`.
 *
 * @module app/compute/methods/label-propagation
 */

import { categoriesInSentence } from '../../actions/definitions/params.js';
import { PLAIN_QUOTE, quoteName } from '../../actions/targets/names.js';
import { portableElementName } from '../../../data/anndata/write/names.js';
import { countNoun, formatCountOf, formatSignificant } from '../../../utils/format-units.js';
import { cellsWords, defineMethod, pythonLiteral } from './define-method.js';
import { cellsCode } from './lines.js';
import { GRAPH_INPUT, GRAPH_REFUSALS, graphOption, graphWords } from './shared.js';
import { SPREADING } from '../kernels/facts/label-propagation.js';

/** The name of a labeling a usual name is made of before the labeling is known. */
const UNNAMED_LABELS = 'labels';

/** The usual name of a propagation (`cell_type_propagated`), as a store can hold it. */
const usualName = params => portableElementName(`${typeof params.labels === 'string' ? params.labels : UNNAMED_LABELS}_propagated`, new Set());

/** scikit-learn's default of how much of each step comes from the neighbors. */
const USUAL_ALPHA = 0.2;

export const LABEL_PROPAGATION = defineMethod({
  id: 'label-propagation',
  family: 'clustering',
  scanpy: null,
  reference: () => ({ package: 'sklearn', function: 'semi_supervised.LabelSpreading' }),
  title: 'propagation',
  does: 'a labeling carried over the neighbor graph to the cells with no label, with each cell\'s confidence',
  writes: 'obs <labels>_propagated, <labels>_propagated_confidence',
  tip: 'Fills in a labeling where it is missing: the labels spread over the neighbor graph from the cells that have one, step by step, each cell taking the category most of its neighborhood carries (label spreading, as scikit-learn\'s LabelSpreading). Categories that mean no label (Unknown, unassigned) can be filled as well. Each cell gets a confidence, its category\'s share of what reached it: low where categories meet.',
  options: [
    {
      key: 'labels', kind: 'labeling', required: true, label: 'Labeling', default: null, scanpy: null,
      defaultText: 'Not chosen: a labeling is needed',
      means: 'The categorical obs key carried over to the cells with no category; required.',
      help: 'The categorical field carried over: cell types annotated on some cells, labels from a reference. Its cells with no category are filled, and so are the cells of the categories named below.',
    },
    {
      key: 'unlabeled', kind: 'categories', label: 'Categories with no label', default: null, scanpy: null,
      defaultText: 'None',
      means: '{field, categories}: categories of the labels that mean no label (Unknown), whose cells are filled too (null: none).',
      help: 'Categories of the labels that mean no label (Unknown, unassigned, doublet): their cells are filled as cells with no category are, and no cell is given them.',
      check: (value, record) => (value !== null && typeof record.labels === 'string' && value.field !== record.labels
        ? `The categories with no label are of the labels carried over: choose them of ${record.labels}`
        : null),
    },
    {
      key: 'alpha', kind: 'number', above: 0, label: 'Alpha', default: USUAL_ALPHA, scanpy: null,
      check: value => (typeof value === 'number' && value >= 1 ? 'Alpha is a share under 1: at 1 no label is held' : null),
      help: 'How much of each step comes from the neighbors, the rest from the labels given: between 0 and 1, scikit-learn\'s 0.2 by default. Higher values let a cell\'s neighborhood outweigh its own label and spread the labels further.',
    },
    {
      key: 'keep_labels', kind: 'boolean', label: 'Keep the labels given', default: true, scanpy: null,
      help: 'Whether a cell that has a label keeps it. Off, every cell takes the category of largest weight, as scikit-learn\'s transduction does, so a label its neighborhood outweighs is changed: the number relabeled says how many.',
    },
    graphOption(null),
  ],
  inputs: [
    { role: 'labels', kind: 'labeling', option: 'labels' },
    { role: 'unlabeled', kind: 'categories', option: 'unlabeled', none: 'no category' },
    GRAPH_INPUT,
  ],
  outputs: [
    // Of the labeling's categories, by label: each keeps the color it was shown in.
    { role: 'labels', structure: 'obs.labels', final: true, groups: 'names', carries: 'labels' },
    { role: 'confidence', structure: 'obs.numbers', final: true },
  ],
  name: {
    form: 'named',
    base: usualName,
    keys: base => ({ labels: base, confidence: `${base}_confidence` }),
  },
  mostWhy: 'how many steps the labels take to settle',
  refusals: {
    ...GRAPH_REFUSALS,
    'one-group': ({ cells }) => `${cells === 1 ? 'Only 1 cell here has a label' : `The ${formatCountOf(cells, 'cell')} with a label all have the same one`}, so every cell reached would get it: choose a labeling of two or more, or keep a second category as a label where one is read as none.`,
    'no-labeled-cell': ({ cells }) => `None of the cells here (${formatCountOf(cells, 'cell')}) has a label to carry over (a category read as no label is none): choose another labeling, fewer categories read as no label, or other cells (Cells).`,
    'no-labels': () => 'Label propagation carries a labeling over, and none was read: name the categorical field under Labeling.',
    'unlabeled-field': ({ field, labels }) => `The categories with no label are of ${quoteName(field)}, and the labels carried over are ${quoteName(labels)}: choose them of ${quoteName(labels)}.`,
  },
  recorded: { max_iter: 'Steps at most', tol: 'Change it stops under' },
  summary: [
    { key: 'cells', label: 'Cells', type: 'integer' },
    { key: 'labelled', label: 'Cells with a label', type: 'integer' },
    { key: 'filled', label: 'Cells filled', type: 'integer' },
    { key: 'unreached', label: 'Cells no label reached', type: 'integer' },
    { key: 'relabelled', label: 'Labeled cells whose neighbors outweigh their label', type: 'integer' },
    { key: 'steps', label: 'Steps', type: 'integer' },
    { key: 'converged', label: 'Settled before the most steps', type: 'boolean' },
  ],
  notes: summary => {
    const notes = [];
    if (summary.unreached > 0) {
      notes.push(`${formatCountOf(summary.unreached, 'cell')} ${countNoun(summary.unreached, 'is', 'are')} reached by no labeled cell (no path in the graph to one), so ${countNoun(summary.unreached, 'has', 'have')} no category and no confidence.`);
    }
    if (!summary.converged && summary.steps > 0) {
      notes.push(`The labels were still moving after ${formatCountOf(summary.steps, 'step')}, the most taken: a lower alpha settles sooner.`);
    }
    return notes;
  },
  // Each category's confidence, the filled cells' as "(no group)": where the labels given are firm, and how sure the
  // filled cells are (`compute.result`'s table by category).
  diagnostics: [{ id: 'by-group', title: 'Confidence by category', plot: 'boxplot', reads: { elements: ['confidence'], inputs: ['labels'] } }],
  describe: (params, outcome, quote = PLAIN_QUOTE) => (typeof params.labels === 'string' ? `Propagated ${quote.bare(params.labels)}` : 'Propagated a labeling'),
  sentence: (params, outcome, quote = PLAIN_QUOTE) => {
    const labels = typeof params.labels === 'string' ? ` ${quote.bare(params.labels)}` : ' a labeling';
    const unlabeled = params.unlabeled === null || params.unlabeled === undefined ? '' : ` with ${categoriesInSentence(params.unlabeled.categories, quote)} read as no label`;
    const made = typeof outcome?.filled === 'number'
      ? `: ${formatCountOf(outcome.filled, 'cell')} filled in ${formatCountOf(outcome.steps, 'step')}` : '';
    return `Propagated${labels}${unlabeled} (alpha ${formatSignificant(params.alpha ?? USUAL_ALPHA)})${graphWords(params, outcome, quote, { lead: 'over' })}${cellsWords(params.cells, quote)}${made}`;
  },
  // scikit-learn's LabelSpreading handed the graph itself as its kernel, at the recipe's alpha, steps and tolerance.
  code: (params, read = {}) => {
    const { before, data } = cellsCode(params.cells);
    const labels = read.labels?.key ?? params.labels ?? 'labels';
    const graph = read.graph?.key ?? params.graph ?? 'connectivities';
    const key = params.key_added ?? usualName({ labels });
    const none = params.unlabeled?.categories ?? [];
    const lines = [
      ...before,
      'import sklearn.semi_supervised',
      `graph = ${data}.obsp[${pythonLiteral(graph)}].tocsr().astype(np.float64)`,
      'graph.setdiag(0)',
      'graph.eliminate_zeros()',
      `labels = ${data}.obs[${pythonLiteral(labels)}]`,
      `codes = labels.cat.codes.to_numpy().copy()${none.length === 0 ? '' : `\ncodes[labels.isin([${none.map(pythonLiteral).join(', ')}]).to_numpy()] = -1`}`,
      `model = sklearn.semi_supervised.LabelSpreading(kernel=lambda X, Y: graph.copy(), alpha=${params.alpha ?? USUAL_ALPHA}, max_iter=${params.max_iter ?? SPREADING.maxIter}, tol=${params.tol ?? SPREADING.tol})`,
      `model.fit(np.arange(${data}.n_obs).reshape(-1, 1), codes)`,
      'best = model.classes_[model.label_distributions_.argmax(axis=1)]',
      'reached = model.label_distributions_.sum(axis=1) > 0',
      'share = model.label_distributions_.max(axis=1)',
    ];
    if (params.keep_labels !== false) {
      lines.push('given = codes >= 0', 'best[given] = codes[given]', 'share[given] = model.label_distributions_[given, np.searchsorted(model.classes_, codes[given])]');
    }
    lines.push(
      `${data}.obs[${pythonLiteral(key)}] = pd.Categorical.from_codes(np.where(reached, best, -1), categories=labels.cat.categories).remove_categories([${none.map(pythonLiteral).join(', ')}])`,
      `${data}.obs[${pythonLiteral(`${key}_confidence`)}] = np.where(reached, share, np.nan).astype(np.float32)`,
    );
    return lines.join('\n');
  },
  cite: [
    { text: 'Zhou, D., Bousquet, O., Lal, T. N., Weston, J. & Schölkopf, B. Learning with local and global consistency. Adv. Neural Inf. Process. Syst. 16, 321-328 (2004).', doi: '10.5555/2981345.2981386' },
    { text: 'Pedregosa, F. et al. Scikit-learn: machine learning in Python. J. Mach. Learn. Res. 12, 2825-2830 (2011).', doi: '10.5555/1953048.2078195' },
  ],
  differsFromReference: [
    'It spreads over the neighbor graph as it is, handed to LabelSpreading as its kernel, not over a kernel of the cells\' positions.',
    'With Keep the labels given on, a labeled cell keeps its label and its confidence is that label\'s share; LabelSpreading\'s transduction gives it the category of largest weight.',
    'A cell no labeled cell reaches has no category and no confidence; LabelSpreading gives it the first class.',
    'Categories that mean no label are read as scikit-learn\'s -1 and are left out of the column written.',
    'The confidence is float32.',
    'The result is the same in every browser and on any number of cores.',
  ],
});
