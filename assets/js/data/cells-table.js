/**
 * @fileoverview A table with a row for each cell (clonotypes, doublet scores,
 * clusters of one's own), as columns of the open cells: which cell each row
 * is of, what each column says of it, and the values to add.
 *
 * **A cell's name** is taken as written. Where no row is found so, it is
 * taken without the number a barcode ends in ("AAACCTGA-1", "AAACCTGA").
 *
 * **Samples have barcodes in common**, so a name alone may not say whose a
 * row is. The table's rows are told apart by the column that names the
 * sample (`among`), and rows of a name several cells have are placed by the
 * one rule for it, `StringIndex.placeRepeated`; where nothing says which row
 * is which cell's, none is.
 *
 * **Several rows of one cell** (a row for each chain of a receptor) say
 * together what they agree on; where they differ, the cell has no value.
 *
 * Pure.
 *
 * @module data/cells-table
 */

import { categoricalStorageForCount } from './categorical-storage-contract.js';
import { isTooLong, readColumn } from './category-table.js';
import { isClusteringColumn } from './anndata/transcode/tables.js';
import { allocateTypedArray } from '../utils/large-arrays.js';
import { StringIndex } from '../utils/string-index.js';

/** A barcode without the number of its capture; any other name (`cell-12`) as it is. */
export const withoutEnding = name => name.replace(/([ACGTN]{8,})-\d+$/, '$1');

/**
 * Which rows are of which sample: each row's, and each cell's.
 *
 * @typedef {object} Among
 * @property {Int32Array} codes - Each row's label in the table's column of samples
 * @property {number|null} label - The one label whose rows are of the open cells, all of one sample
 * @property {ArrayLike<number>|null} cellCodes - Each open cell's sample, where they are of several
 * @property {ReadonlyArray<number>|null} labelOf - Each of those samples' label in the table (`columnsOfSamples`)
 */

/**
 * @typedef {object} PlacedRows
 * @property {Int32Array} cellOf - The open cell each row is of, -1 for none
 * @property {number} found - The cells that have a row
 * @property {number} unknown - Rows whose name no open cell has
 * @property {number} others - Rows of other samples
 * @property {number} untold - Names several cells have whose rows nothing tells apart
 * @property {number} several - Cells with more than one row
 * @property {boolean} spelled - Whether the names were found without the number they end in
 */

/**
 * @param {ReadonlyArray<string>} rowNames - What each row calls its cell
 * @param {ReadonlyArray<string>} cellNames - The open cells' names, in their order
 * @param {Among|null} [among] - Null: every row, whatever its sample
 * @returns {PlacedRows}
 */
export function placeRows(rowNames, cellNames, among = null) {
  const written = place(rowNames, cellNames, among, name => name);
  if (written.unknown + written.others < rowNames.length) return { ...written, spelled: false };
  const read = place(rowNames, cellNames, among, withoutEnding);
  return read.found > 0 ? { ...read, spelled: true } : { ...written, spelled: false };
}

function place(rowNames, cellNames, among, readName) {
  const { codes = null, label = null, cellCodes = null, labelOf = null } = among ?? {};
  const sampleOf = new Map((labelOf ?? []).map((code, sample) => [code, sample]));
  const keyOf = (name, sample) => (cellCodes === null ? readName(name) : `${sample}\t${readName(name)}`);
  const index = StringIndex.of(cellNames.map((name, cell) => keyOf(name, cellCodes?.[cell])));
  // The last cell of each name; whether it is the only one is what the cells before it say.
  const shared = allocateTypedArray(Uint8Array, cellNames.length, 'the shared cell names');
  if (!index.unique) cellNames.forEach((name, cell) => { const last = index.get(keyOf(name, cellCodes?.[cell])); if (last !== cell) shared[last] = 1; });
  let [unknown, others] = [0, 0];
  const last = Int32Array.from(rowNames, (name, row) => {
    const sample = codes === null ? null : cellCodes === null ? (codes[row] === label ? 0 : undefined) : sampleOf.get(codes[row]);
    if (sample === undefined) {
      others += 1;
      return -1;
    }
    const cell = index.get(keyOf(name, sample));
    if (cell === undefined) unknown += 1;
    return cell ?? -1;
  });
  const cellOf = last.slice();
  index.placeRepeated(cellOf);
  const rowsOf = allocateTypedArray(Uint32Array, cellNames.length, 'the rows of each cell');
  const lost = new Set();
  let found = 0;
  let several = 0;
  for (let row = 0; row < last.length; row++) {
    if (cellOf[row] < 0 && last[row] >= 0) {
      if (shared[last[row]] === 1) lost.add(last[row]);
      // Several rows of one cell: what they agree on is its (`columnsOfCells`).
      else cellOf[row] = last[row];
    }
    if (cellOf[row] < 0) continue;
    const count = ++rowsOf[cellOf[row]];
    if (count === 1) found += 1;
    else if (count === 2) several += 1;
  }
  return { cellOf, found, unknown, others, untold: lost.size, several };
}

/**
 * What a column of the table says of each open cell.
 *
 * @typedef {object} CellColumn
 * @property {number} at - Its place in the table
 * @property {string} name
 * @property {Float64Array|null} numbers - A number a cell, NaN for none; null for labels
 * @property {Int32Array|null} codes - The place in `labels` of a cell's label, -1 for none; null for numbers
 * @property {string[]} labels
 * @property {number} held - The cells it says something of
 * @property {{cells: number, cell: number, said: [string, string]}|null} differ - How many cells have rows that differ, which have no value; and the first
 * @property {string|null} [note] - What must be known to read it, kept with the column (`field.push`)
 * @property {boolean} [inOrder] - Whether `labels` stand in the order they are to be listed
 * @property {boolean} [isShown] - Whether the cells are colored by it once the table's columns are added; else by the first
 */

/**
 * @param {{names: string[], key: number, numbers: Array<Float64Array|null>, text: Array<{codes: Int32Array, labels: string[]}|null>}} table -
 *   As `readTable` reads it
 * @param {Int32Array} cellOf
 * @param {number} nCells
 * @returns {CellColumn[]} Every column with a name but the cells' names, that says anything of a cell
 */
export function columnsOfCells(table, cellOf, nCells) {
  return table.names.flatMap((name, at) => {
    const text = table.text[at];
    const given = text === null ? table.numbers[at] : text.codes;
    if (at === table.key || name.trim() === '' || given === null) return [];
    const none = text === null ? NaN : -1;
    const isNone = text === null ? Number.isNaN : code => code < 0;
    const of = allocateTypedArray(/** @type {Float64ArrayConstructor|Int32ArrayConstructor} */ (text === null ? Float64Array : Int32Array), nCells, 'a column of a table of cells').fill(none);
    /** @type {Set<number>} */
    const differing = new Set();
    let held = 0;
    let first = null;
    for (let row = 0; row < cellOf.length; row++) {
      const cell = cellOf[row];
      const value = given[row];
      if (cell < 0 || isNone(value)) continue;
      if (isNone(of[cell])) {
        of[cell] = value;
        held += 1;
      } else if (of[cell] !== value) {
        const said = [of[cell], value].map(each => (text === null ? String(each) : text.labels[each]));
        first ??= { cell, said: /** @type {[string, string]} */ (said) };
        differing.add(cell);
      }
    }
    if (held === 0) return [];
    for (const cell of differing) of[cell] = none;
    return [{
      at, name: name.trim(), labels: text?.labels ?? [], held: held - differing.size,
      numbers: text === null ? /** @type {Float64Array} */ (of) : null, codes: text === null ? null : /** @type {Int32Array} */ (of),
      differ: first === null ? null : { cells: differing.size, ...first },
    }];
  });
}

/** The distinct labels cells have in a column, in no order. */
const labelsHeld = column => (column.numbers !== null
  ? [...new Set(column.numbers)].filter(number => !Number.isNaN(number)).map(String)
  : [...new Set(column.codes)].filter(code => code >= 0).map(code => column.labels[code]));

/**
 * What a column can be read as, by the labels cells have.
 *
 * @param {CellColumn} column
 * @param {{separator: string, decimal?: '.'|','|null}} options - `decimal`: the mark before the decimals, where a person said it
 * @returns {{kind: 'continuous'|'categorical', canBeNumbers: boolean, twoWays: string|null, decimal: '.'|','|null, numberOf: Map<string, number>|null}}
 *   `kind`: what it is until a person says otherwise; `numberOf`: each label's number, null where the column holds numbers
 */
export function readCellColumn(column, { separator, decimal = null }) {
  if (column.numbers !== null) {
    return { kind: column.numbers.some(isTooLong) ? 'categorical' : 'continuous', canBeNumbers: true, twoWays: null, decimal: null, numberOf: null };
  }
  const labels = labelsHeld(column);
  const { kind, numbers, twoWays, decimal: mark } = readColumn(labels, separator, decimal);
  return {
    kind: isClusteringColumn(column.name) ? 'categorical' : kind, canBeNumbers: numbers !== null, twoWays, decimal: mark,
    numberOf: numbers === null ? new Map() : new Map(labels.map((label, at) => [label, numbers[at]])),
  };
}

/** The labels cells have in a column: numbers in their order, others by name. */
export function categoriesOfCells(column) {
  if (column.inOrder === true) {
    const held = new Set(column.codes);
    return column.labels.filter((_, code) => held.has(code));
  }
  const labels = labelsHeld(column);
  const numbers = new Map(labels.map(label => [label, Number(label)]));
  return labels.every(label => label.trim() !== '' && !Number.isNaN(numbers.get(label)))
    ? labels.sort((left, right) => numbers.get(left) - numbers.get(right))
    : labels.sort((left, right) => (left < right ? -1 : left > right ? 1 : 0));
}

/** Whether most cells have a label no other cell has: such a column names the cells more than it says something of them. */
export function namesItsCells({ numbers, codes, held }) {
  /** @type {Map<number, number>} */
  const cells = new Map();
  const isNone = numbers === null ? code => code < 0 : Number.isNaN;
  for (const value of numbers ?? codes) if (!isNone(value)) cells.set(value, (cells.get(value) ?? 0) + 1);
  let alone = 0;
  for (const count of cells.values()) if (count === 1) alone += 1;
  return 2 * alone > held;
}

/**
 * The column's value of every open cell, as `field.push` takes them.
 *
 * @param {CellColumn} column
 * @param {'continuous'|'categorical'} kind
 * @param {{numberOf: Map<string, number>|null}} read - `readCellColumn`
 * @returns {{kind: 'continuous'|'categorical', categories: string[]|null, values: Float64Array|Uint8Array|Uint16Array|Uint32Array}}
 */
export function valuesOfCells(column, kind, { numberOf }) {
  if (kind === 'continuous') {
    if (column.numbers !== null) return { kind, categories: null, values: column.numbers };
    const numbers = Float64Array.from(column.labels, label => numberOf.get(label) ?? NaN);
    return { kind, categories: null, values: Float64Array.from(column.codes, code => (code < 0 ? NaN : numbers[code])) };
  }
  const categories = categoriesOfCells(column);
  const { TypedArrayClass, missingValue } = categoricalStorageForCount(categories.length, column.name);
  const codeOf = new Map(categories.map((label, code) => [label, code]));
  const { numbers, codes, labels } = column;
  const codeOfLabel = labels.map(label => codeOf.get(label) ?? missingValue);
  const values = allocateTypedArray(TypedArrayClass, (numbers ?? codes).length, 'the categories of a table of cells').fill(missingValue);
  for (let cell = 0; cell < values.length; cell++) {
    if (numbers === null ? codes[cell] >= 0 : !Number.isNaN(numbers[cell])) values[cell] = numbers === null ? codeOfLabel[codes[cell]] : codeOf.get(String(numbers[cell]));
  }
  return { kind, categories, values };
}
