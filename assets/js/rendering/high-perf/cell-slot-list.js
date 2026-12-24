/**
 * A list of a store's slots on the GPU: an element buffer, one 32-bit slot a
 * listed cell (local to its store segment), drawn with `drawElements` over
 * the store's own vertex arrays. Nothing is copied; `gl_VertexID` of an
 * indexed draw is the slot, so the shader finds a cell's transparency
 * through the store's slot map as in any other draw.
 *
 * What is listed, and in what order, is the class's own that extends this
 * one (`ReadCellIndex`, `GroupedCellIndex`). A list follows the store's order
 * (`StoreOrder`, a new one at every step of an adoption), its segments and
 * the colors, whose alpha byte says which cells are listed; it is made again
 * when any of them changes.
 *
 * @module rendering/high-perf/cell-slot-list
 */

import { InternalError } from '../../utils/errors.js';

export class CellSlotList {
  /** @param {WebGL2RenderingContext} gl */
  constructor(gl) {
    this.gl = gl;
    /** @type {WebGLBuffer|null} */
    this.buffer = null;
    this.byteLength = 0;
    // What the list was made for: the colors' layer record, the order, the segments.
    this._layers = null;
    this._order = undefined;
    this._segments = null;
    // Lists the GPU refused (found once it ran the frame that made them): a
    // count made again once after the renderer's kept memory was let go, and
    // the count from which no list is made.
    this.retriedCount = 0;
    this.refusedCount = Infinity;
  }

  /**
   * Whether a list of `count` cells is refused: the GPU refused one as large
   * after the renderer's kept memory was let go.
   * @param {number} count
   */
  refuses(count) {
    return count >= this.refusedCount;
  }

  /**
   * The slots to list for a store, in the order they are drawn, local to
   * their segments; what the draw needs beside them is kept by the class.
   *
   * @param {Uint8Array} colors - RGBA8 in source order, the alpha byte the layer.
   * @param {Uint32Array|null} sources - The cell of each slot (`StoreOrder#slotSources`), or null (slot = cell).
   * @param {ReadonlyArray<{first: number, count: number}>} segments
   * @param {ReturnType<typeof import('../alpha-visibility.js').colorLayersOf>} layers
   * @returns {Uint32Array}
   */
  // eslint-disable-next-line no-unused-vars
  _listSlots(colors, sources, segments, layers) {
    throw new InternalError('slot-list-kind', 'A slot list says which cells it lists.');
  }

  /**
   * Make the list current for a store, when what it was made for changed.
   *
   * @param {Object} store
   * @param {Uint8Array} store.colors
   * @param {ReturnType<typeof import('../alpha-visibility.js').colorLayersOf>} store.layers - One record per colors generation.
   * @param {import('./store-order.js').StoreOrder|null} store.order
   * @param {ReadonlyArray<{first: number, count: number}>} store.segments
   * @param {(bytes: number, write: () => void) => void} store.allocate - Runs a GPU allocation (the renderer's `_allocateCellSlots`, checked once the GPU has run it).
   * @returns {boolean} Whether it was made again.
   */
  update({ colors, layers, order, segments, allocate }) {
    if (this._layers === layers && this._order === order && this._segments === segments) return false;
    const gl = this.gl;
    const slots = this._listSlots(colors, order === null ? null : order.slotSources(), segments, layers);
    if (this.buffer === null) {
      this.buffer = gl.createBuffer();
      if (!this.buffer) throw Object.assign(new Error('A list of cells\' slots could not create its buffer.'), { code: 'gpu-buffer-creation' });
    }
    // The default vertex array holds the binding, so no store's array changes.
    gl.bindVertexArray(null);
    try {
      if (slots.byteLength > this.byteLength) {
        // Storage for more slots: allocated (and checked) only when the list
        // outgrows it; a list that fits is written in place.
        allocate(slots.byteLength, () => {
          gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.buffer);
          gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, Math.max(4, slots.byteLength), gl.STATIC_DRAW);
        });
        this.byteLength = Math.max(4, slots.byteLength);
      }
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.buffer);
      if (slots.length > 0) gl.bufferSubData(gl.ELEMENT_ARRAY_BUFFER, 0, slots);
    } finally {
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, null);
    }
    this._layers = layers;
    this._order = order;
    this._segments = segments;
    return true;
  }

  /** Release the buffer (the list is made again when next drawn). */
  delete() {
    if (this.buffer !== null) this.gl.deleteBuffer(this.buffer);
    this.buffer = null;
    this.byteLength = 0;
    this._layers = null;
    this._order = undefined;
    this._segments = null;
  }
}
