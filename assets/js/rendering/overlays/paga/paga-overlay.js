/**
 * @fileoverview The PAGA overlay: a graph of groups drawn over the cells of
 * each view, its nodes at the groups' centroids and its edges between them,
 * from the plan the page made for that view (`paga-plan.js`). The page
 * decides what is drawn (which result, its groups, its style, which groups
 * each view hides); the overlay draws each view's plan as it is given.
 *
 * A view draws its plan only while it shows the layout the plan was made
 * for, in the plan's dimension: a view switched to another embedding draws
 * nothing until the page plans it again, never another embedding's
 * centroids. Edges are drawn first (`paga-edge-program.js`), then the nodes
 * (the shared disc program, `../shared/disc-program.js`), with no depth test
 * and no fog: the graph reads as a diagram over the cloud. In a 3-D view the
 * nodes are drawn back to front (`orderPagaNodes`), ordered again when the
 * view's camera moves. Edges and node outlines take the ink of the view's
 * background (`pagaInk`).
 *
 * The graph never animates (`needsContinuousFrames` is false): a changed
 * plan, ink or camera draws it again with the frame that shows the change.
 * A view's records are written and uploaded when its plan or the ink
 * changes, and its nodes again when its 3-D camera moves; never otherwise,
 * and a frame makes no array.
 *
 * Its place among the overlays is after the vector field and before the
 * cell marker, which marks a cell over everything.
 *
 * @module rendering/overlays/paga/paga-overlay
 */

import { OverlayBase } from '../overlay-base.js';
import { NO_COLOR, createDiscInstances, createDiscProgram, writeDisc } from '../shared/disc-program.js';
import { createPagaEdgeInstances, createPagaEdgeProgram, writePagaEdge } from './paga-edge-program.js';
import { PAGA_INK, createPagaNodeOrder, orderPagaNodes, pagaNodeDisc } from './paga-plan.js';

export const PAGA_OVERLAY_ID = 'paga';

/** After the vector field (30) and before the cell marker (1000). */
const PAGA_OVERLAY_PRIORITY = 500;

/**
 * @typedef {import('./paga-plan.js').PagaPlan} PagaPlan
 */

/**
 * What one view holds: the plan its records were written from, the ink
 * they were written in, its GPU batches, its records on the CPU, and, in
 * 3-D, the camera its nodes were ordered under.
 *
 * @typedef {object} ViewRecords
 * @property {PagaPlan|null} plan
 * @property {number} inkGeneration
 * @property {any} nodeBatch
 * @property {any} edgeBatch
 * @property {ReturnType<typeof createDiscInstances>} nodes
 * @property {ReturnType<typeof createPagaEdgeInstances>} edges
 * @property {ReturnType<typeof createPagaNodeOrder>} order
 * @property {Float32Array} orderedUnder
 * @property {Array<ReturnType<typeof pagaNodeDisc>>} looks - How each node of the plan is drawn, in the ink
 * @property {{x: number, y: number, z: number, radius: number, stroke: number, halo: number, fill: ArrayLike<number>, strokeColor: ArrayLike<number>, haloColor: ArrayLike<number>}} disc
 */

/** One edge's record before it is written: kept per view and refilled, so writing allocates nothing. */
function edgeScratch() {
  return { from: null, to: null, trimFrom: 0, trimTo: 0, widthPx: 0, headLengthPx: 0, headHalfWidthPx: 0, rgba: new Uint8Array(4) };
}

export class PagaOverlay extends OverlayBase {
  /**
   * @param {WebGL2RenderingContext} gl
   * @param {{ onFailure: (error: Error) => void }} options - Hears a draw
   *   that failed; the overlay is then off until its plans are set again.
   */
  constructor(gl, { onFailure }) {
    super(gl, { id: PAGA_OVERLAY_ID, priority: PAGA_OVERLAY_PRIORITY });
    if (typeof onFailure !== 'function') throw new TypeError('The PAGA overlay needs a failure handler.');
    this._onFailure = onFailure;
    /** @type {ReadonlyMap<string, PagaPlan>} */
    this._plans = new Map();
    this._ink = PAGA_INK.dark;
    // Bumped by each change of ink: a view's records written in an older
    // one are written again.
    this._inkGeneration = 0;
    /** @type {Map<string, ViewRecords>} */
    this._views = new Map();
    /** @type {ReturnType<typeof createDiscProgram>|null} */
    this._discs = null;
    /** @type {ReturnType<typeof createPagaEdgeProgram>|null} */
    this._lines = null;
    this._edge = edgeScratch();
    this._contextLost = false;
  }

  /**
   * Draw these plans, by view id (`paga-plan.js` `planPagaGraph`); none
   * turns the overlay off. The map is read, not copied: its owner sets it
   * again after changing it.
   *
   * @param {ReadonlyMap<string, PagaPlan>} plans
   */
  setPlans(plans) {
    this._assertMutableLifecycle('set plans');
    if (!(plans instanceof Map)) throw new TypeError('The PAGA overlay\'s plans are a map of view ids to plans.');
    this._plans = plans;
    for (const viewId of [...this._views.keys()]) {
      if (!plans.has(viewId)) this._dropView(viewId);
    }
    if (plans.size === 0) {
      this.enabled = false;
      return;
    }
    if (!this._contextLost) {
      this.init();
      this.enabled = true;
    }
  }

  /**
   * The ink of the edges and the node outlines: RGB bytes, the background's
   * (`paga-plan.js` `pagaInk`).
   *
   * @param {ReadonlyArray<number>} ink
   */
  setInk(ink) {
    if (ink === this._ink) return;
    this._ink = ink;
    this._inkGeneration += 1;
  }

  /** The graph never animates: it is drawn again only with a frame something else asked for. */
  needsContinuousFrames() {
    return false;
  }

  handleContextLost() {
    if (this._disposed) return;
    this._contextLost = true;
    this._disposeRequested = true;
    this.enabled = false;
    this._discs?.handleContextLost();
    this._lines?.handleContextLost();
    this._discs = null;
    this._lines = null;
    this._views.clear();
    this._disposed = true;
  }

  _doInit() {
    const discs = createDiscProgram(this.gl);
    try {
      this._lines = createPagaEdgeProgram(this.gl);
    } catch (error) {
      discs.dispose();
      throw error;
    }
    this._discs = discs;
  }

  _doUpdate() {
    // Nothing moves between frames; a 3-D view orders its nodes as it draws.
  }

  /** @param {import('../overlay-context.js').OverlayContext} ctx */
  _doRender(ctx) {
    try {
      this._draw(ctx);
    } catch (error) {
      // A failed draw turns the graph off and is reported; the rest of the
      // frame is drawn as if it were never on, from the state every pass
      // after an overlay starts from.
      this.enabled = false;
      this.gl.bindVertexArray(null);
      this.gl.enable(this.gl.DEPTH_TEST);
      this._onFailure(error instanceof Error ? error : new Error('The PAGA overlay failed with a non-Error value.'));
    }
  }

  /** @param {import('../overlay-context.js').OverlayContext} ctx */
  _draw(ctx) {
    const plan = this._plans.get(ctx.viewId);
    if (plan === undefined || plan.layoutKey !== ctx.layoutKey || plan.dimension !== ctx.dimensionLevel) return;
    const discs = /** @type {NonNullable<typeof this._discs>} */ (this._discs);
    const lines = /** @type {NonNullable<typeof this._lines>} */ (this._lines);
    const view = this._viewRecords(ctx.viewId, plan);
    if (view.plan !== plan || view.inkGeneration !== this._inkGeneration) {
      view.plan = plan;
      view.inkGeneration = this._inkGeneration;
      this._writeEdges(view, plan);
      lines.uploadBatch(view.edgeBatch, view.edges, plan.edges.length);
      view.looks = plan.nodes.map(node => pagaNodeDisc(node, this._ink));
      this._writeNodes(view, plan, ctx.mvpMatrix);
      discs.uploadBatch(view.nodeBatch, view.nodes, plan.nodes.length);
    } else if (plan.dimension === 3 && !sameMatrix(view.orderedUnder, ctx.mvpMatrix)) {
      this._writeNodes(view, plan, ctx.mvpMatrix);
      discs.uploadBatch(view.nodeBatch, view.nodes, plan.nodes.length);
    }
    lines.drawBatch(view.edgeBatch, ctx);
    discs.drawBatch(view.nodeBatch, ctx);
  }

  /**
   * A view's records, made the first time it draws and grown when a plan
   * outgrows them.
   *
   * @param {string} viewId
   * @param {PagaPlan} plan
   * @returns {ViewRecords}
   */
  _viewRecords(viewId, plan) {
    let view = this._views.get(viewId);
    if (view === undefined) {
      const discs = /** @type {NonNullable<typeof this._discs>} */ (this._discs);
      const lines = /** @type {NonNullable<typeof this._lines>} */ (this._lines);
      const nodeBatch = discs.createBatch();
      let edgeBatch;
      try {
        edgeBatch = lines.createBatch();
      } catch (error) {
        discs.deleteBatch(nodeBatch);
        throw error;
      }
      view = {
        plan: null,
        inkGeneration: -1,
        nodeBatch,
        edgeBatch,
        nodes: createDiscInstances(0),
        edges: createPagaEdgeInstances(0),
        order: createPagaNodeOrder(0),
        orderedUnder: new Float32Array(16),
        looks: [],
        disc: { x: 0, y: 0, z: 0, radius: 1, stroke: 0, halo: 0, fill: NO_COLOR, strokeColor: NO_COLOR, haloColor: NO_COLOR },
      };
      this._views.set(viewId, view);
    }
    if (view.nodes.capacity < plan.nodes.length) {
      view.nodes = createDiscInstances(plan.nodes.length);
      view.order = createPagaNodeOrder(plan.nodes.length);
    }
    if (view.edges.capacity < plan.edges.length) view.edges = createPagaEdgeInstances(plan.edges.length);
    return view;
  }

  /** @param {ViewRecords} view @param {PagaPlan} plan */
  _writeEdges(view, plan) {
    const edge = this._edge;
    const ink = this._ink;
    for (let index = 0; index < plan.edges.length; index++) {
      const drawn = plan.edges[index];
      const a = plan.nodes[drawn.a];
      const b = plan.nodes[drawn.b];
      edge.from = a.position;
      edge.to = b.position;
      edge.trimFrom = a.radiusPx;
      edge.trimTo = b.radiusPx;
      edge.widthPx = drawn.widthPx;
      edge.headLengthPx = drawn.headLengthPx;
      edge.headHalfWidthPx = drawn.headHalfWidthPx;
      edge.rgba[0] = ink[0];
      edge.rgba[1] = ink[1];
      edge.rgba[2] = ink[2];
      edge.rgba[3] = Math.round(drawn.alpha * 255);
      writePagaEdge(view.edges, index, edge);
    }
  }

  /**
   * Write a view's nodes in drawing order (back to front under `mvpMatrix`
   * in 3-D, the plan's order otherwise), each as its look says.
   *
   * @param {ViewRecords} view
   * @param {PagaPlan} plan
   * @param {Float32Array} mvpMatrix
   */
  _writeNodes(view, plan, mvpMatrix) {
    const order = orderPagaNodes(plan, mvpMatrix, view.order);
    const disc = view.disc;
    for (let index = 0; index < plan.nodes.length; index++) {
      const node = plan.nodes[order[index]];
      const look = view.looks[order[index]];
      disc.x = node.position[0];
      disc.y = node.position[1];
      disc.z = node.position[2];
      disc.radius = look.radius;
      disc.stroke = look.stroke;
      disc.halo = look.halo;
      disc.fill = look.fill;
      disc.strokeColor = look.strokeColor;
      disc.haloColor = look.haloColor;
      writeDisc(view.nodes, index, disc);
    }
    view.orderedUnder.set(mvpMatrix);
  }

  /** @param {string} viewId */
  _dropView(viewId) {
    const view = this._views.get(viewId);
    if (view === undefined) return;
    this._views.delete(viewId);
    this._discs?.deleteBatch(view.nodeBatch);
    this._lines?.deleteBatch(view.edgeBatch);
  }

  _doDispose() {
    this._discs?.dispose();
    this._lines?.dispose();
    this._discs = null;
    this._lines = null;
    this._views.clear();
  }
}

/** Whether two 4 × 4 matrices hold the same numbers. */
function sameMatrix(a, b) {
  for (let index = 0; index < 16; index++) {
    if (a[index] !== b[index]) return false;
  }
  return true;
}
