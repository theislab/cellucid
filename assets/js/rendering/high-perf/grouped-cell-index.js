/**
 * The colored cells of a view drawn group by group, the largest group first.
 *
 * While Small groups on top is on, the alpha byte of a categorical field's
 * colors ranks its groups (`RAISED_ALPHA_BYTE` and below: the lower the
 * byte, the smaller the group). The store holds its cells in an order fair
 * to every cell and blind to the groups, so the colored cells are drawn from
 * a list of their slots (`CellSlotList`) instead: the largest group first,
 * the smallest last, each group's cells in slot order. Every cell is still
 * drawn once.
 *
 * A reduced level of detail is the store's first slots, and so the first
 * slots of each group: a range a group.
 *
 * @module rendering/high-perf/grouped-cell-index
 */

import { RAISED_ALPHA_BYTE } from '../alpha-visibility.js';
import { MAX_VERTICES_PER_DRAW } from '../gl-utils.js';
import { CellSlotList } from './cell-slot-list.js';

/** Where a layer byte's group lies in the list, from 0: 255, then the raised ones from the greatest byte; -1 for a lower layer's. */
const PLACE_OF_BYTE = Int16Array.from({ length: 256 }, (_, byte) => (byte === 255 ? 0 : byte <= RAISED_ALPHA_BYTE ? RAISED_ALPHA_BYTE + 1 - byte : -1));
const PLACES = RAISED_ALPHA_BYTE + 2;

/**
 * The colored cells' slots, local to their segments, in the order they are
 * drawn: by group, in a group by segment, in a segment by slot.
 *
 * @param {Uint8Array} colors - RGBA8 in source order, the alpha byte the layer.
 * @param {Uint32Array|null} sources - The cell of each slot, or null (slot = cell).
 * @param {ReadonlyArray<{first: number, count: number}>} segments
 * @returns {{slots: Uint32Array, runs: Array<{byte: number, segment: number, begin: number, end: number}>}}
 *   `runs`: the entries of one group in one segment, in the order they are drawn.
 */
export function groupedCellSlots(colors, sources, segments) {
  const width = PLACES;
  const next = new Uint32Array(width * segments.length);
  for (let segment = 0; segment < segments.length; segment++) {
    const { first, count } = segments[segment];
    const at = segment * width;
    for (let slot = first; slot < first + count; slot++) {
      const place = PLACE_OF_BYTE[colors[(sources === null ? slot : sources[slot]) * 4 + 3]];
      if (place >= 0) next[at + place]++;
    }
  }
  const runs = [];
  let begin = 0;
  for (let place = 0; place < width; place++) {
    for (let segment = 0; segment < segments.length; segment++) {
      const count = next[segment * width + place];
      next[segment * width + place] = begin;
      if (count > 0) runs.push({ byte: place === 0 ? 255 : RAISED_ALPHA_BYTE + 1 - place, segment, begin, end: begin + count });
      begin += count;
    }
  }
  const slots = new Uint32Array(begin);
  for (let segment = 0; segment < segments.length; segment++) {
    const { first, count } = segments[segment];
    const at = segment * width;
    for (let slot = first; slot < first + count; slot++) {
      const place = PLACE_OF_BYTE[colors[(sources === null ? slot : sources[slot]) * 4 + 3]];
      if (place >= 0) slots[next[at + place]++] = slot - first;
    }
  }
  return { slots, runs };
}

/** How many of the ascending `slots[begin, end)` are below `limit`. */
function countBelow(slots, begin, end, limit) {
  let low = begin;
  let high = end;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (slots[middle] < limit) low = middle + 1;
    else high = middle;
  }
  return low - begin;
}

/**
 * The draws of the listed cells among a store's first `drawn` slots, in
 * order: entries that follow one another are one draw, a group at a time
 * where `apart`, and none is longer than a draw may be.
 *
 * @param {ReturnType<typeof groupedCellSlots>} listed
 * @param {ReadonlyArray<{first: number, count: number}>} segments
 * @param {number} drawn
 * @param {boolean} apart
 * @returns {Array<{byte: number, segment: number, begin: number, count: number}>}
 */
export function groupedDraws({ slots, runs }, segments, drawn, apart) {
  const draws = [];
  for (const { byte, segment, begin, end } of runs) {
    const { first, count } = segments[segment];
    const shown = drawn >= first + count ? end - begin : countBelow(slots, begin, end, Math.max(0, drawn - first));
    const stop = begin + shown;
    let from = begin;
    const last = draws.at(-1);
    if (last !== undefined && last.segment === segment && last.begin + last.count === from && !(apart && last.byte !== byte)) {
      const taken = Math.min(MAX_VERTICES_PER_DRAW - last.count, stop - from);
      last.count += taken;
      from += taken;
    }
    for (; from < stop; from += MAX_VERTICES_PER_DRAW) {
      draws.push({ byte, segment, begin: from, count: Math.min(MAX_VERTICES_PER_DRAW, stop - from) });
    }
  }
  return draws;
}

export class GroupedCellIndex extends CellSlotList {
  /** @param {WebGL2RenderingContext} gl */
  constructor(gl) {
    super(gl);
    /** @type {ReturnType<typeof groupedCellSlots>|null} */
    this._listed = null;
    /** The draws of the last frame, and what they were made for. */
    this._draws = null;
    this._drawn = -1;
    this._apart = false;
  }

  /** @override */
  _listSlots(colors, sources, segments) {
    this._listed = groupedCellSlots(colors, sources, segments);
    this._draws = null;
    return this._listed.slots;
  }

  /**
   * Draw the listed cells among the store's first `drawn` slots over
   * `vertexArrays` (a `SegmentedVertexArray` of the store the list was made
   * for), after `beforeSegment(segmentFirstSlot)`, and with `beforeGroup`
   * each group by itself after `beforeGroup(layerByte)`. Leaves no vertex
   * array bound and no element buffer in any.
   *
   * @param {import('./point-store-segments.js').SegmentedVertexArray} vertexArrays
   * @param {(segmentFirst: number) => void} beforeSegment
   * @param {number} drawn
   * @param {((byte: number) => void)|null} beforeGroup
   * @returns {number} Draw calls issued.
   */
  draw(vertexArrays, beforeSegment, drawn, beforeGroup) {
    const gl = this.gl;
    if (this._listed === null || vertexArrays.segments !== this._segments) {
      throw Object.assign(new Error('The groups\' slot list was not made for the store drawn.'), { code: 'grouped-cells-other-store' });
    }
    const apart = beforeGroup !== null;
    if (this._draws === null || this._drawn !== drawn || this._apart !== apart) {
      this._draws = groupedDraws(this._listed, vertexArrays.segments, drawn, apart);
      this._drawn = drawn;
      this._apart = apart;
    }
    let segment = -1;
    let group = -1;
    try {
      for (const draw of this._draws) {
        if (draw.segment !== segment) {
          // A vertex array keeps no element buffer: drawn arrays never read one.
          if (segment >= 0) gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, null);
          segment = draw.segment;
          gl.bindVertexArray(vertexArrays.vaos[segment]);
          gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.buffer);
          beforeSegment(vertexArrays.segments[segment].first);
        }
        if (beforeGroup !== null && draw.byte !== group) {
          group = draw.byte;
          beforeGroup(group);
        }
        gl.drawElements(gl.POINTS, draw.count, gl.UNSIGNED_INT, draw.begin * 4);
      }
    } finally {
      if (segment >= 0) gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, null);
      gl.bindVertexArray(null);
    }
    return this._draws.length;
  }

  /** @override */
  delete() {
    super.delete();
    this._listed = null;
    this._draws = null;
    this._drawn = -1;
  }
}
