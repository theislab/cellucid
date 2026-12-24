/**
 * Box and violin points drawn as one image per box instead of one SVG path
 * per point.
 *
 * Plotly draws every point of a box or violin as its own SVG path: a page of
 * half a million cells with all points shown is half a million DOM nodes,
 * seconds of main-thread work in one task, and a hover move that takes most
 * of a second (measured: 37_decisions_analysis.md). The
 * vendored Plotly (see the header of assets/external/plotly.min.js) hands the
 * trace's `_cellucidPointLayer` -- this module -- everything its point loop
 * reads instead. A worker (point-raster-worker.js) lays the points out exactly
 * as that loop does (point-layout.js: the same pseudo-random jitter, the same
 * density-scaled spread), maps them to plot pixels as the axes do, and draws
 * every point as the marker's disc at the marker's opacity into one PNG. The
 * image goes into the trace's `g.points` group, where the paths were: the same
 * place in the drawing order, clipped to the plot like them, and part of the
 * SVG an image export serializes. Plotly waits for it (`gd._promises`) before a
 * plot, a relayout or an export resolves. The positions come back to the
 * calcdata (`_cellucidPos`, or each point record's `x`/`y`), from which hover
 * finds the nearest point as it does for SVG points.
 *
 * What Plotly waits for never fails: Plotly makes promises of `gd._promises`
 * that nothing waits for (its annotations', legend's and color bar's draws),
 * and keeps a failed one there for every later call on the plot, so an image
 * that failed there would be a rejection nobody handles and a plot whose
 * every later call fails. An image that fails fails the Plotly call that drew
 * it, made through `plottedWithPoints` (a plot type's render and update): a
 * plot's points are part of it. One no such call drew (a redraw of Plotly's
 * own, a theme's restyle) is said on the console. A cancellation is no
 * failure.
 *
 * A scatter trace's markers are its values: their positions, which the trace
 * carries itself (`_cellucidPoints: {x, y}`: `scatterplot.js` with
 * `pointLayer`, the volcano's genes), and their colors' values, the marker's
 * own array (`marker.color`), so that Plotly holds no record a marker: its
 * trace holds only the range of each axis (`point-layout.js` `scatterExtent`)
 * for its autorange, and the colors' range for its color bar; the worker
 * lays every marker out at Plotly's pixel and in Plotly's color of its value
 * (`point-layout.js`) and indexes them for the hover, which finds the nearest
 * marker as Plotly's scatter hover would (`trace._cellucidNearest`, read by
 * the vendored hover). The page's thread then does nothing a marker: half a
 * million cells drawn from Plotly's own records held it about half a second
 * (developer doc 40, the Compute rows' diagnostics). Markers may have sizes of their own (`marker.size` an
 * array, a dot plot's dots, sized as Plotly sizes a bubble) and one outline
 * (`marker.line`), on axes of a set range: Plotly widens an automatic range by
 * the markers' sizes, which a trace holding two values cannot give it.
 *
 * @module plots/point-layer
 */

import { analysisWorkerCount } from '../shared/performance-config.js';
import { pointRasterWorkerScript } from '../../../../workers/scripts.js';
import { startWorker } from '../../../workers/worker-script.js';
import { explainWorkerFailure, noteWorkerScript } from '../../../workers/worker-failure.js';
import { registerIdleWorkers } from '../../../workers/idle-retirement.js';
import { bytesOfHex } from '../../../utils/hex-color.js';
import { isCancellation } from '../../../utils/abort.js';
import { settleQuietly } from '../../../utils/errors.js';
import { fromWire } from '../../../utils/error-wire.js';
import { HOVER_CELL, axisToPixels, plotlyBubbleRadius, plotlyScaleColor, scatterHoverDistance } from './point-layout.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const XLINK_NS = 'http://www.w3.org/1999/xlink';

/** @type {Array<{worker: Worker, pending: number}>} */
const rasterWorkers = [];
let nextRequestId = 1;
/** @type {Map<number, {resolve: (answer: Object) => void, reject: (error: Error) => void, slot: {worker: Worker, pending: number}}>} */
const pendingRasters = new Map();

/** Raster workers with nothing to draw end after a while (`workers/idle-retirement.js`). */
const idleRasters = registerIdleWorkers(() => {
  for (const slot of [...rasterWorkers]) {
    if (slot.pending > 0) continue;
    rasterWorkers.splice(rasterWorkers.indexOf(slot), 1);
    slot.worker.terminate();
  }
});

/**
 * End a raster worker at once; every raster waiting on it fails with what
 * `failure` resolves to (`explainWorkerFailure` finds why it failed).
 *
 * @param {{worker: Worker, pending: number}} slot
 * @param {Promise<Error>} failure
 */
function retireWorker(slot, failure) {
  const index = rasterWorkers.indexOf(slot);
  if (index >= 0) rasterWorkers.splice(index, 1);
  slot.worker.terminate();
  const waiting = [];
  for (const [id, pending] of pendingRasters) {
    if (pending.slot !== slot) continue;
    pendingRasters.delete(id);
    waiting.push(pending);
  }
  void failure.then(error => {
    for (const pending of waiting) pending.reject(error);
  });
}

/**
 * The least busy raster worker, started on demand up to one per analysis
 * worker (cores − 2): the boxes of one plot are laid out and drawn at once.
 */
function rasterWorker() {
  let slot = rasterWorkers.reduce((best, s) => (best === null || s.pending < best.pending ? s : best), null);
  if (slot === null || (slot.pending > 0 && rasterWorkers.length < analysisWorkerCount())) {
    const worker = noteWorkerScript(startWorker(pointRasterWorkerScript(), { type: 'module' }), pointRasterWorkerScript());
    const created = { worker, pending: 0 };
    worker.onmessage = ({ data }) => {
      const pending = pendingRasters.get(data.id);
      if (pending === undefined) return;
      pendingRasters.delete(data.id);
      created.pending--;
      if (pendingRasters.size === 0) idleRasters.idle();
      if (data.error !== undefined) pending.reject(fromWire(data.error));
      else pending.resolve(data);
    };
    worker.onerror = event => {
      event.preventDefault?.();
      retireWorker(created, explainWorkerFailure(worker, event).then(reason => Object.assign(new Error(`The point raster worker failed: ${reason}`), { code: 'worker-failed' })));
    };
    // An answer that cannot be read here lost one raster, and which cannot
    // be told: every raster waiting on the worker fails rather than waits forever.
    worker.onmessageerror = () => {
      retireWorker(created, Promise.resolve(Object.assign(new Error('An answer of the point raster worker could not be read; draw the plot again.'), { code: 'worker-failed' })));
    };
    rasterWorkers.push(created);
    slot = created;
  }
  return slot;
}

/**
 * @param {Object} request - point-raster-worker.js request, without its id
 * @returns {Promise<Object>} Its answer
 */
function layOutAndRasterize(request) {
  const id = nextRequestId++;
  const slot = rasterWorker();
  slot.pending++;
  return new Promise((resolve, reject) => {
    pendingRasters.set(id, { resolve, reject, slot });
    // The values are Plotly's calcdata (and the plot's cached statistics):
    // copied, never moved.
    try {
      slot.worker.postMessage({ ...request, id });
    } catch (error) {
      // No memory to copy them: nothing was asked of the worker, so nothing of it is waited for.
      pendingRasters.delete(id);
      slot.pending--;
      if (pendingRasters.size === 0) idleRasters.idle();
      reject(error);
    }
  });
}

/** @param {Blob} blob @returns {Promise<string>} */
function dataUrlOf(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(/** @type {string} */ (reader.result));
    reader.onerror = () => reject(reader.error ?? Object.assign(new Error('Reading the point image failed'), { code: 'plot-image-unread' }));
    reader.readAsDataURL(blob);
  });
}

/** @type {OffscreenCanvasRenderingContext2D|null} */
let colorContext = null;

/**
 * A CSS color as its 8-bit channels and alpha, as the browser resolves it.
 * @param {string} color
 * @returns {{rgb: number[], alpha: number}}
 */
function parseColor(color) {
  colorContext ??= new OffscreenCanvas(1, 1).getContext('2d');
  colorContext.fillStyle = '#000000';
  colorContext.fillStyle = String(color);
  const resolved = colorContext.fillStyle;
  if (resolved.startsWith('#')) return { rgb: bytesOfHex(resolved), alpha: 1 };
  const channels = resolved.slice(resolved.indexOf('(') + 1, resolved.indexOf(')')).split(',').map(Number);
  return { rgb: channels.slice(0, 3), alpha: channels.length > 3 ? channels[3] : 1 };
}

/**
 * The marker as Plotly draws a box point: a circle of radius `size / 2`
 * rounded to two decimals, filled with the marker color at the marker
 * opacity, without an outline.
 * @param {Object} trace - Plotly's full trace
 */
function markerStyle(trace) {
  const marker = trace.marker ?? {};
  const radius = Math.round(((marker.size || 6) / 2) * 100) / 100;
  const { rgb, alpha } = parseColor(marker.color);
  const opacity = marker.opacity === undefined ? 1 : marker.opacity;
  return { radius, rgb, alpha: alpha * opacity, key: `${radius}|${rgb.join(',')}|${alpha * opacity}` };
}

/** An axis as point-layout.js maps it: its type and linear transform. */
function axisTransform(axis) {
  if (Array.isArray(axis.rangebreaks) && axis.rangebreaks.length > 0) {
    throw new RangeError('Box and violin points cannot be laid out on an axis with range breaks');
  }
  return { type: axis.type, m: axis._m, b: axis._b };
}

/**
 * Per `g.points` group: what the image was last drawn from.
 * @type {WeakMap<Element, {request: Object, styleKey: string, generation: number, image: SVGImageElement, cd: Object, records: Object[]|null, mrc: number}>}
 */
const layers = new WeakMap();

function plotDivOf(node) {
  return node.closest?.('.js-plotly-plot') ?? null;
}

/**
 * The device pixels a CSS px of a layer's image: the screen's, at least 2, or
 * the resolution its plot's image file is taken at (`plotly-loader.js`
 * `imageOf`), which Plotly's configuration carries to the copy it exports.
 */
function imageScale(node) {
  return Math.max(2, globalThis.devicePixelRatio || 1, plotDivOf(node)?._context?.plotGlPixelRatio ?? 1);
}

/**
 * By plot: the Plotly calls on it under way through `plottedWithPoints`, each
 * holding the first failure of a point image drawn while it ran.
 * @type {WeakMap<Element, Set<{failed: boolean, failure: unknown}>>}
 */
const callsUnderWay = new WeakMap();

/**
 * Make a Plotly call on `plot` that may draw its point images, and answer
 * what it answers; or fail with the failure of an image it drew (module
 * overview). Plotly waits for every image its call drew before it answers.
 *
 * @template T
 * @param {Element} plot - The graph div the call draws
 * @param {() => Promise<T>} call - The Plotly call itself
 * @returns {Promise<T>}
 */
export async function plottedWithPoints(plot, call) {
  const underWay = { failed: false, failure: undefined };
  let calls = callsUnderWay.get(plot);
  if (calls === undefined) {
    calls = new Set();
    callsUnderWay.set(plot, calls);
  }
  calls.add(underWay);
  try {
    const answer = await call();
    if (underWay.failed) throw underWay.failure;
    return answer;
  } finally {
    calls.delete(underWay);
  }
}

/**
 * Have Plotly wait for `task`, the drawing of an image of `node`'s points, as
 * a promise that never fails (module overview): a failure goes to the calls
 * drawing the plot under way, or is said on the console.
 *
 * @param {Element} node - The `g.points` group
 * @param {Promise<void>} task
 */
function awaitedByPlot(node, task) {
  const gd = plotDivOf(node);
  const drawn = settleQuietly(task.catch(error => {
    const calls = gd === null ? undefined : callsUnderWay.get(gd);
    if (isCancellation(error) || calls === undefined || calls.size === 0) throw error;
    for (const call of calls) {
      if (call.failed) continue;
      call.failed = true;
      call.failure = error;
    }
  }), 'drawing the points of a plot');
  if (gd !== null && Array.isArray(gd._promises)) gd._promises.push(drawn);
}

/**
 * Lay out and draw one group's points; the positions go back to the calcdata.
 * @param {Element} node - The `g.points` group
 * @param {ReturnType<typeof markerStyle>} style
 */
function renderLayer(node, style) {
  const layer = layers.get(node);
  const generation = ++layer.generation;
  layer.styleKey = style.key;
  const task = layOutAndRasterize({
    ...layer.request,
    scale: imageScale(node),
    radius: style.radius,
    rgb: style.rgb,
    alpha: style.alpha
  }).then(async ({ blob, positions }) => {
    if (layers.get(node) !== layer || layer.generation !== generation) return;
    const { cd, records, request } = layer;
    if (records === null) {
      cd._cellucidPos = positions;
    } else {
      // Plotly's point records, as its own loop leaves them for hover.
      const { horizontal } = request;
      const { mode, lo, uo } = request.layout;
      for (let i = 0; i < records.length; i++) {
        const record = records[i];
        if (horizontal) {
          record.y = positions[i];
          record.x = record.v;
        } else {
          record.x = positions[i];
          record.y = record.v;
        }
        record.mrc = layer.mrc;
        if (mode === 'suspectedoutliers' && record.v < uo && record.v > lo) record.so = true;
      }
    }
    const url = await dataUrlOf(blob);
    if (layers.get(node) !== layer || layer.generation !== generation) return;
    const { image } = layer;
    image.setAttribute('x', '0');
    image.setAttribute('y', '0');
    image.setAttribute('width', String(request.width));
    image.setAttribute('height', String(request.height));
    image.setAttribute('preserveAspectRatio', 'none');
    image.setAttributeNS(XLINK_NS, 'xlink:href', url);
  });
  awaitedByPlot(node, task);
}

/**
 * Per scatter `g.points` group: the markers last laid out: the trace's values, the trace, its axes, its colors and
 * the hover's index.
 * @type {WeakMap<Element, any>}
 */
const scatterLayers = new WeakMap();

/** A color as tinycolor's `toRgbString` says it (the SVG fill of a marker, the hover's border). */
const rgbString = ([r, g, b, a]) => (a === 1 ? `rgb(${r}, ${g}, ${b})` : `rgba(${r}, ${g}, ${b}, ${a})`);

/**
 * The colors of a trace's markers from their values: the stops of its color
 * scale as Plotly's `extractScale` takes them (each at `cmin + s · (cmax −
 * cmin)`, reversed where it says so) with each stop's channels; or its one
 * marker color.
 *
 * @param {Object} trace - Plotly's full trace
 * @param {ArrayLike<number>|null} values
 */
function valueColors(trace, values) {
  const marker = trace.marker ?? {};
  const opacity = marker.opacity === undefined ? 1 : marker.opacity;
  if (values === null) {
    const { rgb, alpha } = parseColor(marker.color);
    return { colorScale: null, rgb, alpha, opacity };
  }
  const stops = marker.reversescale ? [...marker.colorscale].reverse().map(([at, color]) => [1 - at, color]) : marker.colorscale;
  const domain = Float64Array.from(stops, ([at]) => marker.cmin + at * (marker.cmax - marker.cmin));
  const rgba = new Float64Array(4 * stops.length);
  stops.forEach(([, color], at) => {
    const { rgb, alpha } = parseColor(color);
    rgba.set([...rgb, alpha], 4 * at);
  });
  return { colorScale: { domain, rgba }, rgb: null, alpha: 1, opacity };
}

/** Whether a marker attribute holds one value a marker. */
const perMarker = value => Array.isArray(value) || ArrayBuffer.isView(value);

/**
 * How a scatter trace's markers are drawn beside their colors: one radius
 * (`radius`, Plotly's `ms2mrc`) or one a marker of its size (`size`,
 * `sizing`), and their one outline or none (`line`). The layer draws circles,
 * an outline of one width and color, and sizes of their own on axes of a set
 * range (module overview).
 *
 * @param {Object} trace - Plotly's full trace
 * @param {Object} fns - Plotly's point style functions of the trace
 * @param {Object} xa
 * @param {Object} ya
 */
function markerShape(trace, fns, xa, ya) {
  const marker = trace.marker ?? {};
  const outline = marker.line ?? {};
  if (perMarker(marker.symbol) || !['circle', 0, '0', undefined].includes(marker.symbol) ||
    perMarker(outline.width) || perMarker(outline.color)) {
    throw new TypeError('The point layer draws circles with one outline or none');
  }
  const sized = perMarker(marker.size);
  if (sized && (xa.autorange || ya.autorange)) {
    throw new RangeError('The point layer draws markers of their own sizes on axes of a set range');
  }
  const width = outline.width ?? 0;
  const { rgb, alpha } = width > 0 ? parseColor(outline.color) : { rgb: [0, 0, 0], alpha: 0 };
  const mrc = sized ? 0 : (typeof fns.ms2mrc === 'function' ? fns.ms2mrc() : 3);
  return {
    mrc,
    radius: Math.round(mrc * 100) / 100,
    size: sized ? marker.size : null,
    sizing: { sizeref: marker.sizeref, sizemin: marker.sizemin, sizemode: marker.sizemode },
    line: width > 0 ? { width, rgb, alpha } : null
  };
}

/**
 * The values a scatter trace's markers are drawn from: their positions, which
 * Plotly never holds (`_cellucidPoints: {x, y}`, on the trace as its plot was
 * handed it), and the colors' values, the marker's own (`marker.color`, one
 * array of every marker's, which Plotly holds as handed and restyles), or
 * null for one marker color.
 * @param {Object} trace - Plotly's full trace
 * @returns {{x: ArrayLike<number>, y: ArrayLike<number>, color: ArrayLike<number>|null}}
 */
function valuesOf(trace) {
  const positions = trace._input?._cellucidPoints;
  if (positions === undefined) throw new TypeError('A scatter trace on the point layer carries its positions (_cellucidPoints)');
  const color = trace.marker?.color;
  return { x: positions.x, y: positions.y, color: Array.isArray(color) || ArrayBuffer.isView(color) ? color : null };
}

/** Lay out and draw a trace's markers from their values; the hover's index comes back with the image. */
function renderValues(node) {
  const layer = scatterLayers.get(node);
  const generation = ++layer.generation;
  const { values, trace, xAxis, yAxis, shape } = layer;
  layer.colors = valueColors(trace, values.color);
  const task = layOutAndRasterize({
    kind: 'scatter',
    x: values.x,
    y: values.y,
    color: values.color,
    ...layer.colors,
    size: shape.size,
    sizing: shape.sizing,
    line: shape.line,
    xAxis,
    yAxis,
    width: layer.width,
    height: layer.height,
    radius: shape.radius,
    scale: imageScale(node)
  }).then(async ({ blob, index }) => {
    if (scatterLayers.get(node) !== layer || layer.generation !== generation) return;
    layer.index = index;
    const url = await dataUrlOf(blob);
    if (scatterLayers.get(node) !== layer || layer.generation !== generation) return;
    setImage(layer);
    layer.image.setAttributeNS(XLINK_NS, 'xlink:href', url);
  });
  awaitedByPlot(node, task);
}

/** The image of a scatter layer over the plot area. */
function setImage({ image, width, height }) {
  image.setAttribute('x', '0');
  image.setAttribute('y', '0');
  image.setAttribute('width', String(width));
  image.setAttribute('height', String(height));
  image.setAttribute('preserveAspectRatio', 'none');
}

/**
 * The marker of a layer drawn from values a hover at (`xpx`, `ypx`) finds,
 * as Plotly's scatter hover finds one among its own (`point-layout.js`
 * `scatterHoverDistance`): the least distance within `distance`, the last
 * marker of the least; the cells of the index within reach are all it
 * looks at. Null until the layer is drawn, and where none is within reach.
 * The marker is the record Plotly's hover reads of a point.
 */
function nearestValue(layer, xpx, ypx, distance, hovermode) {
  const { index, values, xAxis, yAxis, shape, trace } = layer;
  if (index === null) return null;
  const toX = axisToPixels(xAxis);
  const toY = axisToPixels(yAxis);
  const mrcOf = shape.size === null ? () => shape.mrc : i => plotlyBubbleRadius(shape.size[i], shape.sizing);
  // A marker beyond the distance plus its radius is beyond the hover, in every mode.
  const reach = distance + Math.max(3, shape.mrc, index.largest) + 1;
  const along = hovermode === 'closest' ? null : hovermode.charAt(0);
  const cellsOf = (at, cells, limited) => (limited
    ? [Math.max(0, Math.floor((at - reach) / HOVER_CELL)), Math.min(cells - 1, Math.floor((at + reach) / HOVER_CELL))]
    : [0, cells - 1]);
  const [c0, c1] = cellsOf(xpx, index.columns, along !== 'y');
  const [r0, r1] = cellsOf(ypx, index.rows, along !== 'x');
  let best = -1;
  let least = distance;
  for (let row = r0; row <= r1; row++) {
    for (let column = c0; column <= c1; column++) {
      const cell = row * index.columns + column;
      for (let k = index.starts[cell]; k < index.starts[cell + 1]; k++) {
        const i = index.markers[k];
        const d = scatterHoverDistance(hovermode, toX(values.x[i]) - xpx, toY(values.y[i]) - ypx, mrcOf(i));
        if (d < least || (d === least && i > best)) {
          least = d;
          best = i;
        }
      }
    }
  }
  if (best < 0) return null;
  /** @type {Record<string, unknown>} */
  const point = { x: values.x[best], y: values.y[best], i: best, mrc: mrcOf(best) };
  if (values.color !== null) point.mcc = rgbString(plotlyScaleColor(values.color[best], layer.colors.colorScale));
  if (Array.isArray(trace.text)) point.tx = trace.text[best];
  if (Array.isArray(trace.hovertext)) point.htx = trace.hovertext[best];
  return { point, distance: least };
}

/**
 * The trace's point layer, read by the vendored Plotly as
 * `trace._cellucidPointLayer`.
 */
export const POINT_LAYER = Object.freeze({
  /**
   * Draw a group's points (Plotly calls this from plotPoints with what its
   * point loop would read).
   *
   * @param {Element} node - The `g.points` group of one box or violin
   * @param {{cd: Object, trace: Object, xa: Object, ya: Object, records: Object[]|null, vals: ArrayLike<number>, layout: Object}} points
   */
  draw(node, { cd, trace, xa, ya, records, vals, layout }) {
    for (const path of node.querySelectorAll('path.point')) path.remove();
    let layer = layers.get(node);
    if (layer === undefined) {
      const image = document.createElementNS(SVG_NS, 'image');
      image.setAttribute('class', 'cellucid-points');
      node.appendChild(image);
      layer = { request: null, styleKey: '', generation: 0, image, cd, records, mrc: 0 };
      layers.set(node, layer);
    } else if (layer.image.parentNode !== node) {
      node.appendChild(layer.image);
    }
    delete cd._cellucidPos;
    layer.cd = cd;
    layer.records = records;
    layer.mrc = (trace.marker?.size || 6) / 2;
    layer.request = {
      vals,
      layout,
      xAxis: axisTransform(xa),
      yAxis: axisTransform(ya),
      horizontal: trace.orientation === 'h',
      width: xa._length,
      height: ya._length
    };
    renderLayer(node, markerStyle(trace));
  },

  /**
   * Redraw a trace's point images when its marker style changed (Plotly's
   * style step, which runs after every plot and on style-only updates).
   *
   * @param {Element} traceNode - The trace group
   * @param {Object} trace - Plotly's full trace
   */
  restyle(traceNode, trace) {
    const style = markerStyle(trace);
    for (const node of traceNode.querySelectorAll('g.points')) {
      const layer = layers.get(node);
      if (layer !== undefined && layer.request !== null && layer.styleKey !== style.key) renderLayer(node, style);
    }
  },

  /**
   * Draw a scatter trace's markers from its values (Plotly calls this from
   * its scatter plot step, whose points are only the ends of each axis):
   * circles of the trace's size or their own, with its outline or none, at
   * the axes' own pixels, in the colors Plotly's point style gives their
   * values, one over another in order.
   *
   * @param {Element} node - The trace's `g.points` group
   * @param {{trace: Object, xa: Object, ya: Object, fns: Object}} markers
   */
  drawScatter(node, { trace, xa, ya, fns }) {
    for (const path of node.querySelectorAll('path.point')) path.remove();
    const shape = markerShape(trace, fns, xa, ya);
    const values = valuesOf(trace);
    let layer = scatterLayers.get(node);
    if (layer === undefined) {
      const image = document.createElementNS(SVG_NS, 'image');
      image.setAttribute('class', 'cellucid-points');
      node.appendChild(image);
      layer = { generation: 0, image };
      scatterLayers.set(node, layer);
    } else if (layer.image.parentNode !== node) {
      node.appendChild(layer.image);
    }
    Object.assign(layer, {
      values, trace, shape, axes: { xa, ya }, xAxis: axisTransform(xa), yAxis: axisTransform(ya), width: xa._length, height: ya._length,
      index: null,
      // Plotly's style step follows every plot: it needs no second image.
      fresh: true
    });
    trace._cellucidNearest = (xpx, ypx, distance, hovermode) => nearestValue(layer, xpx, ypx, distance, hovermode);
    renderValues(node);
  },

  /**
   * Redraw a scatter trace's markers after a style-only change (their
   * opacity, their one color, their outline; Plotly plots anew for a new
   * array of values): from the values the trace now carries.
   *
   * @param {Element} node - The trace's `g.points` group
   * @param {Object} trace
   * @param {Object} fns - Plotly's point style functions of the trace
   */
  restyleScatter(node, trace, fns) {
    const layer = scatterLayers.get(node);
    if (layer === undefined) return;
    if (layer.fresh) {
      layer.fresh = false;
      return;
    }
    layer.values = valuesOf(trace);
    layer.trace = trace;
    layer.shape = markerShape(trace, fns, layer.axes.xa, layer.axes.ya);
    trace._cellucidNearest = (xpx, ypx, distance, hovermode) => nearestValue(layer, xpx, ypx, distance, hovermode);
    renderValues(node);
  }
});
