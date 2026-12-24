/**
 * What a restored analysis result must hold before a page shows it: the
 * rules every analysis's `importResult()` checks its payload by, as one pure
 * function of the envelope (`restoredResultPayload`), so a page and a test
 * hold a result to the same rules (a session file made elsewhere, the golden
 * history the three repositories read, `tests/history-golden-fixture.test.mjs`).
 *
 * A payload read from a session is not trusted: it is checked as the data it
 * is, by the analysis it is restored into (`kind`, the name of an
 * `ANALYSIS_MODES` entry that keeps a result). Only what the payload holds
 * is checked here; what the open dataset must have (its genes,
 * `requireDatasetGenes`, and a signature's scores) is asked by the page when
 * it restores the result, as `shared/analysis-result-session.js` says.
 *
 * @module shared/analysis-result-checks
 */

import { isValuesRecord } from '../../../data/expression-transform.js';
import { testedAgainst } from '../enrichment/enrichment-library.js';
import { isFoldChange } from '../operations/gene-statistics.js';
import { COMPARED_ANALYSES } from '../options/compare-options.js';
import { readResultEnvelope } from './analysis-result-session.js';
import { isGrouping } from './dendrogram-order.js';
import { requireProvenance } from './result-provenance.js';
import { isRunRefusal } from './run-refusals.js';
import { ContractError } from '../../../utils/errors.js';

/**
 * Why a result's groups cannot be told apart, or null: each must be
 * identified by a text of its own (what its list, its plot and the group
 * chosen in it tell the groups apart by). The ids are the result's own; the
 * column it grouped by is not asked for them.
 *
 * @param {ReadonlyArray<unknown>} groups
 * @param {(group: any) => unknown} idOf - A group's id
 * @param {string} label
 * @returns {string|null}
 */
function resultGroupsProblem(groups, idOf, label) {
  const seen = new Set();
  for (const group of groups) {
    const id = idOf(group);
    if (typeof id !== 'string' || id.length === 0) return `${label} must identify each of its groups`;
    if (seen.has(id)) return `${label} holds the group "${id}" more than once`;
    seen.add(id);
  }
  return null;
}

/**
 * Why a correlation variable is not one Correlation reads, or null: exactly
 * a `continuous_obs` or `gene_expression` type and a key.
 *
 * @param {unknown} variable
 * @param {string} label
 * @returns {string|null}
 */
export function correlationVariableProblem(variable, label) {
  const value = /** @type {any} */ (variable);
  const ok = value !== null && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === 2
    && Object.hasOwn(value, 'type') && Object.hasOwn(value, 'key')
    && (value.type === 'continuous_obs' || value.type === 'gene_expression')
    && typeof value.key === 'string' && value.key.length > 0;
  return ok ? null : `${label} must contain exactly a continuous_obs or gene_expression type and non-empty key`;
}

/** Whether a result names the matrix it read (`X`, `raw` or `layer:<name>`, and its MuData modality or null). */
function namesMatrix(read) {
  return read !== null && typeof read === 'object' && typeof read.matrix === 'string' && read.matrix.length > 0
    && (read.modality === null || typeof read.modality === 'string');
}

/** Marker genes (`genes-panel-ui.js`): its statistics, its groups and the categories its field's dendrogram orders them by. */
function markersProblem(payload) {
  const { stats, metadata } = payload ?? {};
  if (
    !Array.isArray(stats?.groups) || !Array.isArray(stats.genes) ||
    typeof metadata?.groupBy !== 'string' || typeof metadata.matrix !== 'string' ||
    typeof metadata.matrixLabel !== 'string' || !namesMatrix(metadata.matrixRead ?? null) ||
    typeof metadata.counts !== 'boolean' || !isValuesRecord(metadata.values) || !isFoldChange(metadata.foldChange) || metadata.donors === undefined ||
    !Array.isArray(metadata.unreadGroups)
  ) {
    return 'A marker genes result must hold its statistics and metadata';
  }
  return resultGroupsProblem(stats.groups, group => group?.groupId, 'The marker genes result')
    ?? (isGrouping(metadata.grouping, metadata.groupCategories, { pooled: true }) && metadata.groupCategories.length === stats.groups.length
      ? null
      : 'A marker genes result must hold the categories of its groups');
}

/** Whether `names` are names several genes have, as a result over a gene list keeps them (`data/gene-names.js` `SharedName`). */
const areSharedNames = names => Array.isArray(names) && names.every(name => typeof name?.requested === 'string' &&
  Array.isArray(name.genes) && name.genes.every(gene => typeof gene === 'string') && Array.isArray(name.entries) && name.entries.length === name.genes.length);

/** Whether a result holds the options its plot was given (`_withShownLook`). */
const holdsPlotOptions = result => result?.options !== null && typeof result?.options === 'object';

/** Dot plot (`dotplot-ui.js`): its per-group sums and the categories of its groups. */
function dotplotProblem(result) {
  const summary = result?.summary ?? null;
  if (
    !holdsPlotOptions(result) || summary === null || typeof summary !== 'object' ||
    !(summary.sum instanceof Float64Array) ||
    !(summary.expressing instanceof Uint32Array) ||
    !(summary.measured instanceof Uint32Array) || summary.measured.length !== summary.expressing.length ||
    !(summary.histogram instanceof Uint32Array) ||
    !Array.isArray(summary.genes) || !Array.isArray(summary.fields) || !Array.isArray(summary.groups) || !Array.isArray(summary.unreadGroups) || !areSharedNames(summary.shared) ||
    !Array.isArray(summary.blocks)
  ) {
    return 'A dot plot result must hold its per-group sums and what they were read from';
  }
  // The genes of each modality, one after the other, together all of them.
  const isBlock = (block, at, blocks) => (block?.modality === null || typeof block?.modality === 'string') && typeof block.matrix === 'string' && typeof block.matrixLabel === 'string' &&
    typeof block.corrected === 'boolean' && typeof block.counts === 'boolean' && isValuesRecord(block.values) && Number.isFinite(block.cutoff) &&
    block.start === (at === 0 ? 0 : blocks[at - 1].end) && Number.isInteger(block.end) && block.end > block.start;
  if (!summary.blocks.every(isBlock) || (summary.blocks.at(-1)?.end ?? 0) !== summary.genes.length) {
    return 'A dot plot result must say of each modality the genes it drew, their matrix, values and cutoff';
  }
  const { split } = summary;
  const isPlaceIn = (list, place) => Number.isInteger(place) && place in list;
  if (split !== null && (typeof split?.field !== 'string' || !Array.isArray(split.categories) || !Array.isArray(split.rows) || !Array.isArray(split.unread) ||
    !split.rows.every(row => Array.isArray(row) && isPlaceIn(summary.groups, row[0]) && isPlaceIn(split.categories, row[1])))) {
    return 'A dot plot result must say which group and category each of its rows is of';
  }
  if (!Array.isArray(summary.sizes) || summary.sizes.length !== (split === null ? summary.groups : split.rows).length) {
    return 'A dot plot result must hold how many cells each of its rows has';
  }
  if (!isGrouping(summary.grouping, summary.groupCategories) || summary.groupCategories.length !== summary.groups.length) {
    return 'A dot plot result must hold the categories of its groups';
  }
  return null;
}

/** Differential expression (`de-analysis-ui.js`): its gene table, its summary and how its replicates were tested. */
function differentialProblem(full) {
  /** The trend of a limma-trend fit's prior variance (`numerics/linear-models/limma.js` `priorVarianceTrend`), null where it is flat. */
  const isTrend = trend => trend === null || (Array.isArray(trend?.at) && Array.isArray(trend.logVariance) && trend.at.length >= 2 && trend.at.length === trend.logVariance.length &&
    [...trend.at, ...trend.logVariance].every(Number.isFinite) && trend.at.every((knot, place) => place === 0 || knot > trend.at[place - 1]));
  /** The cells its groups were kept to (`stats/across-samples.js` `DifferentialScope`); null of every one. */
  const isScope = within => within === null || within?.visible === true || typeof within?.page === 'string'
    || (typeof within?.field === 'string' && Array.isArray(within.categories) && within.categories.length > 0 && within.categories.every(name => typeof name === 'string'));
  /** A comparison's summary; its samples and their model where they were tested (a run by category holds those a category), and what it compares where that is said (`sides`, once for every category). */
  const isSummary = (summary, { samples, compares = true }) => {
    const replicates = summary?.replicates;
    return typeof summary === 'object' && summary !== null
      && ['groups', 'any', 'number', 'responses'].includes(summary.question) && (!['any', 'responses'].includes(summary.question) || Array.isArray(summary.groups))
      && (summary.question !== 'responses' || (typeof summary.responses?.field === 'string' && summary.responses.categories?.length === 2 && replicates?.donors !== undefined && (summary.responses.between === null || summary.responses.sides?.length === 2)))
      && (!compares || summary.question !== 'groups' || (Array.isArray(summary.sides) && summary.sides.length === 2 && summary.sides.every(side => side === null || Array.isArray(side))))
      && typeof summary.matrix === 'string' && typeof summary.matrixLabel === 'string' && namesMatrix(summary.matrixRead ?? null)
      && typeof summary.counts === 'boolean' && isValuesRecord(summary.values) && isFoldChange(summary.foldChange) && isScope(summary.within)
      && replicates !== undefined && summary.donors !== undefined
      && (replicates === null ? summary.question === 'groups' : (
        typeof replicates.paired === 'boolean' && typeof replicates.test === 'string' && Number.isFinite(replicates.change) && Array.isArray(replicates.asked) && replicates.sharedDonors !== undefined
        && (!samples || (
          Array.isArray(replicates.samples) && Array.isArray(replicates.samplesOf) && Array.isArray(replicates.samplesUnread) && replicates.samplesUnread.every(Array.isArray) &&
          Array.isArray(replicates.smallSamples) && Array.isArray(replicates.adjusted) &&
          Number.isSafeInteger(replicates.genesWithUnmeasuredSamples) && Number.isSafeInteger(replicates.samplesInBoth) &&
          typeof replicates.model === 'object' && replicates.model !== null && replicates.model.medianLibrarySizes !== undefined &&
          (replicates.test !== 'limma-trend' || isTrend(replicates.model.priorTrend))
        ))
      ));
  };
  const { byCategory, reference } = full ?? {};
  /** One comparison of several, by its name: tested, or why not. */
  const isPart = ({ name, refusal, summary, table }, how) => typeof name === 'string' && (table === null ? isRunRefusal(refusal?.code) : isSummary(summary, { samples: true, ...how }));
  /** Each group over the reference, where the run has one. */
  const holdsAgainst = ({ against }) => (reference === undefined ? against === undefined : Array.isArray(against) && against.length > 0 && against.every(part => isPart(part, {})));
  const ok = (reference === undefined || typeof reference === 'string') && (byCategory !== undefined
    ? typeof byCategory?.field === 'string' && Array.isArray(full.genes) && isSummary(full.summary, { samples: false }) && Array.isArray(full.categories)
      && full.categories.every(category => isPart(category, { compares: false }) && holdsAgainst(category))
    : holdsAgainst(full ?? {}) && isSummary(full?.summary, { samples: true }) && (reference === undefined ? Array.isArray(full.results) : Array.isArray(full.genes) && typeof full.table === 'object' && full.table !== null));
  return ok ? null : 'A differential expression result must hold its gene table, summary and expression matrix';
}

/**
 * Correlation (`correlation-analysis-ui.js`): its pages and the two variables
 * it read; pages colored by a category hold the key of the colors they were
 * run in (`plots/category-key.js`).
 */
function correlationProblem(result) {
  const metadata = result?.metadata;
  if (!holdsPlotOptions(result) || !Array.isArray(result.pages) || result.pages.length === 0 || metadata === null || typeof metadata !== 'object') {
    return 'A correlation result must hold its pages and variables';
  }
  if (metadata.colorBy !== null && (typeof metadata.colorBy !== 'string' || !result.pages.every(page => Array.isArray(page?.categoryKey)))) {
    return 'A correlation result colored by a category must hold the key of its colors';
  }
  return correlationVariableProblem(metadata.variableX, 'Correlation result X variable')
    ?? correlationVariableProblem(metadata.variableY, 'Correlation result Y variable');
}

/** Composition (`composition-ui.js`): its counts per cell type and unit, and its test's number of every type and the model they are of. */
function compositionProblem(result) {
  const composition = result?.composition;
  const texts = list => Array.isArray(list) && list.every(text => typeof text === 'string');
  const sharedHolds = shared => shared === null || (typeof shared === 'object' && Number.isSafeInteger(shared.types) && (shared.priorDf === null || shared.priorDf > 0));
  const modelHolds = model => model === null || (typeof model === 'object' && sharedHolds(model.shared) && texts(model.adjusted) && texts(model.saysNothing) && ['withoutValue', 'unpaired', 'left'].every(key => Number.isSafeInteger(model[key])));
  const numbersHold = of => ['statistic', 'pValue', 'adjustedP', 'log2Ratio', 'difference'].every(key => of[key] instanceof Float64Array && of[key].length === composition.types.length);
  const comparisonHolds = one => typeof composition.reference === 'string' && typeof composition.conditions[one?.condition] === 'string' && typeof one.test === 'string' &&
    texts(one.typeTest) && one.typeTest.length === composition.types.length && numbersHold(one);
  // The types called because others changed, each by its place among the types.
  const isType = type => typeof composition.types[type] === 'string';
  const movedHolds = found => Number.isSafeInteger(found?.condition) && Array.isArray(found.movers) && found.movers.every(mover => isType(mover?.type) && typeof mover.rises === 'boolean') &&
    Array.isArray(found.moved) && found.moved.every(isType);
  // Along a number: which units the test took, their transformed shares, and each type's line.
  const alongHolds = along => along === null || (composition.number !== null && along?.units instanceof Int32Array && along.values instanceof Float64Array &&
    along.values.length === along.units.length * composition.types.length && along.average instanceof Float64Array &&
    ['height', 'slope', 'heightError', 'slopeError', 'reach'].every(key => along.line?.[key] instanceof Float64Array && along.line[key].length === composition.types.length));
  const testHolds = test => numbersHold(test) &&
    texts(test.typeTest) && test.typeTest.length === composition.types.length && test.unitsPerCondition instanceof Uint32Array && test.unitsPerCondition.length === (composition.number === null ? composition.conditions.length : 1) && alongHolds(test.along) &&
    (test.against === null || (Array.isArray(test.against) && test.against.every(comparisonHolds))) &&
    test.pairs !== undefined && test.pairsTested !== undefined && test.model !== undefined && modelHolds(test.model) &&
    Array.isArray(test.leftOut) && test.leftOut.every(condition => typeof composition.conditions[condition] === 'string') && (test.refusal === null || typeof test.refusal?.code === 'string');
  const ok = holdsPlotOptions(result) && composition !== null && typeof composition === 'object'
    && composition.counts instanceof Uint32Array
    && composition.conditionOfUnit instanceof Int32Array
    && texts(composition.types) && texts(composition.without) && texts(composition.conditions) && texts(composition.asked)
    && Array.isArray(composition.moved) && composition.moved.every(movedHolds)
    && (composition.samplesInBoth === null || Number.isSafeInteger(composition.samplesInBoth))
    && composition.sharedDonors !== undefined
    && (composition.reference === null || composition.reference === composition.conditions[0])
    && (composition.number === null || (typeof composition.number?.name === 'string' && composition.number.ofUnit instanceof Float64Array && composition.number.ofUnit.length === composition.units?.length))
    && composition.test !== undefined
    && (composition.test === null || testHolds(composition.test));
  return ok ? null : 'A composition result must hold its counts per cell type and unit, and its test\'s numbers of every type with the model they are of';
}

/**
 * Clones (`stats/clones-run.js`): the numbers of every group in every sample,
 * what the groups share, a test of each group or why it has none, and the
 * largest clones with what their cells hold.
 */
function clonesProblem(result) {
  const full = result?.full;
  const texts = list => Array.isArray(list) && list.every(text => typeof text === 'string');
  const { groups, conditions, samples, run, largest } = full ?? {};
  const count = run?.units?.cells?.length;
  const within = (codes, most, length = count) => codes instanceof Int32Array && codes.length === length && codes.every(code => code >= 0 && code < most);
  const numbers = (values, length) => values instanceof Float64Array && values.length === length;
  const testHolds = test => ['statistic', 'pValue', 'adjustedP', 'change'].every(key => numbers(test?.[key], groups.length)) &&
    (test.against === null || (Array.isArray(test.against) && test.against.every(one => one.condition > 0 && one.condition < conditions.length && ['pValue', 'adjustedP', 'change'].every(key => numbers(one[key], groups.length)))));
  const ok = typeof result?.options?.view === 'string'
    && texts(groups) && texts(conditions) && texts(full.asked) && (samples === null || texts(samples)) && typeof full.fields?.clones === 'string' && (full.note === null || typeof full.note === 'string')
    && count > 0 && within(run.units.group, groups.length) && within(run.units.sample, samples?.length ?? 1) && within(run.units.condition, Math.max(1, conditions.length))
    && ['cells', 'clones', 'same', 'expanded', 'asRead'].every(key => numbers(run.units[key], count)) && Array.isArray(run.few)
    && (run.test === null ? conditions.length === 0 : conditions.length > 1 && testHolds(run.test?.same) && testHolds(run.test?.expanded))
    && (run.sharing === null || (numbers(run.sharing?.shared, groups.length ** 2) && run.sharing.samples instanceof Uint32Array && run.sharing.samples.length === groups.length ** 2 && Number.isInteger(run.sharing.unsaid)))
    && Array.isArray(full.designs) && full.designs.length === groups.length && Array.isArray(full.refusals) && full.refusals.length === groups.length && full.refusals.every(why => why === null || isRunRefusal(why.code))
    && texts(largest?.names) && ['cells', 'samples', 'largest', 'groupCells'].every(key => largest[key] instanceof Uint32Array && largest[key].length === largest.names.length) && largest.group instanceof Int32Array
    && Array.isArray(full.receptors) && full.receptors.every(({ name, of }) => typeof name === 'string' && texts(of) && of.length === largest.names.length) && full.sharedDonors !== undefined;
  return ok ? null : 'A Clones result must hold the numbers of every group in every sample, their tests and the largest clones';
}

/**
 * Samples (`stats/samples-run.js`): its samples, what their fields say of
 * each, and its maps, each with every number its samples and components ask,
 * or why there is none; one is drawn.
 */
function samplesProblem(full) {
  const names = full?.samples?.names;
  const texts = list => Array.isArray(list) && list.every(text => typeof text === 'string');
  if (!texts(names) || typeof full.samples.field !== 'string' || !(full.samples.cells instanceof Uint32Array) || full.samples.cells.length !== names.length ||
    !texts(full.types) || !texts(full.genes) || !Array.isArray(full.leftOut) || typeof full.summary !== 'object' || full.summary === null || full.summary.expression === undefined) {
    return 'A Samples result must hold its samples with their cells, its cell types, its genes and its summary';
  }
  const fieldsHold = Array.isArray(full.fields) && full.fields.every(field => typeof field?.name === 'string' && texts(field.same) &&
    (field.categories === null ? field.ofSamples instanceof Float64Array
      : texts(field.categories) && texts(field.colors) && field.colors.length === field.categories.length && field.ofSamples instanceof Int32Array && field.ofSamples.every(code => code < field.categories.length)) &&
    field.ofSamples.length === names.length);
  if (!fieldsHold) return 'A Samples result\'s fields must each say a category or a number of every sample';
  const mapHolds = map => {
    if (typeof map?.name !== 'string' || (map.of !== 'expression' && map.of !== 'shares')) return false;
    if (!texts(map.unread)) return false;
    if (map.refusal !== null) return isRunRefusal(map.refusal?.code);
    const [samples, rows] = [map.samples?.length, full.fields.length + (map.molecules === null ? 1 : 2)];
    const of = map.of === 'shares' ? full.types : full.genes;
    return map.samples instanceof Int32Array && map.samples.every(place => place >= 0 && place < names.length) && map.count >= 1 && map.cells instanceof Uint32Array && map.cells.length === samples &&
      (map.molecules === null || (map.molecules instanceof Float64Array && map.molecules.length === samples)) && map.scores instanceof Float64Array && map.scores.length === samples * map.count &&
      map.share instanceof Float64Array && map.share.length === map.count && map.rows instanceof Int32Array && map.rows.every(place => place >= 0 && place < of.length) &&
      map.weights instanceof Float32Array && map.weights.length === map.rows.length * map.count && map.told instanceof Float64Array && map.told.length === rows * map.count &&
      map.alike instanceof Float64Array && map.alike.length === rows * rows && map.far instanceof Int32Array && map.far.every(place => place >= 0 && place < samples);
  };
  if (!Array.isArray(full.maps) || !full.maps.every(mapHolds) || !full.maps.some(({ refusal }) => refusal === null)) {
    return 'A Samples result\'s maps must each hold where its samples lie and what explains it, or why there is none';
  }
  return null;
}

/**
 * Gene signature (`gene-signature-ui.js`): its sets each with its field,
 * result, genes and statistics a group; its groups each with its cells
 * ascending, and which of them the others are compared with; what they were
 * scored by.
 */
function signatureProblem(payload) {
  if (
    !Array.isArray(payload?.sets) || !Array.isArray(payload.unscored) || !Array.isArray(payload.groups) || !areSharedNames(payload.shared) ||
    typeof payload.method !== 'string' || (payload.groupBy !== null && (typeof payload.groupBy !== 'string' || payload.groupBy.length === 0)) ||
    typeof payload.counts !== 'boolean' || !isValuesRecord(payload.values) || payload.donors === undefined ||
    (payload.samples !== null && typeof payload.samples?.field !== 'string')
  ) {
    return 'A gene signature result must hold its sets, its groups, their donors, whose means its scores are, what they were scored by and their values';
  }
  for (const group of payload.groups) {
    if (typeof group?.pageName !== 'string' || !(group.cellIndices instanceof Uint32Array)) {
      return 'A gene signature result\'s groups must each name its cells';
    }
    for (let at = 1; at < group.cellIndices.length; at++) {
      if (group.cellIndices[at] <= group.cellIndices[at - 1]) return `The gene signature result's cells of "${group.pageName}" must be in ascending order`;
    }
  }
  for (const set of payload.sets) {
    if (typeof set?.name !== 'string' || typeof set.field !== 'string' || typeof set.result !== 'string' ||
      ![set.genes, set.controlGenes, set.constantGenes, set.unmatched].every(list => Array.isArray(list) && list.every(gene => typeof gene === 'string')) ||
      !Array.isArray(set.statistics) || set.statistics.length !== payload.groups.length) {
      return 'A gene signature result\'s sets must each name its field, its result, its genes and its statistics a group';
    }
    if (payload.samples !== null && !(Array.isArray(set.means) && set.means.length === payload.groups.length && set.means.every(areMeans))) {
      return 'A gene signature result of samples must hold each set\'s means a group, with whose each is';
    }
  }
  if (payload.groups.length === 2 ? !payload.groups.some(group => group.pageId === payload.reference) : payload.reference !== null) return 'A gene signature result must name the group the other is compared with, and only of two';
  return resultGroupsProblem(payload.groups, group => group?.pageId, 'The gene signature result');
}

/** Whether a group's means are a number a sample, each with its sample's code and name and how many cells it is of. */
const areMeans = of => of?.scores instanceof Float64Array && Number.isSafeInteger(of.withoutSample) && Array.isArray(of.names) &&
  [of.codes, of.cells].every(list => list instanceof Uint32Array && list.length === of.scores.length) && of.names.length === of.scores.length;

/** The numbers an enrichment keeps of each set tested, by method (`enrichment/enrichment-run.js` `EnrichmentTable`). */
const ENRICHMENT_NUMBERS = Object.freeze({
  gsea: ['p', 'adjusted', 'es', 'nes', 'log2err', 'edge', 'refined'],
  ora: ['p', 'adjusted', 'overlap', 'fold'],
  ulm: ['p', 'adjusted', 'score'],
});

/** Whether every number of a typed array is a place among `count`. */
const arePlaces = (places, count) => ArrayBuffer.isView(places) && /** @type {Int32Array} */ (places).every(place => place >= 0 && place < count);

/** Whether what an enrichment tested lies on its `genes`, by the kind of file it read: sets one after the other, or pairs. */
const LIES_ON_GENES = Object.freeze({
  'gene-sets': ({ names, setStart, setGene }, genes) => setStart?.length === names.length + 1 && setStart[names.length] === setGene?.length && arePlaces(setGene, genes),
  network: ({ names, source, gene, weight }, genes) => source?.length === gene?.length && gene?.length === weight?.length && arePlaces(source, names.length) && arePlaces(gene, genes),
});

/**
 * Enrichment (`enrichment-ui.js`): its method and options, the result it
 * read, its library file by name with what to cite, the sets over its genes,
 * and a column's numbers one a set tested, with what its genes were ranked by.
 */
function enrichmentProblem(result) {
  /** The cells the result read is of (`cells-taken.js` `cellsOfResult`); null of every open one. */
  const isCellsOf = within => within === null || (typeof within?.words === 'string' && typeof within.text === 'string' && (within.name === null || typeof within.name === 'string'));
  const { method, parameters, source, library, found, genes, sets, columns } = result ?? {};
  const numbers = Object.hasOwn(ENRICHMENT_NUMBERS, String(method)) ? ENRICHMENT_NUMBERS[method] : null;
  if (
    numbers === null || parameters === null || typeof parameters !== 'object' || !['markers', 'differential', 'programs'].includes(source?.analysis) ||
    typeof source.result !== (source.analysis === 'programs' ? 'string' : 'undefined') ||
    typeof source.of !== 'string' || !isCellsOf(source.within) || (source.scope !== null && typeof source.scope !== 'string') || typeof (source.field ?? '') !== 'string' || typeof source.matrix !== 'string' || !isFoldChange(source.foldChange) || !Array.isArray(source.notTested) ||
    (source.analysis === 'programs' ? source.compared !== null : typeof source.compared?.of !== 'object' || source.compared.of === null) || (source.analysis === 'differential' && typeof source.compared.question !== 'string') ||
    !namesMatrix(source.read ?? null) || !Number.isSafeInteger(source.read.cells) || typeof source.read.geneSample !== 'boolean' || !isValuesRecord(source.read.values) ||
    typeof library?.record?.name !== 'string' || !Array.isArray(library.credit) || typeof found?.text !== 'string' ||
    !Array.isArray(genes) || !Array.isArray(sets?.names) || !Array.isArray(columns) || columns.length === 0
  ) {
    return 'An enrichment result must hold its method, what it read, its library file, its sets and its columns';
  }
  if (!LIES_ON_GENES[testedAgainst(result).kind](sets, genes.length)) return 'An enrichment result\'s sets must be of its own genes';
  for (const column of columns) {
    const tested = column?.set?.length;
    if (
      typeof column?.name !== 'string' || !arePlaces(column.set, sets.names.length) || column.size?.length !== tested ||
      !numbers.every(key => ArrayBuffer.isView(column[key]) && /** @type {Float64Array} */ (column[key]).length === tested) ||
      column.values?.length !== genes.length || (method === 'ora' && column.state?.length !== genes.length)
    ) {
      return 'An enrichment result\'s columns must each hold a number of every set tested and a value of every gene';
    }
  }
  const places = columns.map(column => column.category);
  /** Of several comparisons each column says which it is (`differential-parts.js`), where its groups have names of their own. */
  const isPart = part => part === null || (typeof part === 'object' && ['category', 'group'].every(key => part[key] === null || typeof part[key] === 'string'));
  if (!columns.every(({ part }) => isPart(part)) || !source.notTested.every(part => part !== null && isPart(part))) {
    return 'An enrichment result\'s columns, and what was not tested, must each say which comparison they are of';
  }
  const grouped = source.analysis === 'markers'
    ? isGrouping(source.grouping, places, { pooled: true })
    : source.grouping === null && places.every(place => place === null);
  if (!grouped) return 'An enrichment result must hold the categories its groups are of, or none where it is of a contrast or of programs';
  return resultGroupsProblem(columns, column => column.id, 'The enrichment result');
}

/**
 * What a comparison of results holds: its genes, or sets, with their
 * identifiers, and of each result it read its step, what it was computed on,
 * what it says of itself (a result of its analysis, of no gene) and of each
 * of its comparisons a change and an adjusted p for each gene of its own.
 */
function compareProblem(result) {
  const { of, names, ids, sources } = result ?? {};
  const isText = value => typeof value === 'string';
  const isNames = value => Array.isArray(value) && value.every(isText);
  if ((of !== 'genes' && of !== 'sets') || !isNames(names) || !(ids === null || (isNames(ids) && ids.length === names.length)) || !Array.isArray(sources)) {
    return 'A comparison of results must hold its genes or sets and the results it read';
  }
  for (const source of sources) {
    if (!isText(source?.step) || !isText(source.label) || !COMPARED_ANALYSES.includes(source.analysis) || !Array.isArray(source.comparisons)) return 'Each result compared must say its step, its analysis and its comparisons';
    requireProvenance(source.provenance, 'The provenance of a result compared');
    const problem = PAYLOAD_PROBLEMS.get(source.analysis)(source.result);
    if (problem !== null) return problem;
    for (const { at, change, adjustedP, codes } of source.comparisons) {
      const isNumbers = value => ArrayBuffer.isView(value) && /** @type {Float64Array} */ (value).length === at.length;
      if (!(at instanceof Uint32Array) || !at.every(place => place < names.length) || new Set(at).size !== at.length || !isNumbers(change) || !isNumbers(adjustedP) || !(codes === null || (codes instanceof Uint8Array && codes.length <= names.length))) {
        return 'Each comparison must hold a change and an adjusted p for each of its genes or sets, each once';
      }
    }
  }
  return sources.reduce((sum, { comparisons }) => sum + comparisons.length, 0) < 2 ? 'A comparison of results must hold two comparisons at least' : null;
}

/**
 * The rules of each analysis that keeps a result, by its name
 * (`ANALYSIS_MODES` `name`, the kind its envelope carries).
 * @type {ReadonlyMap<string, (payload: any) => string|null>}
 */
const PAYLOAD_PROBLEMS = new Map([
  ['compare', compareProblem],
  ['markers', markersProblem],
  ['differential', differentialProblem],
  ['enrichment', enrichmentProblem],
  ['dotplot', dotplotProblem],
  ['signature', signatureProblem],
  ['composition', compositionProblem],
  ['samples', samplesProblem],
  ['clones', clonesProblem],
  ['correlation', correlationProblem],
]);

/**
 * The decoded payload of a result to restore into the analysis `kind`,
 * checked by that analysis's rules: what every `importResult()` reads.
 * Throws what `readResultEnvelope` refuses (another kind, another version,
 * its provenance), and a TypeError naming what the payload lacks.
 *
 * @param {unknown} envelope
 * @param {string} kind
 * @returns {any}
 */
export function restoredResultPayload(envelope, kind) {
  const problemOf = PAYLOAD_PROBLEMS.get(kind);
  if (problemOf === undefined) {
    throw new ContractError('analysis-keeps-no-result', `The analysis "${kind}" keeps no result in a session: it recomputes it from its settings`);
  }
  const payload = readResultEnvelope(envelope, kind);
  const problem = problemOf(payload);
  if (problem !== null) throw new ContractError('analysis-result-invalid', problem);
  return payload;
}
