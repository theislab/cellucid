/**
 * A change of what the views show that takes several turns, and what takes a
 * view whole: the one place they meet, so no figure is ever drawn of one
 * state's cells in the frame of another.
 *
 * A section turned over is read again before it is drawn again; a computed
 * embedding replaced, a data mapping applied, a state put back and the open
 * cells grown change one part of the views after another. Between two of
 * those steps the state says what is to be shown while a view still draws
 * what was.
 *
 * - **A change** (`beginViewsChange`) lasts from before its first step until
 *   its last, or until what it changed is back. Changes overlap and hold one
 *   another; each ends its own. A change never waits for what takes the views.
 * - **What takes the views whole** (`takeViewsWhole`: a figure, its preview, a
 *   picture of the screen) takes them in one turn, once no change is under
 *   way: as they are after it, or, undone, as they were before it. What it has to
 *   read first (`viewsSteady`, `viewsChangesBegun`) it reads again when a change
 *   began meanwhile.
 * - **The plot's graphics away** (`rendering/graphics-return.js`): the images
 *   and the smoke cloud a view shows are not there to be taken, so what takes
 *   the views waits for them too. Known not to come back, they are waited for
 *   no more: the cells can still be drawn, and what only those graphics draw
 *   says that it cannot.
 *
 * @module state/managers/views-change
 */

import { graphicsBack } from '../../../rendering/graphics-return.js';
import { awaitWithSignal, throwIfAborted } from '../../../utils/abort.js';
import { promiseWithResolvers } from '../../../utils/promise-resolvers.js';

/** The changes under way, each by what resolves as it ends. @type {Set<Promise<void>>} */
const underWay = new Set();
let begun = 0;
/** The wait for graphics that ended with none. @type {Promise<void>|null} */
let gone = null;

/**
 * Begin a change of what the views show.
 *
 * @returns {() => void} It has ended: every view shows it whole, or what it showed before
 */
export function beginViewsChange() {
  const { promise, resolve } = promiseWithResolvers();
  underWay.add(promise);
  begun += 1;
  return () => {
    underWay.delete(promise);
    resolve();
  };
}

/** How many changes have begun: another number later says that one began in between. */
export function viewsChangesBegun() {
  return begun;
}

/**
 * Null while every view is whole; else a promise that resolves once the
 * changes under way now have ended, or the graphics are back. Asked again
 * then: another may have begun.
 *
 * @returns {Promise<void>|null}
 */
export function viewsSteady() {
  if (underWay.size > 0) return Promise.all(underWay).then(() => {});
  const back = graphicsBack();
  if (back === null || back === gone) return null;
  return back.catch(() => { gone = back; });
}

/**
 * Take the views in the first turn every one of them is whole: `take` reads
 * what it needs of them before it waits for anything.
 *
 * @template T
 * @param {() => T} take
 * @param {AbortSignal|null} [signal] - Stops the wait
 * @returns {Promise<Awaited<T>>}
 */
export async function takeViewsWhole(take, signal = null) {
  for (let steady = viewsSteady(); steady !== null; steady = viewsSteady()) await awaitWithSignal(steady, signal);
  throwIfAborted(signal);
  return await take();
}
