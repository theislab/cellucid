/**
 * The plot's graphics away and back: the one place that says whether a
 * change can be shown now.
 *
 * A browser may take the WebGL context away (its graphics process reset,
 * memory short) and give it back a moment later. The viewer refuses every
 * call that changes the plot meanwhile (`viewer/renderer-facade.js`), so
 * what changes it over several turns -- an action about to begin, the steps
 * of a data mapping, a dataset published, the open cells resized, a value of
 * the history put back -- waits here before each step: begun, it would be
 * refused half way and undone.
 *
 * The session captured at the loss (`app/graphics-reset-session.js`) reads
 * only what the page holds: it never waits here.
 *
 * @module rendering/graphics-return
 */

import { awaitWithSignal } from '../utils/abort.js';
import { promiseWithResolvers } from '../utils/promise-resolvers.js';
import { contextLostError } from './gl-errors.js';

/** The graphics of the viewer the page shows (`followGraphics`), or null before there is one. */
let followed = null;

/**
 * Follow a viewer's graphics: the viewer the page shows from now on.
 *
 * `isContextLost` asks the context itself: it is lost some time before its
 * `webglcontextlost` event arrives, and what begins in between waits too.
 *
 * @param {() => boolean} isContextLost
 * @returns {{back: () => void, gone: () => void, end: () => void}} What the
 *   viewer says next: `back`, once everything is made again and can be
 *   changed; `gone`, for good; `end`, the viewer was disposed of
 */
export function followGraphics(isContextLost) {
  const own = { isContextLost, away: null };
  followed = own;
  const gone = () => {
    // Asked for by nobody yet, it is still what the next one asking hears.
    awayOf(own).reject(contextLostError('The plot'));
  };
  return {
    back() {
      own.away?.resolve();
      own.away = null;
    },
    gone,
    end() {
      if (own.away !== null) gone();
      if (followed === own) followed = null;
    },
  };
}

function awayOf(own) {
  if (own.away === null) {
    own.away = promiseWithResolvers();
    // Nobody may be waiting when the graphics are gone for good.
    own.away.promise.catch(() => {});
  }
  return own.away;
}

/**
 * Null while the plot can be changed; else a promise that resolves once its
 * graphics are back, and rejects (`webgl-context-lost`) once they are known
 * not to come back.
 *
 * @returns {Promise<void>|null}
 */
export function graphicsBack() {
  if (followed === null || (followed.away === null && !followed.isContextLost())) return null;
  return awayOf(followed).promise;
}

/**
 * Resolves in the turn the plot can be changed: at once while its graphics
 * are here.
 *
 * @param {AbortSignal|null} [signal] - Stops the wait
 * @returns {Promise<void>}
 */
export async function untilGraphicsBack(signal = null) {
  for (let back = graphicsBack(); back !== null; back = graphicsBack()) await awaitWithSignal(back, signal);
}

/**
 * What `draw` draws with the plot's graphics and reads back: in this turn
 * while they are here, and again, once they are back, when the browser took
 * them away under it. What a reset makes of a call under way is no failure of
 * its own.
 *
 * @template T
 * @param {() => T} draw - Draws the same thing each time it is asked
 * @param {AbortSignal|null} [signal] - Stops the wait
 * @returns {Promise<Awaited<T>>} Rejects (`webgl-context-lost`) once the graphics are known not to come back
 */
export async function drawnWithGraphics(draw, signal = null) {
  for (;;) {
    if (graphicsBack() !== null) await untilGraphicsBack(signal);
    try {
      return await draw();
    } catch (error) {
      if (error?.code !== 'webgl-context-lost' && graphicsBack() === null) throw error;
    }
  }
}
