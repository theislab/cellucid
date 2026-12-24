/**
 * The title over a horizontal color bar in Cellucid's Plotly
 * (`scripts/plotly-patches/title-over-bar.mjs`, which the build applies to the
 * pinned upstream bundle): the measured title that reaches over the bar's top
 * is raised over it by as much, and the room both take grows by that; one
 * that clears the bar, and one that is not over it, are left as they were.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { TITLE_ROOM, UPSTREAM_TITLE_ROOM } from '../scripts/plotly-patches/title-over-bar.mjs';

/** How far the title is raised, its room and the bar's with it, for a title 13 px high that reaches `low` px under the bar's top. */
function placed(code, { low, side = 'top', vertical = false }) {
  let raised = 0;
  const scope = {
    o: vertical, V: side, n: { height: 13 }, B: { l: 5.4, t: 30.2 }, c: (x, y) => ({ x, y }),
    vt: { attr: (name, { x, y }) => { assert.deepEqual([name, x], ['transform', -5]); raised = -30 - y; } },
  };
  const { g, s } = new Function(...Object.keys(scope), 'm', 's', 'g', `${code};return { g, s };`)(...Object.values(scope), low, 24, 0);
  return { raised, title: g, across: s };
}

test('the title over a horizontal color bar is raised by what its drawn box reaches over the bar, and by nothing else', () => {
  assert.deepEqual(placed(TITLE_ROOM, { low: 2 }), { raised: 2, title: 15, across: 39 });
  for (const clear of [{ low: 0 }, { low: -1.5 }, { low: 2, side: 'bottom' }, { low: 2, side: 'right' }, { low: 2, vertical: true }]) {
    assert.deepEqual(placed(TITLE_ROOM, clear), placed(UPSTREAM_TITLE_ROOM, clear), JSON.stringify(clear));
  }
  assert.deepEqual(placed(UPSTREAM_TITLE_ROOM, { low: 2 }), { raised: 0, title: 13, across: 37 }, 'upstream left the title on the bar');
});
