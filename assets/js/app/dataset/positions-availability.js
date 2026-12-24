/**
 * @fileoverview The one availability rule of everything that needs the
 * cells' positions: keeping a view, a figure, Select mode, the camera, a
 * camera path, the dimension keys, the edges, framing, a picture of a view
 * and a vector field.
 *
 * Positions are missing for one of two reasons, and each has its own words
 * and its own way on: no cells at all (no dataset is open,
 * `words/no-dataset.js`), or cells that no view places (a dataset with no
 * embedding shown, `app/compute/no-embedding.js`). The order is fixed: without
 * cells there is nothing to compute an embedding of, so "no dataset" comes
 * first. Every control and every refusal takes its reason here, so the two
 * states are never mixed and a new part that needs positions cannot decide
 * it differently. Contract: `tests/positions-availability-contract.test.mjs`.
 *
 * @module app/dataset/positions-availability
 */

import { noDatasetOpenTo, openADatasetTo } from '../../words/no-dataset.js';
import { noEmbeddingTo } from '../compute/no-embedding.js';

/**
 * Where positions stand: no dataset open, a dataset whose shown view places
 * no cell, or cells placed.
 *
 * @typedef {'no-dataset'|'no-embedding'|'shown'} Positions
 */

/** Every value of {@link Positions}, in the rule's order. */
export const POSITIONS = Object.freeze(['no-dataset', 'no-embedding', 'shown']);

/**
 * The rule: no cells is "no dataset", cells and no layout is "no embedding",
 * otherwise the positions are shown.
 *
 * @param {{cells: boolean, layout: boolean}} facts - Whether the runtime has
 *   cells, and whether the view in question shows a layout
 * @returns {Positions}
 */
export function positionsOf({ cells, layout }) {
  if (typeof cells !== 'boolean' || typeof layout !== 'boolean') {
    throw new TypeError('Positions are decided from two exact booleans: cells and layout.');
  }
  if (!cells) return 'no-dataset';
  return layout ? 'shown' : 'no-embedding';
}

/**
 * Check that `positions` is one of {@link POSITIONS}: what a part told the
 * positions refuses anything else, so a wrong value is never silent.
 *
 * @param {unknown} positions
 * @returns {Positions}
 */
export function requirePositions(positions) {
  if (!POSITIONS.includes(/** @type {Positions} */ (positions))) {
    throw new TypeError(`Positions are one of ${POSITIONS.join(', ')}, not ${String(positions)}.`);
  }
  return /** @type {Positions} */ (positions);
}

/**
 * Why a control that needs positions is off (its title), or null when it is
 * on: "Open a dataset to keep views." or "No view shows an embedding yet:
 * compute one in … to keep views."
 *
 * @param {Positions} positions
 * @param {string} purpose - What the control does, as a verb phrase
 * @returns {string|null}
 */
export function positionsUnavailableReason(positions, purpose) {
  switch (requirePositions(positions)) {
    case 'no-dataset': return openADatasetTo(purpose);
    case 'no-embedding': return noEmbeddingTo(purpose);
    default: return null;
  }
}

/**
 * Why an action that needs positions is refused (or a gesture said no), or
 * null when it may go on: the fact and the way on, "No dataset is open. Open
 * one in Session › Open data to reset the camera." or the no-embedding
 * sentence. Callers refuse with `{code: 'no-positions'}` (kind `unavailable`).
 *
 * @param {Positions} positions
 * @param {string} purpose - What waits for positions, as a verb phrase
 * @returns {string|null}
 */
export function positionsRefusal(positions, purpose) {
  switch (requirePositions(positions)) {
    case 'no-dataset': return noDatasetOpenTo(purpose);
    case 'no-embedding': return noEmbeddingTo(purpose);
    default: return null;
  }
}
