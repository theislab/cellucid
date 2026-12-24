/**
 * Reading AnnData arrays into the value types the app uses.
 *
 * A store `read()` already fetches and decodes the chunks of one selection in
 * parallel. What this module adds is the shape of large reads:
 *
 * - **Slabs.** A long array is read in row slabs of about `SLAB_BYTES`
 *   decoded bytes, aligned to the array's chunk rows (a chunk is decoded
 *   once, never once per slab it straddles), so a conversion never holds a
 *   second full copy of the array. Some of its rows are read in waves of
 *   the same size, each read holding the rows asked for, not the rows
 *   between them (`readKeptRows`).
 * - **Read-ahead.** The next slab is requested before the current one is
 *   converted, so fetching and decoding overlap with conversion.
 * - **Exact conversions.** Values become float32 (expression, continuous
 *   fields), int32 (codes, indices) or exact numbers (64-bit pointers) with
 *   range checks, written straight into one output allocated once. This
 *   thread's time converting is the read's (its activity's `spent`: what a
 *   matrix pass prices its reader's intake by).
 *
 * @module data/anndata/values
 */

import { HOST_LITTLE_ENDIAN } from '../../formats/io/byte-order.js';
import { formatCountOf } from '../../utils/format-units.js';
import { allocateTypedArray } from '../../utils/large-arrays.js';
import { AnnDataFormatError, elementBytes } from './elements.js';

/** Decoded bytes per slab. A scheduling choice, not a limit on what is read. */
export const SLAB_BYTES = 32 * 1024 * 1024;


/**
 * Rows per slab of an array whose rows hold `rowElements` elements, aligned
 * down to whole chunk rows.
 */
function slabRows(array, rowElements) {
  const bytesPerRow = Math.max(1, rowElements * elementBytes(array));
  let rows = Math.max(1, Math.floor(SLAB_BYTES / bytesPerRow));
  const chunkRows = Number(array?.chunks?.[0]);
  if (Number.isSafeInteger(chunkRows) && chunkRows > 0 && rows > chunkRows) {
    rows -= rows % chunkRows;
  }
  return rows;
}

/**
 * Rows `[rowStart, rowEnd)` of an array in slabs, each requested before the
 * previous one is handed out. With `columns`, a two-dimensional array is read
 * in that column range only.
 *
 * @param {import('../../formats/store.js').StoreNode & {read: Function, shape: number[]}} array
 * @param {number} rowStart
 * @param {number} rowEnd
 * @param {{columns?: [number, number]|null, announced?: boolean, signal?: AbortSignal|null, activity?: Object|null}} [options] -
 *   `announced`: its activity was told already how much is read (one array of several)
 * @returns {AsyncGenerator<{rowStart: number, rowEnd: number, values: any}>}
 */
export async function* readRowSlabs(array, rowStart, rowEnd, { columns = null, announced = false, ...readOptions } = {}) {
  let width = 1;
  if (columns !== null) width = columns[1] - columns[0];
  else for (const extent of array.shape.slice(1)) width *= extent;
  const step = slabRows(array, width);
  if (readOptions.activity && !announced && rowEnd - rowStart > step && typeof array.storedBytes === 'function') {
    // Slabs are planned one ahead; the whole read's stored size says up
    // front how much is left.
    const selection = columns === null ? [[rowStart, rowEnd]] : [[rowStart, rowEnd], columns];
    array.storedBytes(selection, readOptions).then(bytes => readOptions.activity.expect(bytes), () => {});
  }
  const read = (from, to) => {
    const promise = array.read(columns === null ? [[from, to]] : [[from, to], columns], readOptions);
    promise.catch(() => {});
    return promise;
  };
  let next = rowStart < rowEnd ? read(rowStart, Math.min(rowEnd, rowStart + step)) : null;
  for (let at = rowStart; at < rowEnd; at += step) {
    const stop = Math.min(rowEnd, at + step);
    const current = next;
    next = stop < rowEnd ? read(stop, Math.min(rowEnd, stop + step)) : null;
    yield { rowStart: at, rowEnd: stop, values: await current };
  }
}

/**
 * Where a slab's value rows belong (`readRowsInStoreOrder`): in runs, or
 * (`rows` set) one row each.
 *
 * @typedef {{count?: number, starts?: ArrayLike<number>, offsets?: ArrayLike<number>,
 *   rows?: ArrayLike<number>}} SlabRuns
 */

/**
 * Rows `[rowStart, rowEnd)` of an array in slabs, in whatever order the
 * store reads them fastest: a view's array presenting rows in another order
 * than stored (a subsample's priority order, `views/cell-subset.js`
 * `readInSourceOrder`) hands them out in the stored order, each slab's rows
 * wherever they belong; any other array slab by slab (`readRowSlabs`). For
 * a reader that puts every row in its place (`readConvertedRange`): one in
 * which the order matters (a sum, `forEachObsmRowSlab`) reads
 * `readRowSlabs`.
 *
 * Each slab is `{values, runs}`: its value rows `[runs.offsets[r],
 * runs.offsets[r + 1])` are rows `runs.starts[r]` on (`scatterRows`); or,
 * read row by row (a view's whole rows in their file order,
 * `cell-subset.js` `rowWaves`), `runs` is `{rows}`: value row `i` is row
 * `rows[i]` (`slabRows` counts either).
 *
 * @param {import('../../formats/store.js').StoreNode & {read: Function, shape: number[]}} array
 * @param {number} rowStart
 * @param {number} rowEnd
 * @param {{columns?: [number, number]|null, signal?: AbortSignal|null, activity?: Object|null}} [options]
 * @returns {AsyncGenerator<{values: any, runs: SlabRuns}>}
 */
export async function* readRowsInStoreOrder(array, rowStart, rowEnd, { columns = null, ...readOptions } = {}) {
  if (typeof array.readInSourceOrder !== 'function') {
    for await (const slab of readRowSlabs(array, rowStart, rowEnd, { columns, ...readOptions })) {
      yield { values: slab.values, runs: { count: 1, starts: [slab.rowStart], offsets: [0, slab.rowEnd - slab.rowStart] } };
    }
    return;
  }
  if (rowEnd <= rowStart) return;
  const selection = columns === null ? [[rowStart, rowEnd]] : [[rowStart, rowEnd], columns];
  if (readOptions.activity && typeof array.storedBytes === 'function') {
    array.storedBytes(selection, readOptions).then(bytes => readOptions.activity.expect(bytes), () => {});
  }
  yield* array.readInSourceOrder(selection, readOptions);
}

/**
 * The rows not kept that a stretch of a chunked array may hold beside its
 * kept rows, in bytes, where they outnumber its kept rows
 * (`keptRowsJoin`). Each stretch is a read of its own, which costs the
 * store's work of a selection: a share makes at most one read more for
 * every this many bytes of the array, so its reads' own work stays about
 * that of decoding the array or less (measured: developer doc 40, the
 * reader's page). A scheduling choice, not a limit on what is read.
 */
const KEPT_ROWS_BESIDE_BYTES = 4 * 1024;

/**
 * Whether `readKeptRows` reads `array`'s kept rows by runs
 * (`formats/store.js`, `readRows`): an array decoded a chunk at a time
 * whose store reads rows by runs, copying each chunk's rows out as it is
 * decoded. What such a read holds is its kept rows alone.
 *
 * @param {Object} array
 * @returns {boolean}
 */
function readsKeptByRuns(array) {
  return typeof array.readRows === 'function' && chunkRowsOf(array) !== null;
}

/** The rows of a chunk of `array` decoded whole; null where it is read byte by byte (in one piece, or `partialChunks`). */
function chunkRowsOf(array) {
  return Array.isArray(array.chunks) && array.chunks.length > 0 && array.partialChunks !== true ? Number(array.chunks[0]) : null;
}

/**
 * How `readKeptRows` joins kept rows of `array` into one stretch, read as
 * one range, where it reads stretches (not by runs, `readsKeptByRuns`):
 * `joins(first, last, kept, row)`, whether kept row `row` joins the
 * stretch of the `kept` kept rows from `first` to `last`; and `span`, the
 * most stored rows a stretch reads for each of its kept rows; and
 * `chunkRows`, the rows of a chunk decoded whole (null: read byte by byte).
 *
 * A chunked array is decoded a chunk at a time, whatever part of a chunk a
 * read asks for, and reads of one chunk asked for together share its fetch
 * and its decoding (`formats/store.js`), so a stretch is joined for what it
 * holds, not for what it fetches: a kept row joins when their chunks are
 * at most one apart (no chunk holding no kept row lies between them) and
 * the rows the stretch then holds beside its kept rows are no more than
 * its kept rows, or than `KEPT_ROWS_BESIDE_BYTES`. So a share holds its
 * own rows and at most as many again, or that many bytes a stretch, never
 * the rows between kept rows of adjacent chunks, and it makes at most one
 * read more for every `KEPT_ROWS_BESIDE_BYTES` of the array (each break
 * leaves out more than that). (A view of such an array, which has no
 * `readRows`, is read so.)
 *
 * An array stored in one piece, or an unfiltered HDF5 one
 * (`partialChunks`), is read byte by byte, so the rows between two kept
 * rows are fetched with them only where their gap costs less than a
 * request (`mergeGapBytes`).
 *
 * @param {Object} array
 * @param {() => number} mergeGapBytes
 * @returns {{joins: (first: number, last: number, kept: number, row: number) => boolean, span: number, chunkRows: number|null}}
 */
function keptRowsJoin(array, mergeGapBytes) {
  let stored = 1;
  for (const extent of array.shape.slice(1)) stored *= extent;
  const rowBytes = Math.max(1, stored * elementBytes(array));
  const chunkRows = chunkRowsOf(array);
  if (chunkRows === null) {
    const gapRows = Math.floor(mergeGapBytes() / rowBytes);
    return { joins: (_first, last, _kept, row) => row - last - 1 <= gapRows, span: gapRows + 1, chunkRows };
  }
  const besideRows = Math.floor(KEPT_ROWS_BESIDE_BYTES / rowBytes);
  return {
    joins: (first, last, kept, row) => Math.floor(row / chunkRows) - Math.floor(last / chunkRows) <= 1 && row - first - kept <= Math.max(kept + 1, besideRows),
    span: 1 + Math.max(1, besideRows),
    chunkRows,
  };
}

/**
 * The most stored rows `readKeptRows` reads of `array` for each kept row:
 * the kept row alone where it reads by runs (`readsKeptByRuns`), else a
 * kept row and the rows beside it a stretch may hold (`keptRowsJoin`). A
 * share of `k` rows reads at most `k` times this, never more than the
 * array (`fill-held.js` `keptRowsRead`).
 *
 * @param {Object} array
 * @param {() => number} mergeGapBytes
 * @returns {number}
 */
export function keptRowSpan(array, mergeGapBytes) {
  return readsKeptByRuns(array) ? 1 : keptRowsJoin(array, mergeGapBytes).span;
}

/**
 * The waves of the reads of kept `rows` (ascending, distinct), in order
 * (`readKeptRows`): each wave at most `step` stored rows (one read at
 * least), each read positions `[from, to)` of `rows` and stored rows
 * `[start, end)`. Stretches are joined by `joins` from the rows alone; a
 * wave's end cuts a stretch only between two of its kept rows, so a read
 * is a stretch or a part of one, and the rows between two parts are read by
 * neither.
 *
 * @param {ArrayLike<number>} rows
 * @param {(first: number, last: number, kept: number, row: number) => boolean} joins
 * @param {number} step
 * @returns {Generator<Array<{from: number, to: number, start: number, end: number}>>}
 */
function* keptWaves(rows, joins, step) {
  /** Where the stretch under way ends: the position after its last kept row. */
  let stretchEnd = 0;
  for (let at = 0; at < rows.length;) {
    const wave = [];
    let read = 0;
    while (at < rows.length && (wave.length === 0 || read < step)) {
      if (at === stretchEnd) {
        stretchEnd = at + 1;
        while (stretchEnd < rows.length && joins(rows[at], rows[stretchEnd - 1], stretchEnd - at, rows[stretchEnd])) stretchEnd++;
      }
      // As much of the stretch as the wave has room for, one kept row at least.
      let to = at + 1;
      while (to < stretchEnd && rows[to] - rows[at] < step - read) to++;
      const start = rows[at];
      const end = rows[to - 1] + 1;
      wave.push({ from: at, to, start, end });
      read += end - start;
      at = to;
    }
    yield wave;
  }
}

/**
 * The stored rows `readKeptRows` reads of `array` for the kept `rows`
 * (ascending, distinct): the kept rows alone where it reads by runs
 * (`readsKeptByRuns`), else the rows of every read, as it forms them. With
 * `columns` null and no slab (`whole`), its stretches whole, so the most
 * any read of those rows reads, at any columns: a wave's end only leaves
 * out the rows between two parts of a stretch.
 *
 * @param {Object} array
 * @param {ArrayLike<number>} rows
 * @param {{columns?: [number, number]|null, mergeGapBytes: () => number, whole?: boolean}} options
 * @returns {number}
 */
export function keptRowsReadOf(array, rows, { columns = null, mergeGapBytes, whole = false }) {
  if (readsKeptByRuns(array)) return rows.length;
  let stored = 1;
  for (const extent of array.shape.slice(1)) stored *= extent;
  const step = whole ? Infinity : slabRows(array, columns === null ? stored : columns[1] - columns[0]);
  let read = 0;
  for (const wave of keptWaves(rows, keptRowsJoin(array, mergeGapBytes).joins, step)) {
    for (const { start, end } of wave) read += end - start;
  }
  return read;
}

/**
 * The waves `readKeptRows` reads kept `rows` (ascending, distinct) of an
 * array it reads by runs (`readsKeptByRuns`) in, in order: each the kept
 * rows of whole chunk bands (a band: the chunks along the first dimension
 * at one place, those of the columns read), as many bands as decode to at
 * most a slab (`SLAB_BYTES`, one band at least), so no band is read in two
 * waves (each chunk is fetched once) and a wave fetches and decodes about a
 * slab. Each wave is `{from, to, reaches}`: positions `[from, to)` of
 * `rows`, and the runs of neighboring bands it reads, `[first, last]` each
 * (what it fetches, `storedBytes`).
 *
 * @param {Object} array
 * @param {ArrayLike<number>} rows
 * @param {[number, number]|null} columns
 * @returns {Generator<{from: number, to: number, reaches: Array<[number, number]>}>}
 */
function* bandWaves(array, rows, columns) {
  const chunkRows = chunkRowsOf(array);
  // The elements of a band: a chunk's rows of each chunk the columns read lie in.
  let bandElements = chunkRows;
  for (let axis = 1; axis < array.shape.length; axis++) {
    const chunk = Number(array.chunks[axis]);
    const [start, stop] = axis === 1 && columns !== null ? columns : [0, array.shape[axis]];
    bandElements *= stop > start ? (Math.floor((stop - 1) / chunk) - Math.floor(start / chunk) + 1) * chunk : 0;
  }
  const bandsPerWave = Math.max(1, Math.floor(SLAB_BYTES / Math.max(1, bandElements * elementBytes(array))));
  for (let from = 0; from < rows.length;) {
    const first = Math.floor(rows[from] / chunkRows);
    const reaches = [[first, first]];
    let bands = 1;
    let to = from + 1;
    for (; to < rows.length; to++) {
      const band = Math.floor(rows[to] / chunkRows);
      const reach = reaches[reaches.length - 1];
      if (band === reach[1]) continue;
      if (bands === bandsPerWave) break;
      bands++;
      if (band === reach[1] + 1) reach[1] = band;
      else reaches.push([band, band]);
    }
    yield { from, to, reaches };
    from = to;
  }
}

/**
 * The kept `rows` of `array` (`readKeptRows`) read by runs
 * (`readsKeptByRuns`): a wave of whole chunk bands at a time
 * (`bandWaves`), each one `readRows` of the wave's rows in runs of
 * consecutive rows, the next wave asked for before this one is handed out.
 * The store copies each chunk's rows out as it decodes it, so a wave holds
 * its kept rows and the chunks being decoded, and each chunk is fetched
 * once.
 *
 * @param {Object} array
 * @param {ArrayLike<number>} rows
 * @param {number} width
 * @param {[number, number]|null} columns
 * @param {{signal?: AbortSignal|null, activity?: Object|null}} readOptions
 * @returns {AsyncGenerator<{values: any, runs: SlabRuns}>}
 */
async function* readKeptRowsByRuns(array, rows, width, columns, readOptions) {
  const waves = bandWaves(array, rows, columns);
  const chunkRows = chunkRowsOf(array);
  const expects = Boolean(readOptions.activity) && typeof array.storedBytes === 'function';
  /** The next wave, asked for; null after the last. */
  const ask = () => {
    const { done, value } = waves.next();
    if (done) return null;
    const { from, to, reaches } = value;
    if (expects) {
      // What the wave fetches says how much is left: its bands' chunks.
      for (const [first, last] of reaches) {
        const bands = [first * chunkRows, Math.min(array.shape[0], (last + 1) * chunkRows)];
        array.storedBytes(columns === null ? [bands] : [bands, columns], readOptions).then(bytes => readOptions.activity.expect(bytes), () => {});
      }
    }
    // The wave's rows as runs of consecutive rows.
    const starts = allocateTypedArray(Float64Array, to - from, `${array.path} kept row runs`);
    const ends = allocateTypedArray(Float64Array, to - from, `${array.path} kept row runs`);
    let count = 0;
    for (let k = from; k < to; k++) {
      if (count > 0 && ends[count - 1] === rows[k]) ends[count - 1]++;
      else {
        starts[count] = rows[k];
        ends[count] = rows[k] + 1;
        count++;
      }
    }
    const promise = array.readRows({ count, starts, ends }, { ...readOptions, columns });
    promise.catch(() => {});
    return { from, to, promise };
  };
  let wave = ask();
  while (wave !== null) {
    const { from, to, promise } = wave;
    wave = ask();
    const values = await promise;
    if (values === null || values === undefined || values.length !== (to - from) * width) {
      throw Object.assign(new Error(`${array.path}: ${formatCountOf(to - from, 'kept row')} did not read as many rows`), { code: 'kept-rows-differ' });
    }
    yield { values, runs: { count: 1, starts: [from], offsets: [0, to - from] } };
  }
}

/**
 * The stored rows `rows` of an array (ascending, distinct), in the store's
 * order, in waves as `readRowSlabs` reads every row: each wave about a slab
 * (`slabRows`), the next wave asked for before this one is handed out, each
 * handed out as `{values, runs}`: value rows `[0, k)` are positions
 * `[from, from + k)` of `rows`.
 *
 * An array decoded a chunk at a time whose store reads rows by runs
 * (`readsKeptByRuns`) is read so: a wave is the kept rows of whole chunk
 * bands, read by one `readRows`, which copies each chunk's rows out as it
 * decodes it (`readKeptRowsByRuns`). So the chunks fetched are those of the
 * kept rows, each fetched and decoded once, and what is held is the kept
 * rows and the chunks being decoded, never the rows between kept rows.
 *
 * Any other array (one read byte by byte, or a view, with no `readRows`)
 * is read in stretches of stored rows, each read as one range. Of an array
 * decoded a chunk at a time a stretch holds beside its kept rows no more
 * rows than it keeps, or `KEPT_ROWS_BESIDE_BYTES` of them, and joins no
 * two kept rows a chunk holding none lies between (`keptRowsJoin`), so the
 * chunks fetched are those of the kept rows, each fetched and decoded once
 * for the reads of it asked for together (`formats/store.js`). Of an array
 * read byte by byte, the rows between kept rows whose gap costs less than a
 * request are read with them (`mergeGapBytes`). A read's kept rows are
 * moved to the front of what it read, in place (a read's value is the
 * caller's, `store.js`). So it holds the reads of the wave handed out and
 * of the next, never more than a read of every row holds, and nothing a
 * row of its own: no runs of the rows, no copy of them.
 *
 * @param {import('../../formats/store.js').StoreNode & {read: Function, shape: number[], chunks?: number[], partialChunks?: boolean, readRows?: Function}} array
 * @param {ArrayLike<number>} rows - Ascending distinct stored rows
 * @param {{columns?: [number, number]|null, mergeGapBytes: () => number, signal?: AbortSignal|null, activity?: Object|null}} options
 * @returns {AsyncGenerator<{values: any, runs: SlabRuns}>}
 */
export async function* readKeptRows(array, rows, { columns = null, mergeGapBytes, ...readOptions }) {
  if (rows.length === 0) return;
  let stored = 1;
  for (const extent of array.shape.slice(1)) stored *= extent;
  const width = columns === null ? stored : columns[1] - columns[0];
  if (readsKeptByRuns(array)) {
    yield* readKeptRowsByRuns(array, rows, width, columns, readOptions);
    return;
  }
  const { joins, chunkRows } = keptRowsJoin(array, mergeGapBytes);
  const waves = keptWaves(rows, joins, slabRows(array, width));
  const expects = Boolean(readOptions.activity) && typeof array.storedBytes === 'function';
  /** The rows up to which the reads asked for have said what they fetch: a chunk two reads share is fetched once. */
  let expected = 0;
  /** The next wave, each of its reads asked for; null after the last. */
  const ask = () => {
    const { done, value } = waves.next();
    if (done) return null;
    return value.map(stretch => {
      const selection = columns === null ? [[stretch.start, stretch.end]] : [[stretch.start, stretch.end], columns];
      // Each read's stored size, as it is asked for, says how much is left: of the chunks no read before it fetches.
      const from = Math.max(stretch.start, expected);
      if (expects && from < stretch.end) {
        const fetched = columns === null ? [[from, stretch.end]] : [[from, stretch.end], columns];
        array.storedBytes(fetched, readOptions).then(bytes => readOptions.activity.expect(bytes), () => {});
      }
      expected = chunkRows === null ? stretch.end : Math.ceil(stretch.end / chunkRows) * chunkRows;
      const promise = array.read(selection, readOptions);
      promise.catch(() => {});
      return { ...stretch, promise };
    });
  };
  let wave = ask();
  while (wave !== null) {
    const current = wave;
    wave = ask();
    for (const { from, to, start, end, promise } of current) {
      const values = await promise;
      if (values === null || values === undefined || values.length !== (end - start) * width) {
        throw Object.assign(new Error(`${array.path}: rows ${start} to ${end} did not read as ${formatCountOf(end - start, 'row')}`), { code: 'read-rows-differ' });
      }
      const kept = to - from;
      // Each kept row to its place among the kept, in order: a row never moves past one not yet moved.
      if (kept < end - start) {
        for (let k = from; k < to; k++) {
          const source = (rows[k] - start) * width;
          const target = (k - from) * width;
          if (source !== target) for (let j = 0; j < width; j++) values[target + j] = values[source + j];
        }
      }
      const used = kept === end - start ? values : ArrayBuffer.isView(values) ? values.subarray(0, kept * width) : values.slice(0, kept * width);
      yield { values: used, runs: { count: 1, starts: [from], offsets: [0, kept] } };
    }
  }
}

/** How many value rows a slab's `runs` (`readRowsInStoreOrder`) hold. */
export function slabRowCount(runs) {
  return runs.rows !== undefined ? runs.rows.length : runs.offsets[runs.count];
}

/**
 * Rows of `source` (`width` elements a row) put where a slab's `runs` say
 * (`readRowsInStoreOrder`: runs, or a row a value row), into `output`
 * holding rows from `origin` on.
 */
export function scatterRows(source, width, runs, output, origin) {
  if (runs.rows !== undefined) {
    const rows = runs.rows;
    if (width === 1) {
      for (let i = 0; i < rows.length; i++) output[rows[i] - origin] = source[i];
      return;
    }
    for (let i = 0; i < rows.length; i++) {
      const at = (rows[i] - origin) * width;
      for (let j = 0; j < width; j++) output[at + j] = source[i * width + j];
    }
    return;
  }
  for (let r = 0; r < runs.count; r++) {
    const from = runs.offsets[r] * width;
    const to = runs.offsets[r + 1] * width;
    const at = (runs.starts[r] - origin) * width;
    if (to - from > 32 && ArrayBuffer.isView(source) && ArrayBuffer.isView(output)) output.set(source.subarray(from, to), at);
    else for (let i = from; i < to; i++) output[at + i - from] = source[i];
  }
}

function lengthMismatch(label) {
  return Object.assign(new Error(`${label} payload length does not match its metadata`), { code: 'payload-length' });
}

/**
 * 64-bit integer arrays are converted through their 32-bit words, not a
 * BigInt per element, which is an order of magnitude slower (measured:
 * 23_decisions_partial_reading.md). The word order is the host's (the
 * typed array holds host-order values).
 */
const LOW_WORD = HOST_LITTLE_ENDIAN ? 0 : 1;
const HIGH_WORD = HOST_LITTLE_ENDIAN ? 1 : 0;

function is64BitIntegers(values) {
  return values instanceof BigInt64Array || values instanceof BigUint64Array;
}

/** The 32-bit words of a 64-bit integer array, two per value. */
function wordsOf(values) {
  return new Uint32Array(values.buffer, values.byteOffset, values.length * 2);
}

/**
 * Value `i` of a 64-bit integer array from its words: exact while it is a
 * safe integer, else the nearest double (as `Number()` of the BigInt).
 */
function valueOfWords(words, i, signed) {
  const high = words[2 * i + HIGH_WORD];
  return (signed ? high | 0 : high) * 4294967296 + words[2 * i + LOW_WORD];
}

/**
 * Write `values` into `output` at `offset` as float32: exact for every
 * integer type up to 16 bits, rounded to the nearest float32 for wider
 * integers (64-bit ones included) and float64, as numpy's
 * `astype(float32)` does: a finite value beyond the float32 range becomes
 * an infinity, so one outlier never makes a whole column unreadable.
 */
export function writeFloat32(values, output, offset) {
  if (is64BitIntegers(values)) {
    const words = wordsOf(values);
    const signed = values instanceof BigInt64Array;
    for (let i = 0; i < values.length; i++) output[offset + i] = valueOfWords(words, i, signed);
    return;
  }
  if (ArrayBuffer.isView(values)) {
    output.set(values, offset);
    return;
  }
  // 64-bit integers (BigInts) and plain arrays: the nearest double, then the
  // nearest float32 as it is stored.
  for (let i = 0; i < values.length; i++) output[offset + i] = Number(values[i]);
}

/** Write `values` into `output` at `offset` as int32, refusing anything outside it. */
export function writeInt32(values, output, offset, label) {
  if (values instanceof Int32Array || values instanceof Int8Array || values instanceof Uint8Array ||
      values instanceof Int16Array || values instanceof Uint16Array) {
    output.set(values, offset);
    return;
  }
  const length = values.length;
  if (is64BitIntegers(values)) {
    const words = wordsOf(values);
    const signed = values instanceof BigInt64Array;
    for (let i = 0; i < length; i++) {
      const value = valueOfWords(words, i, signed);
      if (!(value >= -2147483648 && value <= 2147483647)) {
        throw new AnnDataFormatError('anndata-int32-range', `${label} ${values[i]} is outside the Int32 range`);
      }
      output[offset + i] = value;
    }
    return;
  }
  for (let i = 0; i < length; i++) {
    const raw = values[i];
    if (typeof raw === 'bigint') {
      if (raw < -2147483648n || raw > 2147483647n) {
        throw new AnnDataFormatError('anndata-int32-range', `${label} ${raw} is outside the Int32 range`);
      }
      output[offset + i] = Number(raw);
      continue;
    }
    const value = Number(raw);
    if (!Number.isSafeInteger(value) || value < -2147483648 || value > 2147483647) {
      throw new AnnDataFormatError('anndata-int32-range', `${label} ${String(raw)} is outside the Int32 range`);
    }
    output[offset + i] = value;
  }
}

/**
 * A writer (`readConvertedRange`) of positions along an axis of `bound`
 * entries as int32: each must be an integer in `[0, bound)`, else the read is
 * refused, never narrowed. 64-bit integers go through their words.
 *
 * @param {number} bound
 * @returns {(values: ArrayLike<number|bigint>, output: Int32Array, offset: number, label: string) => void}
 */
export function axisPositionWriter(bound) {
  const outside = (label, raw) => Object.assign(new Error(`${label} ${String(raw)} is outside axis bounds [0, ${bound})`), { code: 'sparse-index-outside' });
  return (values, output, offset, label) => {
    const length = values.length;
    if (is64BitIntegers(values)) {
      const words = wordsOf(values);
      const signed = values instanceof BigInt64Array;
      for (let i = 0; i < length; i++) {
        const value = valueOfWords(words, i, signed);
        if (!(value >= 0 && value < bound)) throw outside(label, values[i]);
        output[offset + i] = value;
      }
      return;
    }
    // Integers already (a graph's or matrix's int32 indices): a bound check each.
    if (values instanceof Int32Array || values instanceof Uint32Array || values instanceof Int16Array ||
        values instanceof Uint16Array || values instanceof Int8Array || values instanceof Uint8Array) {
      for (let i = 0; i < length; i++) {
        const value = values[i];
        if (!(value >= 0 && value < bound)) throw outside(label, value);
        output[offset + i] = value;
      }
      return;
    }
    for (let i = 0; i < length; i++) {
      const value = Number(values[i]);
      if (!(value >= 0 && value < bound) || !Number.isInteger(value)) throw outside(label, values[i]);
      output[offset + i] = value;
    }
  };
}

/** Write `values` as exact numbers (64-bit integers checked against the safe range). */
function writeExactNumbers(values, output, offset, label) {
  const length = values.length;
  if (is64BitIntegers(values)) {
    const words = wordsOf(values);
    const signed = values instanceof BigInt64Array;
    for (let i = 0; i < length; i++) {
      const value = valueOfWords(words, i, signed);
      if (!Number.isSafeInteger(value)) {
        throw new AnnDataFormatError('anndata-safe-integer-range', `${label} ${values[i]} is outside the safe integer range`);
      }
      output[offset + i] = value;
    }
    return;
  }
  for (let i = 0; i < length; i++) {
    const raw = values[i];
    if (raw > 9007199254740991n || raw < -9007199254740991n) {
      throw new AnnDataFormatError('anndata-safe-integer-range', `${label} ${raw} is outside the safe integer range`);
    }
    output[offset + i] = Number(raw);
  }
}

/**
 * Rows `[start, end)` of a one-dimensional array, written slab by slab with
 * `write(values, output, offset, label)` into one output allocated once,
 * in the order the store reads them fastest (`readRowsInStoreOrder`).
 *
 * @template T
 * @param {Object} array
 * @param {number} start
 * @param {number} end
 * @param {import('../../utils/large-arrays.js').TypedArrayConstructor<T>} OutputType
 * @param {string} label
 * @param {(values: any, output: T, offset: number, label: string) => void} write
 * @param {{signal?: AbortSignal|null, activity?: Object|null}} [options] - Passed to every read
 * @returns {Promise<T>}
 */
export async function readConvertedRange(array, start, end, OutputType, label, write, options = {}) {
  const output = allocateTypedArray(OutputType, end - start, label);
  for await (const { values, runs } of readRowsInStoreOrder(array, start, end, options)) {
    const rows = slabRowCount(runs);
    if (!values || values.length !== rows) throw lengthMismatch(label);
    const convertedAt = performance.now();
    if (runs.rows === undefined && runs.count === 1) {
      write(values, output, runs.starts[0] - start, label);
    } else {
      // Rows in the store's order: converted together, then put in place.
      const converted = allocateTypedArray(OutputType, rows, label);
      write(values, converted, 0, label);
      scatterRows(converted, 1, runs, output, start);
    }
    options.activity?.spent?.(performance.now() - convertedAt);
  }
  return output;
}

/**
 * Rows `[start, end)` of a one-dimensional numeric array as float32. A
 * float32 array read in one slab is returned as read, without a copy.
 */
export async function readFloat32(array, start, end, label, options = {}) {
  if (array.dtype.kind === 'float' && array.dtype.bytes === 4 &&
      end - start <= slabRows(array, 1)) {
    const values = await array.read([[start, end]], options);
    if (values.length !== end - start) throw lengthMismatch(label);
    return values;
  }
  return readConvertedRange(array, start, end, Float32Array, label, writeFloat32, options);
}

/**
 * Write `values` into a float64 `output` at `offset`: exact for every
 * integer up to 2^53 (64-bit integers through their words), the nearest
 * double beyond.
 */
function writeFloat64(values, output, offset) {
  if (ArrayBuffer.isView(values) && !is64BitIntegers(values)) {
    output.set(values, offset);
    return;
  }
  const numbers = asNumbers(values, 'Values');
  for (let i = 0; i < numbers.length; i++) output[offset + i] = Number(numbers[i]);
}

/**
 * Whether the values of an integer dtype need float64 to be held exactly:
 * float32 holds every integer up to 2^24 exactly, so 8- and 16-bit integers
 * fit it, and wider ones may not (cell or donor ids, deep cells' counts);
 * so does a view presenting such integers as float64 (a MuData modality's
 * column placed on the cells, `wideIntegers`).
 */
function exactIntegersNeedFloat64(array) {
  const kind = array?.dtype?.kind;
  return ((kind === 'int' || kind === 'uint') && array.dtype.bytes > 2) || array?.wideIntegers === true;
}

/**
 * Rows `[start, end)` of a one-dimensional numeric array as the values a
 * continuous field holds: an integer dtype wider than 16 bits as float64,
 * so every integer up to 2^53 stays exact (`exactIntegersNeedFloat64`);
 * every other numeric dtype as float32 (`readFloat32`).
 */
export async function readContinuous(array, start, end, label, options = {}) {
  if (!exactIntegersNeedFloat64(array)) return readFloat32(array, start, end, label, options);
  return readConvertedRange(array, start, end, Float64Array, label, writeFloat64, options);
}

/** Rows `[start, end)` of a one-dimensional integer array as int32. */
export async function readInt32(array, start, end, label, options = {}) {
  return readConvertedRange(array, start, end, Int32Array, label, writeInt32, options);
}

/**
 * Rows `[start, end)` of a one-dimensional integer array as plain numbers:
 * 64-bit integers become an exact Float64Array, every narrower type is kept
 * as read.
 */
export async function readIntegers(array, start, end, label, options = {}) {
  if (array.dtype.bytes !== 8 || array.dtype.kind === 'float') {
    const values = await array.read([[start, end]], options);
    if (values.length !== end - start) throw lengthMismatch(label);
    return values;
  }
  return readConvertedRange(array, start, end, Float64Array, label, writeExactNumbers, options);
}

/**
 * Rows `[start, end)` of a one-dimensional numeric array as numbers, without
 * a conversion pass: the stored typed array as read, or for 64-bit integers
 * (BigInts) their nearest doubles. For values that are written straight
 * into a float32 destination (a gene index, a gene column), which rounds
 * each one as it is stored.
 */
export async function readNumbers(array, start, end, label, options = {}) {
  const values = await array.read([[start, end]], options);
  if (!values || values.length !== end - start) throw lengthMismatch(label);
  const convertedAt = performance.now();
  const numbers = asNumbers(values, label);
  options.activity?.spent?.(performance.now() - convertedAt);
  return numbers;
}

/**
 * Values read from a store as numbers: 64-bit integers (BigInts) as their
 * nearest doubles through their words (never a BigInt per element), every
 * other typed array as read.
 *
 * @param {ArrayLike<number|bigint>} values
 * @param {string} label
 * @returns {ArrayLike<number>}
 */
export function asNumbers(values, label) {
  if (!is64BitIntegers(values)) return values;
  const numbers = allocateTypedArray(Float64Array, values.length, label);
  const words = wordsOf(values);
  const signed = values instanceof BigInt64Array;
  for (let i = 0; i < values.length; i++) numbers[i] = valueOfWords(words, i, signed);
  return numbers;
}

/**
 * Whether 64-bit integers (BigInts) hold a value no double holds exactly:
 * one past the safe integers (beyond ±(2^53 − 1)). Such integers are
 * identifiers (a database id, a barcode hashed to an integer), never
 * measurements, so a column of them is read as their exact decimal text
 * (`readExactIntegers`), as a categorical's labels are (`dataframe.js`
 * `categoryLabels`). Positions `mask` marks (a nullable column's missing
 * values) are not data and are passed over. Read through the values' 32-bit
 * words, never a BigInt per value.
 *
 * @param {ArrayLike<number|bigint>} values
 * @param {ArrayLike<number>|null} [mask]
 * @returns {boolean}
 */
export function holdsUnsafeIntegers(values, mask = null) {
  if (!is64BitIntegers(values)) return false;
  const words = wordsOf(values);
  const signed = values instanceof BigInt64Array;
  for (let i = 0; i < values.length; i++) {
    if (mask !== null && mask[i]) continue;
    if (!Number.isSafeInteger(valueOfWords(words, i, signed))) return true;
  }
  return false;
}

/** Why a column of integers is read as text: one line, said with the column (`readExactIntegers`). */
export const UNSAFE_INTEGERS_AS_TEXT = 'Read as text: it holds whole numbers past 2^53, which are identifiers, not measurements, and no number holds them exactly.';

/**
 * Rows `[start, end)` of a one-dimensional integer array of 64 bits, exactly:
 * `{values}`, a Float64Array (NaN where `mask` marks a missing value), when
 * every value is a safe integer; otherwise `{text}`, every value as its
 * decimal text (null where missing), the column then being identifiers
 * (`holdsUnsafeIntegers`). One read of the stored values; `mask` (1 =
 * missing) is a nullable column's, already read for these rows.
 *
 * `as` is how a column already shown reads more rows: `'text'` (it was
 * found to be identifiers: these rows too, whatever they hold) or
 * `'numbers'` (it was found to be numbers: these rows as their nearest
 * doubles); `'decide'` decides from these rows.
 *
 * @param {'decide'|'text'|'numbers'} [as]
 * @returns {Promise<{values: Float64Array, text?: undefined}|{text: Array<string|null>, values?: undefined}>}
 */
export async function readExactIntegers(array, start, end, label, options = {}, mask = null, as = 'decide') {
  const raw = await readStored(array, start, end, label, options);
  if (as === 'text' || (as === 'decide' && holdsUnsafeIntegers(raw, mask))) {
    const text = new Array(raw.length);
    for (let i = 0; i < raw.length; i++) text[i] = mask !== null && mask[i] ? null : raw[i].toString();
    return { text };
  }
  const values = allocateTypedArray(Float64Array, raw.length, label);
  writeFloat64(raw, values, 0);
  if (mask !== null) for (let i = 0; i < values.length; i++) if (mask[i]) values[i] = Number.NaN;
  return { values };
}

/** Whether `array` stores integers of 64 bits (read exactly by `readExactIntegers`). */
export function stores64BitIntegers(array) {
  const kind = array?.dtype?.kind;
  return (kind === 'int' || kind === 'uint') && array.dtype.bytes === 8;
}

/** Rows `[start, end)` exactly as stored (typed array, strings, 0/1 booleans). */
export async function readStored(array, start, end, label, options = {}) {
  const values = await array.read([[start, end]], options);
  if (!values || values.length !== end - start) throw lengthMismatch(label);
  return values;
}
