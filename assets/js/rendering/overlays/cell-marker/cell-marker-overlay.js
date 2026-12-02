/**
 * @fileoverview The cell marker: a ring around one cell, with a dot at its
 * centre, in every view whose layout places the cell. The page marks the cell
 * a form or a result names (the root of a pseudotime) so the person sees which
 * cell it is (`rendering/viewer.js` `setCellMarker`).
 *
 * The marker is chrome. It is drawn over the points and the other overlays,
 * with no depth test and no fog, and never animates (`needsContinuousFrames`
 * is false): a changed cell, layout or camera draws it again with the frame
 * that shows the change. A cell filtered out or not drawn at the level of
 * detail is still marked (the cell is in the data whatever the view shows);
 * a cell the view's embedding does not place is not. Figure export does not
 * draw it.
 *
 * Its look is fixed in CSS pixels: a ring 14 px across, 2 px wide, in the
 * ink that contrasts most with the view's background, inside a halo of 1 px
 * in the other one, so it reads against cells of any color; and a dot of the
 * same ink and halo. Both are discs of the shared disc program
 * (`../shared/disc-program.js`).
 *
 * @module rendering/overlays/cell-marker/cell-marker-overlay
 */

import { OverlayBase } from '../overlay-base.js';
import {
  DISC_INSTANCE_BYTES, NO_COLOR, createDiscInstances, createDiscProgram, writeDisc,
} from '../shared/disc-program.js';
import { isUnplacedCell } from '../../../data/unplaced-cells.js';

export const CELL_MARKER_OVERLAY_ID = 'cell-marker';

/** Above every other overlay: the marker is drawn last, over the points and the graphs. */
const CELL_MARKER_PRIORITY = 1000;

/** The ring, in CSS pixels: 14 across to the stroke's outer edge. */
export const CELL_MARKER_RING = Object.freeze({ radius: 7, stroke: 2, halo: 1 });
/** The dot at the cell's centre, in CSS pixels. */
export const CELL_MARKER_DOT = Object.freeze({ radius: 2, stroke: 2, halo: 1 });

/** Discs a marked cell is drawn with: its ring, then its dot. */
const DISCS_PER_CELL = 2;

function requireRgbBytes(color, label) {
  if (color === null || typeof color !== 'object' || color.length !== 3) {
    throw new TypeError(`${label} is three bytes, RGB.`);
  }
  for (let channel = 0; channel < 3; channel++) {
    const value = color[channel];
    if (!Number.isInteger(value) || value < 0 || value > 255) {
      throw new RangeError(`${label} is three bytes, RGB, from 0 to 255.`);
    }
  }
  return Object.freeze([color[0], color[1], color[2], 255]);
}

export class CellMarkerOverlay extends OverlayBase {
  /**
   * @param {WebGL2RenderingContext} gl
   * @param {{ onFailure: (error: Error) => void }} options - Hears a draw that
   *   failed; the marker is then off until the next `setCells`.
   */
  constructor(gl, { onFailure }) {
    super(gl, { id: CELL_MARKER_OVERLAY_ID, priority: CELL_MARKER_PRIORITY });
    if (typeof onFailure !== 'function') {
      throw new TypeError('The cell marker needs a failure handler.');
    }
    this._onFailure = onFailure;
    /** @type {number[]} Open positions of the cells marked, distinct. */
    this._cells = [];
    this._ink = requireRgbBytes([0, 0, 0], 'The marker ink');
    this._haloInk = requireRgbBytes([255, 255, 255], 'The marker halo');
    // The two discs a cell is drawn with, written again for each cell (the
    // draw allocates nothing).
    this._shapes = [CELL_MARKER_RING, CELL_MARKER_DOT].map(shape => ({
      x: 0, y: 0, z: 0, ...shape, fill: NO_COLOR, strokeColor: this._ink, haloColor: this._haloInk,
    }));
    /** @type {ReturnType<typeof createDiscProgram>|null} */
    this._program = null;
    /** @type {any} */
    this._batch = null;
    this._instances = createDiscInstances(0);
    // What the batch holds now: the bytes of its last upload. Each view
    // writes its discs and uploads only when they differ (a single view
    // never uploads again until the cell, the layout or the ink changes).
    this._uploaded = new Uint8Array(0);
    this._uploadedBytes = -1;
    this._contextLost = false;
  }

  /**
   * Mark these cells (open positions, distinct); none turns the marker off.
   *
   * @param {ReadonlyArray<number>} cells
   */
  setCells(cells) {
    this._assertMutableLifecycle('mark cells');
    if (!Array.isArray(cells)) throw new TypeError('The cells marked are an array of open positions.');
    const seen = new Set();
    for (const cell of cells) {
      if (!Number.isSafeInteger(cell) || cell < 0) {
        throw new RangeError('A cell marked is an open position: a non-negative whole number.');
      }
      if (seen.has(cell)) throw new RangeError(`Cell ${cell} is marked twice.`);
      seen.add(cell);
    }
    this._cells = [...cells];
    if (this._instances.capacity < cells.length * DISCS_PER_CELL) {
      this._instances = createDiscInstances(cells.length * DISCS_PER_CELL);
    }
    this._uploadedBytes = -1;
    if (cells.length === 0) {
      this.enabled = false;
      return;
    }
    if (!this._contextLost) {
      this.init();
      this.enabled = true;
    }
  }

  /**
   * The ink of the ring and the dot, and of their halo: RGB bytes.
   *
   * @param {ArrayLike<number>} ink
   * @param {ArrayLike<number>} halo
   */
  setInk(ink, halo) {
    this._ink = requireRgbBytes(ink, 'The marker ink');
    this._haloInk = requireRgbBytes(halo, 'The marker halo');
    for (const disc of this._shapes) {
      disc.strokeColor = this._ink;
      disc.haloColor = this._haloInk;
    }
    this._uploadedBytes = -1;
  }

  /** The marker never animates: it is drawn again only with a frame something else asked for. */
  needsContinuousFrames() {
    return false;
  }

  handleContextLost() {
    if (this._disposed) return;
    this._contextLost = true;
    this._disposeRequested = true;
    this.enabled = false;
    this._program?.handleContextLost();
    this._program = null;
    this._batch = null;
    this._disposed = true;
  }

  _doInit() {
    const program = createDiscProgram(this.gl);
    try {
      this._batch = program.createBatch();
    } catch (error) {
      program.dispose();
      throw error;
    }
    this._program = program;
  }

  _doUpdate() {
    // Nothing moves between frames.
  }

  /** @param {import('../overlay-context.js').OverlayContext} ctx */
  _doRender(ctx) {
    try {
      this._draw(ctx);
    } catch (error) {
      // The marker is chrome: a failed draw turns it off and is reported,
      // and the rest of the frame is drawn as if it were never on.
      this.enabled = false;
      this._onFailure(error instanceof Error ? error : new Error('The cell marker failed with a non-Error value.'));
    }
  }

  /** @param {import('../overlay-context.js').OverlayContext} ctx */
  _draw(ctx) {
    const program = this._program;
    if (program === null || ctx.layoutKey === null) return;
    const positions = ctx.getViewPositions();
    if (positions === null) return;
    const dimension = ctx.dimensionLevel;
    const cellCount = positions.length / dimension;
    let discs = 0;
    for (const cell of this._cells) {
      if (cell >= cellCount || isUnplacedCell(positions, dimension, cell)) continue;
      const at = cell * dimension;
      const x = positions[at];
      const y = dimension > 1 ? positions[at + 1] : 0;
      const z = dimension > 2 ? positions[at + 2] : 0;
      for (const disc of this._shapes) {
        disc.x = x;
        disc.y = y;
        disc.z = z;
        writeDisc(this._instances, discs, disc);
        discs += 1;
      }
    }
    if (discs === 0) return;
    const bytes = discs * DISC_INSTANCE_BYTES;
    if (!this._holds(bytes)) {
      program.uploadBatch(this._batch, this._instances, discs);
      if (this._uploaded.length < bytes) this._uploaded = new Uint8Array(this._instances.capacity * DISC_INSTANCE_BYTES);
      this._uploaded.set(this._instances.bytes.subarray(0, bytes));
      this._uploadedBytes = bytes;
    }
    program.drawBatch(this._batch, ctx);
  }

  /** Whether the batch holds exactly the first `bytes` of the discs written. */
  _holds(bytes) {
    if (this._uploadedBytes !== bytes) return false;
    const uploaded = this._uploaded;
    const written = this._instances.bytes;
    for (let index = 0; index < bytes; index++) {
      if (uploaded[index] !== written[index]) return false;
    }
    return true;
  }

  _doDispose() {
    this._program?.dispose();
    this._program = null;
    this._batch = null;
  }
}
