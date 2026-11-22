/**
 * Cells' rows of a matrix, as a cell export reads them
 * (`AnnDataReader.readMatrixRows`, handed out part by part), gathered here
 * so a test can compare every row with what the file holds.
 */

/**
 * The non-zero genes of `cells` (rows) of `element`, in the order asked:
 * each row `{genes, values}` a view of the part it came in.
 *
 * @param {{readMatrixRows: Function}} reader - An `AnnDataReader`
 * @param {string} element
 * @param {ArrayLike<number>} cells
 * @param {{signal?: AbortSignal|null}} [options]
 * @returns {Promise<Array<{genes: Int32Array, values: Float32Array}>>}
 */
export async function matrixRows(reader, element, cells, { signal = null } = {}) {
  const rows = new Array(cells.length);
  await reader.readMatrixRows(element, cells, {
    signal,
    onPart: ({ first, count, pointers, genes, values }) => {
      for (let i = 0; i < count; i++) {
        rows[first + i] = { genes: genes.subarray(pointers[i], pointers[i + 1]), values: values.subarray(pointers[i], pointers[i + 1]) };
      }
    },
  });
  return rows;
}
