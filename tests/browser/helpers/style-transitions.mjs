/**
 * Waiting for CSS transitions and animations to finish.
 *
 * A fixed wait is not their end. A transition starts on the first frame after
 * the style change that triggers it, and where frames are seconds apart (a
 * software renderer drawing the plot on a hosted runner) a timer can run out
 * before that frame: the element is then read at its starting value.
 */

/**
 * Resolve once no finite CSS transition or animation on a rendered element is
 * still running, so computed styles and client rectangles are final rather
 * than in flight.
 *
 * `getAnimations()` flushes pending style first, which is what starts a
 * transition for a style change made just before this call. Each check comes
 * after a frame: in WebKit a transition whose time is up between two frames is
 * no longer running, while its element keeps the last frame's value until the
 * next one. The check repeats on every frame rather than awaiting `finished`:
 * a transition that is canceled or superseded mid-flight is no longer running,
 * but engines do not reliably settle its `finished` promise. Elements that are
 * not rendered are skipped, because Firefox leaves their transitions pending (running,
 * with no start time) until they are shown: those inside a closed accordion,
 * and those whose content an ancestor's `content-visibility: auto` skips (a
 * long legend's rows scrolled out of view), which plain `checkVisibility()`
 * counts as visible and `contentVisibilityAuto` does not. A caller that reads
 * such an element brings it into view first. Infinite animations (spinners)
 * never settle; a paused one does not move.
 */
export async function settleStyleTransitions(page) {
  await page.evaluate(async () => {
    const inFlight = () => document.getAnimations().some(animation => (
      animation.playState === 'running' &&
      Number.isFinite(animation.effect?.getComputedTiming().endTime) &&
      animation.effect?.target?.checkVisibility({ contentVisibilityAuto: true }) === true
    ));
    do {
      await new Promise(resolve => requestAnimationFrame(resolve));
    } while (inFlight());
  });
}
