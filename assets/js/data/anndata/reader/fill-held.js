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
 *   (`values.js` `asNumbers`). A share of the cells reads its rows in the
 *   same slabs: by runs where the store reads them so, else the stretches
 *   of the element that hold them, its rows kept in place in them
 *   (`values.js` `readKeptRows`): no more than every cell.
 * - **The pieces under way** to the computation: as many as the receiver
 *   grants credit for (`HANDOFF_WINDOW`) and the one being made, each whole
 *   rows of about `HANDOFF_PIECE_BYTES` (`numerics/engine/handoff.js`
 *   `pieceLength`), with the scope row of each of its rows where its rows
 *   are not in the scope's order; never more than the array whole.
 * - **The blocks posted** to a stream's gang that have not landed in its
 *   slots (`numerics/engine/handoff.js` `openStreamWriter`'s
 *   `inFlightBytes`): a block is posted whole, and no more of them at once
 *   than `STREAM_WINDOW`, however many slots are free (`chain.js`
 *   `postedBytes`).
 *
 * The scope's rows a fill reads at (`compute-reads.js` `scopeRows`) are
 * shared by the fills of one scope under way at once and counted once,
 * apart from each fill's part (`scopeRowsMostBytes`). `fillPartsMost` gives
 * the most each part can be for a fill a price knows only the size of, and
 * `passHeldBytes` what a matrix pass holds, by the same parts.
 *
 * @module data/anndata/reader/fill-held
 */

import { HANDOFF_PIECE_BYTES, HANDOFF_WINDOW, READ_AHEAD, pieceLength } from '../../../numerics/engine/handoff.js';
import { directedCsrBytes, symmetricCsrBytes } from '../../connectivity-edges.js';
import { elementBytes } from '../elements.js';
import { SLAB_BYTES, stores64BitIntegers } from '../values.js';

/** The bytes a scope row is named by where a piece's rows are not in order: a `u32`. */
const SCOPE_ROW_BYTES = Uint32Array.BYTES_PER_ELEMENT;

/**
 * @typedef {Object} FillRead - An element a fill reads in the store's order
 * @property {number} bytes - What the element holds whole, decoded: its stored rows of the columns read
 * @property {number} rowBytes - What one of its rows holds, decoded
 * @property {boolean} [wide] - It stores 64-bit integers, each slab handed out read as numbers too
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
function readsBytes({ bytes, rowBytes, wide = false, window = null, reads = 1 }) {
  const slab = Math.max(SLAB_BYTES, rowBytes);
  const asNumbers = wide ? Math.min(slab, bytes) : 0;
  return reads * Math.min(window ?? 2 * slab, bytes) + asNumbers;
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
 * (`CellRows`, as `compute-reads.js` and a matrix pass make and read them):
 * a file in another order than its cells' holds the file row of each scope
 * row, those rows ascending and the scope row of each in file order, for
 * every cell or some (a share is read at its rows ascending,
 * `values.js` `readKeptRows`, with no runs of them).
 */
const SCOPE_ROWS_MOST = 3 * SCOPE_ROW_BYTES;

/**
 * The most the scope's rows the fills of one scope share hold
 * (`compute-reads.js` `scopeRows`, and a computed element's rows among its
 * result's, `elementRows`), of `cells` scope cells.
 *
 * @param {number} cells
 */
export const scopeRowsMostBytes = cells => cells * SCOPE_ROWS_MOST;

/**
 * The most a graph fill's scope rows hold, of `cells` scope cells: the
 * lookups of the scope's rows (`scopeRowsMostBytes`) and the runs of them a
 * graph's lines are read by where the scope's rows are not the stored rows
 * in order (`graph-lines.js` `inducedGraphLines`, `readInducedDenseGraph`:
 * a start, an end and an offset each, at most one a row, and one more
 * offset).
 *
 * @param {number} cells
 */
export const graphRowsMostBytes = cells => scopeRowsMostBytes(cells) + cells * 3 * SCOPE_ROW_BYTES + SCOPE_ROW_BYTES;

/** Elements of one piece of a graph's rows as a fill writes them (`numerics/engine/handoff.js` `pieceLength`). */
export const GRAPH_PIECE_ELEMENTS = pieceLength(Int32Array, 1);

/**
 * How a graph is stored, as a fill of it reads its lines (`compute-reads.js`
 * `scopedGraph`): its stored lines (the rows of a CSR or a dense matrix, the
 * columns of a CSC one) and, of a sparse one, the bytes of an index and of a
 * weight as stored and of a weight as it is decoded; of a dense one, the
 * bytes of a value.
 *
 * @typedef {{lines: number, dense: boolean, indexBytes: number, valueBytes: number, decodedValueBytes: number}} StoredGraph
 */

/**
 * What a fill of a graph holds of its lines, beside the scope's rows and
 * its check (`compute-reads.js` `scopedGraph`): nothing before its lines
 * are read (`entries` null), then the stored lines' row pointers (read
 * whole, a number a line and one more), the entries its reads under way
 * asked for (as many as its plan's judgement of the link reads ahead,
 * `compute-reads.js` `graphReadAhead`: an index, as stored and
 * as the `i32` a wider one is made, and a weight as it is decoded; never
 * more than the lines read hold, as its slabs are of those lines alone,
 * `graph-lines.js` `slabs`, whatever the link could keep asked for), and the
 * slabs of its entries (`SLAB_BYTES` of entries as stored, never more than
 * the lines read hold; a dense graph's rows whole).
 *
 * @param {StoredGraph} stored
 * @param {number|null} entries - The entries of the lines read (the scope's), null before they are read
 * @param {number} inFlightEntries - What its reads keep asked for at once (its plan's, `compute-reads.js` `graphReadAhead`)
 */
export function graphLinesHeldBytes(stored, entries, inFlightEntries) {
  if (entries === null) return 0;
  const { lines, dense, indexBytes, valueBytes } = stored;
  const entryBytes = dense ? lines * valueBytes : indexBytes + valueBytes;
  const pointerBytes = dense ? 0 : Float64Array.BYTES_PER_ELEMENT * (lines + 1);
  return fillHeldBytes({ whole: pointerBytes + graphAskedBytes(stored, entries, inFlightEntries), read: { bytes: (dense ? lines : entries) * entryBytes, rowBytes: entryBytes } });
}

/**
 * Of what a fill of a graph holds (`graphLinesHeldBytes`), the entries its
 * reads under way asked for: an index, as stored and as the `i32` a wider
 * one is made, and a weight as it is decoded, for as many entries as it
 * reads ahead, never more than the lines read hold (none of a dense
 * graph's, read by rows whole). This part does not shrink with a share of
 * the cells while the share's entries are more than it reads ahead, so a
 * price of a share made from every cell's size keeps it whole
 * (`app/compute/resolve.js` `graphSize`).
 *
 * @param {StoredGraph} stored
 * @param {number} entries - The entries of the lines read
 * @param {number} inFlightEntries - What its reads keep asked for at once (its plan's)
 */
export function graphAskedBytes(stored, entries, inFlightEntries) {
  const { dense, indexBytes, decodedValueBytes } = stored;
  const askedBytes = dense ? 0 : indexBytes + (indexBytes > Int32Array.BYTES_PER_ELEMENT ? Int32Array.BYTES_PER_ELEMENT : 0) + decodedValueBytes;
  return askedBytes * Math.min(inFlightEntries, entries);
}

/**
 * The most a fill of a graph holds at once, at its peak: the scope's rows
 * it reads at (`rowsBytes`), what it holds of the graph's lines
 * (`graphLinesHeldBytes`) and the check beside them, of a graph read
 * directed (`connectivity-edges.js` `directedCsrBytes`: a neighbors result's
 * distances) or symmetric (`symmetricCsrBytes`, its self-weights kept). The
 * one rule of a graph's read: the reader's size of a stored graph
 * (`compute-reads.js` `graphShape`), and a price's of a graph a run makes
 * before a later chain reads it stored (`app/compute/price.js`), from the
 * entries its maker declares.
 *
 * @param {Object} read
 * @param {StoredGraph} read.stored
 * @param {number} read.cells - The scope's cells, what the computation is handed a row of each
 * @param {number} read.entries - The entries of the lines read
 * @param {number} [read.rowsBytes] - The scope's rows the fill reads at
 * @param {number} [read.inFlightEntries]
 * @param {{lines: number, cells: number}|null} [read.relabel] - Where the stored lines are of other cells than the
 *   scope's (a modality's, a mounted view's): the lines checked and the cells they are placed on
 * @param {boolean} read.directed
 * @param {boolean} [read.byColumns] - Its lines are the graph's columns (CSC)
 * @param {boolean} [read.float32] - It stores float32 weights
 * @returns {number}
 */
export function graphFillMostBytes({ stored, cells, entries, rowsBytes = 0, inFlightEntries = 0, relabel = null, directed, byColumns = false, float32 = true }) {
  const check = directed
    ? directedCsrBytes({ nCells: cells, lines: relabel === null ? cells : relabel.lines, nnz: entries, byColumns, relabelled: relabel !== null, pieceElements: GRAPH_PIECE_ELEMENTS })
    : symmetricCsrBytes({ nCells: relabel === null ? cells : relabel.lines, nnz: entries, float32, relabelCells: relabel?.cells ?? null, pieceElements: GRAPH_PIECE_ELEMENTS, diagonal: true });
  return rowsBytes + graphLinesHeldBytes(stored, entries, inFlightEntries) + check;
}

/**
 * The most a matrix pass's rows of its own hold, a pass row, beside the
 * scope's rows it shares (`matrix-pass.js` `passRowsOf`): of a modality's
 * matrix, the modality's row of each scope cell, those in stored order and
 * the scope row of each; of the dataset's own, none (its pass rows are the
 * scope's rows ascending and their order, lookups of the shared rows).
 */
const MODALITY_PASS_ROWS_MOST = 3 * SCOPE_ROW_BYTES;

/**
 * What the reader says of a share's read of a file's element
 * (`compute-reads.js` `storedReadBytes`): `span`, the most stored rows a
 * kept row brings into its read (`values.js` `keptRowSpan`); and the rows
 * the read of the share it was asked of, `cells` cells, reads
 * (`values.js` `keptRowsReadOf`).
 *
 * @typedef {{span: number, cells: number, rows: number}} KeptRead
 */

/**
 * The most stored rows a read of `cells` of an element's `storedRows` reads
 * (`values.js` `readKeptRows`): every row where they are all of them; for
 * the share the reader was asked of, the rows its stretches read (`kept`);
 * for another, the stretches that would hold them, each kept row bringing in
 * at most `kept.span` rows; never more than the element holds.
 *
 * @param {number} cells
 * @param {number} storedRows
 * @param {KeptRead} kept
 */
const keptRowsRead = (cells, storedRows, kept) => (
  cells >= storedRows ? storedRows : cells === kept.cells ? Math.min(storedRows, kept.rows) : Math.min(storedRows, cells * kept.span)
);

/**
 * The most each part of a fill can be (`fillHeldBytes`' parts), for a fill
 * of an element a price knows only the size of: the scope's cells, the
 * element's stored rows (the dataset's cells), its columns read and how the
 * array is handed over, and where it is read. Each part is the most its
 * read makes of an element of that size: its values of the widest kind,
 * stored in another order than the scope's. A computed result's element
 * read on its own rows (`ownRows`, `compute-reads.js` `elementRows`) looks
 * up none and is in the scope's order; one of a result stores no 64-bit
 * integers (`fromResult`). A share read at the store's rows reads the
 * stretches that hold its rows (`keptRowsRead`, where the reader said what
 * they are, `kept`), else the element's every row. No part grows as the share of the cells falls: a share's fill holds
 * no more than every cell's.
 *
 * @param {{cells: number, storedRows: number, columns: number, rowBytes: number, numbers?: boolean, mask?: boolean,
 *   ownRows?: boolean, fromResult?: boolean, kept?: KeptRead|null}} fill - `rowBytes`: one row of the array handed
 *   over; `numbers`: its slabs are read as numbers (not a labeling's codes); `mask`: the element may be a nullable
 *   column; `kept`: what the reader says of a share's read of it (null: not known)
 * @returns {{rows: number, mask: number, read: FillRead, handed: FillHanded}}
 */
export function fillPartsMost({ cells, storedRows, columns, rowBytes, numbers = true, mask = false, ownRows = false, fromResult = false, kept = null }) {
  const valueBytes = columns * VALUE_BYTES_MOST;
  const readRows = ownRows ? cells : kept === null ? storedRows : keptRowsRead(cells, storedRows, kept);
  return {
    rows: ownRows ? 0 : scopeRowsMostBytes(cells),
    mask: mask ? cells : 0,
    read: { bytes: readRows * valueBytes, rowBytes: valueBytes, wide: numbers && !fromResult },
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
 * @property {number} [madeBytes] - What the pass holds to make its values of those it reads (`corrected.js`: every selected
 *   gene's ratios); 0 for a matrix read as stored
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
    whole: blocks + retained + (read.madeBytes ?? 0) + READ_AHEAD * beside,
    read: {
      bytes: read.storedEntries * read.entryBytes, rowBytes: read.entryBytes,
      window: (read.inFlightEntries + read.largestEntries) * read.entryBytes, reads: READ_AHEAD,
    },
    posted,
  });
}
