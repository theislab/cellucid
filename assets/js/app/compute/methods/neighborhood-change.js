/**
 * @fileoverview The method `neighborhood-change`: which cell types lie
 * side by side in a tissue more in one condition than in another, tested
 * across samples. Its words; its numbers are
 * `../kernels/neighborhood-change.js`.
 *
 * It asks of two conditions what `neighborhood-enrichment` asks of one
 * tissue, over the same graph, and names the condition and the samples as
 * condition enrichment does (`./condition-enrichment.js`).
 *
 * @module app/compute/methods/neighborhood-change
 */

import { PLAIN_QUOTE, quoteName } from '../../actions/targets/names.js';
import { againstReference } from '../../../words/over-reference.js';
import { countNoun, formatCount, formatCountOf } from '../../../utils/format-units.js';
import { EXPECTED_LEAST } from '../kernels/facts/neighborhood-enrichment.js';
import { cellsWords, defineMethod } from './define-method.js';
import { rCategory, rString } from './lines.js';
import { graphWords } from './shared.js';
import { TISSUE_GRAPH_INPUT, TISSUE_GRAPH_OPTION, TISSUE_INPUTS, TISSUE_OPTIONS, TISSUE_REFUSALS, TISSUE_REFUSAL_LINES, TISSUE_TYPES_OPTION, sectionsWords } from './tissue.js';

/** The graph the lines read where none is known yet. */
const USUAL_GRAPH = 'spatial_connectivities';

/** The conditions compared, in a sentence: "old against young (age)". */
const comparedWords = ({ field, reference, test }, quote) => `${againstReference(quote.bare(test), quote.bare(reference))} (${quote.bare(field)})`;

export const NEIGHBORHOOD_CHANGE_METHOD = defineMethod({
  id: 'neighborhood-change',
  family: 'tissue',
  scanpy: null,
  // Each sample's ratios have no function of their own; the test of them has.
  reference: () => ({ package: 'limma', function: 'eBayes' }),
  title: 'neighborhood change',
  lineTitle: 'neighbor change',
  does: 'which cell types lie side by side in a tissue more in one condition than in another, across samples',
  writes: 'uns <groupby>_nhood_change',
  tip: 'Asks whether two cell types lie side by side more in one condition than in another. Each sample gives one value a pair, however many cells or sections it has: the log2 of the edges seen between the two types over those chance gives in its sections. The samples of the two conditions are compared, so cells are not counted as replicates, by a moderated t-test (limma): how much samples differ is judged for each pair with what the others say of it. The p-values are adjusted over the pairs. A type that only grows more common is no change here: chance grows with it.',
  options: [
    ...TISSUE_OPTIONS.slice(0, 2),
    TISSUE_TYPES_OPTION,
    {
      key: 'condition', kind: 'comparison', required: true, label: 'Condition', default: null, scanpy: null,
      defaultText: 'Not chosen: a condition field and two of its categories',
      means: '{ field, reference, test }: the condition field and the two of its categories compared; a difference over 0 is more of the test; required.',
      help: 'The field of the conditions and the two compared. A difference over 0 is a pair that lies together more in the Test, under 0 more in the Reference. The cells of every other category are left out.',
    },
    {
      key: 'sample_key', kind: 'labeling', required: true, label: 'Sample field', default: null, scanpy: null,
      defaultText: 'Not chosen: a sample field is needed',
      means: 'The sample field (a categorical obs key): the donors or samples the test is of; required.',
      help: 'The field that says which donor or sample each cell is of: the replicates of the test. Several sections of one donor are one sample, so choose the donors where a donor gave more than one. A sample with cells of both conditions counts as two, one of each.',
    },
    {
      key: 'paired', kind: 'boolean', label: 'Pair samples', default: false, scanpy: null,
      means: 'true: the sample is a term of the model, over the samples with cells of both conditions (at least 3; the others are left out). false: such a sample counts as two.',
      help: 'Compare the conditions within each sample that has cells in both, such as the tumor and the healthy tissue of one donor. Samples with one condition are left out.',
    },
    TISSUE_GRAPH_OPTION,
  ],
  inputs: [
    ...TISSUE_INPUTS.slice(1),
    { role: 'groupby', kind: 'labeling', option: 'groupby', none: null },
    { role: 'condition', kind: 'categories', option: 'condition' },
    { role: 'samples', kind: 'labeling', option: 'sample_key', testedBetween: 'condition' },
    TISSUE_GRAPH_INPUT,
  ],
  outputs: [{ role: 'change', structure: 'uns.pairs', final: true, by: 'groupby' }],
  name: { form: 'set', keys: { change: { from: params => `${params.groupby}_nhood_change` } } },
  refusals: {
    'needs-section': TISSUE_REFUSALS['needs-section'],
    'needs-condition': () => 'Neighborhood change compares two categories of a condition field: choose the field, its reference and its test (Condition).',
    'needs-samples': () => 'The test is of samples: choose the field that says which donor or sample each cell is of (Sample field).',
    'same-field': ({ field }) => `${quoteName(field)} is named twice: the cell types, the condition and the samples are three fields.`,
    'side-empty': ({ field, category }) => `No cell of ${quoteName(category)} (${quoteName(field)}) is among these cells: choose another category (Condition), or other cells (Cells).`,
    'samples-too-few': ({ category, samples, least }) => `${quoteName(category)} has ${formatCountOf(samples, 'sample')} with cells in a section here, and a test compares at least ${least} of each condition: choose the field of the donors or samples (Sample field), or other conditions (Condition).`,
    'pairs-too-few': ({ pairs, least }) => `Pairing compares samples with cells of both conditions, at least ${least} of them, and these cells hold ${formatCount(pairs)}: leave Pair samples off, or choose the field of the donors who gave both (Sample field).`,
    'one-type': ({ cells, types }) => (types === 0
      ? 'None of the cells of these samples is in a category of the cell types: choose another field (Cell types), or other cells (Cells).'
      : `${cells === 1 ? 'The 1 cell' : `All ${formatCountOf(cells, 'cell')}`} of these samples with a type ${countNoun(cells, 'is', 'are')} of one type, and there is no other to lie beside: choose another field (Cell types), or more cells (Cells).`),
    'no-typed-edge': ({ cells }) => `None of the ${formatCountOf(cells, 'cell')} of these samples with a type has a neighbor with one in its own section. Run Tissue neighbors first, with this section field, or choose other cells (Cells).`,
    'no-pair-tested': ({ needs, least }) => `In no pair of types does chance give at least ${formatCountOf(least, 'edge')} in ${formatCountOf(needs, 'sample')} of each condition, so none can be tested: choose broader cell types (Cell types), or more cells (Cells).`,
  },
  refusalLines: {
    'needs-section': TISSUE_REFUSAL_LINES['needs-section'],
    'needs-condition': () => 'Choose two conditions',
    'needs-samples': () => 'Choose the sample field',
    'samples-too-few': () => 'Too few samples in a condition',
    'pairs-too-few': () => 'Too few paired samples',
    'one-type': ({ types }) => (types === 0 ? 'No cell has a type' : 'Only one cell type'),
    'no-typed-edge': () => 'No two typed cells are neighbors',
    'no-pair-tested': () => 'Too few edges to test a pair',
  },
  recorded: {},
  summary: [
    { key: 'cells', label: 'Cells of the samples compared', type: 'integer' },
    { key: 'types', label: 'Cell types', type: 'integer' },
    { key: 'edges', label: 'Edges counted', type: 'integer' },
    { key: 'sections', label: 'Sections', type: 'integer' },
    { key: 'reference_samples', label: 'Samples of the reference condition', type: 'integer' },
    { key: 'test_samples', label: 'Samples of the test condition', type: 'integer' },
    { key: 'samples_in_both', label: 'Samples in both conditions', type: 'integer' },
    { key: 'samples_left_out', label: 'Samples left out of the pairs', type: 'integer', when: params => params.paired === true },
    { key: 'pairs_tested', label: 'Pairs of types tested', type: 'integer' },
    { key: 'pairs_more', label: 'Pairs significantly more together in the test', type: 'integer' },
    { key: 'pairs_less', label: 'Pairs significantly less together in the test', type: 'integer' },
  ],
  notes: summary => {
    const both = summary.samples_in_both ?? 0;
    const paired = `${formatCountOf(both, 'sample')} with cells of both conditions`;
    const notes = [];
    if (summary.samples_left_out > 0) notes.push(`${paired}; ${formatCountOf(summary.samples_left_out, 'other')} left out.`);
    else if (summary.samples_left_out === undefined && both > 0) notes.push(`${paired} ${countNoun(both, 'counts as two', 'count as two each')}; Pair samples compares within ${countNoun(both, 'it', 'them')}, where there are 3 or more.`);
    return notes;
  },
  diagnostics: [{ id: 'type-changes', title: 'Who lies together more, or less', plot: 'gene-heatmap', reads: { elements: ['change'] } }],
  describe: () => 'Neighborhood change',
  // By the conditions' own names: a difference over 0 is more of the test.
  answer: ({ condition }, { pairs_more: more, pairs_less: less }) => {
    if (typeof more !== 'number' || condition === null || condition === undefined) return null;
    const { reference, test } = condition;
    return more + less === 0 ? `No significant pair, ${againstReference(test, reference)}` : `Significant pairs in ${test}: ${formatCount(more)} more together, ${formatCount(less)} less`;
  },
  sentence: (params, outcome, quote = PLAIN_QUOTE) => {
    const of = typeof params.groupby === 'string' ? `the categories of ${quote.bare(params.groupby)}` : 'the cell types';
    const compared = params.condition === null || params.condition === undefined ? '' : `, ${comparedWords(params.condition, quote)}`;
    const by = typeof params.sample_key === 'string' ? `, across ${quote.bare(params.sample_key)}${params.paired === true ? ', paired' : ''}` : '';
    const made = typeof outcome?.pairs_tested === 'number' ? `: ${formatCount(outcome.pairs_more + outcome.pairs_less)} of ${formatCountOf(outcome.pairs_tested, 'pair')} changed` : '';
    return `Compared how often ${of} lie side by side${graphWords(params, outcome, quote, { lead: 'over' })}${sectionsWords(params, quote)}${compared}${by}${cellsWords(params.cells, quote)}${made}`;
  },
  code: (params, read = {}) => {
    const compared = params.condition ?? { field: 'condition', reference: 'reference', test: 'test' };
    const { field } = compared;
    const [reference, test] = [compared.reference, compared.test].map(rCategory);
    const of = key => `sce[[${rString(key)}]]`;
    const keyOf = (role, value) => (read[role] === undefined ? (typeof value === 'string' ? value : null) : read[role].key);
    const names = [keyOf('sections', params.section_key), keyOf('within', params.within_key)].filter(key => key !== null);
    const section = names.length === 0 ? 'factor(rep("one", ncol(sce)))' : names.length === 1 ? `factor(${of(names[0])})` : `interaction(${names.map(of).join(', ')}, drop = TRUE)`;
    const told = side => `told[, design$condition == ${side}]`;
    return [
      `# sce: the dataset as a SingleCellExperiment, its graph ${rString(read.graph?.key ?? params.graph ?? USUAL_GRAPH)} a colPair${params.cells === 'all' || params.cells === undefined ? '' : ', of the cells the run read'}`,
      `types <- factor(${of(keyOf('groupby', params.groupby) ?? 'cell_type')})`,
      `section <- ${section}`,
      `unit <- data.frame(sample = factor(${of(keyOf('samples', params.sample_key) ?? 'donor')}), condition = factor(${of(field)}, levels = c(${reference}, ${test})))`,
      'typed <- !is.na(types) & !is.na(section) & complete.cases(unit)',
      `graph <- SingleCellExperiment::colPair(sce, ${rString(read.graph?.key ?? params.graph ?? USUAL_GRAPH)}, asSparse = TRUE) != 0`,
      'is_type <- Matrix::sparseMatrix(i = which(typed), j = as.integer(types)[typed], x = 1, dims = c(ncol(sce), nlevels(types)))',
      'design <- unique(unit[typed, ])',
      'design <- droplevels(design[order(design$sample, design$condition), ])',
      ...(params.paired === true ? ['design <- droplevels(design[design$sample %in% design$sample[duplicated(design$sample)], ])'] : []),
      '# A value a pair of types and sample: log2 of the edges seen, the mean of both directions, over those chance gives in its sections',
      'ratios <- sapply(seq_len(nrow(design)), function(one) {',
      '  cells <- which(typed & unit$sample == design$sample[one] & unit$condition == design$condition[one])',
      '  seen <- chance <- matrix(0, nlevels(types), nlevels(types))',
      '  for (here in split(cells, section[cells], drop = TRUE)) {',
      '    of <- is_type[here, , drop = FALSE]',
      '    edges <- as.matrix(Matrix::crossprod(of, graph[here, here, drop = FALSE] %*% of))',
      '    n <- Matrix::colSums(of)',
      '    seen <- seen + (edges + t(edges)) / 2',
      '    chance <- chance + sum(edges) * (outer(n, n) - diag(n)) / max(1, sum(n) * (sum(n) - 1))',
      '  }',
      `  ifelse(chance >= ${EXPECTED_LEAST}, log2((seen + 0.5) / (chance + 0.5)), NA)[upper.tri(seen, diag = TRUE)]`,
      '})',
      'rownames(ratios) <- outer(levels(types), levels(types), paste, sep = " - ")[upper.tri(diag(nlevels(types)), diag = TRUE)]',
      'told <- !is.na(ratios)',
      params.paired === true
        ? `enough <- rowSums(${told(reference)} & ${told(test)}) >= 3`
        : `enough <- rowSums(${told(reference)}) >= 2 & rowSums(${told(test)}) >= 2`,
      `fit <- limma::lmFit(ratios[enough, ], model.matrix(~ ${params.paired === true ? 'sample + ' : ''}condition, design))`,
      '# The pairs that vary, their variances moderated together',
      'fit <- limma::eBayes(fit[fit$sigma > 1e-12, ], robust = TRUE, legacy = TRUE)',
      'res <- limma::topTable(fit, coef = ncol(fit), number = Inf)',
    ].join('\n');
  },
  cite: [
    { text: 'Palla, G. et al. Squidpy: a scalable framework for spatial omics analysis. Nat. Methods 19, 171-178 (2022).', doi: '10.1038/s41592-021-01358-2' },
    { text: 'Ritchie, M. E. et al. limma powers differential expression analyses for RNA-sequencing and microarray studies. Nucleic Acids Res. 43, e47 (2015).', doi: '10.1093/nar/gkv007' },
    { text: 'Phipson, B., Lee, S., Majewski, I. J., Alexander, W. S. & Smyth, G. K. Robust hyperparameter estimation protects against hypervariable genes and improves power to detect differential expression. Ann. Appl. Stat. 10, 946-963 (2016).', doi: '10.1214/16-AOAS920' },
  ],
  differsFromReference: [
    'limma gives the test (lmFit, then eBayes with robust = TRUE, by the estimator it had before 3.61), and the values tested are each sample\'s own: the log2 of the edges seen between two types, with half an edge added, over those chance gives in the sample\'s sections, with half an edge added.',
    'Two types are one pair: its edges are the mean of those from the one to the other and back, one number in a graph that joins both ways. The result holds it in both its places.',
    `A sample counts for a pair where chance gives it ${EXPECTED_LEAST} edges or more. A pair is tested with 2 samples or more of each condition, or 3 of both paired (~ sample + condition). A pair whose values do not vary has no test and no part in the variance the others share; of fewer than three that vary, each is judged by its own.`,
    'The p-values are adjusted over the pairs tested (Benjamini and Hochberg).',
    'An edge between two sections, two samples or two conditions is not counted, and a cell with no type, no section or no sample is left out with its edges.',
    'The result is the same in every browser and on any number of cores.',
  ],
});
