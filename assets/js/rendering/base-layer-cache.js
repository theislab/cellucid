/**
 * @module rendering/base-layer-cache
 *
 * The base layer of a pane, kept while only what lies over it moves.
 *
 * A pane's frame is two parts in a fixed order (`pane-layers.js`): the
 * **base** (backdrop, grid, every point) and what is drawn over it (the
 * highlights, and every layer above them: the neighbor edges, the overlays,
 * the centroids, the projectiles, the orbit anchor). In Full quality the
 * highlights pulse, a vector field flows and projectiles fly for as long as
 * they are shown, over cells that stand still: drawing the whole pane again
 * for every such frame, every point of the dataset included, would change
 * only the second part.
 *
 * So while one of them moves, the base is drawn into a framebuffer of this
 * module (`base`) instead of the canvas, and kept. Every frame then copies the
 * base, color and depth, into a second framebuffer (`work`), draws the upper
 * layer there, against the base's depth exactly as it would have against the
 * canvas, and copies the color onto the canvas. A frame that moves nothing in
 * the base skips it: its cost is what moves, two copies of the pane and the
 * small upper passes, not the dataset. A base that changes frame after frame
 * (the camera turns, a fade runs) is not kept: the pane is drawn directly,
 * without the copies, until it stands still (`viewer.js`, baseIsAsLastDrawn).
 *
 * The output is the frame drawn directly, pixel for pixel: both framebuffers
 * have the default framebuffer's color format (RGBA8) and its depth format
 * (`DEPTH_BITS` of the drawing buffer), so every pass writes and tests the same
 * bits it would there, and a blit between framebuffers of identical formats is
 * an exact copy. A drawing buffer whose depth format this cannot match (no
 * depth, or bits other than 16 or 24) is drawn directly.
 *
 * Both framebuffers are made when a base is first kept and again when the
 * drawing buffer changes size, inside the frame that draws into them, so
 * making them asks the context nothing synchronously: their completeness is
 * checked once the GPU has run that frame (`deferFramebufferCheck`, the reason
 * at `scene-msaa-target.js`). A pair found incomplete then is released, every
 * pane is drawn directly at that size, and the frame is drawn again.
 *
 * Multisampled frames (antialiasing on, `scene-msaa-target.js`) keep no base
 * here: WebGL2 cannot copy a multisampled buffer into another one (a blit
 * into a multisampled framebuffer is an error, and there are no multisampled
 * textures), and a resolved copy would change the edges the highlights blend
 * against. For the pulse they keep the scene target's own samples instead and
 * draw again only under the rings (`pulse-sample-mask.js`); a flow or a
 * projectile moves over any sample, and its frames are drawn whole.
 */

import { deferFramebufferCheck } from './gl-errors.js';

/** The depth renderbuffer format matching a drawing buffer of `bits` depth bits, or 0. */
function depthFormatOf(gl, bits) {
  if (bits === 24) return gl.DEPTH_COMPONENT24;
  if (bits === 16) return gl.DEPTH_COMPONENT16;
  return 0;
}

/**
 * @param {WebGL2RenderingContext} gl
 * @param {{ depthBits: number }} drawingBuffer - `depthBits`: the default
 *   framebuffer's depth bits, read once while it is bound
 */
export function createBaseLayerCache(gl, { depthBits }) {
  const depthFormat = depthFormatOf(gl, depthBits);
  let width = 0;
  let height = 0;
  let base = null;
  let work = null;
  let lost = false;
  // The size a pair was found incomplete at: every pane is drawn directly
  // there, and a pair is made again only at another size.
  let refusedWidth = 0;
  let refusedHeight = 0;
  const checkOwner = Object.freeze({ owner: 'base layer cache' });

  function createTarget() {
    const framebuffer = gl.createFramebuffer();
    const color = gl.createRenderbuffer();
    const depth = gl.createRenderbuffer();
    // A context that cannot give out another object answers null, and a null
    // framebuffer binds the canvas's own.
    if (framebuffer === null || color === null || depth === null) {
      if (framebuffer !== null) gl.deleteFramebuffer(framebuffer);
      if (color !== null) gl.deleteRenderbuffer(color);
      if (depth !== null) gl.deleteRenderbuffer(depth);
      throw new Error('The framebuffer of the kept base layer could not be created.');
    }
    gl.bindRenderbuffer(gl.RENDERBUFFER, color);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.RGBA8, width, height);
    gl.bindRenderbuffer(gl.RENDERBUFFER, depth);
    gl.renderbufferStorage(gl.RENDERBUFFER, depthFormat, width, height);
    gl.bindRenderbuffer(gl.RENDERBUFFER, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, color);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { framebuffer, color, depth };
  }

  /** Check `target` once the GPU has run the frame that made it. */
  function checkLater(target, label) {
    const madeWidth = width;
    const madeHeight = height;
    deferFramebufferCheck(gl, {
      label: `The base layer's ${label} framebuffer at ${madeWidth}×${madeHeight}`,
      owner: checkOwner,
      framebuffers: () => (!lost && (base === target || work === target) ? [target.framebuffer] : []),
      onError(error) {
        if (lost) return;
        release();
        refusedWidth = madeWidth;
        refusedHeight = madeHeight;
        console.warn('[BaseLayerCache] Every pane is drawn directly:', error);
      },
    });
  }

  function deleteTarget(target) {
    if (target === null || lost) return;
    gl.deleteFramebuffer(target.framebuffer);
    gl.deleteRenderbuffer(target.color);
    gl.deleteRenderbuffer(target.depth);
  }

  function release() {
    deleteTarget(base);
    deleteTarget(work);
    base = null;
    work = null;
    width = 0;
    height = 0;
  }

  function copy(from, to, x, y, w, h, mask) {
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, from);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, to);
    gl.blitFramebuffer(x, y, x + w, y + h, x, y, x + w, y + h, mask, gl.NEAREST);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
  }

  return Object.freeze({
    /**
     * Have both framebuffers at the drawing buffer's size. False when they
     * cannot be (the frame is then drawn directly).
     */
    ensure(nextWidth, nextHeight) {
      if (depthFormat === 0 || lost || nextWidth <= 0 || nextHeight <= 0) return false;
      if (base !== null && width === nextWidth && height === nextHeight) return true;
      if (nextWidth === refusedWidth && nextHeight === refusedHeight) return false;
      release();
      width = nextWidth;
      height = nextHeight;
      try {
        base = createTarget();
        work = createTarget();
      } catch (error) {
        release();
        console.warn('[BaseLayerCache] Every pane is drawn directly:', error);
        return false;
      }
      checkLater(base, 'base');
      checkLater(work, 'work');
      // A context with no fences reads the checks at once
      // (`deferWebGLErrorCheck`), and a pair refused there is gone already.
      return base !== null;
    },

    /** The framebuffer the base layer is drawn into. */
    baseFramebuffer() {
      return base.framebuffer;
    },

    /** The framebuffer the upper layer is drawn into (`beginUpperLayer`). */
    upperFramebuffer() {
      return work.framebuffer;
    },

    /**
     * Copy a pane's base (color and depth) into the work framebuffer and bind
     * it for the upper layer.
     */
    beginUpperLayer(x, y, w, h) {
      copy(base.framebuffer, work.framebuffer, x, y, w, h, gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.bindFramebuffer(gl.FRAMEBUFFER, work.framebuffer);
    },

    /** Copy a finished pane onto `target` (the scene framebuffer) and bind it. */
    present(target, x, y, w, h) {
      copy(work.framebuffer, target, x, y, w, h, gl.COLOR_BUFFER_BIT);
      gl.bindFramebuffer(gl.FRAMEBUFFER, target);
    },

    /** Release both framebuffers (nothing moves over a base, or disposal). */
    release,

    /** After context loss every handle is gone; nothing is deleted. */
    handleContextLost() {
      lost = true;
      base = null;
      work = null;
    },
  });
}
