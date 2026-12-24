/**
 * @fileoverview The rows of a table a pass wrote in its own order, put at
 * the scope's, for a program that writes a wide row a cell: what its last,
 * `'scattered'` call does where the pass is permuted.
 *
 * @module numerics/pass/place-rows
 */

import { scopeRowOf } from './stream.js';

/**
 * Put each pass row of `table` (`width` numbers a row) at its scope row,
 * within the table itself: along each cycle of the order, the row held in
 * `held` changes places with the one it belongs at. A second table would
 * take as much memory as the largest thing the run holds.
 *
 * @param {{n: number, permuted: number}} S
 * @param {Uint32Array} scopeRow
 * @param {Float32Array} table
 * @param {number} width
 * @param {Float32Array} held - Scratch, `width` values
 * @param {Uint8Array} moved - Scratch, one a row
 */
export function placeRows(S, scopeRow, table, width, held, moved) {
  moved.fill(0);
  for (let first = 0; first < S.n; first++) {
    if (moved[first] === 1) continue;
    for (let k = 0; k < width; k++) held[k] = table[first * width + k];
    let row = first;
    do {
      row = scopeRowOf(S, scopeRow, row);
      moved[row] = 1;
      const at = row * width;
      for (let k = 0; k < width; k++) {
        const value = table[at + k];
        table[at + k] = held[k];
        held[k] = value;
      }
    } while (row !== first);
  }
}
