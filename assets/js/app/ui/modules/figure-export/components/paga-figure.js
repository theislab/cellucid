/**
 * @fileoverview The PAGA graph of a figure: the plan the screen draws
 * (`rendering/overlays/paga/paga-plan.js`), projected onto the plot with
 * the figure's camera and drawn as vector shapes, the same in PNG, SVG and
 * the preview.
 *
 * A figure draws the plan the PAGA controls handed the viewer for that view
 * (`paga-overlay-controls.js` `planFor`), never one of its own, so the
 * figure and the screen draw the same nodes, at the same centroids, in the
 * same colors, and the same edges at the same widths and opacities. Only
 * what belongs to the surface is the figure's:
 *
 * - **Placement.** A node's centre is its centroid through the view's
 *   camera, placed on the plot as every layer is (`utils/plot-fit.js`). Its
 *   sizes are the plan's CSS pixels times the plot units a CSS pixel of the
 *   pane covers (the pane's device pixels a CSS pixel, times the plot's
 *   scale), so a node is as large beside the cells as on screen. A node or
 *   edge end behind the camera is not drawn; one off the plot is cut by its
 *   clip, as the pane's edge cuts it.
 * - **Ink.** Edges and node outlines take the ink of the figure's paper
 *   (`pagaInk`, the rule the screen applies to its background), so a figure
 *   on white paper from a dark screen draws dark edges. A transparent figure
 *   is taken to be laid on paper, as its annotations are (`utils/figure-ink.js`).
 * - **Shapes.** An edge runs from the rim of one node to the rim of the
 *   other, never thinner than one pixel of the pane, at the opacity the
 *   screen draws it with (its byte); a transition's head ends at its
 *   target's rim.
 * - **The preview's lines.** A PNG or SVG draws every size as the exact
 *   product, as it draws the cells. The preview shows the figure at a
 *   fraction of its size, where the pane's 1.25-pixel outlines and thin
 *   edges come to a fraction of a screen pixel and a node over its own
 *   group's cells is seen nowhere; it asks for no line (an edge, a node's
 *   outline, ring or halo) thinner than a CSS pixel of the screen
 *   (`leastLine`), as it draws no cell smaller than 1.2. A node is a disc of the shared disc program's bands
 *   (`pagaNodeDisc`): its color inside an ink outline, or, hidden, a ring of
 *   its color between ink lines. Edges are drawn first, then the nodes back
 *   to front under the figure's camera (`orderPagaNodes`), as the screen
 *   draws them.
 *
 * The SVG writes `<g class="cellucid-paga">`, a `<g data-edge>` an edge (a
 * `<line>`, and a `<polygon>` head for a transition) and a `<g data-group>` a
 * node (its `<circle>`s), named by the groups' categories, so an editor and
 * a reader of the file can tell what each shape is.
 *
 * A key says what the graph is ("PAGA graph: paga of clusters, edges ≥
 * 0.01", `pagaLegendKey`): a row of the figure's legend, or, in a figure
 * without one, a box in the plot's bottom-left corner (the vector field's
 * key takes the bottom-right one, the badge and the orientation indicator
 * the top corners).
 *
 * Pure: the caller hands the graph (`figure-export-engine.js`), and the
 * builders draw one plan (`planPagaFigure`), so PNG and SVG agree.
 *
 * @module ui/modules/figure-export/components/paga-figure
 */

import { escapeXml } from '../../../../utils/dom-utils.js';
import { categoryDisplayName } from '../../../../actions/targets/names.js';
import { rgb01OfHex } from '../../../../../utils/hex-color.js';
import {
  createPagaNodeOrder,
  isPagaPlan,
  orderPagaNodes,
  pagaInk,
  pagaNodeDisc,
} from '../../../../../rendering/overlays/paga/paga-plan.js';
import { drawnLineWidth } from '../../../../../rendering/shaders/edge-grid-shaders.js';
import { createPlotPlacement, projectOntoSource } from '../utils/plot-fit.js';
import { textMeasureIn, wrapWords } from '../../../../../utils/text-measure.js';
import { pagaEdgesText } from '../../../../exports/figure/overlay-fidelity.js';
import { ContractError } from '../../../../../utils/errors.js';

/**
 * The graph a view draws, as a figure carries it (`planFor` of the PAGA
 * controls): its plan, the result's name, the obs key of its groups, and
 * their categories, the plan's groups in order.
 *
 * @typedef {Readonly<{
 *   plan: import('../../../../../rendering/overlays/paga/paga-plan.js').PagaPlan,
 *   name: string, groups: string, categories: ReadonlyArray<string|number|boolean>
 * }>} FigurePagaGraph
 */

const GRAPH_KEYS = Object.freeze(['categories', 'groups', 'name', 'plan']);

/**
 * Hold a view's graph to its shape: null, or a plan made by `planPagaGraph`
 * for a view of `dimension`, named, with a category a group.
 *
 * @param {unknown} graph
 * @param {number} dimension - the view's dimension
 * @param {string} context
 * @returns {FigurePagaGraph|null}
 */
export function assertFigurePagaGraph(graph, dimension, context) {
  if (graph === null) return null;
  if (graph === undefined || typeof graph !== 'object' || Array.isArray(graph)) {
    throw new ContractError('figure-groups-graph', `${context} must be a view's PAGA graph or null.`);
  }
  const keys = Object.keys(graph).sort();
  if (keys.length !== GRAPH_KEYS.length || keys.some((key, index) => key !== GRAPH_KEYS[index])) {
    throw new ContractError('figure-groups-keys', `${context} must have exactly ${GRAPH_KEYS.join(', ')}.`);
  }
  const { plan, name, groups, categories } = /** @type {any} */ (graph);
  if (!isPagaPlan(plan)) throw new ContractError('figure-groups-plan', `${context}.plan must be a plan the PAGA overlay draws (planPagaGraph).`);
  if (plan.dimension !== dimension) throw Object.assign(new RangeError(`${context}.plan is of a ${plan.dimension}-dimensional view; its view has ${dimension}.`), { code: 'figure-groups-dimension' });
  for (const [label, value] of [['name', name], ['groups', groups]]) {
    if (typeof value !== 'string' || value.length === 0) throw new ContractError('figure-groups-text', `${context}.${label} must be a non-empty string.`);
  }
  if (!Array.isArray(categories) || plan.nodes.some(node => node.group >= categories.length)) {
    throw new ContractError('figure-groups-names', `${context}.categories must name every group of its plan.`);
  }
  return /** @type {FigurePagaGraph} */ (graph);
}

/** A group's name as the legend writes it. */
const groupName = (graph, group) => categoryDisplayName(graph.categories[group]);

/**
 * What a figure records of the graph a panel draws (its provenance): the
 * result, its groups, the edges' kind and threshold, and how many nodes and
 * edges are drawn.
 *
 * @param {FigurePagaGraph} graph
 * @returns {{name: string, groups: string, edges: string, threshold: number, nodes: number, drawnEdges: number}}
 */
export function pagaProvenance(graph) {
  const { plan } = graph;
  return {
    name: graph.name,
    groups: graph.groups,
    edges: plan.style.edges,
    threshold: plan.style.threshold,
    nodes: plan.nodes.length,
    drawnEdges: plan.edges.length,
  };
}

/**
 * The key of a view's graph as a legend lists it (`planLegend` `pagaKey`).
 *
 * @param {FigurePagaGraph} graph
 * @returns {{label: string}}
 */
export function pagaLegendKey(graph) {
  return { label: `PAGA graph: ${graph.name} of ${graph.groups}, ${pagaEdgesText(graph.plan.style)}` };
}

/** The paper a figure's graph is drawn on, RGB from 0 to 1: a transparent figure is laid on paper. */
function paperOf(background, backgroundColor) {
  if (background === 'transparent') return [1, 1, 1];
  const rgb = rgb01OfHex(backgroundColor);
  if (rgb === null) throw new ContractError('figure-groups-paper', 'A figure\'s PAGA graph needs its paper as an exact #RRGGBB color.');
  return rgb;
}

const cssOf = rgba => `rgb(${rgba[0]},${rgba[1]},${rgba[2]})`;

/**
 * One node as drawn: its centre and bands in plot units (`radius` to the
 * stroke's outer edge, `stroke` its width, `halo` on each side of it), its
 * colors (null: none), its group's name and whether it is hollow.
 *
 * @typedef {{x: number, y: number, radius: number, stroke: number, halo: number, fill: string|null,
 *   strokeColor: string, haloColor: string|null, group: string, hollow: boolean}} PagaFigureNode
 */

/**
 * One edge as drawn: its line in plot units, its width and opacity, its head
 * (tip, then the two corners of its base) or null, its groups' names.
 *
 * @typedef {{x0: number, y0: number, x1: number, y1: number, width: number, opacity: number,
 *   head: number[]|null, from: string, to: string, arrow: boolean}} PagaFigureEdge
 */

/**
 * The graph of one plot: its edges and nodes in drawing order, in plot
 * units, and its ink.
 *
 * @param {object} options
 * @param {FigurePagaGraph} options.graph
 * @param {object} options.renderState - the view's: its `mvpMatrix`, viewport and `pixelRatio`
 * @param {{x: number, y: number, width: number, height: number}} options.plotRect
 * @param {object|null} [options.crop]
 * @param {string} options.background - the figure's background mode
 * @param {string} options.backgroundColor - its paper, #RRGGBB
 * @param {number} [options.leastLine] - the least width of a line in plot units: the preview's CSS pixel; 0, the exact width
 * @returns {{ink: string, edges: PagaFigureEdge[], nodes: PagaFigureNode[], key: {label: string}}}
 */
export function planPagaFigure({ graph, renderState, plotRect, crop = null, background, backgroundColor, leastLine = 0 }) {
  if (!(Number.isFinite(leastLine) && leastLine >= 0)) {
    throw new ContractError('figure-groups-least-line', 'A figure\'s PAGA graph takes the least width of a line as plot units, 0 or more (leastLine).');
  }
  const { plan } = graph;
  const { source, scale } = createPlotPlacement({ renderState, plotRect, crop });
  const { pixelRatio } = renderState;
  if (!(Number.isFinite(pixelRatio) && pixelRatio > 0)) {
    throw new ContractError('figure-groups-pixel-ratio', 'A figure\'s PAGA graph needs its pane\'s device pixels a CSS pixel (renderState.pixelRatio).');
  }
  // Plot units a CSS pixel of the pane covers, and a pixel of the pane.
  const css = pixelRatio * scale;
  const inkBytes = pagaInk(paperOf(background, backgroundColor));
  const ink = cssOf(inkBytes);
  const mvp = renderState.mvpMatrix;
  const count = plan.nodes.length;
  const placed = new Float64Array(count * 2);
  const inFront = new Uint8Array(count);
  const at = new Float64Array(3);
  for (let index = 0; index < count; index++) {
    const [x, y, z] = plan.nodes[index].position;
    if (!projectOntoSource(mvp, source, x, y, z, at)) continue;
    inFront[index] = 1;
    placed[index * 2] = plotRect.x + at[0] * scale;
    placed[index * 2 + 1] = plotRect.y + at[1] * scale;
  }

  /** @type {PagaFigureEdge[]} */
  const edges = [];
  for (const edge of plan.edges) {
    if (!inFront[edge.a] || !inFront[edge.b]) continue;
    const ax = placed[edge.a * 2];
    const ay = placed[edge.a * 2 + 1];
    const bx = placed[edge.b * 2];
    const by = placed[edge.b * 2 + 1];
    const trimFrom = plan.nodes[edge.a].radiusPx * css;
    const trimTo = plan.nodes[edge.b].radiusPx * css;
    const head = edge.headLengthPx * css;
    const span = Math.hypot(bx - ax, by - ay);
    // The nodes overlap: the edge is under them.
    if (span <= trimFrom + trimTo + head) continue;
    const ux = (bx - ax) / span;
    const uy = (by - ay) / span;
    const end = trimTo + head;
    const half = edge.headHalfWidthPx * css;
    edges.push({
      x0: ax + ux * trimFrom,
      y0: ay + uy * trimFrom,
      x1: bx - ux * end,
      y1: by - uy * end,
      // The pane's drawn width (never under a pixel of it), nor thinner than the least asked for.
      width: Math.max(drawnLineWidth(edge.widthPx, pixelRatio) * scale, leastLine),
      // The byte the screen draws the edge's opacity in.
      opacity: Math.round(edge.alpha * 255) / 255,
      head: edge.arrow
        ? [bx - ux * trimTo, by - uy * trimTo, bx - ux * end - uy * half, by - uy * end + ux * half, bx - ux * end + uy * half, by - uy * end - ux * half]
        : null,
      from: groupName(graph, plan.nodes[edge.a].group),
      to: groupName(graph, plan.nodes[edge.b].group),
      arrow: edge.arrow,
    });
  }

  /** @type {PagaFigureNode[]} */
  const nodes = [];
  const order = orderPagaNodes(plan, mvp, createPagaNodeOrder(count));
  for (let drawn = 0; drawn < count; drawn++) {
    const index = order[drawn];
    if (!inFront[index]) continue;
    const node = plan.nodes[index];
    const look = pagaNodeDisc(node, inkBytes);
    const stroke = Math.max(look.stroke * css, leastLine);
    nodes.push({
      x: placed[index * 2],
      y: placed[index * 2 + 1],
      // The rim holds its outline.
      radius: Math.max(look.radius * css, stroke),
      stroke,
      halo: look.halo > 0 ? Math.max(look.halo * css, leastLine) : 0,
      fill: look.fill[3] === 0 ? null : cssOf(look.fill),
      strokeColor: cssOf(look.strokeColor),
      haloColor: look.halo > 0 && look.haloColor[3] > 0 ? cssOf(look.haloColor) : null,
      group: groupName(graph, node.group),
      hollow: node.hollow,
    });
  }
  return { ink, edges, nodes, key: pagaLegendKey(graph) };
}

const f = value => value.toFixed(2);

/** An edge as named in the SVG: "A – B", a transition "A → B". */
const edgeName = edge => `${edge.from} ${edge.arrow ? '→' : '–'} ${edge.to}`;

/**
 * The key inside the plot's bottom-left corner: its lines (wrapped at words
 * to the plot), its glyph and box, in plot units, at the figure's text size.
 */
function planInPlotKey(figure, { plotRect, fontFamily, fontSizePx }) {
  const measure = textMeasureIn(fontFamily);
  const size = Math.max(8, fontSizePx * 0.85);
  const pad = size * 0.5;
  const glyph = size * 2.2;
  const room = plotRect.width - pad * 4 - glyph;
  const label = figure.key.label;
  const lines = measure(label, size) <= room ? [label] : wrapWords(label, room, size, measure);
  const width = glyph + Math.max(...lines.map(line => measure(line, size))) + pad * 2;
  const height = size * (1.4 * (lines.length - 1) + 1.2) + pad * 2;
  const x = plotRect.x + pad;
  const y = Math.max(plotRect.y + pad, plotRect.y + plotRect.height - height - pad);
  const firstBaseline = y + pad + size;
  return { lines, size, pad, glyph, x, y, width, height, firstBaseline, glyphY: firstBaseline - size * 0.35 };
}

/** The key's glyph: two small nodes joined by an edge, in the figure's ink. */
function glyphShapes(key) {
  const r = key.size * 0.28;
  const x0 = key.x + key.pad + r;
  const x1 = key.x + key.pad + key.size * 1.6 - r;
  return { r, x0, x1, y: key.glyphY };
}

/**
 * The graph and, in a figure without a legend, its key, as SVG markup (plot
 * space).
 *
 * @param {ReturnType<typeof planPagaFigure>} figure
 * @param {{plotRect: object, ink: object, fontFamily: string, fontSizePx: number, inPlotKey: boolean}} style -
 *   `ink`: the figure's annotation ink (`utils/figure-ink.js`), for the key's box
 * @returns {string}
 */
export function renderSvgPaga(figure, { plotRect, ink, fontFamily, fontSizePx, inPlotKey }) {
  if (typeof inPlotKey !== 'boolean') throw new ContractError('figure-groups-key-place', 'A PAGA graph is drawn with its key in the plot or in the legend (inPlotKey).');
  const parts = [`<g class="cellucid-paga">`];
  const edgeInk = escapeXml(figure.ink);
  for (const edge of figure.edges) {
    const opacity = edge.opacity.toFixed(4);
    parts.push(`<g data-edge="${escapeXml(edgeName(edge))}">`
      + `<line x1="${f(edge.x0)}" y1="${f(edge.y0)}" x2="${f(edge.x1)}" y2="${f(edge.y1)}" stroke="${edgeInk}" stroke-width="${f(edge.width)}" stroke-opacity="${opacity}"/>`
      + (edge.head === null ? '' : `<polygon points="${edge.head.map(f).join(' ')}" fill="${edgeInk}" fill-opacity="${opacity}"/>`)
      + '</g>');
  }
  for (const node of figure.nodes) {
    // The stroke's band [radius - stroke, radius] is a stroke centred inside the rim.
    const middle = f(node.radius - node.stroke / 2);
    parts.push(`<g data-group="${escapeXml(node.group)}">`
      + (node.haloColor === null ? '' : `<circle cx="${f(node.x)}" cy="${f(node.y)}" r="${middle}" fill="none" stroke="${escapeXml(node.haloColor)}" stroke-width="${f(node.stroke + node.halo * 2)}"/>`)
      + `<circle cx="${f(node.x)}" cy="${f(node.y)}" r="${middle}" fill="${node.fill === null ? 'none' : escapeXml(node.fill)}" stroke="${escapeXml(node.strokeColor)}" stroke-width="${f(node.stroke)}"/>`
      + '</g>');
  }
  parts.push('</g>');
  if (inPlotKey) {
    const key = planInPlotKey(figure, { plotRect, fontFamily, fontSizePx });
    const glyph = glyphShapes(key);
    const textX = key.x + key.pad + key.glyph;
    parts.push(`<g class="cellucid-paga-key" font-family="${escapeXml(fontFamily)}" font-size="${f(key.size)}">`
      + `<rect x="${f(key.x)}" y="${f(key.y)}" width="${f(key.width)}" height="${f(key.height)}" rx="${f(key.size * 0.3)}" fill="${escapeXml(ink.surface)}" fill-opacity="0.85" stroke="${escapeXml(ink.frame)}"/>`
      + `<line x1="${f(glyph.x0)}" y1="${f(glyph.y)}" x2="${f(glyph.x1)}" y2="${f(glyph.y)}" stroke="${escapeXml(ink.surfaceInk)}" stroke-width="${f(Math.max(1, key.size * 0.12))}"/>`
      + [glyph.x0, glyph.x1].map(cx => `<circle cx="${f(cx)}" cy="${f(glyph.y)}" r="${f(glyph.r)}" fill="${escapeXml(ink.surface)}" stroke="${escapeXml(ink.surfaceInk)}" stroke-width="${f(Math.max(1, key.size * 0.1))}"/>`).join('')
      + key.lines.map((line, index) => `<text x="${f(textX)}" y="${f(key.firstBaseline + index * key.size * 1.4)}" fill="${escapeXml(ink.surfaceInk)}">${escapeXml(line)}</text>`).join('')
      + '</g>');
  }
  return parts.join('');
}

/**
 * The graph and, in a figure without a legend, its key, on a Canvas2D
 * context (plot space), cut to the plot.
 *
 * @param {CanvasRenderingContext2D} ctx
 * @param {ReturnType<typeof planPagaFigure>} figure
 * @param {{plotRect: object, ink: object, fontFamily: string, fontSizePx: number, inPlotKey: boolean}} style
 */
export function drawCanvasPaga(ctx, figure, { plotRect, ink, fontFamily, fontSizePx, inPlotKey }) {
  if (typeof inPlotKey !== 'boolean') throw new ContractError('figure-groups-key-place', 'A PAGA graph is drawn with its key in the plot or in the legend (inPlotKey).');
  ctx.save();
  ctx.beginPath();
  ctx.rect(plotRect.x, plotRect.y, plotRect.width, plotRect.height);
  ctx.clip();
  ctx.lineCap = 'butt';
  ctx.strokeStyle = figure.ink;
  ctx.fillStyle = figure.ink;
  for (const edge of figure.edges) {
    ctx.globalAlpha = edge.opacity;
    ctx.lineWidth = edge.width;
    ctx.beginPath();
    ctx.moveTo(edge.x0, edge.y0);
    ctx.lineTo(edge.x1, edge.y1);
    ctx.stroke();
    if (edge.head !== null) {
      ctx.beginPath();
      ctx.moveTo(edge.head[0], edge.head[1]);
      ctx.lineTo(edge.head[2], edge.head[3]);
      ctx.lineTo(edge.head[4], edge.head[5]);
      ctx.closePath();
      ctx.fill();
    }
  }
  ctx.globalAlpha = 1;
  for (const node of figure.nodes) {
    const middle = node.radius - node.stroke / 2;
    if (node.haloColor !== null) {
      ctx.strokeStyle = node.haloColor;
      ctx.lineWidth = node.stroke + node.halo * 2;
      ctx.beginPath();
      ctx.arc(node.x, node.y, middle, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.arc(node.x, node.y, middle, 0, Math.PI * 2);
    if (node.fill !== null) {
      ctx.fillStyle = node.fill;
      ctx.fill();
    }
    ctx.strokeStyle = node.strokeColor;
    ctx.lineWidth = node.stroke;
    ctx.stroke();
  }
  if (inPlotKey) {
    const key = planInPlotKey(figure, { plotRect, fontFamily, fontSizePx });
    const glyph = glyphShapes(key);
    ctx.globalAlpha = 0.85;
    ctx.fillStyle = ink.surface;
    ctx.fillRect(key.x, key.y, key.width, key.height);
    ctx.globalAlpha = 1;
    ctx.strokeStyle = ink.frame;
    ctx.lineWidth = 1;
    ctx.strokeRect(key.x, key.y, key.width, key.height);
    ctx.strokeStyle = ink.surfaceInk;
    ctx.lineWidth = Math.max(1, key.size * 0.12);
    ctx.beginPath();
    ctx.moveTo(glyph.x0, glyph.y);
    ctx.lineTo(glyph.x1, glyph.y);
    ctx.stroke();
    ctx.lineWidth = Math.max(1, key.size * 0.1);
    ctx.fillStyle = ink.surface;
    for (const cx of [glyph.x0, glyph.x1]) {
      ctx.beginPath();
      ctx.arc(cx, glyph.y, glyph.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    ctx.fillStyle = ink.surfaceInk;
    ctx.font = `${key.size}px ${fontFamily}`;
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
    key.lines.forEach((line, index) => ctx.fillText(line, key.x + key.pad + key.glyph, key.firstBaseline + index * key.size * 1.4));
  }
  ctx.restore();
}

/**
 * A view's PAGA graph as SVG, or '' when it draws none: what each SVG panel
 * calls with its own snapshot.
 *
 * @param {object} options - the view's `data` (its `paga`), render state,
 *   plot, crop, the figure's background, the preview's least line
 *   (`leastLine`), ink, font and where its key goes
 * @returns {string}
 */
export function pagaSvgOf({ data, renderState, plotRect, crop, background, backgroundColor, leastLine, ink, fontFamily, fontSizePx, inPlotKey }) {
  if (data.paga === null || data.paga === undefined) return '';
  const figure = planPagaFigure({ graph: data.paga, renderState, plotRect, crop, background, backgroundColor, leastLine });
  return renderSvgPaga(figure, { plotRect, ink, fontFamily, fontSizePx, inPlotKey });
}

/**
 * A view's PAGA graph on a canvas, when it draws one: what each PNG panel
 * and the preview call with their own snapshot.
 *
 * @param {CanvasRenderingContext2D} ctx
 * @param {object} options - as `pagaSvgOf`
 */
export function drawCanvasPagaOf(ctx, { data, renderState, plotRect, crop, background, backgroundColor, leastLine, ink, fontFamily, fontSizePx, inPlotKey }) {
  if (data.paga === null || data.paga === undefined) return;
  const figure = planPagaFigure({ graph: data.paga, renderState, plotRect, crop, background, backgroundColor, leastLine });
  drawCanvasPaga(ctx, figure, { plotRect, ink, fontFamily, fontSizePx, inPlotKey });
}
