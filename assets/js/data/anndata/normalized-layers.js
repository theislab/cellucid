/**
 * @fileoverview The layers that hold surface proteins normalized by dsb, told
 * by their name: `dsb`, as muon and Cellucid write it. They are values of the
 * proteins beside their counts, and are shown as they are.
 *
 * Pure.
 *
 * @module data/anndata/normalized-layers
 */

/** What such a layer's name begins with, compared without case. */
const DSB = 'dsb';

/**
 * Whether a layer of proteins named `name` holds them normalized by dsb.
 *
 * @param {string} name
 * @returns {boolean}
 */
export const isDsbLayer = name => name.toLowerCase().startsWith(DSB);
