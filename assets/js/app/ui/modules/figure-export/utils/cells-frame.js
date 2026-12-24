/**
 * @fileoverview "Fit the cells": the frame (`crop.js`) that holds every cell a
 * view draws, with a small margin, so the plot takes the cells' shape instead
 * of the pane's. A figure keeps exactly what the screen frames,
 * so a pane narrowed by the chat or a grid gives narrow plots of a wide
 * embedding, the cells in a band with empty space above and below; the frame
 * cuts that space away without the screen being rearranged. It never widens
 * the view: only cells the pane shows count, and the frame stays inside what
 * the pane shows of its viewport (`figureSourceRect`).
 *
 * For several panels (Export all views) the frame is the union of each
 * panel's, in each panel's own fractions: one frame applies to every
 * panel (`opts.crop`), so none of them loses a cell.
 *
 * A frame made for other cells, or drawn by hand, leaves some of a view's
 * cells out: the measure counts them, for whoever draws the view in it to say
 * so.
 *
 * @module ui/modules/figure-export/utils/cells-frame
 */

import { readPositionXYZ } from '../../../../../data/position-layout.js';
import { MIN_NORM_SIZE } from '../../../../exports/figure/crop.js';
import { ContractError } from '../../../../../utils/errors.js';
import { figureSourceRect, projectIntoSource } from './plot-fit.js';

/**
 * The margin around the cells, as a share of their extent's larger side on
 * screen: the outermost cells stand clear of the axes.
 */
export const CELLS_FRAME_MARGIN = 0.03;

/**
 * A view's cells and how it shows them.
 *
 * @typedef {object} ViewCells
 * @property {Float32Array} positions - `dimension` values a cell
 * @property {number} dimension - 1, 2 or 3
 * @property {Uint8Array} transparency - 0 for a cell the view hides
 * @property {{mvpMatrix: ArrayLike<number>, viewportWidth: number, viewportHeight: number, coveredLeft: number}} renderState
 * @property {number} pointRadius - px, half the sprite the view draws a cell as
 */

/**
 * The cells one step of a measure walks (`measureCellsSteps`): a few
 * milliseconds, so a caller that holds the page hands it back in time.
 */
const CELLS_A_STEP = 32768;

/**
 * One view's cells measured, a range of them at a time: where the shown ones
 * (`transparency` above 0) that a figure of the whole view draws
 * (`projectIntoSource`) lie in what the pane shows.
 *
 * @param {{dimension: number, renderState: ViewCells['renderState'], pointRadius: number}} view - `pointRadius`: px, half the sprite the view draws a cell as
 * @param {{x: number, y: number, width: number, height: number}|null} [frame] - fractions of what the pane shows; the cells outside it are counted
 */
function createCellsMeasure({ dimension, renderState, pointRadius }, frame = null) {
  if (!(pointRadius >= 0)) throw new ContractError('cells-frame-radius', 'Fitting the cells needs the cells\' drawn radius.');
  const source = figureSourceRect({ renderState });
  const left = frame === null ? -Infinity : frame.x;
  const right = frame === null ? Infinity : frame.x + frame.width;
  const top = frame === null ? -Infinity : frame.y;
  const bottom = frame === null ? Infinity : frame.y + frame.height;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let outside = 0;
  let drawn = 0;
  const p = [0, 0, 0];
  const at = [0, 0, 0];
  return {
    /**
     * Walk the cells `[from, to)`.
     *
     * @param {{positions: Float32Array, transparency: Uint8Array}} cells
     * @param {number} from
     * @param {number} to
     */
    add({ positions, transparency }, from, to) {
      if (positions.length !== transparency.length * dimension) {
        throw new ContractError('cells-frame-positions', 'Fitting the cells needs one position a cell.');
      }
      for (let cell = from; cell < to; cell++) {
        if (transparency[cell] === 0) continue;
        readPositionXYZ(positions, dimension, cell, p);
        if (!projectIntoSource(renderState.mvpMatrix, source, p[0], p[1], p[2], at)) continue;
        drawn++;
        if (at[0] < minX) minX = at[0];
        if (at[0] > maxX) maxX = at[0];
        if (at[1] < minY) minY = at[1];
        if (at[1] > maxY) maxY = at[1];
        const x = at[0] / source.width;
        const y = at[1] / source.height;
        if (x < left || x > right || y < top || y > bottom) outside++;
      }
    },
    /**
     * The frame (a crop: fractions of what the pane shows, top-left origin) of
     * the cells walked, each with its sprite's radius, plus
     * `CELLS_FRAME_MARGIN`; clamped to the view, never smaller than a frame can
     * be. Null when none of them is drawn.
     */
    frame() {
      if (drawn === 0) return null;
      const margin = pointRadius + CELLS_FRAME_MARGIN * Math.max(maxX - minX, maxY - minY);
      return clampedRect01(
        (minX - margin) / source.width,
        (minY - margin) / source.height,
        (maxX + margin) / source.width,
        (maxY + margin) / source.height
      );
    },
    /** How many of the cells walked lie outside the frame, by where each is, not by how far its dot reaches, and how many are drawn. */
    cells() {
      return { outside, drawn };
    },
  };
}

/**
 * One view's cells measured in steps, for a caller that runs them in slices.
 *
 * @param {(read: (view: ViewCells) => void) => void} withCells - gives `read` the view's cells, at each step anew: a view's
 *   arrays are borrowed for one step
 * @param {{x: number, y: number, width: number, height: number}|null} [frame] - fractions of what the pane shows; the cells outside it are counted
 * @returns {Generator<void, ReturnType<typeof createCellsMeasure>, void>}
 */
export function* measureCellsSteps(withCells, frame = null) {
  /** @type {ReturnType<typeof createCellsMeasure>|null} */
  let measure = null;
  for (let from = 0, count = 1; from < count; from += CELLS_A_STEP) {
    if (from > 0) yield;
    withCells((view) => {
      measure ??= createCellsMeasure(view, frame);
      count = view.transparency.length;
      measure.add(view, from, Math.min(count, from + CELLS_A_STEP));
    });
  }
  return /** @type {ReturnType<typeof createCellsMeasure>} */ (measure);
}

/** A rectangle from its corners, inside the viewport and at least a frame's least size. */
function clampedRect01(left, top, right, bottom) {
  const grow = (low, high) => {
    let a = Math.max(0, low);
    let b = Math.min(1, high);
    if (b - a < MIN_NORM_SIZE) {
      const middle = (a + b) / 2;
      a = Math.min(Math.max(0, middle - MIN_NORM_SIZE / 2), 1 - MIN_NORM_SIZE);
      b = a + MIN_NORM_SIZE;
    }
    // The size as the frame's check adds it (`crop.js`: origin + size within
    // 1), never a rounding past the viewport's edge.
    let size = b - a;
    while (a + size > 1) size -= Number.EPSILON;
    return [a, size];
  };
  const [x, width] = grow(left, right);
  const [y, height] = grow(top, bottom);
  return { x, y, width, height };
}

/**
 * The union of several views' cell frames (each in its own viewport's
 * fractions), or null when no view draws a cell.
 *
 * @param {Array<{x: number, y: number, width: number, height: number}|null>} frames
 * @returns {{x: number, y: number, width: number, height: number}|null}
 */
export function unionCellsFrames(frames) {
  const drawn = frames.filter(frame => frame !== null);
  if (drawn.length === 0) return null;
  const left = Math.min(...drawn.map(frame => frame.x));
  const top = Math.min(...drawn.map(frame => frame.y));
  const right = Math.max(...drawn.map(frame => frame.x + frame.width));
  const bottom = Math.max(...drawn.map(frame => frame.y + frame.height));
  return clampedRect01(left, top, right, bottom);
}

/**
 * How far a plot's shape may be from its cells' before the preview says so:
 * 1.5, the cells filling at most two thirds of the plot's other side.
 */
export const SHAPE_FAR = 1.5;

/**
 * Whether the figure's panels are far from the shape of the cells they draw:
 * each panel's source aspect (its pane's, or the frame's) against its cells'
 * (the frame that holds them on that pane, `measureCellsSteps`, in its pane's
 * pixels), and the farthest one's side. A plot takes its pane's shape
 * and the figure fills its width at the height that shape gives
 * (`app/exports/figure/figure-size.js`), so a narrow pane of a wide embedding is a tall
 * figure with the cells in a band: Fit the cells frames them instead.
 * @param {Array<{source: number, cells: number}>} panels - each panel's source
 *   and cells' width / height
 * @returns {{far: boolean, narrower: boolean, ratio: number}} `ratio`: the
 *   farthest panel's source aspect over its cells' (below 1: the plot is
 *   narrower than its cells, the cells in a band across it)
 */
export function panelShapeAgainstCells(panels) {
  let ratio = 1;
  for (const { source, cells } of panels) {
    if (!(source > 0) || !(cells > 0)) throw new ContractError('cells-frame-aspect', 'A panel\'s shape and its cells\' are positive aspects.');
    const each = source / cells;
    if (Math.max(each, 1 / each) > Math.max(ratio, 1 / ratio)) ratio = each;
  }
  return { far: Math.max(ratio, 1 / ratio) >= SHAPE_FAR, narrower: ratio < 1, ratio };
}
