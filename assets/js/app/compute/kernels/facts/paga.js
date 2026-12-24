/**
 * @fileoverview What the kernel `../paga.js` and the method's form and
 * words both read of a recipe. It imports no program, so the page's start
 * holds it without the engine; it is this method's alone, so a change of it
 * makes no other method's kept results again.
 *
 * @module app/compute/kernels/facts/paga
 */

import { PAGA_THRESHOLD } from '../../../../numerics/facts/paga.js';

/**
 * How `pos` is made, every recipe alike: `sc.pl.paga`'s layout by its name,
 * in its 2 dimensions, over the pairs at its threshold.
 */
export const PAGA_LAYOUT = Object.freeze({ layout: 'fr', dimensions: 2, threshold: PAGA_THRESHOLD });
