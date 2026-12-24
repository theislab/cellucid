/**
 * @fileoverview The results of one Compute method, read as the tables they
 * keep (`uns.table`), for the analysis that draws them and for an agent that
 * lists them: ligand-receptor interactions (`interaction-reads.js`) and the
 * copy number of groups along the genome (`copy-number-reads.js`). One
 * reading, so everything that names a group of a table names it alike.
 *
 * A table is read once, for whichever asks first, and kept while one of the
 * last `TABLES_KEPT` read: a page shows two at most. Another set of values
 * (made again, by other code) or a category renamed since is another table.
 *
 * Nothing here computes: a result whose values are not in this browser is
 * refused, saying how to make them (`compute.make`).
 *
 * @module app/compute/table-reads
 */

import { ActionRefused } from '../actions/dispatcher.js';
import { quoteName } from '../actions/targets/names.js';
import { cellScopeParts } from '../analysis/shared/cell-scope.js';
import { presentedRef } from '../../data/anndata/element-slots.js';
import { specOfRead } from '../../data/kept/computed-format.js';
import { groupsNamedNow, recipeNow } from './candidates.js';
import { indexOf } from './computed-value.js';
import { cellsNamedBy } from './methods/define-method.js';
import { methodOf } from './methods/index.js';
import { STATES, VALUES_REFUSALS } from './results.js';

/** The tables kept: the two a comparison draws. */
const TABLES_KEPT = 2;

/**
 * @typedef {Object} TableOwners
 * @property {object} state
 * @property {ReturnType<typeof import('./computed-data.js').createComputedData>} computed
 * @property {() => (object|null)} getAdapter
 * @property {ReturnType<typeof import('./results.js').createResultReads>} results
 */

/**
 * What every read of a method's table says of its result.
 *
 * @typedef {Object} TableRead
 * @property {string} result - Its name, as `compute.list` gives it
 * @property {string[]} cells - The groups, the page or the view its cells were named by; none for every cell
 * @property {string} field - The field the groups of its table are of, as it is called now
 * @property {any} record - What the method kept beside the table: how it was made
 * @property {any} recipe - The result's recipe, by the names its fields and categories have now
 * @property {string[]} notes - What its method says to know before relying on it
 * @property {{fields: string[], pages: string[]}} of - The groups of cells its numbers are of
 * @property {any} table
 */

/**
 * @template T
 * @param {TableOwners} owners
 * @param {{method: string, noun: string, type: string, table: string, record: string, groups: string,
 *   columns?: ((element: any) => string[])|null, made: (spec: any, names: ReadonlyArray<string>) => T}} of -
 *   `noun`: what its result is called in a refusal ("ligand-receptor result"), of the action `type`; `table`, `record`: the
 *   roles of its outputs that are read; `groups`: the role of the input whose categories are the table's groups; `columns`:
 *   the columns of the table it takes (null: every one); `made`: the table, of what was read and what its groups are called now
 */
export function createTableReads({ state, computed, getAdapter, results }, { method, noun, type, table: tableRole, record: recordRole, groups, columns = null, made }) {
  /** The tables read last, by what they were read of, the oldest first. @type {Map<string, T>} */
  const tables = new Map();

  /** The rows of the method's results, the oldest first (`results.js` `rows`). */
  const rows = options => results.rows(options).filter(row => row.method === method);

  /** The element of a result an output of its is. */
  const elementOf = (result, role) => result.elements.find(each => each.slot === 'uns' && each.key === result.recipe.keys[role]);

  const mounted = id => indexOf(computed.value()).byId.get(id) ?? null;

  /** The field the groups of a result's table are of, by the names of its recipe. */
  const fieldIn = recipe => recipe.inputs.find(input => input.role === groups).key;

  /**
   * One output of a result, whole or some columns of it.
   * @returns {Promise<any>} The element spec: its `table`, or its `value`
   */
  async function readOutput(result, role, { some = null, signal }) {
    const key = result.recipe.keys[role];
    const element = elementOf(result, role);
    const at = { slot: element.slot, key, modality: element.modality ?? null };
    const code = computed.statusOf(result.id)?.code ?? null;
    return specOfRead({ ...at, role }, await getAdapter().computedRead(result.id, at, { code, signal, ...(some === null ? {} : { columns: some(element) }) }));
  }

  /** What the groups of a result's table are called now, by their codes. */
  const namesOf = (result, signal) => computed.categoriesNow(result, groups, elementOf(result, tableRole).about.categories, { signal });

  async function tableOf(result, signal) {
    const names = await namesOf(result, signal);
    const key = JSON.stringify([result.id, computed.statusOf(result.id)?.code ?? null, names]);
    const held = tables.get(key);
    if (held !== undefined) {
      // The one just asked for is let go last.
      tables.delete(key);
      tables.set(key, held);
      return held;
    }
    const table = made(await readOutput(result, tableRole, { some: columns, signal }), names);
    tables.set(key, table);
    for (const each of tables.keys()) if (tables.size > TABLES_KEPT) tables.delete(each);
    return table;
  }

  /**
   * What the cells of a result were named by, as a person would call it: its groups, its page or the view, and the
   * view beside the two where the result is of those it showed of them; none for every cell.
   * @returns {string[]}
   */
  function cellsOf(row) {
    const cells = row.asked.params.cells;
    const { page } = cellsNamedBy(cells);
    const named = page === null ? (cells?.categories ?? []).map(String) : [page];
    return cellScopeParts(cells).among === 'visible' ? [...named, 'visible cells'] : named;
  }

  // A result removed takes its table with it.
  const stop = computed.subscribe(() => {
    for (const key of tables.keys()) if (mounted(JSON.parse(key)[0]) === null) tables.delete(key);
  });

  return Object.freeze({
    rows,
    mounted,
    cellsOf,
    /** Whether the values of a row are in this browser. */
    made: row => row.state !== STATES.notMade,
    /** The table of a row where it was read already, else null. @returns {T|null} */
    held: row => [...tables].findLast(([key]) => JSON.parse(key)[0] === row.id)?.[1] ?? null,
    /** The groups its run found, by their names then; none once its result is gone. @returns {string[]} */
    groupsRun(row) {
      const result = mounted(row.id);
      return result === null ? [] : elementOf(result, tableRole).about.categories.map(String);
    },
    /** The field the groups of a row are of, as it is called now; null once its result is gone. @returns {string|null} */
    fieldOf(row) {
      const result = mounted(row.id);
      return result === null ? null : fieldIn(recipeNow(state, result));
    },
    /** That field by the name no rename changes: its key in the file, or the id of the person's own; null once its result is gone. @returns {string|null} */
    lastingFieldOf(row) {
      const result = mounted(row.id);
      return result === null ? null : result.own?.[groups]?.field ?? presentedRef(result.recipe.inputs.find(({ role }) => role === groups)).key;
    },
    /**
     * The digest of the numbered clusters the groups of a row are (`state/domains/fields.js`, "Numbered groups"), whichever
     * their field shows now; undefined for groups with names of their own, null where it was not known.
     */
    numberedOf: row => mounted(row.id)?.clusters?.[groups]?.of,
    /**
     * The table of a mounted result, and what is known of the result.
     *
     * @param {string} id - The result's id
     * @param {{signal?: AbortSignal|null}} [options]
     * @returns {Promise<TableRead & {table: T}>}
     */
    async read(id, { signal = null } = {}) {
      const row = rows().find(each => each.id === id);
      const result = mounted(id);
      if (row === undefined || result === null) throw new ActionRefused(`That ${noun} was removed.`, { code: 'no-such-result', type });
      if (computed.statusOf(id)?.made !== true) {
        throw new ActionRefused(`${quoteName(row.result)}'s values are not in this browser: make them first (compute_make).`, { code: VALUES_REFUSALS.notMade, type });
      }
      const [table, { value: record }] = await Promise.all([tableOf(result, signal), readOutput(result, recordRole, { signal })]);
      const recipe = recipeNow(state, result);
      return {
        result: row.result, cells: cellsOf(row), field: fieldIn(recipe), record, recipe,
        notes: result.summary === null ? [] : methodOf(method).notes(result.summary),
        of: groupsNamedNow(state, result), table,
      };
    },
    /** Every column of a result's table, with what its groups are called now: the file of it. */
    async whole(id, { signal = null } = {}) {
      const result = mounted(id);
      return { names: await namesOf(result, signal), columns: (await readOutput(result, tableRole, { signal })).table.columns };
    },
    remove() {
      stop();
      tables.clear();
    },
  });
}
