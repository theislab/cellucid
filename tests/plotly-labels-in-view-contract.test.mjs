/**
 * The bounds a label at the pointer stays in (`scripts/plotly-patches/
 * labels-in-view.mjs`, which the build applies to the pinned upstream
 * bundle): the part of the plot in view, as the page answers it
 * (`rectInView`), from the corner of the plot's paper; the whole paper where
 * no page answers. `tests/browser/analysis-dotplot.spec.mjs` points at a dot
 * of a scrolled plot in each engine.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { rectInView } from '../assets/js/app/utils/dom-utils.js';
import { IN_VIEW } from '../scripts/plotly-patches/labels-in-view.mjs';

const boundsOf = new Function(`${IN_VIEW}; return cellucidInView;`)();

/** Boxes one inside the other, outermost first, in a window of 1000 by 800: `[left, top, width, height]` and what each does with what is past it. */
function nested(...boxes) {
  const view = { innerWidth: 1000, innerHeight: 800, getComputedStyle: element => element.style };
  let parent = null;
  for (const { at: [left, top, width, height], x = 'visible', y = 'visible', position = 'static', border = 0, bar = 0 } of boxes) {
    parent = {
      ownerDocument: { defaultView: view }, parentElement: parent, style: { overflowX: x, overflowY: y, position },
      clientLeft: border, clientTop: border, clientWidth: width - 2 * border, clientHeight: height - 2 * border - bar,
      getBoundingClientRect: () => ({ left, top, right: left + width, bottom: top + height, width, height }),
    };
  }
  return parent;
}

test('the part in view is the box less what each box around it scrolls or clips away, its borders and its scroll bar', () => {
  const plot = [100 - 40, 50, 900, 300];
  assert.deepEqual(rectInView(nested({ at: [0, 0, 1000, 800] }, { at: plot })), { left: 60, top: 50, right: 960, bottom: 350 });
  assert.deepEqual(
    rectInView(nested({ at: [100, 50, 402, 252], x: 'auto', y: 'auto', border: 1, bar: 10 }, { at: plot })),
    { left: 101, top: 51, right: 501, bottom: 291 }
  );
  // One way only, and the window for the other.
  assert.deepEqual(rectInView(nested({ at: [100, 50, 400, 100], x: 'auto' }, { at: [60, 50, 900, 900] })), { left: 100, top: 50, right: 500, bottom: 800 });
});

test('a box fixed to the window is not clipped by the boxes it is written in', () => {
  const page = { at: [0, 0, 200, 200], x: 'hidden', y: 'hidden' };
  assert.deepEqual(rectInView(nested(page, { at: [300, 100, 400, 400], position: 'fixed' }, { at: [300, 100, 400, 400] })), { left: 300, top: 100, right: 700, bottom: 500 });
  assert.equal(rectInView(nested(page, { at: [300, 100, 400, 400] })), null, 'nothing of it is in view');
});

test('a label stays in the part in view, counted from the plot\'s corner; in the whole plot where no page answers', () => {
  const paper = { left: 60, top: 50, width: 900, height: 300 };
  const whole = { left: 0, top: 0, right: 900, bottom: 300 };
  const answers = part => ({ _context: { cellucidInView: () => part } });
  assert.deepEqual(boundsOf(answers({ left: 101, top: 51, right: 501, bottom: 291 }), paper), { left: 41, top: 1, right: 441, bottom: 241 });
  assert.deepEqual(boundsOf(answers({ left: 0, top: 0, right: 2000, bottom: 2000 }), paper), whole, 'never past the plot itself');
  for (const plot of [answers(null), { _context: { cellucidInView: null } }, {}]) assert.deepEqual(boundsOf(plot, paper), whole);
});
