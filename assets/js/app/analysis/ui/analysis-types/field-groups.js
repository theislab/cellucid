/**
 * @fileoverview The categories of a categorical field as group-picker groups
 * — id, name, cell count and color — as a form lists them before a run:
 * Composition's "Only these cell types" and conditions, Differential
 * expression's groups, Dot plot's "Groups to show". Each count is of the
 * cells the run would take (`cellsToCount`), the ones it goes on to say.
 *
 * The counts come from one pass over the field's codes in a worker
 * (`COMPOSITION_COUNTS` with one unit), so describing a field of ten million
 * cells never holds the page. A field is read once, and counted again when the
 * cells are others: until then its categories stand without counts.
 * While one pass runs the newest cells asked for wait, so a filter being
 * dragged costs one pass at a time. The caller hears when an answer arrives
 * and redraws its form.
 *
 * @module analysis-types/field-groups
 */

import { getComputeManager } from '../../operations/compute-manager.js';
import { OperationType } from '../../operations/operations.js';
import { fieldCategoryCss } from '../../../utils/category-state.js';
import { categoryDisplayName } from '../../../actions/targets/names.js';
import { pageNamedBy } from '../../shared/cell-scope.js';
import { cellScope } from '../../shared/run-cells.js';

/**
 * The cells a form counts its groups on.
 * @typedef {Object} CellsToCount
 * @property {string} choice - The choice of them, as one text
 * @property {import('../../shared/held-cells.js').HeldCells} held - What it is of, as the page has it
 * @property {() => Uint8Array|null} mask - The cells, one byte each; null: every open one
 *
 * @typedef {{id: string, name: string, count: number|null, color: string}} FieldGroup - `count` null while it is counted
 */

/**
 * The cells of a choice a run takes (`cells-taken.js` `cellsTaken`); null of a page that is gone, which has none to count.
 *
 * @param {unknown} choice
 * @param {import('../../shared/held-cells.js').HeldCells} held
 * @returns {CellsToCount|null}
 */
export function cellsToCount(choice, held) {
  const page = pageNamedBy(choice);
  if (page !== null && !held.holdsPage(page)) return null;
  return { choice: JSON.stringify(choice), held, mask: () => cellScope(choice, held, held.pointCount) };
}

/**
 * @param {object} options
 * @param {object} options.dataLayer
 * @param {() => void} options.onReady - A field's groups or their counts arrived.
 * @param {(error: Error) => void} options.onError
 */
export function createFieldGroups({ dataLayer, onReady, onError }) {
  /**
   * What is known of each field: its groups, and under each choice of cells what was counted of it. A form may ask of
   * one field for two of them at once (what is compared, and what it is kept within).
   * @typedef {{counted: {cells: CellsToCount, counts: ArrayLike<number>}|null, counting: CellsToCount|null, next: CellsToCount|null}} Counts
   * @type {Map<string, {groups: FieldGroup[]|null, reading: Promise<any>|null, of: Map<string, Counts>, failure: Error|null}>}
   */
  const byField = new Map();
  /** The reads and the counts under way. @type {Set<Promise<void>>} */
  const underWay = new Set();
  let generation = 0;

  /** The field's codes, its groups noted as they arrive. @returns {Promise<{codes: any, categories: unknown[]}|null>} Null once nothing is asked of it */
  async function read(fieldKey, known, at) {
    const field = await dataLayer.ensureObsFieldLoaded(fieldKey);
    if (at !== generation) return null;
    const state = dataLayer.obsFieldOf(fieldKey);
    known.groups ??= field.categories.map((category, index) => ({
      id: String(category),
      // Shown by its display name (`(empty)`, `(blank)` for a category with no name).
      name: categoryDisplayName(category),
      count: null,
      color: fieldCategoryCss(state, index)
    }));
    return field;
  }

  /** Count the cells asked for of one choice, then the newest asked for meanwhile, until there are none. */
  async function count(fieldKey, known, counts, at) {
    const field = await read(fieldKey, known, at);
    if (field === null) return;
    const categoryCount = Math.max(1, field.categories.length);
    while (counts.counting !== null) {
      const cells = counts.next ?? counts.counting;
      counts.counting = cells;
      counts.next = null;
      const { counts: ofGroups } = await getComputeManager().execute(
        OperationType.COMPOSITION_COUNTS,
        {
          typeCodes: field.codes,
          typeIndexOfCode: Int32Array.from({ length: categoryCount }, (_, index) => index),
          typeCount: categoryCount,
          sampleCodes: null,
          sampleIndexOfCode: null,
          sampleCount: 1,
          conditionCodes: null,
          conditionIndexOfCode: null,
          conditionCount: 1,
          scope: cells.mask()
        },
        // The codes are the field's own array: copied, never moved.
        { transfer: false }
      );
      if (at !== generation) return;
      counts.counted = { cells, counts: ofGroups };
      counts.counting = counts.next;
    }
    onReady();
  }

  /** Do it, noted while it is under way; what fails is said once, and kept for the field until `askAgain`. */
  function start(known, task, at) {
    const doing = task().catch(error => {
      if (at !== generation) return;
      known.failure = error;
      onError(error);
    }).finally(() => underWay.delete(doing));
    underWay.add(doing);
    return doing;
  }

  /** The count of each group of these cells, or null while they are counted. */
  function countsOf(fieldKey, known, cells) {
    const counts = known.of.get(cells.choice) ?? { counted: null, counting: null, next: null };
    known.of.set(cells.choice, counts);
    if (counts.counted !== null && counts.counted.cells.held.isSame(cells.held)) return counts.counted.counts;
    if (counts.counting === null) {
      counts.counting = cells;
      const at = generation;
      start(known, () => count(fieldKey, known, counts, at), at);
    } else {
      counts.next = counts.counting.held.isSame(cells.held) ? null : cells;
    }
    return null;
  }

  return {
    /**
     * The groups of a field, as its legend lists them, each with how many of `cells` it holds: null while they are
     * counted, and where `cells` is null. [] while the field is read, and for a field the dataset does not hold (it is
     * never read).
     *
     * @param {string} fieldKey
     * @param {CellsToCount|null} cells
     * @returns {FieldGroup[]}
     */
    groups(fieldKey, cells) {
      if (typeof fieldKey !== 'string' || fieldKey === '') return [];
      if (dataLayer.getVariableInfo('categorical_obs', fieldKey) === null) return [];
      const known = byField.get(fieldKey) ?? { groups: null, reading: null, of: new Map(), failure: null };
      byField.set(fieldKey, known);
      const counts = cells === null || known.failure !== null ? null : countsOf(fieldKey, known, cells);
      if (known.groups === null) {
        const at = generation;
        if (cells === null) known.reading ??= start(known, async () => { if (await read(fieldKey, known, at) !== null) onReady(); }, at);
        return [];
      }
      const { groups } = known;
      return dataLayer.groupsListed(fieldKey, groups.map((group, place) => ({ ...group, count: counts?.[place] ?? null })), group => group.name);
    },
    /** Why a field could not be read or counted, or null. @param {string} fieldKey @returns {Error|null} */
    failure: fieldKey => byField.get(fieldKey)?.failure ?? null,
    /** What is being read and counted, to be awaited, or null. */
    underWay: () => (underWay.size === 0 ? null : Promise.all(underWay)),
    /** A changed option is a person's next try at a field that could not be read. */
    askAgain() {
      for (const [fieldKey, { failure }] of byField) if (failure !== null) byField.delete(fieldKey);
    },
    /** Forget every description (a new dataset). */
    reset() {
      generation += 1;
      byField.clear();
    }
  };
}
