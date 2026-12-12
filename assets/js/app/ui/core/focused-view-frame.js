/**
 * @fileoverview One coalesced frame that draws what the sidebar shows of the
 * focused view (its counts line, legend counts, filters, highlight summary
 * and view list).
 *
 * A restore visits views one by one (`state/domains/view-list.js`
 * `inEachView`): until it ends the focused view is its cursor, possibly a
 * live view the person removed, and an apply awaits field reads, so a frame
 * comes in between. The frame then waits a frame at a time for the visit's
 * end and draws the person's focus once, never the cursor.
 *
 * @module ui/core/focused-view-frame
 */

import { visitingViews } from '../../state/domains/view-list.js';

/**
 * @param {{requestFrame: (run: () => void) => unknown, cancelFrame: (id: unknown) => void, draw: () => void}} options
 * @returns {{schedule: () => void, end: () => void}} `schedule` asks for the
 *   frame (one at a time); `end` cancels one asked for and asks none again
 */
export function createFocusedViewFrame({ requestFrame, cancelFrame, draw }) {
  let frame = null;
  let ended = false;
  const run = () => {
    frame = null;
    if (ended) return;
    if (visitingViews()) {
      frame = requestFrame(run);
      return;
    }
    draw();
  };
  return Object.freeze({
    schedule() {
      if (ended || frame !== null) return;
      frame = requestFrame(run);
    },
    end() {
      ended = true;
      if (frame !== null) cancelFrame(frame);
      frame = null;
    },
  });
}
