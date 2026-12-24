/**
 * @fileoverview The density of cells in an embedding of 2 or 3 dimensions,
 * as scipy's `gaussian_kde` at each cell, scaled to [0, 1] within each group
 * (scanpy's `tl.embedding_density`), computed on a grid.
 *
 * Each group (every cell together when no labeling is read) has its own
 * Gaussian kernel: the covariance of its cells times Scott's factor
 * `n^(−1/(d+4))` squared, scipy's. Whitened by that covariance's Cholesky
 * factor the kernel is the standard normal, whose sum over the cells
 * factors axis by axis. So a group's cells are spread linearly onto a grid
 * of `perWidth` points to a kernel width over their whitened box (`bin`),
 * the grid is convolved with the sampled Gaussian one axis at a time, out to
 * `cut` widths each side (`convolve`; narrowed by what the spreading and the
 * reading widen: `sampledVariance`), and each cell reads its density back
 * by multilinear interpolation (`read`); the group's least and largest
 * density scale it to [0, 1] (`scale`). The constant factors of the kernel
 * cancel in that scaling and are never computed.
 *
 * The convolution is linear, not circular: a node outside the cells' box
 * holds no mass and is never read, so the grid spans the box and no more.
 * Its size follows the data: a kernel width is a fixed count of nodes, so
 * the error does not grow with the cells as a grid of a fixed size does
 * (developer doc 40, the embedding density).
 *
 * **Blocks.** The grid is cut into blocks of the kernel's reach a side
 * (`cut · perWidth` nodes), and each pass of the convolution computes only
 * the blocks whose values are not 0 and are read later (`passBlocks`).
 * Only blocks are held: each numbering of a group's blocks (those holding
 * cells, then those each pass computes: `numberBlocks`) gives each of its
 * blocks a slot of a pool, the pool of one numbering read while the next's
 * is written, so a pass writes the nodes it computes and no other (what a
 * gang on handed-over buffers sends of a call) and a block a pass reads
 * that the numbering before does not hold is 0. A group whose few cells lie
 * far from its others (a cell type scattered over an embedding) has a box
 * mostly empty, which then costs nothing. The frames count each
 * numbering's blocks as the run marks them (`markBlocks`), so a run's work
 * and its pools are known before it starts.
 *
 * **The frames** (`densityFrames`) are each group's cells, mean, whitening
 * and box, and the nodes of its grid on each axis: what sizes the grid. They
 * are computed before a run from the same values the run reads (the plan
 * reads them: `app/compute/kernels/embedding-density.js`), so a run's buffers
 * are known before any phase, and handed to the program as `params.frames`.
 * A cell is whitened by one function (`whitened`) there and in the run, so
 * every cell falls in its group's box.
 *
 * A cell with a coordinate that is not finite, of no group, or of a group
 * whose covariance is singular (fewer cells than `d + 1`, or cells on a line
 * or a plane) has no density: NaN. A group whose densities are all one value
 * has none either (scanpy's 0 / 0).
 *
 * Inputs: `embedding` (f32, n rows of `dims`), `codes` (i32, each cell's
 * group, −1 for none; empty when every cell is one group). Output:
 * `density` (f32, n). Summary: `cells`, `placed` (cells with a density),
 * `groups` (with a density), `singular` (groups of cells and no density),
 * `nodes` (the grid's nodes over every group), `nodesMost` (of the largest).
 *
 * @module numerics/programs/embedding-density
 */

import { formatCountOf } from '../../utils/format-units.js';
import { expOfNonPositive, pow } from '../det-math.js';
import { FLOAT32_ROUNDING_SQUARED } from '../float32-rounding.js';
import { defineProgram } from '../program.js';
import { KernelRefusal } from '../refusal.js';
import { makeStream } from '../rng.js';
import { exampleLatent, rowUnitOf, unitRowEnd, unitRowFirst } from './neighbor-exact.js';
import { ContractError } from '../../utils/errors.js';

/**
 * The variance, in kernel widths squared, of the Gaussian the grid is
 * convolved with on each axis. Spreading a cell linearly onto its nodes and
 * reading it back linearly each widen what is summed by a tent of one node
 * each side, whose variance is a node's squared over 6; the sampled
 * Gaussian is that much narrower, so the three together have the kernel's
 * own variance and the grid's error falls with the fourth power of its step
 * (developer doc 40, the embedding density).
 */
const sampledVariance = perWidth => 1 - 2 / (6 * perWidth * perWidth);

/** The pieces of a group's grid, cells and nodes a call is cut into: a count of the data, never of the workers. */
const GRID_UNITS = 64;

/** The rows a step of the frames takes (`densityFrameSteps`): a few milliseconds of a page's thread. */
const FRAME_ROWS = 65_536;

/** The most numberings of a group's blocks (`numberBlocks`): the blocks holding cells, then one a pass of 3. */
const NUMBERINGS_MOST = 4;

/**
 * Below this share of its own variance, what a direction holds beyond the
 * others is under what float32 positions hold (`float32-rounding.js`): the
 * covariance is singular there.
 */
const SINGULAR_SHARE = FLOAT32_ROUNDING_SQUARED;

/** @returns {never} */
function refuse(code, words) {
  throw Object.assign(new RangeError(`Program 'embedding-density': ${words}`), { code });
}

/**
 * Elements of one group's frame in `d` dimensions: its cells, its blocks
 * of each numbering (`d + 1`: those holding cells, then those each pass
 * computes: `numberBlocks`), the taps its passes sum (`passTaps`), its nodes
 * on each axis, its box's corner, its mean, its whitening.
 */
export const frameStride = d => 3 + 4 * d + d * d;

/** Where each part of a frame starts, from the frame's start (`frameStride`): its cells, its blocks of numbering 0. */
export const FRAME_PARTS = Object.freeze({ cells: 0, blocks: 1 });
/** Where a frame's taps, and its nodes on each axis, start. */
export const frameTapsAt = d => 2 + d;
export const frameNodesAt = d => 3 + d;
const nodesAt = frameNodesAt;
const cornerAt = d => 3 + 2 * d;
const meanAt = d => 3 + 3 * d;
const whiteningAt = d => 3 + 4 * d;

/** The blocks of a grid of `nodes` nodes on one axis, `block` nodes a side. */
export const blocksOf = (nodes, block) => Math.ceil(nodes / block);

/** The bit of a block's mask that says a cell is spread onto it. */
const HOLDS_CELLS = 1;

/** The bit of a block's mask that says the pass along `axis` computes it (`passBlocks`). */
const passBit = axis => 2 << axis;

/**
 * Marks the blocks (`block` nodes a side) holding the nodes a cell is
 * spread onto, its node below on each axis and the next (`HOLDS_CELLS`), in
 * the mask of a grid of `k1` × `k2` blocks after the first axis.
 */
function markBlocks(mask, d, k1, k2, block, i0, i1, i2) {
  for (let corner = 0; corner < 1 << d; corner++) {
    const b0 = Math.floor((i0 + (corner & 1)) / block);
    const b1 = Math.floor((i1 + ((corner >> 1) & 1)) / block);
    const b2 = d === 3 ? Math.floor((i2 + ((corner >> 2) & 1)) / block) : 0;
    mask[(b0 * k1 + b1) * k2 + b2] |= HOLDS_CELLS;
  }
}

/** Whether a block beside block (b0, b1, b2), one block or none away along each axis from `from` on and none along the others, holds cells. */
function holdsBeside(mask, d, k0, k1, k2, b0, b1, b2, from, to) {
  const reach = axis => (axis >= from && axis < to ? 1 : 0);
  for (let x = Math.max(0, b0 - reach(0)); x <= Math.min(k0 - 1, b0 + reach(0)); x++) {
    for (let y = Math.max(0, b1 - reach(1)); y <= Math.min(k1 - 1, b1 + reach(1)); y++) {
      for (let z = Math.max(0, b2 - (d === 3 ? reach(2) : 0)); z <= Math.min(k2 - 1, b2 + (d === 3 ? reach(2) : 0)); z++) {
        if ((mask[(x * k1 + y) * k2 + z] & HOLDS_CELLS) !== 0) return true;
      }
    }
  }
  return false;
}

/**
 * The blocks each pass of the convolution computes, marked in `mask`
 * (`passBit`), and how many there are over every pass. A block is the
 * kernel's reach a side, and the passes run from the last axis to the
 * first. What the pass along `axis` reads is 0 but within a block, along
 * the axes passed before and this one, of a block holding cells; what it
 * writes is read later only within a block, along the axes passed after,
 * of one. So it computes the blocks both hold, and every other value of
 * every pass is 0 or never read: the last pass computes the blocks holding
 * cells alone, where the cells read their densities.
 */
function passBlocks(mask, d, k0, k1, k2) {
  let blocks = 0;
  for (let b0 = 0; b0 < k0; b0++) {
    for (let b1 = 0; b1 < k1; b1++) {
      for (let b2 = 0; b2 < k2; b2++) {
        for (let axis = 0; axis < d; axis++) {
          if (!holdsBeside(mask, d, k0, k1, k2, b0, b1, b2, 0, axis) || !holdsBeside(mask, d, k0, k1, k2, b0, b1, b2, axis, d)) continue;
          mask[(b0 * k1 + b1) * k2 + b2] |= passBit(axis);
          blocks++;
        }
      }
    }
  }
  return blocks;
}

/**
 * The bit of numbering `k` of a group's blocks: 0, the blocks holding
 * cells; `k` from 1, those the `k`-th pass computes, the pass along axis
 * `d − k` (the last axis first).
 */
const numberingBit = (d, k) => (k === 0 ? HOLDS_CELLS : passBit(d - k));

/** How many of a mask's `blocks` blocks numbering `k` holds (`numberingBit`). */
function numberingCount(mask, d, blocks, k) {
  const bit = numberingBit(d, k);
  let count = 0;
  for (let b = 0; b < blocks; b++) if ((mask[b] & bit) !== 0) count++;
  return count;
}

/**
 * The taps the passes of a group's convolution sum (`passBlocks`): over
 * each block a pass computes, its lines in the grid times the taps of each
 * of its nodes along the pass's axis in the grid (the radius each side, cut
 * at the grid's ends). What a pass's time follows: a block at the grid's edge
 * holds fewer nodes, and a node near an end sums fewer taps.
 */
function passTaps(mask, d, n0, n1, n2, radius) {
  const k0 = blocksOf(n0, radius);
  const k1 = blocksOf(n1, radius);
  const k2 = d === 3 ? blocksOf(n2, radius) : 1;
  const extents = [n0, n1, n2];
  let taps = 0;
  for (let b0 = 0; b0 < k0; b0++) {
    for (let b1 = 0; b1 < k1; b1++) {
      for (let b2 = 0; b2 < k2; b2++) {
        const bits = mask[(b0 * k1 + b1) * k2 + b2];
        const inGrid = [Math.min(radius, n0 - b0 * radius), Math.min(radius, n1 - b1 * radius), d === 3 ? Math.min(radius, n2 - b2 * radius) : 1];
        const along = [b0, b1, b2];
        for (let axis = 0; axis < d; axis++) {
          if ((bits & passBit(axis)) === 0) continue;
          const length = extents[axis];
          let line = 0;
          for (let at = along[axis] * radius, end = Math.min(length, (along[axis] + 1) * radius); at < end; at++) {
            line += Math.min(radius, at) + Math.min(radius, length - 1 - at) + 1;
          }
          taps += (line * inGrid[0] * inGrid[1] * inGrid[2]) / inGrid[axis];
        }
      }
    }
  }
  return taps;
}

/**
 * Each numbering's slots (`numberingBit`): the blocks it holds, each a slot
 * of `block^d` nodes of a pool, by block (`slots`, −1 for none) and by slot
 * (`slotBlocks`). A pass's numbering takes its blocks line by line along
 * its axis, so a run of blocks along it is a run of slots; the blocks
 * holding cells take theirs in block order. A pass reads the numbering
 * before it, and a block it does not hold is 0 there; it writes its own
 * numbering's slots, all of them, one after the other.
 */
function numberBlocks(mask, d, k0, k1, k2, slots, slotBlocks, blocksMost, slotsMost) {
  const extents = [k0, k1, k2];
  const strides = [k1 * k2, k2, 1];
  for (let k = 0; k <= d; k++) {
    const bit = numberingBit(d, k);
    // The axis that varies fastest: the pass's own, or the last for the blocks holding cells.
    const along = k === 0 ? 2 : d - k;
    const outer = along === 0 ? 1 : 0;
    const inner = along === 2 ? 1 : 2;
    const table = k * blocksMost;
    let slot = 0;
    for (let x = 0; x < extents[outer]; x++) {
      for (let y = 0; y < extents[inner]; y++) {
        for (let z = 0; z < extents[along]; z++) {
          const b = x * strides[outer] + y * strides[inner] + z * strides[along];
          if ((mask[b] & bit) === 0) {
            slots[table + b] = -1;
            continue;
          }
          slots[table + b] = slot;
          slotBlocks[k * slotsMost + slot] = b;
          slot++;
        }
      }
    }
  }
}

/**
 * Coordinate `axis` of a cell whitened by its group's frame: the row of the
 * whitening matrix (lower triangular) times the cell less the group's mean,
 * summed from the first axis. The one function both the frames and the run
 * whiten a cell by.
 *
 * @param {ArrayLike<number>} frames
 * @param {number} at - The frame's start
 * @param {number} d
 * @param {Float32Array} embedding
 * @param {number} row
 * @param {number} axis
 * @returns {number}
 */
function whitened(frames, at, d, embedding, row, axis) {
  const mean = at + meanAt(d);
  const whitening = at + whiteningAt(d) + axis * d;
  let z = 0;
  for (let k = 0; k <= axis; k++) z += frames[whitening + k] * (embedding[row * d + k] - frames[mean + k]);
  return z;
}

/** Whether row `row` of `embedding` has every one of its `d` coordinates finite. */
function finiteRow(embedding, row, d) {
  let finite = 0;
  for (let k = 0; k < d; k++) finite += embedding[row * d + k] - embedding[row * d + k];
  return finite === 0;
}

/** The group of row `row`: its code, or 0 where every cell is one group; −1 for none. */
const groupOf = (codes, row, groups) => {
  if (codes.length === 0) return 0;
  const code = codes[row];
  return code >= 0 && code < groups ? code : -1;
};

/**
 * Each group's frame (module overview): the cells of the group with every
 * coordinate finite, the blocks of its grid the convolution computes
 * (`markBlocks`, `passBlocks`), the nodes of its grid on each axis (0 for a group with
 * no density: fewer cells than `d + 1`, or a singular covariance), the
 * corner of its whitened box, its mean and its whitening matrix (the inverse
 * of the Cholesky factor of the kernel's covariance, scipy's
 * `gaussian_kde`: the cells' covariance with `n − 1` times Scott's factor
 * squared). Sums run over the rows in order.
 *
 * @param {Float32Array} embedding - n rows of `d`, the values a run reads
 * @param {number} d - 2 or 3
 * @param {Int32Array} codes - Each row's group, −1 for none; empty: every row one group
 * @param {number} groups
 * @param {number} perWidth - Grid points to a kernel width
 * @param {number} cut - Kernel widths the Gaussian is summed out to: a block is that many widths a side
 * @returns {Generator<undefined, number[], void>} Steps of `FRAME_ROWS` rows (a page runs one a task: no step holds
 *   it a frame); it returns `groups` frames of `frameStride(d)`
 */
export function* densityFrameSteps(embedding, d, codes, groups, perWidth, cut) {
  if (d !== 2 && d !== 3) refuse('embedding-density-dimensions', `an embedding has 2 or 3 dimensions, not ${String(d)}.`);
  const n = embedding.length / d;
  const stride = frameStride(d);
  const frames = new Array(groups * stride).fill(0);
  const sums = new Float64Array(groups * d);
  const products = new Float64Array(groups * d * d);
  for (let row = 0; row < n; row++) {
    if (row % FRAME_ROWS === FRAME_ROWS - 1) yield;
    const g = groupOf(codes, row, groups);
    if (g < 0 || !finiteRow(embedding, row, d)) continue;
    frames[g * stride]++;
    for (let k = 0; k < d; k++) sums[g * d + k] += embedding[row * d + k];
  }
  for (let g = 0; g < groups; g++) {
    const count = frames[g * stride];
    for (let k = 0; k < d; k++) frames[g * stride + meanAt(d) + k] = count === 0 ? 0 : sums[g * d + k] / count;
  }
  for (let row = 0; row < n; row++) {
    if (row % FRAME_ROWS === FRAME_ROWS - 1) yield;
    const g = groupOf(codes, row, groups);
    if (g < 0 || !finiteRow(embedding, row, d)) continue;
    const mean = g * stride + meanAt(d);
    for (let j = 0; j < d; j++) {
      const dj = embedding[row * d + j] - frames[mean + j];
      for (let k = 0; k <= j; k++) products[(g * d + j) * d + k] += dj * (embedding[row * d + k] - frames[mean + k]);
    }
  }
  const lower = new Float64Array(d * d);
  const low = new Float64Array(groups * d).fill(Infinity);
  const high = new Float64Array(groups * d).fill(-Infinity);
  const whitenedOf = new Uint8Array(groups);
  for (let g = 0; g < groups; g++) {
    const at = g * stride;
    const count = frames[at];
    if (count <= d) continue;
    const factor = pow(count, -1 / (d + 4));
    const scale = (factor * factor) / (count - 1);
    // The kernel's covariance's Cholesky factor, row by row; a pivot under its share of its own variance is singular.
    let singular = false;
    lower.fill(0);
    for (let j = 0; j < d && !singular; j++) {
      for (let k = 0; k <= j; k++) {
        let sum = products[(g * d + j) * d + k] * scale;
        for (let m = 0; m < k; m++) sum -= lower[j * d + m] * lower[k * d + m];
        if (k < j) {
          lower[j * d + k] = sum / lower[k * d + k];
        } else if (sum > products[(g * d + j) * d + j] * scale * SINGULAR_SHARE) {
          lower[j * d + j] = Math.sqrt(sum);
        } else {
          singular = true;
        }
      }
    }
    if (singular) continue;
    // Its inverse, lower triangular too: the whitening.
    const whitening = at + whiteningAt(d);
    for (let j = 0; j < d; j++) {
      frames[whitening + j * d + j] = 1 / lower[j * d + j];
      for (let k = 0; k < j; k++) {
        let sum = 0;
        for (let m = k; m < j; m++) sum += lower[j * d + m] * frames[whitening + m * d + k];
        frames[whitening + j * d + k] = -sum / lower[j * d + j];
      }
    }
    whitenedOf[g] = 1;
  }
  for (let row = 0; row < n; row++) {
    if (row % FRAME_ROWS === FRAME_ROWS - 1) yield;
    const g = groupOf(codes, row, groups);
    if (g < 0 || whitenedOf[g] === 0 || !finiteRow(embedding, row, d)) continue;
    for (let j = 0; j < d; j++) {
      const z = whitened(frames, g * stride, d, embedding, row, j);
      if (z < low[g * d + j]) low[g * d + j] = z;
      if (z > high[g * d + j]) high[g * d + j] = z;
    }
  }
  for (let g = 0; g < groups; g++) {
    if (whitenedOf[g] === 0) continue;
    const at = g * stride;
    for (let j = 0; j < d; j++) {
      // Nodes at the corner plus whole steps of 1 / perWidth: the last at or past the box's far side.
      frames[at + nodesAt(d) + j] = Math.max(2, Math.ceil((high[g * d + j] - low[g * d + j]) * perWidth) + 1);
      frames[at + cornerAt(d) + j] = low[g * d + j];
    }
  }
  // The blocks each group's convolution computes, marked by its cells as the run's spreading marks them.
  const block = cut * perWidth;
  const masks = Array.from({ length: groups }, (_, g) => (whitenedOf[g] === 0 ? null : new Uint8Array(blocksOfGroup(frames, g, d, block))));
  for (let row = 0; row < n; row++) {
    if (row % FRAME_ROWS === FRAME_ROWS - 1) yield;
    const g = groupOf(codes, row, groups);
    if (g < 0 || whitenedOf[g] === 0 || !finiteRow(embedding, row, d)) continue;
    const at = g * stride;
    const n1 = frames[at + nodesAt(d) + 1];
    const n2 = d === 3 ? frames[at + nodesAt(d) + 2] : 1;
    const i0 = nodeBelow(whitened(frames, at, d, embedding, row, 0), frames[at + cornerAt(d)], perWidth, frames[at + nodesAt(d)]);
    const i1 = nodeBelow(whitened(frames, at, d, embedding, row, 1), frames[at + cornerAt(d) + 1], perWidth, n1);
    const i2 = d === 3 ? nodeBelow(whitened(frames, at, d, embedding, row, 2), frames[at + cornerAt(d) + 2], perWidth, n2) : 0;
    markBlocks(masks[g], d, blocksOf(n1, block), d === 3 ? blocksOf(n2, block) : 1, block, i0, i1, i2);
  }
  for (let g = 0; g < groups; g++) {
    if (masks[g] === null) continue;
    const at = g * stride + nodesAt(d);
    const k0 = blocksOf(frames[at], block);
    const k1 = blocksOf(frames[at + 1], block);
    const k2 = d === 3 ? blocksOf(frames[at + 2], block) : 1;
    passBlocks(masks[g], d, k0, k1, k2);
    for (let k = 0; k <= d; k++) frames[g * stride + FRAME_PARTS.blocks + k] = numberingCount(masks[g], d, k0 * k1 * k2, k);
    frames[g * stride + frameTapsAt(d)] = passTaps(masks[g], d, frames[at], frames[at + 1], d === 3 ? frames[at + 2] : 1, block);
    // A group's blocks a step.
    yield;
  }
  return frames;
}

/**
 * Each group's frame at once (`densityFrameSteps` run to its end): for a
 * thread that holds no page, and small inputs.
 */
function densityFrames(embedding, d, codes, groups, perWidth, cut) {
  return finished(densityFrameSteps(embedding, d, codes, groups, perWidth, cut));
}

/**
 * What steps (a generator) return once run to their end.
 *
 * @template T
 * @param {Generator<undefined, T, void>} steps
 * @returns {T}
 */
export function finished(steps) {
  for (;;) {
    const step = steps.next();
    if (step.done === true) return step.value;
  }
}

/** The blocks of group `g`'s grid (0: a group with no density), `block` nodes a side, from its frame. */
function blocksOfGroup(frames, g, d, block) {
  const at = g * frameStride(d) + nodesAt(d);
  let blocks = 1;
  for (let j = 0; j < d; j++) blocks *= blocksOf(frames[at + j], block);
  return blocks;
}

/** The nodes of group `g`'s grid (0: a group with no density), from its frame. */
function gridNodesOf(frames, g, d) {
  const at = g * frameStride(d) + nodesAt(d);
  let nodes = 1;
  for (let j = 0; j < d; j++) nodes *= frames[at + j];
  return nodes;
}

/** The first of `total` things that piece `u` of `pieces` holds. */
const pieceFirst = (u, total, pieces) => Math.floor((u * total) / pieces);

/**
 * Where node (i0, i1, i2) of a group's grid lies in the pool of a
 * numbering (`numberBlocks`; `table`, where its slots start in `slots`):
 * its block's slot times a slot's nodes, plus its place in the block, the
 * last axis fastest. Its block is one the numbering holds.
 */
function nodeSlotAt(slots, table, d, k1, k2, radius, volume, i0, i1, i2) {
  const b0 = Math.floor(i0 / radius);
  const b1 = Math.floor(i1 / radius);
  const b2 = d === 3 ? Math.floor(i2 / radius) : 0;
  const local = d === 3 ? ((i0 - b0 * radius) * radius + i1 - b1 * radius) * radius + i2 - b2 * radius : (i0 - b0 * radius) * radius + i1 - b1 * radius;
  return slots[table + (b0 * k1 + b1) * k2 + b2] * volume + local;
}

/**
 * A cell's place on its group's grid along one axis: the node below it
 * (`floor`, kept to the last cell of nodes) and its share of the way to the
 * next, both from the whitened coordinate.
 */
function nodeBelow(z, corner, perWidth, nodes) {
  const f = (z - corner) * perWidth;
  const i = Math.floor(f);
  return i < 0 ? 0 : i > nodes - 2 ? nodes - 2 : i;
}
function shareAbove(z, corner, perWidth, below) {
  const t = (z - corner) * perWidth - below;
  return t < 0 ? 0 : t > 1 ? 1 : t;
}

/** The grid points to a kernel width and the cut, in widths, of the examples: the method's own. */
const EXAMPLE_RECIPE = Object.freeze({ perWidth: 5, cut: 4 });

export const EMBEDDING_DENSITY = defineProgram({
  id: 'embedding-density',
  wasm: false,

  shape(params, lengths) {
    const { dims: d, groups, frames, perWidth, cut } = params;
    if (d !== 2 && d !== 3) refuse('embedding-density-dimensions', `an embedding has 2 or 3 dimensions, not ${String(d)}.`);
    if (!Number.isSafeInteger(groups) || groups < 1) refuse('embedding-density-groups', `groups is ${String(groups)}, not a whole number of 1 or more.`);
    if (!Number.isSafeInteger(perWidth) || perWidth < 1) refuse('embedding-density-per-width', `perWidth is ${String(perWidth)}, not a whole number of 1 or more.`);
    if (!Number.isSafeInteger(cut) || cut < 1) refuse('embedding-density-cut', `cut is ${String(cut)}, not a whole number of kernel widths, 1 or more.`);
    if (!Array.isArray(frames) || frames.length !== groups * frameStride(d)) refuse('embedding-density-frames-length', `frames holds ${formatCountOf(frames?.length ?? 0, 'value')}, not ${formatCountOf(groups, 'frame')} of ${frameStride(d)}.`);
    if (!Number.isSafeInteger(lengths.embedding) || lengths.embedding % d !== 0) refuse('embedding-density-embedding-length', `the embedding holds ${formatCountOf(lengths.embedding ?? 0, 'value')}, not whole rows of ${d}.`);
    const n = lengths.embedding / d;
    if (lengths.codes !== n && lengths.codes !== 0) refuse('embedding-density-codes-length', `codes holds ${formatCountOf(lengths.codes ?? 0, 'value')}: one a cell, or none where every cell is one group.`);
    if (lengths.codes === 0 && groups !== 1) refuse('embedding-density-groups-without-codes', `with no codes every cell is one group, not ${groups}.`);
    const radius = cut * perWidth;
    const volume = radius ** d;
    let nodes = 0;
    let gridNodes = 0;
    let blocksMost = 0;
    let blocksAlongMost = 1;
    let slotsMost = 0;
    let holdsNodes = 0;
    let taps = 0;
    // The groups that have a grid: each makes its own calls of the passes.
    let dense = 0;
    for (let g = 0; g < groups; g++) {
      const at = g * frameStride(d);
      for (let j = 0; j < d; j++) {
        const extent = frames[at + nodesAt(d) + j];
        if (!Number.isSafeInteger(extent) || extent < 0) refuse('embedding-density-grid-extent', `group ${g}'s grid has ${Number.isSafeInteger(extent) ? formatCountOf(extent, 'node') : String(extent)} on axis ${j}.`);
        if (blocksOf(extent, radius) > blocksAlongMost) blocksAlongMost = blocksOf(extent, radius);
      }
      const own = gridNodesOf(frames, g, d);
      if (!Number.isSafeInteger(own)) refuse('embedding-density-grid-nodes', `group ${g}'s grid holds more nodes than a whole number counts.`);
      if (own > nodes) nodes = own;
      gridNodes += own;
      if (own > 0) dense++;
      const blocks = blocksOfGroup(frames, g, d, radius);
      if (blocks > blocksMost) blocksMost = blocks;
      for (let k = 0; k <= d; k++) {
        const numbered = frames[at + FRAME_PARTS.blocks + k];
        if (!Number.isSafeInteger(numbered) || numbered < 0 || numbered > blocks) refuse('embedding-density-numbering', `group ${g}'s numbering ${k} holds ${String(numbered)} blocks of its ${blocks}.`);
        if (numbered > slotsMost) slotsMost = numbered;
        if (k === 0) holdsNodes += numbered * volume;
      }
      const groupTaps = frames[at + frameTapsAt(d)];
      if (!Number.isSafeInteger(groupTaps) || groupTaps < 0) refuse('embedding-density-taps', `group ${g}'s passes sum ${String(groupTaps)} taps.`);
      taps += groupTaps;
    }
    const rowUnit = rowUnitOf(n);
    return {
      n, d, groups, dense, grouped: lengths.codes === 0 ? 0 : 1, nodes, gridNodes, perWidth, radius, volume, blocksMost, blocksAlongMost, slotsMost,
      holdsNodes, taps, rowUnit, rowUnits: Math.ceil(n / rowUnit), units: GRID_UNITS,
    };
  },

  buffers: S => ({
    embedding: { type: 'f32', length: S.n * S.d, role: 'input', row: S.d },
    codes: { type: 'i32', length: S.grouped === 1 ? S.n : 0, role: 'input' },
    // The sampled Gaussian from its centre out, one node a step.
    taps: { type: 'f64', length: S.radius + 1, role: 'state' },
    // The cells with a density, by group and then by row; where each group's start; each row's place among them (−1: none).
    members: { type: 'i32', length: S.n, role: 'state' },
    starts: { type: 'i32', length: S.groups + 1, role: 'state' },
    place: { type: 'i32', length: S.n, role: 'state' },
    // One group's grid at a time, as blocks of the kernel's reach a side (`passBlocks`): its mask, each numbering's slots
    // by block and blocks by slot (`numberBlocks`), and two pools of slots, a numbering's in one and the next's in the
    // other (numbering k in `even` for even k).
    mask: { type: 'u8', length: S.blocksMost, role: 'state' },
    slots: { type: 'i32', length: (S.d + 1) * S.blocksMost, role: 'state' },
    slotBlocks: { type: 'i32', length: (S.d + 1) * S.slotsMost, role: 'state' },
    even: { type: 'f64', length: S.slotsMost * S.volume, role: 'state' },
    odd: { type: 'f64', length: S.slotsMost * S.volume, role: 'state' },
    // Each member's density before its group's scaling, by its place.
    values: { type: 'f64', length: S.n, role: 'state' },
    // A block's lines side by side, each along a run of blocks with the block's line before it and after it.
    line: { type: 'f64', length: S.radius * (S.blocksAlongMost + 2) * S.radius, role: 'scratch' },
    // Each group's least and largest density, as the scaling's call is handed them.
    extents: { type: 'f64', length: 2 * S.groups, role: 'scratch' },
    density: { type: 'f32', length: S.n, role: 'output' },
  }),

  phases: {
    // One unit: the taps, and the cells with a density sorted by group (counted, placed, each group's start).
    members: {
      units: () => 1,
      scratch: [],
      sends: (S, b) => b.taps + b.members + b.starts + b.place,
      writes: (S, a, u, P, into) => {
        into.write('taps', 0, S.radius + 1);
        into.write('members', 0, S.n);
        into.write('starts', 0, S.groups + 1);
        into.write('place', 0, S.n);
      },
      run(c) {
        const { n, d, groups, radius, perWidth } = c.S;
        const { embedding, codes, taps, members, starts, place } = c.v;
        const { frames } = c.params;
        const stride = frameStride(d);
        const variance = sampledVariance(perWidth);
        for (let t = 0; t <= radius; t++) {
          const x = t / perWidth;
          taps[t] = expOfNonPositive((-0.5 * x * x) / variance);
        }
        starts.fill(0);
        for (let row = 0; row < n; row++) {
          const g = groupOf(codes, row, groups);
          place[row] = g >= 0 && frames[g * stride + nodesAt(d)] > 0 && finiteRow(embedding, row, d) ? g : -1;
          if (place[row] >= 0) starts[g + 1]++;
        }
        for (let g = 0; g < groups; g++) starts[g + 1] += starts[g];
        // Placed with each group's start as its cursor, which ends at the next group's start: moved back after.
        for (let row = 0; row < n; row++) {
          const g = place[row];
          if (g < 0) continue;
          const at = starts[g]++;
          members[at] = row;
          place[row] = at;
        }
        for (let g = groups; g > 0; g--) starts[g] = starts[g - 1];
        starts[0] = 0;
      },
    },

    // The slots of the group's blocks holding cells zeroed (a pool holds the group before's), a piece of them a unit.
    // a: [g, those slots].
    clear: {
      units: S => S.units,
      scratch: [],
      sends: (S, b) => b.even,
      writes: (S, a, u, P, into) => into.write('even', pieceFirst(u, a[1], S.units) * S.volume, pieceFirst(u + 1, a[1], S.units) * S.volume),
      run(c, u, a) {
        const { units, volume } = c.S;
        c.v.even.fill(0, pieceFirst(u, a[1], units) * volume, pieceFirst(u + 1, a[1], units) * volume);
      },
    },

    // One unit: the blocks the group's cells are spread onto marked, those each pass computes (`passBlocks`) and each
    // numbering's slots (`numberBlocks`), then the cells spread linearly onto the slots of the blocks holding them, in
    // their order. a: [g, G0, G1, G2, the blocks holding cells]. Answers how many blocks each numbering holds.
    bin: {
      units: () => 1,
      scratch: [],
      sends: (S, b) => b.mask + b.slots + b.slotBlocks + b.even,
      writes: (S, a, u, P, into) => {
        into.write('mask', 0, blocksOf(a[1], S.radius) * blocksOf(a[2], S.radius) * (S.d === 3 ? blocksOf(a[3], S.radius) : 1));
        into.write('slots', 0, (S.d + 1) * S.blocksMost);
        into.write('slotBlocks', 0, (S.d + 1) * S.slotsMost);
        into.write('even', 0, a[4] * S.volume);
      },
      partial: NUMBERINGS_MOST,
      run(c, u, a) {
        const { d, perWidth, radius, volume, blocksMost, slotsMost } = c.S;
        const { embedding, members, starts, mask, slots, slotBlocks, even } = c.v;
        const { frames } = c.params;
        const g = a[0];
        const at = g * frameStride(d);
        const n0 = a[1];
        const n1 = a[2];
        const n2 = d === 3 ? a[3] : 1;
        const k1 = blocksOf(n1, radius);
        const k2 = d === 3 ? blocksOf(n2, radius) : 1;
        const blocks = blocksOf(n0, radius) * k1 * k2;
        mask.fill(0, 0, blocks);
        const from = starts[g];
        const end = starts[g + 1];
        for (let p = from; p < end; p++) {
          const row = members[p];
          const i0 = nodeBelow(whitened(frames, at, d, embedding, row, 0), frames[at + cornerAt(d)], perWidth, n0);
          const i1 = nodeBelow(whitened(frames, at, d, embedding, row, 1), frames[at + cornerAt(d) + 1], perWidth, n1);
          const i2 = d === 3 ? nodeBelow(whitened(frames, at, d, embedding, row, 2), frames[at + cornerAt(d) + 2], perWidth, n2) : 0;
          markBlocks(mask, d, k1, k2, radius, i0, i1, i2);
        }
        passBlocks(mask, d, blocksOf(n0, radius), k1, k2);
        numberBlocks(mask, d, blocksOf(n0, radius), k1, k2, slots, slotBlocks, blocksMost, slotsMost);
        for (let k = 0; k <= d; k++) c.part[k] = numberingCount(mask, d, blocks, k);
        for (let p = from; p < end; p++) {
          const row = members[p];
          const z0 = whitened(frames, at, d, embedding, row, 0);
          const z1 = whitened(frames, at, d, embedding, row, 1);
          const z2 = d === 3 ? whitened(frames, at, d, embedding, row, 2) : 0;
          const i0 = nodeBelow(z0, frames[at + cornerAt(d)], perWidth, n0);
          const i1 = nodeBelow(z1, frames[at + cornerAt(d) + 1], perWidth, n1);
          const i2 = d === 3 ? nodeBelow(z2, frames[at + cornerAt(d) + 2], perWidth, n2) : 0;
          const t0 = shareAbove(z0, frames[at + cornerAt(d)], perWidth, i0);
          const t1 = shareAbove(z1, frames[at + cornerAt(d) + 1], perWidth, i1);
          const t2 = d === 3 ? shareAbove(z2, frames[at + cornerAt(d) + 2], perWidth, i2) : 0;
          for (let corner = 0; corner < 1 << d; corner++) {
            const b0 = corner & 1;
            const b1 = (corner >> 1) & 1;
            const b2 = (corner >> 2) & 1;
            const weight = (b0 === 1 ? t0 : 1 - t0) * (b1 === 1 ? t1 : 1 - t1) * (b2 === 1 ? t2 : 1 - t2);
            even[nodeSlotAt(slots, 0, d, k1, k2, radius, volume, i0 + b0, i1 + b1, i2 + b2)] += weight;
          }
        }
      },
    },

    // The `k`-th pass: the grid convolved along axis `d − k` with the taps, out to the radius (one block) each side,
    // at every node of the blocks it computes, a piece of its slots a unit. It reads the numbering before it (a block
    // that holds none is 0 there) and writes its own, every slot of it; a node past the grid's end is neither read nor
    // written. a: [g, k, G0, G1, G2, its slots].
    convolve: {
      units: S => S.units,
      scratch: ['line'],
      sends: (S, b) => b.even,
      writes: (S, a, u, P, into) => into.write(a[1] % 2 === 0 ? 'even' : 'odd', pieceFirst(u, a[5], S.units) * S.volume, pieceFirst(u + 1, a[5], S.units) * S.volume),
      run(c, u, a) {
        const { d, units, radius, volume, blocksMost, slotsMost } = c.S;
        const { taps, line, slots, slotBlocks } = c.v;
        const k = a[1];
        const into = k % 2 === 0 ? c.v.even : c.v.odd;
        const from = k % 2 === 0 ? c.v.odd : c.v.even;
        const axis = d - k;
        const n0 = a[2];
        const n1 = a[3];
        const n2 = d === 3 ? a[4] : 1;
        const k0 = blocksOf(n0, radius);
        const k1 = blocksOf(n1, radius);
        const k2 = d === 3 ? blocksOf(n2, radius) : 1;
        const length = axis === 0 ? n0 : axis === 1 ? n1 : n2;
        const blocksAlong = axis === 0 ? k0 : axis === 1 ? k1 : k2;
        // Along the axis: the step between blocks in a numbering's table, and between nodes in a slot.
        const blockStep = axis === 0 ? k1 * k2 : axis === 1 ? k2 : 1;
        const nodeStep = radius ** (d - 1 - axis);
        const before = (k - 1) * blocksMost;
        const table = k * slotsMost;
        const end = pieceFirst(u + 1, a[5], units);
        for (let s = pieceFirst(u, a[5], units); s < end;) {
          // A run of this unit's slots whose blocks follow each other along the axis (`numberBlocks`).
          const block = slotBlocks[table + s];
          const b2 = block % k2;
          const b1 = ((block - b2) / k2) % k1;
          const b0 = (block - b2 - b1 * k2) / (k1 * k2);
          const first = axis === 0 ? b0 : axis === 1 ? b1 : b2;
          let count = 1;
          while (s + count < end && first + count < blocksAlong && slotBlocks[table + s + count] === block + count * blockStep) count++;
          // The blocks read beside the run (−1: 0 there), and the run's own as the numbering before holds them.
          const previous = first > 0 ? slots[before + block - blockStep] : -1;
          const next = first + count < blocksAlong ? slots[before + block + count * blockStep] : -1;
          // The run's nodes along the axis in the grid, and the nodes of its blocks on the other axes in the grid.
          const start = first * radius;
          const span = (count + 2) * radius;
          const r0 = Math.min(radius, n0 - b0 * radius);
          const r1 = Math.min(radius, n1 - b1 * radius);
          const r2 = d === 3 ? Math.min(radius, n2 - b2 * radius) : 1;
          // The block's lines along the axis by two local coordinates, p and q, q the one a slot holds side by side
          // where the axis is not the last: a line's first node in a slot is p · pStep + q · qStep.
          const lineCount = d === 2 ? (axis === 0 ? 1 : r0) : axis === 0 ? r1 : r0;
          const width = d === 2 ? (axis === 0 ? r1 : 1) : axis === 2 ? r1 : r2;
          const pStep = d === 2 ? radius : axis === 0 ? radius : radius * radius;
          const qStep = d === 3 && axis === 2 ? radius : 1;
          for (let p = 0; p < lineCount; p++) {
            const base = p * pStep;
            // The lines read side by side, each a block before the run, the run's blocks and a block after it.
            for (let j = -1; j <= count; j++) {
              const source = j < 0 ? previous : j === count ? next : slots[before + block + j * blockStep];
              const into0 = (j + 1) * radius;
              for (let i = 0; i < radius; i++) {
                const node = source * volume + base + i * nodeStep;
                for (let w = 0; w < width; w++) line[w * span + into0 + i] = source < 0 ? 0 : from[node + w * qStep];
              }
            }
            for (let j = 0; j < count; j++) {
              const slot = (s + j) * volume + base;
              for (let i = 0; i < radius; i++) {
                const at = start + j * radius + i;
                if (at >= length) break;
                const low = at < radius ? -at : -radius;
                const high = length - 1 - at < radius ? length - 1 - at : radius;
                const centre = radius + j * radius + i;
                for (let w = 0; w < width; w++) {
                  const row = w * span + centre;
                  let sum = 0;
                  for (let t = low; t <= high; t++) sum += taps[t < 0 ? -t : t] * line[row + t];
                  into[slot + i * nodeStep + w * qStep] = sum;
                }
              }
            }
          }
          s += count;
        }
      },
    },

    // Each of the group's cells reads its density back from the last pass's slots (they hold every block holding
    // cells), a piece of them a unit; answers the least and the largest. a: [g, G0, G1, G2, its cells, its first place].
    read: {
      units: S => S.units,
      scratch: [],
      sends: (S, b) => b.values,
      writes: (S, a, u, P, into) => {
        // Its members' places: the group's start is the cells of the groups before it, which the plan counts.
        const first = a[5] + pieceFirst(u, a[4], S.units);
        const end = a[5] + pieceFirst(u + 1, a[4], S.units);
        if (end > first) into.write('values', first, end);
      },
      partial: 2,
      merged: 2,
      merge(parts, units, out) {
        out[0] = Infinity;
        out[1] = -Infinity;
        for (let u = 0; u < units; u++) {
          if (parts[2 * u] < out[0]) out[0] = parts[2 * u];
          if (parts[2 * u + 1] > out[1]) out[1] = parts[2 * u + 1];
        }
      },
      run(c, u, a) {
        const { d, perWidth, units, radius, volume, blocksMost } = c.S;
        const { embedding, members, slots, values } = c.v;
        const pool = d % 2 === 0 ? c.v.even : c.v.odd;
        const { frames } = c.params;
        const g = a[0];
        const at = g * frameStride(d);
        const n0 = a[1];
        const n1 = a[2];
        const n2 = d === 3 ? a[3] : 1;
        const k1 = blocksOf(n1, radius);
        const k2 = d === 3 ? blocksOf(n2, radius) : 1;
        let least = Infinity;
        let most = -Infinity;
        for (let p = a[5] + pieceFirst(u, a[4], units), end = a[5] + pieceFirst(u + 1, a[4], units); p < end; p++) {
          const row = members[p];
          const z0 = whitened(frames, at, d, embedding, row, 0);
          const z1 = whitened(frames, at, d, embedding, row, 1);
          const z2 = d === 3 ? whitened(frames, at, d, embedding, row, 2) : 0;
          const i0 = nodeBelow(z0, frames[at + cornerAt(d)], perWidth, n0);
          const i1 = nodeBelow(z1, frames[at + cornerAt(d) + 1], perWidth, n1);
          const i2 = d === 3 ? nodeBelow(z2, frames[at + cornerAt(d) + 2], perWidth, n2) : 0;
          const t0 = shareAbove(z0, frames[at + cornerAt(d)], perWidth, i0);
          const t1 = shareAbove(z1, frames[at + cornerAt(d) + 1], perWidth, i1);
          const t2 = d === 3 ? shareAbove(z2, frames[at + cornerAt(d) + 2], perWidth, i2) : 0;
          let value = 0;
          for (let corner = 0; corner < 1 << d; corner++) {
            const b0 = corner & 1;
            const b1 = (corner >> 1) & 1;
            const b2 = (corner >> 2) & 1;
            const weight = (b0 === 1 ? t0 : 1 - t0) * (b1 === 1 ? t1 : 1 - t1) * (b2 === 1 ? t2 : 1 - t2);
            value += weight * pool[nodeSlotAt(slots, d * blocksMost, d, k1, k2, radius, volume, i0 + b0, i1 + b1, i2 + b2)];
          }
          values[p] = value;
          if (value < least) least = value;
          if (value > most) most = value;
        }
        c.part[0] = least;
        c.part[1] = most;
      },
    },

    // Each cell's density scaled to [0, 1] within its group, a range of rows a unit; NaN for a cell with none.
    // a: each group's least and largest density (0 and 0 of a group with no grid, whose cells have none), which a unit
    // reads from its own copy: a call's arguments are a frozen array, which JavaScriptCore reads far slower than a
    // typed array, and a cell's group is read once a cell (developer doc 40, the engine and the worker gang).
    scale: {
      units: S => S.rowUnits,
      scratch: ['extents'],
      sends: (S, b) => b.density,
      writes: (S, a, u, P, into) => into.write('density', unitRowFirst(S, u), unitRowEnd(S, u)),
      run(c, u, a) {
        const { groups } = c.S;
        const { codes, place, values, extents, density } = c.v;
        for (let k = 0; k < 2 * groups; k++) extents[k] = a[k];
        for (let row = unitRowFirst(c.S, u), end = unitRowEnd(c.S, u); row < end; row++) {
          const at = place[row];
          if (at < 0) {
            density[row] = NaN;
            continue;
          }
          const g = groupOf(codes, row, groups);
          const least = extents[2 * g];
          const span = extents[2 * g + 1] - least;
          density[row] = span > 0 ? Math.fround((values[at] - least) / span) : NaN;
        }
      },
    },
  },

  *plan(S, params) {
    const { d, groups, n } = S;
    const { frames } = params;
    const stride = frameStride(d);
    yield ['members'];
    let placed = 0;
    let dense = 0;
    let singular = 0;
    let nodesMost = 0;
    // Each group's least and largest density, which every unit of the scaling takes with its call.
    const extents = new Array(2 * groups).fill(0);
    for (let g = 0; g < groups; g++) {
      const at = g * stride;
      const cells = frames[at];
      const nodes = gridNodesOf(frames, g, d);
      if (nodes === 0) {
        if (cells > 0) singular++;
        continue;
      }
      const n0 = frames[at + nodesAt(d)];
      const n1 = frames[at + nodesAt(d) + 1];
      const n2 = d === 3 ? frames[at + nodesAt(d) + 2] : 1;
      const numbered = at + FRAME_PARTS.blocks;
      yield ['clear', g, frames[numbered]];
      const marked = yield ['bin', g, n0, n1, n2, frames[numbered]];
      // The frames' blocks are marked as the run marks them: one count each, or the run's pools were sized for others.
      for (let k = 0; k <= d; k++) {
        if (marked[k] !== frames[numbered + k]) throw new ContractError('embedding-density-blocks', `Program 'embedding-density': group ${g}'s numbering ${k} holds ${marked[k]} blocks, and its frame says ${frames[numbered + k]}.`);
      }
      // The passes, the last axis first (`passBlocks`).
      for (let k = 1; k <= d; k++) yield ['convolve', g, k, n0, n1, n2, frames[numbered + k]];
      [extents[2 * g], extents[2 * g + 1]] = yield ['read', g, n0, n1, n2, cells, placed];
      placed += cells;
      dense++;
      if (nodes > nodesMost) nodesMost = nodes;
    }
    if (dense === 0) throw new KernelRefusal('no-density', { cells: n, groups: singular, dimensions: d });
    yield ['scale', ...extents];
    return { summary: { cells: n, placed, groups: dense, singular, nodes: S.gridNodes, nodesMost } };
  },

  // In nodes, taps and cells: a node of a block holding cells zeroed; a tap a pass sums at a node of a block it computes
  // (`passTaps`: the grid's own nodes and taps, cut at its ends); a cell whitened and spread onto (and read from) its
  // corners, a cell sorted and scaled. A group with a grid calls each
  // phase once, the convolution once an axis.
  work: S => [
    { phase: 'members', count: S.n, calls: 1 },
    { phase: 'clear', count: S.holdsNodes, calls: S.dense },
    { phase: 'bin', count: S.n * S.d * (1 << S.d), calls: S.dense },
    { phase: 'convolve', count: S.taps, calls: S.dense * S.d },
    { phase: 'read', count: S.n * S.d * (1 << S.d), calls: S.dense },
    { phase: 'scale', count: S.n, calls: 1 },
  ],


  // One worker's nanoseconds for one count of each phase's work, as one of a gang of every worker the pool runs
  // takes it, for a price before this machine has run the program: what Suo's runs took in the page on 8 workers, 2D
  // and 3D, whole and by cell type, the engine's parts a run and a call taken out; handed over, those times the ratio
  // of the two transports the earlier one-thread rates held, checked by Suo's runs handed over (developer doc 40, the
  // embedding density); the convolution, what the PBMC and Suo took beside the other programs' phases (developer doc 40,
  // the run queue and the price). The first run's own rates take their place.
  rates: {
    shared: { members: 13, clear: 2, bin: 9.5, convolve: 6, read: 12, scale: 25 },
    handed: { members: 15, clear: 2.4, bin: 11.5, convolve: 7.2, read: 14, scale: 30 },
  },

  // What a run of the convolution takes for its code to come up to speed on each worker of a fresh gang, all at
  // once: what Pancreas's and Suo's 3D runs took in the page beside their taps (developer doc 40, the embedding
  // density).
  warmup: { convolve: 30_000_000 },

  examples: [
    exampleOf('every cell one group, in two dimensions', { n: 400, d: 2, groups: 1, seed: 1 }),
    exampleOf('three groups in three dimensions, cells of none and cells not finite', { n: 360, d: 3, groups: 3, seed: 2, ungrouped: 7, nonFinite: 5 }),
    exampleOf('a group of two cells and a group of cells on a line: no density', { n: 220, d: 2, groups: 3, seed: 3, pair: 1, line: 2 }),
    exampleOf('cells far from their group\'s others: runs of blocks with empty blocks between', { n: 300, d: 3, groups: 2, seed: 5, far: 4 }),
    exampleOf('one group, a few cells far away, in two dimensions', { n: 240, d: 2, groups: 1, seed: 6, far: 3 }),
  ],
});

/**
 * An example: an embedding of groups (`exampleLatent`), every `ungrouped`-th
 * cell of no group and every `nonFinite`-th not finite, group `pair` of two
 * cells and group `line` on a line where named, its first `far` cells far
 * from the others, with the frames its plan would hand. Made once, as the module loads, so its params are those of
 * its inputs.
 */
function exampleOf(name, { n, d, groups, seed, ungrouped = 0, nonFinite = 0, pair = -1, line = -1, far = 0 }) {
  const rng = makeStream(seed);
  const embedding = exampleLatent(rng, n, d);
  const codes = groups === 1 ? new Int32Array(0) : Int32Array.from({ length: n }, (_, row) => (ungrouped > 0 && row % ungrouped === 0 ? -1 : row % groups));
  for (let row = 0; row < far; row++) for (let k = 0; k < d; k++) embedding[row * d + k] += 400 + 50 * row;
  if (nonFinite > 0) for (let row = 3; row < n; row += nonFinite) embedding[row * d + (row % d)] = row % 2 === 0 ? NaN : Infinity;
  if (pair >= 0) {
    let kept = 0;
    for (let row = 0; row < n; row++) if (codes[row] === pair && kept++ >= 2) codes[row] = -1;
  }
  if (line >= 0) for (let row = 0; row < n; row++) if (codes[row] === line) for (let k = 1; k < d; k++) embedding[row * d + k] = 2 * embedding[row * d];
  const frames = densityFrames(embedding, d, codes, groups, EXAMPLE_RECIPE.perWidth, EXAMPLE_RECIPE.cut);
  return { name, params: { dims: d, groups, frames, ...EXAMPLE_RECIPE }, inputs: () => ({ embedding: embedding.slice(), codes: codes.slice() }) };
}
