/**
 * The cell-order digest (`cell-order-digest.js`) of cells of the file that
 * need not be open: every cell, or those of a list. A session saved on some
 * of a file's cells is compared so with the file opened on others
 * (`app/session/same-cells.js`); the open cells' own digest is summed as
 * their embedding is read (`embedding-payload.js` `cellOrderDigest`,
 * `names.js` `readCellOrderNameDigest`).
 *
 * The embedding's columns, or the obs names, are read from the store as
 * stored (`_baseFullRoot`: no computed element is in it), in slabs, at the
 * rows of the cells asked for alone; nothing but the sums is kept, and the
 * digest for this opening. A function of the reader, not a method group.
 *
 * @module data/anndata/reader/stored-cell-order
 */

import { addCellOrderNameSums, addCellOrderSums, cellOrderDigestOf } from '../../cell-order-digest.js';
import { cellSetDigest } from '../../cell-identity.js';
import { requireObsmColumnSelection } from '../../data-mapping-candidates.js';
import { setWorkingSet } from '../../memory-budget.js';
import { allocateTypedArray } from '../../../utils/large-arrays.js';
import { asNumbers, readKeptRows, readRowSlabs, readStored } from '../values.js';
import { gatheredArray, runsOfPositions } from '../views/cell-subset.js';
import { storedRowsOf } from './compute-reads.js';
import { NAME_DIGEST_ROWS, namesBytes } from './names.js';

/**
 * @param {import('../reader.js').AnnDataReader} reader
 * @param {string|null} key - The `obsm` array; null: the obs names (the names basis)
 * @param {ReadonlyArray<number>|null} columns - Its columns, as the digest was taken over them; null with `key`
 * @param {Uint32Array|null} kept - The cells, ascending original positions; null: every cell of the file
 * @param {{signal?: AbortSignal|null}} [options]
 * @returns {Promise<string>} 16 lowercase hexadecimal characters
 */
export async function storedCellOrderDigest(reader, key, columns, kept, { signal = null } = {}) {
  reader._ensureOpen();
  const nObs = reader._cellSubset?.nObs ?? reader._nObs;
  const cacheKey = `stored cell order:${JSON.stringify([key, columns, kept === null ? null : cellSetDigest(nObs, kept)])}`;
  const known = reader._cache.get(cacheKey);
  if (known !== undefined) return known;
  if (key !== null) await reader._readyObsm(key, signal);
  const label = `the cell-order digest of ${key === null ? 'the obs names' : `obsm['${key}']`}`;
  return reader._track(key === null ? 'names' : 'embedding', label, async readOptions => {
    const generation = reader._generation;
    const root = reader._baseFullRoot;
    // The rows that hold the cells, ascending, and each stored row's original position where a file states another.
    const rows = kept === null ? null : await storedRowsOf(reader, kept, readOptions);
    const originals = await reader._originalsOfStoredRows({ signal: readOptions.signal ?? null });
    const cells = rows?.length ?? nObs;
    /** The original positions of the `count` cells from `start` on: an array, and where in it they begin. */
    const positionsOf = (start, count) => {
      if (rows === null || originals === null) return /** @type {const} */ ([rows ?? originals, start]);
      const positions = allocateTypedArray(Uint32Array, count, 'The original positions of stored cells');
      for (let cell = 0; cell < count; cell++) positions[cell] = originals[rows[start + cell]];
      return /** @type {const} */ ([positions, 0]);
    };
    const sums = { low: 0, high: 0 };
    const mergeGapBytes = () => reader._mergeGapBytes();
    const part = 'cell-order digest of stored cells';
    const hold = bytes => setWorkingSet(part, bytes + (rows === null || rows === kept ? 0 : rows.byteLength));
    try {
      if (key === null) {
        const index = await reader._obsIndexValues(readOptions, { root, rows: nObs });
        const names = rows === null ? index : gatheredArray(index, runsOfPositions(rows), { mergeGapBytes, chunks: reader._decodedChunks });
        for (let start = 0; start < cells; start += NAME_DIGEST_ROWS) {
          const block = Array.from(await readStored(names, start, Math.min(cells, start + NAME_DIGEST_ROWS), 'Observation index', readOptions), String);
          hold(namesBytes(block));
          reader._assertGeneration(generation, `reading ${label}`);
          addCellOrderNameSums(sums, block, ...positionsOf(start, block.length));
          await reader.yieldToForeground();
        }
      } else {
        const { array, shape, width } = reader._obsmArray(key, { root, rows: nObs });
        const picked = requireObsmColumnSelection([...columns], width, `obsm['${key}']`);
        const first = Math.min(...picked);
        const span = shape.length === 1 ? null : /** @type {[number, number]} */ ([first, Math.max(...picked) + 1]);
        const read = span === null ? 1 : span[1] - span[0];
        const slabs = rows === null
          ? readRowSlabs(array, 0, nObs, { ...readOptions, columns: span })
          : readKeptRows(array, rows, { ...readOptions, columns: span, mergeGapBytes });
        let done = 0;
        for await (const { values } of slabs) {
          reader._assertGeneration(generation, `reading ${label}`);
          const numbers = /** @type {any} */ (asNumbers(values, label));
          const count = numbers.length / read;
          hold(numbers.byteLength);
          addCellOrderSums(sums, columnsOf(numbers, count, read, picked.map(column => column - first)), picked.length, ...positionsOf(done, count));
          done += count;
          await reader.yieldToForeground();
        }
      }
    } finally {
      setWorkingSet(part, 0);
    }
    reader._assertGeneration(generation, `reading ${label}`);
    const digest = cellOrderDigestOf(sums, cells);
    reader._cache.set(cacheKey, digest);
    return digest;
  }, signal);
}

/** Columns `picked` of `count` rows of `width` values, in their order; the values themselves where they are all of them, in order. */
function columnsOf(values, count, width, picked) {
  if (picked.length === width && picked.every((column, i) => column === i) && (values instanceof Float32Array || values instanceof Float64Array)) return values;
  const out = allocateTypedArray(Float64Array, count * picked.length, 'Embedding columns');
  for (let row = 0; row < count; row++) for (let i = 0; i < picked.length; i++) out[row * picked.length + i] = values[row * width + picked[i]];
  return out;
}
