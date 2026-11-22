/**
 * An embedding's payload as the reader makes it (`data/embedding-payload.js`
 * `EmbeddingPayloads`), over arrays held in memory: what a test of the
 * coordinates, the transform and the refusals reads.
 *
 * Each array is handed over as stored (a float32 array stays float32), and
 * the open cells are named `cell<i>`.
 */
import { EmbeddingLoadError } from '../../assets/js/data/data-mapping-candidates.js';
import { EmbeddingPayloads } from '../../assets/js/data/embedding-payload.js';

/** Payloads over `arrays` (`key → {values, width}`, every array of one cell count). */
export function payloadsOver(arrays) {
  const [first] = Object.values(arrays);
  return new EmbeddingPayloads(async (key, columns) => {
    const { values, width } = arrays[key];
    if (columns.length === width && columns.every((column, index) => column === index)) return values;
    const Type = values instanceof Float32Array ? Float32Array : Float64Array;
    return Type.from({ length: (values.length / width) * columns.length }, (_, index) =>
      values[Math.floor(index / columns.length) * width + columns[index % columns.length]]);
  }, { cellNames: async cells => cells.map(cell => `cell${cell}`), cellCount: () => first.values.length / first.width });
}

/** Every column of an array `width` wide. */
export const allColumns = width => Array.from({ length: width }, (_, index) => index);

/**
 * The payload of `values` (`width` per cell) as one embedding: its
 * coordinates, or `{defect}`, the reason its `EmbeddingLoadError` gives.
 */
export async function embeddingPayload(values, width, normalize) {
  try {
    return { defect: null, ...(await payloadsOver({ embedding: { values, width } }).embedding('embedding', allColumns(width), normalize)) };
  } catch (error) {
    if (error instanceof EmbeddingLoadError) return { defect: error.reason };
    throw error;
  }
}
