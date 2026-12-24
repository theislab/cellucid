/**
 * A Parquet table of cells (`formats/parquet`) read as a text one is
 * (`tables.js` `readTable`): the same record of its columns, so one joining
 * (`joinTable`) serves both. The file says what its columns are, so nothing
 * is told from the values:
 *
 * - whole numbers and fractions are numbers, a missing one NaN; whole
 *   numbers some of which no double holds are identifiers, labels as in a
 *   text table;
 * - text and booleans (`true`, `false`) are labels, and so are the numbers
 *   of a column its caller reads as labels (`asText`).
 *
 * @module data/anndata/transcode/parquet-table
 */

import { openParquet } from '../../../formats/parquet/index.js';
import { allocateTypedArray } from '../../../utils/large-arrays.js';
import { StringIndex } from '../../../utils/string-index.js';
import { cellColumnOf, embeddingColumns } from './tables.js';

/** @typedef {import('../../../formats/parquet/index.js').ParquetValues} ParquetValues */

/** Whether a file is read here, by its name. */
export const isParquetName = name => /\.parquet$/i.test(name);

/**
 * Each value as text, decoded when asked; '' where missing.
 *
 * @param {ParquetValues} column
 * @returns {(row: number) => string}
 */
function textsOf(column) {
  const { missing } = column;
  if (column.kind === 'bytes') {
    const { codes, entries: { bytes, ends } } = column;
    const decoder = new TextDecoder();
    return row => {
      const entry = codes[row];
      return entry < 0 ? '' : decoder.decode(bytes.subarray(entry === 0 ? 0 : ends[entry - 1], ends[entry]));
    };
  }
  const { values } = column;
  const text = column.kind === 'booleans' ? value => (value === 1 ? 'true' : 'false') : String;
  return row => (missing?.[row] === 1 ? '' : text(values[row]));
}

/** A column's numbers with NaN where missing; null for one of labels, or of whole numbers a double does not hold. */
function numbersOf(column, name) {
  if (column.kind !== 'numbers') return null;
  const { values, missing } = column;
  const numbers = allocateTypedArray(Float64Array, values.length, `Table column ${name}`);
  const whole = values instanceof BigInt64Array || values instanceof BigUint64Array;
  for (let row = 0; row < values.length; row++) {
    if (missing?.[row] === 1) {
      numbers[row] = NaN;
      continue;
    }
    numbers[row] = Number(values[row]);
    if (whole && !Number.isSafeInteger(numbers[row])) return null;
  }
  return numbers;
}

/** The labels of a column coded: a value of a dictionary is decoded once. */
function labelsOf(column, rows, name) {
  const codes = allocateTypedArray(Int32Array, rows, `Table column ${name}`);
  const index = new StringIndex();
  const textOf = textsOf(column);
  const known = column.kind === 'bytes' ? allocateTypedArray(Int32Array, column.entries.ends.length, `Table column ${name}`).fill(-1) : null;
  for (let row = 0; row < rows; row++) {
    const entry = known === null ? -1 : column.codes[row];
    if (entry >= 0 && known[entry] >= 0) {
      codes[row] = known[entry];
      continue;
    }
    const text = textOf(row);
    codes[row] = text === '' || text === 'NaN' ? -1 : index.intern(text);
    if (entry >= 0) known[entry] = codes[row];
  }
  return { codes, labels: index.keys };
}

/**
 * Read a Parquet table of cells, its rows matched to `cells` by the value
 * of its cell column.
 *
 * @param {{size: number, read: Function}} reader
 * @param {{cells: StringIndex, label: string, asText?: (name: string, index: number) => boolean, signal?: AbortSignal|null, activity?: Object|null}} options
 *   `label`: what messages call the file; the rest as `readTable`
 * @returns {ReturnType<typeof import('./tables.js').readTable>}
 */
export async function readParquetTable(reader, { cells, label, asText = () => false, signal = null, activity = null }) {
  const file = await openParquet(reader, { label, signal, activity });
  const { rows, names } = file;
  const key = cellColumnOf(names);
  const rowOf = allocateTypedArray(Int32Array, rows, 'Table cells');
  const numbers = [];
  const text = [];
  for (const [index, name] of names.entries()) {
    const column = await file.readColumn(name);
    if (index === key) {
      if (column.kind === 'bytes') {
        const { codes, entries: { bytes, ends } } = column;
        for (let row = 0; row < rows; row++) {
          const entry = codes[row];
          rowOf[row] = entry < 0 ? -1 : cells.getBytes(bytes, entry === 0 ? 0 : ends[entry - 1], ends[entry]) ?? -1;
        }
      } else {
        const textOf = textsOf(column);
        for (let row = 0; row < rows; row++) rowOf[row] = cells.get(textOf(row)) ?? -1;
      }
      numbers.push(null);
      text.push(null);
      continue;
    }
    numbers.push(numbersOf(column, name));
    text.push(numbers[index] === null || asText(name, index) ? labelsOf(column, rows, name) : null);
  }
  // An embedding's columns are numbers, never labels.
  for (const { columns } of embeddingColumns(names, index => numbers[index] !== null)) for (const index of columns) text[index] = null;
  return { names, rows, key, rowOf, numbers, text, ragged: null, cellNames: null, unplaced: cells.placeRepeated(rowOf) };
}
