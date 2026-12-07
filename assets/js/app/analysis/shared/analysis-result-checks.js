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
import { readResultEnvelope } from './analysis-result-session.js';
import { isDendrogramOrder, isGrouping } from './dendrogram-order.js';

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

/** Marker genes (`genes-panel-ui.js`): its statistics, its groups and the categories its field's dendrogram orders them by. */
function markersProblem(payload) {
  const { stats, metadata } = payload ?? {};
  if (
    !Array.isArray(stats?.groups) || !Array.isArray(stats.genes) ||
    typeof metadata?.groupBy !== 'string' || typeof metadata.matrix !== 'string' ||
    typeof metadata.matrixLabel !== 'string' || typeof metadata.counts !== 'boolean' ||
    !isValuesRecord(metadata.values)
  ) {
    return 'A marker genes result must hold its statistics and metadata';
  }
  return resultGroupsProblem(stats.groups, group => group?.groupId, 'The marker genes result')
    ?? (isGrouping(metadata.grouping, metadata.groupCategories, { pooled: true }) && metadata.groupCategories.length === stats.groups.length
      ? null
      : 'A marker genes result must hold the categories of its groups');
}

/** Dot plot (`dotplot-ui.js`): its per-group sums, the categories of its groups and the order a dendrogram gave them. */
function dotplotProblem(result) {
  const summary = result?.summary;
  if (
    result?.type !== 'dotplot' || result.plotType !== 'dotplot' || !Object.hasOwn(result, 'data') ||
    summary === null || typeof summary !== 'object' ||
    !(summary.sum instanceof Float64Array) ||
    !(summary.expressing instanceof Uint32Array) ||
    !(summary.measured instanceof Uint32Array) || summary.measured.length !== summary.expressing.length ||
    !(summary.histogram instanceof Uint32Array) ||
    !Array.isArray(summary.genes) || !Array.isArray(summary.groups) ||
    typeof summary.matrix !== 'string' || typeof summary.matrixLabel !== 'string' ||
    typeof summary.counts !== 'boolean' || !isValuesRecord(summary.values)
  ) {
    return 'A dot plot result must hold its per-group sums and expression matrix';
  }
  if (!isGrouping(summary.grouping, summary.groupCategories) || summary.groupCategories.length !== summary.groups.length) {
    return 'A dot plot result must hold the categories of its groups';
  }
  if (result.dendrogram !== null && !isDendrogramOrder(result.dendrogram, summary.groups.length)) {
    return 'A dot plot result must hold the order its groups took from a dendrogram, or none';
  }
  return null;
}

/** Differential expression (`de-analysis-ui.js`): its gene table, its summary and how its replicates were tested. */
function differentialProblem(full) {
  const replicates = full?.summary?.replicates;
  const ok = Array.isArray(full?.results) && typeof full.summary === 'object' && full.summary !== null
    && typeof full.summary.matrix === 'string' && typeof full.summary.matrixLabel === 'string'
    && typeof full.summary.counts === 'boolean' && isValuesRecord(full.summary.values)
    && replicates !== undefined
    && (replicates === null || (
      Number.isSafeInteger(replicates.genesWithUnmeasuredSamples) &&
      Number.isSafeInteger(replicates.samplesInBoth) && typeof replicates.paired === 'boolean' &&
      typeof replicates.model === 'object' && replicates.model !== null
    ));
  return ok ? null : 'A differential expression result must hold its gene table, summary and expression matrix';
}

/** Correlation (`correlation-analysis-ui.js`): its pages and the two variables it read. */
function correlationProblem(result) {
  const metadata = result?.metadata;
  if (result?.type !== 'correlation' || !Array.isArray(result.data) || metadata === null || typeof metadata !== 'object') {
    return 'A correlation result must hold its pages and variables';
  }
  return correlationVariableProblem(metadata.variableX, 'Correlation result X variable')
    ?? correlationVariableProblem(metadata.variableY, 'Correlation result Y variable');
}

/** Composition (`composition-ui.js`): its counts per cell type and unit, and its test. */
function compositionProblem(result) {
  const composition = result?.composition;
  const ok = result?.type === 'composition' && result.plotType === 'composition-bars' && Object.hasOwn(result, 'data')
    && composition !== null && typeof composition === 'object'
    && composition.counts instanceof Uint32Array
    && composition.conditionOfUnit instanceof Int32Array
    && (composition.samplesInBoth === null || Number.isSafeInteger(composition.samplesInBoth))
    && composition.test !== undefined
    && (composition.test === null || (composition.test.pairs !== undefined && composition.test.pairsTested !== undefined));
  return ok ? null : 'A composition result must hold its counts per cell type and unit';
}

/**
 * Gene signature (`gene-signature-ui.js`): its sets each with its field,
 * result, genes and statistics a group; its groups each with its cells
 * ascending; what they were scored by.
 */
function signatureProblem(payload) {
  if (
    !Array.isArray(payload?.sets) || !Array.isArray(payload.unscored) || !Array.isArray(payload.groups) ||
    typeof payload.method !== 'string' || (payload.groupBy !== null && (typeof payload.groupBy !== 'string' || payload.groupBy.length === 0)) ||
    typeof payload.counts !== 'boolean' || !isValuesRecord(payload.values)
  ) {
    return 'A gene signature result must hold its sets, its groups, what they were scored by and their values';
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
  }
  return resultGroupsProblem(payload.groups, group => group?.pageId, 'The gene signature result');
}

/**
 * The rules of each analysis that keeps a result, by its name
 * (`ANALYSIS_MODES` `name`, the kind its envelope carries).
 * @type {ReadonlyMap<string, (payload: any) => string|null>}
 */
const PAYLOAD_PROBLEMS = new Map([
  ['markers', markersProblem],
  ['differential', differentialProblem],
  ['dotplot', dotplotProblem],
  ['signature', signatureProblem],
  ['composition', compositionProblem],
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
    throw new TypeError(`The analysis "${kind}" keeps no result in a session: it recomputes it from its settings`);
  }
  const payload = readResultEnvelope(envelope, kind);
  const problem = problemOf(payload);
  if (problem !== null) throw new TypeError(problem);
  return payload;
}
