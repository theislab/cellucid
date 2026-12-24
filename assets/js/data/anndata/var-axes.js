/**
 * @fileoverview A gene axis as the reader names it (`reader/names.js`
 * `_varAxis`) and the adapter's gene routes key it: `X` (the var shared by
 * X and its layers) or `raw` (`raw.X`'s), below `mod/<name>` for a
 * modality's own. A leaf of its own: no kept-data fingerprint covers it
 * (`scripts/kept-code-fingerprints.mjs`), so a change here empties nothing
 * a browser keeps.
 *
 * What is kept by a gene's position on an axis is kept with a digest of the
 * names in their order (`geneOrderDigest`), and used only where the axis
 * answers the same: two files of as many genes can list others, or the same
 * ones in another order.
 *
 * @module data/anndata/var-axes
 */

import { cellOrderNameDigest } from '../cell-order-digest.js';
import { ELEMENT_SLOTS, geneAxisOfSlot } from './element-slots.js';

/**
 * The reader's name of a gene axis of a modality.
 *
 * @param {string|null} modality
 * @param {'var'|'raw'} axis - `element-slots.js` `varAxisOf`'s
 * @returns {string}
 */
export function varAxisRoute(modality, axis) {
  if (axis !== 'var' && axis !== 'raw') throw new TypeError(`A gene axis is 'var' or 'raw', not '${String(axis)}'.`);
  if (modality === null) return axis === 'raw' ? 'raw' : 'X';
  return axis === 'raw' ? `mod/${modality}/raw` : `mod/${modality}`;
}

/**
 * The gene axis an element lies on, as the reader names it; null for one
 * that is not on the genes.
 *
 * @param {{slot: string, modality?: string|null}} element
 * @returns {string|null}
 */
export function geneAxisOfElement({ slot, modality = null }) {
  return ELEMENT_SLOTS[slot]?.axis === 'genes' ? varAxisRoute(modality, geneAxisOfSlot(slot)) : null;
}

/**
 * The gene axis of the matrix a data mapping shows, as the reader names it:
 * without one, the axis of X.
 *
 * @param {{expression: string|null, modality?: string|null}} mapping
 * @returns {string}
 */
export function geneAxisOfMapping({ expression, modality = null }) {
  return varAxisRoute(modality, expression === 'raw' ? 'raw' : 'var');
}

/**
 * A gene's name as the digest takes it: R's objects write `HLA_A` as `HLA-A`,
 * and a writer that makes names unique adds `-1` or `.1` to a repeated one.
 *
 * @param {string} name
 * @returns {string}
 */
const comparedName = name => name.replace(/[_|]/g, '-').replace(/(?:[-.][0-9]+)+$/, '');

/**
 * The digest of the names of an axis's genes in their order
 * (`cellOrderNameDigest`): each gene's position and its `comparedName`. The packages compute the same.
 *
 * @param {ReadonlyArray<string>} names - The axis's index, a name a gene
 * @returns {string} 16 lowercase hexadecimal characters
 */
export function geneOrderDigest(names) {
  return cellOrderNameDigest(names.map(comparedName));
}
