/**
 * An expression matrix made of another, presented as a matrix of the store
 * model: the matrix of the counts without ambient RNA, which a result names
 * (`element-slots.js` form `matrix`) and holds no value of. Its shape, its
 * layout and, of a sparse one, the entries' genes and cells are those of the
 * matrix it is made of; its values are worked out as they are read
 * (`numerics/corrected-counts.js`), in float32.
 *
 * The reader reads genes, cells and passes of it from the matrix it is made
 * of, by that one's index (`reader/corrected.js`). This node is what the
 * others see: the mapping's description of it, and a copy, which reads its
 * values range by range and writes the matrix in full. It says so of itself
 * (`corrected`), so its values are not read to learn what they are.
 *
 * @module data/anndata/views/corrected-matrix
 */

import { isGroup, numericDtype } from '../../../formats/store.js';
import { correctGene, correctRow } from '../../../numerics/corrected-counts.js';
import { sharedOnce } from '../../../utils/abort.js';
import { allocateTypedArray } from '../../../utils/large-arrays.js';
import { attributeValue, encodingType } from '../elements.js';
import { asNumbers, readFloat32, readNumbers } from '../values.js';
import { columnWindowMatrix, computedArray, joinPath, viewArray, viewGroup } from './view-nodes.js';

/**
 * @typedef {Object} Correction - What the counts of a matrix's rows are corrected by
 * @property {(options?: Object) => Promise<import('../../../numerics/corrected-counts.js').CorrectedRows>} rows
 * @property {(from: number, to: number, options?: Object) => Promise<{values: Float32Array, width: number}>} ratios - Of genes
 *   `[from, to)`: a row a gene, a column a cluster
 */

const FLOAT32 = numericDtype('float', 4);

/** Where `position` is among ascending `starts`: the last that begins at or before it and is not empty. */
function runOf(starts, position) {
  let low = 0;
  let high = starts.length - 1;
  while (low < high - 1) {
    const middle = (low + high) >>> 1;
    if (starts[middle] <= position) low = middle;
    else high = middle;
  }
  return low;
}

/**
 * The matrix `source` corrected, as a node at `path`.
 *
 * @param {Object} source - A dense array, or a `csr_matrix` / `csc_matrix` group, on the base's rows
 * @param {{path: string, by: Correction}} options
 * @returns {Object}
 */
export function correctedMatrix(source, { path, by }) {
  if (!isGroup(source)) return correctedDense(source, path, by);
  const window = source.columnWindow ?? null;
  if (window !== null) {
    // Genes outside the window are never read through it: they are left as they are.
    const { matrix, start, count } = window;
    const genes = Number(attributeValue(matrix, 'shape')[1]);
    const whole = { rows: by.rows, ratios: async (from, to, options) => {
      const [low, high] = [Math.max(from, start), Math.min(to, start + count)];
      const { values, width } = await by.ratios(Math.max(0, low - start), Math.max(0, high - start, low - start), options);
      const out = allocateTypedArray(Float32Array, (to - from) * width, 'Ambient ratios').fill(Number.NaN);
      if (high > low) out.set(values, (low - from) * width);
      return { values: out, width };
    } };
    return columnWindowMatrix(correctedSparse(matrix, path, whole, genes), { start, count, path });
  }
  return correctedSparse(source, path, by, Number(attributeValue(source, 'shape')[1]));
}

function correctedDense(source, path, by) {
  const [, genes] = source.shape;
  return Object.freeze({
    ...computedArray({
      path,
      dtype: FLOAT32,
      shape: source.shape,
      attrs: source.attrs,
      compute: options => rowsOf(options, 0, source.shape[0]),
      computeRows: rowsOf,
    }),
    corrected: true,
  });
  async function rowsOf(options, from, to) {
    const [rows, { values: ratios, width }, read] = await Promise.all([by.rows(options), by.ratios(0, genes, options), source.read([[from, to], [0, genes]], options)]);
    const out = Float32Array.from(asNumbers(read, path));
    const every = Int32Array.from({ length: genes }, (_, gene) => gene);
    for (let row = from; row < to; row++) {
      const at = (row - from) * genes;
      correctRow(out.subarray(at, at + genes), 0, genes, every, rows.odds[row], ratios, width, rows.columns[row]);
    }
    return out;
  }
}

function correctedSparse(source, path, by, genes) {
  const byGenes = encodingType(source) === 'csc_matrix';
  // The open cells' view of a cell-major matrix whose row pointers are not read says its shape alone (`views/cell-subset.js`).
  const pending = typeof source.rowPointersPending === 'function'
    ? { rowPointersPending: source.rowPointersPending, storedData: () => viewArray(source.storedData(), { dtype: FLOAT32 }) }
    : null;
  const pointersOf = sharedOnce(options => {
    const indptr = source.get('indptr');
    return readNumbers(indptr, 0, indptr.shape[0], `${path} pointers`, options);
  });
  const valuesOf = async (options, from, to) => {
    // A copy: what a store read may be a chunk others read too.
    const out = (await readFloat32(source.get('data'), from, to, `${path} data`, options)).slice();
    if (to === from) return out;
    const [starts, minor, rows] = await Promise.all([pointersOf(options), readNumbers(source.get('indices'), from, to, `${path} indices`, options), by.rows(options)]);
    const first = runOf(starts, from);
    const last = runOf(starts, to - 1);
    const { values: ratios, width } = byGenes ? await by.ratios(first, last + 1, options) : await by.ratios(0, genes, options);
    for (let major = first; major <= last; major++) {
      const [low, high] = [Math.max(from, starts[major]) - from, Math.min(to, starts[major + 1]) - from];
      if (byGenes) correctGene(out, low, high, { minor }, rows, ratios, (major - first) * width);
      else correctRow(out, low, high, minor, rows.odds[major], ratios, width, rows.columns[major]);
    }
    return out;
  };
  return viewGroup({
    path,
    real: source,
    attrs: source.attrs,
    children: () => new Map(source.keys().map(name => [name, () => (name !== 'data' ? source.get(name) : computedArray({
      path: joinPath(path, name),
      dtype: FLOAT32,
      shape: source.get(name).shape,
      attrs: source.get(name).attrs,
      compute: options => valuesOf(options, 0, source.get(name).shape[0]),
      computeRows: valuesOf,
    }))])),
    extra: { ...pending, corrected: true },
  });
}
