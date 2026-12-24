/**
 * @fileoverview The copy number results Compute holds, read as tables of the
 * groups along the genome (`genome-table.js`, `table-reads.js`), for the
 * page that draws them (`analysis/ui/analysis-types/genome-heatmap-ui.js`).
 *
 * @module app/compute/copy-number-reads
 */

import { presentedRef } from '../../data/anndata/element-slots.js';
import { askedNow } from './candidates.js';
import { COPY_NUMBER_METHOD, genomeTable } from './genome-table.js';
import { createTableReads } from './table-reads.js';

/** How a copy number result is read: the outputs and the input of the method it is made of. */
const READING = Object.freeze({ method: COPY_NUMBER_METHOD, noun: 'copy number result', type: 'compute.result', table: 'windows', record: 'record', groups: 'groupby', made: genomeTable });

/**
 * @typedef {import('./table-reads.js').TableRead & {
 *   normal: {field: string, categories: string[]},
 *   arms: string,
 *   table: import('./genome-table.js').GenomeTable,
 * }} CopyNumberRead - `field`: the field of its rows; `normal`: the normal cells it was read against, by the names they have now;
 *   `arms`: each cell's mean on every arm, by its obsm key as the page names it
 */

/** @param {import('./table-reads.js').TableOwners} owners */
export function createCopyNumberReads(owners) {
  const tables = createTableReads(owners, READING);
  return Object.freeze({
    ...tables,
    /** The groups of a row, as its table names them. */
    groupsOf: row => tables.held(row)?.groups ?? tables.groupsRun(row),
    /** The chromosomes of a row: known once its table was read. */
    chromosomesOf: row => (tables.held(row)?.chromosomes ?? []).map(({ name }) => name),
    /**
     * @param {string} id - The result's id
     * @param {{signal?: AbortSignal|null}} [options]
     * @returns {Promise<CopyNumberRead>}
     */
    async read(id, options) {
      const said = await tables.read(id, options);
      const result = tables.mounted(id);
      const arms = result.elements.find(({ slot, key }) => slot === 'obsm' && key === said.recipe.keys.arms);
      return { ...said, normal: askedNow(owners.state, result).reference, arms: presentedRef(arms).key };
    },
  });
}
