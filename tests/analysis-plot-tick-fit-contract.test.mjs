/**
 * Categorical tick labels fit the drawn box: turned, then cut, then dropped.
 *
 * A category axis draws every category it is handed. In the sidebar preview
 * that puts eighteen cell-type names on top of one another: through the real
 * renderer, ten pairs of labels genuinely overlap at 224×180 while the same
 * eighteen fit at 720×380 (`tests/browser/analysis-plot-label-collisions.spec.mjs`).
 * So the crowding is a function of the box, and the fit belongs where the box
 * is known — `PlotFactory.render`, not `buildLayout`.
 *
 * The invariants below are the ones that make thinning safe rather than merely
 * quieter: a label that is cut still stands for its category, `tickvals` and
 * `ticktext` are thinned by the same indices so an axis that shortened its own
 * labels keeps them shortened, both ends of the axis stay anchored, and a plot
 * given no box is left exactly as its type built it.
 */
import assert from 'node:assert/strict';
import test, { after } from 'node:test';

import { PlotFactory } from '../assets/js/app/analysis/plots/plot-factory.js';
import { useTextCanvas } from './helpers/text-canvas.mjs';

useTextCanvas({ after });

const CATEGORIES = [
  'Erythroid progenitor', 'Megakaryocyte', 'Pro-B cell', 'Pre-B cell',
  'Naive B cell', 'Memory B cell', 'CD4 T cell', 'CD8 T cell',
  'Regulatory T cell', 'NK cell', 'Classical monocyte',
  'Non-classical monocyte', 'Plasmacytoid DC', 'Conventional DC',
  'Neutrophil', 'Eosinophil', 'Basophil', 'Mast cell',
];

function barLayout() {
  return {
    margin: { l: 55, r: 20, t: 40, b: 55 },
    xaxis: { title: '', tickangle: -45, automargin: true, tickfont: { size: 11 } },
    yaxis: { title: 'Count', type: 'linear' },
  };
}

function barTraces() {
  return [{
    type: 'bar',
    x: [...CATEGORIES],
    y: CATEGORIES.map((_, index) => index + 1),
  }];
}

const SIDEBAR = { width: 224, height: 180 };
const EXPANDED = { width: 720, height: 380 };

test('a narrow box keeps fewer category labels, and only real ones', () => {
  const layout = barLayout();
  PlotFactory.fitCategoricalTickLabels(layout, barTraces(), SIDEBAR);

  assert.equal(layout.xaxis.tickmode, 'array');
  assert.ok(
    layout.xaxis.tickvals.length < CATEGORIES.length,
    'a 224-pixel axis cannot show eighteen cell-type names',
  );
  assert.ok(layout.xaxis.tickvals.length >= 3);
  for (const value of layout.xaxis.tickvals) {
    assert.ok(
      CATEGORIES.includes(value),
      `tick ${JSON.stringify(value)} is not one of the categories: a tick is `
        + 'placed by its category, whatever is drawn at it',
    );
  }
  assert.equal(layout.xaxis.tickvals[0], CATEGORIES[0]);
  assert.equal(
    layout.xaxis.tickvals.at(-1),
    CATEGORIES.at(-1),
    'both ends of the axis stay anchored',
  );
  // Turned upright, and none longer than its share of a box this low.
  assert.equal(layout.xaxis.tickangle, -90);
  for (const [at, text] of layout.xaxis.ticktext.entries()) {
    const whole = layout.xaxis.tickvals[at];
    if (text === whole) continue;
    assert.ok(text.endsWith('…') && whole.startsWith(text.slice(0, -1)), `${text} is ${whole}, cut`);
  }
  assert.ok(layout.xaxis.ticktext.includes('NK cell'), 'a short name is drawn whole');
});

test('a file says how many of an axis\'s names it has, and nothing where it has them all', () => {
  const noteOf = (box, onPaper) => {
    const layout = barLayout();
    PlotFactory.fitCategoricalTickLabels(layout, barTraces(), { ...box, onPaper });
    return [layout.meta?.cellucidNote, layout.xaxis.tickvals?.length ?? CATEGORIES.length];
  };
  const [note, named] = noteOf(SIDEBAR, true);
  assert.ok(named < CATEGORIES.length);
  assert.equal(note, `${named} of ${CATEGORIES.length} names fit below the plot`);
  assert.deepEqual(noteOf(EXPANDED, true), [undefined, CATEGORIES.length]);
  // Counted of every category, where the plot type named only some of them itself.
  const chosen = barLayout();
  Object.assign(chosen.xaxis, { tickmode: 'array', tickvals: CATEGORIES.slice(0, 5), ticktext: CATEGORIES.slice(0, 5) });
  PlotFactory.fitCategoricalTickLabels(chosen, barTraces(), { ...EXPANDED, onPaper: true });
  assert.equal(chosen.meta.cellucidNote, `5 of ${CATEGORIES.length} names fit below the plot`);
  assert.equal(noteOf(SIDEBAR, false)[0], undefined, 'on the page the pointer names the rest');
});

test('names are turned as far as they need, cut only past their share of the box, and told apart when cut', () => {
  const fitted = (names, box, angle) => {
    const layout = { margin: { l: 55, r: 20, t: 40, b: 55 }, xaxis: { type: 'category', tickangle: angle, tickfont: { size: 10 } } };
    PlotFactory.fitCategoricalTickLabels(layout, [{ type: 'bar', x: names }], box);
    return layout.xaxis;
  };
  const types = CATEGORIES.slice(0, 8);
  // Room for each upright, half turned, fully turned.
  assert.deepEqual([1100, 400, 200].map(width => fitted(types, { width, height: 900 }, 0).tickangle), [0, -45, -90]);
  assert.deepEqual(fitted(types, { width: 240, height: 900 }, 0).ticktext, types, 'turned, every name is drawn, whole');
  // Two that begin alike keep what differs; markup is measured and cut as it reads.
  const long = ['CD4-positive, alpha-beta T cell', 'CD4-positive, alpha-beta memory', 'A &amp; B', 'B'];
  const cut = fitted(long, { width: 140, height: 260 }, 0);
  assert.deepEqual(cut.tickvals, long);
  assert.equal(new Set(cut.ticktext).size, 4, cut.ticktext.join(' | '));
  assert.deepEqual(cut.ticktext.slice(2), ['A &amp; B', 'B']);
  assert.deepEqual(cut.ticktext.slice(0, 2), ['CD4-positive… T cell', 'CD4-positive… memory']);
  // Beside the plot they take no more than their share of its width.
  const beside = { margin: { l: 100, r: 20, t: 30, b: 50 }, yaxis: { type: 'category', tickfont: { size: 10 } } };
  PlotFactory.fitCategoricalTickLabels(beside, [{ type: 'bar', y: long }], { width: 200, height: 300 });
  assert.ok(beside.yaxis.ticktext.every(text => text.length <= 16), beside.yaxis.ticktext.join(' | '));
});

test('a box with room is left alone', () => {
  const layout = barLayout();
  PlotFactory.fitCategoricalTickLabels(layout, barTraces(), EXPANDED);

  assert.equal(
    layout.xaxis.tickmode,
    undefined,
    'eighteen labels fit at 720 pixels, so nothing should be selected away',
  );
  assert.equal(layout.xaxis.tickvals, undefined);
});

test('thinning an already-selected axis keeps its shortened text', () => {
  // The gene heatmap picks its own ticks and draws middle-ellipsis labels, so
  // `ticktext` is deliberately not equal to `tickvals`. Thinning must carry the
  // pairing through rather than redrawing the full-length coordinates.
  const genes = Array.from({ length: 40 }, (_, index) => `LONGGENENAME${index}`);
  const shortened = genes.map(gene => `${gene.slice(0, 5)}…${gene.slice(-3)}`);
  const layout = {
    margin: { l: 55, r: 20, t: 40, b: 55 },
    xaxis: {
      tickangle: -35,
      tickfont: { size: 9 },
      tickmode: 'array',
      tickvals: [...genes],
      ticktext: [...shortened],
    },
  };

  PlotFactory.fitCategoricalTickLabels(layout, [{ type: 'heatmap', x: genes }], SIDEBAR);

  assert.ok(layout.xaxis.tickvals.length < genes.length);
  assert.equal(layout.xaxis.tickvals.length, layout.xaxis.ticktext.length);
  for (const [index, value] of layout.xaxis.tickvals.entries()) {
    assert.equal(
      layout.xaxis.ticktext[index],
      shortened[genes.indexOf(value)],
      `tick ${value} lost the shortened text the plot type chose for it`,
    );
  }
});

test('a categorical y axis is thinned by height, not by width', () => {
  const layout = {
    margin: { l: 100, r: 60, t: 30, b: 60 },
    yaxis: { title: '', automargin: true, tickfont: { size: 10 } },
  };
  const rows = Array.from({ length: 60 }, (_, index) => `Cluster ${index}`);

  PlotFactory.fitCategoricalTickLabels(
    layout,
    [{ type: 'heatmap', y: rows }],
    SIDEBAR,
  );

  assert.equal(layout.yaxis.tickmode, 'array');
  assert.ok(
    layout.yaxis.tickvals.length < rows.length,
    'sixty rows cannot be labelled down a 180-pixel host',
  );
  assert.equal(layout.yaxis.tickvals[0], rows[0]);
  assert.equal(layout.yaxis.tickvals.at(-1), rows.at(-1));
});

test('an axis in an order of its own is thinned in that order, not the order the points first name them', () => {
  const types = Array.from({ length: 40 }, (_, index) => `Type ${index}`);
  // The points name the types in another order than the axis draws them.
  const points = [...types].reverse().flatMap(type => [type, type]);
  const layout = {
    margin: { l: 10, r: 10, t: 20, b: 10 },
    xaxis: { type: 'category', categoryorder: 'array', categoryarray: [...types], tickfont: { size: 10 } },
  };

  PlotFactory.fitCategoricalTickLabels(layout, [{ type: 'box', x: points, y: points.map((_, i) => i) }], SIDEBAR);

  assert.equal(layout.xaxis.tickmode, 'array');
  assert.ok(layout.xaxis.tickvals.length < types.length);
  assert.equal(layout.xaxis.tickvals[0], types[0], 'the axis\'s first category is named');
  assert.equal(layout.xaxis.tickvals.at(-1), types.at(-1), 'and its last');
  const places = layout.xaxis.tickvals.map(value => types.indexOf(value));
  assert.deepEqual(places, [...places].sort((a, b) => a - b), 'the names kept run along the axis in its order');
});

test('repeated categories are counted once', () => {
  // Box and violin traces publish one x per observation, not one per category.
  const observations = [];
  for (const category of CATEGORIES) {
    for (let repeat = 0; repeat < 25; repeat++) observations.push(category);
  }
  const layout = barLayout();
  PlotFactory.fitCategoricalTickLabels(
    layout,
    [{ type: 'box', x: observations, y: observations.map((_, i) => i) }],
    EXPANDED,
  );

  assert.equal(
    layout.xaxis.tickmode,
    undefined,
    'eighteen distinct categories fit; 450 observations are not 450 labels',
  );
});

test('a box of no size changes nothing', () => {
  for (const box of [{ width: 0, height: 0 }, { width: 0, height: 180 }]) {
    const layout = barLayout();
    const before = structuredClone(layout);
    PlotFactory.fitCategoricalTickLabels(layout, barTraces(), box);
    assert.deepEqual(
      layout,
      before,
      'an unmeasured host must not have its axes rewritten by a guess',
    );
  }
});

test('a numeric axis is left to Plotly', () => {
  const layout = {
    margin: { l: 55, r: 20, t: 40, b: 55 },
    xaxis: { title: 'log₂ Fold Change', tickfont: { size: 10 } },
  };
  const before = structuredClone(layout);

  PlotFactory.fitCategoricalTickLabels(
    layout,
    [{ type: 'scatter', x: [1, 2, 3, 4, 5], y: [5, 4, 3, 2, 1] }],
    SIDEBAR,
  );

  assert.deepEqual(layout, before);
});
