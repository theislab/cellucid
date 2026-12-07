/**
 * Observing whether the viewer draws.
 *
 * The viewer draws only after something can have changed, plus a settle
 * window (`FRAME_SETTLE_MIN_FRAMES` frames, in
 * `rendering/viewer.js`). These helpers count the draw calls it issues so a
 * spec can prove a scene goes quiet, and that a mutation draws it again.
 * A draw call is one of the context's own or one of `WEBGL_multi_draw`'s:
 * a frustum-culled or level-of-detail frame draws its cells' ranges in one
 * multi-draw call where the engine has the extension (Chromium, Safari), and
 * a counter of the context's calls alone sees no cell drawn there.
 */

// Once the viewer reports its scene settled, a whole observation window of
// this length must pass without a single draw call.
export const QUIET_WINDOW_MS = 500;

/**
 * Count draw calls over an observation window: `milliseconds` of wall-clock
 * time, or — after a mutation — the next two animation frames. The mutation
 * arms the viewer's frame callback before this helper requests its own, so
 * the viewer's runs first; two frames therefore contain the frame the
 * mutation invalidated however slowly a loaded runner produces frames.
 */
export async function countDrawsDuring(page, milliseconds, { mutate = false } = {}) {
  return countDraws(page, { duration: milliseconds, mutate });
}

/**
 * Count the viewer's draw calls from now on, across polls: `count()` reads
 * the total so far, `stop()` stops counting.
 *
 * A pulse paced to a slow renderer (`rendering/ambient-frame-pacing.js`)
 * draws one frame and then leaves the main thread free for as long, so a
 * window of a few animation frames can fall between two pulse frames: an
 * observation that starts after a pulse frame is already in its wait.
 * Polling a running count sees every frame the pulse draws, however far
 * apart.
 */
export async function watchDraws(page) {
  await page.evaluate(() => {
    if (window.__drawWatch !== undefined) throw new Error('Draws are already watched.');
    const gl = window._cellucidViewer.getGLContext();
    const multiDraw = gl.getExtension('WEBGL_multi_draw');
    const watch = window.__drawWatch = {
      count: 0,
      counted: [
        ...['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced'].map(name => [gl, name]),
        ...(multiDraw === null ? [] : ['multiDrawArraysWEBGL', 'multiDrawElementsWEBGL', 'multiDrawArraysInstancedWEBGL', 'multiDrawElementsInstancedWEBGL'].map(name => [multiDraw, name])),
      ],
    };
    for (const [owner, name] of watch.counted) {
      const original = owner[name];
      owner[name] = function watchedDraw(...args) {
        watch.count += 1;
        return Reflect.apply(original, this, args);
      };
    }
  });
  return Object.freeze({
    count: () => page.evaluate(() => window.__drawWatch.count),
    stop: () => page.evaluate(() => {
      for (const [owner, name] of window.__drawWatch.counted) delete owner[name];
      delete window.__drawWatch;
    }),
  });
}

/**
 * 'quiet' once the scene has settled and stays quiet; otherwise why not, so a
 * poll that times out names the cause. Use as
 * `await expect.poll(() => sceneQuietness(page)).toBe('quiet')`.
 *
 * Settled is the frame loop's own stop condition
 * (`getFrameScheduleState().settled`): nothing has started a settle window and
 * the last one has run out, frames included. A wall-clock window without a
 * draw is not proof of that: a renderer that takes longer per frame than the
 * window draws nothing in it while still owing settle frames, and those frames
 * then land in whatever the test measures next. The window that follows
 * proves the settled scene really stays undrawn.
 */
export async function sceneQuietness(page) {
  const state = await page.evaluate(
    () => window._cellucidViewer.getFrameScheduleState(),
  );
  if (!state.settled) return `settling: ${JSON.stringify(state)}`;
  const draws = await countDrawsDuring(page, QUIET_WINDOW_MS);
  return draws === 0 ? 'quiet' : `drew ${draws} times after settling`;
}

/**
 * Hold the page's animation frames, as a busy page's long frame does: from
 * the return on, no animation-frame callback runs (the viewer's draw and the
 * work queued for its frames, `rendering/frame-phases.js`, ask for theirs by
 * `requestAnimationFrame` like any other) until `release()`, which runs every
 * one held in the next frame. Input still arrives meanwhile, so a gesture made
 * while frames are held reaches the page before any frame runs its moves. The
 * frame asked before the hold runs first; the hold starts after it.
 *
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<{release: () => Promise<void>}>}
 */
export async function holdFrames(page) {
  await page.evaluate(async () => {
    if (window.__framesHeld !== undefined) throw new Error('Frames are already held.');
    const request = window.requestAnimationFrame;
    const cancel = window.cancelAnimationFrame;
    // Negative ids: never one the browser gives.
    let nextId = -1;
    const held = new Map();
    window.requestAnimationFrame = callback => {
      const id = nextId--;
      held.set(id, callback);
      return id;
    };
    window.cancelAnimationFrame = id => {
      if (!held.delete(id)) cancel.call(window, id);
    };
    window.__framesHeld = () => {
      window.requestAnimationFrame = request;
      window.cancelAnimationFrame = cancel;
      delete window.__framesHeld;
      const callbacks = [...held.values()];
      held.clear();
      return new Promise(resolve => request.call(window, time => {
        for (const callback of callbacks) callback(time);
        resolve();
      }));
    };
    // Two frames of the browser's own: every callback asked before the hold has run.
    await new Promise(resolve => request.call(window, () => request.call(window, resolve)));
  });
  return Object.freeze({ release: () => page.evaluate(() => window.__framesHeld()) });
}

async function countDraws(page, { duration, mutate }) {
  return page.evaluate(async ({ duration, mutate: applyMutation }) => {
    const viewer = window._cellucidViewer;
    const gl = viewer.getGLContext();
    let draws = 0;
    const multiDraw = gl.getExtension('WEBGL_multi_draw');
    const counted = [
      ...['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced'].map(name => [gl, name]),
      ...(multiDraw === null ? [] : ['multiDrawArraysWEBGL', 'multiDrawElementsWEBGL', 'multiDrawArraysInstancedWEBGL', 'multiDrawElementsInstancedWEBGL'].map(name => [multiDraw, name])),
    ];
    for (const [owner, name] of counted) {
      const original = owner[name];
      owner[name] = function countedDraw(...args) {
        draws += 1;
        return Reflect.apply(original, this, args);
      };
    }
    try {
      if (applyMutation) viewer.setPointSize(3);
      if (applyMutation) {
        await new Promise(resolve => {
          let remaining = 2;
          const step = () => {
            remaining -= 1;
            if (remaining <= 0) resolve();
            else requestAnimationFrame(step);
          };
          requestAnimationFrame(step);
        });
      } else {
        await new Promise(resolve => setTimeout(resolve, duration));
      }
    } finally {
      for (const [owner, name] of counted) delete owner[name];
    }
    return draws;
  }, { duration, mutate });
}
