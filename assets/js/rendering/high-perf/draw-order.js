/**
 * The order the GPU stores and draws a geometry's points in, as pure
 * functions of the positions and the tree, so it is computed the same way on
 * the main thread and off it (`spatial-tree-worker.js`).
 *
 * It is: band (a run of consecutive priority ranks, `drawBands`), then draw
 * unit (an area of a 1D or 2D map, a tree leaf in 3D), then priority rank. A
 * reduced LOD level is a prefix of it; a run of units is one range per band.
 *
 * ## Which cell lies over another
 *
 * A 1D or 2D map is drawn without depth, so of two cells at one place the
 * later one is seen. Their priority decides (`data/cell-priority.js`), never
 * their rows: of two samples joined in one file each is seen at half of the
 * places both cover, whichever is stored last. The order is made of the
 * open cells, their positions and their priority alone (`mapDrawOrder`):
 * no tree, no level of detail and no filter has a part in it, so one map is
 * one picture. Where two areas meet, the later area's cells lie over the
 * earlier one's in each band; that too knows nothing of samples.
 *
 * In 3D the depth decides, and the order between cells at one depth. The
 * leaves need the tree, which a 3D view may draw long before or without, so
 * until its tree is there it is drawn in band and rank alone, as a map of one
 * area (`hasMapOrder`). Cells at one place are in one leaf, so the same one of
 * them is seen before the tree and after.
 *
 * ## Levels of detail: fixed counts in priority order
 *
 * A level of detail is the first `m` cells of the **priority order**
 * (`data/cell-priority.js`), the uniform rank of the subsampling
 * specification: rank = the 32-bit hash of (seed, original position), under
 * the file's own seed for a priority-ordered file, else the subsample's seed
 * (the default seed for a whole file Cellucid did not write). So every
 * reduced level is a uniform random sample of the open cells: it draws the
 * cloud's density and its mix of categories as all cells do, up to sampling
 * noise, and nothing about where a cell is decides whether it is drawn. A
 * level of `m` cells draws the `m` cells a uniform subsample of that size
 * with the same seed would open.
 *
 * The level counts are a fixed geometric ladder (`lodLadder`), the same
 * counts whatever the number of open cells, capped by it: 1,000 cells, then
 * each level 5/4 of the one before (rounded down), and last every open cell.
 * A level's cells therefore do not depend on how many cells are open, which
 * is what lets cells be added and removed in place: raising the open cells
 * from `n` to `n'` appends ranks `[n, n')` and adds levels above `n`;
 * lowering them drops the ranks past `n'`; every level below both counts is
 * the same cells either way.
 *
 * Bands are the ladder's steps, each split further at every multiple of
 * `DRAW_BAND_POINTS` (`drawBands`). A band boundary is therefore a fixed
 * rank, and every tree order of the same cells puts exactly the cells of
 * ranks `[start, end)` in the slots `[start, end)` of each band, only in
 * another order. That is what lets a store change order one band at a time
 * while it is drawn (`HighPerfRenderer`, "Store orders").
 *
 * With frustum culling the units in view draw their own share of each band,
 * so a culled level is the same sample restricted to the view.
 */

import { formatCountOf } from '../../utils/format-units.js';
import { allocateTypedArray } from '../../utils/large-arrays.js';
import { cellRankOf, cellsByPriority } from '../../data/cell-priority.js';
import { treeBounds } from './spatial-tree.js';
import { LOD_FULL_DETAIL_ADMISSION_LEVEL } from './renderer-contracts.js';
import { NO_DEPTH_MAX_DIMENSION } from '../shaders/high-perf-shaders.js';
import { ContractError } from '../../utils/errors.js';

/**
 * How often a map drawn without depth is halved on each of its axes, by
 * dimension level (1, 2), into the areas that are its draw units.
 *
 * In 3D the units are the tree's leaves: neighboring points stored next to
 * each other are drawn next to each other, which with the depth test makes a
 * 10M-point full-detail frame several times cheaper than source order
 * (measured: 28_decisions_rendering_layers.md).
 *
 * A 1D or 2D view draws without depth and blends every point, and there
 * leaf order is the slowest order there is: with multisampling, points drawn
 * back to back over the same pixels serialize their blends (measured:
 * 28_decisions_rendering_layers.md). One order for the whole map would let
 * no cell off screen be skipped, and costs a near view up to twice as much.
 * So 1D and 2D group points into `DRAW_AREAS` areas, the halves of the map's
 * box halved again on each axis (a quadtree at depth 3, a binary tree at
 * depth 6), and frustum culling draws whole areas.
 */
const AREA_DEPTH = Object.freeze({ 1: 6, 2: 3 });

/** Areas of a 1D or 2D map: `2 ** (dimension * depth)`, the same in both. */
export const DRAW_AREAS = 64;

/** The draw units of positions ordered without a tree: a flat map's areas, or a 3D embedding whole. */
const mapUnitsOf = dimensionLevel => (drawsByAreas(dimensionLevel) ? DRAW_AREAS : 1);

/** Whether a map of this dimension is drawn without depth, in the order of its areas (`mapDrawOrder`), not by its tree's leaves. */
export function drawsByAreas(dimensionLevel) {
  return dimensionLevel <= NO_DEPTH_MAX_DIMENSION;
}

/**
 * Whether positions are put in an order that needs no tree (`mapDrawOrder`):
 * a flat map's always, its only one; a 3D embedding's until its tree is there,
 * unless its cells are open by rank and so in that order as they are.
 *
 * @param {number} dimensionLevel
 * @param {Readonly<{seed: number|null}>} priority - The cells' (`data/cell-priority.js`)
 */
export function hasMapOrder(dimensionLevel, priority) {
  return drawsByAreas(dimensionLevel) || priority.seed !== null;
}

/**
 * Give every node of a 1D or 2D tree down to the areas the half-open range
 * of areas under it, `[leafStart, leafEnd)`, and mark as `drawUnit` each node
 * at an area's depth and each leaf above it (which holds several). The areas
 * are numbered as the tree is split (`areaOf`), so a subtree is one
 * contiguous run of them whatever cells it holds.
 *
 * @param {object} root - The tree's root node; its nodes are annotated.
 * @param {number} dimensionLevel
 */
export function numberDrawAreas(root, dimensionLevel) {
  const visit = (node, first, count) => {
    node.leafStart = first;
    node.leafEnd = first + count;
    node.drawUnit = node.children === null || count === 1;
    if (node.drawUnit) return;
    const each = count >>> dimensionLevel;
    node.children.forEach((child, slot) => { if (child !== null) visit(child, first + slot * each, each); });
  };
  visit(root, 0, DRAW_AREAS);
}

/**
 * The areas of a 1D or 2D map as a function of a cell: `DRAW_AREAS` for a
 * cell the map does not place (NaN positions). The box is halved where the
 * tree over the map halves it (`buildSpatialTree`), by the same sums, so a
 * cell is in the area its tree node numbers. A 3D embedding is one unit
 * (`mapUnitsOf`).
 *
 * @param {Float32Array} positions
 * @param {1|2|3} dimensionLevel
 * @param {{minX: number, maxX: number, minY: number, maxY: number}} bounds - `treeBounds`
 * @returns {(cell: number) => number}
 */
function areaOf(positions, dimensionLevel, bounds) {
  if (!drawsByAreas(dimensionLevel)) return cell => (Number.isNaN(positions[cell * dimensionLevel]) ? 1 : 0);
  const depth = AREA_DEPTH[dimensionLevel];
  // The middles of the halves in turn: `[1]` the box's, `[2 * i]` and `[2 * i + 1]` those of the halves of `i`.
  const middles = (low, high) => {
    const out = new Float64Array(1 << depth);
    const halve = (at, from, to) => {
      if (at >= out.length) return;
      const middle = (from + to) * 0.5;
      out[at] = middle;
      halve(2 * at, from, middle);
      halve(2 * at + 1, middle, to);
    };
    halve(1, low, high);
    return out;
  };
  const alongX = middles(bounds.minX, bounds.maxX);
  if (dimensionLevel === 1) {
    return cell => {
      const x = positions[cell];
      if (x !== x) return DRAW_AREAS;
      let at = 1;
      for (let level = 0; level < 6; level++) at = 2 * at + (x >= alongX[at] ? 1 : 0);
      return at - DRAW_AREAS;
    };
  }
  const alongY = middles(bounds.minY, bounds.maxY);
  // An area's number by its place along each axis: at each halving the upper half in x adds 1, in y 2.
  const place = value => ((value & 4) << 2) | ((value & 2) << 1) | (value & 1);
  const ofX = Uint8Array.from({ length: 8 }, (_, value) => place(value));
  const ofY = Uint8Array.from({ length: 8 }, (_, value) => place(value) << 1);
  return cell => {
    const x = positions[cell * 2];
    if (x !== x) return DRAW_AREAS;
    const y = positions[cell * 2 + 1];
    let atX = x >= alongX[1] ? 3 : 2;
    atX = 2 * atX + (x >= alongX[atX] ? 1 : 0);
    atX = 2 * atX + (x >= alongX[atX] ? 1 : 0);
    let atY = y >= alongY[1] ? 3 : 2;
    atY = 2 * atY + (y >= alongY[atY] ? 1 : 0);
    atY = 2 * atY + (y >= alongY[atY] ? 1 : 0);
    return ofX[atX - 8] | ofY[atY - 8];
  };
}

/**
 * A draw order.
 *
 * @typedef {Readonly<{
 *   indices: Uint32Array, bandCount: number, bandEnds: Uint32Array, levelBands: Uint8Array, admissionLevels: Uint8Array|null,
 *   leafCount: number, leafOffsets: Uint32Array, pointCount: number, ranked: boolean, bounds?: object,
 * }>} DrawOrder
 *
 * `indices[slot]` is the cell of each slot. Band `b` holds the cells of
 * priority ranks `[bandEnds[b - 1], bandEnds[b])` (`drawBands`), so a reduced
 * level is one prefix, up to the end of band `levelBands[level]`.
 * `leafOffsets[band * (leafCount + 1) + unit]` is where a draw unit's cells
 * in a band start; they end where the next unit's start, so in each band a
 * run of consecutive units is one contiguous range, and frustum culling draws
 * whole ranges instead of rewriting per-point indices. A cell the embedding
 * does not place (NaN positions) is in no unit: each band ends with its own,
 * after its last unit (`leafOffsets[band * (leafCount + 1) + leafCount]`), so
 * a culled draw never reaches them, and a prefix draw has them hidden by
 * their visibility.
 *
 * `ranked`: the cells are open in priority order, so band `b` holds the open
 * positions `[bandEnds[b - 1], bandEnds[b])`. Else `admissionLevels` holds
 * the first reduced level that admits each cell (`LodMembership`), made here
 * so that the page need not read every cell for it.
 */

/**
 * Deal the cells to their slots: band, then draw unit, then priority rank.
 *
 * Within a band the cells are taken in priority order and each goes to the
 * end of its unit's run, so a run is in priority order with nothing sorted.
 * The units are read by cell, one small number each: the positions, eight
 * bytes a cell and more, are read in their own sequence before.
 *
 * @param {Uint8Array|Uint32Array} unitOf - Each cell's unit; `unitCount` for a cell in none.
 * @param {number} unitCount
 * @param {Readonly<{seed: number|null, originals: Uint32Array|null}>} priority
 * @param {Uint32Array|null} byPriority - The cells in it (`cellsByPriority`).
 * @returns {DrawOrder}
 */
function dealToUnits(unitOf, unitCount, priority, byPriority) {
  const n = unitOf.length;
  const { bandEnds, levelBands } = drawBands(n);
  const bandCount = bandEnds.length;
  const stride = unitCount + 1;
  const leafOffsets = new Uint32Array(bandCount * stride);
  // Where the next cell of each unit of a band goes, the cells in none last.
  const next = new Uint32Array(stride + 1);
  const indices = allocateTypedArray(Uint32Array, n, 'Draw order');
  const admissionLevels = priority.seed === null ? null : allocateTypedArray(Uint8Array, n, 'Level-of-detail admission');
  for (let band = 0, start = 0, level = 0; band < bandCount; start = bandEnds[band++]) {
    const end = bandEnds[band];
    next.fill(0);
    if (byPriority === null) for (let rank = start; rank < end; rank++) next[unitOf[rank] + 1]++;
    else for (let rank = start; rank < end; rank++) next[unitOf[byPriority[rank]] + 1]++;
    next[0] = start;
    for (let unit = 1; unit <= stride; unit++) next[unit] += next[unit - 1];
    leafOffsets.set(next.subarray(0, stride), band * stride);
    if (byPriority === null) {
      for (let cell = start; cell < end; cell++) indices[next[unitOf[cell]]++] = cell;
    } else {
      while (levelBands[level] < band) level++;
      const admitted = level === levelBands.length - 1 ? LOD_FULL_DETAIL_ADMISSION_LEVEL : level;
      for (let rank = start; rank < end; rank++) {
        const cell = byPriority[rank];
        indices[next[unitOf[cell]]++] = cell;
        admissionLevels[cell] = admitted;
      }
    }
  }
  return { indices, bandCount, bandEnds, levelBands, admissionLevels, leafCount: unitCount, leafOffsets, pointCount: n, ranked: priority.seed === null };
}

/**
 * The draw order made without a tree (`hasMapOrder`): band, then area, then
 * priority rank (see the module comment). A tree over a flat map numbers its
 * nodes by the same areas (`numberDrawAreas`) and culls with this order; a 3D
 * embedding's tree brings its own.
 *
 * @param {Float32Array} positions
 * @param {1|2|3} dimensionLevel
 * @param {Readonly<{seed: number|null, originals: Uint32Array|null}>} priority - The cells' (`data/cell-priority.js`)
 * @param {Uint32Array|null} [byPriority] - The cells in it, where the caller has them.
 * @returns {DrawOrder} With `bounds`, the map's box its areas halve.
 */
export function mapDrawOrder(positions, dimensionLevel, priority, byPriority = cellsByPriority(positions.length / dimensionLevel, priority)) {
  const bounds = treeBounds(positions, dimensionLevel);
  const area = areaOf(positions, dimensionLevel, bounds);
  const areas = allocateTypedArray(Uint8Array, positions.length / dimensionLevel, 'Draw areas');
  for (let cell = 0; cell < areas.length; cell++) areas[cell] = area(cell);
  return { ...dealToUnits(areas, mapUnitsOf(dimensionLevel), priority, byPriority), bounds };
}

/**
 * The slot of one cell in one band of a draw order, -1 where the band does
 * not hold it: its unit's run of the band is in rank order.
 *
 * @param {DrawOrder} order
 * @param {number} band
 * @param {number} unit - The cell's
 * @param {(cell: number) => number} rankOf - Of the priority the order was made by (`cellRankOf`)
 * @param {number} cell
 * @returns {number}
 */
function slotInBand({ indices, leafCount, leafOffsets }, band, unit, rankOf, cell) {
  const at = band * (leafCount + 1) + unit;
  const rank = rankOf(cell);
  let low = leafOffsets[at];
  let high = leafOffsets[at + 1] - 1;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (rankOf(indices[middle]) < rank) low = middle + 1;
    else high = middle;
  }
  return low === high && indices[low] === cell ? low : -1;
}

/** The draw unit of a placed cell in an order: its leaf of the tree it was made of (`root`), else its area. */
function unitOfCell(order, positions, dimensionLevel, root) {
  return root === null ? areaOf(positions, dimensionLevel, order.bounds) : leafOf(root, positions);
}

/**
 * Of some cells, the one a draw order puts last: of cells under one place
 * that is the dot on top, on a map drawn without depth and in 3D among those
 * at one depth. Each cell is looked up in its own unit's run of a band, from
 * the last band down, so nothing is held per cell and most cells are found in
 * the first bands tried, which hold the most.
 *
 * @param {DrawOrder} order - Of `positions`
 * @param {Float32Array} positions
 * @param {1|2|3} dimensionLevel
 * @param {Readonly<{seed: number|null, originals: Uint32Array|null}>} priority - The one the order was made by
 * @param {object|null} root - The tree the order was made of; null for one made without (`mapDrawOrder`).
 * @param {ArrayLike<number>} cells - Cells the embedding places, at least one.
 * @returns {number} The cell.
 */
export function lastDrawnOf(order, positions, dimensionLevel, priority, root, cells) {
  const units = Uint32Array.from(cells, unitOfCell(order, positions, dimensionLevel, root));
  const rankOf = cellRankOf(priority);
  for (let band = order.bandCount - 1; band >= 0; band--) {
    let last = -1;
    for (let k = 0; k < cells.length; k++) last = Math.max(last, slotInBand(order, band, units[k], rankOf, cells[k]));
    if (last !== -1) return order.indices[last];
  }
  throw Object.assign(new RangeError('No draw unit holds the cells asked for.'), { code: 'draw-order-cell' });
}

/**
 * The slot of a cell in a draw order, as a function of the cell, found as
 * `lastDrawnOf` finds its cells: a sample of a view is put in the view's
 * order without a pass over every cell.
 *
 * @param {DrawOrder} order - Of `positions`
 * @param {Float32Array} positions
 * @param {1|2|3} dimensionLevel
 * @param {Readonly<{seed: number|null, originals: Uint32Array|null}>} priority - The one the order was made by
 * @param {object|null} root - As for `lastDrawnOf`.
 * @returns {(cell: number) => number} Of a cell the embedding places.
 */
export function slotsIn(order, positions, dimensionLevel, priority, root) {
  const unitOf = unitOfCell(order, positions, dimensionLevel, root);
  const rankOf = cellRankOf(priority);
  return cell => {
    const unit = unitOf(cell);
    for (let band = order.bandCount - 1; band >= 0; band--) {
      const slot = slotInBand(order, band, unit, rankOf, cell);
      if (slot !== -1) return slot;
    }
    throw Object.assign(new RangeError('No draw unit holds the cell asked for.'), { code: 'draw-order-cell' });
  };
}

/** The leaf of a 3D tree a placed cell is in, by its ordinal, found as the tree was split (`buildSpatialTree`). */
function leafOf(root, positions) {
  return cell => {
    let node = root;
    while (node.children !== null) {
      const { bounds } = node;
      node = node.children[
        (positions[cell * 3] >= (bounds.minX + bounds.maxX) * 0.5 ? 1 : 0)
        + (positions[cell * 3 + 1] >= (bounds.minY + bounds.maxY) * 0.5 ? 2 : 0)
        + (positions[cell * 3 + 2] >= (bounds.minZ + bounds.maxZ) * 0.5 ? 4 : 0)
      ];
    }
    return node.leafStart;
  };
}

/**
 * Number a 3D tree's draw units, its leaves, in traversal (child) order and
 * give every node the half-open range of unit ordinals under it,
 * `[leafStart, leafEnd)`. A subtree is therefore one contiguous run of
 * units, which lets frustum culling emit unit runs without visiting the
 * units of a subtree that is wholly inside. Each leaf is marked `drawUnit`.
 *
 * @param {object} root - The tree's root node; its nodes are annotated.
 * @returns {object[]} The leaves, by ordinal.
 */
function numberDrawLeaves(root) {
  const leaves = [];
  const visit = node => {
    node.leafStart = leaves.length;
    node.drawUnit = node.children === null;
    if (!node.drawUnit) {
      for (const child of node.children) if (child !== null) visit(child);
    } else if (node.indices instanceof Uint32Array) {
      leaves.push(node);
    } else {
      throw new ContractError('spatial-tree-leaf-ids', 'A draw order is made of a tree whose every leaf holds its ids as a Uint32Array.');
    }
    node.leafEnd = leaves.length;
  };
  visit(root);
  return leaves;
}

/**
 * Let go of a 3D tree's leaf ids, which its draw order holds: its draw units
 * are its leaves, so leaf `u`'s cells are, in every band, the order's slots
 * of unit `u`. They are 4 bytes a cell, as many as the order's own indices.
 * Call it once the order is made (`treeDrawOrder` deals the cells from the
 * leaves' ids); `forEachLeafRun` reads them from the order after. A 1D or 2D
 * unit is an area over many leaves, so those keep their ids.
 *
 * @param {object} root
 */
export function dropLeafIds(root) {
  const stack = [root];
  while (stack.length > 0) {
    const node = stack.pop();
    if (node === null) continue;
    if (node.children === null) {
      if (node.drawUnit !== true) throw Object.assign(new Error('A tree\'s leaf ids are dropped only after its draw order numbered its leaves.'), { code: 'draw-order-leaf-ids-unnumbered' });
      node.indices = null;
    } else {
      for (const child of node.children) stack.push(child);
    }
  }
}

/**
 * Visit the cells of one leaf as runs of an array: `visit(array, start,
 * end)` for `array[start..end)`, its own ids in one run, or (ids dropped,
 * `dropLeafIds`) one run of the draw order's indices per band, in band order.
 * A `visit` that returns true stops the walk; the function then returns true.
 *
 * @param {object} leaf
 * @param {{indices: Uint32Array, bandCount: number, leafCount: number, leafOffsets: Uint32Array}|null} drawOrder
 * @param {(array: Uint32Array, start: number, end: number) => boolean|void} visit
 * @returns {boolean} Whether `visit` stopped the walk.
 */
export function forEachLeafRun(leaf, drawOrder, visit) {
  if (leaf.indices !== null) return visit(leaf.indices, 0, leaf.indices.length) === true;
  if (leaf.pointCount === 0) return false;
  if (drawOrder === null || !Number.isSafeInteger(leaf.leafStart)) {
    throw Object.assign(new Error('A leaf without its ids reads them from the draw order that numbered it.'), { code: 'draw-order-leaf-unnumbered' });
  }
  const stride = drawOrder.leafCount + 1;
  const offsets = drawOrder.leafOffsets;
  for (let band = 0, at = leaf.leafStart; band < drawOrder.bandCount; band++, at += stride) {
    const start = offsets[at];
    const end = offsets[at + 1];
    if (end > start && visit(drawOrder.indices, start, end) === true) return true;
  }
  return false;
}

/** Cells of the coarsest level of detail (fewer cells open: one level, all of them). */
export const LOD_LADDER_FIRST_COUNT = 1000;

/**
 * Most ranks one band holds: the ladder's steps are split at every multiple
 * of it (`drawBands`). It bounds the work of one step when a store changes
 * order band by band while it is drawn, and the slots a removal of cells
 * rewrites (`HighPerfRenderer#resizeLiveCells`).
 */
export const DRAW_BAND_POINTS = 2 ** 21;

/**
 * The level-of-detail ladder of `pointCount` open cells: each level's cell
 * count, coarse to fine, the last being every cell. The counts are fixed
 * (`LOD_LADDER_FIRST_COUNT`, then 5/4 of the one before, rounded down) and
 * only capped by the open cells, so a level's count, and so its cells, does
 * not depend on how many cells are open (see the module comment).
 *
 * @param {number} pointCount
 * @returns {number[]}
 */
export function lodLadder(pointCount) {
  if (!Number.isSafeInteger(pointCount) || pointCount < 0) {
    throw Object.assign(new RangeError(`A level-of-detail ladder needs a cell count, not ${pointCount}.`), { code: 'lod-ladder-cells' });
  }
  const counts = [];
  for (let count = LOD_LADDER_FIRST_COUNT; count < pointCount; count = Math.floor((count * 5) / 4)) {
    counts.push(count);
  }
  counts.push(pointCount);
  return counts;
}

/**
 * The bands of a draw order over `pointCount` cells: each band's end rank
 * (exclusive), ascending, the last being `pointCount`, and for each level
 * of `lodLadder(pointCount)` the band it ends with. A band boundary is a
 * ladder count or a multiple of `bandPoints`, so it is a fixed rank,
 * whatever the cell count (see the module comment).
 *
 * @param {number} pointCount
 * @param {number} [bandPoints=DRAW_BAND_POINTS]
 * @returns {{bandEnds: Uint32Array, levelBands: Uint8Array, ladder: number[]}}
 */
export function drawBands(pointCount, bandPoints = DRAW_BAND_POINTS) {
  if (!Number.isSafeInteger(bandPoints) || bandPoints <= 0) {
    throw Object.assign(new RangeError(`A draw band holds a positive number of cells, not ${bandPoints}.`), { code: 'draw-band-size' });
  }
  const ladder = lodLadder(pointCount);
  const ends = [];
  const levelBands = new Uint8Array(ladder.length);
  let previous = 0;
  for (let level = 0; level < ladder.length; level++) {
    const end = ladder[level];
    for (let split = (Math.floor(previous / bandPoints) + 1) * bandPoints; split < end; split += bandPoints) {
      ends.push(split);
    }
    if (end > previous || ends.length === 0) ends.push(end);
    if (ends.length > LOD_FULL_DETAIL_ADMISSION_LEVEL) {
      throw Object.assign(new RangeError(`A draw order of ${formatCountOf(pointCount, 'cell')} needs more than ${LOD_FULL_DETAIL_ADMISSION_LEVEL} bands.`), { code: 'draw-order-too-many-bands' });
    }
    levelBands[level] = ends.length - 1;
    previous = end;
  }
  return { bandEnds: Uint32Array.from(ends), levelBands, ladder };
}

/**
 * The first rank of the band that holds rank `rank` (a band boundary at or
 * below it): ranks below it are whole bands of every draw order of more
 * than `rank` cells.
 *
 * @param {number} rank
 * @param {number} [bandPoints=DRAW_BAND_POINTS]
 * @returns {number}
 */
export function bandStartAtOrBelow(rank, bandPoints = DRAW_BAND_POINTS) {
  let start = Math.floor(rank / bandPoints) * bandPoints;
  for (let count = LOD_LADDER_FIRST_COUNT; count <= rank; count = Math.floor((count * 5) / 4)) {
    if (count > start) start = count;
  }
  return start;
}

/**
 * The draw order of a 3D tree: band, then leaf, then priority rank (see the
 * module comment). Numbers the tree's leaves on its nodes.
 *
 * @param {object} root - The tree's root node, its leaves with their ids.
 * @param {number} pointCount - The points the tree was built over, placed or not.
 * @param {Readonly<{seed: number|null, originals: Uint32Array|null}>} priority - The cells' (`data/cell-priority.js`)
 * @returns {DrawOrder}
 */
export function treeDrawOrder(root, pointCount, priority) {
  // Before the units: a sort's scratch is let go by the time they are held.
  const byPriority = cellsByPriority(pointCount, priority);
  const leaves = numberDrawLeaves(root);
  // A cell in no leaf keeps `leaves.length`: no unit.
  const unitOf = allocateTypedArray(Uint32Array, pointCount, 'Draw units').fill(leaves.length);
  let placed = 0;
  leaves.forEach((leaf, unit) => {
    for (const cell of leaf.indices) {
      if (cell >= pointCount) {
        throw Object.assign(new RangeError(`Draw order: leaf contains source ID ${cell} outside ${formatCountOf(pointCount, 'point')}.`), { code: 'draw-order-leaf-outside' });
      }
      unitOf[cell] = unit;
    }
    placed += leaf.indices.length;
  });
  if (placed > pointCount) {
    throw Object.assign(new Error(`Draw order: leaves own ${placed} source IDs but the dataset contains ${pointCount}.`), { code: 'draw-order-leaf-count' });
  }
  return dealToUnits(unitOf, leaves.length, priority, byPriority);
}

/**
 * The buffers a draw order can be transferred with.
 * @param {DrawOrder} order
 * @returns {ArrayBuffer[]}
 */
export function drawOrderTransferList(order) {
  const list = [order.indices.buffer, order.bandEnds.buffer, order.leafOffsets.buffer, order.levelBands.buffer];
  if (order.admissionLevels !== null) list.push(order.admissionLevels.buffer);
  return list;
}
