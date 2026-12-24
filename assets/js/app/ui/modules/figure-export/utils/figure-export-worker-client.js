/**
 * @fileoverview The page's side of the figure-export worker
 * (`figure-export-worker.js`).
 *
 * One module worker serves every export of the page; it is created by the
 * first export and kept, with its WebGL2 contexts, for the page's lifetime.
 * Each rendered file opens a session: the typed arrays a request names are
 * copied to the worker once per session (a view's positions cross once
 * however many passes read them), and closing the session releases them.
 *
 * The point passes (`gpuPointSizeMax`, `rasterizePoints`, and `rasterContext`,
 * which describes the context they draw with) draw with WebGL2 on
 * an OffscreenCanvas. Before the first of them the worker is asked once
 * whether it can create such a context (`webgl2`), and the answer holds for
 * the page's lifetime. Where it cannot -- WebKitGTK and WPE have no WebGL in
 * workers (https://bugs.webkit.org/show_bug.cgi?id=209809), nor did Safari
 * 16.4-16.6, or 17.0-17.1 on macOS Ventura
 * (https://bugs.webkit.org/show_bug.cgi?id=183720) -- the same
 * handler draws them on the page (`rasterizeOnPage`); every other operation
 * (bounds, vector markup, every encode) stays in the worker.
 *
 * A request that outlives its export's abort is abandoned: it rejects with
 * the abort at once, and whatever its thread answers later is discarded (an
 * ImageBitmap closed) instead of delivered.
 *
 * @module ui/modules/figure-export/utils/figure-export-worker-client
 */

import { throwIfFigureExportAborted } from '../figure-export-contract.js';
import { yieldToMacrotask } from '../../../../../utils/yield-macrotask.js';
import { loadAppCode } from '../../../../app-code.js';
import { figureExportWorkerScript } from '../../../../../../workers/scripts.js';
import { startWorker } from '../../../../../workers/worker-script.js';
import { explainWorkerFailure, noteWorkerScript } from '../../../../../workers/worker-failure.js';
import { PieceSender, placeArrays } from '../../../../../utils/large-arrays.js';
import { registerIdleWorkers } from '../../../../../workers/idle-retirement.js';
import { fromWire } from '../../../../../utils/error-wire.js';
import { abortReason, awaitWithSignal, onAbort } from '../../../../../utils/abort.js';

function createDefaultWorker() {
  return noteWorkerScript(startWorker(figureExportWorkerScript(), { type: 'module' }), figureExportWorkerScript());
}

/** The operations that draw with WebGL2, run where a WebGL2 context exists. */
const POINT_PASS_OPERATIONS = new Set(['gpuPointSizeMax', 'rasterizePoints', 'rasterContext']);

let workerFactory = createDefaultWorker;
/** @type {Worker|null} */
let worker = null;
/**
 * Whether the worker can draw the point passes: null until it is asked,
 * then its answer for the page's lifetime.
 * @type {boolean|null}
 */
let workerWebgl2 = null;
/** @type {Promise<boolean>|null} */
let workerWebgl2Answer = null;
/**
 * The same handler on the page, created once a worker cannot draw.
 * @type {{postMessage: Function, onmessage: Function|null}|null}
 */
let pageHost = null;
let nextRequestId = 1;
let nextSessionId = 1;
/** @type {Map<number, {resolve: Function, reject: Function}>} */
const pending = new Map();
/** Sessions not yet closed: the worker holds their arrays. */
let openSessions = 0;

/**
 * With no session open and nothing asked, the worker -- with the WebGL
 * contexts it draws with, which the browser caps -- and the page's own
 * drawing host end after a while (`workers/idle-retirement.js`); the next
 * export starts them again. Whether the worker can draw stays known.
 */
const idleExport = registerIdleWorkers(() => {
  if (openSessions > 0 || pending.size > 0) return;
  retireWorker(new Error('The figure-export worker ended while idle.'));
  pageHost = null;
  pageHostCreation = null;
});

/**
 * Replace how the worker is created (Node contract tests run the same
 * handler in-process); `null` restores the module worker. A new worker is
 * asked again whether it can draw.
 *
 * @param {(() => Worker)|null} factory
 */
export function setFigureExportWorkerFactory(factory) {
  if (factory !== null && typeof factory !== 'function') {
    throw new TypeError('A figure-export worker factory must be a function or null.');
  }
  retireWorker(new Error('The figure-export worker was replaced.'));
  workerFactory = factory ?? createDefaultWorker;
  workerWebgl2 = null;
  workerWebgl2Answer = null;
}

/**
 * State whether the worker can draw the point passes instead of asking it
 * (tests: `false` draws them on the page, as on WebKitGTK); `null` asks the
 * worker again at the next point pass.
 *
 * @param {boolean|null} value
 */
export function setFigureExportWorkerWebgl2(value) {
  if (value !== null && typeof value !== 'boolean') {
    throw new TypeError('Whether the figure-export worker has WebGL2 is a boolean or null.');
  }
  workerWebgl2 = value;
  workerWebgl2Answer = value === null ? null : Promise.resolve(value);
}

/**
 * Whether point passes are drawn on the page: null until the worker has
 * answered (or a test stated it).
 *
 * @returns {boolean|null}
 */
export function figureExportRasterizesOnPage() {
  return workerWebgl2 === null ? null : !workerWebgl2;
}

/** Close whatever an abandoned answer still owns. */
function discardResult(result) {
  if (typeof ImageBitmap === 'function' && result instanceof ImageBitmap) result.close();
}

/** Deliver one answer, from the worker or the page host, to its request. */
function receive(data) {
  const entry = pending.get(data.id);
  if (entry === undefined) {
    if (data.error === undefined) discardResult(data.result);
    return;
  }
  pending.delete(data.id);
  if (data.error !== undefined) entry.reject(fromWire(data.error));
  else entry.resolve(data.result);
}

/**
 * End the worker at once; every request waiting on it fails with `reason`,
 * or with what `reason` resolves to (a failure whose cause is still being
 * found, `explainWorkerFailure`).
 *
 * @param {Error|Promise<Error>} reason
 */
function retireWorker(reason) {
  const retired = worker;
  worker = null;
  const waiting = [...pending.values()];
  pending.clear();
  const fail = error => {
    for (const entry of waiting) entry.reject(error);
  };
  if (reason instanceof Error) fail(reason);
  else void reason.then(fail);
  retired?.terminate();
}

function ensureWorker() {
  if (worker !== null) return worker;
  const created = workerFactory();
  created.onmessage = ({ data }) => receive(data);
  created.onerror = (event) => {
    event.preventDefault?.();
    retireWorker(explainWorkerFailure(created, event).then(reason => new Error(
      `Figure-export worker failed: ${reason}`
    )));
  };
  created.onmessageerror = () => {
    retireWorker(new Error('Figure-export worker sent a message that could not be read.'));
  };
  worker = created;
  return created;
}

/**
 * The worker's handler on the page, addressed as a worker is: one request at
 * a time (a GL context is never shared by two passes), each answered once it
 * settles. Nothing is copied: the arrays are the page's own.
 */
async function createPageHost() {
  const { createFigureExportWorkerHandler } = await loadAppCode(() => import('./figure-export-worker.js'));
  const handle = createFigureExportWorkerHandler();
  let queue = Promise.resolve();
  const host = {
    onmessage: null,
    postMessage(message) {
      // A cancel is heard at once, ahead of the queue it stops (as in the worker).
      if (message?.op === 'cancel') {
        void handle(message);
        return;
      }
      queue = queue.then(async () => {
        const answer = await handle(message);
        if (answer !== null) host.onmessage?.({ data: answer.reply });
      });
    },
  };
  host.onmessage = ({ data }) => receive(data);
  return host;
}

let pageHostCreation = null;

function ensurePageHost() {
  pageHostCreation ??= createPageHost().then(
    (host) => {
      pageHost = host;
      return host;
    },
    (error) => {
      pageHostCreation = null;
      throw error;
    }
  );
  return pageHostCreation;
}

/**
 * Ask the worker, once for the page, whether it can draw the point passes.
 * The question belongs to no export, so no export's abort cancels it; a
 * failed question is asked again at the next point pass.
 *
 * @returns {Promise<boolean>}
 */
function askWorkerWebgl2() {
  workerWebgl2Answer ??= new Promise((resolve, reject) => {
    const id = nextRequestId++;
    pending.set(id, { resolve, reject });
    try {
      ensureWorker().postMessage({ id, op: 'webgl2', session: 0, uploads: [], args: {} });
    } catch (error) {
      pending.delete(id);
      reject(error);
    }
  }).then(
    (answer) => {
      workerWebgl2 = answer === true;
      return workerWebgl2;
    },
    (error) => {
      workerWebgl2Answer = null;
      throw error;
    }
  );
  return workerWebgl2Answer;
}

/**
 * Open one file's worker session.
 *
 * @param {object} [options]
 * @param {AbortSignal|null} [options.signal] - the export's signal; an abort
 *   rejects every request at once
 */
export function openFigureExportWorkerSession({ signal = null } = {}) {
  const session = nextSessionId++;
  openSessions++;
  /** Every array this session has named, by id. @type {Map<ArrayBufferView, number>} */
  const ids = new Map();
  /** @type {Map<number, ArrayBufferView>} */
  const arrays = new Map();
  /** The ids each thread already holds. @type {WeakMap<object, Set<number>>} */
  const held = new WeakMap();
  let nextArrayId = 1;
  let closed = false;
  // Stopped: the threads skip every request of the session still queued
  // (the one running ends its pass; its answer is dropped here).
  const stopQueued = onAbort(signal, () => {
    if (closed) return;
    worker?.postMessage({ op: 'cancel', session });
    pageHost?.postMessage({ op: 'cancel', session });
  });

  /**
   * Refer to `array` in a request; its bytes travel with the first request
   * to each thread that reads it.
   *
   * @param {ArrayBufferView|null} array
   */
  function share(array) {
    if (array === null) return null;
    let arrayId = ids.get(array);
    if (arrayId === undefined) {
      arrayId = nextArrayId++;
      ids.set(array, arrayId);
      arrays.set(arrayId, array);
    }
    return { $array: arrayId };
  }

  /** The `[id, array]` pairs `args` names that `host` does not hold yet. */
  function uploadsFor(host, args) {
    let holds = held.get(host);
    if (holds === undefined) {
      holds = new Set();
      held.set(host, holds);
    }
    const uploads = [];
    const visit = (value) => {
      if (value === null || typeof value !== 'object' || ArrayBuffer.isView(value)) return;
      if (Array.isArray(value)) {
        value.forEach(visit);
        return;
      }
      if (Object.getPrototypeOf(value) !== Object.prototype) return;
      if (Object.hasOwn(value, '$array')) {
        if (!holds.has(value.$array)) {
          holds.add(value.$array);
          uploads.push([value.$array, arrays.get(value.$array)]);
        }
        return;
      }
      Object.values(value).forEach(visit);
    };
    visit(args);
    return uploads;
  }

  function send(target, op, args, transfer) {
    const id = nextRequestId++;
    let uploads = uploadsFor(target, args);
    if (target !== pageHost) {
      // An array larger than one ArrayBuffer (a WebAssembly memory's,
      // `utils/large-arrays.js`) would be cloned whole: it crosses in
      // pieces before the request instead, assembled by the worker.
      const sender = new PieceSender((piece, pieceTransfer) => target.postMessage({ session, piece }, pieceTransfer));
      uploads = placeArrays(uploads, view => sender.send(view));
    }
    const message = { id, op, session, uploads, args };
    return new Promise((resolve, reject) => {
      let stopListening = () => {};
      pending.set(id, {
        resolve: (value) => {
          stopListening();
          resolve(value);
        },
        reject: (error) => {
          stopListening();
          reject(error);
        },
      });
      stopListening = onAbort(signal, () => {
        if (!pending.has(id)) return;
        pending.delete(id);
        reject(abortReason(signal));
      });
      // Stopped already: the request is not sent.
      if (!pending.has(id)) return;
      try {
        target.postMessage(message, transfer);
      } catch (error) {
        pending.delete(id);
        stopListening();
        reject(error);
      }
    });
  }

  /**
   * @param {string} op
   * @param {object} args
   * @param {Transferable[]} [transfer] - objects handed over, never copied
   * @returns {Promise<any>}
   */
  function request(op, args, transfer = []) {
    if (closed) throw new Error('Figure-export worker session is closed.');
    throwIfFigureExportAborted(signal);
    if (!POINT_PASS_OPERATIONS.has(op) || workerWebgl2 === true) {
      return send(ensureWorker(), op, args, transfer);
    }
    return (async () => {
      const rasterizeOnPage = !(await awaitWithSignal(askWorkerWebgl2(), signal));
      if (closed) throw new Error('Figure-export worker session is closed.');
      throwIfFigureExportAborted(signal);
      const target = rasterizeOnPage ? await ensurePageHost() : ensureWorker();
      throwIfFigureExportAborted(signal);
      return send(target, op, args, transfer);
    })();
  }

  return {
    share,
    request,
    /** Release the session's arrays in the worker (and on the page). */
    close() {
      if (closed) return;
      closed = true;
      stopQueued();
      ids.clear();
      arrays.clear();
      worker?.postMessage({ op: 'close', session });
      pageHost?.postMessage({ op: 'close', session });
      openSessions--;
      if (openSessions === 0) idleExport.idle();
    },
  };
}

/**
 * The render-state fields a point pass, a bounds pass or vector shading
 * reads; the rest (the backdrop and its baked look) stays on the page.
 *
 * @param {object} renderState
 * @returns {object}
 */
export function pointPassRenderState(renderState) {
  return {
    antialias: renderState.antialias,
    bgColor: renderState.bgColor,
    cameraPosition: renderState.cameraPosition,
    coveredLeft: renderState.coveredLeft,
    fogColor: renderState.fogColor,
    fogDensity: renderState.fogDensity,
    fogFar: renderState.fogFar,
    fogNear: renderState.fogNear,
    fov: renderState.fov,
    highlightTint: renderState.highlightTint,
    lightDir: renderState.lightDir,
    lightingStrength: renderState.lightingStrength,
    modelMatrix: renderState.modelMatrix,
    mvpMatrix: renderState.mvpMatrix,
    pixelRatio: renderState.pixelRatio,
    pointSize: renderState.pointSize,
    pointSizeMax: renderState.pointSizeMax,
    projectionMatrix: renderState.projectionMatrix,
    shaderQuality: renderState.shaderQuality,
    sizeAttenuation: renderState.sizeAttenuation,
    viewMatrix: renderState.viewMatrix,
    viewportHeight: renderState.viewportHeight,
    viewportWidth: renderState.viewportWidth,
  };
}

/**
 * A view's connectivity edges (`FigureEdges`, or what the point pass takes of
 * them) as a session request carries them: their records cross once per file,
 * as a cell array does.
 *
 * @template {{records: Uint32Array}} E
 * @param {ReturnType<typeof openFigureExportWorkerSession>} session
 * @param {E|null} edges
 */
export function shareEdges(session, edges) {
  return edges === null ? null : { ...edges, records: session.share(edges.records) };
}

/**
 * Whether a figure of the pane draws any cell (`sourceHasDrawnCells`): the
 * figure says "No visible cells" when it does not.
 *
 * @param {ReturnType<typeof openFigureExportWorkerSession>} session
 * @param {object} options
 * @returns {Promise<boolean>}
 */
export function requestDrawnCells(session, {
  positions,
  dimension,
  transparency,
  renderState,
  crop,
}) {
  return session.request('drawnCells', {
    positions: session.share(positions),
    dimension,
    transparency: session.share(transparency),
    mvpMatrix: renderState.mvpMatrix,
    viewportWidth: renderState.viewportWidth,
    viewportHeight: renderState.viewportHeight,
    coveredLeft: renderState.coveredLeft,
    crop,
  });
}

/**
 * The paper a plot's point pass is drawn over (`rasterizePointsWebgl`'s
 * `paper`): the figure's background, when nothing else lies beneath the
 * points (an opaque background, and no reference layer: grid, studio
 * backdrop or backdrop look). Every look then draws over it as the screen
 * draws over its background, so a plot of a pane is the pane's pixels. Null
 * otherwise: the pass is drawn over transparent and composited over what
 * lies beneath.
 *
 * @param {object} options
 * @param {{bgColor: Float32Array}} options.renderState -
 *   the render state the points are drawn with (its `bgColor` the figure's
 *   paper, `figurePaperRenderState`)
 * @param {string} options.background - the figure's background choice
 * @param {object|null} options.referenceGrid - the reference layer's
 *   appearance (`readActiveReferenceGridAppearance`), null for none
 * @returns {Float32Array|null}
 */
export function pointPassPaper({ renderState, background, referenceGrid }) {
  if (background === 'transparent' || referenceGrid !== null) return null;
  return renderState.bgColor;
}

/**
 * A view's density ink (`RasterInk`) as a session request carries it: its
 * cells' positions on the colour map cross once per file, as every
 * per-cell array does; null for every other look.
 *
 * @param {ReturnType<typeof openFigureExportWorkerSession>} session
 * @param {object|null} ink
 */
function shareInk(session, ink) {
  if (ink === null) return null;
  return { ...ink, values: session.share(ink.values) };
}

/**
 * `rasterizePointsWebgl` options as a session request carries them.
 *
 * @param {ReturnType<typeof openFigureExportWorkerSession>} session
 * @param {object} options - the rasterizer's options
 */
export function pointRasterArgs(session, {
  positions,
  dimension,
  colors,
  transparency,
  drawOrder,
  renderState,
  outputWidthPx,
  outputHeightPx,
  viewRect01,
  pointSizePx,
  overlayPoints,
  highlightArray,
  edges = null,
  emphasizeSelection,
  selectionMutedOpacity,
  pointLayers = null,
  paper = null,
  pageLayers = [],
}) {
  return {
    positions: session.share(positions),
    dimension,
    colors: session.share(colors),
    transparency: session.share(transparency),
    drawOrder: session.share(drawOrder),
    renderState: { ...pointPassRenderState(renderState), ink: shareInk(session, renderState.ink) },
    outputWidthPx,
    outputHeightPx,
    viewRect01,
    pointSizePx,
    overlayPoints,
    highlightArray: session.share(highlightArray),
    edges: shareEdges(session, edges),
    emphasizeSelection,
    selectionMutedOpacity,
    pointLayers,
    paper,
    pageLayers,
  };
}

/**
 * The pixels of an image drawn on the page, as the worker's encoders take
 * them: an ImageData read here, whose buffer is handed over, not copied.
 *
 * An image crosses to the worker as its pixels, never as an ImageBitmap of
 * a page canvas. On Linux WebKit (WPE), whose workers have no GL (see
 * above), an ImageBitmap of a large page canvas encoded in the worker comes
 * out without the canvas's pixels: a PNG figure holds a patch of the screen
 * and none of the figure, and a backdrop look's raster is transparent
 * (`backdrop-looks.spec.mjs`, "figure export redraws the look under the
 * points"). `getImageData` reads the pixels on the thread that drew them, in
 * every engine.
 *
 * @param {HTMLCanvasElement|OffscreenCanvas|ImageBitmap} image - a canvas
 *   with a 2D context, or a frame (an ImageBitmap, closed here)
 * @returns {ImageData}
 */
export function pagePixels(image) {
  if (typeof ImageBitmap === 'function' && image instanceof ImageBitmap) {
    try {
      const canvas = document.createElement('canvas');
      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext('2d', { alpha: true, willReadFrequently: true });
      if (context === null) throw new Error('Figure export requires a Canvas 2D context.');
      context.drawImage(image, 0, 0);
      const pixels = context.getImageData(0, 0, image.width, image.height);
      canvas.width = 0;
      canvas.height = 0;
      return pixels;
    } finally {
      image.close();
    }
  }
  const context = image.getContext('2d');
  if (context === null) throw new Error('Figure export reads pixels from a Canvas 2D context.');
  return context.getImageData(0, 0, image.width, image.height);
}

/** Pixels read from a page canvas per task (a scheduling choice: about 8 MB). */
const BAND_PIXELS = 1 << 21;

/**
 * The pixels of a composed 2D canvas, as `pagePixels`, read in bands of rows
 * with a yield to the event loop between them. One `getImageData` of a
 * 300 dpi figure holds the page for a long task (a GPU canvas is read back
 * whole); each band is a fraction of that, so no read is a long task
 * (measured: 36_decisions_figure_export.md).
 *
 * @param {HTMLCanvasElement} canvas - a canvas with a 2D context
 * @param {{opaque: boolean, signal?: AbortSignal|null}} options - `opaque`: the
 *   canvas was filled whole before anything was drawn on it, so every pixel
 *   is opaque, also where an engine blended its alpha to 254
 * @returns {Promise<ImageData>}
 */
export async function pagePixelsInBands(canvas, { opaque, signal = null }) {
  const context = canvas.getContext('2d');
  if (context === null) throw new Error('Figure export reads pixels from a Canvas 2D context.');
  const { width, height } = canvas;
  const rowsPerBand = Math.max(1, Math.floor(BAND_PIXELS / Math.max(1, width)));
  const readRows = (row, rows) => {
    const pixels = context.getImageData(0, row, width, rows);
    if (opaque) for (let at = 3; at < pixels.data.length; at += 4) pixels.data[at] = 255;
    return pixels;
  };
  if (rowsPerBand >= height) return readRows(0, height);
  const data = new Uint8ClampedArray(width * height * 4);
  for (let row = 0; row < height; row += rowsPerBand) {
    if (row > 0) {
      await yieldToMacrotask();
      throwIfFigureExportAborted(signal);
    }
    const rows = Math.min(rowsPerBand, height - row);
    data.set(readRows(row, rows).data, row * width * 4);
  }
  return new ImageData(data, width, height);
}

/**
 * Encode a composed figure's pixels as PNG in the worker, with its metadata:
 * its resolution (`pHYs`) and text (`iTXt`). The pixels are handed over, not
 * copied.
 *
 * @param {ReturnType<typeof openFigureExportWorkerSession>} session
 * @param {ImageData} pixels - `pagePixels`
 * @param {{text: Record<string, string>, dpi: number}} metadata
 * @returns {Promise<Blob>}
 */
export function requestPngEncoding(session, pixels, { text, dpi }) {
  return session.request('encodePng', { pixels, text, dpi }, [pixels.data.buffer]);
}

/**
 * Encode pixels as a PNG data URL in the worker. The pixels are handed over.
 *
 * @param {ReturnType<typeof openFigureExportWorkerSession>} session
 * @param {ImageData} pixels - `pagePixels`
 * @returns {Promise<string>}
 */
export function requestPngDataUrl(session, pixels) {
  return session.request('encodePngDataUrl', { pixels }, [pixels.data.buffer]);
}
