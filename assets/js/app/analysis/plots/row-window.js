/**
 * A heatmap's rows drawn a window at a time, at the resolution its plot has
 * room for (`types/gene-heatmap.js` with `scrollRows`): every row of a matrix
 * of any length is reached by scrolling and zooming, and a draw reads no more
 * than the rows in view.
 *
 * - **The window** is the rows in view: `top`, the rows above it (a fraction
 *   while it scrolls smoothly), and `span`, how many it shows. It starts at
 *   the top of the order, each row tall enough for its name beside it
 *   (`READABLE_ROW_PX`).
 * - **Bands.** Where the window holds no more rows than a draw holds bands
 *   (one a pixel row at most, fewer where the cells would be more than a
 *   frame draws: `gene-heatmap.js` `DRAWN_CELLS`), a band is one row.
 *   Otherwise a band is the mean of a run of rows: the level of detail. Band edges fall on
 *   multiples of the band's length, so scrolling moves the bands without
 *   changing what each holds. Columns are grouped the same way where the
 *   matrix has more of them than the plot has pixel columns.
 * - **Levels.** A band of `LEVEL_BLOCK_ROWS` rows or more is summed from the
 *   sums of whole blocks of that many rows, built once a matrix in slices of
 *   the page's thread (`levelSteps`, `ensureLevels`), so a draw zoomed out
 *   over every row reads a sixteenth of them. The memory model counts the
 *   levels in the analysis pages' share and lets them go under pressure
 *   (`registerResidentHolder`); a draw without them sums the rows themselves.
 *   A matrix's levels go with it: they are held by a weak reference to it.
 * - A value that is not finite is no value: a band's mean is over the finite
 *   values it holds, and a band of none is drawn as missing.
 *
 * @module plots/row-window
 */

import { registerResidentHolder } from '../../../data/memory-budget.js';
import { finishStepsInSlices } from '../shared/concurrency-utils.js';

/** The height of a row with its name beside it, in px: the default window's rows, and where names are drawn. */
export const READABLE_ROW_PX = 14;

/** The rows a level's block sums: a band of at least this many is read from blocks. */
export const LEVEL_BLOCK_ROWS = 16;

/** The rows a step of a levels build covers between hand-backs of the thread. */
const LEVEL_STEP_ROWS = 64;

/**
 * @typedef {Object} RowMatrix
 * @property {ArrayLike<number>} values - Row-major, `nRows` × `nCols`
 * @property {number} nRows
 * @property {number} nCols
 * @property {Int32Array|ReadonlyArray<number>} [order] - The rows drawn, in order (every row in its own order without it)
 */

/** @typedef {{top: number, span: number}} RowWindow */

/** The rows a matrix draws, in order. */
export function drawnRows(matrix) {
  return matrix.order ?? null;
}

/** How many rows a matrix draws. */
export function drawnCount(matrix) {
  return matrix.order === undefined || matrix.order === null ? matrix.nRows : matrix.order.length;
}

/** The row at a drawn position. */
const rowAt = (order, position) => (order === null ? position : order[position]);

/**
 * A window held inside the rows: at least one row (none of none), at most
 * every row, never above the first or below the last.
 *
 * @param {RowWindow} window
 * @param {number} count
 * @returns {RowWindow}
 */
export function clampRowWindow(window, count) {
  if (count === 0) return { top: 0, span: 0 };
  const span = Math.min(count, Math.max(1, Number.isFinite(window.span) ? window.span : count));
  const top = Math.min(count - span, Math.max(0, Number.isFinite(window.top) ? window.top : 0));
  return { top, span };
}

/** The window a plot of `rowPixels` px opens at: the first rows, each tall enough for its name. */
export function defaultRowWindow(count, rowPixels) {
  return clampRowWindow({ top: 0, span: Math.max(1, Math.floor(rowPixels / READABLE_ROW_PX)) }, count);
}

/** The first drawn position a window touches and the one past its last. */
export function windowRows(window, count) {
  const first = Math.floor(window.top);
  return { first, last: Math.min(count, Math.max(first + 1, Math.ceil(window.top + window.span - 1e-9))) };
}

/**
 * How many rows a band of the window holds where a draw holds at most `most`
 * bands (a pixel row each at most, `gene-heatmap.js`): 1 where every row has
 * one.
 */
export function rowsPerBand(window, count, most) {
  const { first, last } = windowRows(window, count);
  const rows = last - first;
  const bands = Math.max(1, Math.floor(most));
  if (rows <= bands) return 1;
  // Rounded up (to whole blocks where a band holds one or more), so the bands never outnumber `most`.
  const length = Math.ceil(rows / bands);
  return length >= LEVEL_BLOCK_ROWS ? Math.ceil(length / LEVEL_BLOCK_ROWS) * LEVEL_BLOCK_ROWS : length;
}

/**
 * The bands' edges over the drawn positions: from the band holding the
 * window's first row to the one holding its last, each `rowsPerBand` long
 * and starting at a multiple of that length. The last may reach past the
 * last row (it holds the rows there are): edges evenly spaced are what
 * Plotly draws as one image of a pixel a cell, its fast path, where uneven
 * ones are drawn cell by cell.
 *
 * @param {RowWindow} window
 * @param {number} count
 * @param {number} most - The most bands drawn
 * @returns {Int32Array}
 */
export function bandEdges(window, count, most) {
  if (count === 0) return new Int32Array(0);
  const { first, last } = windowRows(window, count);
  const length = rowsPerBand(window, count, most);
  const start = Math.floor(first / length) * length;
  const bands = Math.ceil((last - start) / length);
  const edges = new Int32Array(bands + 1);
  for (let band = 0; band <= bands; band++) edges[band] = start + band * length;
  return edges;
}

/** The column groups' edges: one column each, or runs of them where the plot has fewer pixel columns (evenly spaced, as `bandEdges`). */
export function columnEdges(columns, columnPixels) {
  const pixels = Math.max(1, Math.floor(columnPixels));
  const length = columns <= pixels ? 1 : Math.ceil(columns / pixels);
  const groups = Math.ceil(columns / length);
  const edges = new Int32Array(groups + 1);
  for (let group = 0; group <= groups; group++) edges[group] = group * length;
  return edges;
}

// -------------------------------------------------------------------------
// A row's scale

/** Each matrix's rows' ranges, by scale, filled as rows are drawn. @type {WeakMap<Object, {known: Uint8Array, least: Float64Array, inverse: Float64Array}>} */
const ranges = new WeakMap();

/**
 * How a row's values are drawn: as they are (`'none'`), or scaled to the
 * row's own range (`'row-range'`: its least finite value 0, its largest 1, a
 * row of one value 0). Answers `[least, inverse]` for the row, so a value
 * is drawn as `(value - least) * inverse`.
 *
 * @param {RowMatrix} matrix
 * @param {'none'|'row-range'} scale
 * @returns {(row: number) => [number, number]}
 */
function rowScaleOf(matrix, scale) {
  if (scale === 'none') return () => [0, 1];
  if (scale !== 'row-range') throw new RangeError(`Unknown heatmap scale: ${String(scale)}`);
  let held = ranges.get(matrix);
  if (held === undefined) {
    held = { known: new Uint8Array(matrix.nRows), least: new Float64Array(matrix.nRows), inverse: new Float64Array(matrix.nRows) };
    ranges.set(matrix, held);
  }
  const { known, least, inverse } = held;
  const { values, nCols } = matrix;
  return row => {
    if (known[row] === 0) {
      let low = Infinity;
      let high = -Infinity;
      for (let at = row * nCols, end = at + nCols; at < end; at++) {
        const value = values[at];
        if (value < low) low = value;
        if (value > high) high = value;
      }
      least[row] = Number.isFinite(low) ? low : 0;
      inverse[row] = high > low ? 1 / (high - low) : 1;
      known[row] = 1;
    }
    return [least[row], inverse[row]];
  };
}

// -------------------------------------------------------------------------
// Levels

/**
 * @typedef {Object} RowLevels
 * @property {Float32Array} sums - A block × column: the sum of its rows' finite values, as drawn
 * @property {Uint8Array} counts - A block × column: how many of its rows hold a finite value there
 */

/** The levels built, least recently used first: what the memory model counts and trims. @type {Set<{matrix: WeakRef<Object>, scale: string, levels: RowLevels, bytes: number}>} */
const builtLevels = new Set();
/** The entry of each matrix's levels, by scale. @type {WeakMap<Object, Map<string, {matrix: WeakRef<Object>, scale: string, levels: RowLevels, bytes: number}>>} */
const levelsByMatrix = new WeakMap();
/** Unregisters the memory model's holder; null while nothing is held. */
let unregisterLevels = null;

/** Let go of one entry. */
function dropLevels(entry) {
  builtLevels.delete(entry);
  levelsByMatrix.get(entry.matrix.deref())?.delete(entry.scale);
}

/** What the levels hold now, entries whose matrix is gone let go. */
function heldLevelBytes() {
  let bytes = 0;
  for (const entry of builtLevels) {
    if (entry.matrix.deref() === undefined) dropLevels(entry);
    else bytes += entry.bytes;
  }
  if (builtLevels.size === 0) {
    unregisterLevels?.();
    unregisterLevels = null;
  }
  return bytes;
}

/** Keep at most `budget` bytes of levels, the least recently used let go first. */
function trimLevels(budget) {
  let held = heldLevelBytes();
  let dropped = 0;
  for (const entry of builtLevels) {
    if (held <= budget) break;
    held -= entry.bytes;
    dropLevels(entry);
    dropped += 1;
  }
  heldLevelBytes();
  return dropped === 0 ? null : 'the levels of detail of a heatmap';
}

/**
 * The levels built for a matrix at a scale, or null (not built, or let go).
 *
 * @param {RowMatrix} matrix
 * @param {'none'|'row-range'} scale
 * @returns {RowLevels|null}
 */
export function levelsOf(matrix, scale) {
  const entry = levelsByMatrix.get(matrix)?.get(scale);
  if (entry === undefined) return null;
  // Used: the most recently used last.
  builtLevels.delete(entry);
  builtLevels.add(entry);
  return entry.levels;
}

/**
 * The steps that build a matrix's levels: each block's sums and counts over
 * its drawn rows, a run of rows a step.
 *
 * @param {RowMatrix} matrix
 * @param {'none'|'row-range'} scale
 * @returns {Generator<void, RowLevels, void>}
 */
function* levelSteps(matrix, scale) {
  const order = drawnRows(matrix);
  const count = drawnCount(matrix);
  const { values, nCols } = matrix;
  const blocks = Math.ceil(count / LEVEL_BLOCK_ROWS);
  const sums = new Float32Array(blocks * nCols);
  const counts = new Uint8Array(blocks * nCols);
  const scaleOf = rowScaleOf(matrix, scale);
  for (let position = 0; position < count; position++) {
    const row = rowAt(order, position);
    const [least, inverse] = scaleOf(row);
    const out = Math.floor(position / LEVEL_BLOCK_ROWS) * nCols;
    for (let column = 0, at = row * nCols; column < nCols; column++, at++) {
      const value = values[at];
      if (Number.isFinite(value)) {
        sums[out + column] += (value - least) * inverse;
        counts[out + column] += 1;
      }
    }
    if ((position + 1) % LEVEL_STEP_ROWS === 0) yield;
  }
  return { sums, counts };
}

/**
 * A matrix's levels at a scale: the ones built, else built now in slices of
 * the page's thread and counted by the memory model.
 *
 * @param {RowMatrix} matrix
 * @param {'none'|'row-range'} scale
 * @param {{signal?: AbortSignal|null}} [options]
 * @returns {Promise<RowLevels>}
 */
export async function ensureLevels(matrix, scale, { signal = null } = {}) {
  const held = levelsOf(matrix, scale);
  if (held !== null) return held;
  const levels = await finishStepsInSlices(levelSteps(matrix, scale), { signal });
  // Another draw built them meanwhile: one entry a matrix and scale.
  const again = levelsOf(matrix, scale);
  if (again !== null) return again;
  const entry = { matrix: new WeakRef(matrix), scale, levels, bytes: levels.sums.byteLength + levels.counts.byteLength };
  if (!levelsByMatrix.has(matrix)) levelsByMatrix.set(matrix, new Map());
  levelsByMatrix.get(matrix).set(scale, entry);
  builtLevels.add(entry);
  unregisterLevels ??= registerResidentHolder('analysisPages', { label: 'heatmap levels of detail', bytes: heldLevelBytes, trim: trimLevels });
  return levels;
}

/** Whether a draw of this window reads blocks: its bands hold a block's rows or more. */
export function needsLevels(window, count, most) {
  return rowsPerBand(window, count, most) >= LEVEL_BLOCK_ROWS;
}

// -------------------------------------------------------------------------
// The grid drawn

/**
 * The value of each band in each column group: the mean of the finite
 * values its rows hold there, as drawn (`rowScaleOf`); null where it holds
 * none. A band of whole blocks is read from `levels` when they are given.
 *
 * @param {RowMatrix} matrix
 * @param {'none'|'row-range'} scale
 * @param {Int32Array} rows - Band edges over the drawn positions (`bandEdges`)
 * @param {Int32Array} columns - Column group edges (`columnEdges`)
 * @param {RowLevels|null} levels
 * @returns {Array<Array<number|null>>} A band a row
 */
export function bandGrid(matrix, scale, rows, columns, levels) {
  const order = drawnRows(matrix);
  const count = drawnCount(matrix);
  const { values, nCols } = matrix;
  const scaleOf = rowScaleOf(matrix, scale);
  const groups = columns.length - 1;
  const sums = new Float64Array(nCols);
  const counts = new Float64Array(nCols);
  const grid = new Array(Math.max(0, rows.length - 1));
  for (let band = 0; band + 1 < rows.length; band++) {
    const start = rows[band];
    const end = Math.min(count, rows[band + 1]);
    sums.fill(0);
    counts.fill(0);
    const whole = levels !== null && end - start >= LEVEL_BLOCK_ROWS && start % LEVEL_BLOCK_ROWS === 0 && (end % LEVEL_BLOCK_ROWS === 0 || end === count);
    if (whole) {
      for (let block = start / LEVEL_BLOCK_ROWS, past = Math.ceil(end / LEVEL_BLOCK_ROWS); block < past; block++) {
        for (let column = 0, at = block * nCols; column < nCols; column++, at++) {
          sums[column] += levels.sums[at];
          counts[column] += levels.counts[at];
        }
      }
    } else {
      for (let position = start; position < end; position++) {
        const row = rowAt(order, position);
        const [least, inverse] = scaleOf(row);
        for (let column = 0, at = row * nCols; column < nCols; column++, at++) {
          const value = values[at];
          if (Number.isFinite(value)) {
            sums[column] += (value - least) * inverse;
            counts[column] += 1;
          }
        }
      }
    }
    const line = new Array(groups);
    for (let group = 0; group < groups; group++) {
      let sum = 0;
      let held = 0;
      for (let column = columns[group], past = Math.min(nCols, columns[group + 1]); column < past; column++) {
        sum += sums[column];
        held += counts[column];
      }
      line[group] = held > 0 ? sum / held : null;
    }
    grid[band] = line;
  }
  return grid;
}
