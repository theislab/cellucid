/**
 * Delimited text tables of cells (CSV, TSV; gzip, bzip2 or xz compressed)
 * beside a matrix (a MatrixMarket folder's metadata, Cell Ranger's
 * `analysis/` projections and clusters): read in one pass into typed
 * columns, their cells matched to a matrix's barcodes by value as they are
 * read, and their embedding columns found by name.
 *
 * - **Columns**: a column whose every non-empty value is a number is
 *   numeric (empty, `NA` and `NaN` read as NaN; a whole number past 2^53,
 *   an identifier, is no number); any other is text,
 *   written as a categorical (empty and `NA` missing). A text table says
 *   nothing of its columns' types, so a column named for a clustering
 *   (`Cluster`, `seurat_clusters`, `leiden`, `louvain`, `kmeans_10`,
 *   `graphclust`: `isClusteringColumn`) is categorical even when its labels
 *   are numbers, as Cell Ranger's `clusters.csv` is; a store that types its
 *   columns (AnnData, an R data frame) keeps its own types.
 * - **The cell column**: one named `barcode(s)`, `cell(s)`, `cell_id`,
 *   `cell_name`, `obs_names` or `index` (any case), else the first. A column
 *   may have such a name and hold something else (`index`, a sample's; `Cell`,
 *   its type): when none of its values names a cell, it is the one whose
 *   values do, a column without a name (the row names R and pandas write
 *   first) before any other (`cellsHeldBy`).
 * - **A name held more than once** (the barcodes of two samples put
 *   together): the n-th row of it is the n-th cell of it, where the table has
 *   it as often as the matrix; else none of its rows is any cell's
 *   (`StringIndex.placeRepeated`).
 * - **Embeddings**: numeric columns named `<base>1`, `<base>2` (and
 *   `<base>3`), with `_`, `-`, `.` or a space before the number, become
 *   `obsm['X_<base>']` (`UMAP_1`/`UMAP_2`, `tSNE-1`/`tSNE-2`, Cell Ranger's
 *   `UMAP-1`/`UMAP-2`, `PC_1`…`PC_50`, Space Ranger pixel columns are
 *   handled by the caller).
 *
 * @module data/anndata/transcode/tables
 */

import { delimiterOf, forEachLine, lineText, ownText, splitFields, textPieces } from '../../../formats/text/lines.js';
import { captureFieldRank, namesTheSample } from '../../../utils/field-names.js';
import { allocateTypedArray } from '../../../utils/large-arrays.js';
import { StringIndex } from '../../../utils/string-index.js';
import { matrixNaming } from '../../matrix-market-files.js';

const MISSING = new Set(['', 'NA', 'NaN', 'nan', 'N/A', 'null', 'NULL']);
/** Whether a table's text says that there is no value. */
export const isMissingText = text => MISSING.has(text);
const CELL_COLUMN = /^(barcodes?|cells?|cell[_ .-]?(id|name|barcode)s?|obs[_ ]?names|index)$/i;

/** A clustering's name: a word of it is cluster(s), clustering, leiden, louvain, kmeans or graphclust. */
const CLUSTERING_COLUMN = /(^|[^a-z])(clusters?|clustering|leiden|louvain|kmeans|graphclust)([^a-z]|$)/i;

/**
 * Whether a column of a format with no categorical type (a text table, a
 * Loom file) is a clustering, read as categories even when its labels are
 * numbers. Words are split at non-letters and where a lower-case letter
 * meets an upper-case one, so Loom's `ClusterID` is a clustering.
 *
 * @param {string} name
 * @returns {boolean}
 */
export function isClusteringColumn(name) {
  return CLUSTERING_COLUMN.test(name.trim().replace(/([a-z])([A-Z])/g, '$1 $2'));
}

/**
 * A text table's value as a number: NaN where missing, null where it is no
 * number. A whole number past 2^53 is no number either: no double holds it
 * exactly, and such numbers are identifiers, so its column is text, its
 * values kept as written (as an AnnData column of 64-bit integers is read,
 * `values.js` `readExactIntegers`).
 */
function numberOfText(trimmed) {
  if (trimmed === '') return NaN;
  const number = Number(trimmed);
  if (!Number.isNaN(number)) return /^[+-]?\d+$/.test(trimmed) && !Number.isSafeInteger(number) ? null : number;
  if (MISSING.has(trimmed)) return NaN;
  if (/^[+-]?inf(inity)?$/i.test(trimmed)) return trimmed.startsWith('-') ? -Infinity : Infinity;
  return null;
}

/**
 * Values of a text file as a column: numbers where every one is a number or
 * missing (`numberOfText`), else labels, in label order.
 *
 * @param {string[]} values
 */
export function columnOfTexts(values) {
  const trimmed = values.map(value => value.trim());
  const numbers = allocateTypedArray(Float64Array, values.length, 'A column of text');
  if (trimmed.every((value, row) => {
    const number = numberOfText(value);
    if (number !== null) numbers[row] = number;
    return number !== null;
  })) return { kind: 'numbers', values: numbers };
  const categories = [...new Set(trimmed.filter(value => !MISSING.has(value)))].sort();
  const code = new Map(categories.map((label, index) => [label, index]));
  const codes = allocateTypedArray(Int32Array, values.length, 'A column of text');
  trimmed.forEach((value, row) => { codes[row] = code.get(value) ?? -1; });
  return { kind: 'categorical', codes, categories, ordered: false };
}

/**
 * Each non-empty line of a text file as its fields, in one pass over its
 * decompressed bytes (none kept): the delimiter is settled from the first
 * lines (`delimiterOf`), a leading byte-order mark taken off. `onRow`
 * returning `false` stops the reading. `delimiter`: what parts the fields,
 * where the caller knows it.
 */
async function forEachRow(reader, { signal, activity, delimiter: given = null }, onRow) {
  const head = [];
  let delimiter;
  let stopped = false;
  const row = text => {
    if (stopped) return false;
    if (onRow(splitFields(text, delimiter)) === false) stopped = true;
    return !stopped;
  };
  await forEachLine(await textPieces(reader, { signal, activity }), (bytes, start, end) => {
    if (end <= start) return true;
    let text = lineText(bytes, start, end);
    if (delimiter !== undefined) return row(text);
    if (head.length === 0 && text.charCodeAt(0) === 0xfeff) text = text.slice(1);
    head.push(text);
    if (head.length < 20) return true;
    delimiter = given ?? delimiterOf(head);
    return head.every(row);
  });
  if (delimiter === undefined) {
    delimiter = given ?? delimiterOf(head);
    head.every(row);
  }
}

/** Rows a table's columns are first sized for when it says nothing of its length. */
const FIRST_ROWS = 1024;

/**
 * Read a text table of cells, matched to `cells` (the matrix's cell names)
 * as it is read: each numeric column a `Float64Array`, each other column
 * (and each clustering, `asText`) its labels coded, each row's cell found
 * by the cell column's value (-1 for none; no two rows are one cell's).
 *
 * One pass over the decompressed bytes, none of them kept: each column is
 * held as numbers while every value it holds is a number (or missing), and
 * becomes labels at its first value that is not. The labels of the numbers
 * it held until then are their text, read again from the file in a second
 * pass over its start only when such a column held a number before that
 * row (a column of numbers that turns out to be labels, rare); otherwise
 * nothing is read twice. No line, row or value is held as a string past its
 * row, and no `Map` holds the cells, so a table of tens of millions of
 * cells costs a few bytes a row and a value (the table's bytes are not
 * kept for a second pass: measured, 23_decisions_partial_reading.md). A
 * table whose cell column turns out not to hold the cells is read once more,
 * by the column that does.
 *
 * @param {{size: number, read: Function}} reader
 * @param {{cells: ArrayLike<string>|StringIndex, signal?: AbortSignal|null, activity?: Object|null, header?: boolean|null,
 *   asText?: (name: string, index: number) => boolean, rowsHint?: number, among?: {matrices: ReadonlyArray<string>, at: number}|null,
 *   key?: number|null, delimiter?: string|null}} options
 *   `header`: whether the first line names the columns; null decides it
 *   (a first line any of whose fields after the first is not a number);
 *   `cells`: the names, or their index (`StringIndex.of`) when several
 *   tables are matched to the same cells; null when the table is the list
 *   of the cells itself (a sci-RNA-seq3 `cell_annotate.csv`, Parse's
 *   `cell_metadata.csv`): its rows are the cells, in its order, named by
 *   its cell column (`cellNames`); `among`: the matrices the table is of, by
 *   their paths (several, for one table above a folder of samples), and
 *   which of them, `at`, the cells are; `rowsHint`: the rows the table is
 *   expected to have (the cells), its columns' first size; `key`: the
 *   column that names the cells, `delimiter`: what parts the fields, each
 *   found where null
 * @returns {Promise<{names: string[], rows: number, key: number, rowOf: Int32Array,
 *   numbers: Array<Float64Array|null>, text: Array<{codes: Int32Array, labels: string[]}|null>,
 *   ragged: {line: number, fields: number}|null, cellNames: string[]|null, unplaced: {uneven: number, unordered: number},
 *   sample: {column: string|null, value: string|null, left: number, contrary: string[]}|null, strangers: number}>} `ragged`: the first row
 *   (its line) whose fields are not as many as the header's; `unplaced`: the
 *   cells' names whose rows are no cell's (`StringIndex.placeRepeated`);
 *   `sample`: which rows of a table of several samples were read (`rowsOfMatrix`); `strangers`: the rows that name none
 *   of the cells
 */
export async function readTable(reader, { cells, among = null, ...options }) {
  const cellIndex = cells === null || cells instanceof StringIndex ? cells : StringIndex.of(cells);
  const table = await readRows(reader, cellIndex, options);
  return cellIndex === null ? { ...table, unplaced: { uneven: 0, unordered: 0 }, sample: null, strangers: 0 } : placedRows(table, cellIndex, among);
}

/**
 * A table that several samples read together have in common, read once for
 * all of them (`rowsOfSample` gives each its own).
 *
 * @param {{size: number, read: Function}} reader
 * @param {{cells: StringIndex, signal?: AbortSignal|null, activity?: Object|null, rowsHint?: number}} options - `cells`: every
 *   sample's cells, one sample after the other, whose names may repeat
 */
export const readCommonTable = (reader, { cells, ...options }) => readRows(reader, cells, options);

/**
 * One sample's rows of a table read for several (`readCommonTable`), as
 * `readTable` gives them of a table read for that sample alone.
 *
 * @param {Awaited<ReturnType<typeof readCommonTable>>} table
 * @param {{all: StringIndex, cells: StringIndex, among: {matrices: ReadonlyArray<string>, at: number}}} sample - `all`: the
 *   cells the table was read for; `cells`: the sample's own
 */
export function rowsOfSample(table, { all, cells, among }) {
  const own = allocateTypedArray(Int32Array, all.count, 'Table cells').fill(-1);
  for (const name of cells.keys) own[all.get(name)] = cells.get(name);
  return placedRows({ ...table, rowOf: table.rowOf.map(place => (place < 0 ? -1 : own[place])) }, cells, among);
}

/** A table's rows, its cell column the one that holds the cells' names (`readTable`). */
async function readRows(reader, cellIndex, { key = null, ...options }) {
  let read = await readColumns(reader, cellIndex, key, options);
  if (read.holder >= 0) {
    // One table is held at a time.
    const { holder } = read;
    read = null;
    read = await readColumns(reader, cellIndex, holder, options);
  }
  return read.table;
}

/** Each row of a table at a cell of its own, those of other samples at none. */
function placedRows(table, cellIndex, among) {
  const strangers = table.rowOf.reduce((sum, cell) => sum + Number(cell < 0), 0);
  // The rows of other samples are no cell's before a name's rows are counted.
  const sample = among === null ? null : rowsOfMatrix(table, among);
  return { ...table, unplaced: cellIndex.placeRepeated(table.rowOf), sample, strangers };
}

/**
 * The columns of a table that say which of several samples a row is of, by
 * their values: each sample named by one value of its own (`matrixNaming`;
 * the other values are samples that are not here).
 *
 * A column that is a sample by its name (`namesTheSample`) says it by a
 * number too, and, where the rows of one sample are asked for (`at`), as
 * soon as one of its values names that one, were it the only sample. Any
 * other column says it only where its labels name every one of several: a
 * cell type may be called as one folder is. The samples by their names come
 * first, then the columns that name the most samples, then those that do by
 * the most words (`ctrl_1` before `ctrl`).
 *
 * @param {{names: string[], numbers: Array<Float64Array|null>, text: Array<{codes: Int32Array, labels: string[]}|null>}} table
 * @param {ReadonlyArray<string>} samples - Paths of matrices, or names of samples
 * @param {number|null} [at] - The one of them whose rows are asked for; null: every one's
 * @returns {Array<{name: string, codes: Int32Array, labels: string[], labelOf: Array<number|null>}>} The first of them, or
 *   several that say it alike; `labelOf`: each sample's label, its place in `labels`; null for one the column does not name
 */
export function columnsOfSamples({ names, numbers, text }, samples, at = null) {
  const { named } = matrixNaming(samples);
  const naming = [];
  names.forEach((name, index) => {
    const isSample = namesTheSample(name);
    const column = text[index] ?? (isSample && numbers[index] ? labelledNumbers(numbers[index]) : null);
    if (column === null) return;
    const labelOf = new Array(samples.length).fill(null);
    let words = 0;
    for (let label = 0; label < column.labels.length; label++) {
      const found = named(column.labels[label], { numbers: isSample });
      if (found === null) continue;
      if (labelOf[found.at] !== null) return;
      labelOf[found.at] = label;
      words += found.words;
    }
    const count = labelOf.filter(label => label !== null).length;
    const says = isSample ? (at === null ? count === samples.length : labelOf[at] !== null) : samples.length > 1 && count === samples.length;
    if (says) naming.push({ name: name.trim(), codes: column.codes, labels: column.labels, labelOf, rank: [Number(isSample), count, words] });
  });
  naming.sort((a, b) => b.rank.map((each, i) => each - a.rank[i]).find(difference => difference !== 0) ?? 0);
  return naming.filter(({ rank }) => rank.every((each, i) => each === naming[0].rank[i])).map(({ rank: _rank, ...column }) => column);
}

/** A column of numbers as labels, each number one; a row without a number has none (-1). */
function labelledNumbers(numbers) {
  const labels = [...new Set(numbers)].filter(value => !Number.isNaN(value));
  const codeOf = new Map(labels.map((value, code) => [value, code]));
  return { codes: Int32Array.from(numbers, value => codeOf.get(value) ?? -1), labels: labels.map(String) };
}

/**
 * Of a table of several samples, the rows of one matrix: the samples of a
 * study have barcodes in common, so a cell's name alone does not say whose
 * a row is. The columns that do (`columnsOfSamples`) say it: the rows of
 * any other value are given no cell. Of several, a sample is taken before a
 * library or a batch (`captureFieldRank`: samples and replicates may both be
 * called 1 and 2); where those left do not pick the same rows, none is.
 *
 * @param {{names: string[], rowOf: Int32Array, numbers: Array<Float64Array|null>,
 *   text: Array<{codes: Int32Array, labels: string[]}|null>}} table - `rowOf` changed in place
 * @param {{matrices: ReadonlyArray<string>, at: number}} among
 * @returns {{column: string|null, value: string|null, left: number, contrary: string[]}} The column and its value read,
 *   or none; `left`: the rows of its other values; `contrary`: the columns that pick different rows
 */
function rowsOfMatrix({ names, rowOf, numbers, text }, { matrices, at }) {
  const naming = columnsOfSamples({ names, numbers, text }, matrices, at)
    .map(({ name, codes, labels, labelOf }) => ({ name, codes, code: labelOf[at], value: labels[labelOf[at]], rank: captureFieldRank(name) ?? Infinity }));
  const [first, ...others] = naming.filter(({ rank }) => rank === Math.min(...naming.map(each => each.rank)));
  if (first === undefined) return { column: null, value: null, left: 0, contrary: [] };
  const isOf = ({ codes, code }, row) => codes[row] === code;
  if (others.some(other => rowOf.some((_, row) => isOf(other, row) !== isOf(first, row)))) {
    return { column: null, value: null, left: 0, contrary: [first, ...others].map(({ name }) => name) };
  }
  let left = 0;
  for (let row = 0; row < rowOf.length; row++) {
    if (isOf(first, row)) continue;
    rowOf[row] = -1;
    left++;
  }
  return { column: first.name, value: first.value, left, contrary: [] };
}

/**
 * One reading of a table (`readTable`), its cell column `wanted`, or by its
 * name when null. `holder`: the column that holds the cells' names where the
 * one its name says does not, else -1; `table` is null where there is one.
 *
 * @param {{size: number, read: Function}} reader
 * @param {StringIndex|null} cellIndex
 * @param {number|null} wanted
 * @param {{signal?: AbortSignal|null, activity?: Object|null, header?: boolean|null,
 *   asText?: (name: string, index: number) => boolean, rowsHint?: number, delimiter?: string|null}} options
 */
async function readColumns(reader, cellIndex, wanted, { signal = null, activity = null, header = null, asText = isClusteringColumn, rowsHint = 0, delimiter = null }) {
  const cellNames = cellIndex === null ? [] : null;
  // Names held once each (no cell named twice): a row naming the cell at its
  // own position needs no lookup.
  const ownOrder = cellIndex?.unique === true ? cellIndex.keys : null;
  let capacity = 0;
  let rowOf = allocateTypedArray(Int32Array, 0, 'Table cells');
  let first = null;
  let named = false;
  let names = [];
  let key = wanted ?? 0;
  let rows = 0;
  // The first row whose fields are not as many as the header's (its line
  // among the non-empty ones), for a caller that refuses a ragged table.
  let ragged = null;
  // One per column: `state` 0 while every value is missing, 1 once one is a
  // number, 2 once one is not; `numbers` while not 2; `dictionary` once 2,
  // or from the start for a clustering; `textFrom`: a column of numbers
  // that became labels at that row, its earlier rows' labels still to read.
  const columns = [];
  /** What the columns without a name hold, by column: `RowNames`. */
  const nameless = new Map();
  const grow = needed => {
    if (needed <= capacity) return;
    const next = Math.max(needed, capacity < rowsHint ? rowsHint : capacity * 2, FIRST_ROWS);
    const regrown = (array, Type, label) => {
      const out = allocateTypedArray(Type, next, label);
      out.set(array.subarray(0, rows));
      return out;
    };
    rowOf = regrown(rowOf, Int32Array, 'Table cells');
    for (const column of columns) {
      if (column === null) continue;
      if (column.numbers !== null) column.numbers = regrown(column.numbers, Float64Array, `Table column ${column.name}`);
      if (column.dictionary !== null) column.dictionary.codes = regrown(column.dictionary.codes, Int32Array, `Table column ${column.name}`);
    }
    capacity = next;
  };
  const dictionaryOf = name => ({ index: new StringIndex(), codes: allocateTypedArray(Int32Array, capacity, `Table column ${name}`) });
  /** Column `c`, made when a row first reaches it: its earlier rows missing. */
  const columnAt = c => {
    while (columns.length <= c) {
      const index = columns.length;
      if (index >= names.length) names.push(`column_${index + 1}`);
      const name = names[index];
      // The cell column, and a column without a name, hold no values.
      if (index === key || name.trim() === '') {
        columns.push(null);
        if (index !== key && wanted === null) nameless.set(index, new RowNames(cellIndex));
        continue;
      }
      const text = asText(name, index) === true;
      const column = { name, state: 0, numbers: allocateTypedArray(Float64Array, capacity, `Table column ${name}`).fill(NaN), dictionary: null, text, textFrom: -1, sawNumber: false };
      if (text) {
        column.dictionary = dictionaryOf(name);
        column.dictionary.codes.fill(-1, 0, rows);
      }
      columns.push(column);
    }
    return columns[c];
  };
  /** A value's label code (-1 missing); a label first seen is kept as a string of its own (`ownText`). */
  const code = (column, trimmed) => {
    if (MISSING.has(trimmed)) return -1;
    const { index } = column.dictionary;
    const known = index.size;
    const entry = index.intern(trimmed);
    if (index.size !== known) index.keys[entry] = ownText(trimmed);
    return entry;
  };
  const addRow = fields => {
    if (rows === 0 && named && fields.length === first.length + 1) {
      // A header one shorter than the rows names every column but the
      // first (R's write.csv of row names).
      names = ['', ...first];
      key = wanted ?? cellColumnOf(names);
    }
    grow(rows + 1);
    if (named && ragged === null && fields.length !== first.length) ragged = { line: rows + 2, fields: fields.length };
    const name = (fields[key] ?? '').trim();
    if (cellNames !== null) {
      cellNames.push(ownText(name));
      rowOf[rows] = rows;
    } else if (ownOrder !== null && ownOrder[rows] === name) rowOf[rows] = rows;
    else rowOf[rows] = cellIndex.get(name) ?? -1;
    const width = Math.max(fields.length, columns.length);
    for (let c = 0; c < width; c++) {
      const column = columnAt(c);
      const trimmed = (fields[c] ?? '').trim();
      if (column === null) {
        nameless.get(c)?.add(trimmed, rows);
        continue;
      }
      if (column.state === 2) {
        column.dictionary.codes[rows] = code(column, trimmed);
        continue;
      }
      const number = numberOfText(trimmed);
      if (number === null) {
        // Labels from here on; the numbers before are their text.
        if (column.dictionary === null) {
          column.dictionary = dictionaryOf(column.name);
          column.dictionary.codes.fill(-1, 0, rows);
          if (column.sawNumber) column.textFrom = rows;
        }
        column.state = 2;
        column.numbers = null;
        column.dictionary.codes[rows] = code(column, trimmed);
        continue;
      }
      column.numbers[rows] = number;
      // NaN is a missing value (`numberOfText`).
      if (number === number) {
        column.state = 1;
        column.sawNumber = true;
      }
      if (column.dictionary !== null) column.dictionary.codes[rows] = code(column, trimmed);
    }
    rows++;
    return true;
  };
  await forEachRow(reader, { signal, activity, delimiter }, fields => {
    if (first !== null) return addRow(fields);
    first = fields;
    named = header ?? fields.slice(1).some(field => !isNumberText(field));
    if (!named) return addRow(fields);
    names = [...first];
    key = wanted ?? cellColumnOf(names);
    return true;
  });
  const holder = wanted === null ? cellsHeldBy({ rowOf: rowOf.subarray(0, rows), cellNames, cellIndex, columns, nameless }) : -1;
  // Read again by that column: this reading has said what it is for.
  if (holder >= 0) return { table: null, holder };
  // The labels of numbers a column held before it became labels.
  const late = [];
  columns.forEach((column, c) => {
    if (column !== null && column.textFrom > 0) late.push({ column, c });
  });
  if (late.length > 0) {
    const until = Math.max(...late.map(({ column }) => column.textFrom));
    let row = named ? -1 : 0;
    await forEachRow(reader, { signal, activity, delimiter }, fields => {
      if (row >= 0) {
        for (const { column, c } of late) {
          if (row < column.textFrom) column.dictionary.codes[row] = code(column, (fields[c] ?? '').trim());
        }
      }
      row++;
      return row < until;
    });
  }
  const sized = (array, Type, label) => {
    if (array.length === rows) return array;
    const out = allocateTypedArray(Type, rows, label);
    out.set(array.subarray(0, rows));
    return out;
  };
  rowOf = sized(rowOf, Int32Array, 'Table cells');
  while (names.length < columns.length) names.push(`column_${names.length + 1}`);
  const numbers = names.map((_, c) => {
    const column = columns[c] ?? null;
    return column !== null && column.state === 1 ? sized(column.numbers, Float64Array, `Table column ${column.name}`) : null;
  });
  // An embedding's columns are numbers, never labels.
  const embedded = new Set(embeddingColumns(names, c => numbers[c] !== null).flatMap(group => group.columns));
  const text = names.map((_, c) => {
    const column = columns[c] ?? null;
    if (column === null || embedded.has(c) || (column.state === 1 && !column.text)) return null;
    // A column with no value at all has no labels.
    if (column.dictionary === null) return { codes: allocateTypedArray(Int32Array, rows, `Table column ${column.name}`).fill(-1), labels: [] };
    return { codes: sized(column.dictionary.codes, Int32Array, `Table column ${column.name}`), labels: column.dictionary.index.keys };
  });
  return { table: { names, rows, key, rowOf, numbers, text, ragged, cellNames }, holder };
}

/** Whether a column without a name holds the cells' names: those of `cells`, or, for a table that is the list of the cells, names of its own. */
class RowNames {
  /** @param {StringIndex|null} cells */
  constructor(cells) {
    this._cells = cells;
    this._distinct = cells === null ? new StringIndex() : null;
    this._rows = 0;
    /** Whether every value is its row's number, from 0 or from 1: a count of the rows, no names. */
    this._counts = true;
    /** Whether a value names a cell. */
    this._named = false;
  }

  /** The value of row `row`. */
  add(value, row) {
    if (this._cells !== null) {
      if (!this._named) this._named = this._cells.find(value) >= 0;
      return;
    }
    this._distinct.intern(ownText(value));
    this._rows++;
    if (this._counts) this._counts = value === String(row) || value === String(row + 1);
  }

  get hold() {
    return this._cells !== null ? this._named : !this._counts && this._distinct.size === this._rows;
  }
}

/**
 * The column that holds the cells' names where the one chosen by its name
 * does not, -1 where that one does or no other can be told:
 *
 * - of a table beside a matrix, whose chosen column names none of its cells:
 *   a column without a name that names one, else the labels most of which do
 *   (a number that is also a cell's name is a value);
 * - of a table that is the list of the cells, whose chosen column names two
 *   rows alike: the first, when it names every row apart.
 */
function cellsHeldBy({ rowOf, cellNames, cellIndex, columns, nameless }) {
  const labelsOf = column => (column?.state === 2 ? column.dictionary.index : null);
  if (cellIndex === null) {
    const apart = nameless.get(0)?.hold ?? labelsOf(columns[0])?.size === rowOf.length;
    return apart && !StringIndex.of(cellNames).unique ? 0 : -1;
  }
  if (rowOf.some(cell => cell >= 0)) return -1;
  let holder = [...nameless].find(([, names]) => names.hold)?.[0] ?? -1;
  let most = 0;
  for (const [c, column] of holder < 0 ? columns.entries() : []) {
    const held = (labelsOf(column)?.keys ?? []).reduce((count, label) => count + (cellIndex.find(label) >= 0 ? 1 : 0), 0);
    if (held > most) [holder, most] = [c, held];
  }
  return holder;
}

function isNumberText(text) {
  const trimmed = text.trim();
  return MISSING.has(trimmed) || (trimmed !== '' && Number.isFinite(Number(trimmed))) || /^[+-]?inf(inity)?$/i.test(trimmed);
}

/**
 * Which column holds the cell names, by the columns' names.
 *
 * @param {string[]} names
 * @returns {number}
 */
export function cellColumnOf(names) {
  const named = names.findIndex(name => CELL_COLUMN.test(name.trim()));
  return named >= 0 ? named : 0;
}

/**
 * Embedding column groups by base name: `[{name: 'X_umap', columns: [i, j]}]`.
 *
 * @param {string[]} names
 * @param {(index: number) => boolean} isNumeric
 */
export function embeddingColumns(names, isNumeric) {
  const groups = new Map();
  names.forEach((name, index) => {
    const match = /^(.*?[A-Za-z])[_\-. ]?(\d+)$/.exec(name.trim());
    if (match === null || !isNumeric(index)) return;
    const base = match[1].replace(/^X_/i, '');
    const key = base.toLowerCase();
    if (!groups.has(key)) groups.set(key, { base, members: new Map() });
    groups.get(key).members.set(Number(match[2]), index);
  });
  const found = [];
  for (const [key, { members }] of groups) {
    const columns = [];
    for (let k = 1; members.has(k); k++) columns.push(members.get(k));
    if (columns.length < 2) continue;
    found.push({ name: `X_${key.replace(/[^a-z0-9]+/g, '_')}`, columns });
  }
  return found;
}

/**
 * The obs columns and embeddings a table read for `nCells` cells
 * (`readTable`) adds to them; cells the table does not list are missing
 * (NaN, NA). A text column's categories are the labels the cells keep, in
 * label order (numeric order for a clustering of numbers).
 *
 * @param {Awaited<ReturnType<typeof readTable>>} table
 * @param {number} nCells
 * @param {{prefix?: string}} [options] - A prefix for the column names
 * @returns {{matched: number, columns: Array<{name: string, column: Object}>, obsm: Array<{name: string, rows: number, columns: number, values: Float64Array}>}}
 */
export function joinTable(table, nCells, { prefix = '' } = {}) {
  const { names, rows, key, rowOf, numbers, text } = table;
  let matched = 0;
  let inOrder = rows === nCells;
  for (let r = 0; r < rows; r++) {
    if (rowOf[r] >= 0) matched++;
    if (rowOf[r] !== r) inOrder = false;
  }
  const embeddings = embeddingColumns(names, index => index !== key && numbers[index] !== null);
  const inEmbedding = new Set(embeddings.flatMap(group => group.columns));
  const columns = [];
  names.forEach((name, index) => {
    if (index === key || inEmbedding.has(index) || name.trim() === '') return;
    const label = `${prefix}${name.trim()}`;
    if (numbers[index] !== null && text[index] === null) {
      // A table whose rows are the cells in order (a cell list that is a
      // table) gives its own column: no copy.
      let values = numbers[index];
      if (!inOrder) {
        values = allocateTypedArray(Float64Array, nCells, label).fill(NaN);
        for (let r = 0; r < rows; r++) if (rowOf[r] >= 0) values[rowOf[r]] = numbers[index][r];
      }
      columns.push({ name: label, column: { kind: 'numbers', values } });
      return;
    }
    const { codes: rowCodes, labels } = text[index];
    let placed = rowCodes;
    if (!inOrder) {
      placed = allocateTypedArray(Int32Array, nCells, label).fill(-1);
      for (let r = 0; r < rows; r++) {
        if (rowOf[r] >= 0 && rowCodes[r] >= 0) placed[rowOf[r]] = rowCodes[r];
      }
    }
    const used = allocateTypedArray(Uint8Array, labels.length, label);
    for (let cell = 0; cell < nCells; cell++) if (placed[cell] >= 0) used[placed[cell]] = 1;
    const order = [];
    for (let code = 0; code < labels.length; code++) if (used[code] === 1) order.push(code);
    const numeric = numbers[index] !== null;
    order.sort((a, b) => (numeric ? Number(labels[a]) - Number(labels[b]) : labels[a] < labels[b] ? -1 : labels[a] > labels[b] ? 1 : 0));
    const remap = allocateTypedArray(Int32Array, labels.length, label).fill(-1);
    order.forEach((code, position) => { remap[code] = position; });
    const categories = order.map(code => labels[code]);
    const codes = allocateTypedArray(categories.length < 128 ? Int8Array : categories.length < 32768 ? Int16Array : Int32Array, nCells, label);
    for (let cell = 0; cell < nCells; cell++) codes[cell] = placed[cell] >= 0 ? remap[placed[cell]] : -1;
    columns.push({ name: label, column: { kind: 'categorical', codes, categories, ordered: false } });
  });
  const obsm = embeddings.map(({ name, columns: members }) => {
    const values = allocateTypedArray(Float64Array, nCells * members.length, `obsm['${name}']`).fill(NaN);
    members.forEach((column, c) => {
      for (let r = 0; r < rows; r++) if (rowOf[r] >= 0) values[c * nCells + rowOf[r]] = numbers[column][r];
    });
    return { name, rows: nCells, columns: members.length, values };
  });
  return { matched, columns, obsm };
}
