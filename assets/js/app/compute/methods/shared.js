/**
 * @fileoverview Options and words several methods declare the same way,
 * each written once: the seed of a method that draws random numbers, the
 * graph a method reads, the expression matrix a method reads (the counts
 * first, or the mapped matrix first), whether that matrix holds counts as a
 * form sees it (and the choices that need counts ruled out by it), the
 * values a score reads, the refusal of a run whose values were not what it
 * read them as, what a run says of the values it left out and of a library
 * file most of whose genes the data lacks, how a neighbor search that missed
 * its aim says so, the refusals of the batches a correction reads and of a perturbation screen's control, and those of cells that
 * hold nothing to compute from (no neighbor, no distance, no category).
 *
 * @module app/compute/methods/shared
 */

import { fewGenesHeld } from '../../../data/gene-overlap.js';
import { countNoun, formatCountOf, formatNames, formatPercent, formatShare, formatSignificant } from '../../../utils/format-units.js';
import { PLACES, placePath } from '../../../words/place-names.js';
import { categoriesInSentence } from '../../actions/definitions/params.js';
import { PLAIN_QUOTE, quoteName } from '../../actions/targets/names.js';
import { readsClr } from '../kernels/facts/cell-totals.js';
import { normalizeCode, normalizedWords, pythonLiteral } from './define-method.js';
import { RECALL_BAR } from '../../../numerics/facts/neighbor-search.js';

/** Where the values a person looks at are set. */
export const VALUES_PLACE = placePath(PLACES.dataMapping, PLACES.expressionValues);

/**
 * What a run says where the data holds few of the genes of the library file
 * it read (`data/gene-overlap.js` `fewGenesHeld`): `words` of the share of
 * them, null where there are enough.
 *
 * @param {number} found - Of the file's genes, those of the data
 * @param {number} genes - Of the file
 * @param {(share: string) => string} words
 * @returns {string|null}
 */
export const whereFewFound = (found, genes, words) => (fewGenesHeld(found, genes) ? words(formatShare(found, genes)) : null);

/**
 * What a neighbor search that missed what it aims for says it found, after
 * `The search found `: the mean, the hardest hundredth of the cells, or both,
 * whichever is short, and never the one that is not as if it were.
 *
 * @param {number} mean - The mean recall over the cells checked
 * @param {number|null} [hardest] - Its 1st percentile, one cell's value: null where it is withheld or not known
 * @param {string} [of]
 * @returns {string}
 */
export function recallShortWords(mean, hardest = null, of = 'the true neighbors') {
  const average = `${formatPercent(mean * 100, 1)} of ${of} on average`;
  const [aim, hardestAim] = [RECALL_BAR.mean, RECALL_BAR.firstPercentile].map(bar => formatPercent(bar * 100));
  if (mean >= RECALL_BAR.mean) {
    return hardest === null
      ? `${average}, as it aims to, but fewer than the ${hardestAim} it aims for in the hardest hundredth of the cells`
      : `${average}, as it aims to, but ${formatPercent(hardest * 100, 1)} in the hardest hundredth of the cells, where it aims for ${hardestAim}`;
  }
  return hardest === null || hardest >= RECALL_BAR.firstPercentile
    ? `${average}, where it aims for ${aim}`
    : `${average} and ${formatPercent(hardest * 100, 1)} in the hardest hundredth of the cells, where it aims for ${aim} and ${hardestAim}`;
}

/** The largest seed: the kernels mix a seed as 32 bits. */
const SEED_MOST = 0xffffffff;

/** The seed of a method's random draws (scanpy's `random_state`). */
export const SEED_OPTION = Object.freeze({
  key: 'random_state', kind: 'number', integer: true, min: 0, max: SEED_MOST, label: 'Seed', default: 0, advanced: true, scanpy: 'random_state',
  help: 'The seed of its random draws. The same seed gives the same result in every browser and on any number of cores; another seed gives another result of the same kind.',
});

/**
 * The expression matrix a method reads, of the modality the data mapping
 * names: left to Automatic, the counts by the ranked rule
 * (`app/utils/field-roles.js` `countsMatrix`), else the mapped matrix as
 * stored. One option for every method that reads the matrix, so they read
 * the same one and say so the same way.
 */
export const MATRIX_OPTION = Object.freeze({
  key: 'matrix', kind: 'expression', label: 'Matrix', default: null, advanced: true, scanpy: 'layer',
  defaultText: 'The counts, else the mapped matrix',
  means: 'X, raw or layer:<name> (null: the counts, else the mapped matrix).',
  help: 'The matrix it reads. Left to Automatic, the counts: a layer named counts, else raw, else X, the first that holds counts; with none, the matrix the data mapping shows, read as stored.',
});

/**
 * The expression matrix a method reads that computes from the values a
 * person looks at (a score of a gene list): left to Automatic, the matrix
 * the data mapping shows, of its modality. Its `automatic` says so to the
 * run's plan and to the form (`candidates.js` `matrixRead`).
 */
export const MAPPED_MATRIX_OPTION = Object.freeze({
  key: 'matrix', kind: 'expression', automatic: 'mapped', label: 'Matrix', default: null, advanced: true, scanpy: 'layer',
  defaultText: 'The mapped matrix',
  means: 'X, raw or layer:<name> (null: the matrix the data mapping shows).',
  help: 'The matrix it reads. Left to Automatic, the matrix the data mapping shows, whose genes and values the plots and the analyses read.',
});

/**
 * Whether the matrix a form's record reads holds counts, as the form's
 * context says (`matrixRead`: the matrix named, else the one Automatic
 * reads, with whether it holds counts; `candidates.js` `matrixRead`, the
 * answer a run's plan takes too). Null when the context does not say (a
 * form drawn before the data is known, a step checked without one): a run's
 * own plan decides then.
 *
 * @param {Object|undefined} context - A form's (`render-options-form.js`)
 * @param {{matrix?: string|null}} record
 * @param {'counts'|'mapped'} [automatic] - What the record's matrix left to Automatic reads (its option's `automatic`)
 * @returns {boolean|null}
 */
export function formReadsCounts(context, record, automatic = 'counts') {
  const read = context?.matrixRead?.(record.matrix ?? null, automatic) ?? null;
  return typeof read?.counts === 'boolean' ? read.counts : null;
}

/**
 * Why a choice that models counts is ruled out (`unusable`) on the matrix a
 * form's record reads (`MATRIX_OPTION`'s: the counts, else the mapped
 * matrix, when left to Automatic): it holds none. Null where it holds
 * counts, or where the form does not know.
 *
 * @param {Object|undefined} context
 * @param {{matrix?: string|null}} record
 * @returns {string|null}
 */
export function ruledOutWithoutCounts(context, record) {
  return formReadsCounts(context, record) === false ? 'needs counts' : null;
}

/** As `ruledOutWithoutCounts`, of a record whose matrix left to Automatic is the mapped one (`MAPPED_MATRIX_OPTION`). */
function mappedWithoutCounts(context, record) {
  return formReadsCounts(context, record, 'mapped') === false ? 'needs counts' : null;
}

/**
 * The values a score reads, of the matrix it reads: Automatic, those the
 * analyses that test genes read (`DataLayer.testTransformOf`): counts
 * normalised and log1p taken whatever is shown, any other matrix as stored;
 * or as named. Of raw counts, a score would follow the depth of the cell
 * and the list's few highest genes. Normalising needs counts.
 */
export const SCORE_VALUES_OPTION = Object.freeze({
  key: 'values', kind: 'select', label: 'Values', default: 'auto', advanced: true, scanpy: null,
  choices: [
    { value: 'auto', label: 'Automatic' },
    { value: 'stored', label: 'As stored' },
    { value: 'normalized', label: 'Normalized', unusable: mappedWithoutCounts },
    { value: 'log1p', label: 'log1p' },
    { value: 'normalized_log1p', label: 'Normalized · log1p', unusable: mappedWithoutCounts },
  ],
  help: `The values scored. Automatic: counts are normalized to the ${PLACES.expressionValues.name} target and log1p is taken, whatever is shown; a matrix that holds no counts is read as stored. Normalized scales each cell to that target by its total count, and needs counts; log1p takes ln(1 + x). Proteins normalized and logged are their CLR.`,
});

/**
 * What a score is of, inside its sentence, by the values its recipe
 * resolved (Automatic before a run says nothing yet).
 *
 * @param {{values?: string, target_sum?: number|null, totals?: {source: string}}} params
 * @returns {string}
 */
export function scoreValuesSaid(params) {
  if (params.values === 'normalized_log1p') return loggedWords(params);
  if (params.values === 'normalized') return ` of values ${normalizedByWords(params)}`;
  if (params.values === 'log1p') return ' of log1p values';
  return params.values === 'stored' ? ' of the values as stored' : '';
}

/**
 * The refusal of a run whose matrix held values it cannot compute from
 * (`kernels/counts.js` `notCountsOf`): read as counts, values that are not
 * whole numbers of 0 or more (of estimated counts, that are below 0 or not finite); read as stored by a method that refuses what
 * is not finite (PCA), values that are not finite. No result lands.
 *
 * @param {string} matrix - The matrix in words (`layers['counts']`)
 * @param {import('../kernels/counts.js').NotCounts} counted
 */
export function notCountsSentence(matrix, counted) {
  if (!counted.asCounts) {
    return `${matrix} holds ${formatCountOf(counted.nonFinite, 'value')} that ${countNoun(counted.nonFinite, 'is', 'are')} not finite, and a missing value is no number to compute with: choose another matrix.`;
  }
  const count = counted.nonFinite + counted.negative + counted.nonInteger + counted.rounded;
  return `${matrix} holds ${formatCountOf(count, 'value')} that ${countNoun(count, 'is', 'are')} not counts (whole numbers of 0 or more): choose a matrix of counts, or a choice that reads this one as stored.`;
}

/** The label of what a recipe records of a matrix of estimated counts (`../kernels/counts.js` `estimatedOf`). */
export const ESTIMATED_RECORDED = Object.freeze({ estimated: 'Estimated counts' });

/**
 * What a model of whole counts says of estimated ones (`estimated` of its
 * summary): scanpy's Pearson residuals and seurat_v3 warn and take them,
 * scry's deviance takes them.
 */
export const ESTIMATED_COUNTS_SENTENCE = 'The matrix holds estimated counts: this model of whole numbers takes their fractions as they stand, as its reference does.';

/**
 * What a run that reads the matrix as stored says of the values it left out
 * of its numbers because they are not finite (`non_finite` of its summary):
 * one sentence for every method that leaves them out.
 *
 * @param {number} count
 * @returns {string}
 */
export function nonFiniteSentence(count) {
  return `${formatCountOf(count, 'value')} of the matrix ${countNoun(count, 'is', 'are')} not a number and left out of every sum.`;
}

/**
 * The words of what the cells' totals refuse
 * (`numerics/programs/matrix-totals.js`), for the `refusals` of each method
 * whose chain sums them: a cell with a missing value has no total to
 * normalize it by, whichever gene misses it.
 */
export const TOTALS_REFUSALS = Object.freeze({
  'matrix-not-finite': ({ count }) => `${formatCountOf(count, 'value')} of the matrix ${countNoun(count, 'is', 'are')} missing (not a number), so the genes of ${countNoun(count, 'its cell', 'their cells')} do not add up to the total count the values are normalized by: choose another matrix, or a choice that reads this one as stored.`,
});

/**
 * The words of a score of proteins asked in normalized values without their
 * logarithm (`../kernels/scores.js`), for the `refusals` of each method that
 * offers them.
 */
export const PROTEIN_REFUSALS = Object.freeze({
  'proteins-logged': () => 'The counts of proteins are normalized as their centered log ratio (CLR), which takes their logarithm: choose Normalized · log1p, or As stored.',
});

/**
 * The words of what `../kernels/batches.js` refuses, for the `refusals` of
 * each method that corrects batches: a method spreads those its kernel asks
 * for. Each says what to do: the cells are chosen under Cells, whose
 * categories of a field leave out the cells with none.
 */
export const BATCH_REFUSALS = Object.freeze({
  'cells-without-batch': ({ field, cells }) => `${formatCountOf(cells, 'cell')} ${countNoun(cells, 'has', 'have')} no batch in ${quoteName(field)}: leave ${countNoun(cells, 'it', 'them')} out (Cells, the categories of ${quoteName(field)}), or choose a field that names a batch for every cell.`,
  'one-batch': ({ fields, batches }) => `All of these cells are of one batch, ${formatNames(fields.map((field, at) => `${quoteName(batches[at])} of ${quoteName(field)}`))}: there is nothing to correct. Choose cells of two batches or more, or another batch field.`,
  'batch-too-small': ({ field, batch, cells, least, others }) => `The batch ${quoteName(batch)} of ${quoteName(field)} holds ${formatCountOf(cells, 'cell')} here, and each batch needs at least ${least}${others === 0 ? '' : `; ${formatCountOf(others, 'other batch', 'other batches')} ${countNoun(others, 'is', 'are')} too small as well`}: leave ${others === 0 ? 'it' : 'them'} out (Cells, the categories of ${quoteName(field)}), or choose another batch field.`,
});

/** Those refusals as a status line says them (`refusalLines`): what is wrong, by counts alone. */
export const BATCH_REFUSAL_LINES = Object.freeze({
  'cells-without-batch': ({ cells }) => `${formatCountOf(cells, 'cell')} ${countNoun(cells, 'has', 'have')} no batch`,
  'one-batch': () => 'One batch only',
  'batch-too-small': ({ others }) => `${formatCountOf(others + 1, 'batch is', 'batches are')} too small`,
});

/** What a form and a run say where a screen's control is left to Automatic and no category is named like one. */
export const NO_CONTROL = 'No category of a field of perturbations is named like a control (NT, non-targeting, control, DMSO): under Control, choose the field that says what was done to each cell and its control.';

/** The control of a perturbation screen, as each method of one asks for it. */
export const CONTROL_OPTION = Object.freeze({
  key: 'control', kind: 'categories', automatic: 'control', label: 'Control', default: null, scanpy: null,
  defaultText: 'The categories named like a control, of a field named like a perturbation',
  means: '{field, categories}: the field that says what was done to each cell (a gene, a guide, a drug) and its control\'s categories, several taken as one; every other category is a perturbation (null: found by their names, NT of gene_target).',
  help: 'The cells nothing was done to, which every perturbation is compared with: a field that says what was done to each cell (the gene its guide targets, a drug) and its control, such as NT or DMSO. Several categories, such as one for each non-targeting guide, are taken as one control. Every other category of the field is a perturbation, a pair of guides (A+B) one of its own; cells with no category are left out.',
});

/**
 * The words of what `../kernels/screen.js` refuses, for the `refusals` of
 * each method of a perturbation screen.
 */
export const SCREEN_REFUSALS = Object.freeze({
  'needs-control': () => NO_CONTROL,
  'no-perturbation': ({ field }) => `Every cell here is of the control, and there is no perturbation to compare with it: uncheck a category of ${quoteName(field)} under Control, or choose other cells (Cells).`,
});

/** The control as the lines of pertpy name it: the field as a `groupby`; several categories, or one that is no text, first made one of text. */
export function controlCode(control, data) {
  const { field, categories } = control ?? { field: 'gene_target', categories: ['NT'] };
  if (categories.length === 1 && typeof categories[0] === 'string') return { before: [], groupby: pythonLiteral(field), contrast: pythonLiteral(categories[0]) };
  return {
    before: [`${data}.obs['screen'] = ${data}.obs[${pythonLiteral(field)}].astype(str).where(~${data}.obs[${pythonLiteral(field)}].isin(${pythonLiteral(categories)}), 'control')`],
    groupby: "'screen'", contrast: "'control'",
  };
}

/** A control in a step's sentence, every category of it with its field: "NT of gene_target"; "the control" before the run found one. */
export const controlWords = (control, quote) => (control === null || control === undefined ? 'the control'
  : `${categoriesInSentence(control.categories.map(String), quote)} of ${quote.bare(control.field)}`);

/** What a run of one cell says, of a method that reads what lies between cells: `why` names it. */
const oneCell = why => `There is 1 cell here${why}: choose more cells (Cells).`;

/**
 * The refusals of a neighbor search that gives a graph nothing to weigh
 * (`numerics/programs/neighbor-weights.js`), for every method that makes a
 * graph of a latent space: fewer than two cells whose row is finite, cells
 * that all lie at one place (`neighbor-exact.js` `requireApart`), and
 * neighbors past what a float32 holds.
 */
export const NEIGHBOR_REFUSALS = Object.freeze({
  'too-few-placed': ({ cells }) => (cells === 1
    ? oneCell(' and no other to be its neighbor')
    : `Fewer than two of these ${formatCountOf(cells, 'cell')} have finite values in the latent space, so none has another to compare it with: choose another latent space, or other cells (Cells).`),
  'one-place': ({ cells }) => `These ${formatCountOf(cells, 'cell')} all have the same values in the latent space, so none is nearer to one than another is: choose another latent space, or more cells (Cells).`,
  'no-distance': ({ cells }) => `The distances between these ${formatCountOf(cells, 'cell')} are larger than a 32-bit number holds, so none can be told nearer than another: choose another latent space, or scale this one down.`,
});

/** The refusal of a graph that joins none of the cells read, for every method computed from its edges. */
export const GRAPH_REFUSALS = Object.freeze({
  'no-neighbors': ({ cells }) => (cells === 1
    ? oneCell(' and no other for the neighbor graph to join it to')
    : `The neighbor graph joins none of these ${formatCountOf(cells, 'cell')} to another, so there is nothing to compute from it: choose other cells (Cells), or another graph.`),
});

/** The refusals of a labeling that tells no cells apart, for the methods that read the graph between its categories. */
export const LABELING_REFUSALS = Object.freeze({
  'no-labeled-cell': ({ cells }) => `None of the cells here (${formatCountOf(cells, 'cell')}) is in a category of the labeling: choose another labeling, or other cells (Cells).`,
  'one-group': ({ cells }) => `${cells === 1 ? 'The 1 cell' : `All ${formatCountOf(cells, 'cell')}`} with a category here ${countNoun(cells, 'is', 'are')} of one, and there is no other to compare it with: choose a labeling of two or more, or more cells (Cells).`,
  'no-labeled-neighbor': ({ cells }) => `None of the cells with a category here (${formatCountOf(cells, 'cell')}) has a neighbor with one in the graph: choose another labeling, another graph or other cells (Cells).`,
});

/** The refusal of a matrix that holds nothing in the genes a model or a reference is read by. */
export const EXPRESSION_REFUSALS = Object.freeze({
  'no-expression': ({ cells, genes }) => `These ${formatCountOf(cells, 'cell')} hold no value in the ${formatCountOf(genes, 'gene')} read, so every one would get the same answer: choose another matrix, or other cells (Cells).`,
});

/** The neighbor graph a method is computed from; `scanpy` is the argument that names one in its scanpy function. */
export const graphOption = scanpy => Object.freeze({
  key: 'graph', kind: 'graph', label: 'Neighbor graph', default: null, advanced: true, scanpy,
  defaultText: 'The mapped neighbor graph',
  means: 'The obsp graph (null: the mapped one).',
  help: 'The obsp matrix of connectivities it is computed from. Left to Automatic, it is the neighbor graph the data mapping names; when the dataset has none, neighbors are computed first with their defaults, and when that one was made on other cells, neighbors of these are, as it was made.',
});

/** What makes the graph a method reads when the dataset has none: neighbors of the same cells. */
export const GRAPH_INPUT = Object.freeze({
  role: 'graph', kind: 'graph', option: 'graph', makes: { method: 'neighbors', output: 'connectivities', pass: ['cells'] },
});

/** scanpy's suffix of a neighbor result's connectivities when the result has a name of its own. */
const CONNECTIVITIES_SUFFIX = '_connectivities';

/**
 * The name of the neighbors result a graph is of, when its key says one
 * (`K_connectivities` is the result `K`'s); null for any other key.
 *
 * @param {string} graph - An obsp key
 * @returns {string|null}
 */
export function neighborsNameOf(graph) {
  return graph.endsWith(CONNECTIVITIES_SUFFIX) && graph.length > CONNECTIVITIES_SUFFIX.length ? graph.slice(0, -CONNECTIVITIES_SUFFIX.length) : null;
}

/**
 * How many were asked for, beside the count a step says it made, where they
 * differ: fewer genes hold than were asked, or the data has room for fewer
 * components. Nothing where the count is the one asked, or none was asked.
 *
 * @param {number} made
 * @param {number|null|undefined} asked
 */
export const askedWords = (made, asked) => (typeof asked === 'number' && asked !== made ? ` (${formatSignificant(asked, 6)} asked)` : '');

/**
 * The neighbor graph a step read, as its sentence says it, after `lead`:
 * one computed here by what made it and the space it is of (" of the
 * neighbors of X_pca_harmony", " of the BBKNN graph of X_pca"), one the
 * file holds or a notebook sent by its key (" of the graph
 * connectivities"); nothing before the run found it.
 *
 * @param {{graph?: string|null}} params - Its `saidParams`
 * @param {{reads?: Record<string, import('./define-method.js').InputNamed>}|null|undefined} outcome - The step's
 * @param {any} [quote]
 * @param {{lead?: string, role?: string}} [how] - `role`: the input's
 * @returns {string}
 */
export function graphWords(params, outcome, quote = PLAIN_QUOTE, { lead = 'of', role = 'graph' } = {}) {
  const read = outcome?.reads?.[role];
  if (read?.by !== undefined) {
    const made = read.by.endsWith('neighbors') ? read.by : `${read.by} graph`;
    const of = read.of === undefined ? '' : ` of ${formatNames(read.of.map(space => quote.bare(space)))}`;
    return ` ${lead} the ${made}${of}`;
  }
  return typeof params.graph === 'string' ? ` ${lead} the graph ${quote.bare(params.graph)}` : '';
}

/** The gene selection a step read, after the count of its genes: " marked highly_variable"; nothing of one that read none, or has not run. @param {unknown} key @param {any} [quote] */
export const markedWords = (key, quote = PLAIN_QUOTE) => (typeof key === 'string' ? ` marked ${quote.bare(key)}` : '');

/**
 * The line that names the genes a score is of as Cellucid shows them, where
 * its list holds a name the file gives to several: scanpy finds a gene by a
 * name only one has, and the first keeps it.
 *
 * @param {ReadonlyArray<string>} names - The names several genes have (a recipe's `<option>_shared`)
 * @param {string} data - The variable the lines read
 * @returns {string[]}
 */
export const sharedNamesCode = (names, data) => (names.length === 0 ? [] : [
  `${data}.var_names_make_unique()  # several genes are named ${names.join(', ')}: the first of each is scored`,
]);

/**
 * What a library file a step reads is called in its sentence: a person's own
 * by its name; an entry of the library by its title, which the library's
 * list gives and the step's outcome holds once it ran (`libraries`), and by
 * its id before that; null where Automatic has not chosen one yet.
 *
 * @param {string} role - The input's
 * @param {string|{entry?: string, file?: string, name?: string}|null|undefined} value - Its option's
 * @param {{libraries?: Record<string, string>}|null|undefined} outcome - The step's
 * @param {{bare: (text: string) => string}} quote
 * @returns {string|null}
 */
export function libraryFileName(role, value, outcome, quote) {
  const title = outcome?.libraries?.[role];
  if (title !== undefined) return quote.bare(title);
  if (value === null || value === undefined) return null;
  return quote.bare(typeof value === 'string' ? value : /** @type {string} */ (value.entry ?? value.file ?? value.name));
}

/**
 * The lines that make a score's values of the matrix a line reads, before
 * its score (a recipe names the values it resolved, never Automatic):
 * normalised to the recipe's target by each cell's total, then log1p,
 * in place, as scanpy's `pp.normalize_total` and `pp.log1p` do.
 *
 * @param {{values?: string, target_sum?: number, totals?: {source: string, key?: string}}} params - The recipe's
 * @param {string} data - The variable the lines read
 * @param {string[]} layer - The layer argument, where the matrix is a layer
 * @returns {string[]}
 */
export function scoreValuesCode(params, data, layer) {
  if (params.values === 'normalized_log1p') return loggedValuesCode(params, data, layer);
  if (params.values === 'normalized') return normalizeCode(data, params, layer);
  return params.values === 'log1p' ? [`sc.pp.log1p(${[data, ...layer].join(', ')})`] : [];
}

/**
 * The lines that make log-normalised values of counts, in place: scanpy's
 * `pp.normalize_total` and `pp.log1p`; of proteins, muon's centered log ratio
 * of each cell (`axis=1`), which reads X alone, so a layer goes through an
 * object of its own.
 *
 * @param {{target_sum?: number, totals?: {source: string, key?: string}}} params - The recipe's
 * @param {string} data - The variable the lines read
 * @param {string[]} [layer] - The layer argument, where the matrix is a layer
 * @returns {string[]}
 */
export function loggedValuesCode(params, data, layer = []) {
  if (!readsClr(params)) return [...normalizeCode(data, params, layer), `sc.pp.log1p(${[data, ...layer].join(', ')})`];
  if (layer.length === 0) return [`mu.prot.pp.clr(${data}, axis=1)`];
  const matrix = `${data}.layers[${layer[0].slice('layer='.length)}]`;
  return [`${matrix} = mu.prot.pp.clr(ad.AnnData(${matrix}), axis=1, inplace=False).X`];
}

/** What the centered log ratio of proteins is cited by, of a recipe that read it. */
export const CLR_CITE = Object.freeze({ text: 'Stoeckius, M. et al. Simultaneous epitope and transcriptome measurement in single cells. Nat. Methods 14, 865-868 (2017).', doi: '10.1038/nmeth.4380', when: readsClr });

/** What a sentence calls the features a run read: proteins where their values are their CLR, else genes. */
export const featureNoun = params => (readsClr(params) ? 'protein' : 'gene');

/** The log-normalised values a recipe is of, inside its sentence: with the total they are normalized to, or the centered log ratio of proteins. */
export const loggedWords = params => (readsClr(params) ? ' of the proteins\' CLR' : ` of values ${normalizedByWords(params)} · log1p`);

/**
 * The obs field a recipe's values were divided by, as a sentence names it; null where the matrix was summed.
 *
 * @param {{totals?: any}} params - As `readsClr` takes them: a step's outcome holds the name itself
 * @returns {string|null}
 */
export function storedTotalsName({ totals }) {
  if (typeof totals === 'string') return totals === 'clr' ? null : totals;
  return totals?.source === 'stored' ? `obs['${totals.key}']` : null;
}

/** What a recipe's values are normalized to, and by which obs field where each cell's total is one's. */
function normalizedByWords(params) {
  const name = storedTotalsName(params);
  return `${normalizedWords(params.target_sum)}${name === null ? '' : ` by ${name}`}`;
}
