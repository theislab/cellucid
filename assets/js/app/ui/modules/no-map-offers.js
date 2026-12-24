/**
 * @fileoverview The ways on while a dataset is open and no view shows a map:
 * show the one its file stores, or open the row that makes one. The line on
 * the empty plot (`empty-view.js`) and the line "Map" of Coloring &
 * filtering (`representation-controls.js`) offer the same two, by these, in
 * the words of `app/compute/no-embedding.js`.
 *
 * @module ui/modules/no-map-offers
 */

import { dispatchFromControl } from '../../actions/control-dispatch.js';
import { focusComputeMethod } from '../../compute/ui/family-rows.js';
import { EMBEDDING_METHOD, EMBEDDING_ROW } from '../../compute/no-embedding.js';
import { DIMENSION_SLOTS, dimensionSlot } from '../../../data/data-mapping.js';

/**
 * Turn the stored map on: the data mapping's own change (`mapping.set`), so a
 * step, a session, the agents and exported code know it as one made in Data
 * mapping.
 *
 * @param {{key: string, columns: number[]}} stored - `state.getStoredEmbeddingToShow()`'s
 * @returns {Promise<boolean>} Whether it is shown now; a refusal has been said
 */
export async function showStoredMap(stored) {
  const slot = dimensionSlot(stored.columns.length);
  const defaults = Object.fromEntries(DIMENSION_SLOTS.map(each => [each, each === slot ? stored : null]));
  return await dispatchFromControl('mapping.set', { embeddings: { enabled: [stored], defaults } }, { category: 'data' }) !== null;
}

/**
 * Open the row that makes a map (`analysis.open`, page layout as opening any
 * row is) at its UMAP, with the keyboard on its Run (`focusComputeMethod`,
 * page chrome): its line names what UMAP needs first and what it costs.
 * Nothing runs: the person presses Run there.
 *
 * @returns {Promise<void>}
 */
export async function openMapMaker() {
  if (await dispatchFromControl('analysis.open', { analysis: EMBEDDING_ROW }, { category: 'analysis' }) !== null) focusComputeMethod(EMBEDDING_METHOD);
}
