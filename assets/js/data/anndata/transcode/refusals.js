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

/**
 * A part of an object that stands beside the one it is shown by (another
 * assay of a Seurat object, an alternative experiment): `read()`, or null
 * where it is refused. What it wrote in the opening's notes says why it was
 * not read, and the rest opens without it.
 *
 * @template T
 * @param {() => Promise<T>} read
 * @returns {Promise<T|null>}
 */
export async function orLeftOut(read) {
  try {
    return await read();
  } catch (error) {
    if (error instanceof RObjectRefusal) return null;
    throw error;
  }
}
