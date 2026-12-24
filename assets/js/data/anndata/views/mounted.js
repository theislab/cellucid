/**
 * Computed elements presented as part of the dataset: a root of the store
 * model (`formats/store.js`) that is a base root with elements added, each
 * a node the reader reads exactly as it reads a stored one. Nothing here
 * knows a method or a recipe; an element is a node of a kept result
 * (`data/kept/computed-store.js`: a small AnnData-shaped Zarr store on the
 * **scope rows**, the cells it was computed on in ascending original
 * position), or a stand-in for one whose values are not in this browser
 * now (`notMadeElement`).
 *
 * ## The two bases
 *
 * The reader holds the store as stored (its rows the file's) and the open
 * root (its rows the open cells, in their open order; the same object when
 * every cell is open in file order). An element is placed on each by how
 * the base's rows lie on the scope's (`placementOf`):
 *
 * | The base's rows | The element's node | Made of |
 * | --- | --- | --- |
 * | are the scope's rows, in order (`same`) | the result's own node | nothing |
 * | each have a scope row (`all`) | the result's arrays gathered | `cell-subset.js` `columnRows`, `obsmEntryRows` (`gatheredArray`) over a `CellRows` |
 * | some have none (`some`) | the gathered rows placed among the base's | `modalities.js` `placedObsColumn`, `placedNumbers` over a map that ascends |
 *
 * A modality's own rows are a base too: each row's original position is
 * its cell's, through the base's cell map of the modality
 * (`modalityRowsOriginals`), and a row no cell reaches is outside every
 * scope.
 *
 * Outside its scope a categorical is the missing category (code -1), a
 * float column NaN, an integer or boolean column masked (its nullable
 * kind), an `obsm` row NaN, a graph without edges. `var`, `varm` and `uns`
 * are not per cell and are presented as they are.
 *
 * ## One node kind a form
 *
 * An element is presented as the form it was written in (`element-slots.js`
 * `ELEMENT_FORMS`) says, from what the result keeps of it:
 *
 * | Form | Kept as | Presented as |
 * | --- | --- | --- |
 * | `frame` | its rows (a 2-D array, its column names an attribute) | a data frame indexed by the names of its axis's rows on the base (`framedRows`): the base's cells, placed as an array of rows is, or the genes of its frame; each column a column of the rows (`view-nodes.js` `columnOf`) |
 * | `cell` | its original position | its row on the file (`cellRow`), a modality's own on the modality's rows |
 * | `cells` | their original positions | the names of their rows on the file, in their order (`cellNames`) |
 * | `table` | a column an array, its text as codes into its texts | a data frame indexed by the count of its rows, its text as text (`tableFrame`) |
 *
 * A cell and cells are an `uns` element: presented on the file's rows in
 * both roots, as a stored `uns['iroot']` is (a subsample's view leaves
 * `uns` as stored), so whoever reads one reads a stored and a computed one
 * alike and places it through the opening's rows the same way.
 *
 * A graph (`obsp`) is always on the file's rows, in both roots, as every
 * stored graph is (the reader reads a subsample's induced subgraph from
 * it): the result's own group when the file's rows are the scope's, else
 * `placedGraph` (`placed-graph.js`), which names the stored graph and the
 * two maps (`graphPlacement`: `graph-lines.js` streams its lines, some rows
 * or an induced subgraph through them) and whose own arrays, for a caller
 * that reads the matrix (the whole graph, a copy), are read a range at a
 * time, so no more than the range asked for is ever held.
 *
 * ## Reads of a result
 *
 * A result's arrays are uncompressed ranges of one local file, read
 * through its page checksums: every read is whole 16 KiB pages. So a
 * gather joins the reads of rows less than a page apart
 * (`RESULT_MERGE_GAP_BYTES`): they cost the same bytes in one read
 * (measured: developer doc 40, the reader's mounted view).
 *
 * @module data/anndata/views/mounted
 */

import { BOOL_DTYPE, isArrayNode, isGroup, numericDtype, stringDtype, valueArrayClass } from '../../../formats/store.js';
import { CHECK_PAGE_BYTES } from '../../../formats/io/page-checks.js';
import { parseV2Dtype } from '../../../formats/zarr/dtypes.js';
import { sharedOnce } from '../../../utils/abort.js';
import { formatCountOf } from '../../../utils/format-units.js';
import { createCellIdentity } from '../../cell-identity.js';
import { ComputedNotMade } from '../../kept/not-made.js';
import { allocateTypedArray } from '../../../utils/large-arrays.js';
import { AnnDataFormatError, attributeValue, encodingType, textArrayOf } from '../elements.js';
import { readText } from '../dataframe.js';
import { CellRows, columnRows, gatheredArray, obsmEntryRows, runsOfPositions } from './cell-subset.js';
import { placedNumbers, placedObsColumn } from './modalities.js';
import { placedSparseGraph } from './placed-graph.js';
import {
  columnOf, computedArray, dataFrameView, encodingAttrs, extendedFrame, groupWith, joinPath, valueArray, viewArray, viewGroup,
} from './view-nodes.js';

/** The gap a gather over a result joins two reads across: one page of its checksums, which every read is whole pages of. */
const RESULT_MERGE_GAP_BYTES = CHECK_PAGE_BYTES;

/** What every gather over a result reads with: byte by byte, no decoded chunk kept (its chunks are slices of a local file). */
export const RESULT_GATHER = Object.freeze({ mergeGapBytes: () => RESULT_MERGE_GAP_BYTES, chunks: null });

/**
 * @typedef {Object} Placement - How the rows of a base lie on the rows of a scope
 * @property {'same'|'all'|'some'} kind
 * @property {number} nBase
 * @property {number} nScope
 * @property {Int32Array|null} at - The scope row of each base row, -1 where it has none; null for `same`
 * @property {CellRows|null} rows - `all`: the scope row of each base row; `some`: of each base row that has one, in base order
 * @property {Function|null} map - `some`: where each base row is among those (`modalities.js` `cellMapOf`'s shape: it ascends)
 * @property {{rows: CellRows|null, arrays: ReadonlyArray<ArrayBufferLike>, given: ArrayBufferLike|null, cells?: Object}} made - What it
 *   made and holds: rows of its own (null when they are the reader's), other arrays, the buffer it was given
 *   (not its own) and, for `some`, each base row's place among those that have a scope row
 */

/**
 * How a base's rows lie on a scope's rows.
 *
 * @param {{nObs: number, cells: Uint32Array|null}} scope - The scope's cells (ascending original positions; null: every cell)
 * @param {{rows: number, originals: Uint32Array|Int32Array|null, cellRows?: CellRows|null}} base - `rows`: the base's rows;
 *   `originals`: the original position of each (null: row `i` is position `i`; in an `Int32Array`, -1 for a row
 *   of no cell, which is outside every scope: `modalityRowsOriginals`); `cellRows`: the base's rows as the
 *   reader holds them, when they are `originals` over the dataset's cells (taken as they are where every
 *   cell is in scope: no second set of lookups is made)
 * @param {{onHeld?: ((bytes: number) => void)|null}} [options] - `onHeld`: told whenever the rows it makes make a
 *   lookup (`CellRows`), which they do as they are first read through
 * @returns {Placement}
 */
export function placementOf(scope, base, { onHeld = null } = {}) {
  const nScope = scope.cells === null ? scope.nObs : scope.cells.length;
  const nBase = base.rows;
  const { originals } = base;
  const someWithout = originals instanceof Int32Array && originals.includes(-1);
  if (scope.cells === null && !someWithout) {
    if (originals === null) return { kind: 'same', nBase, nScope, at: null, rows: null, map: null, made: NOTHING_MADE };
    // Every cell is in scope: a row's scope row is its original position.
    const own = base.cellRows ?? null;
    const rows = own !== null && own.kept === originals ? own : new CellRows(new Uint32Array(originals.buffer, originals.byteOffset, originals.length), nScope, { onHeld });
    const at = new Int32Array(originals.buffer, originals.byteOffset, originals.length);
    return { kind: 'all', nBase, nScope, at, rows, map: null, made: { rows: rows === own ? null : rows, arrays: [], given: originals.buffer } };
  }
  const at = scopeRowsOf(scope, originals, nBase);
  let placed = 0;
  let inOrder = true;
  for (let row = 0; row < nBase; row++) {
    if (at[row] < 0) continue;
    if (at[row] !== placed) inOrder = false;
    placed++;
  }
  if (placed === nBase) {
    if (inOrder && nBase === nScope) return { kind: 'same', nBase, nScope, at: null, rows: null, map: null, made: NOTHING_MADE };
    const rows = new CellRows(new Uint32Array(at.buffer, at.byteOffset, at.length), nScope, { onHeld });
    return { kind: 'all', nBase, nScope, at, rows, map: null, made: { rows, arrays: [], given: null } };
  }
  // The scope rows of the base rows that have one, in base order, and each base row's place among them.
  const scopeRows = allocateTypedArray(Uint32Array, placed, 'Computed rows');
  const place = allocateTypedArray(Int32Array, nBase, 'Computed rows').fill(-1);
  for (let row = 0, next = 0; row < nBase; row++) {
    if (at[row] < 0) continue;
    scopeRows[next] = at[row];
    place[row] = next++;
  }
  const rows = new CellRows(scopeRows, nScope, { onHeld });
  const cells = { rows: place, identity: false, measured: placed };
  const map = Object.assign(async () => cells, { rowsIn: async (_options, r0, r1) => place.subarray(r0, r1), asked: () => true });
  return { kind: 'some', nBase, nScope, at, rows, map, made: { rows, arrays: [at.buffer, place.buffer], given: null, cells } };
}

/**
 * The scope row of each base row, -1 where it has none (its cell is outside
 * the scope, or it is the row of no cell).
 *
 * @param {{nObs: number, cells: Uint32Array|null}} scope
 * @param {Uint32Array|Int32Array|null} originals
 * @param {number} nBase
 * @returns {Int32Array}
 */
function scopeRowsOf(scope, originals, nBase) {
  if (scope.cells === null) {
    // Every cell is in scope: a row's scope row is its original position, and a row of no cell has none.
    return originals === null ? Int32Array.from({ length: nBase }, (_, row) => row) : Int32Array.from(originals);
  }
  const identity = createCellIdentity({ nObs: scope.nObs, kept: scope.cells });
  if (originals === null) {
    const positions = allocateTypedArray(Uint32Array, nBase, 'Cell positions');
    for (let row = 0; row < nBase; row++) positions[row] = row;
    return identity.openPositionsOf(positions);
  }
  if (!(originals instanceof Int32Array) || !originals.includes(-1)) return identity.openPositionsOf(originals);
  // Only the rows of a cell are looked up; the others stay outside.
  const at = allocateTypedArray(Int32Array, nBase, 'Computed rows').fill(-1);
  const withCell = allocateTypedArray(Uint32Array, nBase, 'Cell positions');
  let count = 0;
  for (let row = 0; row < nBase; row++) if (originals[row] >= 0) withCell[count++] = originals[row];
  const found = identity.openPositionsOf(withCell.subarray(0, count));
  for (let row = 0, next = 0; row < nBase; row++) if (originals[row] >= 0) at[row] = found[next++];
  return at;
}

/**
 * The original position of the cell of each row of one modality, on a base:
 * the base's cell map of that modality (`modalities.js` `cellMapOf`'s
 * answer, or a view's renumbered one: the modality row of each base row, -1
 * where the cell was not measured) turned around, through the base's own
 * originals. A modality row no cell of the base reaches is -1: outside every
 * scope (`placementOf`). A row two cells reach is a cell map no AnnData
 * writer makes, and is refused.
 *
 * @param {{rows: Int32Array|null}} cellMap - `rows` null: base row `i` is modality row `i`
 * @param {number} nModalityRows - The modality's rows on this base
 * @param {Uint32Array|null} originals - The original position of each base row (null: row `i` is position `i`)
 * @param {string} modality - Its name, for a refusal
 * @returns {Int32Array}
 */
export function modalityRowsOriginals(cellMap, nModalityRows, originals, modality) {
  const out = allocateTypedArray(Int32Array, nModalityRows, `Modality '${modality}' cells`).fill(-1);
  const originalOf = row => (originals === null ? row : originals[row]);
  const rows = cellMap.rows;
  if (rows === null) {
    const nBase = originals === null ? nModalityRows : originals.length;
    if (nBase !== nModalityRows) {
      throw new AnnDataFormatError('anndata-modality-cell-map', `Modality '${modality}' has ${formatCountOf(nModalityRows, 'row')} on ${formatCountOf(nBase, 'cell')}, and no cell map says which they are.`);
    }
    for (let row = 0; row < nModalityRows; row++) out[row] = originalOf(row);
    return out;
  }
  for (let row = 0; row < rows.length; row++) {
    const at = rows[row];
    if (at < 0) continue;
    if (at >= nModalityRows) throw new AnnDataFormatError('anndata-obsmap-row-range', `The cell map of modality '${modality}' places a cell at row ${at + 1}, outside its ${formatCountOf(nModalityRows, 'row')}.`);
    if (out[at] !== -1) throw new AnnDataFormatError('anndata-obsmap-row-twice', `The cell map of modality '${modality}' places two cells at row ${at + 1}.`);
    out[at] = originalOf(row);
  }
  return out;
}

const NOTHING_MADE = Object.freeze({ rows: null, arrays: Object.freeze([]), given: null });

/** What a placement made and holds in memory, in bytes (its rows' lookups grow as they are first read through). */
export function placementBytes(placement) {
  const buffers = new Set(placement.made.arrays);
  for (const buffer of placement.made.rows?.buffers() ?? []) buffers.add(buffer);
  buffers.delete(placement.made.given);
  let bytes = 0;
  for (const buffer of buffers) bytes += buffer.byteLength;
  return bytes;
}

/**
 * A categorical column on a base some of whose rows are outside the scope:
 * the missing category there (code -1), its codes at the width they are
 * stored at and its categories its own.
 *
 * @param {Object} group - The column gathered onto the base rows that have a scope row, in base order
 * @param {Placement} placement - `some`
 * @param {string} path
 * @returns {Object}
 */
function placedCategorical(group, placement, path) {
  const { rows: place } = /** @type {{rows: Int32Array}} */ (placement.made.cells);
  /** Codes of base rows `[r0, r1)`: those of the rows between the first and the last that have one, placed. */
  const codesOf = async (codes, r0, r1, options) => {
    const out = allocateTypedArray(/** @type {any} */ (valueArrayClass(codes.dtype)), r1 - r0, 'Computed codes').fill(-1);
    let low = -1;
    let high = -1;
    for (let row = r0; row < r1; row++) {
      if (place[row] < 0) continue;
      if (low < 0) low = place[row];
      high = place[row];
    }
    if (low < 0) return out;
    const read = await codes.read([[low, high + 1]], options);
    for (let row = r0; row < r1; row++) if (place[row] >= 0) out[row - r0] = read[place[row] - low];
    return out;
  };
  return viewGroup({
    path,
    attrs: group.attrs,
    sources: [group],
    children: () => {
      const codes = group.get('codes');
      return new Map([
        ['codes', () => computedArray({
          path: joinPath(path, 'codes'),
          dtype: codes.dtype,
          shape: [placement.nBase],
          attrs: codes.attrs,
          compute: options => codesOf(codes, 0, placement.nBase, options),
          computeRows: (options, r0, r1) => codesOf(codes, r0, r1, options),
        })],
        ['categories', () => group.get('categories')],
      ]);
    },
  });
}

/**
 * One per-cell column (`obs`) of a result on a base's rows.
 *
 * @param {Object} node - The column in the result (an array, a categorical or a nullable group), on scope rows
 * @param {Placement} placement
 * @param {string} path - Where it is presented
 * @returns {Object}
 */
export function placedColumn(node, placement, path) {
  if (placement.kind === 'same') return node;
  const gathered = columnRows(node, { rows: placement.rows, ...RESULT_GATHER }) ?? node;
  if (placement.kind === 'all') return gathered;
  if (isGroup(gathered) && encodingType(gathered) === 'categorical') return placedCategorical(gathered, placement, path);
  const placed = placedObsColumn(gathered, placement.map, placement.nBase, path);
  if (placed === null) throw new AnnDataFormatError('anndata-column-kind-unplaceable', `${path} is a column of a kind that cannot be shown on cells it was not computed on.`);
  return placed;
}

/**
 * One dense array of rows (`obsm`) of a result on a base's rows: NaN rows
 * where a cell is outside the scope.
 *
 * @param {Object} node
 * @param {Placement} placement
 * @param {string} path
 * @returns {Object}
 */
export function placedRows(node, placement, path) {
  if (placement.kind === 'same' || !isArrayNode(node)) return node;
  const gathered = obsmEntryRows(node, placement.rows, RESULT_GATHER);
  return placement.kind === 'all' ? gathered : placedNumbers(gathered, placement.map, placement.nBase, path);
}

/**
 * A sparse graph of a result (`obsp`, on scope rows) on a base's rows: its
 * edges between cells of the scope, every other cell without edges
 * (`placed-graph.js`: its lines through the placement, its own arrays a
 * range at a time, gathered from the result's local file).
 *
 * @param {Object} group - The result's `csr_matrix` or `csc_matrix` group
 * @param {Placement} placement - Of the base's rows on the scope's; not `same`
 * @param {string} path
 * @returns {Object}
 */
export function placedGraph(group, placement, path) {
  const { nBase, nScope } = placement;
  const rowOfCell = placement.at;
  const maps = sharedOnce(async () => {
    const cellOfRow = allocateTypedArray(Int32Array, nScope, `Computed graph ${path} cells`).fill(-1);
    for (let cell = 0; cell < nBase; cell++) if (rowOfCell[cell] >= 0) cellOfRow[rowOfCell[cell]] = cell;
    return { cellOfRow, rowOfCell };
  });
  return placedSparseGraph(group, { nCells: nBase, maps, gather: RESULT_GATHER, label: `Computed graph ${path}` }, path);
}

/**
 * A two-dimensional array of rows presented as the data frame it was kept
 * as: its columns named by the result (`columns`, the array's attribute),
 * indexed by the names of the rows of its axis on the base (`index`).
 *
 * @param {Object} array - The rows, on the base's rows (`placedRows`) or a gene axis's
 * @param {{path: string, columns: string[], index: Object}} frame
 * @returns {Object}
 */
export function framedRows(array, { path, columns, index }) {
  if (array.shape[1] !== columns.length) throw new AnnDataFormatError('anndata-columns-count', `${path} names ${formatCountOf(columns.length, 'column')} for its ${formatCountOf(array.shape[1], 'column')}.`);
  const names = textArrayOf(index).shape[0];
  if (names !== array.shape[0]) throw new AnnDataFormatError('anndata-rows-names', `${path} holds ${formatCountOf(array.shape[0], 'row')} for the ${formatCountOf(names, 'name')} of its index.`);
  return dataFrameView({ path, index, rows: array, columns: columns.map((name, j) => [name, () => columnOf(array, j, { path: joinPath(path, name) })]) });
}

/**
 * The rows of a base at cells' original positions, -1 where the base has no
 * row of a cell (a modality that did not measure it, a position past the
 * dataset's cells).
 *
 * @param {ArrayLike<number>} positions
 * @param {{rows: number, originals: Uint32Array|Int32Array|null}} base - `originals`: the original position of each
 *   base row (null: row `i` is position `i`; -1 a row of no cell)
 * @returns {Int32Array}
 */
function baseRowsOf(positions, { rows, originals }) {
  const out = allocateTypedArray(Int32Array, positions.length, 'Computed cell rows').fill(-1);
  if (originals === null) {
    for (let i = 0; i < positions.length; i++) if (positions[i] < rows) out[i] = positions[i];
    return out;
  }
  // One pass over the base's rows, whatever their order: the cells looked for are few (a root, its waypoints).
  const rowOf = new Map();
  for (let i = 0; i < positions.length; i++) rowOf.set(positions[i], -1);
  for (let row = 0; row < originals.length; row++) if (rowOf.has(originals[row])) rowOf.set(originals[row], row);
  for (let i = 0; i < positions.length; i++) out[i] = rowOf.get(positions[i]);
  return out;
}

/** The refusal of cells a base has no row for: the first of them by its original position, and how many. */
function noRowFor(what, where, positions, rows) {
  const missing = [];
  for (let i = 0; i < rows.length; i++) if (rows[i] < 0) missing.push(positions[i]);
  const first = `original position ${missing[0]}`;
  return new RangeError(missing.length === 1
    ? `${what} names a cell ${where} has no row for (${first}).`
    : `${what} names ${formatCountOf(missing.length, 'cell')} ${where} has no row for (the first at ${first}).`);
}

/**
 * One cell of a result (kept as its original position) as its row on a
 * base, counted from 0: a `numeric-scalar` of 64-bit integers, as scanpy
 * writes `uns['iroot']`.
 *
 * @param {Object} node - The kept position (or what stands in for it: its record says it whole)
 * @param {{rows: number, originals: Uint32Array|Int32Array|null}} base
 * @param {string} path
 * @param {{what: string, where: string}} words - The element and the rows, for a refusal
 * @returns {Object}
 */
export function cellRow(node, base, path, { what, where }) {
  return computedArray({
    path,
    dtype: numericDtype('int', 8),
    shape: [],
    attrs: encodingAttrs('numeric-scalar'),
    storedBytes: async () => 0,
    compute: async options => {
      const value = await node.read(undefined, options);
      const position = [Number(ArrayBuffer.isView(value) ? value[0] : value)];
      const rows = baseRowsOf(position, base);
      if (rows[0] < 0) throw noRowFor(what, where, position, rows);
      return BigInt64Array.of(BigInt(rows[0]));
    },
  });
}

/**
 * Cells of a result (kept as their original positions) as the names of
 * their rows on a base, in their kept order: a `string-array`, as Palantir
 * writes its waypoints. The names are read from the base's index at those
 * rows alone (`gather`: how the reader gathers rows of the base's arrays); a
 * cell whose name is missing is refused.
 *
 * @param {Object} node - The kept positions (or what stands in for them)
 * @param {{rows: number, originals: Uint32Array|Int32Array|null}} base
 * @param {Object} index - The base's names of its rows
 * @param {string} path
 * @param {{what: string, where: string, gather: {mergeGapBytes: () => number, chunks?: Object|null}}} context
 * @returns {Object}
 */
export function cellNames(node, base, index, path, { what, where, gather }) {
  return computedArray({
    path,
    dtype: textArrayOf(index).dtype,
    shape: [node.shape[0]],
    attrs: encodingAttrs('string-array'),
    compute: async options => {
      const positions = await node.read(undefined, options);
      const rows = baseRowsOf(positions, base);
      if (rows.includes(-1)) throw noRowFor(what, where, positions, rows);
      // The rows ascending, each once, gathered; then each name to its cell's place.
      const ascending = Uint32Array.from(new Set(rows)).sort();
      const names = ascending.length === 0 ? [] : await readText(index, `The index of ${where}`, options, array => gatheredArray(array, runsOfPositions(ascending), gather));
      if (names.includes(null)) throw new AnnDataFormatError('anndata-cell-unnamed', `${what} names a cell that has no name in ${where}.`);
      const at = new Map(Array.from(ascending, (row, i) => [row, i]));
      return Array.from(rows, row => names[at.get(row)]);
    },
  });
}

/**
 * Text kept as codes into the texts it names (a table's column, kept as a
 * categorical's codes and categories), as an array of text: each read
 * gathers the texts of the rows it asks for, so none is held.
 *
 * @param {Object} column - The kept column's group, its `codes` and its `categories`
 * @param {string} path
 * @returns {Object}
 */
function namedText(column, path) {
  const codes = column.get('codes');
  const texts = column.get('categories');
  return Object.freeze({
    kind: 'array',
    path,
    name: path.slice(path.lastIndexOf('/') + 1),
    attrs: Object.freeze(encodingAttrs('string-array')),
    attributeType: () => null,
    shape: [...codes.shape],
    dtype: stringDtype({ variable: true, encoding: 'utf-8' }),
    chunks: null,
    fillValue: null,
    storedBytes: (selection, options) => codes.storedBytes(selection, options),
    async read(selection, options) {
      const [rows, named] = await Promise.all([codes.read(selection, options), texts.read(undefined, options)]);
      return Array.from(rows, code => named[code]);
    },
  });
}

/** The rows of a table counted from 0, as the index pandas gives a frame that names no row: 64-bit whole numbers. */
function countedRows(rows, path) {
  return computedArray({
    path,
    dtype: numericDtype('int', 8),
    shape: [rows],
    attrs: encodingAttrs('array'),
    storedBytes: async () => 0,
    computeRows: async (_options, from, to) => BigInt64Array.from({ length: to - from }, (_, at) => BigInt(from + at)),
    compute: async () => BigInt64Array.from({ length: rows }, (_, row) => BigInt(row)),
  });
}

/**
 * A kept table (or what stands in for it) presented as the data frame it is
 * written as: its columns in their order, text as text, indexed by the
 * count of its rows. On no axis, so it is one node on every base.
 *
 * @param {Object} node - The kept group: `column-order`, and a column a child
 * @param {string} path
 * @returns {Object}
 */
export function tableFrame(node, path) {
  const names = Array.from(attributeValue(node, 'column-order') ?? [], String);
  const first = node.get(names[0]);
  const [rows] = (isGroup(first) ? first.get('codes') : first).shape;
  return dataFrameView({
    path,
    index: countedRows(rows, joinPath(path, '_index')),
    columns: names.map(name => [name, () => {
      const column = node.get(name);
      const at = joinPath(path, name);
      return isGroup(column) ? namedText(column, at) : viewArray(column, { path: at, attrs: encodingAttrs('array') });
    }]),
  });
}

/** The store element type a Zarr data type string of a result names (`about.dtype`). */
function dtypeOf(descr, what) {
  return parseV2Dtype(descr, what).dtype;
}

/**
 * An array node of `shape` whose every value read refuses: the element's values are not in this browser now.
 *
 * @param {string} path
 * @param {Object} dtype
 * @param {number[]} shape
 * @param {() => Error} refusal - The error a read throws
 * @param {Record<string, unknown>} [attrs] - Its attributes: an array's encoding by default, none for a part of a sparse matrix
 * @returns {Object}
 */
function refusingArray(path, dtype, shape, refusal, attrs = encodingAttrs('array')) {
  const refuse = async () => {
    throw refusal();
  };
  return Object.freeze({
    kind: 'array',
    path,
    name: path.slice(path.lastIndexOf('/') + 1),
    attrs: Object.freeze({ ...attrs }),
    attributeType: () => null,
    shape: [...shape],
    dtype,
    chunks: null,
    fillValue: null,
    storedBytes: async () => null,
    read: refuse,
  });
}

/** JSON an `uns` element is whole in (`about.value`), as the nodes the element writer would have written. */
function unsValueNode(path, value) {
  if (typeof value === 'string') {
    return valueArray({ path, dtype: stringDtype({ variable: true, encoding: 'utf-8' }), shape: [], values: [value], attrs: encodingAttrs('string') });
  }
  if (typeof value === 'boolean') return valueArray({ path, dtype: BOOL_DTYPE, shape: [], values: Uint8Array.of(value ? 1 : 0), attrs: encodingAttrs('numeric-scalar') });
  if (typeof value === 'number') {
    return Number.isSafeInteger(value)
      ? valueArray({ path, dtype: numericDtype('int', 8), shape: [], values: BigInt64Array.of(BigInt(value)), attrs: encodingAttrs('numeric-scalar') })
      : valueArray({ path, dtype: numericDtype('float', 8), shape: [], values: Float64Array.of(value), attrs: encodingAttrs('numeric-scalar') });
  }
  if (Array.isArray(value)) {
    if (value.every(item => typeof item === 'string')) {
      return valueArray({ path, dtype: stringDtype({ variable: true, encoding: 'utf-8' }), shape: [value.length], values: [...value], attrs: encodingAttrs('string-array') });
    }
    if (value.every(item => typeof item === 'boolean')) return valueArray({ path, dtype: BOOL_DTYPE, shape: [value.length], values: Uint8Array.from(value, Number), attrs: encodingAttrs('array') });
    return valueArray({ path, dtype: numericDtype('float', 8), shape: [value.length], values: Float64Array.from(value, Number), attrs: encodingAttrs('array') });
  }
  // anndata's null element, as the element writer writes `null` (`nullElement`).
  if (value === null) return valueArray({ path, dtype: BOOL_DTYPE, shape: [], values: Uint8Array.of(0), attrs: encodingAttrs('null') });
  const entries = Object.entries(value);
  return viewGroup({ path, attrs: encodingAttrs('dict'), children: new Map(entries.map(([name, item]) => [name, () => unsValueNode(joinPath(path, name), item)])) });
}

/**
 * A stand-in for one element of a result whose values are not in this
 * browser now: a node true to what its record says of it (`about`: its
 * encoding, element type, shape, categories), on the scope's rows as the
 * result's own would be, whose value reads refuse with `ComputedNotMade`.
 * A categorical's categories, and an `uns` element said whole in its
 * record, are read from the record.
 *
 * @param {{id: string, slot: string, key: string, modality?: string|null, about: Object}} element
 * @param {string} path - Where the result would hold it (`/obs/leiden`)
 * @returns {Object}
 */
export function notMadeElement({ id, slot, key, about }, path) {
  const refusal = () => new ComputedNotMade({ id, slot, key });
  const shape = Array.isArray(about?.shape) ? about.shape.map(Number) : [];
  const what = `${slot}['${key}']`;
  const encoding = String(about?.encoding ?? '');
  if (encoding === 'categorical') {
    const categories = Array.isArray(about.categories) ? about.categories.map(String) : [];
    return viewGroup({
      path,
      attrs: { ...encodingAttrs('categorical'), ordered: about.ordered === true },
      children: new Map([
        ['codes', () => refusingArray(joinPath(path, 'codes'), dtypeOf(about.dtype ?? '|i1', what), shape, refusal)],
        ['categories', () => valueArray({
          path: joinPath(path, 'categories'),
          dtype: stringDtype({ variable: true, encoding: 'utf-8' }),
          shape: [categories.length],
          values: categories,
          attrs: encodingAttrs('string-array'),
        })],
      ]),
    });
  }
  if (encoding === 'nullable-integer' || encoding === 'nullable-boolean') {
    return viewGroup({
      path,
      attrs: encodingAttrs(encoding),
      children: new Map([
        ['values', () => refusingArray(joinPath(path, 'values'), dtypeOf(about.dtype ?? '<i4', what), shape, refusal)],
        ['mask', () => refusingArray(joinPath(path, 'mask'), BOOL_DTYPE, shape, refusal)],
      ]),
    });
  }
  if (encoding === 'dataframe' && slot === 'uns') {
    // A table, a column an array: its text is refused as text is read.
    const text = stringDtype({ variable: true, encoding: 'utf-8' });
    const rows = shape.slice(0, 1);
    const dtypes = about.dtypes ?? [];
    return viewGroup({
      path,
      attrs: { ...encodingAttrs('dataframe'), 'column-order': [...about.columns] },
      children: new Map(about.columns.map((name, at) => [name, () => {
        const numbers = dtypes[at] ?? null;
        return refusingArray(joinPath(path, name), numbers === null ? text : dtypeOf(numbers, what), rows, refusal, encodingAttrs(numbers === null ? 'string-array' : 'array'));
      }])),
    });
  }
  if (encoding === 'dataframe') {
    // A frame is kept as its rows: what stands in for them carries its columns, as the rows would.
    const columns = Array.isArray(about.columns) ? about.columns.map(String) : [];
    return refusingArray(path, dtypeOf(about.dtype ?? '<f4', what), shape, refusal, { ...encodingAttrs('array'), columns });
  }
  if (encoding === 'string-array') {
    // Cells are kept as their original positions, presented as names once they are here.
    return refusingArray(path, numericDtype('uint', 4), shape, refusal);
  }
  if (encoding === 'csr_matrix' || encoding === 'csc_matrix') {
    const lines = shape[encoding === 'csr_matrix' ? 0 : 1] ?? 0;
    const nnz = Number(about.nnz ?? 0);
    return viewGroup({
      path,
      attrs: { ...encodingAttrs(encoding), shape },
      children: new Map([
        ['data', () => refusingArray(joinPath(path, 'data'), dtypeOf(about.dtype ?? '<f4', what), [nnz], refusal, {})],
        ['indices', () => refusingArray(joinPath(path, 'indices'), numericDtype('int', 4), [nnz], refusal, {})],
        ['indptr', () => refusingArray(joinPath(path, 'indptr'), numericDtype('int', 4), [lines + 1], refusal, {})],
      ]),
    });
  }
  if (slot === 'uns') {
    if (about?.value !== undefined && about.value !== null) return unsValueNode(path, about.value);
    // A record of arrays not held: its entries are known only with its values.
    return viewGroup({ path, attrs: encodingAttrs('dict'), children: () => { throw refusal(); } });
  }
  return refusingArray(path, dtypeOf(about?.dtype ?? '<f4', what), shape, refusal);
}

/**
 * A group with elements added below it: `additions` names each by the path
 * of the group it joins (`obs`, `obsm`, `uns`, `mod/rna/var`, …) and its
 * key. A dataframe gains columns (`column-order` extended), a mapping
 * entries; a mapping the base lacks (a file without `obsp`) is made. The
 * base's own children keep their order and the added ones follow in the
 * order given. Each node is made on its first access. An addition `over`
 * is presented in the place of the base's own child of its key (it keeps
 * that child's place in every list); any other addition of a key the base
 * has is refused (`groupWith`).
 *
 * @param {Object} base - A root (or any group)
 * @param {Array<{parent: string, key: string, make: () => Object, over?: boolean}>} additions
 * @returns {Object}
 */
export function mountedRoot(base, additions) {
  if (additions.length === 0) return base;
  const tree = { added: new Map(), over: new Map(), below: new Map() };
  for (const { parent, key, make, over = false } of additions) {
    let at = tree;
    for (const name of parent.split('/').filter(Boolean)) {
      if (!at.below.has(name)) at.below.set(name, { added: new Map(), over: new Map(), below: new Map() });
      at = at.below.get(name);
    }
    if (at.added.has(key) || at.over.has(key)) throw new RangeError(`${parent}['${key}'] is presented once.`);
    (over ? at.over : at.added).set(key, make);
  }
  const extend = (group, { added, over, below }, path) => {
    const children = new Map(added);
    // Presented in the place of the group's own children of those names.
    const replaced = new Map([...over].filter(([name]) => group.has(name)));
    for (const [name, make] of over) if (!replaced.has(name)) children.set(name, make);
    for (const [name, sub] of below) {
      const child = group.get(name);
      if (isGroup(child)) replaced.set(name, () => extend(child, sub, joinPath(path, name)));
      else {
        // A mapping the base does not hold: made of the added entries alone.
        children.set(name, () => extend(viewGroup({ path: joinPath(path, name), attrs: encodingAttrs('dict'), children: new Map() }), sub, joinPath(path, name)));
      }
    }
    const frame = encodingType(group) === 'dataframe' && attributeValue(group, 'column-order') !== undefined;
    const withAdded = children.size === 0 ? group : frame ? extendedFrame(group, children) : groupWith(group, children);
    return replaced.size === 0 ? withAdded : groupWith(withAdded, new Map(), { within: replaced });
  };
  return extend(base, tree, base.path);
}
