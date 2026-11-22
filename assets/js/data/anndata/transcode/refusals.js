/**
 * The refusals of the transcoders: a file Cellucid recognizes and does not
 * show, each saying what to do in Python and in R. They are layout
 * refusals (`views/refusal.js`), which `open.js` shows as they are.
 *
 * @module data/anndata/transcode/refusals
 */

import { LayoutRefusal } from '../views/refusal.js';

/** A recognized object or file Cellucid does not open; the message says what to do. */
export class RObjectRefusal extends LayoutRefusal {
  /**
   * @param {string} message
   * @param {{slot?: string|null, reason?: string}} [options] - `slot`: where
   *   in the object (`assays$RNA`)
   */
  constructor(message, { slot = null, reason = 'unsupported' } = {}) {
    super(message, { reason });
    this.name = 'RObjectRefusal';
    this.slot = slot;
  }
}
