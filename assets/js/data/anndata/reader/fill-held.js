/**
 * What a computation's input fill holds while it runs, in bytes: the one
 * rule each fill of the reader counts its part of the working set by
 * (`compute-reads.js`, `matrix-pass.js` `fillPassOrder`), and by which a
 * price adds the fills of a step to the chain's arena they run beside
 * (`app/compute/price.js`). A fill gives the parts it measured; a price,
 * made before any is read, gives the most each part can be.
 *
 * A fill holds:
 *
 * - **What it holds whole:** the scope's rows and the lookups made of them
 *   (`views/cell-subset.js` `CellRows`), a nullable column's mask (a byte a
 *   scope cell), what it reads whole before it hands anything over (a gene
 *   axis's flags, the bits of its families; a graph's row pointers and the
 *   entries its reads under way asked for, `compute-reads.js`
 *   `scopedGraph`).
 * - **The slabs of an element it reads** in the store's order
 *   (`values.js` `readRowsInStoreOrder`): the one handed out and the next
 *   one coming, each `SLAB_BYTES` of decoded values (a row at least), the
 *   two never more than the element holds whole; the one handed out a
 *   second time as numbers where the element stores 64-bit integers
 *   (`values.js` `asNumbers`); and where the scope's rows are gathered from
 *   among the element's others (`views/cell-subset.js` `gatheredArray`),
 *   the rows gathered as well: a slab of them, or all of them where the
 *   gather reads them row by row and hands them out whole.
 * - **The pieces under way** to the computation: as many as the receiver
 *   grants credit for (`HANDOFF_WINDOW`) and the one being made, each whole
 *   rows of about `HANDOFF_PIECE_BYTES` (`numerics/engine/handoff.js`
 *   `pieceLength`), with the scope row of each of its rows where its rows
 *   are not in the scope's order; never more than the array whole.
 * - **The blocks posted** to a stream's gang that have not landed in its
 *   slots (`numerics/engine/handoff.js` `openStreamWriter`'s
 *   `inFlightBytes`): a block is posted whole once its slot is free, so at
 *   most what the gang holds of the stream at once (`chain.js`
 *   `streamBytes`).
 *
 * The scope's rows a fill reads at (`compute-reads.js` `scopeRows`) are
 * shared by the fills of one scope under way at once and counted once,
 * apart from each fill's part (`scopeRowsMostBytes`). `fillPartsMost` gives
 * the most each part can be for a fill a price knows only the size of, and
 * `passHeldBytes` what a matrix pass holds, by the same parts.
 *
 * @module data/anndata/reader/fill-held
 */

import { HANDOFF_PIECE_BYTES, HANDOFF_WINDOW, READ_AHEAD } from '../../../numerics/engine/handoff.js';
import { elementBytes } from '../elements.js';
import { SLAB_BYTES, stores64BitIntegers } from '../values.js';

/** The bytes a scope row is named by where a piece's rows are not in order: a `u32`. */
const SCOPE_ROW_BYTES = Uint32Array.BYTES_PER_ELEMENT;

/**
 * @typedef {Object} FillRead - An element a fill reads in the store's order
 * @property {number} bytes - What the element holds whole, decoded: its stored rows of the columns read
 * @property {number} rowBytes - What one of its rows holds, decoded
 * @property {boolean} [wide] - It stores 64-bit integers, each slab handed out read as numbers too
 * @property {{rows: number, whole: boolean}|null} [gathered] - Where the scope's rows are gathered from among its
 *   others: how many, and whether the gather hands them out whole (read row by row)
 * @property {number} [window] - The most one read of it holds at once (absent: two slabs, the one handed out and the
 *   next)
 * @property {number} [reads] - Its reads under way at once (absent: one)
 */

/**
 * @typedef {Object} FillHanded - The array a fill hands over in pieces
 * @property {number} rows - Its rows
 * @property {number} rowBytes - What one of its rows holds, as handed over
 * @property {boolean} [carriesRows] - Its pieces name the scope row of each of their rows
 */

/**
 * What a fill holds, from its parts (the module's rule).
 *
 * @param {{rows?: number, mask?: number, whole?: number, read?: FillRead|null, handed?: FillHanded|null, posted?: number}} parts -
 *   `rows`: what rows of its own and their lookups hold (the scope's rows it shares are counted apart); `mask`: a
 *   nullable column's mask; `whole`: what it holds whole (a column read before it is handed over, the blocks a pass
 *   makes); `read`: the element read, null while none is; `handed`: the array handed over, null while nothing is;
 *   `posted`: the bytes of a stream's blocks posted and not landed
 * @returns {number}
 */
export function fillHeldBytes({ rows = 0, mask = 0, whole = 0, read = null, handed = null, posted = 0 }) {
  return rows + mask + whole + (read === null ? 0 : readsBytes(read)) + (handed === null ? 0 : piecesBytes(handed)) + posted;
}

/** What the reads of an element hold (`FillRead`): each at most its window, never more than the element holds whole. */
function readsBytes({ bytes, rowBytes, wide = false, gathered = null, window = null, reads = 1 }) {
  const slab = Math.max(SLAB_BYTES, rowBytes);
  const asNumbers = wide ? Math.min(slab, bytes) : 0;
  const scopeRows = gathered === null ? 0 : gathered.rows * rowBytes;
  return reads * Math.min(window ?? 2 * slab, bytes) + asNumbers + (gathered === null || gathered.whole ? scopeRows : Math.min(slab, scopeRows));
}

/** The pieces under way of an array handed over (`FillHanded`). */
function piecesBytes({ rows, rowBytes, carriesRows = false }) {
  const pieceRows = Math.max(1, Math.floor(HANDOFF_PIECE_BYTES / Math.max(1, rowBytes)));
  return Math.min(rows, (HANDOFF_WINDOW + 1) * pieceRows) * (rowBytes + (carriesRows ? SCOPE_ROW_BYTES : 0));
}

/** The most bytes one stored value holds, decoded: a float64 or a 64-bit integer. */
const VALUE_BYTES_MOST = 8;

/**
 * The most the scope's rows and their lookups hold, a scope row
 * (`CellRows`, as `compute-reads.js` makes and reads them): a file in
 * another order than its cells' holds the file row of each scope row, those
 * rows ascending and the scope row of each in file order; a scope of some
 * of the cells holds the runs of its ascending rows as well (a start, an
 * end and an offset each, one more offset), at most one a row.
 */
const SCOPE_ROWS_EVERY_MOST = 3 * SCOPE_ROW_BYTES;
const SCOPE_ROWS_SOME_MOST = 6 * SCOPE_ROW_BYTES;

/**
 * The most the scope's rows the fills of one scope share hold
 * (`compute-reads.js` `scopeRows`, and a computed element's rows among its
 * result's, `elementRows`): of `cells` scope cells, every cell of the
 * dataset or some.
 *
 * @param {{cells: number, every: boolean}} scope
 */
export const scopeRowsMostBytes = ({ cells, every }) => (every ? cells * SCOPE_ROWS_EVERY_MOST : cells * SCOPE_ROWS_SOME_MOST + SCOPE_ROW_BYTES);

/**
 * The most a matrix pass's rows of its own hold, a pass row, beside the
 * scope's rows it shares (`matrix-pass.js` `passRowsOf`): of a modality's
 * matrix, the modality's row of each scope cell, those in stored order and
 * the scope row of each; of the dataset's own, none (its pass rows are the
 * scope's rows ascending and their order, lookups of the shared rows).
 */
const MODALITY_PASS_ROWS_MOST = 3 * SCOPE_ROW_BYTES;

/**
 * The most each part of a fill can be (`fillHeldBytes`' parts), for a fill
 * of an element a price knows only the size of: the scope's cells, whether
 * they are every cell of the dataset, the element's stored rows (the
 * dataset's cells), its columns read and how the array is handed over, and
 * where it is read. Each part is the most its read makes of an element of
 * that size: its values of the widest kind, stored in another order than
 * the scope's. A computed result's element read on its own rows (`ownRows`,
 * `compute-reads.js` `elementRows`) looks up none and is in the scope's
 * order; one of a result stores no 64-bit integers (`fromResult`).
 *
 * @param {{cells: number, every: boolean, storedRows: number, columns: number, rowBytes: number, numbers?: boolean, mask?: boolean,
 *   ownRows?: boolean, fromResult?: boolean}} fill - `rowBytes`: one row of the array handed over; `numbers`: its slabs
 *   are read as numbers (not a labeling's codes); `mask`: the element may be a nullable column
 * @returns {{rows: number, mask: number, read: FillRead, handed: FillHanded}}
 */
export function fillPartsMost({ cells, every, storedRows, columns, rowBytes, numbers = true, mask = false, ownRows = false, fromResult = false }) {
  const valueBytes = columns * VALUE_BYTES_MOST;
  const gathered = !ownRows && !every;
  return {
    rows: ownRows ? 0 : scopeRowsMostBytes({ cells, every }),
    mask: mask ? cells : 0,
    read: {
      bytes: (ownRows ? cells : storedRows) * valueBytes, rowBytes: valueBytes, wide: numbers && !fromResult,
      gathered: gathered ? { rows: cells, whole: true } : null,
    },
    handed: { rows: cells, rowBytes, carriesRows: !ownRows },
  };
}

/**
 * The most a matrix pass's rows of its own hold for a scope of `cells`
 * (`MODALITY_PASS_ROWS_MOST`), beside the scope's rows: what a fill of its
 * order holds whole besides.
 *
 * @param {number} cells
 * @param {{modality: boolean}} matrix - Whether the matrix is a modality's
 */
export const passRowsMostBytes = (cells, { modality }) => (modality ? cells * MODALITY_PASS_ROWS_MOST : 0);

/**
 * What one stored value holds as a read decodes it (`values.js`
 * `readNumbers`): as stored, and where it is a 64-bit integer again as a
 * number.
 *
 * @param {Object} array - A numeric array node
 */
export const decodedValueBytes = array => elementBytes(array) * (stores64BitIntegers(array) ? 2 : 1);

/**
 * @typedef {Object} BlockRead - How a matrix pass reads one block
 *   (`matrix-access.js` `pipelined`): its reads go out while the entries
 *   asked for and not yet handled are fewer than `inFlightEntries`, one goes
 *   out whatever its size, and each read handed out is made into the block
 *   while the next ones are under way
 * @property {number} inFlightEntries - What its reads keep asked for at once (`AnnDataReader._inFlightEntries`)
 * @property {number} largestEntries - The most one read can be past that: the longest stored row read, the largest
 *   selected gene
 * @property {number} entryBytes - What one entry holds as it is decoded: its gene or row index and its value
 * @property {number} storedEntries - The matrix's stored entries: what every read together is of, at most
 * @property {number} besideBytes - What one read makes of what it read beside the block, by cells: the longest row's
 *   entries as it is cut to the selected genes (`passBlock`), or the selected genes listed (a dense matrix's)
 */

/** Bytes of an entry a read by genes keeps until the block's are put together: a pass row (`i32`) and a value (`f32`). */
const KEPT_ENTRY_BYTES = Int32Array.BYTES_PER_ELEMENT + Float32Array.BYTES_PER_ELEMENT;

/**
 * What a matrix pass holds while it fills a stream (`matrix-pass.js`
 * `streamMatrix`), by a fill's parts: its rows of its own; whole, the
 * blocks it makes, one a block read at once (`READ_AHEAD`, `blocks` bytes
 * in all), the pass rows' lookup it holds on each thread that reads by
 * genes (`retained`), and what each block's reads make beside the block
 * (by cells `besideBytes`; by genes its kept entries, at most the block's,
 * `slotEntries`); the matrix as `READ_AHEAD` blocks' reads decode it, each
 * the entries it keeps asked for and the read it hands out, never more
 * than the matrix stores; and the blocks posted to the gang that have not
 * landed.
 *
 * @param {{rows: number, blocks: number, retained: number, read: BlockRead, byGenes: boolean, slotEntries: number, posted: number}} pass
 * @returns {number}
 */
export function passHeldBytes({ rows, blocks, retained, read, byGenes, slotEntries, posted }) {
  const beside = byGenes ? Math.min(slotEntries, read.storedEntries) * KEPT_ENTRY_BYTES : read.besideBytes;
  return fillHeldBytes({
    rows,
    whole: blocks + retained + READ_AHEAD * beside,
    read: {
      bytes: read.storedEntries * read.entryBytes, rowBytes: read.entryBytes,
      window: (read.inFlightEntries + read.largestEntries) * read.entryBytes, reads: READ_AHEAD,
    },
    posted,
  });
}
