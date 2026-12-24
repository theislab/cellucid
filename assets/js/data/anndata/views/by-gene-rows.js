/**
 * Some rows of a sparse matrix stored by gene (CSC), as a matrix that holds
 * no other (`cell-subset.js` `matrixRows`, `ownEntries`). Its entries lie
 * scattered over every gene's, so which of them it has is known by reading
 * the row of each once (`readByGenePointers`); from then on a read of its
 * entries reads those of the genes they are of and keeps its own
 * (`byGeneEntries`). Nothing is held but where each gene's entries start,
 * stored and kept: the entries of a capture's cells are most of its file's.
 *
 * @module data/anndata/views/by-gene-rows
 */

import { normalizeSelection, numericDtype } from '../../../formats/store.js';
import { allocateTypedArray } from '../../../utils/large-arrays.js';
import { formatCountOf } from '../../../utils/format-units.js';
import { AnnDataFormatError, attributeValue } from '../elements.js';
import { readIntegers, readStored } from '../values.js';

/** The entries read at a time, at least: a scheduling choice. A read ends where a stored chunk does. */
const ENTRIES_AT_A_TIME = 1 << 20;

/**
 * @typedef {Object} ByGenePointers
 * @property {ArrayLike<number>} stored - Where each gene's entries start in the stored matrix, and the end
 * @property {Float64Array} kept - The same among the entries of the kept rows
 */

/**
 * The stored entries `[from, to)` of a matrix, `parts` of the arrays given
 * read together, the next ones asked for while some are used.
 *
 * @param {any[]} arrays - Of an entry an element: the matrix's `indices`, and its `data` where values are asked for
 */
async function* entriesOf(arrays, from, to, readOptions) {
  const chunk = Math.max(1, ...arrays.map(array => (Array.isArray(array.chunks) && array.partialChunks !== true ? Number(array.chunks[0]) : 1)));
  const step = Math.ceil(ENTRIES_AT_A_TIME / chunk) * chunk;
  const read = at => {
    const end = Math.min(to, (Math.floor(at / step) + 1) * step);
    const parts = Promise.all([
      readIntegers(arrays[0], at, end, 'Sparse indices', readOptions),
      arrays.length === 1 ? null : readStored(arrays[1], at, end, 'Sparse data', readOptions),
    ]);
    // Whoever reads these may stop before them: a read under way is no failure of its own.
    parts.catch(() => {});
    return { at, end, parts };
  };
  let next = from < to ? read(from) : null;
  while (next !== null) {
    const { at, end, parts } = next;
    const [rows, values] = await parts;
    next = end < to ? read(end) : null;
    yield { at, rows, values };
  }
}

/**
 * Where each gene's entries start, in the stored matrix and among those of
 * the kept rows: every entry's row is read once, and checked.
 *
 * @param {any} matrix - A `csc_matrix` group as it is stored
 * @param {import('./cell-subset.js').CellRows} rows
 * @param {{signal?: AbortSignal|null, activity?: Object|null}} [readOptions]
 * @returns {Promise<ByGenePointers>}
 */
export async function readByGenePointers(matrix, rows, readOptions = {}) {
  const genes = Number(attributeValue(matrix, 'shape')[1]);
  const stored = await readIntegers(matrix.get('indptr'), 0, genes + 1, 'Sparse indptr', readOptions);
  const positions = rows.positions();
  const kept = allocateTypedArray(Float64Array, genes + 1, 'The entries of the rows kept');
  let gene = 0;
  let count = 0;
  for await (const { at, rows: read } of entriesOf([matrix.get('indices')], Number(stored[0]), Number(stored[genes]), readOptions)) {
    for (let i = 0; i < read.length; i++) {
      while (at + i >= stored[gene + 1]) kept[++gene] = count;
      const row = read[i];
      if (!(row >= 0 && row < rows.nOriginal)) {
        throw new AnnDataFormatError('anndata-sparse-row-range', `${matrix.path}: row index ${row} at entry ${at + i} is outside its ${formatCountOf(rows.nOriginal, 'row')}`);
      }
      if (positions.get(row) >= 0) count++;
    }
  }
  while (gene < genes) kept[++gene] = count;
  return { stored, kept };
}

/** The last gene whose entries start at or before `entry`. */
function geneAt(pointers, entry) {
  let low = 0;
  let high = pointers.length - 1;
  while (low < high) {
    const middle = (low + high + 1) >>> 1;
    if (pointers[middle] <= entry) low = middle;
    else high = middle - 1;
  }
  return low;
}

/**
 * The `indices` or the `data` of the kept rows' entries as an array: of each
 * gene in turn its entries of kept rows, in stored order, a row by its
 * position among those kept.
 *
 * @param {any} matrix - As `readByGenePointers` takes it
 * @param {'indices'|'data'} name
 * @param {import('./cell-subset.js').CellRows} rows
 * @param {ByGenePointers} pointers
 */
export function byGeneEntries(matrix, name, rows, { stored, kept }) {
  const [indices, real] = [matrix.get('indices'), matrix.get(name)];
  const asRows = name === 'indices';
  const shape = [kept[kept.length - 1]];
  /** The stored entries that hold the kept ones `[start, end)`: every one of the genes these are of. */
  const storedFor = (start, end) => (start === end ? [0, 0] : [Number(stored[geneAt(kept, start)]), Number(stored[geneAt(kept, end - 1) + 1])]);
  return Object.freeze({
    kind: 'array',
    wideIntegers: false,
    path: real.path,
    name,
    attrs: real.attrs,
    attributeType: attribute => real.attributeType(attribute),
    shape,
    dtype: asRows ? numericDtype('int', 4) : real.dtype,
    chunks: null,
    fillValue: null,
    storedBytes: async (selection, options) => {
      const [[start, end]] = normalizeSelection(shape, selection, real.path);
      const [from, to] = storedFor(start, end);
      return from === to ? 0 : real.storedBytes([[from, to]], options);
    },
    async read(selection, readOptions = {}) {
      const [[start, end]] = normalizeSelection(shape, selection, real.path);
      const [from, to] = storedFor(start, end);
      const positions = rows.positions();
      let out = asRows ? allocateTypedArray(Int32Array, end - start, `${real.path} rows`) : null;
      let entry = kept[geneAt(kept, start)];
      for await (const { rows: read, values } of entriesOf(asRows ? [indices] : [indices, real], from, to, readOptions)) {
        out ??= allocateTypedArray(values.constructor, end - start, `${real.path} values`);
        for (let i = 0; i < read.length && entry < end; i++) {
          const position = positions.get(read[i]);
          if (position < 0) continue;
          if (entry >= start) out[entry - start] = asRows ? position : values[i];
          entry++;
        }
        if (entry >= end) break;
      }
      return out ?? real.read([[0, 0]], readOptions);
    },
  });
}
