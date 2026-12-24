/**
 * @fileoverview An enrichment as an AnnData keeps it, `uns['enrichment']`:
 * "Save AnnData with this state…" writes it for each enrichment of the state
 * (`shared/analysis-records.js`), and cellucid-python and cellucid-r write
 * the same record from the same session, by the names of
 * `enrichmentRecordJson`.
 *
 * - `params`: `method` (`gsea`, `ora`, `ulm`), `source` (`markers`,
 *   `differential` or `programs`) with what it is of, a Marker genes result's
 *   obs column (`groupby`, as the object written names it, as every group is
 *   by the name its category has there), a contrast (`contrast`:
 *   "T cells vs B cells") or the obsm table of gene programs (`programs`:
 *   `X_cnmf`, whose columns the groups are, by the names they have there),
 *   and the options that decided the numbers (`RECORDED_OPTIONS`), a gene
 *   list's with the filters its genes passed, or its length.
 * - `gene_sets` (`network` for an activity): the library file, its version,
 *   license and citation, and which of its genes the data have
 *   (`library-words.js` `fileRecord`, the record a computed activity keeps).
 * - `table`: a data frame, a row a group and set: the group, the set, its
 *   numbers by the names of the CSV (`NUMBERS_OF_SET`), and the genes that
 *   make it, `;` apart, by their var index names. A group's sets stand
 *   strongest first, as the table on screen has them. A number there is none
 *   of is NaN.
 *
 * Pure (importable in Node).
 *
 * @module analysis/enrichment/enrichment-record
 */

import { METHOD_READS, testedAgainst } from './enrichment-library.js';
import { EFFECTS, NUMBERS_OF_SET, genesBehind, strongestFirst } from './enrichment-table.js';

/** The `uns` key an enrichment is kept under; a second is numbered (`enrichment_2`). */
export const ENRICHMENT_KEY = 'enrichment';

/** The options that decide the numbers and the filters of a gene list, by their names in `params`. */
const RECORDED_OPTIONS = Object.freeze({
  rankBy: 'rank_by', direction: 'direction', background: 'background', minCells: 'min_cells', minSize: 'min_size', maxSize: 'max_size',
  minTargets: 'min_targets', weight: 'weight', draws: 'first_draws', sampleSize: 'sample_size', seed: 'seed',
});
const RECORDED_FILTERS = Object.freeze({ maxAdjP: 'max_adj_p', minLog2FC: 'min_log2fc', minPct: 'min_pct', maxPctRef: 'max_pct_ref', topGenes: 'top_genes' });

/** What a result it was read from is of, by the name `params` gives it. */
const READ_OF = Object.freeze({ markers: 'groupby', differential: 'contrast', programs: 'programs' });

/**
 * The names as the exact bytes of the shared `enrichment-record.json`, which
 * cellucid-python and cellucid-r read to write the same record: by the
 * result read, what it is of, the options'
 * and the filters', and by method the numbers of a set with the array that
 * holds each, the one a table is ordered by, and what its library file is
 * under.
 */
export function enrichmentRecordJson() {
  return `${JSON.stringify({
    schema: 1, sources: READ_OF, options: RECORDED_OPTIONS, filters: RECORDED_FILTERS, numbers: NUMBERS_OF_SET,
    effects: Object.fromEntries(Object.entries(EFFECTS).map(([method, { key }]) => [method, key])),
    library: Object.fromEntries(Object.entries(METHOD_READS).map(([method, { recordKey }]) => [method, recordKey])),
  }, null, 2)}\n`;
}

/** What `names` names of `values`, by those names. */
const renamed = (values, names) => Object.fromEntries(Object.entries(names).filter(([key]) => Object.hasOwn(values, key)).map(([key, name]) => [name, values[key]]));

/**
 * The record of an enrichment, as `CopyChanges.uns` takes it, in steps of a
 * row each: a hundred thousand sets of twenty groups name their genes.
 *
 * @param {import('./enrichment-table.js').Enrichment} enrichment
 * @param {{idOf?: (name: string) => string, groupby?: string, groupNames?: ReadonlyArray<string>}} [read] - `idOf`: a gene's
 *   var index name from the name the result holds; `groupby`: the column its groups are of as the object written names
 *   it, and `groupNames`: each of its columns as that column's categories, or the table of the programs, are called
 *   there (`anndata-copy.js` `groupNamesOf`); the result's own names by default
 * @returns {Generator<void, Record<string, unknown>, void>}
 */
export function* enrichmentRecordSteps(enrichment, {
  idOf = name => name, groupby = enrichment.source.of, groupNames = enrichment.columns.map(column => column.name),
} = {}) {
  const { method, source, parameters, filters, library, columns, sets } = enrichment;
  const numbers = NUMBERS_OF_SET[method];
  const rows = columns.reduce((sum, column) => sum + column.set.length, 0);
  const group = [];
  const set = [];
  const genes = [];
  /** @type {Array<{name: string, array: string, values: Int32Array|Float64Array}>} */
  const held = Object.entries(numbers).map(([name, array]) => ({ name, array, values: columns[0][array] instanceof Int32Array ? new Int32Array(rows) : new Float64Array(rows) }));
  for (const [at, column] of columns.entries()) {
    for (const place of strongestFirst(enrichment, column)) {
      for (const { array, values } of held) values[group.length] = column[array][place];
      group.push(groupNames[at]);
      set.push(sets.names[column.set[place]]);
      genes.push(genesBehind(enrichment, column, place).map(gene => idOf(gene)).join(';'));
      yield;
    }
  }
  return {
    params: {
      method, source: source.analysis, [READ_OF[source.analysis]]: source.analysis === 'markers' ? groupby : source.of,
      ...renamed(parameters, RECORDED_OPTIONS), ...(filters === null ? {} : renamed(filters, RECORDED_FILTERS)),
    },
    [testedAgainst(enrichment).recordKey]: library.record,
    table: {
      $frame: {
        index: Array.from({ length: rows }, (_, row) => String(row)),
        columns: [{ name: 'group', values: group }, { name: 'set', values: set }, ...held.map(({ name, values }) => ({ name, values })), { name: 'genes', values: genes }],
      },
    },
  };
}
