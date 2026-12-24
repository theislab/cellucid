/**
 * @fileoverview What every part of Cellucid says while a dataset is open and
 * no view shows an embedding (a file that stores none, or one whose data
 * mapping enables none): one fact, and one place to compute one.
 *
 * Its cells, fields and genes are all there; what needs positions (keeping a
 * view, export, the lasso, the camera, dimension keys, a picture of the
 * view) says why it is off in these words, and the empty view's line offers
 * the way on. "No dataset" (`no-dataset.js`) and "no embedding" are two
 * states and are never mixed. Contract:
 * `tests/no-dataset-wording-contract.test.mjs`.
 *
 * @module app/compute/no-embedding
 */

import { METHODS, methodOf } from './methods/index.js';
import { STRUCTURES } from './structures.js';
import { NO_MAP_YET } from '../../words/dimension-names.js';
import { PLACES, placePath } from '../../words/place-names.js';

/** The empty view's line. */
export const NO_EMBEDDING_YET = NO_MAP_YET;

/** The line while the file stores one that can be shown (`state.getStoredEmbeddingToShow`). */
export const NO_EMBEDDING_ON = 'No map on';

/**
 * The button beside it that shows the one the file stores: "Show coords".
 *
 * @param {string} key - Its `obsm` key
 * @returns {string}
 */
export function showStored(key) {
  return `Show ${key}`;
}

/**
 * The method that button shows, and the row of the Analysis panel it is in
 * (its family's): the first of `methods` that writes a layout (an element
 * that lands as an embedding, `./structures.js`), whose line says
 * what it needs first.
 *
 * @param {ReadonlyArray<{id: string, family: string, superset: ReadonlyArray<{structure: string}>}>} methods - In the order they are offered
 * @returns {{row: string, method: string}}
 */
export function layoutOfferOf(methods) {
  const method = methods.find(each => each.superset.some(output => STRUCTURES[output.structure].lands === 'embedding'));
  if (method === undefined) throw new RangeError('No method writes a layout for an empty view to offer.');
  return { row: method.family, method: method.id };
}

const OFFER = layoutOfferOf(METHODS);
/** Where an embedding is computed: the row of the Analysis panel, by its id (its method family's). */
export const EMBEDDING_ROW = OFFER.row;
/** The method of that row the button shows. */
export const EMBEDDING_METHOD = OFFER.method;
/** The empty view's button, which opens that row: "Make a UMAP". */
export const MAKE_ONE = `Make a ${methodOf(EMBEDDING_METHOD).title}`;
/** Where in the interface an embedding is computed, as a person reads the way there. */
export const EMBEDDING_PLACE = placePath(PLACES.analysis, PLACES.compute, PLACES.embeddingsRow);

/** The tip of the empty view's (i): its key in `ui/components/info-tips.js` and in the `#empty-view` markup. */
export const NO_EMBEDDING_TIP = 'view-no-embedding';

/**
 * Why a control is off, and why an action is refused, while no view shows
 * an embedding: "No view shows an embedding yet: compute one in Analysis ›
 * Compute › Neighbors and embeddings to keep views."
 *
 * @param {string} purpose - What waits for an embedding, as a verb phrase
 * @returns {string}
 */
export function noEmbeddingTo(purpose) {
  return `No view shows an embedding yet: compute one in ${EMBEDDING_PLACE} to ${purpose}.`;
}
