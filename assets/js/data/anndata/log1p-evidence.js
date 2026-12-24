/**
 * What a matrix's own values show: a log1p, or counts some of which are
 * estimates.
 *
 * Counts scaled within each cell and logged keep the trace of it: undone in
 * the right base, a cell's values are `n · s`, whole multiples of one number
 * (its one count, scaled), whatever the target sum, the size factors, or the
 * genes the matrix was cut to; in any other base, or taken as they stand,
 * they are not. Values that never were whole numbers (TPM) keep another: undone
 * in the right base, every cell's values add up to the same total, as long as
 * every gene is there. Whole cells are read where the matrix is stored by
 * cell; of one stored by gene its writer says what they add up to
 * (`cell-totals.js`).
 *
 * So a matrix's values are tried in each way analyses write them (as they
 * stand, or log1p in e, 2 and 10), and one is taken only when the values
 * could not fit it by accident and fit no other. Denoised or imputed values,
 * TPM cut to some genes and values rounded too coarsely fit none: they show
 * nothing, and nothing is said of them. No size of a value decides anything.
 *
 * Counts a program estimated (RSEM, salmon, alevin, a kallisto matrix) are
 * whole where a read could be of one gene alone and fractions where it was
 * shared among several: whole numbers far more often than an accident leaves
 * them, beside values that are no function of whole numbers (a square root, a
 * log1p), as each of those leaves whole ones too (`showsCounts`). Counts
 * corrected for ambient reads, scaled or smoothed hold no whole number more
 * often than any other value: their values do not tell.
 *
 * Counts, whole as they stand, need more of a sign (`shownByWhole`): a log1p
 * of base 2 writes a count of 1 as 1 and a count of 3 as 2.
 *
 * What it was measured on, both ways: developer doc 37
 * (`37_decisions_analysis.md`).
 *
 * @module data/anndata/log1p-evidence
 */

import { LARGEST_TOTAL, READ_AS, TOTALED_CELLS, cellTotals, recordedCellTotals } from './cell-totals.js';
import { child, encodingType, numpyDtypeName } from './elements.js';
import { readIntegers, readStored } from './values.js';
import { isGroup } from '../../formats/store.js';
import { expm1, log, log10 } from '../../numerics/det-math.js';

/** @typedef {{base: number|null}|false|null} ShownLog1p - Log1p in this base (null: e); false: shown not to be; null: nothing shown. */

/** The ways a matrix's values are written: as they stand (`scale` null), or log1p, `scale` turning a value into its natural log. */
const READINGS = Object.freeze(/** @type {ShownLog1p[]} */ ([false, { base: null }, { base: 2 }, { base: 10 }]).map((shown, way) => ({ shown, scale: READ_AS[way] })));
/** The rounding of one value by its type, a share of the value. Doubles are held to singles: what was logged was computed in either. */
const HALF_STEP = Object.freeze({ float16: 2 ** -11, float32: 2 ** -24, float64: 2 ** -24 });
/** How many cells are looked at, and how many of each one's distinct values, the smallest first: each value is one more thing an accident would have to match. */
const CELLS = 16;
const VALUES = 16;
/** How many more of a cell's values are looked at for counts, spread over its larger ones: an estimated count is whole at any size. */
const FURTHER = 48;
/** How many values that makes: of more cells where each holds few, as in the first genes of a matrix stored by gene. */
const LOOKED_AT = CELLS * (VALUES + FURTHER);
/** So few different whole numbers may be a ceiling or a marker the values were given, not counts. */
const DIFFERENT = 3;
/** How many rows' pointers are read to tell which cell a stored value is of. */
const POINTERS = 1025;
/** A cell whose smallest value read is of two, three or four counts still shows its unit. */
const UNITS = Object.freeze([1, 2, 3, 4]);
/** log10 of the chance of an accident under which a reading is taken. */
const BY_ACCIDENT = -12;
/** Fewer comparisons than this in the first values, and a few more are read. */
const ENOUGH = 8;

/** The step of the decimals the values above 0 are rounded to (0.001), or 0: exact to their type. */
function decimalStep(values, half) {
  for (let decimals = 1; decimals <= 6; decimals++) {
    const scale = 10 ** decimals;
    if (Array.prototype.every.call(values, value => !(value > 0) || Math.abs(value * scale - Math.round(value * scale)) <= 2 * half * value * scale)) return 1 / scale;
  }
  return 0;
}

/** One value read one way: the number behind it and how far off that may be, a share of it. */
function undone(value, { scale }, half, step) {
  const off = Math.max(2 * half * value, step / 2);
  if (scale === null) return { number: value, off: off / value };
  const number = expm1(value * scale);
  return { number, off: ((number + 1) * scale * off) / number + 2 * half };
}

/**
 * log10 of the chance that one cell's values are whole multiples of one
 * number by accident; NaN when they are not; null when they cannot tell (one
 * value, or ratios known too loosely).
 */
function multiplesByAccident(cell, reading, half, step) {
  const [least, ...others] = cell.map(value => undone(value, reading, half, step));
  const ratios = [];
  for (const { number, off } of others) {
    const ratio = number / least.number;
    const error = ratio * (off + least.off);
    // Two values their rounding alone sets apart are one; a ratio known to an eighth at best may fit any unit.
    if (error < 1 / 8 && ratio - 1 > 2 * error) ratios.push({ ratio, error });
  }
  if (ratios.length === 0) return null;
  const unit = UNITS.find(count => ratios.every(({ ratio, error }) => Math.abs(ratio * count - Math.round(ratio * count)) <= error * count));
  if (unit === undefined) return Number.NaN;
  return ratios.reduce((sum, { error }) => sum + log10(Math.min(1, 2 * error * unit)), log10(UNITS.length));
}

/** Whether most cells that can tell fit, and could not by accident. */
function fits(chances) {
  const telling = chances.filter(chance => chance !== null);
  const fitting = telling.filter(chance => !Number.isNaN(chance));
  return 2 * fitting.length > telling.length && fitting.reduce((sum, chance) => sum + chance, 0) <= BY_ACCIDENT;
}

/** The one reading that `holds`, or null: none does, or more than one, as for values so small that a log1p leaves them as they were. */
function onlyReading(holds) {
  const held = READINGS.filter(holds);
  return held.length === 1 ? held[0].shown : null;
}

/**
 * What a few cells' values show: whether each cell's are whole multiples of
 * one number, and read how.
 *
 * @param {ReadonlyArray<ReadonlyArray<number>>} cells - Each cell's distinct positive values, ascending
 * @param {'float16'|'float32'|'float64'} dtype - The type they are stored in
 * @returns {ShownLog1p}
 */
export function shownByMultiples(cells, dtype) {
  const half = HALF_STEP[dtype];
  const smallest = cells.slice(0, CELLS).map(cell => cell.slice(0, VALUES));
  const step = decimalStep(smallest.flat(), half);
  return onlyReading(reading => fits(smallest.map(cell => multiplesByAccident(cell, reading, half, step))));
}

/** What a value that is not whole may be made of, a whole number behind it: a square root, or a log1p in e, 2 or 10. `slope`: how much farther off the number is than the value. */
const MAKINGS = Object.freeze([
  value => ({ number: value * value, slope: 2 * value }),
  ...READINGS.filter(({ scale }) => scale !== null).map(({ scale }) => value => {
    const number = expm1(value * scale);
    return { number, slope: (number + 1) * scale };
  }),
]);

/**
 * log10 of the chance that as many of some numbers are whole by accident (its
 * upper bound, Chernoff's), 0 when no more are than expected. `within`: how
 * close to a whole number one is it; `off`: how far off it may be: an
 * accident leaves one whole so often. One known to an eighth at best may be
 * any number, and tells nothing.
 */
function wholeByAccident(numbers) {
  let whole = 0;
  let expected = 0;
  for (const { number, off, within } of numbers) {
    if (!(2 * off < 1 / 8)) continue;
    expected += 2 * off;
    if (isWhole(number, within)) whole++;
  }
  return whole <= expected ? 0 : (whole - expected + whole * log(expected / whole)) / log(10);
}

/** Whether `number` is a whole one above 0, `within` that much. */
function isWhole(number, within) {
  const nearest = Math.round(number);
  return nearest > 0 && Math.abs(number - nearest) <= within;
}

/** The largest whole number that divides both. */
function commonDivisor(one, other) {
  let [a, b] = [one, other];
  while (b !== 0) [a, b] = [b, a % b];
  return a;
}

/**
 * Whether a few cells' values, not all whole, are counts all the same, some
 * of them estimates (`shownByMultiples` has shown no log1p of them): whole
 * numbers of several sizes, more than an accident leaves and over the cells
 * as evenly as one would find them, while the others are not made of whole
 * numbers in a way that leaves some whole (`MAKINGS`). Counts scaled to one
 * total are whole in the few cells whose scale is a round number, and counts
 * times one number (2.5) share a divisor where they are whole, as counts do not.
 *
 * @param {ReadonlyArray<ReadonlyArray<number>>} cells - Each cell's distinct positive values, ascending (`fewCells`)
 * @param {'float16'|'float32'|'float64'} dtype - The type they are stored in
 * @param {boolean} [multiples] - Each cell's are whole multiples of one number (`shownByMultiples`: false): counts only
 *   where most cells hold whole ones, that number a half or a third
 * @returns {boolean}
 */
export function showsCounts(cells, dtype, multiples = false) {
  const half = HALF_STEP[dtype];
  const values = cells.flat();
  const step = decimalStep(values, half);
  const exact = value => 2 * half * value;
  const whole = value => isWhole(value, exact(value));
  const wholes = values.filter(whole);
  if (new Set(wholes).size < DIFFERENT || wholes.map(Math.round).reduce(commonDivisor) > 1) return false;
  const others = 1 - wholes.length / values.length;
  const expected = cells.reduce((sum, cell) => sum + (multiples ? 1 : 1 - others ** cell.length), 0);
  if (2 * cells.filter(cell => cell.some(whole)).length <= expected) return false;
  const off = value => Math.max(exact(value), step / 2);
  if (wholeByAccident(values.map(value => ({ number: value, off: off(value), within: exact(value) }))) > BY_ACCIDENT) return false;
  const fractions = values.filter(value => !whole(value));
  return MAKINGS.every(making => wholeByAccident(fractions.map(value => {
    const { number, slope } = making(value);
    const far = slope * off(value) + exact(number);
    return { number, off: far, within: far };
  })) > BY_ACCIDENT);
}

/**
 * What whole cells show: whether every cell's values add up to the same
 * total, and read how.
 *
 * @param {ReadonlyArray<import('./cell-totals.js').CellTotals>} cells - Of every gene (`cellTotals`); one that holds no value says nothing
 * @param {'float16'|'float32'|'float64'} dtype
 * @param {ArrayLike<number>} values - Some of the matrix's values: how far they are rounded
 * @returns {ShownLog1p}
 */
export function shownByTotals(cells, dtype, values) {
  const holding = cells.filter(([count]) => count > 0);
  if (holding.length === 0) return null;
  const half = HALF_STEP[dtype];
  const step = decimalStep(values, half);
  return onlyReading(({ scale }, way) => {
    // Each value is off by its rounding: as it stands so much of the total, undone so much of its number and one more.
    const totals = holding.map(([count, largest, ...read]) => {
      const total = read[way];
      return { total, off: 2 * half * total + (scale === null ? (count * step) / 2 : (total + count) * scale * (2 * half * largest + step / 2)) };
    }).sort((a, b) => a.total - b.total);
    const middle = totals[totals.length >> 1];
    if (!(totals[totals.length - 1].total < LARGEST_TOTAL) || totals.some(({ total, off }) => Math.abs(total - middle.total) > off + middle.off)) return false;
    // Totals that differ do so by a twentieth at least (the depth of cells): one lands within `off` of the middle by accident at most so often.
    return totals.reduce((sum, { total, off }) => sum + log10(Math.min(1, (20 * off) / total)), 0) - log10(Math.min(1, (20 * middle.off) / middle.total)) <= BY_ACCIDENT;
  });
}

/**
 * What whole values, none negative, show: that they are counts as they stand
 * and no log1p. As a log1p, in base 2 at the least, a whole value `v` is of a
 * count of exactly `2^v - 1`, one of the `2^(v - 1)` counts that round up to
 * that power: each value takes a chance of `2^-(v - 1)`. So zeros and ones
 * show nothing, a few twos little, and a few values of a hundred enough.
 *
 * @param {number} pastOne - How far the values reach past 1, added up
 * @returns {ShownLog1p}
 */
export function shownByWhole(pastOne) {
  return pastOne * log10(1 / 2) <= BY_ACCIDENT ? false : null;
}

/**
 * Each cell's distinct positive values, ascending: the smallest `VALUES`,
 * then `FURTHER` spread evenly over the larger ones, of the `CELLS` cells
 * that hold most different ones, and of more where that makes fewer than
 * `LOOKED_AT` values; `cellAt` null: not of a cell looked at.
 */
export function fewCells(values, cellAt) {
  /** @type {Map<number, Set<number>>} */
  const cells = new Map();
  for (let i = 0; i < values.length; i++) {
    const cell = cellAt(i);
    if (cell === null || !(values[i] > 0)) continue;
    const held = cells.get(cell);
    if (held === undefined) cells.set(cell, new Set([values[i]]));
    else held.add(values[i]);
  }
  const few = [];
  let taken = 0;
  for (const held of [...cells.values()].sort((a, b) => b.size - a.size)) {
    if (few.length >= CELLS && taken >= LOOKED_AT) break;
    const all = [...held].sort((a, b) => a - b);
    const larger = all.length - VALUES;
    few.push(larger <= FURTHER ? all : [...all.slice(0, VALUES), ...Array.from({ length: FURTHER }, (_, i) => all[VALUES + Math.floor((i * larger) / FURTHER)])]);
    taken += few[few.length - 1].length;
  }
  return few;
}

/** How many comparisons a few cells give. */
const comparisons = cells => cells.slice(0, CELLS).reduce((sum, cell) => sum + Math.min(cell.length, VALUES) - 1, 0);

/** @typedef {import('./cell-totals.js').CellTotals} CellTotals */
/** @typedef {{log1p: ShownLog1p, counts: boolean}} ShownValues - What values show of a log1p, and whether they are counts some of which are estimates. */

/**
 * What a few cells' values show, and, where they show nothing, what whole
 * cells' totals show of a log1p. A matrix shown to be log1p by its values
 * holds no counts, and counts are no log1p.
 *
 * @param {ReadonlyArray<ReadonlyArray<number>>} few - `fewCells`
 * @param {'float16'|'float32'|'float64'} dtype - The type they are stored in
 * @param {() => CellTotals[]|Promise<CellTotals[]>} whole - Whole cells' totals, asked for only then
 * @param {ArrayLike<number>} values - Some of the matrix's values (`shownByTotals`)
 * @returns {Promise<ShownValues>}
 */
export async function shownOf(few, dtype, whole, values) {
  const log1p = shownByMultiples(few, dtype);
  if ((log1p === null || log1p === false) && showsCounts(few, dtype, log1p === false)) return { log1p: false, counts: true };
  return { log1p: log1p ?? shownByTotals(await whole(), dtype, values), counts: false };
}

/**
 * What is looked at of a matrix: a few cells' values (`fewCells`), and its
 * first whole cells' totals, read when they are asked for (none where whole
 * cells take the whole matrix).
 *
 * @typedef {{few: number[][], whole: () => Promise<import('./cell-totals.js').CellTotals[]>}} LookedAt
 */
const NO_CELLS = async () => [];

/** @returns {Promise<LookedAt>} A CSR matrix's first values by row, and its first rows */
async function byRows(group, values, readOptions) {
  const [data, indptr] = [child(group, 'data'), child(group, 'indptr')];
  const pointers = await readIntegers(indptr, 0, Math.min(indptr.shape[0], POINTERS), 'Matrix row pointers', readOptions);
  const rows = [];
  for (let row = 0; row + 1 < pointers.length && pointers[row] < values.length; row++) rows.push([pointers[row], pointers[row + 1]]);
  let row = 0;
  const few = fewCells(values, at => {
    while (row < rows.length && at >= rows[row][1]) row++;
    return row < rows.length ? row : null;
  });
  const whole = async () => {
    const count = Math.min(pointers.length - 1, TOTALED_CELLS);
    const held = pointers[count] <= values.length ? values : await readStored(data, 0, pointers[count], 'Matrix values', readOptions);
    return Array.from({ length: count }, (_, at) => cellTotals(held.slice(pointers[at], pointers[at + 1])));
  };
  return { few, whole };
}

/** @returns {Promise<LookedAt>} A CSC matrix's first values by cell, with the start of its next gene where they are of too few cells twice */
async function byColumns(group, values, readOptions) {
  const [data, indices] = [child(group, 'data'), child(group, 'indices')];
  const cellsOf = (start, end) => readIntegers(indices, start, end, 'Matrix row indices', readOptions);
  const first = await cellsOf(0, values.length);
  const few = fewCells(values, at => first[at]);
  if (comparisons(few) >= ENOUGH) return { few, whole: NO_CELLS };
  const indptr = child(group, 'indptr');
  const pointers = await readIntegers(indptr, 0, indptr.shape[0], 'Matrix column pointers', readOptions);
  const next = pointers.find(pointer => pointer >= values.length);
  const end = next === undefined ? 0 : Math.min(data.shape[0], next + values.length);
  if (next === undefined || next >= end) return { few, whole: NO_CELLS };
  const [more, moreCells] = await Promise.all([readStored(data, next, end, 'Matrix values', readOptions), cellsOf(next, end)]);
  return { few: fewCells([...values, ...more], at => (at < first.length ? first[at] : moreCells[at - first.length])), whole: NO_CELLS };
}

/** @returns {Promise<LookedAt>} A dense matrix's chunk `region` by row, with the next chunk of genes where that holds too few, and whole rows from there */
async function byRegions(array, values, { read, region }) {
  const [nRows, nColumns] = array.shape;
  const [[firstRow, endRow], [firstColumn, endColumn]] = region;
  const [rows, columns] = [endRow - firstRow, endColumn - firstColumn];
  let few = fewCells(values, at => Math.floor(at / columns));
  if (comparisons(few) < ENOUGH && endColumn < nColumns) {
    const end = Math.min(nColumns, endColumn + columns);
    const more = await read([[firstRow, endRow], [endColumn, end]]);
    few = fewCells([...values, ...more], at => (at < values.length ? Math.floor(at / columns) : Math.floor((at - values.length) / (end - endColumn))));
  }
  // Whole rows take every chunk across; a gene takes every chunk down. Read only where they ask no more than coloring by one gene does.
  if (Math.ceil(nColumns / columns) > Math.ceil(nRows / rows)) return { few, whole: NO_CELLS };
  const whole = async () => {
    const count = Math.min(nRows - firstRow, Array.isArray(array.chunks) ? rows : TOTALED_CELLS, TOTALED_CELLS);
    const held = columns === nColumns && count <= rows ? values : await read([[firstRow, firstRow + count], [0, nColumns]]);
    return Array.from({ length: count }, (_, row) => cellTotals(Array.prototype.slice.call(held, row * nColumns, (row + 1) * nColumns)));
  };
  return { few, whole };
}

/**
 * What a float matrix's first values, not all whole and none negative, show:
 * a log1p, or counts some of which are estimates. By themselves, else a log1p
 * by whole cells' totals, as its writer recorded them or read here: they are
 * never asked of counts. What tells the cell of each is read beside them
 * (a sparse matrix's pointers or indices), and at most as much again where
 * they are too few to tell.
 *
 * @param {Object} matrix - As the store holds it: a dense array, or a `csr_matrix` / `csc_matrix` group
 * @param {ArrayLike<number>} values - Its first chunk of values; of a dense one a chunk, `region`, by row
 * @param {{read: (region: [[number, number], [number, number]]) => Promise<ArrayLike<number>>, region: [[number, number], [number, number]]|null}} options -
 *   A dense matrix's region read, and which one `values` are
 * @param {{signal?: AbortSignal|null, activity?: Object|null}} [readOptions]
 * @returns {Promise<ShownValues>}
 */
export async function shownByValues(matrix, values, { read, region }, readOptions = {}) {
  const sparse = isGroup(matrix);
  const dtype = /** @type {any} */ (numpyDtypeName(sparse ? child(matrix, 'data') : matrix));
  const byCell = encodingType(matrix) === 'csc_matrix' ? byColumns : byRows;
  const { few, whole } = await (sparse ? byCell(matrix, values, readOptions) : byRegions(matrix, values, { read, region }));
  return shownOf(few, dtype, () => recordedCellTotals(matrix) ?? whole(), values);
}
