/**
 * A computed graph (`obsp`) placed on other rows than its own: a result's,
 * on the scope's rows, presented on the file's (`mounted.js`). Its edges
 * join the cells its rows are mapped to; a cell no row is mapped to has
 * none.
 *
 * `graphPlacement` names the stored graph and the two maps (`cellOfRow`,
 * the cell of each of its rows; `rowOfCell`, the row of each cell, null
 * when they are the same), which `graph-lines.js` reads its lines, some
 * rows or an induced subgraph through, in the stored graph's own rows.
 *
 * Its own arrays (`indptr`, `indices`, `data`), for a caller that reads
 * the matrix itself (the whole graph, a copy), are never built whole:
 * `indptr` is made from the stored pointers alone (a cell's line is as
 * long as its row's), and a range of `indices` or `data` is made by
 * gathering the stored lines it covers, renaming their columns and putting
 * each line in ascending order. So a read holds the lines of the range
 * asked for, whatever the graph's size. A read of `data` reads its lines'
 * `indices` too (the order is theirs); the lines read last are kept, so a
 * caller that reads the two side by side orders each line once.
 *
 * This is for a graph whose arrays are read by ranges at the cost of the
 * ranges alone (a result's: uncompressed, in a local file): the lines of a
 * range lie anywhere in it when the file's rows are in another order than
 * the scope's. A modality's graph of a MuData file is stored compressed
 * and read once in its own order instead (`modalities.js` `placedGraph`).
 * Measured: developer doc 40, the reader's mounted view.
 *
 * @module data/anndata/views/placed-graph
 */

import { normalizeSelection, numericDtype } from '../../../formats/store.js';
import { sharedOnce } from '../../../utils/abort.js';
import { formatCountOf } from '../../../utils/format-units.js';
import { allocateTypedArray } from '../../../utils/large-arrays.js';
import { AnnDataFormatError, encodingType } from '../elements.js';
import { readIntegers } from '../values.js';
import { gatheredArray } from './cell-subset.js';
import { computedArray, encodingAttrs, joinPath, viewGroup } from './view-nodes.js';

/** Entries of a line up to which it is put in order by insertion (a neighbor list is tens of entries); a longer one is sorted. */
const INSERTED_LINE = 96;

/** One line's entries `[start, end)` of `columns` in ascending order: `order[i]` the entry that comes `i`-th (stable). */
function lineOrder(columns, order, start, end) {
  let ascends = true;
  for (let i = start + 1; ascends && i < end; i++) ascends = columns[i] >= columns[i - 1];
  for (let i = start; i < end; i++) order[i] = i;
  if (ascends) return;
  if (end - start > INSERTED_LINE) {
    order.subarray(start, end).sort((left, right) => columns[left] - columns[right] || left - right);
    return;
  }
  for (let i = start + 1; i < end; i++) {
    const entry = order[i];
    const column = columns[entry];
    let at = i;
    while (at > start && columns[order[at - 1]] > column) {
      order[at] = order[at - 1];
      at--;
    }
    order[at] = entry;
  }
}

/**
 * A sparse graph on the cells its rows are mapped to.
 *
 * @param {Object} group - The stored `csr_matrix` or `csc_matrix` group (symmetric: read alike by row or column);
 *   its arrays are known once it is loaded
 * @param {{nCells: number, maps: (options?: Object) => Promise<{cellOfRow: Int32Array, rowOfCell: Int32Array|null}>,
 *   gather: {mergeGapBytes: () => number, chunks?: Object|null}, label: string}} placing -
 *   `nCells`: the cells it is placed on; `maps`: the cell of each stored row (-1: none) and the stored
 *   row of each cell (-1: none; null when cell `i` is row `i`), made once; `gather`: how the stored
 *   lines of a range are read (`cell-subset.js` `gatheredArray`); `label`: the graph, for messages
 * @param {string} path - Where it is presented
 * @returns {Object}
 */
export function placedSparseGraph(group, { nCells, maps, gather, label }, path) {
  const csr = encodingType(group) === 'csr_matrix';
  const rowsOf = () => group.get('indptr').shape[0] - 1;
  const placement = sharedOnce(async options => ({ group, ...await maps(options), nRows: rowsOf() }));
  // The stored pointers (one a stored row) and the placed ones (one a cell), read and made once.
  const pointers = sharedOnce(async options => {
    const nRows = rowsOf();
    const [{ cellOfRow, rowOfCell }, stored] = await Promise.all([maps(options), readIntegers(group.get('indptr'), 0, nRows + 1, `${label} indptr`, options)]);
    const placed = allocateTypedArray(Int32Array, nCells + 1, `${label} indptr`);
    for (let row = 0; row < nRows; row++) {
      if (cellOfRow[row] < 0 && stored[row + 1] > stored[row]) throw new AnnDataFormatError('anndata-row-unmapped', `${group.path} joins a row that no cell of the dataset is mapped to`);
    }
    for (let cell = 0; cell < nCells; cell++) {
      const row = rowOfCell === null ? (cell < nRows ? cell : -1) : rowOfCell[cell];
      const total = placed[cell] + (row < 0 ? 0 : Number(stored[row + 1]) - Number(stored[row]));
      // The pointers are int32: more entries than one array holds are refused, never wrapped into wrong pointers.
      if (total > 0x7fffffff) throw new RangeError(`${group.path} places more than ${formatCountOf(0x7fffffff, 'entry', 'entries')} on the dataset's cells, more than one array holds.`);
      placed[cell + 1] = total;
    }
    return { stored, placed, cellOfRow, rowOfCell, nRows };
  });
  /** The cells whose lines hold placed entries `[from, to)`: `[first, last)`. */
  const linesOf = (placed, from, to) => {
    const cellAt = entry => {
      let low = 0;
      let high = nCells;
      while (low < high) {
        const middle = (low + high + 1) >>> 1;
        if (placed[middle] <= entry) low = middle;
        else high = middle - 1;
      }
      return low;
    };
    const first = cellAt(from);
    return [first, to <= placed[first] ? first : cellAt(to - 1) + 1];
  };
  /** The stored entries of the lines of cells `[first, last)` as runs, one after another in cell order. */
  const runsOf = ({ stored, rowOfCell, nRows }, first, last) => {
    const starts = [];
    const ends = [];
    for (let cell = first; cell < last; cell++) {
      const row = rowOfCell === null ? (cell < nRows ? cell : -1) : rowOfCell[cell];
      if (row < 0 || stored[row + 1] === stored[row]) continue;
      if (ends.length > 0 && ends[ends.length - 1] === Number(stored[row])) ends[ends.length - 1] = Number(stored[row + 1]);
      else {
        starts.push(Number(stored[row]));
        ends.push(Number(stored[row + 1]));
      }
    }
    const offsets = allocateTypedArray(Float64Array, starts.length + 1, `${label} runs`);
    for (let r = 0; r < starts.length; r++) offsets[r + 1] = offsets[r] + ends[r] - starts[r];
    return { count: starts.length, starts: Float64Array.from(starts), ends: Float64Array.from(ends), offsets };
  };
  /** The lines read last: their cells, their columns renamed and ordered, and the order (one caller reads `indices` then `data`). */
  let last = null;
  const ordered = async (first, lastCell, options) => {
    if (last !== null && last.first === first && last.lastCell === lastCell) return last;
    const held = await pointers(options);
    const { placed, cellOfRow, nRows } = held;
    const runs = runsOf(held, first, lastCell);
    const read = await gatheredArray(group.get('indices'), runs, gather).read(undefined, options);
    const count = placed[lastCell] - placed[first];
    const columns = allocateTypedArray(Int32Array, count, `${label} indices`);
    for (let i = 0; i < count; i++) {
      const column = Number(read[i]);
      const cell = column >= 0 && column < nRows ? cellOfRow[column] : -1;
      if (cell < 0) throw new AnnDataFormatError('anndata-row-unmapped', `${group.path} joins a row that no cell of the dataset is mapped to`);
      columns[i] = cell;
    }
    const order = allocateTypedArray(Uint32Array, count, `${label} order`);
    for (let cell = first; cell < lastCell; cell++) lineOrder(columns, order, placed[cell] - placed[first], placed[cell + 1] - placed[first]);
    const indices = allocateTypedArray(Int32Array, count, `${label} indices`);
    for (let i = 0; i < count; i++) indices[i] = columns[order[i]];
    last = { first, lastCell, base: placed[first], runs, order, indices };
    return last;
  };
  const part = (name, dtype, nnz, read) => () => Object.freeze({
    kind: 'array',
    path: joinPath(path, name),
    name,
    attrs: Object.freeze({}),
    attributeType: () => null,
    shape: [nnz],
    dtype,
    chunks: null,
    fillValue: null,
    storedBytes: async (selection, options) => {
      const whole = await group.get(name).storedBytes(undefined, options);
      if (whole === null || selection === undefined || nnz === 0) return whole;
      const [[from, to]] = normalizeSelection([nnz], selection, joinPath(path, name));
      return Math.ceil(whole * (to - from) / nnz);
    },
    async read(selection, options) {
      const [[from, to]] = normalizeSelection([nnz], selection, joinPath(path, name));
      const { placed } = await pointers(options);
      if (placed[nCells] !== nnz) throw new AnnDataFormatError('anndata-graph-placed-count', `${group.path} holds ${formatCountOf(nnz, 'entry', 'entries')} and places ${placed[nCells]} on the dataset's cells`);
      if (to === from) return read(null, 0, 0, options);
      const [first, lastCell] = linesOf(placed, from, to);
      return read(await ordered(first, lastCell, options), from, to, options);
    },
  });
  return viewGroup({
    path,
    attrs: { ...encodingAttrs(csr ? 'csr_matrix' : 'csc_matrix'), shape: [nCells, nCells] },
    // Its stored arrays are known once the stored graph is loaded.
    sources: [group],
    extra: { graphPlacement: options => placement(options) },
    children: () => {
      const stored = group.get('data');
      const nnz = stored.shape[0];
      // Weights as `graph-lines.js` reads them: 64-bit integers as float64.
      const wide = stored.dtype.bytes === 8 && stored.dtype.kind !== 'float';
      return new Map([
        ['data', part('data', wide ? numericDtype('float', 8) : stored.dtype, nnz, async (lines, from, to, options) => {
          const values = lines === null ? await stored.read([[0, 0]], options) : await gatheredArray(stored, lines.runs, gather).read(undefined, options);
          const Output = wide ? Float64Array : values.constructor;
          const out = allocateTypedArray(Output, to - from, `${label} values`);
          if (lines !== null) for (let i = from; i < to; i++) out[i - from] = wide ? Number(values[lines.order[i - lines.base]]) : values[lines.order[i - lines.base]];
          return out;
        })],
        ['indices', part('indices', numericDtype('int', 4), nnz, async (lines, from, to) => (
          lines === null ? new Int32Array(0) : lines.indices.slice(from - lines.base, to - lines.base)
        ))],
        ['indptr', () => computedArray({
          path: joinPath(path, 'indptr'),
          dtype: numericDtype('int', 4),
          shape: [nCells + 1],
          compute: async options => (await pointers(options)).placed,
        })],
      ]);
    },
  });
}
