/**
 * A 2D canvas of the page whose pictures a spec compares byte for byte, kept
 * in the page's memory (`willReadFrequently`), where one rasterizer draws
 * every picture of it.
 *
 * Chromium draws a 2D canvas on the GPU when it composites there, and moves
 * it to the CPU for good once it has been read back a few times
 * (`getImageData`). The two round the edge of a disc or a letter otherwise,
 * so the spec's own reads change the pictures drawn after them. Reading a
 * copy of the canvas leaves it on the GPU, whose rasterizer can still give a
 * picture's first draw and its next one other bytes. Both are the browser's
 * rounding, not what the page drew. Developer doc 38
 * (`38_decisions_testing_and_hosted_runners/03_hosted_runners_and_engines.md`) has the evidence.
 *
 * @module tests/browser/helpers/canvas-in-memory
 */
import { addInitScriptOnce } from './init-scripts.mjs';

/**
 * Keep the page's 2D canvases that match `selector` when they are first asked
 * for their context in memory. Call it before the page opens.
 *
 * @param {import('@playwright/test').BrowserContext|import('@playwright/test').Page} target
 * @param {string} selector
 */
export function keepCanvasInMemory(target, selector) {
  return addInitScriptOnce(target, '__cellucidCanvasInMemory', wanted => {
    const prototype = HTMLCanvasElement.prototype;
    const native = prototype.getContext;
    prototype.getContext = function getContext(kind, options) {
      if (kind !== '2d' || !this.matches(wanted)) return native.apply(this, arguments);
      return native.call(this, kind, { ...options, willReadFrequently: true });
    };
  }, { arg: selector });
}
