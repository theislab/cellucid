/**
 * The rest after a frame that held the page.
 *
 * On a renderer slower than the display, most browsers hold the page's thread
 * or its next animation frame until a drawn frame is done (Chromium without a
 * GPU for the whole of it; WebKit there draws within the page's own calls).
 * That animation frame then starts late and at once, before the page has been
 * given what waited meanwhile: input, a worker's reply, a timer. Were it drawn
 * too, and the one after it, the page would fall behind the hand for as long
 * as frames are drawn (developer docs 28, "The frame, shaders and sprites").
 *
 * So the animation frame right after one that held the page is run without
 * drawing. It costs one display frame, and the frame after it shows where the
 * hand is by then.
 *
 * Two drawn frames in a row must have held the page, so one stall (an upload,
 * a page busy with other work) rests nothing, and for longer than
 * `HELD_MS`, which a machine that keeps the view moving never reaches.
 *
 * @module rendering/frame-rest
 */

import { INTERACTIVE_FRAME_BUDGET_MS } from './full-detail-frame-cost.js';

/**
 * How long a frame must have held the page to be rested from: longer than a
 * frame that keeps the view moving, and between two and three display frames at
 * 60 Hz, so the clock's jitter decides nothing.
 */
const HELD_MS = 1.25 * INTERACTIVE_FRAME_BUDGET_MS;

export function createFrameRest() {
  // How long the last drawn frame, and the one before it, held the animation frame after it.
  let held = 0;
  let heldBefore = 0;
  let owed = false;
  return Object.freeze({
    /**
     * An animation frame starts, `sinceDrawn` ms after the one before it, where
     * that one drew a frame and armed this one; null where it did not.
     *
     * @param {number|null} sinceDrawn
     */
    frameStarted(sinceDrawn) {
      if (sinceDrawn !== null) {
        heldBefore = held;
        held = sinceDrawn;
      }
      owed = sinceDrawn !== null && Math.min(held, heldBefore) > HELD_MS;
    },
    /** Whether this animation frame is the rest, to be run without drawing. */
    isOwed() {
      return owed;
    },
  });
}
