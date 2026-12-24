/**
 * @module rendering/held-picture
 *
 * The canvas's picture, kept while frames are drawn that nobody should see.
 *
 * What a frame with fewer cells costs is measured on frames drawn so
 * (`full-detail-frame-cost.js`, `verify`), and they are drawn as any frame is,
 * onto the canvas. Shown, a part of the cells would vanish for the few frames
 * the measurement takes and, where that is not worth it, come back. So the
 * canvas's picture is copied before the first of them (`keep`) and put back
 * after each (`show`), in the same animation frame: the browser presents a
 * canvas once that has ended, and so presents the picture kept. The copy is a
 * blit between framebuffers of one size and one color format, bit for bit.
 *
 * Whether the picture is still true (nothing else changed the scene) is the
 * viewer's to say; it lets the picture go (`release`) at the first change.
 */

import { cancelDeferredWebGLErrorChecks, deferFramebufferCheck } from './gl-errors.js';

/**
 * @param {WebGL2RenderingContext} gl Its drawing buffer is single-sampled and
 *   preserved between frames.
 */
export function createHeldPicture(gl) {
  let width = 0;
  let height = 0;
  let framebuffer = null;
  let color = null;
  let lost = false;
  const checkOwner = Object.freeze({ owner: 'held picture' });

  function release() {
    if (!lost) {
      if (framebuffer !== null) gl.deleteFramebuffer(framebuffer);
      if (color !== null) gl.deleteRenderbuffer(color);
    }
    framebuffer = null;
    color = null;
  }

  function copy(from, to) {
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, from);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, to);
    gl.blitFramebuffer(0, 0, width, height, 0, 0, width, height, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  return Object.freeze({
    /**
     * Keep what the canvas shows. Where the GPU has no room for it nothing is
     * kept, and the frames after it are seen.
     *
     * @param {number} nextWidth The drawing buffer's size
     * @param {number} nextHeight
     */
    keep(nextWidth, nextHeight) {
      release();
      if (lost || nextWidth <= 0 || nextHeight <= 0) return;
      width = nextWidth;
      height = nextHeight;
      framebuffer = gl.createFramebuffer();
      color = gl.createRenderbuffer();
      // A null framebuffer would bind the canvas's own.
      if (framebuffer === null || color === null) {
        release();
        return;
      }
      gl.bindRenderbuffer(gl.RENDERBUFFER, color);
      gl.renderbufferStorage(gl.RENDERBUFFER, gl.RGBA8, width, height);
      gl.bindRenderbuffer(gl.RENDERBUFFER, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, color);
      const made = framebuffer;
      copy(null, made);
      deferFramebufferCheck(gl, {
        label: `The held picture's ${width}×${height} framebuffer`,
        owner: checkOwner,
        framebuffers: () => (!lost && framebuffer === made ? [made] : []),
        onError(error) {
          release();
          console.warn('[HeldPicture] The frames of a measurement are shown:', error);
        },
      });
    },

    isHeld() {
      return framebuffer !== null;
    },

    /** Put the picture back onto the canvas. */
    show() {
      copy(framebuffer, null);
    },

    release,

    /** After context loss every handle is gone; nothing is deleted. */
    handleContextLost() {
      lost = true;
      release();
    },

    dispose() {
      if (!lost) cancelDeferredWebGLErrorChecks(gl, checkOwner);
      release();
    },
  });
}
