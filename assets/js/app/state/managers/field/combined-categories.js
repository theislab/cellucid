/**
 * @fileoverview Categorical columns of the cells combined into one
 * (`field.combine`): a cell of "CD14+ Monocytes" and "stimulated" is of
 * "CD14+ Monocytes · stimulated". Only what cells have becomes a category,
 * and a cell without a category in one of the columns has none. The column
 * keeps the names each of its categories stands for (`_operation.parts`), so
 * cells opened later are labeled by theirs, a combination no cell had
 * before included.
 *
 * Pure.
 *
 * @module state/managers/field/combined-categories
 */

import { categoricalStorageForCodes, categoricalStorageForCount } from '../../../../data/categorical-storage-contract.js';
import { labelOfParts } from '../../../utils/label-utils.js';

/** Cells between two looks at the clock. */
const CELLS_A_STEP = 1 << 16;

/**
 * @typedef {{codes: ArrayBufferView & ArrayLike<number>, names: ReadonlyArray<string>, labels: ReadonlyArray<string>}} CombinedSource
 *   `names`: its categories as the file has them, which stay; `labels`: as they are shown, renamed or not
 */

/**
 * The combinations cells have, listed in the order of the first column, then
 * of the second.
 *
 * @param {ReadonlyArray<CombinedSource & {places: ArrayLike<number>}>} sources - `places`: each category's place in the order they are listed
 * @returns {Generator<void, {categories: string[], parts: string[][], cells: number[], codes: Uint8Array|Uint16Array|Uint32Array, without: number}>}
 *   `cells`: how many each has; `without`: how many have none
 */
export function* combineSteps(sources) {
  const total = sources[0].codes.length;
  // The combination of each cell so far, -1 none, and the category of each column it is of.
  let combined = new Int32Array(total);
  let found = [[]];
  for (const { codes, names } of sources) {
    const width = names.length;
    const next = new Int32Array(total);
    const nextFound = [];
    const placeOf = new Map();
    let lastPair = -1;
    let last = -1;
    for (let cell = 0; cell < total; cell++) {
      if (cell % CELLS_A_STEP === 0) yield;
      // A code past the last category is none (its storage's missing value).
      if (combined[cell] < 0 || codes[cell] >= width) {
        next[cell] = -1;
        continue;
      }
      const pair = combined[cell] * width + codes[cell];
      if (pair !== lastPair) {
        lastPair = pair;
        last = placeOf.get(pair) ?? -1;
        if (last < 0) {
          last = nextFound.length;
          placeOf.set(pair, last);
          nextFound.push([...found[combined[cell]], codes[cell]]);
        }
      }
      next[cell] = last;
    }
    combined = next;
    found = nextFound;
  }
  const listed = found.map((_, at) => at).sort((a, b) => {
    const at = sources.findIndex((_, column) => found[a][column] !== found[b][column]);
    return at < 0 ? 0 : sources[at].places[found[a][at]] - sources[at].places[found[b][at]];
  });
  const parts = listed.map(at => found[at].map((code, column) => sources[column].names[code]));
  const shown = listed.map(at => found[at].map((code, column) => sources[column].labels[code]));
  const { TypedArrayClass, missingValue } = categoricalStorageForCount(listed.length, 'The combined categories');
  const codeOf = new Uint32Array(found.length);
  listed.forEach((at, code) => { codeOf[at] = code; });
  const codes = new TypedArrayClass(total);
  const cells = listed.map(() => 0);
  let without = 0;
  for (let cell = 0; cell < total; cell++) {
    if (cell % CELLS_A_STEP === 0) yield;
    if (combined[cell] < 0) {
      codes[cell] = missingValue;
      without++;
    } else {
      codes[cell] = codeOf[combined[cell]];
      cells[codes[cell]]++;
    }
  }
  return { categories: labelsOf(shown, []), parts, cells, codes, without };
}

/** What each combination is called, none as another or as one of `taken`: "a · b" with "c" is not "a" with "b · c". */
function labelsOf(parts, taken) {
  const used = new Set(taken);
  return parts.map(names => {
    const label = labelOfParts(names);
    let own = label;
    for (let at = 2; used.has(own); at++) own = `${label} (${at})`;
    used.add(own);
    return own;
  });
}

/**
 * A combined column with `cells` (ascending positions) labeled by their
 * categories in `sources`; a cell that has a label keeps it. A combination
 * the column does not have yet is a new category, after the others. Null
 * where nothing changes.
 *
 * @param {{key: string, codes: ArrayBufferView & ArrayLike<number>, categories: string[], _operation: {parts: string[][]}}} field
 * @param {ReadonlyArray<CombinedSource>} sources
 * @param {Uint32Array} cells
 * @returns {{codes: ArrayBufferView, joined: {categories: string[], parts: string[][]}|null}|null} `joined`: every
 *   category and what it stands for, where some are new
 */
export function combinedGrown(field, sources, cells) {
  const { missingValue } = categoricalStorageForCodes(field.codes, `User-defined field "${field.key}"`);
  const keyOf = names => JSON.stringify(names);
  const codeOf = new Map(field._operation.parts.map((names, code) => [keyOf(names), code]));
  const known = codeOf.size;
  const shown = [];
  const given = [];
  for (const cell of cells) {
    if (field.codes[cell] !== missingValue || sources.some(({ codes, names }) => codes[cell] >= names.length)) continue;
    const key = keyOf(sources.map(({ codes, names }) => names[codes[cell]]));
    if (!codeOf.has(key)) {
      codeOf.set(key, codeOf.size);
      shown.push(sources.map(({ codes, labels }) => labels[codes[cell]]));
    }
    given.push([cell, codeOf.get(key)]);
  }
  if (given.length === 0) return null;
  const added = [...codeOf.keys()].slice(known).map(key => JSON.parse(key));
  const categories = added.length === 0 ? field.categories : [...field.categories, ...labelsOf(shown, field.categories)];
  const { TypedArrayClass, missingValue: missing } = categoricalStorageForCount(categories.length, 'The combined categories');
  const codes = Uint32Array.from(field.codes, code => (code === missingValue ? missing : code));
  for (const [cell, code] of given) codes[cell] = code;
  return { codes: new TypedArrayClass(codes), joined: added.length === 0 ? null : { categories, parts: [...field._operation.parts, ...added] } };
}
