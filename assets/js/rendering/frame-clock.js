/**
 * The frame loop's clock: how far each drawn frame advances what moves with
 * time.
 *
 * A drawn frame advances everything by the time since the frame before. When
 * the loop had stopped (its last animation frame found nothing to draw), there
 * is no frame before: the frame counts from when it was asked for, the change
 * that started what it draws (a wheel turn, a key press, a toggled grid, a
 * landed bake). Counted from the last frame before the stop instead, the first
 * frame after a second of stillness moved a zoom nine tenths of the way at
 * once and started a fade three quarters through. A loop the ambient pacer
 * holds has not stopped: an animation still runs, and its next frame counts
 * from the frame before.
 *
 * - **Camera motion** (inertia, held keys, free-fly, the zoom's easing, the
 *   velocity particles, projectiles) advances by that time, at most
 *   `maxMotionSeconds`. Every integrator is exact for any step, so a slow
 *   frame moves the camera by its real duration; only a stall longer than the
 *   cap (a background tab, a debugger pause) is cut short, so the camera never
 *   leaps on resume.
 * - **A transition** (the grid's, the studio's and a backdrop look's fade,
 *   the studio surface's crossfade) advances by that time with no cap: it
 *   lasts its duration on any renderer. Advanced by the capped step instead,
 *   it lasts a count of frames wherever a frame takes longer than the cap,
 *   each of them as slow as the renderer (28_decisions_rendering_layers.md).
 *
 * Times are `performance.now()` milliseconds; steps are seconds.
 */

/**
 * @param {{ maxMotionSeconds: number, now?: () => number }} options
 */
export function createFrameClock({ maxMotionSeconds, now = () => performance.now() }) {
  let lastFrameAt = now();
  // Whether the loop stopped after the last frame: its last animation frame
  // found nothing to draw.
  let loopStopped = false;
  // When the armed animation frame was asked for, and when the one that runs
  // now was (`callbackStarted` moves the one to the other, before the
  // running frame arms the next).
  let armedAt = -Infinity;
  let runningAskedAt = -Infinity;
  // One record, written by each drawn frame: the frame loop allocates nothing.
  const step = { motionSeconds: 0, transitionSeconds: 0 };
  return Object.freeze({
    /** The loop was armed at `at`: the next animation frame was asked for then. */
    asked(at) {
      armedAt = at;
    },
    /** The armed animation frame runs: first in its callback. */
    callbackStarted() {
      runningAskedAt = armedAt;
    },
    /** The running animation frame, at `at`, found nothing to draw: the loop stops. */
    stopped(at) {
      lastFrameAt = at;
      loopStopped = true;
    },
    /**
     * The running animation frame draws, at `at`: the seconds it advances
     * camera motion and transitions by. The record is the clock's own,
     * rewritten by the next frame.
     */
    drawn(at) {
      const from = loopStopped ? Math.max(lastFrameAt, runningAskedAt) : lastFrameAt;
      const seconds = Math.max(0, at - from) / 1000;
      step.motionSeconds = Math.min(maxMotionSeconds, Math.max(0.001, seconds));
      step.transitionSeconds = seconds;
      lastFrameAt = at;
      loopStopped = false;
      return step;
    },
  });
}
