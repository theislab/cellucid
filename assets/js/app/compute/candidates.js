/**
 * @fileoverview The arrays of the open dataset a computation can read, and
 * the one it reads when it is told none: said once, for the run that
 * resolves an input (`resolve.js`) and for the form that offers the choice
 * (`ui/family-row.js`). Stored and computed arrays are listed alike: the
 * data mapping's candidates hold both.
 *
 * @module app/compute/candidates
 */

import { latentCandidateReason, obsmWidth } from '../../data/data-mapping-candidates.js';
import { latentRepresentation } from '../utils/field-roles.js';

/**
 * The latent spaces a computation can read, each with its width.
 *
 * @param {any} state - The page's state (`getMappingCandidates`)
 * @returns {Array<{key: string, width: number}>}
 */
export function latentCandidates(state) {
  return (state.getMappingCandidates()?.obsm ?? [])
    .filter(item => latentCandidateReason(item) === null)
    .map(item => ({ key: item.key, width: /** @type {number} */ (obsmWidth(item)) }));
}

/**
 * The latent space a method reads when it is told none: the one the data
 * mapping names, else the best by its name; null when there is none.
 *
 * @param {any} state - The page's state (`getMappingCandidates`, `getDataMapping`)
 * @returns {string|null}
 */
export function automaticLatentKey(state) {
  const mapped = state.getDataMapping()?.latent ?? null;
  if (mapped !== null) return mapped;
  const ranked = latentRepresentation(latentCandidates(state));
  return ranked === '' ? null : ranked;
}

/**
 * The graphs of the dataset, each with the entries it stores (null where
 * the file does not say).
 *
 * @param {any} state - The page's state (`getMappingCandidates`)
 * @returns {Array<{key: string, entries: number|null}>}
 */
export function graphCandidates(state) {
  return (state.getMappingCandidates()?.obsp ?? []).filter(item => item.usable !== false).map(item => ({ key: item.key, entries: item.nnz ?? null }));
}

/**
 * The graph a method reads when it is told none: the one the data mapping
 * names; null when it names none (neighbors are then computed first).
 *
 * @param {any} state - The page's state (`getDataMapping`)
 * @returns {string|null}
 */
export function automaticGraphKey(state) {
  return state.getDataMapping()?.knn ?? null;
}
