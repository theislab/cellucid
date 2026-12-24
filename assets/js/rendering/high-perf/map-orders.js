/**
 * The draw orders of the maps shown that need no tree (`hasMapOrder`,
 * `draw-order.js`), one for each map's positions.
 *
 * Which of two cells at one place is seen is the order's to say, so a map is
 * never drawn before its order: whoever shows new positions asks for it
 * first (`prepare`) and shows them once it is there, and what draws, picks or
 * exports them asks for the one order (`of`). A 3D embedding's is let go once
 * its tree's order has taken its place (`forget`). It is made in a worker
 * of its own (`geometry-worker.js`), and the longer part of it, the cells' own
 * priority order, needs no map: it begins as soon as the cells are known
 * (`begin`), beside the reading of their positions.
 *
 * Positions shown without having been prepared, or that no worker could take,
 * are ordered on the page's thread when they are first drawn: later, never
 * otherwise.
 *
 * @module rendering/high-perf/map-orders
 */

import { samePriority } from '../../data/cell-priority.js';
import { registerIdleWorkers } from '../../workers/idle-retirement.js';
import { mapDrawOrder } from './draw-order.js';
import { GeometryWorker } from './geometry-worker.js';

/** @typedef {Readonly<{seed: number|null, originals: Uint32Array|null}>} CellPriority */

export class MapOrders {
  constructor() {
    this._worker = new GeometryWorker('draw order');
    this._idle = registerIdleWorkers(() => this._worker.endIdle());
    /**
     * The order of each map's positions, its making (`ready`) or why it could not be made.
     * @type {WeakMap<Float32Array, {priority: CellPriority, order: import('./draw-order.js').DrawOrder|null, failure: Error|null, ready: Promise<void>|null}>}
     */
    this._orders = new WeakMap();
    /** The cells the worker was last told of, and which worker. */
    this._told = { worker: null, cells: 0, priority: null };
  }

  /**
   * The cells whose map comes next: their priority order begins, and is kept
   * for it, however long the map is read. Nothing where they are open by rank,
   * which is that order, and nothing while an order is being made: the next
   * one names its cells as its turn comes.
   *
   * @param {number} cells
   * @param {CellPriority} priority
   */
  begin(cells, priority) {
    if (priority.seed === null || typeof Worker !== 'function' || this._worker.busy) return;
    try {
      this._name(cells, priority);
    } catch (error) {
      console.warn('[MapOrders] The cells\' order could not begin ahead of their map:', error);
    }
  }

  /** Tell the worker the cells of the next order, unless it was told. @private */
  _name(cells, priority) {
    const worker = this._worker.start();
    const told = this._told;
    if (told.worker === worker && told.cells === cells && samePriority(told.priority, priority)) return;
    worker.postMessage({ kind: 'cells', cells, priority: { seed: priority.seed, originals: priority.originals } });
    this._told = { worker, cells, priority };
  }

  /**
   * Make a map's order, unless it has one; resolves once `of` answers
   * without a wait. It never rejects: what goes wrong here is said where the
   * order is drawn.
   *
   * @param {Float32Array} positions
   * @param {1|2|3} dimension
   * @param {CellPriority} priority
   * @returns {Promise<void>}
   */
  prepare(positions, dimension, priority) {
    const held = this._orders.get(positions);
    if (held !== undefined && samePriority(held.priority, priority)) return held.ready ?? Promise.resolve();
    if (typeof Worker !== 'function' || positions.length === 0) return Promise.resolve();
    const entry = { priority, order: null, failure: null, ready: null };
    this._orders.set(positions, entry);
    entry.ready = new Promise(resolve => {
      const done = () => {
        entry.ready = null;
        if (!this._worker.busy) this._idle.idle();
        resolve();
      };
      // Without the worker, the page makes it when it is first asked for (`of`).
      const without = error => {
        console.warn('[MapOrders] The order the cells are drawn in is made on the page\'s thread:', error);
        done();
      };
      try {
        this._worker.queue({
          kind: 'order', request: { dimensionLevel: dimension }, positions,
          starting: () => this._name(positions.length / dimension, priority),
        }, ({ order }) => {
          // A frame that did not wait has made it itself, and draws in that one.
          entry.order ??= Object.freeze(order);
          done();
        }, without, done);
      } catch (error) {
        without(error);
      }
    });
    return entry.ready;
  }

  /**
   * The order a map is drawn in; made now if nothing prepared it.
   *
   * @param {Float32Array} positions
   * @param {1|2|3} dimension
   * @param {CellPriority} priority
   * @returns {import('./draw-order.js').DrawOrder}
   */
  of(positions, dimension, priority) {
    let entry = this._orders.get(positions);
    if (entry === undefined || !samePriority(entry.priority, priority)) {
      entry = { priority, order: null, failure: null, ready: null };
      this._orders.set(positions, entry);
    }
    if (entry.failure !== null) throw entry.failure;
    if (entry.order === null) {
      try {
        entry.order = Object.freeze(mapDrawOrder(positions, dimension, priority));
      } catch (error) {
        entry.failure = error;
        throw error;
      }
    }
    return entry.order;
  }

  /** Let go of a map's order, which nothing draws in any more. @param {Float32Array} positions */
  forget(positions) {
    this._orders.delete(positions);
  }

  /** @param {Error} error - Why nothing is made any more. */
  dispose(error) {
    this._idle.dispose();
    this._worker.dispose(error);
  }
}
