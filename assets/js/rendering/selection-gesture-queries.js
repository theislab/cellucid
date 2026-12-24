/**
 * @fileoverview The cell queries behind the gestures drawn on the plot:
 * which cells a lasso encloses, which lie within a proximity radius, which a
 * k-NN expansion reaches, and which a stroke's band holds on each side or
 * lie near a point. Each is built once per gesture and then answers every
 * pointer move from what changed since the last one, so a move costs the
 * cells near the change, not a pass over the dataset.
 *
 * - Projection (`ProjectedCells`): the camera is captured when a gesture
 *   starts, so every cell is projected once and bucketed by screen tile;
 *   the lasso, a stroke's band and the cells near a point read the same
 *   projection.
 * - Lasso: appending vertex v_n to a
 *   path v_0..v_{n-1} replaces the closing edge (v_{n-1}, v_0) with (v_{n-1},
 *   v_n) and (v_n, v_0); a cell's even-odd parity therefore flips exactly
 *   when the crossing tests of those three edges XOR to one, which can only
 *   happen inside the triangle (v_0, v_{n-1}, v_n). Each move tests the cells
 *   of the tiles that triangle covers, with the very crossing expression the
 *   full even-odd test evaluates, so the result is the full test's result
 *   bit for bit, at any number of vertices.
 * - Box: one corner is fixed for the gesture and the other follows the
 *   pointer; a cell changes sides only in the strips between the old box and
 *   the new one, so each move tests the cells of those strips' tiles. A box
 *   encloses exactly the cells a lasso drawn along its sides does.
 * - Proximity: the center is fixed for the gesture, so every cell's squared
 *   distance is bucketed once by a monotone function of it; a radius change
 *   re-tests only the buckets between the old and the new radius.
 * - k-NN: a breadth-first expansion over the reader worker's adjacency, with
 *   typed frontiers, kept between moves so a deeper degree continues where
 *   the last one stopped.
 * - A stroke's band (`StrokeBandHitTest`): each segment reads the tiles
 *   within the band of it, and a cell keeps its nearest segment; the sides
 *   are read once every segment is met.
 *
 * Every pass over the cells runs in slices against a deadline
 * (`prepare(deadline)` / `expandTo(degree, deadline)`), so the caller can
 * keep each main-thread task short and finish the remainder later; a query
 * is answered only once its pass is complete.
 *
 * A cell is selectable only while it is drawn: its transparency byte is at
 * or above POINT_VISIBILITY_THRESHOLD when the query is built. Transparency
 * is updated in place, so a caller rebuilds the query when the view's
 * transparency generation changes.
 *
 * @module rendering/selection-gesture-queries
 */

import { CellSet } from '../data/cell-set.js';
import { POINT_VISIBILITY_THRESHOLD } from './alpha-visibility.js';
import { cancel, throwIfAborted } from '../utils/abort.js';
import { yieldToMacrotask } from '../utils/yield-macrotask.js';
import { ContractError } from '../utils/errors.js';

/**
 * The longest stretch, in milliseconds, one slice of a selection pass keeps
 * the main thread: half a 60 Hz frame, so input and drawing keep their turn.
 */
export const SELECTION_SLICE_MS = 8;

/** Cells processed between two deadline checks. */
const CELLS_PER_DEADLINE_CHECK = 16_384;

/** Screen tile edge of a pane's projected cell buckets, in CSS pixels. */
const SCREEN_TILE_PX = 4;

/**
 * Margin, in CSS pixels, around the rows and columns a query reads, so a
 * cell rounded across a tile edge is still read.
 */
const TILE_MARGIN_PX = 1;

/**
 * The shortest step, in CSS pixels, between two vertices of a path drawn on
 * the plot (a lasso, a stroke): a move nearer the last vertex adds none, so a
 * slow drag does not pile up vertices that each cost a pass over the cells
 * near them.
 */
export const PATH_VERTEX_STEP_PX = 3;

const NOT_A_CANDIDATE = 0xffff_ffff;

function now() {
  return performance.now();
}

function requirePositions(positions, dimensionLevel, label) {
  if (
    !(positions instanceof Float32Array) ||
    !Number.isSafeInteger(dimensionLevel) ||
    dimensionLevel < 1 ||
    dimensionLevel > 3 ||
    positions.length % dimensionLevel !== 0
  ) {
    throw new ContractError('gesture-positions',
      `${label} needs Float32Array positions of 1, 2 or 3 components a cell.`
    );
  }
  return positions.length / dimensionLevel;
}

function requireTransparency(transparency, pointCount, label) {
  if (!(transparency instanceof Uint8Array) || transparency.length !== pointCount) {
    throw new ContractError('gesture-transparency', `${label} needs one Uint8Array transparency byte a cell.`);
  }
  return transparency;
}

function requireDeadline(deadline) {
  if (typeof deadline !== 'number' || Number.isNaN(deadline)) {
    throw new ContractError('gesture-deadline', 'A selection pass deadline must be a number (Infinity to finish).');
  }
  return deadline;
}

/**
 * Cells grouped by bucket: `order[start[b] .. start[b + 1]]` are the cells
 * of bucket `b`. Built from a per-cell bucket key in two sliced passes
 * (count, then place).
 */
class CellBuckets {
  constructor(pointCount, bucketCount) {
    this.keys = new Uint32Array(pointCount);
    this.start = new Uint32Array(bucketCount + 1);
    this.order = null;
    this.candidateCount = 0;
    this.fill = null;
    this._placeCursor = 0;
  }

  /** Close the counting pass: turn counts into bucket starts. */
  finishCounting() {
    // start[b + 1] holds bucket b's count; the running sum makes start[b] ..
    // start[b + 1] its range.
    const start = this.start;
    for (let index = 1; index < start.length; index++) start[index] += start[index - 1];
    const total = start[start.length - 1];
    this.candidateCount = total;
    this.order = new Uint32Array(total);
    this.fill = start.slice(0, start.length - 1);
  }

  /** Place cells into `order`; returns true once every cell is placed. */
  place(deadline) {
    const keys = this.keys;
    const order = this.order;
    const fill = this.fill;
    let cell = this._placeCursor;
    while (cell < keys.length) {
      const end = Math.min(keys.length, cell + CELLS_PER_DEADLINE_CHECK);
      for (; cell < end; cell++) {
        const key = keys[cell];
        if (key !== NOT_A_CANDIDATE) order[fill[key]++] = cell;
      }
      if (cell < keys.length && now() >= deadline) {
        this._placeCursor = cell;
        return false;
      }
    }
    this._placeCursor = cell;
    this.keys = null;
    this.fill = null;
    return true;
  }
}

/**
 * Where a pane draws its cells under the camera captured when a gesture
 * started, bucketed by screen tile: the one projection every gesture over
 * drawn positions reads (the lasso, a stroke's band, the cells near a
 * point), so each reads the cells exactly where the others do.
 *
 * A cell is on the pane when it is drawn, projects in front of the camera
 * (|clip w| >= 1e-10, NDC z in [-1, 1]) and lands inside the pane's
 * presented rectangle; every other cell is in no tile. Positions are
 * pane-local CSS pixels; a gesture's vertices arrive canvas-local, and
 * `toPaneX`/`toPaneY` remove the pane's offset.
 *
 * The passes over the cells run in slices against a deadline
 * (`prepare(deadline)`); the tiles are read only once they are complete.
 * Tile `(row, column)` holds `order[start[row * tileColumns + column] ..
 * start[row * tileColumns + column + 1])`, and a row's tiles are
 * contiguous, so the cells of a run of columns are one range. The cell at
 * `order[k]` is drawn at `(xs[k], ys[k])`, computed once in float64 when it
 * is placed, so a query reads each cell's position without projecting it
 * again however many of its parts the cell is near.
 */
export class ProjectedCells {
  /**
   * @param {object} options
   * @param {Float32Array} options.positions - Cell positions, `dimensionLevel` a cell.
   * @param {number} options.dimensionLevel
   * @param {Uint8Array} options.transparency - Drawn cells are >= POINT_VISIBILITY_THRESHOLD.
   * @param {Float32Array} options.mvpMatrix - Column-major projection * view * model.
   * @param {object} options.viewport - The pane: `vpOffsetX`, `vpOffsetY`,
   *   `vpWidth`, `vpHeight` (its full projection rectangle on the canvas) and
   *   `visibleOffsetX`, `visibleOffsetY`, `visibleWidth`, `visibleHeight`
   *   (the part of it the layout presents).
   */
  constructor({ positions, dimensionLevel, transparency, mvpMatrix, viewport }) {
    const pointCount = requirePositions(positions, dimensionLevel, 'Projected cells');
    requireTransparency(transparency, pointCount, 'Projected cells');
    if (!(mvpMatrix instanceof Float32Array) || mvpMatrix.length !== 16) {
      throw new ContractError('gesture-matrix', 'Projected cells need a 16-entry Float32Array MVP matrix.');
    }
    const numbers = [
      'vpOffsetX', 'vpOffsetY', 'vpWidth', 'vpHeight',
      'visibleOffsetX', 'visibleOffsetY', 'visibleWidth', 'visibleHeight',
    ];
    for (const key of numbers) {
      if (!Number.isFinite(viewport?.[key])) {
        throw new ContractError('gesture-viewport', `Projected cells' viewport ${key} must be finite.`);
      }
    }
    this.positions = positions;
    this.dimensionLevel = dimensionLevel;
    this.transparency = transparency;
    this.mvp = mvpMatrix;
    this.pointCount = pointCount;
    this.vpOffsetX = viewport.vpOffsetX;
    this.vpOffsetY = viewport.vpOffsetY;
    this.vpWidth = viewport.vpWidth;
    this.vpHeight = viewport.vpHeight;
    // The pane's presented rectangle in pane-local pixels.
    this.visibleMinX = viewport.visibleOffsetX - viewport.vpOffsetX;
    this.visibleMinY = viewport.visibleOffsetY - viewport.vpOffsetY;
    this.visibleMaxX = this.visibleMinX + viewport.visibleWidth;
    this.visibleMaxY = this.visibleMinY + viewport.visibleHeight;
    this.tileColumns = Math.max(1, Math.ceil(viewport.visibleWidth / SCREEN_TILE_PX));
    this.tileRows = Math.max(1, Math.ceil(viewport.visibleHeight / SCREEN_TILE_PX));
    this._buckets = new CellBuckets(pointCount, this.tileColumns * this.tileRows);
    this._cursor = 0;
    this._phase = 'project';
    /** @type {Float64Array|null} Pane-local x of `order[k]`; once `ready`. */
    this.xs = null;
    /** @type {Float64Array|null} Pane-local y of `order[k]`; once `ready`. */
    this.ys = null;
  }

  /** True once the projection pass is complete. */
  get ready() {
    return this._phase === 'ready';
  }

  /** Tile starts (one a tile, plus one); only once `ready`. */
  get start() {
    return this._buckets.start;
  }

  /** Cells by tile; only once `ready`. */
  get order() {
    return this._buckets.order;
  }

  /** @param {number} canvasX */
  toPaneX(canvasX) {
    return canvasX - this.vpOffsetX;
  }

  /** @param {number} canvasY */
  toPaneY(canvasY) {
    return canvasY - this.vpOffsetY;
  }

  /** The tile column of pane-local `x`, clamped to the tiles. */
  columnOf(x) {
    return Math.min(this.tileColumns - 1, Math.max(0, Math.floor((x - this.visibleMinX) / SCREEN_TILE_PX)));
  }

  /** The tile row of pane-local `y`, clamped to the tiles. */
  rowOf(y) {
    return Math.min(this.tileRows - 1, Math.max(0, Math.floor((y - this.visibleMinY) / SCREEN_TILE_PX)));
  }

  /**
   * Advance the projection pass until `deadline` (a `performance.now()`
   * time; Infinity finishes it).
   *
   * @param {number} deadline
   * @returns {boolean} true when every cell is projected and bucketed
   */
  prepare(deadline) {
    requireDeadline(deadline);
    if (this._phase === 'project') {
      if (!this._sweep(deadline, false)) return false;
      this._buckets.finishCounting();
      const candidates = this._buckets.candidateCount;
      this.xs = new Float64Array(candidates);
      this.ys = new Float64Array(candidates);
      this._cursor = 0;
      this._phase = 'place';
      if (now() >= deadline) return false;
    }
    if (this._phase === 'place') {
      if (!this._sweep(deadline, true)) return false;
      this._buckets.keys = null;
      this._buckets.fill = null;
      this._phase = 'ready';
    }
    return true;
  }

  /**
   * One pass over the cells from the cursor until `deadline`: each drawn
   * cell projected, and the tile it lands in counted (`placing` false) or
   * the cell put in its tile with its position (`placing` true; the
   * position is computed again, by the same arithmetic, so no per-cell
   * array holds it between the passes). Returns true once every cell is
   * passed.
   */
  _sweep(deadline, placing) {
    const buckets = this._buckets;
    const keys = buckets.keys;
    const counts = buckets.start;
    const fill = buckets.fill;
    const order = buckets.order;
    const xs = this.xs;
    const ys = this.ys;
    const transparency = this.transparency;
    const positions = this.positions;
    const dimension = this.dimensionLevel;
    const pointCount = this.pointCount;
    const m = this.mvp;
    const m0 = m[0], m1 = m[1], m2 = m[2], m3 = m[3];
    const m4 = m[4], m5 = m[5], m6 = m[6], m7 = m[7];
    const m8 = m[8], m9 = m[9], m10 = m[10], m11 = m[11];
    const m12 = m[12], m13 = m[13], m14 = m[14], m15 = m[15];
    const vpWidth = this.vpWidth;
    const vpHeight = this.vpHeight;
    const minX = this.visibleMinX;
    const minY = this.visibleMinY;
    const maxX = this.visibleMaxX;
    const maxY = this.visibleMaxY;
    const columns = this.tileColumns;
    const lastColumn = columns - 1;
    const lastRow = this.tileRows - 1;
    let cell = this._cursor;
    while (cell < pointCount) {
      const end = Math.min(pointCount, cell + CELLS_PER_DEADLINE_CHECK);
      for (; cell < end; cell++) {
        if (placing) {
          if (keys[cell] === NOT_A_CANDIDATE) continue;
        } else {
          keys[cell] = NOT_A_CANDIDATE;
          if (!(transparency[cell] >= POINT_VISIBILITY_THRESHOLD)) continue;
        }
        const base = cell * dimension;
        const px = positions[base];
        const py = dimension > 1 ? positions[base + 1] : 0;
        const pz = dimension > 2 ? positions[base + 2] : 0;
        const clipW = m3 * px + m7 * py + m11 * pz + m15;
        if (Math.abs(clipW) < 1e-10) continue;
        const ndcZ = (m2 * px + m6 * py + m10 * pz + m14) / clipW;
        if (ndcZ < -1 || ndcZ > 1) continue;
        const screenX = ((m0 * px + m4 * py + m8 * pz + m12) / clipW + 1) * 0.5 * vpWidth;
        const screenY = (1 - (m1 * px + m5 * py + m9 * pz + m13) / clipW) * 0.5 * vpHeight;
        if (placing) {
          const slot = fill[keys[cell]]++;
          order[slot] = cell;
          xs[slot] = screenX;
          ys[slot] = screenY;
          continue;
        }
        // A point the pane does not present (under the sidebar, or projected
        // past the pane edge into a neighbor's cell) is in no tile. Written
        // as a negation so a cell without a position (NaN) is in none too.
        if (!(screenX >= minX && screenX <= maxX && screenY >= minY && screenY <= maxY)) {
          continue;
        }
        const column = Math.min(lastColumn, Math.floor((screenX - minX) / SCREEN_TILE_PX));
        const row = Math.min(lastRow, Math.floor((screenY - minY) / SCREEN_TILE_PX));
        const key = row * columns + column;
        keys[cell] = key;
        counts[key + 1]++;
      }
      if (cell < pointCount && now() >= deadline) {
        this._cursor = cell;
        return false;
      }
    }
    this._cursor = cell;
    return true;
  }
}

/**
 * A pane captured at a gesture's press (`HighlightTools.capturePaneAt`): its
 * rectangle, projection and camera copied, so the gesture reads the frame it
 * began on, and the cells it drew then.
 *
 * @typedef {object} PaneCapture
 * @property {string} viewId
 * @property {object} viewport - As `ProjectedCells` reads it, with the pane's projection and camera
 * @property {Float32Array} viewMatrix
 * @property {Float32Array} modelMatrix
 * @property {Float32Array} mvpMatrix - projection * view * model
 * @property {{viewId: string, publishedPositions: Float32Array, transparency: Uint8Array, dimensionLevel: number}} spatialOwner
 * @property {number} transparencyGeneration - The pane's filtering when captured
 */

/**
 * What a captured pane's projection is built from (`ProjectedCells`,
 * `LassoHitTest`).
 *
 * @param {PaneCapture} capture
 * @returns {ConstructorParameters<typeof ProjectedCells>[0]}
 */
export function paneCaptureCells(capture) {
  const owner = capture.spatialOwner;
  return {
    positions: owner.publishedPositions,
    dimensionLevel: owner.dimensionLevel,
    transparency: owner.transparency,
    mvpMatrix: capture.mvpMatrix,
    viewport: capture.viewport,
  };
}

function requireProjected(projected, label) {
  if (!(projected instanceof ProjectedCells)) {
    throw new ContractError('gesture-projected-cells', `${label} reads a pane's ProjectedCells.`);
  }
  return projected;
}

function requireReady(projected, label) {
  if (!projected.ready) {
    throw Object.assign(new Error(`${label} needs the pane's cells projected; call prepare() first.`), { code: 'gesture-not-prepared' });
  }
}

/**
 * The cells a lasso encloses on one pane, under the camera captured when the
 * gesture started.
 *
 * Membership is the even-odd rule over the path's vertices in drawing order
 * (the last vertex joins the first), evaluated on each cell of the pane's
 * projection (`ProjectedCells`). A path of fewer than three vertices encloses
 * nothing.
 */
export class LassoHitTest {
  /**
   * Built over a projection already made for the gesture (`projected`), or
   * over the pane's cells and captured camera, as `ProjectedCells` takes
   * them.
   *
   * @param {{projected: ProjectedCells} | ConstructorParameters<typeof ProjectedCells>[0]} options
   */
  constructor(options) {
    this.projected = 'projected' in options
      ? requireProjected(options.projected, 'Lasso hit test')
      : new ProjectedCells(options);
    this.pointCount = this.projected.pointCount;
    // Pane-local vertices, in drawing order.
    this._xs = [];
    this._ys = [];
    this._applied = 0;
    this._parity = new CellSet(this.pointCount);
  }

  /** True once the projection pass is complete. */
  get ready() {
    return this.projected.ready;
  }

  /** Vertices appended so far. */
  get vertexCount() {
    return this._xs.length;
  }

  /**
   * Advance the projection pass until `deadline` (a `performance.now()`
   * time; Infinity finishes it). Vertices appended meanwhile are applied as
   * soon as it completes.
   *
   * @param {number} deadline
   * @returns {boolean} true when the hit test is ready
   */
  prepare(deadline) {
    if (!this.projected.prepare(deadline)) return false;
    this._applyPending();
    return true;
  }

  /**
   * Append one vertex in canvas-local CSS pixels (the pane's offset is
   * removed here, as the pointer reports canvas coordinates).
   *
   * @param {number} canvasX
   * @param {number} canvasY
   */
  appendVertex(canvasX, canvasY) {
    if (!Number.isFinite(canvasX) || !Number.isFinite(canvasY)) {
      throw new ContractError('lasso-vertices', 'Lasso vertices must be finite.');
    }
    this._xs.push(this.projected.toPaneX(canvasX));
    this._ys.push(this.projected.toPaneY(canvasY));
    if (this.ready) this._applyPending();
  }

  _applyPending() {
    while (this._applied < this._xs.length) {
      const n = this._applied;
      if (n > 0) this._applyTriangle(n);
      this._applied = n + 1;
    }
  }

  /**
   * Flip the parity of every cell whose even-odd crossing count changes when
   * vertex `n` is appended to vertices 0 .. n-1.
   */
  _applyTriangle(n) {
    const projected = this.projected;
    const xs = this._xs;
    const ys = this._ys;
    // a = v_0, b = v_{n-1} (previous last), c = v_n (new last).
    const ax = xs[0], ay = ys[0];
    const bx = xs[n - 1], by = ys[n - 1];
    const cx = xs[n], cy = ys[n];
    const bandMin = Math.min(ay, by, cy) - TILE_MARGIN_PX;
    const bandMax = Math.max(ay, by, cy) + TILE_MARGIN_PX;
    const minX = projected.visibleMinX;
    const minY = projected.visibleMinY;
    if (bandMax < minY || bandMin > projected.visibleMaxY) return;
    const columns = projected.tileColumns;
    const lastColumn = columns - 1;
    const lastRow = projected.tileRows - 1;
    const firstRow = Math.max(0, Math.floor((bandMin - minY) / SCREEN_TILE_PX));
    const finalRow = Math.min(lastRow, Math.floor((bandMax - minY) / SCREEN_TILE_PX));
    const { start, order, xs: cellXs, ys: cellYs } = projected;
    const words = this._parity.words;
    let sizeChange = 0;
    for (let row = firstRow; row <= finalRow; row++) {
      // The row's cells lie in [rowTop, rowTop + tile) up to rounding; the
      // margin covers that, and a last row also holds cells clamped from
      // the presented rectangle's bottom edge.
      const top = minY + row * SCREEN_TILE_PX - TILE_MARGIN_PX;
      const bottom = minY + (row + 1) * SCREEN_TILE_PX + TILE_MARGIN_PX;
      let left = Infinity;
      let right = -Infinity;
      // The x extent of each edge over the row. Outside the union of these
      // extents every crossing test of the three edges agrees with every
      // other's side, so their XOR is zero there.
      for (let edge = 0; edge < 3; edge++) {
        const px = edge === 2 ? cx : ax;
        const py = edge === 2 ? cy : ay;
        const qx = edge === 0 ? bx : (edge === 1 ? cx : bx);
        const qy = edge === 0 ? by : (edge === 1 ? cy : by);
        if (py === qy) continue; // A horizontal edge never crosses.
        const low = Math.max(top, Math.min(py, qy));
        const high = Math.min(bottom, Math.max(py, qy));
        if (low > high) continue;
        const xLow = px + (qx - px) * (low - py) / (qy - py);
        const xHigh = px + (qx - px) * (high - py) / (qy - py);
        left = Math.min(left, xLow, xHigh);
        right = Math.max(right, xLow, xHigh);
      }
      if (left > right) continue;
      const firstColumn = Math.max(
        0,
        Math.floor((left - TILE_MARGIN_PX - minX) / SCREEN_TILE_PX)
      );
      const finalColumn = Math.min(
        lastColumn,
        Math.floor((right + TILE_MARGIN_PX - minX) / SCREEN_TILE_PX)
      );
      if (firstColumn > finalColumn) continue;
      const end = start[row * columns + finalColumn + 1];
      for (let k = start[row * columns + firstColumn]; k < end; k++) {
        const cell = order[k];
        const x = cellXs[k];
        const y = cellYs[k];
        // The full test's crossing expression, for edges (i, j) taken as
        // (v_0, v_{n-1}), (v_n, v_{n-1}) and (v_0, v_n).
        const closedBefore =
          ((ay > y) !== (by > y)) && (x < (bx - ax) * (y - ay) / (by - ay) + ax);
        const newEdge =
          ((cy > y) !== (by > y)) && (x < (bx - cx) * (y - cy) / (by - cy) + cx);
        const closedAfter =
          ((ay > y) !== (cy > y)) && (x < (cx - ax) * (y - ay) / (cy - ay) + ax);
        if ((closedBefore !== newEdge) !== closedAfter) {
          const word = cell >>> 5;
          const bit = 1 << (cell & 31);
          words[word] ^= bit;
          sizeChange += (words[word] & bit) !== 0 ? 1 : -1;
        }
      }
    }
    this._parity.size += sizeChange;
  }

  /**
   * The enclosed cells, live (the caller copies what it keeps). Only once
   * `ready`.
   *
   * @returns {CellSet}
   */
  hits() {
    if (!this.ready) {
      throw Object.assign(new Error('Lasso hit test is still projecting; call prepare() first.'), { code: 'gesture-not-prepared' });
    }
    if (this._xs.length < 3) return new CellSet(this.pointCount);
    return this._parity;
  }
}

/**
 * The smallest interval holding the symmetric difference of the half-open
 * intervals [a1, b1) and [a2, b2); empty (low >= high) when they are equal.
 */
function differenceHull(a1, b1, a2, b2) {
  return [
    a1 === a2 ? Math.min(b1, b2) : Math.min(a1, a2),
    b1 === b2 ? Math.max(a1, a2) : Math.max(b1, b2),
  ];
}

/**
 * The cells a box encloses on one pane, under the camera captured when the
 * gesture started: a cell drawn at (x, y) is in the box with corners
 * (x0, y0) and (x1, y1) when min(x0, x1) <= x < max(x0, x1) and
 * min(y0, y1) <= y < max(y0, y1). That is the even-odd rule over the box's
 * four sides, so a box encloses exactly the cells a lasso drawn along them
 * does, bit for bit.
 *
 * The box is set again on every move (`setCorners`), and a cell changes
 * sides only between the old box and the new one: each move tests the cells
 * of the tiles in the strips between them, so a move costs the cells near
 * the change, not the box's.
 */
export class BoxHitTest {
  /**
   * Built over a projection already made for the gesture (`projected`), or
   * over the pane's cells and captured camera, as `ProjectedCells` takes
   * them.
   *
   * @param {{projected: ProjectedCells} | ConstructorParameters<typeof ProjectedCells>[0]} options
   */
  constructor(options) {
    this.projected = 'projected' in options
      ? requireProjected(options.projected, 'Box hit test')
      : new ProjectedCells(options);
    this.pointCount = this.projected.pointCount;
    // Pane-local [minX, maxX) × [minY, maxY): asked for, and applied to `_inside`.
    this._target = null;
    this._applied = null;
    this._inside = new CellSet(this.pointCount);
  }

  /** True once the projection pass is complete. */
  get ready() {
    return this.projected.ready;
  }

  /**
   * Advance the projection pass until `deadline` (a `performance.now()`
   * time; Infinity finishes it). A box set meanwhile is applied as soon as
   * it completes.
   *
   * @param {number} deadline
   * @returns {boolean} true when the hit test is ready
   */
  prepare(deadline) {
    if (!this.projected.prepare(deadline)) return false;
    this._applyPending();
    return true;
  }

  /**
   * Set the box from two opposite corners in canvas-local CSS pixels (the
   * pane's offset is removed here, as the pointer reports canvas
   * coordinates).
   *
   * @param {number} x0
   * @param {number} y0
   * @param {number} x1
   * @param {number} y1
   */
  setCorners(x0, y0, x1, y1) {
    if (![x0, y0, x1, y1].every(Number.isFinite)) {
      throw new ContractError('box-corners', 'Box corners must be finite.');
    }
    const projected = this.projected;
    const ax = projected.toPaneX(x0);
    const bx = projected.toPaneX(x1);
    const ay = projected.toPaneY(y0);
    const by = projected.toPaneY(y1);
    this._target = {
      minX: Math.min(ax, bx), maxX: Math.max(ax, bx),
      minY: Math.min(ay, by), maxY: Math.max(ay, by),
    };
    if (this.ready) this._applyPending();
  }

  _applyPending() {
    const next = this._target;
    if (next === null || next === this._applied) return;
    // Nothing applied yet reads as an empty box at the new one's corner, so
    // the first pass reads the new box's tiles alone.
    const before = this._applied
      ?? { minX: next.minX, maxX: next.minX, minY: next.minY, maxY: next.minY };
    this._applied = next;
    const projected = this.projected;
    const minX = projected.visibleMinX;
    const minY = projected.visibleMinY;
    const columns = projected.tileColumns;
    const lastColumn = columns - 1;
    const lastRow = projected.tileRows - 1;
    // Rows where the boxes' y ranges differ read the x extent of both boxes;
    // rows inside both read only where their x ranges differ.
    const [rowLow, rowHigh] = [Math.min(before.minY, next.minY), Math.max(before.maxY, next.maxY)];
    const bothLow = Math.max(before.minY, next.minY);
    const bothHigh = Math.min(before.maxY, next.maxY);
    const unionLeft = Math.min(before.minX, next.minX);
    const unionRight = Math.max(before.maxX, next.maxX);
    const [diffLeft, diffRight] = differenceHull(before.minX, before.maxX, next.minX, next.maxX);
    if (rowLow >= rowHigh) return;
    const firstRow = Math.max(0, Math.floor((rowLow - TILE_MARGIN_PX - minY) / SCREEN_TILE_PX));
    const finalRow = Math.min(lastRow, Math.floor((rowHigh + TILE_MARGIN_PX - minY) / SCREEN_TILE_PX));
    const { start, order, xs: cellXs, ys: cellYs } = projected;
    const words = this._inside.words;
    let sizeChange = 0;
    for (let row = firstRow; row <= finalRow; row++) {
      const top = minY + row * SCREEN_TILE_PX - TILE_MARGIN_PX;
      const bottom = minY + (row + 1) * SCREEN_TILE_PX + TILE_MARGIN_PX;
      const insideBoth = top >= bothLow && bottom < bothHigh;
      const left = insideBoth ? diffLeft : unionLeft;
      const right = insideBoth ? diffRight : unionRight;
      if (left >= right) continue;
      const firstColumn = Math.max(0, Math.floor((left - TILE_MARGIN_PX - minX) / SCREEN_TILE_PX));
      const finalColumn = Math.min(lastColumn, Math.floor((right + TILE_MARGIN_PX - minX) / SCREEN_TILE_PX));
      if (firstColumn > finalColumn) continue;
      const end = start[row * columns + finalColumn + 1];
      for (let k = start[row * columns + firstColumn]; k < end; k++) {
        const x = cellXs[k];
        const y = cellYs[k];
        const wasInside = x >= before.minX && x < before.maxX && y >= before.minY && y < before.maxY;
        const isInside = x >= next.minX && x < next.maxX && y >= next.minY && y < next.maxY;
        if (wasInside !== isInside) {
          const cell = order[k];
          const word = cell >>> 5;
          words[word] ^= 1 << (cell & 31);
          sizeChange += isInside ? 1 : -1;
        }
      }
    }
    this._inside.size += sizeChange;
  }

  /**
   * The enclosed cells, live (the caller copies what it keeps). Only once
   * `ready`.
   *
   * @returns {CellSet}
   */
  hits() {
    if (!this.ready) {
      throw Object.assign(new Error('Box hit test is still projecting; call prepare() first.'), { code: 'gesture-not-prepared' });
    }
    return this._inside;
  }
}

/** Where a cell's nearest point on a stroke lies on its nearest segment. */
const ON_SEGMENT = 0;
const AT_SEGMENT_START = 1;
const AT_SEGMENT_END = 2;

/**
 * The cells drawn within a band either side of an open stroke on one pane,
 * each on its side: the cells a line drawn across a cluster cuts, as the
 * pane's projection (`ProjectedCells`) places them.
 *
 * A cell is in the band when its distance to the polyline (the nearest of
 * its segments) is at most `band` CSS pixels. Its side is that of its nearest
 * point, seen walking the stroke from its first vertex to its last, with
 * y down the screen: on a segment's inside, the sign of the cross product of
 * the segment's direction and the cell's offset from its start (positive is
 * the right hand); at a vertex where the stroke turns, the outer side of the
 * turn (the cells nearest a turn's vertex lie around its outside); at a
 * vertex where it goes straight on or doubles back, the incoming segment's
 * sign. A cell exactly on the line, or nearest one of the two end caps (past
 * the first or the last vertex), has no side and is in neither list.
 * Distances tie to the earlier segment.
 *
 * The pass runs in slices against a deadline (`prepare(deadline)`), the
 * projection's first; the sides are answered once it is complete.
 */
export class StrokeBandHitTest {
  /**
   * @param {object} options
   * @param {ProjectedCells} options.projected - The pane's cells under the stroke's camera.
   * @param {ReadonlyArray<{x: number, y: number}>} options.points - The stroke's
   *   vertices in drawing order, canvas-local CSS pixels; at least two.
   * @param {number} options.band - CSS pixels either side of the stroke; positive.
   */
  constructor({ projected, points, band }) {
    this.projected = requireProjected(projected, 'Stroke band hit test');
    if (!Array.isArray(points) || points.length < 2) {
      throw new ContractError('stroke-vertex-count', 'A stroke band is drawn along at least two vertices.');
    }
    if (!Number.isFinite(band) || band <= 0) {
      throw Object.assign(new RangeError('A stroke band is a positive finite number of pixels wide.'), { code: 'stroke-width' });
    }
    const xs = new Float64Array(points.length);
    const ys = new Float64Array(points.length);
    for (let index = 0; index < points.length; index++) {
      const point = points[index];
      if (!Number.isFinite(point?.x) || !Number.isFinite(point?.y)) {
        throw new ContractError('stroke-vertices', 'Stroke vertices must be finite.');
      }
      xs[index] = projected.toPaneX(point.x);
      ys[index] = projected.toPaneY(point.y);
    }
    this.band = band;
    this._xs = xs;
    this._ys = ys;
    this._segment = 0;
    // The cells met in the band: for each, its slot in the candidate lists
    // (`_slotOf`, read only where `_met` holds the cell).
    this._met = null;
    this._slotOf = null;
    this._cells = new Uint32Array(1024);
    this._cellXs = new Float64Array(1024);
    this._cellYs = new Float64Array(1024);
    this._distances = new Float64Array(1024);
    this._segments = new Uint32Array(1024);
    this._places = new Uint8Array(1024);
    this._candidates = 0;
    this._sides = null;
  }

  /**
   * Advance the pass until `deadline`; Infinity finishes it.
   *
   * @param {number} deadline
   * @returns {boolean} true when the sides are known
   */
  prepare(deadline) {
    if (this._sides !== null) return true;
    if (!this.projected.prepare(deadline)) return false;
    if (this._met === null) {
      this._met = new CellSet(this.projected.pointCount);
      this._slotOf = new Uint32Array(this.projected.pointCount);
    }
    const segmentCount = this._xs.length - 1;
    while (this._segment < segmentCount) {
      this._meetSegment(this._segment);
      this._segment++;
      if (this._segment < segmentCount && now() >= deadline) return false;
    }
    this._sides = this._classify();
    this._met = null;
    this._slotOf = null;
    return true;
  }

  /** Keep, for each cell in the band of segment `s`, the nearer of its record and `s`. */
  _meetSegment(s) {
    const projected = this.projected;
    const ax = this._xs[s], ay = this._ys[s];
    const bx = this._xs[s + 1], by = this._ys[s + 1];
    const band = this.band;
    const bandSquared = band * band;
    const reach = band + TILE_MARGIN_PX;
    const minX = Math.min(ax, bx) - reach;
    const maxX = Math.max(ax, bx) + reach;
    const minY = Math.min(ay, by) - reach;
    const maxY = Math.max(ay, by) + reach;
    if (
      maxX < projected.visibleMinX || minX > projected.visibleMaxX ||
      maxY < projected.visibleMinY || minY > projected.visibleMaxY
    ) {
      return;
    }
    const dx = bx - ax;
    const dy = by - ay;
    const lengthSquared = dx * dx + dy * dy;
    const firstColumn = projected.columnOf(minX);
    const finalColumn = projected.columnOf(maxX);
    const firstRow = projected.rowOf(minY);
    const finalRow = projected.rowOf(maxY);
    const columns = projected.tileColumns;
    const { start, order, xs: cellXs, ys: cellYs } = projected;
    const met = this._met;
    const words = met.words;
    const slotOf = this._slotOf;
    for (let row = firstRow; row <= finalRow; row++) {
      const end = start[row * columns + finalColumn + 1];
      for (let k = start[row * columns + firstColumn]; k < end; k++) {
        const x = cellXs[k];
        const y = cellYs[k];
        const px = x - ax;
        const py = y - ay;
        // The nearest point of the segment: its start, its end (each read
        // exactly, so the two segments of a vertex measure it alike), or
        // the foot of the perpendicular.
        const along = lengthSquared > 0 ? (px * dx + py * dy) / lengthSquared : 0;
        let place;
        let distanceSquared;
        if (along <= 0) {
          place = AT_SEGMENT_START;
          distanceSquared = px * px + py * py;
        } else if (along >= 1) {
          place = AT_SEGMENT_END;
          const ex = x - bx;
          const ey = y - by;
          distanceSquared = ex * ex + ey * ey;
        } else {
          place = ON_SEGMENT;
          const fx = px - along * dx;
          const fy = py - along * dy;
          distanceSquared = fx * fx + fy * fy;
        }
        if (!(distanceSquared <= bandSquared)) continue;
        const cell = order[k];
        const word = cell >>> 5;
        const bit = 1 << (cell & 31);
        if ((words[word] & bit) === 0) {
          words[word] |= bit;
          slotOf[cell] = this._append(cell, x, y, distanceSquared, s, place);
        } else {
          const slot = slotOf[cell];
          // Strictly nearer only: a tie keeps the earlier segment.
          if (distanceSquared < this._distances[slot]) {
            this._distances[slot] = distanceSquared;
            this._segments[slot] = s;
            this._places[slot] = place;
          }
        }
      }
    }
  }

  _append(cell, x, y, distanceSquared, segment, place) {
    const slot = this._candidates;
    if (slot === this._cells.length) {
      const size = slot * 2;
      this._cells = growTyped(this._cells, size);
      this._cellXs = growTyped(this._cellXs, size);
      this._cellYs = growTyped(this._cellYs, size);
      this._distances = growTyped(this._distances, size);
      this._segments = growTyped(this._segments, size);
      this._places = growTyped(this._places, size);
    }
    this._cells[slot] = cell;
    this._cellXs[slot] = x;
    this._cellYs[slot] = y;
    this._distances[slot] = distanceSquared;
    this._segments[slot] = segment;
    this._places[slot] = place;
    this._candidates = slot + 1;
    return slot;
  }

  /** Each candidate's side, by the rule of the class; ascending cells. */
  _classify() {
    const xs = this._xs;
    const ys = this._ys;
    const lastSegment = xs.length - 2;
    const cellXs = this._cellXs;
    const cellYs = this._cellYs;
    let leftCount = 0;
    let rightCount = 0;
    const sideOf = new Int8Array(this._candidates);
    for (let slot = 0; slot < this._candidates; slot++) {
      let segment = this._segments[slot];
      const place = this._places[slot];
      if (segment === 0 && place === AT_SEGMENT_START) continue;
      if (segment === lastSegment && place === AT_SEGMENT_END) continue;
      const x = cellXs[slot];
      const y = cellYs[slot];
      let cross;
      if (place === ON_SEGMENT) {
        cross = crossFrom(xs, ys, segment, x, y);
      } else {
        // At a vertex: the segments into and out of it.
        if (place === AT_SEGMENT_START) segment -= 1;
        const vertex = segment + 1;
        const inX = xs[vertex] - xs[segment];
        const inY = ys[vertex] - ys[segment];
        const outX = xs[vertex + 1] - xs[vertex];
        const outY = ys[vertex + 1] - ys[vertex];
        const turn = inX * outY - inY * outX;
        cross = turn !== 0
          ? -turn
          : inX * (y - ys[vertex]) - inY * (x - xs[vertex]);
      }
      if (cross === 0 || Number.isNaN(cross)) continue;
      if (cross < 0) {
        sideOf[slot] = -1;
        leftCount++;
      } else {
        sideOf[slot] = 1;
        rightCount++;
      }
    }
    const left = new Uint32Array(leftCount);
    const right = new Uint32Array(rightCount);
    let l = 0;
    let r = 0;
    for (let slot = 0; slot < this._candidates; slot++) {
      if (sideOf[slot] === -1) left[l++] = this._cells[slot];
      else if (sideOf[slot] === 1) right[r++] = this._cells[slot];
    }
    left.sort();
    right.sort();
    return { left, right };
  }

  /**
   * The band's cells by side, open positions in ascending order (the
   * caller may keep them). Only once `ready`.
   *
   * @returns {{left: Uint32Array, right: Uint32Array}}
   */
  sides() {
    if (this._sides === null) {
      throw Object.assign(new Error('Stroke band hit test is still measuring; call prepare() first.'), { code: 'gesture-not-prepared' });
    }
    return this._sides;
  }
}

/** The cross product of segment `s`'s direction and (x, y)'s offset from its start. */
function crossFrom(xs, ys, s, x, y) {
  return (xs[s + 1] - xs[s]) * (y - ys[s]) - (ys[s + 1] - ys[s]) * (x - xs[s]);
}

function growTyped(array, size) {
  const grown = new array.constructor(size);
  grown.set(array);
  return grown;
}

/**
 * The cells of a pane's projection within `radius` CSS pixels of a point
 * (inclusive), open positions in ascending order: the cells at an end of a
 * stroke. The projection must be complete.
 *
 * @param {object} options
 * @param {ProjectedCells} options.projected
 * @param {{x: number, y: number}} options.point - Canvas-local CSS pixels
 * @param {number} options.radius - Non-negative
 * @returns {Uint32Array}
 */
export function nearCells({ projected, point, radius }) {
  requireProjected(projected, 'Near cells');
  requireReady(projected, 'Near cells');
  if (!Number.isFinite(point?.x) || !Number.isFinite(point?.y)) {
    throw new ContractError('near-cells-point', 'Near cells are found around a finite point.');
  }
  if (!Number.isFinite(radius) || radius < 0) {
    throw Object.assign(new RangeError('Near cells are found within a finite non-negative radius.'), { code: 'near-cells-radius' });
  }
  const x = projected.toPaneX(point.x);
  const y = projected.toPaneY(point.y);
  const reach = radius + TILE_MARGIN_PX;
  if (
    x + reach < projected.visibleMinX || x - reach > projected.visibleMaxX ||
    y + reach < projected.visibleMinY || y - reach > projected.visibleMaxY
  ) {
    return new Uint32Array(0);
  }
  const firstColumn = projected.columnOf(x - reach);
  const finalColumn = projected.columnOf(x + reach);
  const firstRow = projected.rowOf(y - reach);
  const finalRow = projected.rowOf(y + reach);
  const columns = projected.tileColumns;
  const { start, order, xs: cellXs, ys: cellYs } = projected;
  const radiusSquared = radius * radius;
  const found = [];
  for (let row = firstRow; row <= finalRow; row++) {
    const end = start[row * columns + finalColumn + 1];
    for (let k = start[row * columns + firstColumn]; k < end; k++) {
      const dx = cellXs[k] - x;
      const dy = cellYs[k] - y;
      if (dx * dx + dy * dy <= radiusSquared) found.push(order[k]);
    }
  }
  return Uint32Array.from(found).sort();
}

/**
 * Prepare a gesture's query in slices of SELECTION_SLICE_MS, one a
 * macrotask, so the page keeps its frames while a large pane is projected;
 * settles once `query.prepare` answers true. A signal aborted between two
 * slices stops it with the signal's reason.
 *
 * @param {{prepare(deadline: number): boolean}} query
 * @param {{signal?: AbortSignal}} [options]
 * @returns {Promise<void>}
 */
export async function prepareInSlices(query, { signal } = {}) {
  throwIfAborted(signal);
  while (!query.prepare(now() + SELECTION_SLICE_MS)) {
    await yieldToMacrotask();
    throwIfAborted(signal);
  }
}

/**
 * The drawn cells within a radius of a fixed center: squared Euclidean
 * distance over the cell's components (absent ones read as 0) at most the
 * squared radius, and nothing for a radius of 0.
 */
export class ProximityHitTest {
  /**
   * @param {object} options
   * @param {Float32Array} options.positions
   * @param {number} options.dimensionLevel
   * @param {Uint8Array} options.transparency
   * @param {ArrayLike<number>} options.center - Three finite numbers.
   */
  constructor({ positions, dimensionLevel, transparency, center }) {
    const pointCount = requirePositions(positions, dimensionLevel, 'Proximity hit test');
    requireTransparency(transparency, pointCount, 'Proximity hit test');
    if (
      center === null ||
      typeof center !== 'object' ||
      center.length !== 3 ||
      !Number.isFinite(center[0]) ||
      !Number.isFinite(center[1]) ||
      !Number.isFinite(center[2])
    ) {
      throw new ContractError('proximity-center', 'Proximity hit test needs a center of three finite numbers.');
    }
    this.positions = positions;
    this.dimensionLevel = dimensionLevel;
    this.transparency = transparency;
    this.pointCount = pointCount;
    this.cx = center[0];
    this.cy = center[1];
    this.cz = center[2];
    this._phase = 'extent';
    this._cursor = 0;
    this._maximumSquared = 0;
    this._candidates = 0;
    this._buckets = null;
    this._scale = 0;
    this._bucketCount = 0;
    // The squared radius the hits answer; -1 is "radius 0": nothing.
    this._radiusSquared = -1;
    this._pendingRadius = 0;
    this._hits = new CellSet(pointCount);
  }

  get ready() {
    return this._phase === 'ready';
  }

  _distanceSquared(cell) {
    const dimension = this.dimensionLevel;
    const positions = this.positions;
    const base = cell * dimension;
    const dx = positions[base] - this.cx;
    const dy = (dimension > 1 ? positions[base + 1] : 0) - this.cy;
    const dz = (dimension > 2 ? positions[base + 2] : 0) - this.cz;
    return dx * dx + dy * dy + dz * dz;
  }

  /** Bucket of a squared distance: monotone non-decreasing in it. */
  _bucketOf(distanceSquared) {
    if (!(distanceSquared > 0)) return 0;
    return Math.min(
      this._bucketCount - 1,
      Math.floor(Math.sqrt(distanceSquared) * this._scale)
    );
  }

  /**
   * Advance the distance pass until `deadline`; Infinity finishes it.
   *
   * @param {number} deadline
   * @returns {boolean} true when the hit test is ready
   */
  prepare(deadline) {
    requireDeadline(deadline);
    const pointCount = this.pointCount;
    const transparency = this.transparency;
    const positions = this.positions;
    const dimension = this.dimensionLevel;
    const cx = this.cx;
    const cy = this.cy;
    const cz = this.cz;
    if (this._phase === 'extent') {
      let cell = this._cursor;
      let maximum = this._maximumSquared;
      let candidates = this._candidates;
      while (cell < pointCount) {
        const end = Math.min(pointCount, cell + CELLS_PER_DEADLINE_CHECK);
        for (; cell < end; cell++) {
          if (!(transparency[cell] >= POINT_VISIBILITY_THRESHOLD)) continue;
          candidates++;
          // The arithmetic of `_distanceSquared`, written out.
          const base = cell * dimension;
          const dx = positions[base] - cx;
          const dy = (dimension > 1 ? positions[base + 1] : 0) - cy;
          const dz = (dimension > 2 ? positions[base + 2] : 0) - cz;
          const distanceSquared = dx * dx + dy * dy + dz * dz;
          if (distanceSquared > maximum) maximum = distanceSquared;
        }
        if (cell < pointCount && now() >= deadline) break;
      }
      this._cursor = cell;
      this._maximumSquared = maximum;
      this._candidates = candidates;
      if (cell < pointCount) return false;
      // About one cell a bucket, evenly spread over distance.
      this._bucketCount = Math.max(1, candidates);
      this._scale = maximum > 0 ? this._bucketCount / Math.sqrt(maximum) : 0;
      this._buckets = new CellBuckets(pointCount, this._bucketCount);
      this._cursor = 0;
      this._phase = 'key';
      if (now() >= deadline) return false;
    }
    if (this._phase === 'key') {
      const buckets = this._buckets;
      const keys = buckets.keys;
      const counts = buckets.start;
      let cell = this._cursor;
      while (cell < pointCount) {
        const end = Math.min(pointCount, cell + CELLS_PER_DEADLINE_CHECK);
        for (; cell < end; cell++) {
          if (!(transparency[cell] >= POINT_VISIBILITY_THRESHOLD)) {
            keys[cell] = NOT_A_CANDIDATE;
            continue;
          }
          const base = cell * dimension;
          const dx = positions[base] - cx;
          const dy = (dimension > 1 ? positions[base + 1] : 0) - cy;
          const dz = (dimension > 2 ? positions[base + 2] : 0) - cz;
          const key = this._bucketOf(dx * dx + dy * dy + dz * dz);
          keys[cell] = key;
          counts[key + 1]++;
        }
        if (cell < pointCount && now() >= deadline) {
          this._cursor = cell;
          return false;
        }
      }
      this._cursor = cell;
      buckets.finishCounting();
      this._phase = 'place';
      if (now() >= deadline) return false;
    }
    if (this._phase === 'place') {
      if (!this._buckets.place(deadline)) return false;
      this._phase = 'ready';
      this._applyRadius(this._pendingRadius);
    }
    return true;
  }

  /**
   * Set the radius; applied at once when ready, otherwise when the pass
   * completes.
   *
   * @param {number} radius - Finite, non-negative.
   */
  setRadius(radius) {
    if (!Number.isFinite(radius) || radius < 0) {
      throw Object.assign(new RangeError('Proximity radius must be a finite non-negative number.'), { code: 'proximity-radius' });
    }
    this._pendingRadius = radius;
    if (this.ready) this._applyRadius(radius);
  }

  _applyRadius(radius) {
    const next = radius === 0 ? -1 : radius * radius;
    const previous = this._radiusSquared;
    if (next === previous) return;
    // Only cells with a squared distance in (low, high] change side, and
    // the bucket key is monotone, so they all lie in these buckets.
    const low = Math.min(previous, next);
    const high = Math.max(previous, next);
    const firstBucket = this._bucketOf(low);
    const finalBucket = this._bucketOf(high);
    const { start, order } = this._buckets;
    const words = this._hits.words;
    let sizeChange = 0;
    const end = start[finalBucket + 1];
    for (let k = start[firstBucket]; k < end; k++) {
      const cell = order[k];
      const inside = this._distanceSquared(cell) <= next;
      const word = cell >>> 5;
      const bit = 1 << (cell & 31);
      const was = (words[word] & bit) !== 0;
      if (inside !== was) {
        words[word] ^= bit;
        sizeChange += inside ? 1 : -1;
      }
    }
    this._hits.size += sizeChange;
    this._radiusSquared = next;
  }

  /**
   * The cells within the radius, live (the caller copies what it keeps).
   *
   * @returns {CellSet}
   */
  hits() {
    if (!this.ready) {
      throw Object.assign(new Error('Proximity hit test is still measuring; call prepare() first.'), { code: 'gesture-not-prepared' });
    }
    return this._hits;
  }
}

function growUint32(buffer, needed) {
  if (needed <= buffer.length) return buffer;
  const grown = new Uint32Array(Math.max(needed, buffer.length * 2));
  grown.set(buffer);
  return grown;
}

/**
 * Frontier cells whose rows one read asks for: a scheduling choice (one
 * worker round trip and a few milliseconds of walking per batch), not a
 * limit on how far an expansion reaches.
 */
const KNN_ROW_BATCH_CELLS = 1 << 16;

/**
 * A breadth-first expansion from one seed cell over the neighbor graph,
 * through drawn cells only: degree d holds the cells at most d hops away.
 * The seed must be drawn, or the expansion is empty.
 *
 * The graph is a row source (`KnnRowSource`): a cell's neighbors are read
 * from the file by row (`getConnectivityRows`, the reader worker), a batch
 * of frontier cells at a time, the next batch asked for while one is
 * walked; while a view shows the graph, the source answers from the edges
 * the page holds when that is measured faster (`knnRowReader`,
 * `app/ui/modules/connectivity-controls.js`). No thread holds every cell's neighbor list for it.
 *
 * Reached cells are kept in discovery order with the count reached by each
 * degree, so the cells at exactly degree d are one range of that list (the
 * next degree's frontier), and going back to a smaller degree clears only
 * the cells beyond it. `expandTo` walks what has arrived until its deadline;
 * while rows it needs are being read it returns false and `waiting` is the
 * read, which settles when they have arrived (or rejects with the read's
 * failure, which `expandTo` then throws).
 */
export class KnnExpansion {
  /**
   * @param {object} options
   * @param {KnnRowSource} options.graph
   * @param {number} options.seed
   * @param {Uint8Array} options.transparency
   */
  constructor({ graph, seed, transparency }) {
    requireKnnGraph(graph);
    const cellCount = graph.nCells;
    requireTransparency(transparency, cellCount, 'KNN expansion');
    if (!Number.isSafeInteger(seed) || seed < 0 || seed >= cellCount) {
      throw Object.assign(new RangeError(`KNN seed must be a cell in [0, ${cellCount}).`), { code: 'knn-seed' });
    }
    this.graph = graph;
    this.transparency = transparency;
    this.seed = seed;
    this._visited = new CellSet(cellCount);
    // One bit a cell, set while the cell is drawn and not yet reached: the
    // expansion's per-neighbor test is one load from a bitset small enough
    // to stay in the first-level cache (70 KB for 562k cells).
    this._open = new Uint32Array(Math.ceil(cellCount / 32));
    for (let cell = 0; cell < cellCount; cell++) {
      if (transparency[cell] >= POINT_VISIBILITY_THRESHOLD) {
        this._open[cell >>> 5] |= 1 << (cell & 31);
      }
    }
    this._order = new Uint32Array(1);
    this._length = 0;
    // _reachedBy[d]: cells within d hops, for every completed degree d.
    this._reachedBy = [];
    // Position in the frontier (cells at exactly the last completed degree)
    // of an expansion interrupted by its deadline or by a read.
    this._cursor = 0;
    this._exhausted = false;
    // Rows of frontier positions [start, end) that have arrived, and the
    // reads in flight, oldest first: {start, end, rows, promise, controller}.
    this._batches = [];
    this._failure = null;
    if ((this._open[seed >>> 5] & (1 << (seed & 31))) !== 0) {
      this._open[seed >>> 5] ^= 1 << (seed & 31);
      this._visited.add(seed);
      this._order[0] = seed;
      this._length = 1;
      this._reachedBy.push(1);
    } else {
      this._reachedBy.push(0);
      this._exhausted = true;
    }
  }

  /** Degrees completed so far (0 is the seed alone). */
  get completedDegree() {
    return this._reachedBy.length - 1;
  }

  /** The read the expansion waits for, or null when it waits for none. */
  get waiting() {
    const batch = this._batches[0];
    return batch !== undefined && batch.rows === null ? batch.promise : null;
  }

  /** Stop every read in flight (the expansion is no longer wanted). */
  dispose() {
    this._dropBatches();
  }

  _dropBatches() {
    for (const batch of this._batches) {
      if (batch.rows === null) cancel(batch.controller, 'superseded', 'The expansion no longer wants these rows.');
    }
    this._batches = [];
  }

  /** Ask for the rows of frontier positions [start, end). */
  _request(start, end) {
    const cells = this._order.slice(start, end);
    const controller = new AbortController();
    const batch = { start, end, rows: null, promise: null, controller };
    batch.promise = Promise.resolve()
      .then(() => this.graph.readRows(cells, { signal: controller.signal }))
      .then(rows => {
        if (
          !(rows?.offsets instanceof Uint32Array) || rows.offsets.length !== cells.length + 1 ||
          !(rows.neighbors instanceof Uint32Array) || rows.offsets[cells.length] !== rows.neighbors.length
        ) {
          throw new ContractError('knn-rows', 'KNN rows must be Uint32 offsets (one a cell, plus one) over Uint32 neighbors.');
        }
        batch.rows = rows;
      }, error => {
        if (this._batches.includes(batch)) this._failure ??= error;
        throw error;
      });
    // The expansion reports a failure through `expandTo`; the promise is
    // also the caller's to wait on.
    batch.promise.catch(() => {});
    this._batches.push(batch);
    return batch;
  }

  /** Forget every cell beyond `degree` hops. */
  _truncate(degree) {
    const keep = this._reachedBy[degree];
    const words = this._visited.words;
    const open = this._open;
    const order = this._order;
    for (let index = keep; index < this._length; index++) {
      const cell = order[index];
      words[cell >>> 5] &= ~(1 << (cell & 31));
      // Reached cells were drawn when reached, so they reopen.
      open[cell >>> 5] |= 1 << (cell & 31);
    }
    this._visited.size = keep;
    this._length = keep;
    this._reachedBy.length = degree + 1;
    this._cursor = 0;
    this._exhausted = this._reachedBy[degree] === 0;
    this._dropBatches();
  }

  /**
   * Hold exactly the cells within `degree` hops, expanding until done, until
   * `deadline` passes, or until rows it needs are being read (`waiting`);
   * Infinity runs until done or waiting.
   *
   * @param {number} degree
   * @param {number} deadline
   * @returns {boolean} true when the expansion holds `degree`
   */
  expandTo(degree, deadline) {
    if (!Number.isSafeInteger(degree) || degree < 0) {
      throw Object.assign(new RangeError('KNN degree must be a non-negative integer.'), { code: 'knn-degree' });
    }
    requireDeadline(deadline);
    if (this._failure !== null) throw this._failure;
    // Back to a smaller degree, or the same one with a deeper expansion
    // interrupted part way.
    if (degree <= this.completedDegree && this._length !== this._reachedBy[degree]) {
      this._truncate(degree);
    }
    const open = this._open;
    while (this.completedDegree < degree && !this._exhausted) {
      const reachedBy = this._reachedBy;
      const frontierEnd = reachedBy[reachedBy.length - 1];
      const frontierStart = reachedBy.length > 1 ? reachedBy[reachedBy.length - 2] : 0;
      let order = this._order;
      let length = this._length;
      let index = frontierStart + this._cursor;
      let checked = 0;
      let stopped = false;
      while (index < frontierEnd && !stopped) {
        if (this._batches.length === 0) this._request(index, Math.min(frontierEnd, index + KNN_ROW_BATCH_CELLS));
        const batch = this._batches[0];
        if (batch.rows === null) break;
        // The next batch is read while this one is walked.
        const last = this._batches[this._batches.length - 1];
        if (last.end < frontierEnd) this._request(last.end, Math.min(frontierEnd, last.end + KNN_ROW_BATCH_CELLS));
        const { offsets, neighbors } = batch.rows;
        for (; index < batch.end; index++) {
          const at = index - batch.start;
          const start = offsets[at];
          const end = offsets[at + 1];
          const reach = end - start;
          if (length + reach > order.length) order = growUint32(order, length + reach);
          for (let j = start; j < end; j++) {
            const neighbor = neighbors[j];
            const word = neighbor >>> 5;
            const bit = 1 << (neighbor & 31);
            if ((open[word] & bit) === 0) continue;
            open[word] ^= bit;
            order[length++] = neighbor;
          }
          checked += reach;
          if (checked >= CELLS_PER_DEADLINE_CHECK) {
            checked = 0;
            if (index + 1 < frontierEnd && now() >= deadline) {
              index++;
              stopped = true;
              break;
            }
          }
        }
        if (index === batch.end) this._batches.shift();
      }
      // The reached cells' bits, once each.
      const words = this._visited.words;
      for (let index = this._length; index < length; index++) {
        const cell = order[index];
        words[cell >>> 5] |= 1 << (cell & 31);
      }
      this._order = order;
      this._visited.size = length;
      this._length = length;
      if (index < frontierEnd) {
        this._cursor = index - frontierStart;
        return false;
      }
      this._cursor = 0;
      if (length === frontierEnd) {
        // Nothing new: every further degree holds these same cells.
        this._exhausted = true;
        break;
      }
      reachedBy.push(length);
      if (this.completedDegree < degree && now() >= deadline) return false;
    }
    return true;
  }

  /**
   * Hold exactly the cells within `degree` hops, waiting for every read it
   * needs (the release of a k-NN drag).
   *
   * @param {number} degree
   * @returns {Promise<void>}
   */
  async completeTo(degree) {
    while (!this.expandTo(degree, Infinity)) {
      const waiting = this.waiting;
      if (waiting !== null) await waiting.catch(() => {});
    }
  }

  /**
   * The cells reached, live (the caller copies what it keeps). Exactly the
   * cells within the degree of the last `expandTo` that returned true.
   *
   * @returns {CellSet}
   */
  cells() {
    return this._visited;
  }
}

/**
 * What the k-NN tool expands through: the graph's cell count, and its rows
 * read by cell (`readRows(cells, {signal})`: distinct cells' neighbors,
 * cell `cells[i]`'s at `neighbors[offsets[i] .. offsets[i + 1]]`; the
 * reader worker reads them from the file, `getConnectivityRows`).
 *
 * @typedef {{nCells: number, readRows: (cells: Uint32Array, options: {signal: AbortSignal}) =>
 *   Promise<{offsets: Uint32Array, neighbors: Uint32Array}>}} KnnRowSource
 */

/**
 * Check a k-NN row source (`KnnRowSource`).
 *
 * @param {unknown} graph
 * @returns {KnnRowSource}
 */
export function requireKnnGraph(graph) {
  const nCells = graph?.nCells;
  if (
    !Number.isSafeInteger(nCells) ||
    nCells <= 0 ||
    nCells > 0xffff_ffff ||
    typeof graph.readRows !== 'function'
  ) {
    throw new ContractError('knn-graph-source',
      'The KNN graph needs its cell count and a reader of its rows by cell.'
    );
  }
  return graph;
}
