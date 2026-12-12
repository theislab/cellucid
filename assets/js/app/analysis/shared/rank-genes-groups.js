/**
 * @fileoverview A Marker genes result as scanpy keeps one:
 * `uns['rank_genes_groups']`, the record `sc.tl.rank_genes_groups(...,
 * pts=True)` writes and `sc.get.rank_genes_groups_df` and
 * `sc.pl.rank_genes_groups` read. "Save AnnData with this state…" writes it
 * for each Marker genes result of the state (`app/history/exports/anndata-copy.js`),
 * and cellucid-python and cellucid-r write the same record from the same
 * session, reading the scanpy names below as the shared
 * `rank-genes-groups-names.json` (`scanpyNamesJson`).
 *
 * - `params`: `groupby` (the obs column its groups are the categories of,
 *   as the object written names it: a column the same apply renames, or an
 *   earlier one did, by its name there), `reference` (`rest`, or the reference group's
 *   name), `method` and `corr_method` in scanpy's words (`SCANPY_METHODS`,
 *   `SCANPY_CORRECTIONS`), `use_raw` (the result read `raw.X`) and `layer`
 *   (the layer it read; absent when none).
 * - `names`, `scores`, `logfoldchanges`, `pvals`, `pvals_adj`: record
 *   arrays, one field a tested group (its name), one row a gene of the
 *   result. A group's rows are its tested genes by score, highest first
 *   (scanpy's order without `rankby_abs`; a tie to the gene first in the
 *   dataset), then the genes it has no test for, in dataset order, with NaN
 *   statistics: every group has a row for every gene, so a record of
 *   `n_genes` rows is whole. `names` holds each gene's var index name (the
 *   identifier `idOf` gives), not the name the data mapping shows.
 * - `pts` (and `pts_rest` when the reference is the rest): data frames of
 *   the genes by the tested groups, the share of a group's cells (of the
 *   rest's) in which the gene is non-zero: Cellucid's percents over 100.
 *
 * The markers' own statistics scanpy has no key for (AUROC, a small
 * group's fate) are not written (the CSV export keeps them).
 *
 * Text is fixed-width in a record array (anndata writes one so to Zarr),
 * and a data frame's columns are paths: `CopyChanges.uns` takes the record
 * as `{$records}` and `{$frame}` leaves (`data/anndata/write/changes.js`,
 * `element-writer.js`), which check every name.
 *
 * Pure: importable in Node, a worker and the page.
 *
 * @module shared/rank-genes-groups
 */

import { matrixRef } from '../../../data/anndata/element-slots.js';

/** The `uns` key scanpy keeps the record under; a second is numbered (`rank_genes_groups_2`). */
export const RANK_GENES_GROUPS_KEY = 'rank_genes_groups';

/**
 * Cellucid's test (`metadata.method`) in scanpy's words (`params.method`).
 * Its keys are the tests the options offer (`options/marker-options.js`).
 */
export const SCANPY_METHODS = Object.freeze({
  wilcox: 'wilcoxon',
  ttest: 't-test',
  ttest_overestim_var: 't-test_overestim_var',
});

/**
 * Cellucid's multiple-testing correction (`metadata.correction`) in scanpy's
 * words (`params.corr_method`). Its keys are the corrections the options offer.
 */
export const SCANPY_CORRECTIONS = Object.freeze({
  bh: 'benjamini-hochberg',
  bonferroni: 'bonferroni',
});

/** `value`'s row of a scanpy table, or null: only the table's own rows (never `constructor`). */
function scanpyName(table, value) {
  return typeof value === 'string' && Object.hasOwn(table, value) ? table[value] : null;
}

/**
 * Both tables as the exact bytes of the shared `rank-genes-groups-names.json`,
 * which cellucid-python and cellucid-r read to write the same record.
 */
export function scanpyNamesJson() {
  return `${JSON.stringify({ schema: 1, methods: SCANPY_METHODS, corrections: SCANPY_CORRECTIONS }, null, 2)}\n`;
}

/**
 * The cells a Marker genes result was computed on, and whether they were
 * the cells genes were read for (a cell-major file's gene sample). Against
 * the rest, every cell of its groups (the cells in its scope with a
 * category of the column it grouped by: a group not tested is in the rest);
 * against a group, the tested groups' cells and that group's.
 *
 * @param {{stats: {groups: ReadonlyArray<{cellCount: number, tested: boolean, reference?: boolean}>}, metadata: {geneSample?: object|null}}} result
 * @returns {{cells: number, geneSample: boolean}}
 */
export function markersComputedOn({ stats, metadata }) {
  const against = stats.groups.some(group => group.reference === true);
  let cells = 0;
  for (const group of stats.groups) if (!against || group.tested === true || group.reference === true) cells += group.cellCount;
  return { cells, geneSample: (metadata.geneSample ?? null) !== null };
}

/**
 * The order of a group's rows: its tested genes (a p-value) by score,
 * highest first, a tie (or a score that is not a number) to the gene first
 * in the dataset; then the genes it has no test for, in dataset order.
 */
function rowOrder(scores, pValues) {
  const tested = [];
  const untested = [];
  for (let gene = 0; gene < pValues.length; gene++) (Number.isNaN(pValues[gene]) ? untested : tested).push(gene);
  const key = gene => (Number.isNaN(scores[gene]) ? -Infinity : scores[gene]);
  tested.sort((a, b) => key(b) - key(a) || a - b);
  return { order: [...tested, ...untested], tested: tested.length };
}

/** A statistic of one group in row order: its tested genes' values, NaN for the rest. */
function inOrder(Type, values, order, tested) {
  const out = new Type(order.length).fill(Number.NaN);
  for (let row = 0; row < tested; row++) out[row] = values[order[row]];
  return out;
}

/** Percents (Cellucid's) as fractions (scanpy's), as float64. */
const fractions = percents => Float64Array.from(percents, value => value / 100);

/**
 * The record `uns['rank_genes_groups']` of a Marker genes result
 * (`genes-panel-ui.js` `_exportResult`'s payload, decoded), as
 * `CopyChanges.uns` takes it.
 *
 * @param {{stats: import('../genes-panel/constants.js').MarkerStatistics, metadata: Object}} result
 * @param {{matrix: string, idOf?: (name: string) => string, groupby?: string}} read - `matrix`: the matrix the
 *   result read (`X`, `raw` or `layer:<name>`; the mapped one resolved); `idOf`: a gene's var index name from the
 *   name the result holds (`gene-sets.js` `geneIdentities`); `groupby`: the column it grouped by as the object
 *   written names it (`anndata-copy.js` `columnNamesAfter`), the result's own `groupBy` by default
 * @returns {Record<string, unknown>}
 */
export function rankGenesGroupsOf({ stats, metadata }, { matrix, idOf = name => name, groupby = metadata.groupBy }) {
  const method = scanpyName(SCANPY_METHODS, metadata.method);
  if (method === null) throw new RangeError(`A Marker genes result tested with '${String(metadata.method)}' has no scanpy name.`);
  const corr = scanpyName(SCANPY_CORRECTIONS, metadata.correction);
  if (corr === null) throw new RangeError(`A Marker genes result corrected with '${String(metadata.correction)}' has no scanpy name.`);
  const read = matrixRef(matrix);
  const reference = stats.groups.find(group => group.reference === true) ?? null;
  const params = {
    groupby,
    reference: reference === null ? 'rest' : String(reference.groupName),
    method,
    use_raw: read.slot === 'raw',
    ...(read.slot === 'layers' ? { layer: read.key } : {}),
    corr_method: corr,
  };
  const ids = stats.genes.map(gene => idOf(gene));
  const fields = { names: [], scores: [], logfoldchanges: [], pvals: [], pvals_adj: [] };
  const pts = [];
  const ptsRest = [];
  stats.groups.forEach((group, index) => {
    if (group.tested !== true) return;
    const name = String(group.groupName);
    const { order, tested } = rowOrder(stats.scoresByGroup[index], stats.pValuesByGroup[index]);
    fields.names.push({ name, values: order.map(gene => ids[gene]) });
    fields.scores.push({ name, values: inOrder(Float32Array, stats.scoresByGroup[index], order, tested) });
    fields.logfoldchanges.push({ name, values: inOrder(Float32Array, stats.log2FoldChangeByGroup[index], order, tested) });
    fields.pvals.push({ name, values: inOrder(Float64Array, stats.pValuesByGroup[index], order, tested) });
    fields.pvals_adj.push({ name, values: inOrder(Float64Array, stats.adjustedPValuesByGroup[index], order, tested) });
    pts.push({ name, values: fractions(stats.pctInByGroup[index]) });
    ptsRest.push({ name, values: fractions(stats.pctRefByGroup[index]) });
  });
  const rows = ids.length;
  const record = { params };
  for (const [key, list] of Object.entries(fields)) record[key] = { $records: { rows, fields: list } };
  record.pts = { $frame: { index: ids, columns: pts } };
  if (reference === null) record.pts_rest = { $frame: { index: ids, columns: ptsRest } };
  return record;
}
