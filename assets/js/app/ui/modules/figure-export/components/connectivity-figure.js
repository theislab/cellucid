/**
 * @fileoverview The connectivity edges of a figure: the edges a pane shows,
 * drawn as the screen draws them (`rendering/connectivity-edge-layer.js`).
 *
 * A pane shows the first K of its visible edges, in the fixed order the
 * selection gives them, and draws each as a screen-space quad
 * (`EDGE_LINE_VS_SOURCE`, `LINE_QUAD_GLSL` in
 * `rendering/shaders/edge-grid-shaders.js`): from one endpoint to the other,
 * `lineWidth` CSS pixels wide (`lineHalfWidth` of the pane's drawn pixels to
 * each side, at least one drawn pixel in all) at any depth, no caps, in the
 * line color, its opacity `lineAlpha × strength × fog` at each
 * endpoint and interpolated along it, blended with straight alpha over the
 * points and highlight rings and under the centroids. An edge to or from a
 * cell its embedding does not place is not drawn.
 *
 * A figure draws those edges from the same inputs:
 *
 * - **The capture** (`figureEdgesOf`, in the engine's atomic snapshot): the
 *   figure's own copy of the pane's selection records (source cell,
 *   destination cell, the strength's float32 bits), with the line the pane
 *   draws them with. Their positions are the snapshot's cells', so nothing
 *   is computed for an edge on the page: the worker does, below.
 * - **The raster** (PNG, Hybrid SVG, the preview of the density ink): the
 *   point pass gathers the records into the vertices the screen's GPU gather
 *   writes (`gatherConnectivityVertices`: every value copied as bits, missing
 *   axes 0, an unplaced cell as the stand-in the shader rejects), as many
 *   edges at a time as the screen holds so, and draws them with the screen's own program, after the
 *   highlight rings and before the centroids
 *   (`utils/webgl-point-rasterizer.js`), so a figure of a pane at the pane's
 *   size is the pane's bytes.
 * - **The vectors** (Full vector and Optimized vector SVG,
 *   `renderers/svg-edge-markup.js`; the preview of the other looks sketches
 *   them, `sketchConnectivityFigure`): each edge through the pane's camera
 *   onto the plot, placed as every layer is (`utils/plot-projection.js`), cut
 *   exactly at the near and far planes (`planConnectivityFigure`), a `<line>`
 *   with butt caps as wide as the quad; an edge whose two ends differ in
 *   opacity (fog in a 3-D view) strokes a two-stop gradient along itself. The
 *   screen interpolates that opacity perspective-correctly and a gradient
 *   linearly in the plot: the same in 2-D, where both ends share a depth;
 *   apart along a 3-D edge whose ends lie at different depths. A line has no
 *   depth either: in a 3-D view the vectors draw every edge over the cells,
 *   where the screen and the raster hide the part behind a cell (developer
 *   doc 36).
 *
 * Pure: the caller hands the snapshot; nothing here reads the viewer.
 *
 * @module ui/modules/figure-export/components/connectivity-figure
 */

import { fogOpacityAt, fogScale } from '../../../../../rendering/shaders/fog-shaders.js';
import { drawnLineWidth } from '../../../../../rendering/shaders/edge-grid-shaders.js';
import { UNPLACED_GPU_POSITION } from '../../../../../rendering/unplaced-positions.js';
import { ContractError } from '../../../../../utils/errors.js';
import { CONNECTIVITY_RECORD_WORDS } from '../../../../../rendering/connectivity-edge-selection.js';
import { CONNECTIVITY_DRAW_FLOATS, CONNECTIVITY_EDGE_CORNERS } from '../../../../../rendering/connectivity-edge-layer.js';
import { clipSegmentDepthRange, createPlotProjection, lerpPoint, toClipSpace } from '../utils/plot-projection.js';

/**
 * The edges a view draws, as a figure carries them (`data.edges`).
 *
 * @typedef {Readonly<{
 *   records: Uint32Array,
 *   shownCount: number,
 *   visibleCount: number|null,
 *   edgeCount: number,
 *   lineWidth: number,
 *   color: ReadonlyArray<number>,
 *   alpha: number,
 * }>} FigureEdges
 *   `records`: the selection records of the `shownCount` edges drawn, in the
 *   order drawn (`CONNECTIVITY_RECORD_WORDS` words an edge); `visibleCount`:
 *   the pane's visible edges, null while they are still counted;
 *   `edgeCount`: the graph's; `lineWidth` in CSS pixels, drawn at the pane's
 *   pixel ratio (`renderState.pixelRatio`); `color` three bytes; `alpha` the
 *   line's opacity
 */

const EDGE_KEYS = Object.freeze(['alpha', 'color', 'edgeCount', 'lineWidth', 'records', 'shownCount', 'visibleCount']);

/**
 * The number of cells `positions` places, once the records and the
 * positions are what an edge is read from.
 *
 * @param {Uint32Array} records
 * @param {Float32Array} positions
 * @param {1|2|3} dimension
 * @returns {number}
 */
function requireEdgeSources(records, positions, dimension) {
  if (!(records instanceof Uint32Array) || records.length % CONNECTIVITY_RECORD_WORDS !== 0) {
    throw new ContractError('figure-edges-records', 'A figure\'s connectivity edges need their selection records, three words an edge.');
  }
  if (!(positions instanceof Float32Array) || ![1, 2, 3].includes(dimension) || positions.length % dimension !== 0) {
    throw new ContractError('figure-edges-positions', 'A figure\'s connectivity edges need the pane\'s float32 positions and their dimension.');
  }
  return positions.length / dimension;
}

/** The refusal of a record that names a cell the positions do not hold. */
function unknownCell(edge, cell, cells) {
  return Object.assign(new RangeError(`Connectivity edge ${edge} names cell ${cell} of ${cells}.`), { code: 'figure-edges-cell' });
}

/**
 * The vertices the screen's GPU gather writes for selection records, four an
 * edge, each with the edge's record: each endpoint's position (its `dimension` values, missing axes 0;
 * an unplaced cell, NaN in the readers' mark, as `UNPLACED_GPU_POSITION` in
 * every axis it has, as its position texture holds it) and the strength
 * whose bits the record holds.
 *
 * @param {Uint32Array} records - selection records
 * @param {Float32Array} positions - the pane's positions, `dimension` values a cell, in source order
 * @param {1|2|3} dimension
 * @returns {Float32Array} four times seven floats an edge
 */
export function gatherConnectivityVertices(records, positions, dimension) {
  const cells = requireEdgeSources(records, positions, dimension);
  const count = records.length / CONNECTIVITY_RECORD_WORDS;
  // The strength's float32 bits, read as the float they are.
  const strengths = new Float32Array(records.buffer, records.byteOffset, records.length);
  const edgeFloats = CONNECTIVITY_EDGE_CORNERS * CONNECTIVITY_DRAW_FLOATS;
  const vertices = new Float32Array(count * edgeFloats);
  for (let edge = 0; edge < count; edge++) {
    const record = edge * CONNECTIVITY_RECORD_WORDS;
    const out = edge * edgeFloats;
    for (let end = 0; end < 2; end++) {
      const cell = records[record + end];
      if (cell >= cells) throw unknownCell(edge, cell, cells);
      const at = cell * dimension;
      const unplaced = positions[at] !== positions[at];
      for (let axis = 0; axis < dimension; axis++) {
        vertices[out + end * 3 + axis] = unplaced ? UNPLACED_GPU_POSITION : positions[at + axis];
      }
    }
    vertices[out + 6] = strengths[record + 2];
    for (let corner = 1; corner < CONNECTIVITY_EDGE_CORNERS; corner++) {
      vertices.copyWithin(out + corner * CONNECTIVITY_DRAW_FLOATS, out, out + CONNECTIVITY_DRAW_FLOATS);
    }
  }
  return vertices;
}

/**
 * The edges a figure of a view draws as its payload carries them, from what
 * the viewer says (`viewer.getFigureConnectivityEdges`, read inside the
 * snapshot's borrow); null when it draws none.
 *
 * @param {null|{records: Uint32Array, shownCount: number, visibleCount: number|null, edgeCount: number,
 *   lineWidth: number, color: ReadonlyArray<number>, alpha: number}} shown
 * @returns {FigureEdges|null}
 */
export function figureEdgesOf(shown) {
  if (shown === null) return null;
  const edges = Object.freeze({
    // The layer's buffer is as long as its capacity, and its own.
    records: shown.records.slice(0, shown.shownCount * CONNECTIVITY_RECORD_WORDS),
    shownCount: shown.shownCount,
    visibleCount: shown.visibleCount,
    edgeCount: shown.edgeCount,
    lineWidth: shown.lineWidth,
    color: Object.freeze([...shown.color]),
    alpha: shown.alpha,
  });
  assertFigureEdges(edges, 'A figure\'s connectivity edges');
  return edges;
}

/**
 * Check a payload view's `data.edges` exactly: null, or what `figureEdgesOf`
 * makes.
 *
 * @param {unknown} edges
 * @param {string} context
 */
export function assertFigureEdges(edges, context) {
  if (edges === null) return;
  if (edges === undefined || typeof edges !== 'object' || Object.getPrototypeOf(edges) !== Object.prototype) {
    throw new ContractError('figure-edges-record', `${context} must be null or a plain record.`);
  }
  const keys = Object.keys(edges).sort();
  if (keys.length !== EDGE_KEYS.length || keys.some((key, index) => key !== EDGE_KEYS[index])) {
    throw new ContractError('figure-edges-record', `${context} must contain exactly: ${EDGE_KEYS.join(', ')}.`);
  }
  const { records, shownCount, visibleCount, edgeCount, lineWidth, color, alpha } = edges;
  if (!Number.isSafeInteger(edgeCount) || edgeCount < 1 || !Number.isSafeInteger(shownCount) || shownCount < 1 || shownCount > edgeCount) {
    throw Object.assign(new RangeError(`${context} draws from 1 to the graph's edges, of a graph of at least one.`), { code: 'figure-edges-count' });
  }
  if (visibleCount !== null && (!Number.isSafeInteger(visibleCount) || visibleCount < shownCount || visibleCount > edgeCount)) {
    throw Object.assign(new RangeError(`${context}: the visible count is null or from the edges drawn to the graph's.`), { code: 'figure-edges-visible-count' });
  }
  if (!(records instanceof Uint32Array) || records.length !== shownCount * CONNECTIVITY_RECORD_WORDS) {
    throw new ContractError('figure-edges-records', `${context} must hold three words an edge drawn.`);
  }
  if (!Number.isFinite(lineWidth) || lineWidth <= 0 || !Number.isFinite(alpha) || alpha < 0 || alpha > 1) {
    throw Object.assign(new RangeError(`${context}: the line has a positive width and an opacity from 0 to 1.`), { code: 'figure-edges-line' });
  }
  if (!Array.isArray(color) || color.length !== 3 || color.some(byte => !Number.isInteger(byte) || byte < 0 || byte > 255)) {
    throw new ContractError('figure-edges-color', `${context}: the line color is three bytes.`);
  }
}

/**
 * What a figure records of the edges a panel draws (`meta.views[].edges`):
 * how many are drawn, of how many visible (null while counted), of the
 * graph's.
 *
 * @param {FigureEdges} edges
 * @returns {{drawn: number, visible: number|null, total: number}}
 */
export function edgesProvenance(edges) {
  return { drawn: edges.shownCount, visible: edges.visibleCount, total: edges.edgeCount };
}

/**
 * The edges as the point pass draws them (`rasterizePointsWebgl`'s `edges`):
 * the selection records, gathered there from the pass's own positions, and
 * the line (its width in CSS pixels, drawn there at the pane's pixel ratio),
 * its color as the screen's uniform (each byte over 255).
 *
 * @param {FigureEdges|null} edges
 * @returns {{records: Uint32Array, lineWidth: number, color: number[], alpha: number}|null}
 */
export function rasterEdgesOf(edges) {
  if (edges === null) return null;
  return {
    records: edges.records,
    lineWidth: edges.lineWidth,
    color: edges.color.map(byte => byte / 255),
    alpha: edges.alpha,
  };
}

/** Distance from the eye of a model-space point, through the pane's view and model matrices. */
function eyeDistanceOf(view, model) {
  const mv = new Float64Array(16);
  for (let column = 0; column < 4; column++) {
    for (let row = 0; row < 4; row++) {
      let sum = 0;
      for (let k = 0; k < 4; k++) sum += view[k * 4 + row] * model[column * 4 + k];
      mv[column * 4 + row] = sum;
    }
  }
  return (x, y, z) => {
    const ex = mv[0] * x + mv[4] * y + mv[8] * z + mv[12];
    const ey = mv[1] * x + mv[5] * y + mv[9] * z + mv[13];
    const ez = mv[2] * x + mv[6] * y + mv[10] * z + mv[14];
    return Math.sqrt(ex * ex + ey * ey + ez * ez);
  };
}

/**
 * The edges of one pane on the plot, one at a time and in the order the pane
 * draws them: each one's ends in plot units, cut at the near and far planes,
 * with the opacity at each end. With them the width of every line, the pane's
 * drawn width (`drawnLineWidth` at its pixel ratio) on the plot, and the
 * color. Nothing is held for an edge, so a graph of any size is drawn in the
 * memory of its records.
 *
 * @param {object} options
 * @param {FigureEdges} options.edges
 * @param {Float32Array} options.positions - the pane's cells, `dimension` values each
 * @param {1|2|3} options.dimension
 * @param {object} options.renderState - the pane's (`mvpMatrix`, `viewMatrix`, `modelMatrix`, viewport, fog,
 *   `pixelRatio`)
 * @param {{x: number, y: number, width: number, height: number}} options.plotRect
 * @param {object|null} [options.crop]
 * @returns {{width: number, color: ReadonlyArray<number>,
 *   forEachEdge: (onEdge: (x1: number, y1: number, x2: number, y2: number, a1: number, a2: number) => void) => void}}
 */
export function planConnectivityFigure({ edges, positions, dimension, renderState, plotRect, crop = null }) {
  const { records, lineWidth, alpha } = edges;
  const cells = requireEdgeSources(records, positions, dimension);
  const strengths = new Float32Array(records.buffer, records.byteOffset, records.length);
  const projection = createPlotProjection({ renderState, plotRect, crop });
  const mvp = renderState.mvpMatrix;
  const eyeDistance = eyeDistanceOf(renderState.viewMatrix, renderState.modelMatrix);
  const scale = fogScale(renderState.fogDensity, renderState.fogNear, renderState.fogFar);
  const opacityAt = (point, strength) => (
    alpha * strength * fogOpacityAt(2 ** (-scale * Math.max(eyeDistance(point[0], point[1], point[2]) - renderState.fogNear, 0)))
  );
  /** A cell's position, or null for one its embedding does not place. */
  const placeOf = (edge, cell) => {
    if (cell >= cells) throw unknownCell(edge, cell, cells);
    const at = cell * dimension;
    if (positions[at] !== positions[at]) return null;
    return [positions[at], dimension > 1 ? positions[at + 1] : 0, dimension > 2 ? positions[at + 2] : 0];
  };
  return {
    // The quad's width in the pane's drawn pixels, on the plot.
    width: drawnLineWidth(lineWidth, renderState.pixelRatio) * projection.scale,
    color: edges.color,
    forEachEdge(onEdge) {
      for (let record = 0; record < records.length; record += CONNECTIVITY_RECORD_WORDS) {
        const edge = record / CONNECTIVITY_RECORD_WORDS;
        const source = placeOf(edge, records[record]);
        const destination = placeOf(edge, records[record + 1]);
        // An edge to or from a cell its embedding does not place is not drawn.
        if (source === null || destination === null) continue;
        const range = clipSegmentDepthRange(toClipSpace(mvp, source), toClipSpace(mvp, destination));
        if (range === null) continue;
        const [t0, t1] = range;
        const p1 = projection.toPlot(toClipSpace(mvp, lerpPoint(source, destination, t0)));
        const p2 = projection.toPlot(toClipSpace(mvp, lerpPoint(source, destination, t1)));
        if (p1 === null || p2 === null) continue;
        // The opacity is linear along the edge in model space, so a cut end
        // takes the endpoints' opacities at its parameter.
        const strength = strengths[record + 2];
        const a0 = opacityAt(source, strength);
        const a1 = opacityAt(destination, strength);
        onEdge(p1.x, p1.y, p2.x, p2.y, a0 + (a1 - a0) * t0, a0 + (a1 - a0) * t1);
      }
    },
  };
}

/**
 * Sketch one pane's edges on a canvas (the preview of a look drawn as dots):
 * each line at its mean opacity, in one path for each opacity byte, so even
 * a quarter of a million edges is a few hundred strokes. The file draws them
 * exactly (`writeSvgEdgeMarkup`, or the point pass).
 *
 * @param {CanvasRenderingContext2D|OffscreenCanvasRenderingContext2D} ctx
 * @param {Parameters<typeof planConnectivityFigure>[0]} pane
 * @param {{leastWidth: number}} options - the thinnest line drawn (the preview's: a CSS pixel of the screen)
 */
export function sketchConnectivityFigure(ctx, pane, { leastWidth }) {
  const plan = planConnectivityFigure(pane);
  // Each line's ends and opacity byte, then the lines in the order of their bytes.
  const ends = new Float32Array(pane.edges.shownCount * 4);
  const bytes = new Uint8Array(pane.edges.shownCount);
  const starts = new Uint32Array(257);
  let drawn = 0;
  plan.forEachEdge((x1, y1, x2, y2, a1, a2) => {
    const byte = Math.round(((a1 + a2) / 2) * 255);
    if (byte === 0) return;
    ends[drawn * 4] = x1;
    ends[drawn * 4 + 1] = y1;
    ends[drawn * 4 + 2] = x2;
    ends[drawn * 4 + 3] = y2;
    bytes[drawn++] = byte;
    starts[byte + 1]++;
  });
  for (let byte = 1; byte <= 256; byte++) starts[byte] += starts[byte - 1];
  const order = new Uint32Array(drawn);
  const next = starts.slice();
  for (let line = 0; line < drawn; line++) order[next[bytes[line]]++] = line;

  const [r, g, b] = plan.color;
  ctx.save();
  ctx.lineCap = 'butt';
  ctx.lineWidth = Math.max(plan.width, leastWidth);
  for (let byte = 1; byte <= 255; byte++) {
    if (starts[byte] === starts[byte + 1]) continue;
    ctx.strokeStyle = `rgba(${r},${g},${b},${byte / 255})`;
    ctx.beginPath();
    for (let at = starts[byte]; at < starts[byte + 1]; at++) {
      const line = order[at] * 4;
      ctx.moveTo(ends[line], ends[line + 1]);
      ctx.lineTo(ends[line + 2], ends[line + 3]);
    }
    ctx.stroke();
  }
  ctx.restore();
}
