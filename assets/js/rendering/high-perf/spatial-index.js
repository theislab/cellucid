/**
 * Unified 1D/2D/3D spatial index for LOD and frustum culling.
 *
 * Depends on the renderer contracts, the tree builder (`spatial-tree.js`)
 * and the draw order (`draw-order.js`); the renderer depends on it, and
 * nothing in this module references HighPerfRenderer. A tree is usually built
 * off the main thread (`spatial-tree-job.js`) and handed in with its draw
 * order (`prebuiltTree`, `prebuiltOrder`); of a flat map, the order is the one
 * the map is drawn in already (`map-orders.js`), which the tree culls with.
 */
import {
  LOD_FULL_DETAIL_ADMISSION_LEVEL,
  requireDimensionLevel,
  requireFiniteNumber,
  requireNumericVector,
} from './renderer-contracts.js';
import { buildSpatialTree, countPlacedPoints, requirePrebuiltSpatialTree } from './spatial-tree.js';
import { drawsByAreas, dropLeafIds, mapDrawOrder, forEachLeafRun, numberDrawAreas, treeDrawOrder } from './draw-order.js';
import { adaptiveMinimumLevel, lodSizeMultiplier, selectLodLevel } from './lod-levels.js';
import { DEFAULT_CELL_PRIORITY, requireCellPriority } from '../../data/cell-priority.js';
import { formatCountOf, formatCount } from '../../utils/format-units.js';
import { ContractError, InternalError } from '../../utils/errors.js';


/** How many of the values looked at have each byte (`nthLargest`). */
const byteCounts = new Uint32Array(256);

/**
 * The `rank`-th largest (from 1) of `values[0, count)`, and how many are
 * larger. Its bytes are found from the highest down, each by counting the
 * values that share the ones before it: four passes and nothing sorted or
 * moved, since a camera inside the cells asks this in every frame of every
 * view.
 *
 * @param {Uint32Array} values
 * @param {number} count
 * @param {number} rank - 1 to `count`.
 * @returns {{value: number, above: number}}
 */
export function nthLargest(values, count, rank) {
  let value = 0;
  let mask = 0;
  let above = 0;
  for (let shift = 24; shift >= 0; shift -= 8) {
    byteCounts.fill(0);
    for (let i = 0; i < count; i++) {
      const candidate = values[i];
      if (((candidate ^ value) & mask) === 0) byteCounts[(candidate >>> shift) & 0xff]++;
    }
    let byte = 255;
    while (above + byteCounts[byte] < rank) above += byteCounts[byte--];
    value = (value | (byte << shift)) >>> 0;
    mask |= 0xff << shift;
  }
  return { value, above };
}

// ============================================================================
// SPATIAL INDEX FOR LOD AND FRUSTUM CULLING (1D/2D/3D)
// ============================================================================

/**
 * Unified spatial index that adapts to data dimensionality:
 * - 1D: Binary tree (2 children) - for 1D layouts/histograms
 * - 2D: Quadtree (4 children) - for 2D projections (UMAP, t-SNE)
 * - 3D: Octree (8 children) - for 3D embeddings (PCA, etc.)
 *
 * Enables frustum culling, and LOD levels that are uniform random samples of
 * the cells (their priority order, `draw-order.js`), in the appropriate
 * dimension space.
 */
export class SpatialIndex {
  /**
   * @param {Float32Array} positions - Position data, `dimensionLevel`
   *   components per point (x, xy or xyz; see data/position-layout.js)
   * @param {Uint8Array} colors - RGBA color data
   * @param {number} dimensionLevel - 1, 2, or 3: tree type and position stride
   * @param {number} maxPointsPerNode - Max points before subdivision
   * @param {number} maxDepth - Maximum tree depth
   * @param {object} [options]
   * @param {{bounds: object, root: object}|null} [options.prebuiltTree] - A tree
   *   `buildSpatialTree` already built over exactly these positions.
   * @param {import('./draw-order.js').DrawOrder|null} [options.prebuiltOrder] - The draw order of
   *   these positions: a flat map's, or the one made with the 3D tree handed in.
   * @param {Readonly<{seed: number|null, originals: Uint32Array|null}>} [options.priority] -
   *   The cells' priority (`data/cell-priority.js`), which the order is made
   *   by; by default every point ranked under the default seed.
   */
  constructor(positions, colors, dimensionLevel, maxPointsPerNode, maxDepth, options = {}) {
    const exactDimensionLevel = requireDimensionLevel(
      dimensionLevel,
      'SpatialIndex dimensionLevel'
    );
    if (
      !(positions instanceof Float32Array) ||
      positions.length === 0 ||
      positions.length % exactDimensionLevel !== 0
    ) {
      throw new ContractError('spatial-index-positions',
        'SpatialIndex positions must be a non-empty Float32Array with exactly dimensionLevel values per point.'
      );
    }
    const pointCount = positions.length / exactDimensionLevel;
    if (!Number.isInteger(maxPointsPerNode) || maxPointsPerNode <= 0) {
      throw new ContractError('spatial-index-node-size', 'SpatialIndex maxPointsPerNode must be a positive integer.');
    }
    if (!Number.isInteger(maxDepth) || maxDepth <= 0) {
      throw new ContractError('spatial-index-depth', 'SpatialIndex maxDepth must be a positive integer.');
    }
    if (options === null || typeof options !== 'object' || Array.isArray(options)) {
      throw new ContractError('spatial-index-options', 'SpatialIndex options must be an object.');
    }
    const { prebuiltTree = null, prebuiltOrder = null, priority = DEFAULT_CELL_PRIORITY } = options;
    if (
      colors !== null &&
      (
        !(colors instanceof Uint8Array) ||
        colors.length !== pointCount * 4
      )
    ) {
      throw new ContractError('spatial-index-colors',
        `SpatialIndex colors must be null or an RGBA Uint8Array with exactly ${formatCountOf(pointCount * 4, 'byte')}.`
      );
    }

    // The one order the GPU draws these points in (`draw-order.js`). Every
    // reduced LOD level is a prefix of it.
    this.drawOrder = null;
    // The levels' membership records, made when a consumer first asks
    // (`getLodMembership`): highlights, picking, connectivity, export.
    this._lodMembershipOwner = null;
    // The coarsest level adaptive selection may return, published by
    // `_publishLevels`.
    this._adaptiveMinimumLevel = 0;

    this.maxPointsPerNode = maxPointsPerNode;
    this.maxDepth = maxDepth;
    this.positions = positions;
    this.colors = colors;
    this.dimensionLevel = exactDimensionLevel;
    this.childCount = 1 << this.dimensionLevel; // 2, 4, or 8

    this.pointCount = pointCount;
    // The points in the tree's leaves: the ones the embedding places (an
    // unplaced cell's positions are NaN; it is in no leaf, so no query, pick
    // or culled draw reaches it).
    this.placedCount = countPlacedPoints(positions, exactDimensionLevel);

    const treeNames = { 1: 'BinaryTree', 2: 'Quadtree', 3: 'Octree' };
    const treeName = treeNames[this.dimensionLevel];

    // The tree: built here, or built off the main thread by
    // spatial-tree-worker.js over the same positions and handed in.
    if (prebuiltTree !== null) {
      requirePrebuiltSpatialTree(prebuiltTree, this.placedCount);
      this.bounds = prebuiltTree.bounds;
      this.root = prebuiltTree.root;
    } else {
      console.time(`${treeName} build`);
      const tree = buildSpatialTree(positions, exactDimensionLevel, maxPointsPerNode, maxDepth);
      console.timeEnd(`${treeName} build`);
      this.bounds = tree.bounds;
      this.root = tree.root;
    }

    const byAreas = drawsByAreas(exactDimensionLevel);
    if (prebuiltOrder === null) {
      this.drawOrder = byAreas
        ? mapDrawOrder(positions, exactDimensionLevel, requireCellPriority(priority, pointCount))
        : treeDrawOrder(this.root, pointCount, requireCellPriority(priority, pointCount));
    } else {
      if (!byAreas && prebuiltTree === null) {
        throw new ContractError('spatial-index-order-without-tree', 'SpatialIndex prebuiltOrder of a 3D tree requires the prebuilt tree it was computed with.');
      }
      if (
        prebuiltOrder.pointCount !== pointCount ||
        !(prebuiltOrder.indices instanceof Uint32Array) ||
        prebuiltOrder.indices.length !== pointCount ||
        !(prebuiltOrder.levelBands instanceof Uint8Array)
      ) {
        throw new ContractError('spatial-index-order', `SpatialIndex prebuiltOrder must be the draw order of these ${formatCountOf(pointCount, 'point')}.`);
      }
      this.drawOrder = prebuiltOrder;
    }
    // The nodes name their ranges of the order. Where it holds the leaves'
    // ids (3D) the tree lets its own go: the queries read them from the order
    // (`forEachLeafRun`).
    if (byAreas) numberDrawAreas(this.root, exactDimensionLevel);
    else dropLeafIds(this.root);
    this.lodLevels = this._publishLevels();
  }

  /**
   * The LOD levels of the draw order: each reduced level a view of its
   * prefix, the last every point.
   * @private
   */
  _publishLevels() {
    const totalPoints = this.pointCount;
    const drawOrder = this.drawOrder;
    const bandEnds = drawOrder.bandEnds;
    const levelBands = drawOrder.levelBands;
    const levels = [];
    for (let levelIdx = 0; levelIdx < levelBands.length; levelIdx++) {
      const pointCount = bandEnds[levelBands[levelIdx]];
      if (levelIdx === levelBands.length - 1) {
        levels.push({
          depth: levelIdx,
          pointCount: totalPoints,
          positions: this.positions,
          colors: this.colors, // RGBA uint8 with alpha packed
          sizes: null,
          isFullDetail: true
        });
        continue;
      }
      levels.push({
        depth: levelIdx,
        pointCount,
        // Exact original IDs for source-data lookup: a view of the draw order.
        indices: drawOrder.indices.subarray(0, pointCount),
        sizes: null,
        isFullDetail: false,
        sizeMultiplier: lodSizeMultiplier(totalPoints, pointCount)
      });
    }
    this._adaptiveMinimumLevel = adaptiveMinimumLevel(levels, totalPoints);

    const treeNames = { 1: 'BinaryTree', 2: 'Quadtree', 3: 'Octree' };
    const treeName = treeNames[this.dimensionLevel] || 'Octree';
    console.log(`[${treeName}] Generated ${levels.length} LOD levels in ${drawOrder.bandCount} bands (dim=${this.dimensionLevel}): `
      + `${formatCount(levels[0].pointCount)} to ${formatCount(totalPoints)} pts`
      + ` | adaptive floor: level ${this._adaptiveMinimumLevel} `
      + `(${formatCount(levels[this._adaptiveMinimumLevel].pointCount)} pts)`);

    return levels;
  }

  /**
   * The last band a level draws (its prefix ends there); the last band for
   * full detail.
   *
   * @param {number} lodLevel - A level, or -1 for full detail.
   * @returns {number}
   */
  lastBandOf(lodLevel) {
    const order = this.drawOrder;
    if (lodLevel < 0) return order.bandCount - 1;
    return order.levelBands[lodLevel];
  }

  /**
   * Write the element ranges that draw the given leaf runs at one LOD band
   * limit: every band up to and including `lastBand`, each run of leaves one
   * range per band. Ranges that touch are merged.
   *
   * With `maxRanges`, the ranges are coarsened to fit it by bridging the
   * gaps that hide the fewest points: a gap is between two runs inside one
   * band, and bridging it draws the points it hides in that band. So a band
   * that holds few points between two runs merges there, while the band
   * that holds most of the points keeps its gaps -- the drawn total stays
   * close to the exact cull for the call budget.
   *
   * @param {Uint32Array} runs - `[leafStart, leafEnd)` pairs, ascending and
   *   disjoint.
   * @param {number} runCount - Pairs to read from `runs`.
   * @param {number} lastBand - The last band drawn (a reduced level, or the
   *   last band for full detail).
   * @param {Int32Array} starts - Out: first element of each range.
   * @param {Int32Array} counts - Out: element count of each range.
   * @param {number} [maxRanges=Infinity] - Most ranges to write.
   * @param {{gaps?: Uint32Array}} [scratch] - Reused gap scratch.
   * @returns {{ rangeCount: number, elementCount: number }}
   */
  writeDrawRanges(runs, runCount, lastBand, starts, counts, maxRanges = Infinity, scratch = {}) {
    const order = this.drawOrder;
    if (!Number.isInteger(lastBand) || lastBand < 0 || lastBand >= order.bandCount) {
      throw Object.assign(new RangeError(`SpatialIndex draw band ${String(lastBand)} is outside [0, ${order.bandCount - 1}].`), { code: 'spatial-index-draw-band' });
    }
    const stride = order.leafCount + 1;
    const offsets = order.leafOffsets;
    // The smallest hidden-point count a kept gap may have: gaps hiding fewer
    // points are bridged. Ties at the threshold are kept left to right while
    // the budget lasts.
    let threshold = 0;
    let tiesKept = Infinity;
    if (Number.isFinite(maxRanges)) {
      let gaps = scratch.gaps;
      const capacity = runCount * (lastBand + 1);
      if (!(gaps instanceof Uint32Array) || gaps.length < capacity) {
        gaps = new Uint32Array(Math.max(capacity, 64));
        scratch.gaps = gaps;
      }
      let gapCount = 0;
      let bandsWithPoints = 0;
      for (let band = 0; band <= lastBand; band++) {
        const base = band * stride;
        let previousEnd = -1;
        for (let run = 0; run < runCount; run++) {
          const start = offsets[base + runs[run * 2]];
          const end = offsets[base + runs[run * 2 + 1]];
          if (end <= start) continue;
          if (previousEnd < 0) bandsWithPoints++;
          else if (start > previousEnd) gaps[gapCount++] = start - previousEnd;
          previousEnd = end;
        }
      }
      const keep = Math.max(0, maxRanges - bandsWithPoints);
      if (gapCount > keep) {
        // Keep the `keep` largest: everything above the threshold, plus as
        // many gaps equal to it as the budget still allows.
        if (keep === 0) {
          threshold = Infinity;
        } else {
          const { value, above } = nthLargest(gaps, gapCount, keep);
          threshold = value;
          tiesKept = keep - above;
        }
      }
    }
    let rangeCount = 0;
    let elementCount = 0;
    let openStart = -1;
    let openEnd = -1;
    const close = () => {
      if (openEnd <= openStart) return;
      if (rangeCount >= starts.length) {
        throw Object.assign(new RangeError('SpatialIndex draw range capacity is too small.'), { code: 'spatial-index-range-capacity' });
      }
      starts[rangeCount] = openStart;
      counts[rangeCount] = openEnd - openStart;
      elementCount += openEnd - openStart;
      rangeCount++;
    };
    for (let band = 0; band <= lastBand; band++) {
      const base = band * stride;
      let previousEnd = -1;
      for (let run = 0; run < runCount; run++) {
        const start = offsets[base + runs[run * 2]];
        const end = offsets[base + runs[run * 2 + 1]];
        if (end <= start) continue;
        if (start === openEnd) {
          openEnd = end;
        } else if (previousEnd >= 0) {
          // A gap inside this band: keep it, or bridge it.
          const hidden = start - previousEnd;
          const kept = hidden > threshold || (hidden === threshold && tiesKept > 0);
          if (kept) {
            if (hidden === threshold) tiesKept--;
            close();
            openStart = start;
          }
          openEnd = end;
        } else {
          close();
          openStart = start;
          openEnd = end;
        }
        previousEnd = end;
      }
    }
    close();
    return { rangeCount, elementCount };
  }

  /**
   * The membership records of every reduced level (`LodMembership`,
   * `renderer-contracts.js`), made once per published draw order.
   *
   * A ranked order (the open cells in priority order) admits the cells of
   * the ranks below a level's count, which are its open positions: each
   * record names its count and its prefix of the draw order, and nothing
   * per cell is built. Any other order admits by the cells' priority ranks:
   * one byte a cell, the first reduced level that admits it, shared by every
   * level and made with the order (`draw-order.js`), so the page never reads
   * every cell for it.
   *
   * @private
   * @returns {{descriptorsByLevel: ReadonlyArray<object|null>, generationToken: object}}
   */
  _ensureLodMembershipOwner() {
    if (this._lodMembershipOwner !== null) {
      return this._lodMembershipOwner;
    }
    if (
      !Array.isArray(this.lodLevels) ||
      this.lodLevels.length < 1
    ) {
      throw new InternalError('spatial-lod-inventory-unpublished',
        'SpatialIndex LOD membership requires a published LOD inventory.'
      );
    }

    const terminalLevel = this.lodLevels.length - 1;
    if (terminalLevel >= LOD_FULL_DETAIL_ADMISSION_LEVEL) {
      throw Object.assign(new RangeError(
        'SpatialIndex LOD membership exceeds the Uint8 admission-level contract.'
      ), { code: 'spatial-lod-level-byte' });
    }
    const fullDetail = this.lodLevels[terminalLevel];
    if (
      fullDetail?.isFullDetail !== true ||
      fullDetail.pointCount !== this.pointCount
    ) {
      throw new InternalError('spatial-lod-terminal-level',
        'SpatialIndex LOD membership requires one exact terminal full-detail level.'
      );
    }

    const hierarchy = this.drawOrder?.indices;
    if (
      !(hierarchy instanceof Uint32Array) ||
      hierarchy.length !== this.pointCount
    ) {
      throw new InternalError('spatial-lod-hierarchy',
        'SpatialIndex LOD membership requires one exact full point hierarchy.'
      );
    }

    const admissionLevels = this.drawOrder.ranked ? null : this.drawOrder.admissionLevels;
    if (!this.drawOrder.ranked && !(admissionLevels instanceof Uint8Array && admissionLevels.length === this.pointCount)) {
      throw new InternalError('spatial-lod-admission',
        'SpatialIndex LOD membership requires the admission level of every point of an order that is not ranked.'
      );
    }
    const generationToken = Object.freeze({});
    const descriptorsByLevel = new Array(this.lodLevels.length);
    let previousCount = 0;

    for (let lodLevel = 0; lodLevel < terminalLevel; lodLevel++) {
      const level = this.lodLevels[lodLevel];
      const indices = level?.indices;
      if (
        level?.isFullDetail !== false ||
        !(indices instanceof Uint32Array) ||
        !Number.isSafeInteger(level.pointCount) ||
        level.pointCount !== indices.length ||
        level.pointCount < previousCount ||
        level.pointCount > this.pointCount
      ) {
        throw new InternalError('spatial-lod-prefix',
          `SpatialIndex LOD ${lodLevel} is not one exact monotonic reduced prefix.`
        );
      }
      if (
        indices.buffer !== hierarchy.buffer ||
        indices.byteOffset !== hierarchy.byteOffset
      ) {
        throw new InternalError('spatial-lod-prefix-owner',
          `SpatialIndex LOD ${lodLevel} does not share the exact hierarchical prefix owner.`
        );
      }

      descriptorsByLevel[lodLevel] = Object.freeze({
        admissionLevels,
        count: level.pointCount,
        dimensionLevel: this.dimensionLevel,
        generationToken,
        indices,
        lodLevel,
        pointCount: this.pointCount,
      });
      previousCount = level.pointCount;
    }

    descriptorsByLevel[terminalLevel] = null;

    const candidate = Object.freeze({
      descriptorsByLevel: Object.freeze(descriptorsByLevel),
      generationToken,
    });
    this._lodMembershipOwner = candidate;
    return candidate;
  }

  /**
   * The membership record of one level (`LodMembership`): null for full
   * detail (every point).
   *
   * @param {number} lodLevel
   * @returns {import('./renderer-contracts.js').LodMembership|null}
   */
  getLodMembership(lodLevel) {
    if (lodLevel === -1) return null;
    if (
      !Number.isInteger(lodLevel) ||
      lodLevel < 0 ||
      lodLevel >= this.lodLevels.length
    ) {
      throw Object.assign(new RangeError(
        `SpatialIndex LOD membership level ${String(lodLevel)} is outside the published inventory.`
      ), { code: 'spatial-lod-level' });
    }
    if (this.lodLevels[lodLevel]?.isFullDetail === true) {
      return null;
    }
    const owner = this._ensureLodMembershipOwner();
    const descriptor = owner.descriptorsByLevel[lodLevel];
    if (descriptor === null || descriptor === undefined) {
      throw new InternalError('spatial-lod-membership-missing',
        `SpatialIndex LOD ${lodLevel} has no exact membership descriptor.`
      );
    }
    return descriptor;
  }

  /**
   * Get LOD level for a given camera distance.
   * @param {number} distance - Camera distance from target
   * @param {number} previousLevel - Previous LOD level for this view (for hysteresis). Pass -1 or undefined for first call.
   * @param {number} dimensionLevel - Current dimension level (1, 2, or 3).
   * @param {Object} [overrideBounds] - Optional bounds override for view-specific positions.
   *   When positions differ from octree (e.g., 2D projection), pass actual bounds to get
   *   correct LOD selection. Format: { minX, maxX, minY, maxY, minZ, maxZ }
   * @returns {number} LOD level (0 = coarsest, `lodLevels.length - 1` = full
   *   detail). The answer is never coarser than the adaptive point budget
   *   allows; a forced level bypasses this selector entirely.
   */
  getLODLevel(distance, previousLevel, dimensionLevel, overrideBounds = null) {
    if (this.lodLevels.length === 0) return -1;
    return selectLodLevel(
      this.lodLevels, this._adaptiveMinimumLevel, overrideBounds || this.bounds,
      distance, previousLevel, dimensionLevel
    );
  }

  _boundsIntersectsSphere(bounds, center, radius) {
    // Clamp point to AABB and measure distance to sphere center
    const cx = Math.max(bounds.minX, Math.min(center[0], bounds.maxX));
    const cy = Math.max(bounds.minY, Math.min(center[1], bounds.maxY));
    const cz = Math.max(bounds.minZ, Math.min(center[2], bounds.maxZ));
    const dx = cx - center[0];
    const dy = cy - center[1];
    const dz = cz - center[2];
    return (dx * dx + dy * dy + dz * dz) <= radius * radius;
  }

  /**
   * Visit every point in leaves whose bounds intersect a sphere. Node
   * rejection is conservative; the caller owns the exact point-level
   * predicate. Unlike queryRadius(), this traversal has no result cap.
   * Each original point ID is visited at most once.
   *
   * @param {ArrayLike<number>} center
   * @param {number} radius
   * @param {(cellIndex: number) => void} visitor
   */
  visitRadiusCandidates(center, radius, visitor) {
    requireNumericVector(center, 3, 'SpatialIndex radius center');
    if (!Number.isFinite(radius) || radius < 0) {
      throw Object.assign(new RangeError(
        'SpatialIndex radius must be a finite non-negative number.'
      ), { code: 'spatial-query-radius' });
    }
    if (typeof visitor !== 'function') {
      throw new ContractError('spatial-query-visitor', 'SpatialIndex radius visitor must be a function.');
    }
    if (!this.root) return;

    const stack = [this.root];
    while (stack.length > 0) {
      const node = stack.pop();
      if (
        !node ||
        !this._boundsIntersectsSphere(node.bounds, center, radius)
      ) {
        continue;
      }
      if (node.children === null) {
        forEachLeafRun(node, this.drawOrder, (ids, start, end) => {
          for (let index = start; index < end; index++) visitor(ids[index]);
        });
      } else {
        for (let index = 0; index < node.children.length; index++) {
          const child = node.children[index];
          if (child) stack.push(child);
        }
      }
    }
  }

  /**
   * Visit every point whose drawn dot can reach a point of the screen: those
   * of the leaves that can project, in front of the near and behind the far
   * clip plane, no further from it than their own dots reach. A dot is
   * largest nearest the camera, so each box is held to the reach of its
   * nearest corner (`reachAt`), never to that of the largest dot a view may
   * draw: a pointer over a dense layout then reads the cells under it and not
   * the millions around it. Boxes that touch or cross clip-W = 0, where the
   * screen-space division reverses, are kept: the caller tests the points.
   *
   * @param {ArrayLike<number>} mvpMatrix Column-major MVP matrix.
   * @param {{x: number, y: number}} centre The point of the screen, in NDC.
   * @param {(clipW: number) => {x: number, y: number}} reachAt How far a dot
   *   at that clip-space w reaches, in NDC; never less nearer the camera. The
   *   record it returns is read before the next call.
   * @param {(cellIndex: number) => void} visitor
   */
  visitDotCandidates(mvpMatrix, centre, reachAt, visitor) {
    requireNumericVector(mvpMatrix, 16, 'SpatialIndex dot-query MVP matrix');
    if (centre === null || typeof centre !== 'object') {
      throw new ContractError('spatial-query-centre', 'SpatialIndex dot-query centre must be an object.');
    }
    const centreX = requireFiniteNumber(centre.x, 'SpatialIndex dot-query centre x');
    const centreY = requireFiniteNumber(centre.y, 'SpatialIndex dot-query centre y');
    if (typeof reachAt !== 'function' || typeof visitor !== 'function') {
      throw new ContractError('spatial-query-visitor', 'SpatialIndex dot-query reach and visitor must be functions.');
    }
    if (!this.root) return;

    // Column-major clip rows: X=(0,4,8,12), Y=(1,5,9,13),
    // Z=(2,6,10,14), W=(3,7,11,15).
    const m = mvpMatrix;
    // A layout's missing dimensions are 0 for every cell. The tree pads their
    // extent for culling, which seen from an angle smears a box over the
    // screen, so they count as the 0 they are.
    const hasY = this.dimensionLevel > 1 ? 1 : 0;
    const hasZ = this.dimensionLevel > 2 ? 1 : 0;
    /** The largest value of `sign * row + factor * W` over a box. */
    const largest = (bounds, row, sign, factor) => {
      const a = sign * m[row] + factor * m[3];
      const b = (sign * m[row + 4] + factor * m[7]) * hasY;
      const c = (sign * m[row + 8] + factor * m[11]) * hasZ;
      return sign * m[row + 12] + factor * m[15]
        + a * (a >= 0 ? bounds.maxX : bounds.minX)
        + b * (b >= 0 ? bounds.maxY : bounds.minY)
        + c * (c >= 0 ? bounds.maxZ : bounds.minZ);
    };
    const canReach = bounds => {
      const nearest = m[15]
        + m[3] * (m[3] >= 0 ? bounds.minX : bounds.maxX)
        + m[7] * hasY * (m[7] >= 0 ? bounds.minY : bounds.maxY)
        + m[11] * hasZ * (m[11] >= 0 ? bounds.minZ : bounds.maxZ);
      if (nearest <= 1e-10) return true;
      if (largest(bounds, 2, 1, 1) < 0 || largest(bounds, 2, -1, 1) < 0) return false; // -clipW <= clipZ <= clipW
      const reach = reachAt(nearest);
      return largest(bounds, 0, 1, reach.x - centreX) >= 0 // clipX >= (centreX - reach) clipW
        && largest(bounds, 0, -1, reach.x + centreX) >= 0
        && largest(bounds, 1, 1, reach.y - centreY) >= 0
        && largest(bounds, 1, -1, reach.y + centreY) >= 0;
    };

    const stack = [this.root];
    while (stack.length > 0) {
      const node = stack.pop();
      if (!node || !canReach(node.bounds)) continue;
      if (node.children === null) {
        forEachLeafRun(node, this.drawOrder, (ids, start, end) => {
          for (let index = start; index < end; index++) visitor(ids[index]);
        });
      } else {
        for (let index = 0; index < node.children.length; index++) {
          const child = node.children[index];
          if (child) stack.push(child);
        }
      }
    }
  }

  queryRadius(center, radius, maxResults = 64) {
    if (!this.root || radius <= 0) return [];
    const results = [];
    const stack = [this.root];
    const r2 = radius * radius;
    const stride = this.dimensionLevel;

    while (stack.length && results.length < maxResults) {
      const node = stack.pop();
      if (!node) continue;
      if (!this._boundsIntersectsSphere(node.bounds, center, radius)) continue;

      if (node.children === null) {
        forEachLeafRun(node, this.drawOrder, (ids, start, end) => {
          for (let i = start; i < end && results.length < maxResults; i++) {
            const idx = ids[i];
            const base = idx * stride;
            const px = this.positions[base];
            const py = stride > 1 ? this.positions[base + 1] : 0;
            const pz = stride > 2 ? this.positions[base + 2] : 0;
            const dx = px - center[0];
            const dy = py - center[1];
            const dz = pz - center[2];
            const dist2 = dx * dx + dy * dy + dz * dz;
            if (dist2 <= r2) {
              results.push(idx);
            }
          }
          return results.length >= maxResults;
        });
      } else {
        for (const child of node.children) {
          if (child) stack.push(child);
        }
      }
    }

    return results;
  }

  getBoundingSphere() {
    const b = this.bounds;
    const centerX = (b.minX + b.maxX) * 0.5;
    const centerY = (b.minY + b.maxY) * 0.5;
    const centerZ = (b.minZ + b.maxZ) * 0.5;

    const dx = b.maxX - b.minX;
    const dy = b.maxY - b.minY;
    const dz = b.maxZ - b.minZ;
    const radius = Math.sqrt(dx * dx + dy * dy + dz * dz) * 0.5;

    return { center: [centerX, centerY, centerZ], radius };
  }

  /**
   * Validate that spatial index contains all original points.
   * Returns the total count of points in all leaf nodes.
   */
  validatePointCount() {
    let count = 0;
    const countLeaves = (node) => {
      if (!node) return;
      if (node.children === null) {
        // A leaf whose ids the draw order holds counts its own: the order
        // placed exactly its points in each band when it was built
        // (`dealToUnits`), and walking its runs would cost a pass per band.
        count += node.indices === null ? node.pointCount : node.indices.length;
      } else {
        for (const child of node.children) {
          countLeaves(child);
        }
      }
    };
    countLeaves(this.root);
    // Every placed point: an unplaced one is in no leaf.
    const valid = count === this.placedCount;
    if (!valid) {
      const treeNames = { 1: 'BinaryTree', 2: 'Quadtree', 3: 'Octree' };
      console.error(`[${treeNames[this.dimensionLevel]}] Point count mismatch: tree has ${count}, expected ${this.placedCount}`);
    }
    return { count, expected: this.placedCount, valid };
  }
}

