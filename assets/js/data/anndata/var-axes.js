/**
 * @fileoverview A gene axis as the reader names it (`reader/names.js`
 * `_varAxis`) and the adapter's gene routes key it: `X` (the var shared by
 * X and its layers) or `raw` (`raw.X`'s), below `mod/<name>` for a
 * modality's own. A leaf of its own: no kept-data fingerprint covers it
 * (`scripts/kept-code-fingerprints.mjs`), so a change here empties nothing
 * a browser keeps.
 *
 * @module data/anndata/var-axes
 */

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
