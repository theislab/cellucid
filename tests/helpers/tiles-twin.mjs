/**
 * @fileoverview The JavaScript twin of the kernels of a kept tile
 * (`scripts/wasm-numerics/tiles.c`): a gene read back from its packed form
 * (`assets/js/numerics/pass/tiles.js`), and the products of its entries with
 * a block of columns by the JavaScript a block that is not kept is
 * multiplied with (`assets/js/numerics/linalg/entry-products.js`). The
 * oracle the binary is compared with (`numerics-twin.mjs`).
 *
 * @module tests/helpers/tiles-twin
 */

import { addOne, gatherFour, scatterFour } from '../../assets/js/numerics/linalg/entry-products.js';
import { TABLE_WIDTH } from '../../assets/js/numerics/pass/tiles.js';

/**
 * The kernels over a memory's buffer.
 *
 * @param {ArrayBuffer|SharedArrayBuffer} buffer
 * @returns {Record<string, Function>}
 */
export function tilesTwin(buffer) {
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  const ints = new Int32Array(buffer);
  const singles = new Float32Array(buffer);
  const doubles = new Float64Array(buffer);
  return {
    tile_gene(piece, at, table, rows, last, values) {
      let row = 0;
      let count = 0;
      for (;;) {
        const entry = bytes[piece + at++];
        const low = entry & 15;
        if (entry >= 0xf0) {
          if (low === 0) break;
          row += 15 * low;
          continue;
        }
        row += entry >> 4;
        ints[rows / 4 + count] = row;
        if (low === 0) {
          doubles[values / 8 + count] = view.getFloat32(piece + at, true);
          at += 4;
        } else doubles[values / 8 + count] = singles[table / 4 + row * TABLE_WIDTH + low];
        count++;
        row++;
      }
      ints[rows / 4 + last] = at;
      return count;
    },
    list_scatter(rows, values, e, end, factor, width, Y, l) {
      const x = i => doubles[values / 8 + i];
      const y = i => Y / 8 + ints[rows / 4 + i] * l;
      const f = factor / 8;
      for (; e + 4 <= end; e += 4) scatterFour(doubles, doubles, width, x(e), y(e), f, x(e + 1), y(e + 1), f, x(e + 2), y(e + 2), f, x(e + 3), y(e + 3), f);
      for (; e < end; e++) addOne(doubles, doubles, width, x(e), y(e), f);
    },
    list_gather(rows, values, e, end, Y, l, answer) {
      const x = i => doubles[values / 8 + i];
      const y = i => Y / 8 + ints[rows / 4 + i] * l;
      for (; e + 4 <= end; e += 4) gatherFour(doubles, doubles, l, answer / 8, x(e), y(e), x(e + 1), y(e + 1), x(e + 2), y(e + 2), x(e + 3), y(e + 3));
      for (; e < end; e++) addOne(doubles, doubles, l, x(e), answer / 8, y(e));
    },
  };
}
