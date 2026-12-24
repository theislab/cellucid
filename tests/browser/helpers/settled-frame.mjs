/**
 * A byte-for-byte comparison of two draws: settle, then compare. Both sides
 * are drawn and compared. A hardware renderer draws the same bytes at once,
 * so on one the first comparison decides. A software renderer (as
 * `classifyRasterizer` names it, `rendering/renderer-identity.js`) may run a
 * new program on code made for its first use before code it compiles
 * meanwhile, and round a few pixels otherwise until then: two draws alike are
 * not its settled picture, and only the two sides agreeing says it has
 * settled. There, while the sides differ, those that can be drawn again are
 * drawn again and compared again, until they are the same bytes or the
 * suite's expect bound runs out, which reports the last difference. No
 * tolerance either way. Runs in the page (imported from
 * `/tests/browser/helpers/settled-frame.mjs`) and in Node. Developer doc 38
 * (`38_decisions_testing_and_hosted_runners/03_hosted_runners_and_engines.md`) has the evidence.
 *
 * Each side of a comparison is drawn again as the scene it stands for, and
 * no side is kept from before a change (a setting moved away and back, a
 * context lost and restored, stores released and rebuilt): the software
 * renderer may draw it otherwise than the frames after the change, so each
 * round draws the side before the change again, takes the change again, and
 * compares the two sides of that change. Where the change makes the GPU
 * objects anew, the side after it is drawn as many times as the side before
 * it was since its own objects were made.
 *
 * @module tests/browser/helpers/settled-frame
 */

import { classifyRasterizer, readRendererIdentity } from '../../../assets/js/rendering/renderer-identity.js';
import { comparePixels, pixelParityVerdict, settledVerdict } from './pixel-parity.mjs';

/**
 * Draw both sides of a comparison and compare them. On a renderer that is not
 * a software one, a difference there throws: it draws the same bytes at once.
 * On a software renderer, while they differ, draw again and compare again,
 * until they are the same bytes or the bound runs out. The bound counts from
 * the first comparison, and a round begun before it ends is finished (the
 * test's timeout bounds a round that never ends). Resolves to the last
 * verdict (null when the sides were the same bytes) and the captures it was
 * made of; a bound that runs out adds how many draws it saw to the verdict,
 * and the spec asserts the verdict is null.
 *
 * @template T
 * @param {object} options
 * @param {(round: number) => Promise<T>|T} options.draw - captures both sides
 *   (given 0, as they are; given a later count, each drawn again as the scene
 *   it stands for)
 * @param {(captures: T) => string|null} options.compare - null when the captures
 *   are the same bytes, otherwise what differs
 * @param {number} options.timeout - the bound, in milliseconds: the suite's expect
 *   timeout (`test.info().config.metadata.expectTimeoutMs`)
 * @param {object} options.renderer - the identity of the renderer that draws
 *   both sides (`rendererOf`, `pageRenderer`)
 * @returns {Promise<{verdict: string|null, captures: T, rounds: number}>}
 */
export async function untilSame({ draw, compare, timeout, renderer }) {
  if (!(Number.isFinite(timeout) && timeout > 0)) {
    throw new RangeError(`A comparison is bounded by the suite's expect timeout, not ${timeout}.`);
  }
  const rasterizer = classifyRasterizer(renderer);
  let captures = await draw(0);
  // Each verdict is a settled comparison's (`settledVerdict`): `pixelParityVerdict` refuses any other.
  let verdict = settledVerdict(() => compare(captures));
  let rounds = 1;
  if (verdict === null) return { verdict, captures, rounds };
  if (rasterizer.kind !== 'software') {
    throw Object.assign(
      new Error(`${verdict} (a hardware renderer must draw the same bytes at once; ${rasterizer.reason})`),
      { code: 'hardware-pictures-differ' }
    );
  }
  let expired = false;
  const expiry = setTimeout(() => { expired = true; }, timeout);
  try {
    while (verdict !== null && !expired) {
      captures = await draw(rounds);
      rounds += 1;
      verdict = settledVerdict(() => compare(captures));
    }
  } finally {
    clearTimeout(expiry);
  }
  if (verdict !== null) verdict = `${verdict} (still after ${rounds} draws, ${timeout} ms)`;
  return { verdict, captures, rounds };
}

/**
 * The identity of the renderer behind a WebGL context
 * (`readRendererIdentity`): what `untilSame` is given as `renderer`.
 *
 * @param {WebGL2RenderingContext} gl
 * @returns {object}
 */
export function rendererOf(gl) {
  return readRendererIdentity(gl);
}

/**
 * From Node: the identity of the renderer the page's viewer draws with.
 *
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<object>}
 */
export function pageRenderer(page) {
  return page.evaluate(async () => {
    const { rendererOf } = await import('/tests/browser/helpers/settled-frame.mjs');
    return rendererOf(window._cellucidViewer.getGLContext());
  });
}

/**
 * `untilSame` for two RGBA buffers of the same size (`comparePixels`): `draw`
 * resolves to `[left, right]`. Resolves to the last verdict, the captures and
 * the last report (lit pixels, how many differ, by how much, where).
 *
 * @param {object} options
 * @param {(round: number) => Promise<[Uint8Array, Uint8Array]>|[Uint8Array, Uint8Array]} options.draw
 * @param {number} options.width - the buffers' width in pixels
 * @param {number} options.timeout - the suite's expect timeout
 * @param {object} options.renderer - as for `untilSame`
 * @param {string} [options.label] - what is compared, in the verdict
 * @returns {Promise<{verdict: string|null, captures: [Uint8Array, Uint8Array], rounds: number,
 *   report: ReturnType<typeof comparePixels>}>}
 */
export async function untilSamePixels({ draw, width, timeout, renderer, label = 'capture' }) {
  let report = null;
  const result = await untilSame({
    draw,
    timeout,
    renderer,
    compare: ([left, right]) => pixelParityVerdict(report = comparePixels(left, right, width), label),
  });
  return { ...result, report };
}

/** The next animation frame of the page. */
function nextFrame() {
  return new Promise(resolve => requestAnimationFrame(resolve));
}

/**
 * In the page: the viewer draws the scene again (`viewer.redrawScene()`);
 * resolves once a frame was drawn after the request and the loop has settled.
 *
 * @param {object} viewer - `window._cellucidViewer`
 */
export async function redrawViewer(viewer) {
  const before = viewer.getDrawnFrameWork().drawn;
  viewer.redrawScene();
  while (viewer.getDrawnFrameWork().drawn === before || !viewer.getFrameScheduleState().settled) {
    await nextFrame();
  }
}

/**
 * In the page: the viewer's drawing buffer as it is (RGBA, bottom row first,
 * as `readPixels` gives it). Leaves the default framebuffer bound for
 * reading, as a spec's own `readPixels` does.
 *
 * @param {object} viewer - `window._cellucidViewer`
 * @returns {Uint8Array}
 */
export function readViewerPixels(viewer) {
  const gl = viewer.getGLContext();
  const pixels = new Uint8Array(gl.drawingBufferWidth * gl.drawingBufferHeight * 4);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.readPixels(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
  return pixels;
}

/**
 * In the page: the scene drawn again (`redrawViewer`), then the drawing
 * buffer (`readViewerPixels`).
 *
 * @param {object} viewer - `window._cellucidViewer`
 * @returns {Promise<Uint8Array>}
 */
export async function redrawnViewerPixels(viewer) {
  await redrawViewer(viewer);
  return readViewerPixels(viewer);
}
