/**
 * Strokes drawn on the plot (`viewer.js` `armStrokes`): armed by the page,
 * each primary press on a pane draws one, which is handed to the page when
 * it is let go.
 *
 * While strokes are armed a primary press on a pane starts a stroke, never a
 * selection gesture and never a camera drag; the wheel, the camera keys, a
 * secondary or middle drag and two fingers move the camera as always, and
 * select mode, the lasso and the other selection tools keep their state and
 * take the next press after the strokes end. A stroke is an open line or a
 * closed region (the lasso's shape), as the page arms it; the pane under the
 * press is captured with its camera (`HighlightTools.capturePaneAt`), so the
 * stroke reads the frame it began on however the view moves meanwhile, and
 * each pane of a grid reads its own projection. The pane's cells are
 * projected while the stroke is drawn, in slices (`ProjectedCells`), and the
 * stroke carries that projection to the page, which asks it what the stroke
 * selects (`StrokeBandHitTest`, `LassoHitTest`, `nearCells`).
 *
 * A stroke whose press never leaves the click slop (`pressSlopPx`) is a click
 * and no stroke: nothing is heard. Its vertices are thinned as the lasso's
 * are (`PATH_VERTEX_STEP_PX`). It is drawn on the selection overlay while it
 * is under way, and one stroke the page keeps (`keep`) stays drawn dimmed
 * beside it; the overlay is chrome over the canvas and is in no figure or
 * picture.
 *
 * Escape during a stroke cancels it (`onCancel`); with none under way it
 * ends the strokes (`onEnd('escape')`). So does a second finger landing, a
 * cancelled pointer, the window losing focus, a release the page never saw,
 * and the pane's cells being replaced (`onCancel`). The strokes end
 * (`onEnd(reason)`, `STROKE_END_REASONS`) when another plot gesture is armed,
 * the dataset is replaced, the person switches select mode or a selection
 * tool, Escape, or the viewer is disposed. One plot gesture is armed at a
 * time (`cell-pick-gesture.js`).
 *
 * This module holds the state of the strokes and of the one under way; the
 * viewer feeds it the presses of its mouse and touch paths.
 *
 * @module rendering/stroke-gesture
 */

import { pressSlopPx } from './cell-pick-gesture.js';
import {
  paneCaptureCells,
  PATH_VERTEX_STEP_PX,
  ProjectedCells,
  SELECTION_SLICE_MS,
} from './selection-gesture-queries.js';
import { onNextMacrotask } from '../utils/yield-macrotask.js';

/** The shapes a stroke takes: an open line, or a closed region. */
const STROKE_MODES = Object.freeze(['line', 'region']);

/** The fewest vertices of a stroke of each mode. */
const FEWEST_VERTICES = Object.freeze({ line: 2, region: 3 });

/**
 * Why strokes ended, as `onEnd` hears it: another plot gesture was armed,
 * the dataset's cells were replaced, the person switched select mode or a
 * selection tool, Escape with no stroke under way, or the viewer was
 * disposed.
 */
const STROKE_END_REASONS = Object.freeze(['replaced', 'dataset', 'tool', 'escape', 'disposed']);

/**
 * A stroke let go on a pane.
 *
 * @typedef {object} Stroke
 * @property {'line'|'region'} mode
 * @property {string} viewId - The pane it was drawn on
 * @property {object} viewport - The pane's rectangle and projection at the press
 * @property {Float32Array} viewMatrix
 * @property {Float32Array} modelMatrix
 * @property {Float32Array} mvpMatrix
 * @property {object} spatialOwner - The cells the pane drew at the press
 * @property {ReadonlyArray<{x: number, y: number}>} points - Canvas-local CSS
 *   pixels in drawing order: at least two for a line, three for a region
 * @property {string} pointerType
 * @property {ProjectedCells} projected - The pane's drawn cells under the
 *   press's camera, as filtered at the release; may still be projecting
 *   (`prepareInSlices`)
 */

/**
 * @typedef {object} StrokeCallbacks
 * @property {'line'|'region'} mode - The shape of the next stroke
 * @property {(stroke: Stroke) => void} onStroke - A stroke was let go
 * @property {() => void} onCancel - The stroke under way was cancelled; the strokes stay armed
 * @property {(reason: string) => void} onEnd - The strokes ended (`STROKE_END_REASONS`)
 */

function requireMode(mode) {
  if (!STROKE_MODES.includes(mode)) {
    throw new RangeError(`"${mode}" is not a stroke's shape (${STROKE_MODES.join(', ')}).`);
  }
  return mode;
}

function requireCallbacks(callbacks) {
  if (callbacks === null || typeof callbacks !== 'object') {
    throw new TypeError('Strokes are armed with their mode, onStroke, onCancel and onEnd.');
  }
  for (const name of ['onStroke', 'onCancel', 'onEnd']) {
    if (typeof callbacks[name] !== 'function') {
      throw new TypeError(`Strokes' ${name} must be a function.`);
    }
  }
  return {
    mode: requireMode(callbacks.mode),
    onStroke: callbacks.onStroke,
    onCancel: callbacks.onCancel,
    onEnd: callbacks.onEnd,
    kept: null,
  };
}

/**
 * @param {object} options
 * @param {(clientX: number, clientY: number) => (import('./selection-gesture-queries.js').PaneCapture|null)} options.capturePane -
 *   The pane under a press, captured; null off every pane
 * @param {(capture: import('./selection-gesture-queries.js').PaneCapture) => ('current'|'refiltered'|'stale')} options.paneStatus
 * @param {(clientX: number, clientY: number) => {x: number, y: number}} options.canvasPoint - Canvas-local CSS pixels
 * @param {(paths: ReadonlyArray<{points: ReadonlyArray<{x: number, y: number}>, closed: boolean, style: 'live'|'kept'}>) => void} options.paint -
 *   Show exactly these paths on the overlay
 * @param {(armed: boolean) => void} options.onArmedChange - Hears the strokes armed and ended
 */
export function createStrokeGesture({ capturePane, paneStatus, canvasPoint, paint, onArmedChange }) {
  for (const [name, value] of Object.entries({ capturePane, paneStatus, canvasPoint, paint, onArmedChange })) {
    if (typeof value !== 'function') throw new TypeError(`A stroke gesture needs ${name}.`);
  }
  /** @type {ReturnType<typeof requireCallbacks>|null} */
  let armed = null;
  /**
   * The stroke under way: its pointer, the press point (client pixels), the
   * farthest it has gone from there, its vertices and its pane.
   * @type {{pointerId: number, pointerType: string, mode: 'line'|'region', pressX: number, pressY: number,
   *   travel: number, points: Array<{x: number, y: number}>, capture: import('./selection-gesture-queries.js').PaneCapture,
   *   projected: ProjectedCells}|null}
   */
  let drawing = null;

  function repaint() {
    /** @type {Array<{points: ReadonlyArray<{x: number, y: number}>, closed: boolean, style: 'live'|'kept'}>} */
    const paths = [];
    const kept = armed?.kept ?? null;
    if (kept !== null) paths.push({ points: kept.points, closed: kept.mode === 'region', style: 'kept' });
    if (drawing !== null) paths.push({ points: drawing.points, closed: drawing.mode === 'region', style: 'live' });
    paint(paths);
  }

  function settle(next) {
    const changed = (armed === null) !== (next === null);
    armed = next;
    drawing = null;
    repaint();
    if (changed) onArmedChange(next !== null);
  }

  /** Project the stroke's pane in slices while it is the stroke under way. */
  function projectWhileDrawn(stroke) {
    if (drawing !== stroke) return;
    if (stroke.projected.prepare(performance.now() + SELECTION_SLICE_MS)) return;
    onNextMacrotask(() => projectWhileDrawn(stroke));
  }

  function projectionOf(capture) {
    return new ProjectedCells(paneCaptureCells(capture));
  }

  function end(reason) {
    if (!STROKE_END_REASONS.includes(reason)) {
      throw new RangeError(`"${reason}" is not why strokes end.`);
    }
    if (armed === null) return;
    const entry = armed;
    settle(null);
    entry.onEnd(reason);
  }

  /** Drop the stroke under way and tell the page; false when none was. */
  function cancelDrawing() {
    if (drawing === null || armed === null) return false;
    const entry = armed;
    drawing = null;
    repaint();
    entry.onCancel();
    return true;
  }

  return {
    /**
     * Arm strokes; strokes armed already end first, hearing `onEnd('replaced')`.
     *
     * @param {StrokeCallbacks} callbacks
     * @returns {{ disarm(): void, setMode(mode: 'line'|'region'): void, keep(stroke: Stroke|null): void }}
     *   `disarm` ends these strokes, if still armed, with no callback;
     *   `setMode` shapes the next stroke; `keep` shows a stroke dimmed until
     *   another is kept, null, or the strokes end.
     */
    arm(callbacks) {
      const entry = requireCallbacks(callbacks);
      const previous = armed;
      settle(entry);
      if (previous !== null) previous.onEnd('replaced');
      return {
        disarm() {
          if (armed === entry) settle(null);
        },
        setMode(mode) {
          entry.mode = requireMode(mode);
        },
        keep(stroke) {
          if (stroke !== null && (!Array.isArray(stroke?.points) || !STROKE_MODES.includes(stroke.mode))) {
            throw new TypeError('Only a stroke, or null, is kept on the plot.');
          }
          entry.kept = stroke;
          if (armed === entry) repaint();
        },
      };
    },

    /** Whether strokes are armed. */
    isArmed() {
      return armed !== null;
    },

    /** Whether a stroke is under way. */
    isDrawing() {
      return drawing !== null;
    },

    /**
     * End the armed strokes, if any, for `reason` (`STROKE_END_REASONS`); a
     * stroke under way goes with them.
     *
     * @param {string} reason
     */
    end,

    /**
     * A primary press of the plot (a mouse's primary button, the first finger
     * or pen): starts a stroke when strokes are armed and the press is on a
     * pane.
     *
     * @param {{pointerId: number, pointerType: string, clientX: number, clientY: number}} pointer
     * @returns {boolean} Whether the press is the stroke's
     */
    press({ pointerId, pointerType, clientX, clientY }) {
      if (armed === null || drawing !== null) return false;
      const capture = capturePane(clientX, clientY);
      if (capture === null) return false;
      const stroke = {
        pointerId,
        pointerType,
        mode: armed.mode,
        pressX: clientX,
        pressY: clientY,
        travel: 0,
        points: [canvasPoint(clientX, clientY)],
        capture,
        projected: projectionOf(capture),
      };
      drawing = stroke;
      projectWhileDrawn(stroke);
      repaint();
      return true;
    },

    /**
     * The pointer of the stroke moved: a vertex when it went far enough
     * from the last.
     *
     * @param {number} pointerId
     * @param {number} clientX
     * @param {number} clientY
     * @returns {boolean} Whether it was the stroke's pointer
     */
    move(pointerId, clientX, clientY) {
      const stroke = drawing;
      if (stroke === null || stroke.pointerId !== pointerId) return false;
      if (paneStatus(stroke.capture) === 'stale') {
        cancelDrawing();
        return true;
      }
      const distance = Math.hypot(clientX - stroke.pressX, clientY - stroke.pressY);
      if (distance > stroke.travel) stroke.travel = distance;
      const point = canvasPoint(clientX, clientY);
      const last = stroke.points[stroke.points.length - 1];
      if (Math.hypot(point.x - last.x, point.y - last.y) >= PATH_VERTEX_STEP_PX) {
        stroke.points.push(point);
        repaint();
      }
      return true;
    },

    /**
     * The pointer of the stroke was let go at (clientX, clientY): the
     * stroke is handed to the page, unless it was a click, too short for
     * its shape, or its pane's cells went meanwhile.
     *
     * @param {number} pointerId
     * @param {number} clientX
     * @param {number} clientY
     * @returns {boolean} Whether it was the stroke's pointer
     */
    release(pointerId, clientX, clientY) {
      const stroke = drawing;
      if (stroke === null || stroke.pointerId !== pointerId) return false;
      const entry = armed;
      const distance = Math.hypot(clientX - stroke.pressX, clientY - stroke.pressY);
      if (distance > stroke.travel) stroke.travel = distance;
      const point = canvasPoint(clientX, clientY);
      const last = stroke.points[stroke.points.length - 1];
      if (Math.hypot(point.x - last.x, point.y - last.y) >= PATH_VERTEX_STEP_PX) stroke.points.push(point);
      const status = paneStatus(stroke.capture);
      if (status === 'stale') {
        cancelDrawing();
        return true;
      }
      drawing = null;
      repaint();
      if (stroke.travel <= pressSlopPx(stroke.pointerType) || stroke.points.length < FEWEST_VERTICES[stroke.mode]) {
        return true;
      }
      const capture = stroke.capture;
      /** @type {Stroke} */
      const delivered = Object.freeze({
        mode: stroke.mode,
        viewId: capture.viewId,
        viewport: capture.viewport,
        viewMatrix: capture.viewMatrix,
        modelMatrix: capture.modelMatrix,
        mvpMatrix: capture.mvpMatrix,
        spatialOwner: capture.spatialOwner,
        points: Object.freeze(stroke.points.map(vertex => Object.freeze({ x: vertex.x, y: vertex.y }))),
        pointerType: stroke.pointerType,
        // A filter changed under the stroke: its cells are projected again,
        // under the press's camera, as filtered now.
        projected: status === 'refiltered' ? projectionOf(capture) : stroke.projected,
      });
      entry.onStroke(delivered);
      return true;
    },

    /**
     * Cancel the stroke under way (a second finger, a cancelled pointer, the
     * window's focus lost, a release the page never saw): `onCancel`.
     *
     * @returns {boolean} Whether a stroke was under way
     */
    abandon() {
      return cancelDrawing();
    },

    /**
     * Escape: cancels the stroke under way, else ends the strokes
     * (`onEnd('escape')`).
     *
     * @returns {boolean} Whether Escape did something
     */
    escape() {
      if (cancelDrawing()) return true;
      if (armed === null) return false;
      end('escape');
      return true;
    },
  };
}
