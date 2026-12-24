/**
 * A plot whose automatic margins go to and fro settles in the larger of them
 * (`scripts/plotly-patches/margins-settle.mjs`, which the build applies to
 * the pinned upstream bundle). The rule runs here as the bundle carries it,
 * in upstream's loop of draws over labels that ask for a margin by the
 * margins they are drawn in; `tests/browser/analysis-settled-margins.spec.mjs`
 * draws such labels.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { SETTLE_MARGINS } from '../scripts/plotly-patches/margins-settle.mjs';

const settle = new Function(`const _ = {};${SETTLE_MARGINS};return _.cellucidSettle;`)();

/**
 * A plot of 200 by 160 drawn as `doAutoMargin` draws it: in `size`, then again in what `asks(size)` answers until a
 * side moves by no more than a pixel, or 12 times. With `rule`, what is asked for passes it first.
 */
function drawn(asks, { rule = settle, layout = {}, width = 200 } = {}) {
  const sized = ([l, r, t, b]) => ({ l, r, t, b, w: width - l - r, h: 160 - t - b });
  let size = sized([12, 12, 12, 12]);
  const draws = [];
  for (;;) {
    draws.push(size);
    const next = sized(asks(size));
    rule?.(layout, next, width, 160);
    const moved = ['l', 'r', 't', 'b', 'w', 'h'].some(side => Math.abs(next[side] - size[side]) > 1);
    size = next;
    if (!moved) break;
    layout._redrawFromAutoMarginCount = (layout._redrawFromAutoMarginCount ?? 0) + 1;
    if (layout._redrawFromAutoMarginCount >= 12) break;
  }
  // Each draw of the chain that ends takes one from the count.
  layout._redrawFromAutoMarginCount = 0;
  return { draws: draws.length, size };
}

test('margins that settle are upstream\'s, draw for draw', () => {
  for (const asks of [
    () => [12, 12, 12, 12],
    () => [50, 12, 20, 80],
    // Upright labels once the names no longer fit side by side, and a wider one after them.
    size => [size.b > 40 ? 48 : 50, 12, 20, size.w < 150 ? 80 : 40],
    size => [Math.min(60, size.l + 9), 12, 20, 40],
  ]) assert.deepEqual(drawn(asks), drawn(asks, { rule: null }));
});

test('margins that go to and fro settle in the larger of each side, and stay there', () => {
  // The last label asks for more room on the right while there is little of it.
  const asks = size => (size.r < 20 ? [50, 25, 20, 80] : [51, 12, 20, 80]);
  assert.equal(drawn(asks, { rule: null }).draws, 12, 'upstream draws until its limit');
  const { draws, size } = drawn(asks);
  assert.deepEqual(size, { l: 51, r: 25, t: 20, b: 80, w: 124, h: 60 });
  assert.equal(draws, 4);
  // A cycle of three, each asking most of another side.
  const three = size => (size.l === 40 ? [20, 40, 20, 20] : size.r === 40 ? [20, 20, 20, 60] : [40, 20, 20, 20]);
  const settled = drawn(three).size;
  assert.deepEqual([settled.l, settled.r, settled.t, settled.b], [40, 40, 20, 60]);
  // The next chain on the same plot starts afresh: what an earlier one asked for holds nothing.
  const layout = {};
  drawn(asks, { layout });
  assert.deepEqual(drawn(() => [30, 12, 20, 40], { layout }), drawn(() => [30, 12, 20, 40], { rule: null }));
});

test('where the larger margins leave the plot no room, upstream\'s limit ends the draws', () => {
  const asks = size => (size.l > size.r ? [10, 45, 12, 12] : [45, 10, 12, 12]);
  assert.deepEqual(drawn(asks, { width: 80 }), drawn(asks, { width: 80, rule: null }));
  assert.equal(drawn(asks, { width: 80 }).draws, 12);
});
