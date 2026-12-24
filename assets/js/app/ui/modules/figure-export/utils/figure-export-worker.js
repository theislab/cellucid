/**
 * @fileoverview The figure-export worker: every per-cell pass and every
 * encode of an export, off the page's main thread.
 *
 * The page composes a figure (title, legends, axes, reference layer) on a 2D
 * canvas and writes the SVG's annotations; this worker does the rest:
 *
 * - `drawnCells`: whether a figure of the pane draws any cell (one pass over
 *   N, stopping at the first; `sourceHasDrawnCells`);
 * - `webgl2`: whether this thread can draw a point pass (an OffscreenCanvas
 *   WebGL2 context);
 * - `rasterizePoints`: the shader-accurate point pass, on an OffscreenCanvas
 *   WebGL2 context this thread owns, returned as an ImageBitmap the page
 *   composites (`webgl-point-rasterizer.js`); `rasterContext` describes that
 *   context (renderer, granted attributes, samples);
 * - `encodeRasterPngDataUrl`: the Hybrid SVG's point pass, placed and
 *   encoded as a PNG data URL;
 * - `svgPointMarkup`, `svgEdgeMarkup`: the circles and the connectivity edges
 *   of a Full or Optimized Vector SVG, each as one Blob
 *   (`svg-point-markup.js`, `svg-edge-markup.js`);
 * - `edgeSketch`: the preview's sketch of those edges, as its pixels
 *   (`sketchConnectivityFigure`);
 * - `encodePng` / `encodePngDataUrl`: a composed frame encoded with
 *   `OffscreenCanvas.convertToBlob`, the PNG's `iTXt` metadata added here.
 *
 * The encoders take the pixels the page read (an ImageData, handed over),
 * never an ImageBitmap of a page canvas (`pagePixels` in
 * `figure-export-worker-client.js` says why).
 *
 * Requests belong to a session, one per rendered file. A session's typed
 * arrays are sent once (`uploads`) and referred to by id afterwards
 * (`{ $array: id }`), so a view's positions cross once per file however many
 * passes read them; `close` drops them.
 *
 * Messages: `{ id, op, session, uploads, args }` is answered with
 * `{ id, result }` or `{ id, error }`; `{ op: 'close', session }` has no reply.
 * An upload larger than one ArrayBuffer (a WebAssembly memory's on the
 * page, `utils/large-arrays.js`) arrives first in pieces, `{ session, piece }`
 * (no reply), and `uploads` holds its placeholder.
 *
 * Where a worker cannot create a WebGL2 context (WebKitGTK, WPE; `webgl2`
 * answers false), the page runs this same handler for the point passes
 * (`gpuPointSizeMax`, `rasterizePoints`, `rasterContext`):
 * `figure-export-worker-client.js`.
 *
 * @module ui/modules/figure-export/utils/figure-export-worker
 */

// Holds the lock by which its starter hears it end unheard (`startWorker`).
import '../../../../../workers/worker-script.js';
import { postAnswer } from '../../../../../workers/worker-answer.js';
import { sourceHasDrawnCells } from './coordinate-mapper.js';
import {
  describeRasterContext,
  exportGpuPointSizeMax,
  rasterizePointsWebgl,
  webgl2RasterAvailable,
} from './webgl-point-rasterizer.js';
import { embedPngMetadata } from '../../../../exports/figure/png-metadata.js';
import { PieceReceiver } from '../../../../../utils/large-arrays.js';
import { sketchConnectivityFigure } from '../components/connectivity-figure.js';
import { writeSvgEdgeMarkup } from '../renderers/svg-edge-markup.js';
import { writeSvgPointMarkup } from '../renderers/svg-point-markup.js';
import { figureSourceAspect } from './plot-fit.js';
import { toWire } from '../../../../../utils/error-wire.js';
import { cancelled } from '../../../../../utils/abort.js';

/** Replace every `{ $array: id }` in `value` with the session's array. */
function resolveArrays(value, arrays) {
  if (value === null || typeof value !== 'object' || ArrayBuffer.isView(value)) {
    return value;
  }
  if (Array.isArray(value)) return value.map(item => resolveArrays(item, arrays));
  if (Object.getPrototypeOf(value) !== Object.prototype) return value;
  if (Object.hasOwn(value, '$array')) {
    const array = arrays.get(value.$array);
    if (array === undefined) {
      throw new Error(`Figure-export worker has no array ${value.$array} in this session.`);
    }
    return array;
  }
  const out = {};
  for (const [key, item] of Object.entries(value)) out[key] = resolveArrays(item, arrays);
  return out;
}

/**
 * A canvas holding `pixels` (an ImageData the page read, `pagePixels` in
 * `figure-export-worker-client.js`) exactly as they are, for encoding.
 */
function pixelCanvas(pixels) {
  const canvas = new OffscreenCanvas(pixels.width, pixels.height);
  const context = canvas.getContext('2d', { alpha: true });
  if (context === null) {
    throw new Error('Figure-export PNG encoding requires a Canvas 2D context.');
  }
  context.putImageData(pixels, 0, 0);
  return canvas;
}

/**
 * Free an encode's export-sized buffers as soon as it is done: the pixels
 * handed over (detached) and each canvas drawn from them (shrunk to nothing).
 * The worker runs no more code once it has answered, so what it left to its
 * garbage collector would stay until the next export or its retirement
 * (36_decisions_figure_export.md).
 */
function releaseEncode(pixels, canvases) {
  pixels.data.buffer.transfer(0);
  for (const canvas of canvases) {
    canvas.width = 0;
    canvas.height = 0;
  }
}

async function encodeCanvasPng(canvas, failureMessage) {
  const blob = await canvas.convertToBlob({ type: 'image/png' });
  if (!(blob instanceof Blob) || blob.type !== 'image/png') {
    throw new Error(failureMessage);
  }
  return blob;
}

function blobToDataUrl(blob) {
  return new FileReaderSync().readAsDataURL(blob);
}

/**
 * Scale a Hybrid point raster zoomed past the GPU's sprite range
 * (`planPlotRaster`) up to the plot raster it covers.
 */
function placeRaster(pixels, placement) {
  const canvas = new OffscreenCanvas(placement.width, placement.height);
  const context = canvas.getContext('2d', { alpha: true });
  if (context === null) {
    throw new Error('SVG Hybrid raster scaling requires a Canvas 2D context');
  }
  const source = pixelCanvas(pixels);
  context.drawImage(source, 0, 0, placement.width, placement.height);
  source.width = 0;
  source.height = 0;
  return canvas;
}

/** This thread, as a failure it raises names it on the page (`utils/error-wire.js`). */
const FIGURE_EXPORT_THREAD = 'the figure-export worker';

const operations = {
  webgl2: () => ({ result: webgl2RasterAvailable() }),

  gpuPointSizeMax: () => ({ result: exportGpuPointSizeMax() }),

  rasterContext: ({ antialias }) => ({ result: describeRasterContext(antialias) }),

  drawnCells: (args) => ({ result: sourceHasDrawnCells(args) }),

  rasterizePoints: (args) => {
    const frames = rasterizePointsWebgl(args);
    return { result: frames, transfer: frames.map(({ raster }) => raster) };
  },

  encodeRasterPngDataUrl: async ({ pixels, placement }) => {
    const canvas = placement === null ? pixelCanvas(pixels) : placeRaster(pixels, placement);
    try {
      const blob = await encodeCanvasPng(
        canvas,
        placement === null
          ? 'SVG Hybrid point-pass PNG encoding failed'
          : 'SVG Hybrid scaled point-pass PNG encoding failed'
      );
      return { result: blobToDataUrl(blob) };
    } finally {
      releaseEncode(pixels, [canvas]);
    }
  },

  svgPointMarkup: (args) => ({ result: writeSvgPointMarkup(args) }),

  svgEdgeMarkup: (args) => ({ result: writeSvgEdgeMarkup(args) }),

  edgeSketch: ({ deviceWidth, deviceHeight, leastWidth, ...pane }) => {
    const canvas = new OffscreenCanvas(deviceWidth, deviceHeight);
    const context = canvas.getContext('2d', { alpha: true });
    if (context === null) {
      throw new Error('The figure preview\'s edges require a Canvas 2D context.');
    }
    // The plot has the source's exact aspect; its whole pixels round one side.
    const height = deviceWidth / figureSourceAspect(pane);
    context.scale(1, deviceHeight / height);
    sketchConnectivityFigure(context, { ...pane, plotRect: { x: 0, y: 0, width: deviceWidth, height } }, { leastWidth });
    const pixels = context.getImageData(0, 0, deviceWidth, deviceHeight);
    canvas.width = 0;
    canvas.height = 0;
    return { result: pixels, transfer: [pixels.data.buffer] };
  },

  encodePng: async ({ pixels, text, dpi }) => {
    const canvas = pixelCanvas(pixels);
    try {
      const blob = await encodeCanvasPng(canvas, 'PNG encoding failed.');
      return { result: await embedPngMetadata(blob, { text, dpi }) };
    } finally {
      releaseEncode(pixels, [canvas]);
    }
  },

  encodePngDataUrl: async ({ pixels }) => {
    const canvas = pixelCanvas(pixels);
    try {
      const blob = await encodeCanvasPng(canvas, 'Figure-export PNG encoding failed.');
      return { result: blobToDataUrl(blob) };
    } finally {
      releaseEncode(pixels, [canvas]);
    }
  },
};

/**
 * The worker's message handler, also run on the page for the point passes
 * where a worker cannot draw, and in-process by the Node contract tests. It
 * answers `{ reply, transfer }`, or null for a message without a
 * reply.
 *
 * @returns {(message: object) => Promise<{reply: object, transfer: Transferable[]}|null>}
 */
export function createFigureExportWorkerHandler() {
  /** @type {Map<number, Map<number, ArrayBufferView>>} */
  const sessions = new Map();
  /**
   * The pieces of arrays too large to clone, by session, for the request
   * that follows them (`utils/large-arrays.js`).
   * @type {Map<number, PieceReceiver>}
   */
  const pieces = new Map();
  /** Sessions whose export was stopped: their requests still queued are skipped. */
  const cancelledSessions = new Set();

  return async function handle(message) {
    const { id, op, session } = message;
    if (op === 'cancel') {
      cancelledSessions.add(session);
      return null;
    }
    if (message.piece !== undefined) {
      let receiver = pieces.get(session);
      if (receiver === undefined) {
        receiver = new PieceReceiver();
        pieces.set(session, receiver);
      }
      receiver.receive(message.piece);
      return null;
    }
    if (op === 'close') {
      sessions.delete(session);
      pieces.delete(session);
      cancelledSessions.delete(session);
      return null;
    }
    if (cancelledSessions.has(session)) {
      return { reply: { id, error: toWire(cancelled('user', 'The figure export was canceled.'), { thread: FIGURE_EXPORT_THREAD, request: op }) }, transfer: [] };
    }
    try {
      let arrays = sessions.get(session);
      if (arrays === undefined) {
        arrays = new Map();
        sessions.set(session, arrays);
      }
      const receiver = pieces.get(session);
      pieces.delete(session);
      const uploads = receiver === undefined ? message.uploads : receiver.resolve(message.uploads);
      for (const [arrayId, array] of uploads) arrays.set(arrayId, array);
      const operation = Object.hasOwn(operations, op) ? operations[op] : undefined;
      if (operation === undefined) {
        throw new TypeError(`Figure-export worker has no operation "${op}".`);
      }
      const { result, transfer = [] } = await operation(resolveArrays(message.args, arrays));
      return { reply: { id, result }, transfer };
    } catch (error) {
      return { reply: { id, error: toWire(error, { thread: FIGURE_EXPORT_THREAD, request: op }) }, transfer: [] };
    }
  };
}

if (
  typeof self !== 'undefined' &&
  typeof self.postMessage === 'function' &&
  typeof window === 'undefined'
) {
  const handle = createFigureExportWorkerHandler();
  // One request at a time: every operation but the encoders' awaits is
  // synchronous, and a GL context is never shared by two passes.
  let queue = Promise.resolve();
  self.onmessage = (event) => {
    // A cancel is heard at once, ahead of the queue it stops.
    if (event.data?.op === 'cancel') {
      void handle(event.data);
      return;
    }
    queue = queue.then(async () => {
      const answer = await handle(event.data);
      if (answer === null) return;
      postAnswer(
        (message, transfer = []) => self.postMessage(message, transfer), answer.reply, answer.transfer,
        refusal => ({ id: answer.reply.id, error: toWire(refusal, { thread: FIGURE_EXPORT_THREAD, request: event.data?.op }) })
      );
    });
  };
}
