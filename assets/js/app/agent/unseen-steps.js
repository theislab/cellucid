/**
 * @fileoverview What an agent is told after a step that changed what a view
 * shows while no view draws the cells: the dataset opened with no embedding
 * and none is computed yet (`app/compute/no-embedding.js`). The step is made
 * and kept, and the person sees nothing of it. The page's own empty view
 * says so to the person; an agent sees no page, and reads of the dataset
 * said it calls earlier.
 *
 * @module app/agent/unseen-steps
 */

import { PER_VIEW_DOMAINS } from '../actions/domains.js';
import { toolNameOf } from '../actions/catalog.js';
import { EMBEDDING_METHOD } from '../compute/no-embedding.js';
import { methodOf } from '../compute/methods/index.js';

/** Said after such a step's result. */
export const UNSEEN_NOTE = `[Cellucid: done, but no view shows an embedding, so no cell is drawn and the person sees nothing of this until one is computed (${toolNameOf(methodOf(EMBEDDING_METHOD).action)}). Do not say what the plot shows.]`;

/** Where the page's positions stand now (`app/dataset/positions-availability.js`); shown until the page says. */
let positionsNow = () => /** @type {import('../dataset/positions-availability.js').Positions} */ ('shown');

/**
 * @param {(() => import('../dataset/positions-availability.js').Positions)|null} read - null: the page went
 */
export function setPositionsNow(read) {
  positionsNow = read ?? (() => 'shown');
}

/**
 * The notes of `step`: the one above when it changed something each view has
 * of its own (colors, filters, hidden cells, the camera) and no cell is drawn.
 *
 * @param {{touches?: readonly string[]}|null|undefined} step - The step a call made
 * @returns {string[]}
 */
export function unseenNotes(step) {
  if (!step?.touches?.some(domain => PER_VIEW_DOMAINS.includes(domain))) return [];
  return positionsNow() === 'no-embedding' ? [UNSEEN_NOTE] : [];
}
