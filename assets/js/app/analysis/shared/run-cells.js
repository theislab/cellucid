/**
 * @fileoverview The cells and the groups of a run: which open cells an
 * analysis computes on, and which group each is in.
 *
 * Everything an analysis reads of the cells is in open order (a field's
 * `codes`, a gene's values, a page's cells, the visible cells), and names a
 * cell by its open position. What the page holds becomes a run's input here
 * and in `data/page-values.js` (a page's values of a field or a gene): the
 * cells of a page, of a scope (Cells: all, visible, a page), of the cells
 * genes are read for, and the group of each cell from its category. A cell
 * taken from another place is a value of another cell, and nothing
 * downstream can tell.
 *
 * **The code fingerprint of every analysis covers this module**
 * (`scripts/kept-code-fingerprints.mjs`): a change to its code makes every
 * saved result one of another version. Keep here only what decides which
 * cells a run computes on and which group each is in; what a person reads is
 * said elsewhere (`gene-sample-cells.js`, the analyses' own modules).
 *
 * Pure (importable in Node).
 *
 * @module analysis/shared/run-cells
 */

import { isCellList } from '../../../data/cell-set.js';
import { cellScopeParts, pageNamedBy } from './cell-scope.js';
import { missingCategoryCode } from '../../../data/categorical-storage-contract.js';

/** The cell list of no cells, shared (never written: it has no elements). */
export const EMPTY_CELLS = new Uint32Array(0);

// ---------------------------------------------------------------------------
// The cells of a page

/**
 * @param {ArrayLike<number>} list
 * @param {number} total
 * @returns {boolean} Whether `list` holds strictly ascending safe integers
 *   inside `[0, total)`.
 */
function isAscendingIndexList(list, total) {
  let previous = -1;
  for (let i = 0; i < list.length; i++) {
    const index = list[i];
    if (!Number.isSafeInteger(index) || index <= previous || index >= total) {
      return false;
    }
    previous = index;
  }
  return true;
}

/** The cells a highlight group gives its page: its own while it is on, else none (null). */
export const cellsGivenBy = group => (group.enabled !== false ? group.cellIndices ?? null : null);

/**
 * The deduplicated, ascending union of several cell-index lists, as its size
 * now and its cell list (`Uint32Array`) on first use.
 *
 * A single list that is already strictly ascending is the union itself — a
 * category highlight, a lasso, a host's selection all are — so its size is
 * its length and it is its own cell list, never copied: the page selectors
 * ask for counts on every highlight change, and a selection of millions of
 * cells copied into an array for a count would cost most of that change's time
 * (measured: 37_decisions_analysis.md). Several lists,
 * or an unordered one, are united through a dataset-sized membership mask
 * scanned in index order into a cell list sized by the count, which is
 * linear and runs no comparator. Lists carrying indices past the dataset's
 * end (a page left over from before a reload) keep a sort-based union, so
 * they are reported as they are and the fetch rejects them loudly.
 *
 * Every page membership is a `Uint32Array` (4 bytes a cell, transferable),
 * never a JavaScript number array: at 10 million cells an `Array.from` of
 * one costs time and tens of megabytes per read (measured:
 * 37_decisions_analysis.md).
 *
 * @param {ArrayLike<number>[]} lists
 * @param {number|undefined} pointCount
 * @returns {{count: number, cells: ArrayLike<number>, indices: () => Uint32Array}}
 *   `cells`: the union as stored (the one list itself, uncopied), for readers
 *   that only walk it (the page digest)
 */
export function unionOfCells(lists, pointCount) {
  if (lists.length === 0) return { count: 0, cells: EMPTY_CELLS, indices: () => EMPTY_CELLS };
  const total = Number.isSafeInteger(pointCount) && pointCount > 0
    ? pointCount
    : 0;
  const single = lists.length === 1 ? lists[0] : null;
  if (single instanceof Uint32Array && isCellList(single, total)) {
    // A Uint32Array is one of integers: a cell list is proven once
    // (`isCellList`), not walked again on every highlight change.
    return { count: single.length, cells: single, indices: () => single };
  }
  if (single !== null && isAscendingIndexList(single, total)) {
    let built = null;
    return {
      count: single.length,
      cells: single,
      indices: () => (built ??= Uint32Array.from(single))
    };
  }

  const mask = new Uint8Array(total);
  let count = 0;
  for (const list of lists) {
    for (let i = 0; i < list.length; i++) {
      const index = list[i];
      if (!Number.isSafeInteger(index) || index < 0 || index > 0xffffffff) {
        throw Object.assign(new RangeError(`A cell index must be an integer in [0, 2^32 - 1]; got ${String(index)}`), { code: 'analysis-cell-index' });
      }
      if (index >= total) {
        const sorted = new Uint32Array(new Set(lists.flatMap(each => Array.from(each)))).sort();
        return { count: sorted.length, cells: sorted, indices: () => sorted };
      }
      if (mask[index] === 0) {
        mask[index] = 1;
        count++;
      }
    }
  }
  const union = new Uint32Array(count);
  for (let index = 0, write = 0; write < count; index++) {
    if (mask[index] !== 0) union[write++] = index;
  }
  return { count, cells: union, indices: () => union };
}

/**
 * Every open cell a page does not hold ("Rest of" it), ascending.
 *
 * @param {ArrayLike<number>} cells - The page's, ascending, each once
 * @param {number} pointCount - The open cells
 * @returns {Uint32Array}
 */
export function restOfCells(cells, pointCount) {
  const rest = new Uint32Array(Math.max(0, pointCount - cells.length));
  let write = 0;
  // One merge walk of the page's cells against every cell.
  for (let cell = 0, at = 0; cell < pointCount; cell++) {
    if (at < cells.length && cells[at] === cell) at++;
    else rest[write++] = cell;
  }
  return rest;
}

// ---------------------------------------------------------------------------
// The cells of a scope

/**
 * The cells of `cells` (open positions, ascending) that genes are read for:
 * those below `sample.cells` (`gene-sample-cells.js`). `cells` itself when
 * every one is (or there is no sample).
 *
 * @template {Uint32Array|Int32Array|number[]} T
 * @param {T} cells
 * @param {{cells: number}|null} sample
 * @returns {T}
 */
export function cellsReadFor(cells, sample) {
  if (sample === null || sample === undefined) return cells;
  const bound = sample.cells;
  // Ascending: the cells read are a prefix of the list.
  let low = 0;
  let high = cells.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (cells[mid] < bound) low = mid + 1;
    else high = mid;
  }
  return low === cells.length ? cells : cells.slice(0, low);
}

/**
 * A cell mask (1 for a cell in) with the cells genes are not read for left
 * out: a copy when any was in, else `mask` itself.
 *
 * @param {Uint8Array} mask
 * @param {{cells: number}|null} sample
 * @returns {Uint8Array}
 */
export function maskReadFor(mask, sample) {
  if (sample === null || sample === undefined || sample.cells >= mask.length) return mask;
  let any = false;
  for (let i = sample.cells; i < mask.length && !any; i++) any = mask[i] !== 0;
  if (!any) return mask;
  const out = mask.slice();
  out.fill(0, sample.cells);
  return out;
}

/**
 * One byte a cell, of some cells a choice names (`cells`): each of them, or those of them the view shows where that is
 * what the choice takes.
 *
 * @param {ArrayLike<number>} named - Ascending
 * @param {unknown} cells
 * @param {{getVisibleCellMask: () => Uint8Array}} dataLayer
 * @param {number} pointCount - The open cells
 * @returns {Uint8Array}
 */
export function markedAmong(named, cells, dataLayer, pointCount) {
  const scope = new Uint8Array(pointCount);
  const visible = cellScopeParts(cells).among === 'visible' ? dataLayer.getVisibleCellMask() : null;
  for (let i = 0; i < named.length; i++) if (visible === null || visible[named[i]] !== 0) scope[named[i]] = 1;
  return scope;
}

/**
 * The cells a "Cells" choice scopes a run to: null for every open cell, else
 * one byte a cell.
 *
 * @param {string} cells - As a run takes them (`cells-taken.js` `cellsTaken`): 'all' or 'visible', of every cell or of
 *   a page (`visible:page:<id>`)
 * @param {{getCellIndicesForPage: (id: string) => Uint32Array, getVisibleCellMask: () => Uint8Array}} dataLayer
 * @param {number} pointCount - The open cells
 * @param {{cells: number}|null} [sample] - Genes are read for a sample of the open cells: the scope is its cells among
 *   them; null for the scope's every open cell (a run that reads no genes)
 * @returns {Uint8Array|null}
 */
export function cellScope(cells, dataLayer, pointCount, sample = null) {
  if (cells === 'all') {
    if (sample === null) return null;
    const scope = new Uint8Array(pointCount);
    scope.fill(1, 0, sample.cells);
    return scope;
  }
  if (cells === 'visible') return maskReadFor(dataLayer.getVisibleCellMask(), sample);
  const page = pageNamedBy(cells);
  if (page !== null) return markedAmong(cellsReadFor(dataLayer.getCellIndicesForPage(page), sample), cells, dataLayer, pointCount);
  throw Object.assign(new RangeError(`Unknown cell scope ${String(cells)}`), { code: 'cell-scope-unknown' });
}

/**
 * Ascending cells, those in a scope (all when null), as a Uint32Array of the
 * group's own: a page's cell list is shared, and a group's cells are moved
 * to the analysis workers.
 *
 * @param {ArrayLike<number>} cells
 * @param {Uint8Array|null} within
 * @returns {Uint32Array}
 */
export function cellsWithin(cells, within) {
  if (within === null) return new Uint32Array(cells);
  let count = 0;
  for (let i = 0; i < cells.length; i++) if (within[cells[i]] !== 0) count++;
  const out = new Uint32Array(count);
  let k = 0;
  for (let i = 0; i < cells.length; i++) if (within[cells[i]] !== 0) out[k++] = cells[i];
  return out;
}

// ---------------------------------------------------------------------------
// The categories a run groups cells by

/** The name a category is chosen by in the options (`testGroups`, `referenceGroup`, `categoriesA`). */
export const categoryOptionId = label => String(label);

/**
 * One flag per code: whether its category is among those chosen by name.
 *
 * @param {ReadonlyArray<unknown>} categories - By code
 * @param {ReadonlySet<string>|null} chosen - By `categoryOptionId`; null: every one
 * @returns {Uint8Array}
 */
export function codesChosen(categories, chosen) {
  const keep = new Uint8Array(categories.length);
  categories.forEach((label, code) => { if (chosen === null || chosen.has(categoryOptionId(label))) keep[code] = 1; });
  return keep;
}

/**
 * The categories a run takes as its groups, renumbered in the field's order.
 *
 * @param {ReadonlyArray<unknown>} categories - By code
 * @param {ReadonlySet<string>|null} chosen - By `categoryOptionId`; null: every one
 * @returns {{groupOfCode: Int32Array, codeOfGroup: number[]}} `groupOfCode`: −1 for a category that is no group
 */
export function groupsChosen(categories, chosen) {
  const groupOfCode = new Int32Array(Math.max(1, categories.length)).fill(-1);
  const codeOfGroup = [];
  codesChosen(categories, chosen).forEach((kept, code) => {
    if (kept === 0) return;
    groupOfCode[code] = codeOfGroup.length;
    codeOfGroup.push(code);
  });
  return { groupOfCode, codeOfGroup };
}

/**
 * Each code of a second field within each of a first's: `a * (second's categories) + b`, a cell without either in none.
 *
 * @param {ArrayLike<number>} first
 * @param {ArrayLike<number>} second
 * @param {number} secondCount
 * @returns {Uint32Array}
 */
export function pairedCodes(first, second, secondCount) {
  const codes = new Uint32Array(first.length);
  const missing = missingCategoryCode(codes);
  const missingFirst = missingCategoryCode(first);
  const missingSecond = missingCategoryCode(second);
  for (let cell = 0; cell < codes.length; cell++) {
    codes[cell] = first[cell] === missingFirst || second[cell] === missingSecond ? missing : first[cell] * secondCount + second[cell];
  }
  return codes;
}

/**
 * How many cells of a scope each category has.
 *
 * @param {ArrayLike<number>} codes - A code a cell, at the field's own width
 * @param {number} categoryCount
 * @param {Uint8Array|null} scope
 * @returns {Uint32Array}
 */
export function countCategories(codes, categoryCount, scope) {
  const missing = missingCategoryCode(codes);
  const counts = new Uint32Array(categoryCount);
  if (scope === null) {
    for (let cell = 0; cell < codes.length; cell++) {
      const code = codes[cell];
      if (code !== missing && code < categoryCount) counts[code]++;
    }
  } else {
    for (let cell = 0; cell < codes.length; cell++) {
      const code = codes[cell];
      if (scope[cell] !== 0 && code !== missing && code < categoryCount) counts[code]++;
    }
  }
  return counts;
}

/**
 * Each category's cells of a scope, ascending.
 *
 * @param {ArrayLike<number>} codes
 * @param {number} categoryCount
 * @param {Uint8Array|null} scope
 * @returns {Uint32Array[]} By code
 */
export function cellsByCategory(codes, categoryCount, scope) {
  const missing = missingCategoryCode(codes);
  const cellsOf = Array.from(countCategories(codes, categoryCount, scope), count => new Uint32Array(count));
  const filled = new Uint32Array(categoryCount);
  for (let cell = 0; cell < codes.length; cell++) {
    const code = codes[cell];
    if (code !== missing && code < categoryCount && (scope === null || scope[cell] !== 0)) cellsOf[code][filled[code]++] = cell;
  }
  return cellsOf;
}

/**
 * The cells of some categories together, ascending, within a scope.
 *
 * @param {ArrayLike<number>} codes
 * @param {Uint8Array} keep - One flag per code (`codesChosen`)
 * @param {Uint8Array|null} within
 * @returns {Uint32Array}
 */
export function cellsOfCategories(codes, keep, within) {
  // One pass into a typed list as long as the cells, then the group's part of it copied out.
  const out = new Uint32Array(codes.length);
  const limit = keep.length;
  let count = 0;
  if (within === null) {
    for (let cell = 0; cell < codes.length; cell++) {
      const code = codes[cell];
      if (code < limit && keep[code] === 1) out[count++] = cell;
    }
  } else {
    for (let cell = 0; cell < codes.length; cell++) {
      const code = codes[cell];
      if (code < limit && keep[code] === 1 && within[cell] !== 0) out[count++] = cell;
    }
  }
  return out.slice(0, count);
}

/**
 * A field's codes with the cells out of a scope in no category: what a run
 * hands on in place of the codes and a scope beside them.
 *
 * @template {Uint8Array|Uint16Array|Uint32Array} T
 * @param {T} codes
 * @param {Uint8Array|null} scope
 * @returns {T} Of its own
 */
export function codesWithin(codes, scope) {
  const out = /** @type {T} */ (codes.slice());
  if (scope === null) return out;
  const missing = missingCategoryCode(out);
  for (let cell = 0; cell < out.length; cell++) if (scope[cell] === 0) out[cell] = missing;
  return out;
}

/**
 * The group of each cell, from its category: −1 for a cell in none (no
 * category, one that is no group, out of the scope). Two bytes a cell while
 * the groups fit, four past 32,767.
 *
 * @param {ArrayLike<number>} codes
 * @param {Int32Array} groupOfCode - −1 for a category that is no group
 * @param {number} groupCount
 * @param {Uint8Array|null} [scope]
 * @returns {Int16Array|Int32Array}
 */
export function groupOfEachCell(codes, groupOfCode, groupCount, scope = null) {
  const groups = groupCount <= 0x7fff ? new Int16Array(codes.length) : new Int32Array(codes.length);
  const missing = missingCategoryCode(codes);
  for (let cell = 0; cell < codes.length; cell++) {
    const code = codes[cell];
    groups[cell] = (scope !== null && scope[cell] === 0) || code === missing || code >= groupOfCode.length ? -1 : groupOfCode[code];
  }
  return groups;
}

// ---------------------------------------------------------------------------
// Two groups against each other

/**
 * The union of two disjoint groups of ascending cells, in cell order, and
 * each position's group (1 or 2): the cells a two-group subset reads.
 *
 * @param {Uint32Array} cellsA
 * @param {Uint32Array} cellsB
 * @returns {{cells: Uint32Array, groupOfPosition: Uint8Array}}
 */
export function twoGroupSubset(cellsA, cellsB) {
  const cells = new Uint32Array(cellsA.length + cellsB.length);
  const groupOfPosition = new Uint8Array(cells.length);
  let a = 0;
  let b = 0;
  for (let at = 0; at < cells.length; at++) {
    if (b >= cellsB.length || (a < cellsA.length && cellsA[a] < cellsB[b])) {
      cells[at] = cellsA[a++];
      groupOfPosition[at] = 1;
    } else {
      if (a < cellsA.length && cellsA[a] === cellsB[b]) {
        throw Object.assign(new RangeError(`Cell ${cellsB[b]} is in both groups`), { code: 'de-cell-in-both-groups' });
      }
      cells[at] = cellsB[b++];
      groupOfPosition[at] = 2;
    }
  }
  return { cells, groupOfPosition };
}

/**
 * Two disjoint groups as one byte an open cell: 1 and 2, 0 for neither.
 *
 * @param {Uint32Array} cellsA
 * @param {Uint32Array} cellsB
 * @param {number} pointCount
 * @returns {Uint8Array}
 */
export function twoGroupsOfCells(cellsA, cellsB, pointCount) {
  const groupOfCell = new Uint8Array(pointCount);
  for (const cell of cellsA) groupOfCell[cell] = 1;
  for (const cell of cellsB) groupOfCell[cell] = 2;
  return groupOfCell;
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
