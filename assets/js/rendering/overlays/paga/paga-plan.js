/**
 * @fileoverview The PAGA graph as it is drawn in one view: its plan. The
 * screen (`paga-overlay.js`) draws a view's plan with WebGL, and a figure
 * projects the same plan with the figure's camera and draws it as vector
 * shapes, so the two cannot disagree on what is drawn: which groups have a
 * node, where and how large, which edges join them, how wide and how
 * strong.
 *
 * A plan is made from a graph of groups (`data/anndata/paga-record.js`
 * `PagaRecord`) whose groups are, in order, the categories of the groups
 * field the view shows: only such a record is drawn (`pagaAligned` says
 * whether one is; a record that is not cannot be planned).
 *
 * - **Nodes** sit at the groups' centroids in the view's embedding (render
 *   space, the normalized positions the view draws), one per category that
 *   has a centroid there. A category with none (no cell of it placed in
 *   that embedding) has no node, and is counted (`dropped.groups`). A
 *   node's area grows with its group's cells, as `sc.pl.paga` scales its
 *   nodes by the group sizes: its radius is `nodeSize × (4 + 14 ×
 *   √(cells / most cells))` CSS pixels. Its fill is its group's color in
 *   the legend, outlined in the surface's ink (`pagaNodeDisc`). A group none
 *   of whose cells the view shows is drawn hollow, a ring of its color, so
 *   the graph stays whole and the view's hidden groups are seen.
 * - **Edges**, of the kind chosen (the connectivities, their spanning tree,
 *   or a stored velocity PAGA's transitions), are those of weight at least
 *   the threshold, as `sc.pl.paga` keeps them (its `threshold`, 0.01 by
 *   default; float32 weights meet it in float32, as numpy compares them).
 *   An edge's width is `edgeWidth × max(0.75, 6 × w)` CSS pixels
 *   and its opacity `opacity × (0.35 + 0.65 × w)`, half that where it meets
 *   a hollow node; `w` is the weight held to [0, 1]. An edge one of whose
 *   groups has no node is not drawn, and is counted (`dropped.edges`). A
 *   transition is an arrow from its source to its target. Edges are drawn
 *   in the surface's ink (`pagaInk`), from the rim of one node to the rim
 *   of the other; an arrow's head ends at its target's rim.
 *
 * Everything in a plan is in render space and CSS pixels, and none of it
 * depends on the surface: the ink is the surface's own (its background) and
 * the order of the nodes in 3D is its camera's (`orderPagaNodes`).
 *
 * Pure: importable in Node, a worker and the page.
 *
 * @module rendering/overlays/paga/paga-plan
 */

import { highlightRingColorFor } from '../../shaders/high-perf-shaders.js';
import { NO_COLOR } from '../shared/disc-program.js';
import { formatCountOf } from '../../../utils/format-units.js';
import { ContractError } from '../../../utils/errors.js';

/** The edges a plan can draw: the record's members of a graph of groups. */
const PAGA_EDGE_KINDS = Object.freeze(['connectivities', 'tree', 'transitions']);

/**
 * The style of a plan at its defaults: every connectivity edge of weight at
 * least `sc.pl.paga`'s default threshold, nodes and edges at their base size,
 * edges at 85% opacity.
 */
export const PAGA_DEFAULT_STYLE = Object.freeze({
  edges: 'connectivities',
  threshold: 0.01,
  nodeSize: 1,
  edgeWidth: 1,
  opacity: 0.85,
});

/** A node's radius in CSS pixels at node size 1: the smallest group's, and what the largest adds. */
const NODE_RADIUS_BASE = 4;
const NODE_RADIUS_SPAN = 14;
/** The ink outline of a node, in CSS pixels. */
export const PAGA_NODE_OUTLINE_PX = 1.25;
/** The ring of a hollow node, in CSS pixels, inside its ink outline. */
const HOLLOW_RING_PX = 2.5;
/** An edge's width in CSS pixels at edge width 1: `max(EDGE_WIDTH_LEAST, EDGE_WIDTH_PER_WEIGHT × w)`. */
const EDGE_WIDTH_LEAST = 0.75;
const EDGE_WIDTH_PER_WEIGHT = 6;
/** An edge's opacity at full opacity: `EDGE_ALPHA_LEAST + (1 - EDGE_ALPHA_LEAST) × w`. */
const EDGE_ALPHA_LEAST = 0.35;
/** An arrow's head, in CSS pixels: its length grows with the edge's width; its half width is a share of its length. */
const ARROW_LENGTH_BASE = 4;
const ARROW_LENGTH_PER_WIDTH = 2.5;
const ARROW_HALF_WIDTH_SHARE = 0.45;

/** The ink of a graph on a light surface and on a dark one: RGB bytes. */
export const PAGA_INK = Object.freeze({
  light: Object.freeze([0x30, 0x35, 0x3c]),
  dark: Object.freeze([0xd7, 0xdb, 0xe0]),
});

/**
 * The ink of a graph drawn on a surface of `background` (RGB, 0 to 1): the
 * dark ink on a light surface, the light ink on a dark one. A surface is
 * light where black contrasts with it more than white (the rule of the
 * highlight ring, `highlightRingColorFor`), so the screen and a figure on
 * paper of another color each take their own.
 *
 * @param {ArrayLike<number>} background
 * @returns {ReadonlyArray<number>}
 */
export function pagaInk(background) {
  if (background === null || typeof background !== 'object' || background.length !== 3) {
    throw new ContractError('paga-background', 'A surface\'s background is three numbers, RGB from 0 to 1.');
  }
  for (let channel = 0; channel < 3; channel++) {
    const value = background[channel];
    if (!(value >= 0 && value <= 1)) throw Object.assign(new RangeError('A surface\'s background is three numbers, RGB from 0 to 1.'), { code: 'paga-background' });
  }
  const ring = highlightRingColorFor(background);
  return ring[0] === 0 ? PAGA_INK.light : PAGA_INK.dark;
}

/**
 * One node of a plan: its group (the category's index in the record), its
 * centre in render space (missing axes 0), its radius in CSS pixels, its
 * group's color (RGBA bytes, opaque) and whether the view hides every cell of
 * its group.
 *
 * @typedef {Readonly<{group: number, position: ReadonlyArray<number>, radiusPx: number, rgba: ReadonlyArray<number>, hollow: boolean}>} PagaNode
 */

/**
 * One edge of a plan: its two nodes (indices into the plan's nodes; an
 * arrow's source is `a` and its target `b`), its weight as recorded, its
 * width in CSS pixels, its opacity (0 to 1), and its head in CSS pixels
 * (0 for an edge that is no arrow).
 *
 * @typedef {Readonly<{a: number, b: number, weight: number, widthPx: number, alpha: number, arrow: boolean, headLengthPx: number, headHalfWidthPx: number}>} PagaEdge
 */

/**
 * @typedef {Readonly<{edges: 'connectivities'|'tree'|'transitions', threshold: number, nodeSize: number, edgeWidth: number, opacity: number}>} PagaStyle
 */

/**
 * The plan of a PAGA graph in one view: the layout whose centroids place its
 * nodes, the view's dimension, the style it was made with, its nodes in
 * group order, its edges, and what has no node: the groups, and the edges
 * at or above the threshold one of whose groups has none.
 *
 * @typedef {Readonly<{
 *   layoutKey: string,
 *   dimension: 1|2|3,
 *   style: PagaStyle,
 *   nodes: ReadonlyArray<PagaNode>,
 *   edges: ReadonlyArray<PagaEdge>,
 *   dropped: Readonly<{groups: number, edges: number}>
 * }>} PagaPlan
 */

/** The plans `planPagaGraph` made: the only plans a surface draws. */
const PLANS = new WeakSet();

/**
 * Whether `value` is a plan `planPagaGraph` made.
 *
 * @param {unknown} value
 * @returns {value is PagaPlan}
 */
export function isPagaPlan(value) {
  return typeof value === 'object' && value !== null && PLANS.has(value);
}

function requireStyle(style) {
  if (style === null || typeof style !== 'object') throw new ContractError('paga-style', 'A PAGA plan\'s style is an object.');
  const { edges, threshold, nodeSize, edgeWidth, opacity } = style;
  if (!PAGA_EDGE_KINDS.includes(edges)) throw Object.assign(new RangeError(`A PAGA plan draws one of ${PAGA_EDGE_KINDS.join(', ')}; received ${String(edges)}.`), { code: 'paga-edges-kind' });
  if (!(Number.isFinite(threshold) && threshold >= 0)) throw Object.assign(new RangeError('A PAGA plan\'s threshold is a finite number of at least 0.'), { code: 'paga-threshold' });
  for (const [label, value] of [['node size', nodeSize], ['edge width', edgeWidth]]) {
    if (!(Number.isFinite(value) && value > 0)) throw Object.assign(new RangeError(`A PAGA plan's ${label} is a finite number above 0.`), { code: 'paga-positive-number' });
  }
  if (!(opacity > 0 && opacity <= 1)) throw Object.assign(new RangeError('A PAGA plan\'s opacity is above 0 and at most 1.'), { code: 'paga-opacity' });
  return Object.freeze({ edges, threshold, nodeSize, edgeWidth, opacity });
}

function requireCounts(values, n, label) {
  if (values === null) return null;
  if (typeof values !== 'object' || values.length !== n) throw Object.assign(new RangeError(`A PAGA plan's ${label} hold one number a group, ${n}.`), { code: 'paga-per-group-length' });
  for (let group = 0; group < n; group++) {
    if (!(Number.isFinite(values[group]) && values[group] >= 0)) {
      throw Object.assign(new RangeError(`A PAGA plan's ${label} hold a finite number of at least 0 a group; group ${group} holds ${values[group]}.`), { code: 'paga-per-group-number' });
    }
  }
  return values;
}

function requireRgb(color, group) {
  if (color === null || typeof color !== 'object' || color.length !== 3) throw new ContractError('paga-group-color', `Group ${group}'s color is three bytes, RGB.`);
  for (let channel = 0; channel < 3; channel++) {
    const value = color[channel];
    if (!Number.isInteger(value) || value < 0 || value > 255) throw Object.assign(new RangeError(`Group ${group}'s color is three bytes, RGB, from 0 to 255.`), { code: 'paga-group-color' });
  }
  return Object.freeze([color[0], color[1], color[2], 255]);
}

/** A weight as it sizes and shades an edge: held to [0, 1]. */
const unitWeight = weight => Math.min(1, Math.max(0, weight));

/**
 * The edges of the kind chosen as two node lists and their weights: an
 * undirected kind's `a`, `b`; a transition's source and target.
 */
function edgesOfKind(record, kind) {
  if (kind === 'transitions') {
    const transitions = record.transitions;
    if (transitions === null) throw Object.assign(new RangeError('This graph of groups records no transitions.'), { code: 'paga-no-transitions' });
    return { a: transitions.from, b: transitions.to, w: transitions.w, arrow: true };
  }
  const edges = kind === 'tree' ? record.tree : record.connectivities;
  if (edges === null) throw Object.assign(new RangeError('This graph of groups records no tree.'), { code: 'paga-no-tree' });
  return { ...edges, arrow: false };
}

/**
 * Plan a PAGA graph in one view.
 *
 * @param {object} options
 * @param {{n: number, connectivities: {a: ArrayLike<number>, b: ArrayLike<number>, w: ArrayLike<number>}, tree: {a: ArrayLike<number>, b: ArrayLike<number>, w: ArrayLike<number>}|null, transitions: {from: ArrayLike<number>, to: ArrayLike<number>, w: ArrayLike<number>}|null}} options.record -
 *   The graph of groups (`PagaRecord`), aligned with `categories`
 * @param {ReadonlyArray<string|number|boolean>} options.categories - The
 *   groups field's categories, the record's groups in order
 * @param {ReadonlyArray<{category: string|number|boolean, position: ArrayLike<number>, n_points: number}>} options.centroids -
 *   The groups' centroids in the view's embedding, `dimension` numbers each
 *   (`app/registries/user-defined-fields/centroids.js`); a category with no
 *   cell placed there has none
 * @param {ArrayLike<number>|null} options.sizes - Each group's cells as the
 *   record stores them; null: the cells each centroid counts
 * @param {ReadonlyArray<ArrayLike<number>>} options.colors - Each group's
 *   color in the legend, RGB bytes
 * @param {ArrayLike<number>|null} options.visibleCounts - Each group's cells
 *   the view shows; null: the view hides none
 * @param {PagaStyle} options.style
 * @param {string} options.layoutKey - The embedding the centroids are of
 * @param {1|2|3} options.dimension - The view's dimension
 * @returns {PagaPlan}
 */
export function planPagaGraph({ record, categories, centroids, sizes, colors, visibleCounts, style, layoutKey, dimension }) {
  const n = record?.n;
  if (!Number.isSafeInteger(n) || n < 1) throw new ContractError('paga-graph', 'A PAGA plan is made of a graph of at least one group.');
  if (!Array.isArray(categories)) throw new ContractError('paga-categories-list', 'A PAGA plan\'s categories are its groups field\'s, an array.');
  if (categories.length !== n) {
    throw Object.assign(new RangeError(`A PAGA plan's record has ${formatCountOf(n, 'group')} and its groups field ${formatCountOf(categories.length, 'category', 'categories')}: only a record aligned with its field is drawn.`), { code: 'paga-categories-count' });
  }
  if (typeof layoutKey !== 'string' || layoutKey.length === 0) throw new ContractError('paga-layout-key', 'A PAGA plan names the layout its centroids are of.');
  if (dimension !== 1 && dimension !== 2 && dimension !== 3) throw Object.assign(new RangeError('A PAGA plan\'s view has 1, 2 or 3 dimensions.'), { code: 'paga-view-dimensions' });
  const exactStyle = requireStyle(style);
  const storedSizes = requireCounts(sizes, n, 'sizes');
  const visible = requireCounts(visibleCounts, n, 'visible counts');
  if (!Array.isArray(colors) || colors.length !== n) throw Object.assign(new RangeError(`A PAGA plan's colors are one a group, ${n}.`), { code: 'paga-colors-length' });
  const rgba = colors.map(requireRgb);

  const groupOf = new Map(categories.map((category, group) => [category, group]));
  if (groupOf.size !== n) throw Object.assign(new RangeError('A PAGA plan\'s categories are distinct.'), { code: 'paga-categories-distinct' });
  /** @type {Array<{position: number[], cells: number}|undefined>} */
  const placed = new Array(n);
  for (const centroid of centroids) {
    const group = groupOf.get(centroid.category);
    if (group === undefined) throw Object.assign(new RangeError(`A centroid names the category ${String(centroid.category)}, which the groups field does not hold.`), { code: 'paga-centroid-category' });
    if (placed[group] !== undefined) throw Object.assign(new RangeError(`Two centroids name the category ${String(centroid.category)}.`), { code: 'paga-centroid-twice' });
    const position = [0, 0, 0];
    if (centroid.position?.length !== dimension) throw Object.assign(new RangeError(`A centroid of a ${dimension}-dimensional view has ${dimension} numbers.`), { code: 'paga-centroid-dimensions' });
    for (let axis = 0; axis < dimension; axis++) {
      const value = centroid.position[axis];
      if (!Number.isFinite(value)) throw Object.assign(new RangeError(`The centroid of ${String(centroid.category)} is not a finite position.`), { code: 'paga-centroid-position' });
      position[axis] = value;
    }
    if (!(Number.isSafeInteger(centroid.n_points) && centroid.n_points >= 0)) {
      throw Object.assign(new RangeError(`The centroid of ${String(centroid.category)} holds no count of cells: ${centroid.n_points}.`), { code: 'paga-centroid-cells' });
    }
    placed[group] = { position, cells: centroid.n_points };
  }

  const cellsOf = group => (storedSizes !== null ? storedSizes[group] : placed[group]?.cells ?? 0);
  let most = 0;
  for (let group = 0; group < n; group++) most = Math.max(most, cellsOf(group));

  /** @type {PagaNode[]} */
  const nodes = [];
  const nodeOf = new Int32Array(n).fill(-1);
  for (let group = 0; group < n; group++) {
    const at = placed[group];
    if (at === undefined) continue;
    const share = most > 0 ? cellsOf(group) / most : 0;
    nodeOf[group] = nodes.length;
    nodes.push(Object.freeze({
      group,
      position: Object.freeze(at.position),
      radiusPx: exactStyle.nodeSize * (NODE_RADIUS_BASE + NODE_RADIUS_SPAN * Math.sqrt(share)),
      rgba: rgba[group],
      hollow: visible !== null && visible[group] === 0,
    }));
  }

  const kind = edgesOfKind(record, exactStyle.edges);
  // The weights are float32, and so is the threshold they meet: numpy
  // compares scanpy's float32 weights with a threshold in float32, so a
  // weight stored as 0.01 is kept at the threshold 0.01.
  const threshold = Math.fround(exactStyle.threshold);
  /** @type {PagaEdge[]} */
  const edges = [];
  let droppedEdges = 0;
  for (let index = 0; index < kind.w.length; index++) {
    const weight = kind.w[index];
    if (!(weight >= threshold)) continue;
    const groupA = kind.a[index];
    const groupB = kind.b[index];
    if (!(groupA < n && groupB < n)) throw Object.assign(new RangeError(`An edge of this graph names a group outside its ${n}.`), { code: 'paga-edge-group' });
    const a = nodeOf[groupA];
    const b = nodeOf[groupB];
    if (a < 0 || b < 0) {
      droppedEdges += 1;
      continue;
    }
    const w = unitWeight(weight);
    const widthPx = exactStyle.edgeWidth * Math.max(EDGE_WIDTH_LEAST, EDGE_WIDTH_PER_WEIGHT * w);
    const meetsHollow = nodes[a].hollow || nodes[b].hollow;
    const headLengthPx = kind.arrow ? ARROW_LENGTH_BASE + ARROW_LENGTH_PER_WIDTH * widthPx : 0;
    edges.push(Object.freeze({
      a,
      b,
      weight,
      widthPx,
      alpha: exactStyle.opacity * (EDGE_ALPHA_LEAST + (1 - EDGE_ALPHA_LEAST) * w) * (meetsHollow ? 0.5 : 1),
      arrow: kind.arrow,
      headLengthPx,
      headHalfWidthPx: headLengthPx * ARROW_HALF_WIDTH_SHARE,
    }));
  }

  const plan = Object.freeze({
    layoutKey,
    dimension,
    style: exactStyle,
    nodes: Object.freeze(nodes),
    edges: Object.freeze(edges),
    dropped: Object.freeze({ groups: n - nodes.length, edges: droppedEdges }),
  });
  PLANS.add(plan);
  return plan;
}

/**
 * How a node is drawn on a surface of ink `ink` (RGB bytes), as a disc of
 * the shared disc program (`../shared/disc-program.js` `Disc`, without its
 * centre): a filled node is its color inside an ink outline; a hollow node
 * is a ring of its color with ink on both sides and nothing inside.
 *
 * @param {PagaNode} node
 * @param {ReadonlyArray<number>} ink
 * @returns {{radius: number, stroke: number, halo: number, fill: ReadonlyArray<number>, strokeColor: ReadonlyArray<number>, haloColor: ReadonlyArray<number>}}
 */
export function pagaNodeDisc(node, ink) {
  const inkColor = [ink[0], ink[1], ink[2], 255];
  if (node.hollow) {
    return {
      radius: node.radiusPx,
      stroke: Math.min(HOLLOW_RING_PX, node.radiusPx),
      halo: PAGA_NODE_OUTLINE_PX,
      fill: NO_COLOR,
      strokeColor: node.rgba,
      haloColor: inkColor,
    };
  }
  return {
    radius: node.radiusPx,
    stroke: Math.min(PAGA_NODE_OUTLINE_PX, node.radiusPx),
    halo: 0,
    fill: node.rgba,
    strokeColor: inkColor,
    haloColor: NO_COLOR,
  };
}

/**
 * Room to order the nodes of plans of up to `capacity` nodes, made once and
 * reused (ordering allocates nothing).
 *
 * @param {number} capacity
 */
export function createPagaNodeOrder(capacity) {
  if (!Number.isSafeInteger(capacity) || capacity < 0) throw Object.assign(new RangeError('A node order holds a non-negative whole number of nodes.'), { code: 'paga-node-order-capacity' });
  return {
    capacity,
    /** The nodes' indices, back to front once ordered. */
    order: new Uint32Array(capacity),
    depth: new Float64Array(capacity),
    spare: new Uint32Array(capacity),
  };
}

/**
 * Order a plan's nodes back to front under the camera `mvpMatrix`, so that
 * drawn in this order, with no depth test, a nearer node covers a farther
 * one: by the depth of each centre after the projection (farthest first;
 * a centre behind the camera, which is not drawn, first of all), equal
 * depths in the plan's order. A view of 1 or 2 dimensions lies in one
 * plane, and keeps the plan's order.
 *
 * @param {PagaPlan} plan
 * @param {ArrayLike<number>} mvpMatrix - Column-major, 16 numbers
 * @param {ReturnType<typeof createPagaNodeOrder>} into
 * @returns {Uint32Array} `into.order`, its first `plan.nodes.length` entries written
 */
export function orderPagaNodes(plan, mvpMatrix, into) {
  const count = plan.nodes.length;
  if (count > into.capacity) throw Object.assign(new RangeError(`A node order of ${formatCountOf(into.capacity, 'node')} cannot order ${count}.`), { code: 'paga-node-order-full' });
  const { order, depth } = into;
  for (let index = 0; index < count; index++) order[index] = index;
  if (plan.dimension < 3) return order;
  const m = mvpMatrix;
  for (let index = 0; index < count; index++) {
    const position = plan.nodes[index].position;
    const x = position[0];
    const y = position[1];
    const z = position[2];
    const w = m[3] * x + m[7] * y + m[11] * z + m[15];
    depth[index] = w > 0 ? (m[2] * x + m[6] * y + m[10] * z + m[14]) / w : Infinity;
  }
  // A merge sort, bottom up, farthest first: stable, and in the room given.
  let from = order;
  let to = into.spare;
  for (let width = 1; width < count; width *= 2) {
    for (let start = 0; start < count; start += 2 * width) {
      const middle = Math.min(start + width, count);
      const end = Math.min(start + 2 * width, count);
      let left = start;
      let right = middle;
      for (let at = start; at < end; at++) {
        if (left < middle && (right >= end || depth[from[left]] >= depth[from[right]])) to[at] = from[left++];
        else to[at] = from[right++];
      }
    }
    const swap = from;
    from = to;
    to = swap;
  }
  if (from !== order) for (let index = 0; index < count; index++) order[index] = from[index];
  return order;
}
