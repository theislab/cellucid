/**
 * What a computation reads of the open dataset: the cells it runs on (a
 * scope), a latent space's rows, a neighbor graph in rows, and an `uns`
 * record. Each array goes where the computation holds it (an `ArrayHandoff`,
 * `numerics/engine/handoff.js`: a region of shared memory filled in place,
 * or a port the array crosses in pieces), so neither the page nor this
 * reader ever holds one whole.
 *
 * A **scope** is the cells a computation runs on: ascending original
 * positions, or every cell. Its rows (scope rows) are those cells in that
 * order, whichever cells are open and whatever order the file stores them
 * in: everything here is read from the store as stored (`_fullRoot`), at
 * the file rows of the scope's cells (`scopeRows`), and put at its scope
 * row. A scope is named by the digest of its cells, and the reader is who
 * names one and finds its cells (`reader/mounted.js` `_noteScope`,
 * `_scopeCells`: the dataset's computed store keeps them while the dataset
 * is open and across visits beside the first result computed on them; the
 * reader holds them only for its mounted elements). A read here holds a
 * scope's cells for as long as it runs, counted with what else it holds.
 *
 * - `defineScope(reader, cells)`: the digest and count of a scope;
 *   `scopeCells(reader, digest)`: the cells of a scope named here or on an
 *   earlier visit (what a session file carries of it);
 * - `fillObsmRows(reader, key, options)`: rows of a dense `obsm` array,
 *   read in the store's order, each put at its scope row;
 * - `graphShape(reader, key, options)`, `fillGraph(reader, key, options)`:
 *   an `obsp` graph among the scope's cells, in rows (`indptr`, `indices`,
 *   `data`), through the one check of a graph (`connectivity-edges.js`),
 *   read line by line (`graph-lines.js`) as the drawn edges are;
 * - `readUns(reader, path, options)`: an `uns` record with its arrays.
 *
 * Functions of the reader, not a method group: `reader` is the
 * `AnnDataReader` of the open dataset. The reader worker calls each from
 * one line of its method table. A long call takes a signal, reads under one
 * activity of the job that asked (`owner`), yields to what the page waits
 * for between pieces (`AnnDataReader.yieldToForeground`), and counts what
 * it holds in the working set (`memory-budget.js`) while it runs.
 *
 * @module data/anndata/reader/compute-reads
 */

import { createCellIdentity } from '../../cell-identity.js';
import { rowsCsrInto, symmetricCsrBytes, symmetricCsrFromLines } from '../../connectivity-edges.js';
import { requireObspKey } from '../../data-mapping-candidates.js';
import { openTarget } from '../../kept/handoff.js';
import { setWorkingSet } from '../../memory-budget.js';
import { allocateTypedArray } from '../../sparse-column-index.js';
import { isArrayNode, isGroup } from '../../../formats/store.js';
import { HANDOFF_PIECE_BYTES, handoffType, handoffView, pieceLength } from '../../../numerics/engine/handoff.js';
import { throwIfAborted } from '../../../utils/abort.js';
import { setOwnDataProperty } from '../../../utils/exact-record.js';
import { formatCountOf } from '../../../utils/format-units.js';
import { child, encodingType, valueKind } from '../elements.js';
import { graphLinesOn, storedGraph } from '../graph-lines.js';
import { sparseContract } from '../sparse.js';
import { SLAB_BYTES, asNumbers, readIntegers, readNumbers, readRowsInStoreOrder, slabRowCount } from '../values.js';
import { CellRows, gatheredArray } from '../views/cell-subset.js';

/**
 * @typedef {import('../reader.js').AnnDataReader} AnnDataReader
 * @typedef {import('../../../numerics/engine/handoff.js').ArrayHandoff} ArrayHandoff
 */

/** Calls made in this thread, naming each one's part of the working set. */
let calls = 0;

/** The cells of the dataset the reader has open: every cell of the file, whichever are open. */
function datasetCells(reader) {
  return reader._cellSubset?.nObs ?? reader._nObs;
}

/**
 * Name the cells a computation runs on: the digest of the scope
 * (`cell-identity.js` `cellSetDigest`, null for every cell) and its count.
 * The reader tells its computed store the cells, which keeps them under
 * the digest (`reader/mounted.js` `_noteScope`) until the work that told
 * them has its result, a history names it, or the work ends without one
 * (`releaseScopes`); every read below is asked for a scope by that digest.
 *
 * @param {AnnDataReader} reader
 * @param {Uint32Array|null} cells - Original positions, ascending; null, or every cell listed, is every cell
 * @returns {{digest: string|null, n: number}}
 */
export function defineScope(reader, cells) {
  return reader._noteScope(cells, { told: true });
}

/**
 * The work that named each of the scopes `digests` (`defineScope`, once
 * each) has ended: the computed store lets go of the cells of those that
 * nothing names.
 *
 * @param {AnnDataReader} reader
 * @param {string[]} digests
 * @returns {Promise<void>}
 */
export async function releaseScopes(reader, digests) {
  await reader.computed?.releaseScopes(digests);
}

/**
 * The cells of the scope `digest` names, ascending original positions (an
 * array of the caller's own): as named in this opening, else as the
 * dataset's computed store kept them on an earlier visit. Null when neither
 * knows them. What a session file carries of a scope, so the results
 * computed on it can be made again elsewhere.
 *
 * @param {AnnDataReader} reader
 * @param {string} digest
 * @returns {Promise<Uint32Array|null>}
 */
export async function scopeCells(reader, digest) {
  if (typeof digest !== 'string' || digest === '') throw new TypeError('A scope is named by the digest of its cells.');
  const cells = await reader._scopeCells({ digest }, { orNull: true });
  if (cells === undefined) return null;
  // The cells the reader holds for a mounted element stay its own.
  return reader._scopes.get(digest)?.cells === cells ? cells.slice() : cells;
}

/**
 * The rows of the store a scope's cells are in: `rows`, the file row of
 * each scope row (`CellRows`, with the lookups a read in the store's order
 * makes of them), or null where the scope's rows are the store's rows, in
 * order; `n`, the scope's cells; `nRows`, the store's. `onHeld(bytes)` is
 * told what the rows hold as their lookups are made.
 *
 * @param {AnnDataReader} reader
 * @param {string|null} scope - A scope's digest (`defineScope`); null: every cell
 * @param {Object} readOptions
 * @param {(bytes: number) => void} onHeld
 * @returns {Promise<{n: number, nRows: number, rows: CellRows|null}>}
 */
async function scopeRows(reader, scope, readOptions, onHeld) {
  const nRows = datasetCells(reader);
  const cells = await reader._scopeCells({ digest: scope });
  const originals = await reader._originalsOfStoredRows({ signal: readOptions.signal ?? null });
  if (originals === null) {
    // A file in its own order: a scope's cells are its file rows, ascending.
    return { n: cells?.length ?? nRows, nRows, rows: cells === null ? null : new CellRows(cells, nRows, { onHeld }) };
  }
  // Each stored row's scope row (-1 outside the scope), turned around.
  const n = cells?.length ?? nRows;
  const fileRows = allocateTypedArray(Uint32Array, n, 'Scope rows');
  if (cells === null) {
    for (let row = 0; row < nRows; row++) fileRows[originals[row]] = row;
  } else {
    const at = createCellIdentity({ nObs: nRows, kept: cells }).openPositionsOf(originals);
    for (let row = 0; row < nRows; row++) if (at[row] >= 0) fileRows[at[row]] = row;
  }
  return { n, nRows, rows: new CellRows(fileRows, nRows, { onHeld }) };
}

/** The scope row of each value row of a slab read in the store's order (`readRowsInStoreOrder`): the row read (`runs`), through `scopeRowOf` where the rows read are not the scope's in order. */
function slabScopeRows(runs, scopeRowOf, count) {
  const rows = allocateTypedArray(Uint32Array, count, 'Scope rows');
  if (runs.rows !== undefined) {
    for (let i = 0; i < count; i++) rows[i] = scopeRowOf === null ? runs.rows[i] : scopeRowOf[runs.rows[i]];
    return rows;
  }
  for (let r = 0; r < runs.count; r++) {
    const first = runs.starts[r] - runs.offsets[r];
    for (let i = runs.offsets[r]; i < runs.offsets[r + 1]; i++) rows[i] = scopeRowOf === null ? first + i : scopeRowOf[first + i];
  }
  return rows;
}

/**
 * Fill a computation's array with rows of `obsm[key]`: the scope's cells,
 * each at its scope row, columns `[from, to)`, as the target's float type
 * (a stored value rounded to it as numpy's `astype` rounds).
 *
 * The rows are read in the order the store reads them fastest and handed
 * over a piece at a time: in shared memory each row is written where it
 * belongs; over a port a piece of rows in the scope's order carries its
 * offset, and one of rows in another order carries the scope row of each
 * of its rows, so no more than the pieces under way exist beside the
 * target.
 *
 * `nonFinite` are the scope rows that hold a value that is not finite, as
 * handed over (a NaN, an infinity, a value past the target type's range):
 * a computation leaves those cells out, and whoever asked defines the
 * scope without them.
 *
 * @param {AnnDataReader} reader
 * @param {string} key
 * @param {{scope?: string|null, columns?: [number, number]|null, target: ArrayHandoff, signal?: AbortSignal|null, owner?: string|null}} options -
 *   `scope`: a scope's digest (null: every cell); `columns`: `[from, to)` (null: every column); `target`:
 *   `f32` or `f64`, the scope's rows of `to - from` elements each (its `row`); `owner`: the job the read is of
 * @returns {Promise<{rows: number, width: number, nonFinite: Uint32Array}>}
 */
export function fillObsmRows(reader, key, { scope = null, columns = null, target, signal = null, owner = null }) {
  reader._ensureOpen();
  const label = `obsm['${key}']`;
  const Type = handoffType(target);
  if (Type !== Float32Array && Type !== Float64Array) throw new TypeError(`${label} is handed to a computation as float32 or float64 values, not as '${target.type}'.`);
  return reader._track('embedding', `${label} for a computation`, async readOptions => {
    const generation = reader._generation;
    const part = `compute read ${++calls}`;
    let rowsHeld = 0;
    // The scope's rows, two slabs read (one handed out, the next coming) and the pieces under way.
    const count = () => setWorkingSet(part, rowsHeld + 2 * SLAB_BYTES + 3 * HANDOFF_PIECE_BYTES);
    try {
      await reader._ready([`obsm/${key}`], readOptions);
      const { n, nRows, rows } = await scopeRows(reader, scope, readOptions, bytes => { rowsHeld = bytes; count(); });
      count();
      const { array, shape, width: stored } = reader._obsmArray(key, { root: reader._fullRoot, rows: nRows });
      const [from, to] = columns ?? [0, stored];
      if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 0 || to <= from || to > stored) {
        throw new RangeError(`${label} has ${formatCountOf(stored, 'column')}: columns [${String(from)}, ${String(to)}) are not a range of them.`);
      }
      const width = to - from;
      if (target.length !== n * width || (target.row ?? 1) !== width) {
        throw new RangeError(`${label} fills ${formatCountOf(n, 'row')} of ${formatCountOf(width, 'value')}; the array given holds ${formatCountOf(target.length, 'value')} in rows of ${target.row ?? 1}.`);
      }
      // Read through the scope's rows ascending in the file (the store's order), each row put at its scope
      // row: the array itself where they are every row of it, else a gather of them.
      const ascending = rows === null ? null : rows.ascending();
      const source = rows === null || n === nRows ? array
        : gatheredArray(array, ascending.runs(), { mergeGapBytes: () => reader._mergeGapBytes(), chunks: reader._decodedChunks });
      const scopeRowOf = rows === null || ascending === rows ? null : rows.byRow().order;
      const pieceRows = pieceLength(Type, width) / width;
      let nonFinite = new Uint32Array(64);
      let found = 0;
      const out = openTarget(target, signal);
      try {
        for await (const { values, runs } of readRowsInStoreOrder(source, 0, n, { ...readOptions, columns: shape.length === 1 ? null : [from, to] })) {
          reader._assertGeneration(generation, `reading ${label}`);
          const slabRows = slabRowCount(runs);
          const block = /** @type {any} */ (asNumbers(values, label));
          if (block.length !== slabRows * width) throw new Error(`${label} payload length does not match its metadata`);
          const scopeRow = slabScopeRows(runs, scopeRowOf, slabRows);
          for (let first = 0; first < slabRows; first += pieceRows) {
            const end = Math.min(slabRows, first + pieceRows);
            const piece = allocateTypedArray(/** @type {any} */ (Type), (end - first) * width, label);
            piece.set(block.subarray(first * width, end * width));
            // Whether the piece's rows are consecutive scope rows.
            let inOrder = true;
            for (let i = first; i < end; i++) {
              if (scopeRow[i] !== scopeRow[first] + i - first) inOrder = false;
              const at = (i - first) * width;
              for (let j = 0; j < width; j++) {
                // A value minus itself is 0 only where it is finite.
                if (piece[at + j] - piece[at + j] === 0) continue;
                if (found === nonFinite.length) {
                  const grown = allocateTypedArray(Uint32Array, 2 * found, 'Rows that are not finite');
                  grown.set(nonFinite);
                  nonFinite = grown;
                }
                nonFinite[found++] = scopeRow[i];
                break;
              }
            }
            if (inOrder) await out.write(scopeRow[first] * width, piece, { give: true });
            else await out.writeRows(scopeRow.subarray(first, end), piece, { give: true });
            await reader.yieldToForeground();
            throwIfAborted(signal);
          }
        }
        await out.end(n * width);
      } catch (error) {
        out.close();
        throw error;
      }
      reader._assertGeneration(generation, `reading ${label}`);
      return { rows: n, width, nonFinite: nonFinite.slice(0, found).sort() };
    } finally {
      setWorkingSet(part, 0);
    }
  }, signal, owner);
}

/**
 * `obsp[key]` among a scope's cells: the scope's count, and `linesOf()`,
 * its lines from the first each time it is called (`graph-lines.js`
 * `graphLinesOn`), placed on the scope's rows where the store holds them in
 * another order.
 */
async function scopedGraph(reader, key, scope, readOptions, onHeld) {
  await reader._ready([`obsp/${requireObspKey(key)}`], readOptions);
  const { n, nRows, rows } = await scopeRows(reader, scope, readOptions, onHeld);
  const graph = storedGraph(reader._fullRoot, key, nRows, reader._format);
  if (graph === null) throw new Error(`obsp['${key}'] does not exist in this file`);
  // Read as the reader reads any graph's lines (`reader/graphs.js` `_graphLineOptions`).
  const options = reader._graphLineOptions(readOptions);
  const linesOf = () => graphLinesOn(graph, rows, nRows, options);
  return { n, everyCell: n === nRows, readAheadEntries: options.inFlightEntries, linesOf };
}

/** Elements of one piece of a graph's rows as they are written (`numerics/engine/handoff.js` `pieceLength`). */
const GRAPH_PIECE_ELEMENTS = pieceLength(Int32Array, 1);

/**
 * What a computation makes room for before `fillGraph`: `n`, the scope's
 * cells (`indptr` holds one more); `nnzBound`, an upper bound of the
 * entries `indices` and `data` receive (the stored entries of the scope's
 * rows: a fill leaves out those that join a cell outside the scope, and a
 * `'symmetric'` one a stored zero and a cell's own entry); `exact`, whether
 * the bound counts only entries between two cells of the scope (every cell
 * is in scope); `float32`, whether the file stores float32 weights;
 * `checkBytes`, what this reader holds at its peak while a `'symmetric'`
 * fill runs (`connectivity-edges.js` `symmetricCsrBytes`). Reads the
 * graph's row pointers, none of its entries (a dense graph, small by
 * nature, is read).
 *
 * @param {AnnDataReader} reader
 * @param {string} key
 * @param {{scope?: string|null, signal?: AbortSignal|null}} [options]
 * @returns {Promise<{n: number, nnzBound: number, exact: boolean, float32: boolean, checkBytes: number}>}
 */
export function graphShape(reader, key, { scope = null, signal = null } = {}) {
  reader._ensureOpen();
  return reader._track('graph', `the size of obsp['${key}']`, async readOptions => {
    const part = `compute read ${++calls}`;
    try {
      const { n, everyCell, linesOf } = await scopedGraph(reader, key, scope, readOptions, bytes => setWorkingSet(part, bytes));
      const lines = await linesOf();
      const relabel = lines.relabel ?? null;
      return {
        n,
        nnzBound: lines.nnz,
        exact: everyCell,
        float32: lines.float32,
        checkBytes: symmetricCsrBytes({
          nCells: relabel === null ? n : relabel.positions.length,
          nnz: lines.nnz,
          float32: lines.float32,
          relabelCells: relabel?.nCells ?? null,
          pieceElements: GRAPH_PIECE_ELEMENTS,
          diagonal: true,
        }),
      };
    } finally {
      setWorkingSet(part, 0);
    }
  }, signal);
}

/** One of a graph's targets, checked: its element type and how many elements it holds. */
function requireGraphTarget(target, type, name, { length = null, least = 0 } = {}) {
  if (target === null || typeof target !== 'object' || target.type !== type) {
    throw new TypeError(`The ${name} of a graph are handed to a computation as '${type}' values.`);
  }
  if ((length !== null && target.length !== length) || target.length < least) {
    throw new RangeError(`The ${name} of this graph are ${formatCountOf(length ?? least, 'value')}${length === null ? ' or more' : ''}; the array given holds ${formatCountOf(target.length, 'value')}.`);
  }
  return target;
}

/**
 * Fill a computation's arrays with `obsp[key]` among the scope's cells, in
 * rows over the scope's rows: `indptr` (`i32`, one more than the cells),
 * `indices` (`i32`, ascending in a row) and `data` (`f32`). `indices` and
 * `data` may hold more than the graph (`graphShape`'s bound): the entries
 * are those before `indptr[n]`, and `nnz` says how many.
 *
 * - `check: 'symmetric'` (a connectivities matrix): the one check of a
 *   graph, as the drawn edges pass it (`connectivity-edges.js`): bounds, no
 *   duplicate coordinate, finite non-negative weights, exact symmetry. The
 *   rows hold both directions of every edge, no stored zero and no row
 *   itself; `targets.diagonal` (`f32`, one a cell) takes each cell's weight
 *   to itself apart. Written in ascending order a piece at a time on either
 *   transport.
 * - `check: 'rows'` (`obsp['distances']`: a row is a cell's own neighbors):
 *   the same refusals of an entry without the symmetry, every stored entry
 *   handed over. In shared memory the rows are put where they belong; over
 *   a port they are assembled here first (8 bytes an entry), then sent.
 *
 * Refused: a matrix that does not pass its check, a weight no float32
 * holds, more entries than the arrays given hold or than int32 row
 * pointers count.
 *
 * @param {AnnDataReader} reader
 * @param {string} key
 * @param {{scope?: string|null, check?: 'symmetric'|'rows', targets: {indptr: ArrayHandoff, indices: ArrayHandoff, data: ArrayHandoff,
 *   diagonal?: ArrayHandoff|null}, signal?: AbortSignal|null, owner?: string|null}} options
 * @returns {Promise<{nnz: number, diagonal: number, maxWeight: number}>} The entries written; how many
 *   cells store a weight to themselves; the largest weight written
 */
export function fillGraph(reader, key, { scope = null, check = 'symmetric', targets, signal = null, owner = null }) {
  reader._ensureOpen();
  if (check !== 'symmetric' && check !== 'rows') throw new TypeError(`A graph is checked as 'symmetric' or handed over in 'rows', not '${String(check)}'.`);
  const label = `obsp['${key}']`;
  const diagonal = targets?.diagonal ?? null;
  if (diagonal !== null && check !== 'symmetric') throw new TypeError(`${label}: each cell's weight to itself is handed apart only from a symmetric graph.`);
  return reader._track('graph', `${label} for a computation`, async readOptions => {
    const generation = reader._generation;
    const part = `compute read ${++calls}`;
    let rowsHeld = 0;
    let assembled = 0;
    // The scope's rows, what is assembled here, the slabs read (one walked, those coming) and the pieces written.
    let readAhead = 0;
    const count = () => setWorkingSet(part, rowsHeld + assembled + 2 * SLAB_BYTES + 8 * readAhead);
    const pause = async () => {
      await reader.yieldToForeground();
      throwIfAborted(signal);
    };
    try {
      const { n, readAheadEntries, linesOf } = await scopedGraph(reader, key, scope, readOptions, bytes => { rowsHeld = bytes; count(); });
      readAhead = readAheadEntries;
      count();
      requireGraphTarget(targets?.indptr, 'i32', 'row pointers', { length: n + 1 });
      requireGraphTarget(targets.indices, 'i32', 'columns');
      requireGraphTarget(targets.data, 'f32', 'weights', { length: targets.indices.length });
      if (diagonal !== null) requireGraphTarget(diagonal, 'f32', 'self-weights', { length: n });
      let filled;
      if (check === 'symmetric') {
        const names = diagonal === null ? ['indptr', 'indices', 'data'] : ['indptr', 'indices', 'data', 'diagonal'];
        const outs = Object.fromEntries(names.map(name => [name, openTarget(targets[name], signal)]));
        try {
          const write = Object.fromEntries(names.map(name => [name, (offset, values) => outs[name].write(offset, values)]));
          filled = await symmetricCsrFromLines(await linesOf(), n, /** @type {any} */ (write), {
            entriesMost: targets.indices.length,
            pieceElements: GRAPH_PIECE_ELEMENTS,
            pause,
            part: `${part} graph`,
          });
          await Promise.all(names.map(name => outs[name].end(name === 'indptr' ? n + 1 : name === 'diagonal' ? n : filled.nnz)));
        } catch (error) {
          for (const name of names) outs[name].close();
          throw error;
        }
      } else {
        // In shared memory the rows are assembled in the arrays themselves; else in arrays of this thread, then sent.
        const first = await linesOf();
        let given = first;
        const lengths = { indptr: n + 1, indices: Math.min(targets.indices.length, first.nnz), data: Math.min(targets.data.length, first.nnz) };
        const into = {};
        for (const name of ['indptr', 'indices', 'data']) {
          if (targets[name].shared !== undefined) into[name] = handoffView(targets[name]);
          else {
            into[name] = allocateTypedArray(/** @type {any} */ (handoffType(targets[name])), lengths[name], `${label} rows`);
            assembled += into[name].byteLength;
          }
        }
        count();
        filled = await rowsCsrInto(() => {
          const lines = given ?? linesOf();
          given = null;
          return lines;
        }, n, /** @type {any} */ (into), { pause });
        for (const name of ['indptr', 'indices', 'data']) {
          if (targets[name].shared !== undefined) continue;
          const length = name === 'indptr' ? n + 1 : filled.nnz;
          const out = openTarget(targets[name], signal);
          try {
            for (let offset = 0; offset < length; offset += GRAPH_PIECE_ELEMENTS) {
              await out.write(offset, into[name].subarray(offset, Math.min(length, offset + GRAPH_PIECE_ELEMENTS)));
              await pause();
            }
            await out.end(length);
          } catch (error) {
            out.close();
            throw error;
          }
        }
      }
      reader._assertGeneration(generation, `reading ${label}`);
      return filled;
    } finally {
      setWorkingSet(part, 0);
    }
  }, signal, owner);
}

/** An array of `uns` as a value: a scalar, a list of text or booleans, or its numbers (64-bit integers as their nearest doubles). */
async function unsArray(node, label, readOptions) {
  const kind = valueKind(node);
  if (kind === 'unknown') return { $unread: 'array' };
  const length = node.shape.reduce((product, extent) => product * extent, 1);
  if (kind === 'string' || kind === 'bool') {
    const read = await node.read(undefined, readOptions);
    /** @type {(value: unknown) => string|boolean} */
    const as = value => (kind === 'bool' ? Boolean(value) : String(value));
    if (node.shape.length === 0) return as(ArrayBuffer.isView(read) || Array.isArray(read) ? read[0] : read);
    const values = Array.from(/** @type {ArrayLike<unknown>} */ (read), as);
    return node.shape.length === 1 ? values : { $array: values, shape: [...node.shape] };
  }
  if (node.shape.length === 0) {
    const read = await node.read(undefined, readOptions);
    return Number(ArrayBuffer.isView(read) || Array.isArray(read) ? read[0] : read);
  }
  const values = node.shape.length === 1
    ? await readNumbers(node, 0, length, label, readOptions)
    : asNumbers(await node.read(node.shape.map(extent => [0, extent]), readOptions), label);
  return node.shape.length === 1 ? values : { $array: values, shape: [...node.shape] };
}

/** A sparse matrix of `uns`, whole: `{format, shape, indptr, indices, data}`. */
async function unsSparse(node, format, label, readOptions) {
  const { format: stored, shape, indptrArray, indicesArray, dataArray, dataLength } = sparseContract(node, format, label);
  const lines = stored === 'csr' ? shape[0] : shape[1];
  const [indptr, indices, data] = await Promise.all([
    readIntegers(indptrArray, 0, lines + 1, `${label} indptr`, readOptions),
    readIntegers(indicesArray, 0, dataLength, `${label} indices`, readOptions),
    readNumbers(dataArray, 0, dataLength, `${label} data`, readOptions),
  ]);
  return { format: stored, shape: [...shape], indptr, indices, data };
}

/** One node of `uns` as a value (`readUns`). */
async function unsValue(node, format, label, readOptions) {
  if (isArrayNode(node)) return unsArray(node, label, readOptions);
  if (!isGroup(node)) return { $unread: 'unknown' };
  const declared = encodingType(node);
  if (declared === 'csr_matrix' || declared === 'csc_matrix') return { $sparse: await unsSparse(node, format, label, readOptions) };
  // A mapping: an AnnData `dict`, or a plain group as files before anndata 0.8 write one.
  if (declared !== '' && declared !== 'dict') return { $unread: declared };
  const keys = node.keys();
  const values = await Promise.all(keys.map(key => unsValue(node.get(key), format, `${label}['${key}']`, readOptions)));
  /** @type {Record<string, unknown>} */
  const record = {};
  // A member named `__proto__` is a key like any other, never the record's prototype.
  keys.forEach((key, index) => { setOwnDataProperty(record, key, values[index]); });
  return record;
}

/**
 * One element of `uns` with its arrays, as a computation reads what an
 * earlier one recorded (`uns['neighbors']`, `uns['pca']`, `uns['paga']`):
 * a mapping as a record of its members; a scalar as its value; a list of
 * text or booleans as an array of them; a one-dimensional array of numbers
 * as a typed array; an array of more dimensions as `{$array, shape}`
 * (row-major); a sparse matrix as `{$sparse: {format, shape, indptr,
 * indices, data}}` -- the leaves a computed `uns` element is written from
 * (`data/kept/computed-format.js` `unsLeaf`). A member stored another way
 * (a dataframe, a categorical, a record array) is `{$unread: <its
 * encoding>}`: named, never guessed at. Null when `uns` holds nothing at
 * `path`.
 *
 * @param {AnnDataReader} reader
 * @param {string|string[]} path - The keys from `uns` down (`'neighbors'`, `['neighbors', 'params']`,
 *   or `'neighbors/params'`)
 * @param {{modality?: string|null, signal?: AbortSignal|null}} [options] - `modality`: the `uns` of
 *   that modality of a store of several
 * @returns {Promise<unknown>}
 */
export function readUns(reader, path, { modality = null, signal = null } = {}) {
  reader._ensureOpen();
  const keys = (Array.isArray(path) ? path : String(path).split('/')).map(String);
  if (keys.length === 0 || keys.some(key => key.length === 0)) throw new TypeError('An uns element is named by its keys, from uns down.');
  if (modality !== null) reader._splitModality(`mod/${modality}`);
  const below = modality === null ? 'uns' : `mod/${modality}/uns`;
  const label = `${modality === null ? '' : `${modality}: `}uns${keys.map(key => `['${key}']`).join('')}`;
  return reader._track('field', label, async readOptions => {
    const generation = reader._generation;
    await reader._ready([`${below}/${keys.join('/')}`], readOptions);
    let node = child(reader._fullRoot, below);
    for (const key of keys) node = isGroup(node) ? child(node, key) : null;
    if (node === null || node === undefined) return null;
    const value = await unsValue(node, reader._format, label, readOptions);
    reader._assertGeneration(generation, `reading ${label}`);
    return value;
  }, signal);
}
