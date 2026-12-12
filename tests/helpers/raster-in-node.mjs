/**
 * The figure export's WebGL2 point pass (`webgl-point-rasterizer.js`
 * `rasterizePointsWebgl`) driven in Node: an `OffscreenCanvas` whose
 * `webgl2` context is the recording context that draws nothing
 * (`fake-webgl2.mjs`), so a test asserts what the pass submits to the GPU
 * (its programs, the uniforms each draw is given, its draws). What the
 * frame looks like is a browser spec's question. `drawUniforms`
 * (`fake-webgl2.mjs`) reads what each draw was given.
 *
 * The rasterizer keeps one context for each antialiasing choice for its
 * thread's life, so the canvas class is installed once, for the whole file,
 * and each context it made stays in `rasterContexts`.
 */
import { createFakeWebGl2 } from './fake-webgl2.mjs';

/** Every context the figure export's canvases made, in order. */
export const rasterContexts = [];

class RecordingOffscreenCanvas {
  constructor(width, height) {
    this.width = width;
    this.height = height;
  }

  getContext(kind, attributes) {
    if (kind !== 'webgl2') return null;
    if (this._context === undefined) {
      // A WebGL2 that sums into float32 targets, as every engine's does:
      // the density ink's passes need it.
      this._context = createFakeWebGl2(this, { extensions: ['EXT_color_buffer_float', 'EXT_float_blend'] });
      this._context.attributes = attributes;
      rasterContexts.push(this._context);
    }
    return this._context.gl;
  }

  transferToImageBitmap() {
    return { width: this.width, height: this.height, close() {} };
  }
}

if (globalThis.OffscreenCanvas !== undefined) {
  throw new Error('raster-in-node.mjs installs the only OffscreenCanvas of its file.');
}
globalThis.OffscreenCanvas = RecordingOffscreenCanvas;
