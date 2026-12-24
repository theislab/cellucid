/**
 * @fileoverview The cells of a pass by genes taken in parts, for a program
 * that holds a row of its own for each cell while the genes go by: a row of
 * sums a cell can be many times what the matrix holds of it, and every
 * member of a gang on handed-over buffers may hold a part's rows whole. So
 * the matrix is read once a part, and only the part's cells have their rows
 * in memory.
 *
 * A part is `partRows` pass rows of each row unit (`grain.js` `rowUnitOf`),
 * so its rows of a unit lie within the unit's and a unit reads the same
 * entries of a block in every part. No float depends on the parts: a cell's
 * row is made of the cell's own entries, in the genes' order.
 *
 * @module numerics/pass/parts
 */

import { rowUnitEnd, rowUnitFirst } from './grain.js';

/**
 * As few parts as hold each part's rows within `room` bytes, and the pass
 * rows of a row unit each part takes.
 *
 * @param {{rows: number, rowUnit: number}} X - The stream's integers
 * @param {number} rowBytes - What the program holds of one cell
 * @param {number} room - The bytes one part's cells may take, all of them together
 * @returns {{parts: number, partRows: number}}
 */
export function partsOf({ rows, rowUnit }, rowBytes, room) {
  const asked = Math.ceil((rows * rowBytes) / Math.max(1, room));
  // The rows of a row unit: its own, or every pass row where they are fewer.
  const unitRows = Math.max(1, Math.min(rowUnit, rows));
  const partRows = Math.ceil(unitRows / Math.max(1, Math.min(unitRows, asked)));
  return { parts: Math.ceil(unitRows / partRows), partRows };
}

/** The first pass row of part `p` of row unit `u`. @param {{n: number, rowUnit: number, partRows: number}} S @param {number} u @param {number} p */
export const partFirst = (S, u, p) => Math.min(rowUnitEnd(S, u), rowUnitFirst(S, u) + p * S.partRows);

/** Past the last pass row of part `p` of row unit `u`. @param {{n: number, rowUnit: number, partRows: number}} S @param {number} u @param {number} p */
export const partEnd = (S, u, p) => Math.min(rowUnitEnd(S, u), rowUnitFirst(S, u) + (p + 1) * S.partRows);

/**
 * Where pass row `row` of part `p` of row unit `u` has its row: its place
 * among the parts' rows, `partRows` of them a unit.
 *
 * @param {{rowUnit: number, partRows: number}} S
 * @param {number} u
 * @param {number} p
 * @param {number} row
 * @returns {number}
 */
export const partPlace = (S, u, p, row) => u * S.partRows + row - rowUnitFirst(S, u) - p * S.partRows;
