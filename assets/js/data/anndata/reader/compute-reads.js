/**
 * What a computation reads of the open dataset: the cells it runs on (a
 * scope), a latent space's rows, an obs column's codes or values, a var
 * column's flags, the gene families of a gene axis, a neighbor graph in
 * rows, and an `uns` record; what a plan sizes a run by before any of them
 * (the genes a var column marks, the cells a modality measured, the keys a
 * group stores); and what the file stores of a trajectory that a
 * computation or the page reads first (a graph of groups, a root, whether
 * a stored element is a result's). Each array goes to the computation over a port it
 * crosses in pieces (an `ArrayHandoff`, `numerics/engine/handoff.js`), so
 * neither the page nor this reader ever holds one whole.
 *
 * A **scope** is the cells a computation runs on: ascending original
 * positions, or every cell. Its rows (scope rows) are those cells in that
 * order, whichever cells are open and whatever order the file stores them
 * in: everything here is read from the store as stored (`_fullRoot`), at
 * the file rows of the scope's cells (`scopeRows`), and put at its scope
 * row; a computed column, latent space or graph whose result holds every
 * cell of the scope is read on that result's own rows instead
 * (`elementRows`). A scope is named by the digest of its cells, and the
 * reader is who names one and finds its cells (`reader/mounted.js`
 * `_noteScope`, `_scopeCells`: the dataset's computed store keeps them while
 * the dataset is open and across visits beside the first result computed on
 * them; the reader holds them only for its mounted elements). A read here
 * holds a scope's cells for as long as it runs, counted with what else it
 * holds.
 *
 * - `defineScope(reader, cells)`: the digest and count of a scope;
 *   `scopeCells(reader, digest)`: the cells of a scope named here or on an
 *   earlier visit (what a session file carries of it);
 * - `fillObsmRows(reader, key, options)`: rows of a dense `obsm` array,
 *   read in the store's order, each put at its scope row;
 * - `fillObsValues(reader, key, options)`: an obs column at the scope's
 *   cells, as a categorical's codes or as numbers;
 * - `fillVarFlags(reader, key, options)`, `varFlagCount`: a boolean var
 *   column of a gene axis, and how many genes it marks;
 * - `fillVarmRows(reader, key, options)`: a dense `varm` array of a gene
 *   axis whole, a row a gene (a decomposition's loadings);
 * - `fillGeneFamilies(reader, options)`: the gene families each gene of an
 *   axis is of, by its name;
 * - `cellBarcodes(reader)`: the code of the barcode in each cell's name,
 *   by which the file of its capture's droplets is known to be its own;
 * - `modalityCells(reader, name)`: the cells a modality measured;
 *   `storedKeys(reader, slot, options)`: the keys a group of the file
 *   holds;
 * - `storedReadBytes(reader, refs, options)`: what reads of the file's
 *   elements fetch from its store;
 * - `graphReadAhead(reader)`, `graphShape(reader, key, options)`,
 *   `fillGraph(reader, key, options)`: an `obsp` graph among the scope's
 *   cells, in rows (`indptr`, `indices`, `data`), through the one check of a
 *   graph (`connectivity-edges.js`), read line by line (`graph-lines.js`) as
 *   the drawn edges are, its lines read ahead as far as the plan of the
 *   run judged the link (`graphReadAhead`, handed to the other two);
 * - `readUns(reader, path, options)`: an `uns` record with its arrays;
 * - `listAbstractions(reader)`, `readPaga(reader, key, options)`: the
 *   graphs of groups `uns` holds (PAGA, told by their shape), listed from
 *   their metadata, and one read whole as edges (`../paga-record.js`);
 * - `storedRoot(reader, options)`: the root a file stores for a
 *   pseudotime (scanpy's `uns['iroot']`), as a cell;
 * - `storedElementFits(reader, ref, structure)`: whether an element the
 *   file stores is the shape a result's role is, so a computation reads it
 *   before making its own.
 *
 * Functions of the reader, not a method group: `reader` is the
 * `AnnDataReader` of the open dataset. The reader worker calls each from
 * one line of its method table. `scopeRows` is the scope rule every read
 * in scope space shares (the matrix pass's too): the reads of one scope
 * under way at once share its rows (`holdRows`). A long call takes a
 * signal, reads under one activity of the job that asked (`owner`), yields
 * to what the page waits for between pieces
 * (`AnnDataReader.yieldToForeground`), and counts what it holds in the
 * working set (`memory-budget.js`) while it runs, by the one rule of what a
 * fill holds (`fill-held.js`), which a price adds beside the chain's arena;
 * the rows it shares are counted once, under a part of their own
 * (`compute read scope rows <n>`).
 *
 * @module data/anndata/reader/compute-reads
 */

import { barcodeOf } from '../../barcodes.js';
import { createCellIdentity } from '../../cell-identity.js';
import { directedCsrFromLines, symmetricCsrFromLines } from '../../connectivity-edges.js';
import { requireObspKey } from '../../data-mapping-candidates.js';
import { openTarget } from '../../kept/handoff.js';
import { setWorkingSet } from '../../memory-budget.js';
import { allocateTypedArray } from '../../../utils/large-arrays.js';
import { isArrayNode, isGroup } from '../../../formats/store.js';
import { handoffType, pieceLength } from '../../../numerics/engine/handoff.js';
import { SharedWork, awaitWithSignal, throwIfAborted } from '../../../utils/abort.js';
import { setOwnDataProperty } from '../../../utils/exact-record.js';
import { formatCountOf } from '../../../utils/format-units.js';
import { decodeAnnDataBoolean } from '../../anndata-value-kinds.js';
import { categoryCount, nullableContract, readBooleanColumn, readCategories, readText, resolveCategoricalColumn, validateCodes } from '../dataframe.js';
import { elementGroupPath, elementPath, slotOf } from '../element-slots.js';
import { ABSTRACTION_MEMBERS, abstractionProblem, isAbstraction, pagaAligned, pagaRecord } from '../paga-record.js';
import { varAxisRoute } from '../var-axes.js';
import { IN_PLACE_RECORD, writtenInPlace } from '../write/in-place.js';
import { AnnDataFormatError, attributeValue, child, elementBytes, encodingType, textArrayOf, validateDataFrame, validateOneDimensional, valueKind } from '../elements.js';
import { GRAPH_PIECE_ELEMENTS, decodedValueBytes, fillHeldBytes, graphAskedBytes, graphFillMostBytes, graphLinesHeldBytes } from './fill-held.js';
import { graphLinesOn, storedGraph } from '../graph-lines.js';
import { sparseContract } from '../sparse.js';
import { asNumbers, keptRowSpan, keptRowsReadOf, readIntegers, readKeptRows, readNumbers, readRowsInStoreOrder, readStored, slabRowCount, stores64BitIntegers } from '../values.js';
import { CellRows } from '../views/cell-subset.js';
import { RESULT_GATHER } from '../views/mounted.js';
import { cellMapOf } from '../views/modalities.js';
import { frameIndex, rowWindowArray } from '../views/view-nodes.js';
import { ContractError } from '../../../utils/errors.js';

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
  if (typeof digest !== 'string' || digest === '') throw new ContractError('scope-digest', 'A scope is named by the digest of its cells.');
  const cells = await reader._scopeCells({ digest }, { orNull: true });
  if (cells === undefined) return null;
  // The cells the reader holds for a mounted element stay its own.
  return reader._scopes.get(digest)?.cells === cells ? cells.slice() : cells;
}

/**
 * @typedef {Object} ScopedRows - Rows a read holds until it lets go of them (`release`, once it ends however it ends)
 * @property {number} n - The scope's cells
 * @property {number} nRows - The rows of what is read
 * @property {CellRows|null} rows - The row of each scope row, with the lookups the reads make of them; null where the
 *   scope's rows are those rows, in order
 * @property {() => void} release
 */

/**
 * The rows the reads under way share, by reader and by what they are rows
 * of (`holdRows`' key): the work that makes them, the reads that hold them
 * and their part of the working set.
 * @type {WeakMap<AnnDataReader, Map<string, {work: SharedWork, holders: number, part: string, released: boolean}>>}
 */
const sharedRows = new WeakMap();

/**
 * Hold the rows `key` names: those a read under way holds, else made now by
 * `make(signal, onHeld)` (`onHeld(bytes)`: told what they hold as their
 * lookups are made). The reads of one scope that run at once (the fills of
 * a step, which a run asks for together, and its pass) then make its rows
 * and their lookups once and count them once, under a part of their own,
 * until the last of them lets go. Each read waits for them with its own
 * signal; their making stops once no read waits for it.
 *
 * @template T
 * @param {AnnDataReader} reader
 * @param {string} key
 * @param {(signal: AbortSignal, onHeld: (bytes: number) => void) => Promise<T>} make
 * @param {Object} readOptions
 * @returns {Promise<{made: T, release: () => void}>}
 */
async function holdRows(reader, key, make, readOptions) {
  let byKey = sharedRows.get(reader);
  if (byKey === undefined) sharedRows.set(reader, byKey = new Map());
  let entry = byKey.get(key);
  if (entry === undefined || entry.work.abandoned) {
    const part = `compute read scope rows ${++calls}`;
    const made = { work: /** @type {SharedWork} */ (/** @type {unknown} */ (null)), holders: 0, part, released: false };
    made.work = new SharedWork(signal => make(signal, bytes => { if (!made.released) setWorkingSet(part, bytes); }));
    byKey.set(key, made);
    entry = made;
  }
  const held = entry;
  held.holders++;
  let holding = true;
  const release = () => {
    if (!holding) return;
    holding = false;
    if (--held.holders > 0) return;
    held.released = true;
    if (byKey.get(key) === held) byKey.delete(key);
    setWorkingSet(held.part, 0);
  };
  try {
    return { made: await held.work.join(readOptions.signal ?? null), release };
  } catch (error) {
    release();
    throw error;
  }
}

/**
 * The rows of the store a scope's cells are in: `rows`, the file row of
 * each scope row (`CellRows`, with the lookups a read in the store's order
 * makes of them), or null where the scope's rows are the store's rows, in
 * order; `n`, the scope's cells; `nRows`, the store's. Shared by the reads
 * of the scope under way (`holdRows`), counted apart from each.
 *
 * @param {AnnDataReader} reader
 * @param {string|null} scope - A scope's digest (`defineScope`); null: every cell
 * @param {Object} readOptions
 * @param {Uint32Array|null} [given] - The cells of a scope no digest names here (a price's, `defineScope` not told of
 *   them), as ascending original positions: their rows are this read's alone
 * @returns {Promise<ScopedRows>}
 */
export async function scopeRows(reader, scope, readOptions, given = null) {
  const named = given === null ? `stored\u0000${scope ?? ''}` : `given\u0000${++calls}`;
  const { made, release } = await holdRows(reader, `${reader._generation}\u0000${named}`, async (signal, onHeld) => {
    const nRows = datasetCells(reader);
    const cells = given ?? await reader._scopeCells({ digest: scope });
    const originals = await reader._originalsOfStoredRows({ signal });
    if (originals === null) {
      // A file in its own order: a scope's cells are its file rows, ascending.
      return { n: cells?.length ?? nRows, nRows, rows: cells === null ? null : new CellRows(cells, nRows, { onHeld: heldBeside(reader, scope, cells, onHeld) }) };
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
  }, readOptions);
  return { ...made, release };
}

/**
 * The stored rows of `cells` (ascending original positions), ascending:
 * the rows `scopeRows` reads them at, so what a share of them reads is
 * counted at the rows it reads. A file in its own order stores each cell
 * at its position; a priority-ordered file stores the cells in priority
 * order, each at the row its original position is held by.
 *
 * @param {AnnDataReader} reader
 * @param {Uint32Array} cells
 * @param {{signal?: AbortSignal|null}} readOptions
 * @returns {Promise<Uint32Array>}
 */
export async function storedRowsOf(reader, cells, readOptions) {
  const originals = await reader._originalsOfStoredRows({ signal: readOptions.signal ?? null });
  if (originals === null) return cells;
  const at = createCellIdentity({ nObs: originals.length, kept: cells }).openPositionsOf(originals);
  const rows = allocateTypedArray(Uint32Array, cells.length, 'The stored rows of a scope');
  let count = 0;
  for (let row = 0; row < at.length; row++) if (at[row] >= 0) rows[count++] = row;
  return rows;
}

/**
 * What rows made of `kept` tell `onHeld` they hold: all of it, but the
 * scope's cells where `kept` is the array of them the reader holds for a
 * mounted element (`reader/mounted.js`), which is counted where it holds
 * them.
 */
function heldBeside(reader, scope, kept, onHeld) {
  const shared = scope !== null && reader._scopes.get(scope)?.cells === kept ? kept.byteLength : 0;
  return shared === 0 ? onHeld : bytes => onHeld(bytes - shared);
}

/**
 * The rows a computation reads the `obs` column, `obsm` array or `obsp`
 * graph `key` at: `root`, which holds it at its path, and its rows as
 * `scopeRead` (a graph's lines, `graphLinesOn`) takes them, held until the
 * read lets go of them (`ScopedRows`). A computed
 * element whose result's scope holds every cell of the read's scope is
 * read on its result's own rows (`reader._ownRows`), each scope cell at its
 * row there, ascending: on its own scope that is every row in order,
 * nothing looked up, and a scope of fewer cells reads some of those rows,
 * ascending. Anything else is read on the store's rows as the dataset
 * presents it (`scopeRows`): a stored element, and a computed one the scope
 * reaches outside its result's cells, which its presented node fills with
 * what a cell outside a scope holds (`views/mounted.js`). Presented on a
 * priority-ordered file's rows, a computed element would be gathered onto
 * the stored rows and scattered back to the scope's (measured:
 * developer doc 40, the reader's mounted view).
 *
 * @param {AnnDataReader} reader
 * @param {'obs'|'obsm'|'obsp'} slot
 * @param {string} key
 * @param {string|null} scope - A scope's digest; null: every cell
 * @param {Object} readOptions
 * @returns {Promise<{root: Object, scoped: ScopedRows & {gather?: {mergeGapBytes: () => number, chunks: null}}}>}
 *   `scoped.gather`: what a read of some of the result's rows merges gaps by (`views/mounted.js` `RESULT_GATHER`)
 */
async function elementRows(reader, slot, key, scope, readOptions) {
  const own = reader._ownRows(slot, key);
  if (own !== null) {
    const nOwn = own.cells?.length ?? datasetCells(reader);
    if ((scope ?? '') === own.scope) return { root: own.root, scoped: { n: nOwn, nRows: nOwn, rows: null, gather: RESULT_GATHER, release: () => {} } };
    // The rows among a result's own cells, shared by the reads of the scope from that result's elements.
    const { made, release } = await holdRows(reader, `${reader._generation}\u0000own\u0000${own.scope}\u0000${scope ?? ''}`, async (_signal, onHeld) => {
      const cells = await reader._scopeCells({ digest: scope });
      const at = cells === null ? null : rowsAmong(cells, own.cells);
      return at === null ? null : { n: cells.length, nRows: nOwn, rows: new CellRows(at, nOwn, { onHeld: heldBeside(reader, scope, at, onHeld) }) };
    }, readOptions);
    if (made !== null) return { root: own.root, scoped: { ...made, gather: RESULT_GATHER, release } };
    release();
  }
  return { root: reader._fullRoot, scoped: await scopeRows(reader, scope, readOptions) };
}

/**
 * The row of each of `cells` among `among` (both ascending original
 * positions; `among` null: every cell, each at its own position), or null
 * when one of `cells` is not among them.
 *
 * @param {Uint32Array} cells
 * @param {Uint32Array|null} among
 * @returns {Uint32Array|null}
 */
function rowsAmong(cells, among) {
  if (among === null) return cells;
  const rows = allocateTypedArray(Uint32Array, cells.length, 'Scope rows');
  let at = 0;
  for (let i = 0; i < cells.length; i++) {
    while (at < among.length && among[at] < cells[i]) at++;
    if (at === among.length || among[at] !== cells[i]) return null;
    rows[i] = at;
  }
  return rows;
}

/**
 * A computation's read of the rows of a one-dimensional or two-dimensional
 * array at a scope's cells, a slab at a time as the store reads them
 * fastest: through the scope's rows ascending in the file, the array
 * itself where they are every row of it, else its rows alone, read by runs
 * where the store reads them so, or the stretches of it that hold them
 * (`values.js` `readKeptRows`), so a share of the cells holds no more than
 * every cell does (`fill-held.js`).
 *
 * - `slabs()`: each slab's `values` (`columns` of each row), how many rows
 *   it holds and where they are (`runs`, `values.js`
 *   `readRowsInStoreOrder`);
 * - `rows`: the rows it reads, the scope's cells;
 * - `scopeRowOf`: the scope row of each row read, where the rows read are
 *   not the scope's in order (null where they are);
 * - `held`: what reading it holds (`fill-held.js` `FillRead`), each slab
 *   read as numbers too where `numbers` says the fill reads it so
 *   (`values.js` `asNumbers`).
 *
 * @param {AnnDataReader} reader
 * @param {Object} array - An array node of `_fullRoot`, one row a stored row
 * @param {{n: number, nRows: number, rows: CellRows|null, gather?: {mergeGapBytes: () => number}|null}} scoped - `scopeRows`, or
 *   `elementRows`' (with what a read of its result's rows merges gaps by)
 * @param {Object} readOptions
 * @param {{columns?: [number, number]|null, numbers?: boolean}} [read] - `columns`: of a two-dimensional array, those
 *   read; `numbers`: each slab is read as numbers
 * @returns {{slabs: () => AsyncGenerator<{values: any, count: number, runs: import('../values.js').SlabRuns}>, rows: number,
 *   scopeRowOf: Uint32Array|null, held: import('./fill-held.js').FillRead}}
 */
function scopeRead(reader, array, { n, nRows, rows, gather = null }, readOptions, { columns = null, numbers = false } = {}) {
  const ascending = rows === null ? null : rows.ascending();
  const share = rows !== null && n !== nRows;
  let width = 1;
  if (columns !== null) width = columns[1] - columns[0];
  else for (const extent of array.shape.slice(1)) width *= extent;
  const rowBytes = width * elementBytes(array);
  const mergeGapBytes = gather?.mergeGapBytes ?? (() => reader._mergeGapBytes());
  // A share holds the rows its read reads (`readKeptRows`: its own by runs, or the stretches that hold them), in slabs.
  const readRows = share ? keptRowsReadOf(array, ascending.kept, { columns, mergeGapBytes }) : nRows;
  return {
    rows: n,
    scopeRowOf: rows === null || ascending === rows ? null : rows.byRow().order,
    held: { bytes: readRows * rowBytes, rowBytes, wide: numbers && stores64BitIntegers(array) },
    async *slabs() {
      const slabs = share
        ? readKeptRows(array, ascending.kept, { ...readOptions, columns, mergeGapBytes })
        : readRowsInStoreOrder(array, 0, n, { ...readOptions, columns });
      for await (const { values, runs } of slabs) yield { values, count: slabRowCount(runs), runs };
    },
  };
}

/** The run of a slab's `runs` (`readRowsInStoreOrder`) that holds value row `i`. */
function runHolding(runs, i) {
  let low = 0;
  let high = runs.count - 1;
  while (low < high) {
    const middle = (low + high + 1) >>> 1;
    if (runs.offsets[middle] <= i) low = middle;
    else high = middle - 1;
  }
  return low;
}

/**
 * Call `visit(i, scopeRow)` for each value row `[from, to)` of a slab
 * (`runs`), in order: the row read, through `scopeRowOf` where the rows read
 * are not the scope's in order.
 *
 * @param {import('../values.js').SlabRuns} runs
 * @param {Uint32Array|null} scopeRowOf
 * @param {number} from
 * @param {number} to
 * @param {(i: number, scopeRow: number) => void} visit
 */
function eachScopeRow(runs, scopeRowOf, from, to, visit) {
  if (runs.rows !== undefined) {
    for (let i = from; i < to; i++) visit(i, scopeRowOf === null ? runs.rows[i] : scopeRowOf[runs.rows[i]]);
    return;
  }
  for (let r = runHolding(runs, from); r < runs.count && runs.offsets[r] < to; r++) {
    const shift = runs.starts[r] - runs.offsets[r];
    for (let i = Math.max(from, runs.offsets[r]); i < Math.min(to, runs.offsets[r + 1]); i++) visit(i, scopeRowOf === null ? shift + i : scopeRowOf[shift + i]);
  }
}

/**
 * The scope row of value row `from` of a slab where its rows `[from, to)`
 * are consecutive scope rows (the rows read are the scope's in order, one
 * run of them); else -1.
 */
function consecutiveFrom(runs, scopeRowOf, from, to) {
  if (scopeRowOf !== null || runs.rows !== undefined) return -1;
  const r = runHolding(runs, from);
  const shift = runs.starts[r] - runs.offsets[r];
  for (let k = r + 1; k < runs.count && runs.offsets[k] < to; k++) if (runs.starts[k] - runs.offsets[k] !== shift) return -1;
  return shift + from;
}

/**
 * Hand the slabs of a read (`scopeRead`) to a computation's array, a piece
 * at a time: pieces of `pieceLength` rows, filled from one slab or from
 * several (a share's slabs may be a few rows each), so no more than the
 * pieces under way exist beside the target (`fill-held.js`). A piece of
 * consecutive scope rows carries its offset, and one of rows in another
 * order the scope row of each of its rows (an array of its own, given with
 * it). `blockOf(values, rows)` is a slab's values as numbers, once a slab;
 * `copyRows(block, from, to, piece, at)` copies its rows `[from, to)` into
 * the piece from its row `at`, as the target's type; `seen(piece, rows,
 * from)` is told each piece before it is written, the scope row of its row
 * `i` being `rows[i]`, or `from + i` where `rows` is null.
 *
 * @param {AnnDataReader} reader
 * @param {ReturnType<typeof scopeRead>} read
 * @param {{out: ReturnType<typeof openTarget>, width: number, Type: any, label: string, generation: number, signal: AbortSignal|null,
 *   blockOf?: (values: any, rows: number) => any, copyRows: (block: any, from: number, to: number, piece: any, at: number) => void,
 *   seen?: (piece: any, rows: Uint32Array|null, from: number) => void}} into
 */
async function handScopeRows(reader, read, { out, width, Type, label, generation, signal, blockOf = values => values, copyRows, seen = () => {} }) {
  const pieceRows = pieceLength(Type, width) / width;
  /** The piece being filled: its rows, those filled, and its scope rows (`from` while they are consecutive). */
  let piece = null;
  let size = 0;
  let filled = 0;
  let from = 0;
  /** @type {Uint32Array|null} */
  let rows = null;
  let handed = 0;
  for await (const { values, count, runs } of read.slabs()) {
    reader._assertGeneration(generation, `reading ${label}`);
    const block = blockOf(values, count);
    for (let first = 0; first < count;) {
      if (piece === null) {
        size = Math.min(pieceRows, read.rows - handed);
        if (size <= 0) throw Object.assign(new Error(`${label}: more rows were read than the ${read.rows} asked for`), { code: 'read-more-rows' });
        piece = allocateTypedArray(Type, size * width, label);
        filled = 0;
        rows = null;
      }
      const end = Math.min(count, first + size - filled);
      copyRows(block, first, end, piece, filled);
      const consecutive = rows === null ? consecutiveFrom(runs, read.scopeRowOf, first, end) : -1;
      if (consecutive >= 0 && (filled === 0 || consecutive === from + filled)) {
        if (filled === 0) from = consecutive;
      } else {
        if (rows === null) {
          rows = allocateTypedArray(Uint32Array, size, 'Scope rows');
          for (let i = 0; i < filled; i++) rows[i] = from + i;
        }
        const named = rows;
        const at = filled - first;
        eachScopeRow(runs, read.scopeRowOf, first, end, (i, scopeRow) => { named[at + i] = scopeRow; });
      }
      filled += end - first;
      first = end;
      if (filled < size) continue;
      seen(piece, rows, from);
      if (rows === null) await out.write(from * width, piece, { give: true });
      else await out.writeRows(rows, piece, { give: true });
      handed += size;
      piece = null;
      await reader.yieldToForeground();
      throwIfAborted(signal);
    }
  }
  if (handed !== read.rows || piece !== null) throw Object.assign(new Error(`${label}: ${handed} of ${formatCountOf(read.rows, 'row')} were read`), { code: 'read-fewer-rows' });
}

/** What a piece handed over in rows (`handScopeRows`) holds, a row of `width` elements of `Type` (`fill-held.js` `FillHanded`). */
function handedRows(n, width, Type, read) {
  return { rows: n, rowBytes: width * Type.BYTES_PER_ELEMENT, carriesRows: read.scopeRowOf !== null };
}

/**
 * Fill a computation's array with rows of `obsm[key]`: the scope's cells,
 * each at its scope row, columns `[from, to)`, as the target's float type
 * (a stored value rounded to it as numpy's `astype` rounds).
 *
 * The rows are read in the order the store reads them fastest and handed
 * over a piece at a time (`handScopeRows`).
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
  if (Type !== Float32Array && Type !== Float64Array) throw new ContractError('handoff-type', `${label} is handed to a computation as float32 or float64 values, not as '${target.type}'.`);
  return reader._track('embedding', `${label} for a computation`, async readOptions => {
    const generation = reader._generation;
    const part = `compute read ${++calls}`;
    /** What it holds besides the scope's rows it shares (`fillHeldBytes`): once it reads, its slabs and the pieces under way. */
    let parts = {};
    const count = () => setWorkingSet(part, fillHeldBytes(parts));
    let release = () => {};
    try {
      await reader._ready([`obsm/${key}`], readOptions);
      const { root, scoped } = await elementRows(reader, 'obsm', key, scope, readOptions);
      ({ release } = scoped);
      const { n, nRows } = scoped;
      const { array, shape, width: stored } = reader._obsmArray(key, { root, rows: nRows });
      const [from, to] = columns ?? [0, stored];
      if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 0 || to <= from || to > stored) {
        throw Object.assign(new RangeError(`${label} has ${formatCountOf(stored, 'column')}: columns [${String(from)}, ${String(to)}) are not a range of them.`), { code: 'embedding-columns-range' });
      }
      const width = to - from;
      if (target.length !== n * width || (target.row ?? 1) !== width) {
        throw Object.assign(new RangeError(`${label} fills ${formatCountOf(n, 'row')} of ${formatCountOf(width, 'value')}; the array given holds ${formatCountOf(target.length, 'value')} in rows of ${target.row ?? 1}.`), { code: 'handoff-length' });
      }
      let nonFinite = new Uint32Array(64);
      let found = 0;
      const read = scopeRead(reader, array, scoped, readOptions, { columns: shape.length === 1 ? null : [from, to], numbers: true });
      parts = { read: read.held, handed: handedRows(n, width, Type, read) };
      count();
      const out = openTarget(target, signal);
      try {
        await handScopeRows(reader, read, {
          out, width, Type, label, generation, signal,
          blockOf(values, rows) {
            const block = /** @type {any} */ (asNumbers(values, label));
            if (block.length !== rows * width) throw Object.assign(new Error(`${label} payload length does not match its metadata`), { code: 'payload-length' });
            return block;
          },
          copyRows(block, first, end, piece, at) {
            piece.set(block.subarray(first * width, end * width), at * width);
          },
          seen(piece, scopeRows, from) {
            const rows = piece.length / width;
            for (let i = 0; i < rows; i++) {
              const at = i * width;
              for (let j = 0; j < width; j++) {
                // A value minus itself is 0 only where it is finite.
                if (piece[at + j] - piece[at + j] === 0) continue;
                if (found === nonFinite.length) {
                  const grown = allocateTypedArray(Uint32Array, 2 * found, 'Rows that are not finite');
                  grown.set(nonFinite);
                  nonFinite = grown;
                }
                nonFinite[found++] = scopeRows === null ? from + i : scopeRows[i];
                break;
              }
            }
          },
        });
        await out.end(n * width);
      } catch (error) {
        out.close();
        throw error;
      }
      reader._assertGeneration(generation, `reading ${label}`);
      return { rows: n, width, nonFinite: nonFinite.slice(0, found).sort() };
    } finally {
      release();
      setWorkingSet(part, 0);
    }
  }, signal, owner);
}

/** The value kinds of an obs column a computation reads as numbers (a boolean as 0 or 1). */
const NUMBER_KINDS = Object.freeze(['float', 'int', 'uint', 'bool']);

/** The most gene families one fill holds: a bit each of one byte a gene. */
const FAMILY_BITS = 8;

/** The range of an `i32` value. */
const INT32_LEAST = -0x80000000;
const INT32_MOST = 0x7fffffff;

/**
 * Fill a computation's array with an obs column at the scope's cells, each
 * at its scope row, the column as the dataset presents it: one the file
 * stores, a computed one, a modality's under `<modality>:<key>` (each cell
 * the modality did not measure missing).
 *
 * - `as: 'codes'`: a categorical's codes (`i32`), -1 where a cell has no
 *   category, with its categories as text; any other column is refused,
 *   since it does not group the cells.
 * - `as: 'values'`: its numbers, as the target's type: `f32` or `f64` (a
 *   missing value, a nullable column's masked one, is NaN), or `i32` for a
 *   column of whole numbers no cell lacks. A categorical, a text column and
 *   a value no `i32` holds are refused.
 *
 * `missing` counts the scope's cells with no value (a code of -1, a NaN):
 * counted, never refused; the computation says what it does with them.
 *
 * @param {AnnDataReader} reader
 * @param {string} key - The obs key as the dataset presents it
 * @param {{scope?: string|null, target: ArrayHandoff, as: 'codes'|'values', signal?: AbortSignal|null, owner?: string|null}} options
 * @returns {Promise<{rows: number, missing: number, categories?: string[]}>}
 */
export function fillObsValues(reader, key, { scope = null, target, as, signal = null, owner = null }) {
  reader._ensureOpen();
  const label = `obs['${key}']`;
  if (as !== 'codes' && as !== 'values') throw new ContractError('obs-read-as', `${label} is read as its codes or as its values, not as '${String(as)}'.`);
  const Type = handoffType(target);
  if (as === 'codes' ? Type !== Int32Array : Type !== Float32Array && Type !== Float64Array && Type !== Int32Array) {
    throw new ContractError('handoff-type', `${label} is handed to a computation ${as === 'codes' ? 'as int32 codes' : 'as float32, float64 or int32 values'}, not as '${target.type}'.`);
  }
  return reader._track('field', `${label} for a computation`, async readOptions => {
    const generation = reader._generation;
    const part = `compute read ${++calls}`;
    /** What it holds besides the scope's rows it shares (`fillHeldBytes`): a nullable column's mask, the slabs it reads, the pieces under way. */
    let parts = {};
    const count = () => setWorkingSet(part, fillHeldBytes(parts));
    let release = () => {};
    try {
      const presented = child(reader._fullRoot, 'obs');
      if (!isGroup(presented) || !presented.has(key)) throw Object.assign(new Error(`Obs field '${key}' not found`), { code: 'obs-field-not-found' });
      const { root, scoped } = await elementRows(reader, 'obs', key, scope, readOptions);
      ({ release } = scoped);
      const obs = child(root, 'obs');
      await obs.load([key], readOptions);
      const { n, nRows } = scoped;
      if (target.length !== n || (target.row ?? 1) !== 1) {
        throw Object.assign(new RangeError(`${label} fills ${formatCountOf(n, 'value')}, one a cell; the array given holds ${formatCountOf(target.length, 'value')} in rows of ${target.row ?? 1}.`), { code: 'handoff-length' });
      }
      const format = reader._format;
      const categorical = resolveCategoricalColumn(obs, key, format);
      const item = obs.get(key);
      const declared = isGroup(item) ? encodingType(item) : null;
      let missing = 0;
      const out = openTarget(target, signal);
      const hand = (array, each) => {
        const read = scopeRead(reader, array, scoped, readOptions, { numbers: each.blockOf !== undefined });
        parts = { mask: parts.mask, read: read.held, handed: handedRows(n, 1, Type, read) };
        count();
        return handScopeRows(reader, read, { out, width: 1, Type, label, generation, signal, ...each });
      };
      try {
        if (as === 'codes') {
          if (categorical === null) throw new ContractError('obs-not-categorical', `${label} is not categorical: it does not group the cells.`);
          const categories = (await readCategories(categorical.categories, key, format, readOptions)).map(String);
          validateCodes(categorical.codes, key, format, nRows);
          await hand(categorical.codes, { copyRows(values, first, end, piece, at) {
            for (let i = first; i < end; i++) {
              const code = Number(values[i]);
              if (!Number.isInteger(code) || code < -1 || code >= categories.length) {
                throw new AnnDataFormatError('anndata-code-range', `Categorical code ${code} for '${key}' is outside missing-or-category bounds`);
              }
              piece[at + i - first] = code;
              if (code === -1) missing++;
            }
          } });
          await out.end(n);
          reader._assertGeneration(generation, `reading ${label}`);
          return { rows: n, missing, categories };
        }
        if (categorical !== null) throw new ContractError('obs-categorical', `${label} is categorical: it holds no numbers.`);
        let valuesArray = item;
        /** @type {Uint8Array|null} The scope rows a nullable column leaves missing, 1 where masked. */
        let masked = null;
        if (declared !== null) {
          if (declared !== 'nullable-integer' && declared !== 'nullable-boolean') throw new ContractError('obs-text', `${label} holds text, not numbers.`);
          const contract = nullableContract(item, key, declared, format, nRows);
          valuesArray = contract.valuesArray;
          const mask = allocateTypedArray(Uint8Array, n, `${label} mask`);
          masked = mask;
          const read = scopeRead(reader, contract.maskArray, scoped, readOptions);
          parts = { mask: mask.byteLength, read: read.held };
          count();
          for await (const { values, count: rows, runs } of read.slabs()) {
            eachScopeRow(runs, read.scopeRowOf, 0, rows, (i, scopeRow) => {
              if (decodeAnnDataBoolean(values[i], `Nullable mask for '${key}' must contain only boolean values`)) mask[scopeRow] = 1;
            });
            await reader.yieldToForeground();
            throwIfAborted(signal);
          }
        } else {
          validateOneDimensional(item, format, label, nRows);
        }
        const kind = valueKind(valuesArray);
        if (!NUMBER_KINDS.includes(kind)) throw new ContractError('obs-not-numeric', `${label} holds ${kind} values, not numbers.`);
        const whole = Type === Int32Array;
        if (whole && kind === 'float') throw new ContractError('obs-fractional', `${label} holds fractional numbers; it is handed over as float32 or float64.`);
        await hand(valuesArray, { blockOf: values => asNumbers(values, label), copyRows(block, first, end, piece, at) {
          for (let i = first; i < end; i++) {
            const value = kind === 'bool' ? (decodeAnnDataBoolean(block[i], `${label} must contain only boolean values`) ? 1 : 0) : block[i];
            // A whole number past int32's range is refused, never wrapped.
            if (whole && (value < INT32_LEAST || value > INT32_MOST)) throw Object.assign(new RangeError(`${label} holds ${value}, which an int32 array does not hold: it is handed over as float64.`), { code: 'obs-value-beyond-int32' });
            piece[at + i - first] = value;
          }
        }, seen(piece, scopeRows, from) {
          for (let i = 0; i < piece.length; i++) {
            const isMasked = masked !== null && masked[scopeRows === null ? from + i : scopeRows[i]] === 1;
            if (whole) {
              if (isMasked) throw Object.assign(new RangeError(`${label} has cells with no value, and an int32 array cannot say so: it is handed over as float32 or float64.`), { code: 'obs-missing-in-int32' });
              continue;
            }
            if (isMasked) piece[i] = Number.NaN;
            // A value minus itself is 0 only where it is finite: NaN and the infinities are no value.
            if (piece[i] - piece[i] !== 0) missing++;
          }
        } });
        await out.end(n);
        reader._assertGeneration(generation, `reading ${label}`);
        return { rows: n, missing };
      } catch (error) {
        out.close();
        throw error;
      }
    } finally {
      release();
      setWorkingSet(part, 0);
    }
  }, signal, owner);
}

/** One boolean var column of a gene axis, read whole: a flag a gene, 1 where true (`dataframe.js` `readBooleanColumn`). */
async function varFlagsOf(reader, key, modality, axis, readOptions) {
  const { frame, label } = reader._varAxis(varAxisRoute(modality, axis));
  const what = `${label}['${key}']`;
  if (!isGroup(frame) || !frame.has(key)) throw Object.assign(new Error(`${what} does not exist in this file`), { code: 'var-column-missing' });
  await frame.load([key], readOptions);
  return { what, flags: await readBooleanColumn(frame, key, reader._format, what, null, readOptions) };
}

/**
 * How many genes a boolean var column marks: of the gene axis `axis`
 * (`var`, or `raw` for `raw.X`'s), of `modality`'s own in a dataset of
 * several. What a plan sizes a gene selection by, with no array handed
 * over. A column that is not true/false is refused.
 *
 * @param {AnnDataReader} reader
 * @param {string} key
 * @param {{modality?: string|null, axis?: 'var'|'raw', signal?: AbortSignal|null}} [options]
 * @returns {Promise<number>}
 */
export function varFlagCount(reader, key, { modality = null, axis = 'var', signal = null } = {}) {
  reader._ensureOpen();
  return reader._track('names', `the genes var['${key}'] marks`, async readOptions => {
    const generation = reader._generation;
    const { what, flags } = await varFlagsOf(reader, key, modality, axis, readOptions);
    reader._assertGeneration(generation, `reading ${what}`);
    let trues = 0;
    for (let gene = 0; gene < flags.length; gene++) trues += flags[gene];
    return trues;
  }, signal);
}

/** Write `values` into a computation's array a piece at a time (`openTarget`), stopping with `signal` between pieces. */
async function handWhole(reader, target, values, signal) {
  const out = openTarget(target, signal);
  try {
    const piece = pieceLength(handoffType(target), 1);
    for (let offset = 0; offset < values.length; offset += piece) {
      await out.write(offset, values.slice(offset, Math.min(values.length, offset + piece)), { give: true });
      await reader.yieldToForeground();
      throwIfAborted(signal);
    }
    await out.end(values.length);
  } catch (error) {
    out.close();
    throw error;
  }
}

/** A target of one `u8` a gene of an axis of `genes` genes, checked. */
function requireGeneTarget(target, genes, what) {
  if (handoffType(target) !== Uint8Array) throw new ContractError('handoff-type', `${what} is handed to a computation as one u8 a gene, not as '${target.type}'.`);
  if (target.length !== genes || (target.row ?? 1) !== 1) {
    throw Object.assign(new RangeError(`${what} fills ${formatCountOf(genes, 'value')}, one a gene; the array given holds ${formatCountOf(target.length, 'value')} in rows of ${target.row ?? 1}.`), { code: 'handoff-length' });
  }
}

/**
 * Fill a computation's array with a boolean var column: one `u8` a gene of
 * the axis, 1 where it is true (a missing value of a nullable column is not
 * true). A column of a modality's genes is its own (`modality`), one of
 * `raw.X`'s genes `raw`'s (`axis`).
 *
 * @param {AnnDataReader} reader
 * @param {string} key
 * @param {{modality?: string|null, axis?: 'var'|'raw', target: ArrayHandoff, signal?: AbortSignal|null, owner?: string|null}} options
 * @returns {Promise<{genes: number, trues: number}>}
 */
export function fillVarFlags(reader, key, { modality = null, axis = 'var', target, signal = null, owner = null }) {
  reader._ensureOpen();
  return reader._track('names', `var['${key}'] for a computation`, async readOptions => {
    const generation = reader._generation;
    const part = `compute read ${++calls}`;
    try {
      const { what, flags } = await varFlagsOf(reader, key, modality, axis, readOptions);
      setWorkingSet(part, fillHeldBytes({ whole: flags.byteLength, handed: { rows: flags.length, rowBytes: flags.BYTES_PER_ELEMENT } }));
      reader._assertGeneration(generation, `reading ${what}`);
      requireGeneTarget(target, flags.length, what);
      let trues = 0;
      for (let gene = 0; gene < flags.length; gene++) trues += flags[gene];
      await handWhole(reader, target, flags, signal);
      return { genes: flags.length, trues };
    } finally {
      setWorkingSet(part, 0);
    }
  }, signal, owner);
}

/**
 * Fill a computation's array with a dense `varm` array of a gene axis,
 * whole: a row a gene, its columns as stored, in the element type the
 * array takes (a decomposition's loadings: scanpy's `varm['PCs']`, or a
 * computed PCA's mounted on the reader). Of the axis `axis` (`var`, or
 * `raw` for `raw.varm`), of `modality`'s own in a dataset of several.
 *
 * @param {AnnDataReader} reader
 * @param {string} key
 * @param {{modality?: string|null, axis?: 'var'|'raw', target: ArrayHandoff, signal?: AbortSignal|null, owner?: string|null}} options
 * @returns {Promise<{rows: number, columns: number}>}
 */
export function fillVarmRows(reader, key, { modality = null, axis = 'var', target, signal = null, owner = null }) {
  reader._ensureOpen();
  const slot = axis === 'raw' ? 'raw.varm' : 'varm';
  const path = elementPath({ slot, key, modality });
  const label = `${modality === null ? '' : `${modality}: `}${slot}['${key}']`;
  return reader._track('field', `${label} for a computation`, async readOptions => {
    const generation = reader._generation;
    const part = `compute read ${++calls}`;
    try {
      if (modality !== null) reader._splitModality(`mod/${modality}`);
      await reader._ready([path], readOptions);
      let node = reader._fullRoot;
      for (const name of path.split('/')) node = isGroup(node) ? child(node, name) : null;
      if (!isArrayNode(node) || node.shape.length !== 2) throw Object.assign(new Error(`${label} is no dense array of rows in this file`), { code: 'array-not-dense-rows' });
      const [rows, columns] = node.shape;
      if (target.length !== rows * columns || (target.row ?? 1) !== columns) {
        throw Object.assign(new RangeError(`${label} fills ${formatCountOf(rows, 'row')} of ${columns}; the array given holds ${formatCountOf(target.length, 'value')} in rows of ${target.row ?? 1}.`), { code: 'handoff-length' });
      }
      const Type = handoffType(target);
      setWorkingSet(part, fillHeldBytes({ whole: rows * columns * Type.BYTES_PER_ELEMENT, handed: { rows, rowBytes: columns * Type.BYTES_PER_ELEMENT } }));
      const read = asNumbers(await node.read([[0, rows], [0, columns]], readOptions), label);
      reader._assertGeneration(generation, `reading ${label}`);
      await handWhole(reader, target, read instanceof Type ? read : Type.from(read), signal);
      return { rows, columns };
    } finally {
      setWorkingSet(part, 0);
    }
  }, signal, owner);
}

/**
 * Fill a computation's array with the gene families each gene of an axis
 * is of, by its name: one `u8` a gene, bit `f` set when the name matches
 * `patterns[f]` (a regular expression's source and flags, the family's).
 * The names are the axis's index (`names` null) or a var column of text
 * (a gene it leaves empty is named by the index), as stored: Cellucid's
 * gene list makes repeated names unique, scanpy's `var_names` keep them,
 * and a family is a pattern of the name either way.
 *
 * @param {AnnDataReader} reader
 * @param {{modality?: string|null, axis?: 'var'|'raw', names?: string|null, patterns: Array<{family: string, source: string, flags: string}>,
 *   target: ArrayHandoff, signal?: AbortSignal|null, owner?: string|null}} options
 * @returns {Promise<{genes: number, matched: number[]}>} `matched`: the genes of each family, in the patterns' order
 */
export function fillGeneFamilies(reader, { modality = null, axis = 'var', names = null, patterns, target, signal = null, owner = null }) {
  reader._ensureOpen();
  if (!Array.isArray(patterns) || patterns.length === 0 || patterns.length > FAMILY_BITS) {
    throw new ContractError('gene-families-count', `Gene families are 1 to ${FAMILY_BITS} patterns, each a bit of one byte a gene.`);
  }
  const tests = patterns.map(({ family, source, flags }) => {
    if (typeof family !== 'string' || typeof source !== 'string' || typeof flags !== 'string') throw new ContractError('gene-family-name', 'A gene family is named, with its pattern\'s source and flags.');
    return new RegExp(source, flags);
  });
  const route = varAxisRoute(modality, axis);
  return reader._track('names', `gene families of ${route}`, async readOptions => {
    const generation = reader._generation;
    const part = `compute read ${++calls}`;
    try {
      const { index, values } = await reader.readVarNames(route, names);
      throwIfAborted(readOptions.signal ?? null);
      reader._assertGeneration(generation, `reading the gene names of ${route}`);
      const genes = index.length;
      requireGeneTarget(target, genes, `The gene families of ${route}`);
      const bits = allocateTypedArray(Uint8Array, genes, 'Gene families');
      setWorkingSet(part, fillHeldBytes({ whole: bits.byteLength, handed: { rows: genes, rowBytes: bits.BYTES_PER_ELEMENT } }));
      const matched = tests.map(() => 0);
      for (let gene = 0; gene < genes; gene++) {
        const name = values[gene] ?? index[gene];
        for (let family = 0; family < tests.length; family++) {
          tests[family].lastIndex = 0;
          if (!tests[family].test(name)) continue;
          bits[gene] |= 1 << family;
          matched[family]++;
        }
      }
      await handWhole(reader, target, bits, signal);
      return { genes, matched };
    } finally {
      setWorkingSet(part, 0);
    }
  }, signal, owner);
}

/** The cells a modality measured, by the stored base they were found on (a new opening or mount has another): read once each. */
const measuredBy = new WeakMap();

/**
 * A modality as the file stores it: every row it has, whichever cells are
 * open (an opening of some of the cells presents some of its rows).
 *
 * @param {import('../reader.js').AnnDataReader} reader
 * @param {string} name
 * @returns {{base: any, modality: any}} `base`: the root of the stored rows it is of
 */
export function storedModality(reader, name) {
  reader._ensureOpen();
  const base = reader._baseFullRoot ?? reader._fullRoot;
  const modality = (Array.isArray(base?.modalities) ? base.modalities : []).find(entry => entry.name === name);
  if (modality === undefined) throw Object.assign(new Error(`This file has no modality '${String(name)}'`), { code: 'modality-unknown' });
  return { base, modality };
}

/**
 * The cells the modality `name` measured: ascending original positions,
 * or null when it measured every cell of the dataset. What a computation
 * on that modality's matrix runs on, at most (`resolve.js` `scopeOf`): no
 * element holds a value for a cell its matrix has no row of. Read from the
 * modality's cell map (`views/modalities.js` `cellMapOf`) over the stored
 * rows, each stored row's original position from the file's order.
 *
 * @param {AnnDataReader} reader
 * @param {string} name
 * @param {{signal?: AbortSignal|null}} [options]
 * @returns {Promise<Uint32Array|null>}
 */
export function modalityCells(reader, name, { signal = null } = {}) {
  const { base, modality } = storedModality(reader, name);
  let held = measuredBy.get(base);
  if (held === undefined) {
    held = new Map();
    measuredBy.set(base, held);
  }
  if (!held.has(name)) {
    held.set(name, reader._track('names', `the cells modality '${name}' measured`, async readOptions => {
      const nRows = datasetCells(reader);
      const map = await cellMapOf(modality, nRows)(readOptions);
      if (map.identity || map.measured === nRows) return null;
      const originals = await reader._originalsOfStoredRows({ signal: readOptions.signal ?? null });
      const cells = allocateTypedArray(Uint32Array, map.measured, `The cells of modality '${name}'`);
      let at = 0;
      for (let row = 0; row < nRows; row++) if (map.rows[row] >= 0) cells[at++] = originals === null ? row : originals[row];
      return originals === null ? cells : cells.sort();
    }).catch(error => {
      held.delete(name);
      throw error;
    }));
  }
  return awaitWithSignal(held.get(name), signal).then(cells => (cells === null ? null : cells.slice()));
}

/** The names of cells read at a time: a few megabytes of text, whatever the cell count. */
const BARCODE_ROWS = 1 << 18;

/**
 * The code of the barcode in the name of every cell of the dataset, open or
 * not, by original position (`data/barcodes.js` `barcodeOf`; `NO_BARCODE`
 * where a name holds none). One pass over the obs index, in blocks: the
 * names stay here.
 *
 * @param {AnnDataReader} reader
 * @param {{signal?: AbortSignal|null}} [options]
 * @returns {Promise<Uint32Array>}
 */
export function cellBarcodes(reader, { signal = null } = {}) {
  reader._ensureOpen();
  return reader._track('names', 'the barcodes of the cells', async readOptions => {
    const generation = reader._generation;
    const nRows = datasetCells(reader);
    const originals = await reader._originalsOfStoredRows({ signal: readOptions.signal ?? null });
    const names = textArrayOf(frameIndex(child(reader._fullRoot, 'obs')));
    const codes = allocateTypedArray(Uint32Array, nRows, 'The barcodes of the cells');
    for (let from = 0; from < nRows; from += BARCODE_ROWS) {
      const block = await readStored(names, from, Math.min(nRows, from + BARCODE_ROWS), 'Observation index', readOptions);
      reader._assertGeneration(generation, 'reading the barcodes of the cells');
      for (let at = 0; at < block.length; at++) codes[originals === null ? from + at : originals[from + at]] = barcodeOf(String(block[at])).code;
    }
    return codes;
  }, signal);
}

/**
 * The keys the open file stores in one group (`ELEMENT_SLOTS`: `obs`,
 * `var`, `raw.var`, `obsm`, `varm`, `raw.varm`, `obsp`, `uns`), of
 * `modality`'s own in a dataset of several: what a computed key may never
 * take. A frame's columns, a mapping's members; none for a group the file
 * lacks. No computed element is among them, nor an element an earlier save
 * into the folder wrote (both of its marks name it, `write/in-place.js`
 * `writtenInPlace`): that one is Cellucid's, so a run may take its key, and
 * the next save into the folder replaces it.
 *
 * @param {AnnDataReader} reader
 * @param {string} slot
 * @param {{modality?: string|null, signal?: AbortSignal|null}} [options]
 * @returns {Promise<string[]>}
 */
export function storedKeys(reader, slot, { modality = null, signal = null } = {}) {
  reader._ensureOpen();
  const { form } = slotOf(slot);
  if (modality !== null && !slotOf(slot).modality) throw new ContractError('modality-no-slot', `A modality has no ${slot} of its own.`);
  const where = elementGroupPath({ slot, modality });
  return reader._track('names', `the keys of ${where}`, async readOptions => {
    if (modality !== null) reader._splitModality(`mod/${modality}`);
    let group = reader._baseFullRoot ?? reader._fullRoot;
    for (const name of where.split('/')) group = isGroup(group) ? child(group, name) : null;
    if (!isGroup(group)) return [];
    let keys;
    if (form === 'column') keys = [...validateDataFrame(group, reader._format, where).columnOrder];
    else {
      if (typeof group.load === 'function') await group.load([''], readOptions);
      keys = [...group.keys()];
    }
    const record = reader.storedCellucid?.[IN_PLACE_RECORD] ?? null;
    if (record === null) return keys;
    return keys.filter(key => !writtenInPlace(record, { slot, key, modality }, child(group, key)?.attrs ?? null));
  }, signal);
}

/**
 * Entries a computation's read of a graph keeps asked for ahead of the
 * slab it builds, as the reader judges its link now (`reader/graphs.js`
 * `_graphReadAhead`: none from a disk or a link as fast, more over a slower
 * one). A run's plan asks once and hands the answer to every sizing and fill
 * of its graphs (`graphShape`, `fillGraph`): what a fill holds depends on
 * it, and the link's judgement can change between the plan and the fill
 * (a web host measured near the line), so a fill that judged again could
 * hold more than its price counted.
 *
 * @param {AnnDataReader} reader
 * @returns {number}
 */
export function graphReadAhead(reader) {
  reader._ensureOpen();
  return reader._graphReadAhead();
}

/** `readAhead` as `graphShape` and `fillGraph` are handed it: the plan's judgement (`graphReadAhead`), checked. */
function requireReadAhead(readAhead, label) {
  if (!Number.isSafeInteger(readAhead) || readAhead < 0) {
    throw new ContractError('graph-read-ahead', `A computation's read of ${label} is handed the entries its plan reads ahead (graphReadAhead), a whole number of 0 or more; got ${String(readAhead)}.`);
  }
  return readAhead;
}

/**
 * `obsp[key]` among a scope's cells: the scope's count; `linesOf()`, its
 * lines from the first each time it is called (`graph-lines.js`
 * `graphLinesOn`), placed on the scope's rows where the store holds them in
 * another order, its slabs read `readAhead` entries ahead (the plan's,
 * `graphReadAhead`); the scope's rows it holds until `release()`
 * (`elementRows`), and `rowsBytes()`, what they hold now; how it is
 * stored (`stored`); and `heldBytes(lines)`, what a fill of it holds
 * besides those rows and its check (`fill-held.js` `graphLinesHeldBytes`).
 */
async function scopedGraph(reader, key, scope, readOptions, readAhead) {
  await reader._ready([`obsp/${requireObspKey(key)}`], readOptions);
  const { root, scoped: { n, nRows, rows, release } } = await elementRows(reader, 'obsp', key, scope, readOptions);
  try {
    const graph = storedGraph(root, key, nRows, reader._format);
    if (graph === null) throw Object.assign(new Error(`obsp['${key}'] does not exist in this file`), { code: 'obsp-missing' });
    // Read as the reader reads any graph's lines (`reader/graphs.js` `_graphLineOptions`), as far ahead as the plan said.
    const options = { ...reader._graphLineOptions(readOptions), inFlightEntries: readAhead };
    const linesOf = () => graphLinesOn(graph, rows, nRows, options);
    const dense = graph.kind === 'dense';
    /** @type {import('./fill-held.js').StoredGraph} */
    const stored = dense
      ? { lines: nRows, dense, indexBytes: 0, valueBytes: elementBytes(graph.node), decodedValueBytes: 0 }
      : { lines: nRows, dense, indexBytes: elementBytes(graph.node.get('indices')), valueBytes: elementBytes(graph.node.get('data')), decodedValueBytes: decodedValueBytes(graph.node.get('data')) };
    /** @param {{nnz: number}|null} lines */
    const heldBytes = lines => graphLinesHeldBytes(stored, lines === null ? null : lines.nnz, readAhead);
    return { n, everyCell: n === nRows, linesOf, heldBytes, stored, rowsBytes: () => rows?.byteLength ?? 0, release };
  } catch (error) {
    release();
    throw error;
  }
}

/**
 * What a computation's reads of the file's elements `refs` (each an `obs`
 * column, an `obsm` array or an `obsp` graph, as the dataset presents it)
 * fetch from its store, in bytes: each array an element holds (a
 * categorical's codes and categories, a nullable column's values and mask,
 * a graph's parts) at the bytes its store keeps of it (`storedBytes`:
 * compressed, as fetched), or where the store cannot say without reading,
 * its values at the width it stores them (`elementBytes`). For a scope of
 * fewer cells than the file holds, that scope's share of them, as the
 * matrix's facts and a graph's size are priced (`resolve.js`); with the
 * cells it counts them for, so a caller prices another share alike. And,
 * by ref, what a share's read of it reads (`fill-held.js` `KeptRead`, the
 * most of its arrays'): the most stored rows a kept row brings in
 * (`values.js` `keptRowSpan`), and the rows the read of those cells reads
 * at any columns (`keptRowsReadOf`, at the rows the store holds them at,
 * `storedRowsOf`), what a price holds a share's read of
 * it to (`fill-held.js` `fillPartsMost`). A scope the reader is not told of
 * (a price's) is given by its cells (`cells`, ascending original
 * positions), as `_scopeCells` holds a told one's.
 *
 * @param {AnnDataReader} reader
 * @param {ReadonlyArray<{slot: string, key: string}>} refs
 * @param {{scope?: string|null, cells?: Uint32Array|null, signal?: AbortSignal|null}} [options]
 * @returns {Promise<{bytes: number, cells: number, keptReads: import('./fill-held.js').KeptRead[]}>}
 */
export function storedReadBytes(reader, refs, { scope = null, cells: given = null, signal = null } = {}) {
  reader._ensureOpen();
  return reader._track('field', 'what a computation reads of the file', async readOptions => {
    let bytes = 0;
    const keptReads = [];
    const mergeGapBytes = () => reader._mergeGapBytes();
    const every = datasetCells(reader);
    const cells = scope === null ? given : await reader._scopeCells({ digest: scope });
    const share = cells === null ? every : cells.length;
    // A share's reads are of the rows the store holds its cells at.
    const rows = cells === null ? null : await storedRowsOf(reader, cells, readOptions);
    for (const { slot, key } of refs) {
      throwIfAborted(signal);
      const group = child(reader._fullRoot, slot);
      await group.load([key], readOptions);
      if (!group.has(key)) throw Object.assign(new Error(`${slot}['${key}'] not found`), { code: 'element-missing' });
      const kept = { span: 1, cells: share, rows: cells === null ? every : 0 };
      for (const array of arraysUnder(group.get(key))) {
        bytes += await arrayStoredBytes(array, readOptions);
        kept.span = Math.max(kept.span, keptRowSpan(array, mergeGapBytes));
        if (rows !== null) kept.rows = Math.max(kept.rows, keptRowsReadOf(array, rows, { mergeGapBytes, whole: true }));
      }
      keptReads.push(kept);
    }
    return cells === null ? { bytes, cells: every, keptReads } : { bytes: Math.ceil((bytes * cells.length) / every), cells: cells.length, keptReads };
  });
}

/** Every array of a node: itself, or each of a group's, depth first. */
function* arraysUnder(node) {
  if (isArrayNode(node)) {
    yield node;
    return;
  }
  if (!isGroup(node)) return;
  for (const name of node.keys()) yield* arraysUnder(node.get(name));
}

/** The bytes the store keeps of an array, or where it cannot say, its values at the width it stores them. */
async function arrayStoredBytes(array, readOptions) {
  const stored = typeof array.storedBytes === 'function' ? await array.storedBytes(undefined, { ...readOptions, estimate: true }) : null;
  if (stored !== null && Number.isFinite(stored)) return stored;
  return array.shape.reduce((product, extent) => product * extent, 1) * elementBytes(array);
}

/**
 * What a computation makes room for before `fillGraph`: `n`, the scope's
 * cells (`indptr` holds one more); `nnzBound`, an upper bound of the
 * entries `indices` and `data` receive (the stored entries of the scope's
 * rows: a fill leaves out those that join a cell outside the scope, a
 * stored zero and a cell's own entry); `exact`, whether the bound counts
 * only entries between two cells of the scope (every cell is in scope);
 * `float32`, whether the file stores float32 weights; `checkBytes`, what
 * this reader holds at its peak while a fill runs (`fill-held.js`
 * `graphFillMostBytes`, read `directed` or symmetric, its lines read
 * `readAhead` entries ahead as the fill is handed them), what a price adds
 * for it (`app/compute/price.js`), and `askedBytes`, the part of it the
 * entries asked for ahead hold (`fill-held.js` `graphAskedBytes`).
 * Reads the graph's row pointers, none of its entries (a dense graph, small
 * by nature, is read).
 *
 * @param {AnnDataReader} reader
 * @param {string} key
 * @param {{scope?: string|null, signal?: AbortSignal|null, directed?: boolean, readAhead: number}} options - `readAhead`:
 *   the plan's judgement of the link (`graphReadAhead`)
 * @returns {Promise<{n: number, nnzBound: number, exact: boolean, float32: boolean, checkBytes: number, askedBytes: number}>}
 */
export function graphShape(reader, key, { scope = null, signal = null, directed = false, readAhead }) {
  reader._ensureOpen();
  const inFlightEntries = requireReadAhead(readAhead, `obsp['${key}']`);
  return reader._track('graph', `the size of obsp['${key}']`, async readOptions => {
    const part = `compute read ${++calls}`;
    let release = () => {};
    try {
      const graph = await scopedGraph(reader, key, scope, readOptions, inFlightEntries);
      ({ release } = graph);
      const { n, everyCell, linesOf, heldBytes, stored, rowsBytes } = graph;
      const lines = await linesOf();
      // Its pointers are read with its lines, none of its entries.
      setWorkingSet(part, heldBytes({ nnz: 0 }));
      const relabel = lines.relabel ?? null;
      return {
        n,
        nnzBound: lines.nnz,
        exact: everyCell,
        float32: lines.float32,
        // The fill's peak: the scope's rows, what it holds of the graph's lines (`scopedGraph`) and the check beside them.
        checkBytes: graphFillMostBytes({
          stored, cells: n, entries: lines.nnz, rowsBytes: rowsBytes(), inFlightEntries, directed, byColumns: lines.format === 'csc', float32: lines.float32,
          relabel: relabel === null ? null : { lines: relabel.positions.length, cells: relabel.nCells },
        }),
        askedBytes: graphAskedBytes(stored, lines.nnz, inFlightEntries),
      };
    } finally {
      release();
      setWorkingSet(part, 0);
    }
  }, signal);
}

/** One of a graph's targets, checked: its element type and how many elements it holds. */
function requireGraphTarget(target, type, name, { length = null, least = 0 } = {}) {
  if (target === null || typeof target !== 'object' || target.type !== type) {
    throw new ContractError('handoff-type', `The ${name} of a graph are handed to a computation as '${type}' values.`);
  }
  if ((length !== null && target.length !== length) || target.length < least) {
    throw Object.assign(new RangeError(`The ${name} of this graph are ${formatCountOf(length ?? least, 'value')}${length === null ? ' or more' : ''}; the array given holds ${formatCountOf(target.length, 'value')}.`), { code: 'handoff-length' });
  }
  return target;
}

/**
 * Fill a computation's arrays with `obsp[key]` among the scope's cells, in
 * rows over the scope's rows, through the one check of a graph, as the
 * drawn edges pass it (`connectivity-edges.js`): bounds, no duplicate
 * coordinate, finite non-negative weights, exact symmetry. `indptr` (`i32`,
 * one more than the cells), `indices` (`i32`, ascending in a row) and
 * `data` (`f32`) hold both directions of every edge, no stored zero and no
 * row itself; `targets.diagonal` (`f32`, one a cell) takes each cell's
 * weight to itself apart. Without `targets.data`, the pattern alone, its
 * weights checked and not handed over (a step that reads which cells are
 * joined: a graph's connected parts, `graph-order`). `indices` and `data` may hold more than the graph
 * (`graphShape`'s bound): the entries are those before `indptr[n]`, and
 * `nnz` says how many. Written in ascending order a piece at a time on
 * either transport. `directed`: a directed graph (a neighbors result's
 * distances), each entry checked but for symmetry and handed over as it
 * is stored, a stored zero included, no row holding itself
 * (`connectivity-edges.js` `directedCsrFromLines`); it takes no self-weights.
 *
 * Refused: a matrix that does not pass the check, a weight no float32
 * holds, more entries than the arrays given hold or than int32 row
 * pointers count.
 *
 * Its lines are read `readAhead` entries ahead: the judgement of the link
 * its plan made (`graphReadAhead`) and sized it by (`graphShape`), never the
 * link's judgement now, so it holds no more than it was priced at.
 *
 * @param {AnnDataReader} reader
 * @param {string} key
 * @param {{scope?: string|null, targets: {indptr: ArrayHandoff, indices: ArrayHandoff, data?: ArrayHandoff|null, diagonal?: ArrayHandoff|null},
 *   signal?: AbortSignal|null, owner?: string|null, directed?: boolean, readAhead: number}} options
 * @returns {Promise<{nnz: number, diagonal: number, maxWeight: number}>} The entries written; how many
 *   cells store a weight to themselves (none of a directed graph's are read); the largest weight written
 */
export function fillGraph(reader, key, { scope = null, targets, signal = null, owner = null, directed = false, readAhead }) {
  reader._ensureOpen();
  const label = `obsp['${key}']`;
  const inFlightEntries = requireReadAhead(readAhead, label);
  const diagonal = targets?.diagonal ?? null;
  return reader._track('graph', `${label} for a computation`, async readOptions => {
    const generation = reader._generation;
    const part = `compute read ${++calls}`;
    let release = () => {};
    const pause = async () => {
      await reader.yieldToForeground();
      throwIfAborted(signal);
    };
    try {
      const graph = await scopedGraph(reader, key, scope, readOptions, inFlightEntries);
      ({ release } = graph);
      const { n, linesOf, heldBytes } = graph;
      requireGraphTarget(targets?.indptr, 'i32', 'row pointers', { length: n + 1 });
      requireGraphTarget(targets.indices, 'i32', 'columns');
      // A step that reads which cells are joined alone (a graph's connected parts) is handed no weights.
      const weighted = targets.data !== undefined && targets.data !== null;
      if (weighted) requireGraphTarget(targets.data, 'f32', 'weights', { length: targets.indices.length });
      if (diagonal !== null) requireGraphTarget(diagonal, 'f32', 'self-weights', { length: n });
      if (directed && diagonal !== null) throw new ContractError('graph-self-weights', `${label} is read as a directed graph, whose self-weights are no cell's neighbors: a computation is handed none.`);
      const names = ['indptr', 'indices', ...(weighted ? ['data'] : []), ...(diagonal === null ? [] : ['diagonal'])];
      const outs = Object.fromEntries(names.map(name => [name, openTarget(targets[name], signal)]));
      let filled;
      try {
        const write = Object.fromEntries(names.map(name => [name, (offset, values) => outs[name].write(offset, values)]));
        const lines = await linesOf();
        setWorkingSet(part, heldBytes(lines));
        // What it checks and writes is counted apart, under the part it is given (`symmetricCsrBytes`, `directedCsrBytes`).
        const options = { entriesMost: targets.indices.length, pieceElements: GRAPH_PIECE_ELEMENTS, pause, part: `${part} graph` };
        filled = directed
          ? { ...await directedCsrFromLines(/** @type {any} */ (lines), n, /** @type {any} */ (write), options), diagonal: 0 }
          : await symmetricCsrFromLines(lines, n, /** @type {any} */ (write), options);
        await Promise.all(names.map(name => outs[name].end(name === 'indptr' ? n + 1 : name === 'diagonal' ? n : filled.nnz)));
      } catch (error) {
        for (const name of names) outs[name].close();
        throw error;
      }
      reader._assertGeneration(generation, `reading ${label}`);
      return filled;
    } finally {
      release();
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
  // anndata's null element, as it writes `None`.
  if (encodingType(node) === 'null') return null;
  if (isArrayNode(node)) return unsArray(node, label, readOptions);
  if (!isGroup(node)) return { $unread: 'unknown' };
  const declared = encodingType(node);
  if (textArrayOf(node) !== null) {
    const text = await readText(node, label, readOptions);
    // A list of text has no missing item.
    return text.includes(null) ? { $unread: declared } : text;
  }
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
 * a mapping as a record of its members; a scalar as its value; anndata's
 * null element as null; a list of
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
  if (keys.length === 0 || keys.some(key => key.length === 0)) throw new ContractError('uns-element-name', 'An uns element is named by its keys, from uns down.');
  const label = unsLabel(keys, modality);
  return reader._track('field', label, readOptions => unsAt(reader, keys, modality, readOptions), signal);
}

/** An element of `uns` in words: `uns['paga']['groups']`, `rna: uns['iroot']` for a modality's. */
const unsLabel = (keys, modality) => `${modality === null ? '' : `${modality}: `}uns${keys.map(key => `['${key}']`).join('')}`;

/** Where a modality's `uns` is, or the dataset's. */
function unsBelow(reader, modality) {
  if (modality !== null) reader._splitModality(`mod/${modality}`);
  return modality === null ? 'uns' : `mod/${modality}/uns`;
}

/** The value of `uns` at `keys` (`readUns`), read under the caller's activity; null when there is none. */
async function unsAt(reader, keys, modality, readOptions) {
  const generation = reader._generation;
  const below = unsBelow(reader, modality);
  const label = unsLabel(keys, modality);
  await reader._ready([`${below}/${keys.join('/')}`], readOptions);
  let node = child(reader._fullRoot, below);
  for (const key of keys) node = isGroup(node) ? child(node, key) : null;
  if (node === null || node === undefined) return null;
  const value = await unsValue(node, reader._format, label, readOptions);
  reader._assertGeneration(generation, `reading ${label}`);
  return value;
}

// ---------------------------------------------------------------------------
// What a file stores of a trajectory: graphs of groups, a root, and whether a stored element is the shape a result's
// role is (what a computation reads of the file before it makes its own).

/** The computed element mounted under `uns[key]` (of a modality's own), or undefined for a stored one or none. */
function mountedUns(reader, key, modality) {
  for (const entry of reader._mounted.values()) {
    if (entry.slot === 'uns' && entry.key === key && (entry.modality ?? null) === modality) return entry;
  }
  return undefined;
}

/** The cells a mounted element was computed on, as a read of a graph of groups names them: `'all'`, or the scope's digest and count. */
function mountedCells(reader, entry) {
  if (entry === undefined || entry.scope === '') return 'all';
  return { digest: entry.scope, n: reader._scopes.get(entry.scope)?.cells?.length ?? null };
}

/**
 * The categories of the column a graph of groups is by, as the dataset
 * presents it now (a computed column too): their names (`names: true`) or
 * how many (metadata alone); null when the dataset holds no categorical
 * column of that name.
 */
async function groupingCategories(reader, groups, modality, { names }, readOptions) {
  const where = modality === null ? 'obs' : `mod/${modality}/obs`;
  await reader._ready([{ path: `${where}/${groups}`, depth: 1 }], readOptions);
  const frame = child(reader._fullRoot, where);
  if (!isGroup(frame) || !frame.has(groups)) return null;
  try {
    const categorical = resolveCategoricalColumn(frame, groups, reader._format);
    if (categorical === null) return null;
    if (!names) return categoryCount(categorical.categories, groups, reader._format);
    return (await readCategories(categorical.categories, groups, reader._format, readOptions)).map(String);
  } catch (error) {
    // A column the file breaks a rule of groups nothing: it is said as the graph's problem, not thrown.
    if (error instanceof AnnDataFormatError) return null;
    throw error;
  }
}

/**
 * What a node of a record shows of a matrix member without its values (`paga-record.js` `AbstractionShape`).
 *
 * @returns {{format: 'csr'|'csc'|null, shape: number[]}|null}
 */
function memberShape(node) {
  if (node === null || node === undefined) return null;
  if (isArrayNode(node)) return { format: null, shape: [...node.shape] };
  const declared = encodingType(node);
  const format = declared === 'csr_matrix' ? 'csr' : declared === 'csc_matrix' ? 'csc' : null;
  const shape = attributeValue(node, 'shape');
  return { format, shape: Array.isArray(shape) ? shape.map(Number) : [] };
}

/**
 * What an `uns` record shows of itself as a graph of groups, from its
 * metadata and the one text naming its groups; null when it is no record
 * (`paga-record.js` `isAbstraction` says whether it is a graph).
 *
 * @returns {Promise<import('../paga-record.js').AbstractionShape|null>}
 */
async function abstractionShapeOf(node, readOptions) {
  if (!isGroup(node)) return null;
  const declared = encodingType(node);
  if (declared !== '' && declared !== 'dict') return null;
  const connectivities = memberShape(child(node, ABSTRACTION_MEMBERS.connectivities));
  const groupsNode = child(node, ABSTRACTION_MEMBERS.groups);
  let groups = null;
  // The text naming its groups is read only for a record holding a sparse matrix of them.
  if (connectivities?.format != null && isArrayNode(groupsNode) && valueKind(groupsNode) === 'string' && groupsNode.shape.reduce((product, extent) => product * extent, 1) === 1) {
    const read = await groupsNode.read(undefined, readOptions);
    groups = String(ArrayBuffer.isView(read) || Array.isArray(read) ? read[0] : read);
  }
  const pos = child(node, ABSTRACTION_MEMBERS.pos);
  return {
    groups,
    connectivities,
    tree: memberShape(child(node, ABSTRACTION_MEMBERS.tree)),
    transitions: memberShape(child(node, ABSTRACTION_MEMBERS.transitions)),
    pos: pos === null || pos === undefined ? null : { shape: isArrayNode(pos) ? [...pos.shape] : [] },
  };
}

/**
 * The graphs of groups the open dataset holds in `uns` (stored, and
 * computed ones mounted), each by its key: what offers a PAGA overlay only
 * when there is one. Told by their shape (`paga-record.js` `isAbstraction`:
 * a record with a sparse `connectivities` and a text `groups`), never by
 * their names: scanpy's `paga`, scVelo's, Cellucid's `paga_2`, a modality's
 * own. Read from metadata (each record's members, the shape of its
 * matrices, how many categories its column has) and the one text naming its
 * groups; no matrix, place or category is read. `problem` says why one
 * cannot be drawn (its shape, or its groups no longer one a category of its
 * column), and `tree`, `pos` and `transitions` whether it holds each. A
 * computed one whose values are not in this browser is listed from what its
 * result recorded (`made: false`, what it holds besides not known: null),
 * and is made only when it is read (`readPaga`).
 *
 * The answer is kept for the dataset as it is presented (its roots, made
 * anew by an opening and by a mount): asked again, it reads nothing.
 *
 * @param {AnnDataReader} reader
 * @param {{signal?: AbortSignal|null}} [options]
 * @returns {Promise<Array<{key: string, modality: string|null, groups: string|null, n: number|null, tree: boolean|null,
 *   pos: boolean|null, transitions: boolean|null, computed: boolean, made: boolean, problem: string|null}>>}
 */
export function listAbstractions(reader, { signal = null } = {}) {
  reader._ensureOpen();
  const root = reader._fullRoot;
  if (!listedBy.has(root)) {
    listedBy.set(root, reader._track('field', 'the graphs of groups in uns', readOptions => abstractionsOf(reader, readOptions)).catch(error => {
      listedBy.delete(root);
      throw error;
    }));
  }
  return awaitWithSignal(listedBy.get(root), signal).then(listed => listed.map(entry => ({ ...entry })));
}

/** `listAbstractions`' answers, by the root they were read from. @type {WeakMap<Object, Promise<Array<Object>>>} */
const listedBy = new WeakMap();

async function abstractionsOf(reader, readOptions) {
  const generation = reader._generation;
  const listed = [];
  for (const modality of [null, ...(reader._modalities === null ? [] : reader._modalities.keys())]) {
    const below = unsBelow(reader, modality);
    await reader._ready([{ path: below, depth: 1 }], readOptions);
    const uns = child(reader._fullRoot, below);
    if (!isGroup(uns)) continue;
    for (const key of uns.keys()) {
      const entry = mountedUns(reader, key, modality);
      const computed = entry !== undefined;
      if (computed && reader._mountedResults.get(entry.id)?.made !== true) {
        // A result not in this browser stands in: what its record says of the graph, read when it is made.
        const recorded = Array.isArray(entry.about?.categories) ? entry.about.categories.map(String) : null;
        if (typeof entry.about?.groups !== 'string' || recorded === null) continue;
        const count = await groupingCategories(reader, entry.about.groups, modality, { names: false }, readOptions);
        listed.push({
          key, modality, groups: entry.about.groups, n: recorded.length, tree: null, pos: null, transitions: null, computed, made: false,
          problem: pagaAligned({ key, groups: entry.about.groups, n: recorded.length, recorded }, count),
        });
        continue;
      }
      if (!isGroup(child(uns, key))) continue;
      await reader._ready([{ path: `${below}/${key}`, depth: 1 }], readOptions);
      const shape = await abstractionShapeOf(child(uns, key), readOptions);
      if (shape === null || !isAbstraction(shape)) continue;
      const n = shape.connectivities.shape[0] ?? null;
      let problem = abstractionProblem(shape, key);
      if (problem === null) {
        const recorded = computed && Array.isArray(entry.about?.categories) ? entry.about.categories.map(String) : null;
        const count = await groupingCategories(reader, /** @type {string} */ (shape.groups), modality, { names: false }, readOptions);
        problem = pagaAligned({ key, groups: /** @type {string} */ (shape.groups), n, recorded }, count);
      }
      listed.push({
        key, modality, groups: shape.groups, n, tree: shape.tree !== null, pos: shape.pos !== null, transitions: shape.transitions !== null,
        computed, made: true, problem,
      });
    }
  }
  reader._assertGeneration(generation, 'listing the graphs of groups');
  return listed;
}

/**
 * A graph of groups in `uns[key]` (of `modality`'s own), read whole and
 * checked (`paga-record.js` `pagaRecord`): its groups, the categories of
 * its column as the dataset presents them now, and its edges as lists.
 * `sizes` are each group's cells as `uns[sizes]` stores them (scanpy's
 * `<groups>_sizes` unless another key is named, as a computed result names
 * its own), when they are one whole number a group; else null. `cells` are
 * the cells it was computed on: `'all'` for a stored one, a computed
 * one's scope. `problem` says why it is not drawn: its record cannot be
 * (the lists are then null), or its groups are no longer one a category of
 * its column (`pagaAligned`). `grouping` are the categories of what groups it
 * where that is no column of the dataset: a field of the person's own, which
 * the page holds. Null when `uns` holds nothing at `key`.
 *
 * A computed one whose values are not in this browser is made first, as
 * every read of a mounted element is.
 *
 * @param {AnnDataReader} reader
 * @param {string} key
 * @param {{modality?: string|null, sizes?: string|null, grouping?: ReadonlyArray<string>|null, signal?: AbortSignal|null}} [options]
 * @returns {Promise<Object|null>}
 */
export function readPaga(reader, key, { modality = null, sizes = null, grouping = null, signal = null } = {}) {
  reader._ensureOpen();
  requireUnsKey(key);
  return reader._track('field', `the graph of groups ${unsLabel([key], modality)}`, async readOptions => {
    const generation = reader._generation;
    const entry = mountedUns(reader, key, modality);
    let value;
    try {
      value = await unsAt(reader, [key], modality, readOptions);
    } catch (error) {
      if (!(error instanceof AnnDataFormatError)) throw error;
      value = { $unread: error.message };
    }
    if (value === null) return null;
    const record = await pagaRecord(value, { key });
    const cells = mountedCells(reader, entry);
    const unread = { n: null, connectivities: null, tree: null, transitions: null, pos: null };
    if ('problem' in record) return { key, modality, groups: record.groups, categories: null, sizes: null, ...unread, cells, problem: record.problem };
    const categories = grouping ?? await groupingCategories(reader, record.groups, modality, { names: true }, readOptions);
    const recorded = Array.isArray(entry?.about?.categories) ? entry.about.categories.map(String) : null;
    const counted = await groupSizes(reader, sizes ?? `${record.groups}_sizes`, modality, record.n, readOptions);
    reader._assertGeneration(generation, `reading ${unsLabel([key], modality)}`);
    return { ...record, modality, categories, sizes: counted, cells, problem: pagaAligned({ key, groups: record.groups, n: record.n, recorded }, categories) };
  }, signal);
}

/** An `uns` key: one name, no path. */
function requireUnsKey(key) {
  if (typeof key !== 'string' || key.length === 0 || key.includes('/')) throw new ContractError('uns-element-name', 'An uns element is named by its key: a name without "/".');
  return key;
}

/** `uns[key]` as one whole number of cells a group, when it is that; else null. */
async function groupSizes(reader, key, modality, n, readOptions) {
  let stored;
  try {
    stored = await unsAt(reader, [key], modality, readOptions);
  } catch (error) {
    if (error instanceof AnnDataFormatError) return null;
    throw error;
  }
  if (!ArrayBuffer.isView(stored)) return null;
  const values = /** @type {ArrayLike<number>} */ (/** @type {unknown} */ (stored));
  if (values.length !== n) return null;
  const sizes = allocateTypedArray(Uint32Array, n, 'The sizes of a graph\'s groups');
  for (let group = 0; group < n; group++) {
    const size = Number(values[group]);
    if (!Number.isSafeInteger(size) || size < 0 || size > 0xffff_ffff) return null;
    sizes[group] = size;
  }
  return sizes;
}

/**
 * The root a file stores for a pseudotime (scanpy's `uns['iroot']`, of a
 * modality's own): its row of the object as scanpy reads it, the original
 * position of that cell (the identity every per-cell value is by), and the
 * cell's obs name. `{key, problem}` when it is no whole number of the rows
 * (it is then offered as nothing); null when `uns` holds none.
 *
 * @param {AnnDataReader} reader
 * @param {{key?: string, modality?: string|null, signal?: AbortSignal|null}} [options]
 * @returns {Promise<{key: string, row: number, position: number, name: string}|{key: string, problem: string}|null>}
 */
export function storedRoot(reader, { key = 'iroot', modality = null, signal = null } = {}) {
  reader._ensureOpen();
  requireUnsKey(key);
  const label = unsLabel([key], modality);
  return reader._track('names', `the root of ${label}`, async readOptions => {
    const generation = reader._generation;
    const base = reader._baseFullRoot ?? reader._fullRoot;
    const below = unsBelow(reader, modality);
    await base.load([`${below}/${key}`], readOptions);
    const node = child(child(base, below), key);
    if (node === null || node === undefined) return null;
    const where = modality === null ? 'obs' : `mod/${modality}/obs`;
    const frame = child(base, where);
    validateDataFrame(frame, reader._format, `${where}`);
    const index = frameIndex(frame);
    const rows = textArrayOf(index).shape[0];
    const kind = isArrayNode(node) ? valueKind(node) : 'unknown';
    const one = isArrayNode(node) && node.shape.reduce((product, extent) => product * extent, 1) === 1;
    const read = one && (kind === 'int' || kind === 'uint' || kind === 'float') ? await node.read(undefined, readOptions) : null;
    const row = read === null ? NaN : Number(ArrayBuffer.isView(read) ? read[0] : read);
    if (!Number.isSafeInteger(row) || row < 0 || row >= rows) {
      return { key, problem: `${label} is no row of the ${formatCountOf(rows, 'cell')} it names one of.` };
    }
    const [name] = await readText(index, `${where} index`, readOptions, array => rowWindowArray(array, { start: row, count: 1 }));
    // The dataset row of the root: a modality's row is placed on the cells through its cell map.
    let datasetRow = row;
    if (modality !== null) {
      const map = await reader._modalities.get(modality).cells(readOptions);
      if (map.rows !== null) datasetRow = map.rows.indexOf(row);
      if (datasetRow < 0) return { key, problem: `${label} is the row of no cell of the dataset (its cell map places none there).` };
    }
    const originals = await reader._originalsOfStoredRows({ signal: readOptions.signal ?? null });
    reader._assertGeneration(generation, `reading ${label}`);
    return { key, row, position: originals === null ? datasetRow : originals[datasetRow], name: name ?? '' };
  }, signal);
}

/**
 * Whether an element the file stores (never a computed one: the store as
 * stored) is the shape a structure of a result is (`app/compute/structures.js`:
 * its form, encoding and landing), so a computation may read it as that
 * result's: a frame's column of categories or numbers, a dense array of
 * rows (of two columns at least where its landing shows the second and on),
 * a data frame, a sparse matrix, a record (a graph of groups that can be
 * drawn and is by its column's categories, where its structure follows the
 * labeling), an array of numbers, a row of a cell, the names of cells.
 * `why` says what it is instead; a missing element is no fit.
 *
 * @param {AnnDataReader} reader
 * @param {{slot: string, key: string, modality?: string|null}} ref
 * @param {{form: string, encoding: string, lands?: string|null, follows?: string|null}} structure
 * @param {{signal?: AbortSignal|null}} [options]
 * @returns {Promise<{fits: boolean, why: string|null}>}
 */
export function storedElementFits(reader, ref, structure, { signal = null } = {}) {
  reader._ensureOpen();
  const modality = ref.modality ?? null;
  const path = elementPath({ ...ref, modality });
  return reader._track('names', `what ${path} is`, async readOptions => {
    if (modality !== null) reader._splitModality(`mod/${modality}`);
    const base = reader._baseFullRoot ?? reader._fullRoot;
    const group = elementGroupPath({ slot: ref.slot, modality });
    await base.load([{ path: group, depth: 1 }, { path, depth: 1 }], readOptions);
    const holder = child(base, group);
    const node = isGroup(holder) ? child(holder, ref.key) : null;
    const no = why => ({ fits: false, why: `${path} ${why}` });
    if (node === null || node === undefined) return no('is not stored.');
    const numeric = array => ['int', 'uint', 'float', 'bool'].includes(valueKind(array));
    switch (structure.form) {
      case 'column': {
        if (structure.encoding === 'categorical') return isGroup(node) && encodingType(node) === 'categorical' ? FITS : no('holds no categories.');
        const nullable = isGroup(node) && ['nullable-integer', 'nullable-boolean'].includes(encodingType(node));
        return nullable || (isArrayNode(node) && node.shape.length === 1 && numeric(node)) ? FITS : no('holds no number a row.');
      }
      case 'array': {
        if (!isArrayNode(node) || node.shape.length !== 2 || !numeric(node)) return no('is no dense array of numbers in rows.');
        const least = structure.lands === 'components' ? 2 : 1;
        return node.shape[1] >= least ? FITS : no(`holds ${formatCountOf(node.shape[1], 'column')}; it needs ${least} at least.`);
      }
      case 'frame':
        return isGroup(node) && encodingType(node) === 'dataframe' ? FITS : no('is no data frame.');
      case 'sparse':
        return isGroup(node) && ['csr_matrix', 'csc_matrix'].includes(encodingType(node)) ? FITS : no('is no sparse matrix.');
      case 'value': {
        if (structure.encoding === 'array') return isArrayNode(node) && node.shape.length === 1 && numeric(node) ? FITS : no('is no array of numbers.');
        if (!isGroup(node) || !['', 'dict'].includes(encodingType(node))) return no('is no record.');
        if (structure.follows !== 'labeling') return FITS;
        // A record by a labeling's categories is a graph of its groups: one that can be drawn, by its column as it is.
        const shape = await abstractionShapeOf(node, readOptions);
        const problem = abstractionProblem(/** @type {any} */ (shape), ref.key)
          ?? pagaAligned({ key: ref.key, groups: /** @type {string} */ (shape.groups), n: shape.connectivities.shape[0] },
            await groupingCategories(reader, /** @type {string} */ (shape.groups), modality, { names: false }, readOptions));
        return problem === null ? FITS : { fits: false, why: problem };
      }
      case 'cell': {
        const root = await storedRoot(reader, { key: ref.key, modality, signal: readOptions.signal ?? null });
        return root !== null && !('problem' in root) ? FITS : no('is no row of a cell.');
      }
      case 'cells':
        return textArrayOf(node) !== null ? FITS : no('names no cells.');
      case 'table':
        return isGroup(node) && encodingType(node) === 'dataframe' ? FITS : no('is no table.');
      case 'matrix':
        return (isGroup(node) && ['csr_matrix', 'csc_matrix'].includes(encodingType(node))) || (isArrayNode(node) && node.shape.length === 2 && numeric(node)) ? FITS : no('is no matrix.');
      default:
        throw new ContractError('element-form', `An element is a column, an array, a frame, a sparse matrix, a value, a table, a cell, cells or a matrix, not '${String(structure.form)}'.`);
    }
  }, signal);
}

/** A stored element that fits. */
const FITS = Object.freeze({ fits: true, why: null });
