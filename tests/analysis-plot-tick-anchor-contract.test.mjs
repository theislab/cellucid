/**
 * A categorical axis is anchored at both ends, or not thinned at all.
 *
 * `PlotFactory.fitCategoricalTickLabels` documents that "the first and the last
 * are always kept so the axis stays anchored at both ends". That holds at the
 * narrowest end of its range too: `horizontalTickCapacity` floors its answer
 * at two, because a capacity of one makes `spreadTickIndices(length, 1)` return
 * `[0]`, the last label is dropped and the axis is anchored at one end only.
 *
 * `tests/analysis-plot-tick-fit-contract.test.mjs` cannot see this. Its fixture
 * is eighteen cell-type names, and eighteen categories make
 * `PlotFactory.configureCategoricalAxes` rotate the axis (`tickangle: -45` above
 * eight categories), which multiplies the capacity; it then asserts only that at
 * least three labels survive. A fixture that cannot reach the branch proves
 * nothing about it.
 *
 * A name that does not fit upright is turned first (`tickangle`), so the floor
 * is reached in a box too narrow for a line of text a name, or too short for a
 * row each. Upright, the published pancreas dataset reaches it exactly. `cell_type` and `clusters`
 * each hold eight categories - one short of the rotation threshold - so the axis
 * is drawn upright, and the longest name, `Pre-endocrine`, needs
 * 13 x 11 x 0.58 + 6 = 89 px of slot. The sidebar preview is 224 px wide
 * and the base layout reserves l:55 r:20, leaving 149 px: capacity one without
 * the floor, eight bars under a single tick reading `Ductal`.
 *
 * The geometry is why the floor is two rather than a qualified invariant. The
 * capacity model tiles fixed-width slots across the axis, but the thinner draws
 * at category positions: two labels at the ends of an eight-band axis sit
 * (7/8) x 149 = 130 px apart, while `Ductal` and `Epsilon` need 41 px between
 * their centers to clear each other. Anchoring both ends is not a crowded
 * compromise here; it is three times the room the pair needs.
 */
import assert from 'node:assert/strict';
import test, { after } from 'node:test';

import { PlotFactory } from '../assets/js/app/analysis/plots/plot-factory.js';
import { useTextCanvas } from './helpers/text-canvas.mjs';

useTextCanvas({ after });

// The Pancreas sample dataset's obs fields `clusters` and `cell_type` (scVelo pancreas).
const PANCREAS_CELL_TYPES = [
  'Ductal', 'Ngn3 low EP', 'Ngn3 high EP', 'Pre-endocrine',
  'Beta', 'Alpha', 'Delta', 'Epsilon',
];

const SIDEBAR = { width: 224, height: 180 };

/** What `barplot.buildLayout` produces for these eight categories. */
function pancreasBarLayout() {
  return {
    margin: { l: 55, r: 20, t: 40, b: 55 },
    xaxis: {
      title: '',
      // PlotFactory.configureCategoricalAxes: rotation starts above eight.
      tickangle: PANCREAS_CELL_TYPES.length > 8 ? -45 : 0,
      automargin: true,
    },
    yaxis: { title: 'Count', type: 'linear' },
  };
}

function pancreasBarTraces() {
  return [{
    type: 'bar',
    x: [...PANCREAS_CELL_TYPES],
    y: [916, 262, 642, 592, 591, 481, 70, 142],
  }];
}

test('the pancreas bar plot really does reach a capacity of one', () => {
  // Guards the fixture itself: if the box, the font, the margins or the
  // rotation rule move, this fixture stops exercising the branch it exists for
  // and the assertions below would pass without meaning anything.
  const layout = pancreasBarLayout();
  assert.equal(layout.xaxis.tickangle, 0, 'eight categories are drawn upright');
  assert.equal(
    PlotFactory.horizontalTickCapacity({
      available: SIDEBAR.width - layout.margin.l - layout.margin.r,
      labels: PANCREAS_CELL_TYPES,
      fontSize: 11,
      tickangle: layout.xaxis.tickangle,
    }),
    1,
    'the sidebar fits one upright pancreas cell-type name',
  );
});

test('eight names that do not fit upright are turned, and every one is drawn', () => {
  const layout = pancreasBarLayout();
  PlotFactory.fitCategoricalTickLabels(layout, pancreasBarTraces(), SIDEBAR);
  assert.equal(layout.xaxis.tickangle, -90);
  assert.deepEqual(layout.xaxis.tickvals ?? PANCREAS_CELL_TYPES, PANCREAS_CELL_TYPES);
});

test('a capacity of one still anchors both ends of the axis', () => {
  const layout = pancreasBarLayout();
  PlotFactory.fitCategoricalTickLabels(layout, pancreasBarTraces(), { width: 95, height: 400 });

  assert.equal(layout.xaxis.tickmode, 'array');
  assert.equal(
    layout.xaxis.tickvals.at(-1),
    PANCREAS_CELL_TYPES.at(-1),
    'the far end of the axis was left unlabelled, so the axis is anchored at '
      + 'one end only — which is what the function says it never does',
  );
  assert.equal(layout.xaxis.tickvals[0], PANCREAS_CELL_TYPES[0]);
  assert.equal(layout.xaxis.tickvals.length, 2);
  assert.deepEqual(layout.xaxis.tickvals, layout.xaxis.ticktext);
  for (const value of layout.xaxis.tickvals) {
    assert.ok(
      PANCREAS_CELL_TYPES.includes(value),
      `tick ${JSON.stringify(value)} is not one of the categories`,
    );
  }
});

test('a categorical y axis crushed to one row keeps both ends too', () => {
  // The vertical capacity has the same floor, reached when the host is short
  // rather than narrow.
  const rows = ['Ductal', 'Ngn3 low EP', 'Ngn3 high EP', 'Pre-endocrine'];
  const layout = {
    margin: { l: 100, r: 20, t: 30, b: 30 },
    yaxis: { title: '', automargin: true, tickfont: { size: 11 } },
  };

  PlotFactory.fitCategoricalTickLabels(
    layout,
    [{ type: 'heatmap', y: rows }],
    { width: 224, height: 78 },
  );

  assert.equal(layout.yaxis.tickmode, 'array');
  assert.equal(layout.yaxis.tickvals[0], rows[0]);
  assert.equal(
    layout.yaxis.tickvals.at(-1),
    rows.at(-1),
    'a short host anchors both ends exactly as a narrow one does',
  );
});

test('an axis with a single category keeps its one label', () => {
  // The only axis that can honestly carry one tick is the one that has one
  // category: both of its ends are the same band.
  const layout = {
    margin: { l: 55, r: 20, t: 40, b: 55 },
    xaxis: { title: '', tickangle: 0, automargin: true },
  };
  const only = ['A single very long pancreatic cell type name'];

  PlotFactory.fitCategoricalTickLabels(
    layout,
    [{ type: 'bar', x: [...only], y: [1] }],
    SIDEBAR,
  );

  assert.equal(
    layout.xaxis.tickmode,
    undefined,
    'one label is never more than the axis was asked to draw',
  );
});

test('spreadTickIndices keeps both ends and never puts two labels closer than the room each needs', () => {
  // The helper's contract: at most `count` indices, first and last included,
  // no gap under `length / count` categories (the spacing `count` labels take
  // along the axis), and no more could be kept with such gaps. Rounding a
  // fractional step broke the gaps: 50 principal components with room for 28
  // labels drew PC5 beside PC6.
  for (let length = 2; length <= 300; length++) {
    for (let count = 2; count < length; count++) {
      const indices = PlotFactory.spreadTickIndices(length, count);
      const what = `${count} of ${length}`;
      assert.equal(indices[0], 0, `${what}: the first is kept`);
      assert.equal(indices.at(-1), length - 1, `${what}: the last is kept`);
      assert.ok(indices.length <= count, `${what}: no more than fit`);
      let smallest = Infinity;
      for (let at = 1; at < indices.length; at++) smallest = Math.min(smallest, indices[at] - indices[at - 1]);
      assert.ok(smallest >= length / count, `${what}: a gap of ${smallest} under ${length / count}`);
      // One more label with gaps that wide would not fit between the ends.
      assert.ok((indices.length) * Math.ceil(length / count) > length - 1, `${what}: as many as such gaps allow`);
    }
  }
  assert.deepEqual(PlotFactory.spreadTickIndices(8, 1), [0], 'a single label names the first');
  assert.deepEqual(PlotFactory.spreadTickIndices(8, 8), [0, 1, 2, 3, 4, 5, 6, 7], 'room for every label keeps every one');
});
