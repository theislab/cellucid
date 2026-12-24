/**
 * @fileoverview The ligand-receptor results Compute holds, read as tables of
 * interactions (`interactions.js`, `table-reads.js`): for the page that draws
 * them (`analysis/ui/analysis-types/communication-ui.js`) and for an agent
 * that lists them (`compute.interactions`). One reading, so the two name a
 * cell type, a list and a shuffle alike.
 *
 * @module app/compute/interaction-reads
 */

import { ActionRefused } from '../actions/dispatcher.js';
import { listNames, quoteName } from '../actions/targets/names.js';
import { fileTitle } from '../../data/library/library-words.js';
import { formatCountOf } from '../../utils/format-units.js';
import { INTERACTIONS_METHOD, columnsRead, interactionTable, listedColumns, listedRow, pairsListed, rowsPassing } from './interactions.js';
import { createTableReads } from './table-reads.js';

/** The action whose refusals these are. */
const TYPE = 'compute.interactions';

/** How a ligand-receptor result is read: the outputs and the input of the method it is made of. */
const READING = Object.freeze({ method: INTERACTIONS_METHOD, noun: 'ligand-receptor result', type: TYPE, table: 'pairs', record: 'record', groups: 'groupby', columns: columnsRead, made: interactionTable });

/**
 * @typedef {import('./table-reads.js').TableRead & {
 *   list: import('../../data/library/library-words.js').LibraryFileRecord,
 *   shuffles: number|null,
 *   table: import('./interactions.js').InteractionTable,
 * }} InteractionsRead - `field`: the field its cell types are of; `list`: the list of pairs it was asked of; `shuffles`: those
 *   behind CellPhoneDB's p, null for none
 */

/** @param {import('./table-reads.js').TableOwners} owners */
export function createInteractionReads(owners) {
  const { results } = owners;
  const tables = createTableReads(owners, READING);
  const { rows } = tables;

  /**
   * The interactions of a mounted result.
   *
   * @param {string} id - The result's id
   * @param {{signal?: AbortSignal|null}} [options]
   * @returns {Promise<InteractionsRead>}
   */
  async function read(id, options) {
    const said = await tables.read(id, options);
    return { ...said, list: said.record.resource, shuffles: said.record.params.n_perms ?? null };
  }

  /** The result a read names, else the newest; refused where there is none, or it holds something else. */
  function rowAsked(name, options) {
    const held = rows(options);
    const row = name === undefined ? held.at(-1) : results.row(name, options);
    const others = held.length === 0 ? 'compute one first (compute_liana)' : `the results that do are ${listNames(held.map(each => each.result))}`;
    if (row === undefined) throw new ActionRefused(`No ligand-receptor interactions were computed here: ${others}.`, { code: 'no-interactions', type: TYPE });
    if (row.method !== INTERACTIONS_METHOD) throw new ActionRefused(`${quoteName(row.result)} holds no ligand-receptor interactions; ${others}.`, { code: 'result-without-interactions', type: TYPE });
    return row;
  }

  /** What the read's filter names of a table: a cell type is one of its own; a gene no row holds is said in a note. */
  function filterAsked(params, { result, table }) {
    for (const type of [...params.source ?? [], ...params.target ?? []]) {
      if (!table.types.includes(type)) {
        throw new ActionRefused(`${quoteName(type)} is no cell type of ${quoteName(result)}; its types are ${listNames(table.types)}.`, { code: 'no-such-cell-type', type: TYPE });
      }
    }
    return {
      from: params.source ?? null, to: params.target ?? null, genes: params.genes ?? null, ligands: params.ligand ?? null, receptors: params.receptor ?? null,
      maxSpecificity: params.max_specificity_rank, maxMagnitude: params.max_magnitude_rank,
    };
  }

  /**
   * `compute.interactions`: the rows of a result that pass, or the pairs of
   * cell types with how many of them they have.
   *
   * @param {Record<string, any>} params
   * @param {{signal?: AbortSignal|null, meta?: {summariesOnly?: boolean}|null}} ctx
   */
  async function list(params, { signal = null, meta = null }) {
    const row = rowAsked(params.result, { withheld: meta?.summariesOnly === true });
    const said = await read(row.id, { signal });
    const { table } = said;
    const passing = rowsPassing(table, params.rank_by, filterAsked(params, said));
    const byTypes = params.show === 'pairs';
    const pairs = byTypes ? pairsListed(table, passing) : [];
    const [from, to] = [params.offset, params.offset + params.top];
    return {
      result: said.result, columns: byTypes ? ['source', 'target', 'interactions'] : listedColumns(table),
      rows: byTypes
        ? pairs.slice(from, to).map(({ source, target, interactions }) => [source, target, interactions])
        : Array.from(passing.subarray(from, to), row => listedRow(table, row)),
      total_rows: byTypes ? pairs.length : passing.length, passing: passing.length, interactions: table.rows, types: [...table.types],
      of: said.of, list: fileTitle(said.list),
      notes: [
        ...(passing.length === 0 && table.rows > 0 ? [`None of its ${formatCountOf(table.rows, 'interaction')} passes what was asked: raise max_specificity_rank (null for no limit), or ask of other types or genes.`] : []),
        ...said.notes,
      ],
      stale: row.stale, stale_reasons: row.staleReasons, other_cells: row.otherCells?.sentence ?? null,
    };
  }

  return Object.freeze({
    ...tables,
    /** The cell types of a row: those with an interaction once its table was read, until then the categories its run found. */
    typesOf: row => tables.held(row)?.types ?? tables.groupsRun(row),
    read,
    list,
  });
}
