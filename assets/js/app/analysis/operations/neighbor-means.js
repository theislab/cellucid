/**
 * @fileoverview Columns of the cells, each cell scaled to one total and
 * averaged with the cells a graph joins it to: the moments RNA velocity
 * reads its genes by (scVelo's `Ms` and `Mu`), of the genes asked for.
 *
 * Pure (importable in Node and in a worker). A velocity's run makes the same
 * means over every gene in its own programs (`numerics/programs/layer-rows.js`,
 * `velocity-moments.js`) and keeps none of them: this makes a few again, to
 * draw them.
 *
 * @module analysis/operations/neighbor-means
 */

import { medianInPlace } from '../../../numerics/order-stats.js';

/**
 * The means of each column: a cell's value is divided by its total and
 * multiplied by the median of every cell's total (0 for a cell of total 0),
 * then averaged over the cell and the cells of its row of the graph.
 *
 * @param {{columns: ReadonlyArray<Float32Array>, totals: ReadonlyArray<Float32Array|Float64Array>, indptr: Int32Array, indices: Int32Array}} of -
 *   `totals`: each column's own; the graph's rows hold no cell itself
 * @returns {{means: Float32Array[], most: number[]}} `most`: the largest mean of each column, 0 for no cell
 */
export function neighborMeans({ columns, totals, indptr, indices }) {
  const cells = indptr.length - 1;
  const scaled = new Float32Array(cells);
  const most = [];
  const means = columns.map((values, at) => {
    const total = totals[at];
    const target = cells === 0 ? 0 : medianInPlace(Float64Array.from(total), cells);
    for (let cell = 0; cell < cells; cell++) scaled[cell] = total[cell] > 0 ? values[cell] * (target / total[cell]) : 0;
    const out = new Float32Array(cells);
    let largest = 0;
    for (let cell = 0; cell < cells; cell++) {
      let sum = scaled[cell];
      for (let e = indptr[cell]; e < indptr[cell + 1]; e++) sum += scaled[indices[e]];
      out[cell] = sum / (indptr[cell + 1] - indptr[cell] + 1);
      if (out[cell] > largest) largest = out[cell];
    }
    most.push(largest);
    return out;
  });
  return { means, most };
}
