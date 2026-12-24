/**
 * The reader's corrected matrices: a computed matrix that holds no value of
 * its own (`element-slots.js` form `matrix`), read as the matrix it is made
 * of and corrected cell by cell and gene by gene as it is read
 * (`numerics/corrected-counts.js`).
 *
 * Every read of one is a read of the matrix it is made of: the gene index,
 * the row pointers, the gene sample, the kept cells and what a read costs are
 * that matrix's, shared with its own reads (`matrices.js`
 * `_requireMatrixElement` answers it under the corrected name). What is
 * worked out here is what each value is corrected by: of a row the share that
 * is ambient and its cluster, read once for the open cells and once for the
 * matrix's stored rows and held with the mounted elements; of a gene its
 * ratios, read from the result for the genes read.
 *
 * A method group of `AnnDataReader` (`reader.js`), mixed onto its
 * prototype: `this` is the reader. It writes the `rows` of a mounted entry.
 *
 * @module data/anndata/reader/corrected
 */

import { correctGene, correctRow, correctedRowsInto } from '../../../numerics/corrected-counts.js';
import { sharedOnce } from '../../../utils/abort.js';
import { ContractError } from '../../../utils/errors.js';
import { allocateTypedArray } from '../../../utils/large-arrays.js';
import { madeKindOf } from '../../kept/computed-format.js';
import { ComputedNotMade } from '../../kept/not-made.js';
import { child } from '../elements.js';
import { elementPath, matrixPath } from '../element-slots.js';
import { readFloat32, readInt32 } from '../values.js';
import { refKey } from './mounted.js';

/** The bytes a corrected matrix's rows take, a row: its odds (`f64`) and its cluster's column (`i32`). */
export const CORRECTED_ROW_BYTES = Float64Array.BYTES_PER_ELEMENT + Int32Array.BYTES_PER_ELEMENT;

/** Ascending genes `[from, to)`. */
const genesBetween = (from, to) => {
  const genes = allocateTypedArray(Int32Array, to - from, 'Genes read');
  for (let k = 0; k < genes.length; k++) genes[k] = from + k;
  return genes;
};

export class AnnDataReaderCorrectedMethods {
  /**
   * The mounted matrix the path `element` names, when it is one made of
   * another: the entry, and the path of the matrix it is made of (`of`). The
   * default modality's is at the root's path too. Null for any other.
   *
   * @this {import('../reader.js').AnnDataReader}
   * @param {string} element - `layers/<name>`, `mod/<m>/layers/<name>`
   * @returns {{entry: Object, of: string, kind: 'corrected'|'normalized'|null}|null}
   */
  _madeMatrixAt(element) {
    const at = typeof element !== 'string' ? null : /^(?:mod\/([^/]+)\/)?layers\/([^/]+)$/.exec(element);
    if (at === null || this._mounted.size === 0) return null;
    const [, named = null, key] = at;
    const entry = this._mounted.get(refKey({ slot: 'layers', key, modality: named }))
      ?? (named === null && this._defaultModality ? this._mounted.get(refKey({ slot: 'layers', key, modality: this._defaultModality })) : undefined);
    return entry === undefined ? null : { entry, of: matrixPath({ ...entry.about.value.of, modality: named }), kind: madeKindOf(entry.about.value) };
  }

  /** The mounted matrix `element` names when it is counts without their ambient RNA (`_madeMatrixAt`), else null. @this {import('../reader.js').AnnDataReader} */
  _correctedMatrix(element) {
    const made = this._madeMatrixAt(element);
    return made?.kind === 'corrected' ? made : null;
  }

  /**
   * An element of the same result a matrix made of another is worked out from.
   *
   * @this {import('../reader.js').AnnDataReader}
   */
  _madePart(entry, slot, key) {
    const part = this._mounted.get(refKey({ slot, key, modality: entry.modality }));
    if (part?.id !== entry.id) throw new ContractError('corrected-part', `layers['${entry.key}'] is worked out from ${slot}['${key}'], which its result does not hold.`);
    return part;
  }

  /** Refuse a read of values whose result is not in this browser now: its reader's client has it made (`kept/not-made.js`). @this {import('../reader.js').AnnDataReader} */
  _requireMade(entry) {
    if (!this._mountedResults.get(entry.id).made) throw new ComputedNotMade(entry);
  }

  /**
   * The base a matrix made of another reads its rows' numbers on, and each
   * per-cell element of its result there: the open cells of the dataset
   * (`'open'`), or the stored rows of the matrix (`'stored'`: a modality's
   * own). The same rows where the open cells are the stored rows, and the
   * matrix no modality's.
   *
   * @this {import('../reader.js').AnnDataReader}
   * @param {Object} entry
   * @param {'open'|'stored'} base
   * @returns {{which: string, nodeOf: (part: Object) => Object}}
   */
  _madeRowsOn(entry, base) {
    const which = base === 'open' && entry.modality === null ? this._baseOf('open') : base;
    return { which, nodeOf: part => (base === 'open' && entry.modality !== null ? this._presentedNode(part, 'open') : this._mountedNode(part, which)) };
  }

  /**
   * What each row of a base is corrected by: the open cells of the dataset
   * (`'open'`), or the stored rows of the matrix (`'stored'`: a modality's own).
   *
   * @this {import('../reader.js').AnnDataReader}
   * @param {Object} entry
   * @param {'open'|'stored'} base
   * @param {{signal?: AbortSignal|null}} [options]
   * @returns {Promise<import('../../../numerics/corrected-counts.js').CorrectedRows>}
   */
  _correctedRows(entry, base, { signal = null } = {}) {
    this._requireMade(entry);
    const { share, groups } = entry.about.value;
    const [shares, clusters] = [share, groups].map(key => this._madePart(entry, 'obs', key));
    const { which, nodeOf } = this._madeRowsOn(entry, base);
    entry.rows[which] ??= sharedOnce(async options => {
      const [values, column] = [nodeOf(shares), nodeOf(clusters)];
      const n = values.shape[0];
      const [read, codes] = await Promise.all([readFloat32(values, 0, n, share, options), readInt32(column.get('codes'), 0, n, groups, options)]);
      const rows = { odds: allocateTypedArray(Float64Array, n, 'Ambient shares'), columns: allocateTypedArray(Int32Array, n, 'Ambient shares') };
      correctedRowsInto(read, codes, rows);
      entry.rowBytes += CORRECTED_ROW_BYTES * n;
      this._noteMapsHeld();
      return Object.freeze(rows);
    });
    return entry.rows[which]({ signal });
  }

  /**
   * How many clusters a corrected matrix's counts are corrected by, as its result's record says.
   *
   * @this {import('../reader.js').AnnDataReader}
   * @param {Object} entry
   * @returns {number}
   */
  _correctedClusters(entry) {
    return Number(this._madePart(entry, 'varm', entry.about.value.ratio).about.shape[1]);
  }

  /** The result's own rows of its ratios: a row a gene, a column a cluster, in the order of the clusters' categories. @this {import('../reader.js').AnnDataReader} */
  _correctedRatioRows(entry) {
    this._requireMade(entry);
    return child(this._mountedResults.get(entry.id).root, elementPath(this._madePart(entry, 'varm', entry.about.value.ratio)));
  }

  /**
   * The ratios of `genes` (positions on the matrix's gene axis, in any
   * order), a row each. The genes that lie in one block of the kept table
   * are read at once, the rows between them with them.
   *
   * @this {import('../reader.js').AnnDataReader}
   * @param {Object} entry
   * @param {ArrayLike<number>} genes
   * @param {{signal?: AbortSignal|null}} [options]
   * @returns {Promise<{values: Float32Array, width: number}>}
   */
  async _correctedRatios(entry, genes, { signal = null } = {}) {
    const rows = this._correctedRatioRows(entry);
    const width = rows.shape[1];
    const block = rows.chunks?.[0] ?? rows.shape[0];
    const values = allocateTypedArray(Float32Array, genes.length * width, 'Ambient ratios');
    const order = Uint32Array.from({ length: genes.length }, (_, k) => k).sort((a, b) => genes[a] - genes[b]);
    for (let from = 0, to = 0; from < order.length; from = to) {
      const low = genes[order[from]];
      while (to < order.length && Math.floor(genes[order[to]] / block) === Math.floor(low / block)) to++;
      const read = await rows.read([[low, genes[order[to - 1]] + 1], [0, width]], { signal });
      for (let k = from; k < to; k++) {
        const at = (genes[order[k]] - low) * width;
        values.set(read.subarray(at, at + width), order[k] * width);
      }
    }
    return { values, width };
  }

  /**
   * What a node of the corrected matrix on a base is worked out by (`views/corrected-matrix.js`).
   *
   * @this {import('../reader.js').AnnDataReader}
   * @param {Object} entry
   * @returns {import('../views/corrected-matrix.js').Correction}
   */
  _correctionOf(entry) {
    return {
      rows: options => this._correctedRows(entry, 'stored', options),
      ratios: (from, to, options) => this._correctedRatios(entry, genesBetween(from, to), options),
    };
  }

  /**
   * Genes on the open cells, each a dense column, corrected: `read` reads
   * them of the matrix it is made of (`gene-columns.js`).
   *
   * @this {import('../reader.js').AnnDataReader}
   * @param {{entry: Object, of: string}} corrected
   * @param {ReadonlyArray<number>} genes
   * @param {Object} options - As `getMatrixColumns` takes them
   * @returns {Promise<Float32Array[]>}
   */
  async _correctedColumns({ entry, of }, genes, { onPartial = null, ...options }) {
    const { signal = null } = options;
    const [rows, { values: ratios, width }] = await Promise.all([this._correctedRows(entry, 'open', { signal }), this._correctedRatios(entry, genes, { signal })]);
    const first = options.rows?.[0] ?? 0;
    const corrected = (column, k) => {
      correctGene(column, 0, column.length, { first }, rows, ratios, k * width);
      return column;
    };
    const columns = await this.getMatrixColumns(of, genes, { ...options, onPartial: onPartial === null ? null : (k, values, cells) => onPartial(k, corrected(values, k), cells) });
    return columns.map(corrected);
  }

  /**
   * Genes on the open cells, each as its entries, corrected.
   *
   * @this {import('../reader.js').AnnDataReader}
   * @param {{entry: Object, of: string}} corrected
   * @param {ReadonlyArray<number>} genes
   * @param {{signal?: AbortSignal|null, owner?: string|null}} options
   */
  async _correctedColumnsSparse({ entry, of }, genes, options) {
    const { signal = null } = options;
    const [rows, { values: ratios, width }, columns] = await Promise.all([
      this._correctedRows(entry, 'open', { signal }), this._correctedRatios(entry, genes, { signal }), this.getMatrixColumnsSparse(of, genes, options),
    ]);
    columns.forEach(({ indices: minor, values }, k) => correctGene(values, 0, values.length, { minor }, rows, ratios, k * width));
    return columns;
  }

  /**
   * Genes in some cells, each as its entries, corrected.
   *
   * @this {import('../reader.js').AnnDataReader}
   * @param {{entry: Object, of: string}} corrected
   * @param {ReadonlyArray<number>|Uint32Array} cells
   * @param {ReadonlyArray<number>|Uint32Array} genes
   * @param {Object} options - As `getMatrixCellSubset` takes them
   */
  async _correctedCellSubset({ entry, of }, cells, genes, options) {
    const { signal = null } = options;
    const [rows, { values: ratios, width }, block] = await Promise.all([
      this._correctedRows(entry, 'open', { signal }), this._correctedRatios(entry, genes, { signal }), this.getMatrixCellSubset(of, cells, genes, options),
    ]);
    for (let k = 0; k < genes.length; k++) {
      correctGene(block.values, block.pointers[k], block.pointers[k + 1], { minor: block.cellIndex, rowOf: cells }, rows, ratios, k * width);
    }
    return block;
  }

  /**
   * Cells' rows, handed out part by part, corrected: of the ratios the
   * columns of the cells' clusters are read, one at a time.
   *
   * @this {import('../reader.js').AnnDataReader}
   * @param {{entry: Object, of: string}} corrected
   * @param {ReadonlyArray<number>} cells
   * @param {{signal?: AbortSignal|null, partEntries?: number|null, onPart: (part: Object) => void}} options - As `readMatrixRows` takes them
   */
  async _correctedMatrixRows({ entry, of }, cells, { onPart, ...options }) {
    const { signal = null } = options;
    const rows = await this._correctedRows(entry, 'open', { signal });
    const table = this._correctedRatioRows(entry);
    const ratiosOf = new Map();
    for (let i = 0; i < cells.length; i++) {
      const column = rows.columns[cells[i]];
      if (rows.odds[cells[i]] > 0 && !ratiosOf.has(column)) ratiosOf.set(column, await table.read([[0, table.shape[0]], [column, column + 1]], { signal }));
    }
    return this.readMatrixRows(of, cells, {
      ...options,
      onPart: part => {
        for (let i = 0; i < part.count; i++) {
          const cell = cells[part.first + i];
          const ratios = ratiosOf.get(rows.columns[cell]);
          if (ratios !== undefined) correctRow(part.values, part.pointers[i], part.pointers[i + 1], part.genes, rows.odds[cell], ratios, 1, 0);
        }
        onPart(part);
      },
    });
  }

  /**
   * How a pass's blocks of a corrected matrix are corrected
   * (`matrix-pass.js`), and the bytes it holds for them beside the rows.
   *
   * By genes a block's ratios are read with it; by cells every selected
   * gene's are held for the pass, since any row holds any gene.
   *
   * @this {import('../reader.js').AnnDataReader}
   * @param {Object} entry
   * @param {{byGenes: boolean, genes: Int32Array|null, geneCount: number, storedRows: ArrayLike<number>|null}} pass - `genes`: the selected (null: every one)
   * @param {{signal?: AbortSignal|null}} options
   * @returns {Promise<{bytes: number, correct: (from: number, to: number, out: {ptr: Int32Array, minor: Int32Array, val: Float32Array}) => Promise<void>}>}
   */
  async _correctedPass(entry, { byGenes, genes, geneCount, storedRows }, { signal = null }) {
    const rows = await this._correctedRows(entry, 'stored', { signal });
    if (byGenes) {
      return {
        bytes: 0,
        correct: async (from, to, { ptr, minor, val }) => {
          const { values, width } = await this._correctedRatios(entry, genes === null ? genesBetween(from, to) : genes.subarray(from, to), { signal });
          for (let k = from; k < to; k++) correctGene(val, ptr[k - from], ptr[k - from + 1], { minor, rowOf: storedRows }, rows, values, (k - from) * width);
        },
      };
    }
    const { values, width } = await this._correctedRatios(entry, genes ?? genesBetween(0, geneCount), { signal });
    return {
      bytes: values.byteLength,
      correct: async (from, to, { ptr, minor, val }) => {
        for (let p = from; p < to; p++) {
          const row = storedRows === null ? p : storedRows[p];
          correctRow(val, ptr[p - from], ptr[p - from + 1], minor, rows.odds[row], values, width, rows.columns[row]);
        }
      },
    };
  }
}
