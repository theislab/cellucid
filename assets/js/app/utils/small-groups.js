/**
 * @fileoverview Small groups on top: the layer each group of a categorical
 * field is drawn in, so that no group is covered by a larger one.
 *
 * The draw order knows no groups: where cells overlap, each is as likely to
 * lie on top as another (`rendering/high-perf/draw-order.js`), so a large
 * group can cover most of a small one. With
 * Small groups on top (the legend's switch, off until a person turns it on),
 * the groups are drawn from the largest to the smallest instead: each over
 * every larger one.
 *
 * A layer is a color's alpha byte (`rendering/alpha-visibility.js`), so the
 * view, a figure, picking and a kept view all draw the same order. There are
 * fewer bytes than a field may have groups: the largest ones share the
 * bottom layer then, and every smaller one has its own.
 *
 * @module app/utils/small-groups
 */

import { RAISED_ALPHA_BYTE } from '../../rendering/alpha-visibility.js';

/**
 * The layer byte of each group: 255 for the largest, then a lower byte for
 * each smaller one. Groups of one size keep the order of their categories. A
 * group no cell is in takes none.
 *
 * @param {ReadonlyArray<number>} sizes - Cells of each group, among all open cells: a filter moves no group.
 * @returns {Uint8Array}
 */
export function smallGroupLayers(sizes) {
  const layers = new Uint8Array(sizes.length).fill(255);
  const smallestFirst = Array.from(sizes, (_, code) => code)
    .filter(code => sizes[code] > 0)
    .sort((a, b) => sizes[a] - sizes[b] || b - a);
  // The largest of all stays at the bottom, and so do those past the bytes there are.
  const raised = Math.min(smallestFirst.length - 1, RAISED_ALPHA_BYTE);
  for (let place = 0; place < raised; place++) layers[smallestFirst[place]] = RAISED_ALPHA_BYTE + 1 - raised + place;
  return layers;
}
