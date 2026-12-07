/**
 * The pick of one cell on the plot (`viewer.js` `armCellPick`): armed by the
 * page, taken by the next click on a cell.
 *
 * While a pick is armed, a press on the plot is a camera press: the viewer
 * hands it to no selection tool (select mode, the lasso, proximity and k-NN
 * keep their state and take the next press after the pick ends), and a drag
 * rotates or pans as always, so the person can turn the view to find the
 * cell. A press released within the slop of where it went down is a click,
 * and the cell drawn under the release is offered to the page (`onPick`);
 * a drag picks nothing and the pick stays armed. A click on no cell is a miss
 * (`onMiss`), still armed. A mouse is precise to a few pixels; a finger or a
 * pen covers more and wobbles while held, so its slop is the cell card's
 * touch-hold slop (`app/ui/modules/cell-info.js`).
 *
 * This module holds the state of the pick and of its press; the viewer feeds
 * it the presses of its mouse and touch paths and finds the cell
 * (`pickCellRecordAtScreen`). One plot gesture is armed at a time, a pick or
 * strokes (`stroke-gesture.js`): arming either ends the one armed
 * (`onEnd('replaced')`).
 *
 * @module rendering/cell-pick-gesture
 */

/** CSS pixels a mouse may move between press and release for a click. */
export const PICK_CLICK_SLOP_PX = 4;
/** CSS pixels a finger or a pen may move between press and release for a tap. */
export const PICK_TAP_SLOP_PX = 8;

/**
 * The farthest a press of `pointerType` may go and still be a click (a tap):
 * the slop of every gesture armed on the plot.
 *
 * @param {string} pointerType - A PointerEvent's `pointerType`
 * @returns {number} CSS pixels
 */
export function pressSlopPx(pointerType) {
  return pointerType === 'mouse' ? PICK_CLICK_SLOP_PX : PICK_TAP_SLOP_PX;
}

/**
 * Why a pick ended without a cell, as `onEnd` hears it: another pick was
 * armed, the dataset's cells were replaced, the person switched select mode
 * or a selection tool (they chose another use of the plot), or the viewer
 * was disposed.
 */
const CELL_PICK_END_REASONS = Object.freeze(['replaced', 'dataset', 'tool', 'disposed']);

/**
 * @typedef {object} CellPickCallbacks
 * @property {(record: {viewId: string, cellIndex: number}) => boolean} onPick - A click
 *   found a cell (its open position, in the pane clicked): true takes it and
 *   ends the pick; false refuses it and the pick stays armed.
 * @property {() => void} onMiss - A click found no cell; the pick stays armed.
 * @property {(reason: string) => void} onEnd - The pick ended without a cell
 *   (`CELL_PICK_END_REASONS`).
 */

function requireCallbacks(callbacks) {
  if (callbacks === null || typeof callbacks !== 'object') {
    throw new TypeError('A cell pick is armed with its onPick, onMiss and onEnd.');
  }
  for (const name of ['onPick', 'onMiss', 'onEnd']) {
    if (typeof callbacks[name] !== 'function') {
      throw new TypeError(`A cell pick's ${name} must be a function.`);
    }
  }
  return { onPick: callbacks.onPick, onMiss: callbacks.onMiss, onEnd: callbacks.onEnd };
}

/**
 * @param {{ onArmedChange: (armed: boolean) => void }} options - Hears the
 *   pick armed and ended (the viewer shows it on the canvas).
 */
export function createCellPickGesture({ onArmedChange }) {
  if (typeof onArmedChange !== 'function') {
    throw new TypeError('A cell pick gesture needs onArmedChange.');
  }
  /** @type {ReturnType<typeof requireCallbacks>|null} */
  let armed = null;
  /**
   * The press under way while armed: where it went down, how far it has
   * moved at most since, and its slop. Under a pointer lock the pointer does
   * not move on the screen: the travel is summed from the mouse's movements.
   * @type {{pointerId: number, x: number, y: number, slop: number, travel: number,
   *   locked: boolean, lockedX: number, lockedY: number}|null}
   */
  let press = null;

  function settle(next) {
    const changed = (armed === null) !== (next === null);
    armed = next;
    press = null;
    if (changed) onArmedChange(next !== null);
  }

  function travelTo(current, x, y) {
    const distance = Math.hypot(x - current.x, y - current.y);
    if (distance > current.travel) current.travel = distance;
  }

  return {
    /**
     * Arm a pick; an armed one ends first, hearing `onEnd('replaced')`.
     *
     * @param {CellPickCallbacks} callbacks
     * @returns {{ disarm(): void }} Ends this pick, if it is still armed, with no callback.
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
      };
    },

    /** Whether a pick is armed. */
    isArmed() {
      return armed !== null;
    },

    /**
     * End the armed pick, if any, for `reason` (`CELL_PICK_END_REASONS`).
     *
     * @param {string} reason
     */
    end(reason) {
      if (!CELL_PICK_END_REASONS.includes(reason)) {
        throw new RangeError(`"${reason}" is not why a cell pick ends.`);
      }
      if (armed === null) return;
      const entry = armed;
      settle(null);
      entry.onEnd(reason);
    },

    /**
     * A press of the plot while armed: a primary mouse button, or the first
     * finger or pen. Ignored when no pick is armed.
     *
     * @param {{pointerId: number, pointerType: string, x: number, y: number, locked: boolean}} pointer
     */
    press({ pointerId, pointerType, x, y, locked }) {
      if (armed === null) return;
      press = {
        pointerId,
        x,
        y,
        slop: pressSlopPx(pointerType),
        travel: 0,
        locked,
        lockedX: 0,
        lockedY: 0,
      };
    },

    /** The press stops being a click (a second finger turned it into a pinch, a cancel). */
    abandonPress() {
      press = null;
    },

    /**
     * The pointer of the press moved.
     *
     * @param {number} pointerId
     * @param {number} x
     * @param {number} y
     * @param {number} movementX - Under a pointer lock: the mouse's movement
     * @param {number} movementY
     */
    move(pointerId, x, y, movementX, movementY) {
      const current = press;
      if (current === null || current.pointerId !== pointerId) return;
      if (current.locked) {
        current.lockedX += movementX;
        current.lockedY += movementY;
        const distance = Math.hypot(current.lockedX, current.lockedY);
        if (distance > current.travel) current.travel = distance;
      } else {
        travelTo(current, x, y);
      }
    },

    /**
     * The pointer of the press was let go at (x, y): whether that was a
     * click of the armed pick (the press never left its slop).
     *
     * @param {number} pointerId
     * @param {number} x
     * @param {number} y
     * @returns {boolean}
     */
    release(pointerId, x, y) {
      const current = press;
      if (current === null || current.pointerId !== pointerId) return false;
      press = null;
      if (!current.locked) travelTo(current, x, y);
      return armed !== null && current.travel <= current.slop;
    },

    /**
     * What a click found: the cell drawn under it, or null.
     *
     * @param {{viewId: string, cellIndex: number}|null} record
     */
    take(record) {
      const entry = armed;
      if (entry === null) return;
      if (record === null) {
        entry.onMiss();
        return;
      }
      const taken = entry.onPick({ viewId: record.viewId, cellIndex: record.cellIndex });
      if (taken === true && armed === entry) settle(null);
    },
  };
}
