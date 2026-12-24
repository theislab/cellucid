/**
 * The reader's surface proteins normalized by dsb: a computed matrix that
 * holds no value of its own (`element-slots.js` form `matrix`), read as the
 * matrix of counts it is made of and normalized as it is read
 * (`numerics/dsb-values.js`), by the background and the slope of each
 * protein and the noise of each cell its result holds.
 *
 * What a read costs is a read of the counts, as a matrix without its ambient
 * RNA is (`corrected.js`, whose `_madeMatrixAt` finds both): its gene index,
 * its row pointers, its kept cells. What differs is that a count of 0 has a
 * value too, so every protein has one in every cell the modality measured,
 * and it may be below 0. Each read answers what it would of a dense matrix of
 * these values: NaN in a cell with no protein count and of a protein with no
 * background.
 *
 * A method group of `AnnDataReader` (`reader.js`), mixed onto its
 * prototype: `this` is the reader. It writes the `rows` of a mounted entry.
 *
 * @module data/anndata/reader/normalized
 */

import { dsbBlock, dsbColumn, dsbRow } from '../../../numerics/dsb-values.js';
import { sharedOnce } from '../../../utils/abort.js';
import { allocateTypedArray } from '../../../utils/large-arrays.js';
import { sparseColumnOfDense } from '../../sparse-column-index.js';
import { readFloat32, readNumbers } from '../values.js';

/** The bytes a normalized matrix's rows take, a row: its noise (`f32`). */
export const NORMALIZED_ROW_BYTES = Float32Array.BYTES_PER_ELEMENT;

export class AnnDataReaderNormalizedMethods {
  /** The mounted matrix `element` names when it is proteins normalized by dsb (`_madeMatrixAt`), else null. @this {import('../reader.js').AnnDataReader} */
  _normalizedMatrix(element) {
    const made = this._madeMatrixAt(element);
    return made?.kind === 'normalized' ? made : null;
  }

  /**
   * The noise of each row of a base (`_madeRowsOn`): NaN in a cell the
   * modality did not measure, or with no protein count.
   *
   * @this {import('../reader.js').AnnDataReader}
   * @param {Object} entry
   * @param {'open'|'stored'} base
   * @param {{signal?: AbortSignal|null}} [options]
   * @returns {Promise<Float32Array>}
   */
  _normalizedNoise(entry, base, { signal = null } = {}) {
    this._requireMade(entry);
    const { noise } = entry.about.value;
    const { which, nodeOf } = this._madeRowsOn(entry, base);
    entry.rows[which] ??= sharedOnce(async options => {
      const node = nodeOf(this._madePart(entry, 'obs', noise));
      const read = await readFloat32(node, 0, node.shape[0], noise, options);
      entry.rowBytes += NORMALIZED_ROW_BYTES * read.length;
      this._noteMapsHeld();
      return read;
    });
    return entry.rows[which]({ signal });
  }

  /**
   * What each protein's values are made of, a number a protein on the
   * matrix's gene axis: a panel's, read whole.
   *
   * @this {import('../reader.js').AnnDataReader}
   * @param {Object} entry
   * @param {{signal?: AbortSignal|null}} [options]
   * @returns {Promise<import('../../../numerics/dsb-values.js').DsbProteins>}
   */
  async _normalizedProteins(entry, options = {}) {
    this._requireMade(entry);
    const { mean, sd, slope } = entry.about.value;
    const [center, spread, follows] = await Promise.all([mean, sd, slope].map(key => {
      const node = this._mountedNode(this._madePart(entry, 'var', key), 'stored');
      return readNumbers(node, 0, node.shape[0], key, options);
    }));
    return Object.freeze({ mean: center, sd: spread, slope: follows });
  }

  /**
   * What a node of the normalized matrix on a base is worked out by (`views/normalized-matrix.js`).
   *
   * @this {import('../reader.js').AnnDataReader}
   * @param {Object} entry
   * @returns {import('../views/normalized-matrix.js').Normalization}
   */
  _normalizationOf(entry) {
    return { noise: options => this._normalizedNoise(entry, 'stored', options), proteins: options => this._normalizedProteins(entry, options) };
  }

  /**
   * Proteins on the open cells, each a dense column.
   *
   * @this {import('../reader.js').AnnDataReader}
   * @param {{entry: Object, of: string}} normalized
   * @param {ReadonlyArray<number>} proteins
   * @param {Object} options - As `getMatrixColumns` takes them
   * @returns {Promise<Float32Array[]>}
   */
  async _normalizedColumns({ entry, of }, proteins, { onPartial = null, ...options }) {
    const { signal = null } = options;
    const [noise, background] = await Promise.all([this._normalizedNoise(entry, 'open', { signal }), this._normalizedProteins(entry, { signal })]);
    const first = options.rows?.[0] ?? 0;
    const normalized = (column, k) => {
      dsbColumn(column, first, background, proteins[k], noise);
      return column;
    };
    const columns = await this.getMatrixColumns(of, proteins, { ...options, onPartial: onPartial === null ? null : (k, values, cells) => onPartial(k, normalized(values, k), cells) });
    return columns.map(normalized);
  }

  /**
   * Proteins on the open cells, each as its entries: a value of nearly every cell.
   *
   * @this {import('../reader.js').AnnDataReader}
   * @param {{entry: Object, of: string}} normalized
   * @param {ReadonlyArray<number>} proteins
   * @param {{signal?: AbortSignal|null, owner?: string|null}} options
   */
  async _normalizedColumnsSparse(normalized, proteins, options) {
    return (await this._normalizedColumns(normalized, proteins, options)).map(sparseColumnOfDense);
  }

  /**
   * Whether the modality measured each of `cells` (open cells), or null: every one.
   *
   * @this {import('../reader.js').AnnDataReader}
   * @param {string} of - The matrix of counts
   * @param {ArrayLike<number>} cells
   * @param {{signal?: AbortSignal|null}} options
   * @returns {Promise<((at: number) => boolean)|null>}
   */
  async _measuredOf(of, cells, options) {
    const rows = await this._cellsOf(this._requireMatrixElement(of), options);
    return rows === null ? null : at => rows[cells[at]] >= 0;
  }

  /**
   * Proteins in some cells, each as its entries.
   *
   * @this {import('../reader.js').AnnDataReader}
   * @param {{entry: Object, of: string}} normalized
   * @param {ReadonlyArray<number>|Uint32Array} cells
   * @param {ReadonlyArray<number>|Uint32Array} proteins
   * @param {Object} options - As `getMatrixCellSubset` takes them
   */
  async _normalizedCellSubset({ entry, of }, cells, proteins, options) {
    const { signal = null } = options;
    // A cell the modality did not measure is an entry of the counts already, one of no value.
    const [noise, background, block] = await Promise.all([
      this._normalizedNoise(entry, 'open', { signal }), this._normalizedProteins(entry, { signal }), this.getMatrixCellSubset(of, cells, proteins, options),
    ]);
    const noiseOf = Float32Array.from({ length: cells.length }, (_, at) => noise[cells[at]]);
    const pointers = allocateTypedArray(Float64Array, proteins.length + 1, 'Cell subset pointers');
    const cellIndex = allocateTypedArray(Int32Array, proteins.length * cells.length, 'Cell subset cells');
    const values = allocateTypedArray(Float32Array, proteins.length * cells.length, 'Cell subset values');
    const column = allocateTypedArray(Float32Array, cells.length, 'Cell subset values');
    let at = 0;
    for (let k = 0; k < proteins.length; k++) {
      column.fill(0);
      for (let entryAt = block.pointers[k]; entryAt < block.pointers[k + 1]; entryAt++) column[block.cellIndex[entryAt]] = block.values[entryAt];
      dsbColumn(column, 0, background, proteins[k], noiseOf);
      for (let cell = 0; cell < cells.length; cell++) {
        if (column[cell] === 0) continue;
        cellIndex[at] = cell;
        values[at++] = column[cell];
      }
      pointers[k + 1] = at;
    }
    return { ...block, pointers, cellIndex: cellIndex.slice(0, at), values: values.slice(0, at) };
  }

  /**
   * Cells' rows, handed out part by part: every protein of each cell the modality measured.
   *
   * @this {import('../reader.js').AnnDataReader}
   * @param {{entry: Object, of: string}} normalized
   * @param {ReadonlyArray<number>} cells
   * @param {{signal?: AbortSignal|null, partEntries?: number|null, onPart: (part: Object) => void}} options - As `readMatrixRows` takes them
   */
  async _normalizedMatrixRows({ entry, of }, cells, { onPart, ...options }) {
    const { signal = null } = options;
    const [noise, background, measured] = await Promise.all([
      this._normalizedNoise(entry, 'open', { signal }), this._normalizedProteins(entry, { signal }), this._measuredOf(of, cells, { signal }),
    ]);
    const width = background.mean.length;
    const row = allocateTypedArray(Float32Array, width, 'Cell row values');
    let entries = 0;
    const read = await this.readMatrixRows(of, cells, {
      ...options,
      onPart: ({ first, count, pointers, genes, values }) => {
        const out = {
          first, count, pointers: allocateTypedArray(Float64Array, count + 1, 'Cell row pointers'),
          genes: allocateTypedArray(Int32Array, count * width, 'Cell row genes'), values: allocateTypedArray(Float32Array, count * width, 'Cell row values'),
        };
        let at = 0;
        for (let i = 0; i < count; i++) {
          if (measured?.(first + i) !== false) {
            row.fill(0);
            for (let k = pointers[i]; k < pointers[i + 1]; k++) row[genes[k]] = values[k];
            dsbRow(row, 0, width, 0, background, noise[cells[first + i]]);
            for (let protein = 0; protein < width; protein++) {
              if (row[protein] === 0) continue;
              out.genes[at] = protein;
              out.values[at++] = row[protein];
            }
          }
          out.pointers[i + 1] = at;
        }
        entries += at;
        onPart({ ...out, genes: out.genes.slice(0, at), values: out.values.slice(0, at) });
      },
    });
    return { ...read, entries };
  }

  /**
   * How a pass's blocks of a normalized matrix are made of the blocks of its
   * counts (`matrix-pass.js`), each in the place it was read into.
   *
   * @this {import('../reader.js').AnnDataReader}
   * @param {Object} entry
   * @param {{byGenes: boolean, genes: Int32Array|null, geneCount: number, rows: number, storedRows: ArrayLike<number>|null}} pass - `genes`: the
   *   selected (null: every one); `rows`: its pass rows
   * @param {{signal?: AbortSignal|null}} options
   * @returns {Promise<(from: number, to: number, out: {ptr: Int32Array, minor: Int32Array, val: Float32Array}) => number>} Of a block of majors
   *   `[from, to)`: its entries
   */
  async _normalizedPass(entry, { byGenes, genes, geneCount, rows, storedRows }, { signal = null }) {
    const [noise, background] = await Promise.all([this._normalizedNoise(entry, 'stored', { signal }), this._normalizedProteins(entry, { signal })]);
    return (from, to, out) => dsbBlock(out, {
      majors: to - from, minors: byGenes ? rows : geneCount, byProtein: byGenes, rows: storedRows, proteins: genes, first: from,
    }, background, noise);
  }
}
