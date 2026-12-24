/**
 * @fileoverview The order names are listed in where a person looks for one:
 * as a person counts, S2 before S10, whatever the case. The order a file or a
 * folder's listing has them in is no order to show: a browser gives a chosen
 * folder's files as the disk holds them.
 *
 * @module utils/name-order
 */

/** Compare two names (`byName.compare`), the same in every browser and language. */
export const byName = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
