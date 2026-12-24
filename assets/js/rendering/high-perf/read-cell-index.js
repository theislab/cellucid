/**
 * The cells read of a view drawn at every level of detail.
 *
 * While some cells of a field are not read (`UNREAD_ALPHA_BYTE`, a gene read
 * for a sample of the open cells), the cells read are what the view is for:
 * a reduced level of detail, a uniform sample of every cell, would draw only
 * its share of them (a sample of 2,000 cells at a level of 1/8 would show
 * about 250). So the read cells are drawn from their own list of slots
 * (`CellSlotList`), in slot order.
 *
 * @module rendering/high-perf/read-cell-index
 */

import { UNREAD_ALPHA_BYTE } from '../alpha-visibility.js';
import { MAX_VERTICES_PER_DRAW } from '../gl-utils.js';
import { CellSlotList } from './cell-slot-list.js';

/**
 * The slots of the read cells of a store, local to their segments, in slot
 * order, and where each segment's begin.
 *
 * @param {Uint8Array} colors - RGBA8 in source order, the alpha byte the layer.
 * @param {Uint32Array|null} sources - The cell of each slot (`StoreOrder#slotSources`), or null (slot = cell).
 * @param {ReadonlyArray<{first: number, count: number}>} segments
 * @param {number} readCount - Cells not `UNREAD_ALPHA_BYTE`.
 * @returns {{slots: Uint32Array, starts: Uint32Array}} `starts[k]` is segment
 *   `k`'s first entry, `starts[segments.length]` the entry count.
 */
export function readCellSlots(colors, sources, segments, readCount) {
  const slots = new Uint32Array(readCount);
  const starts = new Uint32Array(segments.length + 1);
  let at = 0;
  for (let segment = 0; segment < segments.length; segment++) {
    starts[segment] = at;
    const { first, count } = segments[segment];
    for (let local = 0; local < count; local++) {
      const cell = sources === null ? first + local : sources[first + local];
      if (colors[cell * 4 + 3] !== UNREAD_ALPHA_BYTE) {
        if (at === readCount) throw Object.assign(new RangeError(`A store holds more than the ${readCount} read cells its colors name.`), { code: 'read-cells-too-many' });
        slots[at++] = local;
      }
    }
  }
  if (at !== readCount) throw Object.assign(new RangeError(`A store holds ${at} of the ${readCount} read cells its colors name.`), { code: 'read-cells-too-few' });
  starts[segments.length] = at;
  return { slots, starts };
}

export class ReadCellIndex extends CellSlotList {
  /** @param {WebGL2RenderingContext} gl */
  constructor(gl) {
    super(gl);
    /** @type {Uint32Array|null} Where each segment's slots begin (`readCellSlots`). */
    this.starts = null;
  }

  /** The number of read cells listed. */
  get count() {
    return this.starts === null ? 0 : this.starts[this.starts.length - 1];
  }

  /** @override */
  _listSlots(colors, sources, segments, layers) {
    const { slots, starts } = readCellSlots(colors, sources, segments, (colors.length >>> 2) - layers.unread);
    this.starts = starts;
    return slots;
  }

  /**
   * Draw every listed cell over `vertexArrays` (a `SegmentedVertexArray` of
   * the store the list was made for): one indexed draw a segment, after
   * `beforeSegment(segmentFirstSlot)`. Leaves no vertex array bound and no
   * element buffer in any.
   *
   * @param {import('./point-store-segments.js').SegmentedVertexArray} vertexArrays
   * @param {(segmentFirst: number) => void} beforeSegment
   * @returns {number} Draw calls issued.
   */
  draw(vertexArrays, beforeSegment) {
    const gl = this.gl;
    if (this.starts === null || vertexArrays.vaos.length !== this.starts.length - 1) {
      throw Object.assign(new Error('The read cells\' slot list was not made for the store drawn.'), { code: 'read-cells-other-store' });
    }
    let calls = 0;
    try {
      for (let segment = 0; segment < vertexArrays.vaos.length; segment++) {
        const begin = this.starts[segment];
        const end = this.starts[segment + 1];
        if (end === begin) continue;
        gl.bindVertexArray(vertexArrays.vaos[segment]);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.buffer);
        beforeSegment(vertexArrays.segments[segment].first);
        for (let offset = begin; offset < end; offset += MAX_VERTICES_PER_DRAW) {
          gl.drawElements(gl.POINTS, Math.min(MAX_VERTICES_PER_DRAW, end - offset), gl.UNSIGNED_INT, offset * 4);
          calls++;
        }
        // The vertex array keeps no element buffer: drawn arrays never read one.
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, null);
      }
    } finally {
      gl.bindVertexArray(null);
    }
    return calls;
  }

  /** @override */
  delete() {
    super.delete();
    this.starts = null;
  }
}
