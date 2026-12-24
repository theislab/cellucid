/**
 * @fileoverview What the kernel `../batch-mixing.js` and the method's form and
 * words both read of a recipe. It imports no program, so the page's start
 * holds it without the engine; it is this method's alone, so a change of it
 * makes no other method's kept results again.
 *
 * @module app/compute/kernels/facts/batch-mixing
 */

import { perplexityNeighbors } from './tsne.js';

/** Whether a recipe reads cell types beside its batch field. */
export const readsLabels = params => typeof params.label_key === 'string';

/** Whether a recipe compares with another latent space (one named, or found by Automatic: `resolve`). */
export const compares = params => typeof params.compare_to === 'string';

/** The neighbors (the cell counted) each cell's index weighs at `perplexity` on `cells` cells: three times as many (`perplexityNeighbors`). */
export const ownNeighbors = (perplexity, cells) => Math.max(2, perplexityNeighbors(perplexity, cells));
