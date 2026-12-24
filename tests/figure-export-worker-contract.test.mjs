/**
 * Figure export keeps every per-cell pass and every encode off the page's
 * main thread (`utils/figure-export-worker.js`) -- the point passes too,
 * wherever a worker can create a WebGL2 context -- writes vector markup as Blob
 * parts rather than one string, checksums with the shared slicing CRC, and
 * honors a requested depth sort at every point count.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { createFigureExportZip } from '../assets/js/app/ui/modules/figure-export/utils/zip-archive.js';
import { embedPngMetadata } from '../assets/js/app/exports/figure/png-metadata.js';
import { forEachProjectedPoint } from '../assets/js/app/ui/modules/figure-export/utils/point-projector.js';
import { sourceHasDrawnCells } from '../assets/js/app/ui/modules/figure-export/utils/coordinate-mapper.js';
import { writeSvgPointMarkup } from '../assets/js/app/ui/modules/figure-export/renderers/svg-point-markup.js';
import {
  figureExportRasterizesOnPage,
  openFigureExportWorkerSession,
  pagePixelsInBands,
  requestDrawnCells,
} from '../assets/js/app/ui/modules/figure-export/utils/figure-export-worker-client.js';
import { createInProcessFigureExportWorker } from './helpers/figure-export-worker-in-process.mjs';
import { createFigureExportWorkerHandler } from '../assets/js/app/ui/modules/figure-export/utils/figure-export-worker.js';
import { setFigureExportWorkerFactory } from '../assets/js/app/ui/modules/figure-export/utils/figure-export-worker-client.js';
import { allocateInMemory, copyLargeArray, isMemoryBacked } from '../assets/js/utils/large-arrays.js';
import { renderFigureToSvgBlob } from '../assets/js/app/ui/modules/figure-export/renderers/svg-renderer.js';
import { gridPayload } from './helpers/figure-payloads.mjs';


const IDENTITY = Float32Array.from([
  1, 0, 0, 0,
  0, 1, 0, 0,
  0, 0, 1, 0,
  0, 0, 0, 1,
]);

/** CRC-32 one byte at a time: the reference the fast checksum must equal. */
function referenceCrc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let k = 0; k < 8; k++) crc = (crc & 1) ? (0xedb88320 ^ (crc >>> 1)) : (crc >>> 1);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pseudoRandomBytes(length, seed) {
  const bytes = new Uint8Array(length);
  let state = seed >>> 0;
  for (let i = 0; i < length; i++) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    bytes[i] = state >>> 24;
  }
  return bytes;
}

/** The in-process worker, recording each request's op, for one render. */
async function renderedThroughTheWorker(render) {
  const worker = createInProcessFigureExportWorker();
  setFigureExportWorkerFactory(() => worker);
  try {
    const outcome = await render().then(value => ({ value }), error => ({ error }));
    return { ...outcome, ops: worker.requests.map(message => message.op ?? null) };
  } finally {
    setFigureExportWorkerFactory(null);
  }
}

test('an SVG figure\'s per-cell passes run in the worker, and its session is closed however the render ends', async () => {
  for (const strategy of ['full-vector', 'optimized-vector']) {
    const { value, error, ops } = await renderedThroughTheWorker(
      () => renderFigureToSvgBlob({ payload: gridPayload({ referenceGrid: null, strategy }) }),
    );
    assert.equal(error, undefined, strategy);
    assert.ok(value instanceof Blob);
    // The cells drawn and their markup are the worker's work: a pass the
    // page ran itself would never reach it.
    assert.ok(ops.includes('svgPointMarkup'), `${strategy}: ${ops}`);
    assert.equal(ops.at(-1), 'close', `${strategy}: the session ends closed`);
  }
  // Cancelled while the worker works: still closed.
  const controller = new AbortController();
  const { error, ops } = await renderedThroughTheWorker(() => {
    const rendering = renderFigureToSvgBlob({ payload: gridPayload({ referenceGrid: null }), signal: controller.signal });
    queueMicrotask(() => controller.abort(new DOMException('The export was cancelled.', 'AbortError')));
    return rendering;
  });
  assert.equal(error?.name, 'AbortError');
  assert.equal(ops.at(-1), 'close', 'a cancelled render closes its session');
});

/** A worker that answers `webgl2` with `drawing` and records every request. */
function answeringWorker(drawing) {
  const worker = {
    onmessage: null,
    requests: [],
    postMessage(message) {
      worker.requests.push(message);
      if (message.op === 'close') return;
      const result = message.op === 'webgl2' ? drawing : 4;
      queueMicrotask(() => worker.onmessage?.({ data: { id: message.id, result } }));
    },
    terminate() {},
  };
  return worker;
}

test('the worker is asked once whether it can draw, and a worker that can draws every point pass', async () => {
  const worker = answeringWorker(true);
  setFigureExportWorkerFactory(() => worker);
  try {
    assert.equal(figureExportRasterizesOnPage(), null, 'nothing is assumed before the worker answers');
    const first = openFigureExportWorkerSession();
    assert.equal(await first.request('gpuPointSizeMax', {}), 4);
    first.close();
    const second = openFigureExportWorkerSession();
    assert.equal(await second.request('gpuPointSizeMax', {}), 4);
    second.close();
    assert.deepEqual(
      worker.requests.filter(message => message.op !== 'close').map(message => message.op),
      ['webgl2', 'gpuPointSizeMax', 'gpuPointSizeMax'],
    );
    assert.equal(figureExportRasterizesOnPage(), false);
  } finally {
    setFigureExportWorkerFactory(null);
  }
});

test('where the worker cannot draw, the point passes run on the page and everything else stays in the worker', async () => {
  // Node has no OffscreenCanvas: the in-process worker answers `webgl2` with
  // false, as a WebKitGTK or WPE worker does.
  const worker = createInProcessFigureExportWorker();
  setFigureExportWorkerFactory(() => worker);
  try {
    const positions = Float32Array.from([0, 0, 0, 0.5, 0.5, 0.5]);
    const session = openFigureExportWorkerSession();
    await requestDrawnCells(session, {
      positions,
      dimension: 3,
      transparency: null,
      renderState: { mvpMatrix: IDENTITY, viewMatrix: IDENTITY, viewportWidth: 10, coveredLeft: 0, viewportHeight: 10 },
      crop: null,
    });
    // The page's pass reports the page's own validation, as the worker would.
    await assert.rejects(
      session.request('rasterizePoints', {
        positions: session.share(positions),
        dimension: 4,
        colors: Uint8Array.from([255, 255, 255, 255]),
        renderState: {},
        outputWidthPx: 4,
        outputHeightPx: 4,
        pointSizePx: 1,
      }),
      { code: 'raster-dimension' }
    );
    // So is the description of the context the passes draw with.
    await assert.rejects(
      session.request('rasterContext', { antialias: 1 }),
      { code: 'raster-antialias-flag' }
    );
    session.close();
    assert.equal(figureExportRasterizesOnPage(), true);
    assert.deepEqual(
      worker.requests.map(message => message.op ?? null),
      ['drawnCells', 'webgl2', 'close'],
      'the worker never receives a point pass',
    );
    assert.equal(worker.requests[0].uploads.length, 1, 'the positions travel to the worker once');
  } finally {
    setFigureExportWorkerFactory(null);
  }
});

test('a ZIP entry checksummed slice by slice carries the CRC of its whole bytes', async () => {
  // Larger than one checksum slice and not a multiple of it, at an odd size.
  const big = pseudoRandomBytes(9 * 1024 * 1024 + 7, 17);
  const small = pseudoRandomBytes(1001, 3);
  const zip = await createFigureExportZip([
    { filename: 'big.svg', blob: new Blob([big]) },
    { filename: 'small.png', blob: new Blob([small]) },
  ]);
  const bytes = Buffer.from(await zip.arrayBuffer());
  const bigCrc = bytes.readUInt32LE(14);
  assert.equal(bigCrc, referenceCrc32(big));
  const secondHeader = 30 + 'big.svg'.length + big.length;
  assert.equal(bytes.readUInt32LE(secondHeader), 0x04034b50);
  assert.equal(bytes.readUInt32LE(secondHeader + 14), referenceCrc32(small));
  assert.deepEqual(
    bytes.subarray(30 + 'big.svg'.length, secondHeader),
    Buffer.from(big),
    'the entry bytes are stored exactly'
  );
});

test('PNG text chunks are checksummed exactly', async () => {
  const onePixelPng = new Blob([
    Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
      'base64'
    ),
  ], { type: 'image/png' });
  const annotated = Buffer.from(await (await embedPngMetadata(onePixelPng, {
    text: { Comment: 'hücre' },
    dpi: 300,
  })).arrayBuffer());
  const at = annotated.indexOf(Buffer.from('iTXt'));
  const length = annotated.readUInt32BE(at - 4);
  const stored = annotated.readUInt32BE(at + 4 + length);
  assert.equal(stored, referenceCrc32(annotated.subarray(at, at + 4 + length)));
});

test('a PNG records its DPI: one pHYs right after IHDR, before the image data, replacing the encoder\'s', async () => {
  // A "300 DPI" export carries a pHYs chunk: without it layout programs place it at 72 dpi.
  const onePixelPng = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
    'base64'
  );
  const chunksOf = bytes => {
    const chunks = [];
    for (let at = 8; at < bytes.length;) {
      const length = bytes.readUInt32BE(at);
      const type = bytes.toString('latin1', at + 4, at + 8);
      chunks.push({ type, data: bytes.subarray(at + 8, at + 8 + length), crc: bytes.readUInt32BE(at + 8 + length), whole: bytes.subarray(at + 4, at + 8 + length) });
      at += 12 + length;
    }
    return chunks;
  };
  const write = async (png, dpi) => Buffer.from(await (await embedPngMetadata(new Blob([png], { type: 'image/png' }), {
    text: { Software: 'Cellucid' },
    dpi,
  })).arrayBuffer());
  const once = await write(onePixelPng, 300);
  const chunks = chunksOf(once);
  assert.deepEqual(chunks.map(chunk => chunk.type), ['IHDR', 'pHYs', 'IDAT', 'iTXt', 'IEND']);
  const phys = chunks[1];
  assert.equal(phys.data.readUInt32BE(0), 11811);
  assert.equal(phys.data.readUInt32BE(4), 11811);
  assert.equal(phys.data[8], 1);
  assert.equal(phys.crc, referenceCrc32(phys.whole));
  // Written again at another resolution: still one pHYs, the new one.
  const again = chunksOf(await write(once, 600));
  assert.equal(again.filter(chunk => chunk.type === 'pHYs').length, 1);
  assert.equal(again[1].data.readUInt32BE(0), 23622);
  await assert.rejects(write(onePixelPng, 0), { code: 'png-metadata-dpi' });
});

test('a requested depth sort draws every cell read back to front, a gray one a dot behind where it lies, at every count', async () => {
  // A camera 3 from the cells, near 0.01 and far 100: all of them lie within
  // a hundredth of the depth range.
  const mvpMatrix = Float32Array.from([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -100.01 / 99.99, -1, 0, 0, 3 * 100.01 / 99.99 - 2 / 99.99, 3]);
  const projectionMatrix = Float32Array.from([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -100.01 / 99.99, -1, 0, 0, -2 / 99.99, 0]);
  const viewMatrix = Float32Array.from([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, -3, 1]);
  // What the sort tells apart, as a distance: a step of a 24-bit depth (2 ** -23 of the range) and the rounding of
  // a 32-bit one, over the depth a unit of distance is at the farthest cells (2 · near / 3.5²).
  const TOLD_APART = (2 ** -23 + 2 ** -24) / (2 * 0.01 / 3.5 ** 2);
  const LAYER_BYTES = [255, 254, 253];
  const scene = n => {
    const positions = new Float32Array(n * 3);
    const colors = new Uint8Array(n * 4).fill(255);
    for (let i = 0; i < n; i++) {
      positions[i * 3] = ((i * 7919) % 1000) / 1000 - 0.5;
      positions[i * 3 + 1] = ((i * 611) % 1000) / 1000 - 0.5;
      positions[i * 3 + 2] = ((i * 15485863) % 997) / 997 - 0.5;
      colors[i * 4 + 3] = LAYER_BYTES[i % 3];
    }
    return {
      positions,
      dimension: 3,
      colors,
      pointDiameterViewportPx: 3,
      renderState: {
        mvpMatrix,
        projectionMatrix,
        viewMatrix,
        modelMatrix: IDENTITY,
        lightDir: Float32Array.from([0, 0, 1]),
        fov: Math.PI / 4,
        sizeAttenuation: 0,
        pointSizeMax: 160,
        pixelRatio: 1,
        viewportWidth: 100,
        coveredLeft: 0,
        viewportHeight: 100,
        highlightTint: 0,
        fogDensity: 0,
        fogNear: 0,
        fogFar: 1,
        fogColor: Float32Array.from([1, 1, 1]),
        bgColor: Float32Array.from([1, 1, 1]),
      },
      plotRect: { x: 0, y: 0, width: 100, height: 100 },
      sortByDepth: true,
      pointLayers: { unreadColor: [0.9, 0.9, 0.9], zeroColor: [0.7, 0.7, 0.7], readScale: 1 },
    };
  };
  const assertOrder = (order, { positions, colors }, what) => {
    const byteOf = i => colors[i * 4 + 3];
    // As the pane draws it (`cellLayerYield`): the no-value gray gives way by its own diameter, 3 px here.
    const pixel = z => ((3 - z) * 2 * Math.tan(Math.PI / 8)) / 100;
    const drawnAt = i => { const z = positions[i * 3 + 2]; return byteOf(i) === 254 ? z - 3 * pixel(z) : z; };
    const under = order.findIndex(i => byteOf(i) !== 253);
    assert.equal(under, order.filter(i => byteOf(i) === 253).length, `${what}: the cells not read are under all others`);
    for (let k = under + 1; k < order.length; k++) {
      assert.ok(drawnAt(order[k]) >= drawnAt(order[k - 1]) - TOLD_APART, `${what}: cell ${k} drawn out of depth order`);
    }
  };

  const many = scene(200_003);
  const order = [];
  const result = forEachProjectedPoint({
    ...many,
    colorAlpha: 'layer',
    onPoint: (_x, _y, _r, _g, _b, _a, _radius, index) => order.push(index),
  });
  assert.equal(result.drawn, 200_003);
  assertOrder(order, many, 'every cell');

  const few = scene(900);
  const cellAt = new Map();
  forEachProjectedPoint({ ...few, colorAlpha: 'layer', onPoint: (x, y, _r, _g, _b, _a, _radius, index) => cellAt.set(`${x.toFixed(2)} ${y.toFixed(2)}`, index) });
  for (const strategy of ['full-vector', 'optimized-vector']) {
    const markup = await writeSvgPointMarkup({
      ...few,
      strategy,
      transparency: null,
      drawOrder: null,
      fogRenderState: few.renderState,
      highlightArray: null,
      emphasizeSelection: false,
      selectionMutedOpacity: 0.15,
      crop: null,
      targetCount: 900,
      seed: 1,
    }).cells.text();
    const written = [...markup.matchAll(/ cx="([\d.]+)" cy="([\d.]+)"/g)].map(match => cellAt.get(`${match[1]} ${match[2]}`));
    assert.equal(written.length, 900, strategy);
    assertOrder(written, few, strategy);
  }
});

test('vector point markup leaves as Blob parts with the bytes of one string', async () => {
  const n = 40_000;
  const positions = new Float32Array(n * 2);
  const colors = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) {
    positions[i * 2] = ((i * 7919) % 2000) / 1000 - 1;
    positions[i * 2 + 1] = ((i * 104729) % 2000) / 1000 - 1;
    colors.set([i % 256, (i * 3) % 256, (i * 7) % 256, 255], i * 4);
  }
  const renderState = {
    mvpMatrix: IDENTITY,
    viewMatrix: IDENTITY,
    modelMatrix: IDENTITY,
    lightDir: Float32Array.from([0, 0, 1]),
    fov: Math.PI / 4,
    sizeAttenuation: 0,
    pointSizeMax: 160,
    pixelRatio: 1,
    viewportWidth: 400,
    coveredLeft: 0,
    viewportHeight: 300,
    shaderQuality: 'ultralight',
    fogDensity: 0,
    fogNear: 0,
    fogFar: 1,
    fogColor: Float32Array.from([1, 1, 1]),
  };
  const plotRect = { x: 10, y: 20, width: 400, height: 300 };
  const { cells: blob } = writeSvgPointMarkup({
    strategy: 'full-vector',
    positions,
    dimension: 2,
    colors,
    transparency: null,
    drawOrder: null,
    renderState,
    fogRenderState: renderState,
    highlightArray: null,
    emphasizeSelection: false,
    selectionMutedOpacity: 0.15,
    plotRect,
    crop: null,
    pointDiameterViewportPx: 3,
    sortByDepth: false,
  });
  // The expected markup, written the way the renderer wrote it as one string.
  const expected = [];
  forEachProjectedPoint({
    positions,
    dimension: 2,
    colors,
    colorAlpha: 'layer',
    pointDiameterViewportPx: 3,
    renderState,
    plotRect,
    onPoint: (x, y, r, g, b, _a, radius) => {
      expected.push(`<circle cx="${x.toFixed(2)}" cy="${y.toFixed(2)}" r="${radius.toFixed(2)}" fill="rgb(${r},${g},${b})"/>`);
    },
  });
  assert.ok(expected.join('').length > 1024 * 1024, 'the fixture spans several markup pieces');
  assert.equal(await blob.text(), expected.join(''));
});

test('a session sends each typed array to the worker once', async () => {
  const worker = createInProcessFigureExportWorker();
  setFigureExportWorkerFactory(() => worker);
  try {
    const positions = Float32Array.from([0, 0, 0, 0.5, 0.5, 0.5, -0.25, 0.1, -0.5]);
    const transparency = Uint8Array.from([1, 1, 0]);
    const renderState = {
      mvpMatrix: IDENTITY,
      viewMatrix: IDENTITY,
      viewportWidth: 100,
      coveredLeft: 0,
      viewportHeight: 100,
    };
    const session = openFigureExportWorkerSession();
    const options = {
      positions,
      dimension: 3,
      transparency,
      renderState,
      crop: null,
    };
    const first = await requestDrawnCells(session, options);
    const second = await requestDrawnCells(session, { ...options, crop: { enabled: true, x: 0.6, y: 0.6, width: 0.3, height: 0.3 } });
    session.close();
    const direct = sourceHasDrawnCells({
      positions,
      dimension: 3,
      transparency,
      mvpMatrix: IDENTITY,
      viewportWidth: 100,
      coveredLeft: 0,
      viewportHeight: 100,
    });
    assert.equal(direct, true);
    assert.equal(first, direct);
    // No visible cell lies in the lower-right corner of the view.
    assert.equal(second, false);
    const [a, b, close] = worker.requests;
    assert.equal(a.uploads.length, 2, 'positions and transparency travel with the first request');
    assert.equal(b.uploads.length, 0, 'the second request names them by id');
    assert.deepEqual(b.args.positions, a.args.positions);
    assert.deepEqual(close, { op: 'close', session: a.session });
  } finally {
    setFigureExportWorkerFactory(null);
  }
});

test('a worker error keeps its class and message', async () => {
  const worker = createInProcessFigureExportWorker();
  setFigureExportWorkerFactory(() => worker);
  try {
    const session = openFigureExportWorkerSession();
    await assert.rejects(
      session.request('rasterizePoints', {
        positions: Float32Array.from([0, 0, 0]),
        dimension: 4,
        colors: Uint8Array.from([255, 255, 255, 255]),
        renderState: {},
        outputWidthPx: 4,
        outputHeightPx: 4,
        pointSizePx: 1,
      }),
      { code: 'raster-dimension' }
    );
    session.close();
  } finally {
    setFigureExportWorkerFactory(null);
  }
});

test('an encode frees the pixels it was handed and every canvas it drew them on, once it has answered', async () => {
  // The worker runs no code after its answer, so an export-sized buffer left to its collector stays until the next export.
  const onePixelPng = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
    'base64'
  );
  const canvases = [];
  class RecordedCanvas {
    constructor(width, height) {
      this.width = width;
      this.height = height;
      canvases.push(this);
    }

    getContext() {
      return { putImageData() {}, drawImage() {} };
    }

    async convertToBlob() {
      return new Blob([onePixelPng], { type: 'image/png' });
    }
  }
  const saved = { OffscreenCanvas: globalThis.OffscreenCanvas, FileReaderSync: globalThis.FileReaderSync };
  globalThis.OffscreenCanvas = RecordedCanvas;
  globalThis.FileReaderSync = class { readAsDataURL() { return 'data:image/png;base64,'; } };
  try {
    const handle = createFigureExportWorkerHandler();
    const requests = [
      ['encodePng', pixels => ({ pixels, text: { Software: 'Cellucid' }, dpi: 300 })],
      ['encodePngDataUrl', pixels => ({ pixels })],
      ['encodeRasterPngDataUrl', pixels => ({ pixels, placement: null })],
      ['encodeRasterPngDataUrl', pixels => ({ pixels, placement: { width: 80, height: 60 } })],
    ];
    for (const [op, args] of requests) {
      canvases.length = 0;
      const pixels = { width: 40, height: 30, data: new Uint8ClampedArray(40 * 30 * 4) };
      const answer = await handle({ id: 1, op, session: 1, uploads: [], args: args(pixels) });
      assert.equal(answer.reply.error, undefined, op);
      assert.equal(pixels.data.buffer.byteLength, 0, `${op}: the pixels handed over are freed`);
      assert.ok(canvases.length > 0, op);
      assert.deepEqual(canvases.map(canvas => [canvas.width, canvas.height]), canvases.map(() => [0, 0]), `${op}: every canvas is freed`);
    }
  } finally {
    globalThis.OffscreenCanvas = saved.OffscreenCanvas;
    globalThis.FileReaderSync = saved.FileReaderSync;
  }
});

test('a figure on a paper is read as opaque, whatever alpha an engine blended to; one on no paper keeps its own', async () => {
  // Two bands of rows, each with a pixel at 254.
  const [width, height] = [1 << 20, 3];
  const canvas = {
    width,
    height,
    getContext: () => ({
      getImageData(_x, _y, w, h) {
        const data = new Uint8ClampedArray(w * h * 4).fill(255);
        data.set([58, 24, 86, 254]);
        return { width: w, height: h, data };
      },
    }),
  };
  const saved = globalThis.ImageData;
  globalThis.ImageData = class { constructor(data, w, h) { Object.assign(this, { data, width: w, height: h }); } };
  try {
    const pixelsOf = async opaque => {
      const { data } = await pagePixelsInBands(canvas, { opaque });
      return [0, 2 * width].map(pixel => [...data.subarray(pixel * 4, pixel * 4 + 4)]);
    };
    assert.deepEqual(await pixelsOf(true), [[58, 24, 86, 255], [58, 24, 86, 255]]);
    assert.deepEqual(await pixelsOf(false), [[58, 24, 86, 254], [58, 24, 86, 254]]);
  } finally {
    globalThis.ImageData = saved;
  }
});

test('positions larger than one ArrayBuffer reach the worker in pieces, never cloned whole', async () => {
  const worker = createInProcessFigureExportWorker();
  setFigureExportWorkerFactory(() => worker);
  try {
    const plain = Float32Array.from([0, 0, 0, 0.5, 0.5, 0.5, -0.25, 0.1, -0.5]);
    // A WebAssembly memory's array, as the page holds positions past the cap.
    const positions = copyLargeArray(plain);
    const backed = allocateInMemory(Float32Array, plain.length);
    backed.set(plain);
    assert.equal(isMemoryBacked(backed), true);
    const options = positions => ({
      positions,
      dimension: 3,
      transparency: null,
      renderState: { mvpMatrix: IDENTITY, viewMatrix: IDENTITY, viewportWidth: 100, coveredLeft: 0, viewportHeight: 100 },
      crop: null,
    });
    const session = openFigureExportWorkerSession();
    const fromMemory = await requestDrawnCells(session, options(backed));
    session.close();
    const direct = await requestDrawnCells(openFigureExportWorkerSession(), options(positions));
    assert.deepEqual(fromMemory, direct);
    const pieces = worker.requests.filter(message => message.piece !== undefined);
    assert.equal(pieces.length, 1, 'one piece');
    assert.ok(worker.requests.every(message => message.uploads === undefined ||
      message.uploads.every(([, array]) => !ArrayBuffer.isView(array) || !isMemoryBacked(array))));
    const request = worker.requests.find(message => message.op === 'drawnCells');
    assert.deepEqual(request.uploads[0][1], { arrayPieces: 0 }, 'the upload names its pieces');
  } finally {
    setFigureExportWorkerFactory(null);
  }
});
