/**
 * @fileoverview The cells of a tissue's sections, searched by a space tree
 * (`space-tree.js`): each cell's nearest cells of its own section, those
 * within a distance of it, and where those of several cells lie. The calls
 * that make the tree of a program are `programs/section-tree.js`.
 *
 * One tree holds every section. Its positions are the sections laid side by
 * side (`programs/section-grid.js`), whose boxes do not meet, so a search
 * passes the nodes of the other sections from their boxes alone. A distance
 * is never taken from those positions, which their shift rounded: it is of
 * the two cells' own coordinates, summed as float64, so the answer is that
 * of comparing a cell with every other cell of its section. What the
 * rounding can move a position by (`slackOf`) is taken off every gap.
 *
 * The answers are the same whatever the tree's leaves, levels or cut.
 *
 * @module numerics/section-tree
 */

import { offer } from './space-tree.js';

/** The values of a section's box: its least x and y, then its greatest. */
export const SECTION_BOX = 4;

/** What the shift moves a laid position by at most beside its own rounding, as a share of the longest side of the box of them all: float32's, twice over. */
const LAID_ROUNDING = 2 ** -22;

/** What a gap between laid positions may be too large by, for a box of them all of side `side`; nothing where the positions are the cells' own. */
export const slackOf = (side, sectioned) => (sectioned ? side * LAID_ROUNDING : 0);

/** Whether the node whose box begins at `box` holds no cell of the section whose box begins at `bound`. */
function apartFrom(boxes, box, dim, bounds, bound) {
  return boxes[box] > bounds[bound + 2] || boxes[box + 1] > bounds[bound + 3] || boxes[box + dim] < bounds[bound] || boxes[box + dim + 1] < bounds[bound + 1];
}

/** How far `at` lies outside `[least, greatest]`, less the slack; 0 inside. */
function outside(at, least, greatest, slack) {
  const gap = (at < least ? least - at : at > greatest ? at - greatest : 0) - slack;
  return gap > 0 ? gap : 0;
}

/** How far apart two ranges of a coordinate lie, less the slack; 0 where they meet. */
function between(least, greatest, otherLeast, otherGreatest, slack) {
  const gap = (greatest < otherLeast ? otherLeast - greatest : least > otherGreatest ? least - otherGreatest : 0) - slack;
  return gap > 0 ? gap : 0;
}

/**
 * The `k` nearest other cells of the section of the cell at position `p`:
 * their rows to `near[0…k)`, nearest first, an equal distance to the smaller
 * row, and their squared distances to `distance[0…k)`. The section holds `k`
 * other cells or more: the caller asks for no more than there are.
 *
 * @param {Record<string, any>} v - The buffers of `programs/section-tree.js`
 * @param {number} dim
 * @param {number} root - The tree's
 * @param {number} placed - The cells in it
 * @param {number} slack - `slackOf`
 * @param {number} p
 * @param {number} k
 * @param {Int32Array} near
 * @param {Float64Array} distance
 */
export function nearestInSection(v, dim, root, placed, slack, p, k, near, distance) {
  const { treeLinks: links, treeBoxes: boxes, treePoints: laid, treeOrder: rows, ownPlace: own, sectionAt: sections, sectionBox: bounds } = v;
  const three = dim === 3;
  const section = sections[p];
  const bound = section * SECTION_BOX;
  const x = laid[p * dim];
  const y = laid[p * dim + 1];
  const z = three ? laid[p * dim + 2] : 0;
  const ownX = own[p * dim];
  const ownY = own[p * dim + 1];
  const ownZ = three ? own[p * dim + 2] : 0;
  let held = 0;
  // The cells about it in the order first, near it in space by the codes, so the walk passes most nodes from its start.
  const windowStart = p > k ? p - k : 0;
  const windowEnd = placed - p - 1 > k ? p + k + 1 : placed;
  for (let q = windowStart; q < windowEnd; q++) {
    if (q === p || sections[q] !== section) continue;
    const dx = own[q * dim] - ownX;
    const dy = own[q * dim + 1] - ownY;
    const dz = three ? own[q * dim + 2] - ownZ : 0;
    held = offer(near, 0, distance, held, k, rows[q], dx * dx + dy * dy + dz * dz);
  }
  // Of no neighbor, nothing is asked of the tree.
  let id = k === 0 ? -1 : root;
  while (id !== -1) {
    // A node's places written as numbers, as `space-tree.js` reads them: 0 skip, 1 down, 2 start, 3 end.
    const link = id * 4;
    const box = id * 2 * dim;
    let passed = apartFrom(boxes, box, dim, bounds, bound);
    if (!passed && held === k) {
      const gx = outside(x, boxes[box], boxes[box + dim], slack);
      const gy = outside(y, boxes[box + 1], boxes[box + dim + 1], slack);
      const gz = three ? outside(z, boxes[box + 2], boxes[box + 5], slack) : 0;
      passed = gx * gx + gy * gy + gz * gz > distance[k - 1];
    }
    if (!passed && links[link + 1] !== -1) {
      id = links[link + 1];
      continue;
    }
    id = links[link];
    if (passed) continue;
    for (let q = links[link + 2], end = links[link + 3]; q < end; q++) {
      if (sections[q] !== section || (q >= windowStart && q < windowEnd)) continue;
      const dx = own[q * dim] - ownX;
      const dy = own[q * dim + 1] - ownY;
      const dz = three ? own[q * dim + 2] - ownZ : 0;
      held = offer(near, 0, distance, held, k, rows[q], dx * dx + dy * dy + dz * dz);
    }
  }
}

/**
 * The other cells of the section of the cell at position `p` whose squared
 * distance is at most `most`: how many there are, and, where `found` is
 * given, their rows and their squared distances, as the tree holds them.
 *
 * @param {Record<string, any>} v - The buffers of `programs/section-tree.js`
 * @param {number} dim
 * @param {number} root
 * @param {number} slack
 * @param {number} p
 * @param {number} most
 * @param {Int32Array|Uint32Array|null} found
 * @param {Float64Array|Float32Array|null} distance
 * @returns {number}
 */
export function withinInSection(v, dim, root, slack, p, most, found, distance) {
  const { treeLinks: links, treeBoxes: boxes, treePoints: laid, treeOrder: rows, ownPlace: own, sectionAt: sections, sectionBox: bounds } = v;
  const three = dim === 3;
  const section = sections[p];
  const bound = section * SECTION_BOX;
  const x = laid[p * dim];
  const y = laid[p * dim + 1];
  const z = three ? laid[p * dim + 2] : 0;
  const ownX = own[p * dim];
  const ownY = own[p * dim + 1];
  const ownZ = three ? own[p * dim + 2] : 0;
  let count = 0;
  let id = root;
  while (id !== -1) {
    const link = id * 4;
    const box = id * 2 * dim;
    let passed = apartFrom(boxes, box, dim, bounds, bound);
    if (!passed) {
      const gx = outside(x, boxes[box], boxes[box + dim], slack);
      const gy = outside(y, boxes[box + 1], boxes[box + dim + 1], slack);
      const gz = three ? outside(z, boxes[box + 2], boxes[box + 5], slack) : 0;
      passed = gx * gx + gy * gy + gz * gz > most;
    }
    if (!passed && links[link + 1] !== -1) {
      id = links[link + 1];
      continue;
    }
    id = links[link];
    if (passed) continue;
    for (let q = links[link + 2], end = links[link + 3]; q < end; q++) {
      if (sections[q] !== section || q === p) continue;
      const dx = own[q * dim] - ownX;
      const dy = own[q * dim + 1] - ownY;
      const dz = three ? own[q * dim + 2] - ownZ : 0;
      const d = dx * dx + dy * dy + dz * dz;
      if (d > most) continue;
      if (found !== null) {
        found[count] = rows[q];
        distance[count] = d;
      }
      count++;
    }
  }
  return count;
}

/**
 * Where the cells lie that may be within `reach` of one of those at the
 * positions `[first, end)`, which are of one section: as runs of positions
 * of cells of that section, ascending, two that touch as one. Every cell
 * within the distance is in a run, those cells themselves too, and some
 * farther ones are: what is asked is the distance to the leaves' boxes.
 *
 * @param {Record<string, any>} v - The buffers of `programs/section-tree.js`
 * @param {number} dim
 * @param {number} root
 * @param {number} slack
 * @param {number} first
 * @param {number} end
 * @param {number} reach
 * @param {Int32Array|Uint32Array} runs - Each run's first position and the one past its last: room for one more value than the tree has cells
 * @returns {number} How many runs
 */
export function runsNear(v, dim, root, slack, first, end, reach, runs) {
  const { treeLinks: links, treeBoxes: boxes, treePoints: laid, sectionAt: sections, sectionBox: bounds } = v;
  const three = dim === 3;
  const section = sections[first];
  const bound = section * SECTION_BOX;
  let x0 = Infinity;
  let y0 = Infinity;
  let z0 = three ? Infinity : 0;
  let x1 = -Infinity;
  let y1 = -Infinity;
  let z1 = three ? -Infinity : 0;
  for (let p = first; p < end; p++) {
    const x = laid[p * dim];
    const y = laid[p * dim + 1];
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
    if (!three) continue;
    const z = laid[p * dim + 2];
    if (z < z0) z0 = z;
    if (z > z1) z1 = z;
  }
  const most = reach * reach;
  let count = 0;
  let id = root;
  while (id !== -1) {
    const link = id * 4;
    const box = id * 2 * dim;
    let passed = apartFrom(boxes, box, dim, bounds, bound);
    if (!passed) {
      const gx = between(x0, x1, boxes[box], boxes[box + dim], slack);
      const gy = between(y0, y1, boxes[box + 1], boxes[box + dim + 1], slack);
      const gz = three ? between(z0, z1, boxes[box + 2], boxes[box + 5], slack) : 0;
      passed = gx * gx + gy * gy + gz * gz > most;
    }
    if (!passed && links[link + 1] !== -1) {
      id = links[link + 1];
      continue;
    }
    id = links[link];
    if (passed) continue;
    for (let q = links[link + 2], stop = links[link + 3]; q < stop; q++) {
      if (sections[q] !== section) continue;
      if (count > 0 && runs[2 * count - 1] === q) runs[2 * count - 1] = q + 1;
      else {
        runs[2 * count] = q;
        runs[2 * count + 1] = q + 1;
        count++;
      }
    }
  }
  return count;
}
