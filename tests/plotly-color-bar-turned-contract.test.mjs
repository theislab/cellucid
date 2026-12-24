/**
 * The ticks of a color bar in Cellucid's Plotly
 * (`scripts/plotly-patches/color-bar-turned.mjs`, which the build applies to
 * the pinned upstream bundle): a bar that is turned loses the ticks of the
 * way it stood before, and keeps those of the way it stands, which Plotly
 * joins to its new ones.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { TICKS_GROUP, UPSTREAM_TICKS_GROUP } from '../scripts/plotly-patches/color-bar-turned.mjs';

/** The classes of the ticks left in a bar's group after its lookup runs, of a bar with ticks of both letters. */
function ticksLeft(lookup, vertical) {
  let ticks = ['xcb1tick', 'ycb1tick'];
  const group = { selectAll: selector => ({ remove() { ticks = ticks.filter(name => `.${name}` !== selector); return this; } }) };
  const scope = { t: { select: selector => (assert.equal(selector, '.cbaxis'), group) }, A: { cbaxis: 'cbaxis' }, o: vertical, e: { _id: 'cb1' } };
  assert.equal(new Function(...Object.keys(scope), `var ${lookup};return mt;`)(...Object.values(scope)), group);
  return ticks;
}

test('a color bar that is turned keeps the ticks of the way it stands and none of the other', () => {
  assert.deepEqual(ticksLeft(TICKS_GROUP, true), ['ycb1tick']);
  assert.deepEqual(ticksLeft(TICKS_GROUP, false), ['xcb1tick']);
  assert.deepEqual(ticksLeft(UPSTREAM_TICKS_GROUP, true), ['xcb1tick', 'ycb1tick'], 'upstream left both');
});
