/**
 * A neighbor graph of `obsp` as the reader hands it to what reads it: the
 * lines its drawn edges and a computation's rows are made of
 * (`AnnDataReader._connectivityLines`, `graph-lines.js` `graphLinesOn`),
 * gathered here into one matrix by row on the open cells, so a test can
 * compare every stored entry with what the file holds.
 *
 * A line is a row of a CSR matrix, a column of a CSC one or a row of a dense
 * one; a subsample's induced subgraph comes in the stored rows' order with
 * each column the rank of its row among the open rows, and `relabel` places
 * both on the open cells.
 */

/**
 * `obsp[key]` among `reader`'s open cells, by row: `indptr` (one more than
 * the cells), `indices` and `data` (each line's entries in the order read,
 * a dense graph's non-zero entries), `shape`; null when the file has no such
 * graph.
 *
 * @param {import('../../assets/js/data/anndata/reader.js').AnnDataReader} reader
 * @param {string} key
 * @returns {Promise<{shape: number[], indptr: Float64Array, indices: Int32Array, data: Float32Array|Float64Array}|null>}
 */
export async function graphOnCells(reader, key) {
  if (!await reader.hasConnectivities(key)) return null;
  const metadata = reader._connectivityMetadata(key);
  const lines = await reader._connectivityLines(key, metadata, {});
  const n = reader.nObs;
  const cellOf = lines.relabel?.positions ?? null;
  /** Each cell's entries, `[column, weight]` in the order read. */
  const rows = Array.from({ length: n }, () => []);
  let DataType = lines.float32 ? Float32Array : Float64Array;
  for await (const slab of lines.slabs) {
    DataType = slab.data.constructor;
    for (let line = slab.start; line < slab.end; line++) {
      const cell = cellOf === null ? line : cellOf[line];
      for (let entry = slab.pointers[line - slab.start]; entry < slab.pointers[line - slab.start + 1]; entry++) {
        const column = Number(slab.indices[entry]);
        rows[cell].push([cellOf === null ? column : cellOf[column], Number(slab.data[entry])]);
      }
    }
  }
  const indptr = new Float64Array(n + 1);
  for (let cell = 0; cell < n; cell++) indptr[cell + 1] = indptr[cell] + rows[cell].length;
  const indices = new Int32Array(indptr[n]);
  const data = new DataType(indptr[n]);
  let at = 0;
  for (const row of rows) {
    for (const [column, weight] of row) {
      indices[at] = column;
      data[at] = weight;
      at++;
    }
  }
  return { shape: [n, n], indptr, indices, data };
}

/**
 * A sparse graph's lines (`graph-lines.js` `sparseGraphLines`) gathered into
 * one matrix, as stored: `{format, shape, indptr, indices, data}`.
 *
 * @param {import('../../assets/js/data/anndata/graph-lines.js').GraphLines} lines
 * @returns {Promise<{format: 'csr'|'csc', shape: number[], indptr: ArrayLike<number>, indices: Int32Array, data: ArrayLike<number>}>}
 */
export async function gatheredGraph(lines) {
  let indices = null;
  let data = null;
  for await (const slab of lines.slabs) {
    const at = lines.pointers[slab.start];
    indices ??= new Int32Array(lines.nnz);
    data ??= new slab.data.constructor(lines.nnz);
    indices.set(slab.indices, at);
    data.set(slab.data, at);
  }
  return {
    format: lines.format,
    shape: lines.shape,
    indptr: lines.pointers,
    indices: indices ?? new Int32Array(0),
    data: data ?? new Float32Array(0),
  };
}
