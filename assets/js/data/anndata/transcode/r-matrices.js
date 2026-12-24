/**
 * R matrices (features × cells, as Seurat and SingleCellExperiment hold
 * them) presented as AnnData matrices (cells × features), copying nothing
 * when the stored layout already is one:
 *
 * | R | AnnData (cells × features) |
 * | --- | --- |
 * | `dgCMatrix` (column-compressed over cells) | `csr_matrix`: `indptr = @p`, `indices = @i`, `data = @x` |
 * | `ngCMatrix`/`lgCMatrix` (pattern, logical) | the same, `data` all ones / the logicals |
 * | `dgRMatrix` (row-compressed over features) | `csc_matrix`: `indptr = @p`, `indices = @j`, `data = @x` |
 * | `dgTMatrix` (triplets) | `csr_matrix` (`csc_matrix` when stored by feature), sorted by cell in bounded blocks when stored in neither order (`entries.js`) |
 * | dense `matrix` (column-major) | a dense array, row-major cells × features |
 *
 * An integer or a logical matrix's NA is NaN, as a double's is (`numbersPart`).
 *
 * A matrix whose values live outside the file (a BPCells matrix folder, an
 * HDF5Array/DelayedArray seed) is named with where it points, so the caller
 * can refuse it with what to do.
 *
 * Several pieces of one matrix (Seurat v5 split layers, each over some of
 * the cells and features) are assembled into one compressed matrix
 * (`assembleColumns`). Both read their vectors in slices and write the
 * matrix through the space (`entries.js`): memory holds a block of entries,
 * never the matrix.
 *
 * @module data/anndata/transcode/r-matrices
 */

import {
  attribute,
  classesOf,
  dimOf,
  dimnamesOf,
  holdsNaInteger,
  isNull,
  numbersWithMissing,
  packageOf,
  scalarString,
  vectorSlice,
  vectorValues,
  writable,
} from './r-values.js';
import { NA_INTEGER } from '../../../formats/rds/index.js';
import { EntryCollector, SORT_BLOCK_ENTRIES } from './entries.js';
import { allocateTypedArray, copyTypedArray } from '../../../utils/large-arrays.js';
import { throwIfAborted } from '../../../utils/abort.js';

/**
 * An R matrix's class, shape and names (`dimnames`, null where it has none).
 * @typedef {{className: string, nrow: number, ncol: number, rownames: string[]|null, colnames: string[]|null}} RMatrixShape
 */

/**
 * What one R matrix is: its kind, and the slots that kind is read from
 * (`p`, `i`, `j`, `x`: a sparse matrix's vectors, `x` null for a pattern
 * matrix; `values`: a dense one's vector).
 *
 * @param {Object} node
 * @returns {{kind: 'unknown', className: string, nrow?: number, ncol?: number, rownames?: string[]|null, colnames?: string[]|null}
 *   | (RMatrixShape & {kind: 'external', where: string})
 *   | (RMatrixShape & {kind: 'csc', p: Object, i: Object, x: Object|null})
 *   | (RMatrixShape & {kind: 'csr', p: Object, j: Object, x: Object|null})
 *   | (RMatrixShape & {kind: 'coo', i: Object, j: Object, x: Object|null})
 *   | (RMatrixShape & {kind: 'dense', values: Object})}
 */
export function describeMatrix(node) {
  const className = classesOf(node)[0] ?? node?.kind ?? 'NULL';
  if (isNull(node)) return { kind: 'unknown', className: 'NULL' };
  const [rownames, colnames] = dimnamesOf(node);
  const dim = dimOf(node);
  const base = { className, nrow: dim?.[0] ?? 0, ncol: dim?.[1] ?? 0, rownames, colnames };
  if (node.kind === 'S4') {
    const where = externalLocation(node);
    if (where !== null) return { ...base, kind: 'external', where };
    // Matched by slots, not class: Seurat's Graph and other classes extend dgCMatrix.
    if (/^ds|^dt|^dsy|symmetric/i.test(className)) return { ...base, kind: 'unknown' };
    const p = attribute(node, 'p');
    const i = attribute(node, 'i');
    const j = attribute(node, 'j');
    if (dim === null) return { ...base, kind: 'unknown' };
    if (p !== null && i !== null) return { ...base, kind: 'csc', p, i, x: attribute(node, 'x') };
    if (p !== null && j !== null) return { ...base, kind: 'csr', p, j, x: attribute(node, 'x') };
    if (i !== null && j !== null) return { ...base, kind: 'coo', i, j, x: attribute(node, 'x') };
    return { ...base, kind: 'unknown' };
  }
  if ((node.kind === 'double' || node.kind === 'integer' || node.kind === 'logical') && dim !== null && dim.length === 2) {
    return { ...base, kind: 'dense', className: 'matrix', values: node };
  }
  return { ...base, kind: 'unknown' };
}

/**
 * Where a matrix whose values are outside the file points (a BPCells
 * folder or HDF5 file, an HDF5Array seed's file), or null when it is not
 * such a matrix.
 */
function externalLocation(node, depth = 0) {
  if (node === null || node === undefined || node.kind !== 'S4' || depth > 16) return null;
  const pkg = packageOf(node);
  const className = classesOf(node)[0] ?? '';
  for (const slot of ['dir', 'path', 'filepath', 'file']) {
    const value = scalarString(attribute(node, slot));
    if (value !== null && (pkg === 'BPCells' || pkg === 'HDF5Array' || /HDF5|MatrixDir|MatrixH5|10xMatrix/.test(className))) {
      return `${className} at ${value}`;
    }
  }
  if (pkg === 'BPCells' || pkg === 'DelayedArray' || pkg === 'HDF5Array' || /^Delayed/.test(className)) {
    for (const slot of ['matrix', 'seed', 'mat', 'matrix_list', 'x']) {
      const inner = attribute(node, slot);
      if (inner?.kind === 'list') {
        for (const element of inner.items ?? []) {
          const found = externalLocation(element, depth + 1);
          if (found !== null) return found;
        }
      }
      const found = externalLocation(inner, depth + 1);
      if (found !== null) return found;
    }
    return `a ${className} (${pkg ?? 'external'}) matrix`;
  }
  return null;
}

/** One AnnData matrix part: `{values}` or `{region, dtype}`. */
function part(node, what) {
  const result = node === null ? null : writable(node);
  if (result === null) throw new Error(`The matrix's ${what} were not kept.`);
  return result;
}

/**
 * A matrix's numbers as the store writer takes them: as they are stored,
 * but logicals as 0 and 1, and an integer vector with an NA as doubles, NaN
 * there: R stores that NA as the smallest integer, which is a number
 * anywhere else. Neither is held whole: it is read a slice at a time and
 * written through the space.
 *
 * @param {Object|null} node
 * @param {string} what - What a message calls the numbers
 * @param {{space: Object, readRegion: import('./space.js').RegionReader, signal?: AbortSignal|null}} context
 */
export async function numbersPart(node, what, context) {
  const stored = part(node, what);
  if (!holdsNaInteger(node)) return stored;
  const eachSlice = async take => {
    for (let from = 0; from < node.length; from += SORT_BLOCK_ENTRIES) {
      throwIfAborted(context.signal);
      if (await take(await vectorSlice(node, from, Math.min(SORT_BLOCK_ENTRIES, node.length - from), context)) === false) return false;
    }
    return true;
  };
  if (node.kind === 'integer' && await eachSlice(async values => !values.includes(NA_INTEGER))) return stored;
  const [ArrayType, dtype] = node.kind === 'integer' ? [Float64Array, '<f8'] : [Float32Array, '<f4'];
  const writer = await context.space.sink.open(node.length * ArrayType.BYTES_PER_ELEMENT);
  await eachSlice(async values => {
    const numbers = numbersWithMissing(ArrayType, values);
    await writer.write(new Uint8Array(numbers.buffer, numbers.byteOffset, numbers.byteLength));
  });
  return { region: await writer.close(), dtype, length: node.length };
}

/** The entries a described sparse matrix stores; none is counted of a dense one, which is written as it is read. */
export const storedEntries = ({ kind, i, j }) => (kind === 'dense' ? 0 : (i ?? j)?.length ?? 0);

/**
 * An R matrix (features × cells) as an AnnData matrix (cells × features),
 * in the cells' and features' own order.
 *
 * @param {ReturnType<typeof describeMatrix>} matrix
 * @param {{space: Object, readRegion: import('./space.js').RegionReader}} context
 * @returns {Promise<{format: 'csr'|'csc'|'dense', shape: [number, number], data: Object, indices?: Object, indptr?: Object}>}
 */
export async function cellsByFeatures(matrix, context) {
  const shape = [matrix.ncol, matrix.nrow];
  if (matrix.kind === 'csc') {
    return {
      format: 'csr',
      shape,
      indptr: part(matrix.p, 'column pointers'),
      indices: part(matrix.i, 'row indices'),
      data: await valuesPart(matrix.x, matrix.i, context),
    };
  }
  if (matrix.kind === 'csr') {
    return {
      format: 'csc',
      shape,
      indptr: part(matrix.p, 'row pointers'),
      indices: part(matrix.j, 'column indices'),
      data: await valuesPart(matrix.x, matrix.j, context),
    };
  }
  if (matrix.kind === 'dense') return { format: 'dense', shape, data: await numbersPart(matrix.values, 'values', context) };
  if (matrix.kind === 'coo') {
    const count = matrix.i.length;
    const collector = await EntryCollector.open(context.space, {
      nCells: matrix.ncol, nFeatures: matrix.nrow, entries: count, Values: Float64Array, signal: context.signal,
    });
    for (let from = 0; from < count; from += SORT_BLOCK_ENTRIES) {
      const take = Math.min(SORT_BLOCK_ENTRIES, count - from);
      const rows = await vectorSlice(matrix.i, from, take, context);
      const columns = await vectorSlice(matrix.j, from, take, context);
      const values = await sliceOfValues(matrix.x, from, take, context);
      for (let k = 0; k < take; k++) collector.add(columns[k], rows[k], values === null ? 1 : values[k]);
    }
    return collector.finish();
  }
  throw new Error(`a ${matrix.className} is not a matrix Cellucid reads`);
}

/** A sparse matrix's values (`numbersPart`); a pattern matrix (no `@x`) is all ones. */
async function valuesPart(x, indices, context) {
  if (x === null || isNull(x)) {
    const count = indices.length;
    return { values: allocateTypedArray(Float32Array, count, 'A pattern matrix').fill(1) };
  }
  return numbersPart(x, 'values', context);
}

/** Values `[from, from + count)` of a sparse matrix's `@x` (null: a pattern matrix, all ones; NA: NaN). */
async function sliceOfValues(x, from, count, context) {
  if (x === null || isNull(x)) return null;
  const values = await vectorSlice(x, from, count, context);
  return holdsNaInteger(x) ? numbersWithMissing(Float64Array, values) : values;
}

/**
 * Assemble one cells × features compressed matrix from pieces of an R
 * matrix (each a `dgCMatrix` over some cells and features, columns = cells),
 * as Seurat v5 split layers are, in one streaming pass: the cells are taken
 * in blocks of about `SORT_BLOCK_ENTRIES` entries, and each piece gives a
 * block the run of its columns that falls in it (its columns' cells rise),
 * read as one slice of `@i` and `@x`; the block is written in cell order
 * (features in order within a cell) and dropped. Memory holds one block,
 * never the matrix. Pieces whose cells do not rise are collected by cell
 * instead (`EntryCollector`).
 *
 * @param {Array<{matrix: Object, cells: Int32Array, features: Int32Array|null}>} pieces
 *   Each piece's matrix, the position of each of its columns among the
 *   assembled cells (-1: not among them), and of each of its rows among the
 *   assembled features (null: the same features in the same order)
 * @param {number} nCells
 * @param {number} nFeatures
 * @param {{space: Object, readRegion: import('./space.js').RegionReader, signal?: AbortSignal|null}} context
 * @param {{blockEntries?: number}} [options] - The block size (tests make it small)
 * @returns {Promise<Object>} An AnnData `csr_matrix` part set
 */
export async function assembleColumns(pieces, nCells, nFeatures, context, { blockEntries = SORT_BLOCK_ENTRIES } = {}) {
  const loaded = [];
  let entries = 0;
  let rising = true;
  const counts = allocateTypedArray(Float64Array, nCells, 'Entries per cell');
  for (const piece of pieces) {
    const p = await vectorValues(piece.matrix.p, context);
    let last = -1;
    for (let column = 0; column < piece.cells.length; column++) {
      const cell = piece.cells[column];
      if (cell < 0) continue;
      if (cell <= last) rising = false;
      last = cell;
      counts[cell] += p[column + 1] - p[column];
      entries += p[column + 1] - p[column];
    }
    loaded.push({ ...piece, p });
  }
  if (!rising) return collectColumns(loaded, nCells, nFeatures, entries, context);
  const pointers = allocateTypedArray(Float64Array, nCells + 1, 'Matrix pointers');
  for (let cell = 0; cell < nCells; cell++) pointers[cell + 1] = pointers[cell] + counts[cell];
  const indicesWriter = await context.space.sink.open(entries * 4);
  const dataWriter = await context.space.sink.open(entries * 8);
  // Each piece's first column not yet written.
  const cursors = loaded.map(() => 0);
  for (let first = 0; first < nCells;) {
    throwIfAborted(context.signal);
    // The block: consecutive cells, at most `blockEntries` entries (or one cell).
    let end = first + 1;
    while (end < nCells && pointers[end + 1] - pointers[first] <= blockEntries) end++;
    const base = pointers[first];
    const size = pointers[end] - base;
    const indices = allocateTypedArray(Int32Array, size, 'Matrix entries');
    const data = allocateTypedArray(Float64Array, size, 'Matrix entries');
    const filled = allocateTypedArray(Float64Array, end - first, 'Matrix pointers');
    let interleaved = false;
    for (let q = 0; q < loaded.length; q++) {
      const { p, cells, features, matrix } = loaded[q];
      let from = cursors[q];
      while (from < cells.length && cells[from] < 0) from++;
      let to = from;
      while (to < cells.length && (cells[to] < 0 || cells[to] < end)) to++;
      cursors[q] = to;
      if (p[to] === p[from]) continue;
      const rows = await vectorSlice(matrix.i, p[from], p[to] - p[from], context);
      const values = await sliceOfValues(matrix.x, p[from], p[to] - p[from], context);
      for (let column = from; column < to; column++) {
        const cell = cells[column];
        if (cell < 0) continue;
        if (filled[cell - first] > 0) interleaved = true;
        let at = pointers[cell] - base + filled[cell - first];
        for (let k = p[column] - p[from]; k < p[column + 1] - p[from]; k++) {
          indices[at] = features === null ? rows[k] : features[rows[k]];
          data[at] = values === null ? 1 : values[k];
          at++;
        }
        filled[cell - first] += p[column + 1] - p[column];
      }
    }
    // Features in order within a cell (a piece's features remapped, or a
    // cell held by several pieces).
    if (interleaved || loaded.some(piece => piece.features !== null)) {
      for (let cell = first; cell < end; cell++) sortCellEntries(indices, data, pointers[cell] - base, pointers[cell + 1] - base);
    }
    await indicesWriter.write(new Uint8Array(indices.buffer, indices.byteOffset, indices.byteLength));
    await dataWriter.write(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
    first = end;
  }
  return {
    format: 'csr',
    shape: [nCells, nFeatures],
    indptr: { values: entries < 2 ** 31 ? copyTypedArray(Int32Array, pointers, 'Matrix pointers') : pointers },
    indices: { region: await indicesWriter.close(), dtype: '<i4' },
    data: { region: await dataWriter.close(), dtype: '<f8' },
  };
}

/** Sort one cell's entries `[start, end)` by feature, when they are not in order. */
function sortCellEntries(indices, data, start, end) {
  let ordered = true;
  for (let k = start + 1; k < end && ordered; k++) ordered = indices[k - 1] <= indices[k];
  if (ordered) return;
  const order = allocateTypedArray(Int32Array, end - start, 'Cell entry order');
  for (let k = 0; k < order.length; k++) order[k] = start + k;
  order.sort((a, b) => indices[a] - indices[b] || a - b);
  const sortedIndices = allocateTypedArray(Int32Array, order.length, 'Matrix entries');
  const sortedData = allocateTypedArray(Float64Array, order.length, 'Matrix entries');
  for (let k = 0; k < order.length; k++) {
    sortedIndices[k] = indices[order[k]];
    sortedData[k] = data[order[k]];
  }
  indices.set(sortedIndices, start);
  data.set(sortedData, start);
}

/** Pieces in any cell order, collected by cell (`EntryCollector`). */
async function collectColumns(loaded, nCells, nFeatures, entries, context) {
  const collector = await EntryCollector.open(context.space, {
    nCells, nFeatures, entries, Values: Float64Array, signal: context.signal,
  });
  for (const piece of loaded) {
    const { p, cells, features } = piece;
    const total = p[cells.length];
    let column = 0;
    for (let from = 0; from < total; from += SORT_BLOCK_ENTRIES) {
      const take = Math.min(SORT_BLOCK_ENTRIES, total - from);
      const rows = await vectorSlice(piece.matrix.i, from, take, context);
      const values = await sliceOfValues(piece.matrix.x, from, take, context);
      for (let k = 0; k < take; k++) {
        const entry = from + k;
        while (entry >= p[column + 1]) column++;
        const cell = cells[column];
        if (cell < 0) continue;
        collector.add(cell, features === null ? rows[k] : features[rows[k]], values === null ? 1 : values[k]);
      }
    }
  }
  return collector.finish();
}
