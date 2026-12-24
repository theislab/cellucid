/**
 * @fileoverview The analyses whose results an AnnData keeps in `uns`: under
 * which key, as what record, and what the result was computed on. "Save
 * AnnData with this state…" writes them (`app/history/exports/anndata-copy.js`
 * `planAnalyses`), and cellucid-python and cellucid-r the same ones from the
 * same session. An analysis that is not here is presentation: its settings
 * and results stay in the session.
 *
 * Pure (importable in Node).
 *
 * @module analysis/shared/analysis-records
 */

import { ENRICHMENT_KEY, enrichmentRecordSteps } from '../enrichment/enrichment-record.js';
import { finishStepsInSlices } from './concurrency-utils.js';
import { RANK_GENES_GROUPS_KEY, rankGenesGroupsOf } from './rank-genes-groups.js';
import { markersComputedOn } from './run-cells.js';

/**
 * @typedef {Object} AnalysisRecord
 * @property {string} title - The analysis as its panel names it
 * @property {string} key - The `uns` key of its record; a second is numbered (`rank_genes_groups_2`)
 * @property {(result: any) => import('../enrichment/enrichment-source.js').SourceRead & {mapped: boolean,
 *   foldChange: import('../operations/gene-statistics.js').FoldChange}} computedOn - The
 *   cells, the matrix and its values, and what its fold changes are made of; `mapped`: the matrix the data mapping shows, whose genes the mapping names
 * @property {(result: any) => GroupedBy|TableOfGroups|null} groupedBy - The column its groups are of, or the table they are the
 *   columns of; null where they are of none
 * @property {(result: any, names: {idOf: (gene: string) => string, groupby?: string, groupNames?: string[]}) => Promise<Record<string, unknown>>} recordOf -
 *   The record as `CopyChanges.uns` takes it; `idOf`: a gene's var index name from its name in the result; `groupby` and
 *   `groupNames`: that column and each of the groups as the object written names them, the result's own names by default
 */

/**
 * @typedef {Object} GroupedBy - The groups of a result, as it names them (`shared/result-names.js`)
 * @property {string} groupBy - The field they are the categories of
 * @property {import('./dendrogram-order.js').Grouping} grouping - Its column, and its categories at the run
 * @property {string[]} names - Each group's name
 * @property {number[]} places - Each group's place among those categories, −1 for small groups pooled
 */

/**
 * @typedef {Object} TableOfGroups - The groups of a result that are the columns of a computed table (gene programs)
 * @property {string} result - The id of the computed result the table is of
 * @property {string[]} columns - Of each group, its column's name at the table's run
 * @property {string[]} names - What each was called at the result's run
 */

/** @type {ReadonlyMap<string, AnalysisRecord>} By the analysis's name (`ANALYSIS_MODES`), the kind its envelope carries. */
export const ANALYSIS_RECORDS = new Map([
  ['markers', {
    title: 'Marker genes', key: RANK_GENES_GROUPS_KEY,
    computedOn: ({ stats, metadata }) => ({ ...markersComputedOn({ stats, metadata }), ...metadata.matrixRead, values: metadata.values, foldChange: metadata.foldChange, mapped: metadata.matrix === 'mapped' }),
    groupedBy: ({ stats, metadata }) => ({
      groupBy: metadata.groupBy, grouping: metadata.grouping, names: stats.groups.map(group => String(group.groupName)), places: metadata.groupCategories,
    }),
    recordOf: async (result, names) => rankGenesGroupsOf(result, { matrix: result.metadata.matrixRead.matrix, ...names }),
  }],
  ['enrichment', {
    title: 'Enrichment', key: ENRICHMENT_KEY,
    computedOn: ({ source }) => ({ ...source.read, foldChange: source.foldChange, mapped: source.matrix === 'mapped' }),
    groupedBy: ({ source, columns }) => {
      const names = columns.map(column => column.name);
      if (source.analysis === 'programs') return { result: source.result, columns: columns.map(column => column.id), names };
      return source.grouping === null ? null : { groupBy: source.of, grouping: source.grouping, names, places: columns.map(column => /** @type {number} */ (column.category)) };
    },
    recordOf: (result, names) => finishStepsInSlices(enrichmentRecordSteps(result, names)),
  }],
]);
