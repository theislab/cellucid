/**
 * The open cells in priority order, by the definition (`data/cell-priority.js`)
 * and nothing else: sorted by rank, or as they are open. What a level of
 * detail draws is the first of these. Runs in Node and in a page.
 */
import { rankOf } from '../../assets/js/data/subsample.js';

/**
 * @param {number} n - Open cells
 * @param {{seed: number|null, originals: Uint32Array|null}} priority
 * @returns {Uint32Array}
 */
export function priorityOrderOf(n, { seed, originals }) {
  const cells = Uint32Array.from({ length: n }, (_, cell) => cell);
  if (seed === null) return cells;
  const ranks = Float64Array.from(cells, cell => rankOf(seed, originals === null ? cell : originals[cell]));
  return cells.sort((a, b) => ranks[a] - ranks[b]);
}
