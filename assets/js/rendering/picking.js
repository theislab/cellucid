import { CELL_LAYER_RANKS, POINT_VISIBILITY_THRESHOLD, UNREAD_ALPHA_BYTE, cellLayerRank, cellLayerYield } from './alpha-visibility.js';
import { requireLodMembership } from './high-perf/renderer-contracts.js';
import { pointScaleFor, pointSpriteSize } from './point-sprite.js';
import { ContractError } from '../utils/errors.js';

/**
 * Screen-space cell picking: the cell is the dot drawn under the pointer.
 *
 * Every point is projected with the pane's own matrices and given the size the
 * vertex shader draws it at (`pointSpriteSize`, rendering/point-sprite.js: the
 * same point size, perspective attenuation and cap). A cell is under the
 * pointer when its drawn disc covers it; of those, the front-most wins, which
 * is the dot the depth test leaves on top. When no disc covers the pointer,
 * the nearest dot within PICK_TOLERANCE_CSS_PX of its edge is taken, so a
 * near miss on a small dot still lands. Hidden cells and cells the current
 * level of detail does not draw are never picked.
 *
 * A field's colors layer the cells (`alpha-visibility.js`, `pointLayers`):
 * a cell drawn in an upper layer wins over one beneath it, as drawn -- in 3-D
 * by the depth each is drawn at among the cells read, a lower layer's a
 * little behind its place (`cellLayerYield`), every cell not read lying under
 * them (drawn without depth writes). A flat layout is drawn without depth: a highlighted
 * cell, drawn over the others, wins, then the upper layer, and in one layer
 * the cell drawn last (`lastDrawn`). The cells read are
 * found at the size they are drawn (`readPointSize`, larger while some cells
 * are not read) and, when the renderer drew them at every level of detail,
 * whatever the level.
 *
 * A ray search with a fixed world-space radius is not used: it ignores drawn
 * size and prefers the cell nearest the camera, so zoomed in it would pick a
 * neighbor of the dot under the pointer and zoomed out miss dots entirely.
 */

/** How far outside a dot's drawn edge a click still selects it, in CSS px. */
export const PICK_TOLERANCE_CSS_PX = 3;

function requireFinite(value, label, { positive = false } = {}) {
  if (!Number.isFinite(value) || (positive && value <= 0)) {
    throw Object.assign(new RangeError(`${label} must be a ${positive ? 'positive ' : ''}finite number.`), { code: 'picking-finite-number' });
  }
  return value;
}

function requireScreenPickInput(input) {
  if (
    input === null ||
    typeof input !== 'object' ||
    Array.isArray(input) ||
    Object.getPrototypeOf(input) !== Object.prototype
  ) {
    throw new ContractError('picking-input', 'Picking input must be one plain object.');
  }
  const {
    dimension,
    lodMembership = null,
    positions,
    spatialIndex = null,
    transparency,
    mvpMatrix,
    cursor,
    pane,
    pointSize,
    sizeAttenuation,
    fov,
    pointSizeMax,
    pointLayers = null,
    highlighted = null,
    lastDrawn = null,
  } = input;
  if (dimension !== 1 && dimension !== 2 && dimension !== 3) {
    throw Object.assign(new RangeError('Picking dimension must be exactly 1, 2, or 3.'), { code: 'picking-dimension' });
  }
  if (!(positions instanceof Float32Array) || positions.length % dimension !== 0) {
    throw new ContractError('picking-positions', 'Picking positions must contain exactly dimension Float32 values per point.');
  }
  const pointCount = positions.length / dimension;
  if (!(transparency instanceof Uint8Array) || transparency.length !== pointCount) {
    throw new ContractError('picking-transparency', 'Picking transparency must be a Uint8Array matching the point count.');
  }
  if ((!Array.isArray(mvpMatrix) && !ArrayBuffer.isView(mvpMatrix)) || mvpMatrix.length !== 16) {
    throw new ContractError('picking-matrix', 'Picking mvpMatrix must hold exactly 16 values.');
  }
  for (let index = 0; index < 16; index++) requireFinite(mvpMatrix[index], `Picking mvpMatrix[${index}]`);
  if (cursor === null || typeof cursor !== 'object') {
    throw new ContractError('picking-cursor', 'Picking cursor must be an object.');
  }
  requireFinite(cursor.x, 'Picking cursor.x');
  requireFinite(cursor.y, 'Picking cursor.y');
  if (pane === null || typeof pane !== 'object') {
    throw new ContractError('picking-pane', 'Picking pane must be an object.');
  }
  requireFinite(pane.cssWidth, 'Picking pane.cssWidth', { positive: true });
  requireFinite(pane.cssHeight, 'Picking pane.cssHeight', { positive: true });
  requireFinite(pane.framebufferHeight, 'Picking pane.framebufferHeight', { positive: true });
  requireFinite(pointSize, 'Picking pointSize', { positive: true });
  requireFinite(sizeAttenuation, 'Picking sizeAttenuation');
  requireFinite(fov, 'Picking fov', { positive: true });
  requireFinite(pointSizeMax, 'Picking pointSizeMax', { positive: true });
  if (pointLayers !== null) {
    if (
      typeof pointLayers !== 'object'
      || !(pointLayers.colors instanceof Uint8Array)
      || pointLayers.colors.length !== pointCount * 4
      || !(Number.isInteger(pointLayers.top) && pointLayers.top > 0 && pointLayers.top <= 255)
      || typeof pointLayers.readEveryLevel !== 'boolean'
    ) {
      throw new ContractError('picking-point-layers', 'Picking pointLayers must be null or {colors: RGBA8 of every point, top: its uppermost layer byte, readEveryLevel, readPointSize}.');
    }
    requireFinite(pointLayers.readPointSize, 'Picking pointLayers.readPointSize', { positive: true });
  }
  if (highlighted !== null && (!(highlighted instanceof Uint8Array) || highlighted.length !== pointCount)) {
    throw new ContractError('picking-highlighted', 'Picking highlighted must be null or one byte a point.');
  }
  if (lastDrawn !== null && typeof lastDrawn !== 'function') {
    throw new ContractError('picking-last-drawn', 'Picking lastDrawn must be null or a function of cells.');
  }
  if (spatialIndex !== null) {
    if (
      typeof spatialIndex !== 'object' ||
      spatialIndex.pointCount !== pointCount ||
      spatialIndex.positions !== positions ||
      spatialIndex.dimensionLevel !== dimension ||
      typeof spatialIndex.visitDotCandidates !== 'function'
    ) {
      throw new ContractError('picking-spatial-index', 'Picking spatialIndex must be null or an exact matching spatial owner.');
    }
  }
  return {
    dimension,
    // Admission is a test on the cell, so it holds whichever tree visits
    // the candidates.
    lodMembership: requireLodMembership(lodMembership, {
      pointCount,
      dimensionLevel: dimension,
      owner: 'Picking lodMembership',
    }),
    pointCount,
    positions,
    spatialIndex,
    transparency,
    mvpMatrix,
    cursor,
    pane,
    pointSize,
    sizeAttenuation,
    fov,
    pointSizeMax,
    pointLayers,
    highlighted,
    lastDrawn,
  };
}

/** What sizes a pane's dots (`pointSpriteSize`), its perspective scale read once. */
export function dotSprite({ pointSize, sizeAttenuation, fov, framebufferHeight, devicePixelRatio, pointSizeMax }) {
  return {
    pointSize, pointScale: pointScaleFor(framebufferHeight, fov), sizeAttenuation, pointSizeMax,
    pixelRatio: devicePixelRatio,
  };
}

/**
 * The drawn radius of a point at clip-space w (its eye depth), in CSS pixels:
 * the vertex shader's sprite (`pointSpriteSize`) in device pixels, drawn at
 * the pane's device pixel ratio, halved for a radius and divided by that
 * ratio.
 *
 * @param {number} w
 * @param {ReturnType<typeof dotSprite>} sprite
 */
export function drawnPointRadiusCss(w, sprite) {
  return pointSpriteSize(w, sprite) / 2 / sprite.pixelRatio;
}

/**
 * Find the cell drawn under a screen point of one pane.
 *
 * @param {Object} input
 * @param {1|2|3} input.dimension
 * @param {Float32Array} input.positions - `dimension` values per point.
 * @param {Uint8Array} input.transparency - Per-cell visibility; below
 *   POINT_VISIBILITY_THRESHOLD the shader discards the cell.
 * @param {ArrayLike<number>} input.mvpMatrix - The pane's projection × view ×
 *   model matrix, column-major, as drawn.
 * @param {{x: number, y: number}} input.cursor - Pointer in pane CSS pixels.
 * @param {{cssWidth: number, cssHeight: number, framebufferHeight: number}} input.pane
 * @param {number} input.pointSize - u_pointSize.
 * @param {number} input.sizeAttenuation - u_sizeAttenuation.
 * @param {number} input.fov - u_fov, radians.
 * @param {number} input.pointSizeMax - u_pointSizeMax: the cap the pane drew with.
 * @param {import('./high-perf/spatial-index.js').SpatialIndex|null} [input.spatialIndex]
 * @param {import('./high-perf/renderer-contracts.js').LodMembership|null} [input.lodMembership] -
 *   The cells the pane's level of detail draws, or null at full detail.
 * @param {{colors: Uint8Array, top: number, readEveryLevel: boolean, readPointSize: number}|null} [input.pointLayers] -
 *   The layers the pane was drawn with (`HighPerfRenderer#getCurrentPointLayers`):
 *   the colors (alpha byte = layer) and their uppermost layer
 *   (`ColorLayers.top`), whether the cells read were drawn at
 *   every level, and their u_pointSize; null: every cell on top at `pointSize`.
 * @param {Uint8Array|null} [input.highlighted] - Per cell, above 0 while highlighted.
 * @param {((cells: number[]) => number)|null} [input.lastDrawn] - Of cells under the
 *   pointer in one layer, and in 3-D at one depth, the one drawn last
 *   (`HighPerfRenderer#getLastDrawn`); null: the nearest center.
 * @returns {{ cellIndex: number, examinedPointCount: number, screenDistance: number, depth: number }}
 */
export function findScreenSpacePick(input) {
  const {
    dimension,
    lodMembership,
    pointCount,
    positions,
    spatialIndex,
    transparency,
    mvpMatrix: m,
    cursor,
    pane,
    pointSize,
    sizeAttenuation,
    fov,
    pointSizeMax,
    pointLayers,
    highlighted,
    lastDrawn,
  } = requireScreenPickInput(input);
  // The level's cells (`LodMembership`): by admission level, or the first
  // `count` cells (every cell at full detail).
  const lodAdmissionLevels = lodMembership === null ? null : lodMembership.admissionLevels;
  const lodLevel = lodMembership === null ? -1 : lodMembership.lodLevel;
  const lodPrefix = lodMembership === null || lodAdmissionLevels !== null ? pointCount : lodMembership.count;
  const { cssWidth, cssHeight, framebufferHeight } = pane;
  const devicePixelRatio = framebufferHeight / cssHeight;
  const spriteOf = size => dotSprite({ pointSize: size, sizeAttenuation, fov, framebufferHeight, devicePixelRatio, pointSizeMax });
  const layerColors = pointLayers === null ? null : pointLayers.colors;
  const topLayer = pointLayers === null ? 255 : pointLayers.top;
  const readEveryLevel = pointLayers !== null && pointLayers.readEveryLevel;
  const readPointSize = pointLayers === null ? pointSize : pointLayers.readPointSize;
  const sprite = spriteOf(pointSize);
  const readSprite = spriteOf(readPointSize);
  // How far from the pointer the center of a dot at clip-space w can be and be
  // found: its drawn radius and the tolerance. No dot reaches further from
  // the camera than one nearer to it (with an attenuation below 0 it would:
  // the cap stands for every depth then). The hundredth of a pixel is for the
  // rounding between a box's bound, or a product, and the points' division.
  const largestSprite = spriteOf(Math.max(pointSize, readPointSize));
  const capReachCss = pointSizeMax / 2 / devicePixelRatio + PICK_TOLERANCE_CSS_PX + 0.01;
  const reachCssAt = w => (sizeAttenuation >= 0 ? drawnPointRadiusCss(w, largestSprite) + PICK_TOLERANCE_CSS_PX + 0.01 : capReachCss);
  // Without depth (1-D and 2-D, `NO_DEPTH_MAX_DIMENSION`) what is drawn last
  // is on top; with it, only the cells not read lie under every other.
  const flat = dimension < 3;
  // The cells under the pointer that only the order they are drawn in tells
  // apart, each with its distance and depth: of a flat layout those of the
  // uppermost layer found there, in 3-D those as near as the nearest.
  const onTop = [];
  const onTopDistances = [];
  const onTopDepths = [];
  const putOnTop = (cellIndex, distance, w, alone) => {
    if (alone) onTop.length = onTopDistances.length = onTopDepths.length = 0;
    onTop.push(cellIndex);
    onTopDistances.push(distance);
    onTopDepths.push(w);
  };

  let bestCovering = -1;
  let bestCoveringRank = Infinity;
  let bestCoveringTieRank = Infinity;
  let bestCoveringDepth = Infinity;
  let bestCoveringPlace = Infinity;
  let bestCoveringDistance = Infinity;
  let bestNear = -1;
  let bestNearGap = Infinity;
  let bestNearDistance = Infinity;
  let bestNearDepth = Infinity;
  let examinedPointCount = 0;

  const halfWidth = cssWidth / 2;
  const halfHeight = cssHeight / 2;
  const evaluatePoint = cellIndex => {
    examinedPointCount++;
    const offset = cellIndex * dimension;
    const x = positions[offset];
    const y = dimension > 1 ? positions[offset + 1] : 0;
    const z = dimension > 2 ? positions[offset + 2] : 0;
    const w = m[3] * x + m[7] * y + m[11] * z + m[15];
    if (!(w > 0)) return;
    // Most cells a scan reads lie nowhere near the pointer: products alone
    // leave them out, first by the widest dot a pane may draw and then by the
    // widest at the cell's depth, before anything else is read of them.
    const clipX = m[0] * x + m[4] * y + m[8] * z + m[12];
    const clipY = m[1] * x + m[5] * y + m[9] * z + m[13];
    const awayX = Math.abs((clipX + w) * halfWidth - cursor.x * w);
    const awayY = Math.abs((w - clipY) * halfHeight - cursor.y * w);
    if (awayX > capReachCss * w || awayY > capReachCss * w) return;
    const reach = reachCssAt(w) * w;
    if (awayX > reach || awayY > reach) return;
    // The layer its color names: the lower, the further on top.
    const layerByte = layerColors === null ? 255 : layerColors[cellIndex * 4 + 3];
    const layer = CELL_LAYER_RANKS - cellLayerRank(layerByte);
    const read = layerByte !== UNREAD_ALPHA_BYTE;
    if (!(read && readEveryLevel)
      && (lodAdmissionLevels !== null ? lodAdmissionLevels[cellIndex] > lodLevel : cellIndex >= lodPrefix)) return;
    if (!(transparency[cellIndex] >= POINT_VISIBILITY_THRESHOLD)) return;
    const ndcZ = (m[2] * x + m[6] * y + m[10] * z + m[14]) / w;
    if (ndcZ < -1 || ndcZ > 1) return;
    const dx = ((clipX / w) * 0.5 + 0.5) * cssWidth - cursor.x;
    const dy = (0.5 - (clipY / w) * 0.5) * cssHeight - cursor.y;
    const distance = Math.hypot(dx, dy);
    const radius = drawnPointRadiusCss(w, read ? readSprite : sprite);
    if (distance <= radius) {
      // The upper layer first, as drawn; then front-most: what the depth
      // test leaves on top.
      const rank = !flat ? (read ? 0 : 1) : highlighted !== null && highlighted[cellIndex] > 0 ? -1 : layer;
      if (flat && lastDrawn !== null) {
        if (rank > bestCoveringRank) return;
        putOnTop(cellIndex, distance, w, rank < bestCoveringRank);
        bestCoveringRank = rank;
        return;
      }
      const tieRank = flat ? 0 : layer;
      // With depth, a lower layer is drawn behind its place by its yield in
      // drawn diameters: two radii in eye units each.
      const yielded = flat || layerColors === null ? 0 : cellLayerYield(layerByte, topLayer);
      const depth = yielded === 0 ? w : w + (yielded * 2 * radius * devicePixelRatio * w) / (100 * sprite.pointScale);
      const level = rank === bestCoveringRank && Math.abs(depth - bestCoveringDepth) <= 1e-6 * bestCoveringDepth;
      const tied = level && tieRank === bestCoveringTieRank;
      if (
        rank < bestCoveringRank
        || (rank === bestCoveringRank && !level && depth < bestCoveringDepth)
        || (level && tieRank < bestCoveringTieRank)
        || (tied && lastDrawn === null && (distance < bestCoveringDistance
          || (distance === bestCoveringDistance && cellIndex < bestCovering)))
      ) {
        bestCovering = cellIndex;
        bestCoveringRank = rank;
        bestCoveringTieRank = tieRank;
        bestCoveringDepth = depth;
        bestCoveringPlace = w;
        bestCoveringDistance = distance;
        if (lastDrawn !== null) putOnTop(cellIndex, distance, w, true);
      } else if (tied && lastDrawn !== null) {
        putOnTop(cellIndex, distance, w, false);
      }
      return;
    }
    const gap = distance - radius;
    if (gap > PICK_TOLERANCE_CSS_PX) return;
    if (gap < bestNearGap || (gap === bestNearGap && cellIndex < bestNear)) {
      bestNear = cellIndex;
      bestNearGap = gap;
      bestNearDistance = distance;
      bestNearDepth = w;
    }
  };

  if (spatialIndex === null) {
    const lodIndices = lodMembership === null || lodAdmissionLevels === null ? null : lodMembership.indices;
    if (lodIndices === null || readEveryLevel) {
      // Every cell, or a level's first `count` cells; every cell when the
      // cells read are drawn whatever the level (the level's test above
      // still leaves out the others it does not draw).
      const end = readEveryLevel ? pointCount : lodPrefix;
      for (let cellIndex = 0; cellIndex < end; cellIndex++) evaluatePoint(cellIndex);
    } else {
      for (let compactIndex = 0; compactIndex < lodIndices.length; compactIndex++) {
        const cellIndex = lodIndices[compactIndex];
        if (cellIndex >= pointCount || lodAdmissionLevels[cellIndex] > lodLevel) {
          throw Object.assign(new RangeError(
            `Picking LOD compact index ${compactIndex} does not name an admitted source point.`
          ), { code: 'picking-compact-index' });
        }
        evaluatePoint(cellIndex);
      }
    }
  } else {
    const reach = { x: 0, y: 0 };
    const reachAt = w => {
      const reachCss = reachCssAt(w);
      reach.x = (reachCss / cssWidth) * 2;
      reach.y = (reachCss / cssHeight) * 2;
      return reach;
    };
    spatialIndex.visitDotCandidates(
      m,
      { x: (cursor.x / cssWidth) * 2 - 1, y: 1 - (cursor.y / cssHeight) * 2 },
      reachAt,
      evaluatePoint
    );
  }

  if (onTop.length > 0) {
    bestCovering = onTop.length === 1 ? onTop[0] : lastDrawn(onTop);
    const at = onTop.indexOf(bestCovering);
    bestCoveringDistance = onTopDistances[at];
    bestCoveringPlace = onTopDepths[at];
  }
  if (bestCovering !== -1) {
    return { cellIndex: bestCovering, examinedPointCount, screenDistance: bestCoveringDistance, depth: bestCoveringPlace };
  }
  return {
    cellIndex: bestNear,
    examinedPointCount,
    screenDistance: bestNear === -1 ? Infinity : bestNearDistance,
    depth: bestNear === -1 ? Infinity : bestNearDepth,
  };
}
