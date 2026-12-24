/**
 * @fileoverview The method `condition-enrichment`: where in the neighbor
 * graph the cells of one condition are more or fewer than those of another,
 * across samples, by Milo (Dann et al. 2022), as miloR's `testNhoods`. Its
 * words; its numbers are `../kernels/condition-enrichment.js`.
 *
 * Its neighbourhoods are of neighbors of its own
 * (`condition_enrichment_neighbors`, Milo's 30 other cells: 31 as scanpy
 * counts them), a neighbors step the run makes first where there are none
 * and reads again where there are.
 *
 * @module app/compute/methods/condition-enrichment
 */

import { PLAIN_QUOTE, quoteName } from '../../actions/targets/names.js';
import { formatCount, formatCountOf, formatNames, formatSignificant } from '../../../utils/format-units.js';
import { againstReference, endsOver } from '../../../words/over-reference.js';
import { DESIGN_SENTENCES, designLeftOutWords, withoutValueSaid } from '../../analysis/stats/sample-design-words.js';
import { cellsWords, defineMethod } from './define-method.js';
import { rCategory, rString } from './lines.js';
import { SEED_OPTION, graphWords } from './shared.js';
import { testsSamples } from '../kernels/facts/condition-enrichment.js';

/** The neighbors condition enrichment makes first and reads: miloR's `buildGraph(k = 30)`, each cell and its 30 nearest others. */
const NEIGHBORS_NAME = 'condition_enrichment_neighbors';
const MILO_NEIGHBORS = 31;

/** The spatial FDR under which a neighborhood is significant, unless said. */
const USUAL_ALPHA = 0.1;

/** The keys' stems, after the condition field. */
const STEM = '_enrichment';

/** Whether a recipe compares the conditions within each sample that has both. */
const pairsSamples = params => testsSamples(params) && params.paired === true;

/** Whether a recipe adjusts the test for fields of the samples. */
const adjusts = params => testsSamples(params) && (params.covariates ?? []).length > 0;
/** A field's name in an R formula: in backticks where it is no name R reads bare. */
const rName = field => (/^(?:[A-Za-z]|\.(?!\d))[\w.]*$/.test(field) ? field : `\`${field.replace(/[\\`]/g, '\\$&')}\``);

/** The condition compared, in a step's sentence: "stim against ctrl (condition)". */
const comparedWords = ({ field, reference, test }, quote) => `${againstReference(quote.bare(test), quote.bare(reference))} (${quote.bare(field)})`;

export const CONDITION_ENRICHMENT = defineMethod({
  id: 'condition-enrichment',
  family: 'conditions',
  scanpy: null,
  // Milo's test across samples; with none, its neighbourhoods, whose log-ratio the lines then take.
  reference: params => (params.sample_key === false ? { package: 'miloR', function: 'makeNhoods' } : { package: 'miloR', function: 'testNhoods' }),
  title: 'enrichment',
  does: 'where in the neighbor graph the cells of one condition are more or fewer than another\'s, across samples (Milo)',
  writes: 'obs <condition>_enrichment_logfc, <condition>_enrichment_significant; uns <condition>_enrichment, <condition>_enrichment_index',
  version: 3,
  tip: 'Finds the parts of the neighbor graph where a condition\'s cells are more (or fewer) than its share: Milo\'s neighborhoods of the graph, their cells counted by sample, each tested across the samples of the two conditions, then corrected for testing many that overlap. Each cell gets the mean log fold change of its neighborhoods, and is significant where most of them are. Name the sample field, so the test is of samples and not of cells; a sample with cells of both conditions, such as a donor who gave both organs, can be compared within itself. With no samples, only each neighborhood\'s log-ratio of the two conditions is given.',
  options: [
    {
      key: 'condition', kind: 'comparison', required: true, label: 'Condition', default: null, scanpy: null,
      defaultText: 'Not chosen: a condition field and two of its categories',
      means: '{ field, reference, test }: the condition field and the two of its categories compared; a log fold change over 0 is more of the test; required.',
      help: 'The field of the conditions and the two compared. A log fold change over 0 is more of the Test\'s cells there, under 0 more of the Reference\'s. Every other category\'s samples are left out.',
    },
    {
      key: 'sample_key', kind: 'labeling', required: true, explicitNone: { label: 'No samples', means: 'the cells are not grouped by sample: each neighborhood\'s log-ratio of the two conditions, with no test' },
      label: 'Sample field', default: null, scanpy: 'sample',
      defaultText: 'Not chosen: a sample field is needed',
      means: 'The sample field (a categorical obs key), or false for no samples (the log-ratio alone); required.',
      help: 'The field that says which sample each cell is of. The test is of samples: each neighborhood\'s cells counted by sample and compared across the samples of the two conditions. A sample with cells of both conditions counts as two, one of each. No samples gives each neighborhood\'s log-ratio of the two conditions, with no test.',
    },
    {
      key: 'paired', kind: 'boolean', label: 'Pair samples', default: false, scanpy: null,
      means: 'true: the conditions are compared within each sample that has cells of both (a donor who gave two organs; at least 2 such), ~ sample + condition, and the other samples are left out; samples_in_both in the result counts them. false: such a sample counts as two.',
      help: 'Compare the conditions within each sample that has cells in both, such as two organs of one donor. Samples with one condition are left out.',
      when: testsSamples,
    },
    {
      key: 'covariates', kind: 'labelings', numbers: true, automatic: 'none', label: 'Adjust for', default: null, advanced: true, scanpy: null,
      defaultText: 'None',
      means: 'obs keys of the samples the test accounts for beside the condition, categorical or numeric, each a term of its design (null: none). A sample with no value of one is left out, and so is a field that says nothing more.',
      help: 'Fields of the samples that change the cells\' numbers beside the condition: batch, sex, age. Each becomes a term of the test\'s model, a category or a number. Each sample holds one value of a field, or one in each condition. A sample with no value of one is left out, and so is a field that says nothing the pairs or the other fields do not: the result says which.',
    },
    {
      key: 'prop', kind: 'number', above: 0, max: 1, label: 'Share sampled', default: 0.1, advanced: true, scanpy: 'prop',
      help: 'The share of the cells drawn as the neighborhoods\' first cells, each then moved to the cell nearest the median of its nearest neighbors. Milo advises 0.1, or 0.05 to 0.2 for many cells.',
    },
    {
      key: 'alpha', kind: 'number', above: 0, max: 1, label: 'Significance', default: USUAL_ALPHA, scanpy: null,
      help: 'The spatial FDR under which a neighborhood is significant. A cell is significant where more than half its neighborhoods are.',
    },
    {
      key: 'graph', kind: 'graph', label: 'Neighbors', default: null, advanced: true, scanpy: null,
      defaultText: 'Its own neighbors, computed first',
      means: 'The obsp graph with distances (null: its own, condition_enrichment_neighbors, computed first).',
      help: 'The neighbors whose rows are the neighborhoods, with their distances. Left to Automatic, its own (condition_enrichment_neighbors, each cell and its 30 nearest others, as Milo builds its graph), computed first and reused.',
    },
    {
      key: 'use_rep', kind: 'latent', label: 'Latent space', default: null, advanced: true, scanpy: 'reduced_dims',
      defaultText: 'The mapped latent space, else the best ranked',
      means: 'The obsm latent space its own neighbors are computed in and its neighborhoods refined in (null: the mapped one, else the best ranked).',
      help: 'The obsm array its own neighbors are computed in, and in which each drawn cell is moved to the cell nearest its neighbors\' median. Left to Automatic, the latent space the data mapping names, else the best one by name.',
    },
    {
      key: 'n_pcs', kind: 'number', integer: true, min: 1, nullable: true, label: 'Columns used', default: null, advanced: true, scanpy: 'd',
      defaultText: 'All columns',
      means: 'The latent\'s first columns (null: all).',
      help: 'Compare cells in the first columns of the latent space only, where its own neighbors are computed. Left blank, every column is used.',
    },
    {
      ...SEED_OPTION,
      help: 'The seed of the draw of the neighborhoods\' first cells, and of the search of its own neighbors. The same seed gives the same neighborhoods in every browser and on any number of cores.',
    },
  ],
  inputs: [
    // The distances first: where both are handed over, the shape holds the graph's entries, the more of the two.
    {
      role: 'distances', kind: 'graph', option: 'graph', distances: true,
      makes: { method: 'neighbors', output: 'connectivities', pass: ['cells', 'use_rep', 'n_pcs', 'random_state'], sets: () => ({ n_neighbors: MILO_NEIGHBORS, key_added: NEIGHBORS_NAME }) },
    },
    {
      role: 'graph', kind: 'graph', option: 'graph',
      makes: { method: 'neighbors', output: 'connectivities', pass: ['cells', 'use_rep', 'n_pcs', 'random_state'], sets: () => ({ n_neighbors: MILO_NEIGHBORS, key_added: NEIGHBORS_NAME }) },
    },
    // The latent space the graph was made from: each drawn cell's neighbours' median, and the cell nearest it, are taken in it.
    { role: 'rep', kind: 'latent', from: 'graph' },
    { role: 'condition', kind: 'categories', option: 'condition' },
    { role: 'samples', kind: 'labeling', option: 'sample_key', testedBetween: 'condition' },
    { role: 'covariates', kind: 'labelings', option: 'covariates', none: 'no field' },
  ],
  outputs: [
    { role: 'logfc', structure: 'obs.numbers', final: true, signed: true, ends: ({ condition }) => endsOver(condition.test, condition.reference) },
    { role: 'significant', structure: 'obs.flags', final: true, when: testsSamples, writtenWhen: 'a sample field is named' },
    { role: 'record', structure: 'uns.record', final: true },
    { role: 'index', structure: 'uns.cells', final: true },
  ],
  name: {
    form: 'set',
    // Each key under the condition field it compares; a recipe names one always.
    keys: {
      logfc: { from: params => `${params.condition?.field ?? 'condition'}${STEM}_logfc` },
      significant: { from: params => `${params.condition?.field ?? 'condition'}${STEM}_significant` },
      record: { from: params => `${params.condition?.field ?? 'condition'}${STEM}` },
      index: { from: params => `${params.condition?.field ?? 'condition'}${STEM}_index` },
    },
  },
  refusals: {
    'no-neighborhood': ({ placed, sampled }) => (placed === 0
      ? 'No cell here has finite values in the latent space, so no neighborhood can be drawn: choose another latent space, or other cells (Cells).'
      : sampled === 0
        ? `The share asked draws no cell of the ${formatCount(placed)} with finite values in the latent space: draw a larger share, or run on more cells.`
        : `No cell drawn (${formatCountOf(sampled, 'cell')}) has a neighbor at a distance over 0 in the graph, so each neighborhood would be one cell: choose another graph, or more cells (Cells).`),
    'needs-condition': () => 'Condition enrichment compares two categories of a condition field: choose the field, its reference and its test.',
    'needs-samples': () => 'The test is of samples: choose the sample field, or No samples for each neighborhood\'s log-ratio alone.',
    'no-distances': () => 'Condition enrichment weighs each neighborhood by its distances, and the graph named holds none beside it: leave Neighbors to Automatic, or name a neighbors result\'s graph.',
    'same-field': ({ field }) => `${quoteName(field)} is named twice: the condition, the samples and each field adjusted for are fields of their own.`,
    'covariates-no-samples': () => 'Adjusting is a matter of samples, and No samples is chosen: name the sample field, or leave Adjust for to None.',
    'pairs-too-few': ({ pairs, least, without }) => `Pairing compares samples with cells of both conditions, at least ${least} of them, and these cells hold ${formatCount(pairs)}: leave Pair samples off, or name the field of the donors who gave both.${withoutValueSaid(without)}`,
    'sample-two-values': ({ covariate, sample, condition }) => DESIGN_SENTENCES['field-differs']({ name: covariate, sample: condition === null ? sample : `${sample} · ${condition}`, compared: false }),
    'coefficient-not-estimable': () => 'With the samples that have no cell in any neighborhood left out, the fields adjusted for decide the condition: the test cannot tell them apart. Adjust for fewer fields, or draw a larger share.',
    'design-confounded': ({ fields, field, one }) => DESIGN_SENTENCES.confounded({ fields, compared: field, one }),
    'side-empty': ({ field, category }) => `No cell of ${quoteName(category)} (${quoteName(field)}) is among these cells.`,
    'neighbourhoods-too-few': ({ neighbourhoods, least }) => `${formatCountOf(neighbourhoods, 'neighborhood')} ${neighbourhoods === 1 ? 'was' : 'were'} made, and a test reads at least ${least}: draw a larger share, or run on more cells.`,
    'samples-too-few': ({ side, samples, least, without }) => `The ${side} condition has ${formatCountOf(samples, 'sample')} with cells here, and a test compares at least ${least} on each side.${withoutValueSaid(without)}`,
    'tmm-not-counts': () => 'The neighborhoods\' counts are not whole numbers of cells.',
    'tmm-library-not-positive': () => 'A sample has no cell in any neighborhood.',
    'dispersion-no-rows': ({ least }) => `No neighborhood holds ${formatCountOf(least, 'cell')} or more across the samples tested, the least edgeR estimates a dispersion from: draw a larger share, or run on more cells.`,
    'design-saturated': DESIGN_SENTENCES.saturated,
    'limma-no-prior-variance': () => 'No neighborhood has cells of enough samples to tell how much samples differ by chance: compare more samples, adjust for fewer fields, or run on more cells.',
  },
  refusalLines: {
    'pairs-too-few': () => 'Too few pairs',
    'samples-too-few': () => 'Too few samples',
    'design-saturated': () => 'Too few samples',
    'design-confounded': () => 'Cannot be told apart',
    'sample-two-values': () => 'It differs within a sample',
  },
  recorded: { dimensions: 'Columns of the latent the neighborhoods are refined in' },
  summary: [
    { key: 'cells', label: 'Cells', type: 'integer' },
    { key: 'nhoods', label: 'Neighborhoods', type: 'integer' },
    { key: 'mean_size', label: 'Cells a neighborhood, on average', type: 'number' },
    { key: 'cells_counted', label: 'Cells in a neighborhood with a change', type: 'integer' },
    { key: 'tested', label: 'Neighborhoods tested', type: 'integer', when: testsSamples },
    { key: 'samples', label: 'Samples tested, one in both twice', type: 'integer', when: testsSamples },
    { key: 'test_samples', label: 'Samples of the test condition', type: 'integer', when: testsSamples },
    { key: 'reference_samples', label: 'Samples of the reference condition', type: 'integer', when: testsSamples },
    { key: 'samples_in_both', label: 'Samples in both conditions', type: 'integer', when: testsSamples },
    { key: 'samples_left_out', label: 'Samples left out of the pairs', type: 'integer', when: pairsSamples },
    { key: 'samples_without_value', label: 'Samples with no value of a field adjusted for, left out', type: 'integer', when: adjusts },
    { key: 'samples_uncounted', label: 'Samples with no cell in a neighborhood', type: 'integer', when: testsSamples },
    { key: 'adjusted_for', label: 'Adjusted for', type: 'names', when: adjusts },
    { key: 'fields_left_out', label: 'Fields that say nothing more, left out', type: 'names', when: adjusts },
    { key: 'design_columns', label: 'Columns of the design', type: 'integer', when: testsSamples },
    { key: 'nhoods_up', label: 'Neighborhoods significantly more of the test', type: 'integer', when: testsSamples },
    { key: 'nhoods_down', label: 'Neighborhoods significantly fewer of the test', type: 'integer', when: testsSamples },
    { key: 'cells_significant', label: 'Cells significant', type: 'integer', when: testsSamples },
    { key: 'cells_up', label: 'Cells significantly more of the test', type: 'integer', when: testsSamples },
    { key: 'cells_down', label: 'Cells significantly fewer of the test', type: 'integer', when: testsSamples },
    { key: 'reference_cells', label: 'Cells of the reference condition', type: 'integer', when: params => !testsSamples(params) },
    { key: 'test_cells', label: 'Cells of the test condition', type: 'integer', when: params => !testsSamples(params) },
  ],
  notes: summary => {
    const notes = [];
    if (summary.tested === undefined) notes.push('No samples: each neighborhood\'s smoothed log-ratio of the two conditions\' shares, with no test and no significance.');
    const both = summary.samples_in_both ?? 0;
    const paired = `${formatCountOf(both, 'sample')} with cells of both conditions`;
    if (summary.samples_left_out > 0) notes.push(`${paired}; ${formatCountOf(summary.samples_left_out, 'other')} left out.`);
    else if (summary.samples_left_out === 0) notes.push(`${paired}, each compared within itself.`);
    else if (both > 1) notes.push(`${paired} count as two each; Pair samples compares within them.`);
    else if (both === 1) notes.push(`${paired} counts as two.`);
    notes.push(...leftOutOf(summary).map(words => `${words}.`));
    if (summary.samples_uncounted > 0) {
      notes.push(`${formatCountOf(summary.samples_uncounted, 'sample')} ${summary.samples_uncounted === 1 ? 'has' : 'have'} no cell in any neighborhood and ${summary.samples_uncounted === 1 ? 'is' : 'are'} not in the test.`);
    }
    const without = summary.cells - summary.cells_counted;
    if (without > 0) notes.push(`${formatCountOf(without, 'cell')} ${without === 1 ? 'is' : 'are'} in no neighborhood with a change: ${without === 1 ? 'its' : 'their'} change is missing.`);
    if (summary.tested !== undefined && summary.tested < summary.nhoods) {
      const untested = summary.nhoods - summary.tested;
      notes.push(`${formatCountOf(untested, 'neighborhood')} ${untested === 1 ? 'holds' : 'hold'} no cell of the samples tested and ${untested === 1 ? 'is' : 'are'} not tested.`);
    }
    return notes;
  },
  diagnostics: [
    { id: 'neighborhoods', title: 'Neighborhoods by change, the significant apart', plot: 'histogram', reads: { elements: ['record'] }, when: testsSamples },
  ],
  describe: () => 'Condition enrichment',
  // By the conditions' own names: a change over 0 is more of the test.
  answer: ({ condition: { reference, test } }, { nhoods_up: up, nhoods_down: down }) => {
    if (up === undefined) return `Over 0 is more ${test}, under 0 more ${reference}`;
    if (up + down === 0) return `No significant neighborhood, ${againstReference(test, reference)}`;
    return `Significant neighborhoods: ${formatCount(up)} more ${test}, ${formatCount(down)} fewer`;
  },
  sentence: (params, outcome, quote = PLAIN_QUOTE) => {
    const compared = params.condition === null || params.condition === undefined ? '' : ` of ${comparedWords(params.condition, quote)}`;
    const by = typeof params.sample_key === 'string' ? ` by ${quote.bare(params.sample_key)}${pairsSamples(params) ? ', paired' : ''}${adjustedWords(params, outcome, quote)}` : params.sample_key === false ? ', no samples' : '';
    const made = typeof outcome?.nhoods === 'number'
      ? `: ${formatCountOf(outcome.nhoods, 'neighborhood')}${typeof outcome.nhoods_up === 'number' ? `, ${formatCount(outcome.nhoods_up + outcome.nhoods_down)} significant at a spatial FDR of ${formatSignificant(params.alpha)}` : ''}` : '';
    return `Computed condition enrichment${compared}${graphWords(params, outcome, quote, { lead: 'over' })}${by}${cellsWords(params.cells, quote)}${made}`;
  },
  // miloR's documented workflow at the recipe's options, of the latent its own neighbors were made from.
  code: (params, read = {}, summary = {}) => {
    const condition = params.condition ?? { field: 'condition', reference: 'reference', test: 'test' };
    const rep = read.rep?.key ?? params.use_rep ?? 'X_pca';
    const d = read.rep?.columns?.[1] ?? params.n_pcs ?? params.dimensions ?? 'ncol(reducedDim(sce, rep))';
    const [reference, test] = [condition.reference, condition.test].map(rCategory);
    const lines = [
      `# sce: the dataset as a SingleCellExperiment, its latent space ${rString(rep)} as a reducedDim${params.cells === 'all' || params.cells === undefined ? '' : ', of the cells the run read'}`,
      `rep <- ${rString(rep)}`,
      'milo <- miloR::Milo(sce)',
      `milo <- miloR::buildGraph(milo, k = ${MILO_NEIGHBORS - 1}, d = ${d}, reduced.dim = rep)`,
      `milo <- miloR::makeNhoods(milo, prop = ${formatSignificant(params.prop)}, k = ${MILO_NEIGHBORS - 1}, d = ${d}, refined = TRUE, reduced_dims = rep)`,
    ];
    if (!testsSamples(params)) {
      // No samples: miloR tests across samples only; each neighborhood's smoothed log-ratio of the two conditions' cells.
      lines.push(
        `side <- colData(milo)[[${rString(condition.field)}]]`,
        `a <- Matrix::colSums(miloR::nhoods(milo)[side == ${test}, , drop = FALSE]); b <- Matrix::colSums(miloR::nhoods(milo)[side == ${reference}, , drop = FALSE])`,
        `logratio <- log2((a + 0.5) / (sum(side == ${test}, na.rm = TRUE) + 1)) - log2((b + 0.5) / (sum(side == ${reference}, na.rm = TRUE) + 1))`,
      );
      return lines.join('\n');
    }
    const sample = params.sample_key ?? 'sample';
    const covariates = params.covariates ?? [];
    const paired = pairsSamples(params);
    const fields = [sample, ...covariates, condition.field];
    // R's fits take no column that is a combination of the others: the fields the test was adjusted for alone.
    const terms = [...(paired ? [sample] : []), ...(summary.adjusted_for ?? covariates), condition.field];
    lines.push(
      '# A unit of the test: a sample\'s cells of one condition',
      `milo$unit <- paste(milo[[${rString(sample)}]], milo[[${rString(condition.field)}]])`,
      'milo <- miloR::countCells(milo, meta.data = as.data.frame(colData(milo)), sample = "unit")',
      `milo <- miloR::calcNhoodDistance(milo, d = ${d}, reduced.dim = rep)`,
      `design <- unique(as.data.frame(colData(milo), optional = TRUE)[, c(${['unit', ...fields].map(rString).join(', ')})])`,
      `design <- design[${covariates.length === 0 ? `!is.na(design[[${rString(sample)}]])` : 'complete.cases(design)'} & design[[${rString(condition.field)}]] %in% c(${reference}, ${test}), ]`,
      ...(paired ? [
        '# The samples with cells of both conditions, each a block of the design',
        `design <- design[design[[${rString(sample)}]] %in% design[[${rString(sample)}]][duplicated(design[[${rString(sample)}]])], ]`,
        `design[[${rString(sample)}]] <- factor(design[[${rString(sample)}]])`,
      ] : []),
      `design[[${rString(condition.field)}]] <- factor(design[[${rString(condition.field)}]], levels = c(${reference}, ${test}))`,
      'rownames(design) <- design$unit',
      '# Cellucid fits edgeR\'s quasi-likelihood test as testNhoods does (estimateDisp, glmQLFit(robust = TRUE) in its edgeR 3 form, glmQLFTest)',
      `res <- miloR::testNhoods(milo, design = ~ ${terms.map(rName).join(' + ')}, design.df = design, reduced.dim = rep, fdr.weighting = "k-distance")`,
      ...(params.alpha === undefined || params.alpha === USUAL_ALPHA ? [] : [`res$significant <- res$SpatialFDR < ${params.alpha}`]),
    );
    return lines.join('\n');
  },
  cite: [
    { text: 'Dann, E., Henderson, N. C., Teichmann, S. A., Morgan, M. D. & Marioni, J. C. Differential abundance testing on single-cell data using k-nearest neighbor graphs. Nat. Biotechnol. 40, 245-253 (2022).', doi: '10.1038/s41587-021-01033-z' },
    { text: 'Lun, A. T. L., Chen, Y. & Smyth, G. K. It\'s DE-licious: a recipe for differential expression analyses of RNA-seq experiments using quasi-likelihood methods in edgeR. Methods Mol. Biol. 1418, 391-416 (2016).', doi: '10.1007/978-1-4939-3578-9_19', when: testsSamples },
  ],
  differsFromReference: [
    'Each neighborhood\'s counts are tested by edgeR\'s quasi-likelihood test as miloR runs it, and on the same neighborhoods its numbers are miloR\'s; with other fields or pairs in the design each fit stops near its maximum, as edgeR\'s do, so there a log fold change is within 0.001 of edgeR\'s and a p within 0.0001. Where neighborhoods tie at the edge of what the normalization trims, the last bit of a logarithm decides in edgeR which are left out, and a sample\'s factor can differ.',
    'The neighborhoods\' first cells are drawn by Cellucid\'s own seeded stream, a draw of each cell\'s own, not R\'s: as many, other cells, so the neighborhoods are another sample of the same kind.',
    'Each drawn cell moves to the cell nearest the median of its nearest neighbors, as miloR\'s refinement does; Cellucid seeks that cell among the drawn cell, its neighbors and theirs, where miloR searches every cell; on the draws measured the two differ about once in 100,000.',
    'Its neighborhoods are rows of the symmetric neighbor graph it makes first (each cell and its 30 nearest others, the union both ways), the kth distance of each the largest of its first cell\'s distances, as pertpy\'s.',
    'Each cell\'s change is the mean log fold change of the neighborhoods holding it, and it is significant where more than half of them have a spatial FDR under the significance; miloR leaves its results by neighborhood.',
    'With no sample field it gives each neighborhood\'s smoothed log-ratio of the two conditions\' shares, with no test; miloR needs samples.',
    'A sample with cells of both conditions counts as two, one of each, as miloR\'s vignettes paste a sample and a condition into one id; paired, each such sample is a block of the design (~ sample + condition, a fixed effect as edgeR\'s and limma\'s paired designs have, not miloR\'s mixed model), and the samples of one condition are left out, where miloR would keep them in the fit.',
    'A field adjusted for that holds two values in a sample\'s cells of one condition is refused. The samples of every other condition are left out of the design, as pertpy\'s, and so are a sample with no value of a field adjusted for and one with no cell in any neighborhood. A field that says nothing the pairs or the other fields do not is left out by name, where edgeR stops at a design not of full rank.',
    'The result is the same in every browser and on any number of cores.',
  ],
});

/** What a run left out of what it was to adjust for, in the words of every test of samples (`sample-design-words.js`). */
const leftOutOf = ({ adjusted_for: adjusted, fields_left_out: saysNothing, samples_without_value: withoutValue, samples_left_out: unpaired, samples_in_both: pairs }) => (adjusted === undefined ? []
  : designLeftOutWords({ adjusted, saysNothing, withoutValue, unpaired: 0, pairs: unpaired === undefined ? 0 : pairs, kept: 0 }, [...adjusted, ...saysNothing]));

/** The fields adjusted for in a step's sentence: those asked for, and once it ran those in the model and what it left out. */
function adjustedWords({ covariates }, outcome, quote) {
  if ((covariates ?? []).length === 0) return '';
  const bare = field => quote.bare(field);
  const run = outcome?.adjusted_for === undefined ? null : { ...outcome, adjusted_for: outcome.adjusted_for.map(bare), fields_left_out: outcome.fields_left_out.map(bare) };
  const fields = run === null ? covariates.map(bare) : run.adjusted_for;
  const left = run === null ? [] : leftOutOf(run);
  return `${fields.length === 0 ? '' : `, adjusted for ${formatNames(fields)}`}${left.length === 0 ? '' : ` (${left.join('; ')})`}`;
}
