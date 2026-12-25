/**
 * How many presses one press on a plot, or on an entry of its legend, is of
 * in Cellucid's Plotly (`scripts/plotly-patches/double-click-counted.mjs`,
 * which the build applies to the pinned upstream bundle): counted by when
 * the presses were made, whenever the page hears of them. The edited texts
 * run here over events as the engines give them, the page's clock standing
 * where the test puts it; `tests/browser/analysis-picture.spec.mjs` makes
 * them in each engine.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  LEGEND_PRESS, LEGEND_RELEASE, PLOT_PRESS, PLOT_RELEASE, UPSTREAM_LEGEND_PRESS, UPSTREAM_LEGEND_RELEASE, UPSTREAM_PLOT_PRESS, UPSTREAM_PLOT_RELEASE,
} from '../scripts/plotly-patches/double-click-counted.mjs';

const DELAY = 300;

/** The plot's count and the legend's, each over the names its function gives them: `press` and `release` give the count that follows. */
const COUNTS = {
  plot: ([press, release]) => new Function('Date', 'g', 'm', `var y=1,n;return{press(a){${press};return y},release(e){${release};return y}}`),
  legend: ([press, release]) => new Function('Date', 'e', 'o', `var s=1,a,n={};return{press(event){n.event=event;${press};return s},release(event){n.event=event;${release};return s}}`),
};
const TEXTS = {
  plot: { ours: [PLOT_PRESS, PLOT_RELEASE], upstream: [UPSTREAM_PLOT_PRESS, UPSTREAM_PLOT_RELEASE] },
  legend: { ours: [LEGEND_PRESS, LEGEND_RELEASE], upstream: [UPSTREAM_LEGEND_PRESS, UPSTREAM_LEGEND_RELEASE] },
};

/**
 * What each press counts as once it is released. A press: when it was made
 * (`at`), when it was let go of (`up`), the browser's count (`detail`, 0 for
 * a touch), and how much later the page hears of either (`late`).
 */
function counted(which, whose, presses) {
  let now = 0;
  const plot = { _mouseDownTime: 0, _legendMouseDownTime: 0 };
  const count = COUNTS[which](TEXTS[which][whose])(class { getTime() { return 1_000_000 + now; } }, plot, DELAY);
  return presses.map(({ at, up = at + 40, detail, late = 0 }) => {
    now = at + late;
    count.press({ detail, timeStamp: at });
    now = up + late;
    return count.release({ detail, timeStamp: up });
  });
}

for (const which of ['plot', 'legend']) {
  test(`${which}: the second press of a double click is its second however late the page hears of it, by mouse and by touch`, () => {
    const slow = detail => [{ at: 5000, detail: detail && 1 }, { at: 5150, detail: detail && 2, late: 700 }];
    assert.deepEqual(counted(which, 'ours', slow(1)), [1, 2]);
    assert.deepEqual(counted(which, 'ours', slow(0)), [1, 2]);
    assert.deepEqual(counted(which, 'upstream', slow(1)), [1, 1], 'upstream counts two single clicks');
  });

  test(`${which}: the mouse's presses are counted as the browser counts them, each second one a double click`, () => {
    // As long apart as the person's system allows a double click to be.
    assert.deepEqual(counted(which, 'ours', [{ at: 5000, detail: 1 }, { at: 5450, detail: 2 }]), [1, 2]);
    // A second press held for long is still the double click the browser says it is.
    assert.deepEqual(counted(which, 'ours', [{ at: 5000, detail: 1 }, { at: 5100, up: 6000, detail: 2 }]), [1, 2]);
    assert.deepEqual(counted(which, 'ours', [1, 2, 3, 4].map(detail => ({ at: 5000 + 200 * detail, detail }))), [1, 2, 1, 2]);
    // The first press on this plot, the second of a double click that began on what opened it.
    assert.deepEqual(counted(which, 'ours', [{ at: 5000, detail: 2 }]), [1]);
  });

  test(`${which}: on a page that is not busy a touch counts as upstream counts it`, () => {
    for (const presses of [
      [{ at: 5000 }, { at: 5250 }],
      [{ at: 5000 }, { at: 5350 }],
      [{ at: 5000 }, { at: 5250, up: 5400 }],
      [{ at: 5000, up: 5600 }, { at: 5700 }],
    ]) {
      const touches = presses.map(press => ({ ...press, detail: 0 }));
      assert.deepEqual(counted(which, 'ours', touches), counted(which, 'upstream', touches));
    }
  });
}
