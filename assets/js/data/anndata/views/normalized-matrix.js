/**
 * Surface proteins normalized by dsb, presented as a matrix of the store
 * model: a dense array of float32, cells by proteins, of which a result
 * holds no value (`element-slots.js` form `matrix`) but what each is made of
 * (`numerics/dsb-values.js`), whatever the layout of the matrix of counts.
 *
 * The reader reads proteins, cells and passes of it from the counts, by
 * their index (`reader/normalized.js`). This node is what the others see: the
 * mapping's description of it, and a copy, which reads its values a band of
 * rows at a time and writes them in full. It keeps nothing it read. It says
 * of itself that its values are normalized (`normalized`), so they are not
 * read to learn that they are not counts.
 *
 * @module data/anndata/views/normalized-matrix
 */

import { isGroup, normalizeSelection, numericDtype } from '../../../formats/store.js';
import { dsbRow } from '../../../numerics/dsb-values.js';
import { allocateTypedArray } from '../../../utils/large-arrays.js';
import { attributeValue, encodingType } from '../elements.js';
import { SLAB_BYTES, asNumbers, readFloat32, readNumbers } from '../values.js';
import { computedArray } from './view-nodes.js';

/**
 * @typedef {Object} Normalization - What the counts of a matrix are normalized by
 * @property {(options?: Object) => Promise<Float32Array>} noise - A number a row of the matrix
 * @property {(options?: Object) => Promise<import('../../../numerics/dsb-values.js').DsbProteins>} proteins - A number each a protein
 */

const FLOAT32 = numericDtype('float', 4);

/** The entries of a sparse matrix read at once: an index and a value each. */
const ENTRIES_AT_ONCE = Math.floor(SLAB_BYTES / (Int32Array.BYTES_PER_ELEMENT + Float64Array.BYTES_PER_ELEMENT));

/**
 * The counts `source` normalized, as a node at `path`.
 *
 * @param {Object} source - A dense array, or a `csr_matrix` / `csc_matrix` group, on the base's rows
 * @param {{path: string, by: Normalization}} options
 * @returns {Object}
 */
export function normalizedMatrix(source, { path, by }) {
  const shape = (isGroup(source) ? attributeValue(source, 'shape') : source.shape).map(Number);
  const read = async (selection, options) => {
    const [[r0, r1], [c0, c1]] = normalizeSelection(shape, selection, path);
    const [noise, proteins, values] = await Promise.all([by.noise(options), by.proteins(options), countsOf(source, [r0, r1], [c0, c1], path, options)]);
    const width = c1 - c0;
    for (let row = r0; row < r1; row++) dsbRow(values, (row - r0) * width, (row - r0 + 1) * width, c0, proteins, noise[row]);
    return values;
  };
  return Object.freeze({
    // The whole is read like any part of it, and let go of.
    ...computedArray({ path, dtype: FLOAT32, shape, attrs: { 'encoding-type': 'array', 'encoding-version': '0.2.0' }, compute: options => read(null, options) }),
    read,
    normalized: true,
  });
}

/** The counts of rows `[r0, r1)` and columns `[c0, c1)` of `source`, by rows, a 0 where none is stored. */
async function countsOf(source, [r0, r1], [c0, c1], path, options) {
  const width = c1 - c0;
  if (!isGroup(source)) return Float32Array.from(asNumbers(await source.read([[r0, r1], [c0, c1]], options), path));
  const out = allocateTypedArray(Float32Array, (r1 - r0) * width, 'Normalized proteins');
  const { matrix, start } = source.columnWindow ?? { matrix: source, start: 0 };
  const byProtein = encodingType(matrix) === 'csc_matrix';
  // The majors read: rows, or the window's columns; and where each minor of one lies in `out`.
  const [first, last] = byProtein ? [start + c0, start + c1] : [r0, r1];
  const pointers = await readNumbers(matrix.get('indptr'), first, last + 1, `${path} pointers`, options);
  const [indices, data] = [matrix.get('indices'), matrix.get('data')];
  for (let major = 0; major < last - first;) {
    // Majors stored one after another, as many as a slab holds; one alone in parts.
    let next = major + 1;
    while (next < last - first && pointers[next + 1] - pointers[major] <= ENTRIES_AT_ONCE) next++;
    for (let from = pointers[major]; from < pointers[next]; from += ENTRIES_AT_ONCE) {
      const to = Math.min(pointers[next], from + ENTRIES_AT_ONCE);
      const [minors, values] = await Promise.all([readNumbers(indices, from, to, `${path} indices`, options), readFloat32(data, from, to, `${path} data`, options)]);
      let of = major;
      for (let k = 0; k < minors.length; k++) {
        while (pointers[of + 1] <= from + k) of++;
        const row = byProtein ? minors[k] - r0 : of;
        const column = byProtein ? of : minors[k] - start - c0;
        // A duplicate is summed, as every read of a sparse matrix sums it.
        if (row >= 0 && row < r1 - r0 && column >= 0 && column < width) out[row * width + column] += values[k];
      }
    }
    major = next;
  }
  return out;
}
