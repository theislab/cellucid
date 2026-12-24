/**
 * The reader's `obsm`: an `obsm` array checked, its rows in slabs and their cost, its selected
 * columns (of the open cells, a range, or listed cells), and the embedding,
 * cell-order digest and vector-field payloads made of them
 * (`embedding-payload.js`, which the reader holds as `_payloads`). A data
 * frame of numbers (a computed fate table, a reduction a package read back
 * as a frame) is read as the array of its columns (`columnsArray`), so it is
 * drawn, mapped and read as a latent space as an array is.
 *
 * A method group of `AnnDataReader` (`reader.js`), mixed onto its
 * prototype: `this` is the reader. It writes no field.
 *
 * @module data/anndata/reader/obsm
 */

import { requireObsmColumnSelection } from '../../data-mapping-candidates.js';
import { isAnnDataNumericValueKind } from '../../anndata-value-kinds.js';
import { allocateTypedArray } from '../../../utils/large-arrays.js';
import { isGroup } from '../../../formats/store.js';
import {
  AnnDataFormatError,
  attributeValue,
  child,
  encodingType,
  requireMapping,
  shapeOf,
  validateArrayEncoding,
  valueKind,
} from '../elements.js';
import { columnsArray } from '../views/view-nodes.js';
import { asNumbers, readRowSlabs, readRowsInStoreOrder, scatterRows } from '../values.js';
import { gatheredArray, runsOfPositions } from '../views/cell-subset.js';
import { formatCount, formatCountOf } from '../../../utils/format-units.js';
import { requirePositions } from '../positions.js';
import { ContractError } from '../../../utils/errors.js';

export class AnnDataReaderObsmMethods {
  /**
   * One dense numeric `obsm` array, checked: one row per cell, one or two
   * dimensions; a data frame whose every column is numbers as the array of
   * its columns, in their order (loaded first: `_readyObsm`). Of the open
   * cells' root unless another is named: a computation reads the store as
   * stored (`compute-reads.js`: `root` the stored root, `rows` its cells).
   * @this {import('../reader.js').AnnDataReader}
   * @param {string} key
   * @param {{root?: Object, rows?: number}} [of]
   */
  _obsmArray(key, of = {}) {
    const root = of.root ?? this._root;
    const rows = of.rows ?? this._nObs;
    const label = `obsm['${key}']`;
    const obsm = requireMapping(child(root, 'obsm'), this._format, `${this._format.file} obsm mapping`);
    if (!obsm.has(key)) throw Object.assign(new Error(`${label} does not exist in this file`), { code: 'obsm-missing' });
    let array = obsm.get(key);
    if (isGroup(array) && encodingType(array) === 'dataframe') {
      const order = attributeValue(array, 'column-order');
      const names = Array.isArray(order) ? order.map(String) : [];
      if (names.length === 0) throw new AnnDataFormatError('anndata-obsm-frame-empty', `${label} is a data frame with no columns; Cellucid reads a data frame of numbers as an array`);
      const other = names.find(name => {
        const column = array.get(name);
        return isGroup(column) || !isAnnDataNumericValueKind(valueKind(column)) || column.shape.length !== 1;
      });
      if (other !== undefined) throw new AnnDataFormatError('anndata-obsm-frame-text', `${label} column '${other}' holds no numbers; Cellucid reads a data frame as an array only when every column holds numbers`);
      array = columnsArray(array, names, { path: array.path });
    }
    if (isGroup(array)) {
      // A sparse matrix, an awkward array: named, never misread.
      const encoding = attributeValue(array, 'encoding-type');
      throw new AnnDataFormatError('anndata-obsm-not-dense',
        `${label} is ${typeof encoding === 'string' && encoding.length > 0 ? `an '${encoding}' element` : 'a group'}, ` +
        'not a dense array; Cellucid reads embeddings stored as dense numeric arrays'
      );
    }
    if (valueKind(array) === 'string') {
      throw new AnnDataFormatError('anndata-obsm-text', `${label} holds text, not numbers; Cellucid reads embeddings stored as dense numeric arrays`);
    }
    validateArrayEncoding(array, this._format, label, 'array');
    const shape = shapeOf(array, label);
    if (shape.length !== 1 && shape.length !== 2) throw new AnnDataFormatError('anndata-obsm-rank', `${label} must be a one- or two-dimensional array`);
    if (shape[0] !== rows) throw new AnnDataFormatError('anndata-obsm-rows', `${label} has ${formatCountOf(shape[0], 'row')} but the dataset has ${formatCountOf(rows, 'cell')}`);
    if (!isAnnDataNumericValueKind(valueKind(array))) throw new AnnDataFormatError('anndata-obsm-dtype', `${label} must use a numeric dtype`);
    return { array, shape, width: shape.length === 1 ? 1 : shape[1], label };
  }

  /**
   * Load the `obsm` element `key` with its children's metadata: a data
   * frame's columns are known only then (opening loads `obsm` to its
   * elements, not below them).
   * @this {import('../reader.js').AnnDataReader}
   * @param {string} key
   * @param {AbortSignal|null} signal
   */
  _readyObsm(key, signal) {
    return this._ready([{ path: `obsm/${key}`, depth: 1 }], { signal });
  }

  /**
   * Every row of `obsm[key]`, every column, in row order, one slab at a
   * time, so the array is never held whole: `visit(block, rowStart, rowEnd)`
   * receives row-major values (numbers, or BigInts for 64-bit integers) and
   * runs synchronously. `signal` cancels the pass; `kind` and `label` name
   * the activity it runs under (an embedding read, by default).
   *
   * @this {import('../reader.js').AnnDataReader}
   * @param {string} key
   * @param {(block: ArrayLike<number|bigint>, rowStart: number, rowEnd: number) => void} visit
   * @param {{signal?: AbortSignal|null, kind?: string, label?: string|null}} [options]
   * @returns {Promise<number>} The array's width
   */
  async forEachObsmRowSlab(key, visit, { signal = null, kind = 'embedding', label: activityLabel = null } = {}) {
    this._ensureOpen();
    const generation = this._generation;
    await this._readyObsm(key, signal);
    const { array, shape, width, label } = this._obsmArray(key);
    return this._track(kind, activityLabel ?? label, async readOptions => {
      for await (const slab of readRowSlabs(array, 0, shape[0], readOptions)) {
        this._assertGeneration(generation, `reading ${label}`);
        visit(slab.values, slab.rowStart, slab.rowEnd);
      }
      return width;
    }, signal);
  }

  /**
   * What reading all of `obsm[key]` costs: its stored (compressed) bytes, or
   * null when the store cannot say without reading (a Zarr folder over HTTP
   * lists no sizes), and its bytes as values.
   *
   * @this {import('../reader.js').AnnDataReader}
   * @param {string} key
   * @param {{signal?: AbortSignal|null}} [options]
   * @returns {Promise<{storedBytes: number|null, valueBytes: number}>}
   */
  async obsmReadCost(key, { signal = null } = {}) {
    this._ensureOpen();
    await this._readyObsm(key, signal);
    const { array, shape } = this._obsmArray(key);
    const valueBytes = shape.reduce((product, extent) => product * extent, 1) * (array.dtype?.bytes ?? 8);
    let storedBytes = null;
    if (typeof array.storedBytes === 'function') {
      storedBytes = await array.storedBytes(shape.map(extent => [0, extent]), { signal });
    }
    return { storedBytes: Number.isFinite(storedBytes) ? storedBytes : null, valueBytes };
  }

  /**
   * The selected columns of one dense `obsm` array, unnormalized, one row per
   * cell, `result[row * columns.length + i]`: float32 values for a float32
   * array (exactly as stored, half the bytes), float64 for any other numeric
   * type (64-bit integers converted as `Number` does). Only the
   * selected columns' chunks are read: a selection spanning at most twice
   * its own width is read as one column range, otherwise column by column,
   * every range at once. `signal` cancels the read; `reason` says what the
   * read is for (its activity's label). `cells`: listed open cells alone,
   * in their order (an export's), their rows read in the stored order
   * (`gatheredArray`): never every open row between them (on a uniform
   * share they are every open row, every chunk: 25_decisions_exports.md).
   * @this {import('../reader.js').AnnDataReader}
   */
  async readObsmColumns(key, columns, { signal = null, rows = null, cells = null, reason = null } = {}) {
    this._ensureOpen();
    const generation = this._generation;
    await this._readyObsm(key, signal);
    const { array, shape, width, label } = this._obsmArray(key);
    const selected = requireObsmColumnSelection(columns, width, label);
    if (cells !== null) {
      if (rows !== null) throw new ContractError('read-cells-and-range', `${label} is read for listed cells or a range of rows, not both`);
      const listed = requirePositions(cells, shape[0], `${label} row`);
      const gathered = gatheredArray(array, runsOfPositions(listed), { mergeGapBytes: () => this._mergeGapBytes(), chunks: this._decodedChunks });
      const what = `${label} columns ${selected.join(', ')}, ${formatCountOf(listed.length, 'listed cell')}${reason === null ? '' : ` (${reason})`}`;
      return this._track('embedding', what, readOptions =>
        this._readObsmColumns(gathered, gathered.shape, selected, label, generation, readOptions), signal);
    }
    const asked = this._rowRange(rows, label);
    const range = asked ?? { start: 0, end: shape[0] };
    // The activity names the open cells read and what for, so a trace tells
    // a growth step's added rows from a whole read.
    const what = `${label} columns ${selected.join(', ')}`
      + (asked === null ? `, every open cell` : `, open cells ${formatCount(asked.start)}–${formatCount(asked.end)}`)
      + (reason === null ? '' : ` (${reason})`);
    return this._track('embedding', what, readOptions =>
      this._readObsmColumns(array, shape, selected, label, generation, readOptions, range), signal);
  }

  /** @this {import('../reader.js').AnnDataReader} @private */
  async _readObsmColumns(array, shape, selected, label, generation, readOptions, { start: firstRow, end: endRow } = { start: 0, end: shape[0] }) {
    const nRows = endRow - firstRow;
    const nColumns = selected.length;
    const stored32 = valueKind(array) === 'float' && array.dtype?.bytes === 4;
    /** @type {import('../../../utils/large-arrays.js').TypedArrayConstructor<Float32Array|Float64Array>} */
    const ValuesType = stored32 ? Float32Array : Float64Array;
    const result = allocateTypedArray(ValuesType, nRows * nColumns, label);
    // Rows in the order the store reads them fastest (a view's in the
    // stored order, `readRowsInStoreOrder`), each put in its place.
    if (shape.length === 1) {
      for await (const { values, runs } of readRowsInStoreOrder(array, firstRow, endRow, readOptions)) {
        // 64-bit integers (Visium or Xenium pixel coordinates) through their words.
        scatterRows(asNumbers(values, label), 1, runs, result, firstRow);
      }
    } else {
      const first = Math.min(...selected);
      const last = Math.max(...selected) + 1;
      const ranges = last - first <= 2 * nColumns
        ? [[first, last, selected.map((column, index) => [column, index])]]
        : selected.map((column, index) => [column, column + 1, [[column, index]]]);
      await Promise.all(ranges.map(async ([from, to, picks]) => {
        const blockWidth = to - from;
        // Every column of the range asked for, in order: a slab is already
        // laid out as the output is.
        const whole = blockWidth === nColumns && picks.every(([column, output], i) => column === from + i && output === i);
        for await (const { values, runs } of readRowsInStoreOrder(array, firstRow, endRow, { ...readOptions, columns: [from, to] })) {
          const block = asNumbers(values, label);
          if (whole) {
            scatterRows(block, nColumns, runs, result, firstRow);
            continue;
          }
          if (runs.rows !== undefined) {
            // A row a value row (`readRowsInStoreOrder`).
            for (let row = 0; row < runs.rows.length; row++) {
              const at = (runs.rows[row] - firstRow) * nColumns;
              for (const [column, outputColumn] of picks) result[at + outputColumn] = block[row * blockWidth + column - from];
            }
            continue;
          }
          for (let r = 0; r < runs.count; r++) {
            const at = runs.starts[r] - firstRow - runs.offsets[r];
            for (const [column, outputColumn] of picks) {
              const offset = column - from;
              for (let row = runs.offsets[r]; row < runs.offsets[r + 1]; row++) {
                result[(at + row) * nColumns + outputColumn] = block[row * blockWidth + offset];
              }
            }
          }
        }
      }));
    }
    this._assertGeneration(generation, `reading ${label}`);
    return result;
  }

  /**
   * One embedding's display coordinates, checked and normalized here
   * (`EmbeddingPayloads.embedding`), with their display transform and
   * bounds. `signal` cancels the read.
   *
   * @this {import('../reader.js').AnnDataReader}
   * @param {string} key
   * @param {ReadonlyArray<number>} columns
   * @param {boolean} normalize
   * @param {{signal?: AbortSignal|null, rows?: [number, number]|null, pieces?: import('../../embedding-payload.js').PieceSinks, turned?: boolean}} [options] -
   *   `rows`: only rows `[start, end)` of the open cells, in the embedding's
   *   frame (`EmbeddingPayloads.embedding`); `pieces`: where the
   *   coordinates go as they are made; `turned`: shown half a turn about x
   *   (`EmbeddingPayloads.embedding`)
   * @returns {Promise<import('../../embedding-payload.js').EmbeddingPayload>}
   */
  readEmbedding(key, columns, normalize, { signal = null, rows = null, pieces = undefined, turned = false } = {}) {
    this._ensureOpen();
    const range = this._rowRange(rows, `obsm['${key}']`);
    return this._payloads.embedding(key, [...columns], normalize, { signal, rows: range === null ? null : [range.start, range.end], pieces, turned });
  }

  /**
   * The cell-order digest of one embedding over the open cells
   * (`cell-order-digest.js`, `EmbeddingPayloads.cellOrderDigest`): its
   * stored values, each cell named by its original position, summed as
   * they were read. `signal` cancels what is read for it.
   *
   * @this {import('../reader.js').AnnDataReader}
   * @param {string} key
   * @param {ReadonlyArray<number>} columns
   * @param {{signal?: AbortSignal|null}} [options]
   * @returns {Promise<string>}
   */
  async readCellOrderDigest(key, columns, { signal = null } = {}) {
    this._ensureOpen();
    await this._readyObsm(key, signal);
    const { width, label } = this._obsmArray(key);
    return this._payloads.cellOrderDigest(key, [...requireObsmColumnSelection(columns, width, label)], { signal });
  }

  /**
   * One vector field's display vectors, scaled here by the transform of the
   * embedding it is bound to (`EmbeddingPayloads.vectors`), with the largest
   * magnitude. `signal` cancels the reads.
   *
   * @this {import('../reader.js').AnnDataReader}
   * @param {string} key
   * @param {ReadonlyArray<number>} columns
   * @param {{key: string, columns: ReadonlyArray<number>}} embedding
   * @param {boolean} normalize
   * @param {{signal?: AbortSignal|null, rows?: [number, number]|null, pieces?: import('../../embedding-payload.js').PieceSinks, turned?: boolean}} [options] -
   *   `pieces`: where the vectors go as they are made; `turned`: the
   *   embedding is shown so (`EmbeddingPayloads.vectors`)
   * @returns {Promise<{vectors: Float32Array, maxMagnitude: number, unplacedCount: number, unplacedNames: string[]}>}
   *   `unplacedCount`: cells without a vector, the first named
   */
  readVectorField(key, columns, embedding, normalize, { signal = null, rows = null, pieces = undefined, turned = false } = {}) {
    this._ensureOpen();
    const range = this._rowRange(rows, `obsm['${key}']`);
    return this._payloads.vectors(
      key,
      [...columns],
      { key: embedding.key, columns: [...embedding.columns] },
      normalize,
      { signal, rows: range === null ? null : [range.start, range.end], pieces, turned }
    );
  }
}
