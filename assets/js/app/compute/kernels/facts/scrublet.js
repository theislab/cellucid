/**
 * @fileoverview What the kernel `../scrublet.js` and the method's form and
 * words both read of a recipe. It imports no program, so the page's start
 * holds it without the engine; it is this method's alone, so a change of it
 * makes no other method's kept results again.
 *
 * @module app/compute/kernels/facts/scrublet
 */

import { portableNames } from '../../../../data/anndata/write/names.js';

/** The names of a run's samples as keys of `uns['scrublet']['batches']`: its field's categories, each a name a store holds. */
export const sampleKeysOf = categories => portableNames(categories.map(String), new Set());
