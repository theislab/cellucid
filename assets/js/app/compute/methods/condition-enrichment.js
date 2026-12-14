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
import { formatCountOf, formatSignificant } from '../../../utils/format-units.js';
import { CONDITION_ENRICHMENT_KERNEL, testsSamples } from '../kernels/condition-enrichment.js';
import { cellsWords, defineMethod } from './define-method.js';
import { SEED_OPTION } from './shared.js';

/** The neighbors condition enrichment makes first and reads: miloR's `buildGraph(k = 30)`, each cell and its 30 nearest others. */
const NEIGHBORS_NAME = 'condition_enrichment_neighbors';
const MILO_NEIGHBORS = 31;

/** The keys' stems, after the condition field. */
const STEM = '_enrichment';

/** An R string. */
const rString = value => JSON.stringify(String(value));

/** The condition compared, in a step's sentence: "stim against ctrl (condition)"; categories of another count, as they are named. */
const comparedWords = (condition, quote) => (condition.categories.length === 2
  ? `${quote.bare(String(condition.categories[1]))} against ${quote.bare(String(condition.categories[0]))} (${quote.bare(condition.field)})`
  : `${condition.categories.map(category => quote.bare(String(category))).join(', ')} (${quote.bare(condition.field)})`);

export const CONDITION_ENRICHMENT = defineMethod({
  id: 'condition-enrichment',
  family: 'conditions',
  scanpy: null,
  // Milo's test across samples; with none, its neighbourhoods, whose log-ratio the lines then take.
  reference: params => (params.sample_key === false ? { package: 'miloR', function: 'makeNhoods' } : { package: 'miloR', function: 'testNhoods' }),
  title: 'enrichment',
  does: 'where in the neighbor graph the cells of one condition are more or fewer than another\'s, across samples (Milo)',
  writes: 'obs <condition>_enrichment_logfc, <condition>_enrichment_significant; uns <condition>_enrichment, <condition>_enrichment_index',
  tip: 'Finds the parts of the neighbor graph where a condition\'s cells are more (or fewer) than its share: Milo\'s neighborhoods of the graph, their cells counted by sample, each tested across the samples of the two conditions, then corrected for testing many that overlap. Each cell gets the mean log fold change of its neighborhoods, and is significant where most of them are. Name the sample field, so the test is of samples and not of cells; with no samples, only each neighborhood\'s log-ratio of the two conditions is given.',
  options: [
    {
      key: 'condition', kind: 'categories', required: true, label: 'Condition', default: null, scanpy: null,
      defaultText: 'Not chosen: a condition field and two of its categories',
      means: '{ field, categories: [reference, test] }: the condition field and the two categories compared, the reference first, then the test; required.',
      help: 'The field of the conditions and the two compared: the first is the reference, the second the test, so a log fold change over 0 is more of the test\'s cells there. Every other category\'s samples are left out.',
    },
    {
      key: 'sample_key', kind: 'labeling', required: true, explicitNone: { label: 'No samples', means: 'the cells are not grouped by sample: each neighborhood\'s log-ratio of the two conditions, with no test' },
      label: 'Sample field', default: null, scanpy: 'sample',
      defaultText: 'Not chosen: a sample field is needed',
      means: 'The sample field (a categorical obs key), or false for no samples (the log-ratio alone); required.',
      help: 'The field that says which sample each cell is of. The test is of samples: each neighborhood\'s cells counted by sample and compared across the samples of the two conditions, so each sample holds one condition. No samples gives each neighborhood\'s log-ratio of the two conditions, with no test.',
    },
    {
      key: 'covariate', kind: 'labeling', automatic: 'none', label: 'Covariate', default: null, advanced: true, scanpy: null,
      defaultText: 'None',
      means: 'A categorical obs key of the samples the test accounts for beside the condition (null: none).',
      help: 'A field of the samples the test accounts for beside the condition: the batch, the donor\'s sex. Each sample holds one value of it.',
    },
    {
      key: 'prop', kind: 'number', above: 0, max: 1, label: 'Share sampled', default: 0.1, advanced: true, scanpy: 'prop',
      help: 'The share of the cells drawn as the neighborhoods\' first cells, each then moved to the cell nearest the median of its nearest neighbors. Milo advises 0.1, or 0.05 to 0.2 for many cells.',
    },
    {
      key: 'alpha', kind: 'number', above: 0, max: 1, label: 'Significance', default: 0.1, scanpy: null,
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
    { role: 'samples', kind: 'labeling', option: 'sample_key' },
    { role: 'covariate', kind: 'labeling', option: 'covariate', none: 'no covariate' },
  ],
  outputs: [
    { role: 'logfc', structure: 'obs.numbers', final: true },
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
  kernel: CONDITION_ENRICHMENT_KERNEL,
  refusals: {
    'needs-condition': () => 'Condition enrichment compares two categories of a condition field: choose the field and its two categories, the reference first.',
    'two-conditions': ({ field, named }) => `Condition enrichment compares two categories of ${quoteName(field)}, the reference and the test, and ${formatCountOf(named, 'category', 'categories')} ${named === 1 ? 'is' : 'are'} named.`,
    'needs-samples': () => 'The test is of samples: choose the sample field, or No samples for each neighborhood\'s log-ratio alone.',
    'no-distances': () => 'Condition enrichment weighs each neighborhood by its distances, and the graph named holds none beside it: leave Neighbors to Automatic, or name a neighbors result\'s graph.',
    'same-field': ({ field }) => `${quoteName(field)} is named twice: the condition, the samples and the covariate are three fields.`,
    'covariate-no-samples': ({ covariate }) => `The covariate ${quoteName(covariate)} is of samples, and No samples is chosen: name the sample field, or leave the covariate to None.`,
    'sample-two-conditions': ({ sample, field }, read) => `The design is of samples, and the sample ${sampleName(read, sample)} holds cells of two categories of ${quoteName(field)}: each sample is of one condition.`,
    'sample-two-covariates': ({ sample, covariate }, read) => `The design is of samples, and the sample ${sampleName(read, sample)} holds cells of two values of ${quoteName(covariate)}: each sample holds one.`,
    'sample-no-covariate': ({ sample, covariate }, read) => `The design is of samples, and the sample ${sampleName(read, sample)} holds cells of no value of ${quoteName(covariate)}.`,
    'design-confounded': ({ covariate, field }) => `The covariate ${quoteName(covariate)} decides the condition of ${quoteName(field)} across the samples: the test cannot tell them apart. Leave the covariate to None.`,
    'side-empty': ({ field, category }) => `No cell of ${quoteName(category)} (${quoteName(field)}) is among these cells.`,
    'neighbourhoods-too-few': ({ neighbourhoods, least }) => `${formatCountOf(neighbourhoods, 'neighborhood')} ${neighbourhoods === 1 ? 'was' : 'were'} made, and a test reads at least ${least}: draw a larger share, or run on more cells.`,
    'samples-too-few': ({ side, samples, least }) => `The ${side} condition has ${formatCountOf(samples, 'sample')} with cells here, and a test compares at least ${least} on each side.`,
    'tmm-not-counts': () => 'The neighborhoods\' counts are not whole numbers of cells.',
    'tmm-library-not-positive': () => 'A sample has no cell in any neighborhood.',
    'dispersion-no-rows': ({ least }) => `No neighborhood holds ${formatCountOf(least, 'cell')} or more across the samples tested, the least edgeR estimates a dispersion from: draw a larger share, or run on more cells.`,
    'limma-no-prior-variance': () => 'No neighborhood has a residual degree of freedom: the design needs more samples than its columns.',
  },
  recorded: { dimensions: 'Columns of the latent the neighborhoods are refined in' },
  summary: [
    { key: 'cells', label: 'Cells', type: 'integer' },
    { key: 'nhoods', label: 'Neighborhoods', type: 'integer' },
    { key: 'mean_size', label: 'Cells a neighborhood, on average', type: 'number' },
    { key: 'cells_counted', label: 'Cells in a neighborhood with a change', type: 'integer' },
    { key: 'tested', label: 'Neighborhoods tested', type: 'integer', when: testsSamples },
    { key: 'samples', label: 'Samples tested', type: 'integer', when: testsSamples },
    { key: 'test_samples', label: 'Samples of the test condition', type: 'integer', when: testsSamples },
    { key: 'reference_samples', label: 'Samples of the reference condition', type: 'integer', when: testsSamples },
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
  sentence: (params, outcome, quote = PLAIN_QUOTE) => {
    const compared = params.condition === null || params.condition === undefined ? '' : ` of ${comparedWords(params.condition, quote)}`;
    const by = typeof params.sample_key === 'string' ? ` by ${quote.bare(params.sample_key)}` : params.sample_key === false ? ', no samples' : '';
    const made = typeof outcome?.nhoods === 'number'
      ? `: ${formatCountOf(outcome.nhoods, 'neighborhood')}${typeof outcome.nhoods_up === 'number' ? `, ${formatCountOf(outcome.nhoods_up + outcome.nhoods_down, 'significant')}` : ''}` : '';
    return `Computed condition enrichment${compared}${by}${cellsWords(params.cells, quote)}${made}`;
  },
  // miloR's documented workflow at the recipe's options, of the latent its own neighbors were made from.
  code: (params, read = {}) => {
    const condition = params.condition ?? { field: 'condition', categories: ['reference', 'test'] };
    const rep = read.rep?.key ?? params.use_rep ?? 'X_pca';
    const d = read.rep?.columns?.[1] ?? params.n_pcs ?? params.dimensions ?? 'ncol(reducedDim(sce, rep))';
    const [reference, test] = condition.categories.map(rString);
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
    const covariate = typeof params.covariate === 'string' ? params.covariate : null;
    const fields = [sample, ...(covariate === null ? [] : [covariate]), condition.field];
    lines.push(
      `milo <- miloR::countCells(milo, meta.data = as.data.frame(colData(milo)), sample = ${rString(sample)})`,
      `milo <- miloR::calcNhoodDistance(milo, d = ${d}, reduced.dim = rep)`,
      `design <- unique(as.data.frame(colData(milo))[, c(${fields.map(rString).join(', ')})])`,
      `design <- design[design[[${rString(condition.field)}]] %in% c(${reference}, ${test}), ]`,
      `design[[${rString(condition.field)}]] <- factor(design[[${rString(condition.field)}]], levels = c(${reference}, ${test}))`,
      `rownames(design) <- design[[${rString(sample)}]]`,
      '# Cellucid fits edgeR\'s quasi-likelihood test as testNhoods does (estimateDisp, glmQLFit(robust = TRUE) in its edgeR 3 form, glmQLFTest)',
      `res <- miloR::testNhoods(milo, design = ~ ${covariate === null ? '' : `${covariate} + `}${condition.field}, design.df = design, reduced.dim = rep, fdr.weighting = "k-distance")`,
    );
    return lines.join('\n');
  },
  cite: [
    { text: 'Dann, E., Henderson, N. C., Teichmann, S. A., Morgan, M. D. & Marioni, J. C. Differential abundance testing on single-cell data using k-nearest neighbor graphs. Nat. Biotechnol. 40, 245-253 (2022).', doi: '10.1038/s41587-021-01033-z' },
    { text: 'Lun, A. T. L., Chen, Y. & Smyth, G. K. It\'s DE-licious: a recipe for differential expression analyses of RNA-seq experiments using quasi-likelihood methods in edgeR. Methods Mol. Biol. 1418, 391-416 (2016).', doi: '10.1007/978-1-4939-3578-9_19', when: testsSamples },
  ],
  differsFromReference: [
    'Each neighborhood\'s counts are tested by edgeR\'s quasi-likelihood test as miloR runs it, and on the same neighborhoods its numbers are miloR\'s; with a covariate in the design the fits are Levenberg\'s, as edgeR\'s are, whose stopping points no description fixes, so there they agree with edgeR\'s to about one part in a thousand.',
    'The neighborhoods\' first cells are drawn by Cellucid\'s own seeded stream, a draw of each cell\'s own, not R\'s: as many, other cells, so the neighborhoods are another sample of the same kind.',
    'Each drawn cell moves to the cell nearest the median of its nearest neighbors, as miloR\'s refinement does; Cellucid seeks that cell among the drawn cell, its neighbors and theirs, where miloR searches every cell; on the draws measured the two differ about once in 100,000.',
    'Its neighborhoods are rows of the symmetric neighbor graph it makes first (each cell and its 30 nearest others, the union both ways), the kth distance of each the largest of its first cell\'s distances, as pertpy\'s.',
    'Each cell\'s change is the mean log fold change of the neighborhoods holding it, and it is significant where more than half of them have a spatial FDR under the significance; miloR leaves its results by neighborhood.',
    'With no sample field it gives each neighborhood\'s smoothed log-ratio of the two conditions\' shares, with no test; miloR needs samples.',
    'A sample of two conditions, or of two values of the covariate, is refused; the samples of every other condition are left out of the design, as pertpy\'s.',
    'The result is the same in every browser and on any number of cores.',
  ],
});

/**
 * A sample as a refusal names it: by its category where the run read the
 * field (`read`), else by its place among the field's categories (a plan's
 * refusal, made of the codes alone).
 */
function sampleName(read, sample) {
  const categories = read?.samples?.codes?.categories;
  return Array.isArray(categories) && categories[sample] !== undefined ? quoteName(categories[sample]) : `in the field's category ${sample + 1}`;
}
